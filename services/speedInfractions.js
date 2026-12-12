/**
 * services/speedInfractions.js
 *
 * Módulo para la detección y reporte automático de posibles infracciones
 * por exceso de velocidad al pasar por radares/fotomultas y Seguimiento Especial
 * por chofer (exceso en fotomulta, exceso de velocidad general y pérdida de GPS).
 */

const fs = require('fs');
const path = require('path');

let _db = null;
let _whatsappBot = null;
let _staticRadars = [];

const DEFAULT_FLEET_ID = '-OnPd8HaV1VZWBnYQQX7';
const DEFAULT_TRABAJO_JID = '120363233913674611@g.us';
const DEFAULT_ADMIN_PHONE = '5493415707731';

// Cooldown estándar para alertas repetidas en el mismo radar por el mismo chofer (5 minutos)
const INFRACTION_COOLDOWN_MS = 5 * 60 * 1000;
const _recentInfractions = new Map();       // key: driverId_radarId -> timestamp
const _recentGeneralSpeed = new Map();      // key: driverId -> timestamp
const _recentRadarPass = new Map();         // key: driverId_radarId -> timestamp
const _recentGpsDrop = new Map();           // key: driverId -> timestamp
const _lastDriverPoint = new Map();         // key: driverId -> { lat, lng, speed, heading, ts }
const _consecutiveOverspeed = new Map();    // key: driverId -> { count, ts }

let _infractionAlertSettings = {
    sendToTrabajoGroup: true,
    sendToAdminDirect: true,
    adminPhone: DEFAULT_ADMIN_PHONE
};

let _specialMonitoringDrivers = {}; // key: canonical driverId -> config object
let _watchdogTimer = null;

const DEFAULT_NICOLAS_CONFIG = {
    driverId: '-P7Omnl_nY28vZ2Lu15y',
    altIds: ['-P7Omnoj0BHPa1szm6vg'],
    driverName: 'Nicolas',
    enabled: true,
    maxGeneralSpeedKmh: 90,
    alertEveryRadarPass: false,
    alertGpsDropMinutes: 3,
    notifyAdminDirect: true,
    notifyTrabajoGroup: true,
    radarCooldownSec: 90,
    generalSpeedCooldownSec: 180,
    notes: 'Seguimiento especial activado por Administrador (fotomultas, velocidad general y corte GPS).'
};

