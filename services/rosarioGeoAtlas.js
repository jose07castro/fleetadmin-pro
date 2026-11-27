/* =========================================================================
   FleetAdmin Pro — Motor Unificado de Geocodificación (Rosario y Gran Rosario)
   - Normalizador de alias coloquiales/históricos a nombres oficiales del mapa
   - Resolución real de rangos "Calle A entre Calle B y Calle C" (punto medio < 2 km)
   - Intersecciones exactas con Google Geocoding API (bounding box + anti-centroide)
   - Respaldo inteligente con Overpass API (OpenStreetMap nodos exactos de cruce)
   - Trazabilidad completa por consola: original -> normalizada -> proveedor -> lat/lng
   ========================================================================= */

const axios = require('axios');

const DEFAULT_GOOGLE_API_KEY = process.env.GOOGLE_MAPS_API_KEY || 'AIzaSyCYbKjTGjzumG0hLc8jy0NNapVlBl8wd7g';
const GOOGLE_COOLDOWN_MS = 10 * 60 * 1000;
let _googleDisabledUntil = 0;

// Bounding boxes estrictos y centroides por localidad del Gran Rosario
const CITY_BOUNDS = {
    'Rosario': {
        south: -33.035, west: -60.785, north: -32.855, east: -60.605,
        centroid: { lat: -32.9468, lng: -60.6393 }
    },
    'Villa Gobernador Gálvez': {
        south: -33.070, west: -60.695, north: -32.985, east: -60.585,
        centroid: { lat: -33.0255, lng: -60.6350 }
    },
    'San Lorenzo': {
        south: -32.790, west: -60.790, north: -32.700, east: -60.690,
        centroid: { lat: -32.7461, lng: -60.7331 }
    },
    'Funes': {
        south: -32.962, west: -60.865, north: -32.872, east: -60.765,
        centroid: { lat: -32.9167, lng: -60.8111 }
    },
    'Roldán': {
        south: -32.944, west: -60.955, north: -32.854, east: -60.855,
        centroid: { lat: -32.8989, lng: -60.9061 }
    },
    'Granadero Baigorria': {
        south: -32.895, west: -60.760, north: -32.810, east: -60.665,
        centroid: { lat: -32.8550, lng: -60.7139 }
    },
    'Capitán Bermúdez': {
        south: -32.862, west: -60.765, north: -32.772, east: -60.670,
        centroid: { lat: -32.8167, lng: -60.7167 }
    },
    'Pérez': {
        south: -33.044, west: -60.820, north: -32.954, east: -60.715,
        centroid: { lat: -32.9989, lng: -60.7681 }
    },
    'Pueblo Esther': {
        south: -33.120, west: -60.625, north: -33.025, east: -60.525,
        centroid: { lat: -33.0744, lng: -60.5739 }
    },
    'Arroyo Seco': {
        south: -33.200, west: -60.645, north: -33.105, east: -60.495,
        centroid: { lat: -33.1539, lng: -60.5939 }
    },
    'Alvear': {
        south: -33.135, west: -60.680, north: -33.020, east: -60.580,
        centroid: { lat: -33.0906, lng: -60.6278 }
    },
    'Ibarlucea': {
        south: -32.905, west: -60.845, north: -32.815, east: -60.745,
        centroid: { lat: -32.8589, lng: -60.7961 }
    },
    'Villa Constitución': {
        south: -33.275, west: -60.385, north: -33.180, east: -60.280,
        centroid: { lat: -33.2274, lng: -60.3294 }
    },
    'Carcarañá': {
        south: -32.905, west: -61.195, north: -32.815, east: -61.095,
        centroid: { lat: -32.8601, lng: -61.1448 }
    }
};

const GRAN_ROSARIO_BOUNDS = {
    south: -33.26,
    west: -61.20,
    north: -32.68,
    east: -60.28
};

const CITY_CENTROIDS = Object.fromEntries(
    Object.entries(CITY_BOUNDS).map(([k, v]) => [k, v.centroid])
);

const OVERPASS_MIRRORS = [
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass-api.de/api/interpreter',
    'https://lz4.overpass-api.de/api/interpreter',
    'https://z.overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
];

const _mirrorState = Object.fromEntries(
    OVERPASS_MIRRORS.map(url => [url, { cooldownUntil: 0, lastReqAt: 0, chain: Promise.resolve() }])
);

