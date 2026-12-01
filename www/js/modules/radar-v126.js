/* ============================================
   FleetAdmin Pro — Radar GPS en Tiempo Real (v111)
   Mapa fullscreen con Leaflet.js + Firebase RTDB
   - Botón "Desplegar Mapa" en dashboard
   - Tracking GPS con watchPosition + intervalo 20s
   - Marcadores de auto por cada chofer activo
   - Botón "Salir" grande para S-Pen
   ============================================ */

const RadarModule = (() => {
    const DRIVER_POSITIONS_NODE = 'driver_positions';
    const UPDATE_INTERVAL_MS = 20000; // 20 segundos
    let _map = null;
    let _firebaseRef = null;
    let _alertRef = null;
    let _isOpen = false;
    let _markers = {};       // { canonicalDriverId: HTMLMapMarker }
    let _markerMetaMap = {}; // { canonicalDriverId: { lat, lng, isMoving, hasShift, speed } }
    let _alertMarkers = {};  // { alertId: {marker, infoWindow} }
    let _trackingInterval = null;
    let _watchId = null;
    let _voiceEnabled = localStorage.getItem('radarVoice') !== 'off'; // ON por defecto
    let _mapStyle = localStorage.getItem('radarMapStyle') || 'dark'; // Estilo por defecto
    let _showCameras = localStorage.getItem('radarShowCameras') !== 'off'; // ON por defecto (Fotomultas)
    let _cameraMarkers = [];
    let _visibilityHandler = null;
    let _lastReconnectMs = 0;
    let _isProcessingSnapshot = false;
    let _queuedPositionsSnapshot = undefined;
    let _fleetMetaCache = { ts: 0, users: [], vehicles: [], beltByVehicle: {} };

    // JSON STYLES PARA GOOGLE MAPS API
    const GOOGLE_MAP_DARK_STYLE = [
        { "elementType": "geometry", "stylers": [{ "color": "#1d2d44" }] },
        { "elementType": "labels.text.fill", "stylers": [{ "color": "#8ec3b9" }] },
        { "elementType": "labels.text.stroke", "stylers": [{ "color": "#1a3646" }] },
        { "featureType": "administrative.locality", "elementType": "labels.text.fill", "stylers": [{ "color": "#d59563" }] },
        { "featureType": "poi", "stylers": [{ "visibility": "off" }] },
        { "featureType": "road", "elementType": "geometry", "stylers": [{ "color": "#304a7d" }] },
        { "featureType": "road", "elementType": "labels.text.fill", "stylers": [{ "color": "#9ca5b3" }] },
        { "featureType": "road.highway", "elementType": "geometry", "stylers": [{ "color": "#746855" }] },
        { "featureType": "road.highway", "elementType": "labels.text.fill", "stylers": [{ "color": "#f3d19c" }] },
        { "featureType": "transit", "stylers": [{ "visibility": "off" }] },
        { "featureType": "water", "elementType": "geometry", "stylers": [{ "color": "#0f172a" }] }
    ];

    const GOOGLE_MAP_LIGHT_STYLE = [
        { "featureType": "poi", "stylers": [{ "visibility": "off" }] },
        { "featureType": "transit", "stylers": [{ "visibility": "simplified" }] }
    ];

    let _HTMLMapMarkerClass = null;
    let _isZooming = false;
    let _zoomResetTimer = null;

    function _getHTMLMapMarkerClass() {
        if (_HTMLMapMarkerClass) return _HTMLMapMarkerClass;
        if (typeof google === 'undefined' || !google.maps || !google.maps.OverlayView) {
            return null;
        }
        
        _HTMLMapMarkerClass = class extends google.maps.OverlayView {
            constructor(latlng, html, popupHtml, width = 60, height = 60) {
                super();
                this.latlng = latlng;
                this.html = html;
                this.popupHtml = popupHtml;
                this.width = width;
                this.height = height;
                // Anclaje explícito al centro geométrico exacto (width/2, height/2)
                this.anchorX = width / 2;
                this.anchorY = height / 2;
                this.pixelOffsetX = 0;
                this.pixelOffsetY = 0;
                this.labelDx = 0;
                this.labelDy = 0;
                this.baseZIndex = 10;
                this.div = null;
                this.isUpdatingPosition = false;
            }
            _applyLabelTransformToDom() {
                if (!this.div) return;
                const lbl = this.div.querySelector('.radar-car-label');
                if (lbl) {
                    lbl.style.setProperty('--label-dx', `${this.labelDx}px`);
                    lbl.style.setProperty('--label-dy', `${this.labelDy}px`);
                    if (this.labelDx !== 0 || this.labelDy !== 0) {
                        lbl.classList.add('label-offset-active');
                    } else {
                        lbl.classList.remove('label-offset-active');
                    }
                }
            }
            onAdd() {
                this.div = document.createElement('div');
                this.div.style.position = 'absolute';
                this.div.style.width = this.width + 'px';
                this.div.style.height = this.height + 'px';
                this.div.style.boxSizing = 'border-box';
                this.div.style.cursor = 'pointer';
                this.div.style.zIndex = String(this.baseZIndex);
                this.div.style.transition = 'none'; // v166: Sin transición por defecto para evitar rezago en drag/zoom
                this.div.innerHTML = this.html;
                this._applyLabelTransformToDom();

                this.div.addEventListener('mouseenter', () => {
                    if (this.div) this.div.style.zIndex = '950';
                });
                this.div.addEventListener('mouseleave', () => {
                    if (this.div) this.div.style.zIndex = String(this.baseZIndex);
                });
                if (this.popupHtml) {
                    this.div.addEventListener('click', () => {
                        this.openPopup();
                    });
                }
                this.getPanes().overlayMouseTarget.appendChild(this.div);
            }
            draw() {
                if (!this.div) return;
                const proj = typeof this.getProjection === 'function' ? this.getProjection() : null;
                const pos = proj ? proj.fromLatLngToDivPixel(this.latlng) : null;
                if (pos) {
                    if (_isZooming || !this.isUpdatingPosition) {
                        this.isUpdatingPosition = false;
                        this.div.style.transition = 'none'; // Instantáneo al arrastrar/hacer zoom el mapa
                    } else {
                        this.div.style.transition = 'left 2s linear, top 2s linear'; // Solo al cambiar posición de GPS
                    }
                    this.div.style.left = (pos.x - this.anchorX + this.pixelOffsetX) + 'px';
                    this.div.style.top = (pos.y - this.anchorY + this.pixelOffsetY) + 'px';
                }
            }
            onRemove() {
                if (this.div) {
                    if (this.div.parentNode) this.div.parentNode.removeChild(this.div);
                    this.div = null;
                }
            }
            setPosition(latlng) {
                this.latlng = latlng;
                this.isUpdatingPosition = !_isZooming;
                this.draw();
                // Limpiar el flag después de que inicie la transición
                setTimeout(() => {
                    this.isUpdatingPosition = false;
                }, 100);
            }
            setHtml(html) {
                this.html = html;
                if (this.div) {
                    this.div.innerHTML = html;
                    this._applyLabelTransformToDom();
                }
            }
            setPopupContent(content) {
                this.popupHtml = content;
            }
            setVisualClusterStyle({ carDx = 0, carDy = 0, labelDx = 0, labelDy = 0, zIndex = 10 } = {}) {
                const posOffsetChanged = (this.pixelOffsetX !== carDx || this.pixelOffsetY !== carDy);
                this.pixelOffsetX = carDx;
                this.pixelOffsetY = carDy;
                this.labelDx = labelDx;
                this.labelDy = labelDy;
                this.baseZIndex = zIndex;
                if (this.div) {
                    this.div.style.zIndex = String(zIndex);
                    this._applyLabelTransformToDom();
                    if (posOffsetChanged) {
                        this.isUpdatingPosition = false;
                        this.draw();
                    }
                }
            }
            openPopup() {
                if (!this.popupHtml) return;
                if (window._activeInfoWindow) window._activeInfoWindow.close();
                const iw = new google.maps.InfoWindow({
                    content: this.popupHtml,
                    pixelOffset: new google.maps.Size(0, -this.anchorY)
                });
                iw.setPosition(this.latlng);
                iw.open(this.getMap());
                window._activeInfoWindow = iw;
            }
            getPosition() {
                return this.latlng;
            }
        };
        return _HTMLMapMarkerClass;
    }

    // ============ RENDER BUTTON IN DASHBOARD ============

    function renderDashboardButton() {
        return `
            <button class="radar-deploy-btn" id="radarDeployBtn" onclick="RadarModule.open()">
                <span class="radar-deploy-icon">🗺️</span>
                <span class="radar-deploy-label">Desplegar Mapa GPS</span>
                <span class="radar-deploy-pulse"></span>
            </button>
        `;
    }

    // ============ OPEN FULLSCREEN MAP ============

    function open() {
        if (_isOpen) return;
        _isOpen = true;

        // Create fullscreen container
        const container = document.createElement('div');
        container.id = 'radarFullscreen';
        container.className = 'radar-fullscreen';
        container.innerHTML = `
            <style>
                .gm-style-pbc, div.gm-style-pbc, div[class*="gm-style-pbc"] {
                    display: none !important;
                    opacity: 0 !important;
                    pointer-events: none !important;
                    visibility: hidden !important;
                }
                .gm-err-container, .gm-err-content, .gm-err-icon, .gm-err-title, .gm-err-message, .gm-err-autocomplete, div[class*="gm-err"] {
                    display: none !important;
                    opacity: 0 !important;
                    visibility: hidden !important;
                    pointer-events: none !important;
                }
                #radarMap div:has(> .gm-err-container),
                #radarMap div:has(> .gm-err-content),
                #radarMap div:has(> button.dismissButton) {
                    display: none !important;
                }
                #radarMap button.dismissButton {
                    display: none !important;
                }
            </style>
            <div class="radar-header">
                <div class="radar-header-left">
                    <span class="radar-header-icon">🗺️</span>
                    <span class="radar-header-title">Mapa GPS — Flota en Tiempo Real</span>
                </div>
                <div class="radar-header-right">
                    <span class="radar-status" id="radarStatus">
                        <span class="radar-status-dot"></span>
                        Conectando...
                    </span>
                </div>
                <button class="radar-close-btn" id="radarCloseBtn" onclick="RadarModule.close()" title="Cerrar mapa">
                    ✕ Salir
                </button>
            </div>
            <div id="radarMap" class="radar-map"></div>
            <div class="radar-warning-container" id="radarWarningContainer" style="position:absolute; top: 92px; left: 50%; transform: translateX(-50%); z-index: 9999; display: flex; flex-direction: column; gap: 8px; width: 90%; max-width: 400px; pointer-events: none;"></div>
            <!-- Controles flotantes elevados del mapa (Zoom + / - y Estilo Satelital) -->
            <div class="radar-floating-controls" style="position:absolute; bottom: 80px; right: 14px; z-index: 1000; display: flex; flex-direction: column; gap: 8px;">
                <button id="radarZoomInBtn" onclick="RadarModule.zoomIn()" title="Acercar mapa (+)" 
                    style="background: #1e293b; color: #f8fafc; border: 1px solid rgba(255,255,255,0.25); border-radius: 8px; width: 40px; height: 40px; font-size: 22px; font-weight: bold; display: flex; align-items: center; justify-content: center; cursor: pointer; box-shadow: 0 4px 10px rgba(0,0,0,0.5); user-select: none;">
                    +
                </button>
                <button id="radarZoomOutBtn" onclick="RadarModule.zoomOut()" title="Alejar mapa (-)" 
                    style="background: #1e293b; color: #f8fafc; border: 1px solid rgba(255,255,255,0.25); border-radius: 8px; width: 40px; height: 40px; font-size: 22px; font-weight: bold; display: flex; align-items: center; justify-content: center; cursor: pointer; box-shadow: 0 4px 10px rgba(0,0,0,0.5); user-select: none;">
                    −
                </button>
                <button id="radarMapStyleBtn" onclick="RadarModule.toggleMapStyle()" title="Cambiar Vista del Mapa" 
                    style="background: white; color: #333; border: 2px solid rgba(0,0,0,0.2); border-radius: 8px; width: 40px; height: 40px; font-size: 20px; display: flex; align-items: center; justify-content: center; cursor: pointer; box-shadow: 0 4px 10px rgba(0,0,0,0.4); font-weight: bold; user-select: none;">
                    🗺️
                </button>
            </div>
            <div class="radar-legend" id="radarLegend">
                <span class="radar-legend-item">🚗 Choferes activos: <strong id="radarActiveCount">0</strong></span>
                <span class="radar-legend-item">📷 Fotomultas: <strong id="radarCameraCount">80 oficiales</strong></span>
                <span class="radar-legend-item">🕐 Actualización: <strong>Tiempo real (2s)</strong></span>
            </div>
        `;

        document.body.appendChild(container);
        document.body.style.overflow = 'hidden';

        // Animate in
        requestAnimationFrame(() => {
            container.classList.add('radar-visible');
        });

        // Init Leaflet map
        _initMap();

        // Start listening to driver positions
        _startFirebaseListener();
        _startAlertListener();

        // Monitoreo GPS local de velocidad y radares
        if (typeof navigator !== 'undefined' && navigator.geolocation && !_watchId) {
            try {
                _watchId = navigator.geolocation.watchPosition(
                    (pos) => processRadarProximityAndSpeed(pos),
                    () => {},
                    { enableHighAccuracy: true, timeout: 8000, maximumAge: 2000 }
                );
            } catch (_) {}
        }
    }

    // ============ CLOSE MAP ============

    let _suppressInterval = null;
    let _suppressObserver = null;
    function _suppressGoogleOverlays() {
        const clean = () => {
            // 1. Quitar capa de desarrollo y marca de agua 'For development purposes only'
            const pbcElements = document.querySelectorAll('.gm-style-pbc, [class*="gm-style-pbc"]');
            pbcElements.forEach(el => {
                el.style.setProperty('display', 'none', 'important');
                el.style.setProperty('opacity', '0', 'important');
                el.style.setProperty('pointer-events', 'none', 'important');
                el.style.setProperty('visibility', 'hidden', 'important');
            });

            // 2. Ocultar carteles de error nativos de Google Maps
            const errElements = document.querySelectorAll('.gm-err-container, .gm-err-content, [class*="gm-err"]');
            errElements.forEach(el => {
                el.style.setProperty('display', 'none', 'important');
                el.style.setProperty('visibility', 'hidden', 'important');
                el.style.setProperty('pointer-events', 'none', 'important');
                const modalWrapper = el.closest('div[style*="position: absolute"]');
                if (modalWrapper && modalWrapper !== document.getElementById('radarMap') && modalWrapper !== document.body) {
                    modalWrapper.style.setProperty('display', 'none', 'important');
                }
            });

            // 3. Buscar y silenciar modales con texto 'Esta página no puede cargar Google Maps' o 'propietario'
            const candidates = document.querySelectorAll('#radarMap div, #radarMap dialog, body > div[style*="z-index"]');
            candidates.forEach(node => {
                const txt = node.textContent || node.innerText || '';
                if (txt.includes('Esta página no puede cargar Google Maps') ||
                    txt.includes("This page can't load Google Maps") ||
                    txt.includes('¿Eres el propietario de este sitio web?')) {
                    const btn = node.querySelector('button');
                    if (btn) {
                        try { btn.click(); } catch (e) {}
                    }
                    node.style.setProperty('display', 'none', 'important');
                    node.style.setProperty('visibility', 'hidden', 'important');
                    node.style.setProperty('pointer-events', 'none', 'important');
                }
            });
        };

        clean();
        if (_suppressInterval) clearInterval(_suppressInterval);
        _suppressInterval = setInterval(clean, 300);

        const mapEl = document.getElementById('radarMap');
        if (mapEl && window.MutationObserver) {
            if (_suppressObserver) _suppressObserver.disconnect();
            _suppressObserver = new MutationObserver(() => clean());
            _suppressObserver.observe(mapEl, { childList: true, subtree: true });
            _suppressObserver.observe(document.body, { childList: true });
        }
    }

    function close() {
        _isOpen = false;

        // Limpiar supresor de Google
        if (_watchId && typeof navigator !== 'undefined' && navigator.geolocation) {
            try { navigator.geolocation.clearWatch(_watchId); } catch (_) {}
            _watchId = null;
        }
        if (_suppressInterval) {
            clearInterval(_suppressInterval);
            _suppressInterval = null;
        }
        if (_suppressObserver) {
            _suppressObserver.disconnect();
            _suppressObserver = null;
        }

        // Stop Firebase listener & resume handler
        _stopFirebaseListener();
        _stopAlertListener();
        if (_visibilityHandler) {
            try { document.removeEventListener('visibilitychange', _visibilityHandler); } catch (_) {}
            try { window.removeEventListener('pageshow', _visibilityHandler); } catch (_) {}
            _visibilityHandler = null;
        }
        if (typeof window !== 'undefined' && window._activeInfoWindow) {
            try { window._activeInfoWindow.close(); } catch (_) {}
            window._activeInfoWindow = null;
        }

        // Destroy all markers cleanly before clearing references
        Object.keys(_markers).forEach(_removeMarker);
        _markers = {};
        _markerMetaMap = {};
        _lastAllPositions = null;
        _isProcessingSnapshot = false;
        _queuedPositionsSnapshot = undefined;
        _clearCameraMarkers();
        if (_map) {
            _map = null;
        }

        // Remove container
        const container = document.getElementById('radarFullscreen');
        if (container) {
            container.classList.remove('radar-visible');
            setTimeout(() => {
                container.remove();
                document.body.style.overflow = '';
            }, 300);
        }
    }

    // ============ GOOGLE MAP INIT ============

    function _ensureGoogleMapsScript() {
        if (typeof document === 'undefined') return;
        let script = document.querySelector('script[src*="maps.googleapis.com"]');
        const apiKey = (typeof window !== 'undefined' && window.GOOGLE_MAPS_API_KEY) || 'AIzaSyCYbKjTGjzumG0hLc8jy0NNapVlBl8wd7g';
        if (!script) {
            script = document.createElement('script');
            script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=places`;
            script.async = true;
            document.head.appendChild(script);
            console.log('[RADAR] Etiqueta de Google Maps inyectada con clave GCP oficial.');
        } else if (script.src.includes('key=&') || script.src.includes('key=null') || script.src.includes('key=undefined')) {
            script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=places`;
        }
    }

    function _initMap() {
        if (typeof google === 'undefined' || !google.maps) {
            console.warn('[RADAR] Google Maps API no está cargado todavía. Reintentando en 300ms...');
            _ensureGoogleMapsScript();
            setTimeout(_initMap, 300);
            return;
        }

        // Default center: Rosario, Argentina (approximate fleet location)
        const defaultLat = -33.0232;
        const defaultLng = -60.6389;

        const activeStyle = _mapStyle === 'light' ? GOOGLE_MAP_LIGHT_STYLE : GOOGLE_MAP_DARK_STYLE;

        _map = new google.maps.Map(document.getElementById('radarMap'), {
            center: { lat: defaultLat, lng: defaultLng },
            zoom: 13,
            styles: activeStyle,
            zoomControl: false, // Reemplazado por botones flotantes elevados (+ / -) para que nunca queden tapados por carteles o el pie
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: false
        });

        // Evitar deriva visual de marcadores al cambiar el nivel de zoom y recalcular colisión de etiquetas
        _map.addListener('zoom_changed', () => {
            _isZooming = true;
            if (_zoomResetTimer) clearTimeout(_zoomResetTimer);
            const resetMarkerTransition = (m) => {
                if (!m) return;
                m.isUpdatingPosition = false;
                if (m.div) m.div.style.transition = 'none';
            };
            Object.values(_markers).forEach(resetMarkerTransition);
            Object.values(_alertMarkers).forEach(resetMarkerTransition);
            (_cameraMarkers || []).forEach(resetMarkerTransition);
            _zoomResetTimer = setTimeout(() => {
                _isZooming = false;
                _applyMarkerCollisionOffsets();
            }, 180);
        });

        // Supresión continua de marcas de agua 'For development purposes only' y carteles de error
        _suppressGoogleOverlays();

        // Cargar pines de cámaras de fotomultas oficiales de Rosario
        _renderCameraMarkers();
    }

    // ============ CREATE CAR MARKER ============

    function _createCarIcon(heading, displayName, statusClass, carColor, speed, status, driverId) {
        const rotation = heading || 0;
        const currentSpeed = speed || 0;
        
        let speedText = `${currentSpeed.toFixed(0)} km/h`;
        if (status === 'logout_voluntario') {
            speedText = 'OFFLINE';
        } else if (status === 'FINALIZADO_TURNO') {
            speedText = 'TURNO FIN';
        } else if (status === 'DESCONEXION_IRREGULAR') {
            speedText = '🚨 DESC. IRREGULAR';
        } else if (status === 'suspicious_disconnect' || status === 'sin_senal' || status === 'offline') {
            speedText = 'SIN SEÑAL';
        } else if (status === 'gps_desactivado') {
            speedText = 'GPS APAGADO';
        } else if (currentSpeed <= 0 || (statusClass && (statusClass.includes('status-stopped') || statusClass.includes('status-offline')))) {
            speedText = '0 km/h';
        }
        
        // Mapeo de colores técnicos para SVG (Versión HD 3D)
        const colors = {
            'white': { body: '#ffffff', side: '#cbd5e1', roof: '#f8fafc', glass: '#94a3b8' },
            'blanco': { body: '#ffffff', side: '#cbd5e1', roof: '#f8fafc', glass: '#94a3b8' },
            'black': { body: '#1e293b', side: '#0f172a', roof: '#334155', glass: '#64748b' },
            'negro': { body: '#1e293b', side: '#0f172a', roof: '#334155', glass: '#64748b' },
            'taxi': { body: '#1e293b', side: '#0f172a', roof: '#facc15', glass: '#64748b' },
            'gray': { body: '#64748b', side: '#475569', roof: '#94a3b8', glass: '#cbd5e1' },
            'gris': { body: '#64748b', side: '#475569', roof: '#94a3b8', glass: '#cbd5e1' },
            'silver': { body: '#e2e8f0', side: '#94a3b8', roof: '#f1f5f9', glass: '#cbd5e1' },
            'plata': { body: '#e2e8f0', side: '#94a3b8', roof: '#f1f5f9', glass: '#cbd5e1' },
            'red': { body: '#ef4444', side: '#b91c1c', roof: '#f87171', glass: '#fca5a5' },
            'rojo': { body: '#ef4444', side: '#b91c1c', roof: '#f87171', glass: '#fca5a5' },
            'blue': { body: '#3b82f6', side: '#1e40af', roof: '#60a5fa', glass: '#93c5fd' },
            'azul': { body: '#3b82f6', side: '#1e40af', roof: '#60a5fa', glass: '#93c5fd' },
            'maroon': { body: '#991b1b', side: '#7f1d1d', roof: '#b91c1c', glass: '#fca5a5' },
            'bordo': { body: '#7f1d1d', side: '#450a0a', roof: '#991b1b', glass: '#fca5a5' },
            'bordo metalizado': { body: '#991b1b', side: '#450a0a', roof: '#b91c1c', glass: '#fca5a5' }
        };

        const carColorKey = ((status === 'logout_voluntario' || status === 'FINALIZADO_TURNO') ? 'gray' : (status === 'DESCONEXION_IRREGULAR' ? 'red' : (carColor || 'gray'))).toLowerCase();
        const theme = colors[carColorKey] || colors['gray'];
        const isTaxi = carColorKey === 'taxi';

        // v120: Diseño Top-Down Super Moderno (Premium "4k" feel)
        // Rotación continua 360 grados, sombras dinámicas y gradientes.
        // v126: Diseño Top-Down Super Moderno con Luces Nocturnas Automáticas
        // v127 FIX: IDs de gradientes únicos por conductor para evitar conflictos DOM
        function generateDetailedCarSVG(heading, theme, isTaxi, uid) {
            const baseStyle = `style="display:block; filter: drop-shadow(0 6px 12px rgba(0,0,0,0.5)); transform: rotate(${heading}deg); transform-origin: center center; transition: transform 0.6s cubic-bezier(0.4, 0, 0.2, 1); margin: -10px;"`;
            
            // IDs únicos por marcador para evitar que se pisen entre conductores
            const safeUid = (uid || 'default').replace(/[^a-zA-Z0-9]/g, '_').substring(0, 16);
            const bodyGradId = `bodyGrad_${safeUid}`;
            const glassGradId = `glassGrad_${safeUid}`;
            const hlBeamId = `hlBeam_${safeUid}`;
            const tlBeamId = `tlBeam_${safeUid}`;
            
            // Determinar si es de noche (v126: 19:00 a 07:00)
            const hours = new Date().getHours();
            const isNight = hours >= 19 || hours < 7;
            
            return `
            <svg viewBox="0 0 60 110" width="25" height="45" ${baseStyle}>
                <defs>
                    <linearGradient id="${bodyGradId}" x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stop-color="${theme.side}" />
                        <stop offset="25%" stop-color="${theme.body}" />
                        <stop offset="75%" stop-color="${theme.body}" />
                        <stop offset="100%" stop-color="${theme.side}" />
                    </linearGradient>
                    <linearGradient id="${glassGradId}" x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stop-color="#020617" />
                        <stop offset="50%" stop-color="#1e293b" />
                        <stop offset="100%" stop-color="#020617" />
                    </linearGradient>
                    <!-- Gradientes para proyección de luces -->
                    <radialGradient id="${hlBeamId}" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stop-color="rgba(255,255,255,0.4)" />
                        <stop offset="100%" stop-color="rgba(255,255,255,0)" />
                    </radialGradient>
                    <radialGradient id="${tlBeamId}" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stop-color="rgba(239,68,68,0.3)" />
                        <stop offset="100%" stop-color="rgba(239,68,68,0)" />
                    </radialGradient>
                </defs>
                
                <!-- PROYECCIÓN DE LUCES (Solo de noche) -->
                ${isNight ? `
                    <!-- Haz de luz delantera izquierda -->
                    <path d="M 15 15 L -10 -40 L 30 -40 Z" fill="url(#${hlBeamId})" filter="blur(5px)" />
                    <!-- Haz de luz delantera derecha -->
                    <path d="M 45 15 L 70 -40 L 30 -40 Z" fill="url(#${hlBeamId})" filter="blur(5px)" />
                    <!-- Brillo luces traseras -->
                    <circle cx="30" cy="100" r="25" fill="url(#${tlBeamId})" filter="blur(8px)" />
                ` : ''}

                <!-- Sombra base aerodinámica -->
                <path d="M 12 10 Q 30 -5 48 10 L 52 90 Q 30 115 8 90 Z" fill="rgba(0,0,0,0.4)" filter="blur(3px)" />

                <!-- Carrocería -->
                <path d="M 14 12 Q 30 -2 46 12 L 50 92 Q 30 110 10 92 Z" fill="url(#${bodyGradId})" stroke="rgba(255,255,255,0.15)" stroke-width="1.5"/>

                <!-- Parabrisas y Techo -->
                <path d="M 18 30 Q 30 20 42 30 L 44 70 Q 30 80 16 70 Z" fill="url(#${glassGradId})" stroke="rgba(255,255,255,0.1)" stroke-width="1"/>
                
                <!-- Reflejo curvo -->
                <path d="M 22 32 Q 30 26 38 32 L 36 66 Q 30 72 24 66 Z" fill="rgba(255,255,255,0.04)" />

                <!-- Espejos -->
                <path d="M 15 32 Q 6 30 4 36 Q 8 40 14 37 Z" fill="${theme.body}" stroke="rgba(255,255,255,0.1)" stroke-width="0.5"/>
                <path d="M 45 32 Q 54 30 56 36 Q 52 40 46 37 Z" fill="${theme.body}" stroke="rgba(255,255,255,0.1)" stroke-width="0.5"/>

                <!-- Faros Delanteros -->
                <path d="M 15 15 L 23 11 L 21 16 Z" fill="#ffffff" filter="drop-shadow(0 -3px ${isNight ? '12px' : '6px'} rgba(255,255,255,${isNight ? '1' : '0.6'}))" />
                <path d="M 45 15 L 37 11 L 39 16 Z" fill="#ffffff" filter="drop-shadow(0 -3px ${isNight ? '12px' : '6px'} rgba(255,255,255,${isNight ? '1' : '0.6'}))" />

                <!-- Parrilla -->
                <path d="M 24 10 Q 30 12 36 10 L 34 13 Q 30 14 26 13 Z" fill="#000" />

                <!-- Luces Traseras -->
                <path d="M 12 91 Q 30 96 48 91 L 46 89 Q 30 93 14 89 Z" fill="#ef4444" filter="drop-shadow(0 4px ${isNight ? '15px' : '8px'} rgba(239,68,68,${isNight ? '1' : '0.7'}))" />

                <!-- Señal de Taxi -->
                ${isTaxi ? '<g filter="drop-shadow(0 0 4px rgba(250,204,21,0.6))"><rect x="22" y="44" width="16" height="8" rx="2" fill="#facc15" stroke="#111" stroke-width="1.5"/><text x="30" y="50" font-family="sans-serif" font-size="5" fill="#111" text-anchor="middle" font-weight="bold">TAXI</text></g>' : ''}
            </svg>`;
        }

        const carSvg = generateDetailedCarSVG(rotation, theme, isTaxi, driverId);

        return `
            <div class="radar-car-container">
                <div class="radar-car-label ${statusClass}">
                    <div class="radar-car-info">${displayName}</div>
                    <div class="radar-car-speed">${speedText}</div>
                </div>
                <div class="radar-car-icon-wrapper ${statusClass}">
                    <div class="radar-car-internal">
                        ${carSvg}
                    </div>
                </div>
            </div>
        `;
    }

    function _quickDistanceMeters(lat1, lng1, lat2, lng2) {
        const rad = Math.PI / 180;
        const dLat = (lat2 - lat1) * rad;
        const dLng = (lng2 - lng1) * rad;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    function _applyMarkerCollisionOffsets() {
        const ids = Object.keys(_markers).filter(id => _markers[id] && _markerMetaMap[id]);
        if (ids.length === 0) return;

        // Obtener proyección en píxeles si el overlay ya la tiene disponible
        const pixCoords = {};
        for (const id of ids) {
            const m = _markers[id];
            try {
                const proj = typeof m.getProjection === 'function' ? m.getProjection() : null;
                const p = proj ? proj.fromLatLngToDivPixel(m.getPosition()) : null;
                if (p && !isNaN(p.x) && !isNaN(p.y)) pixCoords[id] = { x: p.x, y: p.y };
            } catch (_) {}
        }

        const areClose = (idA, idB) => {
            const pA = pixCoords[idA];
            const pB = pixCoords[idB];
            if (pA && pB) {
                const dx = pA.x - pB.x;
                const dy = pA.y - pB.y;
                if (Math.hypot(dx, dy) < 68) return true;
            }
            const mA = _markerMetaMap[idA];
            const mB = _markerMetaMap[idB];
            return _quickDistanceMeters(mA.lat, mA.lng, mB.lat, mB.lng) < 65;
        };

        // Agrupar componentes conexos (clusters) de vehículos cercanos
        const visited = new Set();
        const labelOffsetsTable = [
            { labelDx: 0, labelDy: -2 },
            { labelDx: 0, labelDy: 66 },
            { labelDx: -64, labelDy: -28 },
            { labelDx: 64, labelDy: -28 }
        ];

        for (const rootId of ids) {
            if (visited.has(rootId)) continue;
            const queue = [rootId];
            const cluster = [];
            visited.add(rootId);
            while (queue.length > 0) {
                const cur = queue.shift();
                cluster.push(cur);
                for (const other of ids) {
                    if (!visited.has(other) && areClose(cur, other)) {
                        visited.add(other);
                        queue.push(other);
                    }
                }
            }

            if (cluster.length === 1) {
                const id = cluster[0];
                const meta = _markerMetaMap[id];
                const z = meta.isMoving ? 40 : (meta.hasShift ? 30 : 20);
                if (typeof _markers[id].setVisualClusterStyle === 'function') {
                    _markers[id].setVisualClusterStyle({ carDx: 0, carDy: 0, labelDx: 0, labelDy: 0, zIndex: z });
                }
                continue;
            }

            // Orden determinista: activos en movimiento primero, luego en turno, luego ID
            cluster.sort((a, b) => {
                const mA = _markerMetaMap[a];
                const mB = _markerMetaMap[b];
                if (mA.isMoving !== mB.isMoving) return mA.isMoving ? -1 : 1;
                if (mA.hasShift !== mB.hasShift) return mA.hasShift ? -1 : 1;
                return String(a).localeCompare(String(b));
            });

            // Comprobar si hay vehículos prácticamente en las mismas coordenadas (< 10m o < 14px)
            let hasTinyOverlap = false;
            for (let i = 0; i < cluster.length && !hasTinyOverlap; i++) {
                for (let j = i + 1; j < cluster.length; j++) {
                    const mA = _markerMetaMap[cluster[i]];
                    const mB = _markerMetaMap[cluster[j]];
                    if (_quickDistanceMeters(mA.lat, mA.lng, mB.lat, mB.lng) < 10) {
                        hasTinyOverlap = true;
                        break;
                    }
                }
            }

            cluster.forEach((id, idx) => {
                const slot = idx < labelOffsetsTable.length
                    ? labelOffsetsTable[idx]
                    : {
                        labelDx: idx % 2 === 0 ? -74 : 74,
                        labelDy: 34 + Math.floor((idx - labelOffsetsTable.length) / 2) * 32
                    };
                let carDx = 0;
                let carDy = 0;
                if (hasTinyOverlap) {
                    const angle = (2 * Math.PI * idx) / cluster.length;
                    carDx = Math.round(Math.cos(angle) * 10);
                    carDy = Math.round(Math.sin(angle) * 10);
                }
                const zIndex = 100 + idx * 5;
                if (typeof _markers[id].setVisualClusterStyle === 'function') {
                    _markers[id].setVisualClusterStyle({
                        carDx,
                        carDy,
                        labelDx: slot.labelDx,
                        labelDy: slot.labelDy,
                        zIndex
                    });
                }
            });
        }
    }

    function _updateMarker(driverId, data, shift, vehicle, precomputedBelt) {
        if (!_map || !data || !data.lat || !data.lng) return null;
        if (typeof google === 'undefined' || !google.maps) return null;

        // v119: Filtro de autorretrato - Ocultar mi propio marcador en el mapa SOLO si soy conductor sin turno
        // Un administrador/dueño SIEMPRE debe ver toda su flota en el mapa.
        const isOwnerOrAdmin = typeof Auth !== 'undefined' && (Auth.getRole() === 'owner' || Auth.getRole() === 'titular');
        if (!isOwnerOrAdmin && !shift) {
            const myId = typeof Auth !== 'undefined' ? (Auth.getUserId() || Auth.getUserName()) : null;
            if (driverId === myId || data.userId === myId || data.driverId === myId) {
                _removeMarker(driverId);
                return null;
            }
        }

        const lat = parseFloat(data.lat);
        const lng = parseFloat(data.lng);
        if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) return null;

        const heading = data.heading || 0;
        let speed = Number(data.speed) || 0;
        const updatedAt = data.updated_at ? new Date(data.updated_at) : null;
        const updatedAtMs = (updatedAt && !isNaN(updatedAt.getTime())) ? updatedAt.getTime() : 0;
        const lastHeartbeatMs = Math.max(updatedAtMs, Number(data.last_heartbeat) || 0);
        const timeAgoSecs = lastHeartbeatMs > 0 ? Math.floor((Date.now() - lastHeartbeatMs) / 1000) : 99999;
        const gpsAgoSecs = updatedAtMs > 0 ? Math.floor((Date.now() - updatedAtMs) / 1000) : timeAgoSecs;
        const timeAgo = lastHeartbeatMs > 0 ? _timeAgo(new Date(lastHeartbeatMs)) : 'desconocido';

        // Si la posición GPS tiene más de 60s o proviene de heartbeat, la velocidad debe forzarse a 0 km/h
        if (gpsAgoSecs > 60 || data._source === 'native_heartbeat_ping') {
            speed = 0;
        }

        let rawName = data.driverName || data.name || '';
        if (!rawName || rawName === driverId) {
            rawName = shift ? (shift.driverName || 'Chofer') : '';
        }
        if (!rawName || rawName === 'Usuario Desconocido') {
            _removeMarker(driverId);
            return null;
        }

        let firstName = rawName.split(' ')[0];
        if (firstName.length > 20) firstName = 'Chofer';

        const vehicleName = vehicle ? vehicle.name : 'V. no asignado';
        const vehiclePlate = vehicle ? vehicle.plate : 'N/P';
        let displayName = `${firstName} - ${vehiclePlate}`;

        const hasActiveShift = !!shift;
        const rawStatus = data.status || 'active';
        const isFormalShiftEnd = (rawStatus === 'FINALIZADO_TURNO' || data.shift_status === 'FINALIZADO_TURNO' || rawStatus === 'logout_voluntario');
        const shiftStartMs = (shift && shift.startTime) ? new Date(shift.startTime).getTime() : 0;

        // Cierre formal o logout voluntario: eliminar marcador inmediatamente para no dejar fantasmas
        if (isFormalShiftEnd && (!hasActiveShift || (shiftStartMs > 0 && lastHeartbeatMs >= shiftStartMs - 2000))) {
            _removeMarker(driverId);
            return null;
        }

        if (!hasActiveShift) {
            // Choferes sin turno: no conservar fantasmas desconectados ni rojos
            if (rawStatus === 'DESCONEXION_IRREGULAR' || rawStatus === 'suspicious_disconnect' || data.shift_status === 'IN_PROGRESS') {
                _removeMarker(driverId);
                return null;
            }
            const maxSilenceSecs = (rawStatus === 'gps_desactivado' || rawStatus === 'permissions_disabled' || rawStatus === 'app_killed') ? 180 : 60;
            if (timeAgoSecs > maxSilenceSecs) {
                _removeMarker(driverId);
                return null;
            }
        } else if (timeAgoSecs > 14 * 3600) {
            // Turno abandonado > 14 horas congelado sin señal: limpiar marcador fantasma del mapa en vivo
            _removeMarker(driverId);
            return null;
        }

        // Si el chofer está enviando GPS o Heartbeat fresco (últimos 95s), está conectado
        const isFresh = timeAgoSecs <= 95;
        let effectiveStatus = rawStatus;
        const fbWriteKey = data._rawKey || driverId;

        // Auto-sanar choferes que volvieron a enviar latidos pero tenían estado de desconexión bloqueado
        if (isFresh && (effectiveStatus === 'DESCONEXION_IRREGULAR' || effectiveStatus === 'suspicious_disconnect' || effectiveStatus === 'gps_desactivado' || effectiveStatus === 'sin_senal')) {
            effectiveStatus = 'active';
            if (typeof firebaseDB !== 'undefined') {
                firebaseDB.ref(`driver_positions/${fbWriteKey}`).update({
                    status: 'active',
                    shift_status: hasActiveShift ? 'IN_PROGRESS' : 'IDLE',
                    last_heartbeat_gap: null
                }).catch(() => {});
            }
        }

        // DETECCIÓN DE DESCONEXIÓN IRREGULAR (> 3 minutos = 180s sin latidos y con turno REAL activo sin cierre formal)
        if (hasActiveShift && !isFormalShiftEnd && timeAgoSecs > 180) {
            effectiveStatus = 'DESCONEXION_IRREGULAR';
            if (isOwnerOrAdmin && data.status !== 'DESCONEXION_IRREGULAR' && typeof firebaseDB !== 'undefined') {
                firebaseDB.ref(`driver_positions/${fbWriteKey}`).update({
                    status: 'DESCONEXION_IRREGULAR',
                    shift_status: 'DESCONEXION_IRREGULAR',
                    last_heartbeat_gap: timeAgoSecs * 1000
                }).catch(() => {});
            }
        } else if (timeAgoSecs > 95 && effectiveStatus === 'active') {
            effectiveStatus = 'offline';
        }

        let carMode = (speed > 5 && isFresh) ? 'moving' : 'stopped';

        if (effectiveStatus === 'DESCONEXION_IRREGULAR') {
            carMode = 'irregular';
        } else if (effectiveStatus === 'FINALIZADO_TURNO' || effectiveStatus === 'logout_voluntario') {
            carMode = 'logout';
        } else if (effectiveStatus === 'app_killed') {
            carMode = 'app-killed';
        } else if (effectiveStatus === 'suspicious_disconnect') {
            carMode = 'suspicious';
        } else if (effectiveStatus === 'gps_desactivado') {
            carMode = 'gps-disabled';
        } else if (timeAgoSecs > 60 && (effectiveStatus === 'permissions_disabled' || data.permissions_ok === false)) {
            carMode = 'permissions-disabled';
        } else if (!isFresh && hasActiveShift) {
            carMode = 'offline';
            if (effectiveStatus === 'active') {
                effectiveStatus = 'offline';
            }
        } else if (effectiveStatus === 'sin_senal') {
            carMode = 'offline';
        }
        const statusClass = 'status-' + carMode;
        
        let shiftStatusText = shift ? (carMode === 'offline' ? `En turno (Sin señal ${timeAgo})` : (carMode === 'moving' ? 'En viaje' : 'Detenido')) : 'Sin turno activo';
        let statusLabelText = shiftStatusText;
        let statusColor = '#f59e0b';
        if (effectiveStatus === 'DESCONEXION_IRREGULAR') {
            statusLabelText = `🚨 DESCONEXIÓN IRREGULAR (Sin latido ${timeAgo})`;
            statusColor = '#ef4444';
        } else if (effectiveStatus === 'FINALIZADO_TURNO') {
            statusLabelText = 'Turno Finalizado Formalmente';
            statusColor = '#94a3b8';
        } else if (carMode === 'offline' || effectiveStatus === 'sin_senal') {
            statusLabelText = `En turno (Sin señal ${timeAgo})`;
            statusColor = '#94a3b8';
        } else if (effectiveStatus === 'logout_voluntario') {
            statusLabelText = 'Desconectado (Sesión Cerrada)';
            statusColor = '#94a3b8';
        } else if (effectiveStatus === 'app_killed') {
            statusLabelText = '🚨 APP CERRADA MANUALMENTE';
            statusColor = '#dc2626';
        } else if (effectiveStatus === 'suspicious_disconnect') {
            statusLabelText = `Desconexión Sospechosa (Últ. señal ${timeAgo})`;
            statusColor = '#ef4444';
        } else if (effectiveStatus === 'gps_desactivado') {
            statusLabelText = 'GPS Desactivado por el Conductor';
            statusColor = '#f97316';
        } else if (carMode === 'permissions-disabled') {
            statusLabelText = 'Permisos de segundo plano / Batería desactivados';
            statusColor = '#f97316';
        } else if (carMode === 'moving') {
            statusColor = '#22c55e';
        }

        const batteryText = (data.battery !== undefined && data.battery !== null) ? `${data.battery}%` : 'N/A';

        const appVersion = data.appVersion || 'Desconocida';
        let versionStyle = 'color: #94a3b8;';
        
        if (appVersion !== 'Desconocida') {
            const verClean = appVersion.replace('v', '').trim();
            const parts = verClean.split('.').map(Number);
            const major = parts[0] || 0;
            const minor = parts[1] || 0;
            const patch = parts[2] || 0;
            let isOld = false;
            let isVeryOld = false;
            if (major < 1) {
                isVeryOld = true;
            } else if (major === 1) {
                if (minor < 2) {
                    isVeryOld = true;
                } else if (minor === 2) {
                    if (patch < 38) isOld = true;
                    if (patch < 30) isVeryOld = true;
                }
            }
            if (isVeryOld) versionStyle = 'color: #ef4444; font-weight: bold;';
            else if (isOld) versionStyle = 'color: #eab308; font-weight: bold;';
            else versionStyle = 'color: #10b981; font-weight: bold;';
        }

        let maintenanceHtml = '';
        if (vehicle && typeof Alerts !== 'undefined' && typeof Units !== 'undefined') {
            try {
                const belt = precomputedBelt || null;
                const oil = Alerts.getOilChangeStatus ? Alerts.getOilChangeStatus(vehicle) : null;
                const alerts = [];
                if (belt && (belt.level === 'danger' || belt.level === 'warning')) {
                    const isDanger = belt.level === 'danger';
                    const label = isDanger ? '🔴 Correa Vencida' : '🟡 Correa Próxima';
                    alerts.push(`
                        <div style="display:flex; align-items:center; gap:6px; font-size:0.8rem; margin-top:4px; color:${isDanger ? '#ef4444' : '#f59e0b'}; font-weight:600; background:rgba(${isDanger ? '239,68,68' : '245,158,11'},0.1); padding:4px 8px; border-radius:6px; border:1px solid rgba(${isDanger ? '239,68,68' : '245,158,11'},0.2);">
                            <span>⚙️</span>
                            <span>${label} (${Units.formatDistance(belt.remainingKm)})</span>
                        </div>
                    `);
                }
                if (oil && (oil.level === 'danger' || oil.level === 'warning')) {
                    const isDanger = oil.level === 'danger';
                    const label = isDanger ? '🔴 Aceite Vencido' : '🟡 Aceite Próximo';
                    alerts.push(`
                        <div style="display:flex; align-items:center; gap:6px; font-size:0.8rem; margin-top:4px; color:${isDanger ? '#ef4444' : '#f59e0b'}; font-weight:600; background:rgba(${isDanger ? '239,68,68' : '245,158,11'},0.1); padding:4px 8px; border-radius:6px; border:1px solid rgba(${isDanger ? '239,68,68' : '245,158,11'},0.2);">
                            <span>🛢️</span>
                            <span>${label} (${Units.formatDistance(oil.remainingKm)})</span>
                        </div>
                    `);
                }
                if (alerts.length > 0) {
                    maintenanceHtml = `
                        <div style="margin-top:10px; padding-top:8px; border-top:1px dashed rgba(0,0,0,0.15);">
                            <div style="font-size:0.75rem; font-weight:700; color:var(--text-secondary); margin-bottom:4px; text-transform:uppercase; letter-spacing:0.5px; display:flex; align-items:center; gap:4px;">
                                ⚠️ Mantenimiento Crítico
                            </div>
                            ${alerts.join('')}
                        </div>
                    `;
                }
            } catch (e) {
                console.warn('Error al verificar alertas en Radar popup:', e);
            }
        }

        const popupContent = `
            <div style="font-family:Inter,sans-serif; min-width:210px;">
                <div class="radar-popup-header">
                    <div class="radar-popup-avatar">👤</div>
                    <div>
                        <div class="radar-popup-title">${firstName}</div>
                        <div class="radar-popup-subtitle">${shift ? (shift.shiftType === 'day' ? '🌅 Turno Día' : '🌙 Turno Noche') : 'Off-Duty'}</div>
                    </div>
                </div>
                <div class="radar-popup-row">
                    <span><span class="radar-popup-icon">🚗</span> ${vehicleName}</span>
                </div>
                <div class="radar-popup-row">
                    <span><span class="radar-popup-icon">🏷️</span> Patente:</span>
                    <strong>${vehiclePlate}</strong>
                </div>
                <div class="radar-popup-row" style="margin-top:8px;">
                    <span><span class="radar-popup-icon">🚦</span> Estado:</span>
                    <strong style="color: ${statusColor}">${statusLabelText}</strong>
                </div>
                ${effectiveStatus === 'DESCONEXION_IRREGULAR' ? `
                <div class="radar-popup-row" style="color: #fecaca; font-weight: 800; background: rgba(153,27,27,0.92); padding: 8px 10px; border-radius: 8px; margin-top: 6px; border: 1.5px solid #ef4444; font-size: 11px;">
                    🚨 Sin recepción de latidos (heartbeat) por más de 3 minutos sin cierre formal de turno.
                </div>
                ` : ''}
                ${(data.permissions_ok === false || data.bg_location_ok === false || data.battery_optimization_ok === false) ? `
                <div class="radar-popup-row" style="color: #f97316; font-weight: bold; background: rgba(249,115,22,0.1); padding: 8px 10px; border-radius: 8px; margin-top: 6px; border: 1px solid rgba(249,115,22,0.25); font-size: 11px; flex-direction: column; align-items: flex-start; gap: 4px;">
                    <div style="display:flex; align-items:center; gap:6px;">
                        <span>⚠️ Configuración Celular Chofer:</span>
                    </div>
                    ${data.bg_location_ok === false ? '<div style="color:#ef4444; font-size:10.5px;">• Falta ubicación: Debe elegir "Permitir todo el tiempo" (en Ajustes → Permisos → Ubicación).</div>' : ''}
                    ${data.battery_optimization_ok === false ? '<div style="color:#eab308; font-size:10.5px;">• Ahorro de batería activo: Debe elegir "Sin restricciones" (en Ajustes → Batería o tocar "Configurar Ahora" en su app).</div>' : ''}
                </div>
                ` : ''}
                <div class="radar-popup-row">
                    <span><span class="radar-popup-icon">📱</span> Versión App:</span>
                    <strong style="${versionStyle}">${appVersion}</strong>
                </div>
                <div class="radar-popup-row">
                    <span><span class="radar-popup-icon">🏎️</span> Velocidad:</span>
                    <strong>${speed.toFixed(0)} km/h</strong>
                </div>
                <div class="radar-popup-row">
                    <span><span class="radar-popup-icon">🔋</span> Batería:</span>
                    <strong style="color: ${data.battery < 20 ? '#ef4444' : 'inherit'}">${batteryText}</strong>
                </div>
                <div class="radar-popup-row">
                    <span><span class="radar-popup-icon">🕐</span> Actividad:</span>
                    <span>${timeAgo}</span>
                </div>
                ${maintenanceHtml}
            </div>
        `;

        const carColor = vehicle ? (vehicle.color || 'gray') : 'gray';
        const latlng = new google.maps.LatLng(lat, lng);
        const html = _createCarIcon(heading, displayName, statusClass, carColor, speed, effectiveStatus, driverId);

        if (_markers[driverId]) {
            _markers[driverId].setPosition(latlng);
            _markers[driverId].setHtml(html);
            _markers[driverId].setPopupContent(popupContent);
        } else {
            const MarkerClass = _getHTMLMapMarkerClass();
            const marker = new MarkerClass(latlng, html, popupContent, 60, 60);
            marker.setMap(_map);
            _markers[driverId] = marker;
        }
        _markerMetaMap[driverId] = {
            lat,
            lng,
            isMoving: carMode === 'moving',
            hasShift: hasActiveShift,
            speed
        };

        return { isAlive: true, isFresh: isFresh, hasShift: hasActiveShift, effectiveStatus: effectiveStatus };
    }

    function _removeMarker(driverId) {
        if (_markers[driverId]) {
            try { _markers[driverId].setMap(null); } catch (_) {}
            delete _markers[driverId];
        }
        delete _markerMetaMap[driverId];
    }

    function _timeAgo(date) {
        const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
        if (seconds < 30) return 'ahora';
        if (seconds < 60) return `hace ${seconds}s`;
        if (seconds < 3600) return `hace ${Math.floor(seconds / 60)}min`;
        return `hace ${Math.floor(seconds / 3600)}h`;
    }

    // ============ FIREBASE LISTENER (ADMIN) ============

    // Recargar alertas de tráfico (detiene, reinicia y sincroniza)
    function _loadTrafficAlerts() {
        window._loadTrafficAlerts = _loadTrafficAlerts;
        try {
            console.log('[RADAR] Recargando alertas de tráfico en resume...');
            _stopAlertListener();
            _startAlertListener();
            _syncAndRenderAlerts();
        } catch (e) {
            console.warn('[RADAR] Error en _loadTrafficAlerts:', e);
        }
    }

    // Reconectar Firebase cuando la app vuelve del background (Android Doze Mode fix) con debounce
    function _setupReconnectOnResume() {
        if (_visibilityHandler) return; // Ya registrado
        _visibilityHandler = () => {
            if (document.visibilityState === 'visible' && _isOpen) {
                const nowMs = Date.now();
                if (nowMs - _lastReconnectMs < 5000) return;
                _lastReconnectMs = nowMs;
                console.log('[RADAR] App volvió al frente — reconectando Firebase...');
                _stopFirebaseListener();
                setTimeout(() => {
                    if (!_isOpen) return;
                    _startFirebaseListener();
                    _loadTrafficAlerts();
                }, 500);
            }
        };
        document.addEventListener('visibilitychange', _visibilityHandler);
        window.addEventListener('pageshow', _visibilityHandler);
    }

    let _lastAllPositions = null;
    let _heartbeatWatchdogTimer = null;

    async function _getCachedFleetMetadata(forceRefresh = false) {
        const now = Date.now();
        if (!forceRefresh && _fleetMetaCache.users && (now - _fleetMetaCache.ts < 20000)) {
            return _fleetMetaCache;
        }
        const [allUsers, allVehicles] = await Promise.all([
            typeof DB !== 'undefined' ? DB.getAll('users').catch(() => []) : [],
            typeof DB !== 'undefined' ? DB.getAll('vehicles').catch(() => []) : []
        ]);
        const beltByVehicle = {};
        if (typeof Alerts !== 'undefined' && typeof Alerts.getBeltStatus === 'function') {
            await Promise.all((allVehicles || []).map(async (v) => {
                if (!v || !v.id) return;
                try {
                    beltByVehicle[v.id] = await Alerts.getBeltStatus(v);
                } catch (_) {}
            }));
        }
        _fleetMetaCache = { ts: now, users: allUsers || [], vehicles: allVehicles || [], beltByVehicle };
        return _fleetMetaCache;
    }

    async function _runProcessPositionsSnapshot(allPositions) {
        if (!allPositions) {
            Object.keys(_markers).forEach(_removeMarker);
            _setStatus('idle', 'Sin choferes activos');
            _updateActiveCount(0);
            return;
        }

        // 1. Obtener turnos activos + caché ligero de usuarios, vehículos y alertas
        const [activeShifts, fleetMeta] = await Promise.all([
            typeof DB !== 'undefined' ? DB.getActiveShifts().catch(() => []) : [],
            _getCachedFleetMetadata()
        ]);
        if (!_map) return;

        const allUsers = fleetMeta.users || [];
        const allVehicles = fleetMeta.vehicles || [];
        const beltByVehicle = fleetMeta.beltByVehicle || {};

        const vehiclesMap = {};
        for (const v of allVehicles) {
            if (v && v.id) vehiclesMap[v.id] = v;
        }

        // Construir mapa canónico de alias (u.id <-> u.globalId <-> nombre único)
        const aliasToCanonical = {};
        const nameCount = {};
        for (const u of allUsers) {
            if (!u || !u.name) continue;
            const norm = String(u.name).trim().toLowerCase();
            if (norm) nameCount[norm] = (nameCount[norm] || 0) + 1;
        }
        for (const u of allUsers) {
            if (!u) continue;
            const canonical = String(u.globalId || u.id || '');
            if (!canonical) continue;
            if (u.id) aliasToCanonical[String(u.id)] = canonical;
            if (u.globalId) aliasToCanonical[String(u.globalId)] = canonical;
            if (u.name) {
                const norm = String(u.name).trim().toLowerCase();
                if (norm && nameCount[norm] === 1 && !aliasToCanonical[norm]) {
                    aliasToCanonical[norm] = canonical;
                }
            }
        }

        const driverShiftMap = {};
        for (const s of (activeShifts || [])) {
            if (!s) continue;
            const stMs = s.startTime ? new Date(s.startTime).getTime() : 0;
            const updMs = s.updatedAt ? new Date(s.updatedAt).getTime() : stMs;
            const refMs = Math.max(stMs || 0, updMs || 0);
            if (refMs > 0 && (Date.now() - refMs > 24 * 3600 * 1000)) {
                continue; // Ignorar turnos fantasmas abandonados > 24h
            }
            const rawDid = s.driverId || s.driver_id || s.userId;
            if (rawDid) {
                const cId = aliasToCanonical[String(rawDid)] || String(rawDid);
                driverShiftMap[String(rawDid)] = s;
                driverShiftMap[cId] = s;
            }
            if (s.driverName) {
                const normSName = String(s.driverName).trim().toLowerCase();
                const nameCanon = aliasToCanonical[normSName];
                if (nameCanon && !driverShiftMap[nameCanon]) driverShiftMap[nameCanon] = s;
            }
        }

        const myFleetId = (typeof Auth !== 'undefined' && Auth.getFleetId) ? Auth.getFleetId() : null;

        // 2. Consolidar entradas por chofer canónico (y eliminar duplicados por id/globalId/vehículo)
        const dedupByCanonical = {};
        for (const [rawDriverId, rawData] of Object.entries(allPositions)) {
            if (!rawData || rawDriverId === 'Usuario Desconocido') continue;
            const lat = parseFloat(rawData.lat);
            const lng = parseFloat(rawData.lng);
            if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) continue;
            if (myFleetId && rawData.fleetId && String(rawData.fleetId) !== String(myFleetId)) continue;

            const normName = String(rawData.driverName || rawData.name || '').trim().toLowerCase();
            const canonicalId =
                aliasToCanonical[String(rawDriverId)] ||
                (rawData.globalId && aliasToCanonical[String(rawData.globalId)]) ||
                (rawData.userId && aliasToCanonical[String(rawData.userId)]) ||
                (rawData.driverId && aliasToCanonical[String(rawData.driverId)]) ||
                (normName && aliasToCanonical[normName]) ||
                String(rawDriverId);

            const updMs = rawData.updated_at ? new Date(rawData.updated_at).getTime() : 0;
            const hbMs = Math.max(isNaN(updMs) ? 0 : updMs, Number(rawData.last_heartbeat) || 0);
            const isPrimary = String(rawDriverId) === canonicalId;

            const prev = dedupByCanonical[canonicalId];
            if (!prev || hbMs > prev.hbMs || (hbMs === prev.hbMs && isPrimary && !prev.isPrimary)) {
                dedupByCanonical[canonicalId] = {
                    canonicalId,
                    rawDriverId,
                    hbMs,
                    isPrimary,
                    data: Object.assign({}, rawData, { _rawKey: rawDriverId })
                };
            }
        }

        // Segunda deduplicación por vehicleId activo (si el mismo vehículo aparece con 2 IDs distintos, conservar el más reciente)
        const bestByVehicle = {};
        for (const entry of Object.values(dedupByCanonical)) {
            const shift = driverShiftMap[entry.canonicalId] || driverShiftMap[entry.rawDriverId];
            const vid = (shift && shift.vehicleId) || entry.data.vehicleId || null;
            entry.shift = shift || null;
            entry.vehicle = (shift && vehiclesMap[shift.vehicleId]) || (vid && vehiclesMap[vid]) || null;
            if (vid) {
                const prevVeh = bestByVehicle[vid];
                if (!prevVeh || entry.hbMs > prevVeh.hbMs) {
                    if (prevVeh) delete dedupByCanonical[prevVeh.canonicalId];
                    bestByVehicle[vid] = entry;
                } else {
                    delete dedupByCanonical[entry.canonicalId];
                }
            }
        }

        // 3. Actualizar o crear marcadores de forma síncrona (sin awaits dentro del bucle)
        let activeCount = 0;
        let onlineCount = 0;
        const renderedCanonicalIds = new Set();

        for (const [canonicalId, entry] of Object.entries(dedupByCanonical)) {
            const data = entry.data;
            const shift = entry.shift;
            const vehicle = entry.vehicle;
            const belt = vehicle ? beltByVehicle[vehicle.id] : null;
            const res = _updateMarker(canonicalId, data, shift, vehicle, belt);
            const resolvedStatus = (res && res.effectiveStatus) || data.status || 'active';

            if (res && res.isAlive) {
                renderedCanonicalIds.add(canonicalId);
                activeCount++;
                if (res.isFresh && resolvedStatus !== 'logout_voluntario' && resolvedStatus !== 'FINALIZADO_TURNO' && resolvedStatus !== 'sin_senal' && resolvedStatus !== 'suspicious_disconnect' && resolvedStatus !== 'DESCONEXION_IRREGULAR') {
                    onlineCount++;
                }
            }

            // Verificar transiciones de estado para disparar alertas sonoras y visuales
            if (!window._driverStatusCache) {
                try {
                    const saved = sessionStorage.getItem('_driverStatusCache');
                    window._driverStatusCache = saved ? JSON.parse(saved) : {};
                } catch (e) { window._driverStatusCache = {}; }
            }
            const prevStatus = window._driverStatusCache[canonicalId] || null;
            const newStatus = resolvedStatus;

            if (newStatus !== prevStatus) {
                let rawName = data.driverName || (shift ? shift.driverName : null) || 'Chofer';
                let firstName = rawName.split(' ')[0];
                if (firstName.length > 20) firstName = 'Chofer';
                const plateText = vehicle && vehicle.plate ? ` (${vehicle.plate})` : '';

                if (!window._radarWarningCooldowns) window._radarWarningCooldowns = {};
                const warningCooldownKey = `${canonicalId}_${newStatus}`;
                const lastWarningTime = window._radarWarningCooldowns[warningCooldownKey] || 0;
                const nowMs = Date.now();

                if (newStatus === 'DESCONEXION_IRREGULAR' && res && res.isAlive && (nowMs - lastWarningTime > 10 * 60 * 1000)) {
                    window._radarWarningCooldowns[warningCooldownKey] = nowMs;
                    if (prevStatus !== null) {
                        playWarningBeep();
                        speakRadarAlert(`¡Alerta! Desconexión irregular detectada en el móvil de ${firstName}.`);
                    }
                    showRadarWarning(`🚨 DESCONEXIÓN IRREGULAR: ${firstName}${plateText} lleva más de 3 min sin reportar latidos con turno en curso`, 'danger');
                } else if (prevStatus !== null && (nowMs - lastWarningTime > 10 * 60 * 1000)) {
                    if (newStatus === 'app_killed') {
                        window._radarWarningCooldowns[warningCooldownKey] = nowMs;
                        playWarningBeep();
                        speakRadarAlert(`¡Atención! El conductor ${firstName} cerró la aplicación manualmente.`);
                        showRadarWarning(`🚨 ${firstName}${plateText} cerró la app manualmente desde el panel de recientes`, 'danger');
                    } else if (newStatus === 'gps_desactivado') {
                        window._radarWarningCooldowns[warningCooldownKey] = nowMs;
                        playWarningBeep();
                        speakRadarAlert(`¡Alerta! El conductor ${firstName} apagó el GPS de su dispositivo.`);
                        showRadarWarning(`El conductor ${firstName}${plateText} ha desactivado el GPS de su dispositivo`, 'warning');
                    } else if (newStatus === 'suspicious_disconnect' && res && res.isAlive) {
                        window._radarWarningCooldowns[warningCooldownKey] = nowMs;
                        playWarningBeep();
                        speakRadarAlert(`¡Alerta! Se detectó una desconexión sospechosa de ${firstName}.`);
                        showRadarWarning(`Desconexión sospechosa detectada para ${firstName}${plateText} (Sin señal)`, 'danger');
                    } else if (newStatus === 'permissions_disabled' && res && res.isAlive) {
                        window._radarWarningCooldowns[warningCooldownKey] = nowMs;
                        playWarningBeep();
                        speakRadarAlert(`¡Alerta! El conductor ${firstName} desactivó los permisos de segundo plano o de batería.`);
                        showRadarWarning(`Permisos de segundo plano / Batería desactivados en el celular de ${firstName}${plateText}`, 'warning');
                    } else if (newStatus === 'logout_voluntario') {
                        window._radarWarningCooldowns[warningCooldownKey] = nowMs;
                        playWarningBeep();
                        speakRadarAlert(`El conductor ${firstName} ha cerrado sesión voluntariamente.`);
                        showRadarWarning(`El conductor ${firstName}${plateText} ha cerrado sesión voluntariamente (Desconectado)`, 'info');
                    }
                }

                window._driverStatusCache[canonicalId] = newStatus;
                try { sessionStorage.setItem('_driverStatusCache', JSON.stringify(window._driverStatusCache)); } catch (e) {}
            }
        }

        // 4. Remover cualquier marcador que no pertenezca al conjunto vivo renderizado en este ciclo (alias viejos, cerrados, fantasmas)
        for (const existingId of Object.keys(_markers)) {
            if (!renderedCanonicalIds.has(existingId)) {
                _removeMarker(existingId);
                if (window._driverStatusCache && !dedupByCanonical[existingId]) {
                    delete window._driverStatusCache[existingId];
                }
            }
        }

        // 5. Aplicar zIndex escalonado y offsets visuales para evitar etiquetas y autos encimados
        _applyMarkerCollisionOffsets();

        _updateActiveCount(activeCount);
        if (onlineCount > 0) {
            _setStatus('connected', `${onlineCount} en línea · ${activeCount} en turno`);
        } else if (activeCount > 0) {
            _setStatus('connected', `${activeCount} chofer${activeCount !== 1 ? 'es' : ''} en turno`);
        } else {
            _setStatus('idle', 'Sin choferes activos');
        }

        if (activeCount > 0 && !_hasUserPanned) {
            _fitBounds();
        }
    }

    async function _processPositionsSnapshot(allPositions) {
        if (_isProcessingSnapshot) {
            _queuedPositionsSnapshot = allPositions;
            return;
        }
        _isProcessingSnapshot = true;
        try {
            let current = allPositions;
            while (current !== undefined) {
                await _runProcessPositionsSnapshot(current);
                current = _queuedPositionsSnapshot;
                _queuedPositionsSnapshot = undefined;
            }
        } finally {
            _isProcessingSnapshot = false;
        }
    }

    function _startFirebaseListener() {
        if (typeof firebaseDB === 'undefined') {
            _setStatus('error', 'Firebase no disponible');
            return;
        }

        // Activar auto-reconexión al volver del background
        _setupReconnectOnResume();

        _firebaseRef = firebaseDB.ref(DRIVER_POSITIONS_NODE);

        // Listen for all driver positions
        _firebaseRef.on('value', async (snap) => {
            _lastAllPositions = snap.val();
            await _processPositionsSnapshot(_lastAllPositions);
        });

        // Evaluador periódico cada 30s para detectar choferes que superen > 3 min sin latidos
        // aunque su dispositivo haya perdido red por completo y no emita nuevos eventos en Firebase
        if (_heartbeatWatchdogTimer) clearInterval(_heartbeatWatchdogTimer);
        _heartbeatWatchdogTimer = setInterval(() => {
            if (_isOpen && _lastAllPositions) {
                _processPositionsSnapshot(_lastAllPositions);
            }
        }, 30000);

        _setStatus('connected', 'Escuchando posiciones...');
    }

    let _hasUserPanned = false;

    function _fitBounds() {
        const positions = Object.values(_markers).map(m => m.getPosition());
        if (positions.length === 0) return;

        if (positions.length === 1) {
            _map.setCenter(positions[0]);
            _map.setZoom(15);
        } else {
            const bounds = new google.maps.LatLngBounds();
            positions.forEach(p => bounds.extend(p));
            _map.fitBounds(bounds);
        }

        // After first auto-fit, don't auto-fit again (let user pan freely)
        setTimeout(() => { _hasUserPanned = true; }, 2000);
    }

    function _stopFirebaseListener() {
        if (_heartbeatWatchdogTimer) {
            clearInterval(_heartbeatWatchdogTimer);
            _heartbeatWatchdogTimer = null;
        }
        if (_firebaseRef) {
            _firebaseRef.off('value');
            _firebaseRef = null;
        }
    }

    // ============ TRAFFIC ALERTS LISTENER ============

    let _globalAlertRef = null;
    let _globalAlertsCache = {};
    let _fleetAlertsCache = {};
    let _activeAlertsMap = {}; // id -> data

    function _syncAndRenderAlerts() {
        if (!_map) return;
        const now = Date.now();
        const activeIds = Object.keys(_activeAlertsMap);

        activeIds.forEach(id => {
            const alert = _activeAlertsMap[id];
            if (!alert) return;
            const notExpired = (!alert.expiresAt || alert.expiresAt > now);
            const isActive = (alert.status === 'active' || !alert.status);
            if (notExpired && isActive && alert.lat && alert.lng) {
                _updateAlertMarker(id, alert);
            } else {
                _removeAlertMarker(id);
            }
        });

        // Eliminar marcadores que ya no están en los datos
        Object.keys(_alertMarkers).forEach(id => {
            if (!_activeAlertsMap[id]) {
                _removeAlertMarker(id);
            }
        });
    }

    function _startAlertListener() {
        if (typeof firebaseDB === 'undefined') return;
        _stopAlertListener();

        console.log('[RADAR] Escuchando nodo global_traffic_alerts...');
        // 1. Escuchar nodo GLOBAL incondicionalmente
        _globalAlertRef = firebaseDB.ref('global_traffic_alerts');
        _globalAlertRef.on('value', (snap) => {
            _globalAlertsCache = snap.val() || {};
            _activeAlertsMap = Object.assign({}, _globalAlertsCache, _fleetAlertsCache);
            console.log(`[RADAR] Alertas globales recibidas: ${Object.keys(_globalAlertsCache).length}`);
            _syncAndRenderAlerts();
        }, (error) => {
            console.error('[RADAR] Error escuchando global_traffic_alerts:', error);
        });

        // 2. Escuchar nodo FLOTA si existe fleetId
        const fleetId = (typeof Auth !== 'undefined') ? Auth.getFleetId() : null;
        if (fleetId) {
            _alertRef = firebaseDB.ref(`fleets/${fleetId}/traffic_alerts`);
            _alertRef.on('value', (snap) => {
                _fleetAlertsCache = snap.val() || {};
                _activeAlertsMap = Object.assign({}, _globalAlertsCache, _fleetAlertsCache);
                _syncAndRenderAlerts();
            });
        }
    }

    function _stopAlertListener() {
        if (_globalAlertRef) {
            _globalAlertRef.off('value');
            _globalAlertRef = null;
        }
        if (_alertRef) {
            _alertRef.off('value');
            _alertRef = null;
        }
        _globalAlertsCache = {};
        _fleetAlertsCache = {};
        _activeAlertsMap = {};
    }

    function _updateAlertMarker(id, data) {
        if (!_map || !data) return;
        if (typeof google === 'undefined' || !google.maps) return;

        const lat = parseFloat(data.lat);
        const lng = parseFloat(data.lng);
        const type = data.type || 'warning'; // 'police' | 'radar' | 'traffic' | 'helicopter' | 'warning'
        
        const typeLabels = {
            police:     '🚔 Operativo Policial',
            checkpoint: '🚧 Control de Tránsito',
            municipal:  '🦊 Inspector Municipal',
            radar:      '📷 Radar / Fotomulta',
            helicopter: '🚁 Helicóptero Sanitario',
            ambulance:  '🚑 Servicio de Ambulancia',
            firetruck:  '🚒 Bomberos en Emergencia',
            accident:   '💥 Accidente de Tránsito',
            traffic:    '🚗 Tránsito Demorado',
            warning:    '⚠️ Alerta'
        };
        const label = typeLabels[type] || typeLabels.warning;

        const BORDER_COLORS = {
            police: '#3b82f6',
            checkpoint: '#1d40af',
            radar: '#f59e0b',
            helicopter: '#10b981',
            ambulance: '#ef4444',
            firetruck: '#b91c1c',
            municipal: '#10b981',
            accident: '#ef4444',
            traffic: '#f97316',
            warning: '#6b7280'
        };

        const GLOW_SHADOWS = {
            police: '0 0 10px rgba(59, 130, 246, 0.8)',
            checkpoint: '0 0 10px rgba(29, 64, 175, 0.8)',
            radar: '0 0 10px rgba(245, 158, 11, 0.8)',
            helicopter: '0 0 10px rgba(16, 185, 129, 0.8)',
            ambulance: '0 0 10px rgba(239, 68, 68, 0.8)',
            firetruck: '0 0 10px rgba(185, 28, 28, 0.8)',
            municipal: '0 0 10px rgba(16, 185, 129, 0.8)',
            accident: '0 0 10px rgba(239, 68, 68, 0.8)',
            traffic: '0 0 10px rgba(249, 115, 22, 0.8)',
            warning: '0 0 8px rgba(107, 114, 128, 0.5)'
        };

        const iconUrl = _getAlertIconUrl(type);
        const borderColor = BORDER_COLORS[type] || BORDER_COLORS.warning;
        const glowStyle = GLOW_SHADOWS[type] || GLOW_SHADOWS.warning;

        // Marcador premium: chapa circular blanca con borde y brillo
        const iconHtml = `
            <div class="custom-alert-marker" style="
                width: 40px;
                height: 40px;
                background-color: #ffffff;
                border: 3px solid ${borderColor};
                border-radius: 50%;
                box-shadow: ${glowStyle};
                display: flex;
                align-items: center;
                justify-content: center;
                overflow: hidden;
                position: relative;
                box-sizing: border-box;
            ">
                <img src="${iconUrl}" style="width: 24px; height: 24px; object-fit: contain;" />
            </div>
        `;

        const cleanSummary = data.description || (data.originalText ? data.originalText.substring(0, 60) : '');

        let detailsHtml = '';
        if (data.originalText) {
            detailsHtml = `
                <details style="margin-top: 6px; text-align: left; font-size: 10px; color: #64748b; cursor: pointer; outline: none;">
                    <summary style="font-weight: 600; color: #3b82f6; outline: none; margin-bottom: 2px;">Ver texto original</summary>
                    <div style="max-height: 65px; overflow-y: auto; padding: 4px 6px; background: #f8fafc; border-radius: 4px; border: 1px solid #e2e8f0; font-style: italic; white-space: pre-wrap; line-height: 1.2; color: #334155;">
                        "${data.originalText}"
                    </div>
                </details>
            `;
        }

        const effectiveAudioUrl = data.audioUrl || '';
        let audioButtonHtml = '';
        if (effectiveAudioUrl) {
            audioButtonHtml = `
                <div style="margin-top: 10px; border-top: 1px solid #e2e8f0; padding-top: 8px;">
                    <button id="play-btn-${id}" class="audio-play-btn btn btn-primary btn-sm" 
                        onclick="RadarModule.playAudio('${data.audioUrl}', 'play-btn-${id}')"
                        style="width: 100%; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 6px 12px; font-size: 11px; border-radius: 8px; font-weight: 600; cursor: pointer; border: none; background: #3b82f6; color: white;">
                        ▶️ Escuchar Audio
                    </button>
                </div>
            `;
        }

        const popupContent = `
            <div class="radar-alert-popup" style="padding: 4px; font-family: Inter, sans-serif; min-width: 160px; max-width: 220px;">
                <div class="alert-popup-header ${type}" style="font-weight: bold; color: ${borderColor}; font-size: 13px; margin-bottom: 6px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px;">
                    ${label}
                </div>
                <div class="alert-popup-body" style="font-size: 11px; color: #1e293b; line-height: 1.3;">
                    ${cleanSummary ? `<p style="font-weight: 600; margin: 0 0 6px 0; font-size: 12px;">${cleanSummary}</p>` : ''}
                    <p style="margin: 2px 0;"><strong>Ubicación:</strong> ${data.location}</p>
                    <p style="margin: 2px 0;"><strong>Detectado:</strong> ${new Date(data.timestamp).toLocaleTimeString()}</p>
                    <p class="alert-expiry" style="margin: 2px 0; color: #ef4444; font-weight: 500;">Expira en: ${Math.round((data.expiresAt - Date.now()) / 60000)} min</p>
                    ${detailsHtml}
                    ${audioButtonHtml}
                </div>
                <div class="alert-popup-actions" style="margin-top: 10px; display: flex; gap: 6px; justify-content: space-between;">
                    <button class="btn-confirm" onclick="RadarModule.confirmAlert('${id}')" style="flex: 1; padding: 4px 8px; font-size: 10px; border-radius: 4px; border: 1px solid #d1d5db; background: #f3f4f6; cursor: pointer; font-weight: 500;">👍 Sigue ahí</button>
                    <button class="btn-dismiss" onclick="RadarModule.dismissAlert('${id}')" style="flex: 1; padding: 4px 8px; font-size: 10px; border-radius: 4px; border: 1px solid #d1d5db; background: #f3f4f6; cursor: pointer; font-weight: 500;">👎 Ya no está</button>
                </div>
            </div>
        `;

        const latlng = new google.maps.LatLng(lat, lng);

        if (_alertMarkers[id]) {
            // Alerta existente: actualizar posición, contenido HTML y popup
            _alertMarkers[id].setPosition(latlng);
            _alertMarkers[id].setHtml(iconHtml);
            _alertMarkers[id].setPopupContent(popupContent);
        } else {
            // Alerta NUEVA: instanciar HTMLMapMarker (40x40 -> anchor exacto 20, 20)
            const MarkerClass = _getHTMLMapMarkerClass();
            const marker = new MarkerClass(latlng, iconHtml, popupContent, 40, 40);
            marker.setMap(_map);
            _alertMarkers[id] = marker;
            
            // Auto-enfocar el mapa en la nueva alerta con una animación suave
            if (_map) {
                _map.panTo(latlng);
                _map.setZoom(14);
            }

            // Abrir automáticamente la ventana emergente para que el conductor vea la alerta y pueda reproducir el audio
            setTimeout(() => {
                if (_alertMarkers[id]) {
                    _alertMarkers[id].openPopup();
                }
                if (window._lastPlayedAudioAlertId === id) {
                    const btn = document.getElementById('play-btn-' + id);
                    if (btn) btn.innerHTML = '🔊 Reproduciendo...';
                } else if (effectiveAudioUrl && (Date.now() - (data.timestamp || 0) < 180000)) {
                    console.log('🎵 [RADAR-MAPA] Auto-reproduciendo audio de nueva alerta:', effectiveAudioUrl);
                    RadarModule.playAudio(effectiveAudioUrl, 'play-btn-' + id);
                }
            }, 500);
        }
    }

    function toggleVoice() {
        _voiceEnabled = !_voiceEnabled;
        localStorage.setItem('radarVoice', _voiceEnabled ? 'on' : 'off');
        const btn = document.getElementById('radarVoiceBtn');
        if (btn) btn.textContent = _voiceEnabled ? '🔊' : '🔇';
        
        if (!_voiceEnabled) {
            if (typeof CopilotModule !== 'undefined' && typeof CopilotModule.stopAudio === 'function') {
                CopilotModule.stopAudio();
            }
            if (typeof AndroidServices !== 'undefined' && typeof AndroidServices.setVoiceMuted === 'function') {
                AndroidServices.setVoiceMuted(true);
            }
            if (typeof window !== 'undefined' && window.speechSynthesis) {
                try { window.speechSynthesis.cancel(); } catch (_) {}
            }
            console.log('🔇 [VOZ] DESACTIVADA y audios cortados.');
        } else {
            if (typeof AndroidServices !== 'undefined' && typeof AndroidServices.setVoiceMuted === 'function') {
                AndroidServices.setVoiceMuted(false);
            }
            // Confirmar con voz global si se activa
            if (typeof TrafficAlerts !== 'undefined') {
                TrafficAlerts.speakAlert('warning', null);
            }
            console.log('🔊 [VOZ] ACTIVADA');
        }
    }

    function _removeAlertMarker(id) {
        if (_alertMarkers[id]) {
            _alertMarkers[id].setMap(null);
            delete _alertMarkers[id];
        }
    }

    function _getAlertIconUrl(type) {
        const iconMap = {
            police:     'assets/alert-icons/police.png',
            checkpoint: 'assets/alert-icons/police.png',
            radar:      'assets/alert-icons/radar.png',
            helicopter: 'assets/alert-icons/helicopter.png',
            ambulance:  'assets/alert-icons/ambulance.png',
            firetruck:  'assets/alert-icons/firetruck.png',
            municipal:  'assets/alert-icons/municipal.png',
            accident:   'assets/alert-icons/accident.png',
            traffic:    'assets/alert-icons/accident.png',
            warning:    'assets/alert-icons/accident.png',
        };
        return iconMap[type] || iconMap.warning;
    }

    let currentAudio = null;
    let currentAudioId = null;

    function playAudio(audioUrl, btnId) {
        if (!audioUrl) return;
        const btn = btnId ? document.getElementById(btnId) : null;

        const serverUrl = 'https://fleetadmin-web-nueva.onrender.com';
        const fullUrl = (audioUrl.startsWith('http') || audioUrl.startsWith('data:'))
            ? audioUrl 
            : `${serverUrl}${audioUrl.startsWith('/') ? '' : '/'}${audioUrl}`;

        // Soporte nativo Android si está disponible
        if (typeof AndroidServices !== 'undefined' && typeof AndroidServices.playAudio === 'function') {
            try {
                AndroidServices.playAudio(fullUrl, 'Alerta de tránsito');
                if (btn) {
                    btn.innerHTML = '🔊 Reproduciendo...';
                    setTimeout(() => { btn.innerHTML = '▶️ Escuchar Audio'; }, 4000);
                }
                return;
            } catch(e) {}
        }
        if (window.NativeServiceBridge && typeof window.NativeServiceBridge.playAudio === 'function') {
            try {
                window.NativeServiceBridge.playAudio(fullUrl, 'Alerta de tránsito');
                if (btn) {
                    btn.innerHTML = '🔊 Reproduciendo...';
                    setTimeout(() => { btn.innerHTML = '▶️ Escuchar Audio'; }, 4000);
                }
                return;
            } catch(e) {}
        }

        if (currentAudio && currentAudioId === audioUrl) {
            if (!currentAudio.paused) {
                currentAudio.pause();
                if (btn) {
                    btn.innerHTML = '▶️ Escuchar Audio';
                    btn.classList.remove('playing');
                }
            } else {
                currentAudio.play().catch(e => console.error('Audio play error:', e));
                if (btn) {
                    btn.innerHTML = '⏸️ Pausar Audio';
                    btn.classList.add('playing');
                }
            }
            return;
        }

        if (currentAudio) {
            currentAudio.pause();
            const prevBtn = document.querySelector('.audio-play-btn.playing');
            if (prevBtn) {
                prevBtn.innerHTML = '▶️ Escuchar Audio';
                prevBtn.classList.remove('playing');
            }
        }

        currentAudio = new Audio(fullUrl);
        currentAudioId = audioUrl;
        currentAudio.preload = 'auto'; // Forzar precarga de audio para móviles
        const volPercent = parseInt(localStorage.getItem('radarVolumePercent') || '85', 10);
        currentAudio.volume = Math.max(0.05, Math.min(1.0, volPercent / 100.0));

        if (btn) btn.innerHTML = '⏳ Cargando...';

        // Intentar reproducir directamente (más rápido en navegadores modernos)
        currentAudio.play()
            .then(() => {
                if (currentAudioId === audioUrl && btn) {
                    btn.innerHTML = '⏸️ Pausar Audio';
                    btn.classList.add('playing');
                }
            })
            .catch(e => {
                console.warn('Play directo falló, esperando evento canplay:', e);
                if (e && e.name === 'NotAllowedError' && typeof window.showAudioUnlockBanner === 'function') {
                    window.showAudioUnlockBanner();
                }
            });

        currentAudio.addEventListener('canplay', () => {
            if (currentAudioId === audioUrl && currentAudio.paused) {
                currentAudio.play()
                    .then(() => {
                        if (btn) {
                            btn.innerHTML = '⏸️ Pausar Audio';
                            btn.classList.add('playing');
                        }
                    })
                    .catch(err => {
                        console.error('Audio play error in canplay:', err);
                    });
            }
        });

        currentAudio.addEventListener('ended', () => {
            if (btn) {
                btn.innerHTML = '▶️ Escuchar Audio';
                btn.classList.remove('playing');
            }
            currentAudio = null;
            currentAudioId = null;
        });

        currentAudio.addEventListener('error', (e) => {
            console.error('Audio load error:', e);
            if (btn) {
                btn.innerHTML = '❌ Error';
                btn.classList.remove('playing');
                setTimeout(() => {
                    btn.innerHTML = '▶️ Escuchar Audio';
                }, 2000);
            }
            currentAudio = null;
            currentAudioId = null;
        });
    }

    // ============ FEEDBACK LOGIC ============

    async function confirmAlert(alertId) {
        const fleetId = Auth.getFleetId();
        if (!fleetId) return;

        try {
            const ref = firebaseDB.ref(`fleets/${fleetId}/traffic_alerts/${alertId}`);
            await ref.transaction(current => {
                if (current) {
                    current.confirmations = (current.confirmations || 0) + 1;
                    // Extender vida 15 min si hay confirmación
                    current.expiresAt = Math.max(current.expiresAt, Date.now() + (15 * 60 * 1000));
                }
                return current;
            });
            if (typeof Components !== 'undefined') Components.showToast('¡Gracias por confirmar!', 'success');
        } catch(e) { console.error('Error confirming alert:', e); }
    }

    async function dismissAlert(alertId) {
        const fleetId = Auth.getFleetId();
        if (!fleetId) return;

        try {
            const ref = firebaseDB.ref(`fleets/${fleetId}/traffic_alerts/${alertId}`);
            await ref.update({ status: 'dismissed' });
            if (typeof Components !== 'undefined') Components.showToast('Alerta marcada como inactiva', 'info');
        } catch(e) { console.error('Error dismissing alert:', e); }
    }

    // ============ UI HELPERS ============

    function _setStatus(type, text) {
        const el = document.getElementById('radarStatus');
        if (!el) return;
        const dotClass = type === 'connected' ? 'radar-status-dot--live' :
                         type === 'error' ? 'radar-status-dot--error' : '';
        el.innerHTML = `<span class="radar-status-dot ${dotClass}"></span> ${text}`;
    }

    // ============ ALARM & WARNING HACKS ============

    function speakRadarAlert(text) {
        if (!text) return;
        try {
            let fullText = text;
            let firstName = '';
            try {
                if (typeof UserOnboarding !== 'undefined' && typeof UserOnboarding.getUserFirstName === 'function') {
                    firstName = UserOnboarding.getUserFirstName();
                }
            } catch (e) {}

            if (firstName && !fullText.toLowerCase().includes(firstName.toLowerCase())) {
                fullText = `${firstName}, ${fullText}`;
            }

            if (typeof AndroidServices !== 'undefined' && typeof AndroidServices.speak === 'function') {
                AndroidServices.speak(fullText);
            } else if (window.NativeServiceBridge && typeof window.NativeServiceBridge.speak === 'function') {
                try { window.NativeServiceBridge.speak(fullText); } catch(e) {}
            } else if (typeof AndroidServices !== 'undefined' && typeof AndroidServices.speakWithAntiCutoff === 'function') {
                AndroidServices.speakWithAntiCutoff(fullText);
            } else if (window.speechSynthesis) {
                if (window.speechSynthesis.paused) window.speechSynthesis.resume();
                window.speechSynthesis.cancel();
                const utter = new SpeechSynthesisUtterance(fullText);
                utter.lang = 'es-AR';
                utter.rate = 1.0;
                window.speechSynthesis.speak(utter);
            }
        } catch (e) {
            console.warn('Radar TTS failed:', e);
        }
    }

    function playWarningBeep() {
        try {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            if (!AudioContext) return;
            const ctx = new AudioContext();
            
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(880, ctx.currentTime); 
            osc.frequency.setValueAtTime(660, ctx.currentTime + 0.15); 
            
            gain.gain.setValueAtTime(0.15, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
            
            osc.connect(gain);
            gain.connect(ctx.destination);
            
            osc.start();
            osc.stop(ctx.currentTime + 0.4);
        } catch (e) {
            console.warn('Warning beep failed:', e);
        }
    }

    function showRadarWarning(message, type = 'danger') {
        const container = document.getElementById('radarWarningContainer');
        if (!container) return;

        const toast = document.createElement('div');
        toast.className = `radar-warning-toast ${type}`;
        toast.style.cssText = `
            background: rgba(0, 0, 0, 0.22);
            backdrop-filter: blur(4px);
            -webkit-backdrop-filter: blur(4px);
            color: #ffffff;
            border: 1.5px solid ${type === 'danger' ? 'rgba(239, 68, 68, 0.75)' : 'rgba(249, 115, 22, 0.75)'};
            border-radius: 999px;
            padding: 6px 12px;
            font-family: Inter, -apple-system, sans-serif;
            font-size: 0.82rem;
            font-weight: 700;
            text-shadow: 0 1px 3px rgba(0,0,0,0.95);
            box-shadow: 0 4px 12px rgba(0,0,0,0.22);
            display: inline-flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            pointer-events: auto;
            margin: 0 auto 6px;
            max-width: calc(100vw - 24px);
            animation: slideDown 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        `;

        toast.innerHTML = `
            <div style="display:flex; align-items:center; gap:6px; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                <span>${type === 'danger' ? '🚨' : '⚠️'}</span>
                <span style="overflow:hidden; text-overflow:ellipsis;">${message}</span>
            </div>
            <button onclick="this.parentElement.remove()" style="background:rgba(0,0,0,0.28); border:1px solid rgba(255,255,255,0.3); border-radius:50%; width:22px; height:22px; color:white; font-size:0.78rem; cursor:pointer; padding:0; display:flex; align-items:center; justify-content:center; flex-shrink:0;">✕</button>
        `;

        container.appendChild(toast);

        setTimeout(() => {
            if (toast.parentElement) {
                toast.style.animation = 'slideUp 0.3s forwards';
                setTimeout(() => toast.remove(), 300);
            }
        }, 8000);
    }

    function _updateActiveCount(count) {
        const el = document.getElementById('radarActiveCount');
        if (el) el.textContent = count;
    }

    // ============ TOGGLE MAP STYLE ============

    function toggleMapStyle() {
        if (!_map) return;
        
        _mapStyle = _mapStyle === 'dark' ? 'light' : 'dark';
        localStorage.setItem('radarMapStyle', _mapStyle);
        
        const activeStyle = _mapStyle === 'light' ? GOOGLE_MAP_LIGHT_STYLE : GOOGLE_MAP_DARK_STYLE;
        
        // Cambiar estilos suavemente sin recrear el mapa
        _map.setOptions({ styles: activeStyle });
        
        // Cambiar look del botón flotante
        const btn = document.getElementById('radarMapStyleBtn');
        if (btn) {
            btn.style.background = _mapStyle === 'light' ? '#333' : '#fff';
            btn.style.borderColor = _mapStyle === 'light' ? '#111' : 'rgba(0,0,0,0.2)';
            btn.style.boxShadow = _mapStyle === 'light' ? '0 3px 8px rgba(0,0,0,0.6)' : '0 3px 8px rgba(0,0,0,0.4)';
        }
    }

    // ============ CÁMARAS Y FOTOMULTAS OFICIALES ============

    // 2. Mapa de estado global persistente fuera de las funciones de escucha
    const radarTrackingState = (typeof window !== 'undefined' && window.radarTrackingState && typeof window.radarTrackingState === 'object')
        ? window.radarTrackingState
        : {};
    if (typeof window !== 'undefined') {
        window.radarTrackingState = radarTrackingState;
    }

    /**
     * Calcula distancia geodésica en metros (Fórmula de Haversine)
     */
    function calculateDistanceFromCurrentLocation(lat1, lon1, lat2, lon2) {
        const R = 6371e3;
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                  Math.sin(dLon / 2) * Math.sin(dLon / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
    }

    function playAudioAlert(message) {
        speakRadarAlert(message);
    }

    const _fallbackPassedCooldown = {};

    function _playSoftSafeSpeedBeepsFallback() {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            const ctx = window._sharedAudioContext || (window._sharedAudioContext = new AudioCtx());
            if (ctx.state === 'suspended') ctx.resume().catch(() => {});
            const now = ctx.currentTime;
            [0, 0.125].forEach((delay, idx) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(idx === 0 ? 784 : 1046.5, now + delay);
                gain.gain.setValueAtTime(0.08, now + delay);
                gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.065);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now + delay);
                osc.stop(now + delay + 0.075);
            });
        } catch (_) {}
    }

    /**
     * Evalúa la posición actual del GPS frente a los radares activos.
     * Garantiza paridad estricta entre el mapa RadarModule, CopilotModule y el servicio nativo Android.
     */
    function processRadarProximityAndSpeed(position, activeRadars) {
        if (!position || !position.coords) return;

        // Delegar al motor unificado de CopilotModule para evitar alertas duplicadas y sincronizar el HUD compacto
        if (typeof CopilotModule !== 'undefined' && typeof CopilotModule.processRadarProximityAndSpeed === 'function') {
            CopilotModule.processRadarProximityAndSpeed(position, activeRadars);
            return;
        }

        const coords = position.coords;
        const speedKmh = Math.max(0, (coords.speed || 0) * 3.6);
        const now = Date.now();

        const radars = activeRadars || [];
        if (!radars.length) return;

        const headingDeg = (typeof coords.heading === 'number' && !isNaN(coords.heading) && coords.heading >= 0)
            ? coords.heading
            : null;

        radars.forEach(camera => {
            if (!camera || !camera.id) return;
            const distanciaActual = calculateDistanceFromCurrentLocation(
                coords.latitude,
                coords.longitude,
                camera.lat,
                camera.lng
            );
            const speedLimit = Number(camera.speedLimit ?? camera.maxSpeed ?? camera.limit ?? 60);
            const detectionRadius = (speedLimit >= 80 || speedKmh > 75) ? 500 : 300;

            const cd = _fallbackPassedCooldown[camera.id];
            if (cd) {
                if ((now - cd.timestamp) >= 120000) {
                    delete _fallbackPassedCooldown[camera.id];
                } else {
                    return;
                }
            }

            let state = radarTrackingState[camera.id];
            if (state && (state.initialAlertFired || state.initialAlertDone)) {
                if (typeof state.distanciaAnterior !== 'number' || !isFinite(state.distanciaAnterior)) {
                    state.distanciaAnterior = distanciaActual;
                }

                let cameraBehind = false;
                if (headingDeg !== null && speedKmh >= 5) {
                    const toRad = Math.PI / 180;
                    const p1 = coords.latitude * toRad, p2 = camera.lat * toRad;
                    const dl = (camera.lng - coords.longitude) * toRad;
                    const y = Math.sin(dl) * Math.cos(p2);
                    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
                    const targetBearing = ((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360;
                    let ang = Math.abs(headingDeg - targetBearing) % 360;
                    if (ang > 180) ang = 360 - ang;
                    cameraBehind = ang > 90;
                }

                // Auto-cierre inmediato al cruzar o alejarse de la cámara
                if (cameraBehind || (state.distanciaAnterior < 40 && distanciaActual > state.distanciaAnterior + 1.5) || (distanciaActual > state.distanciaAnterior + 10)) {
                    _fallbackPassedCooldown[camera.id] = { closedDistance: distanciaActual, timestamp: now };
                    delete radarTrackingState[camera.id];
                    if (window.speechSynthesis) {
                        try { window.speechSynthesis.cancel(); } catch (_) {}
                    }
                    return;
                }

                if (distanciaActual < state.distanciaAnterior) {
                    state.distanciaAnterior = distanciaActual;
                }

                // Detenido (< 5 km/h): silenciar y no repetir alertas
                if (speedKmh < 5) {
                    if (state.isOverspeedActive) state.isOverspeedActive = false;
                    if (window.speechSynthesis) {
                        try { window.speechSynthesis.cancel(); } catch (_) {}
                    }
                    return;
                }

                if (speedKmh <= speedLimit) {
                    if (state.isOverspeedActive) {
                        state.isOverspeedActive = false;
                        if (window.speechSynthesis) {
                            try { window.speechSynthesis.cancel(); } catch (_) {}
                        }
                    }
                    if (!state.safeSpeedBeepsPlayed && (state.wasOverspeeding || (now - (state.initialAlertTime || 0) >= 3200 && speedKmh >= 5))) {
                        state.safeSpeedBeepsPlayed = true;
                        _playSoftSafeSpeedBeepsFallback();
                    }
                } else {
                    state.isOverspeedActive = true;
                    state.wasOverspeeding = true;
                    state.safeSpeedBeepsPlayed = false;
                    if (now - (state.lastOverspeedAlertTime || 0) >= 10000) {
                        playAudioAlert(`Reduce la velocidad. Máxima permitida: ${speedLimit} km/h.`);
                        state.lastOverspeedAlertTime = now;
                    }
                }
                return;
            }

            if (speedKmh < 5) return;

            if (distanciaActual <= detectionRadius) {
                radarTrackingState[camera.id] = {
                    initialAlertFired: true,
                    initialAlertDone: true,
                    initialAlertTime: now,
                    distanciaAnterior: distanciaActual,
                    dismissedByUser: false,
                    safeSpeedBeepsPlayed: false,
                    isOverspeedActive: speedKmh > speedLimit,
                    wasOverspeeding: speedKmh > speedLimit,
                    lastOverspeedAlertTime: speedKmh > speedLimit ? now : 0
                };
                playAudioAlert(`Atención, fotomulta a ${Math.round(distanciaActual)} metros, máxima ${speedLimit}.`);
            }
        });
    }

    function _renderCameraMarkers() {
        _clearCameraMarkers();
        if (!_showCameras || !_map || typeof CopilotModule === 'undefined') return;

        const radars = CopilotModule.getAllRadars ? CopilotModule.getAllRadars() : [];
        const countEl = document.getElementById('radarCameraCount');
        if (countEl && radars) {
            const cuestionadosCount = radars.filter(r => r.tipoHomologacion === 'COMUNAL_CUESTIONADO').length;
            const oficialesCount = radars.length - cuestionadosCount;
            countEl.textContent = cuestionadosCount > 0
                ? `${oficialesCount} oficiales · ${cuestionadosCount} comunales`
                : `${oficialesCount} oficiales`;
        }
        if (!radars || !radars.length) return;

        const MarkerClass = _getHTMLMapMarkerClass();
        if (!MarkerClass) return;

        radars.forEach(radar => {
            const isCuestionado = radar.tipoHomologacion === 'COMUNAL_CUESTIONADO';
            const maxSpeed = Number(radar.maxSpeed ?? radar.limit ?? 60);
            const isThreeDigits = (maxSpeed >= 100);
            const fontSize = isThreeDigits ? '7px' : '8px';
            const letterSpacing = isThreeDigits ? '-0.5px' : '-0.2px';

            const bgCircle = isCuestionado ? '#fef3c7' : '#ffffff';
            const borderCircle = isCuestionado ? '2.2px dashed #d97706' : '2.2px solid #dc2626';
            const ringShadow = isCuestionado
                ? '0 0 0 1.5px rgba(245, 158, 11, 0.9), 0 1px 4px rgba(0,0,0,0.5)'
                : '0 1px 4px rgba(0,0,0,0.5)';
            const textColor = isCuestionado ? '#78350f' : '#0f172a';
            const titleStatus = isCuestionado ? ' [Comunal Cuestionado / Sin aval ANSV]' : ' [Homologado Oficial]';

            // Disco circular simétrico 20x20px (anchor geométrico exacto 10, 10 = width/2, height/2)
            const pinHtml = `
                <div class="radar-cam-pin" title="${radar.name} — Máx ${maxSpeed} km/h${titleStatus}" style="width:20px;height:20px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;pointer-events:auto;cursor:pointer;transform-origin:center center;transition:transform 0.15s ease;" onmouseenter="this.style.transform='scale(1.35)'" onmouseleave="this.style.transform='scale(1)'">
                    <div style="background:${bgCircle};border:${borderCircle};border-radius:50%;width:20px;height:20px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;box-shadow:${ringShadow};">
                        <span style="font-size:${fontSize};font-weight:900;color:${textColor};line-height:1;letter-spacing:${letterSpacing};">${maxSpeed}</span>
                    </div>
                </div>
            `;

            const badgeBg = isCuestionado ? '#d97706' : '#dc2626';
            const badgeLabel = isCuestionado ? '⚠️ COMUNAL CUESTIONADO' : '📷 FOTOMULTA OFICIAL';
            const limitColor = isCuestionado ? '#b45309' : '#dc2626';
            const homologacionPill = isCuestionado
                ? `<div style="margin-top:5px;padding:3px 6px;border-radius:6px;background:#fffbeb;border:1px solid #f59e0b;font-size:10px;font-weight:700;color:#92400e;line-height:1.25;">⚠️ Cinemómetro comunal en ruta nacional sin aval ANSV / Vialidad Nacional o en litigio</div>`
                : `<div style="margin-top:5px;padding:3px 6px;border-radius:6px;background:#f0fdf4;border:1px solid #86efac;font-size:10px;font-weight:700;color:#166534;line-height:1.25;">✅ Homologado INTI / ANSV / APSV</div>`;

            const popupHtml = `
                <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e293b;padding:8px 10px;max-width:255px;">
                    <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;flex-wrap:wrap;">
                        <span style="background:${badgeBg};color:#fff;font-size:9px;font-weight:800;padding:2px 6px;border-radius:10px;">${badgeLabel}</span>
                        <span style="font-size:11px;font-weight:800;color:${limitColor};">MÁX ${maxSpeed} km/h</span>
                    </div>
                    <div style="font-size:13px;font-weight:800;line-height:1.2;color:#0f172a;margin-bottom:4px;">${radar.name}</div>
                    <div style="font-size:11px;color:#64748b;line-height:1.3;">${radar.desc || 'Control electrónico de velocidad'}</div>
                    ${homologacionPill}
                </div>
            `;

            const marker = new MarkerClass(
                new google.maps.LatLng(radar.lat, radar.lng),
                pinHtml,
                popupHtml,
                20,
                20
            );
            marker.setMap(_map);
            _cameraMarkers.push(marker);
        });
    }

    function _clearCameraMarkers() {
        if (_cameraMarkers && _cameraMarkers.length) {
            _cameraMarkers.forEach(m => {
                if (m && m.setMap) m.setMap(null);
            });
            _cameraMarkers = [];
        }
    }

    function toggleCameras() {
        _showCameras = !_showCameras;
        localStorage.setItem('radarShowCameras', _showCameras ? 'on' : 'off');
        const btn = document.getElementById('radarCamerasBtn');
        if (btn) {
            btn.style.background = _showCameras ? 'rgba(239, 68, 68, 0.28)' : 'rgba(255,255,255,0.1)';
            btn.style.borderColor = _showCameras ? '#ef4444' : 'rgba(255,255,255,0.2)';
        }
        if (_showCameras) {
            _renderCameraMarkers();
        } else {
            _clearCameraMarkers();
        }
    }

    function testAlerts() {
        if (typeof window.unlockGlobalAudio === 'function') window.unlockGlobalAudio();
        if (typeof CopilotModule !== 'undefined' && typeof CopilotModule.testAlert === 'function') {
            // Probar alternando entre fotomulta y alerta de tránsito
            const lastType = RadarModule._lastTestType === 'transito' ? 'fotomulta' : 'transito';
            RadarModule._lastTestType = lastType;
            CopilotModule.testAlert(lastType);
        } else if (typeof Components !== 'undefined' && Components.showToast) {
            Components.showToast('CopilotModule no disponible', 'warning');
        }
    }

    function zoomIn() {
        if (_map) {
            _map.setZoom((_map.getZoom() || 13) + 1);
        }
    }

    function zoomOut() {
        if (_map) {
            _map.setZoom((_map.getZoom() || 13) - 1);
        }
    }

    // ============ PUBLIC API ============

    return {
        renderDashboardButton, open, close, confirmAlert, dismissAlert, toggleVoice, toggleMapStyle, toggleCameras, playAudio, testAlerts, zoomIn, zoomOut, loadTrafficAlerts: _loadTrafficAlerts,
        processRadarProximityAndSpeed, radarTrackingState, calculateDistanceFromCurrentLocation,
        _debug: {
            processPositionsSnapshot: _processPositionsSnapshot,
            getMarkers: () => _markers,
            getMarkerMeta: () => _markerMetaMap,
            setTestMap: (m) => { _map = m; _isOpen = !!m; }
        }
    };
})();
