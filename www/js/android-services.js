/* ============================================
   FleetAdmin Pro — Android Native Services v3.0
   
   Puente JS ↔ Android Nativo para:
   1. Foreground Service REAL via NativeServiceBridge.startTracking()
   2. BackgroundMode Cordova plugin como 2da capa de protección
   3. Recepción de coordenadas del GPS nativo via window._onNativeGPS()
   4. Solicitud de exención de batería via Intent nativo
   5. Fallback PWA para navegadores web
   
   Arquitectura v3.0 (Senior):
   ┌──────────────────────────────────────────────────────────────────┐
   │  JS (WebView)                                                    │
   │  ├─ window.NativeServiceBridge.startTracking()                  │
   │  │   → startForegroundService(LocationTrackingService.class)    │
   │  │   → startForeground() + PARTIAL_WAKE_LOCK + GPS_PROVIDER    │
   │  │                                                               │
   │  ├─ BackgroundMode.enable() (2da capa, desactiva JS throttle)   │
   │  │                                                               │
   │  └─ window._onNativeGPS(lat, lng, speed, brg)                  │
   │      ← evaluateJavascript() desde LocationTrackingService.java  │
   │      → firebaseDB.ref('driver_positions/{userId}').set({...})   │
   └──────────────────────────────────────────────────────────────────┘
   ============================================ */

