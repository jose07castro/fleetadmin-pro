/**
 * BLINDAJE CRÍTICO DE ALERTAS DE OPERATIVOS Y FOTOMULTAS — FleetAdmin Pro
 * Impide regresiones accidentales en Web, Backend/WhatsApp Bot y Android.
 * Ejecutar con: npm run test:shield (también corre en .githooks/pre-commit)
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function sha256(filePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function read(relPath) {
    return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function parseSemverMajor(verStr) {
    const m = String(verStr || '').match(/(\d+)\.(\d+)\.(\d+)/);
    return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) } : null;
}

function testBaileysVersionGuard() {
    const pkg = JSON.parse(read('package.json'));
    const lock = JSON.parse(read('package-lock.json'));

    const pkgSpec = pkg.dependencies && pkg.dependencies['@whiskeysockets/baileys'];
    const lockVer = lock.packages && lock.packages['node_modules/@whiskeysockets/baileys'] && lock.packages['node_modules/@whiskeysockets/baileys'].version;

    const pSem = parseSemverMajor(pkgSpec);
    const lSem = parseSemverMajor(lockVer);
    assert.ok(pSem && pSem.major >= 7, `package.json @whiskeysockets/baileys debe ser >= 7.0.0 (actual: ${pkgSpec}). Bajar a 6.x rompe los grupos @lid de WhatsApp.`);
    assert.ok(lSem && lSem.major >= 7, `package-lock.json @whiskeysockets/baileys debe ser >= 7.0.0 (actual: ${lockVer}).`);
    console.log(`🛡️ [SHIELD 1/6] Baileys versión protegida (${pkgSpec} / lock ${lockVer})`);
}

function testWhatsappBotContract() {
    const botSrc = read('js/bot/whatsapp-bot.js');

    // Invariantes críticos para que sigan entrando mensajes de grupos de operativos y se publiquen
    assert.ok(botSrc.includes('function _isOperativoGroup'), 'Falta _isOperativoGroup en whatsapp-bot.js');
    assert.ok(botSrc.includes('confFallbackName'), 'Falta respaldo confFallbackName de _groupSettings para evitar Grupo Desconocido');
    assert.ok(botSrc.includes('global_traffic_alerts/${alertId}'), 'whatsapp-bot.js debe publicar en global_traffic_alerts/');
    assert.ok(botSrc.includes('fleets/${fId}/traffic_alerts/${alertId}'), 'whatsapp-bot.js debe publicar en fleets/{fId}/traffic_alerts/');
    assert.ok(botSrc.includes("channelId: 'fleet_traffic_alerts_high'"), 'whatsapp-bot.js debe usar canal FCM fleet_traffic_alerts_high');
    assert.ok(botSrc.includes('async function callGeminiAudio'), 'Falta procesador de audio callGeminiAudio');
    assert.ok(botSrc.includes('async function _analyzeMessageWithAI'), 'Falta procesador de texto _analyzeMessageWithAI');
    console.log('🛡️ [SHIELD 2/6] Contrato de WhatsApp Bot (grupos @lid, audio, texto, global_traffic_alerts y FCM) OK');
}

async function testGeminiAgentDispatch() {
    const agent = require(path.join(ROOT, 'services/geminiAgent.js'));

    // Forzar clave ausente para validar clasificadores determinísticos + fallback
    const classification = await agent.classifyTrafficReport(
        'Atencion operativo municipal con conos en Pelle y Corrientes',
        { groupName: 'SOLO OPERATIVOS DE TRANSITO', city: 'Rosario' }
    );
    assert.strictEqual(classification.esAlerta, true, 'classifyTrafficReport debe detectar operativo municipal en Pelle y Corrientes');
    assert.ok(classification.ubicacion && classification.ubicacion.toLowerCase().includes('pellegrini'), `Debe normalizar Pelle -> Av. Pellegrini (actual: ${classification.ubicacion})`);

    const writes = {};
    const fakeDb = {
        ref(p) {
            return {
                async set(val) { writes[p] = val; },
                async once() {
                    if (p === 'fleets') {
                        return { val: () => ({ '-TestFleet': { name: 'Test' } }) };
                    }
                    return { val: () => ({}) };
                }
            };
        }
    };

    const disp = await agent.dispatchAlert(
        classification,
        {
            authorName: 'SOLO OPERATIVOS DE TRANSITO',
            groupName: 'SOLO OPERATIVOS DE TRANSITO',
            originalText: 'Operativo en Pellegrini y Corrientes',
            messageId: 'SHIELD_MSG_1',
            audioUrl: 'https://example.com/audio.ogg',
            city: 'Rosario'
        },
        fakeDb
    );

    assert.strictEqual(disp.dispatched, true, `dispatchAlert falló: ${disp.reason}`);
    assert.ok(writes[`global_traffic_alerts/${disp.alertId}`], 'Debe escribir en global_traffic_alerts/');
    assert.ok(writes[`fleets/-TestFleet/traffic_alerts/${disp.alertId}`], 'Debe escribir en fleets/{id}/traffic_alerts/');
    assert.strictEqual(writes[`global_traffic_alerts/${disp.alertId}`].status, 'active');
    assert.strictEqual(writes[`global_traffic_alerts/${disp.alertId}`].timeZone, 'America/Argentina/Buenos_Aires');
    assert.ok(writes[`global_traffic_alerts/${disp.alertId}`].expiresAt > writes[`global_traffic_alerts/${disp.alertId}`].timestamp);
    console.log('🛡️ [SHIELD 3/6] Agente Centinela IA + normalización + dispatchAlert a Firebase OK');
}

function testTrafficAlertsFrontend() {
    const src = read('js/modules/traffic-alerts.js');
    assert.ok(src.includes('const ALERT_COVERAGE_RADIUS_METERS = 50000;'), 'Radio de cobertura debe ser 50000 m');
    assert.ok(src.includes('const R = 6371e3;'), 'Haversine debe calcular distancia en metros (6371e3)');
    assert.ok(src.includes("firebaseDB.ref('.info/serverTimeOffset')"), 'Debe sincronizar .info/serverTimeOffset');
    assert.ok(src.includes("timeZone: 'America/Argentina/Buenos_Aires'"), 'Debe respetar zona horaria Argentina');
    assert.ok(src.includes("firebaseDB.ref('global_traffic_alerts')"), 'Debe escuchar global_traffic_alerts');
    assert.ok(src.includes('fleets/${fid}/traffic_alerts'), 'Debe escuchar fleets/{fid}/traffic_alerts');

    const bannerEls = [];
    const callbacks = [];
    const sandbox = {
        console,
        window: {},
        document: {
            body: {
                appendChild(el) { bannerEls.push(el); }
            },
            visibilityState: 'visible',
            getElementById: () => null,
            createElement: () => ({ id: '', style: { cssText: '' }, innerHTML: '', remove() {}, parentNode: null })
        },
        localStorage: {
            _m: new Map(),
            getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
            setItem(k, v) { this._m.set(k, String(v)); }
        },
        sessionStorage: {
            setItem() {}
        },
        Auth: {
            isOwner: () => false,
            getFleetId: () => 'fleet_test',
            getUser: () => ({ name: 'Chofer Test' })
        },
        setTimeout,
        clearTimeout
    };

    const ctx = vm.createContext(sandbox);
    vm.runInContext(src + '\nthis.TrafficAlerts = TrafficAlerts;', ctx);
    const TA = ctx.TrafficAlerts;

    // 1. Distancia real Rosario centro -> Pellegrini y Corrientes (~1.1 km)
    const dMeters = TA.getDistanceInMeters(-32.9468, -60.6393, -32.9565, -60.6451);
    assert.ok(dMeters > 900 && dMeters < 1500, `Haversine incorrecto: ${dMeters}m`);

    // 2. Alerta recién creada dentro de rango => elegible + banner + callback
    TA.onNewAlert(a => callbacks.push(a));
    const now = Date.now();
    const freshAlert = {
        id: 'alert_shield_live',
        type: 'checkpoint',
        location: 'Av. Pellegrini y Corrientes',
        lat: -32.9565,
        lng: -60.6451,
        timestamp: now - 5000,
        expiresAt: now + 3600000,
        status: 'active',
        authorName: 'SOLO OPERATIVOS DE TRANSITO'
    };

    const evalInside = TA._debug.evaluateAlertEligibility(freshAlert, {
        serverNow: now,
        curPos: { lat: -32.9468, lng: -60.6393 },
        isOwner: false,
        isWebDesktop: false
    });
    assert.strictEqual(evalInside.eligible, true, 'Alerta dentro de 50km debe ser elegible');

    const handled = TA._debug.handleIncomingAlert(freshAlert, freshAlert.id, { allowBanner: true });
    assert.strictEqual(handled, true, 'handleIncomingAlert debe aceptar y mostrar alerta nueva');
    assert.strictEqual(callbacks.length, 1, 'Debe notificar a callbacks de mapa/UI');
    assert.strictEqual(bannerEls.length, 1, 'Debe renderizar banner de operativo en pantalla');

    // 3. Alerta a > 50km para chofer móvil => out_of_range
    const evalFar = TA._debug.evaluateAlertEligibility({ ...freshAlert, lat: -34.6037, lng: -58.3816 }, {
        serverNow: now,
        curPos: { lat: -32.9468, lng: -60.6393 },
        isOwner: false,
        isWebDesktop: false
    });
    assert.strictEqual(evalFar.eligible, false);
    assert.strictEqual(evalFar.reason, 'out_of_range');

    // 4. Alerta expirada => expired
    const evalExp = TA._debug.evaluateAlertEligibility({ ...freshAlert, expiresAt: now - 1000 }, { serverNow: now });
    assert.strictEqual(evalExp.eligible, false);
    assert.strictEqual(evalExp.reason, 'expired');

    console.log('🛡️ [SHIELD 4/6] Frontend TrafficAlerts (Haversine metros, 50km, expiración y banner en vivo) OK');
}

function testAndroidNativeAndParity() {
    const javaSvc = read('android/app/src/main/java/com/jose07castro/fleetadminpro/LocationTrackingService.java');
    assert.ok(javaSvc.includes('getReference("global_traffic_alerts")'), 'Android debe escuchar global_traffic_alerts');
    assert.ok(javaSvc.includes('globalAlertsRef.keepSynced(true)'), 'Android debe mantener global_traffic_alerts en keepSynced');
    assert.ok(javaSvc.includes('ALERT_CHANNEL_ID = "fleet_traffic_alerts_high"'), 'Android debe usar canal alto fleet_traffic_alerts_high');
    assert.ok(javaSvc.includes('dist <= 50000.0'), 'Android debe validar radio de cobertura 50000.0 m');
    assert.ok(javaSvc.includes('isRecentInStartupWindow'), 'Android debe admitir alertas recientes < 3 min al iniciar servicio');

    const parityFiles = [
        'index.html',
        'sw.js',
        'version.json',
        'js/app.js',
        'js/router.js',
        'js/modules/dashboard.js',
        'js/modules/traffic-alerts.js',
        'js/modules/copilot.js',
        'js/map-engine.js'
    ];
    for (const rel of parityFiles) {
        const r = path.join(ROOT, rel);
        const w = path.join(ROOT, 'www', rel);
        const a = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'public', rel);
        assert.strictEqual(sha256(r), sha256(w), `Paridad www rota en ${rel}`);
        assert.strictEqual(sha256(r), sha256(a), `Paridad android/assets rota en ${rel}`);
    }
    console.log('🛡️ [SHIELD 5/6] Android nativo + paridad SHA-256 (root === www === android) OK');
}

function testRemovedRadarsDoNotReturn() {
    const deletedIds = ['radar_rosario_57', 'radar_circ_5', 'radar_ap01_gbaigorria_0'];
    const targets = [
        'js/modules/copilot.js',
        'www/js/modules/copilot.js',
        'android/app/src/main/assets/public/js/modules/copilot.js',
        'data/static_radars.json',
        'android/app/src/main/java/com/jose07castro/fleetadminpro/RosarioRadars.java'
    ];
    for (const rel of targets) {
        const txt = read(rel);
        for (const id of deletedIds) {
            assert.ok(!txt.includes(id), `La fotomulta eliminada ${id} reapareció en ${rel}`);
        }
    }
    console.log('🛡️ [SHIELD 6/6] Fotomultas eliminadas permanecen ausentes en Web, Backend y Android OK');
}

(async () => {
    testBaileysVersionGuard();
    testWhatsappBotContract();
    await testGeminiAgentDispatch();
    testTrafficAlertsFrontend();
    testAndroidNativeAndParity();
    testRemovedRadarsDoNotReturn();
    console.log('✅ BLINDAJE COMPLETO VERIFICADO: Todas las protecciones de alertas y fotomultas están activas.');
})().catch((err) => {
    console.error('❌ FALLÓ EL BLINDAJE CRÍTICO:', err && err.stack ? err.stack : err);
    process.exit(1);
});
