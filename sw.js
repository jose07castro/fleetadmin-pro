// Service Worker para FleetAdmin Pro - Soporte offline
const CACHE_NAME = 'fleetadmin-pro-v276';
const ASSETS = [
    './',
    './index.html?v=276',
    './css/index.css?v=276',
    './css/components.css?v=276',
    './css/modules.css?v=276',
    './js/i18n.js?v=276',
    './js/firebase-config.js?v=276',
    './js/db.js?v=276',
    './js/units.js?v=276',
    './js/auth.js?v=276',
    './js/alerts.js?v=276',
    './js/components.js?v=276',
    './js/router.js?v=276',
    './js/storage.js?v=276',
    './js/modules/login.js?v=276',
    './js/modules/dashboard.js?v=276',
    './js/modules/shifts.js?v=276',
    './js/modules/invoicing.js?v=276',
    './js/modules/alcoholemia.js?v=276',
    './js/modules/balances.js?v=276',
    './js/modules/maintenance.js?v=276',
    './js/modules/vehicles.js?v=276',
    './js/modules/settings.js?v=276',
    './js/modules/community.js?v=276',
    './js/modules/sos.js?v=276',
    './js/modules/announcements.js?v=276',
    './js/whatsapp.js?v=276',
    './js/modules/gps.js?v=276',
    './js/fcm.js?v=276',
    './js/notifications.js?v=276',
    './js/pwa-install.js?v=276',
    './js/ui-settings.js?v=276',
    './assets/vendor/maplibre-gl/maplibre-gl.css?v=276',
    './assets/vendor/maplibre-gl/maplibre-gl.js?v=276',
    './js/map-engine.js?v=276',
    './js/modules/onboarding.js?v=276',
    './js/modules/radar-v126.js?v=276',
    './js/modules/traffic-alerts.js?v=276',
    './js/modules/copilot.js?v=276',
    './js/modules/voice-alert.js?v=276',
    './js/modules/kitt-voice.js?v=276',
    './js/modules/passengers.js?v=276',
    './js/modules/dispatch.js?v=276',
    './js/modules/passenger-rides.js?v=276',
    './js/android-services.js?v=276',
    './js/gps-permissions.js?v=276',
    './js/app.js?v=276',
    './manifest.json?v=276',
    './assets/icon.svg',
    './assets/icon-192.png',
    './assets/icon-512.png',
    './assets/screenshot-login.png',
    './assets/screenshot-dashboard.png',
    './assets/admin.png?v=237',
    './assets/auto-conductor2.png?v=237'
];

// Instalar: cachear todos los archivos estáticos + FORZAR activación inmediata
self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
    );
    // v111: FORZAR skipWaiting — el SW nuevo toma control AL INSTANTE
    self.skipWaiting();
});

// Activar: limpiar cachés viejas
self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
        )
    );
    self.clients.claim();
});

function _fetchWithTimeout(request, timeoutMs = 8000, fetchOpts = {}) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                reject(new Error('Network timeout'));
            }
        }, timeoutMs);
        fetch(request, fetchOpts).then(res => {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve(res);
            }
        }).catch(err => {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                reject(err);
            }
        });
    });
}

function _isNetworkFirstCoreAsset(request, url) {
    if (request.mode === 'navigate' || request.destination === 'document') return true;
    const p = (url.pathname || '').toLowerCase();
    return p === '/' || p.endsWith('/index.html') || p === '/index.html'
        || p.endsWith('.html') || p.endsWith('.js') || p.endsWith('.css')
        || p.endsWith('/manifest.json') || p.endsWith('manifest.json');
}

