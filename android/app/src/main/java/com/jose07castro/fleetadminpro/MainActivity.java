package com.jose07castro.fleetadminpro;

import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

import com.google.android.play.core.appupdate.AppUpdateInfo;
import com.google.android.play.core.appupdate.AppUpdateManager;
import com.google.android.play.core.appupdate.AppUpdateManagerFactory;
import com.google.android.play.core.install.model.AppUpdateType;
import com.google.android.play.core.install.model.UpdateAvailability;
import com.google.android.gms.tasks.Task;

/**
 * MainActivity — Capacitor Bridge + Native Service Launcher (v4.0)
 *
 * Cambios v4.0:
 *   - startTracking(userId, driverName) ahora recibe parámetros
 *   - Los pasa al Service via Intent extras
 *   - El Service sube GPS directo a Firebase sin necesitar WebView
 */
public class MainActivity extends BridgeActivity {

    private static final String TAG = "FleetGPS";
    private static final String PREFS_NAME = "fleet_gps_prefs";

    // Referencia estática para que el Service inyecte JS (respaldo UI).
    public static WebView webView = null;
    public static volatile boolean isForceUpdateLocked = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Blindaje global anti-cuelgues: Evita que excepciones en hilos de fondo o servicios
        // disparen el diálogo del sistema "Punto Alertas continúa fallando".
        final Thread.UncaughtExceptionHandler defaultHandler = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            Log.e(TAG, "🛡️ [CRASH-SHIELD] Excepción interceptada en " + thread.getName() + ":", throwable);
            // Suprimir cualquier excepción mientras la app esté en segundo plano o relacionada con servicios
            String msg = throwable != null ? throwable.getMessage() : "";
            String cls = throwable != null ? throwable.getClass().getName() : "";
            if (!LocationTrackingService.isAppInForeground ||
                cls.contains("ForegroundService") ||
                cls.contains("MissingForegroundService") ||
                (msg != null && msg.contains("ForegroundService")) ||
                throwable instanceof IllegalStateException) {
                Log.w(TAG, "🛡️ [CRASH-SHIELD] Excepción en segundo plano neutralizada para no interrumpir el rastreo");
                return;
            }
            // Si la excepción ocurrió en el hilo principal (UI thread), delegar al manejador por defecto
            if (Looper.getMainLooper().getThread() == thread) {
                if (defaultHandler != null) {
                    defaultHandler.uncaughtException(thread, throwable);
                }
            }
        });

        // v1.2.175: Se remueve la solicitud automática de permisos en onCreate para cumplir con la política
        // de 'Divulgación Destacada' de Google Play (se solicita desde JS tras mostrar el cartel explicativo).

        // Capturar referencia al WebView y registrar NativeServiceBridge sincrónicamente
        // para garantizar disponibilidad inmediata desde el inicio de JS en Android.
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                webView = this.bridge.getWebView();
                webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
                webView.addJavascriptInterface(new NativeServiceBridge(), "NativeServiceBridge");
                Log.i(TAG, "✅ NativeServiceBridge registrado sincrónicamente en el WebView");
            }
        } catch (Exception e) {
            Log.e(TAG, "⚠️ Error obteniendo WebView en onCreate: " + e.getMessage());
        }

        // Pre-inicializar motor de voz Text-To-Speech para que esté listo al instante
        try {
            LocationTrackingService.initFallbackTts(MainActivity.this);
        } catch (Exception e) {
            Log.e(TAG, "⚠️ Error pre-inicializando fallback TTS: " + e.getMessage());
        }

        // Botón Atrás / Gesto de retroceso unificado:
        // 1) Bloqueo por Force Update
        // 2) Delegar a JS para cerrar modales/menús, volver al Panel Principal o doble toque para salir (respetando turno activo)
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (isForceUpdateLocked) {
                    Log.i(TAG, "🔒 [FORCE-UPDATE] Botón físico Atrás bloqueado por Actualización Obligatoria.");
                    return;
                }
                final boolean shiftLocked = LocationTrackingService.isAppInForeground && isDriverShiftExitLocked();
                if (webView != null) {
                    final String jsCall = "javascript:(function(){ if (typeof window.handleAndroidBackButton === 'function') { return window.handleAndroidBackButton(" + (shiftLocked ? "true" : "false") + "); } return 'NO_HANDLER'; })();";
                    try {
                        webView.evaluateJavascript(jsCall, value -> {
                            if (value != null && value.contains("NO_HANDLER")) {
                                if (shiftLocked) {
                                    showActiveShiftLockModalInWebView();
                                } else {
                                    handleNativeDoubleBackExit();
                                }
                            }
                        });
                        return;
                    } catch (Exception e) {
                        Log.w(TAG, "⚠️ Error delegando botón Atrás al WebView:", e);
                    }
                }
                if (shiftLocked) {
                    showActiveShiftLockModalInWebView();
                    return;
                }
                handleNativeDoubleBackExit();
            }
        });

        // Verificar actualizaciones al iniciar
        checkPlayStoreUpdate();
    }

    private long lastNativeBackTapMs = 0L;

    private void handleNativeDoubleBackExit() {
        long now = System.currentTimeMillis();
        if (now - lastNativeBackTapMs <= 2000L) {
            lastNativeBackTapMs = 0L;
            finishAppCleanly();
        } else {
            lastNativeBackTapMs = now;
            android.widget.Toast.makeText(this, "Presioná atrás nuevamente para salir", android.widget.Toast.LENGTH_SHORT).show();
        }
    }

    private void finishAppCleanly() {
        try {
            if (!isDriverShiftExitLocked()) {
                LocationTrackingService.isShiftActive = false;
                LocationTrackingService.cancelKeepAliveAlarmStatic(this);
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                prefs.edit()
                    .remove("userId")
                    .putBoolean("is_shift_active", false)
                    .commit();
                Intent serviceIntent = new Intent(this, LocationTrackingService.class);
                stopService(serviceIntent);
                android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.cancel(7001); // LocationTrackingService.NOTIFICATION_ID
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "⚠️ Error limpiando servicio al cerrar app:", e);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            finishAndRemoveTask();
        } else {
            finish();
        }
    }

    private boolean isDriverShiftExitLocked() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            boolean shiftActive = LocationTrackingService.isShiftActive || prefs.getBoolean("is_shift_active", false);
            if (!shiftActive) return false;
            String role = prefs.getString("userRole", "driver");
            if ("owner".equalsIgnoreCase(role) || "titular".equalsIgnoreCase(role) ||
                "mechanic".equalsIgnoreCase(role) || "passenger".equalsIgnoreCase(role) ||
                "guest".equalsIgnoreCase(role)) {
                return false;
            }
            return true;
        } catch (Exception e) {
            return LocationTrackingService.isShiftActive;
        }
    }

    private void showActiveShiftLockModalInWebView() {
        try {
            if (webView != null) {
                webView.post(() -> {
                    try {
                        if (webView != null) {
                            webView.evaluateJavascript(
                                "javascript:(function(){ if(window.showActiveShiftExitLockModal){ window.showActiveShiftExitLockModal(); } })();",
                                null
                            );
                        }
                    } catch (Exception e) {
                        Log.e(TAG, "Error invocando modal de turno activo en WebView:", e);
                    }
                });
            }
        } catch (Exception e) {
            Log.e(TAG, "Error en showActiveShiftLockModalInWebView:", e);
        }
    }

    private static final int MY_REQUEST_CODE = 9001;
    private AppUpdateManager appUpdateManager = null;
    private boolean isUpdateFlowActive = false;
    private boolean updateCheckedOrDismissed = false;

    private boolean isInstalledFromPlayStore() {
        try {
            String installer = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.content.pm.InstallSourceInfo info = getPackageManager().getInstallSourceInfo(getPackageName());
                installer = info.getInstallingPackageName();
            } else {
                installer = getPackageManager().getInstallerPackageName(getPackageName());
            }
            return "com.android.vending".equals(installer);
        } catch (Exception e) {
            Log.w(TAG, "No se pudo verificar instalador de origen: " + e.getMessage());
            return false;
        }
    }

    private void checkPlayStoreUpdate() {
        if (isUpdateFlowActive || updateCheckedOrDismissed) return;
        try {
            if (!isInstalledFromPlayStore()) {
                Log.i(TAG, "📦 App instalada por fuera de Google Play (APK directo o sideload). Omitiendo In-App Update.");
                return;
            }
            if (appUpdateManager == null) {
                appUpdateManager = AppUpdateManagerFactory.create(this);
            }
            Task<AppUpdateInfo> appUpdateInfoTask = appUpdateManager.getAppUpdateInfo();
            appUpdateInfoTask.addOnSuccessListener(appUpdateInfo -> {
                int availability = appUpdateInfo.updateAvailability();
                if ((availability == UpdateAvailability.UPDATE_AVAILABLE || availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS)
                        && appUpdateInfo.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)) {
                    try {
                        isUpdateFlowActive = true;
                        appUpdateManager.startUpdateFlowForResult(
                            appUpdateInfo,
                            AppUpdateType.IMMEDIATE,
                            this,
                            MY_REQUEST_CODE
                        );
                    } catch (Exception e) {
                        isUpdateFlowActive = false;
                        updateCheckedOrDismissed = true;
                        Log.e(TAG, "Error starting immediate update flow: " + e.getMessage());
                    }
                }
            }).addOnFailureListener(e -> {
                isUpdateFlowActive = false;
                updateCheckedOrDismissed = true;
                Log.w(TAG, "Error getting update info from Google Play: " + e.getMessage());
            });
        } catch (Exception e) {
            isUpdateFlowActive = false;
            updateCheckedOrDismissed = true;
            Log.e(TAG, "Error checking play store update: " + e.getMessage());
        }
    }

    private void resumeUpdateIfInProgress() {
        if (appUpdateManager == null) return;
        try {
            appUpdateManager.getAppUpdateInfo().addOnSuccessListener(appUpdateInfo -> {
                if (appUpdateInfo.updateAvailability() == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS) {
                    try {
                        isUpdateFlowActive = true;
                        appUpdateManager.startUpdateFlowForResult(
                            appUpdateInfo,
                            AppUpdateType.IMMEDIATE,
                            this,
                            MY_REQUEST_CODE
                        );
                    } catch (Exception e) {
                        isUpdateFlowActive = false;
                        Log.e(TAG, "Error resuming in-progress update: " + e.getMessage());
                    }
                }
            });
        } catch (Exception e) {
            Log.w(TAG, "Error comprobando actualización en progreso: " + e.getMessage());
        }
    }

    private static final int REQ_IGNORE_BATTERY = 7003;
    private long batteryRequestStartMs = 0L;
    private boolean pendingBatterySettingsCheck = false;

    private void markBatteryExemptionConfigured() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            prefs.edit().putBoolean("battery_exemption_configured", true).apply();
            Log.i(TAG, "✅ [BATTERY] battery_exemption_configured guardado en SharedPreferences");
        } catch (Exception e) {
            Log.w(TAG, "Error guardando battery_exemption_configured: " + e.getMessage());
        }
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().post(new Runnable() {
                    @Override
                    public void run() {
                        if (webView != null) {
                            webView.evaluateJavascript(
                                "try { " +
                                "localStorage.setItem('battery_exemption_granted', 'true'); " +
                                "localStorage.setItem('battery_banner_dismissed', 'true'); " +
                                "if (typeof ShiftsModule !== 'undefined' && typeof ShiftsModule.dismissBatteryBanner === 'function') { ShiftsModule.dismissBatteryBanner(); } " +
                                "} catch(_e){}", null);
                        }
                    }
                });
            }
        } catch (Exception e) {
            Log.w(TAG, "Error sincronizando battery_exemption_granted a WebView: " + e.getMessage());
        }
    }

    private void openAppBatteryDetailsFallback() {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                pendingBatterySettingsCheck = true;
                batteryRequestStartMs = System.currentTimeMillis();
                try {
                    Intent intentAppDetails = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    intentAppDetails.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(intentAppDetails);
                    Log.i(TAG, "✅ Ajustes de la aplicación abiertos (App Info para 'Sin restricciones')");
                    return;
                } catch (Exception e2) {
                    Log.w(TAG, "⚠️ ACTION_APPLICATION_DETAILS_SETTINGS falló, intentando lista de optimización...", e2);
                }
                try {
                    Intent intentList = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                    startActivity(intentList);
                    Log.i(TAG, "✅ Lista de optimización de batería abierta");
                } catch (Exception e3) {
                    Log.e(TAG, "❌ No se pudo abrir ninguna pantalla de configuración de batería", e3);
                }
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        LocationTrackingService.isAppInForeground = true;
        LocationTrackingService.hideFloatingOverlay();
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            boolean isIgnoringNow = (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && pm.isIgnoringBatteryOptimizations(getPackageName()));
            if (isIgnoringNow) {
                pendingBatterySettingsCheck = false;
                markBatteryExemptionConfigured();
            } else if (pendingBatterySettingsCheck && (System.currentTimeMillis() - batteryRequestStartMs >= 1500L)) {
                // El usuario estuvo en la pantalla de Ajustes de la app configurando Batería ("Sin ahorro" / "Sin restricciones" OEM)
                pendingBatterySettingsCheck = false;
                markBatteryExemptionConfigured();
            }
        } catch (Exception e) {
            Log.w(TAG, "Error verificando batería en onResume: " + e.getMessage());
        }
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                if (webView == null) {
                    webView = this.bridge.getWebView();
                    webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
                    webView.addJavascriptInterface(new NativeServiceBridge(), "NativeServiceBridge");
                }
                final String nativeStateJson = LocationTrackingService.exportTrackingStateJson();
                this.bridge.getWebView().post(new Runnable() {
                    @Override
                    public void run() {
                        if (webView != null) {
                            webView.evaluateJavascript(
                                "try { if (typeof CopilotModule !== 'undefined' && typeof CopilotModule.syncStateFromNative === 'function') { CopilotModule.syncStateFromNative(" + nativeStateJson + "); } } catch(_e){}" +
                                "if (typeof GPSPermissions !== 'undefined' && typeof GPSPermissions.onResumeCheck === 'function') { " +
                                "GPSPermissions.onResumeCheck(); " +
                                "}", null);
                        }
                    }
                });
            }
        } catch (Exception e) {
            Log.e(TAG, "Error evaluating JS in onResume: " + e.getMessage());
        }
        // Auto-recuperación de Foreground Service si el proceso de fondo fue eliminado por el sistema
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String savedUserId = prefs.getString("userId", null);
            if (savedUserId != null && LocationTrackingService.instance == null) {
                Log.i(TAG, "🛡️ [AUTO-RECOVERY] onResume detectó sesión previa (" + savedUserId + ") pero el servicio no estaba activo. Reiniciando servicio...");
                String savedDriverName = prefs.getString("driverName", "Chofer");
                String savedFleetId = prefs.getString("fleetId", null);
                String savedServerUrl = prefs.getString("serverUrl", "https://fleetadmin-web-nueva.onrender.com");
                
                Intent serviceIntent = new Intent(this, LocationTrackingService.class);
                serviceIntent.putExtra("userId", savedUserId);
                serviceIntent.putExtra("driverName", savedDriverName);
                serviceIntent.putExtra("fleetId", savedFleetId);
                serviceIntent.putExtra("serverUrl", savedServerUrl);
                serviceIntent.putExtra("isShiftActive", prefs.getBoolean("is_shift_active", false));
                androidx.core.content.ContextCompat.startForegroundService(this, serviceIntent);
            }
            if (prefs.getBoolean("pending_bg_webview_reload", false) && webView != null) {
                prefs.edit().putBoolean("pending_bg_webview_reload", false).apply();
                Log.i(TAG, "🔄 [REMOTE-RESTART] Aplicando recarga WebView diferida al volver al primer plano...");
                webView.post(() -> {
                    try {
                        if (webView != null) {
                            webView.clearCache(true);
                            webView.reload();
                        }
                    } catch (Exception ignored) {}
                });
            }
        } catch (Exception e) {
            Log.e(TAG, "⚠️ Error en auto-recovery de servicio en onResume: " + e.getMessage());
        }

        // Solo reanudar SI YA HABÍA una actualización en progreso (evita bucle infinito si se cancela o falla)
        resumeUpdateIfInProgress();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        Log.i(TAG, "onRequestPermissionsResult: code=" + requestCode);
        if (requestCode == 7001) {
            boolean granted = grantResults.length > 0 && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            if (granted) {
                try {
                    this.bridge.getWebView().post(new Runnable() {
                        @Override
                        public void run() {
                            if (webView != null) {
                                webView.evaluateJavascript("if (typeof GPSPermissions !== 'undefined' && typeof GPSPermissions.handleForegroundPermissionGranted === 'function') { " +
                                    "  GPSPermissions.handleForegroundPermissionGranted(); " +
                                    "}", null);
                            }
                        }
                    });
                } catch (Exception e) {
                    Log.e(TAG, "Error evaluating JS in onRequestPermissionsResult: " + e.getMessage());
                }
            }
        } else if (requestCode == 7002) {
            boolean granted = grantResults.length > 0 && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            if (granted) {
                try {
                    this.bridge.getWebView().post(new Runnable() {
                        @Override
                        public void run() {
                            if (webView != null) {
                                webView.evaluateJavascript("if (typeof GPSPermissions !== 'undefined' && typeof GPSPermissions.onResumeCheck === 'function') { " +
                                    "  GPSPermissions.onResumeCheck(); " +
                                    "}", null);
                            }
                        }
                    });
                } catch (Exception e) {
                    Log.e(TAG, "Error evaluating JS in onRequestPermissionsResult 7002: " + e.getMessage());
                }
            }
        }
    }

    @Override
    public void onPause() {
        LocationTrackingService.isAppInForeground = false;
        super.onPause();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == MY_REQUEST_CODE) {
            isUpdateFlowActive = false;
            updateCheckedOrDismissed = true;
            if (resultCode != RESULT_OK) {
                Log.w(TAG, "In-app update falló o fue cancelado por el usuario/tienda (code: " + resultCode + "). Permitiendo continuar a la app.");
            } else {
                Log.i(TAG, "In-app update flow completed successfully.");
            }
        } else if (requestCode == REQ_IGNORE_BATTERY) {
            try {
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                boolean isIgnoring = (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && pm.isIgnoringBatteryOptimizations(getPackageName()));
                if (isIgnoring) {
                    pendingBatterySettingsCheck = false;
                    markBatteryExemptionConfigured();
                } else if (System.currentTimeMillis() - batteryRequestStartMs < 700L) {
                    // El sistema OEM bloqueó/cerró instantáneamente el popup de ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
                    Log.w(TAG, "⚠️ Diálogo directo de batería fue ignorado por el sistema OEM, abriendo Ajustes de la App...");
                    openAppBatteryDetailsFallback();
                }
            } catch (Exception e) {
                Log.w(TAG, "Error en onActivityResult(REQ_IGNORE_BATTERY): " + e.getMessage());
            }
        }
    }

    @Override
    public void onDestroy() {
        webView = null;
        super.onDestroy();
    }

    // =================================================================
    // BRIDGE JS → JAVA
    // =================================================================

    private class NativeServiceBridge {

        /**
         * Arranca el Foreground Service con userId, driverName, fleetId y serverUrl.
         * Llamado desde JS: window.NativeServiceBridge.startTracking(userId, driverName, fleetId, serverUrl)
         */
        @JavascriptInterface
        public void startTracking(String userId, String driverName, String fleetId, String serverUrl) {
            boolean savedShiftActive = LocationTrackingService.isShiftActive;
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                savedShiftActive = prefs.getBoolean("is_shift_active", LocationTrackingService.isShiftActive);
                SharedPreferences.Editor editor = prefs.edit();
                editor.putString("userId", userId);
                if (driverName != null) editor.putString("driverName", driverName);
                if (fleetId != null) editor.putString("fleetId", fleetId);
                if (serverUrl != null) editor.putString("serverUrl", serverUrl);
                editor.apply();
            } catch (Exception e) {
                Log.e(TAG, "Error guardando credenciales en SharedPreferences:", e);
            }
            Log.i(TAG, "📱 JS → startTracking('" + userId + "', '" + driverName + "', '" + fleetId + "', '" + serverUrl + "', shift=" + savedShiftActive + ")");
            
            Intent serviceIntent = new Intent(MainActivity.this, LocationTrackingService.class);
            serviceIntent.putExtra("userId", userId);
            serviceIntent.putExtra("driverName", driverName);
            serviceIntent.putExtra("fleetId", fleetId);
            serviceIntent.putExtra("serverUrl", serverUrl);
            serviceIntent.putExtra("isShiftActive", savedShiftActive);
            
            androidx.core.content.ContextCompat.startForegroundService(MainActivity.this, serviceIntent);
        }

        /**
         * Versión sin parámetros (retrocompatibilidad).
         * Intenta recuperar userId de SharedPreferences.
         */
        @JavascriptInterface
        public void startTracking() {
            Log.i(TAG, "📱 JS → startTracking() (sin parámetros, usando SharedPreferences)");
            
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String savedUserId = prefs.getString("userId", null);
            String savedDriverName = prefs.getString("driverName", "Chofer");
            String savedFleetId = prefs.getString("fleetId", null);
            String savedServerUrl = prefs.getString("serverUrl", "https://fleetadmin-web-nueva.onrender.com");
            
            if (savedUserId != null) {
                startTracking(savedUserId, savedDriverName, savedFleetId, savedServerUrl);
            } else {
                // Arrancar de todas formas (GPS corre pero no sube a Firebase hasta recibir userId)
                Intent serviceIntent = new Intent(MainActivity.this, LocationTrackingService.class);
                androidx.core.content.ContextCompat.startForegroundService(MainActivity.this, serviceIntent);
            }
        }

        @JavascriptInterface
        public void stopTracking() {
            Log.i(TAG, "📱 JS → stopTracking()");
            // Desactivar flags síncronamente ANTES de stopService() para evitar resurrección en onDestroy()
            LocationTrackingService.isShiftActive = false;
            LocationTrackingService.cancelKeepAliveAlarmStatic(MainActivity.this);
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                prefs.edit()
                    .remove("userId")
                    .putBoolean("is_shift_active", false)
                    .commit();
            } catch (Exception e) {
                Log.w(TAG, "⚠️ Error limpiando SharedPreferences en stopTracking: " + e.getMessage());
            }
            Intent serviceIntent = new Intent(MainActivity.this, LocationTrackingService.class);
            stopService(serviceIntent);
            try {
                android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.cancel(7001); // LocationTrackingService.NOTIFICATION_ID
                }
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void requestBatteryExemption() {
            Log.i(TAG, "📱 JS → requestBatteryExemption()");
            MainActivity.this.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                        boolean isIgnoring = (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && pm.isIgnoringBatteryOptimizations(getPackageName()));

                        // Intento 1: Si no tiene la exención básica de Doze, solicitar diálogo nativo del sistema
                        if (!isIgnoring && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            try {
                                batteryRequestStartMs = System.currentTimeMillis();
                                pendingBatterySettingsCheck = true;
                                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                                intent.setData(Uri.parse("package:" + getPackageName()));
                                startActivityForResult(intent, REQ_IGNORE_BATTERY);
                                Log.i(TAG, "✅ Diálogo directo de exención de batería solicitado (startActivityForResult)");
                                return;
                            } catch (Exception e1) {
                                Log.w(TAG, "⚠️ ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS falló, abriendo App Info...", e1);
                            }
                        } else if (isIgnoring) {
                            markBatteryExemptionConfigured();
                        }

                        // Intento 2 y 3: Abrir Ajustes de la aplicación (App Info) o lista de optimización
                        openAppBatteryDetailsFallback();
                    } catch (Exception e) {
                        Log.e(TAG, "❌ Error general en requestBatteryExemption:", e);
                        openAppBatteryDetailsFallback();
                    }
                }
            });
        }

        @JavascriptInterface
        public boolean isBatteryOptimized() {
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                boolean configuredInPrefs = prefs.getBoolean("battery_exemption_configured", false);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                    if (pm != null) {
                        boolean isIgnoring = pm.isIgnoringBatteryOptimizations(getPackageName());
                        if (isIgnoring && !configuredInPrefs) {
                            prefs.edit().putBoolean("battery_exemption_configured", true).apply();
                        }
                        if (isIgnoring || configuredInPrefs) {
                            return false;
                        }
                        return true;
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "Error en isBatteryOptimized: " + e.getMessage());
            }
            return false;
        }

        @JavascriptInterface
        public boolean isBackgroundLocationGranted() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                return checkSelfPermission(android.Manifest.permission.ACCESS_BACKGROUND_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
            }
            return true;
        }

        @JavascriptInterface
        public boolean isForegroundLocationGranted() {
            return checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public boolean shareInvoicePdf(final String base64Pdf, final String fileName, final String messageText, final String targetApp, final String targetContact) {
            try {
                if (base64Pdf == null || base64Pdf.isEmpty()) return false;
                String cleanB64 = base64Pdf;
                int commaIdx = cleanB64.indexOf(',');
                if (commaIdx >= 0) {
                    cleanB64 = cleanB64.substring(commaIdx + 1);
                }
                final byte[] pdfBytes = android.util.Base64.decode(cleanB64, android.util.Base64.DEFAULT);
                String safeName = (fileName != null && !fileName.trim().isEmpty())
                    ? fileName.replaceAll("[^a-zA-Z0-9._-]", "_")
                    : "Factura_C_Punto_Remis.pdf";
                if (!safeName.toLowerCase().endsWith(".pdf")) {
                    safeName += ".pdf";
                }
                final java.io.File pdfFile = new java.io.File(getCacheDir(), safeName);
                java.io.FileOutputStream fos = new java.io.FileOutputStream(pdfFile);
                fos.write(pdfBytes);
                fos.flush();
                fos.close();

                final Uri contentUri = androidx.core.content.FileProvider.getUriForFile(
                    MainActivity.this,
                    getPackageName() + ".fileprovider",
                    pdfFile
                );
                final String finalSafeName = safeName;

                MainActivity.this.runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            Intent shareIntent = new Intent(Intent.ACTION_SEND);
                            shareIntent.setType("application/pdf");
                            shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                            if (messageText != null && !messageText.isEmpty()) {
                                shareIntent.putExtra(Intent.EXTRA_TEXT, messageText);
                            }
                            shareIntent.putExtra(Intent.EXTRA_SUBJECT, "Factura C — Punto Remis (" + finalSafeName.replace(".pdf", "") + ")");
                            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                            if ("whatsapp".equalsIgnoreCase(targetApp)) {
                                if (targetContact != null && !targetContact.trim().isEmpty()) {
                                    String cleanPhone = targetContact.replaceAll("[^0-9]", "");
                                    if (!cleanPhone.isEmpty()) {
                                        if (!cleanPhone.startsWith("54") && cleanPhone.length() == 10) {
                                            cleanPhone = "549" + cleanPhone;
                                        }
                                        shareIntent.putExtra("jid", cleanPhone + "@s.whatsapp.net");
                                    }
                                }
                                try {
                                    Intent waIntent = new Intent(shareIntent);
                                    waIntent.setPackage("com.whatsapp");
                                    startActivity(waIntent);
                                    return;
                                } catch (Exception eWa) {
                                    try {
                                        Intent waBizIntent = new Intent(shareIntent);
                                        waBizIntent.setPackage("com.whatsapp.w4b");
                                        startActivity(waBizIntent);
                                        return;
                                    } catch (Exception ignored) {}
                                }
                            } else if ("email".equalsIgnoreCase(targetApp)) {
                                if (targetContact != null && !targetContact.trim().isEmpty()) {
                                    shareIntent.putExtra(Intent.EXTRA_EMAIL, new String[]{ targetContact.trim() });
                                }
                            }

                            Intent chooser = Intent.createChooser(shareIntent, "Enviar Factura C — Punto Remis");
                            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            startActivity(chooser);
                        } catch (Exception e) {
                            Log.e(TAG, "Error lanzando Intent shareInvoicePdf: " + e.getMessage());
                        }
                    }
                });
                return true;
            } catch (Exception e) {
                Log.e(TAG, "Error en shareInvoicePdf: " + e.getMessage());
                return false;
            }
        }

        @JavascriptInterface
        public void requestLocationPermissions() {
            Log.i(TAG, "📱 JS → requestLocationPermissions()");
            MainActivity.this.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        boolean hasFine = checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
                        if (!hasFine) {
                            requestPermissions(new String[]{
                                android.Manifest.permission.ACCESS_FINE_LOCATION,
                                android.Manifest.permission.ACCESS_COARSE_LOCATION
                            }, 7001);
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public void requestBackgroundLocationPermission() {
            Log.i(TAG, "📱 JS → requestBackgroundLocationPermission()");
            MainActivity.this.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                            // En Android 11+ (API 30+), redirigir directamente a la pantalla de Ajustes de la App
                            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                            intent.setData(Uri.parse("package:" + getPackageName()));
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(intent);
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                                requestPermissions(new String[]{android.Manifest.permission.ACCESS_BACKGROUND_LOCATION}, 7002);
                            } else {
                                requestPermissions(new String[]{
                                    android.Manifest.permission.ACCESS_FINE_LOCATION,
                                    android.Manifest.permission.ACCESS_COARSE_LOCATION
                                }, 7001);
                            }
                        }
                    } catch (Exception e) {
                        Log.e(TAG, "❌ Error requesting background location permission:", e);
                        try {
                            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                            intent.setData(Uri.parse("package:" + getPackageName()));
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(intent);
                        } catch (Exception ex) {
                            Log.e(TAG, "❌ Fallback intent failed:", ex);
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public void openAppSettings() {
            Log.i(TAG, "📱 JS → openAppSettings()");
            MainActivity.this.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        intent.setData(Uri.parse("package:" + getPackageName()));
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(intent);
                    } catch (Exception e) {
                        Log.e(TAG, "❌ Error opening app settings:", e);
                    }
                }
            });
        }

        @JavascriptInterface
        public void openLocationSettings() {
            Log.i(TAG, "📱 JS → openLocationSettings()");
            MainActivity.this.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(intent);
                    } catch (Exception e) {
                        Log.e(TAG, "❌ Error opening location settings:", e);
                    }
                }
            });
        }

        @JavascriptInterface
        public String getAppVersionName() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                Log.e(TAG, "Error getting versionName", e);
                return "1.2.44";
            }
        }

        @JavascriptInterface
        public void speak(String text) {
            if (text == null || text.trim().isEmpty()) return;
            Log.i(TAG, "📱 JS → speak: \"" + text + "\"");
            try {
                LocationTrackingService.speakText(text, MainActivity.this);
            } catch (Exception e) {
                Log.e(TAG, "❌ Error delegating speak to LocationTrackingService:", e);
            }
        }

        @JavascriptInterface
        public void speakMandatory(String text, boolean enqueue) {
            if (text == null || text.trim().isEmpty()) return;
            Log.i(TAG, "📱 JS → speakMandatory (enqueue=" + enqueue + "): \"" + text + "\"");
            try {
                LocationTrackingService.speakMandatoryText(text, enqueue, MainActivity.this);
            } catch (Exception e) {
                Log.e(TAG, "❌ Error delegating speakMandatory to LocationTrackingService:", e);
            }
        }

        @JavascriptInterface
        public void syncRadarTrackingState(String radarId, boolean initialAlertFired, double lastOverspeedAlertTime, boolean dismissedByUser, boolean remove) {
            try {
                LocationTrackingService.syncRadarStateFromJs(radarId, initialAlertFired, (long) lastOverspeedAlertTime, dismissedByUser, remove);
            } catch (Exception e) {
                Log.e(TAG, "❌ Error syncing radar state to LocationTrackingService:", e);
            }
        }

        @JavascriptInterface
        public void syncRadarTrackingStateFull(
                String radarId,
                boolean initialAlertFired,
                double lastOverspeedAlertTime,
                boolean dismissedByUser,
                boolean safeSpeedBeepsPlayed,
                double distanciaAnterior,
                boolean remove) {
            try {
                LocationTrackingService.syncRadarStateFromJsFull(
                        radarId,
                        initialAlertFired,
                        (long) lastOverspeedAlertTime,
                        dismissedByUser,
                        safeSpeedBeepsPlayed,
                        (float) distanciaAnterior,
                        remove
                );
            } catch (Exception e) {
                Log.e(TAG, "❌ Error syncing full radar state to LocationTrackingService:", e);
            }
        }

        @JavascriptInterface
        public boolean playAudio(String audioUrl, String fallbackText) {
            if (audioUrl == null || audioUrl.trim().isEmpty()) return false;
            Log.i(TAG, "📱 JS → playAudio: " + audioUrl);
            try {
                if (LocationTrackingService.instance != null) {
                    LocationTrackingService.instance.playAudioAlert(audioUrl, fallbackText);
                    return true;
                } else {
                    LocationTrackingService.speakText(fallbackText, MainActivity.this);
                    return true;
                }
            } catch (Exception e) {
                Log.e(TAG, "❌ Error delegating playAudio to LocationTrackingService:", e);
                return false;
            }
        }

        @JavascriptInterface
        public void stopAudio() {
            Log.i(TAG, "📱 JS → stopAudio()");
            try {
                LocationTrackingService.stopAllAudio();
            } catch (Exception e) {
                Log.e(TAG, "❌ Error delegating stopAudio to LocationTrackingService:", e);
            }
        }

        @JavascriptInterface
        public void setVoiceMuted(boolean muted) {
            Log.i(TAG, "📱 JS → setVoiceMuted: " + muted);
            try {
                LocationTrackingService.setVoiceMuted(muted);
            } catch (Exception e) {
                Log.e(TAG, "❌ Error delegating setVoiceMuted to LocationTrackingService:", e);
            }
        }

        @JavascriptInterface
        public void setAlertVolume(int percent) {
            Log.i(TAG, "📱 JS → setAlertVolume: " + percent + "%");
            try {
                LocationTrackingService.setAlertVolume(percent, MainActivity.this);
            } catch (Exception e) {
                Log.e(TAG, "❌ Error delegating setAlertVolume to LocationTrackingService:", e);
            }
        }

        @JavascriptInterface
        public void setDriverName(String name) {
            if (name == null || name.trim().isEmpty()) return;
            Log.i(TAG, "📱 JS → setDriverName: " + name);
            try {
                LocationTrackingService.setDriverName(name, MainActivity.this);
            } catch (Exception e) {
                Log.e(TAG, "❌ Error delegating setDriverName to LocationTrackingService:", e);
            }
        }

        @JavascriptInterface
        public int getAlertVolume() {
            return LocationTrackingService.alertVolumePercent;
        }

        @JavascriptInterface
        public void setShiftActive(boolean active) {
            Log.i(TAG, "📱 JS → setShiftActive: " + active);
            try {
                LocationTrackingService.setShiftActive(active, MainActivity.this);
            } catch (Exception e) {
                Log.e(TAG, "❌ Error delegating setShiftActive to LocationTrackingService:", e);
            }
        }

        @JavascriptInterface
        public boolean isShiftActive() {
            return LocationTrackingService.isShiftActive;
        }

        @JavascriptInterface
        public void setUserRole(String role) {
            if (role == null || role.trim().isEmpty()) return;
            String cleanRole = role.trim().toLowerCase();
            Log.i(TAG, "📱 JS → setUserRole: " + cleanRole);
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                prefs.edit().putString("userRole", cleanRole).apply();
            } catch (Exception e) {
                Log.e(TAG, "Error saving userRole in SharedPreferences:", e);
            }
        }

        @JavascriptInterface
        public String getUserRole() {
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                return prefs.getString("userRole", "");
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public int getAppVersionCode() {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    return (int) getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode();
                } else {
                    return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
                }
            } catch (Exception e) {
                Log.e(TAG, "Error getting versionCode", e);
                return 53;
            }
        }

        @JavascriptInterface
        public boolean canDrawOverlays() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                return Settings.canDrawOverlays(MainActivity.this);
            }
            return true;
        }

        @JavascriptInterface
        public void requestOverlayPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                try {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:" + getPackageName()));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception e) {
                    Log.e(TAG, "Error opening overlay settings:", e);
                }
            }
        }

        @JavascriptInterface
        public void showOverlayAlert(String type, String title, String subtitle, int limit, int speed, int dist, String audioMessage) {
            try {
                if (LocationTrackingService.instance != null) {
                    LocationTrackingService.instance.showFloatingOverlay(type, title, subtitle, limit, speed, dist, audioMessage);
                }
            } catch (Exception e) {
                Log.e(TAG, "Error in showOverlayAlert bridge:", e);
            }
        }

        @JavascriptInterface
        public void hideOverlayAlert() {
            try {
                LocationTrackingService.hideFloatingOverlay();
            } catch (Exception e) {
                Log.e(TAG, "Error in hideOverlayAlert bridge:", e);
            }
        }

        @JavascriptInterface
        public void restartGpsEngine() {
            Log.i(TAG, "📱 JS → restartGpsEngine()");
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                String savedUserId = prefs.getString("userId", null);
                String savedDriverName = prefs.getString("driverName", "Chofer");
                String savedFleetId = prefs.getString("fleetId", null);
                String savedServerUrl = prefs.getString("serverUrl", "https://fleetadmin-web-nueva.onrender.com");
                boolean activeShift = prefs.getBoolean("is_shift_active", LocationTrackingService.isShiftActive);

                Intent serviceIntent = new Intent(MainActivity.this, LocationTrackingService.class);
                if (savedUserId != null) serviceIntent.putExtra("userId", savedUserId);
                serviceIntent.putExtra("driverName", savedDriverName);
                if (savedFleetId != null) serviceIntent.putExtra("fleetId", savedFleetId);
                serviceIntent.putExtra("serverUrl", savedServerUrl);
                serviceIntent.putExtra("isShiftActive", activeShift);
                androidx.core.content.ContextCompat.startForegroundService(MainActivity.this, serviceIntent);

                if (LocationTrackingService.instance != null) {
                    LocationTrackingService.instance.requestImmediateGpsFix();
                }
            } catch (Exception e) {
                Log.e(TAG, "Error en restartGpsEngine bridge:", e);
            }
        }

        @JavascriptInterface
        public void setForceUpdateLocked(boolean locked, String message, String updateUrl) {
            isForceUpdateLocked = locked;
            Log.i(TAG, "🚀 [FORCE-UPDATE] Native lock=" + locked);
            if (locked) {
                new Thread(() -> {
                    ToneGenerator tg = null;
                    try {
                        tg = new ToneGenerator(AudioManager.STREAM_ALARM, 100);
                        tg.startTone(ToneGenerator.TONE_PROP_BEEP2, 220);
                        Thread.sleep(280);
                        tg.startTone(ToneGenerator.TONE_PROP_PROMPT, 260);
                        Thread.sleep(300);
                    } catch (Exception e) {
                        Log.w(TAG, "⚠️ Error reproduciendo ToneGenerator de actualización:", e);
                    } finally {
                        if (tg != null) {
                            try { tg.release(); } catch (Exception ignored) {}
                        }
                    }
                }).start();

                try {
                    LocationTrackingService.speakMandatoryText(
                        "Atención. Actualización obligatoria disponible. Presioná Actualizar Ahora para continuar.",
                        false,
                        MainActivity.this
                    );
                } catch (Exception e) {
                    Log.w(TAG, "⚠️ Error en TTS de Force Update:", e);
                }
            }
        }

        @JavascriptInterface
        public void triggerImmediatePlayStoreUpdate(String fallbackUrl) {
            Log.i(TAG, "🚀 [REMOTE-UPDATE] triggerImmediatePlayStoreUpdate()");
            runOnUiThread(() -> {
                try {
                    updateCheckedOrDismissed = false;
                    if (isInstalledFromPlayStore()) {
                        checkPlayStoreUpdate();
                    } else if (fallbackUrl != null && !fallbackUrl.trim().isEmpty()) {
                        Log.i(TAG, "📦 App instalada por fuera de Play Store; manteniendo bloqueo hasta descargar: " + fallbackUrl);
                    }
                } catch (Exception e) {
                    Log.e(TAG, "Error disparando Play Store In-App Update:", e);
                }
            });
        }

        @JavascriptInterface
        public void openForceUpdateUrl(String url) {
            final String targetUrl = (url != null && !url.trim().isEmpty())
                ? url.trim()
                : "https://play.google.com/store/apps/details?id=com.fleetadminpro.app";
            isForceUpdateLocked = true;
            runOnUiThread(() -> {
                try {
                    if (targetUrl.contains("play.google.com/store/apps/details?id=")) {
                        try {
                            String pkg = Uri.parse(targetUrl).getQueryParameter("id");
                            if (pkg != null && !pkg.isEmpty()) {
                                Intent marketIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg));
                                marketIntent.setPackage("com.android.vending");
                                marketIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                startActivity(marketIntent);
                                return;
                            }
                        } catch (Exception ignored) {}
                    }
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception e) {
                    Log.e(TAG, "❌ Error abriendo URL de actualización obligatoria:", e);
                }
            });
        }

        @JavascriptInterface
        public void syncActiveAlertsNow() {
            Log.i(TAG, "📡 [ALERTS-BRIDGE] syncActiveAlertsNow() solicitado desde WebView");
            LocationTrackingService.syncActiveAlertsFromJs();
        }

        @JavascriptInterface
        public void exitApp() {
            Log.i(TAG, "🚪 [BACK-NAV] exitApp() confirmado");
            runOnUiThread(() -> finishAppCleanly());
        }

    }
}