// Caché en memoria (clave -> { result, timestamp })
const _geoCache = new Map();
const GEO_CACHE_MAX = 1000;
const GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function stripAccents(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function haversineMeters(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = d => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function resolveCanonicalCityName(cityName) {
    if (!cityName || typeof cityName !== 'string') return 'Rosario';
    const norm = stripAccents(cityName);
    if (norm.includes('esther') || norm.includes('shangri')) return 'Pueblo Esther';
    if (norm.includes('arroyo seco') || norm === 'arroyo') return 'Arroyo Seco';
    if (norm.includes('funes')) return 'Funes';
    if (norm.includes('roldan')) return 'Roldán';
    if (norm.includes('san lorenzo')) return 'San Lorenzo';
    if (norm.includes('baigorria')) return 'Granadero Baigorria';
    if (norm.includes('bermudez')) return 'Capitán Bermúdez';
    if (norm.includes('galvez') || norm === 'vgg' || norm.includes('villa gobernador')) return 'Villa Gobernador Gálvez';
    if (norm.includes('perez')) return 'Pérez';
    if (norm.includes('ibarlucea')) return 'Ibarlucea';
    if (norm.includes('alvear')) return 'Alvear';
    if (norm.includes('constitucion')) return 'Villa Constitución';
    if (norm.includes('carcarana')) return 'Carcarañá';
    if (CITY_BOUNDS[cityName]) return cityName;
    return 'Rosario';
}

function getCityBounds(cityName) {
    const canonical = resolveCanonicalCityName(cityName);
    return CITY_BOUNDS[canonical] || CITY_BOUNDS['Rosario'];
}

function getCityCentroid(cityName) {
    return getCityBounds(cityName).centroid;
}

/**
 * Detecta la localidad en texto libre o nombre de grupo sin confundir calles
 * homónimas dentro de Rosario ("San Lorenzo y Corrientes", "Alvear y Mendoza").
 */
function detectCityFromText(text, fallbackCity = 'Rosario') {
    const raw = String(text || '');
    if (!raw.trim()) return resolveCanonicalCityName(fallbackCity);

    // 1. Ciudad explícita tras coma o entre paréntesis al final o en encabezado
    const explicitMatch = raw.match(/(?:,|\()\s*(villa\s+gobernador\s+g[aá]lvez|vgg|san\s+lorenzo|pueblo\s+esther|arroyo\s+seco|granadero\s+baigorria|baigorria|capit[aá]n\s+berm[uú]dez|berm[uú]dez|villa\s+constituci[oó]n|carcara[ñn][aá]|funes|rold[aá]n|p[eé]rez|ibarlucea|alvear|rosario)(?![a-zA-ZáéíóúñÁÉÍÓÚÑüÜ0-9_])/i);
    if (explicitMatch) {
        return resolveCanonicalCityName(explicitMatch[1]);
    }

    const norm = stripAccents(raw);
    if (/\bvilla\s+gobernador\s+galvez\b|\bvgg\b/.test(norm)) return 'Villa Gobernador Gálvez';
    if (/\bpueblo\s+esther\b|\bshangri\b/.test(norm)) return 'Pueblo Esther';
    if (/\barroyo\s+seco\b/.test(norm)) return 'Arroyo Seco';
    if (/\bfunes\b/.test(norm)) return 'Funes';
    if (/\broldan\b/.test(norm)) return 'Roldán';
    if (/\b(?:granadero\s+)?baigorria\b/.test(norm)) return 'Granadero Baigorria';
    if (/\b(?:capitan\s+)?bermudez\b/.test(norm)) return 'Capitán Bermúdez';
    if (/\bvilla\s+constitucion\b/.test(norm)) return 'Villa Constitución';
    if (/\bcarcarana\b/.test(norm)) return 'Carcarañá';
    if (/\bibarlucea\b/.test(norm)) return 'Ibarlucea';
    if (/\b(?:en|hacia|ingreso\s+a|acceso\s+a|entrada\s+a|ruta\s+a|ciudad\s+de)\s+san\s+lorenzo\b/.test(norm)) return 'San Lorenzo';
    if (/\b(?:en|hacia|ingreso\s+a|acceso\s+a|entrada\s+a|ciudad\s+de)\s+alvear\b/.test(norm)) return 'Alvear';
    if (/\b(?:en|hacia|ingreso\s+a|acceso\s+a|entrada\s+a)\s+perez\b|\bperez\b/.test(norm) && !/\bperon\b/.test(norm)) return 'Pérez';

    return resolveCanonicalCityName(fallbackCity);
}

/**
 * Quita sufijos finales ", Rosario, Santa Fe, Argentina" para que no contaminen el último término.
 */
function stripTrailingCitySuffix(text, fallbackCity = 'Rosario') {
    let s = String(text || '').trim();
    let detectedCity = null;

    // Capturar ciudad entre paréntesis al final ej. "(Rosario)"
    const parenCity = s.match(/\(([^()]+)\)\s*$/);
    if (parenCity && /(?:rosario|galvez|vgg|san\s+lorenzo|funes|rold[aá]n|baigorria|berm[uú]dez|esther|arroyo|p[eé]rez|ibarlucea|alvear|constituci[oó]n|carcara[ñn][aá])/i.test(parenCity[1])) {
        detectedCity = detectCityFromText(parenCity[1], fallbackCity);
        s = s.slice(0, parenCity.index).trim();
    }

    // Quitar provincia/país al final si aparecen después de coma
    s = s.replace(/,\s*(?:santa\s+fe\s*,?\s*)?(?:rep[uú]blica\s+)?argentina\s*$/i, '').trim();
    s = s.replace(/,\s*(?:provincia\s+de\s+)?santa\s+fe\s*$/i, '').trim();

    // Capturar localidad tras coma al final
    const commaCity = s.match(/,\s*(rosario|villa\s+gobernador\s+g[aá]lvez|vgg|san\s+lorenzo|pueblo\s+esther|arroyo\s+seco|granadero\s+baigorria|baigorria|capit[aá]n\s+berm[uú]dez|berm[uú]dez|villa\s+constituci[oó]n|carcara[ñn][aá]|funes|rold[aá]n|p[eé]rez|ibarlucea|alvear)\s*$/i);
    if (commaCity) {
        detectedCity = resolveCanonicalCityName(commaCity[1]);
        s = s.slice(0, commaCity.index).trim();
    }

    return {
        streetText: s.replace(/^[,.\-;:/\s]+|[,.\-;:/\s]+$/g, '').trim(),
        city: detectedCity || resolveCanonicalCityName(fallbackCity)
    };
}

/**
 * Limpieza de cadenas viales removiendo encabezados y coletillas descriptivas.
 */
function cleanAddressForGeocoding(text, city = '') {
    if (!text || typeof text !== 'string') return '';
    let s = text.trim();

    // 1. Quitar encabezados y exclamaciones
    s = s.replace(/^(?:atenci[oó]n|alerta|ojo|cuidado)[\s,:!-]+/gi, '');
    s = s.replace(/^(?:est[aá]n\s+(?:parando|haciendo\s+control|apostados)?|hay\s+(?:un\s+)?control\s+(?:en|sobre)?|control\s+en|operativo\s+en)\s+/gi, '');

    // 2. Quitar coletillas de acceso/aproximación al principio
    s = s.replace(/^(?:(?:cerca|pegado|al\s+lado)\s+(?:de(?:l)?|a(?:l)?)\s+(?:la\s+)?)?(?:entrada|ingreso|acceso|salida)\s+(?:a(?:l)?|de(?:l)?)\s+/gi, '');
    s = s.replace(/^(?:cerca|pegado|al\s+lado)\s+de(?:l)?\s+(?:la\s+)?/gi, '');
    s = s.replace(/^(?:frente|en\s+frente)\s+(?:a(?:l)?|de(?:l)?)\s+(?:la\s+|el\s+)?/gi, '');
    s = s.replace(/^(?:a\s+la\s+altura\s+de(?:l)?|a\s+metros\s+de(?:l)?|pasando|llegando\s+a|antes\s+de|camino\s+a|yendo\s+(?:a|hacia)|mano\s+(?:a|hacia)|sentido\s+(?:a|hacia))\s+/gi, '');
    s = s.replace(/^(?:sobre|por|en)\s+/gi, '');

    // 3. Quitar localidad prefijada al inicio (ej. "Rosario, Pellegrini y Corrientes")
    const knownCities = [
        'pueblo esther', 'rosario', 'funes', 'roldan', 'roldán', 'arroyo seco',
        'san lorenzo', 'baigorria', 'granadero baigorria', 'bermudez', 'bermúdez',
        'capitan bermudez', 'capitán bermúdez', 'vgg', 'villa gobernador galvez',
        'villa gobernador gálvez', 'alvear', 'perez', 'pérez', 'ibarlucea',
        'villa constitucion', 'villa constitución'
    ];
    for (const c of knownCities) {
        const cityRegex = new RegExp('^' + c + '(?:\\s+(?:por|sobre|en)|[,;\\s]+)+', 'i');
        if (cityRegex.test(s)) {
            s = s.replace(cityRegex, '').trim();
            break;
        }
    }

    // 4. Quitar landmark previo antes de coma cuando le sigue un cruce claro
    if (/^[^,]+,\s*(.+?\s+(?:[yYeE]|&|entre|e\/)\s+.+)$/i.test(s)) {
        const beforeComma = s.split(',')[0].trim();
        // Solo descartar antes de la coma si NO parece una calle principal ni contiene ciudad al final
        if (!/(?:av\.?|avenida|bv\.?|boulevard|ruta)/i.test(beforeComma) && /\s+(?:[yYeE]|&|entre|e\/)\s+/i.test(s.slice(beforeComma.length + 1))) {
            // Verificar que después de la coma haya calles y no simplemente ", Rosario, Santa Fe"
            const afterComma = s.slice(beforeComma.length + 1).trim();
            if (!/^(?:rosario|santa\s+fe|argentina|villa\s+gobernador|san\s+lorenzo|funes)/i.test(afterComma)) {
                s = afterComma;
            }
        }
    }

    // 5. Podar coletillas operativas posteriores si ya hay cruce o rango "entre"
    if (/\s+(?:[yYeE]|&|entre|e\/)\s+/i.test(s)) {
        s = s.replace(/\s+(?:frente\s+a(?:l)?|en\s+frente\s+de(?:l)?|cerca\s+de(?:l)?|pegado\s+a(?:l)?|al\s+lado\s+de(?:l)?|a\s+metros\s+de(?:l)?|mano\s+(?:a|hacia)\s+[^,]+|sentido\s+(?:a|hacia)\s+[^,]+|parando\s+[^,]+|con\s+(?:conos|gr[uú]a|motos)[^,]*)[\s\S]*$/i, '');
    }

    // 6. Unificar conectores de esquina
    s = s.replace(/\s+(?:cruce\s+con|esquina|esq\.?)\s+/gi, ' y ');
    s = s.replace(/\s+(?:a\s+la\s+altura\s+de(?:l)?|altura)\s+/gi, ' y ');

    // 7. Limpieza de signos sueltos
    s = s.replace(/^[,.\-;:/\s]+|[,.\-;:/\s]+$/g, '').trim();
    return s;
}

/**
 * Normalizador de Alias Locales (Rosario y Gran Rosario).
 * Convierte nombres coloquiales o antiguos al nombre oficial del mapa sin duplicar prefijos.
 */
function normalizeRosarioStreets(text) {
    if (!text || typeof text !== 'string') return text || '';
    let s = text.trim();

    // 1. "Godoy" / "Av. Godoy" y "Perón" -> "Av. Presidente Perón" (preservando "Eva Perón" y "Godoy Cruz")
    s = s.replace(/\b(?:(?:av\.?|avenida|bv\.?|bvar\.?|boulevard)\s+)?godoy\b(?!\s+cruz\b)/gi, 'Av. Presidente Perón');
    s = s.replace(/(?:(eva|evita|mar[ií]a\s+eva)\s+)?\b(?:(?:av\.?|avenida)\s+)?(?:(?:presidente|pte\.?)\s+)?per[oó]n\b/gi, (m, evaPrefix) => {
        return evaPrefix ? 'Av. Eva Perón' : 'Av. Presidente Perón';
    });

    // 2. "27" / "27 de febrero" -> "Av. 27 de Febrero"
    s = s.replace(/\b(?:(?:av\.?|avenida|bv\.?|bvar\.?|boulevard)\s+)?27\s+de\s+febrero\b/gi, 'Av. 27 de Febrero');
    s = s.replace(/(^|(?:\b(?:y|e|entre|e\/|sobre|por|en|esq\.?|esquina|av\.?|avenida)\s+)|(?:,\s*))(?:(?:av\.?|avenida)\s+)?27\b(?!\s*(?:de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)|\d))/gi, '$1Av. 27 de Febrero');

    // 3. "Ovidio" / "Ovidio Lagos" / "Lagos" -> "Av. Ovidio Lagos"
    s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?(?:ovidio(?:\s+lagos)?|lagos)\b(?!\s+(?:del\s+sur|moreno))/gi, 'Av. Ovidio Lagos');

    // 4. "Pellegrini" / "Pelle" -> "Av. Pellegrini"
    s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?pelle(?:grini)?\b/gi, 'Av. Pellegrini');

    // 5. "Circunvalación" / "Circunvalacion" -> "Av. de Circunvalación 25 de Mayo"
    s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?(?:de\s+)?circunvalaci[oó]n(?:\s+25\s+de\s+mayo)?\b/gi, 'Av. de Circunvalación 25 de Mayo');

    // 6. "Alberdi" -> "Av. Alberdi"
    s = s.replace(/(?:(plaza|barrio|pueblo)\s+)?\b(?:(?:av\.?|avenida|bv\.?|bvar\.?)\s+)?alberdi\b/gi, (m, ctx) => {
        return ctx ? m : 'Av. Alberdi';
    });

    // 7. "Rondeau" -> "Bv. Rondeau"
    s = s.replace(/\b(?:(?:bv\.?|bvar\.?|boulevard|av\.?|avenida)\s+)?rondeau\b/gi, 'Bv. Rondeau');

    // 8. "Oroño" / "Orono" -> "Bv. Oroño"
    s = s.replace(/\b(?:(?:bv\.?|bvar\.?|boulevard|av\.?|avenida)\s+)?oro[ñn]o\b/gi, 'Bv. Oroño');

    // 9. "Seguí" / "Segui" -> "Bv. Seguí" (cuidado: "í" no es ASCII \w para \b en JS)
    s = s.replace(/\b(?:(?:bv\.?|bvar\.?|boulevard|av\.?|avenida)\s+)?segu[ií](?![a-zA-ZáéíóúñÁÉÍÓÚÑüÜ0-9_])/gi, 'Bv. Seguí');

    // 10. "Uriburu" -> "Av. Uriburu"
    s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?uriburu\b/gi, 'Av. Uriburu');

    // 11. "San Martín" -> "Av. San Martín" (preservar "Puerto General San Martín" y "Plaza San Martín")
    s = s.replace(/(?:(puerto\s+(?:general\s+|gral\.?\s+)?|plaza\s+))?\b(?:(?:av\.?|avenida)\s+)?san\s+mart[ií]n\b/gi, (m, prefix) => {
        return prefix ? m : 'Av. San Martín';
    });

    // Otros corredores frecuentes de Rosario
    s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?(?:jorge\s+)?newbery\b/gi, 'Av. Jorge Newbery');
    s = s.replace(/\b(?:(?:bv\.?|bvar\.?|boulevard|av\.?|avenida)\s+)?avellaneda\b/gi, 'Bv. Avellaneda');
    s = s.replace(/\barizona\b/gi, 'Av. Arijón');
    s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?arij[oó]n\b/gi, 'Av. Arijón');
    s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?francia\b/gi, 'Av. Francia');
    s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?belgrano\b/gi, 'Av. Belgrano');
    s = s.replace(/\b(?:(?:av\.?|avenida)\s+)?wheelwright\b/gi, 'Av. Wheelwright');
    s = s.replace(/\bgalvez\b/gi, 'Gálvez');
    s = s.replace(/\b(?:leandro\s+n\.?\s*)?alem\b/gi, 'Alem');

    // Evitar prefijos duplicados por si ya venían combinados
    s = s.replace(/\b(?:Av\.\s+){2,}/gi, 'Av. ');
    s = s.replace(/\b(?:Bv\.\s+){2,}/gi, 'Bv. ');

    return s.replace(/\s+/g, ' ').trim();
}

