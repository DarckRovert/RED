package f.red.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.media.MediaRecorder;
import android.os.BatteryManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.StatFs;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.Comparator;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Dedicated opt-in foreground service for background microphone capture.
 * Isolated from RedNodeService (different notification ID/channel) and never launched at boot.
 */
public class RedAudioCaptureService extends Service {
    private static final String TAG = "RedAudioCapture";
    public static final String ACTION_START = "f.red.app.audio.START";
    public static final String ACTION_PAUSE = "f.red.app.audio.PAUSE";
    public static final String ACTION_RESUME = "f.red.app.audio.RESUME";
    public static final String ACTION_STOP = "f.red.app.audio.STOP";

    public static final String CHANNEL_ID = "RedAudioCapture_v1";
    public static final int NOTIFICATION_ID = 42;
    private static final String KEY_ALIAS = "red_audio_chunk_aes_v1";
    private static final String CHUNKS_ROOT_NAME = "audio_chunks";

    private static final int SAMPLE_RATE = 16000;
    private static final int BIT_RATE = 24000;
    private static final long MAX_CACHE_BYTES = 50L * 1024L * 1024L;
    private static final long MIN_FREE_DISK_BYTES = 200L * 1024L * 1024L;
    private static final double SILENCE_RMS_THRESHOLD = 0.012d;

    public static volatile boolean sRunning = false;
    public static volatile boolean sPaused = false;
    public static volatile String sSessionId = "";
    public static volatile int sSeq = 0;
    public static volatile int sSavedChunks = 0;
    public static volatile int sSkippedSilent = 0;
    public static volatile String sLastReason = "";
    public static volatile long sStartedAtMs = 0L;

    private final AtomicBoolean workerActive = new AtomicBoolean(false);
    private final AtomicBoolean stopRequested = new AtomicBoolean(false);
    private final AtomicBoolean userPaused = new AtomicBoolean(false);
    private final AtomicBoolean focusPaused = new AtomicBoolean(false);

    private Thread captureThread;
    private PowerManager.WakeLock wakeLock;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private BroadcastReceiver batteryReceiver;

