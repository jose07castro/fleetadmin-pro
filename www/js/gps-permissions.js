/* ============================================
   FleetAdmin Pro — GPS Permissions Manager (v112)
   Solicitud de permisos con diálogo explicativo,
   detección de rechazo, reintento persistente,
   y guía paso a paso para "Permitir siempre"
   ============================================ */

const GPSPermissions = (() => {
    const PERMISSION_KEY = 'fleetadmin_gps_permission_asked';
    let _permissionState = 'unknown'; // 'unknown', 'prompt', 'granted', 'denied'
    let _retryInterval = null;

    // ============ CHECK CURRENT STATE ============

    async function checkPermission() {
        if (_permissionState === 'granted') return 'granted';

        // Si el permiso nativo Android (FINE o COARSE) ya fue otorgado, el servicio Foreground nativo ya tiene GPS
        try {
            if (typeof window !== 'undefined' && window.NativeServiceBridge && typeof window.NativeServiceBridge.isForegroundLocationGranted === 'function') {
                if (window.NativeServiceBridge.isForegroundLocationGranted()) {
                    _permissionState = 'granted';
                    if (_retryInterval) { clearInterval(_retryInterval); _retryInterval = null; }
                    return 'granted';
                }
            }
        } catch (e) {}

        try {
            if ('permissions' in navigator) {
                const result = await navigator.permissions.query({ name: 'geolocation' });
                let state = result.state; // 'granted', 'denied', 'prompt'
                
                if (state === 'granted') {
                    _permissionState = 'granted';
                    if (_retryInterval) { clearInterval(_retryInterval); _retryInterval = null; }
                    return 'granted';
                }
            }
        } catch (e) {
            console.warn('📍 GPSPerms: Permissions API no disponible:', e);
        }

        return new Promise((resolve) => {
            if (!navigator.geolocation) {
                _permissionState = 'denied';
                resolve('denied');
                return;
            }
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    console.log('📍 GPSPerms: ✅ Permiso de GPS verificado por prueba activa');
                    _permissionState = 'granted';
                    if (_retryInterval) { clearInterval(_retryInterval); _retryInterval = null; }
                    resolve('granted');
                },
                (err) => {
                    if (err.code === 1) {
                        _permissionState = 'denied';
                        resolve('denied');
                    } else {
                        // POSITION_UNAVAILABLE or TIMEOUT -> permission IS granted
                        _permissionState = 'granted';
                        if (_retryInterval) { clearInterval(_retryInterval); _retryInterval = null; }
                        resolve('granted');
                    }
                },
                { enableHighAccuracy: false, timeout: 3000, maximumAge: 60000 }
            );
        });
    }

    // ============ MAIN FLOW: Request with Dialog ============

    async function requestWithDialog() {
        const state = await checkPermission();
        
        if (state === 'granted') {
            console.log('📍 GPSPerms: ✅ Ya tiene permiso, activando tracking...');
            _onPermissionGranted();
            return true;
        }
        
        if (state === 'foreground_only') {
            console.log('📍 GPSPerms: Tiene primer plano pero falta segundo plano, mostrando Paso 2');
            _onPermissionGranted(); // Esto disparará el showBackgroundLocationRequestDialog() si no es Owner
            return false;
        }
        
        if (state === 'denied') {
            console.warn('📍 GPSPerms: ❌ Permiso denegado previamente');
            _showDeniedDialog();
            return false;
        }
        
        // State is 'prompt' or 'unknown' — show explanatory dialog first
        return new Promise((resolve) => {
            _showExplanatoryDialog(resolve);
        });
    }

    // ============ EXPLANATORY DIALOG (Before requesting) ============

    function _showExplanatoryDialog(resolveCallback) {
        const bodyHTML = `
            <div style="text-align:center; padding:8px 0;">
                <div style="font-size:3rem; margin-bottom:12px;">📍</div>
                <div style="font-size:1.15rem; font-weight:800; color:var(--text-primary); margin-bottom:16px;">
                    Ubicación en Segundo Plano
                </div>
                <div style="font-size:0.95rem; color:var(--text-secondary); line-height:1.6; margin-bottom:20px; text-align:left; padding:0 8px;">
                    FleetAdmin Pro recopila datos de ubicación para habilitar el rastreo de rutas de la flota, el cálculo de kilómetros y las alertas de tráfico por voz en tiempo real, incluso cuando la aplicación está cerrada o no se está usando.
                </div>
                <div style="margin-top:16px; padding:12px; background:rgba(34,197,94,0.08); border:1px solid rgba(34,197,94,0.2); border-radius:12px; text-align:left;">
                    <div style="font-size:0.85rem; color:#86efac; font-weight:600; margin-bottom:6px;">⚠️ Por favor seleccioná:</div>
                    <ul style="font-size:0.8rem; color:var(--text-secondary); margin:0; padding-left:16px; line-height:1.8;">
                        <li><strong>"Permitir siempre"</strong> o <strong>"Permitir todo el tiempo"</strong> (o "Permitir con la app en uso" primero si así lo solicita Android).</li>
                        <li><strong>"Ubicación precisa"</strong> para calcular correctamente las distancias.</li>
                    </ul>
                </div>
            </div>
        `;

        const footerHTML = `
            <button class="btn btn-ghost" onclick="GPSPermissions._onDialogCancel()">Ahora No</button>
            <button class="btn btn-primary" style="min-width:160px;" onclick="GPSPermissions._onDialogAccept()">
                Aceptar
            </button>
        `;

        Components.showModal('📍 Ubicación en Segundo Plano', bodyHTML, footerHTML);
        
        // Store callback
        GPSPermissions._resolveCallback = resolveCallback;
    }

    // Called when user taps "Activar Ubicación"
    function _onDialogAccept() {
        Components.closeModal();
        localStorage.setItem(PERMISSION_KEY, 'asked');

        // v1.2.175: Si existe el bridge nativo, solicitar permisos a través del diálogo nativo del sistema
        if (typeof window !== 'undefined' && window.NativeServiceBridge && typeof window.NativeServiceBridge.requestLocationPermissions === 'function') {
            console.log('📍 GPSPerms: Solicitando permisos nativos a través del Bridge Nativo');
            window.NativeServiceBridge.requestLocationPermissions();
            if (GPSPermissions._resolveCallback) {
                GPSPermissions._resolveCallback(true);
                GPSPermissions._resolveCallback = null;
            }
            return;
        }

        // En APK nativa con Capacitor: abrir Ajustes directamente
        // (el WebView de Capacitor no puede pedir permisos via navigator.geolocation)
        const isNativeCapacitor = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform && Capacitor.isNativePlatform();
        if (isNativeCapacitor) {
            console.log('📍 GPSPerms: APK nativa detectada — abriendo Ajustes de la app');
            _openAndroidSettings();
            if (GPSPermissions._resolveCallback) {
                GPSPermissions._resolveCallback(true);
                GPSPermissions._resolveCallback = null;
            }
            return;
        }

        // En PWA / Chrome: pedir permiso geolocation del navegador
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                console.log('📍 GPSPerms: ✅ Permiso concedido, posición:', pos.coords.latitude.toFixed(4));
                _permissionState = 'granted';
                _onPermissionGranted();
                if (GPSPermissions._resolveCallback) {
                    GPSPermissions._resolveCallback(true);
                    GPSPermissions._resolveCallback = null;
                }
            },
            (err) => {
                console.warn('📍 GPSPerms: ❌ Error/Rechazo:', err.code, err.message);
                if (err.code === 1) {
                    // PERMISSION_DENIED
                    _permissionState = 'denied';
                    _showDeniedDialog();
                } else {
                    // POSITION_UNAVAILABLE or TIMEOUT — permission might still be granted
                    Components.showToast('⚠️ No se pudo obtener la ubicación. Verificá que el GPS esté encendido.', 'warning');
                }
                if (GPSPermissions._resolveCallback) {
                    GPSPermissions._resolveCallback(false);
                    GPSPermissions._resolveCallback = null;
                }
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
    }

    // Called when user taps "Ahora No"
    function _onDialogCancel() {
        Components.closeModal();
        // Guardar que ya fue mostrado para no volver a aparecer en la próxima apertura
        localStorage.setItem(PERMISSION_KEY, 'dismissed');
        _showWarningBanner();
        if (GPSPermissions._resolveCallback) {
            GPSPermissions._resolveCallback(false);
            GPSPermissions._resolveCallback = null;
        }
    }

    // ============ DENIED DIALOG (With instructions) ============

    function _showDeniedDialog() {
        const isAndroid = /android/i.test(navigator.userAgent);
        const isIOS = /iphone|ipad/i.test(navigator.userAgent);
        
        let instructions = '';
        if (isAndroid) {
            instructions = `
                <div class="gps-perm-steps">
                    <div class="gps-perm-step">
                        <span class="gps-perm-step-num">1</span>
                        <span>Tocá el botón <strong>"Abrir Configuración"</strong> abajo</span>
                    </div>
                    <div class="gps-perm-step">
                        <span class="gps-perm-step-num">2</span>
                        <span>Buscá <strong>"Permisos"</strong> o <strong>"Ubicación"</strong></span>
                    </div>
                    <div class="gps-perm-step">
                        <span class="gps-perm-step-num">3</span>
                        <span>Seleccioná <strong>"Permitir siempre"</strong> o <strong>"Permitir todo el tiempo"</strong></span>
                    </div>
                    <div class="gps-perm-step">
                        <span class="gps-perm-step-num">4</span>
                        <span>Volvé a la app y tocá <strong>"Reintentar"</strong></span>
                    </div>
                </div>
            `;
        } else if (isIOS) {
            instructions = `
                <div class="gps-perm-steps">
                    <div class="gps-perm-step">
                        <span class="gps-perm-step-num">1</span>
                        <span>Abrí <strong>Ajustes → Safari → Ubicación</strong></span>
                    </div>
                    <div class="gps-perm-step">
                        <span class="gps-perm-step-num">2</span>
                        <span>Seleccioná <strong>"Permitir"</strong> para este sitio</span>
                    </div>
                    <div class="gps-perm-step">
                        <span class="gps-perm-step-num">3</span>
                        <span>Volvé y tocá <strong>"Reintentar"</strong></span>
                    </div>
                </div>
            `;
        } else {
            instructions = `
                <div class="gps-perm-steps">
                    <div class="gps-perm-step">
                        <span class="gps-perm-step-num">1</span>
                        <span>Hacé clic en el ícono de 🔒 candado en la barra de direcciones</span>
                    </div>
                    <div class="gps-perm-step">
                        <span class="gps-perm-step-num">2</span>
                        <span>Cambiá <strong>"Ubicación"</strong> a <strong>"Permitir"</strong></span>
                    </div>
                    <div class="gps-perm-step">
                        <span class="gps-perm-step-num">3</span>
                        <span>Recargá la página y tocá <strong>"Reintentar"</strong></span>
                    </div>
                </div>
            `;
        }

        const bodyHTML = `
            <div style="text-align:center; padding:8px 0;">
                <div style="font-size:3rem; margin-bottom:12px;">🚫</div>
                <div style="font-size:1.05rem; font-weight:700; color:#fca5a5; margin-bottom:8px;">
                    Ubicación Denegada
                </div>
                <div style="font-size:0.85rem; color:var(--text-secondary); margin-bottom:16px; line-height:1.5;">
                    Sin el permiso de ubicación, el modo <strong>"En Línea"</strong> no funcionará 
                    correctamente y el administrador no podrá ver tu posición en el radar.
                </div>
                <div style="font-size:0.85rem; font-weight:600; color:var(--text-primary); margin-bottom:12px;">
                    Seguí estos pasos para activarlo y seleccioná "Permitir siempre":
                </div>
                ${instructions}
            </div>
        `;

        const footerHTML = `
            <button class="btn btn-ghost" onclick="Components.closeModal()">Cerrar</button>
            ${isAndroid ? `<button class="btn btn-warning" onclick="GPSPermissions._openAndroidSettings()">⚙️ Abrir Configuración</button>` : ''}
            <button class="btn btn-primary" onclick="GPSPermissions._retry()">🔄 Reintentar</button>
        `;

        Components.showModal('🚫 Permiso de Ubicación', bodyHTML, footerHTML);
    }

    // ============ RETRY ============

    function _retry() {
        Components.closeModal();
        Components.showToast('📍 Verificando permisos...', 'info');
        
        // Try requesting again
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                _permissionState = 'granted';
                _onPermissionGranted();
                Components.showToast('✅ ¡Ubicación activada! Tracking GPS funcionando.', 'success');
            },
            (err) => {
                if (err.code === 1) {
                    _permissionState = 'denied';
                    Components.showToast('❌ Ubicación aún denegada. Verificá los ajustes del navegador.', 'danger');
                    // Show denied dialog again after a brief pause
                    setTimeout(() => _showDeniedDialog(), 1500);
                } else {
                    Components.showToast('⚠️ Error de GPS. Verificá que el GPS esté encendido.', 'warning');
                }
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
    }

    // ============ ANDROID SETTINGS DEEP-LINK ============

    async function _openAndroidSettings() {
        // v165: Usar bridge nativo preferentemente para asegurar la apertura de Ajustes de la App
        if (typeof window !== 'undefined' && window.NativeServiceBridge && typeof window.NativeServiceBridge.openAppSettings === 'function') {
            try {
                window.NativeServiceBridge.openAppSettings();
                return;
            } catch (e) {
                console.warn('📍 GPSPerms: Error llamando openAppSettings via bridge:', e);
            }
        }

        // v121: Auto-Ajustes Nativos en App Híbrida Capacitor
        if (typeof Capacitor !== 'undefined' && Capacitor.Plugins && Capacitor.Plugins.App) {
            try {
                await Capacitor.Plugins.App.openAppSettings();
                return; // Si es nativo, corta acá y abre el Activity en Java directamente
            } catch(e) {}
        }

        // Para Chrome en Android (PWA pura): Web fallback Deep link a settings
        try {
            if (window.location.protocol === 'https:') {
                window.open('intent://settings/location#Intent;scheme=android-app;end;', '_blank');
            }
        } catch (e) {
            console.warn('📍 GPSPerms: No se pudo abrir settings web:', e);
        }
        
        Components.showToast('⚙️ Abrí Ajustes → Permisos → Ubicación → "Permitir siempre" o "Permitir todo el tiempo"', 'info');
    }

    // ============ WARNING BANNER ============

    function _showWarningBanner() {
        const currentRoute = (typeof Router !== 'undefined') ? Router.getCurrentRoute() : null;

        // 1. NUNCA mostrar la advertencia si no hay usuario logueado o estamos en la pantalla de login/registro
        if (typeof Auth === 'undefined' || !Auth.isLoggedIn() || !currentRoute || currentRoute === 'login' || currentRoute === 'register') {
            if (_retryInterval) { clearInterval(_retryInterval); _retryInterval = null; }
            return;
        }

        // 2. NUNCA mostrar la advertencia a dueños/titulares
        if (Auth.isOwner()) {
            if (_retryInterval) { clearInterval(_retryInterval); _retryInterval = null; }
            return;
        }

        // 3. Solo mostrar si el chofer está en turno activo ("En Línea")
        const inShift = localStorage.getItem('active_shift_state') === 'true';
        if (!inShift) {
            if (_retryInterval) { clearInterval(_retryInterval); _retryInterval = null; }
            return;
        }

        // 4. Si el permiso ya fue concedido, limpiar el interval y salir
        if (_permissionState === 'granted') {
            if (_retryInterval) { clearInterval(_retryInterval); _retryInterval = null; }
            return;
        }
        
        Components.showToast(
            '⚠️ El modo "En Línea" no funcionará sin permiso GPS. Tocá ⚙️ para activarlo.',
            'warning'
        );
        
        if (!_retryInterval) {
            _retryInterval = setInterval(() => {
                const route = (typeof Router !== 'undefined') ? Router.getCurrentRoute() : null;
                if (_permissionState === 'granted' || typeof Auth === 'undefined' || !Auth.isLoggedIn() || route === 'login') {
                    clearInterval(_retryInterval);
                    _retryInterval = null;
                    return;
                }
                const isShiftActive = localStorage.getItem('active_shift_state') === 'true';
                if (!Auth.isOwner() && isShiftActive && _permissionState === 'denied') {
                    Components.showToast(
                        '📍 Tu ubicación GPS está desactivada. El admin no puede verte en el radar.',
                        'warning'
                    );
                }
            }, 60000);
        }
    }

    function showBackgroundLocationRequestDialog() {
        if (typeof Components === 'undefined') return;

        const bodyHTML = `
            <div style="text-align:center; padding:8px 0;">
                <div style="font-size:3rem; margin-bottom:12px;">🛡️</div>
                <div style="font-size:1.15rem; font-weight:800; color:var(--text-primary); margin-bottom:16px;">
                    Ubicación Permanente Requerida
                </div>
                <div style="font-size:0.95rem; color:var(--text-secondary); line-height:1.6; margin-bottom:20px; text-align:left; padding:0 8px;">
                    FleetAdmin Pro recopila datos de ubicación para habilitar el rastreo de rutas de la flota, el cálculo de kilómetros y las alertas de tráfico por voz en tiempo real, incluso cuando la aplicación está cerrada o no se está usando.
                </div>
                <div style="margin-top:16px; padding:12px; background:rgba(234,179,8,0.08); border:1px solid rgba(234,179,8,0.2); border-radius:12px; text-align:left;">
                    <div style="font-size:0.85rem; color:#fde047; font-weight:600; margin-bottom:6px;">⚠️ Pasos obligatorios:</div>
                    <ul style="font-size:0.8rem; color:var(--text-secondary); margin:0; padding-left:16px; line-height:1.8;">
                        <li>1. Tocá <strong>"Aceptar"</strong>.</li>
                        <li>2. Seleccioná <strong>"Permisos"</strong> → <strong>"Ubicación"</strong>.</li>
                        <li>3. Marcá <strong>"Permitir todo el tiempo"</strong> (u "Omitir restricciones").</li>
                    </ul>
                </div>
            </div>
        `;

        const footerHTML = `
            <button class="btn btn-ghost" onclick="Components.closeModal()">Después</button>
            <button class="btn btn-primary" style="min-width:160px;" onclick="GPSPermissions.acceptBackgroundLocationRequest();">
                Aceptar
            </button>
        `;

        Components.showModal('🛡️ Ubicación Permanente', bodyHTML, footerHTML);
    }

    function acceptBackgroundLocationRequest() {
        console.log('📍 GPSPerms: Aceptó solicitud de ubicación en segundo plano');
        // 1. Intentar redirección automática nativa
        try {
            if (typeof window !== 'undefined' && window.NativeServiceBridge && typeof window.NativeServiceBridge.requestBackgroundLocationPermission === 'function') {
                window.NativeServiceBridge.requestBackgroundLocationPermission();
            } else {
                const isNativeCapacitor = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform && Capacitor.isNativePlatform();
                if (isNativeCapacitor && Capacitor.Plugins && Capacitor.Plugins.App) {
                    Capacitor.Plugins.App.openAppSettings();
                }
            }
        } catch (e) {
            console.warn('📍 GPSPerms: Error en redirección nativa:', e);
        }

        // 2. Mostrar instructivo paso a paso como fallback dinámico (no cerrar el cartel)
        showBackgroundLocationInstructions();
    }

    function showBackgroundLocationInstructions() {
        const isAndroid = /android/i.test(navigator.userAgent);
        const isIOS = /iphone|ipad/i.test(navigator.userAgent);
        
        let steps = '';
        if (isAndroid) {
            steps = `
                <div class="gps-perm-steps">
                    <div class="gps-perm-step" style="display:flex; align-items:flex-start; gap:8px; margin-bottom:12px; text-align:left;">
                        <span class="gps-perm-step-num" style="background:var(--primary-color); color:#fff; border-radius:50%; width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:700; flex-shrink:0;">1</span>
                        <span style="font-size:0.9rem;">Abrí los <strong>Ajustes</strong> de tu teléfono.</span>
                    </div>
                    <div class="gps-perm-step" style="display:flex; align-items:flex-start; gap:8px; margin-bottom:12px; text-align:left;">
                        <span class="gps-perm-step-num" style="background:var(--primary-color); color:#fff; border-radius:50%; width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:700; flex-shrink:0;">2</span>
                        <span style="font-size:0.9rem;">Buscá <strong>"Aplicaciones"</strong> y seleccioná <strong>"FleetAdmin Pro"</strong> (o "Punto Remis").</span>
                    </div>
                    <div class="gps-perm-step" style="display:flex; align-items:flex-start; gap:8px; margin-bottom:12px; text-align:left;">
                        <span class="gps-perm-step-num" style="background:var(--primary-color); color:#fff; border-radius:50%; width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:700; flex-shrink:0;">3</span>
                        <span style="font-size:0.9rem;">Entrá a <strong>"Permisos"</strong> → <strong>"Ubicación"</strong>.</span>
                    </div>
                    <div class="gps-perm-step" style="display:flex; align-items:flex-start; gap:8px; margin-bottom:12px; text-align:left;">
                        <span class="gps-perm-step-num" style="background:var(--primary-color); color:#fff; border-radius:50%; width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:700; flex-shrink:0;">4</span>
                        <span style="font-size:0.9rem;">Seleccioná la opción <strong>"Permitir todo el tiempo"</strong> o <strong>"Permitir siempre"</strong>.</span>
                    </div>
                </div>
            `;
        } else if (isIOS) {
            steps = `
                <div class="gps-perm-steps">
                    <div class="gps-perm-step" style="display:flex; align-items:flex-start; gap:8px; margin-bottom:12px; text-align:left;">
                        <span class="gps-perm-step-num" style="background:var(--primary-color); color:#fff; border-radius:50%; width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:700; flex-shrink:0;">1</span>
                        <span style="font-size:0.9rem;">Abrí los <strong>Ajustes</strong> de tu iPhone.</span>
                    </div>
                    <div class="gps-perm-step" style="display:flex; align-items:flex-start; gap:8px; margin-bottom:12px; text-align:left;">
                        <span class="gps-perm-step-num" style="background:var(--primary-color); color:#fff; border-radius:50%; width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:700; flex-shrink:0;">2</span>
                        <span style="font-size:0.9rem;">Buscá la app <strong>"FleetAdmin Pro"</strong> (o "Punto Remis") en la lista.</span>
                    </div>
                    <div class="gps-perm-step" style="display:flex; align-items:flex-start; gap:8px; margin-bottom:12px; text-align:left;">
                        <span class="gps-perm-step-num" style="background:var(--primary-color); color:#fff; border-radius:50%; width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:700; flex-shrink:0;">3</span>
                        <span style="font-size:0.9rem;">Tocá <strong>"Ubicación"</strong> y seleccioná <strong>"Siempre"</strong>.</span>
                    </div>
                </div>
            `;
        } else {
            steps = `
                <div class="gps-perm-steps">
                    <div class="gps-perm-step" style="display:flex; align-items:flex-start; gap:8px; margin-bottom:12px; text-align:left;">
                        <span class="gps-perm-step-num" style="background:var(--primary-color); color:#fff; border-radius:50%; width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:700; flex-shrink:0;">1</span>
                        <span style="font-size:0.9rem;">Hacé clic en el ícono de candado 🔒 en la barra de direcciones de tu navegador.</span>
                    </div>
                    <div class="gps-perm-step" style="display:flex; align-items:flex-start; gap:8px; margin-bottom:12px; text-align:left;">
                        <span class="gps-perm-step-num" style="background:var(--primary-color); color:#fff; border-radius:50%; width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:700; flex-shrink:0;">2</span>
                        <span style="font-size:0.9rem;">Asegurate de que <strong>"Ubicación"</strong> esté configurado en <strong>"Permitir"</strong>.</span>
                    </div>
                </div>
            `;
        }

        const bodyHTML = `
            <div style="text-align:center; padding:8px 0;">
                <div style="font-size:3rem; margin-bottom:12px;">⚙️</div>
                <div style="font-size:1.15rem; font-weight:800; color:var(--text-primary); margin-bottom:16px;">
                    Pasos de Configuración
                </div>
                <div style="font-size:0.9rem; color:var(--text-secondary); line-height:1.5; margin-bottom:20px; text-align:left;">
                    Si no fuiste redirigido automáticamente a la pantalla de Ajustes, por favor seguí estas indicaciones para habilitar la opción de <strong>"Permitir todo el tiempo"</strong> manualmente:
                </div>
                ${steps}
            </div>
        `;

        const footerHTML = `
            <button class="btn btn-primary" style="width:100%;" onclick="Components.closeModal();">
                Entendido
            </button>
        `;

        Components.showModal('⚙️ Configuración Manual', bodyHTML, footerHTML);
    }

    // ============ CALLBACKS ============

    function _onPermissionGranted() {
        console.log('📍 GPSPerms: ✅ Permiso concedido — activando tracking persistente');
        
        if (_retryInterval) {
            clearInterval(_retryInterval);
            _retryInterval = null;
        }

        // Acquire Wake Lock for persistent tracking
        _acquireTrackingWakeLock();
        
        // Start background GPS tracking automatically
        _startPersistentTracking();

        // v162: Copiloto universal de radares para TODOS los roles
        _startUniversalCopilot();

        // v122: Chequear si falta el permiso nativo "Permitir todo el tiempo" en Android (solo para choferes)
        if ((typeof Auth === 'undefined' || !Auth.isOwner()) && typeof window !== 'undefined' && window.NativeServiceBridge && typeof window.NativeServiceBridge.isBackgroundLocationGranted === 'function') {
            try {
                const hasBg = window.NativeServiceBridge.isBackgroundLocationGranted();
                if (hasBg) {
                    localStorage.setItem('bg_location_perm_granted', 'true');
                } else if (localStorage.getItem('bg_location_perm_granted') !== 'true') {
                    console.log('📍 GPSPerms: Falta background location! Gatillando diálogo...');
                    setTimeout(() => {
                        showBackgroundLocationRequestDialog();
                    }, 2000); // Demora para no pisar diálogos previos
                }
            } catch (e) {
                console.warn('Error checking bg location via bridge:', e);
            }
        }
    }

    function _onPermissionDenied() {
        console.warn('📍 GPSPerms: ❌ Permiso denegado');
        _showWarningBanner();
    }

    // ============ PERSISTENT TRACKING (FOREGROUND SERVICE EQUIVALENT) ============

    let _persistentTrackingActive = false;
    let _persistentInterval = null;
    let _persistentWatchId = null;
    let _wakeLock = null;
    let _cachedPosition = null;
    let _keepAliveWorker = null;
    let _lastPositionPushTime = 0;

    // v121: MOTOR NATIVO ANDROID VÍA CAPACITOR API
    async function _startNativeBackgroundTracking(userId) {
        if (!Capacitor.Plugins.BackgroundGeolocation) return;
        
        console.log('📱 GPSPerms: Modo INMORTAL Híbrido Android Detectado. Desplegando Foreground Service.');

        try {
            const watcherId = await Capacitor.Plugins.BackgroundGeolocation.addWatcher(
                {
                    // Alerta y título de la Notificación Persistente de Sistema (Obligatorio en Android 10+)
                    backgroundMessage: 'Enviando coordenadas GPS de la Flota...', 
                    backgroundTitle: 'Punto Remis: Turno activo',
                    requestPermissions: true, // Auto-chequeo del Permiso "Siempre" / "Always" y abre el prompt de OS
                    stale: false,
                    distanceFilter: 0 // Cada cambio actualiza
                },
                async (location, error) => {
                    if (error) return console.error('BG_GEO Native Error:', error);
                    
                    const inShift = localStorage.getItem('active_shift_state') === 'true';

                    // --- INTEGRACIÓN DE COPILOTO DE RADARES (siempre activo, sin importar turno) ---
                    if (typeof CopilotModule !== 'undefined') {
                        CopilotModule.checkProximity(location.latitude, location.longitude, location.speed, location.bearing || location.heading, location.accuracy, 'ms');
                    }

                    if (!inShift) return;

                    let batteryLevel = null;
                    if (navigator.getBattery) {
                        try { const b = await navigator.getBattery(); batteryLevel = Math.round(b.level * 100); } catch(e){}
                    }

                    try {
                        await window.sendLocationToServer(
                            location.latitude,
                            location.longitude,
                            location.bearing || 0,
                            (location.speed || 0) * 3.6,
                            batteryLevel,
                            'native_background_geolocation'
                        );
                        _lastPositionPushTime = Date.now();
                    } catch(e) {}
                }
            );
            _persistentWatchId = watcherId;
        } catch(e) {
            console.warn('Fallo iniciando BackgroundGeolocation nativa', e);
        }
    }

    async function _acquireTrackingWakeLock() {
        if (_wakeLock) return;
        try {
            if ('wakeLock' in navigator) {
                _wakeLock = await navigator.wakeLock.request('screen');
                console.log('🛡️ GPSPerms: Wake Lock adquirido — tracking GPS persistente');
                
                _wakeLock.addEventListener('release', () => {
                    console.warn('🛡️ GPSPerms: Wake Lock liberado — intentando re-adquirir');
                    _wakeLock = null;
                    // Re-acquire when app returns to foreground
                    if (document.visibilityState === 'visible') {
                        setTimeout(() => _acquireTrackingWakeLock(), 500);
                    }
                });
            }
        } catch (e) {
            console.warn('🛡️ GPSPerms: Wake Lock no disponible:', e.message);
        }

        // Re-acquire on visibility change
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && !_wakeLock && _persistentTrackingActive) {
                _acquireTrackingWakeLock();
                // Also force a position update when coming back
                _forceSendPosition();
            }
        });
    }

    function _startPersistentTracking() {
        if (_persistentTrackingActive) return;
        
        const userId = typeof Auth !== 'undefined' ? (Auth.getUserId() || Auth.getUserName()) : null;
        if (!userId) return;
        
        // Don't track admins
        if (typeof Auth !== 'undefined' && Auth.isOwner()) return;

        _persistentTrackingActive = true;
        console.log('📡 GPSPerms: Tracking persistente ACTIVADO para', userId);

        // Immediate send
        _forceSendPosition();
        _lastPositionPushTime = Date.now();

        _enableNativeForegroundService();

        // v121: Capacitor Native Background Geolocation (Immortal Mode)
        if (typeof Capacitor !== 'undefined' && Capacitor.Plugins && Capacitor.Plugins.BackgroundGeolocation) {
            _startNativeBackgroundTracking(userId);
            // Salimos: el Tracking Nativo desactiva nuestro humilde fallback web porque es 100% superior
            return;
        }

        // Intervalo Dinámico (2s normal, 10s si batería baja) 
        const evaluateAndSend = async () => {
            let limitMs = 2000; // 2 segundos (v126: más agresivo para radar fluido)
            if (navigator.getBattery) {
                try {
                    const b = await navigator.getBattery();
                    if (b.level * 100 < 15) limitMs = 10000;
                } catch(e) {}
            }
            if (Date.now() - _lastPositionPushTime >= limitMs) {
                _forceSendPosition();
            }
        };

        // Fallback Web: Revisión ultra-rápida (1s) para no atrasar el ciclo de envío
        _persistentInterval = setInterval(evaluateAndSend, 1000);

        // v118: Web Worker Keep-Alive (Ignora suspensión en segundo plano de PWA)
        if (window.Worker) {
            _keepAliveWorker = new Worker('js/keep-alive-worker.js');
            _keepAliveWorker.postMessage('start');
            _keepAliveWorker.onmessage = (e) => {
                if (e.data === 'ping') {
                    // El worker reacciona cada 2 seg en segundo plano real
                    evaluateAndSend();
                }
            };
        }

        // v118: Integración Nivel Nativo (Cordova/Capacitor Foreground Service)
        _enableNativeForegroundService();

        // Continuous watch for caching
        try {
            _persistentWatchId = navigator.geolocation.watchPosition(
                (pos) => {
                    _cachedPosition = {
                        lat: pos.coords.latitude,
                        lng: pos.coords.longitude,
                        heading: pos.coords.heading || 0,
                        speed: (pos.coords.speed || 0) * 3.6
                    };
                },
                () => {},
                { enableHighAccuracy: true, timeout: 15000, maximumAge: 20000 }
            );
        } catch (e) {
            console.warn('📡 GPSPerms: watchPosition unavailable');
        }
    }

    // Activa la notificación nativa persistente si la App corre en un Wrapper Android
    function _enableNativeForegroundService() {
        // Plugin tipo Cordova Background Mode
        if (typeof cordova !== 'undefined' && cordova.plugins && cordova.plugins.backgroundMode) {
            try {
                cordova.plugins.backgroundMode.enable();
                cordova.plugins.backgroundMode.setDefaults({
                    title: 'Punto Remis: Turno activo',
                    text: 'Tracking de alta frecuencia (3s)',
                    icon: 'icon',
                    resume: true,
                    hidden: false
                });
            } catch(e) {}
        }
        
        // Simulación Capacitor (ejemplo genérico)
        if (typeof Capacitor !== 'undefined' && Capacitor.Plugins && Capacitor.Plugins.BackgroundMode) {
            try {
                Capacitor.Plugins.BackgroundMode.enable();
            } catch(e) {}
        }

        // v119: PWA Foreground Service (Web Notification Hack)
        if (typeof Notification !== 'undefined') {
            if (Notification.permission === 'granted' && navigator.serviceWorker) {
                navigator.serviceWorker.ready.then(reg => {
                    reg.showNotification('Punto Remis: Turno activo', {
                        body: 'Reportando ubicación al radar del administrador. (App Activa)',
                        icon: 'assets/icon-192.png',
                        tag: 'gps-tracking-fg',
                        silent: true,
                        requireInteraction: false
                    }).catch(() => {});
                });
            }
        }
    }

    async function _forceSendPosition() {
        const userId = typeof Auth !== 'undefined' ? (Auth.getUserId() || Auth.getUserName()) : null;
        if (!userId || typeof firebaseDB === 'undefined') return;

        // Validar si el chofer está en turno (En Línea)
        const inShift = localStorage.getItem('active_shift_state') === 'true';
        if (!inShift) {
            // No enviar coordenadas si no está trabajando
            // Opcional: limpiar la posición en la DB para forzar fantasma
            return;
        }

        // Extraer batería del dispositivo
        let batteryLevel = null;
        if (navigator.getBattery) {
            try {
                const b = await navigator.getBattery();
                batteryLevel = Math.round(b.level * 100);
            } catch(e) {}
        }

        try {
            const pos = await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => reject(new Error('Hard timeout GPS')), 10000);

                const handleSuccess = (p) => {
                    clearTimeout(timeoutId);
                    _permissionState = 'granted';
                    if (_retryInterval) { clearInterval(_retryInterval); _retryInterval = null; }
                    const hasSpd = typeof p.coords.speed === 'number' && !isNaN(p.coords.speed) && p.coords.speed >= 0;
                    const speedKmH = hasSpd ? Math.round(p.coords.speed * 3.6) : null;
                    resolve({
                        lat: p.coords.latitude,
                        lng: p.coords.longitude,
                        heading: p.coords.heading || 0,
                        speed: speedKmH,
                        accuracy: p.coords.accuracy
                    });
                };

                const handleError = (e) => {
                    clearTimeout(timeoutId);
                    reject(e);
                };

                // Prioridad absoluta a API Nativa de Capacitor si existe (funciona perfecto en 2do plano con BackgroundMode)
                if (typeof Capacitor !== 'undefined' && Capacitor.Plugins && Capacitor.Plugins.Geolocation) {
                    Capacitor.Plugins.Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 8000, maximumAge: 2000 })
                        .then(handleSuccess)
                        .catch(handleError);
                } else {
                    navigator.geolocation.getCurrentPosition(handleSuccess, handleError, { enableHighAccuracy: true, timeout: 8000, maximumAge: 2000 });
                }
            });

            _cachedPosition = pos;

            // --- INTEGRACIÓN DE COPILOTO DE RADARES ---
            const isNativeGpsActive = typeof AndroidServices !== 'undefined' && typeof AndroidServices.isNativeGPSAlive === 'function' && AndroidServices.isNativeGPSAlive();
            if (typeof CopilotModule !== 'undefined' && !isNativeGpsActive) {
                // pos.speed ya fue convertido a km/h en handleSuccess
                CopilotModule.checkProximity(pos.lat, pos.lng, pos.speed, pos.heading, pos.accuracy, 'kmh');
            }

            await window.sendLocationToServer(
                pos.lat,
                pos.lng,
                pos.heading,
                pos.speed || 0,
                batteryLevel,
                'force_send_position'
            );
            _lastPositionPushTime = Date.now();
        } catch (e) {
            // Si el GPS falla, subir 'ping' de última posición si hay alguna
            if (_cachedPosition) {
                try {
                    await firebaseDB.ref(`driver_positions/${userId}`).update({
                        updated_at: new Date().toISOString()
                    });
                    _lastPositionPushTime = Date.now();
                } catch (_) {}
            }
        }
    }

    // ============ COPILOTO UNIVERSAL DE RADARES Y TRÁNSITO (TODOS LOS ROLES) ============
    // Funciona para dueños, choferes sin turno y cualquier usuario logueado.
    // La única fuente de verdad para la proximidad de radares estáticos y alertas viales en vivo.

    let _copilotWatchId = null;
    let _copilotIntervalId = null;
    let _copilotRetryTimer = null;
    let _lastCopilotFixTime = 0;

    function _onCopilotPosition(pos) {
        if (!pos || !pos.coords) return;
        _lastCopilotFixTime = Date.now();
        const hasSpd = typeof pos.coords.speed === 'number' && !isNaN(pos.coords.speed) && pos.coords.speed >= 0;
        const currentSpeedKmH = hasSpd ? Math.round(pos.coords.speed * 3.6) : null;
        window._cachedGpsPosition = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            speed: currentSpeedKmH,
            heading: pos.coords.heading,
            accuracy: pos.coords.accuracy,
            time: _lastCopilotFixTime
        };
        const isNativeGpsActive = typeof AndroidServices !== 'undefined' && typeof AndroidServices.isNativeGPSAlive === 'function' && AndroidServices.isNativeGPSAlive();
        if (typeof CopilotModule !== 'undefined' && typeof CopilotModule.checkProximity === 'function' && !isNativeGpsActive) {
            CopilotModule.checkProximity(pos.coords.latitude, pos.coords.longitude, pos.coords.speed, pos.coords.heading, pos.coords.accuracy, 'ms');
        }
    }

    function _startUniversalCopilot() {
        if (typeof CopilotModule === 'undefined') {
            console.warn('📡 [COPILOTO-UNIVERSAL] CopilotModule aún no cargado, reintentando en 1.5s...');
            if (_copilotRetryTimer) clearTimeout(_copilotRetryTimer);
            _copilotRetryTimer = setTimeout(() => {
                _copilotRetryTimer = null;
                _startUniversalCopilot();
            }, 1500);
            return;
        }

        console.log('📡 [COPILOTO-UNIVERSAL] Activando vigilancia de radares y alertas viales...');

        // 1. Disparo inmediato para tener coordenadas iniciales sin esperar al watchPosition
        if (typeof navigator !== 'undefined' && navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    console.log('📡 [COPILOTO-UNIVERSAL] ✅ Posición inicial inmediata obtenida');
                    _onCopilotPosition(pos);
                },
                (err) => {
                    console.warn('📡 [COPILOTO-UNIVERSAL] Fix inicial diferido:', err.message);
                },
                { enableHighAccuracy: true, timeout: 10000, maximumAge: 2000 }
            );
        }

        // 2. Iniciar watchPosition si no está activo
        if (_copilotWatchId === null && typeof navigator !== 'undefined' && navigator.geolocation) {
            try {
                _copilotWatchId = navigator.geolocation.watchPosition(
                    _onCopilotPosition,
                    (err) => {
                        if (err.code !== 3) { // Ignorar TIMEOUT silencioso
                            console.warn('📡 [COPILOTO-UNIVERSAL] Error GPS watch:', err.message);
                        }
                    },
                    { enableHighAccuracy: true, timeout: 10000, maximumAge: 2000 }
                );
                console.log('📡 [COPILOTO-UNIVERSAL] ✅ watchPosition activo, ID:', _copilotWatchId);
            } catch(e) {
                console.warn('📡 [COPILOTO-UNIVERSAL] No se pudo iniciar watchPosition:', e);
            }
        }

        // 3. Fallback Interval (cada 5s): Si watchPosition se congela en WebView o app en segundo plano
        if (_copilotIntervalId === null && typeof navigator !== 'undefined' && navigator.geolocation) {
            _copilotIntervalId = setInterval(() => {
                const elapsed = Date.now() - _lastCopilotFixTime;
                // Si pasaron más de 6 segundos sin actualización de posición, forzar getCurrentPosition
                if (elapsed > 6000) {
                    navigator.geolocation.getCurrentPosition(
                        _onCopilotPosition,
                        () => {},
                        { enableHighAccuracy: true, timeout: 5000, maximumAge: 2000 }
                    );
                }
            }, 5000);
        }
    }

    function initCopilotForAll() {
        // Función pública para iniciar el copiloto para cualquier usuario logueado
        _startUniversalCopilot();
    }

    async function onResumeCheck() {
        const state = await checkPermission();
        console.log('📍 GPSPerms: onResumeCheck state:', state);
        if (state === 'granted') {
            _onPermissionGranted();
        }
    }

    function handleForegroundPermissionGranted() {
        console.log('📍 GPSPerms: handleForegroundPermissionGranted called');
        checkPermission().then((state) => {
            if (state === 'foreground_only') {
                console.log('📍 GPSPerms: Foreground granted. Showing Paso 2 background request...');
                setTimeout(() => {
                    showBackgroundLocationRequestDialog();
                }, 1000);
            } else if (state === 'granted') {
                console.log('📍 GPSPerms: Foreground and background granted.');
                _onPermissionGranted();
            }
        });
    }

    // ============ INIT: Auto-request for drivers on login ============

    async function initForDriver() {
        if (typeof Auth === 'undefined' || Auth.isOwner()) return;
        
        const state = await checkPermission();
        
        // Request notifications for the background service hook
        if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
            Notification.requestPermission().catch(() => {});
        }
        
        if (state === 'granted') {
            _onPermissionGranted();
            return;
        }
        
        // Mostrar diálogo solo si NUNCA fue mostrado antes (ni aceptado, ni rechazado)
        const wasAsked = localStorage.getItem(PERMISSION_KEY);
        if (!wasAsked) {
            // Small delay so the app finishes loading first
            setTimeout(() => requestWithDialog(), 2000);
        }
    }

    function stopAllTracking() {
        console.log('⏹️ GPSPerms: stopAllTracking() ejecutado — deteniendo watchers, intervalos, worker y wakeLock');
        _persistentTrackingActive = false;

        if (_persistentInterval) {
            clearInterval(_persistentInterval);
            _persistentInterval = null;
        }
        if (_copilotIntervalId) {
            clearInterval(_copilotIntervalId);
            _copilotIntervalId = null;
        }
        if (_copilotRetryTimer) {
            clearTimeout(_copilotRetryTimer);
            _copilotRetryTimer = null;
        }
        if (_keepAliveWorker) {
            try { _keepAliveWorker.postMessage('stop'); } catch (_) {}
            try { _keepAliveWorker.terminate(); } catch (_) {}
            _keepAliveWorker = null;
        }
        if (_persistentWatchId !== null) {
            if (typeof Capacitor !== 'undefined' && Capacitor.Plugins && Capacitor.Plugins.BackgroundGeolocation && typeof _persistentWatchId === 'string') {
                try { Capacitor.Plugins.BackgroundGeolocation.removeWatcher({ id: _persistentWatchId }); } catch (_) {}
            } else if (typeof navigator !== 'undefined' && navigator.geolocation) {
                try { navigator.geolocation.clearWatch(_persistentWatchId); } catch (_) {}
            }
            _persistentWatchId = null;
        }
        if (_copilotWatchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
            try { navigator.geolocation.clearWatch(_copilotWatchId); } catch (_) {}
            _copilotWatchId = null;
        }
        if (_wakeLock) {
            try { _wakeLock.release(); } catch (_) {}
            _wakeLock = null;
        }
        if (typeof cordova !== 'undefined' && cordova.plugins && cordova.plugins.backgroundMode) {
            try { cordova.plugins.backgroundMode.disable(); } catch (_) {}
        }
        if (typeof Capacitor !== 'undefined' && Capacitor.Plugins && Capacitor.Plugins.BackgroundMode) {
            try { Capacitor.Plugins.BackgroundMode.disable(); } catch (_) {}
        }
        if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
            try {
                navigator.serviceWorker.ready.then(reg => {
                    reg.getNotifications({ tag: 'gps-tracking-fg' }).then(list => list.forEach(n => n.close())).catch(() => {});
                }).catch(() => {});
            } catch (_) {}
        }
    }

    // ============ PUBLIC API ============

    return {
        checkPermission,
        requestWithDialog,
        initForDriver,
        initCopilotForAll,
        stopAllTracking,
        stopCopilotTracking: stopAllTracking,
        getState: () => _permissionState,
        showBackgroundLocationRequestDialog,
        acceptBackgroundLocationRequest,
        showBackgroundLocationInstructions,
        onResumeCheck,
        handleForegroundPermissionGranted,
        // Internal methods exposed for onclick handlers
        _onDialogAccept,
        _onDialogCancel,
        _openAndroidSettings,
        _retry,
        _resolveCallback: null
    };
})();

