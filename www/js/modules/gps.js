const GPSModule = (() => {
    // --- Renderizar panel GPS ---
    async function render() {
        const role = Auth.getRole();
        
        // Si es Dueño, mostrar configuración técnica
        if (role === 'owner') {
            return _renderOwnerSettings();
        }

        // Si es Conductor (o cualquier otro), mostrar el MAPA EN VIVO
        return _renderDriverMap();
    }

    // =============================================
    // VISTA PARA DUEÑOS: Configuración Técnica
    // =============================================
    async function _renderOwnerSettings() {
        const gpsToken = await DB.getSetting('gps_webhook_token') || '';
        const whatsappPhone = await DB.getSetting('whatsapp_phone') || '';
        const whatsappApiKey = await DB.getSetting('whatsapp_apikey') || '';
        const events = await DB.getAll('gpsEvents');
        const recentEvents = events
            .sort((a, b) => new Date(b.timestamp || b.createdAt) - new Date(a.timestamp || a.createdAt))
            .slice(0, 30);

        // v125: Leaflet dependencies replaced by Google Maps global SDK

        // Inicializar mapa y panel de Seguimiento Especial después del render
        setTimeout(() => {
            _initMap();
            loadSpecialMonitoringPanel();
        }, 300);

        return `
            <div class="gps-admin-panel" style="animation: fadeIn 0.5s ease-out;">
                <h2 style="font-size:var(--font-size-2xl); font-weight:700; margin-bottom:var(--space-6); display:flex; align-items:center; gap:10px;">
                    <span style="background:var(--accent-gradient); -webkit-background-clip:text; -webkit-text-fill-color:transparent;">📡 GPS & Alertas de Tránsito</span>
                </h2>

                <!-- ===== MAPA DE ALERTAS EN VIVO ===== -->
                <div class="map-container-wrapper" style="height: 400px; display: flex; flex-direction: column; gap: 10px; margin-bottom: 20px;">
                    <div class="map-header" style="display: flex; justify-content: space-between; align-items: center; background: var(--bg-secondary); padding: 12px 18px; border-radius: 16px; border: 1px solid var(--border-color); box-shadow: var(--shadow-md);">
                        <div>
                            <h3 style="margin:0; font-size: 1.1rem; color: var(--text-primary);">📍 Mapa de Tránsito en Vivo</h3>
                            <p style="margin:0; font-size: 0.8rem; color: var(--text-tertiary);">Sincronizado con Bot WhatsApp</p>
                        </div>
                        <div id="gps-status-badge" class="badge badge-warning">🛰️ Cargando mapa...</div>
                    </div>

                    <div id="live-map" style="flex: 1; border-radius: 20px; border: 1px solid var(--border-color); box-shadow: var(--shadow-lg); overflow: hidden; position: relative; z-index: 1;">
                        <div style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: var(--bg-tertiary); z-index: 1000;" id="map-loader">
                            <div class="loader-spinner"></div>
                        </div>
                    </div>

                    <div id="alerts-summary" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                        <div class="stat-card" style="padding: 10px 15px; background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.2);">
                            <div style="font-size: 0.7rem; text-transform: uppercase; color: #ef4444; font-weight: 700;">Operativos</div>
                            <div id="police-count" style="font-size: 1.5rem; font-weight: 800; color: #ef4444;">0</div>
                        </div>
                        <div class="stat-card" style="padding: 10px 15px; background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.2);">
                            <div style="font-size: 0.7rem; text-transform: uppercase; color: #f59e0b; font-weight: 700;">Alertas Tráfico</div>
                            <div id="traffic-count" style="font-size: 1.5rem; font-weight: 800; color: #f59e0b;">0</div>
                        </div>
                    </div>
                </div>

                <!-- ===== SEGUIMIENTO ESPECIAL Y AVISOS DE FOTOMULTAS (WHATSAPP) ===== -->
                <div class="settings-section" id="specialMonitoringSection" style="border: 1.5px solid rgba(245, 158, 11, 0.45); background: rgba(15, 23, 42, 0.75); margin-bottom: 20px;">
                    <div class="settings-section-title" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; color:#fbbf24;">
                        <span>🎯 Seguimiento Especial de Choferes y Fotomultas (WhatsApp)</span>
                        <button class="btn btn-secondary" style="padding:6px 12px; font-size:12px;" onclick="GPSModule.loadSpecialMonitoringPanel()">🔄 Actualizar</button>
                    </div>
                    <div id="specialMonitoringContainer" style="padding: 10px 4px; font-size: 13px; color: var(--text-secondary);">
                        ⏳ Cargando configuración de fotomultas y seguimiento especial...
                    </div>
                </div>

                <!-- ===== CONFIGURACIÓN TÉCNICA ===== -->
                <div class="settings-section">
                    <div class="settings-section-title">🔑 Webhook GPS (Traccar/Protocolos)</div>
                    <div class="settings-item">
                        <div style="flex:1;">
                            <div class="settings-item-label">Token de Seguridad</div>
                            <div class="settings-item-desc">X-GPS-Token header</div>
                        </div>
                        <div style="display:flex; gap:10px;">
                            <input type="text" id="gpsTokenInput" class="form-input" value="${gpsToken}" style="width:150px;">
                            <button class="btn btn-primary" onclick="GPSModule.saveToken()">💾</button>
                        </div>
                    </div>
                </div>

                <div class="settings-section">
                    <div class="settings-section-title">🧪 Simulador de Alertas</div>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:15px; margin-bottom:15px;">
                        <input type="text" id="simPlate" class="form-input" placeholder="Patente">
                        <select id="simZone" class="form-select">
                            <option value="ZONA_OPERACION">ZONA_OPERACION</option>
                            <option value="TALLER">TALLER</option>
                        </select>
                    </div>
                    <button class="btn btn-warning btn-block" onclick="GPSModule.simulateGPS()">Probar Alerta GPS</button>
                </div>

                <div class="dashboard-section">
                    <div class="dashboard-section-title">📋 Últimos Eventos</div>
                    ${renderEventsTable(recentEvents)}
                </div>
            </div>
        `;
    }

    // =============================================
    // VISTA PARA CONDUCTORES: Mapa en Vivo y Alertas
    // =============================================
    function _renderDriverMap() {
        // v125: Leaflet dependencies replaced by Google Maps global SDK

        // Cargar Leaflet JS e inicializar
        setTimeout(() => _initMap(), 300);

        return `
            <div class="map-container-wrapper" style="height: calc(100vh - 180px); display: flex; flex-direction: column; gap: 15px; animation: fadeIn 0.5s ease-out;">
                <div class="map-header" style="display: flex; justify-content: space-between; align-items: center; background: var(--bg-secondary); padding: 12px 18px; border-radius: 16px; border: 1px solid var(--border-color); box-shadow: var(--shadow-md);">
                    <div>
                        <h3 style="margin:0; font-size: 1.1rem; color: var(--text-primary);">📍 Mapa de Tránsito en Vivo</h3>
                        <p style="margin:0; font-size: 0.8rem; color: var(--text-tertiary);">Sincronizado con Bot WhatsApp</p>
                    </div>
                    <div id="gps-status-badge" class="badge badge-warning">🛰️ Localizando...</div>
                </div>

                <div id="live-map" style="flex: 1; border-radius: 20px; border: 1px solid var(--border-color); box-shadow: var(--shadow-lg); overflow: hidden; position: relative; z-index: 1;">
                    <div style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: var(--bg-tertiary); z-index: 1000;" id="map-loader">
                        <div class="loader-spinner"></div>
                    </div>
                    <!-- Botón flotante para cambiar entre Modo Chofer y Modo Admin (cuando tiene rol dual) -->
                    ${typeof Components !== 'undefined' && typeof Components.renderViewSwitchButton === 'function' ? Components.renderViewSwitchButton('gps-floating-view-switch') : ''}
                    <!-- Botón flotante para alternar estilo de mapa -->
                    <button id="gpsMapStyleBtn" onclick="GPSModule.toggleMapStyle()" title="Cambiar Vista del Mapa" 
                        style="position:absolute; bottom: 20px; right: 12px; z-index: 1000; background: white; color: #333; border: 2px solid rgba(0,0,0,0.2); border-radius: 8px; width: 42px; height: 42px; font-size: 22px; display: flex; align-items: center; justify-content: center; cursor: pointer; box-shadow: 0 3px 8px rgba(0,0,0,0.4); font-weight: bold;">
                        🗺️
                    </button>
                </div>

                <div id="alerts-summary" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                    <div class="stat-card" style="padding: 10px 15px; background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.2);">
                        <div style="font-size: 0.7rem; text-transform: uppercase; color: #ef4444; font-weight: 700;">Operativos</div>
                        <div id="police-count" style="font-size: 1.5rem; font-weight: 800; color: #ef4444;">0</div>
                    </div>
                    <div class="stat-card" style="padding: 10px 15px; background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.2);">
                        <div style="font-size: 0.7rem; text-transform: uppercase; color: #f59e0b; font-weight: 700;">Alertas Tráfico</div>
                        <div id="traffic-count" style="font-size: 1.5rem; font-weight: 800; color: #f59e0b;">0</div>
                    </div>
                </div>
            </div>
        `;
    }

    let map = null;
    let _mapStyle = localStorage.getItem('gpsMapStyle') || 'dark';
    let markers = {};
    let userMarker = null;
    let _specialMonitoringMap = {};
    let _specialMonitoringRef = null;
    let _smFleetDriversCache = [];

    function _getSmApiOrigin() {
        try {
            if (typeof window !== 'undefined' && window.location) {
                if (window.location.protocol === 'file:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
                    return 'https://fleetadmin-web-nueva.onrender.com';
                }
                return window.location.origin;
            }
        } catch (_) {}
        return 'https://fleetadmin-web-nueva.onrender.com';
    }

    function _isDriverUnderSpecialMonitoring(canonicalKey, driverName) {
        const cleanId = String(canonicalKey || '').trim();
        const normName = String(driverName || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
        for (const [k, cfg] of Object.entries(_specialMonitoringMap || {})) {
            if (!cfg || cfg.enabled !== true) continue;
            if (cleanId && (k === cleanId || cfg.driverId === cleanId || (Array.isArray(cfg.altIds) && cfg.altIds.includes(cleanId)))) {
                return cfg;
            }
            const cfgNorm = String(cfg.driverName || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
            if (normName && cfgNorm && (normName === cfgNorm || normName.includes(cfgNorm) || cfgNorm.includes(normName))) {
                return cfg;
            }
        }
        return null;
    }
    let _ownPositionRef = null;
    let _hasReceivedFirebasePosition = false;
    let _fleetDriversRef = null;
    let _fleetUsersRef = null;
    let _fleetShiftsRef = null;
    let _fleetDriverMarkers = {};
    let _fleetDriverInfo = {};
    let _gpsGlobalAlertsRef = null;
    let _gpsFleetAlertsRef = null;
    let _gpsGlobalAlertsCache = {};
    let _gpsFleetAlertsCache = {};
    let _activeShiftDrivers = new Set();
    let _activeShiftIds = new Set();
    let _hasActiveShiftsLoaded = false;
    let _lastPositionsSnapshot = null;
    let _cameraMarkers = [];
    let _watchId = null;
    let _cleanMapInterval = null;
    let _fleetDriverMeta = {};
    let _fleetCanonicalMap = {}; // alias (id/globalId/uniqueName) -> canonicalKey
    let _isZooming = false;
    let _zoomResetTimer = null;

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
    function _getHTMLMapMarkerClass() {
        if (_HTMLMapMarkerClass) return _HTMLMapMarkerClass;
        
        _HTMLMapMarkerClass = class extends google.maps.OverlayView {
            constructor(latlng, html, popupHtml, width = 30, height = 30) {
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
            }
            _applyLabelTransformToDom() {
                if (!this.div) return;
                const lbl = this.div.querySelector('.gps-fleet-label');
                if (lbl) {
                    lbl.style.transform = `translate(calc(-50% + ${this.labelDx}px), ${this.labelDy}px)`;
                    if (this.labelDx !== 0 || this.labelDy !== 0) {
                        lbl.style.boxShadow = '0 6px 14px rgba(0,0,0,0.78)';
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
                this.div.style.transition = 'none';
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
                this.draw();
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
                    if (posOffsetChanged) this.draw();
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

    async function _initMap() {
        // Guard: verificar que el contenedor del mapa exista en el DOM
        if (!document.getElementById('live-map')) {
            console.warn('[GPS] #live-map no encontrado en el DOM, reintentando en 200ms...');
            setTimeout(() => _initMap(), 200);
            return;
        }
        // Limpiar estado previo (watchers, intervals, listeners y marcadores huérfanos)
        cleanup();

        const loader = document.getElementById('map-loader');
        
        // Rosario por defecto
        const defaultLat = -32.9468;
        const defaultLng = -60.6393;

        const activeStyle = _mapStyle === 'light' ? GOOGLE_MAP_LIGHT_STYLE : GOOGLE_MAP_DARK_STYLE;
        
        map = new google.maps.Map(document.getElementById('live-map'), {
            center: { lat: defaultLat, lng: defaultLng },
            zoom: 13,
            styles: activeStyle,
            zoomControl: true,
            zoomControlOptions: {
                position: google.maps.ControlPosition.RIGHT_TOP
            },
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: false
        });

        map.addListener('zoom_changed', () => {
            _isZooming = true;
            if (_zoomResetTimer) clearTimeout(_zoomResetTimer);
            _zoomResetTimer = setTimeout(() => {
                _isZooming = false;
                _applyFleetCollisionOffsets();
            }, 180);
        });

        if (loader) loader.style.display = 'none';

        // Supresión continua de marcas de agua y modales de Google Maps
        const _cleanMap = () => {
            document.querySelectorAll('.gm-style-pbc, [class*="gm-style-pbc"]').forEach(el => {
                el.style.setProperty('display', 'none', 'important');
                el.style.setProperty('opacity', '0', 'important');
                el.style.setProperty('pointer-events', 'none', 'important');
            });
            document.querySelectorAll('.gm-err-container, .gm-err-content, [class*="gm-err"]').forEach(el => {
                el.style.setProperty('display', 'none', 'important');
            });
            const candidates = document.querySelectorAll('#live-map div, #live-map dialog');
            candidates.forEach(node => {
                const txt = node.textContent || node.innerText || '';
                if (txt.includes('Esta página no puede cargar Google Maps') ||
                    txt.includes("This page can't load Google Maps") ||
                    txt.includes('¿Eres el propietario de este sitio web?')) {
                    const btn = node.querySelector('button');
                    if (btn) try { btn.click(); } catch(e) {}
                    node.style.setProperty('display', 'none', 'important');
                }
            });
        };
        _cleanMap();
        if (_cleanMapInterval) clearInterval(_cleanMapInterval);
        _cleanMapInterval = setInterval(_cleanMap, 500);

        // 1. Localizar al usuario
        _trackUserLocation();

        // 1b. Escuchar mi propia posición corregida de Firebase (para paridad chofer)
        if (typeof Auth !== 'undefined' && !Auth.isOwner()) {
            _listenToOwnPosition();
        }

        // 2. Escuchar a los compañeros choferes de la misma flota en vivo
        _listenToFleetDrivers();

        // 3. Escuchar alertas de Firebase
        _listenToFirebaseAlerts();

        // 4. Renderizar cámaras y radares fijos sobre la traza real
        _renderCameraMarkers();
    }

    function _clearCameraMarkers() {
        if (_cameraMarkers && _cameraMarkers.length) {
            _cameraMarkers.forEach(m => {
                try { if (m && m.setMap) m.setMap(null); } catch (e) {}
            });
            _cameraMarkers = [];
        }
    }

    function _renderCameraMarkers() {
        _clearCameraMarkers();
        if (!map || typeof CopilotModule === 'undefined' || !CopilotModule.getAllRadars) return;

        const radars = CopilotModule.getAllRadars() || [];
        if (!radars.length) return;

        const MarkerClass = _getHTMLMapMarkerClass();
        if (!MarkerClass) return;

        radars.forEach(radar => {
            const isCuestionado = radar.tipoHomologacion === 'COMUNAL_CUESTIONADO';
            const isThreeDigits = (radar.limit >= 100);
            const fontSize = isThreeDigits ? '7px' : '8px';
            const letterSpacing = isThreeDigits ? '-0.5px' : '-0.2px';

            const bgCircle = isCuestionado ? '#fef3c7' : '#ffffff';
            const borderCircle = isCuestionado ? '2.2px dashed #d97706' : '2.2px solid #dc2626';
            const ringShadow = isCuestionado
                ? '0 0 0 1.5px rgba(245, 158, 11, 0.9), 0 1px 4px rgba(0,0,0,0.5)'
                : '0 1px 4px rgba(0,0,0,0.5)';
            const textColor = isCuestionado ? '#78350f' : '#0f172a';
            const titleStatus = isCuestionado ? ' [Comunal Cuestionado / Sin aval ANSV]' : ' [Homologado Oficial]';

            const pinHtml = `
                <div class="radar-cam-pin" title="${radar.name} — Máx ${radar.limit} km/h${titleStatus}" style="width:20px;height:20px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;pointer-events:auto;cursor:pointer;transform-origin:center center;transition:transform 0.15s ease;" onmouseenter="this.style.transform='scale(1.35)'" onmouseleave="this.style.transform='scale(1)'">
                    <div style="background:${bgCircle};border:${borderCircle};border-radius:50%;width:20px;height:20px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;box-shadow:${ringShadow};">
                        <span style="font-size:${fontSize};font-weight:900;color:${textColor};line-height:1;letter-spacing:${letterSpacing};">${radar.limit}</span>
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
                        <span style="font-size:11px;font-weight:800;color:${limitColor};">MÁX ${radar.limit} km/h</span>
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
            marker.setMap(map);
            _cameraMarkers.push(marker);
        });
    }

    function _trackUserLocation() {
        const badge = document.getElementById('gps-status-badge');
        
        if (!navigator.geolocation) {
            if (badge) badge.textContent = '❌ GPS no soportado';
            return;
        }

        if (_watchId !== null) {
            try { navigator.geolocation.clearWatch(_watchId); } catch (_) {}
            _watchId = null;
        }

        const options = { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 };

        _watchId = navigator.geolocation.watchPosition(
            (pos) => {
                const { latitude, longitude } = pos.coords;
                if (badge) {
                    badge.textContent = '🟢 GPS Activo';
                    badge.className = 'badge badge-success';
                }

                // Si ya recibimos coordenadas corregidas de Firebase, no pisamos con las crudas del GPS interno
                if (_hasReceivedFirebasePosition) return;

                const latlng = new google.maps.LatLng(latitude, longitude);

                if (!userMarker) {
                    const MarkerClass = _getHTMLMapMarkerClass();
                    
                    // v126: Icono de auto premium (Paridad con Radar)
                    const heading = pos.coords.heading || 0;
                    const hours = new Date().getHours();
                    const isNight = hours >= 19 || hours < 7;
                    const carColor = '#3b82f6'; // Azul por defecto para el "yo"

                    const html = `
                        <div style="transform: rotate(${heading}deg); transform-origin: center center; transition: transform 0.6s ease-out;">
                            <svg viewBox="0 0 60 110" width="22" height="40" style="display:block; filter: drop-shadow(0 4px 8px rgba(0,0,0,0.5));">
                                <defs>
                                    <linearGradient id="bodyGrad_user" x1="0%" y1="0%" x2="100%" y2="0%">
                                        <stop offset="0%" stop-color="#1e40af" />
                                        <stop offset="25%" stop-color="#3b82f6" />
                                        <stop offset="75%" stop-color="#3b82f6" />
                                        <stop offset="100%" stop-color="#1e40af" />
                                    </linearGradient>
                                    <radialGradient id="headlightBeam" cx="50%" cy="50%" r="50%">
                                        <stop offset="0%" stop-color="rgba(255,255,255,0.4)" />
                                        <stop offset="100%" stop-color="rgba(255,255,255,0)" />
                                    </radialGradient>
                                </defs>
                                
                                ${isNight ? `
                                    <path d="M 15 15 L -10 -40 L 30 -40 Z" fill="url(#headlightBeam)" filter="blur(5px)" />
                                    <path d="M 45 15 L 70 -40 L 30 -40 Z" fill="url(#headlightBeam)" filter="blur(5px)" />
                                ` : ''}

                                <path d="M 12 10 Q 30 -5 48 10 L 52 90 Q 30 115 8 90 Z" fill="rgba(0,0,0,0.3)" filter="blur(2px)" />
                                <path d="M 14 12 Q 30 -2 46 12 L 50 92 Q 30 110 10 92 Z" fill="url(#bodyGrad_user)" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>
                                <path d="M 18 30 Q 30 20 42 30 L 44 70 Q 30 80 16 70 Z" fill="#020617" stroke="rgba(255,255,255,0.1)" stroke-width="1"/>
                                
                                <!-- Luces -->
                                <path d="M 15 15 L 23 11 L 21 16 Z" fill="#fff" filter="drop-shadow(0 0 ${isNight ? '8px' : '3px'} #fff)" />
                                <path d="M 45 15 L 37 11 L 39 16 Z" fill="#fff" filter="drop-shadow(0 0 ${isNight ? '8px' : '3px'} #fff)" />
                                <path d="M 12 91 Q 30 96 48 91 L 46 89 Q 30 93 14 89 Z" fill="#ef4444" filter="drop-shadow(0 0 ${isNight ? '10px' : '4px'} #ef4444)" />
                            </svg>
                        </div>
                    `;

                    userMarker = new MarkerClass(latlng, html, null, 22, 40);
                    userMarker.setMap(map);
                    
                    map.panTo(latlng);
                } else {
                    const heading = pos.coords.heading || 0;
                    const hours = new Date().getHours();
                    const isNight = hours >= 19 || hours < 7;
                    
                    // Actualizar posición y rotación
                    userMarker.setPosition(latlng);
                    userMarker.setHtml(`
                        <div style="transform: rotate(${heading}deg); transform-origin: center center; transition: transform 0.6s ease-out;">
                            <svg viewBox="0 0 60 110" width="22" height="40" style="display:block; filter: drop-shadow(0 4px 8px rgba(0,0,0,0.5));">
                                <defs>
                                    <linearGradient id="bodyGrad_user" x1="0%" y1="0%" x2="100%" y2="0%">
                                        <stop offset="0%" stop-color="#1e40af" />
                                        <stop offset="25%" stop-color="#3b82f6" />
                                        <stop offset="75%" stop-color="#3b82f6" />
                                        <stop offset="100%" stop-color="#1e40af" />
                                    </linearGradient>
                                </defs>
                                ${isNight ? '<path d="M 15 15 L -10 -40 L 30 -40 Z" fill="rgba(255,255,255,0.2)" filter="blur(5px)" /><path d="M 45 15 L 70 -40 L 30 -40 Z" fill="rgba(255,255,255,0.2)" filter="blur(5px)" />' : ''}
                                <path d="M 14 12 Q 30 -2 46 12 L 50 92 Q 30 110 10 92 Z" fill="url(#bodyGrad_user)" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>
                                <path d="M 18 30 Q 30 20 42 30 L 44 70 Q 30 80 16 70 Z" fill="#020617" />
                                <path d="M 12 91 Q 30 96 48 91 L 46 89 Q 30 93 14 89 Z" fill="#ef4444" filter="drop-shadow(0 0 ${isNight ? '10px' : '4px'} #ef4444)" />
                            </svg>
                        </div>
                    `);
                }
            },
            (err) => {
                console.warn('GPS Error:', err);
                if (badge) {
                    badge.textContent = '⚠️ GPS Débil';
                    badge.className = 'badge badge-warning';
                }
            },
            options
        );
    }

    function _listenToOwnPosition() {
        const userId = typeof Auth !== 'undefined' ? (Auth.getUserId() || Auth.getUserName()) : null;
        if (!userId || typeof firebase === 'undefined') return;

        if (_ownPositionRef) {
            _ownPositionRef.off();
        }

        _ownPositionRef = firebase.database().ref(`driver_positions/${userId}`);
        _ownPositionRef.on('value', (snapshot) => {
            const data = snapshot.val();
            if (data && data.lat && data.lng) {
                _hasReceivedFirebasePosition = true;
                const latlng = new google.maps.LatLng(data.lat, data.lng);
                const heading = data.heading || 0;
                
                const hours = new Date().getHours();
                const isNight = hours >= 19 || hours < 7;

                if (!userMarker) {
                    const MarkerClass = _getHTMLMapMarkerClass();
                    const html = `
                        <div style="transform: rotate(${heading}deg); transform-origin: center center; transition: transform 0.6s ease-out;">
                            <svg viewBox="0 0 60 110" width="22" height="40" style="display:block; filter: drop-shadow(0 4px 8px rgba(0,0,0,0.5));">
                                <defs>
                                    <linearGradient id="bodyGrad_user" x1="0%" y1="0%" x2="100%" y2="0%">
                                        <stop offset="0%" stop-color="#1e40af" />
                                        <stop offset="25%" stop-color="#3b82f6" />
                                        <stop offset="75%" stop-color="#3b82f6" />
                                        <stop offset="100%" stop-color="#1e40af" />
                                    </linearGradient>
                                    <radialGradient id="headlightBeam" cx="50%" cy="50%" r="50%">
                                        <stop offset="0%" stop-color="rgba(255,255,255,0.4)" />
                                        <stop offset="100%" stop-color="rgba(255,255,255,0)" />
                                    </radialGradient>
                                </defs>
                                
                                ${isNight ? `
                                    <path d="M 15 15 L -10 -40 L 30 -40 Z" fill="url(#headlightBeam)" filter="blur(5px)" />
                                    <path d="M 45 15 L 70 -40 L 30 -40 Z" fill="url(#headlightBeam)" filter="blur(5px)" />
                                ` : ''}

                                <path d="M 12 10 Q 30 -5 48 10 L 52 90 Q 30 115 8 90 Z" fill="rgba(0,0,0,0.3)" filter="blur(2px)" />
                                <path d="M 14 12 Q 30 -2 46 12 L 50 92 Q 30 110 10 92 Z" fill="url(#bodyGrad_user)" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>
                                <path d="M 18 30 Q 30 20 42 30 L 44 70 Q 30 80 16 70 Z" fill="#020617" stroke="rgba(255,255,255,0.1)" stroke-width="1"/>
                                
                                <!-- Luces -->
                                <path d="M 15 15 L 23 11 L 21 16 Z" fill="#fff" filter="drop-shadow(0 0 ${isNight ? '8px' : '3px'} #fff)" />
                                <path d="M 45 15 L 37 11 L 39 16 Z" fill="#fff" filter="drop-shadow(0 0 ${isNight ? '8px' : '3px'} #fff)" />
                                <path d="M 12 91 Q 30 96 48 91 L 46 89 Q 30 93 14 89 Z" fill="#ef4444" filter="drop-shadow(0 0 ${isNight ? '10px' : '4px'} #ef4444)" />
                            </svg>
                        </div>
                    `;
                    userMarker = new MarkerClass(latlng, html, null, 22, 40);
                    userMarker.setMap(map);
                    map.panTo(latlng);
                } else {
                    userMarker.setPosition(latlng);
                    userMarker.setHtml(`
                        <div style="transform: rotate(${heading}deg); transform-origin: center center; transition: transform 0.6s ease-out;">
                            <svg viewBox="0 0 60 110" width="22" height="40" style="display:block; filter: drop-shadow(0 4px 8px rgba(0,0,0,0.5));">
                                <defs>
                                    <linearGradient id="bodyGrad_user" x1="0%" y1="0%" x2="100%" y2="0%">
                                        <stop offset="0%" stop-color="#1e40af" />
                                        <stop offset="25%" stop-color="#3b82f6" />
                                        <stop offset="75%" stop-color="#3b82f6" />
                                        <stop offset="100%" stop-color="#1e40af" />
                                    </linearGradient>
                                </defs>
                                ${isNight ? '<path d="M 15 15 L -10 -40 L 30 -40 Z" fill="rgba(255,255,255,0.2)" filter="blur(5px)" /><path d="M 45 15 L 70 -40 L 30 -40 Z" fill="rgba(255,255,255,0.2)" filter="blur(5px)" />' : ''}
                                <path d="M 14 12 Q 30 -2 46 12 L 50 92 Q 30 110 10 92 Z" fill="url(#bodyGrad_user)" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>
                                <path d="M 18 30 Q 30 20 42 30 L 44 70 Q 30 80 16 70 Z" fill="#020617" />
                                <path d="M 12 91 Q 30 96 48 91 L 46 89 Q 30 93 14 89 Z" fill="#ef4444" filter="drop-shadow(0 0 ${isNight ? '10px' : '4px'} #ef4444)" />
                            </svg>
                        </div>
                    `);
                    map.panTo(latlng);
                }
            }
        });
    }

    function _listenToFleetDrivers() {
        if (typeof firebase === 'undefined') return;
        const fleetId = typeof Auth !== 'undefined' ? Auth.getFleetId() : null;
        if (!fleetId) {
            console.warn('[GPS] fleetId no disponible para choferes de flota, reintentando en 1s...');
            setTimeout(_listenToFleetDrivers, 1000);
            return;
        }

        console.log(`[GPS] Cargando choferes de la flota: ${fleetId}`);
        if (_fleetUsersRef) _fleetUsersRef.off();
        _fleetUsersRef = firebase.database().ref(`fleets/${fleetId}/users`);
        _fleetUsersRef.on('value', (snap) => {
            const users = snap.val() || {};
            _fleetDriverInfo = {};
            _fleetCanonicalMap = {};
            const nameCounts = {};
            for (const uid in users) {
                const u = users[uid];
                if (!u || !u.name) continue;
                const nn = u.name.trim().toLowerCase();
                if (nn) nameCounts[nn] = (nameCounts[nn] || 0) + 1;
            }
            for (const uid in users) {
                const u = users[uid];
                const isEligible = (typeof Auth !== 'undefined' && typeof Auth.isUserDriverEligible === 'function')
                    ? Auth.isUserDriverEligible(u)
                    : (u && (u.role === 'driver' || u.role === 'conductor'));
                if (u && isEligible) {
                    const canon = String(u.globalId || u.id || uid);
                    _fleetDriverInfo[uid] = u;
                    _fleetCanonicalMap[String(uid)] = canon;
                    if (u.globalId) {
                        _fleetDriverInfo[u.globalId] = u;
                        _fleetCanonicalMap[String(u.globalId)] = canon;
                    }
                    if (u.id) {
                        _fleetDriverInfo[u.id] = u;
                        _fleetCanonicalMap[String(u.id)] = canon;
                    }
                    const normName = (u.name || '').trim().toLowerCase();
                    if (normName && nameCounts[normName] === 1) {
                        _fleetDriverInfo[normName] = u;
                        _fleetCanonicalMap[normName] = canon;
                    }
                }
            }
            if (_lastPositionsSnapshot) {
                _updateFleetDriverMarkers(_lastPositionsSnapshot, fleetId);
            }
        });

        if (_fleetShiftsRef) _fleetShiftsRef.off();
        _fleetShiftsRef = firebase.database().ref(`fleets/${fleetId}/shifts`).orderByChild('status').equalTo('active');
        _fleetShiftsRef.on('value', (snap) => {
            const val = snap.val() || {};
            const nextDrivers = new Set();
            const nextIds = new Set();
            const nowMs = Date.now();
            for (const [sid, s] of Object.entries(val)) {
                if (!s || typeof s !== 'object') continue;
                const stMs = s.startTime ? new Date(s.startTime).getTime() : 0;
                const updMs = s.updatedAt ? new Date(s.updatedAt).getTime() : stMs;
                const refMs = Math.max(stMs || 0, updMs || 0);
                if (refMs > 0 && (nowMs - refMs > 24 * 3600 * 1000)) continue; // Ignorar turnos abandonados >24h

                nextIds.add(sid);
                if (s.id) nextIds.add(String(s.id));
                if (s.driverId) {
                    const dStr = String(s.driverId);
                    nextDrivers.add(dStr);
                    const canon = _fleetCanonicalMap[dStr];
                    if (canon) nextDrivers.add(canon);
                    const info = _fleetDriverInfo[dStr];
                    if (info && info.id) nextDrivers.add(String(info.id));
                    if (info && info.globalId) nextDrivers.add(String(info.globalId));
                }
            }
            _activeShiftDrivers = nextDrivers;
            _activeShiftIds = nextIds;
            _hasActiveShiftsLoaded = true;
            if (_lastPositionsSnapshot) {
                _updateFleetDriverMarkers(_lastPositionsSnapshot, fleetId);
            }
        });

        if (_fleetDriversRef) _fleetDriversRef.off();
        _fleetDriversRef = firebase.database().ref('driver_positions');
        _fleetDriversRef.on('value', (snap) => {
            const positions = snap.val() || {};
            _lastPositionsSnapshot = positions;
            _updateFleetDriverMarkers(positions, fleetId);
        }, (err) => {
            console.error('[GPS] Error escuchando driver_positions:', err);
        });

        if (_specialMonitoringRef) _specialMonitoringRef.off();
        _specialMonitoringRef = firebase.database().ref('app_config/special_monitoring/drivers');
        _specialMonitoringRef.on('value', (snap) => {
            _specialMonitoringMap = snap.val() || {};
            if (_lastPositionsSnapshot) {
                _updateFleetDriverMarkers(_lastPositionsSnapshot, fleetId);
            }
        });
    }

    function _quickDistanceMetersGPS(lat1, lng1, lat2, lng2) {
        const rad = Math.PI / 180;
        const dLat = (lat2 - lat1) * rad;
        const dLng = (lng2 - lng1) * rad;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    function _applyFleetCollisionOffsets() {
        const keys = Object.keys(_fleetDriverMarkers).filter(k => _fleetDriverMarkers[k] && _fleetDriverMeta[k]);
        if (keys.length === 0) return;

        const pixCoords = {};
        for (const k of keys) {
            const m = _fleetDriverMarkers[k];
            try {
                const proj = typeof m.getProjection === 'function' ? m.getProjection() : null;
                const p = proj ? proj.fromLatLngToDivPixel(m.getPosition()) : null;
                if (p && !isNaN(p.x) && !isNaN(p.y)) pixCoords[k] = { x: p.x, y: p.y };
            } catch (_) {}
        }

        const areClose = (a, b) => {
            if (pixCoords[a] && pixCoords[b]) {
                if (Math.hypot(pixCoords[a].x - pixCoords[b].x, pixCoords[a].y - pixCoords[b].y) < 68) return true;
            }
            const mA = _fleetDriverMeta[a];
            const mB = _fleetDriverMeta[b];
            return _quickDistanceMetersGPS(mA.lat, mA.lng, mB.lat, mB.lng) < 65;
        };

        const visited = new Set();
        const labelOffsetsTable = [
            { labelDx: 0, labelDy: 0 },
            { labelDx: 0, labelDy: 72 },
            { labelDx: -64, labelDy: -18 },
            { labelDx: 64, labelDy: -18 }
        ];

        for (const root of keys) {
            if (visited.has(root)) continue;
            const queue = [root];
            const cluster = [];
            visited.add(root);
            while (queue.length > 0) {
                const cur = queue.shift();
                cluster.push(cur);
                for (const other of keys) {
                    if (!visited.has(other) && areClose(cur, other)) {
                        visited.add(other);
                        queue.push(other);
                    }
                }
            }

            if (cluster.length === 1) {
                const k = cluster[0];
                const meta = _fleetDriverMeta[k];
                const z = meta.isMoving ? 40 : (meta.isInRealShift ? 30 : 20);
                if (typeof _fleetDriverMarkers[k].setVisualClusterStyle === 'function') {
                    _fleetDriverMarkers[k].setVisualClusterStyle({ carDx: 0, carDy: 0, labelDx: 0, labelDy: 0, zIndex: z });
                }
                continue;
            }

            cluster.sort((a, b) => {
                const mA = _fleetDriverMeta[a];
                const mB = _fleetDriverMeta[b];
                if (mA.isMoving !== mB.isMoving) return mA.isMoving ? -1 : 1;
                if (mA.isInRealShift !== mB.isInRealShift) return mA.isInRealShift ? -1 : 1;
                return String(a).localeCompare(String(b));
            });

            let hasTinyOverlap = false;
            for (let i = 0; i < cluster.length && !hasTinyOverlap; i++) {
                for (let j = i + 1; j < cluster.length; j++) {
                    const mA = _fleetDriverMeta[cluster[i]];
                    const mB = _fleetDriverMeta[cluster[j]];
                    if (_quickDistanceMetersGPS(mA.lat, mA.lng, mB.lat, mB.lng) < 10) {
                        hasTinyOverlap = true;
                        break;
                    }
                }
            }

            cluster.forEach((k, idx) => {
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
                if (typeof _fleetDriverMarkers[k].setVisualClusterStyle === 'function') {
                    _fleetDriverMarkers[k].setVisualClusterStyle({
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

    function _updateFleetDriverMarkers(positions, fleetId) {
        if (!map) return;
        const MarkerClass = _getHTMLMapMarkerClass();
        const myUserId = typeof Auth !== 'undefined' ? String(Auth.getUserId() || '') : '';
        const myName = typeof Auth !== 'undefined' ? (Auth.getUserName() || '').trim().toLowerCase() : '';
        const myCanonicalKey = _fleetCanonicalMap[myUserId] || _fleetCanonicalMap[myName] || myUserId;
        const now = Date.now();
        const activeKeys = new Set();

        // 1. Consolidar entradas por chofer canónico (u.id <-> u.globalId) quedándonos con la señal más reciente
        const deduped = {};
        for (const rawKey in positions) {
            const rawData = positions[rawKey];
            if (!rawData || rawKey === 'Usuario Desconocido') continue;

            const lat = parseFloat(rawData.lat);
            const lng = parseFloat(rawData.lng);
            if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) continue;

            const driverName = (rawData.driverName || '').trim();
            const normName = driverName.toLowerCase();
            if (driverName === 'Usuario Desconocido') continue;

            const canonicalKey =
                _fleetCanonicalMap[String(rawKey)] ||
                (rawData.globalId && _fleetCanonicalMap[String(rawData.globalId)]) ||
                (rawData.userId && _fleetCanonicalMap[String(rawData.userId)]) ||
                (rawData.driverId && _fleetCanonicalMap[String(rawData.driverId)]) ||
                (normName && _fleetCanonicalMap[normName]) ||
                String(rawKey);

            // Omitir mi propio usuario (ya se muestra con userMarker en azul)
            if (rawKey === myUserId || canonicalKey === myCanonicalKey || (myName && normName === myName)) {
                continue;
            }

            // Comprobar pertenencia a la misma flota
            const matchesFleet =
                (!rawData.fleetId || rawData.fleetId === fleetId) && (
                    (rawData.fleetId && rawData.fleetId === fleetId) ||
                    _fleetDriverInfo[rawKey] ||
                    _fleetDriverInfo[canonicalKey] ||
                    (normName && _fleetDriverInfo[normName]) ||
                    (rawData.userId && _fleetDriverInfo[rawData.userId]) ||
                    (rawData.globalId && _fleetDriverInfo[rawData.globalId]) ||
                    (rawData.driverId && _fleetDriverInfo[rawData.driverId])
                );

            if (!matchesFleet) continue;

            const updMs = rawData.updated_at ? new Date(rawData.updated_at).getTime() : 0;
            const hbMs = rawData.last_heartbeat ? Number(rawData.last_heartbeat) : 0;
            const updateTime = Math.max(isNaN(updMs) ? 0 : updMs, isNaN(hbMs) ? 0 : hbMs);

            const prev = deduped[canonicalKey];
            if (!prev || updateTime > prev.updateTime) {
                deduped[canonicalKey] = {
                    canonicalKey,
                    rawKey,
                    lat,
                    lng,
                    driverName,
                    updateTime,
                    data: rawData
                };
            }
        }

        // 2. Filtrar fantasmas, turnos finalizados y renderizar marcadores únicos
        for (const canonicalKey in deduped) {
            const entry = deduped[canonicalKey];
            const data = entry.data;
            const lat = entry.lat;
            const lng = entry.lng;
            const driverName = entry.driverName;
            const updateTime = entry.updateTime;

            // Cierre formal o logout voluntario: remover inmediatamente
            if (data.status === 'logout_voluntario' || data.status === 'FINALIZADO_TURNO' || data.shift_status === 'FINALIZADO_TURNO') {
                continue;
            }

            const matchesActiveShift = _activeShiftDrivers.has(String(canonicalKey)) ||
                _activeShiftDrivers.has(String(entry.rawKey)) ||
                (data.driverId && _activeShiftDrivers.has(String(data.driverId))) ||
                (data.shiftId && _activeShiftIds.has(String(data.shiftId)));
            const isInRealShift = _hasActiveShiftsLoaded
                ? matchesActiveShift
                : (data.shift_status === 'IN_PROGRESS');

            const ageMs = updateTime > 0 ? (now - updateTime) : Number.MAX_SAFE_INTEGER;
            if (!isInRealShift) {
                // Sin turno activo: limpiar si quedó en estado rojo/irregular o tiene > 60s sin señal
                if (data.status === 'DESCONEXION_IRREGULAR' || data.status === 'suspicious_disconnect' || data.shift_status === 'IN_PROGRESS' || ageMs > 60 * 1000) {
                    continue;
                }
            } else if (ageMs > 14 * 60 * 60 * 1000) {
                // Turno abandonado > 14 horas congelado sin señal
                continue;
            }

            const isOwnerView = typeof Auth !== 'undefined' && Auth.isOwner();
            const isIrregular = data.status === 'DESCONEXION_IRREGULAR' ||
                (isInRealShift && data.shift_status === 'IN_PROGRESS' && updateTime > 0 && ageMs > 3 * 60 * 1000);
            if (isOwnerView && isIrregular && data.status !== 'DESCONEXION_IRREGULAR' && typeof firebase !== 'undefined' && firebase.database) {
                firebase.database().ref(`driver_positions/${entry.rawKey}`).update({
                    status: 'DESCONEXION_IRREGULAR',
                    shift_status: 'DESCONEXION_IRREGULAR',
                    last_heartbeat_gap: ageMs
                }).catch(() => {});
            }

            activeKeys.add(canonicalKey);

            const latlng = new google.maps.LatLng(lat, lng);
            const heading = data.heading || 0;
            const speed = isIrregular ? 0 : (parseFloat(data.speed) || 0);
            const specialWatchCfg = isOwnerView ? _isDriverUnderSpecialMonitoring(canonicalKey, driverName) : null;
            const speedText = isIrregular
                ? '🚨 DESC. IRREGULAR'
                : (isInRealShift
                    ? (speed > 3 ? `EN TURNO · ${Math.round(speed)} km/h` : 'EN TURNO')
                    : (speed > 3 ? `COPILOTO · ${Math.round(speed)} km/h` : 'COPILOTO'));
            const firstName = driverName ? driverName.split(' ')[0] : 'Chofer';
            const hours = new Date().getHours();
            const isNight = hours >= 19 || hours < 7;
            const safeKey = canonicalKey.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 16);
            const borderCol = isIrregular ? 'rgba(239, 68, 68, 0.95)' : (specialWatchCfg ? 'rgba(250, 204, 21, 0.98)' : (isInRealShift ? 'rgba(16, 185, 129, 0.85)' : 'rgba(56, 189, 248, 0.85)'));
            const bgCol = isIrregular ? 'rgba(153, 27, 27, 0.96)' : (specialWatchCfg ? 'rgba(120, 53, 15, 0.96)' : 'rgba(15, 23, 42, 0.92)');
            const dotCol = isIrregular ? '#ef4444' : (specialWatchCfg ? '#facc15' : (isInRealShift ? '#10b981' : '#38bdf8'));
            const subCol = isIrregular ? '#fecaca' : (specialWatchCfg ? '#fde68a' : (isInRealShift ? '#6ee7b7' : '#7dd3fc'));
            const carStopA = isIrregular ? '#991b1b' : (specialWatchCfg ? '#b45309' : (isInRealShift ? '#047857' : '#0369a1'));
            const carStopB = isIrregular ? '#ef4444' : (specialWatchCfg ? '#f59e0b' : (isInRealShift ? '#10b981' : '#38bdf8'));

            const html = `
                <div style="position: relative; width: 22px; height: 40px; box-sizing: border-box; cursor: pointer;">
                    <!-- Etiqueta Flotante con Nombre y Velocidad -->
                    <div class="gps-fleet-label" style="position: absolute; top: -28px; left: 50%; transform: translateX(-50%); background: ${bgCol}; border: 1.5px solid ${borderCol}; border-radius: 12px; padding: 2px 7px; color: #ffffff; font-size: 10px; font-weight: 700; white-space: nowrap; box-shadow: 0 4px 10px rgba(0,0,0,0.5); pointer-events: none; display: flex; align-items: center; gap: 4px; backdrop-filter: blur(4px); z-index: 20; transition: transform 0.25s ease-out;">
                        <span style="display:inline-block; width:6px; height:6px; border-radius:50%; background:${dotCol}; box-shadow: 0 0 6px ${dotCol};"></span>
                        <span>${specialWatchCfg ? '🎯 ' : ''}${firstName}</span>
                        <span style="color:${subCol}; font-size:9px; font-weight:700;">${speedText}</span>
                    </div>
                    <!-- Vehículo Rotativo -->
                    <div style="transform: rotate(${heading}deg); transform-origin: center center; transition: transform 0.6s ease-out;">
                        <svg viewBox="0 0 60 110" width="22" height="40" style="display:block; filter: drop-shadow(0 4px 8px rgba(0,0,0,0.5));">
                            <defs>
                                <linearGradient id="bodyGrad_fleet_${safeKey}" x1="0%" y1="0%" x2="100%" y2="0%">
                                    <stop offset="0%" stop-color="${carStopA}" />
                                    <stop offset="25%" stop-color="${carStopB}" />
                                    <stop offset="75%" stop-color="${carStopB}" />
                                    <stop offset="100%" stop-color="${carStopA}" />
                                </linearGradient>
                                <radialGradient id="headlightBeam_fleet_${safeKey}" cx="50%" cy="50%" r="50%">
                                    <stop offset="0%" stop-color="rgba(255,255,255,0.4)" />
                                    <stop offset="100%" stop-color="rgba(255,255,255,0)" />
                                </radialGradient>
                            </defs>
                            
                            ${isNight ? `
                                <path d="M 15 15 L -10 -40 L 30 -40 Z" fill="url(#headlightBeam_fleet_${safeKey})" filter="blur(5px)" />
                                <path d="M 45 15 L 70 -40 L 30 -40 Z" fill="url(#headlightBeam_fleet_${safeKey})" filter="blur(5px)" />
                            ` : ''}

                            <path d="M 12 10 Q 30 -5 48 10 L 52 90 Q 30 115 8 90 Z" fill="rgba(0,0,0,0.3)" filter="blur(2px)" />
                            <path d="M 14 12 Q 30 -2 46 12 L 50 92 Q 30 110 10 92 Z" fill="url(#bodyGrad_fleet_${safeKey})" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>
                            <path d="M 18 30 Q 30 20 42 30 L 44 70 Q 30 80 16 70 Z" fill="#020617" stroke="rgba(255,255,255,0.1)" stroke-width="1"/>
                            
                            <!-- Luces Delanteras y Traseras -->
                            <path d="M 15 15 L 23 11 L 21 16 Z" fill="#fff" filter="drop-shadow(0 0 ${isNight ? '8px' : '3px'} #fff)" />
                            <path d="M 45 15 L 37 11 L 39 16 Z" fill="#fff" filter="drop-shadow(0 0 ${isNight ? '8px' : '3px'} #fff)" />
                            <path d="M 12 91 Q 30 96 48 91 L 46 89 Q 30 93 14 89 Z" fill="#ef4444" filter="drop-shadow(0 0 ${isNight ? '10px' : '4px'} #ef4444)" />
                        </svg>
                    </div>
                </div>
            `;

            let timeAgo = 'Reciente';
            if (updateTime) {
                const diffSec = Math.floor((now - updateTime) / 1000);
                if (diffSec < 60) timeAgo = `Hace ${diffSec}s`;
                else if (diffSec < 3600) timeAgo = `Hace ${Math.floor(diffSec / 60)} min`;
                else timeAgo = `Hace ${Math.floor(diffSec / 3600)} h`;
            }

            const popupHtml = `
                <div style="padding: 10px 14px; font-family: system-ui, -apple-system, sans-serif; min-width: 190px; color: #1e293b;">
                    <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
                        <span style="font-size: 1.4rem;">${specialWatchCfg ? '🎯' : '🚗'}</span>
                        <div>
                            <div style="font-weight: 800; font-size: 14px; color: #0f172a;">${driverName || 'Compañero'}</div>
                            ${specialWatchCfg ? `<div style="font-size: 10px; color: #b45309; background: #fef3c7; display: inline-block; padding: 1px 6px; border-radius: 999px; font-weight: 800; margin-bottom: 2px;">🎯 SEGUIMIENTO ESPECIAL (Máx ${specialWatchCfg.maxGeneralSpeedKmh || 90} km/h)</div>` : ''}
                            <div style="font-size: 11px; color: ${isInRealShift ? '#059669' : '#0284c7'}; font-weight: 700;">${isInRealShift ? '🟢 En Turno Activo' : '🛡️ Modo Copiloto (Sin turno iniciado)'}</div>
                        </div>
                    </div>
                    <div style="display: flex; justify-content: space-between; font-size: 12px; margin-top: 8px; padding-top: 6px; border-top: 1px solid #e2e8f0;">
                        <span style="color: #64748b;">Velocidad:</span>
                        <span style="font-weight: 700; color: #0f172a;">${speed > 3 ? `${Math.round(speed)} km/h` : 'Detenido'}</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; font-size: 12px; margin-top: 4px;">
                        <span style="color: #64748b;">Estado:</span>
                        <span style="font-weight: 700; color: ${isIrregular ? '#dc2626' : (isInRealShift ? '#10b981' : '#0284c7')};">${isIrregular ? '🚨 Desconexión Irregular (>3 min)' : (isInRealShift ? (speed > 3 ? '🟢 En Turno (En viaje)' : '🟢 En Turno (Detenido)') : '🛡️ Modo Copiloto (Sin turno iniciado)')}</span>
                    </div>
                    ${data.battery ? `
                    <div style="display: flex; justify-content: space-between; font-size: 12px; margin-top: 4px;">
                        <span style="color: #64748b;">Batería:</span>
                        <span style="font-weight: 700; color: #0f172a;">🔋 ${data.battery}%</span>
                    </div>
                    ` : ''}
                    <div style="display: flex; justify-content: space-between; font-size: 11px; margin-top: 6px; color: #94a3b8; border-top: 1px dashed #f1f5f9; padding-top: 4px;">
                        <span>Últ. señal:</span>
                        <span>${timeAgo}</span>
                    </div>
                </div>
            `;

            if (!_fleetDriverMarkers[canonicalKey]) {
                _fleetDriverMarkers[canonicalKey] = new MarkerClass(latlng, html, popupHtml, 22, 40);
                _fleetDriverMarkers[canonicalKey].setMap(map);
            } else {
                _fleetDriverMarkers[canonicalKey].setPosition(latlng);
                _fleetDriverMarkers[canonicalKey].setHtml(html);
                _fleetDriverMarkers[canonicalKey].setPopupContent(popupHtml);
            }
            _fleetDriverMeta[canonicalKey] = {
                lat,
                lng,
                isMoving: speed > 3 && !isIrregular,
                isInRealShift
            };
        }

        // 3. Remover marcadores de choferes que ya no están activos o fueron depurados
        for (const existingKey in _fleetDriverMarkers) {
            if (!activeKeys.has(existingKey)) {
                try { _fleetDriverMarkers[existingKey].setMap(null); } catch (_) {}
                delete _fleetDriverMarkers[existingKey];
                delete _fleetDriverMeta[existingKey];
            }
        }

        // 4. Ajustar zIndex y offsets de etiquetas en vehículos cercanos
        _applyFleetCollisionOffsets();
    }

    function _listenToFirebaseAlerts() {
        let fleetId = Auth.getFleetId();
        
        // Si fleetId aún no está disponible (Auth hidratando), reintentar en 1 segundo
        if (!fleetId) {
            console.warn('[GPS] fleetId no disponible aún, reintentando en 1s...');
            setTimeout(() => _listenToFirebaseAlerts(), 1000);
            return;
        }

        if (_gpsGlobalAlertsRef) {
            try { _gpsGlobalAlertsRef.off('value'); } catch (e) {}
            _gpsGlobalAlertsRef = null;
        }
        if (_gpsFleetAlertsRef) {
            try { _gpsFleetAlertsRef.off('value'); } catch (e) {}
            _gpsFleetAlertsRef = null;
        }
        _gpsGlobalAlertsCache = {};
        _gpsFleetAlertsCache = {};

        try {
            if (typeof window._gpsServerOffsetMs !== 'number') window._gpsServerOffsetMs = 0;
            firebase.database().ref('.info/serverTimeOffset').on('value', (s) => {
                const off = Number(s.val());
                if (!isNaN(off)) window._gpsServerOffsetMs = off;
            });
        } catch (_) {}

        const renderMergedAlerts = () => {
            const merged = Object.assign({}, _gpsGlobalAlertsCache, _gpsFleetAlertsCache);
            _updateMapMarkers(merged);
        };

        console.log(`[GPS] Escuchando alertas globales y de flota: ${fleetId}`);
        _gpsGlobalAlertsRef = firebase.database().ref('global_traffic_alerts');
        _gpsGlobalAlertsRef.on('value', (snapshot) => {
            _gpsGlobalAlertsCache = snapshot.val() || {};
            renderMergedAlerts();
        }, (error) => {
            console.error('[GPS] Error escuchando global_traffic_alerts:', error);
        });

        _gpsFleetAlertsRef = firebase.database().ref(`fleets/${fleetId}/traffic_alerts`);
        _gpsFleetAlertsRef.on('value', (snapshot) => {
            _gpsFleetAlertsCache = snapshot.val() || {};
            console.log(`[GPS] Alertas recibidas de Firebase: ${Object.keys(_gpsFleetAlertsCache).length}`);
            renderMergedAlerts();
        }, (error) => {
            console.error('[GPS] Error escuchando alertas de Firebase:', error);
        });
    }

    function _updateMapMarkers(alerts) {
        let pCount = 0;
        let tCount = 0;
        const now = Date.now() + (Number(window._gpsServerOffsetMs) || 0);

        // 1. Limpiar markers que ya no están en Firebase o están inactivos/expirados
        Object.keys(markers).forEach(id => {
            const alert = alerts[id];
            const isExpired = alert && alert.expiresAt && Number(alert.expiresAt) <= now;
            const isInactive = alert && alert.status !== 'active';
            
            if (!alert || isExpired || isInactive) {
                markers[id].setMap(null);
                delete markers[id];
            }
        });

        const ALERT_ICONS = {
            police: 'assets/alert-icons/police.png',
            checkpoint: 'assets/alert-icons/police.png',
            radar: 'assets/alert-icons/radar.png',
            helicopter: 'assets/alert-icons/helicopter.png',
            ambulance: 'assets/alert-icons/ambulance.png',
            firetruck: 'assets/alert-icons/firetruck.png',
            municipal: 'assets/alert-icons/municipal.png',
            accident: 'assets/alert-icons/accident.png',
            traffic: 'assets/alert-icons/accident.png',
            warning: 'assets/alert-icons/radar.png'
        };
        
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

        // 2. Agregar o actualizar markers
        Object.keys(alerts).forEach(id => {
            const alert = alerts[id];
            if (!alert) return;

            // Validar latitud/longitud
            const lat = parseFloat(alert.lat);
            const lng = parseFloat(alert.lng);
            if (isNaN(lat) || isNaN(lng)) return;

            // Filtrar alertas inactivas o expiradas
            const isExpired = alert.expiresAt && alert.expiresAt <= now;
            const isInactive = alert.status !== 'active';
            if (isExpired || isInactive) return;

            // Registrar inspectores municipales en el conteo de operativos
            if (alert.type === 'police' || alert.type === 'checkpoint' || alert.type === 'municipal') {
                pCount++;
            } else {
                tCount++;
            }

            const latlng = new google.maps.LatLng(lat, lng);
            const iconUrl = ALERT_ICONS[alert.type] || ALERT_ICONS.warning;
            const borderColor = BORDER_COLORS[alert.type] || BORDER_COLORS.warning;
            const glowStyle = GLOW_SHADOWS[alert.type] || GLOW_SHADOWS.warning;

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

            let popupLabel = '⚠️ Alerta de Tránsito';
            if (alert.type === 'police') popupLabel = '🚔 Operativo Policial';
            else if (alert.type === 'checkpoint') popupLabel = '🚧 Control de Tránsito';
            else if (alert.type === 'municipal') popupLabel = '🦊 Inspector Municipal';
            else if (alert.type === 'radar') popupLabel = '📷 Radar / Fotomulta';
            else if (alert.type === 'helicopter') popupLabel = '🚁 Helicóptero Sanitario';
            else if (alert.type === 'ambulance') popupLabel = '🚑 Servicio de Ambulancia';
            else if (alert.type === 'firetruck') popupLabel = '🚒 Bomberos en Emergencia';
            else if (alert.type === 'accident') popupLabel = '💥 Accidente de Tránsito';
            else if (alert.type === 'traffic') popupLabel = '🚗 Tránsito Demorado';

            let audioButtonHtml = '';
            if (alert.audioUrl) {
                audioButtonHtml = `
                    <div style="margin-top: 10px; border-top: 1px solid #e2e8f0; padding-top: 8px;">
                        <button id="play-btn-${id}" class="audio-play-btn btn btn-primary btn-sm" 
                            onclick="GPSModule.playAudio('${alert.audioUrl}', 'play-btn-${id}')"
                            style="width: 100%; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 6px 12px; font-size: 11px; border-radius: 8px; font-weight: 600; cursor: pointer; border: none; background: #3b82f6; color: white;">
                            ▶️ Escuchar Audio
                        </button>
                    </div>
                `;
            }

            // Si hay descripción de IA/Resumen limpio, mostrarlo como primario. Si no, usar texto original recortado.
            const cleanSummary = alert.description || (alert.originalText ? alert.originalText.substring(0, 60) : '');
            
            // Texto original en un desplegable <details>
            let detailsHtml = '';
            if (alert.originalText) {
                detailsHtml = `
                    <details style="margin-top: 6px; text-align: left; font-size: 10px; color: #64748b; cursor: pointer; outline: none;">
                        <summary style="font-weight: 600; color: #3b82f6; outline: none; margin-bottom: 2px;">Ver texto original</summary>
                        <div style="max-height: 65px; overflow-y: auto; padding: 4px 6px; background: #f8fafc; border-radius: 4px; border: 1px solid #e2e8f0; font-style: italic; white-space: pre-wrap; line-height: 1.2; color: #334155;">
                            "${alert.originalText}"
                        </div>
                    </details>
                `;
            }

            const popupContent = `
                <div style="text-align:center; padding:8px; font-family:Inter,sans-serif; min-width: 160px; max-width: 220px; color: #1e293b;">
                    <strong style="display:block; margin-bottom:6px; font-size:13px; color: ${borderColor};">${popupLabel}</strong>
                    <p style="margin:0 0 6px 0; font-size:12px; font-weight:700;">${alert.location}</p>
                    ${cleanSummary ? `<p style="margin:0 0 6px 0; font-size:11px; font-weight: 500; color: #334155; line-height: 1.3;">${cleanSummary}</p>` : ''}
                    ${detailsHtml}
                    <span style="font-size:9px; color:#94a3b8; display:block; margin-top:6px;">Reportado por WhatsApp</span>
                    ${audioButtonHtml}
                </div>
            `;

            if (markers[id]) {
                markers[id].setPosition(latlng);
                markers[id].setHtml(iconHtml);
                markers[id].setPopupContent(popupContent);
            } else {
                const MarkerClass = _getHTMLMapMarkerClass();
                const marker = new MarkerClass(latlng, iconHtml, popupContent, 40, 40);
                marker.setMap(map);
                markers[id] = marker;

                // Auto-enfocar mapa y abrir popup para NUEVAS alertas si el mapa existe
                if (map) {
                    map.panTo(latlng);
                    map.setZoom(14);
                    setTimeout(() => {
                        if (markers[id]) {
                            markers[id].openPopup();
                        }
                    }, 500);
                }
            }
        });

        // Actualizar contadores
        const pElem = document.getElementById('police-count');
        const tElem = document.getElementById('traffic-count');
        if (pElem) pElem.textContent = pCount;
        if (tElem) tElem.textContent = tCount;
    }

    function renderEventsTable(events) {
        let rows = '';
        for (const e of events) {
            const time = e.timestamp ? new Date(e.timestamp).toLocaleString() : '-';
            const actionBadge = e.autoCheckout
                ? '<span class="badge badge-danger">⏹️ Checkout</span>'
                : '<span class="badge badge-success">📍 Entrada</span>';

            rows += `
                <tr>
                    <td>${time}</td>
                    <td>${e.vehiclePlate || '-'}</td>
                    <td>${e.zone || '-'}</td>
                    <td>${actionBadge}</td>
                </tr>
            `;
        }

        return `
            <div class="data-table-wrapper">
                <table class="data-table">
                    <thead>
                        <tr><th>Hora</th><th>Móvil</th><th>Zona</th><th>Estado</th></tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
        `;
    }

    async function saveToken() {
        const token = document.getElementById('gpsTokenInput')?.value.trim();
        await DB.setSetting('gps_webhook_token', token);
        Components.showToast('Configuración guardada ✅');
    }

    async function simulateGPS() {
        const plate = document.getElementById('simPlate')?.value.trim().toUpperCase();
        const zone = document.getElementById('simZone')?.value;
        const token = await DB.getSetting('gps_webhook_token');
        
        if (!plate) return Components.showToast('Ingresá patente', 'danger');

        try {
            await fetch('/api/gps/webhook', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-GPS-Token': token || '' },
                body: JSON.stringify({
                    vehiclePlate: plate, lat: -32.9468, lng: -60.6393,
                    timestamp: new Date().toISOString(), event: 'ZONE_ENTER', zone: zone
                })
            });
            Components.showToast('Simulación enviada ✅');
            Router.navigate('gps');
        } catch (e) { Components.showToast('Error de red', 'danger'); }
    }

    // ============ TOGGLE MAP STYLE ============
    function toggleMapStyle() {
        if (!map) return;
        
        _mapStyle = _mapStyle === 'dark' ? 'light' : 'dark';
        localStorage.setItem('gpsMapStyle', _mapStyle);
        
        const activeStyle = _mapStyle === 'light' ? GOOGLE_MAP_LIGHT_STYLE : GOOGLE_MAP_DARK_STYLE;
        
        // Cambiar estilos suavemente
        map.setOptions({ styles: activeStyle });
        
        // Cambiar aspecto del botón
        const btn = document.getElementById('gpsMapStyleBtn');
        if (btn) {
            btn.style.background = _mapStyle === 'light' ? '#333' : '#fff';
            btn.style.borderColor = _mapStyle === 'light' ? '#111' : 'rgba(0,0,0,0.2)';
            btn.style.boxShadow = _mapStyle === 'light' ? '0 3px 8px rgba(0,0,0,0.6)' : '0 3px 8px rgba(0,0,0,0.4)';
        }
    }

    let currentAudio = null;
    let currentAudioId = null;

    function playAudio(audioUrl, btnId) {
        const btn = document.getElementById(btnId);
        if (!btn) return;

        const serverUrl = (window.location.hostname === 'localhost' || 
                           window.location.hostname === '127.0.0.1' ||
                           window.location.protocol === 'file:') 
                           ? 'https://fleetadmin-web-nueva.onrender.com' 
                           : window.location.origin;

        const fullUrl = audioUrl.startsWith('http') ? audioUrl : `${serverUrl}${audioUrl}`;

        if (currentAudio && currentAudioId === audioUrl) {
            if (!currentAudio.paused) {
                currentAudio.pause();
                btn.innerHTML = '▶️ Escuchar Audio';
                btn.classList.remove('playing');
            } else {
                currentAudio.play().catch(e => console.error('Audio play error:', e));
                btn.innerHTML = '⏸️ Pausar Audio';
                btn.classList.add('playing');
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

        btn.innerHTML = '⏳ Cargando...';

        // Intentar reproducir directamente (más rápido en la mayoría de navegadores modernos)
        currentAudio.play()
            .then(() => {
                if (currentAudioId === audioUrl) {
                    btn.innerHTML = '⏸️ Pausar Audio';
                    btn.classList.add('playing');
                }
            })
            .catch(e => {
                console.warn('Play directo falló, esperando evento canplay:', e);
            });

        // Evento alternativo más seguro para móviles que canplaythrough
        currentAudio.addEventListener('canplay', () => {
            if (currentAudioId === audioUrl && currentAudio.paused) {
                currentAudio.play()
                    .then(() => {
                        btn.innerHTML = '⏸️ Pausar Audio';
                        btn.classList.add('playing');
                    })
                    .catch(err => {
                        console.error('Audio play error in canplay:', err);
                    });
            }
        });

        currentAudio.addEventListener('ended', () => {
            btn.innerHTML = '▶️ Escuchar Audio';
            btn.classList.remove('playing');
            currentAudio = null;
            currentAudioId = null;
        });

        currentAudio.addEventListener('error', (e) => {
            console.error('Audio load error:', e);
            btn.innerHTML = '❌ Error';
            btn.classList.remove('playing');
            currentAudio = null;
            currentAudioId = null;
            setTimeout(() => {
                btn.innerHTML = '▶️ Escuchar Audio';
            }, 2000);
        });
    }

    function cleanup() {
        if (_watchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
            try { navigator.geolocation.clearWatch(_watchId); } catch (_) {}
            _watchId = null;
        }
        if (_cleanMapInterval) {
            clearInterval(_cleanMapInterval);
            _cleanMapInterval = null;
        }
        if (_zoomResetTimer) {
            clearTimeout(_zoomResetTimer);
            _zoomResetTimer = null;
        }
        if (_ownPositionRef) { try { _ownPositionRef.off(); } catch (_) {} _ownPositionRef = null; }
        if (_fleetDriversRef) { try { _fleetDriversRef.off(); } catch (_) {} _fleetDriversRef = null; }
        if (_fleetUsersRef) { try { _fleetUsersRef.off(); } catch (_) {} _fleetUsersRef = null; }
        if (_fleetShiftsRef) { try { _fleetShiftsRef.off(); } catch (_) {} _fleetShiftsRef = null; }
        if (_gpsGlobalAlertsRef) { try { _gpsGlobalAlertsRef.off('value'); } catch (_) {} _gpsGlobalAlertsRef = null; }
        if (_gpsFleetAlertsRef) { try { _gpsFleetAlertsRef.off('value'); } catch (_) {} _gpsFleetAlertsRef = null; }
        if (_specialMonitoringRef) { try { _specialMonitoringRef.off(); } catch (_) {} _specialMonitoringRef = null; }
        _activeShiftDrivers = new Set();
        _activeShiftIds = new Set();
        _hasActiveShiftsLoaded = false;
        _hasReceivedFirebasePosition = false;
        _lastPositionsSnapshot = null;
        _gpsGlobalAlertsCache = {};
        _gpsFleetAlertsCache = {};
        _fleetDriverMeta = {};
        _fleetCanonicalMap = {};
        if (userMarker) {
            try { userMarker.setMap(null); } catch (_) {}
            userMarker = null;
        }
        for (const id in markers) {
            try { markers[id].setMap(null); } catch (_) {}
        }
        markers = {};
        for (const k in _fleetDriverMarkers) {
            try { _fleetDriverMarkers[k].setMap(null); } catch (_) {}
        }
        _fleetDriverMarkers = {};
        _clearCameraMarkers();
        map = null;
    }

    async function loadSpecialMonitoringPanel() {
        const container = document.getElementById('specialMonitoringContainer');
        if (!container) return;
        try {
            const fleetId = (typeof Auth !== 'undefined' && Auth.getFleetId) ? (Auth.getFleetId() || '-OnPd8HaV1VZWBnYQQX7') : '-OnPd8HaV1VZWBnYQQX7';
            const res = await fetch(`${_getSmApiOrigin()}/api/admin/special-monitoring?fleetId=${encodeURIComponent(fleetId)}&t=${Date.now()}`, { cache: 'no-store' });
            const data = await res.json();
            if (!data || !data.ok) throw new Error(data?.error || 'Error cargando datos');

            _specialMonitoringMap = data.drivers || {};
            _smFleetDriversCache = data.fleetDrivers || [];
            const settings = data.settings || { sendToTrabajoGroup: true, sendToAdminDirect: true, adminPhone: '5493415707731' };
            const monitoredEntries = Object.values(_specialMonitoringMap);

            const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            const fmtTime = (ts) => {
                if (!ts) return '-';
                try {
                    return new Date(ts).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
                } catch (_) { return new Date(ts).toLocaleString(); }
            };

            const driverOptions = _smFleetDriversCache.map(d =>
                `<option value="${esc(d.driverId)}" data-name="${esc(d.driverName)}">${esc(d.driverName)}${d.inShift ? ' (🟢 En Turno)' : ''}</option>`
            ).join('');

            const cardsHtml = monitoredEntries.length === 0
                ? `<div style="padding:10px; color:#94a3b8;">Ningún chofer en seguimiento especial todavía.</div>`
                : monitoredEntries.map(cfg => {
                    const livePos = _smFleetDriversCache.find(d => d.driverId === cfg.driverId || (Array.isArray(cfg.altIds) && cfg.altIds.includes(d.driverId)));
                    const isActive = cfg.enabled === true;
                    const safeId = esc(cfg.driverId);
                    return `
                        <div style="border:1px solid ${isActive ? 'rgba(250,204,21,0.55)' : 'rgba(148,163,184,0.25)'}; background:rgba(30,41,59,0.75); border-radius:14px; padding:12px; margin-bottom:10px;">
                            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
                                <div>
                                    <span style="font-size:15px; font-weight:800; color:#f8fafc;">🎯 ${esc(cfg.driverName)}</span>
                                    <span style="margin-left:6px; font-size:11px; font-weight:700; padding:2px 8px; border-radius:999px; background:${isActive ? 'rgba(34,197,94,0.2)' : 'rgba(148,163,184,0.2)'}; color:${isActive ? '#86efac' : '#cbd5e1'};">
                                        ${isActive ? 'VIGILANCIA ACTIVA' : 'PAUSADO'}
                                    </span>
                                    ${livePos && livePos.inShift ? `<span style="margin-left:6px; font-size:11px; color:#38bdf8; font-weight:700;">🚗 En turno (${livePos.lastSpeed} km/h)</span>` : ''}
                                </div>
                                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                                    ${livePos && livePos.lastLat && livePos.lastLng ? `<button class="btn btn-secondary" style="padding:5px 10px; font-size:12px;" onclick="GPSModule.focusMonitoredDriver(${livePos.lastLat}, ${livePos.lastLng})">📍 Ver en Mapa</button>` : ''}
                                    <button class="btn ${isActive ? 'btn-danger' : 'btn-primary'}" style="padding:5px 10px; font-size:12px;" onclick="GPSModule.toggleSpecialMonitoringDriver('${safeId}', ${!isActive})">${isActive ? '⏸️ Pausar' : '▶️ Activar'}</button>
                                </div>
                            </div>
                            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap:8px; margin-bottom:10px;">
                                <label style="font-size:12px; color:#cbd5e1;">
                                    ⚡ Máx. velocidad general (km/h)
                                    <input type="number" min="40" max="180" id="smMaxSpeed_${safeId}" class="form-input" value="${cfg.maxGeneralSpeedKmh || 90}" style="margin-top:4px; padding:6px 8px;">
                                </label>
                                <label style="font-size:12px; color:#cbd5e1;">
                                    📵 Alerta corte GPS (min)
                                    <input type="number" min="1" max="30" id="smGpsDrop_${safeId}" class="form-input" value="${cfg.alertGpsDropMinutes || 3}" style="margin-top:4px; padding:6px 8px;">
                                </label>
                            </div>
                            <div style="display:flex; flex-wrap:wrap; gap:12px; font-size:12px; color:#e2e8f0; margin-bottom:10px;">
                                <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
                                    <input type="checkbox" id="smEveryRadar_${safeId}" ${cfg.alertEveryRadarPass ? 'checked' : ''}>
                                    Avisar cada pasada por fotomulta (incluso en regla)
                                </label>
                                <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
                                    <input type="checkbox" id="smAdminWa_${safeId}" ${cfg.notifyAdminDirect !== false ? 'checked' : ''}>
                                    WhatsApp directo Admin
                                </label>
                                <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
                                    <input type="checkbox" id="smGroupWa_${safeId}" ${cfg.notifyTrabajoGroup !== false ? 'checked' : ''}>
                                    Grupo "Trabajo"
                                </label>
                            </div>
                            <div style="display:flex; gap:8px; flex-wrap:wrap;">
                                <button class="btn btn-primary" style="padding:6px 12px; font-size:12px;" onclick="GPSModule.saveSpecialMonitoringDriver('${safeId}')">💾 Guardar reglas</button>
                                <button class="btn btn-warning" style="padding:6px 12px; font-size:12px;" onclick="GPSModule.testSpecialMonitoringWhatsApp('${safeId}', '${esc(cfg.driverName)}')">🧪 Probar aviso WhatsApp</button>
                            </div>
                        </div>
                    `;
                }).join('');

            const combinedEvents = [
                ...(data.recentLogs || []).map(l => ({ ...l, _kind: 'special' })),
                ...(data.recentInfractions || []).slice(0, 12).map(inf => ({
                    timestamp: inf.timestamp,
                    type: 'radar_infraction',
                    driverName: inf.driverName,
                    vehicleName: inf.vehicleName,
                    speed: Math.round(Number(inf.speed) || 0),
                    limit: inf.speedLimit,
                    locationText: inf.radarName || inf.radarAddress || 'Fotomulta',
                    mapsUrl: (inf.lat && inf.lng) ? `https://www.google.com/maps?q=${inf.lat},${inf.lng}` : '',
                    sentWhatsApp: inf.sentWhatsApp === true
                }))
            ].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, 15);

            const eventsHtml = combinedEvents.length === 0
                ? `<div style="color:#94a3b8; font-size:12px; padding:6px;">Sin eventos registrados todavía.</div>`
                : combinedEvents.map(ev => {
                    const badge = ev.type === 'gps_drop' ? '📵 GPS' : (ev.type === 'general_overspeed' ? '⚡ Vel.' : (ev.type === 'radar_pass' ? '📷 Pasada' : '🚨 Fotomulta'));
                    return `
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 8px; border-bottom:1px solid rgba(148,163,184,0.15); font-size:12px; flex-wrap:wrap;">
                            <div>
                                <strong style="color:#f8fafc;">${badge} · ${esc(ev.driverName)}</strong>
                                <span style="color:#cbd5e1;"> (${esc(ev.locationText)})</span>
                                <div style="font-size:11px; color:#94a3b8;">${fmtTime(ev.timestamp)} · ${ev.speed} km/h${ev.limit ? ` / Máx ${ev.limit}` : ''} · ${esc(ev.vehicleName || '')}</div>
                            </div>
                            <div style="display:flex; align-items:center; gap:6px;">
                                <span style="font-size:11px; font-weight:700; color:${ev.sentWhatsApp ? '#86efac' : '#fca5a5'};">${ev.sentWhatsApp ? '✅ WA OK' : '❌ Sin WA'}</span>
                                ${ev.mapsUrl ? `<a href="${esc(ev.mapsUrl)}" target="_blank" rel="noopener" style="color:#38bdf8; text-decoration:underline; font-size:11px;">Mapa</a>` : ''}
                            </div>
                        </div>
                    `;
                }).join('');

            container.innerHTML = `
                <div style="background:rgba(30,41,59,0.55); border:1px solid rgba(56,189,248,0.28); border-radius:12px; padding:10px 12px; margin-bottom:12px;">
                    <div style="font-weight:700; color:#7dd3fc; margin-bottom:8px; font-size:12.5px;">📲 Destinos de Avisos de Fotomultas (Toda la Flota)</div>
                    <div style="display:flex; flex-wrap:wrap; gap:12px; align-items:center; margin-bottom:8px; font-size:12.5px; color:#e2e8f0;">
                        <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
                            <input type="checkbox" id="smGlobalAdminDirect" ${settings.sendToAdminDirect !== false ? 'checked' : ''}>
                            Enviar directo a WhatsApp Admin
                        </label>
                        <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
                            <input type="checkbox" id="smGlobalTrabajoGroup" ${settings.sendToTrabajoGroup !== false ? 'checked' : ''}>
                            Enviar al Grupo "Trabajo"
                        </label>
                        <input type="text" id="smGlobalAdminPhone" class="form-input" value="${esc(settings.adminPhone || '5493415707731')}" placeholder="549341..." style="width:155px; padding:5px 8px; font-size:12px;">
                        <button class="btn btn-primary" style="padding:6px 12px; font-size:12px;" onclick="GPSModule.saveGlobalInfractionSettings()">💾 Guardar Destinos</button>
                    </div>
                </div>

                <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px; align-items:center;">
                    <select id="smAddDriverSelect" class="form-select" style="flex:1; min-width:180px;">
                        <option value="">➕ Agregar otro chofer a Seguimiento Especial...</option>
                        ${driverOptions}
                    </select>
                    <button class="btn btn-warning" style="padding:8px 14px; font-size:12.5px; font-weight:700;" onclick="GPSModule.addDriverToSpecialMonitoring()">🎯 Activar Seguimiento</button>
                </div>

                ${cardsHtml}

                <div style="margin-top:12px;">
                    <div style="font-weight:700; color:#fde047; font-size:12.5px; margin-bottom:6px;">📋 Últimas Fotomultas y Eventos de Seguimiento</div>
                    <div style="max-height:260px; overflow-y:auto; background:rgba(15,23,42,0.65); border-radius:10px; border:1px solid rgba(148,163,184,0.2);">
                        ${eventsHtml}
                    </div>
                </div>
            `;
        } catch (err) {
            container.innerHTML = `<div style="color:#fca5a5;">⚠️ No se pudo cargar Seguimiento Especial: ${err.message}</div>`;
        }
    }

    function focusMonitoredDriver(lat, lng) {
        if (map && typeof google !== 'undefined' && google.maps) {
            map.panTo(new google.maps.LatLng(Number(lat), Number(lng)));
            map.setZoom(16);
            const mapEl = document.getElementById('live-map');
            if (mapEl && typeof mapEl.scrollIntoView === 'function') {
                mapEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }
    }

    async function addDriverToSpecialMonitoring() {
        const sel = document.getElementById('smAddDriverSelect');
        if (!sel || !sel.value) {
            if (typeof Components !== 'undefined') Components.showToast('Seleccioná un chofer primero', 'warning');
            return;
        }
        const driverId = sel.value;
        const opt = sel.options[sel.selectedIndex];
        const driverName = opt ? (opt.getAttribute('data-name') || opt.textContent) : 'Chofer';
        const match = _smFleetDriversCache.find(d => d.driverId === driverId);
        await _saveSmDriverPayload({
            driverId,
            altIds: match?.altIds || [],
            driverName,
            enabled: true,
            maxGeneralSpeedKmh: 90,
            alertGpsDropMinutes: 3,
            alertEveryRadarPass: false,
            notifyAdminDirect: true,
            notifyTrabajoGroup: true
        });
    }

    async function toggleSpecialMonitoringDriver(driverId, enabled) {
        const existing = _specialMonitoringMap[driverId] || { driverId };
        await _saveSmDriverPayload({ ...existing, driverId, enabled: Boolean(enabled) });
    }

    async function saveSpecialMonitoringDriver(driverId) {
        const existing = _specialMonitoringMap[driverId] || { driverId };
        const maxSpeed = Number(document.getElementById(`smMaxSpeed_${driverId}`)?.value || 90);
        const gpsDrop = Number(document.getElementById(`smGpsDrop_${driverId}`)?.value || 3);
        const everyRadar = Boolean(document.getElementById(`smEveryRadar_${driverId}`)?.checked);
        const adminWa = Boolean(document.getElementById(`smAdminWa_${driverId}`)?.checked);
        const groupWa = Boolean(document.getElementById(`smGroupWa_${driverId}`)?.checked);
        await _saveSmDriverPayload({
            ...existing,
            driverId,
            maxGeneralSpeedKmh: maxSpeed,
            alertGpsDropMinutes: gpsDrop,
            alertEveryRadarPass: everyRadar,
            notifyAdminDirect: adminWa,
            notifyTrabajoGroup: groupWa
        });
    }

    async function _saveSmDriverPayload(payload) {
        try {
            const res = await fetch(`${_getSmApiOrigin()}/api/admin/special-monitoring/driver`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const json = await res.json();
            if (!json.ok) throw new Error(json.error || 'Error guardando');
            if (typeof Components !== 'undefined') Components.showToast(`🎯 Seguimiento actualizado para ${json.driver.driverName}`, 'success');
            await loadSpecialMonitoringPanel();
        } catch (err) {
            if (typeof Components !== 'undefined') Components.showToast(`❌ Error: ${err.message}`, 'danger');
        }
    }

    async function saveGlobalInfractionSettings() {
        try {
            const payload = {
                sendToAdminDirect: Boolean(document.getElementById('smGlobalAdminDirect')?.checked),
                sendToTrabajoGroup: Boolean(document.getElementById('smGlobalTrabajoGroup')?.checked),
                adminPhone: String(document.getElementById('smGlobalAdminPhone')?.value || '5493415707731').trim()
            };
            const res = await fetch(`${_getSmApiOrigin()}/api/admin/special-monitoring/settings`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const json = await res.json();
            if (!json.ok) throw new Error(json.error || 'Error guardando destinos');
            if (typeof Components !== 'undefined') Components.showToast('✅ Destinos de avisos de fotomulta guardados', 'success');
            await loadSpecialMonitoringPanel();
        } catch (err) {
            if (typeof Components !== 'undefined') Components.showToast(`❌ Error: ${err.message}`, 'danger');
        }
    }

    async function testSpecialMonitoringWhatsApp(driverId, driverName) {
        try {
            if (typeof Components !== 'undefined') Components.showToast(`📤 Enviando aviso de prueba para ${driverName}...`, 'info');
            const res = await fetch(`${_getSmApiOrigin()}/api/admin/special-monitoring/test`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ driverId, driverName, isSpecialMonitoring: true, speed: 62 })
            });
            const json = await res.json();
            if (json.ok) {
                if (typeof Components !== 'undefined') Components.showToast(`✅ Aviso WhatsApp de prueba enviado para ${driverName}`, 'success');
            } else {
                if (typeof Components !== 'undefined') Components.showToast(`⚠️ Falló envío WhatsApp: ${json.error || 'bot desconectado'}`, 'warning');
            }
        } catch (err) {
            if (typeof Components !== 'undefined') Components.showToast(`❌ Error: ${err.message}`, 'danger');
        }
    }

    return {
        render, saveToken, simulateGPS, toggleMapStyle, playAudio, cleanup,
        loadSpecialMonitoringPanel, focusMonitoredDriver, addDriverToSpecialMonitoring,
        toggleSpecialMonitoringDriver, saveSpecialMonitoringDriver, saveGlobalInfractionSettings, testSpecialMonitoringWhatsApp,
        _debug: {
            updateFleetDriverMarkers: _updateFleetDriverMarkers,
            setTestMap: (m) => { map = m; },
            setFleetInfo: (info, canon, shiftsLoaded, shiftDrivers) => {
                _fleetDriverInfo = info || {};
                _fleetCanonicalMap = canon || {};
                _hasActiveShiftsLoaded = !!shiftsLoaded;
                _activeShiftDrivers = shiftDrivers || new Set();
            },
            getFleetMarkers: () => _fleetDriverMarkers,
            getFleetMeta: () => _fleetDriverMeta
        }
    };
})();

