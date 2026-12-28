package com.jose07castro.fleetadminpro;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.Process;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.media.MediaPlayer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;
import android.net.wifi.WifiManager;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.firebase.database.DataSnapshot;
import com.google.firebase.database.DatabaseError;
import com.google.firebase.database.DatabaseReference;
import com.google.firebase.database.FirebaseDatabase;
import com.google.firebase.database.ValueEventListener;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;

/**
 * LocationTrackingService — Persistent Foreground Service (v5.2 - Background Inmortal)
 *
 * CAMBIOS v5.2 (Background fixes):
 *   - Notificación sube de PRIORITY_MIN a PRIORITY_LOW: Android no mata servicios con prioridad baja.
 *   - onTaskRemoved(): usa startForegroundService() en lugar de startService() para Android 12+.
 *   - onLowMemory(): re-adquiere WakeLock si lo soltó por presión de memoria.
 *   - onDestroy(): auto-reinicio via Intent demorado para sobrevivir kills del sistema.
 */
public class LocationTrackingService extends Service implements TextToSpeech.OnInitListener {

    private static final String TAG = "FleetGPS";
    public static final String CHANNEL_ID = "fleet_gps_tracking_silent_v3";
    public static final String ALERT_CHANNEL_ID = "fleet_traffic_alerts_high";
    private static final int NOTIFICATION_ID = 7001;
    private static final int ALERT_NOTIFICATION_ID = 7002;
    private static final String PREFS_NAME = "fleet_gps_prefs";
    public static boolean isAppInForeground = false;
    public static LocationTrackingService instance = null;
    private static long lastSpokenTime = 0;
    private static String lastSpokenText = "";
    private AudioFocusRequest navAudioFocusRequest = null;

    // GPS Config
    private static final long MIN_TIME_MS = 1000;   // 1 segundo (agresivo para evitar suspension del GPS)
    private static final float MIN_DISTANCE_M = 0f;

    // Proximity Config (Radarbot)
    private static final int PROXIMITY_RADIUS_M = 500;  // Radio dinámico base (300m / 500m)
    private static final long COOLDOWN_MS = 15 * 60 * 1000L; // 15 min entre avisos del mismo punto dinámico
    private static final int RADAR_PROXIMITY_RADIUS_M = 300; // 300 metros para fotomultas fijas (conciso)
    private static final long RADAR_COOLDOWN_MS = 15 * 60 * 1000L; // 15 min entre avisos de la misma cámara
    private static final int MIN_MOVING_SPEED_KMH = 5;
    private static final float CLOSE_PASS_THRESHOLD_M = 40.0f;
    private static final float CLOSE_PASS_RECEDING_DELTA_M = 1.5f;
    private static final long PASSED_COOLDOWN_MS = 120000L; // Cooldown estricto de 2 minutos tras pasar la cámara
    private final Map<String, Long> lastRadarAlertTimestamps = new HashMap<>();

    /**
     * Fórmula de Haversine con radio terrestre R = 6371e3 metros (6.371.000m).
     * Prohíbe comparaciones directas de grados decimales para radios de proximidad.
     */
    public static double getDistanceInMeters(double lat1, double lon1, double lat2, double lon2) {
        final double R = 6371e3;
        double phi1 = Math.toRadians(lat1);
        double phi2 = Math.toRadians(lat2);
        double deltaPhi = Math.toRadians(lat2 - lat1);
        double deltaLambda = Math.toRadians(lon2 - lon1);

        double a = Math.sin(deltaPhi / 2.0) * Math.sin(deltaPhi / 2.0) +
                   Math.cos(phi1) * Math.cos(phi2) *
                   Math.sin(deltaLambda / 2.0) * Math.sin(deltaLambda / 2.0);
        double c = 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
        return R * c;
    }

    private static class BgRadarApproach {
        String radarId;
        RosarioRadars.StaticRadar radar;
        int stage; // 300, 150, 120, 90, 60, 30
        float minDistance;
        float lastDistance;
        long startedAt;
        boolean alertadaInicialmente = true;
        long lastSpeedAlertTime = 0L;

        BgRadarApproach(RosarioRadars.StaticRadar radar, float initialDist, int initialStage, long startedAt) {
            this.radarId = radar.id;
            this.radar = radar;
            this.stage = initialStage;
            this.minDistance = initialDist;
            this.lastDistance = initialDist;
            this.startedAt = startedAt;
            this.alertadaInicialmente = true;
            this.lastSpeedAlertTime = 0L;
        }
    }
    private BgRadarApproach activeBgApproach = null;

    // 2. Mapa de estado global persistente fuera de las funciones de escucha (paridad estricta con Web)
    public static class RadarTrackingState {
        public boolean initialAlertFired;
        public boolean initialAlertDone;
        public long initialAlertTime;
        public float distanciaAnterior = 9999f;
        public boolean dismissedByUser = false;
        public long dismissedAt = 0L;
        public boolean safeSpeedBeepsPlayed = false;
        public boolean isOverspeedActive = false;
        public boolean wasOverspeeding = false;
        public long lastOverspeedAlertTime;
        public long lastOverspeedBeepTime = 0L;
        public boolean passedCamera = false;
        public float minDistance = 9999f;
        public int entryRadius = 300;

        public RadarTrackingState(boolean initialAlertFired, long lastOverspeedAlertTime) {
            this.initialAlertFired = initialAlertFired;
            this.initialAlertDone = initialAlertFired;
            this.lastOverspeedAlertTime = lastOverspeedAlertTime;
            this.initialAlertTime = System.currentTimeMillis();
        }
    }

    private static class PassedCooldown {
        final float closedDistance;
        final long timestamp;
        final int entryRadius;

        PassedCooldown(float closedDistance, long timestamp, int entryRadius) {
            this.closedDistance = closedDistance;
            this.timestamp = timestamp;
            this.entryRadius = entryRadius;
        }
    }

    private static final java.util.concurrent.ConcurrentHashMap<String, RadarTrackingState> radarTrackingState = new java.util.concurrent.ConcurrentHashMap<>();
    private static final java.util.concurrent.ConcurrentHashMap<String, PassedCooldown> passedCooldownMap = new java.util.concurrent.ConcurrentHashMap<>();
    private static final java.util.concurrent.ConcurrentHashMap<String, RadarTrackingState> trafficTrackingState = new java.util.concurrent.ConcurrentHashMap<>();
    private ToneGenerator bgToneGen = null;
    private ToneGenerator softBeepGen = null;
    private final LinkedList<Location> recentLocations = new LinkedList<>();

    // State
    private FusedLocationProviderClient fusedLocationClient;
    private LocationCallback locationCallback;
    private LocationManager nativeLocationManager;
    private LocationListener nativeGpsListener;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private LocationDbHelper dbHelper;
    private Handler watchdogHandler;
    private Runnable watchdogRunnable;
    private boolean isTracking = false;
    private boolean isSendingQueue = false;

    // Text To Speech (Radarbot Voice) & Native Audio Player
    private TextToSpeech tts;
    private boolean isTtsInitialized = false;
    private final List<String> pendingSpeakQueue = new ArrayList<>();
    private MediaPlayer mediaPlayer = null;
    public static volatile boolean isVoiceMuted = false;
    public static volatile float alertVolume = 0.85f;
    public static volatile int alertVolumePercent = 85;

    // Estado del turno: el override estilo Uber (subir volumen en modo silencio)
    // SÓLO se activa cuando el chofer tiene un TURNO INICIADO. Fuera de turno se respeta el silencio.
    public static volatile boolean isShiftActive = false;
    private int bgToneGenStream = -1;

    // Override de volumen estilo Uber: aunque el celular esté en silencio/vibración,
    // las alertas suenan por el canal ALARMA con volumen elevado temporalmente.
    private static final int ALERT_STREAM = AudioManager.STREAM_ALARM;
    private static final int ALERT_USAGE = AudioAttributes.USAGE_ALARM;
    private final Object volumeBoostLock = new Object();
    private int savedAlarmVolume = -1;
    private final Handler volumeRestoreHandler = new Handler(Looper.getMainLooper());
    private final Runnable volumeRestoreRunnable = this::restoreAlertVolumeNow;

    // Background Thread
    private HandlerThread serviceThread;
    private Handler serviceHandler;

    // Firebase Direct
    private DatabaseReference dbRef;
    private DatabaseReference alertsRef;
    private DatabaseReference globalAlertsRef;
    private DatabaseReference remoteRestartRef;
    private DatabaseReference remoteRestartAllRef;
    private DatabaseReference remoteRestartPosRef;
    private DatabaseReference serverTimeOffsetRef;
    private volatile long serverTimeOffsetMs = 0L;
    private volatile boolean hasCompletedInitialAlertSync = false;
    private String userId;
    private String driverName;
    private String fleetId;
    private String serverUrl;

    // Heartbeat monitoring
    private long lastHeartbeatTime = 0;
    private Handler heartbeatHandler;
    private Runnable heartbeatRunnable;
    private android.content.BroadcastReceiver gpsStatusReceiver;
    private boolean lastPermissionsOk = true;

    // Data lists for Proximity
    private final List<TrafficAlert> activeAlerts = new ArrayList<>();
    private final Map<String, Long> lastAlertTimestamps = new HashMap<>();
    private final List<String> spokenAlertIds = new ArrayList<>();
    private long serviceStartTime = 0;

    // Last data
    private double lastLat = 0;
    private double lastLng = 0;
    private float lastSpeed = 0;
    private float lastBearing = 0;
    private long lastGPSTimestamp = 0;
    private Location lastKnownLocation = null;

    // Estabilizador del velocímetro
    private float smoothedSpeedKmh = 0f;
    private boolean isSmoothedSpeedInit = false;
    private Location lastCalcLocation = null;

    // Entity for internal alert tracking
    private static class TrafficAlert {
        String id;
        String type;
        double lat;
        double lng;
        String location;
        String originalText;
        long timestamp;
        String audioUrl;
        String authorName;
        String authorId;

        TrafficAlert(String id, String type, double lat, double lng, String location, String originalText, long timestamp, String audioUrl, String authorName, String authorId) {
            this.id = id;
            this.type = type;
            this.lat = lat;
            this.lng = lng;
            this.location = location;
            this.originalText = originalText;
            this.timestamp = timestamp;
            this.audioUrl = audioUrl;
            this.authorName = authorName;
            this.authorId = authorId;
        }
    }