function _normName(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function _formatArgentinaTime(tsMs = Date.now()) {
    try {
        return new Intl.DateTimeFormat('es-AR', {
            timeZone: 'America/Argentina/Buenos_Aires',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
        }).format(new Date(tsMs));
    } catch (_) {
        const d = new Date(tsMs - 3 * 3600 * 1000);
        return d.toISOString().slice(11, 19);
    }
}

function _getPrimaryAdminPhone() {
    if (_infractionAlertSettings && _infractionAlertSettings.adminPhone) {
        const clean = String(_infractionAlertSettings.adminPhone).replace(/[^0-9]/g, '');
        if (clean.length >= 8) return clean;
    }
    if (_whatsappBot && typeof _whatsappBot.getTrustedAdminNumbers === 'function') {
        const list = _whatsappBot.getTrustedAdminNumbers();
        if (Array.isArray(list) && list.length > 0 && list[0]) {
            return String(list[0]).replace(/[^0-9]/g, '');
        }
    }
    return DEFAULT_ADMIN_PHONE;
}

/**
 * Cargar base de datos oficial de radares
 */
function _loadRadars() {
    try {
        const radarPath = path.join(__dirname, '..', 'data', 'static_radars.json');
        if (fs.existsSync(radarPath)) {
            _staticRadars = JSON.parse(fs.readFileSync(radarPath, 'utf8')).map(r => {
                const limitVal = Number(r.maxSpeed ?? r.limit ?? 60);
                return {
                    ...r,
                    limit: limitVal,
                    maxSpeed: limitVal
                };
            });
            console.log(`📡 [SPEED-INFRACTIONS] Cargados ${_staticRadars.length} radares oficiales para monitoreo.`);
        } else {
            console.warn('⚠️ [SPEED-INFRACTIONS] No se encontró data/static_radars.json');
        }
    } catch (e) {
        console.error('❌ [SPEED-INFRACTIONS] Error cargando static_radars.json:', e.message);
    }
}

function _sanitizeMonitoringDriver(driverId, raw = {}) {
    const id = String(raw.driverId || driverId || '').trim();
    const altIds = Array.isArray(raw.altIds) ? raw.altIds.map(String).filter(Boolean) : [];
    return {
        driverId: id,
        altIds,
        driverName: String(raw.driverName || 'Chofer').trim(),
        enabled: raw.enabled !== false,
        maxGeneralSpeedKmh: Math.max(40, Math.min(180, Number(raw.maxGeneralSpeedKmh) || 90)),
        alertEveryRadarPass: Boolean(raw.alertEveryRadarPass),
        alertGpsDropMinutes: Math.max(1, Math.min(30, Number(raw.alertGpsDropMinutes) || 3)),
        notifyAdminDirect: raw.notifyAdminDirect !== false,
        notifyTrabajoGroup: raw.notifyTrabajoGroup !== false,
        radarCooldownSec: Math.max(30, Math.min(600, Number(raw.radarCooldownSec) || 90)),
        generalSpeedCooldownSec: Math.max(60, Math.min(900, Number(raw.generalSpeedCooldownSec) || 180)),
        notes: String(raw.notes || '').trim(),
        updatedAt: raw.updatedAt || Date.now()
    };
}

/**
 * Determina si un chofer tiene Seguimiento Especial activo
 */
function getSpecialMonitoringConfig(driverId, driverName) {
    const cleanId = String(driverId || '').trim();
    const normDriver = _normName(driverName);

    for (const [key, cfg] of Object.entries(_specialMonitoringDrivers || {})) {
        if (!cfg || cfg.enabled !== true) continue;
        if (cleanId && (key === cleanId || cfg.driverId === cleanId || (Array.isArray(cfg.altIds) && cfg.altIds.includes(cleanId)))) {
            return cfg;
        }
        const cfgNorm = _normName(cfg.driverName);
        if (normDriver && cfgNorm && (normDriver === cfgNorm || normDriver.includes(cfgNorm) || cfgNorm.includes(normDriver))) {
            return cfg;
        }
    }
    return null;
}

async function _seedAndListenFirebaseConfig() {
    if (!_db) return;

    // 1. Escuchar configuración global de destinos de alertas de fotomulta
    try {
        const alertRef = _db.ref('app_config/infraction_alerts');
        const snap = await alertRef.once('value');
        const val = snap.val();
        if (!val) {
            await alertRef.set({
                sendToTrabajoGroup: true,
                sendToAdminDirect: true,
                adminPhone: _getPrimaryAdminPhone(),
                updatedAt: Date.now()
            });
        } else {
            _infractionAlertSettings = {
                sendToTrabajoGroup: val.sendToTrabajoGroup !== false,
                sendToAdminDirect: val.sendToAdminDirect !== false,
                adminPhone: val.adminPhone || DEFAULT_ADMIN_PHONE
            };
        }
        alertRef.on('value', (s) => {
            const v = s.val();
            if (v && typeof v === 'object') {
                _infractionAlertSettings = {
                    sendToTrabajoGroup: v.sendToTrabajoGroup !== false,
                    sendToAdminDirect: v.sendToAdminDirect !== false,
                    adminPhone: v.adminPhone || DEFAULT_ADMIN_PHONE
                };
            }
        });
    } catch (e) {
        console.warn('⚠️ [SPEED-INFRACTIONS] Error inicializando app_config/infraction_alerts:', e.message);
    }

    // 2. Escuchar y pre-activar Seguimiento Especial (Nicolás activo por defecto)
    try {
        const smRef = _db.ref('app_config/special_monitoring');
        const snap = await smRef.once('value');
        const val = snap.val();
        if (!val || !val.drivers || Object.keys(val.drivers).length === 0) {
            const seeded = _sanitizeMonitoringDriver(DEFAULT_NICOLAS_CONFIG.driverId, DEFAULT_NICOLAS_CONFIG);
            await smRef.set({
                drivers: { [seeded.driverId]: seeded },
                seededDefaultNicolas: true,
                updatedAt: Date.now()
            });
            await _db.ref(`fleets/${DEFAULT_FLEET_ID}/special_monitoring/drivers/${seeded.driverId}`).set(seeded).catch(() => {});
            _specialMonitoringDrivers = { [seeded.driverId]: seeded };
            console.log('🎯 [SPECIAL-MONITORING] Seguimiento especial pre-activado para Nicolás (-P7Omnl_nY28vZ2Lu15y).');
        } else {
            const normalized = {};
            for (const [k, d] of Object.entries(val.drivers || {})) {
                if (d) normalized[k] = _sanitizeMonitoringDriver(k, d);
            }
            _specialMonitoringDrivers = normalized;
        }

        smRef.child('drivers').on('value', (s) => {
            const driversObj = s.val() || {};
            const next = {};
            for (const [k, d] of Object.entries(driversObj)) {
                if (d) next[k] = _sanitizeMonitoringDriver(k, d);
            }
            _specialMonitoringDrivers = next;
        });
    } catch (e) {
        console.warn('⚠️ [SPEED-INFRACTIONS] Error inicializando app_config/special_monitoring:', e.message);
    }
}

/**
 * Watchdog de pérdida de señal GPS / permisos desactivados para choferes en Seguimiento Especial
 */
async function _checkSpecialMonitoringGpsDrops() {
    if (!_db) return;
    const monitoredList = Object.values(_specialMonitoringDrivers || {}).filter(c => c && c.enabled === true);
    if (monitoredList.length === 0) return;

    try {
        const posSnap = await _db.ref('driver_positions').once('value');
        const positions = posSnap.val() || {};
        const now = Date.now();

        for (const [posKey, pos] of Object.entries(positions)) {
            if (!pos) continue;
            const cfg = getSpecialMonitoringConfig(posKey, pos.driverName);
            if (!cfg) continue;

            // Solo alertar si el chofer está en turno activo
            if (pos.shift_status !== 'IN_PROGRESS') continue;

            const lastHb = Number(pos.last_heartbeat) || (pos.updated_at ? new Date(pos.updated_at).getTime() : 0);
            const dropThresholdMs = (cfg.alertGpsDropMinutes || 3) * 60 * 1000;
            const permDisabled = pos.status === 'permissions_disabled';
            const gapMs = lastHb > 0 ? (now - lastHb) : 0;
            const isDropped = permDisabled || (gapMs > dropThresholdMs && gapMs < 12 * 60 * 60 * 1000);

            if (!isDropped) continue;

            const lastDropAlert = _recentGpsDrop.get(posKey) || 0;
            if (now - lastDropAlert < 10 * 60 * 1000) continue; // Cooldown 10 minutos por corte
            _recentGpsDrop.set(posKey, now);

            const resolved = await resolveDriverAndVehicle(posKey, pos.driverName || cfg.driverName);
            const minsAgo = Math.max(1, Math.round(gapMs / 60000));
            const horaAr = _formatArgentinaTime(now);
            const mapsUrl = (pos.lat && pos.lng) ? `https://www.google.com/maps?q=${pos.lat},${pos.lng}` : '';
            const reasonText = permDisabled
                ? 'desactivó los permisos de ubicación GPS en el celular'
                : `lleva ${minsAgo} minutos sin enviar señal GPS estando en turno activo`;

            const msg =
                `🎯📵 *SEGUIMIENTO ESPECIAL — ALERTA GPS*\n\n` +
                `👤 *Chofer:* ${resolved.driverName}\n` +
                `🚗 *Unidad:* ${resolved.vehicleName}\n` +
                `⚠️ *Motivo:* ${reasonText}.\n` +
                `🕒 *Hora:* ${horaAr}` +
                (mapsUrl ? `\n📍 *Última ubicación:* ${mapsUrl}` : '');

            const delivery = await _dispatchWhatsAppAlert(msg, {
                sendToTrabajoGroup: cfg.notifyTrabajoGroup,
                sendToAdminDirect: cfg.notifyAdminDirect
            });

            await _logSpecialMonitoringEvent({
                type: 'gps_drop',
                driverId: posKey,
                driverName: resolved.driverName,
                vehicleName: resolved.vehicleName,
                fleetId: resolved.fleetId || DEFAULT_FLEET_ID,
                speed: Number(pos.speed) || 0,
                limit: null,
                locationText: reasonText,
                lat: pos.lat || null,
                lng: pos.lng || null,
                mapsUrl,
                delivery
            });
        }
    } catch (e) {
        console.warn('⚠️ [SPECIAL-MONITORING] Error en watchdog GPS:', e.message);
    }
}

/**
 * Inicializar módulo con referencias de Firebase y WhatsappBot
 */
function init(db, whatsappBot) {
    _db = db;
    _whatsappBot = whatsappBot;
    _loadRadars();
    _seedAndListenFirebaseConfig();

    const cleanupTimer = setInterval(() => {
        const now = Date.now();
        for (const [key, time] of _recentInfractions.entries()) {
            if (now - time > 15 * 60 * 1000) _recentInfractions.delete(key);
        }
        for (const [key, time] of _recentGeneralSpeed.entries()) {
            if (now - time > 15 * 60 * 1000) _recentGeneralSpeed.delete(key);
        }
        for (const [key, time] of _recentRadarPass.entries()) {
            if (now - time > 15 * 60 * 1000) _recentRadarPass.delete(key);
        }
        for (const [key, time] of _recentGpsDrop.entries()) {
            if (now - time > 30 * 60 * 1000) _recentGpsDrop.delete(key);
        }
    }, 60000);
    if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

    if (_watchdogTimer) clearInterval(_watchdogTimer);
    _watchdogTimer = setInterval(_checkSpecialMonitoringGpsDrops, 60000);
    if (typeof _watchdogTimer.unref === 'function') _watchdogTimer.unref();

    console.log('🛡️ [SPEED-INFRACTIONS] Servicio de fotomultas y Seguimiento Especial inicializado ✅');
}

/**
 * Fórmula de Haversine para distancia en metros
 */
function getDistanceMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

/**
 * Distancia mínima en metros desde un punto (radar) al segmento (prev -> curr)
 * usando proyección equirectangular local. Evita saltarse radares entre pings GPS.
 */
function pointToSegmentDistanceMeters(pLat, pLng, aLat, aLng, bLat, bLng) {
    const cosLat = Math.cos(pLat * Math.PI / 180);
    const mPerDegLat = 111132.92;
    const mPerDegLng = 111319.49 * cosLat;

    const ax = (aLng - pLng) * mPerDegLng;
    const ay = (aLat - pLat) * mPerDegLat;
    const bx = (bLng - pLng) * mPerDegLng;
    const by = (bLat - pLat) * mPerDegLat;

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) {
        return Math.hypot(ax, ay);
    }
    let t = -(ax * dx + ay * dy) / lenSq;
    if (t < 0) t = 0;
    if (t > 1) t = 1;
    const closestX = ax + t * dx;
    const closestY = ay + t * dy;
    return Math.hypot(closestX, closestY);
}