// Fetch: Firebase/API/version.json = NetworkOnly; HTML/JS/CSS = NetworkFirst; Media = CacheFirst
self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);

    // Firebase Realtime Database - SIEMPRE va a la red
    if (url.hostname.includes('firebaseio.com') ||
        url.hostname.includes('googleapis.com') ||
        url.hostname.includes('firebasedatabase.app') ||
        url.hostname.includes('gstatic.com')) {
        event.respondWith(fetch(event.request));
        return;
    }

    // /api/* y /version.json SIEMPRE van directo a la red sin caché
    if (url.pathname.startsWith('/api/') || url.pathname === '/version.json' || url.pathname.endsWith('/version.json')) {
        event.respondWith(fetch(event.request, { cache: 'no-store' }));
        return;
    }

    // Código principal (index.html, HTML, JS, CSS, manifest): NetworkFirst (siempre intenta Render primero)
    if (event.request.method === 'GET' && _isNetworkFirstCoreAsset(event.request, url)) {
        event.respondWith(
            _fetchWithTimeout(event.request, 8000, { cache: 'no-cache' }).then(response => {
                if (response && response.status === 200 && response.type === 'basic') {
                    const clone = response.clone();
                    caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone)).catch(() => {});
                }
                return response;
            }).catch(() => {
                return caches.match(event.request)
                    .then(res => res || caches.match(url.pathname))
                    .then(res => {
                        if (res) return res;
                        if (event.request.destination === 'document' || event.request.mode === 'navigate') {
                            return caches.match('./index.html?v=276')
                                .then(r => r || caches.match('./index.html'))
                                .then(r => r || caches.match('./'));
                        }
                        return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
                    });
            })
        );
        return;
    }

    // Assets multimedia/estáticos (imágenes, íconos, audios): CacheFirst con fallback a red
    event.respondWith(
        caches.match(event.request).then(cached => {
            if (cached) return cached;

            return _fetchWithTimeout(event.request, 10000).then(response => {
                if (response && response.status === 200 && response.type === 'basic' && event.request.method === 'GET') {
                    const clone = response.clone();
                    caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone)).catch(() => {});
                }
                return response;
            });
        }).catch(() => {
            return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
        })
    );
});

// Manejo de clicks en notificaciones SOS
self.addEventListener('notificationclick', event => {
    event.notification.close();

    const data = event.notification.data || {};
    const action = event.action;

    // Si el usuario tocó "Ver Mapa" y tenemos URL de Google Maps
    if (action === 'open-map' && data.mapsUrl) {
        event.waitUntil(clients.openWindow(data.mapsUrl));
        return;
    }

    // Para cualquier otro click/acción: abrir/focus la app
    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
            // Buscar si la app ya está abierta
            for (let client of windowClients) {
                if (client.url.includes(self.location.origin) && 'focus' in client) {
                    return client.focus();
                }
            }
            // Si no está abierta, abrir
            if (clients.openWindow) {
                return clients.openWindow(data.url || '/');
            }
        })
    );
});

// =============================================
// 🚨 SOS: Listener de mensajes desde el main thread
// Permite disparar notificaciones incluso cuando
// el OS está suspendiendo la pestaña (background)
// =============================================
self.addEventListener('message', event => {
    const msg = event.data;
    if (!msg) return;

    // Mensaje del frontend para forzar activación del SW nuevo
    if (msg.type === 'SKIP_WAITING') {
        console.log('🔄 SW: SKIP_WAITING recibido — activando nueva versión');
        self.skipWaiting();
        return;
    }

    if (msg.type === 'CLEAR_ALL_CACHES') {
        event.waitUntil(
            caches.keys().then(keys => Promise.all(keys.map(k => caches.delete(k))))
        );
        return;
    }

    if (msg.type !== 'SOS_ALERT') return;

    console.log('🚨 SW: Mensaje SOS_ALERT recibido del main thread');

    const alertData = msg.alertData || {};
    const typeLabel = alertData.emergencyTypeLabel || alertData.emergencyType || 'Emergencia';
    const title = '🚨 ¡ALERTA SOS!';
    const body = `${alertData.driverName || 'Un conductor'} necesita ayuda\n${typeLabel}\n🚗 ${alertData.vehicleName || 'Vehículo'}`;

    event.waitUntil(
        self.registration.showNotification(title, {
            body: body,
            icon: './assets/icon-192.png',
            badge: './assets/icon-192.png',
            tag: 'sos-bg-' + (alertData.id || Date.now()),
            requireInteraction: true,
            vibrate: [500, 250, 500, 250, 500, 250, 500],
            data: {
                url: self.location.origin || '/',
                alertId: alertData.id,
                mapsUrl: alertData.mapsUrl || null
            },
            actions: alertData.mapsUrl ? [
                { action: 'open-map', title: '📍 Ver Mapa' },
                { action: 'open-app', title: '🚨 Abrir App' }
            ] : [
                { action: 'open-app', title: '🚨 Abrir App' }
            ]
        }).then(() => {
            console.log('🚨 SW: ✅ Notificación SOS de background mostrada');
        }).catch(err => {
            console.error('🚨 SW: ❌ Error mostrando notificación:', err);
        })
    );
});

