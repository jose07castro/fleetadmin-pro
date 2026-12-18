/**
 * services/speedAudit.js
 *
 * Auditoría de Velocidad para Turnos Finalizados (Solo Administrador) +
 * Grabador periódico de recorrido GPS (cada 12s durante turnos activos).
 *
 * 100% gratuito usando OpenStreetMap (Overpass API + Nominatim fallback).
 * Categorías y límites con tolerancia +5 km/h:
 *   - Calles: 40 km/h (exceso > 45 km/h)
 *   - Avenidas: 60 km/h (exceso > 65 km/h)
 *   - Rutas / Autopistas: 100 km/h (exceso > 105 km/h)
 */

const axios = require('axios');

const OVERPASS_MIRRORS = [
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://lz4.overpass-api.de/api/interpreter'
];

const CATEGORY_CONFIG = {
    calles: { label: 'Calle', pluralLabel: 'Calles', limit: 40, toleranceLimit: 45 },
    avenidas: { label: 'Avenida', pluralLabel: 'Avenidas', limit: 60, toleranceLimit: 65 },
    rutas: { label: 'Ruta / Autopista', pluralLabel: 'Rutas / Autopistas', limit: 100, toleranceLimit: 105 }
};

// Caché en memoria de último bucket guardado por turno (evita escrituras duplicadas)
const _lastSavedBucketByShift = new Map();
// Caché en memoria de clasificación OSM por coordenada redondeada (~11m precisión)
const _osmRoadCache = new Map();