/**
 * Parsea el nombre o dirección del radar para extraer intersecciones o altura
 */
function parseRadarAddress(radar) {
    const raw = (radar.name || radar.address || '').trim();
    const partsY = raw.split(/\s+y\s+/i);
    if (partsY.length >= 2) {
        return {
            isIntersection: true,
            street1: partsY[0].trim(),
            street2: partsY.slice(1).join(' y ').trim()
        };
    }

    const numMatch = raw.match(/^(.*?)\s+(\d+)$/);
    if (numMatch) {
        return {
            isIntersection: false,
            street1: numMatch[1].trim(),
            number: numMatch[2].trim()
        };
    }

    return {
        isIntersection: false,
        street1: raw,
        number: null
    };
}

/**
 * Genera el texto del informe de fotomulta
 */
function formatInfractionMessage(driverName, vehicleName, radar, speed, opts = {}) {
    const parsed = parseRadarAddress(radar);
    let locationText = '';

    if (parsed.isIntersection) {
        locationText = `en las calles: (${parsed.street1}) intersección con (${parsed.street2})`;
    } else if (parsed.number) {
        locationText = `en la calle: (${parsed.street1}) a la altura (${parsed.number})`;
    } else {
        locationText = `en la calle: (${parsed.street1})`;
    }

    const speedRound = Math.round(speed);
    const limit = Number(radar.maxSpeed ?? radar.limit ?? 40);
    const excess = Math.max(0, speedRound - limit);
    const horaAr = _formatArgentinaTime(opts.timestamp || Date.now());
    const mapsUrl = (radar.lat && radar.lng) ? `https://www.google.com/maps?q=${radar.lat},${radar.lng}` : '';

    const prefix = opts.isSpecialMonitoring
        ? `🎯🚨 *SEGUIMIENTO ESPECIAL — FOTOMULTA EXCEDIDA*\n`
        : `🚨 *Alerta, posible infracción de fotomulta*\n`;

    return (
        `${prefix}` +
        `El conductor *(${driverName})*, al mando de la unidad *${vehicleName}*, pasó ${locationText}.\n` +
        `⚡ *Velocidad registrada:* ${speedRound} km/h (Máxima permitida: ${limit} km/h | Exceso: +${excess} km/h)\n` +
        `🕒 *Hora:* ${horaAr}` +
        (mapsUrl ? `\n📍 *Mapa:* ${mapsUrl}` : '')
    );
}