// ============================================
// Enviar coordenadas al Servidor (Ajuste a la Calle / Snap to Road)
// ============================================
window.sendLocationToServer = async function(lat, lng, heading, speed, battery, source, snap = true) {
    const userId = (typeof Auth !== 'undefined') ? (Auth.getUserId() || Auth.getUserName()) : null;
    if (!userId) {
        console.warn('📡 sendLocationToServer: No userId, skipping report');
        return;
    }

    const serverUrl = (window.location.hostname === 'localhost' || 
                       window.location.hostname === '127.0.0.1' ||
                       window.location.protocol === 'file:') 
                       ? 'https://fleetadmin-web-nueva.onrender.com' 
                       : window.location.origin;

    // Incluir versión en cada ping de GPS para que nunca aparezca "Sin versión"
    // Si hay NativeServiceBridge (APK nativo), usar su versión real; si no, usar la versión PWA
    let appVersion = (typeof window !== 'undefined' && window.APP_VERSION) ? ('v' + window.APP_VERSION) : 'v1.2.258'; // fallback PWA
    try {
        if (typeof window.NativeServiceBridge !== 'undefined' && window.NativeServiceBridge.getAppVersionName) {
            appVersion = 'v' + window.NativeServiceBridge.getAppVersionName();
        }
    } catch (e) {}

    const inShift = localStorage.getItem('active_shift_state') === 'true';
    const body = {
        driver_id: userId,
        fleetId: (typeof Auth !== 'undefined' && Auth.getFleetId) ? Auth.getFleetId() : null,
        shiftId: localStorage.getItem('active_shift_id') || null,
        lat: lat,
        lng: lng,
        heading: heading || 0,
        speed: speed || 0,
        battery: battery,
        driverName: (typeof Auth !== 'undefined') ? Auth.getUserName() || userId : userId,
        timestamp: new Date().toISOString(),
        source: source,
        snap: snap,
        appVersion: appVersion,
        shift_status: inShift ? 'IN_PROGRESS' : 'IDLE'
    };

    try {
        const response = await fetch(`${serverUrl}/api/driver/location`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        const jsonRes = await response.json();
        if (jsonRes && jsonRes.shiftClosedRemotely === true && inShift) {
            console.warn('🛑 [GPS] El servidor indicó que el turno ya fue finalizado remotamente; sincronizando estado local a IDLE.');
            localStorage.removeItem('active_shift_id');
            localStorage.setItem('active_shift_state', 'false');
            localStorage.setItem('active_shift_status', 'FINALIZADO_TURNO');
            if (typeof AndroidServices !== 'undefined' && typeof AndroidServices.setShiftActive === 'function') {
                try { AndroidServices.setShiftActive(false); } catch (_) {}
            }
        }
        return jsonRes;
    } catch (e) {
        console.error('❌ sendLocationToServer failed, using direct Firebase fallback:', e);
        if (inShift && typeof firebaseDB !== 'undefined') {
            try {
                const nowMs = Date.now();
                await firebaseDB.ref(`driver_positions/${userId}`).update({
                    lat: parseFloat(lat),
                    lng: parseFloat(lng),
                    heading: heading || 0,
                    speed: speed || 0,
                    battery: battery !== undefined ? battery : null,
                    driverName: body.driverName,
                    updated_at: new Date(nowMs).toISOString(),
                    last_heartbeat: nowMs,
                    last_heartbeat_gap: null,
                    status: 'active',
                    shift_status: 'IN_PROGRESS',
                    gps_status: 'active',
                    appVersion: appVersion,
                    _source: (source || 'web') + '_fb_fallback'
                });
                return { ok: true, fallback: true };
            } catch (fbErr) {
                console.warn('⚠️ Fallback directo a Firebase también falló:', fbErr);
            }
        }
        throw e;
    }
};

