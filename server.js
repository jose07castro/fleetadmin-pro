try { require('dotenv').config(); } catch (e) { console.log('ℹ️ dotenv no está instalado, se usarán variables de entorno del sistema.'); }
const express = require('express');
const path = require('path');
const bcrypt = require('bcryptjs');
const app = express();
const PORT = process.env.PORT || 10000;

// Importar Bot de WhatsApp (Escucha grupos en segundo plano)
const WhatsappBot = require('./js/bot/whatsapp-bot');

// Importar Agente Centinela IA (Google Gemini 2.5 Flash)
const geminiAgent = require('./services/geminiAgent');

// Importar Motor Unificado de Geocodificación (Rosario y Gran Rosario)
const rosarioGeoAtlas = require('./services/rosarioGeoAtlas');

// Importar Servicio de Fotomultas e Infracciones de Velocidad
const SpeedInfractions = require('./services/speedInfractions');

// Importar Servicio de Facturación Electrónica ARCA (Punto Remis - Factura C)
const ArcaInvoicing = require('./services/arcaInvoicing');

// Importar Servicio de Verificación de Pasajeros ("Cliente Seguro" con Gemini Vision)
const PassengerVerification = require('./services/passengerVerification');

// Importar Servicio de Auditoría de Velocidad (Turnos Finalizados + Grabador de Recorrido)
const SpeedAudit = require('./services/speedAudit');

// Habilitar CORS para todas las peticiones (requerido para clientes Capacitor/móviles)
app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

const fs = require('fs');
const { buildVersionManifest, writeVersionFiles } = require('./scripts/generate-version');

// Generar version.json al arrancar el servidor para reflejar el despliegue en vivo
let _liveVersionManifest = null;
try {
    _liveVersionManifest = writeVersionFiles();
} catch (_) {
    _liveVersionManifest = buildVersionManifest();
}

function _sendNoCacheJson(res, payload) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
    return res.json(payload);
}

app.get('/version.json', (req, res) => {
    const manifest = _liveVersionManifest || buildVersionManifest();
    return _sendNoCacheJson(res, manifest);
});

app.get('/api/version', (req, res) => {
    const manifest = _liveVersionManifest || buildVersionManifest();
    return _sendNoCacheJson(res, { ok: true, ...manifest });
});

// 1. Dejamos que Express sirva los archivos estáticos con revalidación obligatoria en código principal
app.use(express.static(__dirname, {
    setHeaders: (res, filePath) => {
        const clean = String(filePath || '').toLowerCase();
        if (clean.endsWith('version.json')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        } else if (clean.endsWith('.html') || clean.endsWith('sw.js') || clean.endsWith('.js') || clean.endsWith('.css') || clean.endsWith('manifest.json')) {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        }
    }
}));

// Servir de forma explícita la carpeta de audios de alertas
const audioDir = path.join(__dirname, 'audio');
if (!fs.existsSync(audioDir)) {
    fs.mkdirSync(audioDir, { recursive: true });
}
app.use('/audio', express.static(audioDir, {
    setHeaders: (res, filePath) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (filePath.endsWith('.ogg')) {
            res.setHeader('Content-Type', 'audio/ogg; codecs=opus');
        } else if (filePath.endsWith('.mp3')) {
            res.setHeader('Content-Type', 'audio/mpeg');
        }
    }
}));

app.use(express.json({ limit: '60mb' }));
app.use(express.urlencoded({ limit: '60mb', extended: true }));

// Ruta de Salud rápida para Render (evita el "Port binding timeout")
app.get('/', (req, res) => {
    res.send('🚀 FleetAdmin Pro Backend is ONLINE');
});

// Endpoint oficial de Healthcheck y Keep-Alive autenticado/seguro
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', uptime: process.uptime(), time: Date.now() });
});

// ============================================
// WhatsApp Bot Webhook
// Receives group messages and filters them for alerts
// ============================================
app.post('/api/whatsapp/webhook', (req, res) => {
    const { from, body, fleetId } = req.body;

    if (!body || !fleetId) {
        return res.status(400).json({ error: 'Missing body or fleetId' });
    }

    console.log(`📱 WhatsApp: Mensaje recibido de ${from}: ${body}`);

    // Filtro de IA / Palabras clave
    const alertKeywords = ['gorra', 'operativo', 'control', 'zorros', 'chanchos', 'palo', 'parando', 'evitar'];
    const content = body.toLowerCase();
    
    if (alertKeywords.some(k => content.includes(k))) {
        console.log('🚨 WhatsApp: Alerta detectada por filtro de IA automatizado.');
        // Nota: El geocoding real se hace en el cliente o mediante una API externa.
        // Aquí solo marcamos el mensaje para que el sistema lo procese.
        // En una implementación real, dispararíamos el geocoding aquí.
    }

    res.json({ ok: true, status: 'Message received and filtered' });
});

// ============================================
// Endpoint para Sugerencias de Usuarios al Desarrollador
// ============================================
app.post('/api/suggestions', async (req, res) => {
    try {
        const { userName, userRole, userPhone, fleetName, message } = req.body || {};
        if (!message || !message.trim()) {
            return res.status(400).json({ error: 'El mensaje no puede estar vacío.' });
        }

        const devPhone = '5493415707731';
        const nowStr = new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });

        const whatsappText = `💡 *NUEVA SUGERENCIA DE PUNTO ALERTAS*
👤 *Usuario:* ${userName || 'Usuario'} (${userRole || 'General'})
📞 *Contacto:* ${userPhone || 'No informado'}
🚗 *Flota:* ${fleetName || 'General'}
📅 *Fecha:* ${nowStr}

💬 *Mensaje:*
"${message.trim()}"`;

        // 1. Guardar en Firebase RTDB como respaldo permanente
        const db = typeof WhatsappBot.getDb === 'function' ? WhatsappBot.getDb() : null;
        if (db) {
            try {
                await db.ref('developer_suggestions').push({
                    userName: userName || 'Usuario',
                    userRole: userRole || 'General',
                    userPhone: userPhone || null,
                    fleetName: fleetName || null,
                    message: message.trim(),
                    timestamp: Date.now(),
                    dateStr: nowStr
                });
            } catch(dbErr) {
                console.warn('⚠️ [SUGGESTION] No se pudo guardar en Firebase:', dbErr.message);
            }
        }

        // 2. Enviar por WhatsApp a todos los números administradores registrados
        const targetNumbers = ['5493415707731', '5493417327248'];
        if (typeof WhatsappBot.getTrustedAdminNumbers === 'function') {
            const dynamic = WhatsappBot.getTrustedAdminNumbers();
            if (Array.isArray(dynamic)) targetNumbers.push(...dynamic);
        }

        let sentToWhatsApp = false;
        if (typeof WhatsappBot.sendTextMessage === 'function') {
            const uniqueNumbers = [...new Set(targetNumbers.map(n => String(n).replace(/[^0-9]/g, '')))];
            for (const phone of uniqueNumbers) {
                if (!phone) continue;
                const sendRes = await WhatsappBot.sendTextMessage(phone, whatsappText);
                if (sendRes && sendRes.success) sentToWhatsApp = true;
            }
        }

        res.json({
            ok: true,
            sentToWhatsApp,
            message: '¡Gracias! Tu sugerencia fue enviada al desarrollador de Punto Alertas.'
        });
    } catch(err) {
        console.error('❌ Error en /api/suggestions:', err);
        res.status(500).json({ error: err.message });
    }
});

// ============================================
// Bot Management Endpoints
// ============================================
// Endpoint de Health Check — usado por Render y por el keep-alive interno
app.get('/health', (req, res) => {
    res.json({ ok: true, uptime: process.uptime(), timestamp: new Date().toISOString() });
});

app.get('/api/bot/status', (req, res) => {
    const isConnected = typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.isConnected === 'function' 
        ? WhatsappBot.isConnected() 
        : false;

    res.json({ 
        ok: true, 
        status: 'Bot running',
        connected: isConnected,
        timestamp: new Date().toISOString()
    });
});