/**
 * Obtiene el JID del grupo "Trabajo" dinámicamente o retorna el conocido
 */
function getTrabajoGroupJid() {
    if (_whatsappBot && typeof _whatsappBot.getGroupCache === 'function') {
        const cache = _whatsappBot.getGroupCache();
        for (const [jid, name] of Object.entries(cache || {})) {
            if (typeof name === 'string' && name.trim().toLowerCase().includes('trabajo')) {
                return jid;
            }
        }
    }
    return DEFAULT_TRABAJO_JID;
}

/**
 * Envía una alerta por WhatsApp al grupo "Trabajo" (bypass de deleted_groups solo para avisos salientes)
 * y/o al WhatsApp directo del Administrador.
 */
async function _dispatchWhatsAppAlert(messageText, opts = {}) {
    const result = {
        sentAny: false,
        groupJid: getTrabajoGroupJid(),
        adminPhone: _getPrimaryAdminPhone(),
        groupResult: null,
        adminResult: null
    };

    if (!_whatsappBot || typeof _whatsappBot.sendTextMessage !== 'function') {
        return result;
    }

    const wantGroup = opts.sendToTrabajoGroup !== undefined
        ? Boolean(opts.sendToTrabajoGroup)
        : (_infractionAlertSettings.sendToTrabajoGroup !== false);
    const wantAdmin = opts.sendToAdminDirect !== undefined
        ? Boolean(opts.sendToAdminDirect)
        : (_infractionAlertSettings.sendToAdminDirect !== false);

    if (wantGroup) {
        try {
            result.groupResult = await _whatsappBot.sendTextMessage(result.groupJid, messageText, { allowSystemGroup: true });
            if (result.groupResult && result.groupResult.success) {
                result.sentAny = true;
            }
        } catch (e) {
            result.groupResult = { success: false, error: e.message };
        }
    }

    // Enviar directo al Admin si está habilitado O como respaldo automático si falló el grupo
    const shouldSendAdmin = wantAdmin || (wantGroup && !result.sentAny);
    if (shouldSendAdmin && result.adminPhone) {
        try {
            result.adminResult = await _whatsappBot.sendTextMessage(result.adminPhone, messageText);
            if (result.adminResult && result.adminResult.success) {
                result.sentAny = true;
            }
        } catch (e) {
            result.adminResult = { success: false, error: e.message };
        }
    }

    return result;
}

/**
 * Resuelve el conductor y la unidad (vehículo) activa desde Firebase Fleets
 */
