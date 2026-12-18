/* ============================================
   FleetAdmin Pro — Módulo de Tarifario, Disponibilidad y Central de Despacho
   Paridad 100% Web y Android Capacitor
   - Tarifario configurable (Solo Administrador)
   - Estado de disponibilidad del conductor (Disponible / En viaje / Desconectado-Pausa)
   - Central de despacho con geocodificación, cálculo km/precio, selector de chofer cercano y seguimiento en vivo
   - Alerta visual + sonora en tiempo real al conductor con Aceptar / Rechazar / Iniciar / Finalizar
   ============================================ */

const DispatchModule = (() => {
    let _driverTripsRef = null;
    let _adminTripsRef = null;
    let _lastAlertedTripId = null;
    let _driverAliases = new Set();
    let _cachedPassengers = [];
    let _cachedDrivers = [];
    let _cachedQuote = null;
    let _currentAvailability = localStorage.getItem('driver_availability_state') || 'disponible';

    function _getApiBaseUrl() {
        try {
            if (typeof window !== 'undefined' && window.location) {
                const proto = window.location.protocol;
                const host = window.location.hostname;
                if (proto === 'file:' || proto === 'capacitor:' || host === 'localhost' || host === '127.0.0.1') {
                    return 'https://fleetadmin-web-nueva.onrender.com';
                }
                return window.location.origin || 'https://fleetadmin-web-nueva.onrender.com';
            }
        } catch (_) {}
        return 'https://fleetadmin-web-nueva.onrender.com';
    }

    function _getFleetId() {
        return (typeof Auth !== 'undefined' && typeof Auth.getFleetId === 'function' && Auth.getFleetId())
            || (typeof DB !== 'undefined' && typeof DB.getFleet === 'function' && DB.getFleet())
            || localStorage.getItem('last_fleet_id')
            || '-OnPd8HaV1VZWBnYQQX7';
    }

    function _escape(str) {
        if (typeof Components !== 'undefined' && typeof Components.escapeHTML === 'function') {
            return Components.escapeHTML(String(str ?? ''));
        }
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function _formatMoney(val) {
        const num = Math.round(Number(val) || 0);
        return '$' + num.toLocaleString('es-AR');
    }

    function _playDispatchChime() {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            const ctx = new AudioCtx();
            const now = ctx.currentTime;
            [660, 880, 1046].forEach((freq, i) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(freq, now + i * 0.14);
                gain.gain.setValueAtTime(0.22, now + i * 0.14);
                gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.28);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now + i * 0.14);
                osc.stop(now + i * 0.14 + 0.3);
            });
        } catch (_) {}
    }

    function _speakDispatchAlert(text) {
        if (!text) return;
        try {
            if (typeof AndroidServices !== 'undefined' && typeof AndroidServices.speak === 'function') {
                AndroidServices.speak(text);
                return;
            }
            if (window.NativeServiceBridge && typeof window.NativeServiceBridge.speak === 'function') {
                window.NativeServiceBridge.speak(text);
                return;
            }
            if (window.speechSynthesis) {
                if (window.speechSynthesis.paused) window.speechSynthesis.resume();
                window.speechSynthesis.cancel();
                const utt = new SpeechSynthesisUtterance(text);
                utt.lang = 'es-AR';
                window.speechSynthesis.speak(utt);
            }
        } catch (_) {}
    }

    // =====================================================
    // 1. CONFIGURACIÓN DE TARIFARIO (SOLO ADMINISTRADOR)
    // =====================================================
    async function renderTariffAdmin() {
        if (typeof Auth === 'undefined' || !Auth.isOwner()) {
            return `<div class="card" style="text-align:center; padding:var(--space-8);"><h3>🔒 Solo Administrador</h3><p>El tarifario solo puede ser configurado por el Administrador.</p></div>`;
        }

        setTimeout(() => loadTariffAdmin(), 40);
        return `
            <div class="mechanic-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
                <div>
                    <h2 style="font-size:var(--font-size-2xl); font-weight:700; margin:0;">💵 Tarifario Configurable</h2>
                    <p style="color:var(--text-secondary); margin-top:4px;">Configurá bajada de bandera, precio por km, tarifa mínima y recargos automáticos.</p>
                </div>
            </div>

            <div class="card" id="tariffFormCard" style="max-width:640px; margin-top:var(--space-4);">
                <div class="repair-form-grid">
                    <div class="form-group">
                        <label class="form-label">Bajada de bandera / Tarifa base ($)</label>
                        <input type="number" class="form-input" id="tarBajada" min="0" step="50" value="1500" oninput="DispatchModule.updateTariffPreview()">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Precio por kilómetro ($/km)</label>
                        <input type="number" class="form-input" id="tarPrecioKm" min="0" step="50" value="900" oninput="DispatchModule.updateTariffPreview()">
                    </div>
                </div>
                <div class="form-group">
                    <label class="form-label">Tarifa mínima ($)</label>
                    <input type="number" class="form-input" id="tarMinima" min="0" step="50" value="2000" oninput="DispatchModule.updateTariffPreview()">
                </div>

                <div style="border-top:1px solid var(--border-color); padding-top:var(--space-4); margin-top:var(--space-3);">
                    <label style="display:flex; align-items:center; gap:10px; cursor:pointer; font-weight:700; margin-bottom:var(--space-3);">
                        <input type="checkbox" id="tarRecargoOn" onchange="DispatchModule.updateTariffPreview()" style="width:18px; height:18px; accent-color:var(--color-primary);">
                        <span>Activar recargo nocturno / fin de semana (opcional)</span>
                    </label>
                    <div class="repair-form-grid">
                        <div class="form-group">
                            <label class="form-label">Porcentaje de recargo (%)</label>
                            <input type="number" class="form-input" id="tarRecargoPct" min="0" max="200" value="20" oninput="DispatchModule.updateTariffPreview()">
                        </div>
                        <div class="form-group" style="display:flex; align-items:flex-end; padding-bottom:8px;">
                            <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.88rem;">
                                <input type="checkbox" id="tarRecargoFinde" checked onchange="DispatchModule.updateTariffPreview()" style="width:18px; height:18px;">
                                <span>Aplicar también sábados y domingos</span>
                            </label>
                        </div>
                    </div>
                    <div class="repair-form-grid">
                        <div class="form-group">
                            <label class="form-label">Franja horaria desde</label>
                            <input type="time" class="form-input" id="tarDesde" value="22:00">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Franja horaria hasta</label>
                            <input type="time" class="form-input" id="tarHasta" value="06:00">
                        </div>
                    </div>
                </div>

                <div id="tariffPreviewBox" style="background:rgba(59,130,246,0.08); border:1px solid rgba(59,130,246,0.3); border-radius:var(--radius-lg); padding:12px; margin:var(--space-4) 0; font-size:0.85rem;"></div>

                <button type="button" class="btn btn-primary btn-block btn-lg" onclick="DispatchModule.saveTariffAdmin()">
                    💾 Guardar Tarifario
                </button>
            </div>
        `;
    }

    async function loadTariffAdmin() {
        try {
            const res = await fetch(`${_getApiBaseUrl()}/api/tariff?fleetId=${encodeURIComponent(_getFleetId())}`);
            const data = await res.json();
            if (!res.ok || !data.ok || !data.tariff) return;
            const t = data.tariff;
            const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
            const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
            setVal('tarBajada', t.bajada_bandera ?? 1500);
            setVal('tarPrecioKm', t.precio_km ?? 900);
            setVal('tarMinima', t.tarifa_minima ?? 2000);
            setChk('tarRecargoOn', t.recargo_habilitado);
            setVal('tarRecargoPct', t.recargo_porcentaje ?? 20);
            setVal('tarDesde', t.recargo_desde || '22:00');
            setVal('tarHasta', t.recargo_hasta || '06:00');
            setChk('tarRecargoFinde', t.recargo_fin_semana !== false);
            updateTariffPreview();
        } catch (_) {}
    }

    function updateTariffPreview() {
        const box = document.getElementById('tariffPreviewBox');
        if (!box) return;
        const bajada = Number(document.getElementById('tarBajada')?.value) || 0;
        const pkm = Number(document.getElementById('tarPrecioKm')?.value) || 0;
        const min = Number(document.getElementById('tarMinima')?.value) || 0;
        const on = Boolean(document.getElementById('tarRecargoOn')?.checked);
        const pct = Number(document.getElementById('tarRecargoPct')?.value) || 0;

        const ex5 = Math.max(min, Math.round(bajada + 5 * pkm));
        const ex5Rec = on ? Math.round(ex5 * (1 + pct / 100)) : ex5;
        box.innerHTML = `
            <strong>📊 Ejemplo de cálculo (viaje de 5 km):</strong>
            Normal: <strong>${_formatMoney(ex5)}</strong>
            ${on ? ` · Con recargo (+${pct}%): <strong>${_formatMoney(ex5Rec)}</strong>` : ''}
        `;
    }

    async function saveTariffAdmin() {
        if (typeof Auth === 'undefined' || !Auth.isOwner()) return;
        try {
            const payload = {
                fleetId: _getFleetId(),
                requesterId: Auth.getUserId(),
                bajada_bandera: Number(document.getElementById('tarBajada')?.value) || 0,
                precio_km: Number(document.getElementById('tarPrecioKm')?.value) || 0,
                tarifa_minima: Number(document.getElementById('tarMinima')?.value) || 0,
                recargo_habilitado: Boolean(document.getElementById('tarRecargoOn')?.checked),
                recargo_porcentaje: Number(document.getElementById('tarRecargoPct')?.value) || 0,
                recargo_desde: document.getElementById('tarDesde')?.value || '22:00',
                recargo_hasta: document.getElementById('tarHasta')?.value || '06:00',
                recargo_fin_semana: Boolean(document.getElementById('tarRecargoFinde')?.checked)
            };
            const res = await fetch(`${_getApiBaseUrl()}/api/tariff`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'Error guardando tarifario');
            Components.showToast('Tarifario guardado correctamente ✅', 'success');
            updateTariffPreview();
        } catch (err) {
            Components.showToast(err.message || 'No se pudo guardar el tarifario', 'danger');
        }
    }

    // =====================================================
    // 2. CENTRAL DE DESPACHO DE VIAJES (SOLO ADMINISTRADOR)
    // =====================================================
    async function renderDispatchAdmin() {
        if (typeof Auth === 'undefined' || !Auth.isOwner()) {
            return `<div class="card" style="text-align:center; padding:var(--space-8);"><h3>🔒 Solo Administrador</h3><p>El despacho de viajes es exclusivo del Administrador.</p></div>`;
        }

        _cachedQuote = null;
        setTimeout(() => loadDispatchAdmin(), 40);
        return `
            <div class="mechanic-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
                <div>
                    <h2 style="font-size:var(--font-size-2xl); font-weight:700; margin:0;">🚕 Central de Despacho de Viajes</h2>
                    <p style="color:var(--text-secondary); margin-top:4px;">Cotizá por mapa/dirección según tarifario, elegí al chofer disponible más cercano y seguí cada viaje en tiempo real.</p>
                </div>
                <div style="display:flex; gap:8px;">
                    <button type="button" class="btn btn-secondary btn-sm" onclick="Router.navigate('tariff')">💵 Tarifario</button>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="DispatchModule.loadDispatchAdmin()">🔄 Actualizar</button>
                </div>
            </div>

            <div class="card" style="margin-top:var(--space-4);">
                <h3 style="margin-bottom:var(--space-4);">📝 Cargar y Despachar Viaje</h3>

                <div class="form-group">
                    <label class="form-label">Pasajero registrado (Módulo Pasajeros) *</label>
                    <select class="form-select" id="dispPassenger">
                        <option value="">Cargando pasajeros...</option>
                    </select>
                </div>

                <div class="repair-form-grid">
                    <div class="form-group">
                        <label class="form-label">📍 Dirección de Origen *</label>
                        <input type="text" class="form-input" id="dispOrigin" placeholder="Ej: Av. Pellegrini y Corrientes, Rosario">
                    </div>
                    <div class="form-group">
                        <label class="form-label">🏁 Dirección de Destino *</label>
                        <input type="text" class="form-input" id="dispDest" placeholder="Ej: Terminal Mariano Moreno, Rosario">
                    </div>
                </div>

                <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-bottom:var(--space-4);">
                    <button type="button" class="btn btn-secondary" id="btnQuoteDispatch" onclick="DispatchModule.quoteTrip()">
                        🧮 Calcular km y precio sugerido
                    </button>
                    <div id="dispQuoteInfo" style="font-size:0.85rem; color:var(--text-secondary);"></div>
                </div>

                <div class="repair-form-grid">
                    <div class="form-group">
                        <label class="form-label">📏 Kilómetros estimados</label>
                        <input type="number" class="form-input" id="dispKm" step="0.1" min="0" value="0">
                    </div>
                    <div class="form-group">
                        <label class="form-label">💵 Precio del viaje ($) — Editable</label>
                        <input type="number" class="form-input" id="dispPrice" step="50" min="0" value="2000">
                    </div>
                </div>

                <div class="form-group">
                    <label class="form-label">🚕 Conductor Disponible (ordenados por disponibilidad y cercanía por GPS) *</label>
                    <select class="form-select" id="dispDriver">
                        <option value="">Cargando conductores...</option>
                    </select>
                </div>

                <button type="button" class="btn btn-primary btn-block btn-lg" id="btnSubmitDispatch" onclick="DispatchModule.submitDispatchTrip()">
                    🚀 Despachar viaje
                </button>
            </div>

            <div class="dashboard-section" style="margin-top:var(--space-6);">
                <div class="dashboard-section-title">📡 Viajes en Tiempo Real</div>
                <div id="dispTripsRealtimeList">
                    <div style="text-align:center; padding:var(--space-6); color:var(--text-secondary);">Cargando viajes...</div>
                </div>
            </div>
        `;
    }

    async function loadDispatchAdmin() {
        if (typeof Auth === 'undefined' || !Auth.isOwner()) return;
        const fleetId = _getFleetId();
        const requesterId = Auth.getUserId();

        try {
            const [passRes, drvRes] = await Promise.all([
                fetch(`${_getApiBaseUrl()}/api/passengers?fleetId=${encodeURIComponent(fleetId)}&requesterId=${encodeURIComponent(requesterId || '')}`),
                fetch(`${_getApiBaseUrl()}/api/dispatch/drivers?fleetId=${encodeURIComponent(fleetId)}&requesterId=${encodeURIComponent(requesterId || '')}`)
            ]);
            const passData = await passRes.json();
            const drvData = await drvRes.json();

            _cachedPassengers = (passData.ok && Array.isArray(passData.passengers))
                ? passData.passengers.filter(p => p.estado !== 'bloqueado')
                : [];
            _cachedDrivers = (drvData.ok && Array.isArray(drvData.drivers)) ? drvData.drivers : [];

            _populateDispatchSelectors();
            _startAdminTripsListener();
        } catch (err) {
            Components.showToast('Error cargando central de despacho: ' + err.message, 'danger');
        }
    }

    function _populateDispatchSelectors() {
        const pSel = document.getElementById('dispPassenger');
        if (pSel) {
            if (!_cachedPassengers.length) {
                pSel.innerHTML = `<option value="">Sin pasajeros registrados habilitados</option>`;
            } else {
                pSel.innerHTML = `<option value="">-- Seleccionar pasajero --</option>` + _cachedPassengers.map(p => {
                    const tag = p.estado === 'cliente_seguro' ? 'Cliente Seguro ✅' : 'Pendiente revisión ⏳';
                    const name = p.nombre_completo || `${p.nombre || ''} ${p.apellido || ''}`.trim() || 'Pasajero';
                    return `<option value="${_escape(p.id)}">${_escape(name)} (${tag})</option>`;
                }).join('');
            }
        }

        const dSel = document.getElementById('dispDriver');
        if (dSel) {
            if (!_cachedDrivers.length) {
                dSel.innerHTML = `<option value="">Sin conductores registrados</option>`;
            } else {
                dSel.innerHTML = `<option value="">-- Seleccionar conductor --</option>` + _cachedDrivers.map(d => {
                    const badge = d.availability === 'disponible' ? '🟢 DISPONIBLE' : (d.availability === 'en_viaje' ? '🔵 EN VIAJE' : '⚫ PAUSA/DESC.');
                    const distTxt = d.distanceToOriginKm !== null ? ` · a ${d.distanceToOriginKm} km` : '';
                    return `<option value="${_escape(d.id)}" data-name="${_escape(d.name)}">${badge} — ${_escape(d.name)}${distTxt}</option>`;
                }).join('');
            }
        }
    }

    async function quoteTrip() {
        const originAddress = document.getElementById('dispOrigin')?.value.trim();
        const destAddress = document.getElementById('dispDest')?.value.trim();
        const infoEl = document.getElementById('dispQuoteInfo');
        const btn = document.getElementById('btnQuoteDispatch');

        if (!originAddress || !destAddress) {
            Components.showToast('Ingresá Origen y Destino para calcular.', 'warning');
            return;
        }

        try {
            if (btn) { btn.disabled = true; btn.textContent = '⏳ Geocodificando y cotizando...'; }
            const res = await fetch(`${_getApiBaseUrl()}/api/dispatch/quote`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fleetId: _getFleetId(),
                    originAddress,
                    destAddress
                })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo cotizar el viaje');

            _cachedQuote = data;
            const kmInput = document.getElementById('dispKm');
            const priceInput = document.getElementById('dispPrice');
            if (kmInput) kmInput.value = data.distanceKm;
            if (priceInput) priceInput.value = data.suggestedPrice;

            if (infoEl) {
                const surText = data.surchargeApplied ? ` (incluye recargo +${data.surchargePercent}%)` : '';
                infoEl.innerHTML = `✅ Ruta estimada: <strong>${data.distanceKm} km</strong> · Sugerido: <strong>${_formatMoney(data.suggestedPrice)}</strong>${surText}`;
            }

            // Reordenar conductores por cercanía al origen geocodificado
            if (data.originGeo && data.originGeo.lat && data.originGeo.lng) {
                const drvRes = await fetch(`${_getApiBaseUrl()}/api/dispatch/drivers?fleetId=${encodeURIComponent(_getFleetId())}&requesterId=${encodeURIComponent(Auth.getUserId() || '')}&originLat=${data.originGeo.lat}&originLng=${data.originGeo.lng}`);
                const drvData = await drvRes.json();
                if (drvData.ok && Array.isArray(drvData.drivers)) {
                    _cachedDrivers = drvData.drivers;
                    _populateDispatchSelectors();
                }
            }
        } catch (err) {
            Components.showToast(err.message || 'Error cotizando viaje', 'danger');
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = '🧮 Calcular km y precio sugerido'; }
        }
    }

    async function submitDispatchTrip() {
        if (typeof Auth === 'undefined' || !Auth.isOwner()) return;
        const passengerId = document.getElementById('dispPassenger')?.value;
        const origin = document.getElementById('dispOrigin')?.value.trim();
        const dest = document.getElementById('dispDest')?.value.trim();
        const distanceKm = Number(document.getElementById('dispKm')?.value) || 0;
        const precioEstimado = Number(document.getElementById('dispPrice')?.value) || 0;
        const drvSel = document.getElementById('dispDriver');
        const driverId = drvSel ? drvSel.value : '';
        const driverName = drvSel && drvSel.selectedOptions[0] ? (drvSel.selectedOptions[0].dataset.name || 'Conductor') : 'Conductor';

        if (!passengerId || !origin || !dest || !driverId) {
            Components.showToast('Completá pasajero, origen, destino y conductor.', 'danger');
            return;
        }

        const btn = document.getElementById('btnSubmitDispatch');
        try {
            if (btn) { btn.disabled = true; btn.textContent = '⏳ Despachando...'; }
            const res = await fetch(`${_getApiBaseUrl()}/api/dispatch/trips`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fleetId: _getFleetId(),
                    requesterId: Auth.getUserId(),
                    passengerId,
                    driverId,
                    driverName,
                    origen: origin,
                    destino: dest,
                    originLat: _cachedQuote?.originGeo?.lat ?? null,
                    originLng: _cachedQuote?.originGeo?.lng ?? null,
                    destLat: _cachedQuote?.destGeo?.lat ?? null,
                    destLng: _cachedQuote?.destGeo?.lng ?? null,
                    distanceKm,
                    precioSugerido: _cachedQuote?.suggestedPrice ?? precioEstimado,
                    precioEstimado
                })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo despachar el viaje');

            Components.showToast(`Viaje despachado a ${driverName} ✅`, 'success');
            if (document.getElementById('dispOrigin')) document.getElementById('dispOrigin').value = '';
            if (document.getElementById('dispDest')) document.getElementById('dispDest').value = '';
            if (document.getElementById('dispQuoteInfo')) document.getElementById('dispQuoteInfo').textContent = '';
            _cachedQuote = null;
        } catch (err) {
            Components.showToast(err.message || 'Error despachando viaje', 'danger');
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = '🚀 Despachar viaje'; }
        }
    }

    function _startAdminTripsListener() {
        if (typeof firebase === 'undefined') return;
        const fleetId = _getFleetId();
        if (_adminTripsRef) {
            try { _adminTripsRef.off('value'); } catch (_) {}
            _adminTripsRef = null;
        }
        _adminTripsRef = firebase.database().ref(`fleets/${fleetId}/passenger_trips`).limitToLast(50);
        _adminTripsRef.on('value', (snap) => {
            const container = document.getElementById('dispTripsRealtimeList');
            if (!container) return;
            const raw = snap.val() || {};
            const trips = Object.entries(raw).map(([id, t]) => ({ ...t, id: (t && t.id) || id }))
                .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

            if (!trips.length) {
                container.innerHTML = Components.renderEmptyState('🚕', 'Sin viajes despachados', 'Los viajes que despaches aparecerán aquí en tiempo real.');
                return;
            }

            const statusLabels = {
                pendiente_aceptacion: { text: 'Pendiente de aceptación', bg: 'rgba(245,158,11,0.16)', color: '#fbbf24' },
                en_camino: { text: 'En camino', bg: 'rgba(59,130,246,0.18)', color: '#60a5fa' },
                llego_encuentro: { text: 'Chofer en punto de encuentro', bg: 'rgba(16,185,129,0.2)', color: '#34d399' },
                en_viaje: { text: 'En viaje', bg: 'rgba(14,165,233,0.2)', color: '#38bdf8' },
                active: { text: 'En curso', bg: 'rgba(59,130,246,0.18)', color: '#60a5fa' },
                finalizado: { text: 'Finalizado', bg: 'rgba(16,185,129,0.16)', color: '#34d399' },
                completed: { text: 'Finalizado', bg: 'rgba(16,185,129,0.16)', color: '#34d399' },
                cancelado: { text: 'Cancelado', bg: 'rgba(239,68,68,0.16)', color: '#f87171' }
            };

            container.innerHTML = `<div class="vehicle-cards">${trips.map(t => {
                const st = statusLabels[t.status] || { text: _escape(t.status || '-'), bg: 'rgba(148,163,184,0.16)', color: '#cbd5e1' };
                const isOpen = ['pendiente_aceptacion', 'en_camino', 'llego_encuentro', 'en_viaje', 'active'].includes(t.status);
                const passBadge = t.passengerStatus === 'cliente_seguro' ? ' · Cliente Seguro ✅' : '';
                const sourceTag = t.source === 'passenger_self_request' ? ' · 📱 App Pasajero' : '';
                const payTag = t.paymentMethod === 'transferencia_mp' ? '📲 MP/Transf.' : (t.paymentMethod === 'efectivo' ? '💵 Efectivo' : '');
                return `
                    <div class="vehicle-card">
                        <div class="vehicle-card-header" style="align-items:flex-start;">
                            <div>
                                <div class="vehicle-name">🙋 ${_escape(t.passengerName || 'Pasajero')}${passBadge}</div>
                                <div style="font-size:0.8rem; color:var(--text-secondary);">🚕 Chofer: <strong>${_escape(t.driverName || '-')}</strong>${sourceTag}</div>
                            </div>
                            <span style="background:${st.bg}; color:${st.color}; padding:4px 10px; border-radius:999px; font-size:0.74rem; font-weight:800;">${st.text}</span>
                        </div>
                        <div style="font-size:0.84rem; color:var(--text-secondary); margin:var(--space-3) 0;">
                            <div>📍 <strong>Origen:</strong> ${_escape(t.origen || '-')}</div>
                            <div>🏁 <strong>Destino:</strong> ${_escape(t.destino || '-')}</div>
                            <div>💵 <strong>Precio:</strong> ${_formatMoney(t.precioEstimado)} ${t.distanceKm ? `(${t.distanceKm} km)` : ''} ${payTag ? `· ${payTag}` : ''}</div>
                            ${t.motivo_rechazo ? `<div style="color:#f87171; margin-top:4px;">Motivo: ${_escape(t.motivo_rechazo)}</div>` : ''}
                        </div>
                        ${isOpen ? `
                        <div style="display:flex; gap:8px;">
                            <button type="button" class="btn btn-secondary btn-sm" style="flex:1;" onclick="DispatchModule.adminUpdateTripStatus('${_escape(t.id)}', 'finalizado')">🏁 Finalizar</button>
                            <button type="button" class="btn btn-danger btn-sm" style="flex:1;" onclick="DispatchModule.adminUpdateTripStatus('${_escape(t.id)}', 'cancelado')">✖ Cancelar</button>
                        </div>` : ''}
                    </div>
                `;
            }).join('')}</div>`;
        });
    }

    async function adminUpdateTripStatus(tripId, status) {
        try {
            const res = await fetch(`${_getApiBaseUrl()}/api/dispatch/trips/${encodeURIComponent(tripId)}/status`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ fleetId: _getFleetId(), status })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'Error actualizando viaje');
            Components.showToast(`Viaje marcado como ${status}.`, 'info');
        } catch (err) {
            Components.showToast(err.message || 'Error actualizando viaje', 'danger');
        }
    }

    // =====================================================
    // 3. DISPONIBILIDAD Y RECEPCIÓN PARA CONDUCTOR (Web & Android)
    // =====================================================
    function renderAvailabilitySelector() {
        const cur = _currentAvailability || 'disponible';
        const btnStyle = (key, activeBg, activeBorder, activeColor) => {
            const active = cur === key;
            return active
                ? `background:${activeBg}; border:2px solid ${activeBorder}; color:${activeColor}; font-weight:800;`
                : `background:var(--bg-tertiary); border:1px solid var(--border-color); color:var(--text-secondary); font-weight:600; opacity:0.8;`;
        };
        return `
            <div class="card" id="driverAvailabilityCard" style="margin-bottom:var(--space-4); padding:12px 14px;">
                <div style="font-size:0.78rem; font-weight:800; text-transform:uppercase; letter-spacing:0.5px; color:var(--text-secondary); margin-bottom:8px;">
                    🚦 Tu Disponibilidad para Viajes
                </div>
                <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:8px;">
                    <button type="button" class="btn btn-sm" onclick="DispatchModule.setDriverAvailability('disponible')"
                        style="${btnStyle('disponible', 'rgba(16,185,129,0.2)', '#10b981', '#34d399')} padding:10px 6px; border-radius:10px; font-size:0.78rem;">
                        🟢 Disponible
                    </button>
                    <button type="button" class="btn btn-sm" onclick="DispatchModule.setDriverAvailability('en_viaje')"
                        style="${btnStyle('en_viaje', 'rgba(59,130,246,0.22)', '#3b82f6', '#60a5fa')} padding:10px 6px; border-radius:10px; font-size:0.78rem;">
                        🔵 En viaje
                    </button>
                    <button type="button" class="btn btn-sm" onclick="DispatchModule.setDriverAvailability('desconectado')"
                        style="${btnStyle('desconectado', 'rgba(100,116,139,0.25)', '#94a3b8', '#e2e8f0')} padding:10px 6px; border-radius:10px; font-size:0.78rem;">
                        ⚫ Pausa / Desc.
                    </button>
                </div>
            </div>
        `;
    }

    async function setDriverAvailability(nextAvail) {
        _currentAvailability = nextAvail;
        localStorage.setItem('driver_availability_state', nextAvail);
        const slot = document.getElementById('driverAvailabilitySlot');
        if (slot) slot.innerHTML = renderAvailabilitySelector();

        try {
            const driverId = typeof Auth !== 'undefined' ? Auth.getUserId() : null;
            if (!driverId) return;
            await fetch(`${_getApiBaseUrl()}/api/driver/availability`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fleetId: _getFleetId(),
                    driverId,
                    driverName: Auth.getUserName ? Auth.getUserName() : 'Conductor',
                    availability: nextAvail
                })
            });
            const labelMap = { disponible: '🟢 Disponible', en_viaje: '🔵 En viaje', desconectado: '⚫ Desconectado / Pausa' };
            if (typeof Components !== 'undefined') Components.showToast(`Estado actualizado: ${labelMap[nextAvail] || nextAvail}`, 'info');
        } catch (_) {}
    }

    async function _buildDriverAliases() {
        const set = new Set();
        if (typeof Auth === 'undefined' || !Auth.isLoggedIn()) return set;
        const u = Auth.getUser();
        [Auth.getUserId(), u?.id, u?.globalId, u?.fleetUserId].filter(Boolean).forEach(x => set.add(String(x)));
        if (typeof Auth.getFleetUserRecord === 'function') {
            try {
                const rec = await Auth.getFleetUserRecord();
                if (rec?.id) set.add(String(rec.id));
                if (rec?.globalId) set.add(String(rec.globalId));
            } catch (_) {}
        }
        return set;
    }

    async function startDriverDispatchListener() {
        if (typeof Auth === 'undefined' || !Auth.isLoggedIn() || Auth.isMechanic()) return;
        const isDriverCapable = Auth.isDriver() || (typeof Auth.hasDriverCapability === 'function' && Auth.hasDriverCapability());
        if (!isDriverCapable || typeof firebase === 'undefined') return;

        _driverAliases = await _buildDriverAliases();
        const fleetId = _getFleetId();

        if (_driverTripsRef) {
            try { _driverTripsRef.off('value'); } catch (_) {}
            _driverTripsRef = null;
        }

        _driverTripsRef = firebase.database().ref(`fleets/${fleetId}/passenger_trips`).limitToLast(40);
        _driverTripsRef.on('value', async (snap) => {
            const raw = snap.val() || {};
            const activeStates = new Set(['pendiente_aceptacion', 'en_camino', 'llego_encuentro', 'en_viaje', 'active', 'assigned', 'in_progress']);
            let myTrip = null;
            for (const [tid, t] of Object.entries(raw)) {
                if (!t || typeof t !== 'object') continue;
                if (!activeStates.has(String(t.status || ''))) continue;
                if (_driverAliases.has(String(t.driverId || ''))) {
                    myTrip = { ...t, id: t.id || tid };
                    break;
                }
            }

            if (myTrip && myTrip.status === 'pendiente_aceptacion' && _lastAlertedTripId !== myTrip.id) {
                _lastAlertedTripId = myTrip.id;
                await _showIncomingDispatchAlert(myTrip);
            } else if (!myTrip) {
                _closeIncomingDispatchAlert();
            }

            // Refrescar tarjeta en pantalla de Turno si está visible
            if (document.getElementById('driverAssignedPassengerBox')) {
                hydrateDriverTripPanel('driverAssignedPassengerBox');
            }
        });
    }

    function stopDriverDispatchListener() {
        if (_driverTripsRef) {
            try { _driverTripsRef.off('value'); } catch (_) {}
            _driverTripsRef = null;
        }
        if (_adminTripsRef) {
            try { _adminTripsRef.off('value'); } catch (_) {}
            _adminTripsRef = null;
        }
        _closeIncomingDispatchAlert();
    }

    async function _showIncomingDispatchAlert(trip) {
        _playDispatchChime();
        _speakDispatchAlert(`Nuevo viaje asignado. Origen: ${trip.origen}. Destino: ${trip.destino}. Precio estimado: ${Math.round(Number(trip.precioEstimado) || 0)} pesos.`);

        let safePass = null;
        try {
            const res = await fetch(`${_getApiBaseUrl()}/api/driver/active-passenger?fleetId=${encodeURIComponent(_getFleetId())}&driverId=${encodeURIComponent(Auth.getUserId() || '')}`);
            const data = await res.json();
            if (data && data.ok && data.passenger) safePass = data.passenger;
        } catch (_) {}

        _closeIncomingDispatchAlert();
        const modal = document.createElement('div');
        modal.id = 'driverDispatchIncomingModal';
        modal.style.cssText = 'position:fixed; inset:0; z-index:2147483645; background:rgba(2,6,23,0.84); backdrop-filter:blur(6px); display:flex; align-items:center; justify-content:center; padding:16px;';

        const passHtml = safePass ? `
            <div style="display:flex; align-items:center; gap:12px; background:rgba(16,185,129,0.1); border:1px solid rgba(16,185,129,0.35); border-radius:12px; padding:10px; margin-bottom:14px;">
                ${(safePass.autoriza_selfie_chofer && safePass.selfie)
                    ? `<img src="${_escape(safePass.selfie)}" style="width:56px; height:56px; border-radius:50%; object-fit:cover; border:2px solid #34d399;">`
                    : `<div style="width:56px; height:56px; border-radius:50%; background:#1e293b; display:flex; align-items:center; justify-content:center; font-size:1.5rem;">🙋</div>`}
                <div>
                    <div style="font-weight:800; color:#f8fafc; font-size:1rem;">${_escape(safePass.nombre)}</div>
                    <div style="font-size:0.78rem; color:#34d399; font-weight:700;">${safePass.cliente_seguro ? 'Cliente Seguro ✅' : 'Verificación en curso'}</div>
                </div>
            </div>
        ` : '';

        const payLabel = trip.paymentMethod === 'transferencia_mp' ? '📲 Transferencia / Mercado Pago' : '💵 Efectivo';
        const hasTimer = Boolean(trip.offerExpiresAt);
        modal.innerHTML = `
            <div style="width:100%; max-width:420px; background:#0f172a; color:#f8fafc; border:2px solid #3b82f6; border-radius:18px; padding:20px; box-shadow:0 20px 50px rgba(0,0,0,0.65);">
                <div style="text-align:center; margin-bottom:12px;">
                    <div style="font-size:2.3rem;">🚕</div>
                    <h3 style="margin:4px 0; font-size:1.25rem; font-weight:800; color:#60a5fa;">¡NUEVO VIAJE ASIGNADO!</h3>
                    ${hasTimer ? `<div id="dispatchOfferTimerBadge" style="display:inline-block; margin-top:4px; background:rgba(245,158,11,0.2); color:#fbbf24; padding:3px 10px; border-radius:999px; font-size:0.78rem; font-weight:800;">⏱️ Respondé en 30s</div>` : ''}
                </div>
                ${passHtml}
                <div style="background:rgba(255,255,255,0.05); border-radius:12px; padding:12px; font-size:0.9rem; margin-bottom:16px; display:flex; flex-direction:column; gap:6px;">
                    <div>📍 <strong>Origen:</strong> ${_escape(trip.origen)}</div>
                    <div>🏁 <strong>Destino:</strong> ${_escape(trip.destino)}</div>
                    <div>💵 <strong>Precio estimado:</strong> <span style="color:#34d399; font-weight:800; font-size:1.05rem;">${_formatMoney(trip.precioEstimado)}</span> ${trip.distanceKm ? `(${trip.distanceKm} km)` : ''}</div>
                    <div>💳 <strong>Pago:</strong> ${payLabel}</div>
                </div>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
                    <button type="button" class="btn btn-danger btn-lg" onclick="DispatchModule.respondToTrip('${_escape(trip.id)}', 'reject')">❌ Rechazar</button>
                    <button type="button" class="btn btn-primary btn-lg" style="background:#10b981; border-color:#10b981;" onclick="DispatchModule.respondToTrip('${_escape(trip.id)}', 'accept')">✅ Aceptar</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        if (hasTimer) {
            if (modal._countdownTimer) clearInterval(modal._countdownTimer);
            const updateBadge = () => {
                const badge = document.getElementById('dispatchOfferTimerBadge');
                if (!badge) { clearInterval(modal._countdownTimer); return; }
                const left = Math.max(0, Math.ceil((Number(trip.offerExpiresAt) - Date.now()) / 1000));
                badge.textContent = left > 0 ? `⏱️ Respondé en ${left}s` : '⏱️ Tiempo agotado — reasignando...';
                if (left <= 0) clearInterval(modal._countdownTimer);
            };
            updateBadge();
            modal._countdownTimer = setInterval(updateBadge, 1000);
        }
    }

    function _closeIncomingDispatchAlert() {
        const existing = document.getElementById('driverDispatchIncomingModal');
        if (existing) {
            if (existing._countdownTimer) clearInterval(existing._countdownTimer);
            existing.remove();
        }
    }

    async function respondToTrip(tripId, action) {
        try {
            const driverId = typeof Auth !== 'undefined' ? Auth.getUserId() : '';
            const res = await fetch(`${_getApiBaseUrl()}/api/dispatch/trips/${encodeURIComponent(tripId)}/respond`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fleetId: _getFleetId(),
                    driverId,
                    action
                })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo responder al viaje');
            _closeIncomingDispatchAlert();
            if (action === 'accept') {
                _currentAvailability = 'en_viaje';
                localStorage.setItem('driver_availability_state', 'en_viaje');
                Components.showToast('Viaje aceptado ✅ Estado cambiado a En viaje.', 'success');
            } else {
                _currentAvailability = 'disponible';
                localStorage.setItem('driver_availability_state', 'disponible');
                Components.showToast('Viaje rechazado. Seguís Disponible.', 'info');
            }
            const availSlot = document.getElementById('driverAvailabilitySlot');
            if (availSlot) availSlot.innerHTML = renderAvailabilitySelector();
            hydrateDriverTripPanel('driverAssignedPassengerBox');
        } catch (err) {
            Components.showToast(err.message || 'Error respondiendo viaje', 'danger');
        }
    }

    async function updateDriverTripStatus(tripId, nextStatus) {
        try {
            const driverId = typeof Auth !== 'undefined' ? Auth.getUserId() : '';
            const res = await fetch(`${_getApiBaseUrl()}/api/dispatch/trips/${encodeURIComponent(tripId)}/status`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fleetId: _getFleetId(),
                    driverId,
                    status: nextStatus
                })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'Error actualizando viaje');

            if (nextStatus === 'finalizado' || nextStatus === 'cancelado') {
                _currentAvailability = 'disponible';
                localStorage.setItem('driver_availability_state', 'disponible');
                Components.showToast(nextStatus === 'finalizado' ? 'Viaje finalizado ✅ Selfie ocultada y estado Disponible.' : 'Viaje cancelado.', 'info');
            } else if (nextStatus === 'llego_encuentro') {
                Components.showToast('Pasajero avisado: llegaste al punto de encuentro 📍', 'success');
            } else {
                Components.showToast('Viaje iniciado 🚗', 'success');
            }
            const availSlot = document.getElementById('driverAvailabilitySlot');
            if (availSlot) availSlot.innerHTML = renderAvailabilitySelector();
            hydrateDriverTripPanel('driverAssignedPassengerBox');
        } catch (err) {
            Components.showToast(err.message || 'Error actualizando estado del viaje', 'danger');
        }
    }

    async function hydrateDriverTripPanel(containerId = 'driverAssignedPassengerBox') {
        const container = document.getElementById(containerId);
        if (!container) return;
        if (typeof Auth === 'undefined' || !Auth.isLoggedIn() || Auth.isMechanic()) {
            container.innerHTML = '';
            return;
        }
        const driverId = Auth.getUserId();
        if (!driverId) {
            container.innerHTML = '';
            return;
        }

        try {
            const res = await fetch(`${_getApiBaseUrl()}/api/driver/active-passenger?fleetId=${encodeURIComponent(_getFleetId())}&driverId=${encodeURIComponent(driverId)}`);
            const data = await res.json();
            if (!res.ok || !data.ok || !data.hasActiveTrip || !data.passenger) {
                container.innerHTML = '';
                return;
            }

            const p = data.passenger;
            const t = data.trip || {};
            const badge = p.cliente_seguro
                ? `<span style="display:inline-flex; align-items:center; gap:4px; background:rgba(16,185,129,0.18); color:#34d399; border:1px solid rgba(16,185,129,0.45); padding:3px 10px; border-radius:999px; font-size:0.75rem; font-weight:800;">Cliente Seguro ✅</span>`
                : `<span style="display:inline-flex; align-items:center; gap:4px; background:rgba(245,158,11,0.18); color:#fbbf24; border:1px solid rgba(245,158,11,0.45); padding:3px 10px; border-radius:999px; font-size:0.75rem; font-weight:800;">Verificación en revisión</span>`;

            const selfieHtml = (p.autoriza_selfie_chofer && p.selfie)
                ? `<img src="${_escape(p.selfie)}" alt="Selfie pasajero" style="width:72px; height:72px; border-radius:50%; object-fit:cover; border:2px solid #34d399; flex-shrink:0;">`
                : `<div style="width:72px; height:72px; border-radius:50%; background:var(--bg-tertiary); display:flex; align-items:center; justify-content:center; font-size:1.8rem; flex-shrink:0;">🙋</div>`;

            let actionsHtml = '';
            if (t.status === 'pendiente_aceptacion') {
                actionsHtml = `
                    <button type="button" class="btn btn-danger btn-sm" onclick="DispatchModule.respondToTrip('${_escape(t.id)}', 'reject')">❌ Rechazar</button>
                    <button type="button" class="btn btn-primary btn-sm" style="background:#10b981; border-color:#10b981;" onclick="DispatchModule.respondToTrip('${_escape(t.id)}', 'accept')">✅ Aceptar Viaje</button>
                `;
            } else if (t.status === 'en_camino' || t.status === 'active' || t.status === 'assigned') {
                actionsHtml = `
                    <button type="button" class="btn btn-secondary btn-sm" style="border-color:#10b981; color:#34d399;" onclick="DispatchModule.updateDriverTripStatus('${_escape(t.id)}', 'llego_encuentro')">📍 Llegué al punto</button>
                    <button type="button" class="btn btn-primary btn-sm" onclick="DispatchModule.updateDriverTripStatus('${_escape(t.id)}', 'en_viaje')">🚗 Iniciar Viaje</button>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="DispatchModule.updateDriverTripStatus('${_escape(t.id)}', 'finalizado')">🏁 Finalizar</button>
                `;
            } else if (t.status === 'llego_encuentro') {
                actionsHtml = `
                    <button type="button" class="btn btn-primary btn-sm" onclick="DispatchModule.updateDriverTripStatus('${_escape(t.id)}', 'en_viaje')">🚗 Iniciar Viaje</button>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="DispatchModule.updateDriverTripStatus('${_escape(t.id)}', 'finalizado')">🏁 Finalizar</button>
                `;
            } else {
                actionsHtml = `
                    <button type="button" class="btn btn-primary btn-sm" style="background:#10b981; border-color:#10b981;" onclick="DispatchModule.updateDriverTripStatus('${_escape(t.id)}', 'finalizado')">🏁 Finalizar Viaje</button>
                `;
            }

            const statusTitles = {
                pendiente_aceptacion: '⏳ Viaje pendiente de aceptación',
                en_camino: '🚕 En camino a buscar al pasajero',
                llego_encuentro: '📍 Esperando al pasajero en punto de encuentro',
                en_viaje: '🚗 Viaje en curso',
                active: '🚕 Viaje activo'
            };

            container.innerHTML = `
                <div class="card" style="margin-bottom:var(--space-4); border:1.5px solid rgba(59,130,246,0.45); background:linear-gradient(135deg, rgba(59,130,246,0.1), rgba(16,185,129,0.06));">
                    <div style="font-size:0.75rem; font-weight:800; color:#60a5fa; text-transform:uppercase; margin-bottom:8px;">
                        ${statusTitles[t.status] || '🚕 Viaje Asignado'}
                    </div>
                    <div style="display:flex; align-items:center; gap:14px;">
                        ${selfieHtml}
                        <div style="flex:1; min-width:0;">
                            <div style="font-size:1.1rem; font-weight:800; color:var(--text-primary); margin-bottom:2px;">${_escape(p.nombre)}</div>
                            ${badge}
                            ${t.origen ? `<div style="font-size:0.8rem; color:var(--text-secondary); margin-top:6px;">📍 <strong>Origen:</strong> ${_escape(t.origen)}</div>` : ''}
                            ${t.destino ? `<div style="font-size:0.8rem; color:var(--text-secondary);">🏁 <strong>Destino:</strong> ${_escape(t.destino)}</div>` : ''}
                            ${t.precioEstimado ? `<div style="font-size:0.84rem; color:#34d399; font-weight:800; margin-top:2px;">💵 Precio estimado: ${_formatMoney(t.precioEstimado)} ${t.distanceKm ? `(${t.distanceKm} km)` : ''}</div>` : ''}
                        </div>
                    </div>
                    <div style="display:flex; justify-content:flex-end; gap:8px; flex-wrap:wrap; margin-top:10px; padding-top:8px; border-top:1px solid var(--border-color);">
                        ${actionsHtml}
                    </div>
                </div>
            `;
        } catch (_) {
            container.innerHTML = '';
        }
    }

    return {
        renderTariffAdmin,
        loadTariffAdmin,
        updateTariffPreview,
        saveTariffAdmin,
        renderDispatchAdmin,
        loadDispatchAdmin,
        quoteTrip,
        submitDispatchTrip,
        adminUpdateTripStatus,
        renderAvailabilitySelector,
        setDriverAvailability,
        startDriverDispatchListener,
        stopDriverDispatchListener,
        respondToTrip,
        updateDriverTripStatus,
        hydrateDriverTripPanel
    };
})();