/**
 * Protege nombres compuestos con "y" interna antes de dividir intersecciones.
 */
function protectCompoundStreets(str) {
    return str
        .replace(/\bbat(?:l|t)le\s+y\s+ord[oó][ñn]ez\b/gi, 'Batlle__Y__Ordonez')
        .replace(/\bortega\s+y\s+gasset\b/gi, 'Ortega__Y__Gasset');
}

function restoreCompoundStreets(str) {
    return str
        .replace(/Batlle__Y__Ordonez/g, 'Batlle y Ordóñez')
        .replace(/Ortega__Y__Gasset/g, 'Ortega y Gasset');
}

/**
 * Extrae patrón "Calle A entre Calle B y Calle C" limpiando cualquier sufijo de ciudad.
 */
function parseEntrePattern(ubicacion, fallbackCity = 'Rosario') {
    if (!ubicacion || typeof ubicacion !== 'string') return null;
    const { streetText, city } = stripTrailingCitySuffix(ubicacion, fallbackCity);
    const norm = normalizeRosarioStreets(streetText);
    const protectedText = protectCompoundStreets(norm);
    const match = protectedText.match(/^(.+?)\s+(?:entre|e\/)\s+(.+?)\s+(?:[yY]|e\s+(?=[ih]i?))\s+(.+)$/i)
        || protectedText.match(/^(.+?)\s+(?:entre|e\/)\s+(.+?)\s+[yYeE]\s+(.+)$/i);
    if (!match) return null;

    const mainStreet = restoreCompoundStreets(match[1].trim());
    const cross1 = restoreCompoundStreets(match[2].trim());
    const cross2 = restoreCompoundStreets(match[3].trim());
    if (!mainStreet || !cross1 || !cross2) return null;

    return {
        mainStreet,
        cross1,
        cross2,
        city
    };
}