async function resolveDriverAndVehicle(driverId, fallbackDriverName) {
    if (!_db) {
        return {
            driverName: fallbackDriverName || 'Chofer',
            vehicleName: 'Unidad de Flota',
            fleetId: DEFAULT_FLEET_ID
        };
    }

    const cleanId = String(driverId || '').trim();
    const normFallback = _normName(fallbackDriverName);

    try {
        const fleetsSnap = await _db.ref('fleets').once('value');
        const fleets = fleetsSnap.val() || {};

        for (const [fleetId, fleetData] of Object.entries(fleets)) {
            const users = fleetData.users || {};
            const matchedUserIds = new Set(cleanId ? [cleanId] : []);
            let resolvedUserName = fallbackDriverName || '';

            for (const [uid, u] of Object.entries(users)) {
                if (!u) continue;
                const uGlobal = String(u.globalId || '').trim();
                const uId = String(u.id || uid).trim();
                const uNorm = _normName(u.name);
                if ((cleanId && (uid === cleanId || uId === cleanId || uGlobal === cleanId)) ||
                    (normFallback && uNorm && uNorm === normFallback)) {
                    matchedUserIds.add(uid);
                    if (uId) matchedUserIds.add(uId);
                    if (uGlobal) matchedUserIds.add(uGlobal);
                    if (u.name) resolvedUserName = u.name;
                }
            }

            const shifts = fleetData.shifts || {};
            const activeShift = Object.values(shifts).find(s =>
                s && s.status === 'active' && (
                    (s.driverId && matchedUserIds.has(String(s.driverId))) ||
                    (s.driverName && resolvedUserName && _normName(s.driverName) === _normName(resolvedUserName))
                )
            );

            if (activeShift) {
                let vName = activeShift.vehicleName || '';
                if (!vName && activeShift.vehicleId && fleetData.vehicles && fleetData.vehicles[activeShift.vehicleId]) {
                    const v = fleetData.vehicles[activeShift.vehicleId];
                    vName = (v.name || 'Vehículo') + (v.plate ? ` — ${v.plate}` : '');
                }
                return {
                    driverName: activeShift.driverName || resolvedUserName || 'Chofer',
                    vehicleName: vName || 'Unidad de Flota',
                    fleetId: fleetId
                };
            }
        }
    } catch (e) {
        console.warn('⚠️ [SPEED-INFRACTIONS] Error buscando turno activo:', e.message);
    }

    return {
        driverName: fallbackDriverName || 'Chofer',
        vehicleName: 'Unidad de Flota',
        fleetId: DEFAULT_FLEET_ID
    };
}

async function _logSpecialMonitoringEvent({ type, driverId, driverName, vehicleName, fleetId, speed, limit, locationText, lat, lng, mapsUrl, delivery }) {
    if (!_db) return;
    const now = Date.now();
    const targetFleet = fleetId || DEFAULT_FLEET_ID;
    const entry = {
        timestamp: now,
        horaAr: _formatArgentinaTime(now),
        type: type || 'event',
        driverId: String(driverId || ''),
        driverName: driverName || 'Chofer',
        vehicleName: vehicleName || 'Unidad de Flota',
        speed: Math.round(Number(speed) || 0),
        limit: limit !== null && limit !== undefined ? Number(limit) : null,
        locationText: locationText || '',
        lat: lat || null,
        lng: lng || null,
        mapsUrl: mapsUrl || '',
        sentWhatsApp: Boolean(delivery && delivery.sentAny),
        sentAdminWa: Boolean(delivery && delivery.adminResult && delivery.adminResult.success),
        sentGroupWa: Boolean(delivery && delivery.groupResult && delivery.groupResult.success)
    };
    try {
        await _db.ref(`fleets/${targetFleet}/special_monitoring_logs`).push(entry);
    } catch (e) {
        console.warn('⚠️ [SPECIAL-MONITORING] Error guardando evento:', e.message);
    }
}

/**
 * Reporta una infracción de fotomulta por WhatsApp y la almacena en Firebase
 */
async function reportInfraction({ driverId, driverName, radar, speed, source = 'monitor', lat = null, lng = null }) {
    if (!radar || !driverId) return { ok: false, reason: 'missing_params' };

    const speedNum = parseFloat(speed) || 0;
    const limitVal = Number(radar.maxSpeed ?? radar.limit ?? 40);
    if (Math.round(speedNum) <= limitVal) {
        return { ok: false, reason: 'within_speed_limit' };
    }

    const specialCfg = getSpecialMonitoringConfig(driverId, driverName);
    const radarId = radar.id || radar.name;
    const cooldownKey = `${driverId}_${radarId}`;
    const now = Date.now();
    const effectiveCooldownMs = specialCfg
        ? (specialCfg.radarCooldownSec || 90) * 1000
        : INFRACTION_COOLDOWN_MS;

    const lastAlert = _recentInfractions.get(cooldownKey) || 0;
    if (now - lastAlert < effectiveCooldownMs) {
        return { ok: false, reason: 'in_cooldown' };
    }
    _recentInfractions.set(cooldownKey, now);

    const resolved = await resolveDriverAndVehicle(driverId, driverName);
    const finalDriverName = resolved.driverName;
    const finalVehicleName = resolved.vehicleName;
    const fleetId = resolved.fleetId || DEFAULT_FLEET_ID;

    const enrichedRadar = {
        ...radar,
        limit: limitVal,
        maxSpeed: limitVal,
        lat: radar.lat ?? lat,
        lng: radar.lng ?? lng
    };

    const messageText = formatInfractionMessage(finalDriverName, finalVehicleName, enrichedRadar, speedNum, {
        isSpecialMonitoring: Boolean(specialCfg),
        timestamp: now
    });
    console.log(`🚨 [SPEED-INFRACTION] ${specialCfg ? '[SEGUIMIENTO ESPECIAL] ' : ''}${finalDriverName} (${finalVehicleName}) a ${Math.round(speedNum)} km/h (máx ${limitVal}) en ${enrichedRadar.name}`);

    const delivery = await _dispatchWhatsAppAlert(messageText, specialCfg ? {
        sendToTrabajoGroup: specialCfg.notifyTrabajoGroup,
        sendToAdminDirect: specialCfg.notifyAdminDirect
    } : {});

    console.log(`📤 [SPEED-INFRACTION] WhatsApp -> group=${delivery.groupResult?.success === true} | admin=${delivery.adminResult?.success === true}`);

    if (_db) {
        try {
            const infractionLog = {
                timestamp: now,
                horaAr: _formatArgentinaTime(now),
                driverId: String(driverId),
                driverName: finalDriverName,
                vehicleName: finalVehicleName,
                radarId: enrichedRadar.id || null,
                radarName: enrichedRadar.name || null,
                radarAddress: enrichedRadar.address || null,
                lat: enrichedRadar.lat || null,
                lng: enrichedRadar.lng || null,
                speed: speedNum,
                speedLimit: limitVal,
                source: source,
                isSpecialMonitoring: Boolean(specialCfg),
                targetGroup: delivery.groupJid,
                targetAdmin: delivery.adminPhone,
                sentWhatsApp: delivery.sentAny === true,
                sentGroupWa: delivery.groupResult?.success === true,
                sentAdminWa: delivery.adminResult?.success === true
            };

            await _db.ref('speed_infractions').push(infractionLog);
            await _db.ref(`fleets/${fleetId}/speed_infractions`).push(infractionLog);

            if (specialCfg) {
                await _logSpecialMonitoringEvent({
                    type: 'radar_infraction',
                    driverId,
                    driverName: finalDriverName,
                    vehicleName: finalVehicleName,
                    fleetId,
                    speed: speedNum,
                    limit: limitVal,
                    locationText: enrichedRadar.name || enrichedRadar.address || 'Fotomulta',
                    lat: enrichedRadar.lat || lat,
                    lng: enrichedRadar.lng || lng,
                    mapsUrl: (enrichedRadar.lat && enrichedRadar.lng) ? `https://www.google.com/maps?q=${enrichedRadar.lat},${enrichedRadar.lng}` : '',
                    delivery
                });
            }
        } catch (fe) {
            console.warn('⚠️ [SPEED-INFRACTIONS] Error guardando log en Firebase:', fe.message);
        }
    }

    return {
        ok: true,
        message: messageText,
        waResult: delivery.groupResult || delivery.adminResult,
        delivery
    };
}