    private int windowMs = 8000;
    private int maxMinutes = 60;
    private int minBatteryPct = 15;
    private int silenceStopMinutes = 10;
    private boolean warnFiveMinSent = false;
    private long lastSpeechMs = 0L;
    private int currentBatteryPct = 100;

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannel();
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        batteryReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                int level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
                int plugged = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
                if (level >= 0 && scale > 0) {
                    currentBatteryPct = Math.round((level * 100f) / scale);
                    if (sRunning && plugged == 0 && currentBatteryPct <= minBatteryPct) {
                        sLastReason = "battery_low";
                        stopCaptureAndSelf("Detenido: batería baja (" + currentBatteryPct + "%)");
                    }
                }
            }
        };
        ContextCompat.registerReceiver(
                this,
                batteryReceiver,
                new IntentFilter(Intent.ACTION_BATTERY_CHANGED),
                ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || intent.getAction() == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            sLastReason = "user_stop";
            stopCaptureAndSelf("Captura detenida");
            return START_NOT_STICKY;
        }
        if (ACTION_PAUSE.equals(action)) {
            userPaused.set(true);
            sPaused = true;
            lastSpeechMs = System.currentTimeMillis();
            releaseWakeLock();
            updateNotification("En pausa — micrófono liberado");
            return START_NOT_STICKY;
        }
        if (ACTION_RESUME.equals(action)) {
            userPaused.set(false);
            sPaused = focusPaused.get();
            lastSpeechMs = System.currentTimeMillis();
            if (!sPaused) acquireWakeLock();
            updateNotification(sPaused ? "En pausa por llamada" : buildStatusText());
            return START_NOT_STICKY;
        }
        if (ACTION_START.equals(action)) {
            String sid = sanitizeId(intent.getStringExtra("sessionId"));
            if (sid.isEmpty()) sid = "aud_" + System.currentTimeMillis();
            windowMs = clamp(intent.getIntExtra("windowMs", 8000), 3000, 20000);
            maxMinutes = clamp(intent.getIntExtra("maxMinutes", 60), 5, 480);
            minBatteryPct = clamp(intent.getIntExtra("minBatteryPct", 15), 5, 50);
            silenceStopMinutes = clamp(intent.getIntExtra("silenceStopMinutes", 10), 1, 120);

            if (sRunning && captureThread != null && captureThread.isAlive()) {
                return START_NOT_STICKY;
            }
            sSessionId = sid;
            sSeq = 0;
            sSavedChunks = 0;
            sSkippedSilent = 0;
            sLastReason = "";
            sStartedAtMs = System.currentTimeMillis();
            lastSpeechMs = sStartedAtMs;
            warnFiveMinSent = false;
            stopRequested.set(false);
            userPaused.set(false);
            focusPaused.set(false);
            sPaused = false;
            sRunning = true;

            Notification notif = buildNotification("Grabación en segundo plano activa");
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
                } else {
                    startForeground(NOTIFICATION_ID, notif);
                }
            } catch (Exception exc) {
                Log.e(TAG, "Cannot start microphone foreground service", exc);
                sRunning = false;
                sLastReason = "fgs_denied";
                stopSelf();
                return START_NOT_STICKY;
            }

            if (isBatteryTooLowUnplugged()) {
                sLastReason = "battery_low";
                sRunning = false;
                sPaused = false;
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                return START_NOT_STICKY;
            }

            requestAudioFocus();
            acquireWakeLock();
            startCaptureLoop();
        }
        return START_NOT_STICKY;
    }

    private boolean isBatteryTooLowUnplugged() {
        try {
            Intent bat = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (bat == null) return false;
            int level = bat.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int scale = bat.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
            int plugged = bat.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
            if (level >= 0 && scale > 0) {
                currentBatteryPct = Math.round((level * 100f) / scale);
                return plugged == 0 && currentBatteryPct <= minBatteryPct;
            }
        } catch (Exception ignored) {}
        return false;
    }

    private void startCaptureLoop() {
        if (!workerActive.compareAndSet(false, true)) return;
        captureThread = new Thread(() -> {
            AudioRecord recorder = null;
            try {
                int minBuf = AudioRecord.getMinBufferSize(
                        SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                int bufBytes = Math.max(minBuf * 2, SAMPLE_RATE * 2);
                recorder = new AudioRecord(
                        MediaRecorder.AudioSource.VOICE_RECOGNITION,
                        SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufBytes
                );
                if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                    sLastReason = "mic_init_failed";
                    return;
                }
                recorder.startRecording();
                byte[] readBuf = new byte[3200]; // 100 ms @ 16 kHz mono PCM16
                ByteArrayOutputStream blockOut = new ByteArrayOutputStream(SAMPLE_RATE * 2 * (windowMs / 1000 + 1));
                long blockStartMs = System.currentTimeMillis();
                long sumSquares = 0L;
                long sampleCount = 0L;
                int consecutiveReadErrors = 0;

                while (!stopRequested.get()) {
                    long now = System.currentTimeMillis();
                    long elapsedMs = now - sStartedAtMs;
                    long maxMs = maxMinutes * 60_000L;
                    if (!warnFiveMinSent && maxMinutes >= 10 && elapsedMs >= (maxMs - 300_000L)) {
                        warnFiveMinSent = true;
                        updateNotification("Quedan 5 min — toca Detener si terminaste");
                    }
                    if (elapsedMs >= maxMs) {
                        sLastReason = "max_duration";
                        break;
                    }
                    if (userPaused.get() || focusPaused.get()) {
                        lastSpeechMs = now;
                        if (blockOut.size() >= 3200 && hasEnoughDiskSpace()) {
                            double pauseRms = (sampleCount > 0) ? Math.sqrt((double) sumSquares / sampleCount) / 32768.0 : 0.0;
                            if (pauseRms >= SILENCE_RMS_THRESHOLD) {
                                persistEncodedEncryptedBlock(blockOut.toByteArray(), blockStartMs, now);
                            }
                        }
                        blockOut.reset();
                        sumSquares = 0L;
                        sampleCount = 0L;
                        blockStartMs = now;
                        try {
                            if (recorder.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                                recorder.stop();
                            }
                        } catch (Exception ignored) {}
                        Thread.sleep(250L);
                        continue;
                    } else if (recorder.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                        lastSpeechMs = now;
                        blockStartMs = now;
                        try {
                            recorder.startRecording();
                        } catch (Exception ignored) {
                            Thread.sleep(300L);
                            continue;
                        }
                    }
                    if ((now - lastSpeechMs) >= silenceStopMinutes * 60_000L) {
                        sLastReason = "silence_timeout";
                        break;
                    }

                    int n = recorder.read(readBuf, 0, readBuf.length);
                    if (n > 0) {
                        consecutiveReadErrors = 0;
                        blockOut.write(readBuf, 0, n);
                        for (int i = 0; i + 1 < n; i += 2) {
                            short s = (short) ((readBuf[i] & 0xFF) | (readBuf[i + 1] << 8));
                            sumSquares += (long) s * (long) s;
                            sampleCount++;
                        }
                    } else if (n < 0) {
                        consecutiveReadErrors++;
                        Thread.sleep(150L);
                        if (consecutiveReadErrors >= 10) {
                            sLastReason = "mic_read_error";
                            break;
                        }
                        continue;
                    }
                    if ((System.currentTimeMillis() - blockStartMs) >= windowMs && blockOut.size() > 0) {
                        double rms = (sampleCount > 0) ? Math.sqrt((double) sumSquares / sampleCount) / 32768.0 : 0.0;
                        byte[] pcm = blockOut.toByteArray();
                        long bStart = blockStartMs;
                        long bEnd = System.currentTimeMillis();
                        blockOut.reset();
                        blockStartMs = bEnd;
                        sumSquares = 0L;
                        sampleCount = 0L;

                        if (rms < SILENCE_RMS_THRESHOLD) {
                            sSkippedSilent++;
                            continue;
                        }
                        lastSpeechMs = bEnd;
                        if (!hasEnoughDiskSpace()) {
                            sLastReason = "disk_low";
                            break;
                        }
                        persistEncodedEncryptedBlock(pcm, bStart, bEnd);
                        updateNotification(buildStatusText());
                    }
                }
                // Flush final del bloque remanente al detener (no perder últimos 1-7.9 s de habla).
                if (blockOut.size() >= 3200 && hasEnoughDiskSpace()) {
                    double remRms = (sampleCount > 0) ? Math.sqrt((double) sumSquares / sampleCount) / 32768.0 : 0.0;
                    if (remRms >= SILENCE_RMS_THRESHOLD) {
                        persistEncodedEncryptedBlock(blockOut.toByteArray(), blockStartMs, System.currentTimeMillis());
                    }
                }
            } catch (InterruptedException ignored) {
            } catch (SecurityException se) {
                sLastReason = "mic_permission_denied";
                Log.e(TAG, "Mic permission revoked", se);
            } catch (Exception exc) {
                sLastReason = "capture_error";
                Log.e(TAG, "Capture loop error", exc);
            } finally {
                if (recorder != null) {
                    try { recorder.stop(); } catch (Exception ignored) {}
                    try { recorder.release(); } catch (Exception ignored) {}
                }
                workerActive.set(false);
                sRunning = false;
                sPaused = false;
                abandonAudioFocus();
                releaseWakeLock();
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
            }
        }, "RedAudioCaptureWorker");
        captureThread.start();
    }

    private void persistEncodedEncryptedBlock(byte[] pcm16, long startMs, long endMs) {
        File tmpM4a = null;
        try {
            File sessionDir = new File(new File(getCacheDir(), CHUNKS_ROOT_NAME), sSessionId);
            if (!sessionDir.exists()) sessionDir.mkdirs();
            enforceCacheQuota(new File(getCacheDir(), CHUNKS_ROOT_NAME));

            int seq = ++sSeq;
            tmpM4a = File.createTempFile("enc_", ".m4a", getCacheDir());
            encodePcmToM4a(pcm16, tmpM4a);
            byte[] m4aBytes = readAllBytes(tmpM4a);
            if (m4aBytes.length < 256) return;

            byte[] encrypted = encryptAesGcm(m4aBytes);
            double sSec = Math.max(0.0, (startMs - sStartedAtMs) / 1000.0);
            double eSec = Math.max(sSec, (endMs - sStartedAtMs) / 1000.0);
            String fname = String.format(java.util.Locale.US, "c_%05d_%d_%d.enc", seq, Math.round(sSec * 1000), Math.round(eSec * 1000));
            File out = new File(sessionDir, fname);
            try (FileOutputStream fos = new FileOutputStream(out)) {
                fos.write(encrypted);
            }
            sSavedChunks++;
        } catch (Exception exc) {
            Log.e(TAG, "Failed persisting audio chunk", exc);
        } finally {
            if (tmpM4a != null && tmpM4a.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmpM4a.delete();
            }
        }
    }

    private static void encodePcmToM4a(byte[] pcmBytes, File outFile) throws Exception {
        MediaFormat fmt = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, SAMPLE_RATE, 1);
        fmt.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        fmt.setInteger(MediaFormat.KEY_BIT_RATE, BIT_RATE);
        fmt.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384);

        MediaCodec codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
        MediaMuxer muxer = new MediaMuxer(outFile.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        boolean muxStarted = false;
        int trackIndex = -1;
        try {
            codec.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            codec.start();
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            int offset = 0;
            boolean inputDone = false;
            boolean outputDone = false;
            long ptsUs = 0L;
            long encodeDeadlineMs = System.currentTimeMillis() + 15_000L;

            while (!outputDone) {
                if (System.currentTimeMillis() > encodeDeadlineMs) {
                    throw new java.io.IOException("AAC encoder timeout");
                }
                if (!inputDone) {
                    int inIdx = codec.dequeueInputBuffer(10_000L);
                    if (inIdx >= 0) {
                        ByteBuffer inBuf = codec.getInputBuffer(inIdx);
                        if (inBuf != null) {
                            inBuf.clear();
                            if (offset >= pcmBytes.length) {
                                codec.queueInputBuffer(inIdx, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                                inputDone = true;
                            } else {
                                int len = Math.min(inBuf.remaining(), pcmBytes.length - offset);
                                len -= (len % 2);
                                if (len <= 0) {
                                    codec.queueInputBuffer(inIdx, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                                    inputDone = true;
                                } else {
                                    inBuf.put(pcmBytes, offset, len);
                                    codec.queueInputBuffer(inIdx, 0, len, ptsUs, 0);
                                    offset += len;
                                    ptsUs += (long) ((len / 2.0) * 1_000_000.0 / SAMPLE_RATE);
                                }
                            }
                        }
                    }
                }
                int outIdx = codec.dequeueOutputBuffer(info, 10_000L);
                if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    trackIndex = muxer.addTrack(codec.getOutputFormat());
                    muxer.start();
                    muxStarted = true;
                } else if (outIdx >= 0) {
                    ByteBuffer outBuf = codec.getOutputBuffer(outIdx);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) info.size = 0;
                    if (info.size > 0 && muxStarted && outBuf != null) {
                        outBuf.position(info.offset);
                        outBuf.limit(info.offset + info.size);
                        muxer.writeSampleData(trackIndex, outBuf, info);
                    }
                    codec.releaseOutputBuffer(outIdx, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        outputDone = true;
                    }
                }
            }
        } finally {
            try { codec.stop(); } catch (Exception ignored) {}
            try { codec.release(); } catch (Exception ignored) {}
            if (muxStarted) {
                try { muxer.stop(); } catch (Exception ignored) {}
            }
            try { muxer.release(); } catch (Exception ignored) {}
        }
    }

    static SecretKey getOrCreateAesKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return (SecretKey) ks.getKey(KEY_ALIAS, null);
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build();
        kg.init(spec);
        return kg.generateKey();
    }

    private static byte[] encryptAesGcm(byte[] plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, getOrCreateAesKey());
        byte[] iv = c.getIV();
        byte[] ct = c.doFinal(plain);
        ByteBuffer buf = ByteBuffer.allocate(1 + iv.length + ct.length).order(ByteOrder.BIG_ENDIAN);
        buf.put((byte) iv.length);
        buf.put(iv);
        buf.put(ct);
        return buf.array();
    }

    public static byte[] decryptAesGcm(byte[] blob) throws Exception {
        if (blob == null || blob.length < 29) {
            throw new IllegalArgumentException("Corrupt encrypted audio block");
        }
        int ivLen = blob[0] & 0xFF;
        if (ivLen < 12 || ivLen > 16 || blob.length < 1 + ivLen + 16) {
            throw new IllegalArgumentException("Invalid GCM IV length");
        }
        byte[] iv = Arrays.copyOfRange(blob, 1, 1 + ivLen);
        byte[] ct = Arrays.copyOfRange(blob, 1 + ivLen, blob.length);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, getOrCreateAesKey(), new GCMParameterSpec(128, iv));
        return c.doFinal(ct);
    }

    private static byte[] readAllBytes(File f) throws Exception {
        try (FileInputStream fis = new FileInputStream(f); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = fis.read(buf)) >= 0) bos.write(buf, 0, n);
            return bos.toByteArray();
        }
    }

    private boolean hasEnoughDiskSpace() {
        try {
            StatFs sf = new StatFs(getCacheDir().getAbsolutePath());
            return sf.getAvailableBytes() >= MIN_FREE_DISK_BYTES;
        } catch (Exception exc) {
            return true;
        }
    }

    private static void enforceCacheQuota(File root) {
        if (!root.isDirectory()) return;
        java.util.List<File> all = new java.util.ArrayList<>();
        collectFiles(root, all);
        long total = 0L;
        for (File f : all) total += f.length();
        if (total <= MAX_CACHE_BYTES) return;
        all.sort(Comparator.comparingLong(File::lastModified));
        for (File f : all) {
            if (total <= MAX_CACHE_BYTES) break;
            long len = f.length();
            if (f.delete()) total -= len;
        }
    }

    private static void collectFiles(File dir, java.util.List<File> out) {
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File c : children) {
            if (c.isDirectory()) collectFiles(c, out);
            else out.add(c);
        }
    }

    private void requestAudioFocus() {
        if (audioManager == null) return;
        AudioManager.OnAudioFocusChangeListener listener = change -> {
            if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT || change == AudioManager.AUDIOFOCUS_LOSS) {
                focusPaused.set(true);
                sPaused = true;
                lastSpeechMs = System.currentTimeMillis();
                updateNotification("En pausa por llamada/audio");
            } else if (change == AudioManager.AUDIOFOCUS_GAIN && !userPaused.get()) {
                focusPaused.set(false);
                sPaused = false;
                lastSpeechMs = System.currentTimeMillis();
                updateNotification(buildStatusText());
            }
        };
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build())
                    .setOnAudioFocusChangeListener(listener)
                    .build();
            audioManager.requestAudioFocus(focusRequest);
        }
    }

    private void abandonAudioFocus() {
        if (audioManager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
            try { audioManager.abandonAudioFocusRequest(focusRequest); } catch (Exception ignored) {}
            focusRequest = null;
        }
    }

    private void acquireWakeLock() {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm == null) return;
        if (wakeLock == null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RedApp::AudioCaptureLock");
            wakeLock.setReferenceCounted(false);
        }
        if (!wakeLock.isHeld()) {
            wakeLock.acquire((maxMinutes + 5L) * 60_000L);
        }
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            try { wakeLock.release(); } catch (Exception ignored) {}
        }
    }

    private void stopCaptureAndSelf(String msg) {
        stopRequested.set(true);
        updateNotification(msg);
        if (!workerActive.get()) {
            sRunning = false;
            sPaused = false;
            releaseWakeLock();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
        }
    }

    private String buildStatusText() {
        long min = Math.max(0L, (System.currentTimeMillis() - sStartedAtMs) / 60_000L);
        return "Grabando · " + min + "/" + maxMinutes + " min · " + sSavedChunks + " bloques · bat " + currentBatteryPct + "%";
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID, "Captura de Audio Activa", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("Muestra controles de pausa y parada mientras la captura voluntaria está activa.");
                nm.createNotificationChannel(ch);
            }
        }
    }

    private Notification buildNotification(String text) {
        Intent open = new Intent(this, MainActivity.class);
        PendingIntent contentPi = PendingIntent.getActivity(
                this, 420, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent pauseIntent = new Intent(this, RedAudioCaptureService.class)
                .setAction(sPaused ? ACTION_RESUME : ACTION_PAUSE);
        PendingIntent pausePi = PendingIntent.getService(
                this, 421, pauseIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent stopIntent = new Intent(this, RedAudioCaptureService.class).setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(
                this, 422, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("Micrófono activo (opt-in)")
                .setContentText(text)
                .setContentIntent(contentPi)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .addAction(0, sPaused ? "Reanudar" : "Pausar", pausePi)
                .addAction(0, "Detener", stopPi)
                .build();
    }

    private void updateNotification(String text) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIFICATION_ID, buildNotification(text));
    }

    private static int clamp(int v, int lo, int hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    static String sanitizeId(String raw) {
        if (raw == null) return "";
        return raw.replaceAll("[^A-Za-z0-9_-]", "").trim();
    }

    @Override
    public void onDestroy() {
        stopRequested.set(true);
        if (batteryReceiver != null) {
            try { unregisterReceiver(batteryReceiver); } catch (Exception ignored) {}
        }
        abandonAudioFocus();
        releaseWakeLock();
        sRunning = false;
        sPaused = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