/**
 * Extrae una intersección simple "Calle A y Calle B" o "Calle A & Calle B".
 */
function parseSimpleIntersection(ubicacion, fallbackCity = 'Rosario') {
    if (!ubicacion || typeof ubicacion !== 'string') return null;
    const { streetText, city } = stripTrailingCitySuffix(ubicacion, fallbackCity);
    const norm = normalizeRosarioStreets(streetText);
    const protectedText = protectCompoundStreets(norm);

    const match = protectedText.match(/^(.+?)\s*(?:&|\s+(?:y|esq\.?|esquina)\s+|\s+e\s+(?=[ih]i?))\s*(.+)$/i);
    if (!match) return null;

    const streetA = restoreCompoundStreets(match[1].trim());
    const streetB = restoreCompoundStreets(match[2].trim());
    if (!streetA || !streetB) return null;

    return { streetA, streetB, city };
}

/**
 * Stub de compatibilidad: se eliminaron las tablas manuales erróneas que desviaban pines.
 */
function resolveFromAtlas() {
    return null;
}

function getCachedGeo(key) {
    const entry = _geoCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > GEO_CACHE_TTL_MS) {
        _geoCache.delete(key);
        return null;
    }
    return entry.result;
}

function setCachedGeo(key, result) {
    if (!result || result.isFallbackCentroid) return;
    if (_geoCache.size >= GEO_CACHE_MAX) {
        const oldestKey = _geoCache.keys().next().value;
        _geoCache.delete(oldestKey);
    }
    _geoCache.set(key, { result, timestamp: Date.now() });
}

function makeCacheKey(city, streetA, streetB = '') {
    const c = stripAccents(city);
    const a = stripAccents(streetA);
    const b = stripAccents(streetB);
    if (!b) return `${c}|SINGLE|${a}`;
    return a <= b ? `${c}|INT|${a}|${b}` : `${c}|INT|${b}|${a}`;
}

function isWithinCityBounds(lat, lng, cityBounds, marginDeg = 0.025) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    return lat >= (cityBounds.south - marginDeg) &&
        lat <= (cityBounds.north + marginDeg) &&
        lng >= (cityBounds.west - marginDeg) &&
        lng <= (cityBounds.east + marginDeg);
}

/**
 * Valida una respuesta de Google Geocoding API contra el bounding box y descarta centroides genéricos.
 */
function validateGoogleResult(result, city, requirePrecision = true) {
    if (!result || !result.geometry || !result.geometry.location) {
        return { valid: false, reason: 'missing_geometry' };
    }
    const lat = Number(result.geometry.location.lat);
    const lng = Number(result.geometry.location.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return { valid: false, reason: 'nan_coords' };
    }

    const bounds = getCityBounds(city);
    if (!isWithinCityBounds(lat, lng, bounds, 0.025)) {
        return { valid: false, reason: 'outside_city_bounds' };
    }

    const locType = String(result.geometry.location_type || '').toUpperCase();
    const types = Array.isArray(result.types) ? result.types.map(t => String(t).toLowerCase()) : [];

    const hasPreciseType = types.some(t => ['intersection', 'street_address', 'premise', 'subpremise', 'route', 'establishment', 'point_of_interest'].includes(t));
    const onlyAreaTypes = types.length > 0 && types.every(t => ['locality', 'sublocality', 'sublocality_level_1', 'sublocality_level_2', 'political', 'neighborhood', 'administrative_area_level_1', 'administrative_area_level_2', 'administrative_area_level_3', 'postal_code', 'country'].includes(t));

    if (onlyAreaTypes || (locType === 'APPROXIMATE' && !hasPreciseType)) {
        return { valid: false, reason: 'generic_area_centroid' };
    }

    // Si es intersección esperada, rechazar coincidencia directa con el centroide genérico de la ciudad (< 80m)
    if (requirePrecision && !types.includes('intersection')) {
        const distCentroid = haversineMeters(lat, lng, bounds.centroid.lat, bounds.centroid.lng);
        if (distCentroid < 80) {
            return { valid: false, reason: 'city_centroid_match' };
        }
        if (locType === 'APPROXIMATE' && !types.includes('route')) {
            return { valid: false, reason: 'approximate_non_route' };
        }
    }

    return {
        valid: true,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        locationType: locType,
        types,
        formattedAddress: result.formatted_address || ''
    };
}

/**
 * PROVEEDOR 1: Google Maps Geocoding API con bounding box estricto y anti-centroide.
 */