    // ================================================================
    public void onCreate() {
        super.onCreate();
        instance = this;
        Log.i(TAG, "🚀 onCreate() — Inicializando motor GPS Indestructible v5.1");
        serviceStartTime = System.currentTimeMillis();

        createNotificationChannel();

        // Cargar preferencias de volumen independiente y silencio
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        alertVolumePercent = prefs.getInt("alert_volume_percent", 85);
        alertVolume = alertVolumePercent / 100.0f;
        isVoiceMuted = "off".equals(prefs.getString("radarVoice", "on"));
        isShiftActive = prefs.getBoolean("is_shift_active", false);
        try {
            Set<String> savedSpoken = prefs.getStringSet("spoken_alerts_set", null);
            if (savedSpoken != null) {
                synchronized (spokenAlertIds) {
                    spokenAlertIds.addAll(savedSpoken);
                }
            }
        } catch (Exception ignored) {}
        Log.i(TAG, "🔊 [PREFS] Volumen: " + alertVolumePercent + "% | Mute: " + isVoiceMuted + " | Turno activo: " + isShiftActive);

        // 1. Thread de fondo prioritario
        serviceThread = new HandlerThread("GPSServiceThread", Process.THREAD_PRIORITY_URGENT_DISPLAY);
        serviceThread.start();
        serviceHandler = new Handler(serviceThread.getLooper());

        // Inicializar SQLite
        dbHelper = new LocationDbHelper(this);
        try {
            dbHelper.pruneQueue(100); // Limitar la cola a los últimos 100 puntos en el arranque para evitar sobrecarga y batería
        } catch (Exception e) {
            Log.e(TAG, "❌ Error al podar la cola de base de datos:", e);
        }

        // 2. Firebase Database Ref
        try {
            dbRef = FirebaseDatabase.getInstance().getReference("driver_positions");
            dbRef.keepSynced(true);
        } catch (Exception e) {
            Log.e(TAG, "❌ Error al conectar con Firebase:", e);
        }

        // 3. Inicializar TTS
        tts = new TextToSpeech(this, this);
        
        // 4. Inicializar FusedLocation
        fusedLocationClient = LocationServices.getFusedLocationProviderClient(this);

        // Registrar escuchador de GPS
        gpsStatusReceiver = new android.content.BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (android.location.LocationManager.PROVIDERS_CHANGED_ACTION.equals(intent.getAction())) {
                    android.location.LocationManager locationManager = (android.location.LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
                    boolean isGpsEnabled = locationManager.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER);
                    Log.i(TAG, "🔌 [RECEIVER] GPS status changed: isGpsEnabled = " + isGpsEnabled);
                    
                    String eventType = isGpsEnabled ? "gps_activado" : "gps_desactivado";
                    
                    if (isShiftActive) {
                        // Update Firebase immediately only while shift is active
                        updateFirebaseGpsStatus(eventType, isGpsEnabled);
                        // Send alert to server
                        sendEventToServer(eventType);
                        if (!isGpsEnabled) {
                            postUrgentAlertNotification(
                                "🚨 GPS DESACTIVADO EN TURNO",
                                "Encendé la ubicación del teléfono inmediatamente. Tu desconexión quedó registrada en la base."
                            );
                            speakMandatory("Atención. Se desactivó el GPS del teléfono con un turno activo. Encendé la ubicación inmediatamente.");
                        }
                    }
                }
            }
        };
        try {
            android.content.IntentFilter filter = new android.content.IntentFilter(android.location.LocationManager.PROVIDERS_CHANGED_ACTION);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(gpsStatusReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(gpsStatusReceiver, filter);
            }
            Log.i(TAG, "🔌 Registered GPS providers BroadcastReceiver");
        } catch (Exception e) {
            Log.e(TAG, "⚠️ Error registering GPS providers receiver:", e);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Log.i(TAG, "▶️ onStartCommand() — Reforzando persistencia");

        if (intent != null) {
            String intentUserId = intent.getStringExtra("userId");
            String intentDriverName = intent.getStringExtra("driverName");
            String intentFleetId = intent.getStringExtra("fleetId");
            String intentServerUrl = intent.getStringExtra("serverUrl");

            if (intentUserId != null && !intentUserId.isEmpty()) {
                // Arranque NORMAL desde la app — guardar en SharedPreferences
                userId = intentUserId;
                driverName = intentDriverName;
                fleetId = intentFleetId;
                serverUrl = intentServerUrl;
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                SharedPreferences.Editor editor = prefs.edit();
                editor.putString("userId", userId);
                if (driverName != null) editor.putString("driverName", driverName);
                if (fleetId != null) editor.putString("fleetId", fleetId);
                if (serverUrl != null) editor.putString("serverUrl", serverUrl);
                editor.apply();
                Log.i(TAG, "✅ Credenciales recibidas — userId: " + userId + " | serverUrl: " + serverUrl);
            } else {
                // Reinicio del sistema con Intent vacío (onTaskRemoved / onDestroy / START_STICKY)
                // El Intent no es null pero tampoco trae userId → restaurar desde SharedPreferences
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                userId = prefs.getString("userId", userId); // mantener en memoria si ya lo tiene
                driverName = prefs.getString("driverName", driverName != null ? driverName : "Chofer");
                fleetId = prefs.getString("fleetId", fleetId);
                serverUrl = prefs.getString("serverUrl", serverUrl);
                Log.i(TAG, "🔁 Reinicio — userId restaurado desde prefs: " + userId);
            }
        } else {
            // START_STICKY con intent=null — restaurar desde SharedPreferences
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            userId = prefs.getString("userId", null);
            driverName = prefs.getString("driverName", "Chofer");
            fleetId = prefs.getString("fleetId", null);
            serverUrl = prefs.getString("serverUrl", null);
            Log.i(TAG, "🔁 START_STICKY — userId restaurado: " + userId);
        }

        if (intent != null && intent.hasExtra("isShiftActive")) {
            isShiftActive = intent.getBooleanExtra("isShiftActive", false);
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit().putBoolean("is_shift_active", isShiftActive).apply();
            Log.i(TAG, "🚗 [TURNO] isShiftActive recibido en Intent: " + isShiftActive);
        } else {
            isShiftActive = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getBoolean("is_shift_active", isShiftActive);
            Log.i(TAG, "🔁 [TURNO] isShiftActive restaurado desde prefs: " + isShiftActive);
        }

        // Notificación ONGOING fija e indestructible mientras el turno siga activo
        String notifTitle = isShiftActive ? "🔒 Punto Alertas: Turno activo en curso" : "Punto Alertas: Modo Copiloto";
        String notifBody = isShiftActive
            ? "📍 Monitoreando ruta GPS en tiempo real (Servicio permanente)"
            : "🛡️ Alertas de tránsito y fotomultas activas";
        Notification notification = buildNotification(notifTitle, notifBody);

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (SecurityException se) {
            Log.w(TAG, "⚠️ SecurityException en startForeground(LOCATION), usando fallback sin tipo:", se);
            try {
                startForeground(NOTIFICATION_ID, notification);
            } catch (Exception eFallback) {
                Log.e(TAG, "❌ Error fatal startForeground fallback:", eFallback);
            }
        } catch (Exception e) {
            Log.e(TAG, "⚠️ Error startForeground:", e);
            try {
                startForeground(NOTIFICATION_ID, notification);
            } catch (Exception ignored) {}
        }

        acquireWakeLock();

        instance = this;
        long gpsAgeMs = (lastGPSTimestamp > 0) ? (System.currentTimeMillis() - lastGPSTimestamp) : Long.MAX_VALUE;
        if (!isTracking || lastGPSTimestamp == 0 || gpsAgeMs > 15000L) {
            stopLocationUpdates();
            startLocationUpdates();
            isTracking = true;
            requestImmediateGpsFix();
        }

        // Siempre escuchar alertas globales de tránsito (con o sin flota)
        startTrafficAlertsListener();

        startWatchdog();

        // Iniciar pings periódicos
        startHeartbeatTimer();

        if (isShiftActive) {
            scheduleKeepAliveAlarmStatic(this, 60000L);
        }

        return START_STICKY; // El sistema lo reinicia si muere
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        Log.i(TAG, "📱 onTaskRemoved() — Tarea cerrada desde recientes. El servicio continúa activo en segundo plano (stopWithTask=false / START_STICKY).");

        try {
            acquireWakeLock();
            try {
                FirebaseDatabase.getInstance().goOnline();
            } catch (Exception ignored) {}

            // Con stopWithTask="false" y START_STICKY, este ForegroundService permanece vivo automáticamente
            // en segundo plano con su notificación ONGOING activa mientras el chofer trabaja con Uber/DiDi.
            updateStatusNotification();

            // Preservar estado IN_PROGRESS y latido inmediato en Firebase si el turno está activo
            if (isShiftActive && serviceHandler != null && dbRef != null && userId != null && !userId.isEmpty()) {
                serviceHandler.post(() -> {
                    try {
                        long nowMs = System.currentTimeMillis();
                        Map<String, Object> aliveData = new HashMap<>();
                        aliveData.put("status", "active");
                        aliveData.put("shift_status", "IN_PROGRESS");
                        aliveData.put("last_heartbeat", nowMs);
                        aliveData.put("last_heartbeat_gap", null);
                        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
                        aliveData.put("updated_at", sdf.format(new Date(nowMs)));
                        dbRef.child(userId).updateChildren(aliveData);
                        lastHeartbeatTime = nowMs;
                        Log.i(TAG, "🛡️ Estado 'active' / 'IN_PROGRESS' preservado en Firebase tras onTaskRemoved");
                    } catch (Exception e) {
                        Log.e(TAG, "❌ Error actualizando Firebase en onTaskRemoved:", e);
                    }
                });
            }
        } catch (Exception e) {
            Log.e(TAG, "⚠️ Error en onTaskRemoved handler:", e);
        }

        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        Log.w(TAG, "⛔ onDestroy() — El servicio está siendo destruido");
        if (instance == this) instance = null;
        isTracking = false;
        try { stopLocationUpdates(); } catch (Exception ignored) {}
        try { releaseWakeLock(); } catch (Exception ignored) {}
        
        if (mediaPlayer != null) {
            try { mediaPlayer.stop(); mediaPlayer.release(); } catch (Exception ignored) {}
            mediaPlayer = null;
        }
        if (tts != null) {
            try { tts.stop(); tts.shutdown(); } catch (Exception ignored) {}
            tts = null;
            isTtsInitialized = false;
        }
        // Si el servicio muere en medio de una alerta, devolver el volumen original del usuario
        try {
            volumeRestoreHandler.removeCallbacks(volumeRestoreRunnable);
            restoreAlertVolumeNow();
        } catch (Exception ignored) {}
        
        // Desregistrar receptor GPS de forma segura
        try {
            if (gpsStatusReceiver != null) {
                unregisterReceiver(gpsStatusReceiver);
            }
        } catch (Exception ignored) {}
        
        // Detener timer de latidos
        try {
            if (heartbeatHandler != null && heartbeatRunnable != null) {
                heartbeatHandler.removeCallbacks(heartbeatRunnable);
            }
        } catch (Exception ignored) {}

        // Detener vigilante
        try {
            if (watchdogHandler != null && watchdogRunnable != null) {
                watchdogHandler.removeCallbacks(watchdogRunnable);
            }
        } catch (Exception ignored) {}

        // Limpiar overlay y listeners de Firebase
        try {
            hideFloatingOverlay();
        } catch (Exception ignored) {}
        try {
            if (globalAlertsRef != null && alertsListener != null) {
                globalAlertsRef.removeEventListener(alertsListener);
            }
            if (alertsRef != null && fleetAlertsListener != null) {
                alertsRef.removeEventListener(fleetAlertsListener);
            }
            if (remoteRestartRef != null) {
                remoteRestartRef.removeEventListener(remoteRestartListener);
            }
            if (remoteRestartAllRef != null) {
                remoteRestartAllRef.removeEventListener(remoteRestartListener);
            }
            if (remoteRestartPosRef != null) {
                remoteRestartPosRef.removeEventListener(remoteRestartListener);
            }
        } catch (Exception ignored) {}

        // Detener hilo de servicio
        try {
            if (serviceThread != null) {
                serviceThread.quitSafely();
            }
        } catch (Exception ignored) {}

        // 🛡️ BLINDAJE ANTI-MUERTE EN TURNO: Si el turno sigue activo cuando el sistema o el usuario
        // intenta matar el servicio, programar resurrección inmediata en 3 segundos vía AlarmManager.
        // Si NO hay turno activo, quitar explícitamente la notificación fija para no dejar procesos visibles.
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            boolean shiftStillActive = isShiftActive || prefs.getBoolean("is_shift_active", false);
            String savedUserId = (userId != null && !userId.isEmpty()) ? userId : prefs.getString("userId", null);
            if (shiftStillActive && savedUserId != null && !savedUserId.isEmpty()) {
                Log.w(TAG, "🛡️ [KEEPALIVE] Servicio destruido con turno activo! Programando resurrección en 3s...");
                scheduleKeepAliveAlarmStatic(this, 3000L);
                if (dbRef != null) {
                    Map<String, Object> stopData = new HashMap<>();
                    stopData.put("last_service_stop_ms", System.currentTimeMillis());
                    stopData.put("last_service_stop_reason", "service_destroyed_in_shift");
                    dbRef.child(savedUserId).updateChildren(stopData);
                }
            } else {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        stopForeground(STOP_FOREGROUND_REMOVE);
                    } else {
                        stopForeground(true);
                    }
                } catch (Exception ignored) {}
                try {
                    NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                    if (nm != null) {
                        nm.cancel(NOTIFICATION_ID);
                    }
                } catch (Exception ignored) {}
            }
        } catch (Exception e) {
            Log.e(TAG, "Error en resurrección/cierre de onDestroy: " + e.getMessage());
        }

        super.onDestroy();
    }

    @Override
    public void onLowMemory() {
        super.onLowMemory();
        // Fix v5.2: bajo presión de memoria, Android puede soltar el WakeLock.
        // Re-adquirirlo asegura que el CPU no entre en deep sleep mientras rastreamos.
        Log.w(TAG, "💾 onLowMemory() — Re-adquiriendo WakeLock bajo presión de memoria");
        if (isTracking) {
            releaseWakeLock();
            acquireWakeLock();
        }
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ================================================================
    // GPS NATIVO REFORZADO
    // ================================================================

    private void startLocationUpdates() {
        // 1. Google Play Services Fused Location Client
        LocationRequest locationRequest = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 1000)
            .setMinUpdateIntervalMillis(1000)
            .setMaxUpdateDelayMillis(0)  // Sin batching — entrega inmediata de cada punto GPS
            .setMinUpdateDistanceMeters(MIN_DISTANCE_M)
            .setWaitForAccurateLocation(false)
            .build();

        locationCallback = new LocationCallback() {
            @Override
            public void onLocationResult(@NonNull LocationResult locationResult) {
                for (Location location : locationResult.getLocations()) {
                    processNewLocation(location);
                }
            }
        };

        try {
            fusedLocationClient.requestLocationUpdates(locationRequest, locationCallback, serviceHandler.getLooper());
            Log.i(TAG, "✅ Motor Fused GPS Activo (Fondo)");
        } catch (SecurityException e) {
            Log.e(TAG, "❌ Permisos GPS denegados en FusedLocation");
        } catch (Exception e) {
            Log.e(TAG, "⚠️ Error iniciando FusedLocation updates:", e);
        }

        // 2. Hardware GPS nativo directo (LocationManager.GPS_PROVIDER + NETWORK_PROVIDER)
        // Redundancia crítica: si Google Play Services se congela bajo uso intensivo de Uber/DiDi,
        // el chip de hardware continúa enviando fixes directos.
        try {
            if (nativeLocationManager == null) {
                nativeLocationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            }
            if (nativeLocationManager != null && nativeGpsListener == null) {
                nativeGpsListener = new LocationListener() {
                    @Override
                    public void onLocationChanged(@NonNull Location location) {
                        processNewLocation(location);
                    }
                    @Override
                    public void onProviderEnabled(@NonNull String provider) {
                        Log.i(TAG, "🛰️ [NATIVO] Proveedor habilitado: " + provider);
                    }
                    @Override
                    public void onProviderDisabled(@NonNull String provider) {
                        Log.w(TAG, "⚠️ [NATIVO] Proveedor deshabilitado: " + provider);
                    }
                };

                if (nativeLocationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    nativeLocationManager.requestLocationUpdates(
                        LocationManager.GPS_PROVIDER,
                        1000L,
                        0f,
                        nativeGpsListener,
                        serviceHandler.getLooper()
                    );
                    Log.i(TAG, "✅ [NATIVO] GPS_PROVIDER registrado directamente al chip");
                }

                if (nativeLocationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                    nativeLocationManager.requestLocationUpdates(
                        LocationManager.NETWORK_PROVIDER,
                        2000L,
                        0f,
                        nativeGpsListener,
                        serviceHandler.getLooper()
                    );
                    Log.i(TAG, "✅ [NATIVO] NETWORK_PROVIDER registrado como respaldo");
                }
            }
        } catch (SecurityException e) {
            Log.e(TAG, "❌ Permisos denegados para LocationManager nativo");
        } catch (Exception e) {
            Log.e(TAG, "⚠️ Error registrando LocationManager nativo:", e);
        }
    }

    public void requestImmediateGpsFix() {
        try {
            if (fusedLocationClient == null) {
                fusedLocationClient = LocationServices.getFusedLocationProviderClient(this);
            }
            if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED
                && checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                return;
            }
            fusedLocationClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, null)
                .addOnSuccessListener(location -> {
                    if (location != null) {
                        Log.i(TAG, "🎯 [IMMEDIATE-FIX] Coordenada fresca recibida: " + location.getLatitude() + ", " + location.getLongitude());
                        processNewLocation(location);
                    }
                });
            if (lastGPSTimestamp == 0) {
                fusedLocationClient.getLastLocation()
                    .addOnSuccessListener(location -> {
                        if (location != null && lastGPSTimestamp == 0) {
                            Log.i(TAG, "📍 [LAST-FIX] Semilla inicial de última ubicación conocida: " + location.getLatitude() + ", " + location.getLongitude());
                            processNewLocation(location);
                        }
                    });
            }
        } catch (Exception e) {
            Log.w(TAG, "⚠️ Error solicitando fix GPS inmediato: " + e.getMessage());
        }
    }

    private void stopLocationUpdates() {
        if (fusedLocationClient != null && locationCallback != null) {
            try {
                fusedLocationClient.removeLocationUpdates(locationCallback);
            } catch (Exception ignored) {}
        }
        if (nativeLocationManager != null && nativeGpsListener != null) {
            try {
                nativeLocationManager.removeUpdates(nativeGpsListener);
            } catch (Exception ignored) {}
            nativeGpsListener = null;
        }
    }

    private void processNewLocation(Location location) {
        if (location == null) return;

        // Descartar fixes con precisión excesivamente pobre (> 45m) si ya se cuenta con una posición válida
        if (location.hasAccuracy() && location.getAccuracy() > 45.0f && lastKnownLocation != null) {
            return;
        }

        // Descartar fixes más viejos que el último conocido
        if (lastKnownLocation != null) {
            long timeDiff = location.getTime() - lastKnownLocation.getTime();
            if (timeDiff < -1000) {
                return;
            }
        }

        lastKnownLocation = location;
        lastLat = location.getLatitude();
        lastLng = location.getLongitude();

        // Estabilización del velocímetro:
        // a) Priorizar valor de hardware nativo 'coords.speed' provisto por chip GPS
        float rawSpeedKmh = -1f;
        boolean hardwareSpeedReported = location.hasSpeed();

        if (hardwareSpeedReported) {
            float hwSpeed = location.getSpeed();
            if (hwSpeed >= 0f) {
                rawSpeedKmh = hwSpeed * 3.6f;
            }
        }

        // b) Detección de reposo o cálculo Haversine de desplazamiento
        if (lastCalcLocation != null) {
            long timeDeltaMs = location.getTime() - lastCalcLocation.getTime();
            float timeDeltaSec = timeDeltaMs / 1000f;
            float distMeters = lastCalcLocation.distanceTo(location);

            // Si el vehículo se desplazó menos de 3.5m entre evaluaciones:
            // Es ruido de jitter / deriva estacionaria con el auto detenido.
            if (timeDeltaSec >= 1.0f && distMeters < 3.5f) {
                rawSpeedKmh = 0f;
            } else if (!hardwareSpeedReported && timeDeltaSec >= 1.5f && timeDeltaSec <= 15.0f) {
                boolean accuracyOk = !location.hasAccuracy() || location.getAccuracy() <= 30.0f;
                boolean prevAccuracyOk = !lastCalcLocation.hasAccuracy() || lastCalcLocation.getAccuracy() <= 30.0f;

                if (accuracyOk && prevAccuracyOk) {
                    float calculatedKmh = (distMeters / timeDeltaSec) * 3.6f;
                    if (calculatedKmh <= 180f) {
                        rawSpeedKmh = calculatedKmh;
                    }
                }
            }
        }

        if (lastCalcLocation == null || (location.getTime() - lastCalcLocation.getTime() >= 1500)) {
            lastCalcLocation = new Location(location);
        }

        // c) Suavizado y decaimiento exponencial (EMA)
        if (rawSpeedKmh >= 0f) {
            if (!isSmoothedSpeedInit) {
                smoothedSpeedKmh = rawSpeedKmh;
                isSmoothedSpeedInit = true;
            } else {
                smoothedSpeedKmh = (0.35f * rawSpeedKmh) + (0.65f * smoothedSpeedKmh);
            }
        } else {
            // FIX CRÍTICO: Si no hay velocidad calculable (sensor sin señal de velocidad),
            // decaer la velocidad hacia 0 para que NUNCA quede congelada en movimiento
            smoothedSpeedKmh = smoothedSpeedKmh * 0.5f;
        }

        // d) Umbral de reposo: Si < 3.5 km/h, fijar en 0 km/h para eliminar ruido estacionario
        if (smoothedSpeedKmh < 3.5f) {
            smoothedSpeedKmh = 0f;
        }

        lastSpeed = smoothedSpeedKmh;
        Float reliable = getReliableBearing(location);
        lastBearing = (reliable != null) ? reliable : -1.0f;
        lastGPSTimestamp = System.currentTimeMillis();

        // 1. Radarbot Engine protegido contra excepciones
        try {
            checkProximityToAlerts(location);
        } catch (Throwable t) {
            Log.w(TAG, "⚠️ Error no fatal en checkProximityToAlerts:", t);
        }

        // 2. Firebase Direct / SQLite Queue (Asíncrono en serviceHandler) — SÓLO mientras haya turno activo ('IN_PROGRESS')
        if (isShiftActive && serviceHandler != null) {
            serviceHandler.post(() -> {
                try {
                    int battery = getBatteryLevel();
                    SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                    sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
                    String timestamp = sdf.format(new Date());

                    if (isNetworkAvailable()) {
                        sendQueuedLocations();
                        float pushBearing = lastBearing >= 0 ? lastBearing : 0f;
                        pushSingleToFirebaseAsync(lastLat, lastLng, lastSpeed, pushBearing, battery, timestamp, "native_foreground_v5_1", (error, ref) -> {
                            if (error != null && serviceHandler != null && dbHelper != null) {
                                serviceHandler.post(() -> {
                                    try {
                                        dbHelper.enqueueLocation(lastLat, lastLng, lastSpeed, pushBearing, battery, timestamp);
                                        Log.i(TAG, "💾 Firebase falló. Encolando posición actual. Cola: " + dbHelper.getQueueSize());
                                        updateStatusNotification();
                                    } catch (Throwable ignored) {}
                                });
                            }
                        });
                    } else if (dbHelper != null) {
                        float queueBearing = lastBearing >= 0 ? lastBearing : 0f;
                        dbHelper.enqueueLocation(lastLat, lastLng, lastSpeed, queueBearing, battery, timestamp);
                        Log.i(TAG, "💾 Sin red. Encolando posición actual. Cola: " + dbHelper.getQueueSize());
                    }
                } catch (Throwable t) {
                    Log.w(TAG, "⚠️ Error no fatal despachando GPS a Firebase:", t);
                }
            });
        }

        // 3. UI Sync (WebView)
        sendToWebView(lastLat, lastLng, lastSpeed, lastBearing);

        // 4. Update Notification
        updateStatusNotification();
    }

    // ================================================================
    // RADARBOT ENGINE (Proximity Check)
    // ================================================================

    private String getDriverFirstName() {
        if (driverName != null && !driverName.trim().isEmpty() && !driverName.equalsIgnoreCase("Chofer")) {
            String first = driverName.trim().split("\\s+")[0];
            if (first.length() > 1 && !first.equalsIgnoreCase("Usuario")) {
                return Character.toUpperCase(first.charAt(0)) + first.substring(1).toLowerCase();
            }
        }
        return "";
    }

    /**
     * Obtiene el rumbo real de desplazamiento vehicular.
     * Si no hay sensor nativo o la velocidad es baja, calcula el vector contra un punto previo (10m - 75m).
     */
    private Float getReliableBearing(Location currentLocation) {
        if (currentLocation == null) return null;
        long now = System.currentTimeMillis();

        synchronized (recentLocations) {
            recentLocations.addLast(new Location(currentLocation));
            while (recentLocations.size() > 8 || (recentLocations.size() > 1 && (now - recentLocations.getFirst().getTime()) > 15000)) {
                recentLocations.removeFirst();
            }

            // 1. Si el sensor o GPS nativo reporta bearing (>= 0, incluye Norte 0.0) y velocidad de marcha >= 8 km/h (2.2 m/s)
            if (currentLocation.hasBearing() && currentLocation.getBearing() >= 0.0f && currentLocation.getSpeed() >= 2.2f) {
                return currentLocation.getBearing();
            }

            // 2. Vector geodésico entre el punto actual y un punto anterior con separación suficiente (10m a 75m)
            for (int i = recentLocations.size() - 2; i >= 0; i--) {
                Location prev = recentLocations.get(i);
                float dist = prev.distanceTo(currentLocation);
                long timeDiff = Math.abs(currentLocation.getTime() - prev.getTime());
                if (dist >= 10.0f && dist <= 75.0f && timeDiff <= 15000) {
                    float calculated = prev.bearingTo(currentLocation);
                    if (calculated < 0) calculated += 360.0f;
                    return calculated;
                }
            }
        }
        return null;
    }

    /**
     * Estructura del resultado de evaluación vectorial del corredor.
     */
    private static class CorridorResult {
        boolean aligned;
        float angleDiff;
        double crossTrack;
        double alongTrack;

        CorridorResult(boolean aligned, float angleDiff, double crossTrack, double alongTrack) {
            this.aligned = aligned;
            this.angleDiff = angleDiff;
            this.crossTrack = crossTrack;
            this.alongTrack = alongTrack;
        }
    }

    /**
     * Algoritmo de vector de avance y corredor estricto para fotomultas en Android:
     * a) Rumbo de avance (Heading): orientación real del desplazamiento
     * b) Ángulo hacia la cámara (Bearing): cono frontal < 30°
     * c) Desviación lateral (Cross-Track Distance): descarte absoluto si > 35m (calles paralelas)
     * d) Distancia frontal (Along-Track Distance): proyección en línea de marcha
     * e) Sentido de circulación: rechazo de mano contraria o perpendiculares
     */

    private boolean isColectoraRadar(RosarioRadars.StaticRadar radar) {
        if (radar == null) return false;
        if (radar.strictCorridor) return true;
        String nameLower = radar.name != null ? radar.name.toLowerCase(java.util.Locale.ROOT) : "";
        String descLower = radar.desc != null ? radar.desc.toLowerCase(java.util.Locale.ROOT) : "";
        return nameLower.contains("colectora") || descLower.contains("colectora");
    }

    private boolean isVehicleOnRadarStreet(Location carLoc, Float carBearing, RosarioRadars.StaticRadar radar) {
        if (radar == null || carBearing == null) return true;

        // A) Rumbos explícitos asignados al radar (ej: Circunvalación en Ovidio Lagos/Uriburu, Bv. Seguí, Colectora Sorrento)
        if (radar.validHeadings != null && radar.validHeadings.length > 0) {
            for (int h : radar.validHeadings) {
                float diff = Math.abs(carBearing - h) % 360.0f;
                if (diff > 180.0f) diff = 360.0f - diff;
                if (diff <= 35.0f) {
                    return true;
                }
            }
            return false;
        }

        // B) Si el nombre o descripción menciona Circunvalación pero no tenía validHeadings explícito:
        // No aplicar a cámaras de colectora/lateral para no confundirlas con la calzada central de Circunvalación.
        if (!isColectoraRadar(radar) && (radar.name.contains("Circunvalación") || (radar.desc != null && radar.desc.contains("Circunvalación")))) {
            int[] circHeadings = getCircunvalacionHeadings(radar.lat, radar.lng);
            for (int h : circHeadings) {
                float diff = Math.abs(carBearing - h) % 360.0f;
                if (diff > 180.0f) diff = 360.0f - diff;
                if (diff <= 35.0f) {
                    return true;
                }
            }
            return false;
        }

        return true;
    }

    private int[] getCircunvalacionHeadings(double lat, double lng) {
        // Sector Sur-Este (Ovidio Lagos, Uriburu, Ayacucho): orientación NW-SE (~135° / 315°)
        if (lat < -32.990) {
            return new int[]{135, 315};
        }
        // Sector Sur-Oeste (Pellegrini, 27 de Febrero): orientación WSW-ENE (~65° / 245°)
        if (lat >= -32.990 && lat < -32.960 && lng < -60.700) {
            return new int[]{65, 245};
        }
        // Sector Oeste (Eva Perón / Córdoba): orientación NNW-SSE (~340° / 160°)
        if (lat >= -32.960 && lat < -32.920 && lng < -60.710) {
            return new int[]{340, 160};
        }
        // Sector Norte (Baigorria): orientación N-S (~175° / 355°)
        return new int[]{175, 355};
    }

    private static final java.util.regex.Pattern ROUTE_OR_KM_PATTERN = java.util.regex.Pattern.compile(
        "\\b(RN|RP|AU|A0\\d*|AO\\d*|ruta(\\s+nacional|\\s+provincial)?|autopista|circunvalaci[oó]n|km\\.?|kil[oó]metro)\\b",
        java.util.regex.Pattern.CASE_INSENSITIVE
    );

    private boolean isRouteOrHighwayRadar(RosarioRadars.StaticRadar radar) {
        if (radar == null) return false;
        String combined = ((radar.name != null ? radar.name : "") + " " + (radar.desc != null ? radar.desc : "")).trim();
        return ROUTE_OR_KM_PATTERN.matcher(combined).find();
    }

    private String formatDistanceSpeech(int distMeters) {
        if (distMeters >= 950) {
            double km = Math.round((distMeters / 1000.0) * 10.0) / 10.0;
            if (Math.abs(km - 1.0) < 0.05) return "1 kilómetro";
            if (km == Math.floor(km)) return ((int) km) + " kilómetros";
            return String.format(Locale.US, "%.1f kilómetros", km);
        }
        int distRounded = Math.max(20, Math.round(distMeters / 10.0f) * 10);
        return distRounded + " metros";
    }

    private String formatRadarSpeechName(String name) {
        if (name == null || name.trim().isEmpty()) return "cruce con cámara";
        return name
            .replaceAll("(?i)\\bBv\\.\\s*", "Bulevar ")
            .replaceAll("(?i)\\bAv\\.\\s*", "Avenida ")
            .replaceAll("(?i)\\bRN\\s*", "Ruta ")
            .replaceAll("(?i)\\bRP\\s*", "Ruta ")
            .replaceAll("(?i)\\bAU\\s*", "Autopista ")
            .replaceAll("(?i)\\bkm\\s*", "kilómetro ")
            .replaceAll("(?i)\\s*-\\s*(Sur-Norte|Norte-Sur|Este-Oeste|Oeste-Este)", "")
            .replaceAll("\\s*\\([^)]*\\)", "")
            .trim();
    }

    private CorridorResult evaluateCorridor(Location carLoc, Float reliableBearing, RosarioRadars.StaticRadar radar, float distance) {
        if (reliableBearing == null) {
            return new CorridorResult(false, 180f, 999.0, -999.0);
        }

        // 1. REGLA ESTRICTA DE CORREDOR / CALZADA DEL RADAR:
        // Si el radar está en Circunvalación o tiene calzada específica (ej. Bv. Seguí),
        // SOLO alertar si el vehículo circula en el rumbo de esa arteria.
        // Descarta totalmente a vehículos en calles transversales como Ovidio Lagos o Uriburu.
        if (radar != null && !isVehicleOnRadarStreet(carLoc, reliableBearing, radar)) {
            return new CorridorResult(false, 180f, 999.0, -999.0);
        }

        // 1b. Exclusión de calzada central paralela (ej: cámara en Colectora Este vs Av. Circunvalación).
        // Si el vehículo circula paralelo en sentido N/S al oeste del límite de colectora, descartar.
        if (radar != null && !Double.isNaN(radar.minParallelLng)) {
            float diffNorth = Math.abs(reliableBearing - 0.0f) % 360.0f;
            if (diffNorth > 180.0f) diffNorth = 360.0f - diffNorth;
            float diffSouth = Math.abs(reliableBearing - 180.0f) % 360.0f;
            if (diffSouth > 180.0f) diffSouth = 360.0f - diffSouth;
            if ((diffNorth <= 45.0f || diffSouth <= 45.0f) && carLoc.getLongitude() < radar.minParallelLng) {
                return new CorridorResult(false, 180f, 999.0, -999.0);
            }
        }

        Location targetLoc = new Location("");
        targetLoc.setLatitude(radar.lat);
        targetLoc.setLongitude(radar.lng);
        float targetBearing = carLoc.bearingTo(targetLoc);
        if (targetBearing < 0) targetBearing += 360.0f;

        float angleDiff = Math.abs(reliableBearing - targetBearing) % 360.0f;
        if (angleDiff > 180.0f) angleDiff = 360.0f - angleDiff;

        // b & e) Ángulo hacia la cámara: SOLO aproximación frontal menor a 30°
        // Descarta mano contraria (dif > 150°) y calles transversales/perpendiculares
        if (angleDiff >= 30.0f) {
            return new CorridorResult(false, angleDiff, 999.0, -999.0);
        }

        double rad = Math.toRadians(angleDiff);
        // c) Desviación lateral (Cross-Track Distance): distancia perpendicular al vector de marcha.
        // Si el vehículo está a más de 35 metros hacia los lados (calle paralela), DESCARTAR por completo.
        double crossTrack = distance * Math.abs(Math.sin(rad));
        if (crossTrack > 35.0) {
            return new CorridorResult(false, angleDiff, crossTrack, -999.0);
        }

        // d) Distancia frontal (Along-Track Distance): proyectada a lo largo del rumbo de marcha
        double alongTrack = distance * Math.cos(rad);

        return new CorridorResult(true, angleDiff, crossTrack, alongTrack);
    }

    private boolean isCorridorAligned(Location carLoc, Float reliableBearing, RosarioRadars.StaticRadar radar, float distance) {
        CorridorResult cr = evaluateCorridor(carLoc, reliableBearing, radar, distance);
        return cr.aligned;
    }

    private void playBgProximityTone(int distanceStage) {
        // Alerta obligatoria de fotomulta (override Uber solo si está en turno)
        try {
            int streamType = isShiftActive ? ALERT_STREAM : AudioManager.STREAM_NOTIFICATION;
            if (isShiftActive) {
                boostAlertVolume();
                scheduleAlertVolumeRestore();
            }
            if (bgToneGen == null || bgToneGenStream != streamType) {
                if (bgToneGen != null) {
                    try { bgToneGen.release(); } catch (Exception ignored) {}
                }
                bgToneGen = new ToneGenerator(streamType, 100);
                bgToneGenStream = streamType;
            }
            if (distanceStage <= 35) {
                bgToneGen.startTone(ToneGenerator.TONE_PROP_BEEP2, 130);
            } else if (distanceStage <= 65) {
                bgToneGen.startTone(ToneGenerator.TONE_PROP_BEEP, 100);
            } else if (distanceStage <= 95) {
                bgToneGen.startTone(ToneGenerator.TONE_PROP_BEEP, 80);
            } else { // 120m
                bgToneGen.startTone(ToneGenerator.TONE_PROP_ACK, 70);
            }
        } catch (Exception e) {
            Log.w(TAG, "bgToneGen error: " + e.getMessage());
        }
    }

    /**
     * Emite únicamente 2 bips cortos y suaves de confirmación de "velocidad segura" (<= speedLimit).
     */
    private void playSafeSpeedBeeps() {
        try {
            if (softBeepGen == null) {
                softBeepGen = new ToneGenerator(AudioManager.STREAM_NOTIFICATION, 35);
            }
            softBeepGen.startTone(ToneGenerator.TONE_PROP_BEEP, 55);
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                try {
                    if (softBeepGen != null) {
                        softBeepGen.startTone(ToneGenerator.TONE_PROP_ACK, 65);
                    }
                } catch (Exception ignored) {}
            }, 130L);
        } catch (Exception e) {
            Log.w(TAG, "softBeepGen error: " + e.getMessage());
        }
    }

    /**
     * Pulso sonoro mientras persista el exceso de velocidad (> speedLimit).
     */
    private void playOverspeedBeep() {
        try {
            int streamType = isShiftActive ? ALERT_STREAM : AudioManager.STREAM_NOTIFICATION;
            if (isShiftActive) {
                boostAlertVolume();
                scheduleAlertVolumeRestore();
            }
            if (bgToneGen == null || bgToneGenStream != streamType) {
                if (bgToneGen != null) {
                    try { bgToneGen.release(); } catch (Exception ignored) {}
                }
                bgToneGen = new ToneGenerator(streamType, 80);
                bgToneGenStream = streamType;
            }
            bgToneGen.startTone(ToneGenerator.TONE_PROP_BEEP2, 105);
        } catch (Exception e) {
            Log.w(TAG, "playOverspeedBeep error: " + e.getMessage());
        }
    }

    private void playBgPassedTone() {
        try {
            int streamType = isShiftActive ? ALERT_STREAM : AudioManager.STREAM_NOTIFICATION;
            if (isShiftActive) {
                boostAlertVolume();
                scheduleAlertVolumeRestore();
            }
            if (bgToneGen == null || bgToneGenStream != streamType) {
                if (bgToneGen != null) {
                    try { bgToneGen.release(); } catch (Exception ignored) {}
                }
                bgToneGen = new ToneGenerator(streamType, 100);
                bgToneGenStream = streamType;
            }
            bgToneGen.startTone(ToneGenerator.TONE_PROP_PROMPT, 150);
        } catch (Exception e) {}
    }

    private void speakRadarConcise(RosarioRadars.StaticRadar radar, int actualDistanceMeters, int currentSpeedKmH) {
        String firstName = getDriverFirstName();
        String prefix = !firstName.isEmpty() ? firstName + ", " : "";
        String distPhrase = formatDistanceSpeech(actualDistanceMeters);
        String message;
        // En rutas/autopistas o radares con referencia de km, NO leer ruta ni km para evitar confusión
        if (isRouteOrHighwayRadar(radar)) {
            message = String.format(Locale.getDefault(),
                "%satención, fotomulta a %s, máxima %d.",
                prefix, distPhrase, radar.speedLimit);
        } else {
            String locationName = formatRadarSpeechName(radar.name);
            message = String.format(Locale.getDefault(),
                "%sfoto multa en %s a %s, máxima %d.",
                prefix, locationName, distPhrase, radar.speedLimit);
        }
        Log.i(TAG, "📷 [RADAR NATIVO-MANDATORY] Primer aviso único (" + actualDistanceMeters + "m): \"" + message + "\"");
        wakeScreenForAlert();
        // Eliminar cualquier notificación heads-up previa para que nunca tape el overlay transparente grande
        cancelUrgentAlertNotification();
        speakMandatory(message);

        // Cartel flotante transparente grande sobre GPS / Uber / DiDi
        String overlayType = "COMUNAL_CUESTIONADO".equals(radar.tipoHomologacion) ? "radar_cuestionado" : "radar";
        showFloatingOverlay(radar.id, overlayType, radar.name, radar.desc != null ? radar.desc : "Control de velocidad",
                radar.speedLimit, currentSpeedKmH, actualDistanceMeters, message);
    }

    private void checkProximityToAlerts(Location myLocation) {
        if (myLocation == null) return;

        // Si la aplicación está en primer plano, el módulo JS (CopilotModule) se encarga de la voz y HUD
        if (isAppInForeground) {
            return;
        }

        // VALIDACIÓN DE PRECISIÓN GPS: descartar fijaciones con error > 50 metros
        if (myLocation.hasAccuracy() && myLocation.getAccuracy() > 50.0f) {
            Log.w(TAG, "📡 [RADAR NATIVO] Precisión GPS insuficiente (" + myLocation.getAccuracy() + "m > 50m). Proximidad descartada.");
            return;
        }

        try {
            final long now = System.currentTimeMillis();
            Float reliableBearing = (lastBearing >= 0) ? lastBearing : getReliableBearing(myLocation);

            // Conversión estricta de m/s a km/h: speedKmh = (speed || 0) * 3.6
            final float rawSpeedMs = myLocation.hasSpeed() ? Math.max(0f, myLocation.getSpeed()) : -1f;
            final float speedKmhFloat = (rawSpeedMs >= 0f)
                    ? (rawSpeedMs * 3.6f)
                    : ((lastSpeed > 0f && (now - lastGPSTimestamp) < 5000L) ? lastSpeed : 0f);
            final int speedKmh = (speedKmhFloat < 3.0f) ? 0 : Math.round(speedKmhFloat);

            // Limpiar cooldowns post-cruce solo cuando hayan transcurrido >= 2 minutos completos
            for (java.util.Map.Entry<String, PassedCooldown> cdEntry : passedCooldownMap.entrySet()) {
                String cId = cdEntry.getKey();
                PassedCooldown cd = cdEntry.getValue();
                if (cd == null || (now - cd.timestamp) >= PASSED_COOLDOWN_MS) {
                    passedCooldownMap.remove(cId);
                }
            }

            // =========================================================================
            // 1. EVALUAR RADARES ACTIVOS EN SEGUIMIENTO (`initialAlertFired = true`)
            // =========================================================================
            RosarioRadars.StaticRadar activeCamera = null;
            RadarTrackingState activeState = null;
            float activeDist = Float.MAX_VALUE;

            for (java.util.Map.Entry<String, RadarTrackingState> entry : radarTrackingState.entrySet()) {
                String rId = entry.getKey();
                RadarTrackingState state = entry.getValue();
                if (state == null || (!state.initialAlertFired && !state.initialAlertDone)) {
                    radarTrackingState.remove(rId);
                    continue;
                }

                RosarioRadars.StaticRadar camera = RosarioRadars.BY_ID.get(rId);
                if (camera == null) {
                    radarTrackingState.remove(rId);
                    continue;
                }

                float distanciaActual = (float) getDistanceInMeters(
                        myLocation.getLatitude(), myLocation.getLongitude(), camera.lat, camera.lng);

                if (state.distanciaAnterior <= 0f || state.distanciaAnterior > 9000f) {
                    state.distanciaAnterior = distanciaActual;
                }

                // 📍 REGLA 3: AUTO-CIERRE INMEDIATO AL CRUZAR O ALEJARSE DE LA CÁMARA:
                // - Ángulo entre rumbo del vehículo y cámara > 90° (cámara quedó detrás)
                // - Distancia aumentando tras haber estado a < 40 m
                // - Aumento neto > 10 m respecto al punto más cercano
                float angleToCamera = -1.0f;
                if (reliableBearing != null && speedKmh >= MIN_MOVING_SPEED_KMH) {
                    Location camLoc = new Location("radar");
                    camLoc.setLatitude(camera.lat);
                    camLoc.setLongitude(camera.lng);
                    float targetBearing = myLocation.bearingTo(camLoc);
                    if (targetBearing < 0f) targetBearing += 360.0f;
                    float diff = Math.abs(reliableBearing - targetBearing) % 360.0f;
                    angleToCamera = diff > 180.0f ? 360.0f - diff : diff;
                }
                boolean cameraBehindByAngle = (angleToCamera > 90.0f);
                boolean recedingAfterClosePass = (state.distanciaAnterior < CLOSE_PASS_THRESHOLD_M && distanciaActual > state.distanciaAnterior + CLOSE_PASS_RECEDING_DELTA_M);
                boolean recedingGeneral = (distanciaActual > state.distanciaAnterior + 10.0f);

                if (cameraBehindByAngle || recedingAfterClosePass || recedingGeneral) {
                    Log.i(TAG, "📍 [RADAR NATIVO] Auto-cierre al cruzar/alejarse de " + camera.name +
                            ": dist=" + Math.round(distanciaActual) + "m, min=" + Math.round(state.distanciaAnterior) +
                            "m, ang=" + Math.round(angleToCamera) + "°");
                    passedCooldownMap.put(rId, new PassedCooldown(distanciaActual, now, state.entryRadius));
                    radarTrackingState.remove(rId);
                    stopAllAudio();
                    cancelUrgentAlertNotification();
                    if (activeOverlayView != null && (activeOverlayRadarId == null || rId.equals(activeOverlayRadarId))) {
                        hideFloatingOverlay();
                    }
                    continue;
                }

                // Margen máximo de limpieza (> 580m)
                if (distanciaActual > 580.0f) {
                    radarTrackingState.remove(rId);
                    if (rId.equals(activeOverlayRadarId)) {
                        hideFloatingOverlay();
                    }
                    continue;
                }

                // Actualizar punto más cercano alcanzado
                if (distanciaActual < state.distanciaAnterior) {
                    state.distanciaAnterior = distanciaActual;
                }

                int entryRadius = state.entryRadius > 0 ? state.entryRadius : ((camera.speedLimit >= 80) ? 500 : 300);
                if (distanciaActual <= entryRadius + 25f && distanciaActual < activeDist) {
                    activeDist = distanciaActual;
                    activeCamera = camera;
                    activeState = state;
                }
            }

            // 🧠 REGLA 2: EVALUACIÓN DINÁMICA DE VELOCIDAD EN CICLOS POST-AVISO
            if (activeCamera != null && activeState != null) {
                final RosarioRadars.StaticRadar cam = activeCamera;
                final RadarTrackingState st = activeState;
                final int distRounded = Math.max(0, Math.round(activeDist));
                final int speedLimit = cam.speedLimit;
                final String overlayType = "COMUNAL_CUESTIONADO".equals(cam.tipoHomologacion) ? "radar_cuestionado" : "radar";

                // Vehículo detenido (< 5 km/h): cortar audio y ocultar overlay sin seguir insistiendo
                if (speedKmh < MIN_MOVING_SPEED_KMH) {
                    st.isOverspeedActive = false;
                    stopAllAudio();
                    cancelUrgentAlertNotification();
                    if (activeOverlayView != null && (activeOverlayRadarId == null || cam.id.equals(activeOverlayRadarId))) {
                        hideFloatingOverlay();
                    }
                    return;
                }

                if (speedKmh <= speedLimit) {
                    // a) Silenciar inmediatamente la alarma continua de exceso de velocidad
                    if (st.isOverspeedActive) {
                        st.isOverspeedActive = false;
                        stopAllAudio();
                    }

                    // b) Emitir únicamente 2 bips cortos/suaves de confirmación de "velocidad segura"
                    boolean initialVoiceFinished = (now - st.initialAlertTime) >= 3200L;
                    if (!st.safeSpeedBeepsPlayed && (st.wasOverspeeding || (initialVoiceFinished && speedKmh >= 5))) {
                        st.safeSpeedBeepsPlayed = true;
                        playSafeSpeedBeeps();
                    }

                    // c) Si el usuario cerró el cartel con la 'X', NO volver a mostrarlo
                    if (st.dismissedByUser) {
                        if (cam.id.equals(activeOverlayRadarId)) {
                            hideFloatingOverlay();
                        }
                    } else {
                        showFloatingOverlay(cam.id, overlayType, cam.name,
                                cam.desc != null ? cam.desc : "Control de velocidad",
                                speedLimit, speedKmh, distRounded, lastFloatingAudioMessage);
                    }
                } else {
                    // speedKmh > camera.speedLimit: mantener activa la advertencia de exceso hasta desacelerar
                    st.isOverspeedActive = true;
                    st.wasOverspeeding = true;
                    st.safeSpeedBeepsPlayed = false;

                    boolean recentlyDismissed = st.dismissedByUser && (now - st.dismissedAt < 5000L);
                    if (!recentlyDismissed) {
                        showFloatingOverlay(cam.id, overlayType, cam.name,
                                cam.desc != null ? cam.desc : "Control de velocidad",
                                speedLimit, speedKmh, distRounded, lastFloatingAudioMessage);
                    }

                    boolean afterInitialSpeech = (now - st.initialAlertTime) >= 2800L;
                    if (afterInitialSpeech && (now - st.lastOverspeedBeepTime >= 3500L)) {
                        st.lastOverspeedBeepTime = now;
                        playOverspeedBeep();
                    }

                    if (now - st.lastOverspeedAlertTime >= 10000L) {
                        st.lastOverspeedAlertTime = now;
                        speakMandatory("Reduce la velocidad, vas muy rápido", !afterInitialSpeech);
                    }
                }
                return;
            }

            // =========================================================================
            // 2. BUSCAR NUEVA DETECCIÓN DE CÁMARA DENTRO DEL RADIO (300m / 500m)
            // =========================================================================
            // Si el vehículo está detenido (< 5 km/h), NO disparar nuevas alertas de fotomulta
            if (speedKmh < MIN_MOVING_SPEED_KMH) {
                return;
            }

            RosarioRadars.StaticRadar bestRadar = null;
            float bestDist = Float.MAX_VALUE;
            int bestRadius = 300;

            for (RosarioRadars.StaticRadar radar : RosarioRadars.ALL_RADARS) {
                if (radarTrackingState.containsKey(radar.id) || passedCooldownMap.containsKey(radar.id)) {
                    continue;
                }

                float dist = (float) getDistanceInMeters(
                        myLocation.getLatitude(), myLocation.getLongitude(), radar.lat, radar.lng);
                boolean isColectora = isColectoraRadar(radar);
                int detectionRadius = (!isColectora && (radar.speedLimit >= 80 || speedKmh > 75)) ? 500 : 300;

                if (dist <= detectionRadius) {
                    boolean validApproach = false;
                    if (reliableBearing != null) {
                        CorridorResult cr = evaluateCorridor(myLocation, reliableBearing, radar, dist);
                        validApproach = cr.aligned && cr.alongTrack >= 12.0 && cr.alongTrack <= detectionRadius;
                    } else if (!isColectora && speedKmh >= MIN_MOVING_SPEED_KMH) {
                        validApproach = true;
                    }

                    if (validApproach && dist < bestDist) {
                        bestDist = dist;
                        bestRadar = radar;
                        bestRadius = detectionRadius;
                    }
                }
            }

            if (bestRadar != null) {
                boolean isOverspeed = speedKmh > bestRadar.speedLimit;
                RadarTrackingState newState = new RadarTrackingState(true, isOverspeed ? now : 0L);
                newState.initialAlertFired = true;
                newState.initialAlertDone = true;
                newState.initialAlertTime = now;
                newState.distanciaAnterior = bestDist;
                newState.entryRadius = bestRadius;
                newState.isOverspeedActive = isOverspeed;
                newState.wasOverspeeding = isOverspeed;
                newState.lastOverspeedBeepTime = isOverspeed ? now : 0L;
                radarTrackingState.put(bestRadar.id, newState);

                speakRadarConcise(bestRadar, Math.round(bestDist), speedKmh);

                if (isOverspeed) {
                    final String targetRadarId = bestRadar.id;
                    new Handler(Looper.getMainLooper()).postDelayed(() -> {
                        RadarTrackingState currentSt = radarTrackingState.get(targetRadarId);
                        if (currentSt != null && currentSt.isOverspeedActive && !isAppInForeground) {
                            speakMandatory("Reduce la velocidad, vas muy rápido", true);
                        }
                    }, 1800L);
                }
                return;
            }

            // =========================================================================
            // 3. ALERTAS DINÁMICAS DE TRÁNSITO EN VIVO (Policía, operativos, etc.)
            // =========================================================================
            if (!activeAlerts.isEmpty()) {
                synchronized (activeAlerts) {
                    for (TrafficAlert alert : activeAlerts) {
                        if ((driverName != null && alert.authorName != null && driverName.trim().equalsIgnoreCase(alert.authorName.trim())) ||
                            (userId != null && alert.authorId != null && userId.trim().equalsIgnoreCase(alert.authorId.trim()))) {
                            continue;
                        }

                        float distance = (float) getDistanceInMeters(myLocation.getLatitude(), myLocation.getLongitude(),
                                                                   alert.lat, alert.lng);

                        final float radioAlerta = (speedKmh > 60) ? 500.0f : 300.0f;
                        if (distance <= radioAlerta) {
                            RadarTrackingState trState = trafficTrackingState.get(alert.id);
                            if (trState == null) {
                                trState = new RadarTrackingState(false, 0L);
                                trState.distanciaAnterior = distance;
                                trafficTrackingState.put(alert.id, trState);
                            }

                            // Auto-cierre al cruzar/alejarse de alerta dinámica (> 90°, tras < 40m o > +10m)
                            float angleToAlert = -1.0f;
                            if (reliableBearing != null && speedKmh >= MIN_MOVING_SPEED_KMH) {
                                Location alertLoc = new Location("alert");
                                alertLoc.setLatitude(alert.lat);
                                alertLoc.setLongitude(alert.lng);
                                float alertBearing = myLocation.bearingTo(alertLoc);
                                if (alertBearing < 0f) alertBearing += 360.0f;
                                float diff = Math.abs(reliableBearing - alertBearing) % 360.0f;
                                angleToAlert = diff > 180.0f ? 360.0f - diff : diff;
                            }
                            if ((angleToAlert > 90.0f) ||
                                    (trState.distanciaAnterior < CLOSE_PASS_THRESHOLD_M && distance > trState.distanciaAnterior + CLOSE_PASS_RECEDING_DELTA_M) ||
                                    (distance > trState.distanciaAnterior + 10.0f)) {
                                trafficTrackingState.remove(alert.id);
                                stopAllAudio();
                                if (alert.id != null && alert.id.equals(activeOverlayRadarId)) {
                                    hideFloatingOverlay();
                                }
                                continue;
                            }
                            if (distance < trState.distanciaAnterior) {
                                trState.distanciaAnterior = distance;
                            }

                            if (speedKmh < MIN_MOVING_SPEED_KMH) {
                                if (alert.id != null && alert.id.equals(activeOverlayRadarId)) {
                                    hideFloatingOverlay();
                                }
                                continue;
                            }

                            if (speedKmh < 7 && distance < 70.0f) {
                                continue;
                            }

                            long lastTime = lastAlertTimestamps.getOrDefault(alert.id, 0L);
                            if (now - lastTime > COOLDOWN_MS) {
                                lastAlertTimestamps.put(alert.id, now);
                                trState.initialAlertFired = true;
                                trState.dismissedByUser = false;
                                speakProximityWarning(alert, distance, speedKmh);
                            } else if (trState.initialAlertFired && !trState.dismissedByUser && alert.id != null && alert.id.equals(activeOverlayRadarId)) {
                                updateOverlayLiveViews(0, speedKmh, Math.round(distance), null);
                            }
                        } else if (distance > 1000.0f) {
                            lastAlertTimestamps.remove(alert.id);
                            trafficTrackingState.remove(alert.id);
                        }
                    }
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "⚠️ Error capturado en checkProximityToAlerts (background):", t);
        }
    }

    private void speakProximityWarning(TrafficAlert alert, float distance, int currentSpeedKmH) {
        String typeLabel = "control policial";
        if (alert.type != null) {
            switch (alert.type) {
                case "police": case "checkpoint": typeLabel = "control policial"; break;
                case "radar": typeLabel = "radar de velocidad"; break;
                case "helicopter": typeLabel = "operativo sanitario de helicóptero"; break;
                case "traffic": typeLabel = "congestión de tráfico"; break;
                case "accident": typeLabel = "accidente en la vía"; break;
                case "municipal": typeLabel = "control de tránsito municipal"; break;
                default: typeLabel = "alerta de tránsito"; break;
            }
        }

        String loc = alert.location != null ? alert.location.replace(" y ", " esquina ") : "";
        String first = getDriverFirstName();
        String prefix = !first.isEmpty() ? first + ", " : "";

        int distRound = Math.round(distance / 50.0f) * 50;
        if (distRound <= 50) distRound = 50;
        String distPhrase = (distRound <= 70) ? "en el lugar" : "a " + distRound + " metros";

        String message;
        if (!loc.isEmpty() && !loc.toLowerCase().contains("desconocida")) {
            message = String.format(Locale.getDefault(), "%sAtención, %s %s en %s.", prefix, typeLabel, distPhrase, loc);
        } else {
            message = String.format(Locale.getDefault(), "%sAtención, %s %s.", prefix, typeLabel, distPhrase);
        }
        Log.i(TAG, "🚨 [PROXIMITY-ALERT] Advertencia dinámica: " + message);
        boolean hasOverlayPerm = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this);
        if (hasOverlayPerm) {
            cancelUrgentAlertNotification();
        } else {
            postUrgentAlertNotification("🚨 " + typeLabel.toUpperCase(), message);
        }
        wakeScreenForAlert();
        speak(message);

        // Cartel flotante transparente grande sobre otras apps (Uber/DiDi/Waze)
        showFloatingOverlay(alert.id, alert.type != null ? alert.type : "traffic",
                alert.location != null ? alert.location : "Alerta de Tránsito",
                alert.originalText != null ? alert.originalText : typeLabel,
                0, currentSpeedKmH, Math.round(distance), message);
    }

    // ================================================================
    // TRAFFIC ALERTS LISTENER (Firebase)
    // ================================================================

    private Double getDoubleValue(DataSnapshot snapshot) {
        Object val = snapshot.getValue();
        if (val == null) return null;
        if (val instanceof Number) {
            return ((Number) val).doubleValue();
        }
        if (val instanceof String) {
            try {
                return Double.parseDouble((String) val);
            } catch (NumberFormatException e) {
                Log.w(TAG, "⚠️ Failed to parse double from string: " + val);
                return null;
            }
        }
        return null;
    }

    private Long getLongValue(DataSnapshot snapshot) {
        Object val = snapshot.getValue();
        if (val == null) return null;
        if (val instanceof Number) {
            return ((Number) val).longValue();
        }
        if (val instanceof String) {
            try {
                return Long.parseLong((String) val);
            } catch (NumberFormatException e) {
                Log.w(TAG, "⚠️ Failed to parse long from string: " + val);
                return null;
            }
        }
        return null;
    }

    private String getStringValue(DataSnapshot snapshot) {
        Object val = snapshot.getValue();
        if (val == null) return null;
        return val.toString();
    }

    private void markAlertSpoken(String id) {
        if (id == null || id.isEmpty()) return;
        synchronized (spokenAlertIds) {
            if (!spokenAlertIds.contains(id)) {
                spokenAlertIds.add(id);
                if (spokenAlertIds.size() > 200) {
                    spokenAlertIds.remove(0);
                }
                try {
                    SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                    prefs.edit().putStringSet("spoken_alerts_set", new HashSet<>(spokenAlertIds)).apply();
                } catch (Exception ignored) {}
            }
        }
    }

    private boolean isAlertSpoken(String id) {
        if (id == null || id.isEmpty()) return false;
        synchronized (spokenAlertIds) {
            return spokenAlertIds.contains(id);
        }
    }

    private final Map<String, TrafficAlert> activeAlertsMap = new java.util.concurrent.ConcurrentHashMap<>();
    private final Map<String, TrafficAlert> globalAlertsMap = new java.util.concurrent.ConcurrentHashMap<>();
    private final Map<String, TrafficAlert> fleetAlertsMap = new java.util.concurrent.ConcurrentHashMap<>();
    private final Map<String, Long> spokenLocationCooldown = new java.util.concurrent.ConcurrentHashMap<>();
    private static final long LOCATION_COOLDOWN_MS = 3 * 60 * 1000L; // 3 minutos de cooldown para misma ubicación
    private static long lastAudioPlayTimestamp = 0;
    private static String lastAudioPlayUrl = "";

    private void updateAlertsFromSnapshot(DataSnapshot snapshot, String source) {
        if (snapshot == null) return;
        long now = System.currentTimeMillis() + serverTimeOffsetMs;
        int loadedCount = 0;

        Map<String, TrafficAlert> freshAlertsMap = new java.util.concurrent.ConcurrentHashMap<>();

        for (DataSnapshot child : snapshot.getChildren()) {
            try {
                String id = child.getKey();
                String type = getStringValue(child.child("type"));
                Double lat = getDoubleValue(child.child("lat"));
                Double lng = getDoubleValue(child.child("lng"));
                String location = getStringValue(child.child("location"));
                String originalText = getStringValue(child.child("originalText"));
                Long timestamp = getLongValue(child.child("timestamp"));
                String status = getStringValue(child.child("status"));
                Long expiresAt = getLongValue(child.child("expiresAt"));
                String audioUrl = getStringValue(child.child("audioUrl"));
                String authorName = getStringValue(child.child("authorName"));
                String authorId = getStringValue(child.child("authorId"));

                // Si el conductor actual es quien envió la alerta, silenciarla inmediatamente
                if ((driverName != null && authorName != null && driverName.trim().equalsIgnoreCase(authorName.trim())) ||
                    (userId != null && authorId != null && userId.trim().equalsIgnoreCase(authorId.trim()))) {
                    markAlertSpoken(id);
                    continue;
                }

                boolean validCoord = lat != null && lng != null && !(Math.abs(lat) < 0.001 && Math.abs(lng) < 0.001);
                if (validCoord && "active".equals(status) && (expiresAt == null || expiresAt > now)) {
                    TrafficAlert alert = new TrafficAlert(
                        id,
                        type,
                        lat,
                        lng,
                        location != null ? location : "",
                        originalText != null ? originalText : "",
                        timestamp != null ? timestamp : 0L,
                        audioUrl != null ? audioUrl : "",
                        authorName != null ? authorName : "",
                        authorId != null ? authorId : ""
                    );
                    freshAlertsMap.put(id, alert);
                    loadedCount++;

                    // [CRITICAL SHIELD] Alerta reciente usando tiempo corregido por .info/serverTimeOffset.
                    // Si el servicio acaba de iniciar, admitir alertas nuevas dentro de los últimos 3 minutos (180s)
                    // para no perder avisos emitidos justo antes de abrir/reanudar la app o por FCM.
                    long ageMs = alert.timestamp > 0 ? (now - alert.timestamp) : 0L;
                    long adjustedServiceStart = serviceStartTime + serverTimeOffsetMs;
                    boolean isRecentInStartupWindow = (ageMs >= -120000L && ageMs <= 180000L);
                    boolean isNewOrRecent = alert.timestamp > 0
                        && (ageMs >= -120000L && ageMs <= 600000L)
                        && (alert.timestamp >= adjustedServiceStart - 30000L || hasCompletedInitialAlertSync || isRecentInStartupWindow);

                    // Cooldown por ubicación/tipo para evitar que 2 alertas con distinto id disparen doble aviso
                    String locKey = (location != null ? location : "") + "_" + (type != null ? type : "");
                    String normKey = locKey.toLowerCase().replaceAll("[^a-z0-9]", "");
                    Long lastSpokenLoc = !normKey.isEmpty() ? spokenLocationCooldown.get(normKey) : null;
                    boolean isLocInCooldown = (lastSpokenLoc != null && (now - lastSpokenLoc) < LOCATION_COOLDOWN_MS);

                    if (isNewOrRecent && !isAlertSpoken(id) && !isLocInCooldown) {
                        markAlertSpoken(id);
                        if (!normKey.isEmpty()) {
                            spokenLocationCooldown.put(normKey, now);
                        }
                        boolean hasValidGps = (Math.abs(lastLat) > 0.001 && Math.abs(lastLng) > 0.001);
                        double dist = hasValidGps ? getDistanceInMeters(lastLat, lastLng, lat, lng) : 0.0;
                        // Cobertura completa de 50 km (50.000 metros) para todo el Departamento Rosario y localidades vecinas
                        if (!hasValidGps || dist <= 50000.0) {
                            Log.i(TAG, "📢 [ALERTA DEPARTAMENTO ROSARIO] Nueva alerta en cobertura (" + Math.round(dist) + "m): " + location);
                            speakImmediateAlert(alert);
                        } else {
                            Log.i(TAG, "📍 [ALERTA FUERA DE DPTO] Descartada por distancia (" + Math.round(dist) + "m > 50km): " + location);
                        }
                    } else if (!isAlertSpoken(id)) {
                        // Alerta antigua, histórica o en cooldown: marcarla para que nunca se reproduzca en bucle
                        markAlertSpoken(id);
                    }
                }
            } catch (Exception e) {
                Log.e(TAG, "❌ [ALERTS] Error parsing alert child: " + child.getKey(), e);
            }
        }
        hasCompletedInitialAlertSync = true;

        if ("global".equals(source)) {
            globalAlertsMap.clear();
            globalAlertsMap.putAll(freshAlertsMap);
        } else if ("fleet".equals(source)) {
            fleetAlertsMap.clear();
            fleetAlertsMap.putAll(freshAlertsMap);
        } else {
            globalAlertsMap.putAll(freshAlertsMap);
        }

        synchronized (activeAlerts) {
            activeAlertsMap.clear();
            activeAlertsMap.putAll(globalAlertsMap);
            activeAlertsMap.putAll(fleetAlertsMap);
            activeAlerts.clear();
            activeAlerts.addAll(activeAlertsMap.values());
        }
        Log.i(TAG, "🔔 [ALERTS] Snapshot parsed (" + source + ": " + loadedCount + " items). Total in memory: " + activeAlerts.size());
    }

    private final ValueEventListener alertsListener = new ValueEventListener() {
        @Override
        public void onDataChange(@NonNull DataSnapshot snapshot) {
            updateAlertsFromSnapshot(snapshot, "global");
        }

        @Override
        public void onCancelled(@NonNull DatabaseError error) {
            Log.w(TAG, "📡 [ALERTS] Global listener cancelled: " + error.getMessage());
        }
    };

    private final ValueEventListener fleetAlertsListener = new ValueEventListener() {
        @Override
        public void onDataChange(@NonNull DataSnapshot snapshot) {
            updateAlertsFromSnapshot(snapshot, "fleet");
        }

        @Override
        public void onCancelled(@NonNull DatabaseError error) {
            Log.w(TAG, "📡 [ALERTS] Fleet listener cancelled: " + error.getMessage());
        }
    };

    private final ValueEventListener serverTimeOffsetListener = new ValueEventListener() {
        @Override
        public void onDataChange(@NonNull DataSnapshot snapshot) {
            Long offset = getLongValue(snapshot);
            if (offset != null) {
                serverTimeOffsetMs = offset;
            }
        }

        @Override
        public void onCancelled(@NonNull DatabaseError error) {}
    };

    public static void syncActiveAlertsFromJs() {
        if (instance != null) {
            instance.syncActiveAlertsNow();
        }
    }

    public void syncActiveAlertsNow() {
        Log.i(TAG, "🔄 [ALERTS] syncActiveAlertsNow() — reconectando Firebase y consultando operativos activos");
        try {
            FirebaseDatabase.getInstance().goOnline();
        } catch (Exception ignored) {}
        if (serviceHandler != null) {
            serviceHandler.post(() -> {
                try {
                    if (globalAlertsRef != null) {
                        globalAlertsRef.addListenerForSingleValueEvent(alertsListener);
                    }
                    if (alertsRef != null) {
                        alertsRef.addListenerForSingleValueEvent(fleetAlertsListener);
                    }
                } catch (Exception e) {
                    Log.w(TAG, "⚠️ [ALERTS] Error en syncActiveAlertsNow:", e);
                }
            });
        }
    }

    private void startTrafficAlertsListener() {
        Log.i(TAG, "📡 [ALERTS] startTrafficAlertsListener. fleetId: " + fleetId);
        try {
            FirebaseDatabase.getInstance().goOnline();
        } catch (Exception ignored) {}

        try {
            if (serverTimeOffsetRef != null) {
                serverTimeOffsetRef.removeEventListener(serverTimeOffsetListener);
            }
            serverTimeOffsetRef = FirebaseDatabase.getInstance().getReference(".info/serverTimeOffset");
            serverTimeOffsetRef.addValueEventListener(serverTimeOffsetListener);
        } catch (Exception ignored) {}

        // Escuchador de conectividad interna de Firebase para auto-reconexión agresiva
        try {
            DatabaseReference connectedRef = FirebaseDatabase.getInstance().getReference(".info/connected");
            connectedRef.addValueEventListener(new ValueEventListener() {
                @Override
                public void onDataChange(@NonNull DataSnapshot snapshot) {
                    Boolean connected = snapshot.getValue(Boolean.class);
                    boolean isConnected = connected != null && connected;
                    Log.i(TAG, "📡 [FIREBASE-STATE] .info/connected = " + isConnected);
                    if (!isConnected && isTracking) {
                        if (serviceHandler != null) {
                            serviceHandler.postDelayed(() -> {
                                try {
                                    if (isTracking) {
                                        FirebaseDatabase.getInstance().goOnline();
                                    }
                                } catch (Exception ignored) {}
                            }, 1500);
                        }
                    }
                }

                @Override
                public void onCancelled(@NonNull DatabaseError error) {}
            });
        } catch (Exception e) {
            Log.w(TAG, "⚠️ Error agregando listener .info/connected:", e);
        }

        if (alertsRef != null) {
            Log.i(TAG, "📡 [ALERTS] Removing previous fleet database listener");
            alertsRef.removeEventListener(fleetAlertsListener);
        }
        if (globalAlertsRef != null) {
            Log.i(TAG, "📡 [ALERTS] Removing previous global database listener");
            globalAlertsRef.removeEventListener(alertsListener);
        }

        try {
            globalAlertsRef = FirebaseDatabase.getInstance().getReference("global_traffic_alerts");
            globalAlertsRef.keepSynced(true);
            globalAlertsRef.addValueEventListener(alertsListener);
            Log.i(TAG, "📡 [ALERTS] Listening on global_traffic_alerts (keepSynced=true)");
        } catch (Exception e) {
            Log.e(TAG, "❌ Error escuchando global_traffic_alerts:", e);
        }

        if (fleetId != null && !fleetId.isEmpty()) {
            try {
                alertsRef = FirebaseDatabase.getInstance().getReference("fleets").child(fleetId).child("traffic_alerts");
                alertsRef.keepSynced(true);
                alertsRef.addValueEventListener(fleetAlertsListener);
                Log.i(TAG, "📡 [ALERTS] Listening on fleets/" + fleetId + "/traffic_alerts");
            } catch (Exception e) {
                Log.e(TAG, "❌ Error escuchando fleet traffic_alerts:", e);
            }
        }

        // Listener de reinicio / actualización remota AISLADO por usuario en rutas abiertas de Firebase RTDB
        // (fleets/{fleetId}/remote_commands/{userId}/force_reload y driver_positions/{userId}/remote_command)
        try {
            if (remoteRestartRef != null) {
                remoteRestartRef.removeEventListener(remoteRestartListener);
                remoteRestartRef = null;
            }
            if (remoteRestartAllRef != null) {
                remoteRestartAllRef.removeEventListener(remoteRestartListener);
                remoteRestartAllRef = null;
            }
            if (remoteRestartPosRef != null) {
                remoteRestartPosRef.removeEventListener(remoteRestartListener);
                remoteRestartPosRef = null;
            }
            SharedPreferences rolePrefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String savedRole = rolePrefs.getString("userRole", "");
            boolean isAdminRole = "owner".equalsIgnoreCase(savedRole) || "titular".equalsIgnoreCase(savedRole);
            String effectiveFleetId = (fleetId != null && !fleetId.trim().isEmpty()) ? fleetId.trim() : "-OnPd8HaV1VZWBnYQQX7";

            if (userId != null && !userId.trim().isEmpty()) {
                String cleanUid = userId.trim();
                remoteRestartRef = FirebaseDatabase.getInstance()
                    .getReference("fleets").child(effectiveFleetId).child("remote_commands").child(cleanUid).child("force_reload");
                remoteRestartRef.keepSynced(true);
                remoteRestartRef.addValueEventListener(remoteRestartListener);

                remoteRestartPosRef = FirebaseDatabase.getInstance()
                    .getReference("driver_positions").child(cleanUid).child("remote_command");
                remoteRestartPosRef.keepSynced(true);
                remoteRestartPosRef.addValueEventListener(remoteRestartListener);

                if (!isAdminRole) {
                    remoteRestartAllRef = FirebaseDatabase.getInstance()
                        .getReference("fleets").child(effectiveFleetId).child("remote_commands").child("all").child("force_reload");
                    remoteRestartAllRef.keepSynced(true);
                    remoteRestartAllRef.addValueEventListener(remoteRestartListener);
                }
                Log.i(TAG, "🔄 [REMOTE-RESTART] Escuchando fleets/" + effectiveFleetId + "/remote_commands/" + cleanUid + " y driver_positions/" + cleanUid + "/remote_command (adminRole=" + isAdminRole + ")");
            } else {
                Log.i(TAG, "ℹ️ [REMOTE-RESTART] userId vacío en LocationTrackingService; sin suscripción remota.");
            }
        } catch (Exception e) {
            Log.w(TAG, "⚠️ Error registrando listener remoteRestartRef: " + e.getMessage());
        }
    }

    private final ValueEventListener remoteRestartListener = new ValueEventListener() {
        @Override
        public void onDataChange(@NonNull DataSnapshot snapshot) {
            try {
                if (!snapshot.exists()) return;
                Object tsObj = snapshot.child("timestamp").getValue();
                if (tsObj == null) return;
                long cmdTs = Long.parseLong(String.valueOf(tsObj));
                long nowMs = System.currentTimeMillis();

                // Solo reaccionar a órdenes activas con estado 'pending' (ignorar 'executed' y órdenes antiguas >15 min)
                String cmdStatus = snapshot.child("status").getValue(String.class);
                if (cmdStatus == null || !"pending".equalsIgnoreCase(cmdStatus.trim())) return;
                if (nowMs - cmdTs > 15 * 60 * 1000L) return;

                if (userId == null || userId.trim().isEmpty()) return;
                String cleanUid = userId.trim();

                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                String roleCheck = prefs.getString("userRole", "");
                boolean isAdminRole = "owner".equalsIgnoreCase(roleCheck) || "titular".equalsIgnoreCase(roleCheck);

                String targetId = snapshot.child("targetDriverId").getValue(String.class);
                String targetFleetUserId = snapshot.child("targetFleetUserId").getValue(String.class);
                String targetName = snapshot.child("targetDriverName").getValue(String.class);
                if (targetId == null || targetId.trim().isEmpty()) return;
                if ("all".equalsIgnoreCase(targetId.trim()) && isAdminRole) return;
                if (!"all".equalsIgnoreCase(targetId.trim())) {
                    boolean idMatched = targetId.equals(cleanUid) || (targetFleetUserId != null && targetFleetUserId.equals(cleanUid));
                    boolean nameMatched = (driverName != null && targetName != null && driverName.trim().equalsIgnoreCase(targetName.trim()));
                    if (!idMatched && !nameMatched) {
                        return;
                    }
                }
                long lastHandled = prefs.getLong("last_remote_restart_ts", 0L);
                if (cmdTs <= lastHandled) return;

                // Si la app está en primer plano con WebView activo, delegar a JS para respetar protección de formularios y confirmación await
                if (isAppInForeground && MainActivity.webView != null) {
                    Log.i(TAG, "🔄 [REMOTE-RESTART] App en primer plano — delegando a WebView JS checkPendingRemoteRestart()");
                    MainActivity.webView.post(() -> {
                        try {
                            if (MainActivity.webView != null) {
                                MainActivity.webView.evaluateJavascript("if(window.App && App.checkPendingRemoteRestart) App.checkPendingRemoteRestart();", null);
                            }
                        } catch (Exception ignored) {}
                    });
                    return;
                }

                // App en SEGUNDO PLANO (chofer usando Uber/DiDi):
                // 1. Marcar como ejecutado en SharedPreferences para no repetir en loop
                prefs.edit().putLong("last_remote_restart_ts", cmdTs).apply();
                Log.i(TAG, "🔄 [REMOTE-RESTART-BG] Ejecutando orden en segundo plano (Uber/DiDi activos). Reiniciando GPS y confirmando ACK...");

                stopLocationUpdates();
                startLocationUpdates();
                requestImmediateGpsFix();
                if (isShiftActive) {
                    sendSilentHeartbeat();
                }

                // Diferir la recarga del WebView hasta que el chofer vuelva al primer plano
                // para evitar cortes de sesión o errores de red durante deploys en Render en 2do plano
                prefs.edit().putBoolean("pending_bg_webview_reload", true).apply();

                // 2. Confirmar primero en Firebase (status='executed' + appVersion + executedAt)
                String effectiveFleetId = (fleetId != null && !fleetId.trim().isEmpty()) ? fleetId.trim() : "-OnPd8HaV1VZWBnYQQX7";
                String cmdId = snapshot.child("commandId").getValue(String.class);
                if (cmdId == null) cmdId = "cmd_" + cmdTs;
                String currentVer = "";
                try {
                    String v = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
                    if (v != null) currentVer = v.replace("v", "").trim();
                } catch (Exception ignored) {}

                Map<String, Object> execPatch = new HashMap<>();
                execPatch.put("status", "executed");
                execPatch.put("executedAt", nowMs);
                execPatch.put("executedAppVersion", currentVer);
                execPatch.put("phase", "background_executed");
                execPatch.put("updatedAt", nowMs);

                Map<String, Object> ackPayload = new HashMap<>();
                ackPayload.put("commandId", cmdId);
                ackPayload.put("commandTimestamp", cmdTs);
                ackPayload.put("status", "executed");
                ackPayload.put("phase", "background_executed");
                ackPayload.put("appVersion", currentVer);
                ackPayload.put("platform", "Android (Background)");
                ackPayload.put("driverName", driverName != null ? driverName : "");
                ackPayload.put("executedAt", nowMs);
                ackPayload.put("updatedAt", nowMs);

                FirebaseDatabase fbDb = FirebaseDatabase.getInstance();
                fbDb.getReference("driver_positions").child(cleanUid).child("remote_command").updateChildren(execPatch);
                fbDb.getReference("fleets").child(effectiveFleetId).child("remote_commands").child(cleanUid).child("force_reload").updateChildren(execPatch);
                fbDb.getReference("fleets").child(effectiveFleetId).child("remote_commands").child(cleanUid).child("ack")
                    .setValue(ackPayload);
            } catch (Exception e) {
                Log.w(TAG, "⚠️ Error procesando remoteRestartListener: " + e.getMessage());
            }
        }

        @Override
        public void onCancelled(@NonNull DatabaseError error) {}
    };

    // ================================================================
    // AUDIO FOCUS MANAGEMENT (Ducking de Uber, DiDi, Spotify y radio)
    // ================================================================

    /**
     * Sube temporalmente el volumen del canal ALARMA al nivel configurado de alertas
     * (como hace Uber al entrar un viaje). Guarda el volumen original para restaurarlo.
     * SÓLO se aplica cuando el chofer tiene TURNO INICIADO (isShiftActive == true).
     */
    private void boostAlertVolume() {
        if (!isShiftActive) {
            Log.i(TAG, "ℹ️ [VOLUME-BOOST] Turno no activo. Omitiendo override de volumen (respetando silencio del chofer).");
            return;
        }
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            synchronized (volumeBoostLock) {
                volumeRestoreHandler.removeCallbacks(volumeRestoreRunnable);
                int current = am.getStreamVolume(ALERT_STREAM);
                if (savedAlarmVolume < 0) {
                    savedAlarmVolume = current;
                }
                int max = am.getStreamMaxVolume(ALERT_STREAM);
                int target = Math.max(1, Math.round(max * (alertVolumePercent / 100.0f)));
                if (current < target) {
                    am.setStreamVolume(ALERT_STREAM, target, 0);
                    Log.i(TAG, "📢 [VOLUME-BOOST] Turno activo: Volumen ALARMA elevado " + current + " → " + target + "/" + max + " (modo silencio: " + am.getRingerMode() + ")");
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "⚠️ [VOLUME-BOOST] No se pudo elevar el volumen:", e);
        }
    }

    /** Programa la restauración del volumen original (con margen por si llegan alertas encadenadas). */
    private void scheduleAlertVolumeRestore() {
        if (!isShiftActive) return;
        volumeRestoreHandler.removeCallbacks(volumeRestoreRunnable);
        volumeRestoreHandler.postDelayed(volumeRestoreRunnable, 2500);
    }

    private void restoreAlertVolumeNow() {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            synchronized (volumeBoostLock) {
                if (savedAlarmVolume >= 0) {
                    am.setStreamVolume(ALERT_STREAM, savedAlarmVolume, 0);
                    Log.i(TAG, "🔉 [VOLUME-BOOST] Volumen ALARMA restaurado a " + savedAlarmVolume);
                    savedAlarmVolume = -1;
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "⚠️ [VOLUME-BOOST] No se pudo restaurar el volumen:", e);
        }
    }

    private boolean requestNavigationAudioFocus() {
        if (isShiftActive) {
            boostAlertVolume();
        }
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            int streamType = isShiftActive ? ALERT_STREAM : AudioManager.STREAM_MUSIC;
            int usageType = isShiftActive ? ALERT_USAGE : AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(usageType)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                navAudioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(attrs)
                    .setAcceptsDelayedFocusGain(true)
                    .setOnAudioFocusChangeListener(focusChange -> {})
                    .build();
                int res = am.requestAudioFocus(navAudioFocusRequest);
                Log.i(TAG, "🔊 [AUDIO-FOCUS] Solicitud otorgada (" + (isShiftActive ? "STREAM_ALARM" : "STREAM_MUSIC") + "): " + (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED));
                return res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            } else {
                int res = am.requestAudioFocus(null, streamType, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
                return res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            }
        } catch (Exception e) {
            Log.w(TAG, "⚠️ Error pidiendo audio focus de navegación:", e);
            return false;
        }
    }

    private void releaseNavigationAudioFocus() {
        if (isShiftActive) {
            scheduleAlertVolumeRestore();
        }
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (navAudioFocusRequest != null) {
                    am.abandonAudioFocusRequest(navAudioFocusRequest);
                    navAudioFocusRequest = null;
                    Log.i(TAG, "🔊 [AUDIO-FOCUS] Audio focus liberado con éxito");
                }
            } else {
                am.abandonAudioFocus(null);
            }
        } catch (Exception ignored) {}
    }

    // ================================================================
    // TEXT TO SPEECH
    // ================================================================

    public static void stopAllAudio() {
        Log.i(TAG, "⏹️ [AUDIO] stopAllAudio() solicitado");
        if (instance != null) {
            instance.stopAudioInternal();
        }
    }

    public void stopAudioInternal() {
        try {
            if (tts != null) {
                tts.stop();
            }
        } catch (Exception ignored) {}
        try {
            if (mediaPlayer != null) {
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.stop();
                }
                mediaPlayer.reset();
            }
        } catch (Exception ignored) {}
    }

    public static void setVoiceMuted(boolean muted) {
        isVoiceMuted = muted;
        Log.i(TAG, "🔇 [VOZ] setVoiceMuted: " + muted);
        if (muted) {
            stopAllAudio();
        }
        if (instance != null) {
            SharedPreferences prefs = instance.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            prefs.edit().putString("radarVoice", muted ? "off" : "on").apply();
        }
    }

    public static void setAlertVolume(int percent, Context context) {
        alertVolumePercent = Math.max(0, Math.min(100, percent));
        alertVolume = alertVolumePercent / 100.0f;
        Log.i(TAG, "🔊 [VOLUME] Volumen independiente de alertas: " + alertVolumePercent + "% (factor " + alertVolume + ")");
        if (context != null) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            prefs.edit().putInt("alert_volume_percent", alertVolumePercent).apply();
            // Ya no se modifica el volumen multimedia (música): las alertas usan el canal ALARMA,
            // que se eleva temporalmente sólo mientras suena cada alerta.
        }
    }

    public static void setDriverName(String name, Context context) {
        if (name == null || name.trim().isEmpty()) return;
        String cleanName = name.trim();
        Log.i(TAG, "👤 [DRIVER-NAME] setDriverName: " + cleanName);
        if (instance != null) {
            instance.driverName = cleanName;
        }
        Context ctx = (instance != null) ? instance : context;
        if (ctx != null) {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            prefs.edit().putString("driverName", cleanName).apply();
        }
    }

    public static void scheduleKeepAliveAlarmStatic(Context ctx, long delayMs) {
        if (ctx == null) return;
        try {
            android.app.AlarmManager am = (android.app.AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            Intent intent = new Intent(ctx, ShiftKeepAliveReceiver.class);
            intent.setAction(ShiftKeepAliveReceiver.ACTION_KEEPALIVE_SHIFT);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 7788, intent, flags);
            long triggerAt = System.currentTimeMillis() + Math.max(2500L, delayMs);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                try {
                    am.setExactAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, triggerAt, pi);
                } catch (SecurityException se) {
                    am.setAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, triggerAt, pi);
                }
            } else {
                am.setExact(android.app.AlarmManager.RTC_WAKEUP, triggerAt, pi);
            }
        } catch (Exception e) {
            Log.w(TAG, "⚠️ Error programando alarma keep-alive: " + e.getMessage());
        }
    }

    public static void cancelKeepAliveAlarmStatic(Context ctx) {
        if (ctx == null) return;
        try {
            android.app.AlarmManager am = (android.app.AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            Intent intent = new Intent(ctx, ShiftKeepAliveReceiver.class);
            intent.setAction(ShiftKeepAliveReceiver.ACTION_KEEPALIVE_SHIFT);
            int flags = PendingIntent.FLAG_NO_CREATE;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 7788, intent, flags);
            if (pi != null) {
                am.cancel(pi);
                pi.cancel();
            }
        } catch (Exception e) {
            Log.w(TAG, "⚠️ Error cancelando alarma keep-alive: " + e.getMessage());
        }
    }

    public static void setShiftActive(boolean active, Context context) {
        boolean changed = (isShiftActive != active);
        isShiftActive = active;
        Log.i(TAG, "🚗 [TURNO-ALERTA] setShiftActive: " + active + " | Override Uber: " + (active ? "ACTIVADO (sube volumen en silencio)" : "DESACTIVADO (respeta silencio del chofer)"));
        Context ctx = (instance != null) ? instance : context;
        String savedRole = "driver";
        if (ctx != null) {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            SharedPreferences.Editor editor = prefs.edit().putBoolean("is_shift_active", active);
            if (!active) {
                editor.commit();
            } else {
                editor.apply();
            }
            savedRole = prefs.getString("userRole", "driver");
            if (active) {
                scheduleKeepAliveAlarmStatic(ctx, 60000L);
            } else {
                cancelKeepAliveAlarmStatic(ctx);
            }
        }
        if (instance != null) {
            instance.updateStatusNotification();
            if (active) {
                instance.stopLocationUpdates();
                instance.startLocationUpdates();
                instance.isTracking = true;
                instance.requestImmediateGpsFix();
                instance.sendSilentHeartbeat();
            } else {
                instance.restoreAlertVolumeNow();
                if (changed && !"owner".equalsIgnoreCase(savedRole) && !"titular".equalsIgnoreCase(savedRole) &&
                    instance.serviceHandler != null && instance.dbRef != null && instance.userId != null && !instance.userId.isEmpty()) {
                    instance.serviceHandler.post(() -> {
                        try {
                            long nowMs = System.currentTimeMillis();
                            SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                            sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
                            Map<String, Object> endMap = new HashMap<>();
                            endMap.put("status", "FINALIZADO_TURNO");
                            endMap.put("shift_status", "FINALIZADO_TURNO");
                            endMap.put("shiftId", null);
                            endMap.put("gps_status", "inactive");
                            endMap.put("last_heartbeat", nowMs);
                            endMap.put("last_heartbeat_gap", null);
                            endMap.put("updated_at", sdf.format(new Date(nowMs)));
                            instance.dbRef.child(instance.userId).updateChildren(endMap);
                            Log.i(TAG, "✅ [TURNO] Estado FINALIZADO_TURNO sincronizado desde servicio nativo");
                        } catch (Exception e) {
                            Log.w(TAG, "⚠️ Error sincronizando FINALIZADO_TURNO en servicio nativo: " + e.getMessage());
                        }
                    });
                }
            }
            if (instance.tts != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                try {
                    int usageType = active ? ALERT_USAGE : AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE;
                    instance.tts.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(usageType)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build());
                } catch (Exception ignored) {}
            }
        }
        if (staticFallbackTts != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            try {
                int usageType = active ? ALERT_USAGE : AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE;
                staticFallbackTts.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(usageType)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build());
            } catch (Exception ignored) {}
        }
    }

    private static TextToSpeech staticFallbackTts = null;
    private static volatile boolean isStaticFallbackTtsReady = false;

    public static synchronized void initFallbackTts(Context context) {
        if (staticFallbackTts == null && context != null) {
            try {
                Context appContext = context.getApplicationContext();
                staticFallbackTts = new TextToSpeech(appContext, status -> {
                    if (status == TextToSpeech.SUCCESS) {
                        Locale spanish = new Locale("es", "AR");
                        int res = staticFallbackTts.setLanguage(spanish);
                        if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                            res = staticFallbackTts.setLanguage(new Locale("es", "ES"));
                        }
                        if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                            staticFallbackTts.setLanguage(new Locale("es"));
                        }
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                            int usageType = isShiftActive ? ALERT_USAGE : AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE;
                            staticFallbackTts.setAudioAttributes(new AudioAttributes.Builder()
                                .setUsage(usageType)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build());
                        }
                        isStaticFallbackTtsReady = true;
                        Log.i(TAG, "🔊 [STATIC-TTS] Fallback TextToSpeech inicializado con éxito");
                    } else {
                        Log.w(TAG, "⚠️ [STATIC-TTS] Error inicializando fallback TTS: " + status);
                    }
                });
            } catch (Exception e) {
                Log.e(TAG, "❌ [STATIC-TTS] Error creando fallback TextToSpeech:", e);
            }
        }
    }

    public static void speakText(String text, Context context) {
        if (text == null || text.trim().isEmpty()) return;
        if (isVoiceMuted) {
            Log.i(TAG, "🔇 [TTS] Silenciado por el usuario. Omitiendo: " + text);
            return;
        }
        if (instance != null && instance.isTtsInitialized && instance.tts != null) {
            instance.speak(text);
        } else {
            Log.i(TAG, "🔊 [TTS] Service instance not ready, attempting fallback TTS for: " + text);
            if (context != null) {
                initFallbackTts(context);
                new Handler(Looper.getMainLooper()).post(() -> {
                    try {
                        if (staticFallbackTts != null && isStaticFallbackTtsReady) {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                                int usageType = isShiftActive ? ALERT_USAGE : AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE;
                                staticFallbackTts.setAudioAttributes(new AudioAttributes.Builder()
                                    .setUsage(usageType)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                    .build());
                            }
                            Bundle params = new Bundle();
                            params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, isShiftActive ? 1.0f : alertVolume);
                            staticFallbackTts.speak(text, TextToSpeech.QUEUE_FLUSH, params, "fallback_" + System.currentTimeMillis());
                        } else if (staticFallbackTts != null) {
                            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                                if (staticFallbackTts != null && isStaticFallbackTtsReady) {
                                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                                        int usageType = isShiftActive ? ALERT_USAGE : AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE;
                                        staticFallbackTts.setAudioAttributes(new AudioAttributes.Builder()
                                            .setUsage(usageType)
                                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                            .build());
                                    }
                                    Bundle params = new Bundle();
                                    params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, isShiftActive ? 1.0f : alertVolume);
                                    staticFallbackTts.speak(text, TextToSpeech.QUEUE_FLUSH, params, "fallback_d_" + System.currentTimeMillis());
                                }
                            }, 500);
                        }
                    } catch (Exception ex) {
                        Log.e(TAG, "❌ Error speaking via fallback TTS:", ex);
                    }
                });
            }
        }
    }

    @Override
    public void onInit(int status) {
        if (status == TextToSpeech.SUCCESS) {
            Locale spanish = new Locale("es", "AR");
            int result = tts.setLanguage(spanish);
            if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
                Log.w(TAG, "⚠️ TTS: es_AR not supported. Trying generic 'es' locale...");
                result = tts.setLanguage(new Locale("es"));
            }
            if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
                Log.w(TAG, "⚠️ TTS: 'es' not supported. Trying es_ES...");
                result = tts.setLanguage(new Locale("es", "ES"));
            }
            if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
                Log.w(TAG, "⚠️ TTS: Spanish not supported. Using default system locale.");
                tts.setLanguage(Locale.getDefault());
            }

            // Configurar AudioAttributes para segundo plano y navegación vehicular
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                int usageType = isShiftActive ? ALERT_USAGE : AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE;
                AudioAttributes audioAttributes = new AudioAttributes.Builder()
                    .setUsage(usageType)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                tts.setAudioAttributes(audioAttributes);
                Log.i(TAG, "🔊 [TTS] AudioAttributes " + (isShiftActive ? "USAGE_ALARM (override Uber activo)" : "USAGE_ASSISTANCE_NAVIGATION_GUIDANCE (respeta silencio)") + " configurados");
            }

            // Utterance listener para liberar audio focus al finalizar de hablar
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String utteranceId) {
                    Log.i(TAG, "🔊 [TTS] Locución iniciada: " + utteranceId);
                }

                @Override
                public void onDone(String utteranceId) {
                    Log.i(TAG, "🔊 [TTS] Locución completada: " + utteranceId);
                    releaseNavigationAudioFocus();
                }

                @Override
                public void onError(String utteranceId) {
                    Log.w(TAG, "⚠️ [TTS] Locución con error: " + utteranceId);
                    releaseNavigationAudioFocus();
                }
            });

            isTtsInitialized = true;
            Log.i(TAG, "🔊 TTS: TextToSpeech Initialized successfully");

            // Despachar cualquier anuncio que se haya intentado hablar mientras el motor cargaba
            synchronized (pendingSpeakQueue) {
                for (String pending : pendingSpeakQueue) {
                    if (!isVoiceMuted) {
                        Log.i(TAG, "🔊 [TTS] Despachando anuncio encolado: \"" + pending + "\"");
                        requestNavigationAudioFocus();
                        Bundle params = new Bundle();
                        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, isShiftActive ? 1.0f : alertVolume);
                        tts.speak(pending, TextToSpeech.QUEUE_FLUSH, params, "pending_" + System.currentTimeMillis());
                    }
                }
                pendingSpeakQueue.clear();
            }
        } else {
            Log.e(TAG, "❌ TTS: TextToSpeech Initialization failed with status: " + status);
        }
    }

    public void speak(String text) {
        if (text == null || text.trim().isEmpty()) return;
        if (isVoiceMuted) {
            Log.i(TAG, "🔇 [TTS] speak() ignorado porque está silenciado");
            return;
        }
        long now = System.currentTimeMillis();
        // Evitar eco o repetición idéntica en menos de 8 segundos
        if (text.trim().equalsIgnoreCase(lastSpokenText.trim()) && (now - lastSpokenTime) < 8000) {
            Log.i(TAG, "🔊 [TTS] Duplicate text ignored within 8s: " + text);
            return;
        }
        lastSpokenTime = now;
        lastSpokenText = text;

        Log.i(TAG, "🔊 [TTS] speak (vol " + alertVolumePercent + "% | turno: " + isShiftActive + "): \"" + text + "\"");
        if (isTtsInitialized && tts != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                try {
                    int usageType = isShiftActive ? ALERT_USAGE : AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE;
                    tts.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(usageType)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build());
                } catch (Exception ignored) {}
            }
            requestNavigationAudioFocus();
            Bundle params = new Bundle();
            params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, isShiftActive ? 1.0f : alertVolume);
            int result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, "alert_" + System.currentTimeMillis());
            if (result == TextToSpeech.ERROR) {
                Log.e(TAG, "❌ [TTS] tts.speak() returned ERROR");
                releaseNavigationAudioFocus();
            }
        } else {
            Log.w(TAG, "⏳ [TTS] Motor TTS aún no listo. Encolando texto para despacho inmediato: " + text);
            synchronized (pendingSpeakQueue) {
                if (pendingSpeakQueue.size() < 10) {
                    pendingSpeakQueue.add(text);
                }
            }
        }
    }

    /**
     * Locución obligatoria para fotomultas: ignora silencio total y suena con volumen completo del SO.
     */
    public void speakMandatory(String text) {
        speakMandatory(text, false);
    }

    public void speakMandatory(String text, boolean enqueue) {
        if (text == null || text.trim().isEmpty()) return;
        long now = System.currentTimeMillis();
        // Evitar repetición idéntica en menos de 4 segundos
        if (!enqueue && text.trim().equalsIgnoreCase(lastSpokenText.trim()) && (now - lastSpokenTime) < 4000) {
            return;
        }
        lastSpokenTime = now;
        lastSpokenText = text;

        Log.i(TAG, "🔊 [TTS-MANDATORY] speak obligatorio (enqueue=" + enqueue + ", turno: " + isShiftActive + "): \"" + text + "\"");
        if (isTtsInitialized && tts != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                try {
                    int usageType = isShiftActive ? ALERT_USAGE : AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE;
                    tts.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(usageType)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build());
                } catch (Exception ignored) {}
            }
            requestNavigationAudioFocus();
            Bundle params = new Bundle();
            params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, isShiftActive ? 1.0f : alertVolume);
            int queueMode = enqueue ? TextToSpeech.QUEUE_ADD : TextToSpeech.QUEUE_FLUSH;
            int result = tts.speak(text, queueMode, params, "mandatory_" + System.currentTimeMillis());
            if (result == TextToSpeech.ERROR) {
                Log.e(TAG, "❌ [TTS-MANDATORY] tts.speak() returned ERROR");
                releaseNavigationAudioFocus();
            }
        } else {
            synchronized (pendingSpeakQueue) {
                if (pendingSpeakQueue.size() < 10) {
                    pendingSpeakQueue.add(text);
                }
            }
        }
    }

    public static void speakMandatoryText(String text, boolean enqueue, Context context) {
        if (text == null || text.trim().isEmpty()) return;
        if (instance != null && instance.isTtsInitialized && instance.tts != null) {
            instance.speakMandatory(text, enqueue);
        } else {
            Log.i(TAG, "🔊 [TTS-MANDATORY] Fallback para: " + text);
            if (context != null) {
                initFallbackTts(context);
                new Handler(Looper.getMainLooper()).post(() -> {
                    try {
                        if (staticFallbackTts != null && isStaticFallbackTtsReady) {
                            Bundle params = new Bundle();
                            params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
                            int queueMode = enqueue ? TextToSpeech.QUEUE_ADD : TextToSpeech.QUEUE_FLUSH;
                            staticFallbackTts.speak(text, queueMode, params, "fallback_mand_" + System.currentTimeMillis());
                        }
                    } catch (Exception ex) {
                        Log.e(TAG, "❌ Error in fallback speakMandatoryText:", ex);
                    }
                });
            }
        }
    }

    public static void syncRadarStateFromJs(String radarId, boolean initialAlertFired, long lastOverspeedAlertTime, boolean dismissedByUser, boolean remove) {
        syncRadarStateFromJsFull(radarId, initialAlertFired, lastOverspeedAlertTime, dismissedByUser, false, 9999f, remove);
    }

    public static void syncRadarStateFromJsFull(
            String radarId,
            boolean initialAlertFired,
            long lastOverspeedAlertTime,
            boolean dismissedByUser,
            boolean safeSpeedBeepsPlayed,
            float distanciaAnterior,
            boolean remove) {
        if (radarId == null) return;
        if (remove) {
            radarTrackingState.remove(radarId);
        } else {
            RadarTrackingState state = radarTrackingState.get(radarId);
            if (state == null) {
                state = new RadarTrackingState(initialAlertFired, lastOverspeedAlertTime);
                state.dismissedByUser = dismissedByUser;
                state.safeSpeedBeepsPlayed = safeSpeedBeepsPlayed;
                if (distanciaAnterior > 0f && distanciaAnterior < 9000f) {
                    state.distanciaAnterior = distanciaAnterior;
                }
                radarTrackingState.put(radarId, state);
            } else {
                state.initialAlertFired = initialAlertFired;
                state.initialAlertDone = initialAlertFired;
                state.lastOverspeedAlertTime = Math.max(state.lastOverspeedAlertTime, lastOverspeedAlertTime);
                state.dismissedByUser = state.dismissedByUser || dismissedByUser;
                state.safeSpeedBeepsPlayed = state.safeSpeedBeepsPlayed || safeSpeedBeepsPlayed;
                if (distanciaAnterior > 0f && distanciaAnterior < state.distanciaAnterior) {
                    state.distanciaAnterior = distanciaAnterior;
                }
            }
        }
    }

    public static String exportTrackingStateJson() {
        try {
            org.json.JSONObject root = new org.json.JSONObject();
            for (java.util.Map.Entry<String, RadarTrackingState> entry : radarTrackingState.entrySet()) {
                RadarTrackingState st = entry.getValue();
                if (st == null || !st.initialAlertFired) continue;
                org.json.JSONObject item = new org.json.JSONObject();
                item.put("initialAlertFired", st.initialAlertFired);
                item.put("lastOverspeedAlertTime", st.lastOverspeedAlertTime);
                item.put("dismissedByUser", st.dismissedByUser);
                item.put("safeSpeedBeepsPlayed", st.safeSpeedBeepsPlayed);
                item.put("distanciaAnterior", st.distanciaAnterior);
                root.put(entry.getKey(), item);
            }
            return root.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    public void playAudioAlert(String audioUrl, String fallbackTtsText) {
        if (isVoiceMuted) {
            Log.i(TAG, "🔇 [NATIVE-AUDIO] Silenciado por el usuario. Omitiendo playAudioAlert.");
            return;
        }
        if (audioUrl == null || audioUrl.trim().isEmpty()) {
            speak(fallbackTtsText);
            return;
        }

        // De-bouncing: prevenir que una misma alerta dispare dos audios en simultáneo o se reinicie
        long nowAudio = System.currentTimeMillis();
        if (audioUrl.equals(lastAudioPlayUrl) && (nowAudio - lastAudioPlayTimestamp < 6000)) {
            Log.i(TAG, "🔇 [NATIVE-AUDIO] Cooldown activo para el mismo audio: omitiendo reproducción redundante.");
            return;
        }
        lastAudioPlayTimestamp = nowAudio;
        lastAudioPlayUrl = audioUrl;

        serviceHandler.post(() -> {
            try {
                String baseUrl = (serverUrl != null && !serverUrl.isEmpty()) 
                    ? serverUrl 
                    : "https://fleetadmin-web-nueva.onrender.com";
                String fullUrl = audioUrl.startsWith("http") 
                    ? audioUrl 
                    : baseUrl + (audioUrl.startsWith("/") ? "" : "/") + audioUrl;

                Log.i(TAG, "🎵 [NATIVE-AUDIO] Reproduciendo nota de voz nativa: " + fullUrl + " (vol " + alertVolumePercent + "% | turno: " + isShiftActive + ")");

                if (mediaPlayer != null) {
                    try {
                        mediaPlayer.stop();
                        mediaPlayer.release();
                    } catch (Exception ignored) {}
                    mediaPlayer = null;
                }

                mediaPlayer = new MediaPlayer();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    int usageType = isShiftActive ? ALERT_USAGE : AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE;
                    AudioAttributes audioAttributes = new AudioAttributes.Builder()
                        .setUsage(usageType)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build();
                    mediaPlayer.setAudioAttributes(audioAttributes);
                } else {
                    int streamType = isShiftActive ? ALERT_STREAM : AudioManager.STREAM_MUSIC;
                    mediaPlayer.setAudioStreamType(streamType);
                }

                final boolean[] mpStarted = { false };
                final Runnable fallbackRunnable = () -> {
                    if (!mpStarted[0]) {
                        mpStarted[0] = true;
                        Log.w(TAG, "⚠️ [NATIVE-AUDIO] Timeout esperando audio remoto. Usando TTS nativo inmediato.");
                        releaseNavigationAudioFocus();
                        try {
                            if (mediaPlayer != null) {
                                mediaPlayer.release();
                                mediaPlayer = null;
                            }
                        } catch (Exception ignored) {}
                        speak(fallbackTtsText);
                    }
                };
                serviceHandler.postDelayed(fallbackRunnable, 4000L);

                mediaPlayer.setDataSource(fullUrl);
                mediaPlayer.setOnPreparedListener(mp -> {
                    if (mpStarted[0]) {
                        try { mp.release(); } catch (Exception ignored) {}
                        return;
                    }
                    mpStarted[0] = true;
                    serviceHandler.removeCallbacks(fallbackRunnable);
                    Log.i(TAG, "▶️ [NATIVE-AUDIO] Audio listo, reproduciendo por canal " + (isShiftActive ? "ALARMA" : "MULTIMEDIA") + " al " + alertVolumePercent + "%");
                    try {
                        requestNavigationAudioFocus();
                        float vol = isShiftActive ? 1.0f : alertVolume;
                        mp.setVolume(vol, vol);
                        mp.start();
                    } catch (Exception e) {
                        Log.e(TAG, "❌ Error al iniciar MediaPlayer:", e);
                        releaseNavigationAudioFocus();
                        speak(fallbackTtsText);
                    }
                });

                mediaPlayer.setOnCompletionListener(mp -> {
                    Log.i(TAG, "✅ [NATIVE-AUDIO] Audio finalizado");
                    releaseNavigationAudioFocus();
                    try {
                        mp.release();
                    } catch (Exception ignored) {}
                    if (mediaPlayer == mp) mediaPlayer = null;
                });

                mediaPlayer.setOnErrorListener((mp, what, extra) -> {
                    mpStarted[0] = true;
                    serviceHandler.removeCallbacks(fallbackRunnable);
                    Log.w(TAG, "⚠️ [NATIVE-AUDIO] Falló MediaPlayer (what=" + what + ", extra=" + extra + "). Usando fallback TTS...");
                    releaseNavigationAudioFocus();
                    try {
                        mp.release();
                    } catch (Exception ignored) {}
                    if (mediaPlayer == mp) mediaPlayer = null;
                    speak(fallbackTtsText);
                    return true;
                });

                mediaPlayer.prepareAsync();
            } catch (Exception e) {
                Log.e(TAG, "❌ [NATIVE-AUDIO] Error iniciando MediaPlayer:", e);
                speak(fallbackTtsText);
            }
        });
    }

    private String getImmediateAlertText(TrafficAlert alert) {
        String msg = "Alerta de tráfico";
        if (alert.type != null) {
            switch (alert.type) {
                case "police": case "checkpoint": msg = "Control de policía"; break;
                case "radar": msg = "Radar de velocidad"; break;
                case "helicopter": msg = "Helicóptero en la zona"; break;
                case "ambulance": msg = "Ambulancia en la vía"; break;
                case "firetruck": msg = "Bomberos en la vía"; break;
                case "municipal": msg = "Control de tránsito"; break;
                case "accident": msg = "Accidente reportado"; break;
                case "traffic": msg = "Demora de tráfico"; break;
                case "warning": msg = "Alerta de tráfico"; break;
            }
        }

        String loc = alert.location;
        if (loc != null) {
            loc = loc.replace(" (ubicación aprox.)", "")
                     .replace(" (ubicación aproximada)", "")
                     .replace(" y ", " esquina ");
        } else {
            loc = "";
        }

        String fullText = "";
        if (alert.originalText != null && !alert.originalText.isEmpty() && !alert.originalText.equals("[REPORTE_DE_VOZ]")) {
            String cleanText = alert.originalText
                .replaceAll("https?://\\S+", "") // Remove URL
                .replaceAll("[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ.,?!;: ]", " ") // Leave alphanumeric and basic punctuation
                .replaceAll("\\s+", " ") // Normalize spaces
                .trim();

            if (cleanText.length() > 2) {
                fullText = cleanText;
            } else {
                fullText = !loc.isEmpty() && !loc.toLowerCase().contains("desconocida") ? msg + " en " + loc : msg;
            }
        } else {
            fullText = !loc.isEmpty() && !loc.toLowerCase().contains("desconocida") ? msg + " en " + loc : msg;
        }
        return fullText;
    }

    private void speakImmediateAlert(TrafficAlert alert) {
        String fullText = getImmediateAlertText(alert);
        Log.i(TAG, "🔊 [IMMEDIATE ALERTS] Speaking new alert: " + fullText);

        boolean hasValidGps = (Math.abs(lastLat) > 0.001 && Math.abs(lastLng) > 0.001);
        int distMeters = hasValidGps
            ? Math.round((float) getDistanceInMeters(lastLat, lastLng, alert.lat, alert.lng))
            : 0;

        String titleType = (alert.type != null) ? alert.type.toUpperCase() : "OPERATIVO";
        postUrgentAlertNotification("🚨 " + titleType, fullText);
        wakeScreenForAlert();

        // Mostrar cartel flotante inmediato incluso sobre Uber/DiDi
        showFloatingOverlay(
            alert.id,
            alert.type != null ? alert.type : "checkpoint",
            (alert.location != null && !alert.location.isEmpty()) ? alert.location : "Alerta de Operativo",
            fullText,
            0,
            Math.round(smoothedSpeedKmh),
            distMeters,
            fullText
        );

        if (alert.audioUrl != null && !alert.audioUrl.trim().isEmpty()) {
            playAudioAlert(alert.audioUrl, fullText);
        } else {
            // Usar TTS nativo directamente en lugar de translate.google.com para evitar fallos de red/bloqueo
            speak(fullText);
        }
    }

    // ================================================================
    // FIREBASE SYNC
    // ================================================================

    private void pushSingleToFirebaseAsync(double lat, double lng, float speed, float bearing, int battery, String timestamp, String source, com.google.firebase.database.DatabaseReference.CompletionListener listener) {
        if (dbRef == null || userId == null || userId.isEmpty()) {
            if (listener != null) {
                listener.onComplete(com.google.firebase.database.DatabaseError.fromException(new Exception("No user ID or db reference")), null);
            }
            return;
        }

        serviceHandler.post(() -> {
            try {
                // Obtener versión de la app nativa dinámicamente para incluirla en la posición
                String appVersion = "Desconocida";
                try {
                    appVersion = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
                } catch (Exception e) {
                    Log.e(TAG, "Error getting versionName in service", e);
                }

                Map<String, Object> data = new HashMap<>();
                data.put("lat", lat);
                data.put("lng", lng);
                data.put("lat_raw", lat);
                data.put("lng_raw", lng);
                data.put("corrected", false);
                data.put("heading", (double) bearing);
                data.put("speed", (double) speed);
                data.put("battery", battery);
                data.put("driverName", driverName != null ? driverName : "Chofer");
                data.put("updated_at", timestamp);
                data.put("_source", source);
                data.put("last_heartbeat", System.currentTimeMillis());

                // Verificar dinámicamente el estado de permisos antes de reportar la ubicación
                boolean hasFineLoc = checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
                boolean hasBgLoc = true;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    hasBgLoc = checkSelfPermission(android.Manifest.permission.ACCESS_BACKGROUND_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
                }

                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                boolean isIgnoringBatt = true;
                if (pm != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        boolean pmIgnoring = pm.isIgnoringBatteryOptimizations(getPackageName());
                        boolean prefConfigured = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getBoolean("battery_exemption_configured", false);
                        isIgnoringBatt = pmIgnoring || prefConfigured;
                    }
                }

                // Para un Foreground Service activo de ubicación, FINE_LOCATION es suficiente para rastreo continuo.
                boolean permOk = hasFineLoc;
                data.put("permissions_ok", permOk);
                data.put("bg_location_ok", hasBgLoc);
                data.put("battery_optimization_ok", isIgnoringBatt);
                if (permOk) {
                    data.put("status", "active");
                } else {
                    data.put("status", "permissions_disabled");
                }
                data.put("shift_status", isShiftActive ? "IN_PROGRESS" : "IDLE");
                if (!isShiftActive) {
                    data.put("shiftId", null);
                }
                data.put("last_heartbeat_gap", null);
                data.put("gps_status", "active");
                data.put("appVersion", appVersion);

                // FIX: usar updateChildren en lugar de setValue para no borrar appVersion de report-version u otros datos persistidos
                dbRef.child(userId).updateChildren(data, (error, ref) -> {
                    if (error == null) {
                        lastHeartbeatTime = System.currentTimeMillis();
                        Log.i(TAG, "🔌 Location SDK Sent: " + source + ". Lat=" + lat + ", Lng=" + lng);
                    } else {
                        Log.w(TAG, "❌ Firebase write failed: " + error.getMessage());
                    }
                    if (listener != null) {
                        listener.onComplete(error, ref);
                    }
                });
            } catch (Exception e) {
                Log.e(TAG, "❌ Error sending location via SDK: " + e.getMessage());
                if (listener != null) {
                    listener.onComplete(com.google.firebase.database.DatabaseError.fromException(e), null);
                }
            }
        });
    }

    private void sendQueuedLocations() {
        if (isSendingQueue) return;
        isSendingQueue = true;
        // Limpiar puntos viejos (> 6 horas) antes de intentar enviar — son datos GPS obsoletos
        dbHelper.clearOldEntries(6);
        _drainQueue();
    }

    /**
     * Vacía la cola de GPS enviando de a un punto por vez.
     * IMPORTANTE: Se llama recursivamente via postDelayed con una NUEVA invocación
     * para evitar el bug de Runnable reutilizado donde 'called' quedaba en true
     * y bloqueaba todos los envíos subsiguientes indefinidamente.
     */
    private void _drainQueue() {
        serviceHandler.post(() -> {
            List<LocationDbHelper.QueuedLocation> list = dbHelper.getQueuedLocations();
            if (list.isEmpty() || !isNetworkAvailable()) {
                isSendingQueue = false;
                updateStatusNotification();
                return;
            }

            LocationDbHelper.QueuedLocation ql = list.get(0);
            final boolean[] called = {false}; // Array para mutabilidad en lambda

            Runnable timeoutRunnable = () -> {
                if (!called[0]) {
                    called[0] = true;
                    Log.w(TAG, "⏰ Timeout esperando confirmación de Firebase para punto " + ql.id);
                    isSendingQueue = false;
                    updateStatusNotification();
                }
            };
            serviceHandler.postDelayed(timeoutRunnable, 5000);

            pushSingleToFirebaseAsync(ql.lat, ql.lng, ql.speed, ql.bearing, ql.battery, ql.timestamp, "queued_native", (error, ref) -> {
                serviceHandler.post(() -> {
                    if (called[0]) return;
                    called[0] = true;
                    serviceHandler.removeCallbacks(timeoutRunnable);

                    if (error == null) {
                        dbHelper.deleteLocation(ql.id);
                        Log.i(TAG, "✅ Punto encolado enviado y eliminado. Restantes: " + dbHelper.getQueueSize());
                        // Nueva invocación — NO reutiliza Runnable, evita el bug de 'called' compartido
                        serviceHandler.postDelayed(() -> _drainQueue(), 100);
                    } else {
                        Log.w(TAG, "❌ Error al enviar punto local encolado: " + error.getMessage());
                        isSendingQueue = false;
                        updateStatusNotification();
                    }
                });
            });
        });
    }

    private boolean isNetworkAvailable() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            android.net.Network network = cm.getActiveNetwork();
            if (network == null) return false;
            NetworkCapabilities capabilities = cm.getNetworkCapabilities(network);
            return capabilities != null && (
                    capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
                    capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET));
        } else {
            android.net.NetworkInfo activeNetworkInfo = cm.getActiveNetworkInfo();
            return activeNetworkInfo != null && activeNetworkInfo.isConnected();
        }
    }

    private int getBatteryLevel() {
        try {
            BatteryManager bm = (BatteryManager) getSystemService(Context.BATTERY_SERVICE);
            return bm != null ? bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) : -1;
        } catch (Exception e) { return -1; }
    }

    // ================================================================
    // WATCHDOG & UTILS
    // ================================================================

    private void startWatchdog() {
        if (watchdogHandler != null && watchdogRunnable != null) {
            watchdogHandler.removeCallbacks(watchdogRunnable);
        }

        watchdogHandler = serviceHandler;
        watchdogRunnable = new Runnable() {
            @Override
            public void run() {
                if (!isTracking) return;

                // 1. Re-asegurar WakeLock y WifiLock si Android los soltó
                acquireWakeLock();

                // 2. Re-asegurar socket de Firebase en segundo plano
                try {
                    FirebaseDatabase.getInstance().goOnline();
                } catch (Exception ignored) {}

                // 2.5 Re-afirmar la notificación ONGOING si el turno sigue activo (protege contra descarte en Android 14+)
                if (isShiftActive) {
                    updateStatusNotification();
                    scheduleKeepAliveAlarmStatic(LocationTrackingService.this, 60000L);
                    if (System.currentTimeMillis() - lastHeartbeatTime >= 50000L) {
                        sendSilentHeartbeat();
                    }
                }

                long refTs = (lastGPSTimestamp > 0) ? lastGPSTimestamp : serviceStartTime;
                long silenceMs = System.currentTimeMillis() - refTs;
                
                // Si el GPS no se ha movido o no ha reportado en 30s, forzar velocidad a 0
                if (lastGPSTimestamp > 0 && silenceMs > 30000) {
                    if (lastSpeed > 0f || smoothedSpeedKmh > 0f) {
                        Log.i(TAG, "🛑 Vigilante: Sin movimiento por " + (silenceMs / 1000) + "s. Fijando velocidad en 0.");
                        lastSpeed = 0f;
                        smoothedSpeedKmh = 0f;
                        if (isShiftActive && dbRef != null && userId != null && !userId.isEmpty()) {
                            Map<String, Object> zeroSpeed = new HashMap<>();
                            zeroSpeed.put("speed", 0.0);
                            dbRef.child(userId).updateChildren(zeroSpeed);
                        }
                    }
                }

                // Si el GPS nunca entregó un primer fix o lleva > 25s en silencio, reiniciar motores y forzar fix inmediato
                if (silenceMs > 25000) {
                    Log.w(TAG, "⚠️ Vigilante: GPS sin reporte hace " + (silenceMs / 1000) + "s (lastGPS=" + lastGPSTimestamp + "). Reiniciando motores GPS y solicitando fix inmediato...");
                    stopLocationUpdates();
                    startLocationUpdates();
                    requestImmediateGpsFix();
                }
                watchdogHandler.postDelayed(this, 25000); // Revisar cada 25s para mantener socket Doze activo
            }
        };
        watchdogHandler.postDelayed(watchdogRunnable, 25000);
    }

    private void sendToWebView(double lat, double lng, float speed, float bearing) {
        if (MainActivity.webView == null) return;
        String js = String.format(Locale.US, "javascript:if(window._onNativeGPS) window._onNativeGPS(%f,%f,%f,%f);", lat, lng, speed, bearing);
        MainActivity.webView.post(() -> {
            try {
                if (MainActivity.webView != null) MainActivity.webView.evaluateJavascript(js, null);
            } catch (Exception e) {}
        });
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PuntoAlertas::CpuWakeLock");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire();
                Log.i(TAG, "🛡️ WakeLock Reforzado Activo (PuntoAlertas::CpuWakeLock)");
            }
        } catch (Exception e) {
            Log.e(TAG, "Error acquiring wakeLock: " + e.getMessage());
        }
        acquireWifiLock();
    }

    private void acquireWifiLock() {
        if (wifiLock == null || !wifiLock.isHeld()) {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "PuntoAlertas::WifiLock");
                } else {
                    wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL, "PuntoAlertas::WifiLock");
                }
                wifiLock.acquire();
                Log.i(TAG, "🛡️ WifiLock Activo");
            }
        }
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
            wakeLock = null;
        }
        if (wifiLock != null && wifiLock.isHeld()) {
            wifiLock.release();
            wifiLock = null;
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager == null) return;

            // Eliminar canal anterior de importancia media/alta para evitar heads-up sobre el cartel flotante
            try {
                manager.deleteNotificationChannel("fleet_gps_tracking_v2");
            } catch (Exception ignored) {}

            // 1. Canal persistente de baja importancia para el Foreground Service (silencioso, sin banner emergente)
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Servicio de Rastreo Permanente y Radar",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Mantiene el GPS activo en segundo plano sin mostrar banners emergentes sobre el mapa.");
            channel.setSound(null, null);
            channel.enableVibration(false);
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);

            // 2. Canal de Alta Prioridad para alertas urgentes y push de operativos
            NotificationChannel alertChannel = new NotificationChannel(
                ALERT_CHANNEL_ID,
                "Alertas Urgentes de Tránsito y Radar",
                NotificationManager.IMPORTANCE_HIGH
            );
            alertChannel.setDescription("Alertas críticas de operativos y tránsito.");
            alertChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            alertChannel.enableVibration(true);
            alertChannel.setVibrationPattern(new long[]{0, 300, 150, 300});
            alertChannel.setShowBadge(true);
            alertChannel.setBypassDnd(true);
            manager.createNotificationChannel(alertChannel);

            // Canal espejo heredado para compatibilidad con push FCM antiguos
            NotificationChannel legacyChannel = new NotificationChannel(
                "traffic_alerts",
                "Operativos Punto Alertas",
                NotificationManager.IMPORTANCE_HIGH
            );
            legacyChannel.setDescription("Notificaciones push de operativos y tránsito.");
            legacyChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            legacyChannel.enableVibration(true);
            legacyChannel.setVibrationPattern(new long[]{0, 300, 150, 300});
            legacyChannel.setShowBadge(true);
            legacyChannel.setBypassDnd(true);
            manager.createNotificationChannel(legacyChannel);
        }
    }

    private void cancelUrgentAlertNotification() {
        try {
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.cancel(ALERT_NOTIFICATION_ID);
            }
        } catch (Exception ignored) {}
    }

    public void wakeScreenForAlert() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                @SuppressWarnings("deprecation")
                PowerManager.WakeLock screenLock = pm.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE,
                    "FleetGPS:ScreenAlertWakeLock"
                );
                screenLock.acquire(8000); // 8 segundos para que el conductor vea y escuche
            }
        } catch (Exception e) {
            Log.w(TAG, "⚠️ No se pudo encender pantalla para alerta: " + e.getMessage());
        }
    }

    public void postUrgentAlertNotification(String title, String body) {
        try {
            Intent intent = new Intent(this, MainActivity.class);
            intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pendingIntent = PendingIntent.getActivity(
                this, 
                (int) System.currentTimeMillis(), 
                intent, 
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            NotificationCompat.Builder builder = new NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentIntent(pendingIntent)
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setDefaults(Notification.DEFAULT_ALL);

            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.notify(ALERT_NOTIFICATION_ID, builder.build());
            }

            wakeScreenForAlert();
        } catch (Exception e) {
            Log.e(TAG, "❌ Error posting urgent alert notification:", e);
        }
    }

    private Notification buildNotification(String title, String text) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setAutoCancel(false)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .build();
    }

    private void updateNotification(String title, String text) {
        try {
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) manager.notify(NOTIFICATION_ID, buildNotification(title, text));
        } catch (Exception e) {}
    }

    private void updateStatusNotification() {
        if (!isShiftActive) {
            updateNotification(
                "Punto Alertas: Modo Copiloto",
                "🛡️ Alertas de tránsito y fotomultas activas"
            );
            return;
        }
        int queueSize = dbHelper.getQueueSize();
        if (queueSize > 0) {
            updateNotification(
                "🔒 Punto Alertas: Turno activo (Sin red)",
                String.format(Locale.US, "📍 Cola GPS retenida: %d puntos", queueSize)
            );
        } else if (lastLat != 0.0 || lastLng != 0.0) {
            updateNotification(
                "🔒 Punto Alertas: Turno activo en curso",
                String.format(Locale.US, "📍 %.4f, %.4f | %.0f km/h", lastLat, lastLng, lastSpeed)
            );
        } else {
            updateNotification(
                "🔒 Punto Alertas: Turno activo en curso",
                "📍 Monitoreando ruta GPS en tiempo real"
            );
        }
    }

    // ================================================================
    // SISTEMA DE MONITOREO DE ESTADO Y DESCONEXIÓN (Heartbeats & GPS)
    // ================================================================

    public void triggerKeepAliveHeartbeatIfDue() {
        try {
            acquireWakeLock();
            FirebaseDatabase.getInstance().goOnline();
        } catch (Exception ignored) {}
        if (!isShiftActive) return;
        long now = System.currentTimeMillis();
        if (now - lastHeartbeatTime >= 50000L) {
            Log.i(TAG, "🛡️ [KEEPALIVE] Disparando latido de respaldo desde AlarmManager/Doze");
            sendSilentHeartbeat();
        }
    }

    private void startHeartbeatTimer() {
        if (heartbeatHandler != null && heartbeatRunnable != null) {
            heartbeatHandler.removeCallbacks(heartbeatRunnable);
        }
        heartbeatHandler = (serviceHandler != null) ? new Handler(serviceHandler.getLooper()) : new Handler(Looper.getMainLooper());
        heartbeatRunnable = new Runnable() {
            @Override
            public void run() {
                if (!isTracking) return;
                
                if (isShiftActive) {
                    // Realizar verificación periódica de permisos
                    checkAndReportPermissions();

                    long now = System.currentTimeMillis();
                    if (now - lastHeartbeatTime >= 45000L) { // Latido puntual cada <= 55s mientras el turno esté en IN_PROGRESS
                        Log.i(TAG, "🏓 Enviando latido (heartbeat) de turno IN_PROGRESS...");
                        sendSilentHeartbeat();
                    }

                    // Intentar vaciar la cola por si quedó bloqueada o el conductor está quieto
                    if (isNetworkAvailable() && dbHelper.getQueueSize() > 0) {
                        Log.i(TAG, "🔄 Cola activa detectada en latido (" + dbHelper.getQueueSize() + " puntos). Intentando vaciar...");
                        sendQueuedLocations();
                    }
                }
                
                long elapsed = System.currentTimeMillis() - lastHeartbeatTime;
                long nextDelay = Math.max(15000L, Math.min(55000L, 55000L - elapsed));
                heartbeatHandler.postDelayed(this, nextDelay);
            }
        };
        heartbeatHandler.postDelayed(heartbeatRunnable, 55000L);
    }

    private Boolean lastBgLocationOk = null;
    private Boolean lastBatteryOptOk = null;
    private long lastPermissionWarningMs = 0L;

    private void checkAndReportPermissions() {
        if (userId == null || userId.isEmpty()) return;

        boolean hasFineLoc = checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
        boolean hasBgLocation = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            hasBgLocation = checkSelfPermission(android.Manifest.permission.ACCESS_BACKGROUND_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
        }

        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        boolean isIgnoringBattery = true;
        if (pm != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                boolean pmIgnoring = pm.isIgnoringBatteryOptimizations(getPackageName());
                boolean prefConfigured = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getBoolean("battery_exemption_configured", false);
                isIgnoringBattery = pmIgnoring || prefConfigured;
            }
        }

        // El Foreground Service requiere FINE_LOCATION. Si FINE_LOCATION está activo, el servicio funciona.
        boolean currentPermissionsOk = hasFineLoc;
        boolean anyChanged = (currentPermissionsOk != lastPermissionsOk)
            || (lastBgLocationOk == null || hasBgLocation != lastBgLocationOk)
            || (lastBatteryOptOk == null || isIgnoringBattery != lastBatteryOptOk);

        // Si cambia el estado de cualquiera de los permisos o batería, sincronizar en Firebase RTDB
        if (anyChanged) {
            Log.w(TAG, "🔒 [PERMISSIONS] Check: fine=" + hasFineLoc + " | bgLocation=" + hasBgLocation + " | batteryIgnoring=" + isIgnoringBattery);
            
            if (dbRef != null) {
                Map<String, Object> updates = new HashMap<>();
                updates.put("permissions_ok", currentPermissionsOk);
                updates.put("bg_location_ok", hasBgLocation);
                updates.put("battery_optimization_ok", isIgnoringBattery);
                if (!currentPermissionsOk) {
                    updates.put("status", "permissions_disabled");
                } else {
                    updates.put("status", "active");
                }
                updates.put("last_heartbeat", System.currentTimeMillis());
                dbRef.child(userId).updateChildren(updates);
            }

            // Enviar evento al servidor via HTTP POST si cayó el permiso principal
            if (!currentPermissionsOk && lastPermissionsOk) {
                sendEventToServer("permissions_disabled");
            } else if (currentPermissionsOk && !lastPermissionsOk) {
                sendEventToServer("permissions_enabled");
            }
            
            lastPermissionsOk = currentPermissionsOk;
            lastBgLocationOk = hasBgLocation;
            lastBatteryOptOk = isIgnoringBattery;
        }

        // Si tiene turno activo y desactivó ubicación o "Permitir todo el tiempo", advertir al chofer con notificación y voz
        if (isShiftActive && (!hasFineLoc || !hasBgLocation)) {
            long now = System.currentTimeMillis();
            if (now - lastPermissionWarningMs > 180000L) { // cada 3 min máx
                lastPermissionWarningMs = now;
                postUrgentAlertNotification(
                    "🚨 PERMISO DE UBICACIÓN DESACTIVADO",
                    "Tenés un turno activo. Activá 'Permitir todo el tiempo' en Permisos de Ubicación inmediatamente."
                );
                speakMandatory("Atención. Se desactivó el permiso de ubicación todo el tiempo con un turno activo. Volvé a activarlo inmediatamente.");
            }
        }
    }

    private void sendSilentHeartbeat() {
        if (!isShiftActive || userId == null || userId.isEmpty() || dbRef == null) return;

        long now = System.currentTimeMillis();
        long refTs = (lastGPSTimestamp > 0) ? lastGPSTimestamp : serviceStartTime;
        long silenceMs = now - refTs;

        if (silenceMs > 20000) {
            requestImmediateGpsFix();
        }

        serviceHandler.post(() -> {
            try {
                SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                sdf.setTimeZone(TimeZone.getTimeZone("UTC"));

                Map<String, Object> hbUpdates = new HashMap<>();
                hbUpdates.put("last_heartbeat", now);
                hbUpdates.put("last_heartbeat_gap", null);
                hbUpdates.put("updated_at", sdf.format(new Date(now)));
                hbUpdates.put("shift_status", "IN_PROGRESS");
                hbUpdates.put("battery", getBatteryLevel());
                if (driverName != null && !driverName.isEmpty()) {
                    hbUpdates.put("driverName", driverName);
                }
                if (fleetId != null && !fleetId.isEmpty()) {
                    hbUpdates.put("fleetId", fleetId);
                }

                // Si no se han recibido fixes GPS en más de 30 segundos:
                // Forzar velocidad a 0 para eliminar velocidad fantasma residual
                if (silenceMs > 30000) {
                    lastSpeed = 0f;
                    smoothedSpeedKmh = 0f;
                    hbUpdates.put("speed", 0.0);
                }

                // Si el GPS lleva más de 90 segundos sin entregar coordenadas pero el servicio sigue vivo
                if (silenceMs > 90000) {
                    hbUpdates.put("gps_status", "stalled");
                    hbUpdates.put("status", "sin_senal");
                } else if (lastPermissionsOk) {
                    hbUpdates.put("status", "active");
                }

                dbRef.child(userId).updateChildren(hbUpdates);
                lastHeartbeatTime = now;
                Log.i(TAG, "🏓 Latido IN_PROGRESS registrado en Firebase (silencio GPS: " + (silenceMs / 1000) + "s)");
            } catch (Exception e) {
                Log.w(TAG, "❌ Error actualizando latido silencioso en Firebase: " + e.getMessage());
            }
        });
    }

    private void updateFirebaseGpsStatus(String eventType, boolean isEnabled) {
        if (dbRef == null || userId == null || userId.isEmpty()) return;

        serviceHandler.post(() -> {
            Map<String, Object> updates = new HashMap<>();
            updates.put("gps_status", isEnabled ? "active" : "disabled");
            updates.put("status", eventType);
            updates.put("last_heartbeat", System.currentTimeMillis());
            
            SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
            updates.put("updated_at", sdf.format(new Date()));

            dbRef.child(userId).updateChildren(updates, (error, ref) -> {
                if (error != null) {
                    Log.w(TAG, "❌ Firebase update status failed: " + error.getMessage());
                } else {
                    Log.i(TAG, "✅ Firebase status updated: " + eventType);
                }
            });
        });
    }

    private void sendEventToServer(String eventType) {
        if (serverUrl == null || serverUrl.isEmpty() || userId == null || userId.isEmpty()) {
            Log.w(TAG, "⚠️ Cannot send event to server: serverUrl or userId is null/empty");
            return;
        }

        serviceHandler.post(() -> {
            try {
                java.net.URL url = new java.net.URL(serverUrl + "/api/driver/gps-event");
                java.net.HttpURLConnection conn = (java.net.HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Content-Type", "application/json; utf-8");
                conn.setRequestProperty("Accept", "application/json");
                conn.setDoOutput(true);
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);

                String jsonInputString = String.format(Locale.US,
                    "{\"driver_id\":\"%s\",\"event\":\"%s\",\"timestamp\":%d,\"fleetId\":\"%s\"}",
                    userId, eventType, System.currentTimeMillis(), fleetId != null ? fleetId : ""
                );

                try (java.io.OutputStream os = conn.getOutputStream()) {
                    byte[] input = jsonInputString.getBytes("utf-8");
                    os.write(input, 0, input.length);
                }

                int code = conn.getResponseCode();
                Log.i(TAG, "🔌 Event HTTP Sent: " + eventType + ". Response code: " + code);
                conn.disconnect();
            } catch (Exception e) {
                Log.e(TAG, "❌ Error sending event to server via HTTP: " + e.getMessage());
            }
        });
    }

    // ================================================================
    // FLOATING OVERLAY WINDOW (ON TOP OF UBER / DIDI / WAZE)
    // ================================================================
    private static View activeOverlayView = null;
    private static WindowManager windowManager = null;
    private static String lastFloatingAudioMessage = null;
    private static TextView activeOverlaySpeedGauge = null;
    private static GradientDrawable activeOverlaySpeedBg = null;
    private static GradientDrawable activeOverlayCardBg = null;
    private static TextView activeOverlayDistView = null;
    private static String activeOverlayTargetKey = null;
    private static String activeOverlayRadarId = null;
    private static float activeOverlayDensity = 3.0f;
    private static final Handler overlayDismissHandler = new Handler(Looper.getMainLooper());

    public static void updateOverlayLiveViews(int limit, int currentSpeed, int distance, String audioMessage) {
        if (audioMessage != null && !audioMessage.isEmpty()) {
            lastFloatingAudioMessage = audioMessage;
        }
        int distMeters = Math.max(0, distance);
        boolean isRadar = limit > 0;
        boolean isSpeeding = isRadar && currentSpeed > limit;

        if (activeOverlayDistView != null) {
            if (!isRadar && distMeters <= 18) {
                activeOverlayDistView.setText("En zona");
            } else {
                activeOverlayDistView.setText(distMeters + " m");
            }
        }

        if (activeOverlayCardBg != null) {
            int strokePx = Math.max(1, (int) (1.5f * activeOverlayDensity));
            if (isSpeeding) {
                activeOverlayCardBg.setColor(Color.argb(64, 220, 38, 38)); // rgba(220,38,38,0.25)
                activeOverlayCardBg.setStroke(strokePx, Color.argb(235, 239, 68, 68));
            } else {
                activeOverlayCardBg.setColor(Color.argb(51, 0, 0, 0));     // rgba(0,0,0,0.20)
                activeOverlayCardBg.setStroke(strokePx, Color.argb(72, 255, 255, 255));
            }
        }

        if (activeOverlaySpeedGauge != null) {
            int badgeStrokePx = Math.max(1, (int) (1.0f * activeOverlayDensity));
            if (isRadar) {
                if (currentSpeed > limit) {
                    activeOverlaySpeedGauge.setText("⚠️ " + currentSpeed + " km/h");
                    activeOverlaySpeedGauge.setTextColor(Color.parseColor("#FECACA"));
                    if (activeOverlaySpeedBg != null) {
                        activeOverlaySpeedBg.setColor(Color.argb(115, 239, 68, 68));
                        activeOverlaySpeedBg.setStroke(badgeStrokePx, Color.argb(180, 252, 165, 165));
                    }
                } else if (currentSpeed > 0) {
                    activeOverlaySpeedGauge.setText(currentSpeed + " km/h");
                    activeOverlaySpeedGauge.setTextColor(Color.parseColor("#A7F3D0"));
                    if (activeOverlaySpeedBg != null) {
                        activeOverlaySpeedBg.setColor(Color.argb(64, 16, 185, 129));
                        activeOverlaySpeedBg.setStroke(badgeStrokePx, Color.argb(115, 110, 231, 183));
                    }
                } else {
                    activeOverlaySpeedGauge.setText("Máx " + limit);
                    activeOverlaySpeedGauge.setTextColor(Color.parseColor("#F1F5F9"));
                    if (activeOverlaySpeedBg != null) {
                        activeOverlaySpeedBg.setColor(Color.argb(64, 15, 23, 42));
                        activeOverlaySpeedBg.setStroke(badgeStrokePx, Color.argb(55, 255, 255, 255));
                    }
                }
            } else {
                activeOverlaySpeedGauge.setText(currentSpeed > 0 ? currentSpeed + " km/h" : "Precaución");
                activeOverlaySpeedGauge.setTextColor(Color.parseColor("#FDE68A"));
                if (activeOverlaySpeedBg != null) {
                    activeOverlaySpeedBg.setColor(Color.argb(64, 15, 23, 42));
                    activeOverlaySpeedBg.setStroke(badgeStrokePx, Color.argb(70, 253, 230, 138));
                }
            }
        }
    }

    public void showFloatingOverlay(String type, String title, String subtitle, int limit, int currentSpeed, int distance, String audioMessage) {
        showFloatingOverlay(null, type, title, subtitle, limit, currentSpeed, distance, audioMessage);
    }

    public void showFloatingOverlay(String targetId, String type, String title, String subtitle, int limit, int currentSpeed, int distance, String audioMessage) {
        if (audioMessage != null && !audioMessage.isEmpty()) {
            lastFloatingAudioMessage = audioMessage;
        }
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                // Si la app está en primer plano, el HUD Web compacto ya se muestra directamente en pantalla.
                if (isAppInForeground) {
                    Log.i(TAG, "ℹ️ [OVERLAY] App en primer plano. Omitiendo cartel flotante WindowManager (HUD web activo).");
                    return;
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
                    Log.w(TAG, "⚠️ [OVERLAY] Permiso SYSTEM_ALERT_WINDOW no concedido por el usuario.");
                    return;
                }

                // Garantizar que no haya ninguna notificación heads-up pequeña tapando el cartel flotante
                cancelUrgentAlertNotification();

                if (windowManager == null) {
                    windowManager = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
                }
                if (windowManager == null) return;

                wakeScreenForAlert();

                String resolvedId = targetId;
                if (resolvedId == null && title != null) {
                    for (RosarioRadars.StaticRadar r : RosarioRadars.ALL_RADARS) {
                        if (title.equals(r.name) && r.speedLimit == limit) {
                            resolvedId = r.id;
                            break;
                        }
                    }
                }

                String targetKey = (resolvedId != null ? resolvedId : (title != null ? title : "")) + "_" + limit;

                // Si ya existe la píldora activa para esta misma cámara/alerta, actualizar valores en vivo sin parpadeo
                if (activeOverlayView != null && targetKey.equals(activeOverlayTargetKey)) {
                    updateOverlayLiveViews(limit, currentSpeed, distance, audioMessage);
                    return;
                }

                if (activeOverlayView != null) {
                    try {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT && activeOverlayView.isAttachedToWindow()) {
                            windowManager.removeViewImmediate(activeOverlayView);
                        } else {
                            windowManager.removeView(activeOverlayView);
                        }
                    } catch (Exception ignored) {}
                    activeOverlayView = null;
                }
                activeOverlayTargetKey = targetKey;
                activeOverlayRadarId = resolvedId;
                overlayDismissHandler.removeCallbacksAndMessages(null);

                float density = getResources().getDisplayMetrics().density;
                activeOverlayDensity = density;
                int screenWidthPx = getResources().getDisplayMetrics().widthPixels;
                int cardWidthPx = (int) (screenWidthPx * 0.94f);
                int minCardHeightPx = (int) (198 * density);
                int dp7 = (int) (7 * density);
                int dp12 = (int) (12 * density);
                int dp14 = (int) (14 * density);
                int dp18 = (int) (18 * density);
                int dp20 = (int) (20 * density);
                int dp24 = (int) (24 * density);
                int dp28 = (int) (28 * density);
                int dp42 = (int) (42 * density);
                int dp88 = (int) (88 * density);

                boolean isCuestionado = "radar_cuestionado".equalsIgnoreCase(type);
                boolean isRadar = isCuestionado || "radar".equalsIgnoreCase(type) || limit > 0;
                boolean isSpeeding = isRadar && limit > 0 && currentSpeed > limit;

                // Cartel flotante grande (~3x) y semi-transparente con contenido centrado
                FrameLayout card = new FrameLayout(this);
                card.setMinimumHeight(minCardHeightPx);

                GradientDrawable cardBg = new GradientDrawable();
                int cardStrokePx = Math.max(1, (int) (1.5f * density));
                if (isSpeeding) {
                    cardBg.setColor(Color.argb(76, 220, 38, 38));
                    cardBg.setStroke(cardStrokePx, Color.argb(235, 239, 68, 68));
                } else {
                    cardBg.setColor(Color.argb(56, 0, 0, 0)); // Fondo transparente oscuro
                    cardBg.setStroke(cardStrokePx, isCuestionado
                            ? Color.argb(140, 245, 158, 11)
                            : Color.argb(72, 255, 255, 255));
                }
                cardBg.setCornerRadius(dp28);
                card.setBackground(cardBg);
                activeOverlayCardBg = cardBg;

                LinearLayout contentCol = new LinearLayout(this);
                contentCol.setOrientation(LinearLayout.VERTICAL);
                contentCol.setGravity(Gravity.CENTER);
                contentCol.setPadding(dp20, dp24, dp20, dp24);
                FrameLayout.LayoutParams contentParams = new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
                contentCol.setLayoutParams(contentParams);

                // Fila superior centrada: círculo velocidad máxima + distancia + velocidad actual
                LinearLayout topRow = new LinearLayout(this);
                topRow.setOrientation(LinearLayout.HORIZONTAL);
                topRow.setGravity(Gravity.CENTER);

                // 1. SEÑAL PROMINENTE DE VELOCIDAD MÁXIMA (88dp x 88dp)
                FrameLayout signFrame = new FrameLayout(this);
                LinearLayout.LayoutParams signParams = new LinearLayout.LayoutParams(dp88, dp88);
                signParams.setMargins(0, 0, dp14, 0);
                signFrame.setLayoutParams(signParams);

                if (isRadar && limit > 0) {
                    int signStrokeCol = isCuestionado ? Color.parseColor("#D97706") : Color.parseColor("#DC2626");
                    GradientDrawable signBg = new GradientDrawable();
                    signBg.setShape(GradientDrawable.OVAL);
                    signBg.setColor(isCuestionado ? Color.parseColor("#FEF3C7") : Color.WHITE);
                    signBg.setStroke(Math.max(2, (int) (6.0f * density)), signStrokeCol);
                    signFrame.setBackground(signBg);

                    TextView numText = new TextView(this);
                    numText.setText(String.valueOf(limit));
                    numText.setTextColor(Color.parseColor(isCuestionado ? "#78350F" : "#0F172A"));
                    numText.setTextSize(limit >= 100 ? 31f : 38f);
                    numText.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
                    numText.setGravity(Gravity.CENTER);
                    numText.setIncludeFontPadding(false);
                    numText.setLayoutParams(new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                    signFrame.addView(numText);
                } else {
                    int trafficBorderCol = Color.parseColor("#F59E0B");
                    GradientDrawable signBg = new GradientDrawable();
                    signBg.setShape(GradientDrawable.OVAL);
                    signBg.setColor(Color.argb(190, 15, 23, 42));
                    signBg.setStroke(Math.max(2, (int) (5.0f * density)), trafficBorderCol);
                    signFrame.setBackground(signBg);

                    TextView iconText = new TextView(this);
                    String icon = "police".equalsIgnoreCase(type) ? "🚔" :
                                 "checkpoint".equalsIgnoreCase(type) ? "🚧" :
                                 "municipal".equalsIgnoreCase(type) ? "🦊" : "⚠️";
                    iconText.setText(icon);
                    iconText.setTextSize(40f);
                    iconText.setGravity(Gravity.CENTER);
                    iconText.setLayoutParams(new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                    signFrame.addView(iconText);
                }

                // Tocar el círculo de velocidad repite la locución
                signFrame.setClickable(true);
                signFrame.setOnClickListener(v -> {
                    if (lastFloatingAudioMessage != null && !lastFloatingAudioMessage.isEmpty()) {
                        speakMandatory(lastFloatingAudioMessage);
                    }
                });
                topRow.addView(signFrame);

                int distMeters = Math.max(0, distance);
                TextView distView = new TextView(this);
                distView.setText((!isRadar && distMeters <= 18) ? "En zona" : (distMeters + " m"));
                distView.setTextColor(Color.WHITE);
                distView.setTextSize(36f);
                distView.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
                distView.setIncludeFontPadding(false);
                distView.setShadowLayer(8f, 0f, 2f, Color.argb(250, 0, 0, 0));
                topRow.addView(distView);
                activeOverlayDistView = distView;

                TextView speedGauge = new TextView(this);
                LinearLayout.LayoutParams speedParams = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                speedParams.setMargins(dp12, 0, 0, 0);
                speedGauge.setLayoutParams(speedParams);
                speedGauge.setPadding(dp18, dp7, dp18, dp7);
                speedGauge.setTextSize(21f);
                speedGauge.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
                speedGauge.setIncludeFontPadding(false);
                speedGauge.setShadowLayer(5f, 0f, 1.5f, Color.argb(240, 0, 0, 0));

                GradientDrawable speedBg = new GradientDrawable();
                speedBg.setCornerRadius(999 * density);
                speedGauge.setBackground(speedBg);
                activeOverlaySpeedBg = speedBg;
                activeOverlaySpeedGauge = speedGauge;
                topRow.addView(speedGauge);

                contentCol.addView(topRow);

                // 2. NOMBRE DE LA CALLE / INTERSECCIÓN CENTRADO DEBAJO
                TextView titleView = new TextView(this);
                titleView.setText(title != null ? title : "Control de velocidad");
                titleView.setTextColor(Color.argb(242, 248, 250, 252));
                titleView.setTextSize(22f);
                titleView.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
                titleView.setGravity(Gravity.CENTER);
                titleView.setSingleLine(false);
                titleView.setMaxLines(2);
                titleView.setEllipsize(android.text.TextUtils.TruncateAt.END);
                titleView.setIncludeFontPadding(false);
                titleView.setShadowLayer(6f, 0f, 1.5f, Color.argb(240, 0, 0, 0));
                LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                titleParams.gravity = Gravity.CENTER_HORIZONTAL;
                titleParams.setMargins(0, dp14, 0, 0);
                titleView.setLayoutParams(titleParams);
                contentCol.addView(titleView);

                // Tocar el contenido central abre Punto Alertas si el chofer lo desea
                contentCol.setClickable(true);
                contentCol.setOnClickListener(v -> {
                    try {
                        Intent openApp = new Intent(this, MainActivity.class);
                        openApp.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                        startActivity(openApp);
                    } catch (Exception e) {
                        Log.e(TAG, "Error abriendo app desde píldora:", e);
                    }
                });

                card.addView(contentCol);

                // Aplicar colores y textos iniciales de velocidad/distancia
                updateOverlayLiveViews(limit, currentSpeed, distMeters, null);

                // 3. BOTÓN CERRAR 'X' (42dp x 42dp) EN ESQUINA SUPERIOR DERECHA SIN DESPLAZAR EL CENTRADO
                TextView closeBtn = new TextView(this);
                FrameLayout.LayoutParams closeParams = new FrameLayout.LayoutParams(dp42, dp42, Gravity.TOP | Gravity.END);
                closeParams.setMargins(0, dp12, dp12, 0);
                closeBtn.setLayoutParams(closeParams);
                closeBtn.setText("✕");
                closeBtn.setTextColor(Color.WHITE);
                closeBtn.setTextSize(19f);
                closeBtn.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
                closeBtn.setGravity(Gravity.CENTER);
                closeBtn.setIncludeFontPadding(false);
                closeBtn.setShadowLayer(5f, 0f, 1f, Color.argb(230, 0, 0, 0));

                GradientDrawable closeBg = new GradientDrawable();
                closeBg.setShape(GradientDrawable.OVAL);
                closeBg.setColor(Color.argb(72, 0, 0, 0));
                closeBg.setStroke(Math.max(1, (int) (1.2f * density)), Color.argb(85, 255, 255, 255));
                closeBtn.setBackground(closeBg);

                final String finalResolvedId = resolvedId;
                closeBtn.setOnClickListener(v -> {
                    stopAllAudio();
                    long dismissNow = System.currentTimeMillis();
                    if (finalResolvedId != null) {
                        RadarTrackingState rSt = radarTrackingState.get(finalResolvedId);
                        if (rSt != null) {
                            rSt.dismissedByUser = true;
                            rSt.dismissedAt = dismissNow;
                        }
                        RadarTrackingState tSt = trafficTrackingState.get(finalResolvedId);
                        if (tSt != null) {
                            tSt.dismissedByUser = true;
                            tSt.dismissedAt = dismissNow;
                        }
                    }
                    hideFloatingOverlay();
                });
                card.addView(closeBtn);

                int layoutType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ?
                        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY :
                        WindowManager.LayoutParams.TYPE_PHONE;

                int windowFlags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE |
                                  WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL |
                                  WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON |
                                  WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                    windowFlags |= WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED |
                                   WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON;
                }

                // WRAP_CONTENT en ancho y alto para NO bloquear toques del mapa de Uber / DiDi / GPS alrededor del cartel
                WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                        WindowManager.LayoutParams.WRAP_CONTENT,
                        WindowManager.LayoutParams.WRAP_CONTENT,
                        layoutType,
                        windowFlags,
                        PixelFormat.TRANSLUCENT
                );
                params.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
                params.y = (int) (10 * density);
                params.x = 0;

                FrameLayout overlayContainer = new FrameLayout(this);
                overlayContainer.setBackgroundColor(Color.TRANSPARENT);
                overlayContainer.addView(card, new FrameLayout.LayoutParams(cardWidthPx, ViewGroup.LayoutParams.WRAP_CONTENT));

                activeOverlayView = overlayContainer;
                windowManager.addView(activeOverlayView, params);
                Log.i(TAG, "✅ [OVERLAY] Píldora flotante compacta y transparente activa: " + title);

            } catch (Exception e) {
                Log.e(TAG, "❌ [OVERLAY] Error mostrando píldora flotante:", e);
            }
        });
    }

    public static void hideFloatingOverlay() {
        overlayDismissHandler.removeCallbacksAndMessages(null);
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                if (activeOverlayView != null && windowManager != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT && activeOverlayView.isAttachedToWindow()) {
                        windowManager.removeViewImmediate(activeOverlayView);
                    } else {
                        windowManager.removeView(activeOverlayView);
                    }
                    Log.i(TAG, "🛑 [OVERLAY] Píldora flotante cerrada");
                }
            } catch (Exception ignored) {}
            activeOverlayView = null;
            activeOverlaySpeedGauge = null;
            activeOverlaySpeedBg = null;
            activeOverlayCardBg = null;
            activeOverlayDistView = null;
            activeOverlayTargetKey = null;
            activeOverlayRadarId = null;
            lastFloatingAudioMessage = null;
        });
    }

}