/**
 * Calcula el rumbo (bearing) geodésico de un punto A a un punto B en grados (0-360)
 */
function calculateBearing(lat1, lon1, lat2, lon2) {
    const toRad = deg => deg * Math.PI / 180;
    const toDeg = rad => rad * 180 / Math.PI;
    const dLon = toRad(lon2 - lon1);
    const y = Math.sin(dLon) * Math.cos(toRad(lat2));
    const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
              Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
    let brng = toDeg(Math.atan2(y, x));
    return (brng + 360) % 360;
}

/**
 * Evalúa la posición y velocidad actual de un chofer contra:
 * 1) Todos los radares/fotomultas oficiales (con interpolación de segmento prev -> curr).
 * 2) Reglas adicionales de Seguimiento Especial (velocidad general alta + pasada por radar).
 */
async function checkPosition({ driverId, driverName, lat, lng, speed, heading, source = 'gps', timestamp = null }) {
    if (!driverId || !lat || !lng || isNaN(lat) || isNaN(lng)) return;
    const now = Date.now();
    const posTs = Number(timestamp) || now;
    // Ignorar posiciones viejas (> 2 min) que lleguen por snapshot inicial al arrancar el servidor
    if (now - posTs > 2 * 60 * 1000) return;

    const speedNum = parseFloat(speed) || 0;
    const prev = _lastDriverPoint.get(String(driverId)) || null;

    // Determinar si el punto previo forma un segmento continuo válido (<= 35s y <= 650m)
    let useSegment = false;
    let inferredHeading = (typeof heading === 'number' && !isNaN(heading) && heading >= 0) ? heading : null;
    if (prev && (now - prev.ts) <= 35000) {
        const segLen = getDistanceMeters(prev.lat, prev.lng, lat, lng);
        if (segLen >= 5 && segLen <= 650) {
            useSegment = true;
            if (inferredHeading === null || inferredHeading === 0) {
                inferredHeading = calculateBearing(prev.lat, prev.lng, lat, lng);
            }
        }
    }

    _lastDriverPoint.set(String(driverId), {
        lat,
        lng,
        speed: speedNum,
        heading: inferredHeading,
        ts: now
    });

    const specialCfg = getSpecialMonitoringConfig(driverId, driverName);

    // Actualizar resumen en vivo del chofer bajo Seguimiento Especial
    if (specialCfg && _db && speedNum > 0) {
        const statsKey = specialCfg.driverId || String(driverId);
        const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(now));
        _db.ref(`app_config/special_monitoring/drivers/${statsKey}/live`).update({
            lastSpeed: Math.round(speedNum),
            lastLat: lat,
            lastLng: lng,
            lastSeenAt: now,
            dayKey
        }).catch(() => {});
    }

    // 1. Alerta de exceso de velocidad GENERAL para choferes en Seguimiento Especial (incluso sin cámara)
    if (specialCfg && speedNum > specialCfg.maxGeneralSpeedKmh && speedNum < 220) {
        const prevConsec = _consecutiveOverspeed.get(String(driverId)) || { count: 0, ts: 0 };
        const count = (now - prevConsec.ts <= 30000) ? (prevConsec.count + 1) : 1;
        _consecutiveOverspeed.set(String(driverId), { count, ts: now });

        // Disparar tras 2 lecturas seguidas > límite general O 1 lectura con exceso fuerte (>= +12 km/h)
        const severeSpike = speedNum >= (specialCfg.maxGeneralSpeedKmh + 12);
        if (count >= 2 || severeSpike) {
            const lastGen = _recentGeneralSpeed.get(String(driverId)) || 0;
            const genCooldownMs = (specialCfg.generalSpeedCooldownSec || 180) * 1000;
            if (now - lastGen >= genCooldownMs) {
                _recentGeneralSpeed.set(String(driverId), now);
                const resolved = await resolveDriverAndVehicle(driverId, driverName || specialCfg.driverName);
                const horaAr = _formatArgentinaTime(now);
                const mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
                const msg =
                    `🎯⚡ *SEGUIMIENTO ESPECIAL — EXCESO DE VELOCIDAD*\n\n` +
                    `👤 *Chofer:* ${resolved.driverName}\n` +
                    `🚗 *Unidad:* ${resolved.vehicleName}\n` +
                    `⚡ *Velocidad:* ${Math.round(speedNum)} km/h (Límite vigilancia: ${specialCfg.maxGeneralSpeedKmh} km/h)\n` +
                    `🕒 *Hora:* ${horaAr}\n` +
                    `📍 *Ubicación exacta:* ${mapsUrl}`;

                const delivery = await _dispatchWhatsAppAlert(msg, {
                    sendToTrabajoGroup: specialCfg.notifyTrabajoGroup,
                    sendToAdminDirect: specialCfg.notifyAdminDirect
                });
                await _logSpecialMonitoringEvent({
                    type: 'general_overspeed',
                    driverId,
                    driverName: resolved.driverName,
                    vehicleName: resolved.vehicleName,
                    fleetId: resolved.fleetId || DEFAULT_FLEET_ID,
                    speed: speedNum,
                    limit: specialCfg.maxGeneralSpeedKmh,
                    locationText: `Velocidad alta (${Math.round(speedNum)} km/h)`,
                    lat,
                    lng,
                    mapsUrl,
                    delivery
                });
            }
        }
    } else if (specialCfg && speedNum <= (specialCfg.maxGeneralSpeedKmh - 5)) {
        _consecutiveOverspeed.delete(String(driverId));
    }

    // Si está detenido o va a paso de hombre (< 15 km/h), no evaluar radares
    if (speedNum < 15 && !(useSegment && prev && prev.speed >= 15)) return;

    const PROXIMITY_METERS = 38;

    for (const radar of _staticRadars) {
        const maxSpeed = Number(radar.maxSpeed ?? radar.limit ?? 40);
        const pointDist = getDistanceMeters(lat, lng, radar.lat, radar.lng);
        const segDist = useSegment
            ? pointToSegmentDistanceMeters(radar.lat, radar.lng, prev.lat, prev.lng, lat, lng)
            : pointDist;
        const effectiveDist = Math.min(pointDist, segDist);

        if (effectiveDist > PROXIMITY_METERS) continue;

        // Velocidad efectiva en el cruce del radar (si el cruce ocurrió entre prev y curr)
        const crossingSpeed = (useSegment && segDist < pointDist && prev && (now - prev.ts) <= 20000 && prev.speed < 180)
            ? Math.max(speedNum, prev.speed)
            : speedNum;

        const isOverspeed = Math.round(crossingSpeed) > maxSpeed;
        const wantPassNotice = Boolean(specialCfg && specialCfg.alertEveryRadarPass && !isOverspeed);
        if (!isOverspeed && !wantPassNotice) continue;

        // Validar corredor vectorial si hay rumbo confiable
        if (inferredHeading !== null && !isNaN(inferredHeading) && inferredHeading >= 0) {
            if (Array.isArray(radar.validHeadings) && radar.validHeadings.length > 0) {
                const matchesRoad = radar.validHeadings.some(h => {
                    let diff = Math.abs(inferredHeading - h) % 360;
                    if (diff > 180) diff = 360 - diff;
                    return diff <= 35;
                });
                if (!matchesRoad) continue;
            }
            if (typeof radar.minParallelLng === 'number' && Number.isFinite(radar.minParallelLng)) {
                let diffNorth = Math.abs(inferredHeading - 0) % 360;
                if (diffNorth > 180) diffNorth = 360 - diffNorth;
                let diffSouth = Math.abs(inferredHeading - 180) % 360;
                if (diffSouth > 180) diffSouth = 360 - diffSouth;
                if ((diffNorth <= 45 || diffSouth <= 45) && lng < radar.minParallelLng) {
                    continue;
                }
            }
            if (!useSegment) {
                const targetBearing = calculateBearing(lat, lng, radar.lat, radar.lng);
                let angleDiff = Math.abs(inferredHeading - targetBearing) % 360;
                if (angleDiff > 180) angleDiff = 360 - angleDiff;
                const crossTrack = pointDist * Math.abs(Math.sin(angleDiff * Math.PI / 180));
                if (crossTrack > 35.0) continue;
            }
        }

        if (isOverspeed) {
            await reportInfraction({
                driverId,
                driverName,
                radar,
                speed: crossingSpeed,
                source: (useSegment && segDist < pointDist) ? `${source}_segment` : source,
                lat,
                lng
            });
            break;
        } else if (wantPassNotice) {
            const passKey = `${driverId}_${radar.id || radar.name}`;
            const lastPass = _recentRadarPass.get(passKey) || 0;
            if (now - lastPass >= 3 * 60 * 1000) {
                _recentRadarPass.set(passKey, now);
                const resolved = await resolveDriverAndVehicle(driverId, driverName || specialCfg.driverName);
                const horaAr = _formatArgentinaTime(now);
                const mapsUrl = `https://www.google.com/maps?q=${radar.lat},${radar.lng}`;
                const msg =
                    `🎯📷 *SEGUIMIENTO ESPECIAL — PASADA POR FOTOMULTA (EN REGLA)*\n\n` +
                    `👤 *Chofer:* ${resolved.driverName}\n` +
                    `🚗 *Unidad:* ${resolved.vehicleName}\n` +
                    `📍 *Cámara:* ${radar.name}\n` +
                    `✅ *Velocidad:* ${Math.round(crossingSpeed)} km/h (Máx: ${maxSpeed} km/h)\n` +
                    `🕒 *Hora:* ${horaAr}\n` +
                    `🗺️ ${mapsUrl}`;
                const delivery = await _dispatchWhatsAppAlert(msg, {
                    sendToTrabajoGroup: specialCfg.notifyTrabajoGroup,
                    sendToAdminDirect: specialCfg.notifyAdminDirect
                });
                await _logSpecialMonitoringEvent({
                    type: 'radar_pass',
                    driverId,
                    driverName: resolved.driverName,
                    vehicleName: resolved.vehicleName,
                    fleetId: resolved.fleetId || DEFAULT_FLEET_ID,
                    speed: crossingSpeed,
                    limit: maxSpeed,
                    locationText: radar.name || 'Fotomulta',
                    lat: radar.lat,
                    lng: radar.lng,
                    mapsUrl,
                    delivery
                });
            }
            break;
        }
    }
}