async function queryGoogleGeocode(query, city, requireIntersectionPrecision = true) {
    if (!DEFAULT_GOOGLE_API_KEY || Date.now() < _googleDisabledUntil) {
        return null;
    }
    const bounds = getCityBounds(city);
    const boundsParam = `${bounds.south},${bounds.west}|${bounds.north},${bounds.east}`;
    const fullQuery = `${query}, ${city}, Santa Fe, Argentina`;
    const gUrl = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(fullQuery)}&bounds=${encodeURIComponent(boundsParam)}&components=${encodeURIComponent('country:AR|administrative_area:Santa Fe')}&language=es&region=AR&key=${encodeURIComponent(DEFAULT_GOOGLE_API_KEY)}`;

    try {
        const res = await axios.get(gUrl, { timeout: 6000 });
        const status = res.data?.status;
        if (status === 'OK' && Array.isArray(res.data.results)) {
            for (const candidate of res.data.results) {
                const check = validateGoogleResult(candidate, city, requireIntersectionPrecision);
                if (check.valid) {
                    return {
                        lat: check.lat,
                        lng: check.lng,
                        approximate: false,
                        provider: 'Google Geocoding API',
                        formattedAddress: check.formattedAddress || `${query}, ${city}`
                    };
                }
                console.warn(`⚠️ [GEO-GOOGLE] Candidato rechazado (${check.reason}) para "${fullQuery}"`);
            }
            return null;
        }

        if (status === 'REQUEST_DENIED' || status === 'OVER_DAILY_LIMIT' || status === 'OVER_QUERY_LIMIT') {
            _googleDisabledUntil = Date.now() + GOOGLE_COOLDOWN_MS;
            console.warn(`⚠️ [GEO-GOOGLE] API no disponible (${status}${res.data?.error_message ? ': ' + res.data.error_message : ''}). Activando respaldo Overpass OSM.`);
        }
    } catch (err) {
        console.warn(`⚠️ [GEO-GOOGLE] Error de red: ${err.message}`);
    }
    return null;
}

/**
 * Construye expresión regular POSIX ERE (para Overpass QL) tolerante a tildes/ñ.
 * IMPORTANTE: Overpass usa POSIX ERE, donde "\s" no significa espacio sino "s" literal;
 * siempre usar espacio literal " ".
 */
function buildOsmStreetRegex(streetName) {
    let s = stripAccents(streetName);
    s = s.replace(/^(?:av\.?|avenida|bv\.?|bvar\.?|boulevard|calle|pasaje|pje\.?|diag\.?|diagonal)\s+(?:de\s+)?/i, '').trim();

    if (/circunvalacion/.test(s)) return 'Circunvalaci[oó]n';
    if (/(?:presidente\s+|pte\.?\s+)?peron\b|\bgodoy\b/.test(s) && !/eva\s+peron/.test(s)) {
        return '(Presidente Per[oó]n|Per[oó]n|Godoy)';
    }
    if (/eva\s+peron/.test(s)) return 'Eva Per[oó]n';
    if (/27\s+de\s+febrero/.test(s)) return '27 de Febrero';
    if (/ovidio\s+lagos/.test(s)) return 'Ovidio Lagos';
    if (/san\s+martin/.test(s)) return 'San Mart[ií]n';
    if (/orono/.test(s)) return 'Oro[ñn]o';
    if (/segui/.test(s)) return 'Segu[ií]';
    if (/^francia$/.test(s)) return 'Francia';
    if (/^pellegrini$/.test(s)) return 'Pellegrini';
    if (/^alberdi$/.test(s)) return 'Alberdi';
    if (/^rondeau$/.test(s)) return 'Rondeau';
    if (/^uriburu$/.test(s)) return 'Uriburu';
    if (/^avellaneda$/.test(s)) return 'Avellaneda';
    if (/newbery/.test(s)) return 'Newbery';
    if (/arijon/.test(s)) return 'Arij[oó]n';
    if (/bat(?:l|t)le/.test(s)) return 'Batlle y Ord[oó][ñn]ez';
    if (/^cordoba$/.test(s)) return 'C[oó]rdoba';
    if (/^entre\s+rios$/.test(s)) return 'Entre R[ií]os';
    if (/^espana$/.test(s)) return 'Espa[ñn]a';

    // Escapar metacaracteres POSIX y tolerar vocales con tilde y ñ
    const accentMap = {
        a: '[aá]', e: '[eé]', i: '[ií]', o: '[oó]', u: '[uúü]', n: '[nñ]'
    };
    let escaped = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    escaped = escaped.replace(/[aeioun]/g, ch => accentMap[ch] || ch);
    escaped = escaped.replace(/\s+/g, ' ');
    return escaped;
}

/**
 * Ejecuta una consulta Overpass serializando por mirror y respetando cooldown breve (10s) para evitar HTTP 429.
 */
async function postOverpassSequential(overpassQL, timeoutMs = 12000) {
    const now = Date.now();
    const healthy = OVERPASS_MIRRORS.filter(url => (_mirrorState[url]?.cooldownUntil || 0) <= now);
    const list = (healthy.length > 0 ? healthy : OVERPASS_MIRRORS).slice(0, 2);

    const headers = {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'Accept': 'application/json',
        'User-Agent': 'FleetAdminPro/1.2.252 (Rosario Traffic Geocoder)'
    };

    for (const url of list) {
        const st = _mirrorState[url];
        let resData = null;
        let mirrorFailed = false;
        const job = st.chain.then(async () => {
            const elapsed = Date.now() - (st.lastReqAt || 0);
            if (elapsed < 1500) {
                await new Promise(r => setTimeout(r, 1500 - elapsed));
            }
            st.lastReqAt = Date.now();
            try {
                const res = await axios.post(url, `data=${encodeURIComponent(overpassQL)}`, {
                    headers,
                    timeout: timeoutMs
                });
                if (res.data && Array.isArray(res.data.elements)) {
                    st.cooldownUntil = 0;
                    resData = res.data.elements;
                } else {
                    mirrorFailed = true;
                }
            } catch (err) {
                mirrorFailed = true;
                const code = err.response?.status;
                if (code === 429 || code === 502 || code === 504 || err.code === 'ECONNABORTED') {
                    st.cooldownUntil = Date.now() + 10000;
                }
                console.warn(`⚠️ [GEO-OVERPASS] Mirror ${url.split('/')[2]} falló (${code || err.message})`);
            }
        });
        st.chain = job.catch(() => {});
        await job;
        if (!mirrorFailed && resData) {
            return { mirror: url, elements: resData };
        }
    }
    return null;
}

/**
 * Agrupa los nodos devueltos por Overpass en el clúster más denso (< 150m)
 * para obtener el centro exacto de cruces de avenidas doble mano sin dispersión por homonimia.
 */
function pickClusterCentroid(elements) {
    const pts = (elements || []).filter(e => Number.isFinite(e?.lat) && Number.isFinite(e?.lon));
    if (pts.length === 0) return null;
    if (pts.length === 1) return { lat: Number(pts[0].lat.toFixed(6)), lng: Number(pts[0].lon.toFixed(6)), nodeCount: 1 };

    let bestCluster = [pts[0]];
    for (const anchor of pts) {
        const cluster = pts.filter(p => haversineMeters(anchor.lat, anchor.lon, p.lat, p.lon) <= 150);
        if (cluster.length > bestCluster.length) {
            bestCluster = cluster;
        }
    }

    const lat = bestCluster.reduce((acc, p) => acc + p.lat, 0) / bestCluster.length;
    const lng = bestCluster.reduce((acc, p) => acc + p.lon, 0) / bestCluster.length;
    return {
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        nodeCount: bestCluster.length
    };
}

/**
 * PROVEEDOR 2: Overpass API (OpenStreetMap) — Nodo exacto de intersección entre dos vías.
 */
async function queryOverpassIntersection(streetA, streetB, city = 'Rosario') {
    const bounds = getCityBounds(city);
    // Pequeña holgura de 0.01° para avenidas limítrofes (ej. Circunvalación / Arroyo Saladillo)
    const bbox = `${(bounds.south - 0.01).toFixed(4)},${(bounds.west - 0.01).toFixed(4)},${(bounds.north + 0.01).toFixed(4)},${(bounds.east + 0.01).toFixed(4)}`;
    const reA = buildOsmStreetRegex(streetA);
    const reB = buildOsmStreetRegex(streetB);
    if (!reA || !reB) return null;

    // Paso A: Nodos compartidos exactos (mismo nivel)
    const qExact = `[out:json][timeout:11][bbox:${bbox}];
way["highway"]["name"~"${reA}",i]->.w1;
way["highway"]["name"~"${reB}",i]->.w2;
node(w.w1)(w.w2);
out qt;`;

    const resExact = await postOverpassSequential(qExact, 12000);
    if (resExact && resExact.elements.length > 0) {
        const center = pickClusterCentroid(resExact.elements);
        if (center && isWithinCityBounds(center.lat, center.lng, bounds, 0.025)) {
            return {
                lat: center.lat,
                lng: center.lng,
                approximate: false,
                provider: `Overpass OSM (${resExact.mirror.split('/')[2]}, exact)`,
                formattedAddress: `${streetA} y ${streetB}, ${city}`
            };
        }
    }

    // Paso B: Cruces a distinto nivel / puentes / colectoras (cálculo en JS con out center qt)
    const qCenter = `[out:json][timeout:14][bbox:${bbox}];