function _haversineMeters(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function _parseTimestampMs(rawTs) {
    if (typeof rawTs === 'number' && isFinite(rawTs)) {
        return rawTs > 1e12 ? rawTs : rawTs * 1000;
    }
    if (typeof rawTs === 'string' && rawTs.trim()) {
        const num = Number(rawTs);
        if (!isNaN(num) && isFinite(num)) return num > 1e12 ? num : num * 1000;
        const parsed = Date.parse(rawTs);
        if (!isNaN(parsed)) return parsed;
    }
    return 0;
}

function _formatTimeAr(tsMs) {
    try {
        return new Date(tsMs).toLocaleTimeString('es-AR', {
            timeZone: 'America/Argentina/Buenos_Aires',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
        });
    } catch (_) {
        return new Date(tsMs).toISOString().substring(11, 19);
    }
}

/**
 * Graba punto periódico (~12s) durante un turno activo sin modificar ni interferir con driver_positions.
 */
async function recordFromDriverPosition(db, driverId, pos, getFleetContextFn) {
    if (!db || !driverId || !pos || typeof pos !== 'object') return false;
    const lat = parseFloat(pos.lat);
    const lng = parseFloat(pos.lng);
    if (isNaN(lat) || isNaN(lng) || (Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01)) return false;

    const eventTime = _parseTimestampMs(pos.last_heartbeat || pos.updated_at || pos.timestamp) || Date.now();
    const bucketMs = Math.floor(eventTime / 12000) * 12000;

    let fleetId = pos.fleetId ? String(pos.fleetId).replace(/^fleets\//, '') : '';
    let shiftId = pos.shiftId ? String(pos.shiftId) : '';

    if (pos.shift_status !== 'IN_PROGRESS' && !shiftId) {
        return false;
    }

    if ((!fleetId || !shiftId) && typeof getFleetContextFn === 'function') {
        try {
            const ctx = await getFleetContextFn();
            if (ctx) {
                const active = ctx.activeShiftByDriver && ctx.activeShiftByDriver[String(driverId)];
                if (active) {
                    if (!fleetId && active.fleetId) fleetId = String(active.fleetId);
                    if (!shiftId && active.shiftId) shiftId = String(active.shiftId);
                }
                if (!fleetId && ctx.idToFleet && ctx.idToFleet[String(driverId)]) {
                    fleetId = String(ctx.idToFleet[String(driverId)]);
                }
            }
        } catch (_) {}
    }

    if (!fleetId || !shiftId) return false;

    if (_lastSavedBucketByShift.get(shiftId) === bucketMs) {
        return false;
    }
    _lastSavedBucketByShift.set(shiftId, bucketMs);
    if (_lastSavedBucketByShift.size > 400) {
        const oldest = _lastSavedBucketByShift.keys().next().value;
        _lastSavedBucketByShift.delete(oldest);
    }

    const rawSpeed = parseFloat(pos.speed);
    const speedKmh = (!isNaN(rawSpeed) && rawSpeed >= 0 && rawSpeed <= 210) ? Number(rawSpeed.toFixed(1)) : 0;

    await db.ref(`fleets/${fleetId}/shift_routes/${shiftId}/${bucketMs}`).set({
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        velocidad_kmh: speedKmh,
        timestamp: eventTime,
        turno_id: shiftId
    });
    return true;
}

/**
 * Normaliza cualquier formato histórico o nuevo de puntos GPS y calcula velocidad cuando falta,
 * filtrando saltos irreales de GPS.
 */
function normalizeRoutePoints(rawRoute) {
    if (!rawRoute) return [];
    const list = Array.isArray(rawRoute)
        ? rawRoute
        : Object.entries(rawRoute).map(([k, v]) => (v && typeof v === 'object' ? { ...v, _key: k } : null));

    const rawParsed = [];
    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const lat = parseFloat(item.lat ?? item.latitude);
        const lng = parseFloat(item.lng ?? item.lon ?? item.longitude);
        if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
        if (Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01) continue;

        const ts = _parseTimestampMs(item.timestamp ?? item.ts ?? item.time ?? item.createdAt ?? item._key);
        if (!ts) continue;

        const explicitSpd = item.velocidad_kmh ?? item.speed_kmh ?? item.speed ?? item.velocidad;
        const parsedSpd = (explicitSpd !== undefined && explicitSpd !== null && explicitSpd !== '')
            ? parseFloat(explicitSpd)
            : null;

        rawParsed.push({
            lat,
            lng,
            timestamp: ts,
            explicitSpeedKmh: (parsedSpd !== null && !isNaN(parsedSpd) && parsedSpd >= 0) ? parsedSpd : null,
            turno_id: item.turno_id || null
        });
    }

    rawParsed.sort((a, b) => a.timestamp - b.timestamp);

    const cleaned = [];
    for (const pt of rawParsed) {
        if (cleaned.length === 0) {
            const firstSpd = (pt.explicitSpeedKmh !== null && pt.explicitSpeedKmh <= 180) ? pt.explicitSpeedKmh : 0;
            cleaned.push({ lat: pt.lat, lng: pt.lng, timestamp: pt.timestamp, velocidad_kmh: Number(firstSpd.toFixed(1)) });
            continue;
        }

        const prev = cleaned[cleaned.length - 1];
        const dtSec = (pt.timestamp - prev.timestamp) / 1000;
        if (dtSec <= 0.5) continue;

        const distMeters = _haversineMeters(prev.lat, prev.lng, pt.lat, pt.lng);
        const impliedKmh = (distMeters / dtSec) * 3.6;

        // Filtrar saltos irreales / teletransportación GPS
        if (impliedKmh > 185 || (distMeters > 1500 && dtSec < 15)) {
            continue;
        }

        let finalSpeed = pt.explicitSpeedKmh;
        if (finalSpeed === null) {
            finalSpeed = impliedKmh;
        } else if (finalSpeed > 185 || (finalSpeed > 80 && impliedKmh < 5 && dtSec >= 8)) {
            // Descartar pico irreal de sensor si el vehículo prácticamente no se movió entre puntos largos
            finalSpeed = impliedKmh;
        }

        cleaned.push({
            lat: pt.lat,
            lng: pt.lng,
            timestamp: pt.timestamp,
            velocidad_kmh: Number(Math.max(0, Math.min(185, finalSpeed)).toFixed(1))
        });
    }

    return cleaned;
}

function classifyOsmWay(way) {
    const tags = (way && way.tags) || {};
    const highway = String(tags.highway || '').toLowerCase();
    const name = String(tags.name || tags.alt_name || '').trim();
    const ref = String(tags.ref || '').trim();
    const displayRoad = [name, ref ? `(${ref})` : ''].filter(Boolean).join(' ').trim() || 'Vía sin nombre';

    // 1. Rutas / Autopistas (100 km/h)
    const isRouteHighway =
        highway === 'motorway' ||
        highway === 'motorway_link' ||
        highway === 'trunk' ||
        highway === 'trunk_link' ||
        /^(RN|RP|AU|A0)/i.test(ref) ||
        /\b(autopista|circunvalaci[oó]n|ruta\s*(nacional|provincial)|ao\s*12|a012)\b/i.test(`${name} ${ref}`);

    if (isRouteHighway) {
        return { category: 'rutas', roadName: displayRoad, ...CATEGORY_CONFIG.rutas };
    }

    // 2. Avenidas (60 km/h)
    const isAvenue =
        highway === 'primary' ||
        highway === 'primary_link' ||
        highway === 'secondary' ||
        highway === 'secondary_link' ||
        /^(av\.?|avenida|bv\.?|bulevar|boulevard)\b/i.test(name);

    if (isAvenue) {
        return { category: 'avenidas', roadName: displayRoad, ...CATEGORY_CONFIG.avenidas };
    }

    // Si OSM trae maxspeed explícito confiable en vía terciaria/urbana
    const rawMax = parseInt(String(tags.maxspeed || ''), 10);
    if (!isNaN(rawMax) && rawMax >= 80) {
        return { category: 'rutas', roadName: displayRoad, ...CATEGORY_CONFIG.rutas };
    }
    if (!isNaN(rawMax) && rawMax >= 55 && rawMax <= 70) {
        return { category: 'avenidas', roadName: displayRoad, ...CATEGORY_CONFIG.avenidas };
    }

    // 3. Calles urbanas (40 km/h)
    return { category: 'calles', roadName: displayRoad, ...CATEGORY_CONFIG.calles };
}

function _pickBestWayForRoad(ways) {
    if (!Array.isArray(ways) || ways.length === 0) return null;
    const priority = {
        motorway: 100, trunk: 95, motorway_link: 90, trunk_link: 85,
        primary: 80, secondary: 75, primary_link: 70, secondary_link: 65,
        tertiary: 60, residential: 50, unclassified: 40, service: 20, living_street: 15
    };
    const named = ways.filter(w => w && w.tags && (w.tags.highway || w.tags.name || w.tags.ref));
    named.sort((a, b) => {
        const pa = priority[String(a.tags.highway || '').toLowerCase()] || 10;
        const pb = priority[String(b.tags.highway || '').toLowerCase()] || 10;
        const ha = a.tags.name ? 5 : 0;
        const hb = b.tags.name ? 5 : 0;
        return (pb + hb) - (pa + ha);
    });
    return named[0] || ways[0];
}

async function resolveOsmRoadAt(lat, lng) {
    const cacheKey = `${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`;
    if (_osmRoadCache.has(cacheKey)) {
        return _osmRoadCache.get(cacheKey);
    }

    const query = `[out:json][timeout:8];way(around:35,${Number(lat).toFixed(6)},${Number(lng).toFixed(6)})["highway"]["highway"!~"footway|cycleway|path|pedestrian|steps"];out tags 8;`;
    let resolved = null;

    for (const mirror of OVERPASS_MIRRORS) {
        try {
            const res = await axios.post(mirror, `data=${encodeURIComponent(query)}`, {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                timeout: 7000
            });
            const els = res.data && Array.isArray(res.data.elements) ? res.data.elements : [];
            const best = _pickBestWayForRoad(els);
            if (best) {
                resolved = classifyOsmWay(best);
                break;
            }
        } catch (_) {}
    }

    // Fallback gratuito a Nominatim si los mirrors de Overpass fallan o no devuelven tag
    if (!resolved) {
        try {
            const nom = await axios.get('https://nominatim.openstreetmap.org/reverse', {
                params: { format: 'jsonv2', lat, lon: lng, zoom: 17 },
                headers: { 'User-Agent': 'FleetAdminPro/1.2 (speed-audit)' },
                timeout: 4500
            });
            const road = nom.data?.address?.road || nom.data?.name || 'Calle urbana';
            resolved = classifyOsmWay({ tags: { name: road, highway: 'residential' } });
        } catch (_) {
            resolved = { category: 'calles', roadName: 'Calle urbana (OSM sin respuesta)', ...CATEGORY_CONFIG.calles };
        }
    }

    if (_osmRoadCache.size > 1500) {
        const oldest = _osmRoadCache.keys().next().value;
        _osmRoadCache.delete(oldest);
    }
    _osmRoadCache.set(cacheKey, resolved);
    return resolved;
}

/**
 * Audita un turno completo y agrupa tramos consecutivos (>45 km/h sostenido, tolerancia +5 km/h).
 */
async function auditShiftRoute({ shiftId, shift = {}, rawRoutePoints }) {
    const points = normalizeRoutePoints(rawRoutePoints);
    if (points.length < 2) {
        return {
            ok: true,
            shiftId: String(shiftId || shift.id || ''),
            driverName: shift.driverName || 'Conductor',
            vehicleName: shift.vehicleName || '',
            startTime: shift.startTime || null,
            endTime: shift.endTime || null,
            hasRouteData: false,
            pointsCount: points.length,
            maxSpeedOverall: points[0]?.velocidad_kmh || 0,
            routePreviewCoords: points.map(p => [Number(p.lng), Number(p.lat)]),
            summary: {
                calles: { count: 0, maxSpeed: 0, limit: 40, toleranceLimit: 45 },
                avenidas: { count: 0, maxSpeed: 0, limit: 60, toleranceLimit: 65 },
                rutas: { count: 0, maxSpeed: 0, limit: 100, toleranceLimit: 105 }
            },
            events: [],
            auditedAt: new Date().toISOString()
        };
    }

    let maxSpeedOverall = 0;
    for (const p of points) {
        if (p.velocidad_kmh > maxSpeedOverall) maxSpeedOverall = p.velocidad_kmh;
    }

    // 1. Detectar segmentos candidatos con velocidad sostenida > 45 km/h (al menos 2 puntos consecutivos)
    const candidateSegments = [];
    let current = [];
    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const prev = current[current.length - 1];
        const gapOk = !prev || ((p.timestamp - prev.timestamp) <= 45000);

        if (p.velocidad_kmh > 45 && gapOk) {
            current.push(p);
        } else {
            if (current.length >= 2) candidateSegments.push(current);
            current = (p.velocidad_kmh > 45) ? [p] : [];
        }
    }
    if (current.length >= 2) candidateSegments.push(current);

    // 2. Clasificar cada tramo en OpenStreetMap y detectar eventos reales (límite + 5 km/h)
    const rawEvents = [];
    for (const seg of candidateSegments) {
        // Muestrear cada ~3 puntos (máx 6 consultas por tramo continuo largo) para detectar cambios Calle <-> Avenida <-> Ruta
        const step = Math.max(1, Math.floor(seg.length / 6));
        const subSlices = [];
        for (let idx = 0; idx < seg.length; idx += step) {
            const chunk = seg.slice(idx, Math.min(seg.length, idx + step));
            if (chunk.length === 0) continue;
            const peakPt = chunk.reduce((best, cur) => (cur.velocidad_kmh > best.velocidad_kmh ? cur : best), chunk[0]);
            const road = await resolveOsmRoadAt(peakPt.lat, peakPt.lng);
            subSlices.push({ chunk, peakPt, road });
        }

        // Agrupar sub-tramos consecutivos de la misma categoría/vía como un único evento
        let grouped = null;
        const flushGroup = () => {
            if (!grouped) return;
            const { category, roadName, limit, toleranceLimit, label, pts } = grouped;
            const peak = pts.reduce((b, c) => (c.velocidad_kmh > b.velocidad_kmh ? c : b), pts[0]);
            if (peak.velocidad_kmh > toleranceLimit) {
                rawEvents.push({
                    timestamp: pts[0].timestamp,
                    timeLabel: _formatTimeAr(pts[0].timestamp),
                    category,
                    categoryLabel: label,
                    roadName,
                    limit,
                    toleranceLimit,
                    maxSpeed: Number(peak.velocidad_kmh.toFixed(1)),
                    excessKmH: Number((peak.velocidad_kmh - limit).toFixed(1)),
                    lat: peak.lat,
                    lng: peak.lng,
                    pointsCount: pts.length,
                    durationSec: Math.max(10, Math.round((pts[pts.length - 1].timestamp - pts[0].timestamp) / 1000))
                });
            }
            grouped = null;
        };

        for (const s of subSlices) {
            if (
                grouped &&
                grouped.category === s.road.category &&
                grouped.roadName === s.road.roadName
            ) {
                grouped.pts.push(...s.chunk);
            } else {
                flushGroup();
                grouped = { ...s.road, pts: [...s.chunk] };
            }
        }
        flushGroup();
    }

    // 3. Consolidar eventos consecutivos cercanos (si comparten categoría y vía a < 60s)
    const events = [];
    for (let i = 0; i < rawEvents.length; i++) {
        const ev = rawEvents[i];
        const prev = events[events.length - 1];
        if (
            prev &&
            prev.category === ev.category &&
            prev.roadName === ev.roadName &&
            (ev.timestamp - prev.timestamp) <= 60000
        ) {
            prev.pointsCount += ev.pointsCount;
            prev.durationSec += ev.durationSec;
            if (ev.maxSpeed > prev.maxSpeed) {
                prev.maxSpeed = ev.maxSpeed;
                prev.excessKmH = ev.excessKmH;
                prev.lat = ev.lat;
                prev.lng = ev.lng;
            }
        } else {
            events.push({ id: `ev_${events.length + 1}`, ...ev });
        }
    }

    // 4. Estadísticas por categoría
    const summary = {
        calles: { count: 0, maxSpeed: 0, limit: 40, toleranceLimit: 45 },
        avenidas: { count: 0, maxSpeed: 0, limit: 60, toleranceLimit: 65 },
        rutas: { count: 0, maxSpeed: 0, limit: 100, toleranceLimit: 105 }
    };

    for (const ev of events) {
        const bucket = summary[ev.category];
        if (!bucket) continue;
        bucket.count += 1;
        if (ev.maxSpeed > bucket.maxSpeed) bucket.maxSpeed = ev.maxSpeed;
    }

    // Downsample preview polyline a máximo 250 coordenadas para mapa ágil
    const stride = Math.max(1, Math.ceil(points.length / 250));
    const routePreviewCoords = points
        .filter((_, idx) => idx % stride === 0 || idx === points.length - 1)
        .map(p => [Number(p.lng.toFixed(5)), Number(p.lat.toFixed(5))]);

    return {
        ok: true,
        shiftId: String(shiftId || shift.id || ''),
        driverName: shift.driverName || 'Conductor',
        vehicleName: shift.vehicleName || '',
        startTime: shift.startTime || null,
        endTime: shift.endTime || null,
        hasRouteData: true,
        pointsCount: points.length,
        maxSpeedOverall: Number(maxSpeedOverall.toFixed(1)),
        routePreviewCoords,
        summary,
        events,
        auditedAt: new Date().toISOString()
    };
}

module.exports = {
    CATEGORY_CONFIG,
    recordFromDriverPosition,
    normalizeRoutePoints,
    classifyOsmWay,
    resolveOsmRoadAt,
    auditShiftRoute
};