/**
 * Actualizar o agregar un chofer a Seguimiento Especial
 */
async function upsertSpecialMonitoringDriver(input = {}) {
    const cleanId = String(input.driverId || '').trim();
    if (!cleanId) throw new Error('driverId requerido');

    const existing = _specialMonitoringDrivers[cleanId] || {};
    const merged = _sanitizeMonitoringDriver(cleanId, {
        ...existing,
        ...input,
        driverId: cleanId,
        updatedAt: Date.now()
    });
    _specialMonitoringDrivers[cleanId] = merged;

    if (_db) {
        await _db.ref(`app_config/special_monitoring/drivers/${cleanId}`).set(merged);
        await _db.ref(`fleets/${DEFAULT_FLEET_ID}/special_monitoring/drivers/${cleanId}`).set(merged).catch(() => {});
        await _db.ref('app_config/special_monitoring/updatedAt').set(Date.now()).catch(() => {});
    }
    return merged;
}

async function updateInfractionAlertSettings(input = {}) {
    const next = {
        sendToTrabajoGroup: input.sendToTrabajoGroup !== undefined ? Boolean(input.sendToTrabajoGroup) : _infractionAlertSettings.sendToTrabajoGroup,
        sendToAdminDirect: input.sendToAdminDirect !== undefined ? Boolean(input.sendToAdminDirect) : _infractionAlertSettings.sendToAdminDirect,
        adminPhone: input.adminPhone ? String(input.adminPhone).replace(/[^0-9]/g, '') : _infractionAlertSettings.adminPhone,
        updatedAt: Date.now()
    };
    _infractionAlertSettings = next;
    if (_db) {
        await _db.ref('app_config/infraction_alerts').set(next);
    }
    return next;
}

