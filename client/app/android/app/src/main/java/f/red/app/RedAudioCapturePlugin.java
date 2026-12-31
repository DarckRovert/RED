package f.red.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Base64;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * Generic Capacitor bridge for opt-in background microphone capture.
 */
@CapacitorPlugin(
        name = "RedAudioCapture",
        permissions = {
                @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
                @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
        }
)
public class RedAudioCapturePlugin extends Plugin {
    private static final String CHUNKS_ROOT_NAME = "audio_chunks";

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        Context ctx = getContext();
        boolean mic = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
        boolean notif = true;
        if (Build.VERSION.SDK_INT >= 33) {
            notif = ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
        }
        JSObject ret = new JSObject();
        ret.put("microphone", mic);
        ret.put("notifications", notif);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestCapturePermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissionForAliases(new String[]{"microphone", "notifications"}, call, "permissionsCallback");
        } else {
            requestPermissionForAliases(new String[]{"microphone"}, call, "permissionsCallback");
        }
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        checkPermissions(call);
    }

    @PluginMethod
    public void isOnWifi(PluginCall call) {
        boolean wifi = false;
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                Network active = cm.getActiveNetwork();
                NetworkCapabilities caps = active != null ? cm.getNetworkCapabilities(active) : null;
                if (caps != null) {
                    wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                            || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
                }
            }
        } catch (Exception ignored) {
            wifi = false;
        }
        call.resolve(new JSObject().put("wifi", wifi));
    }

    @PluginMethod
    public void isBatteryOptimizationIgnored(PluginCall call) {
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        boolean ignored = pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
        JSObject ret = new JSObject();
        ret.put("ignored", ignored);
        call.resolve(ret);
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve(new JSObject().put("opened", true));
        } catch (Exception exc) {
            try {
                Intent i2 = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getContext().getPackageName()));
                i2.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i2);
                call.resolve(new JSObject().put("opened", true));
            } catch (Exception exc2) {
                call.reject("No se pudo abrir configuración de batería.");
            }
        }
    }

    @PluginMethod
    public void startCapture(PluginCall call) {
        Context ctx = getContext();
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("Permiso de micrófono requerido.");
            return;
        }
        String sid = RedAudioCaptureService.sanitizeId(call.getString("sessionId", ""));
        if (sid.isEmpty()) sid = "aud_" + System.currentTimeMillis();
        Intent intent = new Intent(ctx, RedAudioCaptureService.class);
        intent.setAction(RedAudioCaptureService.ACTION_START);
        intent.putExtra("sessionId", sid);
        intent.putExtra("windowMs", call.getInt("windowMs", 8000));
        intent.putExtra("maxMinutes", call.getInt("maxMinutes", 60));
        intent.putExtra("minBatteryPct", call.getInt("minBatteryPct", 15));
        intent.putExtra("silenceStopMinutes", call.getInt("silenceStopMinutes", 10));
        try {
            ContextCompat.startForegroundService(ctx, intent);
        } catch (Exception exc) {
            call.reject("No se pudo iniciar el servicio de audio en segundo plano.");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("started", true);
        ret.put("sessionId", sid);
        ret.put("background", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void pauseCapture(PluginCall call) {
        if (!RedAudioCaptureService.sRunning) {
            call.resolve(new JSObject().put("paused", false));
            return;
        }
        Intent intent = new Intent(getContext(), RedAudioCaptureService.class);
        intent.setAction(RedAudioCaptureService.ACTION_PAUSE);
        try {
            getContext().startService(intent);
            call.resolve(new JSObject().put("paused", true));
        } catch (Exception exc) {
            call.reject("No se pudo pausar el servicio de audio.");
        }
    }

    @PluginMethod
    public void resumeCapture(PluginCall call) {
        if (!RedAudioCaptureService.sRunning) {
            call.resolve(new JSObject().put("resumed", false));
            return;
        }
        Intent intent = new Intent(getContext(), RedAudioCaptureService.class);
        intent.setAction(RedAudioCaptureService.ACTION_RESUME);
        try {
            getContext().startService(intent);
            call.resolve(new JSObject().put("resumed", true));
        } catch (Exception exc) {
            call.reject("No se pudo reanudar el servicio de audio.");
        }
    }

    @PluginMethod
    public void stopCapture(PluginCall call) {
        if (!RedAudioCaptureService.sRunning) {
            call.resolve(new JSObject().put("stopped", true));
            return;
        }
        Intent intent = new Intent(getContext(), RedAudioCaptureService.class);
        intent.setAction(RedAudioCaptureService.ACTION_STOP);
        try {
            getContext().startService(intent);
        } catch (Exception exc) {
            try {
                getContext().stopService(new Intent(getContext(), RedAudioCaptureService.class));
            } catch (Exception ignored) {}
        }
        call.resolve(new JSObject().put("stopped", true));
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("running", RedAudioCaptureService.sRunning);
        ret.put("paused", RedAudioCaptureService.sPaused);
        ret.put("sessionId", RedAudioCaptureService.sSessionId);
        ret.put("seq", RedAudioCaptureService.sSeq);
        ret.put("savedChunks", RedAudioCaptureService.sSavedChunks);
        ret.put("skippedSilent", RedAudioCaptureService.sSkippedSilent);
        ret.put("lastReason", RedAudioCaptureService.sLastReason);
        ret.put("startedAtMs", RedAudioCaptureService.sStartedAtMs);
        call.resolve(ret);
    }

    @PluginMethod
    public void listPendingChunks(PluginCall call) {
        String filterSid = RedAudioCaptureService.sanitizeId(call.getString("sessionId", ""));
        File root = new File(getContext().getCacheDir(), CHUNKS_ROOT_NAME);
        JSArray arr = new JSArray();
        if (root.isDirectory()) {
            File[] dirs = root.listFiles();
            if (dirs != null) {
                List<File> all = new ArrayList<>();
                for (File d : dirs) {
                    if (!d.isDirectory()) continue;
                    if (!filterSid.isEmpty() && !d.getName().equals(filterSid)) continue;
                    File[] files = d.listFiles((dir, name) -> name.endsWith(".enc"));
                    if (files != null) {
                        for (File f : files) all.add(f);
                    }
                }
                all.sort(Comparator.comparing(File::getAbsolutePath));
                for (File f : all) {
                    JSObject item = new JSObject();
                    item.put("sessionId", f.getParentFile().getName());
                    item.put("chunkName", f.getName());
                    item.put("sizeBytes", f.length());
                    arr.put(item);
                }
            }
        }
        call.resolve(new JSObject().put("chunks", arr));
    }

    @PluginMethod
    public void readChunkBase64(PluginCall call) {
        String sid = RedAudioCaptureService.sanitizeId(call.getString("sessionId", ""));
        String name = call.getString("chunkName", "");
        if (sid.isEmpty() || name == null || !name.matches("^c_[0-9]+_[0-9]+_[0-9]+\\.enc$")) {
            call.reject("Identificador de bloque inválido.");
            return;
        }
        File target = new File(new File(new File(getContext().getCacheDir(), CHUNKS_ROOT_NAME), sid), name);
        if (!target.isFile()) {
            call.reject("Bloque no encontrado.");
            return;
        }
        try {
            byte[] enc;
            try (FileInputStream fis = new FileInputStream(target); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = fis.read(buf)) >= 0) bos.write(buf, 0, n);
                enc = bos.toByteArray();
            }
            byte[] m4a = RedAudioCaptureService.decryptAesGcm(enc);
            String[] parts = name.replace(".enc", "").split("_");
            int seq = Integer.parseInt(parts[1]);
            double startSec = Double.parseDouble(parts[2]) / 1000.0;
            double endSec = Double.parseDouble(parts[3]) / 1000.0;
            JSObject ret = new JSObject();
            ret.put("sessionId", sid);
            ret.put("chunkName", name);
            ret.put("seq", seq);
            ret.put("startSec", startSec);
            ret.put("endSec", endSec);
            ret.put("mime", "audio/mp4");
            ret.put("filename", "chunk_" + seq + ".m4a");
            ret.put("base64", Base64.encodeToString(m4a, Base64.NO_WRAP));
            call.resolve(ret);
        } catch (Exception exc) {
            call.reject("Error descifrando bloque de audio.");
        }
    }

    @PluginMethod
    public void ackChunk(PluginCall call) {
        String sid = RedAudioCaptureService.sanitizeId(call.getString("sessionId", ""));
        String name = call.getString("chunkName", "");
        if (sid.isEmpty() || name == null || !name.matches("^c_[0-9]+_[0-9]+_[0-9]+\\.enc$")) {
            call.reject("Identificador de bloque inválido.");
            return;
        }
        File dir = new File(new File(getContext().getCacheDir(), CHUNKS_ROOT_NAME), sid);
        File target = new File(dir, name);
        boolean deleted = target.exists() && target.delete();
        if (dir.isDirectory()) {
            String[] left = dir.list();
            if (left == null || left.length == 0) {
                //noinspection ResultOfMethodCallIgnored
                dir.delete();
            }
        }
        call.resolve(new JSObject().put("acked", deleted));
    }
}
