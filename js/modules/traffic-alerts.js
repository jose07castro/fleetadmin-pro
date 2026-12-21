/* ============================================
   FleetAdmin Pro — Módulo de Detección de Alertas (v120+)
   Detección de "lunfardo rosarino" y geocodificación
   de operativos en tiempo real.
   [CRITICAL SHIELD] NO alterar ALERT_COVERAGE_RADIUS_METERS (50000m), Haversine R=6371e3,
   .info/serverTimeOffset ni listeners global_traffic_alerts + fleets/{id}/traffic_alerts.
   Antes de commitear ejecutar: npm run test:shield
   ============================================ */

    const TrafficAlerts = (() => {
    // Diccionario de lunfardo y palabras clave
    const KEYWORDS = [
        'gorra', 'operativo', 'control', 'zorros', 'palo', 
        'chanchos', 'parando', 'evitar zona', 'transito',
        'radar', 'camara', 'cámara', 'fotomulta', 'foto multa', 'radar móvil', 'radar movil'
    ];

    const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org/search';
    const DEFAULT_BOUNDS = 'viewbox=-60.85,-32.70,-60.55,-33.18&bounded=1';
    
    let _geocodeCache = {}; // { query: { coords, timestamp } }
    let _isProcessing = false;
    let _initialized = false;
    let _activeFleetId = null;
    let _activeVoiceRef = null;
    let _activeVoiceCallback = null;
    let _newAlertCallbacks = []; // Callbacks para alertas recibidas en tiempo real

    /**
     * Normalizador de alias locales de Rosario y Gran Rosario (paridad 1:1 con el servidor).
     */
    function normalizeRosarioStreets(text) {
        if (!text || typeof text !== 'string') return text || '';
        let s = text.trim();

        s = s.replace(/\b(?:(?:av\.?|avenida|bv\.?|bvar\.?|boulevard)\s+)?godoy\b(?!\s+cruz\b)/gi, 'Av. Presidente Perón');
        s = s.replace(/(?:(eva|evita|mar[ií]a\s+eva)\s+)?\b(?:(?:av\.?|avenida)\s+)?(?:(?:presidente|pte\.?)\s+)?per[oó]n\b/gi, (m, evaPrefix) => {
            return evaPrefix ? 'Av. Eva Perón' : 'Av. Presidente Perón';
        });
        s = s.replace(/\b(?:(?:av\.?|avenida|bv\.?|bvar\.?|boulevard)\s+)?27\s+de\s+febrero\b/gi, 'Av. 27 de Febrero');
        s = s.replace(/(^|(?:\b(?:y|e|entre|e\/|sobre|por|en|esq\.?|esquina|av\.?|avenida)\s+)|(?:,\s*))(?:(?:av\.?|avenida)\s+)?27\b(?!\s*(?:de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)|\d))/gi, '$1Av. 27 de Febrero');
        s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?(?:ovidio(?:\s+lagos)?|lagos)\b(?!\s+(?:del\s+sur|moreno))/gi, 'Av. Ovidio Lagos');
        s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?pelle(?:grini)?\b/gi, 'Av. Pellegrini');
        s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?(?:de\s+)?circunvalaci[oó]n(?:\s+25\s+de\s+mayo)?\b/gi, 'Av. de Circunvalación 25 de Mayo');
        s = s.replace(/(?:(plaza|barrio|pueblo)\s+)?\b(?:(?:av\.?|avenida|bv\.?|bvar\.?)\s+)?alberdi\b/gi, (m, ctx) => ctx ? m : 'Av. Alberdi');
        s = s.replace(/\b(?:(?:bv\.?|bvar\.?|boulevard|av\.?|avenida)\s+)?rondeau\b/gi, 'Bv. Rondeau');
        s = s.replace(/\b(?:(?:bv\.?|bvar\.?|boulevard|av\.?|avenida)\s+)?oro[ñn]o\b/gi, 'Bv. Oroño');
        s = s.replace(/\b(?:(?:bv\.?|bvar\.?|boulevard|av\.?|avenida)\s+)?segu[ií](?![a-zA-ZáéíóúñÁÉÍÓÚÑüÜ0-9_])/gi, 'Bv. Seguí');
        s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?uriburu\b/gi, 'Av. Uriburu');
        s = s.replace(/(?:(puerto\s+(?:general\s+|gral\.?\s+)?|plaza\s+))?\b(?:(?:av\.?|avenida)\s+)?san\s+mart[ií]n\b/gi, (m, prefix) => prefix ? m : 'Av. San Martín');
        s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?(?:jorge\s+)?newbery\b/gi, 'Av. Jorge Newbery');
        s = s.replace(/\b(?:(?:bv\.?|bvar\.?|boulevard|av\.?|avenida)\s+)?avellaneda\b/gi, 'Bv. Avellaneda');
        s = s.replace(/\barizona\b/gi, 'Av. Arijón');
        s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?arij[oó]n\b/gi, 'Av. Arijón');
        s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?francia\b/gi, 'Av. Francia');
        s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?belgrano\b/gi, 'Av. Belgrano');
        s = s.replace(/\b(?:Av\.\s+){2,}/gi, 'Av. ');
        s = s.replace(/\b(?:Bv\.\s+){2,}/gi, 'Bv. ');
        return s.replace(/\s+/g, ' ').trim();
    }

    function _resolveGeocodeApiBase() {
        try {
            if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
                const host = window.location.hostname || '';
                if (host && host !== 'localhost' && host !== '127.0.0.1' && !window.Capacitor) {
                    return window.location.origin;
                }
            }
        } catch (_) {}
        return 'https://fleetadmin-web-nueva.onrender.com';
    }

    /**
     * Procesa un mensaje de comunidad para detectar alertas.
     * @param {object} post - El objeto del post de Firebase.
     */
    async function processPost(post) {
        if (!post || !post.content) return;
        
        const content = post.content.toLowerCase();
        
        // 1. Detección de palabras clave
        const hasKeyword = KEYWORDS.some(k => content.includes(k));
        if (!hasKeyword) return;

        console.log('🚨 TrafficAlerts: Posible alerta detectada:', post.content);

        // 2. Extraer intersección o tramo "entre B y C"
        const intersection = _extractIntersection(post.content);
        if (!intersection) {
            console.log('🚨 TrafficAlerts: No se pudo extraer una ubicación clara.');
            return;
        }

        // 3. Geocodificar mediante motor unificado (con cache y respaldo)
        const coords = await geocodeIntersection(intersection);
        if (coords) {
            const resolvedLocation = coords.formattedAddress || normalizeRosarioStreets(intersection);
            console.log('🚨 TrafficAlerts: Alerta geocodificada en:', coords);
            await _publishAlert(post, resolvedLocation, coords);
        }
    }

    /**
     * Extrae nombres de calles preservando tramos "Calle A entre Calle B y Calle C"
     * o intersecciones simples "Calle A y Calle B".
     */
    function _extractIntersection(text) {
        const entreRegex = /([A-Záéíóúñ0-9.\s]{3,}?)\s+(?:entre|e\/)\s+([A-Záéíóúñ0-9.\s]{2,}?)\s+(?:y|e)\s+([A-Záéíóúñ0-9.\s]{2,})/i;
        const entreMatch = text.match(entreRegex);
        if (entreMatch) {
            const cA = entreMatch[1].trim();
            const cB = entreMatch[2].trim();
            const cC = entreMatch[3].trim();
            return `${cA} entre ${cB} y ${cC}`;
        }

        const regex = /([A-Záéíóúñ0-9.\s]{3,}?)\s+(y|e|esq\.?|esquina)\s+([A-Záéíóúñ0-9.\s]{2,})/i;
        const match = text.match(regex);
        if (match) {
            const calle1 = match[1].trim();
            const calle3 = match[3].trim();
            return `${calle1} y ${calle3}`;
        }
        return null;
    }

    /**
     * Geocodifica una dirección/intersección usando primero el motor unificado del servidor
     * (Normalizador + "entre B y C" + Google + Overpass OSM) y Nominatim acotado si está offline.
     */
    async function geocodeIntersection(query, city = 'Rosario') {
        const normalizedQuery = normalizeRosarioStreets(query || '');
        if (!normalizedQuery) return null;

        const cacheKey = `${city}|${normalizedQuery}`.toLowerCase();
        const cached = _geocodeCache[cacheKey];
        if (cached && (Date.now() - cached.timestamp < 3600000)) {
            return cached.coords;
        }

        // 1. Backend Unificado /api/geocode (paridad exacta Web y Android)
        try {
            const apiBase = _resolveGeocodeApiBase();
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timeoutId = controller ? setTimeout(() => controller.abort(), 12000) : null;
            const backendUrl = `${apiBase}/api/geocode?address=${encodeURIComponent(normalizedQuery)}&city=${encodeURIComponent(city)}`;
            const resp = await fetch(backendUrl, {
                method: 'GET',
                signal: controller ? controller.signal : undefined
            });
            if (timeoutId) clearTimeout(timeoutId);

            if (resp && resp.ok) {
                const data = await resp.json();
                if (data && data.ok && !data.isFallbackCentroid && Number.isFinite(Number(data.lat)) && Number.isFinite(Number(data.lng))) {
                    const result = {
                        lat: parseFloat(data.lat),
                        lng: parseFloat(data.lng),
                        formattedAddress: data.formattedAddress || data.normalizedAddress || normalizedQuery,
                        provider: data.provider || 'backend_geocode'
                    };
                    _geocodeCache[cacheKey] = { coords: result, timestamp: Date.now() };
                    return result;
                }
            }
        } catch (backendErr) {
            console.warn('⚠️ TrafficAlerts: Backend /api/geocode no disponible, usando respaldo Nominatim:', backendErr.message || backendErr);
        }

        // 2. Respaldo de emergencia Nominatim acotado al Gran Rosario (rechaza centroides genéricos)
        if (!/\bentre\b/i.test(normalizedQuery)) {
            try {
                const url = `${NOMINATIM_BASE}?format=jsonv2&q=${encodeURIComponent(`${normalizedQuery}, ${city}, Santa Fe, Argentina`)}&countrycodes=ar&limit=3&${DEFAULT_BOUNDS}`;
                const response = await fetch(url, {
                    headers: { 'Accept-Language': 'es' }
                });
                const data = await response.json();
                _isProcessing = false;

                if (Array.isArray(data)) {
                    const valid = data.find(item => item.class !== 'boundary' && item.class !== 'place');
                    if (valid) {
                        const result = {
                            lat: parseFloat(valid.lat),
                            lng: parseFloat(valid.lon),
                            formattedAddress: normalizedQuery,
                            provider: 'nominatim_fallback'
                        };
                        _geocodeCache[cacheKey] = { coords: result, timestamp: Date.now() };
                        return result;
                    }
                }
            } catch (e) {
                console.warn('🚨 TrafficAlerts: Error en geocoding de respaldo:', e);
                _isProcessing = false;
            }
        }
        return null;
    }

    /**
     * Publica la alerta en el nodo global de Firebase.
     */
    async function _publishAlert(post, location, coords) {
        if (typeof firebaseDB === 'undefined' || typeof Auth === 'undefined') return;

        const fleetId = Auth.getFleetId();
        if (!fleetId) return;

        const nowMs = _getServerNow();
        const alertId = `alert_${nowMs}`;
        const createdAtAR = _formatHoraAR(nowMs);
        const alertData = {
            id: alertId,
            type: _getAlertType(post.content),
            location: location,
            lat: coords.lat,
            lng: coords.lng,
            geocodeProvider: coords.provider || 'unified_geocode',
            timestamp: nowMs,
            createdAt: new Date(nowMs).toISOString(),
            createdAtAR,
            timeZone: 'America/Argentina/Buenos_Aires',
            expiresAt: nowMs + (60 * 60 * 1000), // 60 minutos
            authorName: post.author_name || 'Comunidad',
            originalPostId: post.id || null,
            confirmations: 0,
            status: 'active'
        };

        try {
            await firebaseDB.ref(`fleets/${fleetId}/traffic_alerts/${alertId}`).set(alertData);
            await firebaseDB.ref(`global_traffic_alerts/${alertId}`).set(alertData);
            console.log('✅ TrafficAlerts: Alerta compartida con la flota y nodo global.');
            
            // Notificar localmente si estamos en la app
            if (typeof Components !== 'undefined' && Components.showToast) {
                Components.showToast(`🚨 Alerta detectada: ${location}`, 'danger');
            }
        } catch (e) {
            console.error('🚨 TrafficAlerts: Error publicando alerta:', e);
        }
    }

    function _getAlertType(text) {
        const t = text.toLowerCase();
        const policeKeywords = ['gorra', 'chanchos', 'policia', 'policía', 'cana', 'ratis', 'patrulla'];
        if (policeKeywords.some(k => t.includes(k))) return 'police';
        const checkpointKeywords = ['operativo', 'control', 'zorros'];
        if (checkpointKeywords.some(k => t.includes(k))) return 'checkpoint';
        const radarKeywords = ['radar', 'camara', 'cámara', 'fotomulta', 'foto multa', 'radar móvil', 'radar movil'];
        if (radarKeywords.some(k => t.includes(k))) return 'radar';
        return 'warning';
    }

    // Registra el milisegundo en que inició la aplicación
    // para ignorar alertas viejas y cantar únicamente lo que sea de este segundo en adelante.
    const _appStartTime = Date.now() - 3000;
    let _lastSpeechTime = 0;
    let _lastSpeechKey = '';
    let _lastPlayedAudioTime = 0;
    let _lastPlayedAudioKey = '';
    let _postsRef = null;

    /**
     * Anuncia la alerta por voz usando el motor nativo del dispositivo (Android TTS o Web Speech).
     * Funciona con mapa abierto, cerrado y con la app corriendo de fondo.
     */
    function speakAlert(type, location, originalText = '') {
        const isVoiceEnabled = localStorage.getItem('radarVoice') !== 'off';
        if (!isVoiceEnabled) return;

        // De-bouncing: prevenir que la misma locución se dispare dos veces en simultáneo (< 5s)
        const speechKey = `${type || ''}_${location || ''}_${(originalText || '').slice(0, 50)}`;
        const nowMs = Date.now();
        if (speechKey === _lastSpeechKey && (nowMs - _lastSpeechTime < 5000)) {
            console.log(`🔇 [VOZ-GLOBAL] Locución en cooldown (${speechKey}). Omitiendo reproducción simultánea.`);
            return;
        }
        _lastSpeechTime = nowMs;
        _lastSpeechKey = speechKey;

        let fullText = '';
        const isPlaceholder = !originalText || originalText.startsWith('[') || originalText.trim().length === 0;

        if (!isPlaceholder) {
            // Limpiar texto de emojis y formato markdown para una lectura limpia
            fullText = originalText
                .replace(/[*_~`#]/g, '') // Quitar markdown
                .replace(/[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD00-\uDFFF]/g, '') // Quitar emojis
                .replace(/\.+/g, '.') // Normalizar puntos suspensivos
                .replace(/-+/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
        } else {
            const voiceMessages = {
                police:     'Atención. Control de policía',
                checkpoint: 'Atención. Operativo o control en la zona',
                radar:      'Cuidado. Radar de velocidad',
                helicopter: 'Alerta. Helicóptero sanitario en zona',
                ambulance:  'Precaución. Ambulancia en la vía',
                firetruck:  'Atención. Bomberos en la vía',
                municipal:  'Cuidado. Control municipal de tránsito',
                accident:   'Atención. Accidente vial reportado',
                traffic:    'Aviso. Tráfico lento reportado',
                warning:    'Atención. Alerta de tráfico',
            };

            const msg = voiceMessages[type] || voiceMessages.warning;
            const loc = location
                ? location
                    .replace(' (ubicación aprox.)', '')
                    .replace(/ \(reporte de [^)]+\)/gi, '')
                    .replace(/ - .*$/, '')
                    .replace(' y ', ' esquina ')
                    .trim()
                : '';

            fullText = (loc && loc !== 'Ubicación desconocida') ? `${msg} en ${loc}.` : `${msg}.`;
        }

        if (localStorage.getItem('radarVoice') === 'off') {
            console.log('🔇 [GLOBAL VOZ] Silenciado por preferencia del usuario.');
            return;
        }

        // Personalización con el primer nombre del usuario
        let firstName = '';
        try {
            if (typeof UserOnboarding !== 'undefined' && typeof UserOnboarding.getUserFirstName === 'function') {
                firstName = UserOnboarding.getUserFirstName();
            }
        } catch (e) {}

        if (firstName && !fullText.toLowerCase().startsWith(firstName.toLowerCase())) {
            fullText = `${firstName}, ${fullText}`;
        }

        console.log(`🔊 [GLOBAL VOZ] Hablando (Voz nativa): "${fullText}"`);

        // === VOZ NATIVA DIRECTA (Android TTS / Web Speech Blindada) ===
        let spoken = false;
        if (typeof AndroidServices !== 'undefined' && typeof AndroidServices.speak === 'function') {
            spoken = AndroidServices.speak(fullText);
        }
        if (!spoken && window.NativeServiceBridge && typeof window.NativeServiceBridge.speak === 'function') {
            try { window.NativeServiceBridge.speak(fullText); spoken = true; } catch(e) {}
        }
        if (!spoken && typeof AndroidServices !== 'undefined' && typeof AndroidServices.speakWithAntiCutoff === 'function') {
            spoken = AndroidServices.speakWithAntiCutoff(fullText);
        }
        if (!spoken && typeof window !== 'undefined' && window.speechSynthesis) {
            try {
                if (window.speechSynthesis.paused) window.speechSynthesis.resume();
                window.speechSynthesis.cancel();
                setTimeout(() => {
                    const utter = new SpeechSynthesisUtterance(fullText);
                    utter.lang = 'es-AR';
                    utter.rate = 1.0;
                    const volPercent = parseInt(localStorage.getItem('radarVolumePercent') || '85', 10);
                    utter.volume = Math.max(0.1, Math.min(1.0, volPercent / 100.0));
                    window.speechSynthesis.speak(utter);
                }, 50);
            } catch(e) {
                console.warn('SpeechSynthesis error:', e);
            }
        }
    }

    const _spokenAlertIds = new Set();
    const _spokenLocationHistory = new Map(); // key -> { count, lastTime }

    function _isAlertAlreadySpoken(id, locationText = '') {
        if (!id) return false;
        if (_spokenAlertIds.has(id)) return true;
        try {
            const storedLocal = JSON.parse(localStorage.getItem('fa_spoken_alerts') || '[]');
            if (storedLocal.includes(id)) {
                _spokenAlertIds.add(id);
                return true;
            }
        } catch(e) {}

        // LÍMITE ESTRICTO DE 2 REPETICIONES POR MENSAJE / UBICACIÓN:
        if (locationText) {
            const locKey = locationText.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
            if (locKey) {
                const hist = _spokenLocationHistory.get(locKey);
                const now = Date.now();
                if (hist && (now - hist.lastTime) < 15 * 60 * 1000) { // 15 minutos
                    if (hist.count >= 2) {
                        console.log(`🔇 [VOZ-GLOBAL] Límite de 2 repeticiones alcanzado para "${locationText}". Silenciado.`);
                        return true;
                    }
                }
            }
        }
        return false;
    }

    function _markAlertAsSpoken(id, locationText = '') {
        if (!id) return;
        _spokenAlertIds.add(id);
        try {
            const stored = JSON.parse(localStorage.getItem('fa_spoken_alerts') || '[]');
            if (!stored.includes(id)) {
                stored.push(id);
                if (stored.length > 200) stored.shift();
                localStorage.setItem('fa_spoken_alerts', JSON.stringify(stored));
                sessionStorage.setItem('fa_spoken_alerts', JSON.stringify(stored));
            }
        } catch(e) {}

        if (locationText) {
            const locKey = locationText.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
            if (locKey) {
                const hist = _spokenLocationHistory.get(locKey) || { count: 0, lastTime: 0 };
                hist.count += 1;
                hist.lastTime = Date.now();
                _spokenLocationHistory.set(locKey, hist);
                console.log(`🔊 [VOZ-GLOBAL] Conteo de repetición para "${locationText}": ${hist.count}/2`);
            }
        }
    }

    const ALERT_COVERAGE_RADIUS_METERS = 50000; // 50 km en metros (cobertura Departamento Rosario)
    let _serverTimeOffsetMs = 0;
    let _serverOffsetListenerActive = false;
    let _silenceRef = null;
    let _fleetAlertsVoiceRef = null;
    let _bannerTimeout = null;
    let _hasInitialGlobalSync = false;
    let _hasInitialFleetSync = false;

    function _getServerNow() {
        return Date.now() + _serverTimeOffsetMs;
    }

    function _formatHoraAR(ms) {
        try {
            return new Date(Number(ms) || _getServerNow()).toLocaleTimeString('es-AR', {
                timeZone: 'America/Argentina/Buenos_Aires',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            });
        } catch (_) {
            const d = new Date(Number(ms) || _getServerNow());
            return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        }
    }

    function _isValidCoord(lat, lng) {
        const la = Number(lat);
        const ln = Number(lng);
        if (isNaN(la) || isNaN(ln)) return false;
        if (Math.abs(la) < 0.001 && Math.abs(ln) < 0.001) return false;
        return Math.abs(la) <= 90 && Math.abs(ln) <= 180;
    }

    function _initServerTimeOffsetListener() {
        if (_serverOffsetListenerActive || typeof firebaseDB === 'undefined') return;
        _serverOffsetListenerActive = true;
        try {
            firebaseDB.ref('.info/serverTimeOffset').on('value', (snap) => {
                const offset = Number(snap.val());
                if (!isNaN(offset)) _serverTimeOffsetMs = offset;
            }, () => {});
        } catch (_) {}
    }

    function _attachSilenceListener() {
        if (typeof firebaseDB === 'undefined') return;
        const fid = (typeof Auth !== 'undefined' && typeof Auth.getFleetId === 'function')
            ? String(Auth.getFleetId() || '').replace(/^fleets\//, '')
            : '';
        if (!fid) return;
        if (_silenceRef) {
            try { _silenceRef.off('value'); } catch (_) {}
            _silenceRef = null;
        }
        try {
            _silenceRef = firebaseDB.ref(`fleets/${fid}/system_commands/silence`);
            _silenceRef.on('value', (snap) => {
                const val = snap.val();
                if (val && Math.abs(_getServerNow() - Number(val)) < 30000) {
                    console.log('🛑 [EMERGENCIA] Comando de silencio recibido. Deteniendo voz.');
                    if (typeof window !== 'undefined' && window.speechSynthesis) {
                        window.speechSynthesis.cancel();
                    }
                }
            }, () => {});
        } catch (_) {}
    }

    /**
     * Calcula la distancia geodésica en metros entre dos coordenadas (Fórmula de Haversine con R=6371e3 m).
     * Prohíbe comparaciones directas de grados decimales o mezclar km con metros.
     */
    function getDistanceInMeters(lat1, lon1, lat2, lon2) {
        if (typeof window !== 'undefined' && typeof window.getDistanceInMeters === 'function' && window.getDistanceInMeters !== getDistanceInMeters) {
            return window.getDistanceInMeters(lat1, lon1, lat2, lon2);
        }
        const nLat1 = Number(lat1);
        const nLon1 = Number(lon1);
        const nLat2 = Number(lat2);
        const nLon2 = Number(lon2);
        if (isNaN(nLat1) || isNaN(nLon1) || isNaN(nLat2) || isNaN(nLon2)) {
            return Infinity;
        }
        const R = 6371e3; // Radio terrestre en metros (6.371.000 m)
        const toRad = Math.PI / 180;
        const dLat = (nLat2 - nLat1) * toRad;
        const dLon = (nLon2 - nLon1) * toRad;
        const phi1 = nLat1 * toRad;
        const phi2 = nLat2 * toRad;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(phi1) * Math.cos(phi2) *
                  Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
    }

    function showOperativeAlertBanner(alert, distMeters = null) {
        if (typeof document === 'undefined' || !document.body || !alert) return;
        const alertId = alert.id || '';
        // Respetar cierre manual persistido con "X" en localStorage
        if (alertId) {
            try {
                const rawDis = localStorage.getItem('fleet_dismissed_alert_popups');
                if (rawDis) {
                    const disMap = JSON.parse(rawDis);
                    if (disMap && disMap[String(alertId)] && Number(disMap[String(alertId)]) > Date.now()) {
                        return;
                    }
                }
            } catch (_) {}
        }
        const typeMeta = {
            police:     { icon: '🚔', title: 'OPERATIVO POLICIAL', color: '#3b82f6' },
            checkpoint: { icon: '🚧', title: 'OPERATIVO / CONTROL', color: '#f59e0b' },
            municipal:  { icon: '🦊', title: 'INSPECTOR MUNICIPAL', color: '#10b981' },
            radar:      { icon: '📷', title: 'RADAR / FOTOMULTA', color: '#eab308' },
            helicopter: { icon: '🚁', title: 'HELICÓPTERO SANITARIO', color: '#10b981' },
            ambulance:  { icon: '🚑', title: 'AMBULANCIA EN VÍA', color: '#ef4444' },
            firetruck:  { icon: '🚒', title: 'BOMBEROS EN VÍA', color: '#dc2626' },
            accident:   { icon: '💥', title: 'ACCIDENTE VIAL', color: '#ef4444' },
            traffic:    { icon: '🚗', title: 'TRÁNSITO DEMORADO', color: '#f97316' },
            warning:    { icon: '⚠️', title: 'ALERTA DE OPERATIVO', color: '#ef4444' }
        };
        const meta = typeMeta[alert.type] || typeMeta.warning;
        const distLabel = (typeof distMeters === 'number' && isFinite(distMeters) && distMeters > 0)
            ? (distMeters >= 1000 ? ` • a ${(distMeters / 1000).toFixed(1).replace('.', ',')} km` : ` • a ${Math.round(distMeters)} m`)
            : '';
        const horaAR = alert.timestamp ? _formatHoraAR(alert.timestamp) : _formatHoraAR(_getServerNow());
        const loc = alert.location || 'Ubicación reportada';
        const desc = alert.description || alert.originalText || '';

        let banner = document.getElementById('operative-live-banner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'operative-live-banner';
            banner.style.cssText = [
                'position:fixed',
                'top:12px',
                'left:50%',
                'transform:translateX(-50%)',
                'z-index:2147483640',
                'width:min(94vw,460px)',
                'border-radius:14px',
                'padding:14px 16px',
                'background:linear-gradient(135deg,#0f172a,#1e293b)',
                'color:#f8fafc',
                'box-shadow:0 14px 36px rgba(0,0,0,0.55)',
                'font-family:Inter,system-ui,sans-serif',
                'animation:fadeIn .25s ease'
            ].join(';');
            document.body.appendChild(banner);
        }
        banner.style.border = `2px solid ${meta.color}`;
        banner.innerHTML = `
            <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:10px;">
                <div style="display:flex; align-items:center; gap:8px;">
                    <span style="font-size:24px; line-height:1;">${meta.icon}</span>
                    <div>
                        <div style="font-size:12px; font-weight:900; letter-spacing:0.6px; color:${meta.color};">${meta.title}${distLabel}</div>
                        <div style="font-size:11px; color:#94a3b8;">🕒 ${horaAR} hs (AR)</div>
                    </div>
                </div>
                <button type="button" id="operativeBannerCloseBtn" style="background:rgba(255,255,255,0.1); border:none; color:#cbd5e1; border-radius:8px; width:28px; height:28px; cursor:pointer; font-weight:800;">✕</button>
            </div>
            <div style="margin-top:8px; font-size:15px; font-weight:800; color:#ffffff; line-height:1.3;">📍 ${loc}</div>
            ${desc && desc !== loc ? `<div style="margin-top:4px; font-size:12px; color:#cbd5e1; line-height:1.35;">${String(desc).slice(0, 140)}</div>` : ''}
            <div style="display:flex; gap:8px; margin-top:10px;">
                <button type="button" id="operativeBannerMapBtn" style="flex:1; padding:8px 10px; border:none; border-radius:8px; background:${meta.color}; color:#fff; font-weight:800; font-size:12px; cursor:pointer;">🗺️ Ver Mapa</button>
                <button type="button" id="operativeBannerSpeakBtn" style="padding:8px 12px; border:1px solid rgba(255,255,255,0.22); border-radius:8px; background:rgba(255,255,255,0.08); color:#f8fafc; font-weight:700; font-size:12px; cursor:pointer;">🔊 Escuchar</button>
            </div>
        `;
        const closeBtn = document.getElementById('operativeBannerCloseBtn');
        if (closeBtn) {
            closeBtn.onclick = () => {
                if (alertId) {
                    try {
                        const rawDis = localStorage.getItem('fleet_dismissed_alert_popups');
                        const disMap = rawDis ? JSON.parse(rawDis) : {};
                        const expNum = Number(alert.expiresAt);
                        disMap[String(alertId)] = (expNum && expNum > Date.now()) ? expNum + 60 * 60 * 1000 : Date.now() + 12 * 60 * 60 * 1000;
                        localStorage.setItem('fleet_dismissed_alert_popups', JSON.stringify(disMap));
                    } catch (_) {}
                }
                document.getElementById('operative-live-banner')?.remove();
            };
        }
        const mapBtn = document.getElementById('operativeBannerMapBtn');
        if (mapBtn) {
            mapBtn.onclick = () => {
                banner.remove();
                if (typeof Router !== 'undefined' && typeof Router.navigate === 'function') {
                    Router.navigate('gps');
                }
            };
        }
        const spkBtn = document.getElementById('operativeBannerSpeakBtn');
        if (spkBtn) {
            spkBtn.onclick = () => speakAlert(alert.type, alert.location, alert.originalText || alert.description || '');
        }
        if (_bannerTimeout) clearTimeout(_bannerTimeout);
        _bannerTimeout = setTimeout(() => {
            const el = document.getElementById('operative-live-banner');
            if (el && el.parentNode) el.parentNode.removeChild(el);
        }, 18000);
    }

    function _notifyBrowserIfBackground(alert, locDesc) {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') return;
        if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
        const title = `🚨 Operativo en ${locDesc || 'tu zona'}`;
        const body = alert.description || alert.originalText || 'Alerta activa en Punto Alertas';
        try {
            if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
                navigator.serviceWorker.getRegistration().then((reg) => {
                    if (reg && typeof reg.showNotification === 'function') {
                        reg.showNotification(title, {
                            body,
                            icon: './assets/icon-192.png',
                            badge: './assets/icon-192.png',
                            tag: `operative-${alert.id || Date.now()}`,
                            requireInteraction: true,
                            data: { url: '/' }
                        }).catch(() => {});
                    }
                }).catch(() => {});
                return;
            }
            new Notification(title, { body, icon: './assets/icon-192.png' });
        } catch (_) {}
    }

    function _evaluateAlertEligibility(alert, opts = {}) {
        const serverNow = (typeof opts.serverNow === 'number') ? opts.serverNow : _getServerNow();
        if (!alert || String(alert.status || '').toLowerCase() !== 'active') {
            return { eligible: false, reason: 'inactive' };
        }
        const alertLat = parseFloat(alert.lat);
        const alertLng = parseFloat(alert.lng);
        if (!_isValidCoord(alertLat, alertLng)) {
            return { eligible: false, reason: 'invalid_coords' };
        }
        if (alert.expiresAt && Number(alert.expiresAt) <= serverNow) {
            return { eligible: false, reason: 'expired' };
        }
        const ts = Number(alert.timestamp) || 0;
        const ageMs = ts > 0 ? (serverNow - ts) : 0;
        const startWithOffset = _appStartTime + _serverTimeOffsetMs;
        const isRecent = !ts || (ageMs >= -120000 && ageMs <= 10 * 60 * 1000) || ts >= (startWithOffset - 30000);
        if (!isRecent) {
            return { eligible: false, reason: 'historical' };
        }

        const curPos = opts.curPos !== undefined ? opts.curPos : (
            (typeof CopilotModule !== 'undefined' && typeof CopilotModule.getLastPosition === 'function')
                ? CopilotModule.getLastPosition()
                : (typeof window !== 'undefined' && window._cachedGpsPosition ? window._cachedGpsPosition : null)
        );
        const isOwner = opts.isOwner !== undefined ? opts.isOwner : (typeof Auth !== 'undefined' && typeof Auth.isOwner === 'function' && Auth.isOwner());
        const isWebDesktop = opts.isWebDesktop !== undefined ? opts.isWebDesktop : (typeof window !== 'undefined' && (window.innerWidth > 768 || !window.Capacitor?.isNativePlatform?.()));

        let distMeters = null;
        if (curPos && _isValidCoord(curPos.lat, curPos.lng)) {
            distMeters = getDistanceInMeters(curPos.lat, curPos.lng, alertLat, alertLng);
            if (distMeters > ALERT_COVERAGE_RADIUS_METERS && !isOwner && !isWebDesktop) {
                return { eligible: false, reason: 'out_of_range', distMeters };
            }
        }
        return { eligible: true, distMeters, serverNow };
    }

    function _playAlertSoundOrSpeech(alert, alertId) {
        if (localStorage.getItem('radarVoice') === 'off') {
            console.log('🔇 [VOZ-GLOBAL] Alerta recibida pero silenciada por el usuario (radarVoice=off).');
            return;
        }
        // Si Android nativo está activo, LocationTrackingService maneja AudioFocus y floating overlay
        const isNativeAndroid = Boolean(window.NativeServiceBridge || (typeof AndroidServices !== 'undefined' && AndroidServices.isNative));
        if (isNativeAndroid) {
            console.log('ℹ️ [VOZ-GLOBAL] Android nativo activo: audio nativo gestionado por LocationTrackingService.');
            return;
        }

        if (alert.audioUrl) {
            const audioKey = String(alert.audioUrl);
            const nowAudio = Date.now();
            if (audioKey === _lastPlayedAudioKey && (nowAudio - _lastPlayedAudioTime < 5000)) {
                return;
            }
            _lastPlayedAudioTime = nowAudio;
            _lastPlayedAudioKey = audioKey;

            const serverUrl = _resolveGeocodeApiBase();
            const fullAudioUrl = (alert.audioUrl.startsWith('http') || alert.audioUrl.startsWith('data:'))
                ? alert.audioUrl
                : `${serverUrl}${alert.audioUrl.startsWith('/') ? '' : '/'}${alert.audioUrl}`;
            console.log(`🎵 [AUDIO-ORIGINAL] Intentando reproducir audio de alerta: ${fullAudioUrl}`);

            let audioPlayed = false;
            let fallbackTriggered = false;
            const audio = new Audio();
            const volPercent = parseInt(localStorage.getItem('radarVolumePercent') || '85', 10);
            audio.volume = Math.max(0.1, Math.min(1.0, volPercent / 100.0));

            const triggerFallback = () => {
                if (fallbackTriggered) return;
                fallbackTriggered = true;
                try { audio.pause(); audio.src = ''; } catch (_) {}
                speakAlert(alert.type, alert.location, alert.originalText);
            };
            const fallbackTimeout = setTimeout(() => { if (!audioPlayed) triggerFallback(); }, 4000);

            try {
                audio.src = fullAudioUrl;
                audio.preload = 'auto';
                audio.onplay = () => {
                    audioPlayed = true;
                    clearTimeout(fallbackTimeout);
                    window._lastPlayedAudioAlertId = alertId;
                };
                audio.onerror = () => {
                    clearTimeout(fallbackTimeout);
                    triggerFallback();
                };
                audio.onended = () => {
                    const btn = alertId ? document.getElementById('play-btn-' + alertId) : null;
                    if (btn) btn.innerHTML = '▶️ Escuchar Audio';
                };
                const playPromise = (typeof window.playAudioWithBoost === 'function')
                    ? window.playAudioWithBoost(audio, 3.0)
                    : audio.play();
                playPromise.then(() => {
                    audioPlayed = true;
                    clearTimeout(fallbackTimeout);
                }).catch(() => {});
            } catch (_) {
                clearTimeout(fallbackTimeout);
                triggerFallback();
            }
        } else {
            speakAlert(alert.type, alert.location, alert.originalText || alert.description || '');
        }
    }

    function _handleIncomingAlert(rawAlert, fallbackKey, opts = {}) {
        if (!rawAlert || typeof rawAlert !== 'object') return false;
        const alertId = rawAlert.id || fallbackKey;
        const alert = { ...rawAlert, id: alertId };
        const locDesc = alert.location || alert.description || alert.originalText || '';

        const evalRes = _evaluateAlertEligibility(alert);
        if (!evalRes.eligible) {
            if (evalRes.reason === 'historical' || evalRes.reason === 'expired') {
                if (alertId) _markAlertAsSpoken(alertId, locDesc);
            }
            return false;
        }

        // Notificar una sola vez a callbacks de UI (mapas, dashboards) solo si es activa y vigente
        _newAlertCallbacks.forEach(cb => {
            try { cb(alert); } catch(e) { console.error('Error en callback de nueva alerta:', e); }
        });

        // Filtro de autor (no repetir alerta propia)
        try {
            const currentUser = (typeof Auth !== 'undefined') ? Auth.getUser() : null;
            if (currentUser && alert.authorName && currentUser.name) {
                if (alert.authorName.trim().toLowerCase() === currentUser.name.trim().toLowerCase()) {
                    if (alertId) _markAlertAsSpoken(alertId, locDesc);
                    return false;
                }
            }
        } catch (_) {}

        // Deduplicación / cooldown 15 min
        if (alertId && _isAlertAlreadySpoken(alertId, locDesc)) {
            return false;
        }
        if (alertId) _markAlertAsSpoken(alertId, locDesc);

        console.log(`📢 [VOZ-GLOBAL] Operativo activo confirmado:`, alert.type, locDesc, evalRes.distMeters !== null ? `(${Math.round(evalRes.distMeters)}m)` : '(base)');

        if (opts.allowBanner !== false) {
            showOperativeAlertBanner(alert, evalRes.distMeters);
            _notifyBrowserIfBackground(alert, locDesc);
        }
        _playAlertSoundOrSpeech(alert, alertId);
        return true;
    }

    /**
     * Inicia la escucha de alertas de tráfico para anuncios globales por voz + banner en vivo.
     */
    function startGlobalVoiceListener(force = false) {
        if (typeof firebaseDB === 'undefined') return;
        _initServerTimeOffsetListener();
        _attachSilenceListener();

        try {
            firebase.database().goOnline();
        } catch (e) {}

        if (_activeFleetId === '__GLOBAL__' && !force) {
            return;
        }

        if (_activeVoiceRef) {
            try { _activeVoiceRef.off('child_added'); } catch (_) {}
        }
        if (_fleetAlertsVoiceRef) {
            try { _fleetAlertsVoiceRef.off('child_added'); } catch (_) {}
            _fleetAlertsVoiceRef = null;
        }

        console.log(`📡 [VOZ-GLOBAL] Conectando listeners en tiempo real (global + flota)...`);
        _hasInitialGlobalSync = false;
        const alertRef = firebaseDB.ref('global_traffic_alerts').limitToLast(25);
        _activeFleetId = '__GLOBAL__';
        _activeVoiceRef = alertRef;

        _activeVoiceCallback = (snap) => {
            _handleIncomingAlert(snap.val(), snap.key, { allowBanner: true });
        };

        alertRef.on('child_added', _activeVoiceCallback, (error) => {
            console.error('❌ [VOZ-GLOBAL] Error en listener global_traffic_alerts:', error);
        });
        alertRef.once('value').then(() => { _hasInitialGlobalSync = true; }).catch(() => { _hasInitialGlobalSync = true; });

        const fid = (typeof Auth !== 'undefined' && typeof Auth.getFleetId === 'function')
            ? String(Auth.getFleetId() || '').replace(/^fleets\//, '')
            : '';
        if (fid) {
            _hasInitialFleetSync = false;
            _fleetAlertsVoiceRef = firebaseDB.ref(`fleets/${fid}/traffic_alerts`).limitToLast(25);
            _fleetAlertsVoiceRef.on('child_added', (snap) => {
                _handleIncomingAlert(snap.val(), snap.key, { allowBanner: true });
            }, () => {});
            _fleetAlertsVoiceRef.once('value').then(() => { _hasInitialFleetSync = true; }).catch(() => { _hasInitialFleetSync = true; });
        }
    }

    async function syncActiveAlertsNow({ reconnect = true, announceRecent = true } = {}) {
        try {
            if (typeof firebase !== 'undefined' && firebase.database) {
                firebase.database().goOnline();
            }
        } catch (_) {}
        if (reconnect) {
            startGlobalVoiceListener(true);
        }
        if (typeof fetch !== 'function') return [];

        try {
            const fid = (typeof Auth !== 'undefined' && typeof Auth.getFleetId === 'function')
                ? String(Auth.getFleetId() || '').replace(/^fleets\//, '')
                : '';
            const apiBase = _resolveGeocodeApiBase();
            const qs = new URLSearchParams({ t: String(Date.now()) });
            if (fid) qs.set('fleetId', fid);

            const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 6000) : null;
            const resp = await fetch(`${apiBase}/api/alerts/active?${qs.toString()}`, {
                cache: 'no-store',
                signal: ctrl ? ctrl.signal : undefined
            });
            if (timer) clearTimeout(timer);
            if (!resp || !resp.ok) return [];

            const json = await resp.json().catch(() => null);
            if (!json || !json.ok) return [];
            if (Number(json.serverTimeMs) > 0) {
                _serverTimeOffsetMs = Number(json.serverTimeMs) - Date.now();
            }
            const alerts = Array.isArray(json.alerts) ? json.alerts : [];
            if (announceRecent) {
                for (const a of alerts) {
                    _handleIncomingAlert(a, a.id, { allowBanner: true, isCatchUp: true });
                }
            }
            return alerts;
        } catch (err) {
            console.warn('⚠️ [TrafficAlerts] Error en syncActiveAlertsNow:', err && err.message ? err.message : err);
            return [];
        }
    }

    /**
     * Listener para monitorear nuevos posts de comunidad y operativos.
     */
    function init() {
        if (_initialized) {
            startGlobalVoiceListener(true);
            syncActiveAlertsNow({ reconnect: false, announceRecent: true }).catch(() => {});
            return;
        }
        _initialized = true;

        console.log('📡 TrafficAlerts: Iniciando monitoreo de comunidad y voz global...');
        if (typeof firebaseDB === 'undefined') return;

        try {
            firebase.database().goOnline();
        } catch (e) {}

        if (_postsRef) {
            try { _postsRef.off('child_added'); } catch (e) {}
        }
        _postsRef = firebaseDB.ref('community_posts').limitToLast(5);
        _postsRef.on('child_added', (snapshot) => {
            const post = snapshot.val();
            if (!post) return;
            const postTime = post.created_at ? new Date(post.created_at).getTime() : Date.now();
            if (_getServerNow() - postTime > 600000) return;
            processPost({ ...post, id: snapshot.key });
        }, (error) => {
            console.warn('⚠️ [TrafficAlerts] Error escuchando community_posts:', error);
        });

        startGlobalVoiceListener(true);
        syncActiveAlertsNow({ reconnect: false, announceRecent: true }).catch(() => {});
    }

    function onNewAlert(callback) {
        if (typeof callback === 'function') {
            if (!_newAlertCallbacks.includes(callback)) {
                _newAlertCallbacks.push(callback);
            }
            if (_newAlertCallbacks.length > 10) {
                _newAlertCallbacks = _newAlertCallbacks.slice(-10);
            }
        }
    }

    async function getLastAlerts(limit = 5) {
        if (typeof firebaseDB !== 'undefined') {
            try {
                const snap = await firebaseDB.ref('global_traffic_alerts').limitToLast(limit * 3).once('value');
                const val = snap.val();
                if (val) {
                    const now = _getServerNow();
                    const active = Object.values(val)
                        .filter(a => a && a.status === 'active' && (!a.expiresAt || Number(a.expiresAt) > now))
                        .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
                    if (active.length > 0) return active.slice(0, limit);
                }
            } catch (e) {
                console.warn('Error fetching last alerts from RTDB:', e);
            }
        }
        const fromApi = await syncActiveAlertsNow({ reconnect: false, announceRecent: false });
        return fromApi.slice(0, limit);
    }

    return {
        init,
        processPost,
        geocodeIntersection,
        normalizeRosarioStreets,
        speakAlert,
        startGlobalVoiceListener,
        syncActiveAlertsNow,
        showOperativeAlertBanner,
        getDistanceInMeters,
        onNewAlert,
        getLastAlerts,
        _debug: {
            getServerNow: _getServerNow,
            setServerTimeOffset: (ms) => { _serverTimeOffsetMs = Number(ms) || 0; },
            evaluateAlertEligibility: _evaluateAlertEligibility,
            handleIncomingAlert: _handleIncomingAlert,
            isValidCoord: _isValidCoord
        }
    };
})();