(
  way["highway"]["name"~"${reA}",i];
  way["highway"]["name"~"${reB}",i];
);
out center qt;`;

    const resCenter = await postOverpassSequential(qCenter, 15000);
    if (resCenter && resCenter.elements.length > 0) {
        const jsReA = new RegExp(reA, 'i');
        const jsReB = new RegExp(reB, 'i');
        const waysA = [];
        const waysB = [];
        for (const el of resCenter.elements) {
            const name = el?.tags?.name || '';
            const c = el?.center;
            if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lon)) continue;
            if (jsReA.test(name)) waysA.push(c);
            if (jsReB.test(name)) waysB.push(c);
        }

        const closePairs = [];
        let minDist = Infinity;
        for (const a of waysA) {
            for (const b of waysB) {
                if (Math.abs(a.lat - b.lat) > 0.006 || Math.abs(a.lon - b.lon) > 0.006) continue;
                const d = haversineMeters(a.lat, a.lon, b.lat, b.lon);
                if (d <= 500) {
                    if (d < minDist) minDist = d;
                    closePairs.push({ d, lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 });
                }
            }
        }

        if (closePairs.length > 0) {
            const topPairs = closePairs.filter(p => p.d <= minDist + 60);
            const clusterCenter = pickClusterCentroid(topPairs);
            if (clusterCenter && isWithinCityBounds(clusterCenter.lat, clusterCenter.lng, bounds, 0.025)) {
                return {
                    lat: clusterCenter.lat,
                    lng: clusterCenter.lng,
                    approximate: false,
                    provider: `Overpass OSM (${resCenter.mirror.split('/')[2]}, bridge-center ${Math.round(minDist)}m)`,
                    formattedAddress: `${streetA} y ${streetB}, ${city}`
                };
            }
        }
    }

    return null;
}

/**
 * Conversión Gauss-Krüger Faja 5 (EPSG:22185 / POSGAR 94) -> WGS84 (lat, lng).
 */
function posgarFaja5ToWgs84(x, y) {
    const a = 6378137.0;
    const f = 1 / 298.257223563;
    const e2 = f * (2 - f);
    const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
    const ep2 = e2 / (1 - e2);
    const M0_POLE_TO_EQUATOR = a * (1 - e2 / 4 - (3 * (e2 ** 2)) / 64 - (5 * (e2 ** 3)) / 256) * (Math.PI / 2);

    const X = Number(x) - 5500000.0;
    const M = Number(y) - M0_POLE_TO_EQUATOR;
    const mu = M / (a * (1 - e2 / 4 - (3 * (e2 ** 2)) / 64 - (5 * (e2 ** 3)) / 256));

    const phi1 = mu
        + ((3 * e1) / 2 - (27 * (e1 ** 3)) / 32) * Math.sin(2 * mu)
        + ((21 * (e1 ** 2)) / 16 - (55 * (e1 ** 4)) / 32) * Math.sin(4 * mu)
        + ((151 * (e1 ** 3)) / 96) * Math.sin(6 * mu)
        + ((1097 * (e1 ** 4)) / 512) * Math.sin(8 * mu);

    const sinP = Math.sin(phi1);
    const cosP = Math.cos(phi1);
    const tanP = Math.tan(phi1);
    const N1 = a / Math.sqrt(1 - e2 * (sinP ** 2));
    const T1 = tanP ** 2;
    const C1 = ep2 * (cosP ** 2);
    const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * (sinP ** 2), 1.5);
    const D = X / N1;

    const lat = phi1 - ((N1 * tanP) / R1) * (
        (D ** 2) / 2
        - (5 + 3 * T1 + 10 * C1 - 4 * (C1 ** 2) - 9 * ep2) * (D ** 4) / 24
        + (61 + 90 * T1 + 298 * C1 + 45 * (T1 ** 2) - 252 * ep2 - 3 * (C1 ** 2)) * (D ** 6) / 720
    );
    const lng = (-60 * Math.PI / 180) + (
        D
        - (1 + 2 * T1 + C1) * (D ** 3) / 6
        + (5 - 2 * C1 + 28 * T1 - 3 * (C1 ** 2) + 8 * ep2 + 24 * (T1 ** 2)) * (D ** 5) / 120
    ) / cosP;

    return {
        lat: Number(((lat * 180) / Math.PI).toFixed(6)),
        lng: Number(((lng * 180) / Math.PI).toFixed(6))
    };
}

function toMunicipalStreetQuery(street) {
    let s = stripAccents(street);
    s = s.replace(/^(?:av\.?|avenida|bv\.?|bvar\.?|boulevard|calle|pasaje|pje\.?)\s+(?:de\s+)?/i, '').trim();
    if (/circunvalacion/.test(s)) return 'Circunvalacion';
    if (/(?:presidente\s+|pte\.?\s+)?peron\b|\bgodoy\b/.test(s) && !/eva\s+peron/.test(s)) return 'Presidente Peron';
    if (/eva\s+peron/.test(s)) return 'Eva Peron';
    if (/27\s+de\s+febrero/.test(s)) return 'Veintisiete de Febrero';
    if (/3\s+de\s+febrero/.test(s)) return 'Tres de Febrero';
    if (/9\s+de\s+julio/.test(s)) return 'Nueve de Julio';
    if (/25\s+de\s+mayo/.test(s)) return 'Veinticinco de Mayo';
    if (/1\s+de\s+mayo/.test(s)) return 'Primero de Mayo';
    if (/24\s+de\s+septiembre/.test(s)) return 'Veinticuatro de Septiembre';
    if (/ovidio\s+lagos/.test(s)) return 'Ovidio Lagos';
    if (/newbery/.test(s)) return 'Newbery';
    return s;
}

function municipalMatchesStreet(calleObj, municipalQuery) {
    if (!calleObj) return false;
    const stopWords = new Set(['de', 'del', 'la', 'el', 'las', 'los', 'y', 'e', 'en', 'pte', 'presidente', 'gral', 'general', 'dr', 'doctor', 'prof']);
    const qTokens = stripAccents(municipalQuery)
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(t => t && !stopWords.has(t));
    if (qTokens.length === 0) return false;

    const fullText = `${stripAccents(calleObj.nombre)} ${stripAccents(calleObj.exCalleNombre)}`
        .replace(/[^a-z0-9\s]/g, ' ');
    const targetTokens = new Set(fullText.split(/\s+/).filter(Boolean));

    // Evitar confundir Eva Perón con Presidente Perón
    if (qTokens.includes('peron') && !qTokens.includes('eva') && targetTokens.has('eva')) {
        return false;
    }

    return qTokens.every(tok => targetTokens.has(tok));
}

/**
 * PROVEEDOR 2B (solo Rosario cuando Google y Overpass fallan/timeout):
 * Catastro Oficial de la Municipalidad de Rosario.
 */
async function queryRosarioMunicipalIntersection(streetA, streetB) {
    const qA = toMunicipalStreetQuery(streetA);
    const qB = toMunicipalStreetQuery(streetB);
    if (!qA || !qB) return null;

    try {
        const url = `https://ws.rosario.gob.ar/ubicaciones/public/intersecciones?calle1=${encodeURIComponent(qA)}&calle2=${encodeURIComponent(qB)}`;
        const res = await axios.get(url, { timeout: 5000 });
        const items = Array.isArray(res.data) ? res.data : [];
        const bounds = getCityBounds('Rosario');

        for (const item of items) {
            if (!item || !Number.isFinite(Number(item.puntoX)) || !Number.isFinite(Number(item.puntoY))) continue;
            const matchDirect = municipalMatchesStreet(item.calle1, qA) && municipalMatchesStreet(item.calle2, qB);
            const matchSwapped = municipalMatchesStreet(item.calle1, qB) && municipalMatchesStreet(item.calle2, qA);
            if (!matchDirect && !matchSwapped) continue;

            const wgs = posgarFaja5ToWgs84(item.puntoX, item.puntoY);
            if (isWithinCityBounds(wgs.lat, wgs.lng, bounds, 0.025)) {
                return {
                    lat: wgs.lat,
                    lng: wgs.lng,
                    approximate: false,
                    provider: 'Catastro Oficial Rosario (ws.rosario.gob.ar)',
                    formattedAddress: `${streetA} y ${streetB}, Rosario`
                };
            }
        }
    } catch (err) {
        console.warn(`⚠️ [GEO-ROSARIO-WS] Error consultando catastro oficial: ${err.message}`);
    }
    return null;
}

/**
 * PROVEEDOR 3 (Solo respaldo para direcciones simples / alturas sin cruce):
 * Photon + Nominatim acotados al bounding box y con rechazo de centroides de localidad.
 */