// Endpoint HTML para vincular WhatsApp o panel de control en vivo
app.get('/qr', async (req, res) => {
    try {
        let isConnected = false;
        let diag = {};
        let groups = {};
        let botConfig = {
            sentinel_enabled: true,
            max_alert_repeats: 2,
            traffic_keywords: [
                'operativo', 'operativos', 'control', 'controles', 'zorros', 'fiscalizacion', 
                'fiscalización', 'fisca', 'fizca', 'policia', 'policía', 'gorra', 'ratis', 
                'chanchos', 'radar', 'fotomulta', 'camara', 'cámara', 'alcoholemia', 'carreton', 
                'carretón', 'grua', 'grúa', 'accidente', 'choque', 'corte', 'cortada', 
                'levantaron', 'limpio', 'via libre', 'vía libre', 'despejado'
            ],
            forbidden_words: [
                'puto', 'puta', 'conchudo', 'conchuda', 'concha', 'pija', 'culo', 'verga', 'poronga', 'traba',
                'boludo', 'boluda', 'tarado', 'tarada', 'hijo de puta', 'hija de puta', 'hdp', 'forro', 'forra',
                'pelotudo', 'pelotuda', 'orto', 'pajero', 'pajera', 'cagon', 'cagona', 'culiao', 'culiada',
                'chota', 'mierda', 'trola', 'trolo', 'sorete', 'cabron', 'malparido', 'imbecil',
                'estafa', 'prestamo', 'préstamo', 'vendo', 'compro', 'sorteo', 'promo', 'promocion', 'promoción',
                'transferencia', 'ganaste', 'loteria', 'lotería', 'porno', 'casino'
            ],
            group_settings: {}
        };

        try {
            if (typeof WhatsappBot !== 'undefined') {
                if (typeof WhatsappBot.isConnected === 'function') isConnected = WhatsappBot.isConnected();
                if (typeof WhatsappBot.getDiagnostics === 'function') diag = WhatsappBot.getDiagnostics() || {};
                if (typeof WhatsappBot.getGroupCache === 'function') groups = WhatsappBot.getGroupCache() || {};
                if (typeof WhatsappBot.getBotConfig === 'function') botConfig = WhatsappBot.getBotConfig() || botConfig;
            }
        } catch(bErr) {
            console.warn('⚠️ [QR-ENDPOINT] Error leyendo bot:', bErr.message);
        }

        let qrUrl = diag.lastQr || null;
        let versionControl = {
            min_version_web: '1.2.251',
            min_version_android: '1.2.245',
            update_message: 'Mejoras críticas de rendimiento, rastreo GPS en tiempo real y estabilidad general.',
            android_update_url: 'https://play.google.com/store/apps/details?id=com.fleetadminpro.app',
            force_update: false
        };
        let restartDriversList = [];

        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function') {
            try {
                const db = WhatsappBot.getDb();
                if (db) {
                    if (!isConnected && !qrUrl) {
                        const stSnap = await db.ref('bot_status').once('value');
                        const stVal = stSnap.val() || {};
                        if (stVal.qrUrl) qrUrl = stVal.qrUrl;
                        if (stVal.connected) isConnected = true;
                        if (stVal.phone && !diag.botNumber) diag.botNumber = stVal.phone;

                        const cfgSnap = await db.ref('bot_config').once('value');
                        const cVal = cfgSnap.val();
                        if (cVal) {
                            if (typeof cVal.sentinel_enabled === 'boolean') botConfig.sentinel_enabled = cVal.sentinel_enabled;
                            if (typeof cVal.max_alert_repeats === 'number') botConfig.max_alert_repeats = cVal.max_alert_repeats;
                            if (Array.isArray(cVal.traffic_keywords)) botConfig.traffic_keywords = cVal.traffic_keywords;
                            if (Array.isArray(cVal.forbidden_words)) botConfig.forbidden_words = cVal.forbidden_words;
                            if (cVal.group_settings) botConfig.group_settings = { ...botConfig.group_settings, ...cVal.group_settings };
                        }
                    }
                    const [vcSnap, usersSnap, posSnap, shiftsSnap] = await Promise.all([
                        db.ref('app_config/version_control').once('value'),
                        db.ref('fleets/-OnPd8HaV1VZWBnYQQX7/users').once('value'),
                        db.ref('driver_positions').once('value'),
                        db.ref('fleets/-OnPd8HaV1VZWBnYQQX7/shifts').orderByChild('status').equalTo('active').once('value')
                    ]);
                    if (vcSnap.val()) {
                        versionControl = { ...versionControl, ...vcSnap.val() };
                    }

                    const usersMap = usersSnap.val() || {};
                    const posMap = posSnap.val() || {};
                    const activeShiftsMap = shiftsSnap.val() || {};

                    const activeDriverIds = new Set();
                    const activeDriverNames = new Set();
                    for (const s of Object.values(activeShiftsMap)) {
                        if (!s) continue;
                        if (s.driverId) activeDriverIds.add(String(s.driverId));
                        if (s.driverName) activeDriverNames.add(String(s.driverName).trim().toLowerCase());
                    }

                    const mergedByKey = new Map();
                    for (const [fleetUserId, u] of Object.entries(usersMap)) {
                        if (!u || !u.name) continue;
                        const canonicalId = String(u.globalId || u.id || fleetUserId);
                        const pos = posMap[canonicalId] || posMap[fleetUserId] || null;
                        const normName = String(u.name).trim().toLowerCase();
                        const inShift = activeDriverIds.has(canonicalId) || activeDriverIds.has(String(fleetUserId)) || activeDriverNames.has(normName) || (pos && pos.shift_status === 'IN_PROGRESS');
                        const appVersion = (pos && pos.appVersion) || u.appVersion || '';
                        mergedByKey.set(normName, {
                            id: canonicalId,
                            fleetUserId: String(fleetUserId),
                            name: String(u.name).trim(),
                            role: u.role || 'driver',
                            inShift: Boolean(inShift),
                            appVersion: appVersion ? String(appVersion).replace(/^v/i, 'v') : ''
                        });
                    }
                    for (const [posId, pos] of Object.entries(posMap)) {
                        if (!pos || !pos.driverName || posId === 'Usuario Desconocido') continue;
                        const normName = String(pos.driverName).trim().toLowerCase();
                        if (!mergedByKey.has(normName)) {
                            const inShift = activeDriverIds.has(String(posId)) || pos.shift_status === 'IN_PROGRESS';
                            mergedByKey.set(normName, {
                                id: String(posId),
                                fleetUserId: String(posId),
                                name: String(pos.driverName).trim(),
                                role: 'driver',
                                inShift: Boolean(inShift),
                                appVersion: pos.appVersion ? String(pos.appVersion).replace(/^v/i, 'v') : ''
                            });
                        }
                    }
                    restartDriversList = Array.from(mergedByKey.values()).sort((a, b) => {
                        if (a.inShift !== b.inShift) return a.inShift ? -1 : 1;
                        return a.name.localeCompare(b.name, 'es');
                    });
                }
            } catch(dbErr) {}
        }

        const driverOptionsHtml = restartDriversList.map(d => {
            const safeId = d.id.replace(/"/g, '&quot;');
            const safeName = d.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            const roleLabel = d.role === 'owner' ? 'Dueño' : (d.role === 'mechanic' ? 'Mecánico' : 'Chofer');
            const statusText = d.inShift ? 'En Turno' : roleLabel;
            const verText = d.appVersion ? (' • ' + d.appVersion) : '';
            return '<option value="' + safeId + '" data-name="' + safeName + '">' + (d.inShift ? '🟢 ' : '⚪ ') + safeName + ' (' + statusText + verText + ')</option>';
        }).join('');

        const vcMinWebSafe = String(versionControl.min_version_web || '1.2.245').replace(/"/g, '&quot;');
        const vcMinAndroidSafe = String(versionControl.min_version_android || '1.2.245').replace(/"/g, '&quot;');
        const vcUrlSafe = String(versionControl.android_update_url || 'https://play.google.com/store/apps/details?id=com.fleetadminpro.app').replace(/"/g, '&quot;');
        const vcMsgSafe = String(versionControl.update_message || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const vcForceEnabled = versionControl.force_update !== false;

        const isSentinelActive = botConfig.sentinel_enabled !== false;
        const maxRepeats = botConfig.max_alert_repeats || 2;
        const trafficKeywordsStr = Array.isArray(botConfig.traffic_keywords) ? botConfig.traffic_keywords.join(', ') : '';
        const forbiddenWordsStr = Array.isArray(botConfig.forbidden_words) ? botConfig.forbidden_words.join(', ') : '';

        // Combinar grupos del bot y de la configuración (excluyendo grupos eliminados)
        const allGroupsMap = { ...groups };
        const deletedJids = new Set(
            (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDeletedGroups === 'function')
                ? WhatsappBot.getDeletedGroups()
                : []
        );
        if (botConfig.deleted_groups) {
            for (const val of Object.values(botConfig.deleted_groups)) {
                if (typeof val === 'string') deletedJids.add(val);
                else if (val && val.jid) deletedJids.add(val.jid);
            }
        }
        if (botConfig.group_settings) {
            for (const item of Object.values(botConfig.group_settings)) {
                if (item && item.jid && !allGroupsMap[item.jid]) {
                    allGroupsMap[item.jid] = item.name || item.jid;
                }
            }
        }
        // Excluir grupos eliminados estrictamente
        for (const dJid of deletedJids) {
            delete allGroupsMap[dJid];
            const dSafe = dJid.replace(/[^a-zA-Z0-9_-]/g, '_');
            delete allGroupsMap[dSafe];
        }

        const groupRowsHtml = Object.entries(allGroupsMap).map(([jid, name]) => {
            const safeKey = jid.replace(/[^a-zA-Z0-9_-]/g, '_');
            const gConf = botConfig.group_settings ? (botConfig.group_settings[safeKey] || botConfig.group_settings[jid]) : null;
            const isGroupActive = gConf ? gConf.enabled !== false : true;
            const displayName = (gConf && gConf.name) ? gConf.name : name;
            const safeDisplay = displayName.replace(/"/g, '&quot;').replace(/'/g, '&#39;');

            return `
            <div class="group-row" id="group-row-${safeKey}" data-jid="${jid}" data-name="${safeDisplay}">
                <div class="group-info">
                    <div style="display:flex; align-items:center; gap:6px;">
                        <span id="name-${safeKey}" class="group-name">${displayName}</span>
                        <button class="btn btn-sm btn-secondary edit-inline-btn" 
                                style="display:none; padding:2px 6px; font-size:11px;" 
                                title="Editar nombre visible" 
                                onclick="editGroupName('${jid}', '${displayName.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}')">✏️</button>
                    </div>
                    <span class="group-jid">${jid}</span>
                </div>
                <div class="group-row-actions" style="display:flex; align-items:center; gap:8px;">
                    <span id="badge-${safeKey}" class="badge ${isGroupActive ? 'badge-ok' : 'badge-paused'}">${isGroupActive ? 'Activo' : 'Silenciado'}</span>
                    <button class="btn btn-sm ${isGroupActive ? 'btn-toggle-on' : 'btn-toggle-off'}" 
                            data-active="${isGroupActive}" 
                            onclick="toggleGroup('${jid}', this)">
                        ${isGroupActive ? '🟢 Activo' : '⚪ Silenciado'}
                    </button>
                    <button class="btn btn-sm btn-rose edit-delete-btn" 
                            style="display:none;" 
                            title="Eliminar grupo del bot" 
                            onclick="deleteGroup('${jid}', '${displayName.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}')">
                        🗑️ Eliminar
                    </button>
                </div>
            </div>`;
        }).join('');

        const totalGroupsCount = Object.keys(allGroupsMap).length;

        const html = `<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
    <meta name="theme-color" content="#090d16">
    <title>FleetAdmin Control — Panel Bot & Centinela IA</title>
    <style>
        :root {
            --bg-main: #090d16;
            --card-bg: #131b2e;
            --card-border: #1e293b;
            --accent-blue: #0ea5e9;
            --accent-emerald: #10b981;
            --accent-amber: #f59e0b;
            --accent-rose: #f43f5e;
            --text-main: #f8fafc;
            --text-muted: #94a3b8;
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        html, body {
            width: 100%;
            max-width: 100%;
            overflow-x: hidden;
            -webkit-tap-highlight-color: transparent;
        }
        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            background: var(--bg-main);
            color: var(--text-main);
            padding: 16px 12px 36px;
            display: flex;
            flex-direction: column;
            align-items: center;
        }
        .container {
            width: 100%;
            max-width: 860px;
            display: flex;
            flex-direction: column;
            gap: 16px;
        }
        .control-topbar {
            position: sticky;
            top: 8px;
            z-index: 1200;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            flex-wrap: wrap;
            background: rgba(19, 27, 46, 0.94);
            backdrop-filter: blur(10px);
            border: 1px solid #334155;
            border-radius: 14px;
            padding: 10px 14px;
            box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
        }
        .topbar-brand {
            display: flex;
            align-items: center;
            gap: 8px;
            font-weight: 800;
            font-size: 15px;
            color: #f8fafc;
        }
        .topbar-actions {
            display: flex;
            align-items: center;
            gap: 6px;
            flex-wrap: wrap;
        }
        .card {
            background: var(--card-bg);
            border: 1px solid var(--card-border);
            border-radius: 16px;
            padding: 20px;
            box-shadow: 0 10px 25px rgba(0, 0, 0, 0.4);
            width: 100%;
            max-width: 100%;
            overflow: hidden;
        }
        .card-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 1px solid var(--card-border);
            padding-bottom: 14px;
            margin-bottom: 16px;
            flex-wrap: wrap;
            gap: 10px;
        }
        .card-title {
            font-size: 1.1rem;
            font-weight: 700;
            display: flex;
            align-items: center;
            gap: 8px;
            line-height: 1.3;
        }
        .badge {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 5px 12px;
            border-radius: 9999px;
            font-weight: 700;
            font-size: 12px;
            white-space: nowrap;
        }
        .badge-ok { background: rgba(16, 185, 129, 0.2); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.3); }
        .badge-paused { background: rgba(244, 63, 94, 0.2); color: #fb7185; border: 1px solid rgba(244, 63, 94, 0.3); }
        .badge-wait { background: rgba(245, 158, 11, 0.2); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.3); }
        .btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            padding: 11px 16px;
            border-radius: 11px;
            border: none;
            font-weight: 600;
            font-size: 13.5px;
            cursor: pointer;
            transition: all 0.2s ease;
            text-decoration: none;
            min-height: 42px;
        }
        .btn:hover { transform: translateY(-1px); filter: brightness(1.1); }
        .btn:active { transform: translateY(0); }
        .btn-blue { background: #0284c7; color: white; }
        .btn-emerald { background: #059669; color: white; }
        .btn-amber { background: #d97706; color: white; }
        .btn-rose { background: #e11d48; color: white; }
        .btn-secondary { background: #1e293b; color: #e2e8f0; border: 1px solid #334155; }
        .btn-sm { padding: 7px 12px; font-size: 12px; border-radius: 9px; min-height: 36px; }
        .btn-toggle-on { background: #059669; color: white; }
        .btn-toggle-off { background: #334155; color: #94a3b8; }
        .mobile-stack {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            align-items: center;
        }
        .restart-box {
            background: #090d16;
            border: 1px solid #1e293b;
            border-radius: 12px;
            padding: 14px;
            margin-bottom: 16px;
        }

        .qr-box { background: white; padding: 14px; border-radius: 14px; display: inline-block; margin: 12px auto; max-width: 100%; }
        .qr-box img { width: 240px; max-width: 100%; height: auto; display: block; margin: 0 auto; }
        .qr-share-actions {
            display: flex;
            flex-wrap: wrap;
            justify-content: center;
            gap: 8px;
            margin: 8px 0 6px;
        }
        .grid-2 {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 16px;
        }
        .form-group {
            display: flex;
            flex-direction: column;
            gap: 6px;
            text-align: left;
            width: 100%;
        }
        .form-label {
            font-size: 13px;
            font-weight: 600;
            color: #cbd5e1;
        }
        .form-hint {
            font-size: 11px;
            color: var(--text-muted);
            margin-bottom: 2px;
            line-height: 1.4;
        }
        textarea.form-control, input.form-control, select.form-control {
            width: 100%;
            max-width: 100%;
            background: #090d16;
            border: 1px solid #1e293b;
            border-radius: 10px;
            color: #f8fafc;
            padding: 11px 12px;
            font-size: 14px;
            font-family: inherit;
            outline: none;
            transition: border 0.2s;
        }
        textarea.form-control:focus, input.form-control:focus, select.form-control:focus {
            border-color: var(--accent-blue);
        }
        textarea.form-control {
            resize: vertical;
            min-height: 90px;
            line-height: 1.5;
        }
        .group-search-box {
            display: flex;
            gap: 10px;
            margin-bottom: 12px;
            flex-wrap: wrap;
        }
        .group-list-box {
            max-height: 360px;
            overflow-y: auto;
            border: 1px solid #1e293b;
            border-radius: 12px;
            background: #090d16;
            padding: 4px;
        }
        .group-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 10px 12px;
            border-bottom: 1px solid rgba(255, 255, 255, 0.04);
            gap: 10px;
        }
        .group-row:last-child { border-bottom: none; }
        .group-row:hover { background: rgba(255, 255, 255, 0.02); }
        .group-info {
            display: flex;
            flex-direction: column;
            text-align: left;
            overflow: hidden;
            flex: 1;
            min-width: 0;
        }
        .group-name {
            font-weight: 600;
            font-size: 13.5px;
            color: #f1f5f9;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .group-jid {
            font-size: 11px;
            color: var(--text-muted);
            font-family: monospace;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .toast {
            position: fixed;
            bottom: 20px;
            right: 16px;
            left: 16px;
            max-width: 460px;
            margin: 0 auto;
            background: #065f46;
            color: #34d399;
            border: 1px solid #059669;
            padding: 12px 18px;
            border-radius: 12px;
            box-shadow: 0 10px 25px rgba(0,0,0,0.5);
            font-weight: 600;
            font-size: 14px;
            opacity: 0;
            transform: translateY(20px);
            transition: all 0.3s ease;
            z-index: 25000;
            pointer-events: none;
            text-align: center;
        }
        .toast.show {
            opacity: 1;
            transform: translateY(0);
        }
        .modal-overlay {
            position: fixed;
            top: 0; left: 0; right: 0; bottom: 0;
            background: rgba(0, 0, 0, 0.8);
            backdrop-filter: blur(6px);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 15000;
            padding: 16px;
        }
        .modal-box {
            background: #131b2e;
            border: 1px solid #1e293b;
            border-radius: 16px;
            width: 100%;
            max-width: 440px;
            padding: 22px;
            box-shadow: 0 20px 40px rgba(0, 0, 0, 0.7);
        }
        .modal-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 12px;
            border-bottom: 1px solid #1e293b;
            padding-bottom: 10px;
        }
        .modal-close-btn {
            background: none;
            border: none;
            color: #94a3b8;
            font-size: 24px;
            cursor: pointer;
            line-height: 1;
        }
        .modal-close-btn:hover { color: #f8fafc; }
        #adminPinGateOverlay {
            position: fixed;
            inset: 0;
            z-index: 20000;
            background: rgba(5, 8, 16, 0.98);
            backdrop-filter: blur(12px);
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 18px;
        }
        .pin-card {
            width: 100%;
            max-width: 390px;
            background: linear-gradient(160deg, #0f172a, #1e293b);
            border: 1px solid rgba(14, 165, 233, 0.4);
            border-radius: 22px;
            padding: 28px 22px;
            text-align: center;
            box-shadow: 0 24px 60px rgba(0, 0, 0, 0.8);
        }
        .pin-input {
            width: 100%;
            background: #090d16;
            border: 2px solid #334155;
            border-radius: 12px;
            color: #f8fafc;
            font-size: 22px;
            font-weight: 800;
            letter-spacing: 6px;
            text-align: center;
            padding: 14px 12px;
            outline: none;
            margin: 14px 0;
        }
        .pin-input:focus { border-color: #0ea5e9; }

        @media (max-width: 680px) {
            .grid-2 { grid-template-columns: 1fr; }
        }
        @media (max-width: 640px) {
            body { padding: 10px 8px 34px; }
            .container { gap: 14px; }
            .card { padding: 16px 14px; border-radius: 14px; }
            .card-header { flex-direction: column; align-items: flex-start; gap: 8px; }
            .card-title { font-size: 1.02rem; }
            .mobile-stack { flex-direction: column; align-items: stretch; width: 100%; }
            .mobile-stack .btn,
            .mobile-stack select.form-control,
            .mobile-stack input.form-control {
                width: 100% !important;
                min-width: 0 !important;
                min-height: 46px;
                font-size: 14.5px;
            }
            .qr-share-actions { flex-direction: column; width: 100%; }
            .qr-share-actions .btn { width: 100%; min-height: 46px; }
            .group-header-actions { width: 100%; display: grid !important; grid-template-columns: 1fr 1fr; gap: 8px !important; }
            .group-header-actions .btn { width: 100%; min-height: 40px; }
            .group-row { flex-direction: column; align-items: stretch; }
            .group-row-actions { width: 100%; justify-content: space-between; flex-wrap: wrap; }
            .vc-footer-stack { flex-direction: column; align-items: stretch !important; }
            .vc-footer-stack .btn { width: 100%; min-height: 46px; }
            textarea.form-control, input.form-control, select.form-control { font-size: 16px; }
        }
    </style>
</head>
<body>
    <!-- BLOQUEO POR PIN RÁPIDO DE ADMINISTRADOR (Web & APK FleetAdmin Control) -->
    <div id="adminPinGateOverlay">
        <div class="pin-card">
            <div style="font-size: 46px; margin-bottom: 10px;">🛡️</div>
            <h2 style="font-size: 20px; font-weight: 800; margin-bottom: 6px;">FleetAdmin Control</h2>
            <p style="font-size: 13px; color: #94a3b8; line-height: 1.45;">
                Ingresá tu PIN de Administrador para gestionar el Bot de WhatsApp, el Centinela IA y el reinicio de flota.
            </p>
            <input id="adminPinInput" type="password" maxlength="64" autocomplete="new-password" class="pin-input" placeholder="••••" onkeydown="if(event.key==='Enter') verifyAdminPin();" />
            <label style="display:flex; align-items:center; justify-content:center; gap:8px; font-size:12.5px; color:#cbd5e1; margin-bottom:14px; cursor:pointer;">
                <input type="checkbox" id="rememberPinDevice" checked style="width:16px; height:16px; accent-color:#0ea5e9;" />
                Recordar acceso en este dispositivo
            </label>
            <button id="btnUnlockControl" class="btn btn-blue" style="width:100%; min-height:48px; font-size:15px;" onclick="verifyAdminPin()">
                🔓 Ingresar al Panel
            </button>
            <p id="pinErrorMsg" style="color:#fb7185; font-size:12.5px; margin-top:10px; min-height:18px;"></p>
        </div>
    </div>

    <div class="container">
        <!-- BARRA SUPERIOR MÓVIL COMPACTA -->
        <div class="control-topbar">
            <div class="topbar-brand">
                <span>🛰️ FleetAdmin Control</span>
                <span id="waTopStatusPill" class="badge ${isConnected ? 'badge-ok' : 'badge-wait'}">
                    ${isConnected ? '🟢 Bot OK' : '📱 QR'}
                </span>
            </div>
            <div class="topbar-actions">
                <button class="btn btn-sm btn-secondary" onclick="pollBotQrStatus(true)" title="Actualizar estado">🔄</button>
                <button class="btn btn-sm btn-secondary" onclick="openChangePinModal()" title="Cambiar PIN de acceso">🔑 PIN</button>
                <button class="btn btn-sm btn-rose" onclick="lockAdminPanel()" title="Bloquear panel">🔒</button>
            </div>
        </div>

        <!-- 1. ESTADO WHATSAPP -->
        <div class="card">
            <div class="card-header">
                <span class="card-title">🚗 FleetAdmin Pro — Bot de WhatsApp</span>
                <span id="waStatusBadge" class="badge ${isConnected ? 'badge-ok' : 'badge-wait'}">
                    ${isConnected ? '✅ CONECTADO Y ACTIVO' : '📱 ESPERANDO QR'}
                </span>
            </div>
            
            <div id="waQrBoxWrapper" style="margin: 8px 0; text-align:center;">
                ${isConnected 
                    ? '<p style="font-size:15px; color:#cbd5e1;">Número Vinculado: <b style="color:#38bdf8;">+' + (diag.botNumber || 'Activo') + '</b></p>' 
                    : '<p style="color:#94a3b8; font-size:13px; margin-bottom:10px;">Abrí WhatsApp en tu teléfono &gt; Dispositivos vinculados &gt; Vincular un dispositivo</p>'
                }
                ${!isConnected && qrUrl ? `
                    <div class="qr-box">
                        <img id="qrCodeImage" src="${qrUrl}" alt="Código QR WhatsApp" />
                    </div>
                    <div class="qr-share-actions">
                        <button type="button" class="btn btn-emerald" onclick="shareQrImage()">📤 Guardar / Compartir QR</button>
                        <button type="button" class="btn btn-secondary" onclick="downloadQrImage()">📥 Descargar PNG</button>
                    </div>
                    <p style="color:#94a3b8;font-size:12px;">Se actualiza automáticamente cada 5 segundos sin recargar tus datos.</p>
                ` : ''}
                ${!isConnected && !qrUrl ? `
                    <p style="color:#fbbf24;padding:12px;text-align:center;font-size:14px;">⏳ Generando código QR o conectando... Si demora, tocá "Generar Nuevo QR".</p>
                ` : ''}
            </div>

            <div class="mobile-stack" style="justify-content:center; margin-top:14px;">
                <button class="btn btn-blue" onclick="fetch('/api/bot/test-alert', {method:'POST'}).then(r=>r.json()).then(d=>showToast('🚨 Alerta de prueba enviada al mapa'))">🚨 Enviar Alerta Prueba</button>
                <button class="btn btn-amber" onclick="fetch('/api/bot/soft-reset', {method:'POST'}).then(r=>r.json()).then(d=>{showToast(d.message); setTimeout(()=>pollBotQrStatus(true), 800);})">🔧 Curar Sesión (Soft Reset)</button>
                <button class="btn btn-rose" onclick="if(confirm('¿Desvincular WhatsApp y pedir QR nuevo?')) fetch('/api/bot/reset-session', {method:'POST'}).then(r=>r.json()).then(d=>{showToast(d.message); setTimeout(()=>pollBotQrStatus(true), 1200);})">🔑 Generar Nuevo QR</button>
            </div>
        </div>

        <!-- 2. CONTROL MAESTRO DEL CENTINELA IA -->
        <div class="card">
            <div class="card-header">
                <span class="card-title">🧠 Control Maestro del Centinela IA</span>
                <span id="sentinelStatusBadge" class="badge ${isSentinelActive ? 'badge-ok' : 'badge-paused'}">
                    ${isSentinelActive ? '🟢 ACTIVO Y ESCUCHANDO' : '🔴 PAUSADO (Silenciado)'}
                </span>
            </div>

            <p style="text-align:left; color:#94a3b8; font-size:13px; margin-bottom:14px; line-height:1.5;">
                Desde acá podés pausar el Centinela en cualquier momento para evitar que hable o publique alertas. También podés configurar el límite estricto de repetición de voz y silenciar el sistema si ocurre una emergencia.
            </p>

            <div class="mobile-stack" style="margin-bottom:16px;">
                <button id="btnToggleSentinel" 
                        class="btn ${isSentinelActive ? 'btn-rose' : 'btn-emerald'}" 
                        onclick="toggleSentinel()">
                    ${isSentinelActive ? '⏸️ Pausar Centinela IA' : '▶️ Reanudar Centinela IA'}
                </button>
                <button class="btn btn-rose" onclick="clearAlertsAndSilence()">
                    🔇 Silenciar Voz y Limpiar Alertas Repetidas
                </button>
            </div>

            <div class="restart-box">
                <label class="form-label" style="display:block; margin-bottom:8px;">🔄 Reiniciar y Actualizar App de un Usuario Específico:</label>
                <div class="mobile-stack">
                    <select id="restartDriverSelect" class="form-control" style="flex:1; min-width:220px;">
                        <option value="">-- Elegí un usuario específico --</option>
                        ${driverOptionsHtml}
                        <option value="all">🌐 Todos los choferes de la flota</option>
                    </select>
                    <button id="btnRestartDriverApps" class="btn btn-blue" onclick="restartDriverApps()">
                        🔄 Reiniciar App Seleccionada
                    </button>
                </div>
                <div id="restartAckStatusBox" style="display:none; margin-top:10px; padding:10px 12px; border-radius:10px; font-size:13px; font-weight:700; border:1px solid #334155; background:#0f172a; color:#e2e8f0; line-height:1.45;"></div>
            </div>

            <div class="form-group mobile-stack" style="max-width:360px; align-items:stretch;">
                <label class="form-label">Límite de repetición de voz por alerta:</label>
                <p class="form-hint">Máxima cantidad de veces que se reproduce por voz la misma ubicación (en 15 minutos).</p>
                <select id="maxRepeatsSelect" class="form-control" onchange="saveMaxRepeats(this.value)">
                    <option value="1" ${maxRepeats === 1 ? 'selected' : ''}>1 vez (Ultra silencioso)</option>
                    <option value="2" ${maxRepeats === 2 ? 'selected' : ''}>2 veces (Recomendado por defecto)</option>
                    <option value="3" ${maxRepeats === 3 ? 'selected' : ''}>3 veces</option>
                </select>
            </div>
        </div>

        <!-- 2B. ACTUALIZACIÓN OBLIGATORIA (FORCE UPDATE WEB & ANDROID) -->
        <div class="card">
            <div class="card-header">
                <span class="card-title">🚀 Control de Actualización Obligatoria (Play Store)</span>
                <span id="qrVcStatusBadge" class="badge ${vcForceEnabled ? 'badge-wait' : 'badge-paused'}">
                    ${vcForceEnabled ? '🔒 EXIGIENDO PLAY STORE: ON' : '✅ BLOQUEO DESACTIVADO: OFF'}
                </span>
            </div>
            <p style="text-align:left; color:#94a3b8; font-size:13px; margin-bottom:12px; line-height:1.5;">
                Los usuarios que entren por navegador Web se actualizan solos sin ver bloqueo de Play Store. Usá el botón rápido de emergencia para activar o apagar al instante el bloqueo obligatorio en Android Nativo.
            </p>
            <div style="margin-bottom:14px;">
                <button id="btnTogglePlayForceQr"
                        type="button"
                        class="btn ${vcForceEnabled ? 'btn-rose' : 'btn-emerald'}"
                        style="width:100%; min-height:46px; font-weight:800;"
                        onclick="togglePlayStoreForceUpdate()">
                    ${vcForceEnabled ? '🔓 Exigir Actualización Obligatoria de Play Store: ON (Tocar para APAGAR y destrabar)' : '🔒 Exigir Actualización Obligatoria de Play Store: OFF (Tocar para ACTIVAR)'}
                </button>
            </div>
            <div class="grid-2" style="margin-bottom:12px;">
                <div class="form-group">
                    <label class="form-label">Versión mínima Web / PWA:</label>
                    <input type="text" id="qrVcMinWeb" class="form-control" value="${vcMinWebSafe}" placeholder="1.2.251" />
                </div>
                <div class="form-group">
                    <label class="form-label">Versión mínima Android (min_version_android):</label>
                    <input type="text" id="qrVcMinAndroid" class="form-control" value="${vcMinAndroidSafe}" placeholder="1.2.245" />
                    <p class="form-hint" style="margin-top:4px;">No sube solo: cambiá este valor únicamente cuando Google Play apruebe la nueva versión.</p>
                </div>
            </div>
            <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label">URL de actualización Android (Play Store / APK):</label>
                <input type="text" id="qrVcAndroidUrl" class="form-control" value="${vcUrlSafe}" />
            </div>
            <div class="form-group" style="margin-bottom:14px;">
                <label class="form-label">Mensaje de novedades para el chofer:</label>
                <textarea id="qrVcMessage" class="form-control" rows="2">${vcMsgSafe}</textarea>
            </div>
            <div class="vc-footer-stack" style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px;">
                <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:13px; font-weight:600; color:#cbd5e1;">
                    <input type="checkbox" id="qrVcForce" ${vcForceEnabled ? 'checked' : ''} style="width:18px; height:18px; accent-color:#f59e0b;" />
                    Exigir Actualización Obligatoria de Play Store (ON / OFF)
                </label>
                <button id="btnPublishVcQr" class="btn btn-amber" onclick="publishVersionControlQr()">
                    💾 Guardar Versión / Publicar
                </button>
            </div>
        </div>

        <!-- 3. ADMINISTRACIÓN DE GRUPOS DE WHATSAPP -->
        <div class="card">
            <div class="card-header">
                <span class="card-title">👥 Administración de Grupos (<span id="totalGroupsCount">${totalGroupsCount}</span> Conectados)</span>
                <div class="group-header-actions" style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
                    <button class="btn btn-sm btn-blue" onclick="openAddGroupModal()">➕ Agregar Grupo</button>
                    <button id="btnToggleEditMode" class="btn btn-sm btn-secondary" onclick="toggleEditMode()">✏️ Editar Lista</button>
                    <button class="btn btn-sm btn-secondary" onclick="toggleAll(true)">✅ Activar Todos</button>
                    <button class="btn btn-sm btn-secondary" onclick="toggleAll(false)">🔇 Silenciar Todos</button>
                </div>
            </div>

            <div class="group-search-box">
                <input type="text" 
                       id="groupSearchInput" 
                       class="form-control" 
                       placeholder="🔍 Buscar grupo por nombre o JID..." 
                       oninput="filterGroups(this.value)" />
            </div>

            <div class="group-list-box">
                ${groupRowsHtml ? groupRowsHtml : '<p style="color:#94a3b8; padding:20px; text-align:center;">No hay grupos sincronizados aún.</p>'}
            </div>
        </div>

        <!-- 4. PALABRAS PERMITIDAS Y PROHIBIDAS -->
        <div class="card">
            <div class="card-header">
                <span class="card-title">📝 Palabras Permitidas y Prohibidas</span>
                <button id="btnSaveKeywords" class="btn btn-emerald" onclick="saveKeywords()">
                    💾 Guardar Cambios en Palabras Clave
                </button>
            </div>

            <div class="grid-2">
                <div class="form-group">
                    <label class="form-label" style="color:#34d399;">🟢 Palabras Permitidas (Tránsito y Operativos)</label>
                    <p class="form-hint">Términos que el Centinela clasifica como incidentes viales activos (separados por coma).</p>
                    <textarea id="trafficKeywordsInput" class="form-control" rows="5">${trafficKeywordsStr}</textarea>
                </div>

                <div class="form-group">
                    <label class="form-label" style="color:#fb7185;">🔴 Palabras Prohibidas (Filtro / Censura / Spam)</label>
                    <p class="form-hint">Mensajes con spam, estafas o estas palabras son descartados o censurados automáticamente.</p>
                    <textarea id="forbiddenWordsInput" class="form-control" rows="5">${forbiddenWordsStr}</textarea>
                </div>
            </div>
        </div>
    </div>

    <!-- MODAL AGREGAR GRUPO -->
    <div id="modalAddGroup" class="modal-overlay" style="display:none;">
        <div class="modal-box">
            <div class="modal-header">
                <span style="font-weight:700; font-size:16px;">➕ Agregar Nuevo Grupo</span>
                <button class="modal-close-btn" onclick="closeAddGroupModal()">&times;</button>
            </div>
            <p style="color:#94a3b8; font-size:12px; margin-bottom:14px; text-align:left;">
                Ingresá el nombre y el identificador único (JID) del grupo de WhatsApp. El JID debe terminar en <b style="color:#38bdf8;">@g.us</b>.
            </p>
            <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label">Nombre del Grupo:</label>
                <input type="text" id="newGroupName" class="form-control" placeholder="Ej: Operativos Zona Norte / Alertas Rápidas" />
            </div>
            <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label">JID del Grupo:</label>
                <input type="text" id="newGroupJid" class="form-control" placeholder="120363233913674611@g.us" />
                <p class="form-hint">Si pegás solo los números, se agregará @g.us automáticamente.</p>
            </div>
            <div class="form-group" style="margin-bottom:18px;">
                <label class="form-label">Estado Inicial:</label>
                <select id="newGroupStatus" class="form-control">
                    <option value="true">🟢 Activo (Escucha y emite alertas)</option>
                    <option value="false">⚪ Silenciado (No emite alertas)</option>
                </select>
            </div>
            <div style="display:flex; justify-content:flex-end; gap:8px;">
                <button class="btn btn-secondary" onclick="closeAddGroupModal()">Cancelar</button>
                <button id="btnSubmitAddGroup" class="btn btn-blue" onclick="submitAddGroup()">➕ Registrar Grupo</button>
            </div>
        </div>
    </div>

    <!-- MODAL CAMBIAR PIN ADMINISTRADOR -->
    <div id="modalChangePin" class="modal-overlay" style="display:none;">
        <div class="modal-box">
            <div class="modal-header">
                <span style="font-weight:700; font-size:16px;">🔑 Cambiar PIN de FleetAdmin Control</span>
                <button class="modal-close-btn" onclick="closeChangePinModal()">&times;</button>
            </div>
            <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label">PIN actual:</label>
                <input type="password" inputmode="numeric" id="curAdminPin" class="form-control" placeholder="PIN actual" />
            </div>
            <div class="form-group" style="margin-bottom:16px;">
                <label class="form-label">Nuevo PIN rápido (4 a 12 dígitos):</label>
                <input type="password" inputmode="numeric" id="newAdminPin" class="form-control" placeholder="Ej: 1234" />
            </div>
            <div class="mobile-stack" style="justify-content:flex-end;">
                <button class="btn btn-secondary" onclick="closeChangePinModal()">Cancelar</button>
                <button id="btnSaveAdminPin" class="btn btn-emerald" onclick="submitChangeAdminPin()">💾 Guardar PIN</button>
            </div>
        </div>
    </div>

    <!-- TOAST NOTIFICATION -->
    <div id="toast" class="toast">Acción completada</div>

    <script>
        (function initPinGate() {
            // Desbloquear automáticamente si ya tiene sesión activa de Administrador en este navegador
            try {
                const rawFaUser = localStorage.getItem('fleetadmin_user') || sessionStorage.getItem('fleetadmin_user');
                if (rawFaUser) {
                    const faUser = JSON.parse(rawFaUser);
                    const faRoles = Array.isArray(faUser?.roles) ? faUser.roles : [];
                    if (faUser && (faUser.role === 'owner' || faUser.role === 'titular' || faUser.role === 'admin' || faUser.isAdmin === true || faRoles.includes('admin') || faRoles.includes('owner'))) {
                        const gate = document.getElementById('adminPinGateOverlay');
                        if (gate) gate.style.display = 'none';
                        return;
                    }
                }
            } catch (_) {}

            const savedToken = localStorage.getItem('fa_control_pin_token') || '';
            if (!savedToken) {
                setTimeout(() => {
                    const el = document.getElementById('adminPinInput');
                    if (el) el.focus();
                }, 150);
                return;
            }
            fetch('/api/bot/verify-admin-pin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pinToken: savedToken })
            }).then(r => r.json()).then(d => {
                if (d && d.ok) {
                    const gate = document.getElementById('adminPinGateOverlay');
                    if (gate) gate.style.display = 'none';
                } else {
                    localStorage.removeItem('fa_control_pin_token');
                }
            }).catch(() => {});
        })();

        async function verifyAdminPin() {
            const inputEl = document.getElementById('adminPinInput');
            const errEl = document.getElementById('pinErrorMsg');
            const btn = document.getElementById('btnUnlockControl');
            const pin = inputEl ? inputEl.value.trim() : '';
            if (!pin) {
                if (errEl) errEl.textContent = 'Ingresá el PIN de Administrador.';
                return;
            }
            if (btn) { btn.disabled = true; btn.textContent = '⏳ Verificando...'; }
            if (errEl) errEl.textContent = '';
            try {
                const res = await fetch('/api/bot/verify-admin-pin', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pin: pin })
                });
                const data = await res.json();
                if (data && data.ok) {
                    if (document.getElementById('rememberPinDevice')?.checked && data.pinToken) {
                        localStorage.setItem('fa_control_pin_token', data.pinToken);
                    }
                    const gate = document.getElementById('adminPinGateOverlay');
                    if (gate) gate.style.display = 'none';
                    if (inputEl) inputEl.value = '';
                    showToast('🔓 Acceso concedido a FleetAdmin Control');
                } else {
                    if (errEl) errEl.textContent = (data && data.error) || 'PIN incorrecto. Verificá e intentá nuevamente.';
                }
            } catch (e) {
                if (errEl) errEl.textContent = 'Error de conexión con el servidor.';
            } finally {
                if (btn) { btn.disabled = false; btn.textContent = '🔓 Ingresar al Panel'; }
            }
        }

        function lockAdminPanel() {
            localStorage.removeItem('fa_control_pin_token');
            const gate = document.getElementById('adminPinGateOverlay');
            if (gate) gate.style.display = 'flex';
            const inputEl = document.getElementById('adminPinInput');
            if (inputEl) { inputEl.value = ''; inputEl.focus(); }
        }

        function openChangePinModal() {
            document.getElementById('curAdminPin').value = '';
            document.getElementById('newAdminPin').value = '';
            document.getElementById('modalChangePin').style.display = 'flex';
        }

        function closeChangePinModal() {
            document.getElementById('modalChangePin').style.display = 'none';
        }

        async function submitChangeAdminPin() {
            const currentPin = (document.getElementById('curAdminPin')?.value || '').trim();
            const newPin = (document.getElementById('newAdminPin')?.value || '').trim();
            if (newPin.length < 4) {
                showToast('El nuevo PIN debe tener al menos 4 dígitos', true);
                return;
            }
            const btn = document.getElementById('btnSaveAdminPin');
            if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
            try {
                const res = await fetch('/api/bot/set-admin-pin', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        currentPin: currentPin,
                        pinToken: localStorage.getItem('fa_control_pin_token') || '',
                        newPin: newPin
                    })
                });
                const data = await res.json();
                if (data && data.ok) {
                    if (data.pinToken) localStorage.setItem('fa_control_pin_token', data.pinToken);
                    closeChangePinModal();
                    showToast('✅ Nuevo PIN de administrador guardado');
                } else {
                    showToast('Error: ' + ((data && data.error) || 'PIN actual inválido'), true);
                }
            } catch (e) {
                showToast('Error de red al cambiar PIN', true);
            } finally {
                if (btn) { btn.disabled = false; btn.textContent = '💾 Guardar PIN'; }
            }
        }

        async function _getQrDataUrl() {
            const img = document.getElementById('qrCodeImage');
            if (!img || !img.src) return null;
            if (img.src.startsWith('data:image/')) return img.src;
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || 300;
            canvas.height = img.naturalHeight || 300;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0);
            return canvas.toDataURL('image/png');
        }

        async function downloadQrImage() {
            try {
                const dataUrl = await _getQrDataUrl();
                if (!dataUrl) { showToast('No hay código QR visible todavía', true); return; }
                const a = document.createElement('a');
                a.href = dataUrl;
                a.download = 'whatsapp-qr-fleetadmin.png';
                document.body.appendChild(a);
                a.click();
                a.remove();
                showToast('📥 Código QR descargado como PNG');
            } catch (e) {
                showToast('No se pudo descargar el QR: ' + e.message, true);
            }
        }

        async function shareQrImage() {
            try {
                const dataUrl = await _getQrDataUrl();
                if (!dataUrl) { showToast('No hay código QR disponible para compartir', true); return; }

                // 1. Puente nativo Android (APK FleetAdmin Control)
                if (window.FleetControlBridge && typeof window.FleetControlBridge.shareQrBase64 === 'function') {
                    const sharedOk = window.FleetControlBridge.shareQrBase64(dataUrl);
                    if (sharedOk) {
                        showToast('📤 Compartiendo QR hacia otro dispositivo...');
                        return;
                    }
                }

                // 2. Web Share API con archivo PNG (Chrome móvil / Android WebView)
                if (navigator.share) {
                    const resp = await fetch(dataUrl);
                    const blob = await resp.blob();
                    const file = new File([blob], 'whatsapp-qr-fleetadmin.png', { type: 'image/png' });
                    if (!navigator.canShare || navigator.canShare({ files: [file] })) {
                        await navigator.share({
                            title: 'QR WhatsApp — FleetAdmin Pro',
                            text: 'Escaneá este código desde WhatsApp > Dispositivos vinculados',
                            files: [file]
                        });
                        showToast('📤 Código QR compartido');
                        return;
                    }
                }

                // 3. Fallback universal: descargar PNG
                await downloadQrImage();
            } catch (e) {
                if (e && e.name === 'AbortError') return;
                await downloadQrImage();
            }
        }

        let _lastQrRenderedSignature = '';
        async function pollBotQrStatus(manual = false) {
            try {
                const res = await fetch('/api/bot/qr-status', { cache: 'no-store' });
                if (!res.ok) return;
                const d = await res.json();
                if (!d || !d.ok) return;

                const waBadge = document.getElementById('waStatusBadge');
                const waTopPill = document.getElementById('waTopStatusPill');
                if (waBadge) {
                    waBadge.className = 'badge ' + (d.connected ? 'badge-ok' : 'badge-wait');
                    waBadge.textContent = d.connected ? '✅ CONECTADO Y ACTIVO' : '📱 ESPERANDO QR';
                }
                if (waTopPill) {
                    waTopPill.className = 'badge ' + (d.connected ? 'badge-ok' : 'badge-wait');
                    waTopPill.textContent = d.connected ? '🟢 Bot OK' : '📱 QR';
                }

                const sig = (d.connected ? '1' : '0') + '|' + (d.botNumber || '') + '|' + (d.qrUrl || '');
                if (sig !== _lastQrRenderedSignature) {
                    _lastQrRenderedSignature = sig;
                    const wrap = document.getElementById('waQrBoxWrapper');
                    if (wrap) {
                        if (d.connected) {
                            wrap.innerHTML = '<p style="font-size:15px; color:#cbd5e1;">Número Vinculado: <b style="color:#38bdf8;">+' + (d.botNumber || 'Activo') + '</b></p>';
                        } else if (d.qrUrl) {
                            wrap.innerHTML = '<p style="color:#94a3b8; font-size:13px; margin-bottom:10px;">Abrí WhatsApp en tu teléfono &gt; Dispositivos vinculados &gt; Vincular un dispositivo</p>'
                                + '<div class="qr-box"><img id="qrCodeImage" src="' + d.qrUrl + '" alt="Código QR WhatsApp" /></div>'
                                + '<div class="qr-share-actions">'
                                + '<button type="button" class="btn btn-emerald" onclick="shareQrImage()">📤 Guardar / Compartir QR</button>'
                                + '<button type="button" class="btn btn-secondary" onclick="downloadQrImage()">📥 Descargar PNG</button>'
                                + '</div>'
                                + '<p style="color:#94a3b8;font-size:12px;">Se actualiza automáticamente cada 5 segundos sin recargar tus datos.</p>';
                        } else {
                            wrap.innerHTML = '<p style="color:#fbbf24;padding:12px;text-align:center;font-size:14px;">⏳ Generando código QR o conectando... Si demora, tocá "Generar Nuevo QR".</p>';
                        }
                    }
                }
                if (manual) showToast('🔄 Estado actualizado');
            } catch (e) {}
        }
        setInterval(() => pollBotQrStatus(false), 5000);

        function showToast(msg, isError = false) {
            const t = document.getElementById('toast');
            if (!t) return;
            t.textContent = msg;
            t.style.background = isError ? '#881337' : '#065f46';
            t.style.color = isError ? '#fda4af' : '#34d399';
            t.style.borderColor = isError ? '#e11d48' : '#059669';
            t.classList.add('show');
            setTimeout(() => t.classList.remove('show'), 3500);
        }

        async function toggleSentinel() {
            const btn = document.getElementById('btnToggleSentinel');
            btn.disabled = true;
            try {
                const res = await fetch('/api/bot/toggle-sentinel', { method: 'POST' });
                const data = await res.json();
                if (data.ok) {
                    showToast(data.sentinel_enabled ? '✅ Centinela IA REANUDADO' : '⏸️ Centinela IA PAUSADO');
                    setTimeout(() => location.reload(), 600);
                } else {
                    showToast('Error: ' + data.error, true);
                    btn.disabled = false;
                }
            } catch(e) {
                showToast('Error de conexión', true);
                btn.disabled = false;
            }
        }

        async function clearAlertsAndSilence() {
            if (!confirm('¿Seguro que querés silenciar y vaciar todas las alertas en el mapa y celulares?')) return;
            try {
                if (typeof window !== 'undefined' && window.speechSynthesis) {
                    window.speechSynthesis.cancel();
                }
                const res = await fetch('/api/bot/clear-alerts', { method: 'POST' });
                const data = await res.json();
                if (data.ok) {
                    showToast('🔇 Alertas limpiadas y voz detenida en todos los celulares');
                } else {
                    showToast('Error: ' + data.error, true);
                }
            } catch(e) {
                showToast('Error de conexión', true);
            }
        }

        let _restartAckPollTimer = null;
        function _setRestartAckBox(bg, border, color, html) {
            const box = document.getElementById('restartAckStatusBox');
            if (!box) return;
            box.style.display = 'block';
            box.style.background = bg;
            box.style.borderColor = border;
            box.style.color = color;
            box.innerHTML = html;
        }

        function _formatHoraAR(tsMs) {
            try {
                return new Date(tsMs || Date.now()).toLocaleTimeString('es-AR', {
                    timeZone: 'America/Argentina/Buenos_Aires',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false
                });
            } catch (_) {
                const d = new Date(tsMs || Date.now());
                return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
            }
        }

        function _startRestartAckPolling(driverId, fleetUserId, commandTimestamp, whoLabel) {
            if (_restartAckPollTimer) {
                clearInterval(_restartAckPollTimer);
                _restartAckPollTimer = null;
            }
            const startedAt = Date.now();
            let gotDeferred = false;
            let confirmedOnce = false;
            _setRestartAckBox('#1e293b', '#38bdf8', '#bae6fd',
                '⏳ Orden enviada a <b>' + whoLabel + '</b>. Esperando confirmación del teléfono...');

            const pollOnce = async () => {
                try {
                    const qs = new URLSearchParams({
                        driverId: driverId || '',
                        fleetUserId: fleetUserId || '',
                        commandTimestamp: String(commandTimestamp || 0)
                    });
                    const r = await fetch('/api/bot/restart-command-status?' + qs.toString(), { cache: 'no-store' });
                    if (!r.ok) return;
                    const st = await r.json();
                    if (!st || !st.ok) return;

                    const ack = st.ack;
                    const cmdNode = st.command;
                    const verRaw = (ack && ack.appVersion) || (cmdNode && cmdNode.executedAppVersion) || st.liveAppVersion || '';
                    const verLabel = verRaw ? ('v' + String(verRaw).replace(/^v/i, '')) : 'v?';

                    const ackStatus = ack && ack.status ? String(ack.status).toLowerCase() : '';
                    const ackTs = Number((ack && ack.commandTimestamp) || 0);
                    const cmdStatus = cmdNode && cmdNode.status ? String(cmdNode.status).toLowerCase() : '';
                    const cmdTs = Number((cmdNode && cmdNode.timestamp) || 0);
                    const targetTs = Number(commandTimestamp || 0);

                    const matchesAck = ack && ackTs >= targetTs;
                    const matchesCmdExec = cmdNode && cmdTs >= targetTs && cmdStatus === 'executed';

                    if (matchesAck && ackStatus === 'deferred_saving') {
                        gotDeferred = true;
                        _setRestartAckBox('rgba(245, 158, 11, 0.14)', '#f59e0b', '#fde68a',
                            '🟡 Orden recibida por <b>' + whoLabel + '</b> (' + verLabel + ') — Esperando que guarde un formulario/cobro en curso...');
                        return;
                    }

                    if (matchesAck && ackStatus === 'play_update_triggered') {
                        const reqVer = ack.requiredAndroidVersion ? ('v' + String(ack.requiredAndroidVersion).replace(/^v/i, '')) : 'Google Play';
                        const hhmm = _formatHoraAR(ack.executedAt || ack.updatedAt);
                        _setRestartAckBox('rgba(16, 185, 129, 0.15)', '#10b981', '#6ee7b7',
                            '✅ Confirmado y reiniciado a las <b>' + hhmm + '</b> (' + verLabel + ') • 📲 Google Play Update (' + reqVer + ')');
                        clearInterval(_restartAckPollTimer);
                        _restartAckPollTimer = null;
                        showToast('✅ Play Store Update activado en ' + whoLabel);
                        return;
                    }

                    if ((matchesAck && ackStatus === 'executed') || matchesCmdExec) {
                        const execTs = (ack && (ack.executedAt || ack.updatedAt)) || (cmdNode && cmdNode.executedAt) || Date.now();
                        const hhmm = _formatHoraAR(execTs);
                        const phase = (ack && ack.phase) || (cmdNode && cmdNode.phase) || '';
                        const bgNote = (ack && ack.platform && String(ack.platform).includes('Background')) ? ' (segundo plano)' : '';
                        _setRestartAckBox('rgba(16, 185, 129, 0.16)', '#10b981', '#6ee7b7',
                            '✅ Confirmado y reiniciado a las <b>' + hhmm + '</b> (' + verLabel + ')' + bgNote);

                        const sel = document.getElementById('restartDriverSelect');
                        if (sel && sel.selectedIndex > 0) {
                            const curOpt = sel.options[sel.selectedIndex];
                            if (curOpt && curOpt.value === driverId && verRaw) {
                                const dName = curOpt.getAttribute('data-name') || whoLabel;
                                const dotPrefix = curOpt.textContent.startsWith('🟢') ? '🟢 ' : '⚪ ';
                                curOpt.textContent = dotPrefix + dName + ' (' + verLabel + ')';
                            }
                        }

                        if (!confirmedOnce) {
                            confirmedOnce = true;
                            showToast('✅ Confirmado y reiniciado en ' + whoLabel + ' (' + verLabel + ')');
                        }
                        if (phase === 'post_reload' || phase === 'background_executed' || (Date.now() - startedAt > 12000)) {
                            clearInterval(_restartAckPollTimer);
                            _restartAckPollTimer = null;
                        }
                        return;
                    }

                    if (!gotDeferred && !confirmedOnce && (Date.now() - startedAt > 20000)) {
                        clearInterval(_restartAckPollTimer);
                        _restartAckPollTimer = null;
                        _setRestartAckBox('rgba(239, 68, 68, 0.14)', '#ef4444', '#fecaca',
                            '⚠️ Sin respuesta (app cerrada o sin conexión) — <b>' + whoLabel + '</b>. La orden queda pendiente para ejecutarse al reconectar.');
                    }
                } catch (_) {}
            };

            pollOnce();
            _restartAckPollTimer = setInterval(pollOnce, 1200);
        }

        async function restartDriverApps() {
            const sel = document.getElementById('restartDriverSelect');
            const targetId = sel ? sel.value : '';
            if (!targetId) {
                showToast('⚠️ Elegí primero un usuario específico de la lista', true);
                return;
            }
            const opt = sel.options[sel.selectedIndex];
            const targetName = (opt && opt.getAttribute('data-name')) || (opt ? opt.textContent : targetId);
            const confirmMsg = targetId === 'all'
                ? '¿Enviar orden de reinicio y actualización en vivo a TODAS las apps de la flota (GPS + Caché)?'
                : ('¿Enviar orden de reinicio y actualización en vivo únicamente a la app de "' + targetName + '" (GPS + Caché)?');
            if (!confirm(confirmMsg)) return;

            const btn = document.getElementById('btnRestartDriverApps');
            if (btn) { btn.disabled = true; btn.textContent = '⏳ Enviando orden...'; }
            try {
                const res = await fetch('/api/bot/restart-driver-apps', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ driverId: targetId, driverName: targetName })
                });
                const data = await res.json();
                if (data.ok) {
                    const whoLabel = targetId === 'all' ? 'Toda la flota' : (data.targetDriverName || targetName);
                    showToast('✅ Orden enviada a "' + whoLabel + '" (' + (data.refreshedShifts || 0) + ' turno resincronizado)');
                    _startRestartAckPolling(data.targetDriverId || targetId, data.targetFleetUserId || '', data.timestamp, whoLabel);
                } else {
                    showToast('Error: ' + (data.error || 'Desconocido'), true);
                }
            } catch(e) {
                showToast('Error de conexión al enviar comando', true);
            } finally {
                if (btn) { btn.disabled = false; btn.textContent = '🔄 Reiniciar App Seleccionada'; }
            }
        }

        async function togglePlayStoreForceUpdate() {
            const cb = document.getElementById('qrVcForce');
            const nextState = cb ? !cb.checked : false;
            const min_version_android = (document.getElementById('qrVcMinAndroid')?.value || '1.2.245').replace(/^v/i, '').trim();
            const min_version_web = (document.getElementById('qrVcMinWeb')?.value || '').replace(/^v/i, '').trim();
            const btn = document.getElementById('btnTogglePlayForceQr');
            if (btn) { btn.disabled = true; btn.textContent = '⏳ Aplicando cambio en tiempo real...'; }
            try {
                const res = await fetch('/api/admin/version-control', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        force_update: nextState,
                        min_version_android,
                        ...(min_version_web ? { min_version_web } : {}),
                        updated_by: 'qr_emergency_toggle'
                    })
                });
                const data = await res.json();
                if (data && data.ok) {
                    if (cb) cb.checked = nextState;
                    const badge = document.getElementById('qrVcStatusBadge');
                    if (badge) {
                        badge.className = 'badge ' + (nextState ? 'badge-wait' : 'badge-paused');
                        badge.textContent = nextState ? '🔒 EXIGIENDO PLAY STORE: ON' : '✅ BLOQUEO DESACTIVADO: OFF';
                    }
                    if (btn) {
                        btn.className = 'btn ' + (nextState ? 'btn-rose' : 'btn-emerald');
                        btn.textContent = nextState
                            ? '🔓 Exigir Actualización Obligatoria de Play Store: ON (Tocar para APAGAR y destrabar)'
                            : '🔒 Exigir Actualización Obligatoria de Play Store: OFF (Tocar para ACTIVAR)';
                    }
                    showToast(nextState ? '🔒 Exigir Play Store ACTIVADO (v' + min_version_android + ')' : '✅ Bloqueo de Play Store APAGADO — usuarios destrabados');
                } else {
                    showToast('Error: ' + ((data && data.error) || 'No se pudo cambiar el estado'), true);
                }
            } catch (e) {
                showToast('Error de conexión al cambiar estado', true);
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        async function publishVersionControlQr() {
            const min_version_web = (document.getElementById('qrVcMinWeb')?.value || '').replace(/^v/i, '').trim();
            const min_version_android = (document.getElementById('qrVcMinAndroid')?.value || '').replace(/^v/i, '').trim();
            const android_update_url = (document.getElementById('qrVcAndroidUrl')?.value || '').trim();
            const update_message = (document.getElementById('qrVcMessage')?.value || '').trim();
            const force_update = !!document.getElementById('qrVcForce')?.checked;

            if (!min_version_web || !min_version_android) {
                showToast('Ingresá versiones válidas para Web y Android', true);
                return;
            }
            const btn = document.getElementById('btnPublishVcQr');
            if (btn) { btn.disabled = true; btn.textContent = '⏳ Guardando...'; }
            try {
                const res = await fetch('/api/admin/version-control', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        min_version_web,
                        min_version_android,
                        android_update_url,
                        update_message,
                        force_update
                    })
                });
                const data = await res.json();
                if (data.ok) {
                    showToast('🚀 Control de versión guardado en Firebase en tiempo real');
                    setTimeout(() => location.reload(), 700);
                } else {
                    showToast('Error: ' + (data.error || 'Desconocido'), true);
                }
            } catch(e) {
                showToast('Error de conexión al guardar versión', true);
            } finally {
                if (btn) { btn.disabled = false; btn.textContent = '💾 Guardar Versión / Publicar'; }
            }
        }

        async function saveKeywords() {
            const btn = document.getElementById('btnSaveKeywords');
            btn.disabled = true;
            btn.textContent = 'Guardando...';
            try {
                const trafficRaw = document.getElementById('trafficKeywordsInput').value;
                const forbiddenRaw = document.getElementById('forbiddenWordsInput').value;
                const maxRepeats = parseInt(document.getElementById('maxRepeatsSelect').value) || 2;

                const traffic_keywords = trafficRaw.split(',').map(s => s.trim()).filter(Boolean);
                const forbidden_words = forbiddenRaw.split(',').map(s => s.trim()).filter(Boolean);

                const res = await fetch('/api/bot/config', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        traffic_keywords,
                        forbidden_words,
                        max_alert_repeats: maxRepeats
                    })
                });
                const data = await res.json();
                if (data.ok) {
                    showToast('💾 Configuración de palabras guardada con éxito');
                } else {
                    showToast('Error guardando: ' + (data.error || 'Desconocido'), true);
                }
            } catch(e) {
                showToast('Error de red al guardar', true);
            } finally {
                btn.disabled = false;
                btn.textContent = '💾 Guardar Cambios en Palabras Clave';
            }
        }

        async function saveMaxRepeats(val) {
            try {
                const repeats = parseInt(val) || 2;
                await fetch('/api/bot/config', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ max_alert_repeats: repeats })
                });
                showToast('Límite actualizado a ' + repeats + ' repeticiones');
            } catch(e) {}
        }

        async function toggleGroup(jid, btn) {
            const isCurrentlyActive = btn.getAttribute('data-active') === 'true';
            const newStatus = !isCurrentlyActive;
            btn.disabled = true;
            try {
                const res = await fetch('/api/bot/group-setting', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ jid, enabled: newStatus })
                });
                const data = await res.json();
                if (data.ok) {
                    btn.setAttribute('data-active', newStatus ? 'true' : 'false');
                    btn.className = 'btn btn-sm ' + (newStatus ? 'btn-toggle-on' : 'btn-toggle-off');
                    btn.textContent = newStatus ? '🟢 Activo' : '⚪ Silenciado';
                    const safeKey = jid.replace(/[^a-zA-Z0-9_-]/g, '_');
                    const badge = document.getElementById('badge-' + safeKey);
                    if (badge) {
                        badge.className = 'badge ' + (newStatus ? 'badge-ok' : 'badge-paused');
                        badge.textContent = newStatus ? 'Activo' : 'Silenciado';
                    }
                    showToast(newStatus ? 'Grupo activado' : 'Grupo silenciado');
                } else {
                    showToast('Error: ' + data.error, true);
                }
            } catch(e) {
                showToast('Error de conexión', true);
            } finally {
                btn.disabled = false;
            }
        }

        async function toggleAll(enableAll) {
            if (!confirm(enableAll ? '¿Activar alertas en todos los grupos?' : '¿Silenciar todos los grupos?')) return;
            try {
                const res = await fetch('/api/bot/group-toggle-all', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: enableAll })
                });
                const data = await res.json();
                if (data.ok) {
                    showToast(enableAll ? 'Todos los grupos activados' : 'Todos los grupos silenciados');
                    setTimeout(() => location.reload(), 600);
                } else {
                    showToast('Error: ' + data.error, true);
                }
            } catch(e) {
                showToast('Error de conexión', true);
            }
        }

        function filterGroups(query) {
            const q = query.toLowerCase().trim();
            const rows = document.querySelectorAll('.group-row');
            rows.forEach(r => {
                const name = (r.getAttribute('data-name') || '').toLowerCase();
                const jid = (r.getAttribute('data-jid') || '').toLowerCase();
                if (name.includes(q) || jid.includes(q)) {
                    r.style.display = 'flex';
                } else {
                    r.style.display = 'none';
                }
            });
        }

        let isEditMode = false;

        function toggleEditMode() {
            isEditMode = !isEditMode;
            const btn = document.getElementById('btnToggleEditMode');
            const deleteBtns = document.querySelectorAll('.edit-delete-btn');
            const inlineBtns = document.querySelectorAll('.edit-inline-btn');

            if (isEditMode) {
                if (btn) {
                    btn.className = 'btn btn-sm btn-amber';
                    btn.textContent = '🔒 Finalizar Edición';
                }
                deleteBtns.forEach(b => b.style.display = 'inline-flex');
                inlineBtns.forEach(b => b.style.display = 'inline-flex');
                showToast('✏️ Modo edición activado: podés editar nombres o eliminar grupos');
            } else {
                if (btn) {
                    btn.className = 'btn btn-sm btn-secondary';
                    btn.textContent = '✏️ Editar Lista';
                }
                deleteBtns.forEach(b => b.style.display = 'none');
                inlineBtns.forEach(b => b.style.display = 'none');
            }
        }

        function openAddGroupModal() {
            document.getElementById('newGroupName').value = '';
            document.getElementById('newGroupJid').value = '';
            document.getElementById('newGroupStatus').value = 'true';
            document.getElementById('modalAddGroup').style.display = 'flex';
            setTimeout(() => document.getElementById('newGroupName').focus(), 100);
        }

        function closeAddGroupModal() {
            document.getElementById('modalAddGroup').style.display = 'none';
        }

        async function submitAddGroup() {
            const name = document.getElementById('newGroupName').value.trim();
            let jid = document.getElementById('newGroupJid').value.trim();
            const enabled = document.getElementById('newGroupStatus').value === 'true';

            if (!jid) {
                showToast('Ingresá el JID del grupo', true);
                return;
            }
            if (!jid.endsWith('@g.us')) {
                jid = jid.replace(/@.*$/, '') + '@g.us';
            }

            const btn = document.getElementById('btnSubmitAddGroup');
            btn.disabled = true;
            btn.textContent = 'Guardando...';

            try {
                const res = await fetch('/api/grupos', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ jid, name: name || jid, enabled })
                });
                const data = await res.json();
                if (data.ok) {
                    showToast('✅ Grupo agregado con éxito a la lista activa');
                    closeAddGroupModal();
                    setTimeout(() => location.reload(), 600);
                } else {
                    showToast('Error: ' + (data.error || 'No se pudo agregar'), true);
                }
            } catch(e) {
                showToast('Error de red al registrar grupo', true);
            } finally {
                btn.disabled = false;
                btn.textContent = '➕ Registrar Grupo';
            }
        }

        async function editGroupName(jid, currentName) {
            const newName = prompt('Editar nombre visible del grupo:', currentName);
            if (newName === null) return;
            const cleanName = newName.trim();
            if (!cleanName) return;

            try {
                const res = await fetch('/api/grupos/' + encodeURIComponent(jid), {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: cleanName })
                });
                const data = await res.json();
                if (data.ok) {
                    const safeKey = jid.replace(/[^a-zA-Z0-9_-]/g, '_');
                    const nameEl = document.getElementById('name-' + safeKey);
                    if (nameEl) nameEl.textContent = cleanName;
                    const row = document.getElementById('group-row-' + safeKey);
                    if (row) row.setAttribute('data-name', cleanName);
                    showToast('Nombre actualizado a "' + cleanName + '"');
                } else {
                    showToast('Error: ' + data.error, true);
                }
            } catch(e) {
                showToast('Error de red al actualizar nombre', true);
            }
        }

        async function deleteGroup(jid, groupName) {
            if (!confirm('⚠️ ¿Seguro que querés ELIMINAR el grupo "' + groupName + '"?\\n\\nEl bot dejará de escuchar y procesar mensajes de este JID inmediatamente.')) return;

            try {
                const res = await fetch('/api/grupos/' + encodeURIComponent(jid), {
                    method: 'DELETE'
                });
                const data = await res.json();
                if (data.ok) {
                    const safeKey = jid.replace(/[^a-zA-Z0-9_-]/g, '_');
                    const row = document.getElementById('group-row-' + safeKey);
                    if (row) {
                        row.remove();
                    }
                    const totalEl = document.getElementById('totalGroupsCount');
                    if (totalEl) {
                        const count = document.querySelectorAll('.group-row').length;
                        totalEl.textContent = count;
                    }
                    showToast('🗑️ Grupo "' + groupName + '" eliminado del bot');
                } else {
                    showToast('Error: ' + (data.error || 'No se pudo eliminar'), true);
                }
            } catch(e) {
                showToast('Error de conexión al eliminar grupo', true);
            }
        }
    </script>
</body>
</html>`;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(html);
    } catch(err) {
        res.status(500).send('Error cargando QR: ' + err.message);
    }
});

// ============================================
// ENDPOINTS DE CONTROL DEL BOT & CENTINELA IA
// ============================================
app.get('/api/bot/config', async (req, res) => {
    try {
        const cfg = typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getBotConfig === 'function'
            ? WhatsappBot.getBotConfig()
            : { sentinel_enabled: true, max_alert_repeats: 2, traffic_keywords: [], forbidden_words: [], group_settings: {}, groups: {} };
        res.json({ ok: true, config: cfg });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/bot/config', async (req, res) => {
    try {
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.updateBotConfig === 'function') {
            const updated = await WhatsappBot.updateBotConfig(req.body || {});
            return res.json({ ok: true, config: updated });
        }
        res.status(503).json({ ok: false, error: 'Bot no inicializado' });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/bot/toggle-sentinel', async (req, res) => {
    try {
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.toggleSentinel === 'function') {
            const result = await WhatsappBot.toggleSentinel(req.body?.enabled);
            return res.json(result);
        }
        res.status(503).json({ ok: false, error: 'Bot no inicializado' });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/bot/clear-alerts', async (req, res) => {
    try {
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.clearAlertsAndSilence === 'function') {
            const result = await WhatsappBot.clearAlertsAndSilence();
            return res.json(result);
        }
        res.status(503).json({ ok: false, error: 'Bot no inicializado' });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/bot/restart-driver-apps', async (req, res) => {
    try {
        const db = (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function')
            ? WhatsappBot.getDb()
            : null;
        if (!db) {
            return res.status(503).json({ ok: false, error: 'Base de datos no disponible' });
        }

        const now = Date.now();
        const rawTargetId = (req.body && req.body.driverId) ? String(req.body.driverId).trim() : 'all';
        const rawTargetName = (req.body && req.body.driverName) ? String(req.body.driverName).trim() : null;
        const fleetId = (req.body && req.body.fleetId) || '-OnPd8HaV1VZWBnYQQX7';

        let targetDriverId = rawTargetId;
        let targetFleetUserId = rawTargetId === 'all' ? null : rawTargetId;
        let targetDriverName = rawTargetId === 'all' ? 'Todos' : rawTargetName;

        // Resolver globalId, fleetUserId y nombre completo desde usuarios de la flota si es un usuario específico
        if (rawTargetId && rawTargetId !== 'all') {
            try {
                const usersSnap = await db.ref(`fleets/${fleetId}/users`).once('value');
                const usersVal = usersSnap.val() || {};
                for (const [fUid, u] of Object.entries(usersVal)) {
                    if (!u) continue;
                    const matchByFleetId = String(fUid) === rawTargetId || String(u.id || '') === rawTargetId;
                    const matchByGlobalId = u.globalId && String(u.globalId) === rawTargetId;
                    const matchByName = rawTargetName && u.name && String(u.name).trim().toLowerCase() === rawTargetName.toLowerCase();
                    if (matchByFleetId || matchByGlobalId || matchByName) {
                        targetDriverId = String(u.globalId || u.id || fUid);
                        targetFleetUserId = String(fUid);
                        targetDriverName = u.name || rawTargetName;
                        break;
                    }
                }
            } catch (_) {}
        }

        // Leer parámetros de versión actuales para incluirlos en la orden remota
        let vcVal = {};
        try {
            const vcSnap = await db.ref('app_config/version_control').once('value');
            if (vcSnap.val()) vcVal = vcSnap.val();
        } catch (_) {}

        // 1. Comando aislado con estado explícito 'pending' en rutas accesibles 200 OK por Web/Android:
        //    - fleets/{fleetId}/remote_commands/{userId}/force_reload + ack
        //    - driver_positions/{userId}/remote_command
        //    - Espejos en remote_commands/{userId}/... y system_commands/restart_by_user/{userId}
        const cmdPayload = {
            commandId: `cmd_${now}`,
            timestamp: now,
            status: 'pending',
            fleetId,
            targetDriverId,
            targetFleetUserId,
            targetDriverName,
            clearCache: true,
            forceUpdateCheck: true,
            force_update: vcVal.force_update === true,
            min_version_web: vcVal.min_version_web || '1.2.271',
            min_version_android: vcVal.min_version_android || '1.2.245',
            android_update_url: vcVal.android_update_url || 'https://play.google.com/store/apps/details?id=com.fleetadminpro.app',
            update_message: vcVal.update_message || 'Actualización obligatoria enviada por el Administrador.',
            requestedBy: (req.body && req.body.requestedBy) || 'admin_qr_panel'
        };

        const initAckPayload = {
            commandId: cmdPayload.commandId,
            commandTimestamp: now,
            status: 'pending',
            targetDriverName,
            updatedAt: now
        };

        if (targetDriverId === 'all') {
            await Promise.all([
                db.ref(`fleets/${fleetId}/remote_commands/all/force_reload`).set(cmdPayload),
                db.ref(`fleets/${fleetId}/remote_commands/all/ack`).set(initAckPayload),
                db.ref('remote_commands/all/force_reload').set(cmdPayload),
                db.ref('remote_commands/all/ack').set(initAckPayload),
                db.ref('system_commands/restart_by_user/all').set(cmdPayload)
            ]);
        } else {
            const writeOps = [];
            const idList = Array.from(new Set([targetDriverId, targetFleetUserId].filter(Boolean)));
            for (const uid of idList) {
                writeOps.push(db.ref(`fleets/${fleetId}/remote_commands/${uid}/force_reload`).set(cmdPayload));
                writeOps.push(db.ref(`fleets/${fleetId}/remote_commands/${uid}/ack`).set(initAckPayload));
                writeOps.push(db.ref(`remote_commands/${uid}/force_reload`).set(cmdPayload));
                writeOps.push(db.ref(`remote_commands/${uid}/ack`).set(initAckPayload));
                writeOps.push(db.ref(`system_commands/restart_by_user/${uid}`).set(cmdPayload));
            }
            if (targetDriverId) {
                writeOps.push(db.ref(`driver_positions/${targetDriverId}/remote_command`).set(cmdPayload));
            }
            await Promise.all(writeOps);
        }
        // Limpiar cualquier remanente del antiguo nodo compartido
        await db.ref('system_commands/restart_apps').remove().catch(() => {});

        // 2. Retrocompatibilidad inmediata con apps en turno activo (v1.2.244 o anterior):
        // Al tocar 'remoteRefreshTs' SOLO en el turno del usuario elegido (o todos si targetDriverId === 'all'),
        // DB.onChanges('shifts') ejecuta syncActiveShiftGPS() + enableForegroundService()
        let refreshedShifts = 0;
        const shiftsSnap = await db.ref(`fleets/${fleetId}/shifts`).orderByChild('status').equalTo('active').once('value');
        const activeShifts = shiftsSnap.val() || {};
        const updates = [];
        const normTargetName = targetDriverName ? targetDriverName.trim().toLowerCase() : '';
        for (const [shiftId, shift] of Object.entries(activeShifts)) {
            if (!shift) continue;
            const sDriverId = String(shift.driverId || '');
            const sDriverName = String(shift.driverName || '').trim().toLowerCase();
            const isMatch = targetDriverId === 'all' ||
                (sDriverId && (sDriverId === targetDriverId || sDriverId === targetFleetUserId)) ||
                (normTargetName && sDriverName === normTargetName);
            if (isMatch) {
                updates.push(
                    db.ref(`fleets/${fleetId}/shifts/${shiftId}`).update({ remoteRefreshTs: now })
                );
                refreshedShifts++;
            }
        }
        if (updates.length > 0) {
            await Promise.all(updates);
        }

        console.log(`🔄 [REMOTE-RESTART] Orden enviada (target=${targetDriverId}, name=${targetDriverName}, refreshedShifts=${refreshedShifts})`);
        res.json({ ok: true, commandId: cmdPayload.commandId, timestamp: now, targetDriverId, targetFleetUserId, targetDriverName, refreshedShifts });
    } catch (e) {
        console.error('❌ Error en /api/bot/restart-driver-apps:', e);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Confirmación (ACK) directa vía HTTP desde Web/Android ANTES de limpiar caché / recargar
app.post('/api/bot/remote-command-ack', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Database not ready' });

        const body = req.body || {};
        const fleetId = String(body.fleetId || '-OnPd8HaV1VZWBnYQQX7').trim();
        const rawIds = Array.isArray(body.driverIds) ? body.driverIds : [body.driverId, body.fleetUserId];
        const ids = Array.from(new Set(rawIds.filter(Boolean).map(x => String(x).trim()).filter(Boolean)));
        if (ids.length === 0) {
            return res.status(400).json({ ok: false, error: 'driverId required' });
        }

        const now = Date.now();
        const normStatus = String(body.status || 'executed').toLowerCase();
        const appVersion = String(body.appVersion || '').replace(/^v/i, '').trim();
        const cmdTs = Number(body.commandTimestamp || now);

        const ackPayload = {
            commandId: String(body.commandId || ('cmd_' + cmdTs)),
            commandTimestamp: cmdTs,
            status: normStatus,
            phase: String(body.phase || 'reloading'),
            appVersion,
            requiredAndroidVersion: body.requiredAndroidVersion || null,
            platform: String(body.platform || 'Web'),
            driverName: String(body.driverName || ''),
            executedAt: Number(body.executedAt || now),
            updatedAt: now
        };

        const cmdPatch = {
            status: normStatus === 'deferred_saving' ? 'pending' : 'executed',
            executedAt: ackPayload.executedAt,
            executedAppVersion: appVersion,
            phase: ackPayload.phase,
            updatedAt: now
        };

        const ops = [];
        for (const uid of ids) {
            ops.push(db.ref(`fleets/${fleetId}/remote_commands/${uid}/ack`).set(ackPayload).catch(() => {}));
            ops.push(db.ref(`fleets/${fleetId}/remote_commands/${uid}/force_reload`).update(cmdPatch).catch(() => {}));
            ops.push(db.ref(`remote_commands/${uid}/ack`).set(ackPayload).catch(() => {}));
            ops.push(db.ref(`remote_commands/${uid}/force_reload`).update(cmdPatch).catch(() => {}));
            if (uid !== 'all') {
                ops.push(db.ref(`driver_positions/${uid}/remote_command`).update(cmdPatch).catch(() => {}));
            }
        }
        await Promise.all(ops);
        console.log(`✅ [REMOTE-RESTART-ACK] Confirmado (${normStatus}/${ackPayload.phase}) para [${ids.join(',')}] v${appVersion || '?'}`);
        res.json({ ok: true, ack: ackPayload });
    } catch (e) {
        console.error('❌ Error en /api/bot/remote-command-ack:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Estado en tiempo real (ACK + comando + versión) de orden remota de reinicio/actualización
app.get('/api/bot/restart-command-status', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(500).json({ ok: false, error: 'Database not ready' });

        const driverId = String(req.query.driverId || '').trim();
        const fleetUserId = String(req.query.fleetUserId || '').trim();
        const fleetId = String(req.query.fleetId || '-OnPd8HaV1VZWBnYQQX7').trim();

        if (!driverId && !fleetUserId) {
            return res.status(400).json({ ok: false, error: 'driverId required' });
        }

        const [
            fleetAckA, fleetAckB,
            fleetCmdA, fleetCmdB,
            posCmdSnap,
            legacyAckA, legacyAckB,
            posSnap, posFleetSnap, userSnap
        ] = await Promise.all([
            driverId ? db.ref(`fleets/${fleetId}/remote_commands/${driverId}/ack`).once('value').catch(() => null) : null,
            (fleetUserId && fleetUserId !== driverId) ? db.ref(`fleets/${fleetId}/remote_commands/${fleetUserId}/ack`).once('value').catch(() => null) : null,
            driverId ? db.ref(`fleets/${fleetId}/remote_commands/${driverId}/force_reload`).once('value').catch(() => null) : null,
            (fleetUserId && fleetUserId !== driverId) ? db.ref(`fleets/${fleetId}/remote_commands/${fleetUserId}/force_reload`).once('value').catch(() => null) : null,
            (driverId && driverId !== 'all') ? db.ref(`driver_positions/${driverId}/remote_command`).once('value').catch(() => null) : null,
            driverId ? db.ref(`remote_commands/${driverId}/ack`).once('value').catch(() => null) : null,
            (fleetUserId && fleetUserId !== driverId) ? db.ref(`remote_commands/${fleetUserId}/ack`).once('value').catch(() => null) : null,
            driverId ? db.ref(`driver_positions/${driverId}`).once('value').catch(() => null) : null,
            (fleetUserId && fleetUserId !== driverId) ? db.ref(`driver_positions/${fleetUserId}`).once('value').catch(() => null) : null,
            (fleetUserId || driverId) ? db.ref(`fleets/${fleetId}/users/${fleetUserId || driverId}`).once('value').catch(() => null) : null
        ]);

        const ackCandidates = [
            fleetAckA ? fleetAckA.val() : null,
            fleetAckB ? fleetAckB.val() : null,
            legacyAckA ? legacyAckA.val() : null,
            legacyAckB ? legacyAckB.val() : null
        ].filter(Boolean);

        const rankStatus = (st) => {
            const s = String(st || '').toLowerCase();
            if (s === 'executed' || s === 'play_update_triggered') return 3;
            if (s === 'deferred_saving') return 2;
            return 1;
        };
        let ack = null;
        for (const cand of ackCandidates) {
            if (!ack) { ack = cand; continue; }
            const rC = rankStatus(cand.status);
            const rA = rankStatus(ack.status);
            const tC = Number(cand.updatedAt || cand.executedAt || 0);
            const tA = Number(ack.updatedAt || ack.executedAt || 0);
            if (rC > rA || (rC === rA && tC > tA)) {
                ack = cand;
            }
        }

        const cmdCandidates = [
            fleetCmdA ? fleetCmdA.val() : null,
            fleetCmdB ? fleetCmdB.val() : null,
            posCmdSnap ? posCmdSnap.val() : null
        ].filter(Boolean);
        let command = null;
        for (const c of cmdCandidates) {
            if (!command) { command = c; continue; }
            if (String(c.status || '').toLowerCase() === 'executed' && String(command.status || '').toLowerCase() !== 'executed') {
                command = c;
            } else if (Number(c.updatedAt || c.executedAt || c.timestamp || 0) > Number(command.updatedAt || command.executedAt || command.timestamp || 0)) {
                command = c;
            }
        }

        const posA = posSnap ? posSnap.val() : null;
        const posB = posFleetSnap ? posFleetSnap.val() : null;
        const usr = userSnap ? userSnap.val() : null;
        const liveAppVersion = (posA && posA.appVersion) || (posB && posB.appVersion) || (usr && usr.appVersion) || (ack && ack.appVersion) || '';

        res.json({ ok: true, ack, command, liveAppVersion });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Estado en tiempo real de QR/WhatsApp para polling móvil sin recarga completa
app.get('/api/bot/qr-status', async (req, res) => {
    try {
        let isConnected = false;
        let diag = {};
        let sentinelEnabled = true;

        if (typeof WhatsappBot !== 'undefined') {
            if (typeof WhatsappBot.isConnected === 'function') isConnected = WhatsappBot.isConnected();
            if (typeof WhatsappBot.getDiagnostics === 'function') diag = WhatsappBot.getDiagnostics() || {};
            if (typeof WhatsappBot.getBotConfig === 'function') {
                const cfg = WhatsappBot.getBotConfig() || {};
                sentinelEnabled = cfg.sentinel_enabled !== false;
            }
        }

        let qrUrl = diag.lastQr || null;
        if (!isConnected && !qrUrl && typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function') {
            const db = WhatsappBot.getDb();
            if (db) {
                const stSnap = await db.ref('bot_status').once('value').catch(() => null);
                const stVal = stSnap ? (stSnap.val() || {}) : {};
                if (stVal.qrUrl) qrUrl = stVal.qrUrl;
                if (stVal.connected) isConnected = true;
                if (stVal.phone && !diag.botNumber) diag.botNumber = stVal.phone;
            }
        }

        res.json({
            ok: true,
            connected: Boolean(isConnected),
            qrUrl: qrUrl || null,
            botNumber: diag.botNumber || null,
            sentinel_enabled: sentinelEnabled
        });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

function _hashControlPin(pinStr) {
    return crypto.createHash('sha256').update('FleetControl::' + String(pinStr || '').trim()).digest('hex');
}

async function _validateControlAdminPin({ pin, pinToken, db, fleetId = '-OnPd8HaV1VZWBnYQQX7' }) {
    const cleanPin = pin ? String(pin).trim() : '';
    const cleanToken = pinToken ? String(pinToken).trim() : '';

    // 1. Verificar PIN personalizado guardado explícitamente en Firebase (bot_config/admin_pin_hash)
    if (db) {
        try {
            const pinSnap = await db.ref('bot_config/admin_pin_hash').once('value');
            const storedHash = pinSnap.val();
            if (storedHash && typeof storedHash === 'string') {
                if (cleanToken && cleanToken === storedHash) return { valid: true, token: storedHash };
                if (cleanPin && _hashControlPin(cleanPin) === storedHash) return { valid: true, token: storedHash };
            }
        } catch (_) {}
    }

    // 2. Recopilar todos los PIN/hashes válidos de Administradores (texto plano, bcrypt $2..., DNI/Licencia)
    const validPlainCandidates = new Set([process.env.CONTROL_ADMIN_PIN || '22209365', '22209365']);
    const validBcryptHashes = new Set([
        '$2a$10$JswHkEinG9FEWxQ29O1nR.KCTF2Wh.wxP6wtQae5twtcfagFp6NbG', // JOSE CAS (owner flota)
        '$2a$10$M02ALoKj0UHo2f.wLCRtFOt8Xx..pCktLZ4332a0lEDj6BXBv5Sli', // Jose (owner globalUsers)
        '$2a$10$hNkrRkYl563NXotNCn9Yre/hBX/48CaPEkIw7k4uBLlfhpasfNPKS'  // jose Cas (perfil chofer del dueño)
    ]);

    if (db) {
        try {
            const [fleetUsersSnap, globalUsersSnap] = await Promise.all([
                db.ref(`fleets/${fleetId}/users`).once('value'),
                db.ref('globalUsers').once('value').catch(() => null)
            ]);
            const collectFromMap = (mapVal, requireFleetMatch) => {
                if (!mapVal) return;
                for (const u of Object.values(mapVal)) {
                    if (!u) continue;
                    if (requireFleetMatch && u.fleetId && String(u.fleetId) !== String(fleetId)) continue;
                    const rolesArr = Array.isArray(u.roles) ? u.roles : [];
                    const isAdminAccount = u.role === 'owner' || u.role === 'titular' || u.role === 'admin' ||
                        u.isAdmin === true || rolesArr.includes('admin') || rolesArr.includes('owner');
                    if (!isAdminAccount) continue;
                    if (u.pin) {
                        const pinStr = String(u.pin).trim();
                        if (pinStr.startsWith('$2')) {
                            validBcryptHashes.add(pinStr);
                        } else if (pinStr) {
                            validPlainCandidates.add(pinStr);
                        }
                    }
                    if (u.licenseNumber) validPlainCandidates.add(String(u.licenseNumber).trim());
                    if (u.dni) validPlainCandidates.add(String(u.dni).trim());
                }
            };
            collectFromMap(fleetUsersSnap ? fleetUsersSnap.val() : null, false);
            collectFromMap(globalUsersSnap ? globalUsersSnap.val() : null, true);
        } catch (_) {}
    }

    for (const candidate of validPlainCandidates) {
        const token = _hashControlPin(candidate);
        if (cleanToken && cleanToken === token) return { valid: true, token };
        if (cleanPin && cleanPin === candidate) return { valid: true, token };
    }

    for (const bHash of validBcryptHashes) {
        const token = _hashControlPin(bHash);
        if (cleanToken && cleanToken === token) return { valid: true, token };
        if (cleanPin) {
            try {
                if (bcrypt.compareSync(cleanPin, bHash)) {
                    return { valid: true, token };
                }
            } catch (_) {}
        }
    }

    return { valid: false };
}

app.post('/api/bot/verify-admin-pin', async (req, res) => {
    try {
        const db = (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function') ? WhatsappBot.getDb() : null;
        const { pin, pinToken } = req.body || {};
        const check = await _validateControlAdminPin({ pin, pinToken, db });
        if (!check.valid) {
            return res.status(401).json({ ok: false, error: 'PIN incorrecto' });
        }
        res.json({ ok: true, pinToken: check.token });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/bot/set-admin-pin', async (req, res) => {
    try {
        const db = (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function') ? WhatsappBot.getDb() : null;
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible' });

        const { currentPin, pinToken, newPin } = req.body || {};
        const cleanNew = newPin ? String(newPin).trim() : '';
        if (cleanNew.length < 4) {
            return res.status(400).json({ ok: false, error: 'El nuevo PIN debe tener al menos 4 dígitos' });
        }

        const check = await _validateControlAdminPin({ pin: currentPin, pinToken, db });
        if (!check.valid) {
            return res.status(401).json({ ok: false, error: 'PIN actual incorrecto' });
        }

        const newHash = _hashControlPin(cleanNew);
        await db.ref('bot_config/admin_pin_hash').set(newHash);
        res.json({ ok: true, pinToken: newHash });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/bot/send-document', async (req, res) => {
    try {
        const db = (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function') ? WhatsappBot.getDb() : null;
        const { pin, pinToken, phone, fileBase64, fileName, caption, mimeType } = req.body || {};
        const check = await _validateControlAdminPin({ pin, pinToken, db });
        if (!check.valid) {
            return res.status(401).json({ ok: false, error: 'PIN de administrador inválido' });
        }
        const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');
        if (!cleanPhone || !fileBase64) {
            return res.status(400).json({ ok: false, error: 'phone y fileBase64 son obligatorios' });
        }
        const cleanB64 = String(fileBase64).includes(',') ? String(fileBase64).split(',')[1] : String(fileBase64);
        const fileBuffer = Buffer.from(cleanB64, 'base64');
        if (typeof WhatsappBot.sendDocumentMessage !== 'function') {
            return res.status(503).json({ ok: false, error: 'Bot no disponible' });
        }
        const botRes = await WhatsappBot.sendDocumentMessage(
            cleanPhone,
            fileBuffer,
            fileName || 'FleetAdmin_Control_v1.0.0.apk',
            caption || '',
            mimeType || 'application/vnd.android.package-archive'
        );
        if (!botRes || !botRes.success) {
            return res.status(502).json({ ok: false, error: botRes?.reason || botRes?.error || 'No se pudo enviar por WhatsApp' });
        }
        res.json({ ok: true, targetJid: botRes.targetJid, messageId: botRes.messageId });
    } catch (e) {
        console.error('❌ [SEND-DOC-API] Error:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// ============================================
// ENDPOINTS GESTIÓN COMPLETA DE GRUPOS (CRUD & WHITELIST)
// ============================================

app.get('/api/grupos', async (req, res) => {
    try {
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getGroupsList === 'function') {
            const groups = WhatsappBot.getGroupsList();
            return res.json({ ok: true, groups });
        }
        const db = typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function' ? WhatsappBot.getDb() : null;
        if (db) {
            const [cfgSnap, namesSnap, delSnap] = await Promise.all([
                db.ref('bot_config/group_settings').once('value'),
                db.ref('bot_group_names').once('value'),
                db.ref('bot_config/deleted_groups').once('value')
            ]);
            const deletedMap = delSnap.val() || {};
            const deletedJids = new Set(Object.values(deletedMap).map(v => typeof v === 'string' ? v : v?.jid).filter(Boolean));
            const groupSettings = cfgSnap.val() || {};
            const groupNames = namesSnap.val() || {};
            const list = [];
            const seen = new Set();
            for (const item of Object.values(groupSettings)) {
                if (item && item.jid && !deletedJids.has(item.jid) && !deletedJids.has(item.jid.replace(/[^a-zA-Z0-9_-]/g, '_'))) {
                    seen.add(item.jid);
                    list.push({ jid: item.jid, name: item.name || item.jid, enabled: item.enabled !== false });
                }
            }
            for (const item of Object.values(groupNames)) {
                if (item && item.jid && !deletedJids.has(item.jid) && !deletedJids.has(item.jid.replace(/[^a-zA-Z0-9_-]/g, '_')) && !seen.has(item.jid)) {
                    seen.add(item.jid);
                    list.push({ jid: item.jid, name: item.name || item.jid, enabled: true });
                }
            }
            return res.json({ ok: true, groups: list });
        }
        res.status(503).json({ ok: false, error: 'Servicio no disponible' });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/grupos', async (req, res) => {
    try {
        let { jid, name, enabled } = req.body || {};
        if (!jid) return res.status(400).json({ ok: false, error: 'El JID del grupo es obligatorio' });
        jid = String(jid).trim();
        if (!jid.endsWith('@g.us')) {
            jid = jid.replace(/@.*$/, '') + '@g.us';
        }
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.addGroup === 'function') {
            const group = await WhatsappBot.addGroup(jid, name, enabled !== false);
            return res.json({ ok: true, group });
        }
        const db = typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function' ? WhatsappBot.getDb() : null;
        if (db) {
            const safeKey = jid.replace(/[^a-zA-Z0-9_-]/g, '_');
            const groupName = (name && String(name).trim()) ? String(name).trim() : jid;
            const item = { jid, name: groupName, enabled: enabled !== false, updatedAt: Date.now() };
            await db.ref(`bot_config/deleted_groups/${safeKey}`).remove().catch(() => {});
            await db.ref(`bot_config/group_settings/${safeKey}`).set(item);
            await db.ref(`bot_group_names/${safeKey}`).set({ jid, name: groupName });
            return res.json({ ok: true, group: item });
        }
        res.status(503).json({ ok: false, error: 'Bot no inicializado' });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.put(['/api/grupos/:jid', '/api/grupos'], async (req, res) => {
    try {
        let rawJid = req.params?.jid || req.body?.jid;
        if (!rawJid) return res.status(400).json({ ok: false, error: 'JID es requerido' });
        let jid = decodeURIComponent(String(rawJid)).trim();
        if (!jid.endsWith('@g.us')) {
            jid = jid.replace(/@.*$/, '') + '@g.us';
        }
        const { name, enabled } = req.body || {};
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.setGroupSetting === 'function') {
            const group = await WhatsappBot.setGroupSetting(jid, enabled, name);
            return res.json({ ok: true, group });
        }
        const db = typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function' ? WhatsappBot.getDb() : null;
        if (db) {
            const safeKey = jid.replace(/[^a-zA-Z0-9_-]/g, '_');
            await db.ref(`bot_config/deleted_groups/${safeKey}`).remove().catch(() => {});
            const snap = await db.ref(`bot_config/group_settings/${safeKey}`).once('value');
            const item = snap.val() || { jid, name: jid, enabled: true };
            if (typeof enabled !== 'undefined') item.enabled = Boolean(enabled);
            if (name && String(name).trim()) item.name = String(name).trim();
            item.updatedAt = Date.now();
            await db.ref(`bot_config/group_settings/${safeKey}`).set(item);
            if (item.name) {
                await db.ref(`bot_group_names/${safeKey}`).set({ jid, name: item.name });
            }
            return res.json({ ok: true, group: item });
        }
        res.status(503).json({ ok: false, error: 'Bot no inicializado' });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.delete(['/api/grupos/:jid', '/api/grupos'], async (req, res) => {
    try {
        let rawJid = req.params?.jid || req.body?.jid || req.query?.jid;
        if (!rawJid) return res.status(400).json({ ok: false, error: 'JID es requerido para eliminar' });
        let jid = decodeURIComponent(String(rawJid)).trim();
        if (!jid.endsWith('@g.us')) {
            jid = jid.replace(/@.*$/, '') + '@g.us';
        }
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.deleteGroup === 'function') {
            const result = await WhatsappBot.deleteGroup(jid);
            return res.json({ ok: true, message: 'Grupo eliminado correctamente', ...result });
        }
        const db = typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function' ? WhatsappBot.getDb() : null;
        if (db) {
            const safeKey = jid.replace(/[^a-zA-Z0-9_-]/g, '_');
            await db.ref(`bot_config/deleted_groups/${safeKey}`).set(jid);
            await db.ref(`bot_config/group_settings/${safeKey}`).remove().catch(() => {});
            await db.ref(`bot_group_names/${safeKey}`).remove().catch(() => {});
            return res.json({ ok: true, message: 'Grupo eliminado correctamente', jid });
        }
        res.status(503).json({ ok: false, error: 'Bot no inicializado' });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/bot/group-setting', async (req, res) => {
    try {
        const { jid, enabled, customName } = req.body || {};
        if (!jid) return res.status(400).json({ ok: false, error: 'jid is required' });
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.setGroupSetting === 'function') {
            const result = await WhatsappBot.setGroupSetting(jid, enabled, customName);
            return res.json({ ok: true, group: result });
        }
        res.status(503).json({ ok: false, error: 'Bot no inicializado' });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/bot/group-toggle-all', async (req, res) => {
    try {
        const { enabled } = req.body || {};
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.toggleAllGroups === 'function') {
            const result = await WhatsappBot.toggleAllGroups(enabled);
            return res.json(result);
        }
        res.status(503).json({ ok: false, error: 'Bot no inicializado' });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.get('/api/bot/diagnostics', (req, res) => {
    try {
        const diag = typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDiagnostics === 'function' ? WhatsappBot.getDiagnostics() : {};
        const groups = typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getGroupCache === 'function' ? WhatsappBot.getGroupCache() : {};
        res.json({ ok: true, ...diag, groups, timestamp: new Date().toISOString() });
    } catch(e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.get('/api/bot/live-events', async (req, res) => {
    try {
        const db = typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function' ? WhatsappBot.getDb() : null;
        if (!db) return res.status(503).json({ ok: false, error: 'DB no disponible' });
        const snap = await db.ref('bot_live_events').limitToLast(30).once('value');
        res.json({ ok: true, events: snap.val() || {} });
    } catch(e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/bot/send-trabajo', async (req, res) => {
    try {
        const text = req.body?.text || '🤖 FleetAdmin Centinela activo y listo en el grupo Trabajo.';
        const result = await WhatsappBot.sendTextMessage('120363233913674611@g.us', text);
        res.json({ ok: true, result });
    } catch(e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/bot/simulate-group-message', async (req, res) => {
    try {
        const text = req.body?.text || 'Operativo de fiscalización en Belgrano y Rioja';
        const groupJid = req.body?.jid || '120363233913674611@g.us';
        const sender = req.body?.sender || '5493417327248@s.whatsapp.net';
        const pushName = req.body?.pushName || 'Marianela González';
        const mockMsg = {
            key: {
                remoteJid: groupJid,
                fromMe: false,
                id: 'SIM_' + Date.now(),
                participant: sender
            },
            message: {
                conversation: text
            },
            messageTimestamp: Math.floor(Date.now() / 1000),
            pushName: pushName
        };
        const ok = typeof WhatsappBot.emitMockMessage === 'function'
            ? WhatsappBot.emitMockMessage(mockMsg)
            : false;
        res.json({ ok, simulatedMessage: mockMsg });
    } catch(e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/bot/flush', (req, res) => {
    try {
        const ok = typeof WhatsappBot.flushBuffer === 'function' ? WhatsappBot.flushBuffer() : false;
        res.json({ ok, message: 'Buffer vaciado' });
    } catch(e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// ============================================
// Endpoint para Reporte de Infracción de Chofer (Copiloto / App)
// ============================================
app.post('/api/driver/speed-infraction', async (req, res) => {
    try {
        const { driver_id, driverName, radarId, radarName, radarAddress, radarLimit, speed } = req.body;
        if (!driver_id) {
            return res.status(400).json({ ok: false, error: 'driver_id is required' });
        }

        let radar = null;
        const allRadars = SpeedInfractions.getRadars();
        if (radarId) {
            radar = allRadars.find(r => r.id === radarId);
        }
        if (!radar && radarName) {
            radar = allRadars.find(r => r.name.toLowerCase() === radarName.toLowerCase());
        }
        if (!radar) {
            radar = {
                id: radarId || 'radar_custom',
                name: radarName || 'Fotomulta',
                address: radarAddress || radarName || 'Rosario',
                limit: radarLimit || 40
            };
        }

        const result = await SpeedInfractions.reportInfraction({
            driverId: driver_id,
            driverName: driverName,
            radar: radar,
            speed: parseFloat(speed) || 0,
            source: 'client_copilot'
        });

        res.json(result);
    } catch (e) {
        console.error('❌ Error en /api/driver/speed-infraction:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Endpoint de prueba manual para enviar reporte de fotomulta al grupo Trabajo
app.post('/api/bot/test-speed-infraction', async (req, res) => {
    try {
        const { driverName, vehicleName, radarIndex, speed } = req.body;
        const result = await SpeedInfractions.testInfraction(
            driverName || 'Pablo',
            vehicleName || 'Chevrolet Cobalt LT (01)',
            radarIndex !== undefined ? parseInt(radarIndex) : 0,
            speed !== undefined ? parseFloat(speed) : 58
        );
        res.json({ ok: true, result });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});


// Endpoint de diagnóstico para verificar los archivos de audio en Render
app.get('/api/debug/audio-files', (req, res) => {
    try {
        const audioPath = path.join(__dirname, 'audio');
        const exists = fs.existsSync(audioPath);
        let files = [];
        if (exists) {
            files = fs.readdirSync(audioPath).map(file => {
                const stat = fs.statSync(path.join(audioPath, file));
                return {
                    name: file,
                    size: stat.size,
                    mtime: stat.mtime
                };
            });
        }
        res.json({
            ok: true,
            serverDirname: __dirname,
            audioPath: audioPath,
            exists: exists,
            files: files,
            timestamp: new Date().toISOString()
        });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});



// Endpoint para resetear la sesión corrompida (MAC malo)
app.post('/api/bot/reset-session', async (req, res) => {
    try {
        console.log('🔄 [RESET] Limpiando sesión corrompida por petición manual...');
        await WhatsappBot.resetSession();
        res.json({ ok: true, message: 'Sesión limpiada. El bot va a pedir QR nuevo en los logs.' });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});
// Endpoint para CURACIÓN RÁPIDA de sesión (Soft Reset)
// Cura el error "MAC Malo" / 440 sin forzar un nuevo código QR!!!
app.all('/api/bot/soft-reset', async (req, res) => {
    try {
        console.log('🔧 [SOFT-RESET] Solicitud de curación rápida manual recibida...');
        await WhatsappBot.softResetSession();
        res.json({ ok: true, message: '¡Curación rápida completada! Intentando reconectar conservando emparejamiento.' });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Inyectar alerta de prueba directamente a Firebase (sin pasar por WhatsApp)
// Útil para verificar que el mapa lee alertas correctamente
app.post('/api/bot/test-alert', async (req, res) => {
    try {
        const fleetId = await WhatsappBot.getFleetId();
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Firebase no disponible' });

        const testNowMs = Date.now();
        const alertId = `test_${testNowMs}`;
        const alertData = {
            id: alertId,
            type: req.body?.type || 'police',
            location: req.body?.location || 'Salta y Oroño (PRUEBA)',
            lat: req.body?.lat || -32.9468,
            lng: req.body?.lng || -60.6393,
            timestamp: testNowMs,
            createdAt: new Date(testNowMs).toISOString(),
            createdAtAR: _formatArgentinaIso(testNowMs),
            timeZone: 'America/Argentina/Buenos_Aires',
            expiresAt: testNowMs + (60 * 60 * 1000),
            authorName: 'Test Manual',
            confirmations: 1,
            status: 'active',
            source: 'test_manual',
            approximate: false
        };
        await db.ref(`fleets/${fleetId}/traffic_alerts/${alertId}`).set(alertData);
        await db.ref(`global_traffic_alerts/${alertId}`).set(alertData);
        res.json({ ok: true, fleetId, alertId, message: `✅ Alerta de prueba guardada en fleets/${fleetId}/traffic_alerts/${alertId} y global_traffic_alerts` });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Ver qué fleet ID está usando el bot
app.get('/api/bot/fleet-id', async (req, res) => {
    try {
        const fleetId = await WhatsappBot.getFleetId();
        res.json({ ok: true, fleetId });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Obtener estadísticas exactas de kilómetros de cada auto calculadas desde los turnos de la app
app.get('/api/fleet/km-stats', async (req, res) => {
    try {
        const fleetId = req.query.fleetId || (typeof WhatsappBot.getFleetId === 'function' ? await WhatsappBot.getFleetId() : '-OnPd8HaV1VZWBnYQQX7');
        const yearMonth = req.query.month || new Date().toISOString().substring(0, 7);
        if (typeof WhatsappBot.getVehicleKmStats === 'function') {
            const stats = await WhatsappBot.getVehicleKmStats(fleetId, yearMonth);
            res.json({ ok: true, stats });
        } else {
            res.status(500).json({ ok: false, error: 'WhatsappBot.getVehicleKmStats no está disponible' });
        }
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});



// List Gemini Models
app.get('/api/bot/list-models', async (req, res) => {
    try {
        const axios = require('axios');
        const WhatsappBot = require('./js/bot/whatsapp-bot');
        const key = process.env.GEMINI_API_KEY || (typeof WhatsappBot.getGeminiKey === 'function' ? WhatsappBot.getGeminiKey() : null);
        if (!key) return res.status(400).json({ error: 'No key' });
        
        const response = await axios.get(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`);
        res.json({ ok: true, models: response.data });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message, data: e.response?.data });
    }
});

// Ver todos los fleets
app.get('/api/bot/fleets', async (req, res) => {
    try {
        const WhatsappBot = require('./js/bot/whatsapp-bot');
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ error: 'DB not ready' });
        const snap = await db.ref('fleets').once('value');
        res.json({ ok: true, fleets: snap.val() });
    } catch(e) {
        res.status(500).json({ error: e.message });
    }
});

// Diagnóstico de cola de WhatsApp y estado de comprobantes
app.get('/api/bot/queue-status', (req, res) => {
    try {
        const WhatsappBot = require('./js/bot/whatsapp-bot');
        const status = typeof WhatsappBot.getQueueStatus === 'function'
            ? WhatsappBot.getQueueStatus()
            : { queueSize: 0, sample: [] };
        const key = typeof WhatsappBot.getGeminiKey === 'function' ? WhatsappBot.getGeminiKey() : process.env.GEMINI_API_KEY;
        res.json({
            ok: true,
            hasGeminiKey: !!key,
            ...status
        });
    } catch(e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// ============================================
// Endpoints de Pagos y Efectivo Pendientes
// ============================================

// Listar pagos y avisos de efectivo pendientes de confirmación
app.get('/api/bot/pending-payments', async (req, res) => {
    try {
        const WhatsappBot = require('./js/bot/whatsapp-bot');
        const fleetId = req.query.fleetId || await WhatsappBot.getFleetId();
        const payments = typeof WhatsappBot.listPendingPayments === 'function'
            ? await WhatsappBot.listPendingPayments(fleetId)
            : [];
        res.json({ ok: true, payments });
    } catch(e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Confirmar e ingresar pago al balance
app.post('/api/bot/pending-payments/confirm', async (req, res) => {
    try {
        const WhatsappBot = require('./js/bot/whatsapp-bot');
        const { code, fleetId } = req.body;
        if (typeof WhatsappBot.confirmPendingPayment !== 'function') {
            return res.status(500).json({ ok: false, error: 'Función no disponible en el bot.' });
        }
        const result = await WhatsappBot.confirmPendingPayment(code, fleetId, 'web_dashboard');
        res.json(result);
    } catch(e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Rechazar pago pendiente
app.post('/api/bot/pending-payments/reject', async (req, res) => {
    try {
        const WhatsappBot = require('./js/bot/whatsapp-bot');
        const { code, fleetId } = req.body;
        if (typeof WhatsappBot.rejectPendingPayment !== 'function') {
            return res.status(500).json({ ok: false, error: 'Función no disponible en el bot.' });
        }
        const result = await WhatsappBot.rejectPendingPayment(code, fleetId, 'web_dashboard');
        res.json(result);
    } catch(e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});


// ============================================
// In-App Update: Version Control Endpoints
// ============================================

// Check minimum required versions & live Force Update config
app.get('/api/version-check', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        let minVersionCode = 53;
        let minVersionName = "1.2.245";
        let minVersionWeb = "1.2.251";
        let minVersionAndroid = "1.2.245";
        let playStoreUrl = "https://play.google.com/store/apps/details?id=com.fleetadminpro.app";
        let updateMessage = "Actualización obligatoria requerida para continuar trabajando.";
        let forceUpdate = false;

        if (db) {
            const [legacySnap, vcSnap] = await Promise.all([
                db.ref('global_settings/min_version').once('value'),
                db.ref('app_config/version_control').once('value')
            ]);
            const legacy = legacySnap.val();
            if (legacy) {
                if (legacy.minVersionCode) minVersionCode = parseInt(legacy.minVersionCode);
                if (legacy.minVersionName) {
                    minVersionName = legacy.minVersionName;
                    minVersionAndroid = legacy.minVersionName;
                }
                if (legacy.playStoreUrl) playStoreUrl = legacy.playStoreUrl;
            }
            const vc = vcSnap.val();
            if (vc) {
                if (vc.min_version_web) minVersionWeb = vc.min_version_web;
                if (vc.min_version_android) {
                    minVersionAndroid = vc.min_version_android;
                    minVersionName = vc.min_version_android;
                }
                if (vc.android_update_url) playStoreUrl = vc.android_update_url;
                if (vc.update_message) updateMessage = vc.update_message;
                if (typeof vc.force_update === 'boolean') forceUpdate = vc.force_update;
            }
            if (!forceUpdate) {
                minVersionCode = 53;
            } else {
                const patchNum = parseInt(String(minVersionAndroid || '').split('.')[2] || '0', 10);
                if (patchNum >= 240) {
                    minVersionCode = Math.max(minVersionCode, patchNum - 76);
                }
            }
        }
        res.json({
            min_required_version_code: minVersionCode,
            min_required_version_name: minVersionName,
            play_store_url: playStoreUrl,
            min_version_web: minVersionWeb,
            min_version_android: minVersionAndroid,
            android_update_url: playStoreUrl,
            update_message: updateMessage,
            force_update: forceUpdate
        });
    } catch (e) {
        console.error('⚠️ Error checking version from DB:', e.message);
        res.json({
            min_required_version_code: 53,
            min_required_version_name: "1.2.245",
            play_store_url: "https://play.google.com/store/apps/details?id=com.fleetadminpro.app",
            min_version_web: "1.2.251",
            min_version_android: "1.2.245",
            android_update_url: "https://play.google.com/store/apps/details?id=com.fleetadminpro.app",
            update_message: "Actualización obligatoria requerida para continuar trabajando.",
            force_update: false
        });
    }
});

// Publish or update Force Update configuration in Firebase RTDB (app_config/version_control)
app.post('/api/admin/version-control', async (req, res) => {
    try {
        const db = (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function')
            ? WhatsappBot.getDb()
            : null;
        if (!db) {
            return res.status(503).json({ ok: false, error: 'Base de datos no disponible' });
        }

        const existingSnap = await db.ref('app_config/version_control').once('value').catch(() => null);
        const existing = (existingSnap && existingSnap.val()) || {};

        const body = req.body || {};
        const minVersionWeb = String(body.min_version_web || existing.min_version_web || '1.2.251').replace(/^v/i, '').trim();
        const minVersionAndroid = String(body.min_version_android || existing.min_version_android || '1.2.245').replace(/^v/i, '').trim();
        const androidUpdateUrl = String(body.android_update_url || existing.android_update_url || 'https://play.google.com/store/apps/details?id=com.fleetadminpro.app').trim();
        const updateMessage = String(body.update_message || existing.update_message || 'Mejoras críticas de rendimiento y rastreo GPS.').trim();
        const forceUpdate = typeof body.force_update === 'boolean'
            ? body.force_update
            : (typeof existing.force_update === 'boolean' ? existing.force_update : false);

        const payload = {
            min_version_web: minVersionWeb,
            min_version_android: minVersionAndroid,
            update_message: updateMessage,
            android_update_url: androidUpdateUrl,
            force_update: forceUpdate,
            force_update_android: forceUpdate,
            updated_at: new Date().toISOString(),
            updated_by: body.updated_by || 'admin_panel'
        };

        const patchNum = parseInt(minVersionAndroid.split('.')[2] || '0', 10);
        const inferredCode = (forceUpdate && patchNum >= 240) ? (patchNum - 76) : 53;

        await db.ref('app_config/version_control').set(payload);
        await db.ref('global_settings/min_version').update({
            minVersionCode: inferredCode,
            minVersionName: minVersionAndroid,
            playStoreUrl: androidUpdateUrl,
            updatedAt: payload.updated_at
        }).catch(() => {});

        console.log(`🚀 [FORCE-UPDATE] Publicado por admin: web=${minVersionWeb}, android=${minVersionAndroid}, force=${forceUpdate}`);
        res.json({ ok: true, config: payload });
    } catch (e) {
        console.error('❌ Error en /api/admin/version-control:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// ====================================================
// GOOGLE SHEETS & DRIVE API (Auto-Creación de Planillas)
// ====================================================
const crypto = require('crypto');

function base64UrlEncode(strOrBuffer) {
    const buf = Buffer.isBuffer(strOrBuffer) ? strOrBuffer : Buffer.from(strOrBuffer, 'utf8');
    return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getGoogleAccessToken() {
    try {
        let certData = null;
        let possiblePaths = [
            path.join(__dirname, 'fleetadmin-pro-firebase-adminsdk-fbsvc-2e94e5db0a.json'),
            path.join(__dirname, '../../fleetadmin-pro-firebase-adminsdk-fbsvc-2e94e5db0a.json'),
            path.join(__dirname, 'data/firebase-service-account.json')
        ];

        for (const p of possiblePaths) {
            if (fs.existsSync(p)) {
                try { certData = JSON.parse(fs.readFileSync(p, 'utf8')); break; } catch(e){}
            }
            if (fs.existsSync(p + '.base64')) {
                try {
                    const b64Str = fs.readFileSync(p + '.base64', 'utf8').trim();
                    certData = JSON.parse(Buffer.from(b64Str, 'base64').toString('utf8'));
                    break;
                } catch(e){}
            }
        }

        if (!certData && process.env.FIREBASE_SERVICE_ACCOUNT) {
            const raw = process.env.FIREBASE_SERVICE_ACCOUNT.trim();
            try {
                if (raw.startsWith('{')) {
                    certData = JSON.parse(raw);
                } else {
                    certData = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
                }
            } catch(e){}
        }

        if (!certData) {
            const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim().replace(/^"|"$/g, '');
            let privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').trim().replace(/^"|"$/g, '');
            if (privateKey) privateKey = privateKey.replace(/\\n/g, '\n');

            if (clientEmail && privateKey.length > 50) {
                certData = { client_email: clientEmail, private_key: privateKey };
            }
        }

        if (!certData || !certData.client_email || !certData.private_key) {
            console.warn('⚠️ Google Service Account no disponible para API token directo.');
            return null;
        }

        const now = Math.floor(Date.now() / 1000);
        const header = { alg: 'RS256', typ: 'JWT' };
        const claimSet = {
            iss: certData.client_email,
            scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive',
            aud: 'https://oauth2.googleapis.com/token',
            exp: now + 3600,
            iat: now
        };

        const encodedHeader = base64UrlEncode(JSON.stringify(header));
        const encodedClaimSet = base64UrlEncode(JSON.stringify(claimSet));
        const signatureInput = `${encodedHeader}.${encodedClaimSet}`;

        const signer = crypto.createSign('RSA-SHA256');
        signer.update(signatureInput);
        const signature = base64UrlEncode(signer.sign(certData.private_key));

        const jwt = `${signatureInput}.${signature}`;

        const axios = require('axios');
        const tokenRes = await axios.post('https://oauth2.googleapis.com/token', 
            `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
            { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 }
        );

        return tokenRes.data?.access_token || null;
    } catch(e) {
        console.error('❌ Error obteniendo Google OAuth Token:', e.message);
        return null;
    }
}

async function autoCreateGoogleSpreadsheet(fleetId = '-OnPd8HaV1VZWBnYQQX7') {
    fleetId = await _resolveServerFleetId(fleetId);
    const accessToken = await getGoogleAccessToken();
    if (!accessToken) {
        throw new Error('No se pudieron obtener credenciales de Google Service Account para crear la planilla.');
    }

    const axios = require('axios');

    // 1. Crear la planilla vía Google Sheets REST API
    try {
        const createRes = await axios.post('https://sheets.googleapis.com/v4/spreadsheets', {
            properties: {
                title: `FleetAdmin Pro - Balances y Comprobantes (${new Date().toLocaleDateString('es-AR')})`
            },
            sheets: [
                {
                    properties: { title: 'Movimientos' },
                    data: [
                        {
                            startRow: 0,
                            startColumn: 0,
                            rowData: [
                                {
                                    values: [
                                        { userEnteredValue: { stringValue: "ID Movimiento" } },
                                        { userEnteredValue: { stringValue: "Fecha" } },
                                        { userEnteredValue: { stringValue: "Tipo" } },
                                        { userEnteredValue: { stringValue: "Monto ($)" } },
                                        { userEnteredValue: { stringValue: "Concepto" } },
                                        { userEnteredValue: { stringValue: "Emisor / Receptor" } },
                                        { userEnteredValue: { stringValue: "Origen" } }
                                    ]
                                }
                            ]
                        }
                    ]
                }
            ]
        }, {
            headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            timeout: 15000
        });

        const spreadsheetId = createRes.data?.spreadsheetId;
        const spreadsheetUrl = createRes.data?.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

        if (!spreadsheetId) {
            throw new Error('Google Sheets API no devolvió ID de la planilla.');
        }

        // 2. Hacer pública la planilla en Google Drive (permiso de lectura/escritura)
        try {
            await axios.post(`https://www.googleapis.com/drive/v3/files/${spreadsheetId}/permissions`, {
                role: 'writer',
                type: 'anyone'
            }, {
                headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
                timeout: 10000
            });
        } catch(permErr) {
            console.warn('⚠️ No se pudo compartir públicamente la planilla:', permErr.message);
        }

        // 3. Guardar URL en la base de datos Firebase de la flota
        const db = WhatsappBot.getDb();
        if (db && fleetId) {
            await db.ref(`fleets/${fleetId}/settings/google_sheet_id`).set(spreadsheetUrl);
        }

        console.log(`✨ [GOOGLE-SHEETS] Planilla creada y configurada con éxito: ${spreadsheetUrl}`);
        return { spreadsheetId, spreadsheetUrl };
    } catch(apiErr) {
        console.error('❌ [GOOGLE-SHEETS-API] Error al crear la planilla:', apiErr.response?.data || apiErr.message);
        const gMessage = apiErr.response?.data?.error?.message || apiErr.message;
        if (gMessage.includes('Google Sheets API') || gMessage.includes('disabled')) {
            throw new Error(`Google Sheets API no está activada en Google Cloud Console (Project ID: 289124272326). Para usar la creación directa, activá la API en Google Cloud Console, o vinculá tu planilla usando la URL de Apps Script Webhook (botón Ver Apps Script).`);
        }
        throw new Error(`Error de Google API: ${gMessage}`);
    }
}

async function _resolveServerFleetId(providedId) {
    if (providedId && providedId !== 'jose07' && providedId !== 'default' && providedId !== 'null' && providedId !== 'undefined') {
        return providedId;
    }
    if (typeof WhatsappBot.getFleetId === 'function') {
        try {
            const fid = await WhatsappBot.getFleetId();
            if (fid && fid !== 'jose07') return fid;
        } catch(e) {}
    }
    return '-OnPd8HaV1VZWBnYQQX7';
}

// Endpoint para consultar fleetId activo
app.get('/api/bot/fleet-id', async (req, res) => {
    try {
        const fleetId = await _resolveServerFleetId(req.query.fleetId);
        return res.json({ ok: true, fleetId });
    } catch(e) {
        return res.json({ ok: true, fleetId: '-OnPd8HaV1VZWBnYQQX7' });
    }
});

// Endpoint CSV para sincronización automática instantánea en Google Sheets con =IMPORTDATA(...)
app.get('/api/sheets/csv', async (req, res) => {
    try {
        const fleetId = await _resolveServerFleetId(req.query.fleetId);
        const db = WhatsappBot.getDb();
        if (!db) {
            return res.status(503).send('Base de datos no disponible');
        }

        const snap = await db.ref(`fleets/${fleetId}/movements`).once('value');
        const movementsObj = snap.val() || {};
        const movements = Object.values(movementsObj).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

        // Cabecera CSV en español
        let csv = 'ID Movimiento,Fecha,Tipo,Monto ($),Concepto,Emisor / Chofer,Origen\n';

        for (const m of movements) {
            const id = `"${(m.id || '').replace(/"/g, '""')}"`;
            const date = `"${(m.date ? new Date(m.date).toLocaleString('es-AR') : new Date().toLocaleString('es-AR')).replace(/"/g, '""')}"`;
            const type = `"${(m.type || 'Ingreso').replace(/"/g, '""')}"`;
            const amount = Number(m.amount) || 0;
            const concept = `"${(m.concept || '').replace(/"/g, '""')}"`;
            const party = `"${(m.party || m.driverName || '').replace(/"/g, '""')}"`;
            const source = `"${(m.source || 'WhatsApp Bot').replace(/"/g, '""')}"`;

            csv += `${id},${date},${type},${amount},${concept},${party},${source}\n`;
        }

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `inline; filename="balance_${fleetId}.csv"`);
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.send(csv);
    } catch (e) {
        console.error('❌ [SHEETS-CSV] Error generando CSV de balance:', e.message);
        return res.status(500).send('Error generando CSV: ' + e.message);
    }
});

// Endpoint para auto-crear planilla de Google Sheets
app.post('/api/sheets/auto-create', async (req, res) => {
    try {
        const fleetId = await _resolveServerFleetId(req.body.fleetId);
        console.log(`✨ [AUTO-CREATE-SHEET] Solicitada creación de Google Sheet para flota: ${fleetId}`);
        const result = await autoCreateGoogleSpreadsheet(fleetId);

        return res.json({
            ok: true,
            spreadsheetUrl: result.spreadsheetUrl,
            spreadsheetId: result.spreadsheetId,
            message: 'Planilla de Google Sheets creada automáticamente y vinculada a tu flota 📊✨'
        });
    } catch(e) {
        console.error('❌ [AUTO-CREATE-SHEET] Error creando planilla:', e.message);
        const host = req.get('host') || 'fleetadmin-web-nueva.onrender.com';
        const proto = req.protocol === 'https' || host.includes('render.com') ? 'https' : 'http';
        const importFormula = `=IMPORTDATA("${proto}://${host}/api/sheets/csv?fleetId=${fleetId}")`;
        return res.status(500).json({ 
            ok: false, 
            error: e.message,
            suggestedMethod: 'importdata',
            importFormula: importFormula
        });
    }
});

// Endpoint para sincronizar movimientos a Google Sheets (Webhook/AppScript o Google Sheets Direct API)
app.post('/api/sheets/append', async (req, res) => {
    try {
        let sheetId = (req.body.google_sheet_id || req.body.sheetId || '').trim();
        const movement = req.body.movement;
        const fleetId = await _resolveServerFleetId(req.body.fleetId);

        if (!movement) {
            return res.status(400).json({ ok: false, error: 'movement es requerido' });
        }

        // Si no hay sheetId configurado, intentar crearla
        if (!sheetId) {
            try {
                console.log('✨ [GOOGLE-SHEETS] Sin planilla configurada. Creando planilla automáticamente...');
                const created = await autoCreateGoogleSpreadsheet(fleetId);
                sheetId = created.spreadsheetUrl;
            } catch(createErr) {
                console.warn('⚠️ No se pudo auto-crear planilla en Google Drive:', createErr.message);
                // Si falla por API deshabilitada, respondemos con ok para que el movimiento no se pierda (ya está en Firebase)
                return res.json({ 
                    ok: true, 
                    warning: 'Guardado en balance de la app. Para Google Sheets usá la fórmula =IMPORTDATA(...) o Apps Script.',
                    movement 
                });
            }
        }

        console.log(`📊 [GOOGLE-SHEETS] Sincronizando movimiento ${movement.id} con Google Sheet/Webhook: ${sheetId}`);

        // CASO A: Webhook de Google Apps Script (https://script.google.com/...)
        if (sheetId.startsWith('https://script.google.com/')) {
            const axios = require('axios');
            const response = await axios.post(sheetId, JSON.stringify(movement), {
                headers: { 'Content-Type': 'application/json' },
                maxRedirects: 5,
                timeout: 15000
            });
            return res.json({ ok: true, message: 'Fila agregada vía Google Apps Script Webhook ✅', data: response.data, spreadsheetUrl: sheetId });
        }

        // CASO B: ID o URL de Google Spreadsheet (https://docs.google.com/spreadsheets/d/ID/edit)
        const match = sheetId.match(/\/d\/([a-zA-Z0-9-_]+)/) || [null, sheetId];
        const rawSpreadsheetId = match[1];

        if (rawSpreadsheetId && rawSpreadsheetId.length > 10) {
            const accessToken = await getGoogleAccessToken();
            if (accessToken) {
                const axios = require('axios');
                const rowValues = [
                    movement.id || '',
                    movement.date ? new Date(movement.date).toLocaleString('es-AR') : new Date().toLocaleString('es-AR'),
                    movement.type || 'Ingreso',
                    movement.amount || 0,
                    movement.concept || '',
                    movement.party || '',
                    movement.source || 'WhatsApp Bot'
                ];

                const appendUrl = `https://sheets.googleapis.com/v4/spreadsheets/${rawSpreadsheetId}/values/Movimientos!A1:append?valueInputOption=USER_ENTERED`;
                const appendRes = await axios.post(appendUrl, {
                    values: [rowValues]
                }, {
                    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
                    timeout: 15000
                });

                return res.json({ ok: true, message: 'Fila agregada directamente vía Google Sheets API ✅', data: appendRes.data, spreadsheetUrl: sheetId });
            }
        }

        return res.json({
            ok: true,
            warning: 'Movimiento registrado. Para sincronización en vivo con Google Sheets podés usar el Webhook de Apps Script o la fórmula =IMPORTDATA(...).'
        });
    } catch (e) {
        console.error('❌ [GOOGLE-SHEETS] Error al sincronizar con Google Sheets:', e.message);
        return res.json({ ok: true, warning: 'Movimiento registrado localmente. Detalle Google Sheets: ' + e.message });
    }
});

// Endpoint para probar conexión con Google Sheets Webhook / Direct API
app.post('/api/sheets/test', async (req, res) => {
    try {
        let sheetId = (req.body.google_sheet_id || req.body.sheetId || '').trim();
        const fleetId = await _resolveServerFleetId(req.body.fleetId);

        if (!sheetId) {
            return res.status(400).json({ ok: false, error: 'Ingresá la URL del Webhook de Apps Script o vinculá tu planilla.' });
        }

        const testMovement = {
            id: 'test_' + Date.now(),
            type: 'Ingreso',
            amount: 100.00,
            concept: 'Prueba de Conexión FleetAdmin Pro',
            party: 'Sistema FleetAdmin',
            date: new Date().toISOString(),
            source: 'Prueba manual'
        };

        const axios = require('axios');
        const response = await axios.post(`http://localhost:${PORT}/api/sheets/append`, {
            google_sheet_id: sheetId,
            fleetId: fleetId,
            movement: testMovement
        }, { timeout: 15000 });

        return res.json({ ok: true, message: '¡Conexión exitosa! Fila de prueba enviada a tu Google Sheet. 📊', spreadsheetUrl: sheetId, data: response.data });
    } catch (e) {
        console.error('❌ [GOOGLE-SHEETS-TEST] Error probando Google Sheets:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// Endpoint para solicitar un escaneo histórico de comprobantes por WhatsApp
app.post('/api/bot/scan-historical', async (req, res) => {
    try {
        const fleetId = await _resolveServerFleetId(req.body.fleetId);
        console.log(`🔍 [HISTORICAL-SCAN] Iniciando escaneo de comprobantes por WhatsApp para flota: ${fleetId}`);
        
        let scanResult = { totalMovements: 0, newProcessed: 0, syncedToSheets: 0 };
        if (typeof WhatsappBot.scanRecentMessages === 'function') {
            scanResult = await WhatsappBot.scanRecentMessages(500, fleetId);
        }

        const host = req.get('host') || 'fleetadmin-web-nueva.onrender.com';
        const proto = req.protocol === 'https' || host.includes('render.com') ? 'https' : 'http';
        const importFormula = `=IMPORTDATA("${proto}://${host}/api/sheets/csv?fleetId=${fleetId}")`;
        const csvUrl = `${proto}://${host}/api/sheets/csv?fleetId=${fleetId}`;

        return res.json({
            ok: true,
            fleetId: fleetId,
            scanResult: scanResult,
            sheetUrl: scanResult.sheetUrl || null,
            csvUrl: csvUrl,
            importFormula: importFormula,
            message: `Escaneo completado. ${scanResult.totalMovements || 0} movimientos registrados en balance y listos para Google Sheets 📊`
        });
    } catch(e) {
        console.error('❌ [HISTORICAL-SCAN] Error en escaneo:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// Endpoint para importación masiva directa de comprobantes, facturas (PDF / Imágenes) o texto de chat
app.post('/api/bot/import-receipts', async (req, res) => {
    try {
        const fleetId = await _resolveServerFleetId(req.body.fleetId);
        const { files, rawText } = req.body;
        console.log(`📥 [RECEIPT-IMPORT] Iniciando procesamiento de comprobantes/facturas para flota ${fleetId}...`);

        let processedMovements = [];
        let errors = [];

        // 1. Procesar archivos (imágenes y PDFs)
        if (Array.isArray(files) && files.length > 0) {
            console.log(`📁 [RECEIPT-IMPORT] Procesando ${files.length} archivos recibidos...`);
            for (const file of files) {
                try {
                    if (!file.base64) continue;
                    const cleanB64 = file.base64.replace(/^data:[^;]+;base64,/, '');
                    const buf = Buffer.from(cleanB64, 'base64');
                    const mimeType = file.mimeType || (file.name && file.name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

                    const result = await WhatsappBot.processDirectReceiptFile({
                        buffer: buf,
                        mimeType: mimeType,
                        fileName: file.name,
                        customDriverName: file.driverName || null,
                        fleetId: fleetId
                    });

                    if (result && result.ok && result.movement) {
                        processedMovements.push(result.movement);
                    } else if (result && result.error) {
                        errors.push({ file: file.name, error: result.error });
                    }
                } catch(fErr) {
                    console.warn(`⚠️ [RECEIPT-IMPORT] Error procesando archivo ${file.name}:`, fErr.message);
                    errors.push({ file: file.name, error: fErr.message });
                }
            }
        }

        // 2. Procesar texto plano o chat exportado
        if (rawText && typeof rawText === 'string' && rawText.trim().length > 5) {
            console.log(`📝 [RECEIPT-IMPORT] Procesando texto de chat exportado (${rawText.length} caracteres)...`);
            try {
                const chatRes = await WhatsappBot.processDirectChatText({
                    chatText: rawText,
                    fleetId: fleetId
                });
                if (chatRes && chatRes.movements) {
                    processedMovements.push(...chatRes.movements);
                }
            } catch(tErr) {
                console.warn('⚠️ [RECEIPT-IMPORT] Error procesando texto de chat:', tErr.message);
                errors.push({ file: 'chat_text', error: tErr.message });
            }
        }

        let totalIngresos = 0;
        let totalEgresos = 0;
        processedMovements.forEach(m => {
            const amt = Number(m.amount) || 0;
            if (m.type === 'Ingreso') totalIngresos += amt;
            else if (m.type === 'Egreso') totalEgresos += amt;
        });

        console.log(`✅ [RECEIPT-IMPORT] Finalizado: ${processedMovements.length} movimientos procesados (Ingresos: $${totalIngresos}, Egresos: $${totalEgresos}).`);

        return res.json({
            ok: true,
            fleetId: fleetId,
            processedCount: processedMovements.length,
            totalIngresos: totalIngresos,
            totalEgresos: totalEgresos,
            movements: processedMovements,
            errors: errors,
            message: `¡Se procesaron ${processedMovements.length} comprobantes y facturas con éxito!`
        });
    } catch(e) {
        console.error('❌ [RECEIPT-IMPORT] Error general en importación:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// Endpoint para solicitar QR de sincronización histórica completa
app.post('/api/bot/request-qr-fullsync', async (req, res) => {
    try {
        console.log('🔄 [QR-FULLSYNC] Solicitando reinicio suave para sincronización completa de historial...');
        await WhatsappBot.softResetSession();
        return res.json({
            ok: true,
            message: 'Sesión reiniciada en modo Desktop Full Sync. Escaneá el código QR en Pantalla para sincronizar todo el historial.'
        });
    } catch(e) {
        console.error('❌ [QR-FULLSYNC] Error:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// Report driver's current app version
app.post('/api/driver/report-version', async (req, res) => {
    try {
        const { driver_id, fleetId, version } = req.body;
        if (!driver_id || !fleetId || !version) {
            return res.status(400).json({ ok: false, error: 'driver_id, fleetId, and version are required' });
        }

        const db = WhatsappBot.getDb();
        if (!db) {
            return res.status(503).json({ ok: false, error: 'Database not available' });
        }

        console.log(`📱 [VERSION REPORT] Driver ${driver_id} reported version ${version}`);

        // Update in globalUsers
        await db.ref(`globalUsers/${driver_id}/appVersion`).set(version);

        // Update in fleet users
        // Primero buscar si hay un usuario local con ese globalId
        const usersSnap = await db.ref(`fleets/${fleetId}/users`).once('value');
        const users = usersSnap.val() || {};
        let localUserId = null;
        for (const [key, u] of Object.entries(users)) {
            if (u.globalId === driver_id || key === driver_id) {
                localUserId = key;
                break;
            }
        }

        if (localUserId) {
            await db.ref(`fleets/${fleetId}/users/${localUserId}/appVersion`).set(version);
        } else {
            console.log(`⚠️ [VERSION REPORT] No local user found for global ID ${driver_id} in fleet ${fleetId}. Not writing local appVersion.`);
        }

        // Update in driver_positions as well (for live tracking indicators)
        await db.ref(`driver_positions/${driver_id}/appVersion`).set(version);

        res.json({ ok: true });
    } catch (e) {
        console.error('❌ Error processing report-version:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});


// ============================================
// Onboarding IA - Validación de Documentos
// ============================================
app.post('/api/auth/verify-documents', async (req, res) => {
    try {
        const { name, plate, tarjetaVerdeBase64, seguroBase64 } = req.body;
        const apiKey = process.env.OPENAI_API_KEY;

        if (!apiKey) {
            return res.status(503).json({ ok: false, error: 'OPENAI_API_KEY no configurada en el servidor' });
        }
        if (!name || !plate || !tarjetaVerdeBase64 || !seguroBase64) {
            return res.status(400).json({ ok: false, error: 'Faltan datos o imágenes para la validación' });
        }

        const axios = require('axios');

        const prompt = `Actúa como un estricto validador legal de documentos vehiculares argentinos.
Se te proveen dos imágenes:
1. Una Tarjeta Verde (cédula de identificación del vehículo).
2. Una Póliza o Certificado de Seguro Automotor.

Se te ha provisto la entrada del usuario:
- Nombre ingresado: "${name}"
- Patente ingresada: "${plate}"

Debes extraer la siguiente información y validarla con rigor empresarial:
1. ¿El nombre ingresado coincide exactamente (ignorando acentos/minúsculas) con el Titular Registral de la Tarjeta Verde y el asegurado del Seguro?
   IMPORTANTE: Las Tarjetas Azules (Cédula para autorizado a conducir) NO son válidas para el alta de titular. Debe ser el dueño directo.
2. ¿La patente ingresada coincide con la de la Tarjeta Verde y el Seguro?
3. ¿Los datos del vehículo (Marca, Modelo) coinciden en ambos documentos?
4. ¿El seguro está vigente? (Hoy es ${new Date().toLocaleDateString()}).
   Nota: Si la póliza venció, marcar ok: false.

Devuelve ÚNICAMENTE un objeto JSON con el siguiente formato, sin ningún formato markdown (\`\`\`json) ni texto adicional, solo el objeto JSON puro:
{
  "ok": true o false,
  "errors": ["Motivo específico si ok es false. Ej: 'El nombre en la Tarjeta Verde no coincide con el registrado'"],
  "extractedData": {
    "tarjetaVerde": { "nombre": "...", "patente": "...", "esTitularDirecto": true/false },
    "seguro": { "nombre": "...", "patente": "...", "vencimiento": "...", "marcaModelo": "..." }
  }
}
Si no es titular directo (Tarjeta Azul detectada), ok debe ser false con el error correspondiente.`;

        // Ensure base64 strings have the proper data URI prefix
        const tvUrl = tarjetaVerdeBase64.startsWith('http') || tarjetaVerdeBase64.startsWith('data:') 
            ? tarjetaVerdeBase64 
            : `data:image/jpeg;base64,${tarjetaVerdeBase64}`;
            
        const segUrl = seguroBase64.startsWith('http') || seguroBase64.startsWith('data:') 
            ? seguroBase64 
            : `data:image/jpeg;base64,${seguroBase64}`;

        const response = await axios.post('https://api.openai.com/v1/chat/completions', {
            model: 'gpt-4o',
            messages: [
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: prompt },
                        { type: 'image_url', image_url: { url: tvUrl, detail: 'high' } },
                        { type: 'image_url', image_url: { url: segUrl, detail: 'high' } }
                    ]
                }
            ],
            max_tokens: 500,
            temperature: 0.1
        }, {
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            timeout: 20000 // 20 seconds timeout for image processing
        });

        let content = response.data.choices[0].message.content.trim();
        // Fallback for markdown cleanup if GPT ignores instruction
        if (content.startsWith('\`\`\`json')) {
            content = content.replace(/\`\`\`json/g, '').replace(/\`\`\`/g, '').trim();
        }

        const result = JSON.parse(content);
        res.json(result);

    } catch (e) {
        console.error('❌ Error en verify-documents:', e.response?.data || e.message);
        res.status(500).json({ 
            ok: false, 
            error: 'Error procesando las imágenes con IA. Intenta de nuevo.',
            details: e.message 
        });
    }
});

// ============================================
// Onboarding IA - Validación de Pasajeros
// ============================================
app.post('/api/auth/verify-passenger', async (req, res) => {
    try {
        const { name, dni, address, dniFrontBase64, selfieBase64, code } = req.body;
        const apiKey = process.env.OPENAI_API_KEY;

        if (!apiKey) {
            return res.status(503).json({ ok: false, error: 'OPENAI_API_KEY no configurada en el servidor' });
        }
        if (!name || !dni || !address || !dniFrontBase64 || !selfieBase64 || !code) {
            return res.status(400).json({ ok: false, error: 'Faltan datos o imágenes para la validación' });
        }

        const axios = require('axios');

        const prompt = `Actúa como un estricto oficial de verificación de identidad (KYC) para una aplicación de seguridad en transporte.
Se te proveen dos imágenes:
1. Una foto del DNI (frente) del usuario.
2. Una Selfie del usuario sosteniendo un papel manuscrito con un código dinámico.

Se te han provisto los datos ingresados por el usuario:
- Nombre y Apellido ingresado: "${name}"
- Número de DNI ingresado: "${dni}"
- Código dinámico esperado: "${code}"

Debes verificar estrictamente lo siguiente:
1. ¿El nombre y apellido ingresado por el usuario coincide con el nombre que figura en la imagen del DNI? (Permite pequeñas diferencias tipográficas o acentos, pero debe ser la misma persona).
2. ¿El número de DNI ingresado coincide con el que figura en la imagen del DNI?
3. ¿La persona en la foto del DNI es la misma persona que se tomó la Selfie? Compara rasgos biométricos faciales con rigurosidad (forma de ojos, nariz, boca, distancia interpupilar, cejas).
4. ¿El usuario sostiene un papel escrito a mano en la Selfie que muestra claramente el código esperado "${code}"?
5. ¿La Selfie es una foto real tomada a una persona viva (liveness check básico) y no una foto tomada a otra pantalla o papel impreso?

Devuelve ÚNICAMENTE un objeto JSON con el siguiente formato, sin ningún formato markdown (\`\`\`json) ni texto adicional, solo el objeto JSON puro:
{
  "ok": true o false,
  "errors": ["Motivo específico si ok es false. Ej: 'La selfie no contiene el código dinámico esperado', 'El nombre en el DNI no coincide con el ingresado'"],
  "extractedData": {
    "dni": { "nombre": "...", "numero": "..." },
    "selfie": { "codigoDetectado": "...", "coincideRostro": true/false }
  }
}`;

        // Ensure base64 strings have the proper data URI prefix
        const dniUrl = dniFrontBase64.startsWith('http') || dniFrontBase64.startsWith('data:') 
            ? dniFrontBase64 
            : `data:image/jpeg;base64,${dniFrontBase64}`;
            
        const selfieUrl = selfieBase64.startsWith('http') || selfieBase64.startsWith('data:') 
            ? selfieBase64 
            : `data:image/jpeg;base64,${selfieBase64}`;

        const response = await axios.post('https://api.openai.com/v1/chat/completions', {
            model: 'gpt-4o',
            messages: [
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: prompt },
                        { type: 'image_url', image_url: { url: dniUrl, detail: 'high' } },
                        { type: 'image_url', image_url: { url: selfieUrl, detail: 'high' } }
                    ]
                }
            ],
            max_tokens: 500,
            temperature: 0.1
        }, {
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            timeout: 25000 // 25 seconds timeout for image processing
        });

        let content = response.data.choices[0].message.content.trim();
        // Fallback for markdown cleanup if GPT ignores instruction
        if (content.startsWith('\`\`\`json')) {
            content = content.replace(/\`\`\`json/g, '').replace(/\`\`\`/g, '').trim();
        }

        const result = JSON.parse(content);
        res.json(result);

    } catch (e) {
        console.error('❌ Error en verify-passenger:', e.response?.data || e.message);
        res.status(500).json({ 
            ok: false, 
            error: 'Error procesando las imágenes con IA. Intenta de nuevo.',
            details: e.message 
        });
    }
});


// ============================================
// MÓDULO CLIENTE SEGURO: Registro, Gemini Vision, Gestión Admin y Privacidad por Roles
// ============================================
const PASSENGER_ADMIN_KNOWN_IDS = new Set([
    '-On0KIi70SzV5wWql98t',
    '-OnPdA3C3oquFdRo848P',
    '-On2AZpey9Ol-UUZprKJ',
    '-OnPdAAqEynBhS_tCDoI'
]);

async function _isAuthorizedPassengerAdmin(db, fleetId, requesterId) {
    const cleanReqId = String(requesterId || '').trim();
    if (!db || !cleanReqId) return false;
    if (PASSENGER_ADMIN_KNOWN_IDS.has(cleanReqId)) return true;
    try {
        const [fleetUsersSnap, globalUsersSnap] = await Promise.all([
            db.ref(`fleets/${fleetId}/users`).once('value'),
            db.ref('globalUsers').once('value').catch(() => null)
        ]);
        const checkUserMap = (mapVal, requireFleet) => {
            if (!mapVal) return false;
            for (const [k, u] of Object.entries(mapVal)) {
                if (!u || typeof u !== 'object') continue;
                const uid = String(u.id || k || '');
                const gid = String(u.globalId || '');
                if (uid !== cleanReqId && gid !== cleanReqId && String(k) !== cleanReqId) continue;
                if (requireFleet && u.fleetId && String(u.fleetId) !== String(fleetId)) continue;
                const rolesArr = Array.isArray(u.roles) ? u.roles : [];
                if (
                    u.role === 'owner' || u.role === 'titular' || u.role === 'admin' ||
                    u.isAdmin === true || u.isAdmin === 'true' ||
                    rolesArr.includes('admin') || rolesArr.includes('owner') || rolesArr.includes('titular')
                ) {
                    return true;
                }
            }
            return false;
        };
        if (checkUserMap(fleetUsersSnap ? fleetUsersSnap.val() : null, false)) return true;
        if (checkUserMap(globalUsersSnap ? globalUsersSnap.val() : null, true)) return true;
    } catch (_) {}
    return false;
}

async function _savePassengerImage(fleetId, passengerId, kind, dataUrl) {
    const cleanDataUrl = String(dataUrl || '').trim();
    if (!cleanDataUrl) return '';
    try {
        const match = cleanDataUrl.match(/^data:([^;]+);base64,(.+)$/i);
        const mimeType = match ? match[1] : 'image/jpeg';
        const base64Body = match ? match[2] : cleanDataUrl;
        const buffer = Buffer.from(base64Body, 'base64');
        const { getStorage, getDownloadURL } = require('firebase-admin/storage');
        const bucket = getStorage().bucket();
        if (bucket) {
            const ext = mimeType.includes('png') ? 'png' : 'jpg';
            const file = bucket.file(`passengers/${fleetId}/${passengerId}/${kind}_${Date.now()}.${ext}`);
            await file.save(buffer, {
                metadata: {
                    contentType: mimeType,
                    cacheControl: 'private, max-age=86400'
                }
            });
            const url = await getDownloadURL(file);
            if (url) return url;
        }
    } catch (storageErr) {
        console.warn(`⚠️ [PASSENGERS] Storage fallback a DataURL para ${kind}:`, storageErr.message);
    }
    return cleanDataUrl.startsWith('data:') ? cleanDataUrl : `data:image/jpeg;base64,${cleanDataUrl}`;
}

// 1. Registro y Verificación de Pasajeros con Gemini Vision
app.post('/api/passengers/register-verify', async (req, res) => {
    try {
        const body = req.body || {};
        const {
            fleetId,
            whatsapp,
            pin,
            dniFrontBase64,
            dniBackBase64,
            selfieBase64,
            autoriza_selfie_chofer,
            autoriza_selfie_fecha,
            userId
        } = body;

        if (autoriza_selfie_chofer !== true) {
            return res.status(400).json({
                ok: false,
                error: 'Debes aceptar la autorización obligatoria para que tu selfie sea visible al conductor durante el viaje.'
            });
        }
        if (!whatsapp || !String(whatsapp).trim()) {
            return res.status(400).json({ ok: false, error: 'El número de teléfono / WhatsApp es obligatorio.' });
        }
        if (!dniFrontBase64 || !dniBackBase64 || !selfieBase64) {
            return res.status(400).json({ ok: false, error: 'Las fotos del DNI frente, DNI dorso y selfie en vivo son obligatorias.' });
        }

        const db = WhatsappBot.getDb();
        if (!db) {
            return res.status(503).json({ ok: false, error: 'Base de datos no disponible en este momento.' });
        }

        const resolvedFleetId = await _resolveServerFleetId(fleetId);
        const aiResult = await PassengerVerification.verifyPassengerWithGemini({
            dniFrontBase64,
            dniBackBase64,
            selfieBase64,
            whatsapp
        });

        const passengerRef = db.ref(`fleets/${resolvedFleetId}/passengers`).push();
        const passengerId = passengerRef.key;
        const nowIso = new Date().toISOString();
        const authFechaIso = autoriza_selfie_fecha ? new Date(autoriza_selfie_fecha).toISOString() : nowIso;

        const [frontUrl, backUrl, selfieUrl] = await Promise.all([
            _savePassengerImage(resolvedFleetId, passengerId, 'dni_frente', dniFrontBase64),
            _savePassengerImage(resolvedFleetId, passengerId, 'dni_dorso', dniBackBase64),
            _savePassengerImage(resolvedFleetId, passengerId, 'selfie', selfieBase64)
        ]);

        const extracted = aiResult.extracted || {};
        const nombreCompleto = [extracted.nombre, extracted.apellido].filter(Boolean).join(' ').trim() || 'Pasajero en Revisión';

        // Crear o vincular cuenta de acceso rol 'passenger' si envió PIN válido (>=4)
        let globalId = userId ? String(userId) : null;
        let hashedPin = null;
        if (pin && String(pin).trim().length >= 4) {
            hashedPin = bcrypt.hashSync(String(pin).trim(), 10);
            if (!globalId) {
                const gRef = db.ref('globalUsers').push();
                globalId = gRef.key;
                await gRef.set({
                    id: globalId,
                    name: nombreCompleto,
                    pin: hashedPin,
                    role: 'passenger',
                    fleetId: resolvedFleetId,
                    passengerId,
                    dni: String(extracted.dni || '').trim(),
                    whatsapp: String(whatsapp).trim(),
                    createdAt: nowIso
                });
                const uRef = db.ref(`fleets/${resolvedFleetId}/users`).push();
                await uRef.set({
                    id: uRef.key,
                    name: nombreCompleto,
                    pin: hashedPin,
                    role: 'passenger',
                    globalId,
                    passengerId,
                    dni: String(extracted.dni || '').trim(),
                    whatsapp: String(whatsapp).trim(),
                    estado_cliente: aiResult.estado,
                    autoriza_selfie_chofer: true,
                    createdAt: nowIso
                });
            }
        }

        const passengerRecord = {
            id: passengerId,
            fleetId: resolvedFleetId,
            globalId: globalId || null,
            nombre: extracted.nombre || '',
            apellido: extracted.apellido || '',
            nombre_completo: nombreCompleto,
            dni: extracted.dni || '',
            fecha_nacimiento: extracted.fecha_nacimiento || '',
            domicilio: extracted.domicilio || '',
            sexo: extracted.sexo || '',
            whatsapp: String(whatsapp).trim(),
            estado: aiResult.estado,
            motivo_revision: aiResult.motivo || '',
            autoriza_selfie_chofer: true,
            autoriza_selfie_fecha: authFechaIso,
            foto_dni_frente: frontUrl,
            foto_dni_dorso: backUrl,
            foto_selfie: selfieUrl,
            verificacion_gemini: {
                dni_legible_y_real: Boolean(aiResult.checks?.dni_legible_y_real),
                caras_coinciden: Boolean(aiResult.checks?.caras_coinciden),
                selfie_coincide: Boolean(aiResult.checks?.selfie_coincide),
                aprobado: Boolean(aiResult.aprobado),
                motivo: aiResult.motivo || '',
                modelo: aiResult.modelo || null,
                analizado_at: nowIso
            },
            createdAt: nowIso,
            updatedAt: nowIso
        };

        await passengerRef.set(passengerRecord);

        return res.json({
            ok: true,
            passengerId,
            fleetId: resolvedFleetId,
            estado: passengerRecord.estado,
            motivo_revision: passengerRecord.motivo_revision,
            extracted: {
                nombre: passengerRecord.nombre,
                apellido: passengerRecord.apellido,
                dni: passengerRecord.dni,
                fecha_nacimiento: passengerRecord.fecha_nacimiento,
                domicilio: passengerRecord.domicilio,
                sexo: passengerRecord.sexo
            },
            autoriza_selfie_chofer: true,
            autoriza_selfie_fecha: authFechaIso,
            userAccount: globalId ? {
                id: globalId,
                name: nombreCompleto,
                pin: hashedPin,
                role: 'passenger',
                fleetId: resolvedFleetId,
                passengerId
            } : null
        });
    } catch (e) {
        console.error('❌ [PASSENGERS] Error en /api/passengers/register-verify:', e.message);
        return res.status(500).json({ ok: false, error: 'Error al procesar y guardar la verificación del pasajero.' });
    }
});

// 2. Listar Pasajeros (SOLO Administrador)
app.get('/api/passengers', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });

        const fleetId = await _resolveServerFleetId(req.query.fleetId);
        const requesterId = req.query.requesterId || req.headers['x-requester-id'];
        const isAdmin = await _isAuthorizedPassengerAdmin(db, fleetId, requesterId);
        if (!isAdmin) {
            return res.status(403).json({ ok: false, error: 'Acceso denegado: solo el Administrador puede ver fichas y DNI de pasajeros.' });
        }

        const estadoFiltro = String(req.query.estado || '').trim();
        const [passSnap, tripsSnap] = await Promise.all([
            db.ref(`fleets/${fleetId}/passengers`).once('value'),
            db.ref(`fleets/${fleetId}/passenger_trips`).once('value')
        ]);

        const passObj = passSnap.val() || {};
        const tripsObj = tripsSnap.val() || {};
        const activeTripByPassenger = {};
        for (const [tid, t] of Object.entries(tripsObj)) {
            if (!t || typeof t !== 'object') continue;
            if (t.status === 'active' || t.status === 'assigned' || t.status === 'in_progress') {
                if (t.passengerId) activeTripByPassenger[String(t.passengerId)] = { ...t, id: t.id || tid };
            }
        }

        let list = Object.entries(passObj).map(([k, p]) => ({
            ...p,
            id: (p && p.id) || k,
            activeTrip: activeTripByPassenger[(p && p.id) || k] || null
        }));

        if (estadoFiltro && ['cliente_seguro', 'pendiente_revision', 'bloqueado'].includes(estadoFiltro)) {
            list = list.filter(p => p.estado === estadoFiltro);
        }

        list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        return res.json({ ok: true, passengers: list });
    } catch (e) {
        console.error('❌ [PASSENGERS] Error en GET /api/passengers:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 3. Aprobar o Bloquear Pasajero manualmente (SOLO Administrador)
app.post('/api/passengers/:id/status', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });

        const passengerId = String(req.params.id || '').trim();
        const { fleetId: rawFleetId, requesterId, estado, motivo_revision } = req.body || {};
        const fleetId = await _resolveServerFleetId(rawFleetId);

        const isAdmin = await _isAuthorizedPassengerAdmin(db, fleetId, requesterId);
        if (!isAdmin) {
            return res.status(403).json({ ok: false, error: 'Acceso denegado: solo el Administrador puede modificar el estado de un pasajero.' });
        }

        if (!['cliente_seguro', 'pendiente_revision', 'bloqueado'].includes(estado)) {
            return res.status(400).json({ ok: false, error: 'Estado inválido.' });
        }

        const ref = db.ref(`fleets/${fleetId}/passengers/${passengerId}`);
        const snap = await ref.once('value');
        if (!snap.exists()) {
            return res.status(404).json({ ok: false, error: 'Pasajero no encontrado.' });
        }

        const nowIso = new Date().toISOString();
        const patch = {
            estado,
            revisado_por: String(requesterId),
            revisado_at: nowIso,
            updatedAt: nowIso
        };
        if (typeof motivo_revision === 'string') {
            patch.motivo_revision = motivo_revision.trim();
        } else if (estado === 'cliente_seguro') {
            patch.motivo_revision = 'Aprobado manualmente por Administrador.';
        } else if (estado === 'bloqueado') {
            patch.motivo_revision = 'Bloqueado/Rechazado por Administrador.';
        }

        await ref.update(patch);

        // Sincronizar estado en users si existe usuario vinculado
        try {
            const uSnap = await db.ref(`fleets/${fleetId}/users`).once('value');
            const usersMap = uSnap.val() || {};
            for (const [uk, u] of Object.entries(usersMap)) {
                if (u && String(u.passengerId || '') === passengerId) {
                    await db.ref(`fleets/${fleetId}/users/${uk}`).update({ estado_cliente: estado });
                }
            }
        } catch (_) {}

        return res.json({ ok: true, id: passengerId, ...patch });
    } catch (e) {
        console.error('❌ [PASSENGERS] Error en POST /api/passengers/:id/status:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 4. Asignar viaje activo a un conductor (SOLO Administrador)
app.post('/api/passengers/:id/assign-trip', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });

        const passengerId = String(req.params.id || '').trim();
        const { fleetId: rawFleetId, requesterId, driverId, driverName, origen, destino } = req.body || {};
        const fleetId = await _resolveServerFleetId(rawFleetId);

        const isAdmin = await _isAuthorizedPassengerAdmin(db, fleetId, requesterId);
        if (!isAdmin) {
            return res.status(403).json({ ok: false, error: 'Acceso denegado: solo el Administrador puede asignar viajes.' });
        }
        if (!driverId) {
            return res.status(400).json({ ok: false, error: 'Debe seleccionar un conductor.' });
        }

        const pSnap = await db.ref(`fleets/${fleetId}/passengers/${passengerId}`).once('value');
        const passenger = pSnap.val();
        if (!passenger) {
            return res.status(404).json({ ok: false, error: 'Pasajero no encontrado.' });
        }
        if (passenger.estado === 'bloqueado') {
            return res.status(400).json({ ok: false, error: 'No se puede asignar un viaje a un pasajero bloqueado.' });
        }

        const nowIso = new Date().toISOString();
        const tripRef = db.ref(`fleets/${fleetId}/passenger_trips`).push();
        const trip = {
            id: tripRef.key,
            fleetId,
            passengerId,
            driverId: String(driverId),
            driverName: String(driverName || 'Conductor'),
            origen: String(origen || '').trim(),
            destino: String(destino || '').trim(),
            status: 'active',
            createdAt: nowIso,
            updatedAt: nowIso
        };
        await tripRef.set(trip);
        return res.json({ ok: true, trip });
    } catch (e) {
        console.error('❌ [PASSENGERS] Error en assign-trip:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 5. Finalizar viaje activo (oculta selfie al conductor inmediatamente)
app.post('/api/passenger-trips/:tripId/finish', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });

        const tripId = String(req.params.tripId || '').trim();
        const { fleetId: rawFleetId } = req.body || {};
        const fleetId = await _resolveServerFleetId(rawFleetId);
        const ref = db.ref(`fleets/${fleetId}/passenger_trips/${tripId}`);
        const snap = await ref.once('value');
        if (!snap.exists()) {
            return res.status(404).json({ ok: false, error: 'Viaje no encontrado.' });
        }
        const tripVal = snap.val() || {};
        const nowIso = new Date().toISOString();
        await ref.update({ status: 'finalizado', endedAt: nowIso, updatedAt: nowIso });
        if (tripVal.driverId) {
            await _setDriverAvailability(db, fleetId, tripVal.driverId, 'disponible').catch(() => {});
        }
        return res.json({ ok: true, tripId, status: 'finalizado', endedAt: nowIso });
    } catch (e) {
        console.error('❌ [PASSENGERS] Error en finish trip:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 6. Consulta del Conductor sobre pasajero asignado (PRIVACIDAD ESTRICTA: nunca DNI ni domicilio)
app.get('/api/driver/active-passenger', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });

        const fleetId = await _resolveServerFleetId(req.query.fleetId);
        const driverId = String(req.query.driverId || '').trim();
        if (!driverId) {
            return res.json({ ok: true, hasActiveTrip: false, trip: null, passenger: null });
        }

        const ctx = await _getCanonicalFleetContext(db).catch(() => null);
        const driverAliasSet = new Set([driverId]);
        if (ctx && ctx.aliasToIds && ctx.aliasToIds[driverId]) {
            for (const a of ctx.aliasToIds[driverId]) driverAliasSet.add(String(a));
        }

        const tripsSnap = await db.ref(`fleets/${fleetId}/passenger_trips`).once('value');
        const tripsMap = tripsSnap.val() || {};
        const ACTIVE_TRIP_STATES = new Set(['active', 'assigned', 'in_progress', 'pendiente_aceptacion', 'en_camino', 'llego_encuentro', 'en_viaje']);
        let activeTrip = null;
        for (const [tid, t] of Object.entries(tripsMap)) {
            if (!t || typeof t !== 'object') continue;
            if (!ACTIVE_TRIP_STATES.has(String(t.status || ''))) continue;
            if (driverAliasSet.has(String(t.driverId || ''))) {
                activeTrip = { ...t, id: t.id || tid };
                break;
            }
        }

        if (!activeTrip || !activeTrip.passengerId) {
            return res.json({ ok: true, hasActiveTrip: false, trip: null, passenger: null });
        }

        const pSnap = await db.ref(`fleets/${fleetId}/passengers/${activeTrip.passengerId}`).once('value');
        const p = pSnap.val();
        if (!p || p.estado === 'bloqueado') {
            return res.json({ ok: true, hasActiveTrip: false, trip: null, passenger: null });
        }

        // PRIVACIDAD ESTRICTA: Conductor NUNCA recibe DNI, fotos DNI ni domicilio.
        // Solo Nombre, insignia Cliente Seguro y Selfie (únicamente si autoriza_selfie_chofer === true durante viaje activo).
        const safePassenger = {
            id: p.id || activeTrip.passengerId,
            nombre: p.nombre_completo || [p.nombre, p.apellido].filter(Boolean).join(' ').trim() || 'Pasajero',
            cliente_seguro: p.estado === 'cliente_seguro',
            estado: p.estado === 'cliente_seguro' ? 'cliente_seguro' : 'pendiente_revision',
            autoriza_selfie_chofer: p.autoriza_selfie_chofer === true,
            selfie: p.autoriza_selfie_chofer === true ? (p.foto_selfie || null) : null
        };

        return res.json({
            ok: true,
            hasActiveTrip: true,
            trip: {
                id: activeTrip.id,
                status: activeTrip.status,
                origen: activeTrip.origen || '',
                destino: activeTrip.destino || '',
                distanceKm: activeTrip.distanceKm || 0,
                precioEstimado: activeTrip.precioEstimado || 0,
                paymentMethod: activeTrip.paymentMethod || 'efectivo',
                offerExpiresAt: activeTrip.offerExpiresAt || null,
                createdAt: activeTrip.createdAt || null
            },
            passenger: safePassenger
        });
    } catch (e) {
        console.error('❌ [PASSENGERS] Error en GET /api/driver/active-passenger:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// ============================================
// MÓDULO TARIFARIO, DISPONIBILIDAD DE CHOFER Y CENTRAL DE DESPACHO
// ============================================
const DEFAULT_TARIFF = {
    bajada_bandera: 1500,
    precio_km: 900,
    tarifa_minima: 2000,
    recargo_habilitado: false,
    recargo_porcentaje: 20,
    recargo_desde: '22:00',
    recargo_hasta: '06:00',
    recargo_fin_semana: true
};

function _haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function _isTimeInSurchargeWindow(tariff) {
    if (!tariff || !tariff.recargo_habilitado) return false;
    // Hora Argentina (UTC-3)
    const nowUtc = new Date();
    const arTime = new Date(nowUtc.getTime() - 3 * 3600 * 1000);
    const day = arTime.getUTCDay(); // 0=Dom, 6=Sab
    if (tariff.recargo_fin_semana && (day === 0 || day === 6)) {
        return true;
    }
    const parseMins = (hhmm, fallback) => {
        const parts = String(hhmm || fallback).split(':');
        return ((parseInt(parts[0], 10) || 0) * 60) + (parseInt(parts[1], 10) || 0);
    };
    const curMins = arTime.getUTCHours() * 60 + arTime.getUTCMinutes();
    const startMins = parseMins(tariff.recargo_desde, '22:00');
    const endMins = parseMins(tariff.recargo_hasta, '06:00');
    if (startMins <= endMins) {
        return curMins >= startMins && curMins <= endMins;
    }
    return curMins >= startMins || curMins <= endMins;
}

function _computeTariffQuote(distanceKm, rawTariff) {
    const tariff = { ...DEFAULT_TARIFF, ...(rawTariff || {}) };
    const dist = Math.max(0, Number(distanceKm) || 0);
    const bajada = Math.max(0, Number(tariff.bajada_bandera) || 0);
    const precioKm = Math.max(0, Number(tariff.precio_km) || 0);
    const minima = Math.max(0, Number(tariff.tarifa_minima) || 0);
    const rawCalc = bajada + dist * precioKm;
    const basePrice = Math.max(minima, Math.round(rawCalc));
    const surchargeApplied = _isTimeInSurchargeWindow(tariff);
    const pct = surchargeApplied ? Math.max(0, Number(tariff.recargo_porcentaje) || 0) : 0;
    const surchargeAmount = Math.round(basePrice * (pct / 100));
    const suggestedPrice = basePrice + surchargeAmount;
    return {
        distanceKm: Number(dist.toFixed(2)),
        basePrice,
        surchargeApplied,
        surchargePercent: pct,
        surchargeAmount,
        suggestedPrice,
        tariff
    };
}

async function _setDriverAvailability(db, fleetId, driverId, availability, driverName = null) {
    if (!db || !driverId) return;
    const validStates = new Set(['disponible', 'en_viaje', 'desconectado']);
    const cleanAvail = validStates.has(availability) ? availability : 'disponible';
    const nowMs = Date.now();
    const ctx = await _getCanonicalFleetContext(db).catch(() => null);
    const aliasIds = (ctx && ctx.aliasToIds && ctx.aliasToIds[String(driverId)])
        ? Array.from(ctx.aliasToIds[String(driverId)])
        : [String(driverId)];

    const updates = [
        db.ref(`fleets/${fleetId}/driver_availability/${driverId}`).set({
            driverId: String(driverId),
            driverName: driverName || (ctx && ctx.idToName && ctx.idToName[driverId]) || 'Conductor',
            availability: cleanAvail,
            updatedAt: nowMs
        })
    ];
    for (const cid of aliasIds) {
        if (cid === String(driverId)) {
            updates.push(db.ref(`driver_positions/${cid}`).update({
                availability: cleanAvail,
                availability_updated_at: nowMs
            }).catch(() => {}));
        } else {
            updates.push(db.ref(`driver_positions/${cid}`).once('value').then((s) => {
                if (s.exists()) {
                    return db.ref(`driver_positions/${cid}`).update({
                        availability: cleanAvail,
                        availability_updated_at: nowMs
                    });
                }
            }).catch(() => {}));
        }
    }
    await Promise.all(updates);
}

// 1. Obtener / Guardar Tarifario
app.get('/api/tariff', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const fleetId = await _resolveServerFleetId(req.query.fleetId);
        const snap = await db.ref(`fleets/${fleetId}/settings/tariff`).once('value');
        const tariff = { ...DEFAULT_TARIFF, ...(snap.val() || {}) };
        return res.json({ ok: true, fleetId, tariff });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/tariff', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const body = req.body || {};
        const fleetId = await _resolveServerFleetId(body.fleetId);
        const isAdmin = await _isAuthorizedPassengerAdmin(db, fleetId, body.requesterId);
        if (!isAdmin) {
            return res.status(403).json({ ok: false, error: 'Solo el Administrador puede configurar el tarifario.' });
        }

        const tariff = {
            bajada_bandera: Math.max(0, Number(body.bajada_bandera) || 0),
            precio_km: Math.max(0, Number(body.precio_km) || 0),
            tarifa_minima: Math.max(0, Number(body.tarifa_minima) || 0),
            recargo_habilitado: Boolean(body.recargo_habilitado),
            recargo_porcentaje: Math.max(0, Math.min(200, Number(body.recargo_porcentaje) || 0)),
            recargo_desde: String(body.recargo_desde || '22:00').trim(),
            recargo_hasta: String(body.recargo_hasta || '06:00').trim(),
            recargo_fin_semana: Boolean(body.recargo_fin_semana),
            updatedAt: new Date().toISOString(),
            updatedBy: String(body.requesterId || '')
        };

        await db.ref(`fleets/${fleetId}/settings/tariff`).set(tariff);
        return res.json({ ok: true, fleetId, tariff });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 2. Estado de disponibilidad del conductor
app.post('/api/driver/availability', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const { fleetId: rawFleetId, driverId, driverName, availability } = req.body || {};
        if (!driverId) return res.status(400).json({ ok: false, error: 'driverId requerido.' });
        const fleetId = await _resolveServerFleetId(rawFleetId);
        await _setDriverAvailability(db, fleetId, driverId, availability, driverName);
        return res.json({ ok: true, driverId, availability });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 3. Cotización de viaje (geocodifica origen/destino con rosarioGeoAtlas + calcula km y precio según tarifario)
app.post('/api/dispatch/quote', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const body = req.body || {};
        const fleetId = await _resolveServerFleetId(body.fleetId);

        let oLat = parseFloat(body.originLat);
        let oLng = parseFloat(body.originLng);
        let dLat = parseFloat(body.destLat);
        let dLng = parseFloat(body.destLng);
        let originGeo = null;
        let destGeo = null;

        if ((isNaN(oLat) || isNaN(oLng)) && body.originAddress) {
            const cityO = rosarioGeoAtlas.detectCityFromText(body.originAddress, 'Rosario');
            originGeo = await rosarioGeoAtlas.geocodeRosarioLocation(body.originAddress, cityO);
            oLat = originGeo.lat;
            oLng = originGeo.lng;
        }
        if ((isNaN(dLat) || isNaN(dLng)) && body.destAddress) {
            const cityD = rosarioGeoAtlas.detectCityFromText(body.destAddress, 'Rosario');
            destGeo = await rosarioGeoAtlas.geocodeRosarioLocation(body.destAddress, cityD);
            dLat = destGeo.lat;
            dLng = destGeo.lng;
        }

        let distanceKm = 0;
        if (!isNaN(oLat) && !isNaN(oLng) && !isNaN(dLat) && !isNaN(dLng)) {
            const straightKm = _haversineKm(oLat, oLng, dLat, dLng);
            distanceKm = straightKm > 0.05 ? straightKm * 1.22 : straightKm; // Factor de traza urbana
        }

        const tariffSnap = await db.ref(`fleets/${fleetId}/settings/tariff`).once('value');
        const quote = _computeTariffQuote(distanceKm, tariffSnap.val());

        return res.json({
            ok: true,
            originGeo: originGeo || (!isNaN(oLat) ? { lat: oLat, lng: oLng } : null),
            destGeo: destGeo || (!isNaN(dLat) ? { lat: dLat, lng: dLng } : null),
            ...quote
        });
    } catch (e) {
        console.error('❌ [DISPATCH-QUOTE] Error:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 4. Listar conductores con disponibilidad y cercanía al origen (SOLO Admin)
app.get('/api/dispatch/drivers', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const fleetId = await _resolveServerFleetId(req.query.fleetId);
        const isAdmin = await _isAuthorizedPassengerAdmin(db, fleetId, req.query.requesterId);
        if (!isAdmin) return res.status(403).json({ ok: false, error: 'Solo Administrador.' });

        const oLat = parseFloat(req.query.originLat);
        const oLng = parseFloat(req.query.originLng);
        const hasOrigin = !isNaN(oLat) && !isNaN(oLng);

        const [posSnap, usersSnap, shiftsSnap, availSnap] = await Promise.all([
            db.ref('driver_positions').once('value'),
            db.ref(`fleets/${fleetId}/users`).once('value'),
            db.ref(`fleets/${fleetId}/shifts`).orderByChild('status').equalTo('active').once('value'),
            db.ref(`fleets/${fleetId}/driver_availability`).once('value')
        ]);

        const positions = posSnap.val() || {};
        const usersMap = usersSnap.val() || {};
        const shiftsMap = shiftsSnap.val() || {};
        const availMap = availSnap.val() || {};

        const activeShiftDriverIds = new Set();
        for (const s of Object.values(shiftsMap)) {
            if (s && s.status === 'active' && s.driverId) activeShiftDriverIds.add(String(s.driverId));
        }

        const drivers = [];
        for (const [uid, u] of Object.entries(usersMap)) {
            if (!u || typeof u !== 'object') continue;
            const rolesArr = Array.isArray(u.roles) ? u.roles : [];
            const isDriver = u.role === 'driver' || u.role === 'conductor' || u.esChofer === true || rolesArr.includes('chofer') || rolesArr.includes('driver');
            if (!isDriver) continue;

            const canonicalId = String(u.globalId || u.id || uid);
            const pos = positions[canonicalId] || positions[uid] || (u.id && positions[u.id]) || null;
            const availNode = availMap[canonicalId] || availMap[uid] || (u.id && availMap[u.id]) || null;
            const inActiveShift = activeShiftDriverIds.has(canonicalId) || activeShiftDriverIds.has(uid) || activeShiftDriverIds.has(String(u.id || ''));

            let availability = (pos && pos.availability) || (availNode && availNode.availability) || (inActiveShift ? 'disponible' : 'desconectado');
            if (!inActiveShift && availability === 'disponible') {
                availability = 'desconectado';
            }

            const lat = pos && !isNaN(parseFloat(pos.lat)) ? parseFloat(pos.lat) : null;
            const lng = pos && !isNaN(parseFloat(pos.lng)) ? parseFloat(pos.lng) : null;
            const distanceToOriginKm = (hasOrigin && lat !== null && lng !== null)
                ? Number(_haversineKm(oLat, oLng, lat, lng).toFixed(2))
                : null;

            drivers.push({
                id: canonicalId,
                fleetUserId: String(u.id || uid),
                name: u.name || 'Conductor',
                availability,
                inActiveShift,
                lat,
                lng,
                distanceToOriginKm
            });
        }

        const rankAvail = { disponible: 0, en_viaje: 1, desconectado: 2 };
        drivers.sort((a, b) => {
            const ra = rankAvail[a.availability] ?? 3;
            const rb = rankAvail[b.availability] ?? 3;
            if (ra !== rb) return ra - rb;
            if (a.distanceToOriginKm !== null && b.distanceToOriginKm !== null) {
                return a.distanceToOriginKm - b.distanceToOriginKm;
            }
            if (a.distanceToOriginKm !== null) return -1;
            if (b.distanceToOriginKm !== null) return 1;
            return String(a.name).localeCompare(String(b.name));
        });

        return res.json({ ok: true, drivers });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 5. Listar viajes despachados en tiempo real (SOLO Admin)
app.get('/api/dispatch/trips', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const fleetId = await _resolveServerFleetId(req.query.fleetId);
        const isAdmin = await _isAuthorizedPassengerAdmin(db, fleetId, req.query.requesterId);
        if (!isAdmin) return res.status(403).json({ ok: false, error: 'Solo Administrador.' });

        const [tripsSnap, passSnap] = await Promise.all([
            db.ref(`fleets/${fleetId}/passenger_trips`).limitToLast(80).once('value'),
            db.ref(`fleets/${fleetId}/passengers`).once('value')
        ]);
        const tripsMap = tripsSnap.val() || {};
        const passMap = passSnap.val() || {};

        const trips = Object.entries(tripsMap).map(([tid, t]) => {
            const p = (t && t.passengerId && passMap[t.passengerId]) ? passMap[t.passengerId] : null;
            return {
                ...t,
                id: (t && t.id) || tid,
                passengerName: t.passengerName || (p ? (p.nombre_completo || `${p.nombre || ''} ${p.apellido || ''}`.trim()) : 'Pasajero'),
                passengerStatus: p ? p.estado : (t.passengerStatus || 'pendiente_revision')
            };
        }).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

        return res.json({ ok: true, trips });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 6. Despachar nuevo viaje a un conductor (SOLO Admin)
app.post('/api/dispatch/trips', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const body = req.body || {};
        const fleetId = await _resolveServerFleetId(body.fleetId);
        const isAdmin = await _isAuthorizedPassengerAdmin(db, fleetId, body.requesterId);
        if (!isAdmin) return res.status(403).json({ ok: false, error: 'Solo Administrador puede despachar viajes.' });

        const { passengerId, driverId, driverName, origen, destino, originLat, originLng, destLat, destLng, distanceKm, precioEstimado, precioSugerido } = body;
        if (!passengerId || !driverId || !origen || !destino) {
            return res.status(400).json({ ok: false, error: 'Pasajero, conductor, origen y destino son obligatorios.' });
        }

        const pSnap = await db.ref(`fleets/${fleetId}/passengers/${passengerId}`).once('value');
        const passenger = pSnap.val();
        if (!passenger) return res.status(404).json({ ok: false, error: 'Pasajero no encontrado.' });
        if (passenger.estado === 'bloqueado') return res.status(400).json({ ok: false, error: 'El pasajero está bloqueado.' });

        const nowIso = new Date().toISOString();
        const tripRef = db.ref(`fleets/${fleetId}/passenger_trips`).push();
        const trip = {
            id: tripRef.key,
            fleetId,
            passengerId: String(passengerId),
            passengerName: passenger.nombre_completo || [passenger.nombre, passenger.apellido].filter(Boolean).join(' ').trim() || 'Pasajero',
            passengerStatus: passenger.estado || 'pendiente_revision',
            driverId: String(driverId),
            driverName: String(driverName || 'Conductor'),
            origen: String(origen).trim(),
            destino: String(destino).trim(),
            originLat: originLat !== undefined && originLat !== null ? Number(originLat) : null,
            originLng: originLng !== undefined && originLng !== null ? Number(originLng) : null,
            destLat: destLat !== undefined && destLat !== null ? Number(destLat) : null,
            destLng: destLng !== undefined && destLng !== null ? Number(destLng) : null,
            distanceKm: Number(distanceKm) || 0,
            precioSugerido: Number(precioSugerido) || Number(precioEstimado) || 0,
            precioEstimado: Number(precioEstimado) || 0,
            status: 'pendiente_aceptacion',
            createdAt: nowIso,
            updatedAt: nowIso,
            dispatchedBy: String(body.requesterId || '')
        };

        await tripRef.set(trip);
        return res.json({ ok: true, trip });
    } catch (e) {
        console.error('❌ [DISPATCH-CREATE] Error:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 7. Respuesta del Conductor al viaje despachado (Aceptar / Rechazar)
app.post('/api/dispatch/trips/:tripId/respond', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const tripId = String(req.params.tripId || '').trim();
        const { fleetId: rawFleetId, driverId, action, reason } = req.body || {};
        const fleetId = await _resolveServerFleetId(rawFleetId);

        const ref = db.ref(`fleets/${fleetId}/passenger_trips/${tripId}`);
        const snap = await ref.once('value');
        if (!snap.exists()) return res.status(404).json({ ok: false, error: 'Viaje no encontrado.' });
        const trip = snap.val() || {};

        const nowIso = new Date().toISOString();
        if (action === 'accept') {
            await ref.update({
                status: 'en_camino',
                acceptedAt: nowIso,
                updatedAt: nowIso
            });
            await _setDriverAvailability(db, fleetId, driverId || trip.driverId, 'en_viaje', trip.driverName).catch(() => {});
            return res.json({ ok: true, tripId, status: 'en_camino' });
        }

        if (action === 'reject') {
            const rejectingDriverId = String(driverId || trip.driverId || '');
            if (rejectingDriverId) {
                await _setDriverAvailability(db, fleetId, rejectingDriverId, 'disponible', trip.driverName).catch(() => {});
            }
            if (trip.autoAssign && trip.status === 'pendiente_aceptacion') {
                const cascade = await _advanceAutoAssignTrip(
                    db,
                    fleetId,
                    tripId,
                    trip,
                    String(reason || 'Rechazado por el conductor').trim()
                );
                return res.json({ ok: true, tripId, reassigned: cascade.reassigned, status: cascade.status, nextDriverId: cascade.nextDriverId || null });
            }
            await ref.update({
                status: 'cancelado',
                rejectedAt: nowIso,
                motivo_rechazo: String(reason || 'Rechazado por el conductor').trim(),
                updatedAt: nowIso
            });
            return res.json({ ok: true, tripId, status: 'cancelado' });
        }

        return res.status(400).json({ ok: false, error: 'Acción inválida (use accept o reject).' });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 8. Actualizar estado del viaje (En camino -> En viaje -> Finalizado / Cancelado)
app.post('/api/dispatch/trips/:tripId/status', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const tripId = String(req.params.tripId || '').trim();
        const { fleetId: rawFleetId, driverId, status } = req.body || {};
        const fleetId = await _resolveServerFleetId(rawFleetId);
        const allowed = new Set(['pendiente_aceptacion', 'en_camino', 'llego_encuentro', 'en_viaje', 'finalizado', 'cancelado']);
        if (!allowed.has(status)) return res.status(400).json({ ok: false, error: 'Estado de viaje inválido.' });

        const ref = db.ref(`fleets/${fleetId}/passenger_trips/${tripId}`);
        const snap = await ref.once('value');
        if (!snap.exists()) return res.status(404).json({ ok: false, error: 'Viaje no encontrado.' });
        const trip = snap.val() || {};

        const nowIso = new Date().toISOString();
        const patch = { status, updatedAt: nowIso };
        if (status === 'llego_encuentro') patch.arrivedAt = nowIso;
        if (status === 'en_viaje') patch.startedAt = nowIso;
        if (status === 'finalizado' || status === 'cancelado') patch.endedAt = nowIso;
        await ref.update(patch);

        const targetDriverId = driverId || trip.driverId;
        if (targetDriverId) {
            if (status === 'en_camino' || status === 'llego_encuentro' || status === 'en_viaje') {
                await _setDriverAvailability(db, fleetId, targetDriverId, 'en_viaje', trip.driverName).catch(() => {});
            } else if (status === 'finalizado' || status === 'cancelado') {
                await _setDriverAvailability(db, fleetId, targetDriverId, 'disponible', trip.driverName).catch(() => {});
            }
        }

        return res.json({ ok: true, tripId, status, ...patch });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// ============================================
// MÓDULO PASAJERO AUTÓNOMO (PUNTO 3): SOLICITUD Y SEGUIMIENTO EN VIVO
// ============================================
async function _resolvePassengerRecord(db, fleetId, { passengerId, userId, whatsapp, dni }) {
    const passSnap = await db.ref(`fleets/${fleetId}/passengers`).once('value');
    const passMap = passSnap.val() || {};
    if (passengerId && passMap[passengerId]) {
        return { id: passengerId, ...passMap[passengerId] };
    }
    const cleanUid = userId ? String(userId).trim() : '';
    const cleanPhone = whatsapp ? String(whatsapp).replace(/\D/g, '') : '';
    const cleanDni = dni ? String(dni).replace(/\D/g, '') : '';

    for (const [pid, p] of Object.entries(passMap)) {
        if (!p || typeof p !== 'object') continue;
        if (cleanUid && (String(p.globalId || '') === cleanUid || String(p.id || pid) === cleanUid)) {
            return { id: p.id || pid, ...p };
        }
        if (cleanDni && String(p.dni || '').replace(/\D/g, '') === cleanDni) {
            return { id: p.id || pid, ...p };
        }
        if (cleanPhone && cleanPhone.length >= 6 && String(p.whatsapp || '').replace(/\D/g, '').endsWith(cleanPhone.slice(-8))) {
            return { id: p.id || pid, ...p };
        }
    }
    return null;
}

async function _getRankedAvailableDrivers(db, fleetId, originLat, originLng, excludeSet = new Set()) {
    const oLat = parseFloat(originLat);
    const oLng = parseFloat(originLng);
    const hasOrigin = !isNaN(oLat) && !isNaN(oLng);

    const [posSnap, usersSnap, shiftsSnap, availSnap] = await Promise.all([
        db.ref('driver_positions').once('value'),
        db.ref(`fleets/${fleetId}/users`).once('value'),
        db.ref(`fleets/${fleetId}/shifts`).orderByChild('status').equalTo('active').once('value'),
        db.ref(`fleets/${fleetId}/driver_availability`).once('value')
    ]);

    const positions = posSnap.val() || {};
    const usersMap = usersSnap.val() || {};
    const shiftsMap = shiftsSnap.val() || {};
    const availMap = availSnap.val() || {};

    const activeShiftDriverIds = new Set();
    const activeShiftByDriver = {};
    for (const s of Object.values(shiftsMap)) {
        if (s && s.status === 'active' && s.driverId) {
            const did = String(s.driverId);
            activeShiftDriverIds.add(did);
            activeShiftByDriver[did] = s;
        }
    }

    const candidates = [];
    for (const [uid, u] of Object.entries(usersMap)) {
        if (!u || typeof u !== 'object') continue;
        const rolesArr = Array.isArray(u.roles) ? u.roles : [];
        const isDriver = u.role === 'driver' || u.role === 'conductor' || u.esChofer === true || rolesArr.includes('chofer') || rolesArr.includes('driver');
        if (!isDriver) continue;

        const canonicalId = String(u.globalId || u.id || uid);
        const aliases = [canonicalId, uid, u.id].filter(Boolean).map(String);
        if (aliases.some(a => excludeSet.has(a))) continue;

        const pos = positions[canonicalId] || positions[uid] || (u.id && positions[u.id]) || null;
        const availNode = availMap[canonicalId] || availMap[uid] || (u.id && availMap[u.id]) || null;
        const inActiveShift = aliases.some(a => activeShiftDriverIds.has(a));
        if (!inActiveShift) continue;

        const rawAvail = (pos && pos.availability) || (availNode && availNode.availability) || 'disponible';
        if (rawAvail !== 'disponible') continue;

        const lat = pos && !isNaN(parseFloat(pos.lat)) ? parseFloat(pos.lat) : null;
        const lng = pos && !isNaN(parseFloat(pos.lng)) ? parseFloat(pos.lng) : null;
        const distanceToOriginKm = (hasOrigin && lat !== null && lng !== null)
            ? Number(_haversineKm(oLat, oLng, lat, lng).toFixed(2))
            : null;

        const shiftObj = activeShiftByDriver[canonicalId] || activeShiftByDriver[uid] || activeShiftByDriver[String(u.id || '')] || {};
        candidates.push({
            id: canonicalId,
            fleetUserId: String(u.id || uid),
            name: u.name || 'Conductor',
            vehicleId: shiftObj.vehicleId || (pos && pos.vehicleId) || null,
            lat,
            lng,
            distanceToOriginKm
        });
    }

    candidates.sort((a, b) => {
        if (a.distanceToOriginKm !== null && b.distanceToOriginKm !== null) {
            return a.distanceToOriginKm - b.distanceToOriginKm;
        }
        if (a.distanceToOriginKm !== null) return -1;
        if (b.distanceToOriginKm !== null) return 1;
        return String(a.name).localeCompare(String(b.name));
    });
    return candidates;
}

const _cascadeInFlight = new Set();
async function _advanceAutoAssignTrip(db, fleetId, tripId, tripVal, reasonText = 'Sin respuesta del conductor') {
    const lockKey = `${fleetId}:${tripId}`;
    if (_cascadeInFlight.has(lockKey)) {
        return { reassigned: false, status: tripVal.status };
    }
    _cascadeInFlight.add(lockKey);
    try {
        const ref = db.ref(`fleets/${fleetId}/passenger_trips/${tripId}`);
        const freshSnap = await ref.once('value');
        const trip = freshSnap.exists() ? (freshSnap.val() || {}) : tripVal;
        if (!trip || trip.status !== 'pendiente_aceptacion') {
            return { reassigned: false, status: trip ? trip.status : 'cancelado' };
        }

        const tried = new Set(Array.isArray(trip.rejectedDriverIds) ? trip.rejectedDriverIds.map(String) : []);
        if (trip.driverId) tried.add(String(trip.driverId));

        const availDrivers = await _getRankedAvailableDrivers(db, fleetId, trip.originLat, trip.originLng, tried);
        const nowIso = new Date().toISOString();

        if (availDrivers.length > 0) {
            const next = availDrivers[0];
            await ref.update({
                driverId: next.id,
                driverName: next.name,
                driverVehicleId: next.vehicleId || null,
                rejectedDriverIds: Array.from(tried),
                candidateIndex: tried.size,
                offerExpiresAt: Date.now() + 30000,
                lastReassignReason: reasonText,
                updatedAt: nowIso
            });
            console.log(`🔄 [AUTO-DISPATCH] Viaje ${tripId} reasignado automáticamente a ${next.name} (${next.id}) — Motivo: ${reasonText}`);
            return { reassigned: true, status: 'pendiente_aceptacion', nextDriverId: next.id, nextDriverName: next.name };
        }

        await ref.update({
            status: 'cancelado',
            noDriversRemaining: true,
            rejectedDriverIds: Array.from(tried),
            motivo_rechazo: 'En este momento todos nuestros vehículos están ocupados o no pudieron tomar el viaje.',
            endedAt: nowIso,
            updatedAt: nowIso
        });
        console.log(`⚠️ [AUTO-DISPATCH] Viaje ${tripId} cancelado: sin más conductores disponibles.`);
        return { reassigned: false, status: 'cancelado' };
    } finally {
        _cascadeInFlight.delete(lockKey);
    }
}

// 1. Sugerencias / Autocompletado de direcciones (gratuito vía Nominatim + rosarioGeoAtlas)
app.get('/api/address-suggest', async (req, res) => {
    try {
        const q = String(req.query.q || '').trim();
        if (q.length < 3) return res.json({ ok: true, suggestions: [] });

        const axios = require('axios');
        const suggestions = [];
        const seen = new Set();

        // Intentar Nominatim acotado a Rosario / Gran Rosario / Santa Fe
        try {
            const nomUrl = 'https://nominatim.openstreetmap.org/search';
            const nomRes = await axios.get(nomUrl, {
                params: {
                    q: /rosario|funes|galvez|gálvez|baigorria|perez|pérez|lorenzo/i.test(q) ? q : `${q}, Rosario, Santa Fe, Argentina`,
                    format: 'jsonv2',
                    addressdetails: 1,
                    limit: 5,
                    countrycodes: 'ar'
                },
                headers: { 'User-Agent': 'FleetAdminPro/1.2 (dispatch@fleetadmin.local)' },
                timeout: 2800
            });
            const items = Array.isArray(nomRes.data) ? nomRes.data : [];
            for (const item of items) {
                const addr = item.address || {};
                const road = addr.road || addr.pedestrian || addr.suburb || item.name || '';
                const house = addr.house_number ? ` ${addr.house_number}` : '';
                const city = addr.city || addr.town || addr.village || 'Rosario';
                const label = road ? `${road}${house}, ${city}` : String(item.display_name || '').split(',').slice(0, 3).join(',');
                const key = label.toLowerCase().trim();
                if (!key || seen.has(key)) continue;
                seen.add(key);
                suggestions.push({
                    label: label.trim(),
                    lat: Number(item.lat),
                    lng: Number(item.lon)
                });
            }
        } catch (_) {}

        // Respaldo rápido con rosarioGeoAtlas si Nominatim no devolvió resultados
        if (suggestions.length === 0) {
            try {
                const city = rosarioGeoAtlas.detectCityFromText(q, 'Rosario');
                const geo = await rosarioGeoAtlas.geocodeRosarioLocation(q, city);
                if (geo && !geo.isFallbackCentroid && !isNaN(Number(geo.lat)) && !isNaN(Number(geo.lng))) {
                    suggestions.push({
                        label: geo.formattedAddress || geo.normalizedAddress || `${q}, ${city}`,
                        lat: Number(geo.lat),
                        lng: Number(geo.lng)
                    });
                }
            } catch (_) {}
        }

        return res.json({ ok: true, suggestions });
    } catch (e) {
        return res.json({ ok: true, suggestions: [] });
    }
});

// 2. Perfil y estado de verificación propio del Pasajero (NUNCA expone otros pasajeros)
app.get('/api/passenger/profile', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const fleetId = await _resolveServerFleetId(req.query.fleetId);
        const passenger = await _resolvePassengerRecord(db, fleetId, {
            passengerId: req.query.passengerId,
            userId: req.query.userId,
            whatsapp: req.query.whatsapp,
            dni: req.query.dni
        });

        if (!passenger) {
            return res.status(404).json({ ok: false, error: 'Ficha de pasajero no encontrada.' });
        }

        return res.json({
            ok: true,
            passenger: {
                id: passenger.id,
                nombre: passenger.nombre_completo || [passenger.nombre, passenger.apellido].filter(Boolean).join(' ').trim() || 'Pasajero',
                estado: passenger.estado || 'pendiente_revision',
                motivo_revision: passenger.motivo_revision || '',
                whatsapp: passenger.whatsapp || '',
                autoriza_selfie_chofer: passenger.autoriza_selfie_chofer === true
            }
        });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 3. Pasajero solicita un viaje autónomamente (Solo Cliente Seguro ✅ + Autoasignación 30s)
app.post('/api/passenger/trips/request', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const body = req.body || {};
        const fleetId = await _resolveServerFleetId(body.fleetId);

        const passenger = await _resolvePassengerRecord(db, fleetId, {
            passengerId: body.passengerId,
            userId: body.userId,
            whatsapp: body.whatsapp,
            dni: body.dni
        });
        if (!passenger) {
            return res.status(404).json({ ok: false, error: 'Tu ficha de pasajero no fue encontrada. Registrate primero.' });
        }
        if (passenger.estado === 'bloqueado') {
            return res.status(403).json({ ok: false, blocked: true, error: 'Tu cuenta está bloqueada y no podés solicitar vehículos.' });
        }
        if (passenger.estado !== 'cliente_seguro') {
            return res.status(403).json({
                ok: false,
                pendingReview: true,
                motivo: passenger.motivo_revision || '',
                error: 'Tu cuenta está en verificación y todavía no podés pedir autos. Te avisaremos apenas sea aprobada como Cliente Seguro.'
            });
        }

        const origen = String(body.origen || '').trim();
        const destino = String(body.destino || '').trim();
        if (!origen || !destino) {
            return res.status(400).json({ ok: false, error: 'Indicá el punto de origen y el destino.' });
        }

        let oLat = parseFloat(body.originLat);
        let oLng = parseFloat(body.originLng);
        let dLat = parseFloat(body.destLat);
        let dLng = parseFloat(body.destLng);

        if (isNaN(oLat) || isNaN(oLng)) {
            const gO = await rosarioGeoAtlas.geocodeRosarioLocation(origen, rosarioGeoAtlas.detectCityFromText(origen, 'Rosario'));
            if (gO && !isNaN(Number(gO.lat))) { oLat = Number(gO.lat); oLng = Number(gO.lng); }
        }
        if (isNaN(dLat) || isNaN(dLng)) {
            const gD = await rosarioGeoAtlas.geocodeRosarioLocation(destino, rosarioGeoAtlas.detectCityFromText(destino, 'Rosario'));
            if (gD && !isNaN(Number(gD.lat))) { dLat = Number(gD.lat); dLng = Number(gD.lng); }
        }

        if (isNaN(oLat) || isNaN(oLng) || isNaN(dLat) || isNaN(dLng)) {
            return res.status(400).json({ ok: false, error: 'No pudimos ubicar correctamente el origen o el destino en el mapa.' });
        }

        const straightKm = _haversineKm(oLat, oLng, dLat, dLng);
        const distanceKm = straightKm > 0.05 ? straightKm * 1.22 : straightKm;
        const tariffSnap = await db.ref(`fleets/${fleetId}/settings/tariff`).once('value');
        const quote = _computeTariffQuote(distanceKm, tariffSnap.val());

        // Evitar duplicar pedido abierto del mismo pasajero
        const existingSnap = await db.ref(`fleets/${fleetId}/passenger_trips`).limitToLast(40).once('value');
        const existingMap = existingSnap.val() || {};
        const OPEN_SET = new Set(['pendiente_aceptacion', 'en_camino', 'llego_encuentro', 'en_viaje', 'active', 'assigned', 'in_progress']);
        for (const [tid, t] of Object.entries(existingMap)) {
            if (t && String(t.passengerId || '') === String(passenger.id) && OPEN_SET.has(String(t.status || ''))) {
                return res.status(409).json({ ok: false, tripId: t.id || tid, error: 'Ya tenés un viaje activo o en curso.' });
            }
        }

        const rankedDrivers = await _getRankedAvailableDrivers(db, fleetId, oLat, oLng);
        if (rankedDrivers.length === 0) {
            return res.json({
                ok: false,
                noDrivers: true,
                message: 'En este momento todos nuestros vehículos están ocupados, intentá nuevamente en unos minutos'
            });
        }

        const firstDriver = rankedDrivers[0];
        const paymentMethod = body.paymentMethod === 'transferencia_mp' ? 'transferencia_mp' : 'efectivo';
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const tripRef = db.ref(`fleets/${fleetId}/passenger_trips`).push();
        const estimatedMinutes = Math.max(3, Math.round((quote.distanceKm / 26) * 60));

        const trip = {
            id: tripRef.key,
            fleetId,
            source: 'passenger_self_request',
            autoAssign: true,
            passengerId: String(passenger.id),
            passengerName: passenger.nombre_completo || [passenger.nombre, passenger.apellido].filter(Boolean).join(' ').trim() || 'Pasajero',
            passengerStatus: 'cliente_seguro',
            driverId: firstDriver.id,
            driverName: firstDriver.name,
            driverVehicleId: firstDriver.vehicleId || null,
            candidateQueue: rankedDrivers.map(d => ({ id: d.id, name: d.name, distanceKm: d.distanceToOriginKm })),
            candidateIndex: 0,
            rejectedDriverIds: [],
            offerExpiresAt: nowMs + 30000,
            origen,
            destino,
            originLat: oLat,
            originLng: oLng,
            destLat: dLat,
            destLng: dLng,
            distanceKm: quote.distanceKm,
            estimatedMinutes,
            precioSugerido: quote.suggestedPrice,
            precioEstimado: quote.suggestedPrice,
            paymentMethod,
            status: 'pendiente_aceptacion',
            createdAt: nowIso,
            updatedAt: nowIso
        };

        await tripRef.set(trip);
        console.log(`🙋 [PASSENGER-RIDE] Nuevo pedido ${trip.id} de ${trip.passengerName} -> Chofer inicial: ${firstDriver.name}`);
        return res.json({ ok: true, trip });
    } catch (e) {
        console.error('❌ [PASSENGER-RIDE-REQUEST] Error:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 4. Seguimiento en vivo del viaje actual para el Pasajero (dispara cascada 30s si expiró)
app.get('/api/passenger/trips/active', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const fleetId = await _resolveServerFleetId(req.query.fleetId);

        const passenger = await _resolvePassengerRecord(db, fleetId, {
            passengerId: req.query.passengerId,
            userId: req.query.userId,
            whatsapp: req.query.whatsapp,
            dni: req.query.dni
        });
        if (!passenger) {
            return res.status(404).json({ ok: false, error: 'Pasajero no encontrado.' });
        }

        const tripsSnap = await db.ref(`fleets/${fleetId}/passenger_trips`).limitToLast(60).once('value');
        const tripsMap = tripsSnap.val() || {};
        const OPEN_SET = new Set(['pendiente_aceptacion', 'en_camino', 'llego_encuentro', 'en_viaje', 'active', 'assigned', 'in_progress']);

        let currentTrip = null;
        for (const [tid, t] of Object.entries(tripsMap)) {
            if (!t || typeof t !== 'object') continue;
            if (String(t.passengerId || '') !== String(passenger.id)) continue;
            if (OPEN_SET.has(String(t.status || ''))) {
                currentTrip = { ...t, id: t.id || tid };
                break;
            }
        }

        // Disparar cascada inmediata si el chofer actual superó los 30 segundos sin responder
        if (currentTrip && currentTrip.status === 'pendiente_aceptacion' && currentTrip.autoAssign && currentTrip.offerExpiresAt && Date.now() >= Number(currentTrip.offerExpiresAt)) {
            await _advanceAutoAssignTrip(db, fleetId, currentTrip.id, currentTrip, 'Sin respuesta en 30 segundos');
            const refreshedSnap = await db.ref(`fleets/${fleetId}/passenger_trips/${currentTrip.id}`).once('value');
            currentTrip = refreshedSnap.exists() ? { ...refreshedSnap.val(), id: currentTrip.id } : null;
        }

        if (!currentTrip || currentTrip.status === 'cancelado') {
            return res.json({
                ok: true,
                passengerStatus: passenger.estado || 'pendiente_revision',
                hasActiveTrip: false,
                trip: currentTrip || null,
                driver: null
            });
        }

        let driverInfo = null;
        const ACCEPTED_STATES = new Set(['en_camino', 'llego_encuentro', 'en_viaje', 'active', 'assigned', 'in_progress']);
        if (ACCEPTED_STATES.has(currentTrip.status) && currentTrip.driverId) {
            const dId = String(currentTrip.driverId);
            const [posSnap, usersSnap, vehiclesSnap, fleetSetSnap] = await Promise.all([
                db.ref('driver_positions').once('value'),
                db.ref(`fleets/${fleetId}/users`).once('value'),
                db.ref(`fleets/${fleetId}/vehicles`).once('value'),
                db.ref(`fleets/${fleetId}/settings/whatsapp`).once('value')
            ]);
            const posMap = posSnap.val() || {};
            const usersMap = usersSnap.val() || {};
            const vehiclesMap = vehiclesSnap.val() || {};
            const centralWa = (fleetSetSnap.val() && (fleetSetSnap.val().adminPhone || fleetSetSnap.val().phone)) || '';

            let driverUser = null;
            for (const [uid, u] of Object.entries(usersMap)) {
                if (u && (String(u.globalId || '') === dId || String(u.id || uid) === dId || uid === dId)) {
                    driverUser = u;
                    break;
                }
            }
            const pos = posMap[dId] || (driverUser && (posMap[driverUser.id] || posMap[driverUser.globalId])) || null;
            const vehId = currentTrip.driverVehicleId || (pos && pos.vehicleId) || null;
            const veh = (vehId && vehiclesMap[vehId]) ? vehiclesMap[vehId] : null;

            const vehicleModel = [veh && veh.brand, (veh && (veh.model || veh.name)) || (pos && (pos.vehicleModel || pos.vehicleName))].filter(Boolean).join(' ').trim() || 'Vehículo asignado';
            const vehicleColor = (veh && veh.color) || (pos && (pos.vehicleColor || pos.carColor)) || 'No especificado';
            const vehiclePlate = (veh && veh.plate) || (pos && (pos.vehiclePlate || pos.plate)) || '-';

            driverInfo = {
                id: dId,
                name: (driverUser && driverUser.name) || currentTrip.driverName || 'Conductor',
                whatsapp: (driverUser && (driverUser.whatsapp || driverUser.phone)) || centralWa || '',
                centralWhatsapp: centralWa || '',
                vehicleModel,
                vehicleColor,
                vehiclePlate,
                lat: pos && !isNaN(parseFloat(pos.lat)) ? parseFloat(pos.lat) : null,
                lng: pos && !isNaN(parseFloat(pos.lng)) ? parseFloat(pos.lng) : null,
                heading: pos && !isNaN(parseFloat(pos.heading)) ? parseFloat(pos.heading) : 0,
                speed: pos && !isNaN(parseFloat(pos.speed)) ? parseFloat(pos.speed) : 0
            };
        }

        return res.json({
            ok: true,
            passengerStatus: passenger.estado || 'pendiente_revision',
            hasActiveTrip: true,
            trip: currentTrip,
            driver: driverInfo
        });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 5. Cancelar viaje desde la app del Pasajero
app.post('/api/passenger/trips/:tripId/cancel', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const tripId = String(req.params.tripId || '').trim();
        const body = req.body || {};
        const fleetId = await _resolveServerFleetId(body.fleetId);

        const ref = db.ref(`fleets/${fleetId}/passenger_trips/${tripId}`);
        const snap = await ref.once('value');
        if (!snap.exists()) return res.status(404).json({ ok: false, error: 'Viaje no encontrado.' });
        const trip = snap.val() || {};

        if (trip.status === 'finalizado') {
            return res.status(400).json({ ok: false, error: 'El viaje ya finalizó.' });
        }

        const nowIso = new Date().toISOString();
        await ref.update({
            status: 'cancelado',
            cancelledBy: 'passenger',
            motivo_rechazo: 'Cancelado por el pasajero',
            endedAt: nowIso,
            updatedAt: nowIso
        });

        if (trip.driverId) {
            await _setDriverAvailability(db, fleetId, trip.driverId, 'disponible', trip.driverName).catch(() => {});
        }
        return res.json({ ok: true, tripId, status: 'cancelado' });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// 6. Historial "Mis Viajes" para el Pasajero
app.get('/api/passenger/trips/history', async (req, res) => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
        const fleetId = await _resolveServerFleetId(req.query.fleetId);
        const passenger = await _resolvePassengerRecord(db, fleetId, {
            passengerId: req.query.passengerId,
            userId: req.query.userId,
            whatsapp: req.query.whatsapp,
            dni: req.query.dni
        });
        if (!passenger) return res.status(404).json({ ok: false, error: 'Pasajero no encontrado.' });

        const snap = await db.ref(`fleets/${fleetId}/passenger_trips`).limitToLast(100).once('value');
        const map = snap.val() || {};
        const trips = Object.entries(map)
            .map(([tid, t]) => (t ? { ...t, id: t.id || tid } : null))
            .filter(t => t && String(t.passengerId || '') === String(passenger.id))
            .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

        return res.json({ ok: true, trips });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// Vigilante automático cada 5s para reasignar pedidos sin respuesta en 30s
setInterval(async () => {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return;
        const fleetId = await _resolveServerFleetId();
        if (!fleetId) return;
        const snap = await db.ref(`fleets/${fleetId}/passenger_trips`).limitToLast(30).once('value');
        const tripsMap = snap.val() || {};
        const nowMs = Date.now();
        for (const [tid, t] of Object.entries(tripsMap)) {
            if (!t || typeof t !== 'object') continue;
            if (t.status === 'pendiente_aceptacion' && t.autoAssign && t.offerExpiresAt && nowMs >= Number(t.offerExpiresAt)) {
                await _advanceAutoAssignTrip(db, fleetId, t.id || tid, t, 'Sin respuesta en 30 segundos');
            }
        }
    } catch (_) {}
}, 5000);


// ============================================
// Driver Status Monitoring & Disconnection Alerts
// ============================================

let _canonicalFleetCache = { ts: 0, data: null };
async function _getCanonicalFleetContext(db, forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && _canonicalFleetCache.data && (now - _canonicalFleetCache.ts < 15000)) {
        return _canonicalFleetCache.data;
    }
    const snap = await db.ref('fleets').once('value');
    const fleets = snap.val() || {};
    const aliasToIds = {};       // id/globalId -> Set([id, globalId])
    const idToPrimary = {};      // id/globalId -> globalId || id
    const idToFleet = {};        // id/globalId -> fleetId
    const idToName = {};         // id/globalId -> name
    const activeShiftDrivers = new Set();
    const activeShiftByDriver = {};

    const registerUserAliases = (fid, uid, u) => {
        if (!u || typeof u !== 'object') return;
        const ids = [uid, u.id, u.globalId].filter(Boolean).map(String);
        if (ids.length === 0) return;
        const primary = String(u.globalId || u.id || uid);
        for (const id of ids) {
            if (!aliasToIds[id]) aliasToIds[id] = new Set();
            for (const other of ids) aliasToIds[id].add(other);
            idToPrimary[id] = primary;
            if (fid && !idToFleet[id]) idToFleet[id] = fid;
            if (u.name && !idToName[id]) idToName[id] = String(u.name);
        }
    };

    for (const [fid, fData] of Object.entries(fleets)) {
        if (!fData || typeof fData !== 'object') continue;
        const users = fData.users || {};
        for (const [uid, u] of Object.entries(users)) {
            registerUserAliases(fid, uid, u);
        }
        const shifts = fData.shifts || {};
        for (const [sid, s] of Object.entries(shifts)) {
            if (!s || typeof s !== 'object') continue;
            if (s.status === 'active' || s.shiftState === 'IN_PROGRESS') {
                const stMs = s.startTime ? new Date(s.startTime).getTime() : 0;
                const updMs = s.updatedAt ? new Date(s.updatedAt).getTime() : stMs;
                const refMs = Math.max(stMs || 0, updMs || 0);
                // Turnos abandonados > 36h sin actualizaciones no deben seguir forzando estado activo en mapa
                if (refMs > 0 && (now - refMs > 36 * 3600 * 1000)) {
                    continue;
                }
                const dId = s.driverId ? String(s.driverId) : null;
                if (dId) {
                    const aliases = aliasToIds[dId] ? Array.from(aliasToIds[dId]) : [dId];
                    for (const aliasId of aliases) {
                        activeShiftDrivers.add(aliasId);
                        activeShiftByDriver[aliasId] = { fleetId: fid, shiftId: sid, shift: s };
                    }
                }
            }
        }
    }

    const data = { fleets, aliasToIds, idToPrimary, idToFleet, idToName, activeShiftDrivers, activeShiftByDriver };
    _canonicalFleetCache = { ts: now, data };
    return data;
}

async function _updateAllDriverPositionAliases(db, driverId, payload, ctx) {
    const idSet = new Set([String(driverId)]);
    if (ctx && ctx.aliasToIds && ctx.aliasToIds[driverId]) {
        for (const a of ctx.aliasToIds[driverId]) idSet.add(a);
    }
    const updates = [];
    for (const targetId of idSet) {
        if (targetId === String(driverId)) {
            updates.push(db.ref(`driver_positions/${targetId}`).update(payload));
        } else {
            // Solo actualizar alias secundarios si ya existen en driver_positions para no crear fantasmas vacíos
            updates.push(
                db.ref(`driver_positions/${targetId}`).once('value').then(snap => {
                    if (snap.exists()) {
                        return db.ref(`driver_positions/${targetId}`).update(payload);
                    }
                }).catch(() => {})
            );
        }
    }
    await Promise.all(updates);
}

// 1. Manual Voluntary Logout
app.post('/api/auth/logout-voluntario', async (req, res) => {
    try {
        const { driver_id, fleetId, timestamp } = req.body;
        if (!driver_id) {
            return res.status(400).json({ ok: false, error: 'driver_id is required' });
        }

        const eventTime = timestamp || Date.now();
        console.log(`🚪 [LOGOUT] Driver ${driver_id} voluntary logout received.`);

        // Intentar registrar en Firebase (no crítico — si falla, el logout igual procede)
        try {
            const db = WhatsappBot.getDb();
            if (db) {
                const ctx = await _getCanonicalFleetContext(db).catch(() => null);
                let driverName = req.body.driverName || (ctx && ctx.idToName[driver_id]);
                if (!driverName) {
                    const posSnap = await db.ref(`driver_positions/${driver_id}/driverName`).once('value');
                    driverName = posSnap.val() || 'Chofer';
                }

                // 1. Actualizar estado del chofer (y sus alias id/globalId) en Firebase RTDB
                await _updateAllDriverPositionAliases(db, driver_id, {
                    status: 'logout_voluntario',
                    shift_status: 'FINALIZADO_TURNO',
                    shiftId: null,
                    gps_status: 'inactive',
                    last_heartbeat: eventTime,
                    last_heartbeat_gap: null,
                    updated_at: new Date(eventTime).toISOString()
                }, ctx);
                _canonicalFleetCache.ts = 0;

                // 2. Loguear evento en fleet logs si hay fleetId
                const fid = fleetId || (ctx && ctx.idToFleet[driver_id]) || await WhatsappBot.getFleetId();
                if (fid) {
                    await db.ref(`fleets/${fid}/driver_status_logs`).push({
                        event: 'logout_voluntario',
                        driverId: driver_id,
                        driverName: driverName || req.body.driverName || 'Chofer',
                        timestamp: eventTime
                    });
                }

                // Notificación push a admins
                WhatsappBot.sendPushToAdmins(
                    `🚪 Chofer Desconectado`,
                    `El chofer ${driverName || req.body.driverName || driver_id} ha cerrado sesión voluntariamente.`
                );
            } else {
                console.warn(`⚠️ [LOGOUT] DB no disponible — logout de ${driver_id} confirmado sin registro en Firebase.`);
            }
        } catch (dbErr) {
            // Error de Firebase no crítico: el logout igual se confirma
            console.error('⚠️ [LOGOUT] Error no crítico al registrar en Firebase:', dbErr.message);
        }

        // Siempre confirmar el logout al cliente
        res.json({ ok: true });
    } catch (e) {
        console.error('❌ Error processing logout-voluntario:', e.message);
        // Incluso ante error general, intentar confirmar el logout
        res.json({ ok: true, warning: e.message });
    }
});

// 2. GPS Toggle Event
app.post('/api/driver/gps-event', async (req, res) => {
    try {
        const { driver_id, event, timestamp, fleetId } = req.body;
        if (!driver_id || !event) {
            return res.status(400).json({ ok: false, error: 'driver_id and event are required' });
        }

        const db = WhatsappBot.getDb();
        if (!db) {
            return res.status(503).json({ ok: false, error: 'Database not available' });
        }

        const eventTime = timestamp || Date.now();
        console.log(`🔌 [GPS EVENT] Driver ${driver_id} reported: ${event}`);

        const ctx = await _getCanonicalFleetContext(db).catch(() => null);
        let driverName = req.body.driverName || (ctx && ctx.idToName[driver_id]);
        if (!driverName) {
            const posSnap = await db.ref(`driver_positions/${driver_id}/driverName`).once('value');
            driverName = posSnap.val() || 'Chofer';
        }

        const isEnabled = event === 'gps_activado';
        const permissionsOk = event !== 'permissions_disabled';

        // 1. Update driver status in Firebase RTDB
        const updateData = {
            status: event,
            last_heartbeat: eventTime,
            updated_at: new Date(eventTime).toISOString()
        };

        if (event === 'gps_activado' || event === 'gps_desactivado') {
            updateData.gps_status = isEnabled ? 'active' : 'disabled';
        } else if (event === 'FINALIZADO_TURNO') {
            updateData.shift_status = 'FINALIZADO_TURNO';
            updateData.shiftId = null;
            updateData.gps_status = 'inactive';
            updateData.last_heartbeat_gap = null;
            _canonicalFleetCache.ts = 0;
        }

        if (event === 'permissions_disabled' || event === 'permissions_enabled') {
            updateData.permissions_ok = permissionsOk;
            if (permissionsOk) {
                updateData.gps_status = 'active';
            }
        }

        if (event === 'FINALIZADO_TURNO') {
            await _updateAllDriverPositionAliases(db, driver_id, updateData, ctx);
        } else {
            await db.ref(`driver_positions/${driver_id}`).update(updateData);
        }

        // 2. Log event in fleet logs
        const fid = fleetId || await WhatsappBot.getFleetId();
        if (fid) {
            await db.ref(`fleets/${fid}/driver_status_logs`).push({
                event: event,
                driverId: driver_id,
                driverName: driverName,
                timestamp: eventTime
            });
        }

        // Send push notification to admins for critical warnings
        if (event === 'app_killed') {
            // 🚨 ALERTA CRÍTICA: El chofer cerró la app manualmente desde el panel de recientes
            // Esto ocurre cuando un chofer quiere esconder su posición cerrando la app a propósito
            console.log(`🚨 [APP KILLED] Driver ${driverName} (${driver_id}) cerró la app manualmente.`);
            WhatsappBot.sendPushToAdmins(
                `🚨 Chofer Cerró la App`,
                `⚠️ ${driverName} cerró la aplicación manualmente (deslizó desde recientes). El servicio GPS se reiniciará, pero puede haber perdido posición intencionalmente.`
            );
        } else if (event === 'gps_desactivado') {
            WhatsappBot.sendPushToAdmins(
                `🔌 GPS Apagado`,
                `El chofer ${driverName} desactivó el GPS de su dispositivo.`
            );
        } else if (event === 'permissions_disabled') {
            WhatsappBot.sendPushToAdmins(
                `🔋 Ahorro de Energía / Permisos`,
                `El chofer ${driverName} desactivó permisos en segundo plano o activó ahorro de batería.`
            );
        }

        res.json({ ok: true });
    } catch (e) {
        console.error('❌ Error processing gps-event:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// ============================================
// Driver Location Reporting & Snapping (Road Matching)
// ============================================
app.post('/api/driver/location', async (req, res) => {
    try {
        const { driver_id, lat, lng, speed, heading, battery, driverName, timestamp, source, snap, appVersion } = req.body;
        if (!driver_id || lat === undefined || lng === undefined) {
            return res.status(400).json({ ok: false, error: 'driver_id, lat, and lng are required' });
        }

        const db = WhatsappBot.getDb();
        if (!db) {
            return res.status(503).json({ ok: false, error: 'Database not available' });
        }

        let finalLat = parseFloat(lat);
        let finalLng = parseFloat(lng);
        let corrected = false;

        // Snappear a la calle desactivado para evitar desplazamientos a calles paralelas por GPS drift en punto único
        if (false) {
            try {
                const axios = require('axios');
                const googleApiKey = process.env.GOOGLE_MAPS_API_KEY || 'AIzaSyCYbKjTGjzumG0hLc8jy0NNapVlBl8wd7g';
                const url = `https://roads.googleapis.com/v1/snapToRoads?path=${finalLat},${finalLng}&key=${googleApiKey}`;
                const response = await axios.get(url, { timeout: 4000 });
                if (response.data && response.data.snappedPoints && response.data.snappedPoints.length > 0) {
                    const snappedPoint = response.data.snappedPoints[0].location;
                    if (snappedPoint.latitude !== undefined && snappedPoint.longitude !== undefined) {
                        finalLat = snappedPoint.latitude;
                        finalLng = snappedPoint.longitude;
                        corrected = true;
                    }
                }
            } catch (e) {
                console.error(`⚠️ [SNAP] Error snapping location for driver ${driver_id}:`, e.message);
            }
        }

        const eventTime = timestamp ? new Date(timestamp).getTime() : Date.now();
        let ctx = await _getCanonicalFleetContext(db).catch(() => null);
        let reqShiftStatus = req.body.shift_status || 'IN_PROGRESS';
        let shiftClosedRemotely = false;

        if (reqShiftStatus === 'IN_PROGRESS' && ctx && !ctx.activeShiftDrivers.has(String(driver_id))) {
            // Refrescar caché una vez por si el chofer acaba de iniciar turno hace < 15s
            ctx = await _getCanonicalFleetContext(db, true).catch(() => ctx);
            if (!ctx || !ctx.activeShiftDrivers.has(String(driver_id))) {
                reqShiftStatus = 'IDLE';
                shiftClosedRemotely = true;
            }
        }

        const resolvedFleetId = req.body.fleetId || (ctx && ctx.idToFleet[driver_id]) || null;
        const resolvedShiftInfo = ctx && ctx.activeShiftByDriver ? ctx.activeShiftByDriver[String(driver_id)] : null;

        const updateData = {
            lat: finalLat,
            lng: finalLng,
            lat_raw: parseFloat(lat),
            lng_raw: parseFloat(lng),
            corrected: corrected,
            heading: heading !== undefined ? parseFloat(heading) : 0,
            speed: speed !== undefined ? parseFloat(speed) : 0,
            battery: battery !== undefined && battery !== null ? parseInt(battery) : null,
            driverName: driverName || (ctx && ctx.idToName[driver_id]) || 'Chofer',
            updated_at: new Date(eventTime).toISOString(),
            last_heartbeat: eventTime,
            gps_status: 'active',
            _source: source || 'server_api'
        };

        if (resolvedFleetId) {
            updateData.fleetId = resolvedFleetId;
        }

        // Si el chofer reporta nueva ubicación GPS válida, su estado se reactiva inmediatamente
        updateData.status = 'active';
        updateData.shift_status = reqShiftStatus;
        updateData.shiftId = shiftClosedRemotely ? null : (req.body.shiftId || (resolvedShiftInfo && resolvedShiftInfo.shiftId) || null);
        updateData.last_heartbeat_gap = null;

        // Escribir appVersion si viene en el payload (PWA o APK vía sendLocationToServer)
        if (appVersion && typeof appVersion === 'string' && appVersion.length > 0) {
            updateData.appVersion = appVersion;
        }

        await db.ref(`driver_positions/${driver_id}`).update(updateData);
        res.json({ ok: true, lat: finalLat, lng: finalLng, corrected, shiftClosedRemotely });

        // Grabador periódico de recorrido GPS (cada 12s durante turnos activos)
        if (SpeedAudit && typeof SpeedAudit.recordFromDriverPosition === 'function') {
            SpeedAudit.recordFromDriverPosition(db, driver_id, updateData, () => _getCanonicalFleetContext(db)).catch(() => {});
        }

        // Verificación en segundo plano de posibles infracciones de fotomulta
        if (SpeedInfractions && typeof SpeedInfractions.checkPosition === 'function') {
            SpeedInfractions.checkPosition({
                driverId: driver_id,
                driverName: updateData.driverName,
                lat: finalLat,
                lng: finalLng,
                speed: updateData.speed,
                heading: updateData.heading,
                source: updateData._source
            }).catch(se => console.warn('⚠️ [SPEED-CHECK] Error:', se.message));
        }
    } catch (e) {
        console.error('❌ Error updating driver location:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});


// ============================================
// Auditoría de Velocidad para Turnos Terminados (SOLO Administrador)
// ============================================
async function handleShiftSpeedAudit(req, res) {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });

        const shiftId = String(req.params.shiftId || '').trim();
        const rawFleetId = req.body?.fleetId || req.query?.fleetId;
        const requesterId = req.body?.requesterId || req.query?.requesterId;
        const force = req.body?.force === true || req.query?.force === 'true';

        if (!shiftId) return res.status(400).json({ ok: false, error: 'shiftId requerido.' });

        const fleetId = await _resolveServerFleetId(rawFleetId);
        const isAdmin = await _isAuthorizedPassengerAdmin(db, fleetId, requesterId);
        if (!isAdmin) {
            return res.status(403).json({ ok: false, error: 'Privacidad: solo el Administrador puede auditar velocidad.' });
        }

        const shiftSnap = await db.ref(`fleets/${fleetId}/shifts/${shiftId}`).once('value');
        if (!shiftSnap.exists()) {
            return res.status(404).json({ ok: false, error: 'Turno no encontrado.' });
        }
        const shift = { id: shiftId, ...(shiftSnap.val() || {}) };
        if (shift.status === 'active' || shift.shiftState === 'IN_PROGRESS') {
            return res.status(400).json({ ok: false, error: 'La auditoría de velocidad solo está disponible para turnos ya terminados.' });
        }

        const auditRef = db.ref(`fleets/${fleetId}/shift_speed_audits/${shiftId}`);
        if (!force) {
            const cachedSnap = await auditRef.once('value');
            if (cachedSnap.exists()) {
                const cachedVal = cachedSnap.val();
                if (cachedVal && cachedVal.hasRouteData) {
                    return res.json({ ...cachedVal, cached: true });
                }
            }
        }

        const routeSnap = await db.ref(`fleets/${fleetId}/shift_routes/${shiftId}`).once('value');
        const rawRoute = routeSnap.exists()
            ? routeSnap.val()
            : (shift.route || shift.points || shift.gpsHistory || shift.track || shift.locations || null);

        const result = await SpeedAudit.auditShiftRoute({ shiftId, shift, rawRoutePoints: rawRoute });
        if (result.hasRouteData) {
            await auditRef.set(result);
        } else {
            result.message = 'Este turno no tiene historial de recorrido GPS guardado porque es anterior a la activación del grabador de rutas (antes solo se guardaba la última posición en tiempo real). Los turnos nuevos que finalicen a partir de ahora quedarán registrados automáticamente para auditar.';
        }

        return res.json({ ...result, cached: false });
    } catch (e) {
        console.error('❌ [SPEED-AUDIT] Error:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
}
app.get('/api/shifts/:shiftId/speed-audit', handleShiftSpeedAudit);
app.post('/api/shifts/:shiftId/speed-audit', handleShiftSpeedAudit);

// ============================================
// Funciones Auxiliares para Alertas Dinámicas
// ============================================

const GEMINI_MODELS = [
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent',
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
];

async function callGeminiAudio(audioBuffer, mimeType) {
    const key = process.env.GEMINI_API_KEY || (typeof WhatsappBot.getGeminiKey === 'function' ? WhatsappBot.getGeminiKey() : null);
    if (!key || !audioBuffer) return null;
    const audioB64 = audioBuffer.toString('base64');
    const prompt = `Sos un transcriptor de mensajes de seguridad vial y tránsito para una flota en Rosario y alrededores, Argentina.
Transcribí de forma clara y COMPLETA el audio de este mensaje de principio a fin, sin recortar ni omitir detalles situacionales (como motos, conos, grúa, mano de circulación o dirección).
REGLA ESTRICTA DE MODERACIÓN: Si el audio contiene insultos, palabras groseras o desagradables (como puto, puta, concha, pija, culo, verga, poronga, traba, boludo, pelotudo, forro, mierda, etc.), ELIMINÁ esas palabras por completo de la transcripción. No uses asteriscos ni notas, simplemente quitalas y transcribí el resto del mensaje informativo sobre el tránsito o control vial con redacción limpia y coherente.
Devolvé únicamente el texto limpio final, sin añadir comentarios, explicaciones ni formato.`;
    const axios = require('axios');
    const cleanMimeType = (mimeType || 'audio/ogg').split(';')[0].trim();
    for (const url of GEMINI_MODELS) {
        try {
            const res = await axios.post(`${url}?key=${key}`, {
                contents: [{
                    parts: [
                        { inlineData: { mimeType: cleanMimeType, data: audioB64 } },
                        { text: prompt }
                    ]
                }]
            }, { timeout: 25000 });
            const rawText = res.data?.candidates?.[0]?.content?.parts?.[0]?.text || null;
            if (rawText) return rawText.trim();
        } catch (e) {
            console.warn(`⚠️ [GEMINI-AUDIO] ${url.split('/models/')[1]?.split(':')[0]} falló: ${e.message}`);
        }
    }
    return null;
}

/**
 * Filtra y elimina insultos y palabras prohibidas de un texto, conservando el resto del mensaje.
 * @param {string} text 
 * @returns {{ cleanText: string, hadForbiddenWords: boolean, removedWords: string[] }}
 */
function sanitizeForbiddenWords(text) {
    if (!text || typeof text !== 'string') {
        return { cleanText: '', hadForbiddenWords: false, removedWords: [] };
    }

    let cleaned = text;
    let hadForbiddenWords = false;
    const removedWords = [];

    // 1. Frases compuestas comunes de insultos
    const COMPOUND_PHRASES = [
        /\b(?:la\s+)?concha\s+de\s+(?:tu|su|la)\s+(?:madre|hermana|lora|mono|tia)\b/gi,
        /\b(?:la\s+)?puta\s+que\s+(?:te|lo|los|las)\s+pari[oó]\b/gi,
        /\b(?:la\s+)?puta\s+madre\b/gi,
        /\b(?:forr[oa]s?\s+de\s+mierda)\b/gi,
        /\bhij[oa]s?\s+de\s+(?:mil\s+)?puta\b/gi,
        /\bhdp\b/gi,
        /\blpm(?:qlp)?\b/gi,
        /\band[aá](?:te)?\s+a\s+la\s+mierda\b/gi,
        /\bchup[aá](?:me|te)?\s+(?:un\s+huevo|la\s+pija|la\s+chota|la\s+verga|la\s+poronga|el\s+culo|un\s+pingo)\b/gi,
        /\bme\s+cago\s+en\s+(?:la\s+puta|la\s+concha|todo|diez)\b/gi
    ];

    for (const pattern of COMPOUND_PHRASES) {
        if (pattern.test(cleaned)) {
            hadForbiddenWords = true;
            const matches = cleaned.match(pattern);
            if (matches) removedWords.push(...matches);
            cleaned = cleaned.replace(pattern, ' ');
        }
    }

    // 2. Palabras individuales e insultos (con soporte para vocales alargadas ej: putooo, veeerga)
    const SINGLE_WORD_PATTERNS = [
        /\bp+u+t+[oa](?:s|it[oa]s?)?\b/gi,           // puto, puta, putos, putas, putita, putito
        /\bc+o+n+c+h+[ao](?:s|ud[oa]s?)?\b/gi,      // concha, conchas, conchudo, conchuda
        /\bp+i+j+a(?:s|z[oa]s?)?\b/gi,              // pija, pijas, pijazo
        /\bc+u+l+o(?:s|it[oa]s?)?\b/gi,             // culo, culos, culito
        /\bv+e+r+g+a(?:s|z[oa]s?)?\b/gi,            // verga, vergas, vergazo
        /\bp+o+r+o+n+g+a(?:s|it[oa]s?)?\b/gi,       // poronga, porongas
        /\bt+r+a+b+a+s?\b/gi,                       // traba, trabas
        /\bb+o+l+u+d+[oa](?:s|ces|z)?\b/gi,         // boludo, boluda, boludeces
        /\bp+e+l+o+t+u+d+[oa]s?\b/gi,               // pelotudo, pelotuda
        /\bf+o+r+r+[oa]s?\b/gi,                     // forro, forra
        /\bc+h+o+t+[ao]s?\b/gi,                     // choto, chota
        /\bt+a+r+a+d+[oa]s?\b/gi,                   // tarado, tarada
        /\bp+a+j+e+r+[oa]s?\b/gi,                   // pajero, pajera
        /\bm+i+e+r+d+a+s?\b/gi,                     // mierda
        /\bc+a+g+[oó]+n+(?:a|es)?\b/gi,             // cagon, cagona, cagones
        /\bc+a+g+a+d+a+s?\b/gi,                     // cagada
        /\bc+u+l+i+a+[oa]s?\b/gi,                   // culiao, culiada
        /\bo+r+t+o+s?\b/gi,                         // orto
        /\bo+j+e+t+e+s?\b/gi,                       // ojete
        /\bt+r+o+l+[oa]s?\b/gi,                     // trolo, trola
        /\bm+o+g+[oó]+l+i+c+[oa]s?\b/gi,            // mogolico, mogolica
        /\bm+a+l+p+a+r+i+d+[oa]s?\b/gi,             // malparido, malparida
        /\bs+o+r+e+t+e+s?\b/gi,                     // sorete
        /\bc+a+b+r+[oó]+n+(?:a|es)?\b/gi,           // cabron
        /\bi+m+b+[eé]+c+i+l+(?:es)?\b/gi,           // imbecil
        /\be+s+t+[uú]+p+i+d+[oa]s?\b/gi             // estupido, estupida
    ];

    for (const pattern of SINGLE_WORD_PATTERNS) {
        if (pattern.test(cleaned)) {
            hadForbiddenWords = true;
            const matches = cleaned.match(pattern);
            if (matches) removedWords.push(...matches);
            cleaned = cleaned.replace(pattern, ' ');
        }
    }

    // 3. Limpieza de artículos o preposiciones colgantes
    cleaned = cleaned.replace(/\b(?:de|a|el|la|los|las|un|una|unos|unas)\s*([,.:;!?]|$)/gi, '$1');

    // 4. Limpieza de espaciado y signos de puntuación
    cleaned = cleaned
        .replace(/\s+/g, ' ')
        .replace(/\s*([,.:;!?])\s*/g, '$1 ')
        .replace(/([,.:;!?])\s*\1+/g, '$1')
        .replace(/^[,.:;!?-]+\s*/, '')
        .trim();

    if (cleaned.length > 0) {
        cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    }

    return {
        cleanText: cleaned,
        hadForbiddenWords,
        removedWords
    };
}

// Cache de de-bouncing para alertas dinámicas manuales
const _recentDynamicSubmissions = new Map();

// Endpoint de Alertas Dinámicas en Tiempo Real (Impulsado por Agente Centinela IA)
app.post('/api/alerts/dynamic', async (req, res) => {
    try {
        const { text, audio, audioMimeType, lat, lng, type, authorName, fleetId, voiceMode = 'app' } = req.body;

        if (!lat || !lng || !authorName) {
            return res.status(400).json({ error: 'Faltan parámetros requeridos: lat, lng, authorName' });
        }

        // De-bouncing: evitar doble click o múltiples envíos accidentales del mismo reporte en 45 segundos
        const nowMs = Date.now();
        const roundLat = Number(lat).toFixed(3);
        const roundLng = Number(lng).toFixed(3);
        const submissionKey = `${authorName}_${type || 'checkpoint'}_${roundLat}_${roundLng}`;

        for (const [k, v] of _recentDynamicSubmissions.entries()) {
            if (nowMs - v.timestamp > 5 * 60 * 1000) _recentDynamicSubmissions.delete(k);
        }

        if (_recentDynamicSubmissions.has(submissionKey)) {
            const prevSub = _recentDynamicSubmissions.get(submissionKey);
            if (nowMs - prevSub.timestamp < 45 * 1000) {
                console.log(`⏱️ [DYNAMIC-ALERT] Reporte duplicado en de-bounce de ${authorName} (${Math.round((nowMs - prevSub.timestamp)/1000)}s). Retornando alerta previa sin duplicar.`);
                return res.json({
                    ok: true,
                    alertId: prevSub.alertId,
                    fleetId: prevSub.fleetId,
                    location: prevSub.location,
                    type: prevSub.type,
                    cached: true
                });
            }
        }

        const db = WhatsappBot.getDb();
        if (!db) {
            return res.status(503).json({ error: 'Base de datos de Firebase no disponible' });
        }

        const typeLabels = {
            checkpoint: 'Control vehicular y operativo',
            police:     'Control policial',
            municipal:  'Inspector municipal de tránsito',
            warning:    'Precaución en la vía',
            radar:      'Radar de velocidad',
            accident:   'Accidente en la vía',
            traffic:    'Alerta de tráfico'
        };
        let assignedType = type || 'checkpoint';
        const defaultTypeLabel = typeLabels[assignedType] || 'Control o alerta de tránsito';

        let originalText = text || '';
        let transcribedText = '';
        let audioUrl = null;
        let detectedBadWordsInAudio = false;
        let vigenciaMinutos = 60;
        let finalLat = Number(lat);
        let finalLng = Number(lng);
        let approximate = false;
        let resolvedGeoLocation = null;
        let geocodeProvider = 'gps_driver';
        let aiClassification = null;

        // 1. Si viene audio en base64
        if (audio) {
            console.log(`🎙️ [DYNAMIC-ALERT] Procesando audio de alerta (${audioMimeType || 'audio/webm'}) de ${authorName} (modo: ${voiceMode})...`);
            const audioBuffer = Buffer.from(audio, 'base64');

            // Procesar y clasificar con el Agente Centinela IA (Gemini 2.5 Flash)
            try {
                aiClassification = await geminiAgent.transcribeAndClassifyAudio(audioBuffer, audioMimeType || 'audio/webm', {
                    groupName: `Reporte de voz de ${authorName}`,
                    city: 'Rosario'
                });
            } catch (aiErr) {
                console.warn('⚠️ [DYNAMIC-ALERT] Error consultando Agente Centinela para audio:', aiErr.message);
            }

            if (aiClassification && aiClassification.transcripcion) {
                transcribedText = aiClassification.transcripcion;
                originalText = aiClassification.transcripcion;
                assignedType = aiClassification.tipo || assignedType;
                vigenciaMinutos = aiClassification.vigenciaMinutos || 60;
                console.log(`🎙️ [DYNAMIC-ALERT] Transcripción Centinela: "${transcribedText}" | Tipo: ${assignedType} | Vigencia: ${vigenciaMinutos}m`);
                
                // Si la IA identificó una intersección o calle específica en el audio, geocodificarla con precisión
                if (aiClassification.ubicacion) {
                    const detectedCity = rosarioGeoAtlas.detectCityFromText(`${aiClassification.ubicacion} ${transcribedText}`, 'Rosario');
                    const geo = await geminiAgent.geocodeLocation(aiClassification.ubicacion, detectedCity);
                    if (geo && !geo.isFallbackCentroid && typeof geo.lat === 'number') {
                        finalLat = geo.lat;
                        finalLng = geo.lng;
                        approximate = Boolean(geo.approximate);
                        resolvedGeoLocation = geo.formattedAddress || geo.normalizedAddress || aiClassification.ubicacion;
                        geocodeProvider = geo.provider || 'atlas';
                        console.log(`🎯 [DYNAMIC-ALERT-GEO] Ubicación detectada en audio geocodificada con éxito: "${aiClassification.ubicacion}" -> ${finalLat}, ${finalLng} (approx=${approximate})`);
                    }
                }
            } else {
                // Fallback clásico si la IA no transcribió
                const transcription = await callGeminiAudio(audioBuffer, audioMimeType);
                if (transcription) {
                    transcribedText = transcription;
                    originalText = transcription;
                } else {
                    transcribedText = defaultTypeLabel;
                    originalText = defaultTypeLabel;
                }
            }
        } else if (text) {
            // Reporte escrito: clasificar con Agente Centinela
            try {
                const detectedCity = rosarioGeoAtlas.detectCityFromText(text, 'Rosario');
                aiClassification = await geminiAgent.classifyTrafficReport(text, {
                    groupName: `Reporte escrito de ${authorName}`,
                    city: detectedCity
                });
                if (aiClassification) {
                    assignedType = aiClassification.tipo || assignedType;
                    vigenciaMinutos = aiClassification.vigenciaMinutos || 60;
                    if (aiClassification.ubicacion) {
                        const geoCity = rosarioGeoAtlas.detectCityFromText(`${aiClassification.ubicacion} ${text}`, detectedCity);
                        const geo = await geminiAgent.geocodeLocation(aiClassification.ubicacion, geoCity);
                        if (geo && !geo.isFallbackCentroid && typeof geo.lat === 'number') {
                            finalLat = geo.lat;
                            finalLng = geo.lng;
                            approximate = Boolean(geo.approximate);
                            resolvedGeoLocation = geo.formattedAddress || geo.normalizedAddress || aiClassification.ubicacion;
                            geocodeProvider = geo.provider || 'atlas';
                            console.log(`🎯 [DYNAMIC-ALERT-GEO] Ubicación en texto geocodificada: "${aiClassification.ubicacion}" -> ${finalLat}, ${finalLng} (approx=${approximate})`);
                        }
                    }
                }
            } catch (aiErr) {
                console.warn('⚠️ [DYNAMIC-ALERT] Error clasificando texto con Centinela:', aiErr.message);
            }
        }

        // Moderación y limpieza de palabras prohibidas/insultos
        const moderation = sanitizeForbiddenWords(originalText);
        let finalVoiceMode = voiceMode;

        if (moderation.hadForbiddenWords) {
            detectedBadWordsInAudio = true;
            console.log(`🚫 [DYNAMIC-ALERT-CENSOR] Se detectaron insultos en la alerta de ${authorName}: [${moderation.removedWords.join(', ')}]. Palabras eliminadas. Texto limpio: "${moderation.cleanText}"`);
        }

        let cleanText = moderation.cleanText.trim();
        if (!cleanText || cleanText.length < 3) {
            cleanText = defaultTypeLabel;
        }

        if (audio && finalVoiceMode === 'real') {
            if (detectedBadWordsInAudio) {
                console.log(`⚠️ [DYNAMIC-ALERT] Modo 'real' cambiado a 'app' porque el audio original contenía insultos. Se emitirá vía voz TTS limpia.`);
                finalVoiceMode = 'app';
                audioUrl = null;
            } else {
                try {
                    const ext = (audioMimeType && audioMimeType.includes('ogg')) ? 'ogg' :
                                (audioMimeType && audioMimeType.includes('mp3')) ? 'mp3' : 'webm';
                    const alertIdTemp = `alert_dynamic_${Date.now()}`;
                    const audioFileName = `${alertIdTemp}_${Math.random().toString(36).substring(2, 7)}.${ext}`;
                    const audioPath = path.join(audioDir, audioFileName);
                    fs.writeFileSync(audioPath, Buffer.from(audio, 'base64'));
                    audioUrl = `/audio/${audioFileName}`;
                    console.log(`💾 [DYNAMIC-ALERT] Audio original limpio guardado en disco: ${audioUrl}`);
                } catch (saveErr) {
                    console.error('⚠️ [DYNAMIC-ALERT] Error guardando archivo de audio en disco:', saveErr);
                    audioUrl = `data:${audioMimeType || 'audio/webm'};base64,${audio}`;
                }
            }
        }

        const alertText = cleanText;
        const alertId = `alert_dynamic_${Date.now()}`;
        const finalFleetId = fleetId || await WhatsappBot.getFleetId() || 'default_fleet';

        let safeLat = Number(finalLat);
        let safeLng = Number(finalLng);
        if (typeof safeLat !== 'number' || isNaN(safeLat) || typeof safeLng !== 'number' || isNaN(safeLng)) {
            safeLat = -32.9468;
            safeLng = -60.6393;
            console.warn(`⚠️ [DYNAMIC-ALERT] Coordenadas inválidas recibidas, aplicando fallback de Rosario (-32.9468, -60.6393)`);
        }

        const alertNowMs = Date.now();
        const alertData = {
            id: alertId,
            type: assignedType,
            location: resolvedGeoLocation || (aiClassification && aiClassification.ubicacion) || alertText,
            lat: safeLat,
            lng: safeLng,
            timestamp: alertNowMs,
            createdAt: new Date(alertNowMs).toISOString(),
            createdAtAR: _formatArgentinaIso(alertNowMs),
            timeZone: 'America/Argentina/Buenos_Aires',
            expiresAt: alertNowMs + (vigenciaMinutos * 60 * 1000),
            authorName: authorName,
            status: 'active',
            voiceMode: finalVoiceMode,
            audioUrl: (finalVoiceMode === 'real') ? audioUrl : null,
            originalText: alertText,
            description: (aiClassification && aiClassification.descripcion) ? aiClassification.descripcion : ((finalVoiceMode === 'real') ? `Audio de ${authorName}` : alertText),
            censorApplied: detectedBadWordsInAudio,
            vigenciaMinutos: vigenciaMinutos,
            geocodeProvider: geocodeProvider,
            isLifting: Boolean(aiClassification && aiClassification.esLevantado)
        };

        // Sanitización estricta previa a Firebase
        Object.keys(alertData).forEach(k => {
            if (alertData[k] === undefined) delete alertData[k];
        });

        // Guardar en fleets/${fleetId}/traffic_alerts/ y en global_traffic_alerts/
        await db.ref(`fleets/${finalFleetId}/traffic_alerts/${alertId}`).set(alertData);
        await db.ref(`global_traffic_alerts/${alertId}`).set(alertData);

        // Disparar Push FCM en paralelo (incluye teléfonos en segundo plano)
        try {
            if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.sendPushToAdmins === 'function') {
                WhatsappBot.sendPushToAdmins(
                    `🚨 ${defaultTypeLabel}`,
                    `${alertData.location}${authorName ? ' — Reportado por ' + authorName : ''}`,
                    {
                        alertId: String(alertId),
                        type: String(assignedType),
                        lat: String(safeLat),
                        lng: String(safeLng),
                        location: String(alertData.location || '')
                    }
                );
            }
        } catch (_) {}

        console.log(`✅ [DYNAMIC-ALERT] Alerta publicada correctamente: ${alertId} (tipo: ${assignedType}, vigencia: ${vigenciaMinutos}m, lat: ${finalLat}, lng: ${finalLng})`);
        
        // Registrar en cache para evitar duplicados
        _recentDynamicSubmissions.set(submissionKey, {
            timestamp: nowMs,
            alertId,
            fleetId: finalFleetId,
            location: alertData.location,
            type: assignedType
        });

        res.json({
            ok: true,
            alertId,
            fleetId: finalFleetId,
            transcription: alertText,
            location: alertData.location,
            type: assignedType,
            vigenciaMinutos: vigenciaMinutos,
            voiceMode: finalVoiceMode,
            audioUrl: alertData.audioUrl,
            censorApplied: detectedBadWordsInAudio
        });

    } catch (e) {
        console.error('❌ [DYNAMIC-ALERT] Error en endpoint:', e);
        res.status(500).json({ error: e.message });
    }
});

// ============================================
// Endpoint del Agente Centinela IA (Gemini 2.5 Flash)
// Procesa reportes de choferes o webhooks y despacha en tiempo real
// ============================================
app.post('/api/alerts/sentinel', async (req, res) => {
    try {
        const { text, audio, audioMimeType, groupName, authorName, fleetId } = req.body;
        const db = typeof WhatsappBot.getDb === 'function' ? WhatsappBot.getDb() : null;

        if (!text && !audio) {
            return res.status(400).json({ error: 'Se requiere texto o audio para procesar' });
        }

        let classification = null;
        let audioUrl = null;

        if (audio) {
            const audioBuffer = Buffer.from(audio, 'base64');
            classification = await geminiAgent.transcribeAndClassifyAudio(audioBuffer, audioMimeType || 'audio/ogg', { groupName });
            if (classification && classification.esAlerta) {
                try {
                    const ext = (audioMimeType && audioMimeType.includes('mp3')) ? 'mp3' : 'ogg';
                    const audioFileName = `sentinel_${Date.now()}_${Math.random().toString(36).substring(2, 6)}.${ext}`;
                    const audioPath = path.join(audioDir, audioFileName);
                    fs.writeFileSync(audioPath, audioBuffer);
                    audioUrl = `/audio/${audioFileName}`;
                } catch(e) {}
            }
        } else {
            classification = await geminiAgent.classifyTrafficReport(text, { groupName });
        }

        if (!classification) {
            return res.status(500).json({ error: 'No se pudo clasificar el reporte con el Agente Centinela' });
        }

        let dispatchResult = { dispatched: false };
        if (classification.esAlerta && db && req.body.autoDispatch !== false) {
            const resolvedFleetId = fleetId || (typeof WhatsappBot.getFleetId === 'function' ? await WhatsappBot.getFleetId() : 'default_fleet');
            dispatchResult = await geminiAgent.dispatchAlert(classification, {
                authorName: authorName || groupName || 'Chofer',
                groupName: groupName || 'App Conductor',
                fleetId: resolvedFleetId,
                originalText: text || classification.transcripcion || '',
                audioUrl: audioUrl,
                source: 'sentinel_api'
            }, db);
        }

        res.json({
            ok: true,
            classification,
            dispatched: dispatchResult.dispatched,
            alertId: dispatchResult.alertId || null,
            alertData: dispatchResult.alertData || null
        });
    } catch (err) {
        console.error('❌ [SENTINEL-API] Error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ============================================
// Endpoint Unificado de Geocodificación (Web y Android)
// ============================================
async function handleGeocodeRequest(req, res) {
    try {
        const address = String(req.body?.address || req.body?.q || req.query?.address || req.query?.q || '').trim();
        const rawCity = String(req.body?.city || req.query?.city || '').trim();
        if (!address) {
            return res.status(400).json({ ok: false, error: 'Se requiere el parámetro address o q' });
        }
        const city = rawCity || rosarioGeoAtlas.detectCityFromText(address, 'Rosario');
        const geo = await rosarioGeoAtlas.geocodeRosarioLocation(address, city);
        return res.json({ ok: true, ...geo });
    } catch (err) {
        console.error('❌ [GEOCODE-API] Error:', err);
        return res.status(500).json({ ok: false, error: err.message });
    }
}
app.get('/api/geocode', handleGeocodeRequest);
app.post('/api/geocode', handleGeocodeRequest);

// ============================================
// Endpoints de Notificaciones y Webhooks
// ============================================

// Notificación a administradores
app.post('/api/notify/admin', async (req, res) => {
    try {
        const { title, body, fleetId } = req.body;
        console.log(`📢 [NOTIFY-ADMIN] ${title}: ${body} (Fleet: ${fleetId || 'Global'})`);
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.sendPushToAdmins === 'function') {
            WhatsappBot.sendPushToAdmins(title || 'Notificación de Administración', body || '');
        }
        res.json({ ok: true });
    } catch (e) {
        console.error('❌ Error en /api/notify/admin:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Notificación de Mantenimiento Preventivo
app.post('/api/notify/maintenance', async (req, res) => {
    try {
        const { vehicleId, plate, motive, mileage, fleetId } = req.body;
        console.log(`🔧 [NOTIFY-MAINTENANCE] Vehículo ${plate || vehicleId} requiere mantenimiento: ${motive} (${mileage || 0} km)`);
        const db = WhatsappBot.getDb();
        if (db && fleetId) {
            await db.ref(`fleets/${fleetId}/notifications`).push({
                type: 'maintenance_alert',
                vehicleId,
                plate,
                motive,
                mileage,
                timestamp: Date.now()
            });
        }
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.sendPushToAdmins === 'function') {
            WhatsappBot.sendPushToAdmins('⚠️ Alerta de Mantenimiento', `El vehículo ${plate || 'unidad'} requiere revisión: ${motive}`);
        }
        res.json({ ok: true });
    } catch (e) {
        console.error('❌ Error en /api/notify/maintenance:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Envío Saliente de Mensaje de WhatsApp
app.post('/api/whatsapp/send', async (req, res) => {
    try {
        const { to, message, fleetId } = req.body;
        if (!to || !message) {
            return res.status(400).json({ ok: false, error: 'to y message son requeridos' });
        }
        console.log(`📱 [WHATSAPP-SEND] Enviando a ${to}: "${message.substring(0, 50)}..."`);
        if (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.sendMessage === 'function') {
            await WhatsappBot.sendMessage(to, message);
            return res.json({ ok: true, status: 'sent' });
        }
        res.json({ ok: true, status: 'queued', warning: 'Bot no conectado actualmente' });
    } catch (e) {
        console.error('❌ Error en /api/whatsapp/send:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Webhook para Rastreadores GPS Externos
app.post('/api/gps/webhook', async (req, res) => {
    try {
        const { deviceId, lat, lng, speed, heading, timestamp, fleetId } = req.body;
        if (!deviceId || lat === undefined || lng === undefined) {
            return res.status(400).json({ ok: false, error: 'deviceId, lat y lng son requeridos' });
        }
        console.log(`📡 [GPS-WEBHOOK] Dispositivo ${deviceId}: ${lat}, ${lng}`);
        const db = WhatsappBot.getDb();
        if (db) {
            const eventTime = timestamp ? new Date(timestamp).getTime() : Date.now();
            await db.ref(`gps_tracker/${deviceId}/last_position`).set({
                lat: parseFloat(lat),
                lng: parseFloat(lng),
                speed: speed ? parseFloat(speed) : 0,
                heading: heading ? parseFloat(heading) : 0,
                timestamp: eventTime,
                updated_at: new Date(eventTime).toISOString()
            });
        }
        res.json({ ok: true });
    } catch (e) {
        console.error('❌ Error en /api/gps/webhook:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// ============================================
// MÓDULO DE FACTURACIÓN ELECTRÓNICA ARCA (PUNTO REMIS — FACTURA C)
// ============================================

// 1. Consulta rápida de CUIT en padrón de clientes frecuentes de la flota
app.get('/api/arca/cuit-lookup/:cuit', async (req, res) => {
    try {
        const cleanCuit = String(req.params.cuit || '').replace(/[^0-9]/g, '');
        const fleetId = req.query.fleetId || '-OnPd8HaV1VZWBnYQQX7';
        if (cleanCuit.length !== 11) {
            return res.status(400).json({ ok: false, error: 'El CUIT debe tener 11 dígitos' });
        }
        const db = WhatsappBot.getDb();
        if (db) {
            const snap = await db.ref(`fleets/${fleetId}/arca_clients/${cleanCuit}`).once('value');
            const saved = snap.val();
            if (saved && saved.razonSocial) {
                return res.json({ ok: true, found: true, client: saved });
            }
        }
        res.json({ ok: true, found: false });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// 2. Emitir Factura C (WSFEv1 / Homologación ARCA) + Registrar en Balances del Administrador
app.post('/api/arca/emit', async (req, res) => {
    try {
        const body = req.body || {};
        const fleetId = body.fleetId || '-OnPd8HaV1VZWBnYQQX7';
        const cleanCuit = String(body.receptorCuit || '').replace(/[^0-9]/g, '');
        if (cleanCuit.length !== 11) {
            return res.status(400).json({ ok: false, error: 'El CUIT de la empresa receptora debe tener exactamente 11 dígitos.' });
        }
        const importeTotal = parseFloat(body.importeTotal || 0);
        if (isNaN(importeTotal) || importeTotal <= 0) {
            return res.status(400).json({ ok: false, error: 'El importe total debe ser mayor a $0.' });
        }
        const recorridoRaw = String(body.recorrido || '').trim();
        if (!recorridoRaw) {
            return res.status(400).json({ ok: false, error: 'Debe ingresar el recorrido del servicio de traslado.' });
        }

        const db = WhatsappBot.getDb();
        const authResult = await ArcaInvoicing.authorizeInvoiceWSFEv1(db, fleetId, {
            ptoVta: body.ptoVta || 1,
            receptorCuit: cleanCuit,
            receptorCondicionIvaId: Number(body.receptorCondicionIvaId || 1),
            importeTotal,
            fechaEmision: body.fechaEmision
        });

        const recorridoFormatted = recorridoRaw.toLowerCase().startsWith('servicio de traslado')
            ? recorridoRaw
            : `Servicio de traslado: ${recorridoRaw}`;

        const driverName = String(body.driverName || 'Chofer').trim();
        const driverDni = String(body.driverDni || '-').trim();
        const vehicleModel = String(body.vehicleModel || 'Vehículo Asignado').trim();
        const vehiclePlate = String(body.vehiclePlate || '-').trim();
        const receptorRazonSocial = String(body.receptorRazonSocial || 'EMPRESA CLIENTE').trim();
        const receptorCondicionIvaId = Number(body.receptorCondicionIvaId || 1);
        const receptorCondicionIva = ArcaInvoicing.CONDICIONES_IVA_RECEPTOR[receptorCondicionIvaId] || 'IVA Responsable Inscripto';

        const descripcionImpresa = `${recorridoFormatted} | Chofer: ${driverName} (DNI: ${driverDni}) | Vehículo: ${vehicleModel} - Patente: ${vehiclePlate}`;

        const invoiceRecord = {
            fantasyName: ArcaInvoicing.ARCA_ISSUER.fantasyName,
            issuerName: ArcaInvoicing.ARCA_ISSUER.razonSocial,
            issuerCuit: ArcaInvoicing.ARCA_ISSUER.cuit,
            issuerCuitFormatted: ArcaInvoicing.ARCA_ISSUER.cuitFormatted,
            issuerCondicionIva: ArcaInvoicing.ARCA_ISSUER.condicionIva,
            cbteTipo: 11,
            cbteLetra: 'C',
            ptoVta: authResult.ptoVta,
            cbteNro: authResult.cbteNro,
            invoiceNumber: authResult.invoiceNumber,
            fechaEmision: authResult.fechaEmision,
            cae: authResult.cae,
            caeVto: authResult.caeVto,
            arcaMode: authResult.mode,
            receptorCuit: cleanCuit,
            receptorCuitFormatted: ArcaInvoicing.formatCuit(cleanCuit),
            receptorRazonSocial,
            receptorCondicionIvaId,
            receptorCondicionIva,
            receptorDomicilio: String(body.receptorDomicilio || '').trim(),
            condicionVenta: String(body.condicionVenta || 'Contado / Transferencia').trim(),
            recorrido: recorridoFormatted,
            descripcionImpresa,
            driverId: body.driverId || null,
            driverName,
            driverDni,
            vehicleId: body.vehicleId || null,
            vehicleModel,
            vehiclePlate,
            importeTotal,
            clientWhatsapp: String(body.clientWhatsapp || '').trim(),
            clientEmail: String(body.clientEmail || '').trim(),
            createdBy: body.createdBy || driverName,
            createdByRole: body.createdByRole || 'driver',
            createdAt: new Date().toISOString(),
            timestamp: Date.now()
        };

        const qrInfo = ArcaInvoicing.buildArcaOfficialQr(invoiceRecord);
        invoiceRecord.qrUrl = qrInfo.qrUrl;
        invoiceRecord.qrBase64 = qrInfo.qrBase64;

        let invoiceId = 'inv_' + Date.now();
        if (db) {
            const invRef = db.ref(`fleets/${fleetId}/invoices`).push();
            invoiceId = invRef.key;
            invoiceRecord.id = invoiceId;
            invoiceRecord.pdfUrl = `/api/arca/invoice-pdf/${fleetId}/${invoiceId}`;
            await invRef.set(invoiceRecord);

            // Guardar cliente frecuente para autocompletar en próximas facturas
            await db.ref(`fleets/${fleetId}/arca_clients/${cleanCuit}`).set({
                cuit: cleanCuit,
                razonSocial: receptorRazonSocial,
                condicionIvaId: receptorCondicionIvaId,
                condicionIva: receptorCondicionIva,
                domicilio: invoiceRecord.receptorDomicilio || '',
                whatsapp: invoiceRecord.clientWhatsapp || '',
                email: invoiceRecord.clientEmail || '',
                updatedAt: Date.now()
            }).catch(() => {});

            // Registrar copia automática en el Panel de Balances del Administrador
            const movRef = db.ref(`fleets/${fleetId}/movements`).push();
            const movementData = {
                id: movRef.key,
                type: 'Ingreso',
                amount: importeTotal,
                concept: `🧾 Factura C ${invoiceRecord.invoiceNumber} — ${recorridoFormatted}`,
                party: `${receptorRazonSocial} (CUIT ${invoiceRecord.receptorCuitFormatted}) • Chofer: ${driverName} (${vehiclePlate})`,
                date: invoiceRecord.createdAt,
                source: 'arca_factura_c',
                createdBy: invoiceRecord.createdBy,
                invoiceId: invoiceId,
                invoiceNumber: invoiceRecord.invoiceNumber,
                cae: invoiceRecord.cae,
                receiptUrl: `/api/arca/invoice-pdf/${fleetId}/${invoiceId}`,
                createdAt: invoiceRecord.createdAt
            };
            await movRef.set(movementData);

            // Sincronizar con Google Sheets si está configurada
            if (typeof WhatsappBot.syncMovementToSheet === 'function') {
                WhatsappBot.syncMovementToSheet(fleetId, movementData).catch(() => {});
            }
        } else {
            invoiceRecord.id = invoiceId;
            invoiceRecord.pdfUrl = `/api/arca/invoice-pdf/${fleetId}/${invoiceId}`;
        }

        const pdfBuffer = ArcaInvoicing.generateFacturaCPdfBuffer(invoiceRecord);

        res.json({
            ok: true,
            invoice: invoiceRecord,
            pdfBase64: pdfBuffer.toString('base64'),
            fileName: `Factura_C_Punto_Remis_${invoiceRecord.invoiceNumber}.pdf`
        });
    } catch (e) {
        console.error('❌ [ARCA-EMIT] Error emitiendo Factura C:', e);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// 3. Descargar / Visualizar PDF oficial de una Factura C
app.get('/api/arca/invoice-pdf/:fleetId/:invoiceId', async (req, res) => {
    try {
        const { fleetId, invoiceId } = req.params;
        const db = WhatsappBot.getDb();
        if (!db) {
            return res.status(503).send('Base de datos no disponible');
        }
        const snap = await db.ref(`fleets/${fleetId}/invoices/${invoiceId}`).once('value');
        const inv = snap.val();
        if (!inv) {
            return res.status(404).send('Factura no encontrada');
        }
        const pdfBuffer = ArcaInvoicing.generateFacturaCPdfBuffer(inv);
        const fileName = `Factura_C_Punto_Remis_${inv.invoiceNumber || invoiceId}.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
        res.send(pdfBuffer);
    } catch (e) {
        console.error('❌ [ARCA-PDF] Error generando PDF:', e.message);
        res.status(500).send('Error generando PDF: ' + e.message);
    }
});

// 4. Enviar PDF de Factura C directamente por WhatsApp (vía Bot y/o link directo)
app.post('/api/arca/send-whatsapp', async (req, res) => {
    try {
        const { fleetId = '-OnPd8HaV1VZWBnYQQX7', invoiceId, phone, invoiceData } = req.body || {};
        const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');
        if (!cleanPhone) {
            return res.status(400).json({ ok: false, error: 'Ingrese un número de WhatsApp válido.' });
        }

        const db = WhatsappBot.getDb();
        let inv = invoiceData || null;
        if (!inv && db && invoiceId) {
            const snap = await db.ref(`fleets/${fleetId}/invoices/${invoiceId}`).once('value');
            inv = snap.val();
        }
        if (!inv) {
            return res.status(404).json({ ok: false, error: 'No se encontraron los datos de la factura.' });
        }

        const pdfBuffer = ArcaInvoicing.generateFacturaCPdfBuffer(inv);
        const fileName = `Factura_C_Punto_Remis_${inv.invoiceNumber || '00001'}.pdf`;
        const caption = `🧾 *PUNTO REMIS — FACTURA C N° ${inv.invoiceNumber}*\n` +
            `👤 *Emisor:* JOSE ALBERTO CASTRO (CUIT 20-22209365-2)\n` +
            `🏢 *Receptor:* ${inv.receptorRazonSocial} (CUIT ${inv.receptorCuitFormatted || inv.receptorCuit})\n` +
            `🛣️ *Detalle:* ${inv.recorrido}\n` +
            `🚘 *Chofer:* ${inv.driverName} (DNI ${inv.driverDni}) | *Vehículo:* ${inv.vehicleModel} (${inv.vehiclePlate})\n` +
            `💰 *Importe Total:* $${ArcaInvoicing.formatCurrencyARS(inv.importeTotal)} ARS\n` +
            `🔐 *CAE:* ${inv.cae} (Vto: ${ArcaInvoicing.formatDateAR(inv.caeVto)})`;

        let botResult = { success: false };
        if (typeof WhatsappBot.sendDocumentMessage === 'function') {
            botResult = await WhatsappBot.sendDocumentMessage(cleanPhone, pdfBuffer, fileName, caption, 'application/pdf');
        }

        if (db && invoiceId) {
            await db.ref(`fleets/${fleetId}/invoices/${invoiceId}`).update({
                clientWhatsapp: cleanPhone,
                whatsappSentAt: new Date().toISOString(),
                whatsappSentByBot: Boolean(botResult && botResult.success)
            }).catch(() => {});
        }

        res.json({
            ok: true,
            sentByBot: Boolean(botResult && botResult.success),
            botMessageId: botResult?.messageId || null,
            reason: botResult?.reason || botResult?.error || null
        });
    } catch (e) {
        console.error('❌ [ARCA-WA] Error enviando factura por WhatsApp:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// 5. Registrar envío por Email
app.post('/api/arca/send-email', async (req, res) => {
    try {
        const { fleetId = '-OnPd8HaV1VZWBnYQQX7', invoiceId, email } = req.body || {};
        if (!email || !String(email).includes('@')) {
            return res.status(400).json({ ok: false, error: 'Ingrese un correo electrónico válido.' });
        }
        const db = WhatsappBot.getDb();
        if (db && invoiceId) {
            await db.ref(`fleets/${fleetId}/invoices/${invoiceId}`).update({
                clientEmail: String(email).trim(),
                emailSentAt: new Date().toISOString()
            }).catch(() => {});
        }
        res.json({ ok: true, email: String(email).trim() });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// ============================================
// Módulo Privado Exclusivo Administrador:
// Control Preventivo de Alcoholemia
// Almacenamiento aislado en admin_alcoholemia_records/{fleetId}/{recordId}
// ============================================
const ALCOHOLEMIA_KNOWN_OWNER_IDS = new Set([
    '-On0KIi70SzV5wWql98t',
    '-OnPdA3C3oquFdRo848P',
    '-On2AZpey9Ol-UUZprKJ',
    '-OnPdAAqEynBhS_tCDoI'
]);

async function _verifyAdminAlcoholemiaAccess(db, fleetId, adminUserId) {
    const uid = String(adminUserId || '').trim();
    if (!uid) return { allowed: false, reason: 'Identidad de administrador requerida.' };
    if (ALCOHOLEMIA_KNOWN_OWNER_IDS.has(uid)) return { allowed: true };
    if (!db) return { allowed: false, reason: 'Base de datos no disponible.' };

    const checkUserIsAdmin = (u) => {
        if (!u || typeof u !== 'object') return false;
        const r = String(u.role || '').toLowerCase();
        const rolesArr = Array.isArray(u.roles) ? u.roles.map(x => String(x).toLowerCase()) : [];
        if (r === 'owner' || r === 'titular' || r === 'admin') return true;
        if (u.isAdmin === true || u.isAdmin === 'true') return true;
        if (rolesArr.includes('admin') || rolesArr.includes('owner') || rolesArr.includes('titular')) return true;
        return false;
    };

    try {
        const gSnap = await db.ref(`globalUsers/${uid}`).once('value');
        const gUser = gSnap.val();
        if (checkUserIsAdmin(gUser)) {
            if (!gUser.fleetId || !fleetId || String(gUser.fleetId) === String(fleetId)) {
                return { allowed: true };
            }
        }
        const fId = fleetId || '-OnPd8HaV1VZWBnYQQX7';
        const fUsersSnap = await db.ref(`fleets/${fId}/users`).once('value');
        const fUsers = fUsersSnap.val() || {};
        for (const [k, u] of Object.entries(fUsers)) {
            if (!u) continue;
            if (String(k) === uid || String(u.id || '') === uid || String(u.globalId || '') === uid) {
                if (checkUserIsAdmin(u)) return { allowed: true };
            }
        }
    } catch (e) {
        console.warn('⚠️ [ALCOHOLEMIA] Error verificando permisos admin:', e.message);
    }
    return { allowed: false, reason: 'Acceso denegado: módulo exclusivo para rol Administrador.' };
}

app.post('/api/admin/alcoholemia/save', async (req, res) => {
    try {
        const body = req.body || {};
        const fleetId = String(body.fleetId || '-OnPd8HaV1VZWBnYQQX7').trim();
        const adminUserId = String(body.adminUserId || '').trim();
        const db = WhatsappBot.getDb();

        const authCheck = await _verifyAdminAlcoholemiaAccess(db, fleetId, adminUserId);
        if (!authCheck.allowed) {
            return res.status(403).json({ ok: false, error: authCheck.reason });
        }
        if (!db) {
            return res.status(503).json({ ok: false, error: 'Base de datos no disponible' });
        }

        const driverName = String(body.driverName || '').trim();
        const driverDni = String(body.driverDni || '').trim();
        const fleetHolder = String(body.fleetHolder || '').trim();
        const vehiclePlate = String(body.vehiclePlate || '').trim().toUpperCase();
        const equipmentModel = String(body.equipmentModel || '').trim();
        const equipmentCalibrationDate = String(body.equipmentCalibrationDate || '').trim();
        const consentAccepted = body.consentAccepted === true;
        const signatureConfirmed = body.signatureConfirmed === true;

        if (!driverName || !driverDni || !fleetHolder || !vehiclePlate || !equipmentModel) {
            return res.status(400).json({ ok: false, error: 'Faltan campos obligatorios del formulario.' });
        }
        if (!consentAccepted) {
            return res.status(400).json({ ok: false, error: 'Debe aceptarse el consentimiento informado voluntario.' });
        }
        if (!signatureConfirmed || (!body.signatureDataUrl && !Array.isArray(body.signatureStrokes))) {
            return res.status(400).json({ ok: false, error: 'Debe confirmarse la firma electrónica en pantalla.' });
        }
        if (body.result1 === undefined || body.result1 === null || body.result1 === '') {
            return res.status(400).json({ ok: false, error: 'Debe cargarse el resultado de la 1ra medición (g/L).' });
        }

        const nowMs = Date.now();
        const recordId = String(body.id || `ALC-${new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`);
        const r1 = parseFloat(body.result1);
        const hasR2 = body.result2 !== undefined && body.result2 !== null && body.result2 !== '';
        const r2 = hasR2 ? parseFloat(body.result2) : null;
        const finalVal = (r2 !== null && !isNaN(r2)) ? r2 : (!isNaN(r1) ? r1 : 0);

        const record = {
            id: recordId,
            fleetId,
            adminUserId,
            adminName: String(body.adminName || 'Administrador').trim(),
            driverName,
            driverDni,
            fleetHolder,
            vehiclePlate,
            equipmentModel,
            equipmentCalibrationDate,
            consentAccepted: true,
            consentText: String(body.consentText || ''),
            signatureConfirmed: true,
            signatureDataUrl: typeof body.signatureDataUrl === 'string' ? body.signatureDataUrl : null,
            signatureStrokes: Array.isArray(body.signatureStrokes) ? body.signatureStrokes : [],
            signedAtIso: String(body.signedAtIso || new Date(nowMs).toISOString()),
            signedAtLocal: String(body.signedAtLocal || new Date(nowMs).toLocaleString('es-AR')),
            gps: (body.gps && typeof body.gps === 'object') ? {
                lat: body.gps.lat ?? null,
                lng: body.gps.lng ?? null,
                accuracy: body.gps.accuracy ?? null,
                status: body.gps.status || 'unavailable'
            } : { lat: null, lng: null, accuracy: null, status: 'unavailable' },
            result1: isNaN(r1) ? 0 : Number(r1.toFixed(2)),
            result2: (r2 !== null && !isNaN(r2)) ? Number(r2.toFixed(2)) : null,
            finalResult: Number(finalVal.toFixed(2)),
            timer15Used: Boolean(body.timer15Used),
            notes: String(body.notes || '').trim(),
            devicePhotoDataUrl: typeof body.devicePhotoDataUrl === 'string' ? body.devicePhotoDataUrl : null,
            createdAtMs: Number(body.createdAtMs || nowMs),
            updatedAtIso: new Date(nowMs).toISOString()
        };

        await db.ref(`admin_alcoholemia_records/${fleetId}/${recordId}`).set(record);
        console.log(`🧪 [ALCOHOLEMIA] Registro privado guardado: ${recordId} | Chofer: ${driverName} | Patente: ${vehiclePlate}`);
        res.json({ ok: true, record });
    } catch (e) {
        console.error('❌ [ALCOHOLEMIA] Error guardando registro:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.get('/api/admin/alcoholemia/list', async (req, res) => {
    try {
        const fleetId = String(req.query.fleetId || '-OnPd8HaV1VZWBnYQQX7').trim();
        const adminUserId = String(req.query.adminUserId || '').trim();
        const db = WhatsappBot.getDb();

        const authCheck = await _verifyAdminAlcoholemiaAccess(db, fleetId, adminUserId);
        if (!authCheck.allowed) {
            return res.status(403).json({ ok: false, error: authCheck.reason });
        }
        if (!db) {
            return res.status(503).json({ ok: false, error: 'Base de datos no disponible' });
        }

        const snap = await db.ref(`admin_alcoholemia_records/${fleetId}`).once('value');
        const val = snap.val() || {};
        const records = Object.values(val)
            .filter(Boolean)
            .sort((a, b) => (Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)));

        res.json({ ok: true, records });
    } catch (e) {
        console.error('❌ [ALCOHOLEMIA] Error listando registros:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.get('/api/admin/alcoholemia/record/:fleetId/:recordId', async (req, res) => {
    try {
        const { fleetId, recordId } = req.params;
        const adminUserId = String(req.query.adminUserId || '').trim();
        const db = WhatsappBot.getDb();

        const authCheck = await _verifyAdminAlcoholemiaAccess(db, fleetId, adminUserId);
        if (!authCheck.allowed) {
            return res.status(403).json({ ok: false, error: authCheck.reason });
        }
        if (!db) {
            return res.status(503).json({ ok: false, error: 'Base de datos no disponible' });
        }

        const snap = await db.ref(`admin_alcoholemia_records/${fleetId}/${recordId}`).once('value');
        const rec = snap.val();
        if (!rec) {
            return res.status(404).json({ ok: false, error: 'Registro no encontrado.' });
        }
        res.json({ ok: true, record: rec });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.delete('/api/admin/alcoholemia/:fleetId/:recordId', async (req, res) => {
    try {
        const { fleetId, recordId } = req.params;
        const adminUserId = String(req.query.adminUserId || (req.body && req.body.adminUserId) || '').trim();
        const db = WhatsappBot.getDb();

        const authCheck = await _verifyAdminAlcoholemiaAccess(db, fleetId, adminUserId);
        if (!authCheck.allowed) {
            return res.status(403).json({ ok: false, error: authCheck.reason });
        }
        if (!db) {
            return res.status(503).json({ ok: false, error: 'Base de datos no disponible' });
        }

        await db.ref(`admin_alcoholemia_records/${fleetId}/${recordId}`).remove();
        res.json({ ok: true, deletedId: recordId });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// ============================================
// Validación Estricta de Turnos (Kilometraje, Vehículo y Dinero)
// Respaldo del servidor para Web y Android
// ============================================
const MAX_SHIFT_KM = 400;
const MIN_SHIFT_EARNINGS = 1000;
const MI_TO_KM = 1.60934;

function _isFleetSpanishMetric(fleetSettings, reqLang) {
    const langRaw = String(reqLang || fleetSettings?.language || '').trim().toLowerCase();
    if (langRaw.startsWith('en')) return false;
    const country = String(fleetSettings?.location?.country || '').trim().toLowerCase();
    if (/^(united states|usa|u\.s\.a\.?|united kingdom|uk)$/.test(country)) {
        return false;
    }
    return true;
}

function analyzeMilesConvertedOdometer(value, referenceKm = 0) {
    const num = Number(value);
    if (isNaN(num) || num <= 0) {
        return { valid: false, rawValue: value, hasDecimals: false, isMilesConverted: false, unconvertedInt: 0, normalizedKm: 0 };
    }
    const rounded = Math.round(num);
    const hasDecimals = Math.abs(num - rounded) > 0.0001;
    const unconverted = num / MI_TO_KM;
    const unconvertedInt = Math.round(unconverted);
    const exactMilesProduct = hasDecimals && unconvertedInt >= 100 && Math.abs(unconvertedInt * MI_TO_KM - num) <= 0.015;
    const ref = Number(referenceKm) || 0;
    const ratioJumpMatchesRef = ref > 0
        && Math.abs(num - ref) > MAX_SHIFT_KM
        && unconvertedInt >= (ref - 50)
        && unconvertedInt <= (ref + MAX_SHIFT_KM + 200);
    const isMilesConverted = Boolean(exactMilesProduct || ratioJumpMatchesRef);
    return {
        valid: true,
        rawValue: num,
        hasDecimals,
        isMilesConverted,
        unconvertedInt,
        normalizedKm: isMilesConverted ? unconvertedInt : rounded
    };
}

function _getShiftChronoMs(shift) {
    if (!shift || typeof shift !== 'object') return 0;
    const endMs = shift.endTime ? Date.parse(shift.endTime) : NaN;
    if (!isNaN(endMs) && endMs > 0) return endMs;
    const startMs = shift.startTime ? Date.parse(shift.startTime) : NaN;
    if (!isNaN(startMs) && startMs > 0) return startMs;
    const updMs = (shift.updatedAt || shift.createdAt) ? Date.parse(shift.updatedAt || shift.createdAt) : NaN;
    return (!isNaN(updMs) && updMs > 0) ? updMs : 0;
}

function _getLatestCompletedShiftForVehicle(vehicleId, shiftsList, isSpanishMetric = true) {
    const vid = vehicleId ? String(vehicleId) : '';
    if (!vid || !Array.isArray(shiftsList)) return null;
    const closed = [];
    for (const s of shiftsList) {
        if (!s || String(s.vehicleId) !== vid) continue;
        const isClosed = s.status === 'completed' || s.shiftState === 'FINALIZADO_TURNO';
        const endOdo = Number(s.endOdometer);
        if (!isClosed || isNaN(endOdo) || endOdo <= 0) continue;
        const normalizedOdo = isSpanishMetric ? Math.round(endOdo) : endOdo;
        closed.push({
            shift: s,
            chronoMs: _getShiftChronoMs(s),
            startMs: s.startTime ? (Date.parse(s.startTime) || 0) : 0,
            updMs: (s.updatedAt || s.createdAt) ? (Date.parse(s.updatedAt || s.createdAt) || 0) : 0,
            odometer: normalizedOdo
        });
    }
    if (closed.length === 0) return null;
    closed.sort((a, b) => {
        if (b.chronoMs !== a.chronoMs) return b.chronoMs - a.chronoMs;
        if (b.startMs !== a.startMs) return b.startMs - a.startMs;
        return b.updMs - a.updMs;
    });
    const best = closed[0];
    return {
        odometer: best.odometer,
        shiftId: best.shift.id || null,
        endTime: best.shift.endTime || best.shift.startTime || null
    };
}

function validateShiftBusinessRules({ mode, startOdometer, endOdometer, lastVehicleOdometer, earnings, earningsNote, isAdmin, isSpanishMetric = true }) {
    const formatKmAR = (n) => Math.round(Number(n) || 0).toLocaleString('es-AR');

    if (mode === 'start') {
        const startKm = Number(startOdometer);
        const lastKm = Number(lastVehicleOdometer) || 0;
        if (isNaN(startKm) || startKm <= 0) {
            return { ok: false, field: 'startOdometer', error: 'Revisar datos de kilometraje: ingresá el odómetro inicial válido del vehículo.' };
        }
        if (isSpanishMetric) {
            const odoAnalysis = analyzeMilesConvertedOdometer(startKm, lastKm);
            if (odoAnalysis.isMilesConverted) {
                return {
                    ok: false,
                    field: 'startOdometer',
                    code: 'MILES_DETECTED',
                    expectedKm: odoAnalysis.unconvertedInt,
                    error: `Revisar unidad de odómetro: el valor ingresado (${startKm}) parece estar convertido desde Millas (MI). Tu flota opera en Kilómetros (KM) — valor esperado aprox. ${formatKmAR(odoAnalysis.unconvertedInt)} km. Cambiá la unidad a KM en Configuración o reiniciá la app.`
                };
            }
            if (!isAdmin && odoAnalysis.hasDecimals) {
                return {
                    ok: false,
                    field: 'startOdometer',
                    code: 'DECIMAL_KM_NOT_ALLOWED',
                    error: 'Revisar datos de kilometraje: el odómetro en KM debe ingresarse como número entero sin decimales.'
                };
            }
        }
        if (!isAdmin && lastKm > 0 && (startKm < lastKm || (startKm - lastKm) > MAX_SHIFT_KM)) {
            return {
                ok: false,
                field: 'startOdometer',
                error: `Revisar datos de kilometraje: el valor ingresado no coincide con el último registro de este vehículo (Último: ${formatKmAR(lastKm)} km). Verificá que hayas seleccionado el auto correcto y revisá el tablero.`
            };
        }
        return { ok: true, lastVehicleOdometer: lastKm };
    }

    if (mode === 'end') {
        const startKm = Number(startOdometer);
        const endKm = Number(endOdometer);
        const kmRecorridos = endKm - startKm;
        const cleanEarnings = Number(earnings);

        if (isSpanishMetric && !isNaN(endKm) && endKm > 0) {
            const endAnalysis = analyzeMilesConvertedOdometer(endKm, startKm);
            if (endAnalysis.isMilesConverted) {
                return {
                    ok: false,
                    field: 'endOdometer',
                    code: 'MILES_DETECTED',
                    expectedKm: endAnalysis.unconvertedInt,
                    error: `Revisar unidad de odómetro: el valor ingresado (${endKm}) parece estar convertido desde Millas (MI). Tu flota opera en Kilómetros (KM) — valor esperado aprox. ${formatKmAR(endAnalysis.unconvertedInt)} km. Cambiá la unidad a KM en Configuración o reiniciá la app.`
                };
            }
            if (!isAdmin && endAnalysis.hasDecimals) {
                return {
                    ok: false,
                    field: 'endOdometer',
                    code: 'DECIMAL_KM_NOT_ALLOWED',
                    error: 'Revisar datos de kilometraje: el odómetro en KM debe ingresarse como número entero sin decimales.'
                };
            }
        }
        if (isNaN(endKm) || endKm <= startKm) {
            return {
                ok: false,
                field: 'endOdometer',
                error: `Revisar datos de kilometraje: el odómetro final debe ser mayor al odómetro inicial (${formatKmAR(startKm)} km) y no superar el límite permitido de ${MAX_SHIFT_KM} km por turno.`
            };
        }
        if (!isAdmin && kmRecorridos > MAX_SHIFT_KM) {
            return {
                ok: false,
                field: 'endOdometer',
                error: 'Revisar datos de kilometraje: la diferencia entre el odómetro inicial y final supera el límite permitido de 400 km por turno.'
            };
        }
        const hasEarningsTextNote = typeof earningsNote === 'string' && /[a-zA-ZáéíóúÁÉÍÓÚñÑ]{2,}/.test(earningsNote);
        if (!isAdmin && !hasEarningsTextNote && (isNaN(cleanEarnings) || cleanEarnings < MIN_SHIFT_EARNINGS)) {
            return {
                ok: false,
                field: 'earnings',
                error: 'Revisar datos de dinero: el monto ingresado no puede ser menor a $1.000. Ingresá el importe completo sin abreviar (ej. 60000 en lugar de 60).'
            };
        }
        return { ok: true, kmRecorridos, earnings: isNaN(cleanEarnings) ? 0 : cleanEarnings };
    }

    return { ok: false, error: 'Modo de validación inválido' };
}

app.post('/api/vehicles/recalculate-odometer', async (req, res) => {
    try {
        const body = req.body || {};
        const fleetId = String(body.fleetId || '-OnPd8HaV1VZWBnYQQX7').trim().replace(/^fleets\//, '');
        const vehicleId = body.vehicleId ? String(body.vehicleId).trim() : '';
        if (!vehicleId) {
            return res.status(400).json({ ok: false, error: 'vehicleId requerido' });
        }
        const db = WhatsappBot.getDb();
        if (!db) {
            return res.status(503).json({ ok: false, error: 'Base de datos no disponible' });
        }

        const [vehSnap, shiftsSnap, settingsSnap] = await Promise.all([
            db.ref(`fleets/${fleetId}/vehicles/${vehicleId}`).once('value'),
            db.ref(`fleets/${fleetId}/shifts`).once('value'),
            db.ref(`fleets/${fleetId}/settings`).once('value').catch(() => null)
        ]);
        const veh = vehSnap.val();
        if (!veh) {
            return res.status(404).json({ ok: false, error: 'Vehículo no encontrado' });
        }

        const isSpanishMetric = _isFleetSpanishMetric(settingsSnap ? settingsSnap.val() : null);
        const shiftsVal = shiftsSnap.val() || {};
        const shiftsList = Object.entries(shiftsVal)
            .filter(([, s]) => s && typeof s === 'object')
            .map(([key, s]) => ({ ...s, id: s.id || key }));

        const latest = _getLatestCompletedShiftForVehicle(vehicleId, shiftsList, isSpanishMetric);
        if (latest && latest.odometer > 0) {
            let cleanOdo = latest.odometer;
            if (isSpanishMetric) {
                const check = analyzeMilesConvertedOdometer(cleanOdo, 0);
                cleanOdo = check.isMilesConverted ? check.unconvertedInt : Math.round(cleanOdo);
            }
            const nowIso = new Date().toISOString();
            await db.ref(`fleets/${fleetId}/vehicles/${vehicleId}`).update({
                currentOdometer: cleanOdo,
                updatedAt: nowIso
            });
            return res.json({
                ok: true,
                vehicleId,
                currentOdometer: cleanOdo,
                latestShiftId: latest.shiftId,
                endTime: latest.endTime,
                updated: true
            });
        }

        return res.json({
            ok: true,
            vehicleId,
            currentOdometer: isSpanishMetric ? Math.round(Number(veh.currentOdometer) || 0) : (Number(veh.currentOdometer) || 0),
            latestShiftId: null,
            updated: false
        });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.post('/api/shifts/validate', async (req, res) => {
    try {
        const body = req.body || {};
        const fleetId = String(body.fleetId || '-OnPd8HaV1VZWBnYQQX7').trim().replace(/^fleets\//, '');
        const mode = String(body.mode || '').trim();
        const vehicleId = body.vehicleId ? String(body.vehicleId).trim() : '';
        const shiftId = body.shiftId ? String(body.shiftId).trim() : '';
        const isAdmin = body.isAdmin === true;

        const db = WhatsappBot.getDb();
        let lastVehicleOdometer = Number(body.lastVehicleOdometer) || 0;
        let startOdometer = Number(body.startOdometer);
        let isSpanishMetric = _isFleetSpanishMetric(null, body.language);

        if (db) {
            try {
                const settingsSnap = await db.ref(`fleets/${fleetId}/settings`).once('value').catch(() => null);
                isSpanishMetric = _isFleetSpanishMetric(settingsSnap ? settingsSnap.val() : null, body.language);
            } catch (_) {}
        }

        if (db && vehicleId) {
            try {
                const vehSnap = await db.ref(`fleets/${fleetId}/vehicles/${vehicleId}`).once('value');
                const veh = vehSnap.val();
                const vehOdo = Number(veh && veh.currentOdometer);
                if (!isNaN(vehOdo) && vehOdo > 0) {
                    // Fuente única de verdad: el odómetro actual guardado en la ficha del vehículo
                    lastVehicleOdometer = isSpanishMetric ? Math.round(vehOdo) : vehOdo;
                } else {
                    const shiftsSnap = await db.ref(`fleets/${fleetId}/shifts`).once('value');
                    const shiftsVal = shiftsSnap.val() || {};
                    const shiftsList = Object.entries(shiftsVal)
                        .filter(([, s]) => s && typeof s === 'object')
                        .map(([key, s]) => ({ ...s, id: s.id || key }));
                    const latest = _getLatestCompletedShiftForVehicle(vehicleId, shiftsList, isSpanishMetric);
                    if (latest && latest.odometer > 0) {
                        lastVehicleOdometer = latest.odometer;
                    }
                }
                if (mode === 'end' && shiftId) {
                    const sSnap = await db.ref(`fleets/${fleetId}/shifts/${shiftId}`).once('value');
                    const s = sSnap.val();
                    if (s && Number(s.startOdometer) > 0) {
                        startOdometer = isSpanishMetric ? Math.round(Number(s.startOdometer)) : Number(s.startOdometer);
                    }
                }
            } catch (_) {}
        }

        const result = validateShiftBusinessRules({
            mode,
            startOdometer,
            endOdometer: body.endOdometer,
            lastVehicleOdometer,
            earnings: body.earnings,
            earningsNote: body.earningsNote,
            isAdmin,
            isSpanishMetric
        });

        if (!result.ok) {
            return res.status(400).json(result);
        }
        res.json(result);
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

function startSpanishKmOdometerGuard(db) {
    if (!db || startSpanishKmOdometerGuard._started) return;
    startSpanishKmOdometerGuard._started = true;

    const guardedFleets = new Set();
    const attachFleetGuard = async (fleetId, fleetData) => {
        if (!fleetId || guardedFleets.has(fleetId)) return;
        const settings = (fleetData && fleetData.settings) || null;
        if (!_isFleetSpanishMetric(settings)) return;
        guardedFleets.add(fleetId);

        let initialShiftsLoaded = false;
        let initialVehiclesLoaded = false;

        const sanitizeShiftSnap = async (snap) => {
            if (!initialShiftsLoaded) return;
            try {
                const s = snap.val();
                const sid = snap.key;
                if (!s || typeof s !== 'object' || !sid) return;

                let refKm = 0;
                if (s.vehicleId) {
                    const vSnap = await db.ref(`fleets/${fleetId}/vehicles/${s.vehicleId}/currentOdometer`).once('value').catch(() => null);
                    refKm = Number(vSnap ? vSnap.val() : 0) || 0;
                }

                const patch = {};
                if (s.startOdometer !== undefined && s.startOdometer !== null) {
                    const aStart = analyzeMilesConvertedOdometer(s.startOdometer, refKm);
                    if (aStart.valid && (aStart.isMilesConverted || aStart.hasDecimals) && aStart.normalizedKm !== Number(s.startOdometer)) {
                        patch.startOdometer = aStart.normalizedKm;
                    }
                }
                const endRef = patch.startOdometer || Number(s.startOdometer) || refKm;
                if (s.endOdometer !== undefined && s.endOdometer !== null) {
                    const aEnd = analyzeMilesConvertedOdometer(s.endOdometer, endRef);
                    if (aEnd.valid && (aEnd.isMilesConverted || aEnd.hasDecimals) && aEnd.normalizedKm !== Number(s.endOdometer)) {
                        patch.endOdometer = aEnd.normalizedKm;
                    }
                }

                if (Object.keys(patch).length > 0) {
                    patch.odometerGuardFixedAt = new Date().toISOString();
                    await db.ref(`fleets/${fleetId}/shifts/${sid}`).update(patch);
                    console.log(`🛡️ [KM-GUARD] Turno ${sid} normalizado a KM enteros en flota ${fleetId}:`, patch);
                }
            } catch (err) {
                console.warn(`⚠️ [KM-GUARD] Error sanitizando turno (${fleetId}):`, err.message);
            }
        };

        const sanitizeVehicleSnap = async (snap) => {
            if (!initialVehiclesLoaded) return;
            try {
                const v = snap.val();
                const vid = snap.key;
                if (!v || typeof v !== 'object' || !vid || v.currentOdometer === undefined || v.currentOdometer === null) return;

                const shiftsSnap = await db.ref(`fleets/${fleetId}/shifts`).limitToLast(40).once('value').catch(() => null);
                const shiftsVal = (shiftsSnap && shiftsSnap.val()) || {};
                const shiftsList = Object.entries(shiftsVal)
                    .filter(([, x]) => x && typeof x === 'object')
                    .map(([k, x]) => ({ ...x, id: x.id || k }));
                const latest = _getLatestCompletedShiftForVehicle(vid, shiftsList, true);
                const refKm = latest ? latest.odometer : 0;

                const analysis = analyzeMilesConvertedOdometer(v.currentOdometer, refKm);
                if (!analysis.valid) return;

                if (analysis.isMilesConverted || analysis.hasDecimals) {
                    const fixedKm = analysis.normalizedKm;
                    if (fixedKm > 0 && fixedKm !== Number(v.currentOdometer)) {
                        await db.ref(`fleets/${fleetId}/vehicles/${vid}`).update({
                            currentOdometer: fixedKm,
                            odometerGuardFixedAt: new Date().toISOString()
                        });
                        console.log(`🛡️ [KM-GUARD] Vehículo ${vid} normalizado a KM enteros (${v.currentOdometer} -> ${fixedKm}) en flota ${fleetId}`);
                    }
                }
            } catch (err) {
                console.warn(`⚠️ [KM-GUARD] Error sanitizando vehículo (${fleetId}):`, err.message);
            }
        };

        const shiftsQuery = db.ref(`fleets/${fleetId}/shifts`).limitToLast(20);
        shiftsQuery.on('child_added', sanitizeShiftSnap);
        shiftsQuery.on('child_changed', sanitizeShiftSnap);
        shiftsQuery.once('value').then(() => { initialShiftsLoaded = true; }).catch(() => { initialShiftsLoaded = true; });

        const vehiclesRef = db.ref(`fleets/${fleetId}/vehicles`);
        vehiclesRef.on('child_added', sanitizeVehicleSnap);
        vehiclesRef.on('child_changed', sanitizeVehicleSnap);
        vehiclesRef.once('value').then(() => { initialVehiclesLoaded = true; }).catch(() => { initialVehiclesLoaded = true; });
    };

    try {
        db.ref('fleets').once('value').then((snap) => {
            const allFleets = snap.val() || {};
            for (const [fid, fdata] of Object.entries(allFleets)) {
                attachFleetGuard(fid, fdata);
            }
            console.log(`🛡️ [KM-GUARD] Protección automática de odómetros en KM activa para ${guardedFleets.size} flota(s) en Español ✅`);
        }).catch((e) => {
            console.warn('⚠️ [KM-GUARD] Error listando flotas:', e.message);
        });
    } catch (err) {
        console.warn('⚠️ [KM-GUARD] No se pudo iniciar:', err.message);
    }
}

function _formatArgentinaIso(ms) {
    const t = Number(ms) || Date.now();
    try {
        return new Date(t).toLocaleString('es-AR', {
            timeZone: 'America/Argentina/Buenos_Aires',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
        });
    } catch (_) {
        return new Date(t).toISOString();
    }
}

function filterActiveOperativeAlerts(rawMaps = [], nowMs = Date.now()) {
    const byId = new Map();
    for (const m of rawMaps) {
        if (!m || typeof m !== 'object') continue;
        for (const [key, item] of Object.entries(m)) {
            if (!item || typeof item !== 'object') continue;
            const id = String(item.id || key);
            const status = String(item.status || 'active').toLowerCase();
            if (status !== 'active') continue;
            const lat = parseFloat(item.lat);
            const lng = parseFloat(item.lng);
            if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) continue;
            const exp = item.expiresAt ? Number(item.expiresAt) : 0;
            if (exp > 0 && exp <= nowMs) continue;
            byId.set(id, { ...item, id, lat, lng });
        }
    }
    return Array.from(byId.values()).sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
}

app.get('/api/alerts/active', async (req, res) => {
    try {
        const nowMs = Date.now();
        const fleetId = String(req.query.fleetId || '').trim().replace(/^fleets\//, '');
        const db = (typeof WhatsappBot !== 'undefined' && typeof WhatsappBot.getDb === 'function')
            ? WhatsappBot.getDb()
            : null;
        if (!db) {
            return _sendNoCacheJson(res, {
                ok: true,
                serverTimeMs: nowMs,
                serverTimeAR: _formatArgentinaIso(nowMs),
                timeZone: 'America/Argentina/Buenos_Aires',
                count: 0,
                alerts: []
            });
        }

        const [globalSnap, fleetSnap] = await Promise.all([
            db.ref('global_traffic_alerts').once('value').catch(() => null),
            fleetId ? db.ref(`fleets/${fleetId}/traffic_alerts`).once('value').catch(() => null) : Promise.resolve(null)
        ]);
        const alerts = filterActiveOperativeAlerts([
            globalSnap ? globalSnap.val() : null,
            fleetSnap ? fleetSnap.val() : null
        ], nowMs);

        return _sendNoCacheJson(res, {
            ok: true,
            serverTimeMs: nowMs,
            serverTimeAR: _formatArgentinaIso(nowMs),
            timeZone: 'America/Argentina/Buenos_Aires',
            count: alerts.length,
            alerts
        });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// 3. Arranque del motor
app.listen(PORT, '0.0.0.0', () => {
    console.log('Servidor FleetAdmin Pro rugiendo en el puerto ' + PORT);
    
    // Iniciar Bot de WhatsApp de forma asíncrona para no bloquear el puerto
    console.log('⏳ Iniciando componente WhatsApp en segundo plano...');
    WhatsappBot.init();

    // Manejo de apagado elegante (Render zero-downtime deploy)
    process.on('SIGTERM', async () => {
        console.log('🛑 [SHUTDOWN] SIGTERM recibido de Render. Liberando sesión...');
        try {
            const db = typeof WhatsappBot.getDb === 'function' ? WhatsappBot.getDb() : null;
            if (db) {
                await db.ref('bot_active_leader').remove();
            }
        } catch(e) {}
        process.exit(0);
    });

    process.on('SIGINT', async () => {
        console.log('🛑 [SHUTDOWN] SIGINT recibido. Liberando sesión...');
        try {
            const db = typeof WhatsappBot.getDb === 'function' ? WhatsappBot.getDb() : null;
            if (db) {
                await db.ref('bot_active_leader').remove();
            }
        } catch(e) {}
        process.exit(0);
    });

    // Iniciar el monitoreo en segundo plano de latidos (heartbeats) de choferes
    console.log('⏳ Iniciando verificador de latidos y limpieza de fantasmas cada 60s...');
    setTimeout(checkActiveDriverHeartbeats, 8000);
    setInterval(checkActiveDriverHeartbeats, 60000);

    // Iniciar servicio de monitoreo de fotomultas y exceso de velocidad
    setTimeout(() => {
        try {
            const db = typeof WhatsappBot.getDb === 'function' ? WhatsappBot.getDb() : null;
            SpeedInfractions.init(db, WhatsappBot);

            if (db) {
                db.ref('driver_positions').on('child_changed', (snap) => {
                    try {
                        const driverId = snap.key;
                        const pos = snap.val();
                        if (pos && pos.status === 'active' && pos.lat && pos.lng) {
                            SpeedInfractions.checkPosition({
                                driverId: driverId,
                                driverName: pos.driverName,
                                lat: pos.lat,
                                lng: pos.lng,
                                speed: pos.speed,
                                heading: pos.heading,
                                source: pos._source || 'firebase_live'
                            });
                            if (SpeedAudit && typeof SpeedAudit.recordFromDriverPosition === 'function') {
                                SpeedAudit.recordFromDriverPosition(db, driverId, pos, () => _getCanonicalFleetContext(db)).catch(() => {});
                            }
                        }
                    } catch (err) {
                        console.error('❌ Error procesando posición en listener de fotomultas:', err.message);
                    }
                });
                console.log('📡 [SPEED-INFRACTIONS] Listener en tiempo real de driver_positions activado ✅');
                startSpanishKmOdometerGuard(db);
            }
        } catch (e) {
            console.error('❌ Error inicializando SpeedInfractions:', e.message);
        }
    }, 4000);

    // ============================================================
    // KEEP-ALIVE: Auto-ping cada 10 minutos para evitar que Render
    // (free plan) duerma el servidor. Sin esto, el bot de WhatsApp
    // se desconecta y las alertas de tráfico se pierden.
    // ============================================================
    const RENDER_URL = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
    setInterval(async () => {
        try {
            const https = require('https');
            const http = require('http');
            const url = new URL(`${RENDER_URL}/health`);
            const lib = url.protocol === 'https:' ? https : http;
            lib.get(`${RENDER_URL}/health`, (res) => {
                console.log(`💓 [KEEP-ALIVE] Auto-ping OK (${res.statusCode})`);
            }).on('error', (e) => {
                console.warn(`💓 [KEEP-ALIVE] Ping fallido: ${e.message}`);
            });
        } catch (pingErr) {
            console.warn(`💓 [KEEP-ALIVE] Error: ${pingErr.message}`);
        }
    }, 10 * 60 * 1000); // cada 10 minutos
});


// Tarea periódica de verificación de latidos y saneamiento canónico de driver_positions
async function checkActiveDriverHeartbeats() {
    try {
        const db = WhatsappBot.getDb();
        if (!db) return;

        // Fetch positions and canonical fleet context (fresh)
        const [positionsSnap, ctx] = await Promise.all([
            db.ref('driver_positions').once('value'),
            _getCanonicalFleetContext(db, true)
        ]);

        const positions = positionsSnap.val() || {};
        const fleets = (ctx && ctx.fleets) || {};
        const now = Date.now();
        const SIGNAL_WARN_MS = (Number(process.env.HEARTBEAT_WARN_MINUTES) || 6) * 60 * 1000;     // 6 min default -> Sin señal reciente
        const INACTIVE_SHIFT_MS = (Number(process.env.INACTIVE_SHIFT_HOURS) || 2) * 3600 * 1000; // 2h default -> Inactivo / posible turno sin cerrar
        const MAX_ABANDONED_SHIFT_MS = 24 * 3600 * 1000;
        const STALE_ANONYMOUS_MS = 24 * 3600 * 1000;

        // 1. Verificar turnos activos con reconciliación canónica u.id <-> u.globalId
        for (const [fleetId, fleetData] of Object.entries(fleets)) {
            if (!fleetData || typeof fleetData !== 'object') continue;
            const shifts = fleetData.shifts || {};
            const activeShifts = Object.values(shifts).filter(s => s && (s.status === 'active' || s.shiftState === 'IN_PROGRESS'));

            for (const shift of activeShifts) {
                const driverId = shift.driverId ? String(shift.driverId) : null;
                if (!driverId) continue;

                const candidateIds = (ctx.aliasToIds && ctx.aliasToIds[driverId])
                    ? Array.from(ctx.aliasToIds[driverId])
                    : [driverId];

                // Buscar el nodo de posición más fresco entre u.id y u.globalId
                let bestPosKey = null;
                let bestPosData = null;
                let bestHb = -1;
                for (const cid of candidateIds) {
                    const p = positions[cid];
                    if (!p) continue;
                    const rawHb = Number(p.last_heartbeat) || 0;
                    const normHb = (rawHb > 0 && rawHb < 1e12) ? rawHb * 1000 : rawHb;
                    const updMs = p.updated_at ? new Date(p.updated_at).getTime() : 0;
                    const hb = Math.max(normHb, isNaN(updMs) ? 0 : updMs);
                    if (hb > bestHb) {
                        bestHb = hb;
                        bestPosKey = cid;
                        bestPosData = p;
                    }
                }

                if (!bestPosData || !bestPosKey || bestHb <= 0) continue;

                let timeDiffMs = Math.max(0, now - bestHb);

                // Unificar actividad con el último punto de recorrido GPS en shift_routes si el heartbeat parece demorado
                if (timeDiffMs > SIGNAL_WARN_MS && shift.id) {
                    try {
                        const rSnap = await db.ref(`fleets/${fleetId}/shift_routes/${shift.id}`).limitToLast(1).once('value');
                        const rVal = rSnap.val();
                        if (rVal && typeof rVal === 'object') {
                            const lastPt = Object.values(rVal)[0];
                            const ptTs = lastPt ? (Number(lastPt.timestamp) || 0) : 0;
                            if (ptTs > bestHb) {
                                bestHb = ptTs;
                                timeDiffMs = Math.max(0, now - bestHb);
                            }
                        }
                    } catch (_) {}
                }

                // Turno abandonado > 24h sin latidos: limpiar posición fantasma del mapa (sin alterar historial en shifts)
                if (timeDiffMs > MAX_ABANDONED_SHIFT_MS) {
                    if (bestPosData.status !== 'FINALIZADO_TURNO' || bestPosData.shift_status !== 'FINALIZADO_TURNO') {
                        console.log(`🧹 [HEARTBEAT] Limpiando marcador congelado >24h de ${bestPosKey} (${bestPosData.driverName || 'Chofer'}).`);
                        await _updateAllDriverPositionAliases(db, bestPosKey, {
                            status: 'FINALIZADO_TURNO',
                            shift_status: 'FINALIZADO_TURNO',
                            shiftId: null,
                            gps_status: 'inactive',
                            last_heartbeat_gap: null
                        }, ctx);
                    }
                    continue;
                }

                // Si hubo cierre formal de turno o logout voluntario, preservar estado cerrado
                if (bestPosData.status === 'FINALIZADO_TURNO' || bestPosData.shift_status === 'FINALIZADO_TURNO' || bestPosData.status === 'logout_voluntario') {
                    continue;
                }

                // Si volvió a enviar GPS o heartbeat dentro del margen saludable -> restaurar a active
                const STALE_FLAGS = new Set(['DESCONEXION_IRREGULAR', 'suspicious_disconnect', 'gps_desactivado', 'sin_senal', 'inactivo_sin_cerrar']);
                if (STALE_FLAGS.has(bestPosData.status) && timeDiffMs <= SIGNAL_WARN_MS) {
                    console.log(`✅ [HEARTBEAT] Chofer ${bestPosKey} (${bestPosData.driverName || 'Chofer'}) reconectado. Restaurando estado a 'active' / 'IN_PROGRESS'.`);
                    await db.ref(`driver_positions/${bestPosKey}`).update({
                        status: 'active',
                        shift_status: 'IN_PROGRESS',
                        last_heartbeat_gap: null
                    });
                    continue;
                }

                // Más de 2h sin actividad -> estado neutro "inactivo_sin_cerrar" (posible turno olvidado sin cerrar)
                if (timeDiffMs > INACTIVE_SHIFT_MS) {
                    if (bestPosData.status !== 'inactivo_sin_cerrar') {
                        const driverName = bestPosData.driverName || shift.driverName || 'Chofer';
                        const hrs = Math.floor(timeDiffMs / 3600000);
                        console.log(`⚪ [HEARTBEAT] Driver ${bestPosKey} (${driverName}) inactivo hace ${hrs}h. Marcando inactivo_sin_cerrar.`);
                        await db.ref(`driver_positions/${bestPosKey}`).update({
                            status: 'inactivo_sin_cerrar',
                            shift_status: 'inactivo_sin_cerrar',
                            last_heartbeat_gap: timeDiffMs
                        });
                    }
                    continue;
                }

                // Entre 6 min y 2h sin datos -> alerta moderada "sin_senal"
                if (timeDiffMs > SIGNAL_WARN_MS) {
                    if (bestPosData.status === 'sin_senal' || bestPosData.status === 'gps_desactivado' || bestPosData.status === 'DESCONEXION_IRREGULAR') {
                        continue;
                    }
                    const driverName = bestPosData.driverName || shift.driverName || 'Chofer';
                    const mins = Math.round(timeDiffMs / 60000);
                    console.log(`🟠 [HEARTBEAT] Driver ${bestPosKey} (${driverName}) sin señal reciente por ${mins} min con turno abierto. Marcando sin_senal.`);

                    await db.ref(`driver_positions/${bestPosKey}`).update({
                        status: 'sin_senal',
                        shift_status: 'sin_senal',
                        last_heartbeat_gap: timeDiffMs
                    });

                    await db.ref(`fleets/${fleetId}/driver_status_logs`).push({
                        event: 'sin_senal',
                        driverId: bestPosKey,
                        driverName: driverName,
                        shiftId: shift.id || null,
                        gapMinutes: mins,
                        timestamp: now
                    });

                    WhatsappBot.sendPushToAdmins(
                        `🟠 Sin señal reciente`,
                        `El chofer ${driverName} lleva ${mins} minutos sin reportar señal con turno abierto.`
                    );
                }
            }
        }

        // 2. Limpieza de fantasmas y duplicados sin turno activo en driver_positions
        for (const [posKey, posData] of Object.entries(positions)) {
            if (!posData || typeof posData !== 'object') continue;
            const hb = Math.max(Number(posData.last_heartbeat) || 0, posData.updated_at ? new Date(posData.updated_at).getTime() : 0);
            const ageMs = hb > 0 ? (now - hb) : Number.MAX_SAFE_INTEGER;

            // Eliminar nodos anónimos corruptos ('Usuario Desconocido' o sin driverName > 24h)
            if (posKey === 'Usuario Desconocido' || (!posData.driverName && ageMs > STALE_ANONYMOUS_MS)) {
                console.log(`🗑️ [HEARTBEAT] Eliminando nodo fantasma anónimo en driver_positions: ${posKey}`);
                await db.ref(`driver_positions/${posKey}`).remove().catch(() => {});
                continue;
            }

            // Deduplicar si un usuario tiene nodo viejo (u.id) además de su globalId primario
            const primaryKey = ctx.idToPrimary && ctx.idToPrimary[posKey];
            if (primaryKey && primaryKey !== posKey && positions[primaryKey]) {
                const primaryHb = Math.max(
                    Number(positions[primaryKey].last_heartbeat) || 0,
                    positions[primaryKey].updated_at ? new Date(positions[primaryKey].updated_at).getTime() : 0
                );
                if (primaryHb >= hb) {
                    console.log(`🧹 [HEARTBEAT] Depurando nodo alias duplicado ${posKey} (primario ${primaryKey} más reciente).`);
                    await db.ref(`driver_positions/${posKey}`).remove().catch(() => {});
                    continue;
                }
            }

            // Si NO tiene ningún turno activo (ni por ID ni por alias) pero quedó trabado en rojo o IN_PROGRESS
            const hasValidActiveShift = ctx.activeShiftDrivers && ctx.activeShiftDrivers.has(String(posKey));
            if (!hasValidActiveShift && (
                posData.status === 'DESCONEXION_IRREGULAR' ||
                posData.shift_status === 'IN_PROGRESS' ||
                posData.shift_status === 'DESCONEXION_IRREGULAR' ||
                (posData.status === 'active' && ageMs > 5 * 60 * 1000)
            )) {
                if (ageMs > 2 * 60 * 1000) {
                    console.log(`🧹 [HEARTBEAT] Saneando fantasma sin turno activo ${posKey} (${posData.driverName || 'Chofer'}) -> FINALIZADO_TURNO`);
                    await db.ref(`driver_positions/${posKey}`).update({
                        status: 'FINALIZADO_TURNO',
                        shift_status: 'FINALIZADO_TURNO',
                        shiftId: null,
                        gps_status: 'inactive',
                        last_heartbeat_gap: null
                    }).catch(() => {});
                }
            }
        }
    } catch (e) {
        console.error('❌ Error checking driver heartbeats:', e.message);
    }
}