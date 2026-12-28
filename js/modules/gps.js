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

        // Motor de mapas vectorial MapLibre + OpenFreeMap + selector de capas
        setTimeout(() => _initMap(), 200);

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
                        <button id="gpsMapStyleBtn" type="button" onclick="GPSModule.toggleMapStyle()" title="Cambiar Vista del Mapa"
                            class="fleet-map-layer-btn" style="position:absolute; top: 12px; right: 12px; z-index: 1000;">
                            🌙 Oscuro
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
    function _isDriverFullscreenEnabled() {
        return localStorage.getItem('driver_map_fullscreen') !== 'off';
    }

    function _renderDriverMap() {
        // Motor de mapas vectorial MapLibre + OpenFreeMap + selector de capas
        setTimeout(() => _initMap(), 200);
        const isFs = _isDriverFullscreenEnabled();

        return `
            <div id="driverMapWrapper" class="map-container-wrapper${isFs ? ' driver-map-fullscreen' : ''}" style="height: calc(100vh - 180px); display: flex; flex-direction: column; gap: 15px; animation: fadeIn 0.5s ease-out;">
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
                    <!-- Botón flotante para alternar estilo de mapa (Oscuro / Claro / Satélite) arriba a la derecha -->
                    <button id="gpsMapStyleBtn" type="button" onclick="GPSModule.toggleMapStyle()" title="Cambiar Vista del Mapa" 
                        class="fleet-map-layer-btn" style="position:absolute; top: 12px; right: 12px; z-index: 1000;">
                        🌙 Oscuro
                    </button>
                    <!-- Botón flotante para elegir Pantalla Completa o Vista Normal en Modo Conductor -->
                    <button id="gpsDriverFullscreenBtn" type="button" onclick="GPSModule.toggleDriverFullscreen()" title="Alternar Pantalla Completa"
                        class="fleet-map-layer-btn" style="position:absolute; bottom: 14px; left: 12px; z-index: 1005;">
                        ${isFs ? '🗗 Vista Normal' : '⛶ Pantalla Completa'}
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
    let _mapStyle = (typeof FleetMapEngine !== 'undefined') ? FleetMapEngine.getDefaultLayer() : (localStorage.getItem('fleet_map_layer') || localStorage.getItem('gpsMapStyle') || 'dark');
    let markers = {};
    let userMarker = null;
    let _ownPositionRef = null;
    let _hasReceivedFirebasePosition = false;
    let _fleetDriversRef = null;
    let _fleetUsersRef = null;
    let _fleetShiftsRef = null;
    let _fleetVehiclesRef = null;
    let _fleetDriverMarkers = {};
    let _fleetDriverInfo = {};
    let _fleetVehiclesById = {};
    let _fleetVehicleByDriver = {};
    let _activeShiftVehicleByDriver = {};
    let _myActiveVehicleId = null;
    let _lastOwnState = null;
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
    let _hasUserInteracted = false;
    let _hasInitialCenterApplied = false;

    let _HTMLMapMarkerClass = null;
    function _getHTMLMapMarkerClass() {
        if (_HTMLMapMarkerClass) return _HTMLMapMarkerClass;
        _HTMLMapMarkerClass = FleetMapEngine.createHtmlMarkerClass({
            labelSelector: '.gps-fleet-label',
            useCssVars: false
        });
        return _HTMLMapMarkerClass;
    }

    function _toLatLng(lat, lng) {
        return FleetMapEngine.wrapLatLng(lat, lng);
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

        if (typeof maplibregl === 'undefined' || typeof FleetMapEngine === 'undefined') {
            console.warn('[GPS] MapLibre GL / FleetMapEngine cargando, reintentando en 200ms...');
            setTimeout(() => _initMap(), 200);
            return;
        }

        const loader = document.getElementById('map-loader');
        
        // Rosario por defecto
        const defaultLat = -32.9468;
        const defaultLng = -60.6393;

        _mapStyle = FleetMapEngine.getDefaultLayer();
        map = FleetMapEngine.createMap('live-map', {
            lat: defaultLat,
            lng: defaultLng,
            zoom: 13,
            zoomControl: true,
            layerId: _mapStyle
        });
        FleetMapEngine.updateSwitcherButton('gpsMapStyleBtn', _mapStyle);

        _hasUserInteracted = false;
        _hasInitialCenterApplied = false;
        const _markGpsUserInteracted = (ev) => {
            if (!ev || ev.originalEvent) {
                _hasUserInteracted = true;
                _hasInitialCenterApplied = true;
            }
        };
        map.on('dragstart', _markGpsUserInteracted);
        map.on('zoomstart', _markGpsUserInteracted);
        map.on('movestart', _markGpsUserInteracted);

        map.on('zoomend', () => {
            _isZooming = true;
            if (_zoomResetTimer) clearTimeout(_zoomResetTimer);
            _zoomResetTimer = setTimeout(() => {
                _isZooming = false;
                _applyFleetCollisionOffsets();
            }, 120);
        });

        if (loader) loader.style.display = 'none';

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
                [radar.lat, radar.lng],
                pinHtml,
                popupHtml,
                20,
                20
            );
            marker.setMap(map);
            _cameraMarkers.push(marker);
        });
    }

    const _CAR_COLOR_THEMES = {
        white: { body: '#ffffff', side: '#cbd5e1', stroke: 'rgba(15,23,42,0.4)' },
        blanco: { body: '#ffffff', side: '#cbd5e1', stroke: 'rgba(15,23,42,0.4)' },
        black: { body: '#1e293b', side: '#0f172a', stroke: 'rgba(255,255,255,0.28)' },
        negro: { body: '#1e293b', side: '#0f172a', stroke: 'rgba(255,255,255,0.28)' },
        taxi: { body: '#1e293b', side: '#0f172a', stroke: 'rgba(250,204,21,0.55)', isTaxi: true },
        gray: { body: '#64748b', side: '#475569', stroke: 'rgba(255,255,255,0.24)' },
        gris: { body: '#64748b', side: '#475569', stroke: 'rgba(255,255,255,0.24)' },
        silver: { body: '#e2e8f0', side: '#94a3b8', stroke: 'rgba(15,23,42,0.32)' },
        plata: { body: '#e2e8f0', side: '#94a3b8', stroke: 'rgba(15,23,42,0.32)' },
        red: { body: '#ef4444', side: '#b91c1c', stroke: 'rgba(255,255,255,0.24)' },
        rojo: { body: '#ef4444', side: '#b91c1c', stroke: 'rgba(255,255,255,0.24)' },
        blue: { body: '#3b82f6', side: '#1e40af', stroke: 'rgba(255,255,255,0.24)' },
        azul: { body: '#3b82f6', side: '#1e40af', stroke: 'rgba(255,255,255,0.24)' },
        maroon: { body: '#991b1b', side: '#7f1d1d', stroke: 'rgba(255,255,255,0.24)' },
        bordo: { body: '#7f1d1d', side: '#450a0a', stroke: 'rgba(255,255,255,0.24)' },
        'bordo metalizado': { body: '#991b1b', side: '#450a0a', stroke: 'rgba(255,255,255,0.24)' }
    };

    function _resolveCarTheme(colorValue, fallbackKey = 'gray') {
        const key = String(colorValue || fallbackKey).trim().toLowerCase();
        return _CAR_COLOR_THEMES[key] || _CAR_COLOR_THEMES[fallbackKey] || _CAR_COLOR_THEMES.gray;
    }

    function _buildCarSvgHtml(heading, theme, isNight, gradSuffix) {
        const gradId = `bodyGrad_${gradSuffix}`;
        const beamId = `headlightBeam_${gradSuffix}`;
        const isTaxi = Boolean(theme.isTaxi);
        return `
            <div style="transform: rotate(${heading}deg); transform-origin: center center; transition: transform 0.6s ease-out;">
                <svg viewBox="0 0 60 110" width="22" height="40" style="display:block; filter: drop-shadow(0 4px 8px rgba(0,0,0,0.5));">
                    <defs>
                        <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="0%">
                            <stop offset="0%" stop-color="${theme.side}" />
                            <stop offset="25%" stop-color="${theme.body}" />
                            <stop offset="75%" stop-color="${theme.body}" />
                            <stop offset="100%" stop-color="${theme.side}" />
                        </linearGradient>
                        <radialGradient id="${beamId}" cx="50%" cy="50%" r="50%">
                            <stop offset="0%" stop-color="rgba(255,255,255,0.4)" />
                            <stop offset="100%" stop-color="rgba(255,255,255,0)" />
                        </radialGradient>
                    </defs>
                    ${isNight ? `
                        <path d="M 15 15 L -10 -40 L 30 -40 Z" fill="url(#${beamId})" filter="blur(5px)" />
                        <path d="M 45 15 L 70 -40 L 30 -40 Z" fill="url(#${beamId})" filter="blur(5px)" />
                    ` : ''}
                    <path d="M 12 10 Q 30 -5 48 10 L 52 90 Q 30 115 8 90 Z" fill="rgba(0,0,0,0.3)" filter="blur(2px)" />
                    <path d="M 14 12 Q 30 -2 46 12 L 50 92 Q 30 110 10 92 Z" fill="url(#${gradId})" stroke="${theme.stroke}" stroke-width="1.2"/>
                    <path d="M 18 30 Q 30 20 42 30 L 44 70 Q 30 80 16 70 Z" fill="#020617" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
                    <path d="M 15 15 L 23 11 L 21 16 Z" fill="#fff" filter="drop-shadow(0 0 ${isNight ? '8px' : '3px'} #fff)" />
                    <path d="M 45 15 L 37 11 L 39 16 Z" fill="#fff" filter="drop-shadow(0 0 ${isNight ? '8px' : '3px'} #fff)" />
                    <path d="M 12 91 Q 30 96 48 91 L 46 89 Q 30 93 14 89 Z" fill="#ef4444" filter="drop-shadow(0 0 ${isNight ? '10px' : '4px'} #ef4444)" />
                    ${isTaxi ? '<g filter="drop-shadow(0 0 4px rgba(250,204,21,0.6))"><rect x="22" y="44" width="16" height="8" rx="2" fill="#facc15" stroke="#111" stroke-width="1.5"/><text x="30" y="50" font-family="sans-serif" font-size="5" fill="#111" text-anchor="middle" font-weight="bold">TAXI</text></g>' : ''}
                </svg>
            </div>
        `;
    }

    function _getOwnCarColorKey() {
        if (_myActiveVehicleId && _fleetVehiclesById[_myActiveVehicleId]?.color) {
            return _fleetVehiclesById[_myActiveVehicleId].color;
        }
        const myId = typeof Auth !== 'undefined' ? String(Auth.getUserId() || '') : '';
        const myUser = typeof Auth !== 'undefined' && typeof Auth.getUser === 'function' ? Auth.getUser() : null;
        const candidates = [myId, myUser?.id, myUser?.globalId, _fleetCanonicalMap[myId]].filter(Boolean).map(String);
        for (const c of candidates) {
            const shiftVehId = _activeShiftVehicleByDriver[c];
            if (shiftVehId && _fleetVehiclesById[shiftVehId]?.color) return _fleetVehiclesById[shiftVehId].color;
            const infoVehId = _fleetDriverInfo[c]?.assignedVehicleId || _fleetDriverInfo[c]?.vehicleId;
            if (infoVehId && _fleetVehiclesById[infoVehId]?.color) return _fleetVehiclesById[infoVehId].color;
            if (_fleetVehicleByDriver[c]?.color) return _fleetVehicleByDriver[c].color;
        }
        return 'blue';
    }

    function _renderOwnMarkerHtml(heading, isNight) {
        const theme = _resolveCarTheme(_getOwnCarColorKey(), 'blue');
        return _buildCarSvgHtml(heading, theme, isNight, 'user');
    }

    function _refreshOwnMarkerColor() {
        if (!userMarker || !_lastOwnState) return;
        const hours = new Date().getHours();
        const isNight = hours >= 19 || hours < 7;
        userMarker.setHtml(_renderOwnMarkerHtml(_lastOwnState.heading || 0, isNight));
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

                const latlng = [latitude, longitude];

                if (!userMarker) {
                    const MarkerClass = _getHTMLMapMarkerClass();
                    const heading = pos.coords.heading || 0;
                    const hours = new Date().getHours();
                    const isNight = hours >= 19 || hours < 7;
                    _lastOwnState = { heading };

                    const html = _renderOwnMarkerHtml(heading, isNight);
                    userMarker = new MarkerClass(latlng, html, null, 22, 40);
                    userMarker.setMap(map);
                    if (!_hasUserInteracted && !_hasInitialCenterApplied) {
                        _hasInitialCenterApplied = true;
                        map.panTo(latlng);
                    }
                } else {
                    const heading = pos.coords.heading || 0;
                    const hours = new Date().getHours();
                    const isNight = hours >= 19 || hours < 7;
                    _lastOwnState = { heading };
                    
                    // Actualizar posición y rotación
                    userMarker.setPosition(latlng);
                    userMarker.setHtml(_renderOwnMarkerHtml(heading, isNight));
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
                const latlng = [data.lat, data.lng];
                const heading = data.heading || 0;
                const hours = new Date().getHours();
                const isNight = hours >= 19 || hours < 7;
                _lastOwnState = { heading };

                if (!userMarker) {
                    const MarkerClass = _getHTMLMapMarkerClass();
                    userMarker = new MarkerClass(latlng, _renderOwnMarkerHtml(heading, isNight), null, 22, 40);
                    userMarker.setMap(map);
                    if (!_hasUserInteracted && !_hasInitialCenterApplied) {
                        _hasInitialCenterApplied = true;
                        map.panTo(latlng);
                    }
                } else {
                    userMarker.setPosition(latlng);
                    userMarker.setHtml(_renderOwnMarkerHtml(heading, isNight));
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

        if (_fleetVehiclesRef) _fleetVehiclesRef.off();
        _fleetVehiclesRef = firebase.database().ref(`fleets/${fleetId}/vehicles`);
        _fleetVehiclesRef.on('value', (snap) => {
            const vehicles = snap.val() || {};
            _fleetVehiclesById = {};
            _fleetVehicleByDriver = {};
            for (const [vid, v] of Object.entries(vehicles)) {
                if (!v || typeof v !== 'object') continue;
                _fleetVehiclesById[String(vid)] = v;
                if (v.id) _fleetVehiclesById[String(v.id)] = v;
                const assigned = v.assignedDriverId || v.driverId;
                if (assigned) {
                    const aStr = String(assigned);
                    _fleetVehicleByDriver[aStr] = v;
                    const canon = _fleetCanonicalMap[aStr];
                    if (canon) _fleetVehicleByDriver[canon] = v;
                }
            }
            _refreshOwnMarkerColor();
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
            const nextVehicleByDriver = {};
            let nextMyVehicleId = null;
            const myId = typeof Auth !== 'undefined' ? String(Auth.getUserId() || '') : '';
            const myUser = typeof Auth !== 'undefined' && typeof Auth.getUser === 'function' ? Auth.getUser() : null;
            const myIdSet = new Set([myId, myUser?.id, myUser?.globalId, _fleetCanonicalMap[myId]].filter(Boolean).map(String));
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

                    if (s.vehicleId) {
                        const vIdStr = String(s.vehicleId);
                        nextVehicleByDriver[dStr] = vIdStr;
                        if (canon) nextVehicleByDriver[canon] = vIdStr;
                        if (info && info.id) nextVehicleByDriver[String(info.id)] = vIdStr;
                        if (info && info.globalId) nextVehicleByDriver[String(info.globalId)] = vIdStr;
                        if (myIdSet.has(dStr) || (canon && myIdSet.has(canon))) {
                            nextMyVehicleId = vIdStr;
                        }
                    }
                }
            }
            _activeShiftDrivers = nextDrivers;
            _activeShiftIds = nextIds;
            _activeShiftVehicleByDriver = nextVehicleByDriver;
            _myActiveVehicleId = nextMyVehicleId;
            _hasActiveShiftsLoaded = true;
            _refreshOwnMarkerColor();
            if (_lastPositionsSnapshot) {
                _updateFleetDriverMarkers(_lastPositionsSnapshot, fleetId);
            }
        });

        if (_fleetDriversRef) _fleetDriversRef.off();
        if (window._gpsServerTimeRef) { try { window._gpsServerTimeRef.off('value'); } catch (_) {} window._gpsServerTimeRef = null; }
        window._gpsMountedAtMs = Date.now();
        window._gpsServerTimeOffsetMs = 0;
        try {
            window._gpsServerTimeRef = firebase.database().ref('.info/serverTimeOffset');
            window._gpsServerTimeRef.on('value', (s) => {
                window._gpsServerTimeOffsetMs = Number(s.val()) || 0;
            });
        } catch (_) {}
        _fleetDriversRef = firebase.database().ref('driver_positions');
        _fleetDriversRef.on('value', (snap) => {
            const positions = snap.val() || {};
            _lastPositionsSnapshot = positions;
            _updateFleetDriverMarkers(positions, fleetId);
        }, (err) => {
            console.error('[GPS] Error escuchando driver_positions:', err);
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
                const lMap = typeof m.getMap === 'function' ? m.getMap() : null;
                const pos = typeof m.getPosition === 'function' ? m.getPosition() : null;
                let p = null;
                if (lMap && typeof lMap.latLngToContainerPoint === 'function' && pos) {
                    p = lMap.latLngToContainerPoint([pos.lat(), pos.lng()]);
                } else {
                    const proj = typeof m.getProjection === 'function' ? m.getProjection() : null;
                    p = proj && pos ? proj.fromLatLngToDivPixel(pos) : null;
                }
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

            const gpsServerNow = Date.now() + (Number(window._gpsServerTimeOffsetMs) || 0);
            const gpsAgeServerMs = updateTime > 0 ? Math.max(0, gpsServerNow - updateTime) : Number.MAX_SAFE_INTEGER;
            const gpsGraceElapsed = (Date.now() - (window._gpsMountedAtMs || 0)) >= 10000;
            const isInactiveStale = isInRealShift && updateTime > 0 && gpsAgeServerMs > 2 * 3600 * 1000;
            const isSignalWarn = gpsGraceElapsed && isInRealShift && updateTime > 0 && gpsAgeServerMs > 6 * 60 * 1000 && !isInactiveStale;
            const isIrregular = false; // Reemplazado por estados graduados: sin_senal (6m-2h) e inactivo_sin_cerrar (+2h)
            const inactiveHrs = Math.max(1, Math.floor(gpsAgeServerMs / 3600000));

            activeKeys.add(canonicalKey);

            const latlng = [lat, lng];
            const heading = data.heading || 0;
            const speed = (isInactiveStale || isSignalWarn) ? 0 : (parseFloat(data.speed) || 0);
            const speedText = isInactiveStale
                ? `⚪ INACTIVO +${inactiveHrs}h`
                : (isSignalWarn
                    ? '🟠 SIN SEÑAL'
                    : (isInRealShift
                        ? (speed > 3 ? `EN TURNO · ${Math.round(speed)} km/h` : 'EN TURNO')
                        : (speed > 3 ? `COPILOTO · ${Math.round(speed)} km/h` : 'COPILOTO')));
            const firstName = driverName ? driverName.split(' ')[0] : 'Chofer';
            const hours = new Date().getHours();
            const isNight = hours >= 19 || hours < 7;
            const safeKey = canonicalKey.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 16);
            const borderCol = isInactiveStale ? 'rgba(148, 163, 184, 0.85)' : (isSignalWarn ? 'rgba(245, 158, 11, 0.92)' : (isInRealShift ? 'rgba(16, 185, 129, 0.85)' : 'rgba(56, 189, 248, 0.85)'));
            const bgCol = isInactiveStale ? 'rgba(51, 65, 85, 0.94)' : (isSignalWarn ? 'rgba(120, 53, 15, 0.92)' : 'rgba(15, 23, 42, 0.92)');
            const dotCol = isInactiveStale ? '#94a3b8' : (isSignalWarn ? '#f59e0b' : (isInRealShift ? '#10b981' : '#38bdf8'));
            const subCol = isInactiveStale ? '#cbd5e1' : (isSignalWarn ? '#fde68a' : (isInRealShift ? '#6ee7b7' : '#7dd3fc'));

            // Color real del vehículo (solo rojo si tiene desconexión irregular)
            let rawCarColor = data.vehicleColor || data.carColor || '';
            if (!rawCarColor) {
                const candidateDriverKeys = [canonicalKey, entry.rawKey, data.driverId, data.userId, data.globalId].filter(Boolean).map(String);
                let resolvedVehId = data.vehicleId ? String(data.vehicleId) : null;
                if (!resolvedVehId) {
                    for (const dk of candidateDriverKeys) {
                        if (_activeShiftVehicleByDriver[dk]) {
                            resolvedVehId = _activeShiftVehicleByDriver[dk];
                            break;
                        }
                    }
                }
                if (resolvedVehId && _fleetVehiclesById[resolvedVehId]?.color) {
                    rawCarColor = _fleetVehiclesById[resolvedVehId].color;
                } else {
                    for (const dk of candidateDriverKeys) {
                        const info = _fleetDriverInfo[dk];
                        const infoVehId = info && (info.assignedVehicleId || info.vehicleId);
                        if (infoVehId && _fleetVehiclesById[String(infoVehId)]?.color) {
                            rawCarColor = _fleetVehiclesById[String(infoVehId)].color;
                            break;
                        }
                        if (_fleetVehicleByDriver[dk]?.color) {
                            rawCarColor = _fleetVehicleByDriver[dk].color;
                            break;
                        }
                    }
                }
            }
            const carTheme = (isInactiveStale || isSignalWarn) ? _resolveCarTheme('gray', 'gray') : _resolveCarTheme(rawCarColor, 'gray');
            const carSvgHtml = _buildCarSvgHtml(heading, carTheme, isNight, `fleet_${safeKey}`);

            const html = `
                <div style="position: relative; width: 22px; height: 40px; box-sizing: border-box; cursor: pointer;">
                    <!-- Etiqueta Flotante con Nombre y Velocidad -->
                    <div class="gps-fleet-label" style="position: absolute; top: -28px; left: 50%; transform: translateX(-50%); background: ${bgCol}; border: 1.5px solid ${borderCol}; border-radius: 12px; padding: 2px 7px; color: #ffffff; font-size: 10px; font-weight: 700; white-space: nowrap; box-shadow: 0 4px 10px rgba(0,0,0,0.5); pointer-events: none; display: flex; align-items: center; gap: 4px; backdrop-filter: blur(4px); z-index: 20; transition: transform 0.25s ease-out;">
                        <span style="display:inline-block; width:6px; height:6px; border-radius:50%; background:${dotCol}; box-shadow: 0 0 6px ${dotCol};"></span>
                        <span>${firstName}</span>
                        <span style="color:${subCol}; font-size:9px; font-weight:700;">${speedText}</span>
                    </div>
                    <!-- Vehículo Rotativo -->
                    ${carSvgHtml}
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
                        <span style="font-size: 1.4rem;">🚗</span>
                        <div>
                            <div style="font-weight: 800; font-size: 14px; color: #0f172a;">${driverName || 'Compañero'}</div>
                            <div style="font-size: 11px; color: ${isInRealShift ? '#059669' : '#0284c7'}; font-weight: 700;">${isInRealShift ? '🟢 En Turno Activo' : '🛡️ Modo Copiloto (Sin turno iniciado)'}</div>
                        </div>
                    </div>
                    <div style="display: flex; justify-content: space-between; font-size: 12px; margin-top: 8px; padding-top: 6px; border-top: 1px solid #e2e8f0;">
                        <span style="color: #64748b;">Velocidad:</span>
                        <span style="font-weight: 700; color: #0f172a;">${speed > 3 ? `${Math.round(speed)} km/h` : 'Detenido'}</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; font-size: 12px; margin-top: 4px;">
                        <span style="color: #64748b;">Estado:</span>
                        <span style="font-weight: 700; color: ${isInactiveStale ? '#64748b' : (isSignalWarn ? '#d97706' : (isInRealShift ? '#10b981' : '#0284c7'))};">${isInactiveStale ? `⚪ Inactivo +${inactiveHrs}h — posible turno sin cerrar` : (isSignalWarn ? '🟠 Sin señal reciente (>6 min)' : (isInRealShift ? (speed > 3 ? '🟢 En Turno (En viaje)' : '🟢 En Turno (Detenido)') : '🛡️ Modo Copiloto (Sin turno iniciado)'))}</span>
                    </div>
                    ${(isInactiveStale && typeof Auth !== 'undefined' && Auth.isOwner() && data.shiftId) ? `
                    <div style="margin-top:8px;">
                        <button type="button" onclick="if(typeof ShiftsModule!=='undefined'&&ShiftsModule.openAdminCloseShiftModal){ShiftsModule.openAdminCloseShiftModal('${data.shiftId}');}" style="width:100%; padding:6px 8px; border:none; border-radius:8px; background:#f59e0b; color:#0f172a; font-weight:800; font-size:11.5px; cursor:pointer;">🔒 Cerrar turno</button>
                    </div>
                    ` : ''}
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
                isMoving: speed > 3 && !isInactiveStale && !isSignalWarn,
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

            const latlng = [lat, lng];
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

            const DISMISSED_POPUPS_KEY = 'fleet_dismissed_alert_popups';
            const _getDismissedMap = () => {
                try {
                    const raw = localStorage.getItem(DISMISSED_POPUPS_KEY);
                    const map = raw ? JSON.parse(raw) : {};
                    const tNow = Date.now();
                    let dirty = false;
                    for (const k of Object.keys(map)) {
                        if (!map[k] || Number(map[k]) <= tNow) { delete map[k]; dirty = true; }
                    }
                    if (dirty) localStorage.setItem(DISMISSED_POPUPS_KEY, JSON.stringify(map));
                    return map;
                } catch (_) { return {}; }
            };
            const _isDismissed = (aid) => Boolean(_getDismissedMap()[String(aid)]);
            const _markDismissed = (aid, expAt) => {
                try {
                    const map = _getDismissedMap();
                    const expNum = Number(expAt);
                    map[String(aid)] = (expNum && expNum > Date.now()) ? expNum + 60 * 60 * 1000 : Date.now() + 12 * 60 * 60 * 1000;
                    localStorage.setItem(DISMISSED_POPUPS_KEY, JSON.stringify(map));
                } catch (_) {}
            };

            const remainingMin = Math.max(0, Math.round(((Number(alert.expiresAt) || (Date.now() + 3600000)) - Date.now()) / 60000));
            const audioButtonHtml = alert.audioUrl ? `
                <button id="play-btn-${id}" class="audio-play-btn"
                    onclick="GPSModule.playAudio('${alert.audioUrl}', 'play-btn-${id}')"
                    style="width:100%; display:flex; align-items:center; justify-content:center; gap:5px; padding:5px 8px; font-size:11px; border-radius:6px; font-weight:700; cursor:pointer; border:none; background:#2563eb; color:#ffffff; line-height:1.1;">
                    ▶️ Escuchar Audio
                </button>
            ` : '';

            const shortLoc = alert.location ? String(alert.location).trim() : '';
            const popupContent = `
                <div class="radar-alert-popup">
                    <div class="alert-popup-header ${alert.type || 'warning'}">
                        ${popupLabel}
                    </div>
                    <div class="alert-popup-body">
                        ${shortLoc ? `<div class="alert-loc-compact">📍 ${shortLoc}</div>` : ''}
                        <div class="alert-expiry">⏱️ Expira en: ${remainingMin} min</div>
                    </div>
                    ${audioButtonHtml}
                    <div class="alert-popup-actions">
                        <button class="btn-confirm" onclick="GPSModule.confirmAlert('${id}')">👍 Sigue ahí</button>
                        <button class="btn-dismiss" onclick="GPSModule.dismissAlert('${id}')">👎 Ya no está</button>
                    </div>
                </div>
            `;

            if (markers[id]) {
                markers[id].setPosition(latlng);
                markers[id].setHtml(iconHtml);
                markers[id].setPopupContent(popupContent, {
                    className: 'alert-compact-popup',
                    maxWidth: '230px',
                    onClose: () => _markDismissed(id, alert.expiresAt)
                });
                if (typeof markers[id].setPopupClassName === 'function') markers[id].setPopupClassName('alert-compact-popup');
                if (typeof markers[id].setPopupCloseHandler === 'function') {
                    markers[id].setPopupCloseHandler(() => _markDismissed(id, alert.expiresAt));
                }
            } else {
                const MarkerClass = _getHTMLMapMarkerClass();
                const marker = new MarkerClass(latlng, iconHtml, popupContent, 40, 40);
                if (typeof marker.setPopupClassName === 'function') marker.setPopupClassName('alert-compact-popup');
                if (typeof marker.setPopupCloseHandler === 'function') {
                    marker.setPopupCloseHandler(() => _markDismissed(id, alert.expiresAt));
                }
                marker.setMap(map);
                markers[id] = marker;

                // Auto-enfocar alerta solo si el usuario no tomó control manual de la cámara
                if (map && !_isDismissed(id)) {
                    if (!_hasUserInteracted && !_hasInitialCenterApplied) {
                        _hasInitialCenterApplied = true;
                        map.panTo(latlng);
                        map.setZoom(14);
                    }
                    setTimeout(() => {
                        if (markers[id] && !_isDismissed(id)) {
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

    // ============ TOGGLE MAP STYLE (Oscuro / Claro / Satélite) ============
    function toggleMapStyle() {
        if (!map || typeof FleetMapEngine === 'undefined') return;
        _mapStyle = FleetMapEngine.getNextLayer(_mapStyle);
        FleetMapEngine.applyLayer(map, _mapStyle);
        FleetMapEngine.updateSwitcherButton('gpsMapStyleBtn', _mapStyle);
    }

    // ============ TOGGLE PANTALLA COMPLETA (MODO CONDUCTOR) ============
    function toggleDriverFullscreen() {
        const wrapper = document.getElementById('driverMapWrapper');
        const btn = document.getElementById('gpsDriverFullscreenBtn');
        if (!wrapper) return;

        const nextIsFs = !wrapper.classList.contains('driver-map-fullscreen');
        wrapper.classList.toggle('driver-map-fullscreen', nextIsFs);
        localStorage.setItem('driver_map_fullscreen', nextIsFs ? 'on' : 'off');
        if (btn) {
            btn.textContent = nextIsFs ? '🗗 Vista Normal' : '⛶ Pantalla Completa';
        }
        if (map && typeof map.resize === 'function') {
            requestAnimationFrame(() => {
                try { map.resize(); } catch (_) {}
                setTimeout(() => { try { map.resize(); } catch (_) {} }, 120);
            });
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
        if (_fleetVehiclesRef) { try { _fleetVehiclesRef.off(); } catch (_) {} _fleetVehiclesRef = null; }
        if (_fleetShiftsRef) { try { _fleetShiftsRef.off(); } catch (_) {} _fleetShiftsRef = null; }
        if (_gpsGlobalAlertsRef) { try { _gpsGlobalAlertsRef.off('value'); } catch (_) {} _gpsGlobalAlertsRef = null; }
        if (_gpsFleetAlertsRef) { try { _gpsFleetAlertsRef.off('value'); } catch (_) {} _gpsFleetAlertsRef = null; }
        if (window._gpsServerTimeRef) { try { window._gpsServerTimeRef.off('value'); } catch (_) {} window._gpsServerTimeRef = null; }
        try { document.body.style.overflow = ''; } catch (_) {}
        _activeShiftDrivers = new Set();
        _activeShiftIds = new Set();
        _fleetVehiclesById = {};
        _fleetVehicleByDriver = {};
        _activeShiftVehicleByDriver = {};
        _myActiveVehicleId = null;
        _lastOwnState = null;
        _hasUserInteracted = false;
        _hasInitialCenterApplied = false;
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
        if (map && typeof map.remove === 'function') {
            try { map.remove(); } catch (_) {}
        }
        map = null;
    }

    async function confirmAlert(alertId) {
        try {
            const isGlobal = String(alertId || '').startsWith('wsp_') || Boolean(_gpsGlobalAlertsCache && _gpsGlobalAlertsCache[alertId]);
            const fleetId = typeof Auth !== 'undefined' ? Auth.getFleetId() : null;
            const path = isGlobal ? `global_traffic_alerts/${alertId}` : (fleetId ? `fleets/${fleetId}/traffic_alerts/${alertId}` : null);
            if (!path || typeof firebaseDB === 'undefined') return;
            await firebaseDB.ref(path).transaction(cur => {
                if (cur) {
                    cur.confirmations = (cur.confirmations || 0) + 1;
                    cur.expiresAt = Math.max(cur.expiresAt || 0, Date.now() + 15 * 60 * 1000);
                }
                return cur;
            });
            if (typeof Components !== 'undefined') Components.showToast('¡Gracias por confirmar!', 'success');
        } catch (e) { console.error('[GPS] Error confirmando alerta:', e); }
    }

    async function dismissAlert(alertId) {
        try {
            const raw = localStorage.getItem('fleet_dismissed_alert_popups');
            const mapObj = raw ? JSON.parse(raw) : {};
            mapObj[String(alertId)] = Date.now() + 12 * 60 * 60 * 1000;
            localStorage.setItem('fleet_dismissed_alert_popups', JSON.stringify(mapObj));
        } catch (_) {}
        if (markers[alertId] && typeof markers[alertId].closePopup === 'function') {
            markers[alertId].closePopup();
        }
        try {
            const isGlobal = String(alertId || '').startsWith('wsp_') || Boolean(_gpsGlobalAlertsCache && _gpsGlobalAlertsCache[alertId]);
            const fleetId = typeof Auth !== 'undefined' ? Auth.getFleetId() : null;
            const path = isGlobal ? `global_traffic_alerts/${alertId}` : (fleetId ? `fleets/${fleetId}/traffic_alerts/${alertId}` : null);
            if (!path || typeof firebaseDB === 'undefined') return;
            await firebaseDB.ref(path).update({ status: 'dismissed' });
            if (typeof Components !== 'undefined') Components.showToast('Alerta marcada como inactiva', 'info');
        } catch (e) { console.error('[GPS] Error descartando alerta:', e); }
    }

    return {
        render, saveToken, simulateGPS, toggleMapStyle, toggleDriverFullscreen, playAudio, confirmAlert, dismissAlert, cleanup,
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