async function queryOpenStreetFallbackSingle(address, city = 'Rosario') {
    const bounds = getCityBounds(city);
    const fullQuery = `${address}, ${city}, Santa Fe, Argentina`;

    // 3A. Photon con bbox
    try {
        const bboxParam = `${bounds.west},${bounds.south},${bounds.east},${bounds.north}`;
        const pUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(fullQuery)}&limit=3&lat=${bounds.centroid.lat}&lon=${bounds.centroid.lng}&bbox=${bboxParam}`;
        const pRes = await axios.get(pUrl, { timeout: 4500 });
        for (const f of (pRes.data?.features || [])) {
            const props = f.properties || {};
            const osmVal = String(props.osm_value || props.type || '').toLowerCase();
            if (['city', 'town', 'village', 'suburb', 'neighbourhood', 'administrative', 'county', 'state'].includes(osmVal)) {
                continue;
            }
            const lng = parseFloat(f.geometry?.coordinates?.[0]);
            const lat = parseFloat(f.geometry?.coordinates?.[1]);
            if (isWithinCityBounds(lat, lng, bounds, 0.025)) {
                const distCentroid = haversineMeters(lat, lng, bounds.centroid.lat, bounds.centroid.lng);
                if (distCentroid >= 80 || osmVal === 'house' || props.housenumber) {
                    return {
                        lat: Number(lat.toFixed(6)),
                        lng: Number(lng.toFixed(6)),
                        approximate: false,
                        provider: 'Photon OSM',
                        formattedAddress: `${address}, ${city}`
                    };
                }
            }
        }
    } catch (_) {}

    // 3B. Nominatim con viewbox bounded=1
    try {
        const viewbox = `${bounds.west - 0.02},${bounds.north + 0.02},${bounds.east + 0.02},${bounds.south - 0.02}`;
        const nUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=3&countrycodes=ar&viewbox=${viewbox}&bounded=1&q=${encodeURIComponent(fullQuery)}`;
        const nRes = await axios.get(nUrl, {
            headers: {
                'Accept-Language': 'es',
                'User-Agent': 'FleetAdminPro/1.2.252 (Rosario Traffic Geocoder)'
            },
            timeout: 5500
        });
        for (const item of (nRes.data || [])) {
            const cls = String(item.class || '').toLowerCase();
            const type = String(item.type || '').toLowerCase();
            if (cls === 'boundary' || cls === 'place' || ['city', 'town', 'suburb', 'administrative'].includes(type)) {
                continue;
            }
            const lat = parseFloat(item.lat);
            const lng = parseFloat(item.lon);
            if (isWithinCityBounds(lat, lng, bounds, 0.025)) {
                const distCentroid = haversineMeters(lat, lng, bounds.centroid.lat, bounds.centroid.lng);
                if (distCentroid >= 80) {
                    return {
                        lat: Number(lat.toFixed(6)),
                        lng: Number(lng.toFixed(6)),
                        approximate: false,
                        provider: 'Nominatim OSM',
                        formattedAddress: `${address}, ${city}`
                    };
                }
            }
        }
    } catch (_) {}

    return null;
}

/**
 * Resuelve una intersección exacta "Calle A & Calle B, {Ciudad}, Santa Fe, Argentina":
 * 1) Caché en memoria
 * 2) Google Geocoding API (bounds + anti-centroide)
 * 3) Overpass API (nodo exacto donde se cruzan way[name~A] y way[name~B])
 */
async function geocodeIntersectionExact(streetA, streetB, city = 'Rosario') {
    const resolvedCity = resolveCanonicalCityName(city);
    const normA = normalizeRosarioStreets(streetA);
    const normB = normalizeRosarioStreets(streetB);
    const cacheKey = makeCacheKey(resolvedCity, normA, normB);

    const cached = getCachedGeo(cacheKey);
    if (cached) {
        return { ...cached, cached: true };
    }

    // 1. Google Geocoding API con formato estándar "&"
    const googleQuery = `${normA} & ${normB}`;
    let res = await queryGoogleGeocode(googleQuery, resolvedCity, true);

    // 2. Respaldo inteligente Overpass OSM
    if (!res) {
        res = await queryOverpassIntersection(normA, normB, resolvedCity);
    }

    // 3. Respaldo oficial Catastro Municipalidad de Rosario (EPSG:22185 -> WGS84)
    if (!res && resolvedCity === 'Rosario') {
        res = await queryRosarioMunicipalIntersection(normA, normB);
    }

    if (res) {
        res.formattedAddress = `${normA} y ${normB}, ${resolvedCity}`;
        setCachedGeo(cacheKey, res);
        return res;
    }

    return null;
}

function emitAuditLog(original, normalized, result) {
    console.log(`🧭 [GEO-AUDIT] Original: "${original}" -> Normalizada: "${normalized}" -> Proveedor: "${result.provider}" -> Lat=${result.lat}, Lng=${result.lng}`);
}

/**
 * Punto de entrada unificado de geocodificación para Bot WhatsApp, Centinela IA, API y Web/Android.
 */