/**
 * Método de prueba manual para verificar envío de fotomulta / Seguimiento Especial por WhatsApp
 */
async function testInfraction(testDriverName = 'Nicolas', testVehicleName = 'Chevrolet Prisma LTZ (03) — AB301IT', radarIndex = 0, speed = 58, opts = {}) {
    const radar = _staticRadars[radarIndex] || {
        id: 'radar_test',
        name: 'España y San Lorenzo',
        lat: -32.942635,
        lng: -60.645948,
        limit: 40,
        maxSpeed: 40
    };

    const isSpecial = opts.isSpecialMonitoring !== undefined
        ? Boolean(opts.isSpecialMonitoring)
        : Boolean(getSpecialMonitoringConfig(opts.driverId || '', testDriverName));

    const messageText = `🧪 *[PRUEBA DE SISTEMA — AVISOS ACTIVOS]*\n` + formatInfractionMessage(testDriverName, testVehicleName, radar, speed, {
        isSpecialMonitoring: isSpecial
    });

    console.log(`🧪 [TEST-INFRACTION] Enviando prueba (special=${isSpecial}):\n${messageText}`);
    const delivery = await _dispatchWhatsAppAlert(messageText, opts);
    return {
        success: delivery.sentAny,
        message: messageText,
        delivery
    };
}

module.exports = {
    init,
    checkPosition,
    reportInfraction,
    testInfraction,
    parseRadarAddress,
    formatInfractionMessage,
    pointToSegmentDistanceMeters,
    getDistanceMeters,
    getTrabajoGroupJid,
    resolveDriverAndVehicle,
    getSpecialMonitoringConfig,
    upsertSpecialMonitoringDriver,
    updateInfractionAlertSettings,
    getSpecialMonitoringDrivers: () => ({ ..._specialMonitoringDrivers }),
    getInfractionAlertSettings: () => ({ ..._infractionAlertSettings }),
    getRadars: () => _staticRadars
};
