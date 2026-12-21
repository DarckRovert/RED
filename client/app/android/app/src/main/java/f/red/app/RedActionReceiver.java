package f.red.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * RedActionReceiver — RED Sovereign Tactical Notification Action Dispatcher
 *
 * Handles user interactions directly from the Android ongoing notification shade:
 * - ACTION_PANIC_SOS: Immediately broadcasts an emergency SOS beacon across the local P2P mesh
 *                     without requiring the user to unlock or open the application.
 * - ACTION_SILENCE: Silences audio alerts and clears non-FGS active notifications.
 */
public class RedActionReceiver extends BroadcastReceiver {
    private static final String TAG = "RedActionReceiver";
    public static final String ACTION_PANIC_SOS = BuildConfig.APPLICATION_ID + ".ACTION_PANIC_SOS";
    public static final String ACTION_SILENCE = BuildConfig.APPLICATION_ID + ".ACTION_SILENCE";
    private static final String EMERGENCY_BEACON_URL = "http://127.0.0.1:7333/api/emergency/beacons";

    private static String readSessionToken(Context context) {
        try {
            File tokenFile = new File(RedNodeService.getActiveDataDir(context), "session.token");
            if (tokenFile.exists() && tokenFile.isFile()) {
                try (FileInputStream fis = new FileInputStream(tokenFile);
                     ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
                    byte[] buf = new byte[256];
                    int n;
                    while ((n = fis.read(buf)) != -1) {
                        baos.write(buf, 0, n);
                    }
                    String tok = new String(baos.toByteArray(), StandardCharsets.UTF_8).trim();
                    if (!tok.isEmpty()) return tok;
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;

        String action = intent.getAction();
        Log.w(TAG, "⚡ Notification Action triggered: " + action);

        if (ACTION_PANIC_SOS.equals(action)) {
            final PendingResult pr = goAsync();
            handlePanicSos(context, pr);
        } else if (ACTION_SILENCE.equals(action)) {
            RedNodeService.silenceAlerts(context);
            Toast.makeText(context, "🔕 Alertas silenciadas por 30 min", Toast.LENGTH_SHORT).show();
        }
    }

    private void handlePanicSos(Context context, PendingResult pr) {
        // Run in background thread protected by goAsync() to avoid Doze kill
        new Thread(() -> {
            try {
                long now = System.currentTimeMillis();
                String beaconId = "sos_hud_" + now;

                // 1. Telemetría de Batería (Sin permisos requeridos en Android)
                Integer batteryLevel = null;
                try {
                    Intent batteryIntent = context.registerReceiver(null, new android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED));
                    if (batteryIntent != null) {
                        int level = batteryIntent.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1);
                        int scale = batteryIntent.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, -1);
                        if (level >= 0 && scale > 0) {
                            batteryLevel = (int) ((level / (float) scale) * 100);
                        }
                    }
                } catch (Exception ignored) {}

                // 2. Coordenadas GPS Tácticas (Mejor esfuerzo si los permisos están concedidos)
                Double latitude = null;
                Double longitude = null;
                Double altitude = null;
                try {
                    android.location.LocationManager lm = (android.location.LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
                    if (lm != null) {
                        boolean hasFine = context.checkCallingOrSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
                        boolean hasCoarse = context.checkCallingOrSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
                        if (hasFine || hasCoarse) {
                            android.location.Location loc = lm.getLastKnownLocation(android.location.LocationManager.GPS_PROVIDER);
                            if (loc == null) {
                                loc = lm.getLastKnownLocation(android.location.LocationManager.NETWORK_PROVIDER);
                            }
                            if (loc == null && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
                                loc = lm.getLastKnownLocation(android.location.LocationManager.FUSED_PROVIDER);
                            }
                            if (loc != null) {
                                latitude = loc.getLatitude();
                                longitude = loc.getLongitude();
                                if (loc.hasAltitude()) altitude = loc.getAltitude();
                            }
                        }
                    }
                } catch (Exception ignored) {}

                // 3. Serialización JSON segura con org.json.JSONObject
                JSONObject payload = new JSONObject();
                payload.put("beacon_id", beaconId);
                payload.put("id", beaconId);
                payload.put("distress_type", "SOS_PANIC");
                payload.put("beacon_type", "general_sos");
                payload.put("message", "EMERGENCIA SOS DISPARADA DESDE NOTIFICACIÓN PERSISTENTE RED");
                payload.put("type", "SOS");
                payload.put("severity", "CRITICAL");
                payload.put("status", "ACTIVE");
                payload.put("is_active", true);
                payload.put("description", "EMERGENCIA SOS DISPARADA DESDE NOTIFICACIÓN PERSISTENTE RED");
                payload.put("timestamp", now);

                if (batteryLevel != null) {
                    payload.put("battery_level", batteryLevel);
                    payload.put("battery_pct", batteryLevel);
                }
                if (latitude != null && longitude != null) {
                    payload.put("latitude", latitude);
                    payload.put("longitude", longitude);
                    payload.put("lat", latitude);
                    payload.put("lon", longitude);
                }
                if (altitude != null) {
                    payload.put("altitude", altitude);
                }
                String jsonBody = payload.toString();

                URL url = new URL(EMERGENCY_BEACON_URL);
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Content-Type", "application/json");
                String token = readSessionToken(context);
                if (token != null) {
                    conn.setRequestProperty("X-Red-Session-Token", token);
                }
                conn.setConnectTimeout(3000);
                conn.setReadTimeout(5000);
                conn.setDoOutput(true);

                try (OutputStream os = conn.getOutputStream()) {
                    os.write(jsonBody.getBytes(StandardCharsets.UTF_8));
                }

                int code = conn.getResponseCode();
                conn.disconnect();

                if (code >= 200 && code < 300) {
                    Log.w(TAG, "🚨 SOS Emergency Beacon dispatched to local Rust node, HTTP response: " + code);
                    RedNodeService.updateNotificationStatus(context, "🚨 BALIZA SOS ACTIVA EN MALLA P2P", -1, true);
                    new Handler(Looper.getMainLooper()).post(() ->
                        Toast.makeText(context, "🚨 BALIZA SOS TRANSMITIDA A LA MALLA RED", Toast.LENGTH_LONG).show()
                    );
                } else {
                    Log.e(TAG, "SOS beacon rejected by local node: HTTP " + code);
                    RedNodeService.updateNotificationStatus(context, "⚠️ ERROR SOS LOCAL (HTTP " + code + ")", -1, true);
                    new Handler(Looper.getMainLooper()).post(() ->
                        Toast.makeText(context, "⚠️ Fallo al transmitir SOS (HTTP " + code + "). Abre RED.", Toast.LENGTH_LONG).show()
                    );
                }
            } catch (Exception e) {
                Log.e(TAG, "Error dispatching notification SOS beacon: " + e.getMessage());
                RedNodeService.updateNotificationStatus(context, "⚠️ ERROR SOS LOCAL (SIN NODO)", -1, true);
                new Handler(Looper.getMainLooper()).post(() ->
                    Toast.makeText(context, "⚠️ Nodo RED no disponible. Abre la app para enviar SOS.", Toast.LENGTH_LONG).show()
                );
            } finally {
                pr.finish();
            }
        }, "RedPanicSosThread").start();
    }
}