async function geocodeRosarioLocation(ubicacion, city = 'Rosario') {
    const initialCity = detectCityFromText(ubicacion, city);
    const defaultCentroid = getCityCentroid(initialCity);

    if (!ubicacion || ubicacion === 'null' || typeof ubicacion !== 'string' || !ubicacion.trim()) {
        const res = {
            lat: defaultCentroid.lat,
            lng: defaultCentroid.lng,
            approximate: true,
            isFallbackCentroid: true,
            originalAddress: String(ubicacion || ''),
            normalizedAddress: initialCity,
            formattedAddress: initialCity,
            provider: 'Centroide de Ciudad (sin dirección)',
            city: initialCity
        };
        emitAuditLog(ubicacion || '', initialCity, res);
        return res;
    }

    const originalRaw = ubicacion.trim();
    const { streetText: strippedCityText, city: resolvedCity } = stripTrailingCitySuffix(originalRaw, initialCity);
    const cleaned = cleanAddressForGeocoding(strippedCityText, resolvedCity);
    const queryBase = cleaned || strippedCityText;
    const normalizedText = normalizeRosarioStreets(queryBase);
    const cityCoords = getCityCentroid(resolvedCity);

    try {
        // 1. CASO ESPECIAL: "Calle A entre Calle B y Calle C" -> NUNCA enviar literal al geocodificador
        const entreData = parseEntrePattern(normalizedText, resolvedCity);
        if (entreData) {
            const { mainStreet, cross1, cross2 } = entreData;
            const normDisplay = `${mainStreet} entre ${cross1} y ${cross2}, ${resolvedCity}`;

            let point1, point2;
            if (DEFAULT_GOOGLE_API_KEY && Date.now() >= _googleDisabledUntil) {
                [point1, point2] = await Promise.all([
                    geocodeIntersectionExact(mainStreet, cross1, resolvedCity),
                    geocodeIntersectionExact(mainStreet, cross2, resolvedCity)
                ]);
            } else {
                // Google en cooldown: ejecutar secuencialmente para no saturar Overpass OSM
                point1 = await geocodeIntersectionExact(mainStreet, cross1, resolvedCity);
                point2 = await geocodeIntersectionExact(mainStreet, cross2, resolvedCity);
            }

            if (point1 && point2) {
                const distM = haversineMeters(point1.lat, point1.lng, point2.lat, point2.lng);
                if (distM < 2000) {
                    const midLat = Number(((point1.lat + point2.lat) / 2).toFixed(6));
                    const midLng = Number(((point1.lng + point2.lng) / 2).toFixed(6));
                    const pLabel = point1.provider === point2.provider
                        ? `${point1.provider} (punto medio ${Math.round(distM)}m)`
                        : `${point1.provider} + ${point2.provider} (punto medio ${Math.round(distM)}m)`;
                    const res = {
                        lat: midLat,
                        lng: midLng,
                        approximate: false,
                        isFallbackCentroid: false,
                        originalAddress: originalRaw,
                        normalizedAddress: normDisplay,
                        formattedAddress: normDisplay,
                        provider: pLabel,
                        city: resolvedCity
                    };
                    emitAuditLog(originalRaw, normDisplay, res);
                    return res;
                }
                console.warn(`⚠️ [GEO-ENTRE] Distancia entre "${mainStreet} y ${cross1}" y "${mainStreet} y ${cross2}" fue ${Math.round(distM)}m (>= 2000m). Usando intersección más confiable.`);
                const chosen = point1.provider.includes('Google') || point1.provider.includes('exact') ? point1 : point2;
                const res = {
                    lat: chosen.lat,
                    lng: chosen.lng,
                    approximate: false,
                    isFallbackCentroid: false,
                    originalAddress: originalRaw,
                    normalizedAddress: normDisplay,
                    formattedAddress: chosen.formattedAddress || `${mainStreet} y ${chosen === point1 ? cross1 : cross2}, ${resolvedCity}`,
                    provider: `${chosen.provider} (descarte >=2km)`,
                    city: resolvedCity
                };
                emitAuditLog(originalRaw, normDisplay, res);
                return res;
            }

            const validSingle = point1 || point2;
            if (validSingle) {
                const cornerStreet = point1 ? cross1 : cross2;
                const res = {
                    lat: validSingle.lat,
                    lng: validSingle.lng,
                    approximate: false,
                    isFallbackCentroid: false,
                    originalAddress: originalRaw,
                    normalizedAddress: normDisplay,
                    formattedAddress: `${mainStreet} y ${cornerStreet}, ${resolvedCity}`,
                    provider: `${validSingle.provider} (intersección única válida)`,
                    city: resolvedCity
                };
                emitAuditLog(originalRaw, normDisplay, res);
                return res;
            }

            // Respaldo último sobre calle principal únicamente (nunca frase "entre ...")
            const streetFallback = await queryGoogleGeocode(mainStreet, resolvedCity, false)
                || await queryOpenStreetFallbackSingle(mainStreet, resolvedCity);
            if (streetFallback) {
                const res = {
                    lat: streetFallback.lat,
                    lng: streetFallback.lng,
                    approximate: true,
                    isFallbackCentroid: false,
                    originalAddress: originalRaw,
                    normalizedAddress: normDisplay,
                    formattedAddress: `${mainStreet}, ${resolvedCity}`,
                    provider: `${streetFallback.provider} (calle principal)`,
                    city: resolvedCity
                };
                emitAuditLog(originalRaw, normDisplay, res);
                return res;
            }
        }

        // 2. CASO INTERSECCIÓN SIMPLE: "Calle A y Calle B"
        const interData = parseSimpleIntersection(normalizedText, resolvedCity);
        if (interData) {
            const { streetA, streetB } = interData;
            const normDisplay = `${streetA} & ${streetB}, ${resolvedCity}`;
            const interRes = await geocodeIntersectionExact(streetA, streetB, resolvedCity);
            if (interRes) {
                const res = {
                    lat: interRes.lat,
                    lng: interRes.lng,
                    approximate: false,
                    isFallbackCentroid: false,
                    originalAddress: originalRaw,
                    normalizedAddress: normDisplay,
                    formattedAddress: `${streetA} y ${streetB}, ${resolvedCity}`,
                    provider: interRes.provider,
                    city: resolvedCity
                };
                emitAuditLog(originalRaw, normDisplay, res);
                return res;
            }

            // Respaldo si solo una calle resuelve
            const partialFallback = await queryGoogleGeocode(streetA, resolvedCity, false)
                || await queryOpenStreetFallbackSingle(streetA, resolvedCity);
            if (partialFallback) {
                const res = {
                    lat: partialFallback.lat,
                    lng: partialFallback.lng,
                    approximate: true,
                    isFallbackCentroid: false,
                    originalAddress: originalRaw,
                    normalizedAddress: normDisplay,
                    formattedAddress: `${streetA}, ${resolvedCity}`,
                    provider: `${partialFallback.provider} (1ra calle)`,
                    city: resolvedCity
                };
                emitAuditLog(originalRaw, normDisplay, res);
                return res;
            }
        }

        // 3. CASO DIRECCIÓN ÚNICA / ALTURA (ej: "Av. Pellegrini 1500" o "Av. Circunvalación")
        const normDisplay = `${normalizedText}, ${resolvedCity}`;
        const singleKey = makeCacheKey(resolvedCity, normalizedText);
        const cachedSingle = getCachedGeo(singleKey);
        if (cachedSingle) {
            const res = {
                lat: cachedSingle.lat,
                lng: cachedSingle.lng,
                approximate: Boolean(cachedSingle.approximate),
                isFallbackCentroid: false,
                originalAddress: originalRaw,
                normalizedAddress: normDisplay,
                formattedAddress: cachedSingle.formattedAddress || normDisplay,
                provider: `${cachedSingle.provider} (cache)`,
                city: resolvedCity
            };
            emitAuditLog(originalRaw, normDisplay, res);
            return res;
        }

        const singleRes = await queryGoogleGeocode(normalizedText, resolvedCity, false)
            || await queryOpenStreetFallbackSingle(normalizedText, resolvedCity);
        if (singleRes) {
            setCachedGeo(singleKey, singleRes);
            const res = {
                lat: singleRes.lat,
                lng: singleRes.lng,
                approximate: Boolean(singleRes.approximate),
                isFallbackCentroid: false,
                originalAddress: originalRaw,
                normalizedAddress: normDisplay,
                formattedAddress: singleRes.formattedAddress || normDisplay,
                provider: singleRes.provider,
                city: resolvedCity
            };
            emitAuditLog(originalRaw, normDisplay, res);
            return res;
        }

        // 4. Fallback final a centroide de ciudad (solo si todo falló)
        const fallback = {
            lat: cityCoords.lat,
            lng: cityCoords.lng,
            approximate: true,
            isFallbackCentroid: true,
            originalAddress: originalRaw,
            normalizedAddress: normDisplay,
            formattedAddress: normDisplay,
            provider: `Centroide ${resolvedCity} (fallback final)`,
            city: resolvedCity
        };
        emitAuditLog(originalRaw, normDisplay, fallback);
        return fallback;
    } catch (err) {
        console.error(`⚠️ [GEO-ATLAS-ERROR] Excepción geocodificando "${ubicacion}" en ${resolvedCity}:`, err.message);
        const errRes = {
            lat: cityCoords.lat,
            lng: cityCoords.lng,
            approximate: true,
            isFallbackCentroid: true,
            originalAddress: originalRaw,
            normalizedAddress: `${normalizedText}, ${resolvedCity}`,
            formattedAddress: `${normalizedText || resolvedCity}`,
            provider: `Centroide ${resolvedCity} (error)`,
            city: resolvedCity
        };
        emitAuditLog(originalRaw, errRes.normalizedAddress, errRes);
        return errRes;
    }
}

module.exports = {
    CITY_BOUNDS,
    GRAN_ROSARIO_BOUNDS,
    CITY_CENTROIDS,
    getCityBounds,
    getCityCentroid,
    detectCityFromText,
    stripTrailingCitySuffix,
    cleanAddressForGeocoding,
    normalizeRosarioStreets,
    parseEntrePattern,
    parseSimpleIntersection,
    buildOsmStreetRegex,
    posgarFaja5ToWgs84,
    queryRosarioMunicipalIntersection,
    validateGoogleResult,
    geocodeIntersectionExact,
    resolveFromAtlas,
    geocodeRosarioLocation
};