// =============================================
// 🔥 Firebase Cloud Messaging (FCM) — Service Worker
// Importar Firebase SDKs para manejar push en background
// =============================================
try {
    importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
    importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

    firebase.initializeApp({
        apiKey: "AIzaSyCc9FJIqwDUglnOvd9VXZndDBRsxJGDfuI",
        authDomain: "fleetadmin-pro.firebaseapp.com",
        databaseURL: "https://fleetadmin-pro-default-rtdb.firebaseio.com",
        projectId: "fleetadmin-pro",
        storageBucket: "fleetadmin-pro.firebasestorage.app",
        messagingSenderId: "289124272326",
        appId: "1:289124272326:web:b3d31d7d72c929e54e2fc7"
    });

    const messaging = firebase.messaging();

    // Handler para mensajes en background (cuando la app NO está en foreground)
    // FCM invoca esto automáticamente para data-only messages
    messaging.onBackgroundMessage((payload) => {
        console.log('🔥 FCM SW: 📩 Background message recibido:', payload);

        const data = payload.data || {};
        const notification = payload.notification || {};

        const title = notification.title || data.title || '🚨 ¡ALERTA SOS!';
        const body = notification.body || data.body || 'Un conductor necesita ayuda inmediata.';

        const options = {
            body: body,
            icon: './assets/icon-192.png',
            badge: './assets/icon-192.png',
            tag: 'sos-fcm-' + (data.alertId || Date.now()),
            requireInteraction: true,
            vibrate: [500, 250, 500, 250, 500, 250, 500],
            data: {
                url: data.url || self.location.origin || '/',
                alertId: data.alertId || null,
                mapsUrl: data.mapsUrl || null
            },
            actions: data.mapsUrl ? [
                { action: 'open-map', title: '📍 Ver Mapa' },
                { action: 'open-app', title: '🚨 Abrir App' }
            ] : [
                { action: 'open-app', title: '🚨 Abrir App' }
            ]
        };

        return self.registration.showNotification(title, options);
    });

    console.log('🔥 FCM SW: ✅ Firebase Messaging inicializado en Service Worker');

} catch (e) {
    console.warn('🔥 FCM SW: ⚠️ Error inicializando Firebase en SW (push manual sigue funcionando):', e.message);
}

// =============================================
// 🔥 Push Event FALLBACK (para push genéricos sin FCM SDK)
// Si Firebase Messaging SDK maneja el push, este handler
// NO se ejecuta (FCM lo intercepta primero).
// =============================================
self.addEventListener('push', event => {
    // Si Firebase messaging ya manejó el evento, no hacer nada
    if (event.__handled) return;

    let data = {};
    try {
        data = event.data ? event.data.json() : {};
    } catch (e) {
        data = { title: '🚨 ¡ALERTA SOS!', body: 'Un conductor necesita ayuda' };
    }

    console.log('🔥 PUSH FALLBACK: Evento push recibido:', data);

    const title = data.title || data.notification?.title || '🚨 ¡ALERTA SOS!';
    const body = data.body || data.notification?.body || 'Un conductor necesita ayuda inmediata.';
    const pushData = data.data || data;

    const options = {
        body: body,
        icon: './assets/icon-192.png',
        badge: './assets/icon-192.png',
        tag: 'sos-push-' + (pushData.alertId || Date.now()),
        requireInteraction: true,
        vibrate: [500, 250, 500, 250, 500, 250, 500],
        data: {
            url: pushData.url || self.location.origin || '/',
            alertId: pushData.alertId || null,
            mapsUrl: pushData.mapsUrl || null
        },
        actions: pushData.mapsUrl ? [
            { action: 'open-map', title: '📍 Ver Mapa' },
            { action: 'open-app', title: '🚨 Abrir App' }
        ] : [
            { action: 'open-app', title: '🚨 Abrir App' }
        ]
    };

    event.waitUntil(self.registration.showNotification(title, options));
});