const AndroidServices = (() => {

    let _nativeGPSActive = false;
    let _silentAudio = null;
    let _lastNativeGPSTime = 0;

    // =============================================
    // DETECCIÓN DE PLATAFORMA
    // =============================================

    function isNativeAndroid() {
        return (
            _hasNativeBridge() ||
            (typeof Capacitor !== 'undefined' &&
            Capacitor.isNativePlatform() &&
            Capacitor.getPlatform() === 'android')
        );
    }

    function isCapacitorAvailable() {
        return typeof Capacitor !== 'undefined' && Capacitor.Plugins;
    }

    /**
     * Verifica si el bridge nativo Java está disponible.
     * (Registrado en MainActivity.java como @JavascriptInterface)
     */
    function _hasNativeBridge() {
        return typeof window.NativeServiceBridge !== 'undefined';
    }

    // =============================================
    // 1. FOREGROUND SERVICE — INMORTALIDAD GPS
    // 
    // CAPA 1: NativeServiceBridge → startForegroundService()
    //         Arranca LocationTrackingService.java REAL
    //
    // CAPA 2: BackgroundMode plugin → evita JS throttling
    //         Desactiva optimizaciones del WebView
    //
    // CAPA 3: Audio silencioso PWA (fallback web)
    // =============================================

    async function enableForegroundService(shiftId, vehiclePlate) {
        console.log('📱 AndroidServices: enableForegroundService() llamado');
        console.log(`📱 AndroidServices: shiftId=${shiftId} | plate=${vehiclePlate}`);
        setShiftActive(Boolean(shiftId));

        // Registrar receptor de GPS nativo SIEMPRE primero
        _registerNativeGPSReceiver();

        // Obtener userId, driverName, fleetId y role para pasarle al Service Java
        const userId = (typeof Auth !== 'undefined') ? (Auth.getUserId() || Auth.getUserName()) : null;
        const driverName = (typeof Auth !== 'undefined') ? (Auth.getUserName() || 'Chofer') : 'Chofer';
        const fleetId = (typeof Auth !== 'undefined') ? Auth.getFleetId() : null;
        const userRole = (typeof Auth !== 'undefined' && typeof Auth.getRole === 'function') ? Auth.getRole() : null;
        if (userRole) setUserRole(userRole);

        // === RUTA A: NATIVO ANDROID (Capacitor con bridge Java) ===
        if (isNativeAndroid()) {
            try {
                // ── CAPA 1: Arrancar el Foreground Service Java REAL ──
                const serverUrl = (window.location.hostname === 'localhost' || 
                                   window.location.hostname === '127.0.0.1' ||
                                   window.location.protocol === 'file:') 
                                   ? 'https://fleetadmin-web-nueva.onrender.com' 
                                   : window.location.origin;

                let attempts = 0;
                const launchNativeService = () => {
                    attempts++;
                    if (_hasNativeBridge()) {
                        console.log(`📱 AndroidServices: 🔥 CAPA 1 — Arrancando LocationTrackingService via NativeServiceBridge (intento ${attempts})`);
                        console.log(`📱 AndroidServices: userId=${userId} | driverName=${driverName} | fleetId=${fleetId} | serverUrl=${serverUrl}`);
                        
                        if (userRole && typeof window.NativeServiceBridge.setUserRole === 'function') {
                            window.NativeServiceBridge.setUserRole(userRole);
                        }
                        if (typeof window.NativeServiceBridge.setShiftActive === 'function') {
                            window.NativeServiceBridge.setShiftActive(Boolean(shiftId));
                        }
                        window.NativeServiceBridge.startTracking(userId, driverName, fleetId, serverUrl);
                        if (typeof window.NativeServiceBridge.setShiftActive === 'function') {
                            window.NativeServiceBridge.setShiftActive(Boolean(shiftId));
                        }
                        _nativeGPSActive = true;
                        console.log('📱 AndroidServices: ✅ LocationTrackingService ARRANCADO — GPS nativo + Firebase Direct');
                    } else if (attempts < 15) {
                        console.log(`📱 AndroidServices: Esperando puente NativeServiceBridge... (reintento ${attempts}/15)`);
                        setTimeout(launchNativeService, 200);
                    } else {
                        console.warn('📱 AndroidServices: ⚠️ NativeServiceBridge NO disponible tras 15 intentos — el Service Java NO se arrancó');
                    }
                };
                launchNativeService();
                return;
            } catch (e) {
                console.error('📱 AndroidServices: Error en ruta nativa:', e);
                // Caer al fallback PWA
            }
        }

        // === RUTA B: FALLBACK PWA (Chrome/Safari en Android) ===
        console.log('📱 AndroidServices: CAPA 3 — Usando fallback PWA (audio silencioso + Wake Lock)');
        enableWebWakeLockHack();

        // Web Notification persistente (simula foreground service en PWA)
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && navigator.serviceWorker) {
            try {
                const reg = await navigator.serviceWorker.ready;
                await reg.showNotification('Punto Remis: Turno activo', {
                    body: `📍 GPS de alta precisión — ${vehiclePlate || 'En turno'}`,
                    icon: 'assets/icon-192.png',
                    tag: 'gps-tracking-fg',
                    silent: true,
                    requireInteraction: true
                });
            } catch (e) {
                console.warn('📱 AndroidServices: No se pudo mostrar notificación PWA:', e);
            }
        }
    }

    /**
     * Detiene el Foreground Service al finalizar el turno.
     */
    async function disableForegroundService() {
        console.log('📱 AndroidServices: disableForegroundService() llamado');

        _nativeGPSActive = false;
        setShiftActive(false);

        // Detener audio/TTS residual antes de apagar el servicio
        try { stopAudio(); } catch (e) {}
        try {
            if (typeof window !== 'undefined' && window.speechSynthesis && typeof window.speechSynthesis.cancel === 'function') {
                window.speechSynthesis.cancel();
            }
        } catch (e) {}

        if (isNativeAndroid()) {
            // ── CAPA 1: Detener el Service Java ──
            if (_hasNativeBridge()) {
                try {
                    window.NativeServiceBridge.stopTracking();
                    console.log('📱 AndroidServices: ✅ LocationTrackingService DETENIDO');
                } catch (e) {
                    console.error('📱 AndroidServices: Error deteniendo Service Java:', e);
                }
            }
        }

        // Limpiar fallback PWA
        disableWebWakeLockHack();

        // Cerrar notificación PWA si existe
        if (navigator.serviceWorker) {
            try {
                const reg = await navigator.serviceWorker.ready;
                const notifications = await reg.getNotifications({ tag: 'gps-tracking-fg' });
                notifications.forEach(n => n.close());
            } catch (e) { /* ignorar */ }
        }
    }

    // =============================================
    // 2. RECEPTOR DE GPS NATIVO
    //
    // El LocationTrackingService.java llama:
    //   window._onNativeGPS(lat, lng, speed, bearing)
    // via evaluateJavascript() desde el thread nativo.
    //
    // PARIDAD: El formato del objeto Firebase es IDÉNTICO
    // al que usa gps-permissions.js/_forceSendPosition()
    // para la ruta Web. Campos:
    //   { lat, lng, heading, speed, battery, driverName, updated_at, _source }
    // =============================================

    function _registerNativeGPSReceiver() {
        if (window._onNativeGPS) {
            console.log('📱 AndroidServices: _onNativeGPS ya registrado');
            return;
        }

        window._onNativeGPS = async function(lat, lng, speed, bearing) {
            _lastNativeGPSTime = Date.now();

            // Filtrar rumbo inválido (< 0 o no numérico) para no enviar falso 0.0 al Copiloto
            const validBearing = (typeof bearing === 'number' && !isNaN(bearing) && bearing >= 0) ? bearing : null;

            // --- INTEGRACIÓN DE COPILOTO DE RADARES (siempre activo) ---
            if (typeof CopilotModule !== 'undefined') {
                // LocationTrackingService.java ya envía la velocidad en km/h (getSpeed() * 3.6)
                const currentSpeedKmH = (typeof speed === 'number' && !isNaN(speed) && speed >= 0)
                    ? Math.round(speed)
                    : null;
                CopilotModule.checkProximity(lat, lng, currentSpeedKmH, validBearing, null, 'kmh');
            }

            // Validar que estemos en turno activo para enviar a Firebase
            const inShift = localStorage.getItem('active_shift_state') === 'true';
            if (!inShift) return;

            // Obtener userId
            const userId = (typeof Auth !== 'undefined') 
                ? (Auth.getUserId() || Auth.getUserName()) 
                : null;
            if (!userId || typeof firebaseDB === 'undefined') return;

            // Obtener batería
            let batteryLevel = null;
            if (navigator.getBattery) {
                try {
                    const b = await navigator.getBattery();
                    batteryLevel = Math.round(b.level * 100);
                } catch(e) {}
            }

            // ══════════════════════════════════════════════
            // PARIDAD: Mismo formato que _forceSendPosition()
            // en gps-permissions.js (ruta Web)
            // ══════════════════════════════════════════════
            try {
                await window.sendLocationToServer(
                    lat,
                    lng,
                    bearing || 0,
                    speed || 0,
                    batteryLevel,
                    'native_foreground_service'
                );
            } catch (e) {
                console.warn('📱 _onNativeGPS: Error enviando al servidor:', e);
            }
        };

        console.log('📱 AndroidServices: ✅ window._onNativeGPS registrado — esperando coordenadas del Service Java');
    }

    /**
     * Verifica si el GPS nativo está enviando datos.
     * Útil para mostrar warnings si el Service se murió.
     */
    function isNativeGPSAlive() {
        if (!_nativeGPSActive) return false;
        // Considerar "vivo" si recibimos datos en los últimos 15 segundos
        return (Date.now() - _lastNativeGPSTime) < 15000;
    }

    function isTrackingActive() {
        return _nativeGPSActive;
    }

    // =============================================
    // 3. SOLICITUD DE EXENCIÓN DE BATERÍA
    //
    // RUTA A: NativeServiceBridge.requestBatteryExemption()
    //   → Intent directo ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
    //   → Diálogo NATIVO del sistema Android
    //
    // RUTA B: BackgroundMode.disableBatteryOptimizations()
    //   → Depende del plugin Cordova
    //
    // RUTA C: App.openAppSettings() → manual del usuario
    // =============================================

    async function requestBatteryExemption() {
        console.log('📱 AndroidServices: requestBatteryExemption() llamado');

        try {
            localStorage.setItem('battery_exemption_granted', 'true');
            localStorage.setItem('battery_banner_dismissed', 'true');
        } catch (e) {}

        if (!isNativeAndroid()) {
            console.log('📱 AndroidServices: No es Android nativo, saltando battery exemption');
            return;
        }

        // ── RUTA A: Bridge nativo directo (más confiable) ──
        if (_hasNativeBridge()) {
            try {
                if (typeof window.NativeServiceBridge.requestBatteryExemption === 'function') {
                    window.NativeServiceBridge.requestBatteryExemption();
                    console.log('📱 AndroidServices: ✅ Diálogo nativo de batería mostrado');
                    return;
                }
                if (typeof window.NativeServiceBridge.openAppSettings === 'function') {
                    window.NativeServiceBridge.openAppSettings();
                    console.log('📱 AndroidServices: ✅ Ajustes de aplicación abiertos via openAppSettings');
                    return;
                }
            } catch (e) {
                console.warn('📱 AndroidServices: Bridge battery exemption falló:', e);
                try {
                    if (typeof window.NativeServiceBridge.openAppSettings === 'function') {
                        window.NativeServiceBridge.openAppSettings();
                        return;
                    }
                } catch (_e2) {}
            }
        }

        // ── RUTA B / C: Fallback manual ──
        if (typeof Capacitor !== 'undefined' && Capacitor.Plugins && Capacitor.Plugins.App && Capacitor.Plugins.App.openAppSettings) {
            if (typeof Components !== 'undefined') {
                Components.showToast(
                    '⚡ Andá a "Batería" → "Sin restricciones" para que el GPS funcione con la pantalla apagada',
                    'warning'
                );
            }
            await Capacitor.Plugins.App.openAppSettings();
        }
    }

    /**
     * Pide permiso de UBICACIÓN EN SEGUNDO PLANO (Background Location)
     * Requerido para Android 10+ para que el GPS no se corte.
     */
        /**
     * Verifica si la app tiene permiso para mostrar alertas flotantes sobre Uber/DiDi/Waze.
     */
    function canDrawOverlays() {
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.canDrawOverlays === 'function') {
            return window.NativeServiceBridge.canDrawOverlays();
        }
        return false;
    }

    /**
     * Abre los ajustes del sistema para permitir mostrar sobre otras aplicaciones.
     */
    function requestOverlayPermission() {
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.requestOverlayPermission === 'function') {
            window.NativeServiceBridge.requestOverlayPermission();
            return true;
        }
        return false;
    }

    async function requestBackgroundLocationPermission() {
        if (!isNativeAndroid()) return true;

        try {
            if (_hasNativeBridge()) {
                if (typeof window.NativeServiceBridge.requestBackgroundLocationPermission === 'function') {
                    console.log('📱 AndroidServices: Solicitando permiso Background Location via Bridge (requestBackgroundLocationPermission)');
                    window.NativeServiceBridge.requestBackgroundLocationPermission();
                    return true;
                }
                if (typeof window.NativeServiceBridge.requestBackgroundLocation === 'function') {
                    console.log('📱 AndroidServices: Solicitando permiso Background Location via Bridge (requestBackgroundLocation)');
                    window.NativeServiceBridge.requestBackgroundLocation();
                    return true;
                }
                if (typeof window.NativeServiceBridge.openAppSettings === 'function') {
                    window.NativeServiceBridge.openAppSettings();
                    return true;
                }
            }
            
            // Fallback: abrir configuración de la app
            if (typeof Capacitor !== 'undefined' && Capacitor.Plugins && Capacitor.Plugins.App && Capacitor.Plugins.App.openAppSettings) {
                await Capacitor.Plugins.App.openAppSettings();
                return true;
            }
        } catch (e) {
            console.error('📱 AndroidServices: Error pidiendo background location:', e);
            return false;
        }
    }

    /**
     * Muestra un diálogo explicativo de por qué necesitamos la ubicación "Todo el tiempo".
     * Exigido por las políticas de Google Play.
     * v192 FIX: Agrega guardia de localStorage para evitar mostrar el diálogo
     * si el permiso ya fue concedido en una sesión anterior.
     */
    function showBackgroundLocationDialog(onConfirm) {
        if (!isNativeAndroid()) {
            if (onConfirm) onConfirm();
            return;
        }

        // CAPA 1: Verificar localStorage (persiste entre sesiones)
        if (localStorage.getItem('bg_location_perm_granted') === 'true') {
            console.log('📱 AndroidServices: ✅ BG location ya concedida (localStorage) — omitiendo diálogo');
            if (onConfirm) onConfirm();
            return;
        }

        // CAPA 2: Si el permiso ya está otorgado en segundo plano (bridge nativo), omitimos el diálogo del todo
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.isBackgroundLocationGranted === 'function') {
            try {
                if (window.NativeServiceBridge.isBackgroundLocationGranted()) {
                    console.log('📱 AndroidServices: ✅ Ubicación en segundo plano ya concedida — omitiendo diálogo');
                    localStorage.setItem('bg_location_perm_granted', 'true');
                    if (onConfirm) onConfirm();
                    return;
                }
            } catch (e) {
                console.warn('Error al verificar isBackgroundLocationGranted:', e);
            }
        }

        const bodyHTML = `
            <div style="text-align:center; padding:var(--space-2);">
                <div style="font-size:3.5rem; margin-bottom:var(--space-4);">📍</div>
                <h3 style="font-size:var(--font-size-xl); font-weight:800; margin-bottom:var(--space-3); color:var(--text-primary);">
                    Ubicación en Segundo Plano
                </h3>
                <p style="font-size:var(--font-size-sm); color:var(--text-secondary); margin-bottom:var(--space-4); line-height:1.6;">
                    Punto Alertas recopila datos de ubicación para permitir el <strong>seguimiento en tiempo real de tu vehículo</strong> y el <strong>envío de alertas de seguridad</strong> incluso cuando la aplicación está cerrada o no está en uso.
                </p>
                <div style="background:rgba(59,130,246,0.1); border-radius:var(--radius-lg); padding:var(--space-4); text-align:left; border:1px solid rgba(59,130,246,0.2);">
                    <div style="font-weight:700; color:#3b82f6; margin-bottom:var(--space-2); font-size:var(--font-size-sm);">
                        💡 Instrucción para el siguiente paso:
                    </div>
                    <p style="font-size:0.85rem; color:var(--text-secondary); margin:0;">
                        Seleccioná la opción <strong>"Permitir todo el tiempo"</strong> (o "Allow all the time") para asegurar que el sistema de SOS y Radar funcione correctamente mientras conducís.
                    </p>
                </div>
            </div>
        `;

        // v192 FIX: Guardar flag en localStorage cuando el usuario confirma,
        // usando una función nombrada en lugar de serializar onConfirm.toString()
        window._bgLocationConfirmCallback = onConfirm;

        Components.showModal(
            '📍 Permiso de Ubicación',
            bodyHTML,
            `
                <button class="btn btn-secondary" onclick="Components.closeModal()">Después</button>
                <button class="btn btn-primary" style="min-width:180px;" onclick="Components.closeModal(); AndroidServices.requestBackgroundLocationPermission(); localStorage.setItem('bg_location_perm_granted','true'); if(typeof window._bgLocationConfirmCallback === 'function') { window._bgLocationConfirmCallback(); window._bgLocationConfirmCallback = null; }">
                    Configurar Ahora
                </button>
            `,
            { staticBackdrop: true }
        );
    }

    /**
     * Muestra un modal explicativo ANTES de pedir la exención.
     * Los usuarios tienden a rechazar diálogos del sistema sin leerlos.
     * Si force === true, se muestra incondicionalmente (útil para Ajustes manuales en Samsung One UI).
     */
    function showBatteryExemptionDialog(force = false) {
        if (!isNativeAndroid()) return;
        if (typeof Components === 'undefined') return;

        // Si la exención de batería ya fue otorgada o guardada y no es forzada, omitir el diálogo automático
        if (!force) {
            try {
                if (localStorage.getItem('battery_exemption_granted') === 'true') {
                    console.log('📱 AndroidServices: ✅ Exención de batería ya guardada en localStorage — omitiendo diálogo automático');
                    return;
                }
                if (_hasNativeBridge() && typeof window.NativeServiceBridge.isBatteryOptimized === 'function') {
                    if (!window.NativeServiceBridge.isBatteryOptimized()) {
                        localStorage.setItem('battery_exemption_granted', 'true');
                        localStorage.setItem('battery_banner_dismissed', 'true');
                        console.log('📱 AndroidServices: ✅ Exención de batería ya otorgada — omitiendo diálogo automático');
                        return;
                    }
                }
            } catch (e) {
                console.warn('Error verificando exención de batería:', e);
            }
        }

        console.log('📱 AndroidServices: Mostrando diálogo de exención de batería (force=' + force + ')');

        const bodyHTML = `
            <div style="text-align:center; padding:8px 0;">
                <div style="font-size:3rem; margin-bottom:12px;">🔋</div>
                <div style="font-size:1.1rem; font-weight:700; color:var(--text-primary); margin-bottom:16px;">
                    Configuración de Batería en Segundo Plano
                </div>
                <div style="font-size:0.9rem; color:var(--text-secondary); line-height:1.6; margin-bottom:20px; padding:0 8px;">
                    Para que el <strong>GPS y las alertas por voz funcionen con la pantalla apagada o usando Uber / DiDi</strong>, 
                    desactivá la optimización de batería.
                </div>
                <div style="margin-top:16px; padding:12px; background:rgba(234,179,8,0.1); border:1px solid rgba(234,179,8,0.3); border-radius:12px; text-align:left;">
                    <div style="font-size:0.85rem; color:#fde047; font-weight:600; margin-bottom:6px;">⚡ Instrucción obligatoria:</div>
                    <ul style="font-size:0.8rem; color:var(--text-secondary); margin:0; padding-left:16px; line-height:1.8;">
                        <li>1. Tocá <strong>"Configurar Ahora"</strong>.</li>
                        <li>2. Si ves un diálogo de confirmación → tocá <strong>"Permitir"</strong>.</li>
                        <li>3. En teléfonos <strong>Samsung / Motorola / Xiaomi</strong>: tocá <strong>"Batería"</strong> y elegí <strong>"Sin restricciones"</strong>.</li>
                    </ul>
                </div>
            </div>
        `;

        const footerHTML = `
            <button class="btn btn-ghost" onclick="Components.closeModal()">Después</button>
            <button class="btn btn-primary" style="min-width:160px;" onclick="Components.closeModal(); AndroidServices.requestBatteryExemption();">
                ⚡ Configurar Ahora
            </button>
        `;

        Components.showModal('⚡ Optimización de Batería', bodyHTML, footerHTML);
    }

    // =============================================
    // 4. WEB WAKELOCK HACK (Fallback PWA)
    //
    // Para cuando la app se ejecuta como PWA en Chrome
    // (no como APK nativo con Capacitor).
    // Reproduce audio silencioso para que Android piense
    // que es una app de música y no suspenda el JS.
    // =============================================

    function enableWebWakeLockHack() {
        if (_silentAudio) return;
        try {
            // WAV silencioso mínimo en base64 (44 bytes)
            const silentURI = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
            _silentAudio = new Audio(silentURI);
            _silentAudio.loop = true;
            _silentAudio.volume = 0.01;

            const p = _silentAudio.play();
            if (p !== undefined) {
                p.then(() => {
                    console.log('🛡️ WebWakeLock: Audio silencioso activado — PWA no se suspenderá');
                }).catch(() => {
                    console.warn('🛡️ WebWakeLock: Audio silencioso bloqueado por autoplay policy');
                    if (typeof window.showAudioUnlockBanner === 'function') window.showAudioUnlockBanner();
                });
            }
        } catch (e) {
            console.warn('🛡️ WebWakeLock: Error activando audio silencioso:', e);
        }

        // Screen Wake Lock API (complementario)
        if ('wakeLock' in navigator) {
            navigator.wakeLock.request('screen').then(lock => {
                console.log('🛡️ WebWakeLock: Screen Wake Lock adquirido');
            }).catch(e => {
                console.warn('🛡️ WebWakeLock: Screen Wake Lock no disponible:', e.message);
            });
        }
    }

    function disableWebWakeLockHack() {
        if (_silentAudio) {
            try {
                _silentAudio.pause();
                _silentAudio.src = '';
            } catch (e) { /* ignorar */ }
            _silentAudio = null;
            console.log('🛡️ WebWakeLock: Audio silencioso detenido');
        }
    }

    // =============================================
    // 5. INICIALIZACIÓN AUTOMÁTICA
    //
    // Si estamos en Capacitor, registrar el receptor
    // de GPS nativo al cargar el módulo.
    // =============================================

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => {
                if (isNativeAndroid()) {
                    _registerNativeGPSReceiver();
                    console.log('📱 AndroidServices: Módulo inicializado en modo NATIVO');
                    console.log('📱 AndroidServices: NativeServiceBridge disponible:', _hasNativeBridge());
                } else {
                    console.log('📱 AndroidServices: Módulo inicializado en modo WEB/PWA');
                }
            });
        } else {
            if (typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform && Capacitor.isNativePlatform()) {
                _registerNativeGPSReceiver();
            }
        }
    }

    // =========================================================================
    // MOTOR DE SÍNTESIS DE VOZ BLINDADO (Anti-Recorte Chrome / WebView)
    // =========================================================================
    window._faActiveSpeechUtterances = window._faActiveSpeechUtterances || new Set();
    let _ttsHeartbeat = null;
    let _ttsSentenceQueue = [];
    let _isSpeakingTtsQueue = false;

    function _splitIntoShortSentences(text) {
        if (!text) return [];
        const clean = text
            .replace(/[*_~`#]/g, '')
            .replace(/[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD00-\uDFFF]/g, '')
            .replace(/\s+/g, ' ')
            .trim();

        // Dividir por delimitadores de puntuación preservando el flujo natural
        const parts = clean.match(/[^.,;!?:\n]+[.,;!?:\n]*/g) || [clean];
        const chunks = [];
        let current = '';

        for (const p of parts) {
            const trimmed = p.trim();
            if (!trimmed) continue;
            if ((current + ' ' + trimmed).length > 95 && current.length > 0) {
                chunks.push(current.trim());
                current = trimmed;
            } else {
                current = current ? (current + ' ' + trimmed) : trimmed;
            }
        }
        if (current.trim()) chunks.push(current.trim());
        return chunks.length > 0 ? chunks : [clean];
    }

    function _startTtsHeartbeat() {
        if (_ttsHeartbeat) return;
        _ttsHeartbeat = setInterval(() => {
            if (typeof window !== 'undefined' && window.speechSynthesis) {
                if (window.speechSynthesis.speaking) {
                    if (window.speechSynthesis.paused) {
                        window.speechSynthesis.resume();
                    } else {
                        // Workaround de Chromium para el bug de interrupción a los 15s
                        window.speechSynthesis.pause();
                        window.speechSynthesis.resume();
                    }
                } else if (_ttsSentenceQueue.length === 0) {
                    _stopTtsHeartbeat();
                }
            }
        }, 5000);
    }

    function _stopTtsHeartbeat() {
        if (_ttsHeartbeat) {
            clearInterval(_ttsHeartbeat);
            _ttsHeartbeat = null;
        }
    }

    function speakWithAntiCutoff(text, options = {}) {
        if (typeof window === 'undefined' || !window.speechSynthesis) return false;
        if (typeof window.unlockGlobalAudio === 'function') window.unlockGlobalAudio();

        const chunks = _splitIntoShortSentences(text);
        if (chunks.length === 0) return false;

        if (options.enqueue && _isSpeakingTtsQueue) {
            // Encolar al final de la cola activa sin cortar la frase en curso
            _ttsSentenceQueue.push(...chunks);
            return true;
        }

        try {
            window.speechSynthesis.cancel();
        } catch (_) {}
        window._faActiveSpeechUtterances.clear();
        _ttsSentenceQueue = [];
        _isSpeakingTtsQueue = false;

        _ttsSentenceQueue = [...chunks];
        _startTtsHeartbeat();
        _processNextTtsChunk(options);
        return true;
    }

    function _processNextTtsChunk(options) {
        if (_ttsSentenceQueue.length === 0) {
            _isSpeakingTtsQueue = false;
            _stopTtsHeartbeat();
            if (typeof options.onComplete === 'function') options.onComplete();
            return;
        }

        _isSpeakingTtsQueue = true;
        const chunk = _ttsSentenceQueue.shift();

        try {
            if (window.speechSynthesis.paused) window.speechSynthesis.resume();

            const utter = new SpeechSynthesisUtterance(chunk);
            utter.lang = options.lang || 'es-AR';
            utter.rate = options.rate || 1.02;
            utter.pitch = options.pitch || 1.0;

            const volPercent = parseInt(localStorage.getItem('radarVolumePercent') || '85', 10);
            utter.volume = typeof options.volume === 'number' ? options.volume : Math.max(0.1, Math.min(1.0, volPercent / 100.0));

            const voices = (typeof window.speechSynthesis.getVoices === 'function') ? window.speechSynthesis.getVoices() : [];
            if (voices && voices.length > 0) {
                const esVoice = voices.find(v => v.lang && (v.lang.includes('es-AR') || v.lang.includes('es_AR'))) ||
                                voices.find(v => v.lang && v.lang.startsWith('es'));
                if (esVoice) utter.voice = esVoice;
            }

            // Anclaje en Set global para evitar recolección por Garbage Collector de V8
            window._faActiveSpeechUtterances.add(utter);

            let finished = false;
            let chunkTimeout = null;
            const completeChunk = () => {
                if (finished) return;
                finished = true;
                window._faActiveSpeechUtterances.delete(utter);
                if (chunkTimeout) clearTimeout(chunkTimeout);
                // Breve pausa para dicción fluida y encadenamiento seguro
                setTimeout(() => _processNextTtsChunk(options), 40);
            };

            utter.onend = () => completeChunk();
            utter.onerror = (err) => {
                console.warn('⚠️ [SafeTTS] Error en fragmento:', err);
                completeChunk();
            };

            // Timeout de rescate por oración (si el navegador falla en disparar onend)
            const maxDurationMs = Math.max(2500, (chunk.length * 120) + 1500);
            chunkTimeout = setTimeout(() => {
                console.warn('⚠️ [SafeTTS] Watchdog activado para fragmento, encadenando siguiente...');
                completeChunk();
            }, maxDurationMs);

            window.speechSynthesis.speak(utter);
        } catch (err) {
            console.error('❌ [SafeTTS] Error al reproducir fragmento:', err);
            _processNextTtsChunk(options);
        }
    }

    function speak(text, options = {}) {
        if (!text || typeof text !== 'string') return false;
        const cleanText = text.trim();
        if (!cleanText) return false;

        // 1. Si es aviso obligatorio de fotomulta/exceso, priorizar speakMandatory nativo
        if (options.mandatory && _hasNativeBridge() && typeof window.NativeServiceBridge.speakMandatory === 'function') {
            try {
                window.NativeServiceBridge.speakMandatory(cleanText, !!options.enqueue);
                return true;
            } catch (e) {
                console.warn('⚠️ Error en NativeServiceBridge.speakMandatory:', e);
            }
        }

        // 2. Si existe el Bridge Nativo (APK Android), vocalizar por el servicio nativo
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.speak === 'function') {
            try {
                window.NativeServiceBridge.speak(cleanText);
                return true;
            } catch (e) {
                console.warn('⚠️ Error en NativeServiceBridge.speak, recurriendo a Web Speech:', e);
            }
        }

        // 3. Fallback universal Web Speech API con motor anti-recorte y encadenamiento de oraciones
        return speakWithAntiCutoff(cleanText, options);
    }

    function playAudio(audioUrl, fallbackText) {
        if (!audioUrl || typeof audioUrl !== 'string') return false;
        const cleanUrl = audioUrl.trim();
        if (!cleanUrl) return false;

        // 1. Si existe el Bridge Nativo (APK Android), reproducir vía MediaPlayer nativo
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.playAudio === 'function') {
            try {
                window.NativeServiceBridge.playAudio(cleanUrl, fallbackText || '');
                return true;
            } catch (e) {
                console.warn('⚠️ Error en NativeServiceBridge.playAudio, recurriendo a Web Audio:', e);
            }
        }
        return false;
    }

    function stopAudio() {
        console.log('📱 AndroidServices: stopAudio() solicitado');
        // 1. Android Nativo
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.stopAudio === 'function') {
            try {
                window.NativeServiceBridge.stopAudio();
            } catch (e) {
                console.warn('⚠️ Error en NativeServiceBridge.stopAudio:', e);
            }
        }
        // 2. Web Speech API
        if (typeof window !== 'undefined' && window.speechSynthesis) {
            try {
                window.speechSynthesis.cancel();
            } catch (e) {}
        }
    }

    function setVoiceMuted(muted) {
        console.log(`📱 AndroidServices: setVoiceMuted(${muted})`);
        localStorage.setItem('radarVoice', muted ? 'off' : 'on');
        if (muted) {
            stopAudio();
        }
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.setVoiceMuted === 'function') {
            try {
                window.NativeServiceBridge.setVoiceMuted(!!muted);
            } catch (e) {
                console.warn('⚠️ Error en NativeServiceBridge.setVoiceMuted:', e);
            }
        }
    }

    function setAlertVolume(percent) {
        const val = Math.max(0, Math.min(100, parseInt(percent, 10) || 85));
        console.log(`📱 AndroidServices: setAlertVolume(${val}%)`);
        localStorage.setItem('radarVolumePercent', String(val));
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.setAlertVolume === 'function') {
            try {
                window.NativeServiceBridge.setAlertVolume(val);
            } catch (e) {
                console.warn('⚠️ Error en NativeServiceBridge.setAlertVolume:', e);
            }
        }
    }

    function getAlertVolume() {
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.getAlertVolume === 'function') {
            try {
                return window.NativeServiceBridge.getAlertVolume();
            } catch (e) {}
        }
        return parseInt(localStorage.getItem('radarVolumePercent') || '85', 10);
    }

    function setDriverName(name) {
        if (!name || typeof name !== 'string') return;
        const cleanName = name.trim();
        console.log(`📱 AndroidServices: setDriverName("${cleanName}")`);
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.setDriverName === 'function') {
            try {
                window.NativeServiceBridge.setDriverName(cleanName);
            } catch (e) {
                console.warn('⚠️ Error en NativeServiceBridge.setDriverName:', e);
            }
        }
    }

    
    function setShiftActive(active) {
        const isActive = !!active;
        console.log(`📱 AndroidServices: setShiftActive(${isActive}) — Override Uber: ${isActive ? 'ACTIVADO (sube volumen en silencio)' : 'DESACTIVADO (respeta silencio)'}`);
        try {
            localStorage.setItem('is_shift_active', isActive ? 'true' : 'false');
        } catch (e) {}
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.setShiftActive === 'function') {
            try {
                window.NativeServiceBridge.setShiftActive(isActive);
            } catch (e) {
                console.warn('⚠️ Error en NativeServiceBridge.setShiftActive:', e);
            }
        }
    }

    function isShiftActive() {
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.isShiftActive === 'function') {
            try {
                return window.NativeServiceBridge.isShiftActive();
            } catch (e) {}
        }
        return localStorage.getItem('is_shift_active') === 'true';
    }

    function setUserRole(role) {
        if (!role || typeof role !== 'string') return;
        const cleanRole = role.trim().toLowerCase();
        try {
            localStorage.setItem('user_role_cached', cleanRole);
        } catch (e) {}
        if (_hasNativeBridge() && typeof window.NativeServiceBridge.setUserRole === 'function') {
            try {
                window.NativeServiceBridge.setUserRole(cleanRole);
            } catch (e) {
                console.warn('⚠️ Error en NativeServiceBridge.setUserRole:', e);
            }
        }
    }

    // =============================================
    // API PÚBLICA
    // =============================================

    return {
        // Detección
        isNativeAndroid,
        isCapacitorAvailable,
        
        // Foreground Service
        enableForegroundService,
        disableForegroundService,
        isTrackingActive,
        setShiftActive,
        isShiftActive,
        setUserRole,
        
        // GPS nativo
        isNativeGPSAlive,
        
        // Voz / TTS Nativo & Volumen Independiente
        speak,
        playAudio,
        stopAudio,
        setVoiceMuted,
        setAlertVolume,
        getAlertVolume,
        setDriverName,

        // Batería
        canDrawOverlays,
        requestOverlayPermission,
        requestBackgroundLocationPermission,
        showBackgroundLocationDialog,
        requestBatteryExemption,
        showBatteryExemptionDialog,
        
        // PWA fallbacks
        enableWebWakeLockHack,
        disableWebWakeLockHack
    };

})();
