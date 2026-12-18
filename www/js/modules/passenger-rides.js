/* ============================================
   FleetAdmin Pro — Módulo Autónomo de Pasajero (Punto 3)
   - Acceso exclusivo rol "passenger" (aislamiento total de flota/admin/chofer/mecánico)
   - Bloqueo obligatorio para cuentas en pendiente_revision o bloqueado
   - Pedido estilo Uber: mapa interactivo con GPS de origen, autocompletado de destino,
     ruta trazada, km, tiempo, tarifa estimada y método de pago (Efectivo / Transferencia MP)
   - Autoasignación GPS + cascada cada 30s + seguimiento en vivo + "Mis Viajes"
   ============================================ */

const PassengerRidesModule = (() => {
    let _map = null;
    let _originMarker = null;
    let _destMarker = null;
    let _driverMarker = null;
    let _mapReady = false;
    let _pollTimer = null;
    let _suggestTimer = null;

    let _profile = null;
    let _origin = { lat: -32.9468, lng: -60.6393, address: 'Mi ubicación actual (Rosario)' };
    let _dest = { lat: null, lng: null, address: '' };
    let _quote = null;
    let _paymentMethod = 'efectivo';
    let _activeTrip = null;
    let _activeDriver = null;
    let _lastTrackedTripId = null;
    let _completedSummaryTrip = null;
    let _pickOriginMode = false;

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
        return (typeof Auth !== 'undefined' && Auth.getFleetId && Auth.getFleetId())
            || (typeof DB !== 'undefined' && DB.getFleet && DB.getFleet())
            || localStorage.getItem('last_fleet_id')
            || '-OnPd8HaV1VZWBnYQQX7';
    }

    function _escape(str) {
        if (typeof Components !== 'undefined' && Components.escapeHTML) {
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
        const n = Math.round(Number(val) || 0);
        return '$' + n.toLocaleString('es-AR');
    }

    function _buildPassengerIdentityQuery() {
        const u = (typeof Auth !== 'undefined' && Auth.getUser) ? (Auth.getUser() || {}) : {};
        const fleetId = _getFleetId();
        const params = new URLSearchParams({
            fleetId,
            userId: String(u.globalId || u.id || ''),
            passengerId: String(u.passengerId || ''),
            whatsapp: String(u.whatsapp || ''),
            dni: String(u.dni || '')
        });
        return params.toString();
    }

    function cleanup() {
        if (_pollTimer) {
            clearInterval(_pollTimer);
            _pollTimer = null;
        }
        if (_suggestTimer) {
            clearTimeout(_suggestTimer);
            _suggestTimer = null;
        }
        if (_originMarker) { try { _originMarker.remove(); } catch (_) {} _originMarker = null; }
        if (_destMarker) { try { _destMarker.remove(); } catch (_) {} _destMarker = null; }
        if (_driverMarker) { try { _driverMarker.remove(); } catch (_) {} _driverMarker = null; }
        if (_map) {
            try { _map.remove(); } catch (_) {}
            _map = null;
        }
        _mapReady = false;
        _pickOriginMode = false;
    }

    // =====================================================
    // 1. RENDER PRINCIPAL: PEDIDO DE VIAJE / ESTADO DE VERIFICACIÓN
    // =====================================================
    function renderRideRequest() {
        return `
            <div class="passenger-ride-shell" id="passengerRideShell" style="max-width:960px; margin:0 auto;">
                <div id="passengerGateArea">
                    <div class="card" style="text-align:center; padding:var(--space-6);">
                        <div style="font-size:2rem; margin-bottom:8px;">⏳</div>
                        <div style="font-weight:700;">Verificando tu cuenta Cliente Seguro...</div>
                    </div>
                </div>
            </div>
        `;
    }

    async function loadRideRequest() {
        if (typeof Auth === 'undefined' || !Auth.isLoggedIn()) return;
        // Aislamiento estricto: solo pasajero (o si algún día hay fallback, validar rol)
        if (!Auth.isPassenger()) {
            Router.navigate(Router.getDefaultRoute());
            return;
        }

        const gateArea = document.getElementById('passengerGateArea');
        if (!gateArea) return;

        try {
            const res = await fetch(`${_getApiBaseUrl()}/api/passenger/profile?${_buildPassengerIdentityQuery()}`);
            const data = await res.json();
            if (!res.ok || !data.ok || !data.passenger) {
                gateArea.innerHTML = `
                    <div class="card" style="border:1.5px solid #ef4444; background:rgba(239,68,68,0.1); text-align:center; padding:var(--space-6);">
                        <div style="font-size:2.4rem; margin-bottom:8px;">⚠️</div>
                        <h3 style="margin:0 0 8px;">No encontramos tu ficha de pasajero</h3>
                        <p style="color:var(--text-secondary); font-size:0.9rem;">Por favor completá tu registro de Cliente Seguro o consultá con Administración.</p>
                        <button type="button" class="btn btn-primary" onclick="Auth.logout(); Router.navigate('login');">Volver al inicio</button>
                    </div>
                `;
                return;
            }

            _profile = data.passenger;

            if (_profile.estado === 'bloqueado') {
                gateArea.innerHTML = `
                    <div class="card" style="border:1.5px solid #ef4444; background:rgba(239,68,68,0.12); text-align:center; padding:var(--space-6);">
                        <div style="font-size:2.8rem; margin-bottom:10px;">🚫</div>
                        <h2 style="margin:0 0 8px; color:#f87171;">Cuenta Bloqueada</h2>
                        <p style="color:var(--text-secondary); font-size:0.92rem; max-width:460px; margin:0 auto;">
                            Tu cuenta no tiene habilitado el acceso para solicitar viajes en este momento. Comunicate con la administración de la flota.
                        </p>
                    </div>
                `;
                return;
            }

            if (_profile.estado !== 'cliente_seguro') {
                gateArea.innerHTML = `
                    <div class="card" style="border:1.5px solid #f59e0b; background:rgba(245,158,11,0.12); text-align:center; padding:var(--space-6);">
                        <div style="font-size:2.8rem; margin-bottom:10px;">⏳</div>
                        <h2 style="margin:0 0 8px; color:#fbbf24;">Cuenta en Verificación</h2>
                        <p style="color:var(--text-primary); font-size:0.95rem; max-width:500px; margin:0 auto 10px;">
                            Tu ficha de <strong>Cliente Seguro</strong> todavía se encuentra en revisión manual. Por seguridad, todavía no podés pedir autos.
                        </p>
                        ${_profile.motivo_revision ? `
                            <div style="background:rgba(0,0,0,0.22); border-radius:10px; padding:10px 14px; font-size:0.84rem; color:var(--text-secondary); max-width:480px; margin:0 auto 14px;">
                                <strong>Detalle:</strong> ${_escape(_profile.motivo_revision)}
                            </div>
                        ` : ''}
                        <button type="button" class="btn btn-primary" onclick="PassengerRidesModule.loadRideRequest()">🔄 Actualizar estado</button>
                    </div>
                `;
                return;
            }

            // Pasajero verificado como cliente_seguro ✅ -> Renderizar experiencia Uber
            _renderVerifiedRideWorkspace(gateArea);
            _initRideMap();
            detectCurrentLocation(true);
            await refreshActiveTrip(true);
            _startActiveTripPolling();
        } catch (err) {
            gateArea.innerHTML = `
                <div class="card" style="text-align:center; padding:var(--space-5); border:1px solid #ef4444;">
                    <div style="font-weight:700; color:#f87171;">Error de conexión verificando tu cuenta</div>
                    <div style="font-size:0.85rem; color:var(--text-secondary); margin:6px 0 12px;">${_escape(err.message)}</div>
                    <button type="button" class="btn btn-primary btn-sm" onclick="PassengerRidesModule.loadRideRequest()">Reintentar</button>
                </div>
            `;
        }
    }

    function _renderVerifiedRideWorkspace(container) {
        container.innerHTML = `
            <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:var(--space-3);">
                <div>
                    <h2 style="margin:0; font-size:1.25rem; font-weight:800;">🚕 Pedir un Viaje</h2>
                    <div style="font-size:0.8rem; color:#34d399; font-weight:700;">
                        🙋 ${_escape(_profile?.nombre || 'Pasajero')} · Cliente Seguro ✅
                    </div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" onclick="Router.navigate('passenger-trips')">
                    📋 Mis Viajes
                </button>
            </div>

            <!-- Mapa interactivo -->
            <div class="card" style="padding:0; overflow:hidden; position:relative; margin-bottom:var(--space-3); border:1.5px solid var(--border-color);">
                <div id="passengerRideMap" style="width:100%; height:310px; position:relative; background:#0b1120;">
                    <button type="button" id="btnPassMapLayer" onclick="PassengerRidesModule.cycleMapLayer()"
                        style="position:absolute; top:10px; right:10px; z-index:20; background:rgba(15,23,42,0.88); color:#fff; border:1px solid rgba(255,255,255,0.22); border-radius:999px; padding:6px 12px; font-size:0.76rem; font-weight:700; cursor:pointer;">
                        🌙 Mapa
                    </button>
                    <button type="button" id="btnPassMyGps" onclick="PassengerRidesModule.detectCurrentLocation(false)"
                        style="position:absolute; bottom:12px; right:10px; z-index:20; background:rgba(15,23,42,0.9); color:#34d399; border:1px solid rgba(16,185,129,0.5); border-radius:999px; padding:7px 12px; font-size:0.76rem; font-weight:800; cursor:pointer;">
                        🎯 Mi GPS
                    </button>
                </div>
                <div id="passMapHintBar" style="padding:6px 12px; font-size:0.75rem; color:var(--text-secondary); background:rgba(0,0,0,0.25); display:flex; align-items:center; justify-content:space-between; gap:8px;">
                    <span id="passMapHintText">💡 Podés arrastrar el pin verde en el mapa o tocar "Mover pin" para ajustar tu punto de encuentro.</span>
                    <button type="button" class="btn btn-secondary btn-sm" style="padding:2px 8px; font-size:0.72rem;" onclick="PassengerRidesModule.togglePickOriginMode()">
                        📍 Mover pin
                    </button>
                </div>
            </div>

            <!-- Panel dinámico: Formulario de pedido OR Viaje activo OR Resumen final -->
            <div id="passengerRideDynamicCard"></div>
        `;
    }

    function _initRideMap() {
        const el = document.getElementById('passengerRideMap');
        if (!el || typeof FleetMapEngine === 'undefined' || typeof maplibregl === 'undefined') return;

        if (_map) {
            try { _map.remove(); } catch (_) {}
            _map = null;
        }
        _mapReady = false;

        _map = FleetMapEngine.createMap(el, {
            center: [_origin.lat, _origin.lng],
            zoom: 14
        });
        if (!_map) return;

        const layerBtn = document.getElementById('btnPassMapLayer');
        const syncLayerBtn = () => {
            if (!layerBtn || !_map) return;
            const meta = FleetMapEngine.getLayerMeta(_map._fleetActiveLayer || FleetMapEngine.getDefaultLayer());
            layerBtn.textContent = `${meta.icon} ${meta.label}`;
        };
        syncLayerBtn();

        _map.on('style.load', () => {
            if ((_map._fleetActiveLayer || 'dark') === 'dark') {
                FleetMapEngine.applyCustomDarkVectorStyle(_map);
            }
            _mapReady = true;
            _redrawRouteAndPins();
        });

        _map.on('load', () => {
            _mapReady = true;
            _redrawRouteAndPins();
        });

        _map.on('click', (ev) => {
            if (!_pickOriginMode || (_activeTrip && _activeTrip.status !== 'cancelado' && _activeTrip.status !== 'finalizado')) return;
            const lng = ev.lngLat.lng;
            const lat = ev.lngLat.lat;
            _origin.lat = lat;
            _origin.lng = lng;
            _origin.address = `Punto marcado (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
            const inp = document.getElementById('rideOriginInput');
            if (inp) inp.value = _origin.address;
            _pickOriginMode = false;
            const hint = document.getElementById('passMapHintText');
            if (hint) hint.textContent = '✅ Origen ajustado manualmente en el mapa.';
            _redrawRouteAndPins();
            if (_dest.address || (_dest.lat && _dest.lng)) requestQuote(true);
        });
    }

    function cycleMapLayer() {
        if (!_map || typeof FleetMapEngine === 'undefined') return;
        const cur = _map._fleetActiveLayer || FleetMapEngine.getDefaultLayer();
        const next = FleetMapEngine.getNextLayer(cur);
        FleetMapEngine.applyLayer(_map, next);
        const btn = document.getElementById('btnPassMapLayer');
        const meta = FleetMapEngine.getLayerMeta(next);
        if (btn) btn.textContent = `${meta.icon} ${meta.label}`;
    }

    function togglePickOriginMode() {
        _pickOriginMode = !_pickOriginMode;
        const hint = document.getElementById('passMapHintText');
        if (hint) {
            hint.innerHTML = _pickOriginMode
                ? '<strong style="color:#34d399;">👆 Tocá en cualquier lugar del mapa para fijar tu punto de salida.</strong>'
                : '💡 Podés arrastrar el pin verde en el mapa o tocar "Mover pin" para ajustar tu punto de encuentro.';
        }
    }

    function detectCurrentLocation(silent = false) {
        if (!navigator.geolocation) {
            if (!silent && typeof Components !== 'undefined') Components.showToast('Tu dispositivo no soporta geolocalización.', 'warning');
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                _origin.lat = pos.coords.latitude;
                _origin.lng = pos.coords.longitude;
                if (!_origin.address || _origin.address.startsWith('Mi ubicación') || _origin.address.startsWith('Punto marcado')) {
                    _origin.address = `Mi ubicación GPS (${_origin.lat.toFixed(5)}, ${_origin.lng.toFixed(5)})`;
                }
                const inp = document.getElementById('rideOriginInput');
                if (inp) inp.value = _origin.address;
                if (_map) {
                    _map.flyTo({ center: [_origin.lng, _origin.lat], zoom: 15 });
                }
                _redrawRouteAndPins();
                if (!silent && typeof Components !== 'undefined') Components.showToast('Ubicación GPS actualizada ✅', 'success');
            },
            () => {
                if (!silent && typeof Components !== 'undefined') Components.showToast('No se pudo obtener GPS preciso. Podés escribir tu dirección o mover el pin.', 'warning');
            },
            { enableHighAccuracy: true, timeout: 8000, maximumAge: 10000 }
        );
    }

    function _redrawRouteAndPins() {
        if (!_map || typeof maplibregl === 'undefined') return;

        // 1. Pin Origen (verde, arrastrable cuando está armando el viaje)
        if (_origin.lat && _origin.lng) {
            const allowDrag = !_activeTrip || _activeTrip.status === 'cancelado' || _activeTrip.status === 'finalizado';
            if (!_originMarker) {
                const el = document.createElement('div');
                el.style.cssText = 'width:28px;height:28px;border-radius:50%;background:#10b981;border:3px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;font-size:14px;';
                el.textContent = '📍';
                _originMarker = new maplibregl.Marker({ element: el, draggable: allowDrag })
                    .setLngLat([_origin.lng, _origin.lat])
                    .addTo(_map);
                _originMarker.on('dragend', () => {
                    const ll = _originMarker.getLngLat();
                    _origin.lat = ll.lat;
                    _origin.lng = ll.lng;
                    _origin.address = `Punto en mapa (${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)})`;
                    const inp = document.getElementById('rideOriginInput');
                    if (inp) inp.value = _origin.address;
                    if (_dest.address || (_dest.lat && _dest.lng)) requestQuote(true);
                });
            } else {
                _originMarker.setLngLat([_origin.lng, _origin.lat]);
                if (typeof _originMarker.setDraggable === 'function') _originMarker.setDraggable(allowDrag);
            }
        }

        // 2. Pin Destino (rojo)
        const activeDestLat = (_activeTrip && _activeTrip.destLat) ? _activeTrip.destLat : _dest.lat;
        const activeDestLng = (_activeTrip && _activeTrip.destLng) ? _activeTrip.destLng : _dest.lng;
        if (activeDestLat && activeDestLng) {
            if (!_destMarker) {
                const el = document.createElement('div');
                el.style.cssText = 'width:28px;height:28px;border-radius:50%;background:#ef4444;border:3px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;font-size:14px;';
                el.textContent = '🏁';
                _destMarker = new maplibregl.Marker({ element: el })
                    .setLngLat([Number(activeDestLng), Number(activeDestLat)])
                    .addTo(_map);
            } else {
                _destMarker.setLngLat([Number(activeDestLng), Number(activeDestLat)]);
            }
        } else if (_destMarker) {
            _destMarker.remove();
            _destMarker = null;
        }

        // 3. Pin Auto en Vivo (solo cuando chofer aceptó)
        if (_activeDriver && _activeDriver.lat && _activeDriver.lng) {
            if (!_driverMarker) {
                const carEl = document.createElement('div');
                carEl.style.cssText = 'width:34px;height:34px;border-radius:50%;background:#2563eb;border:3px solid #fff;box-shadow:0 4px 12px rgba(37,99,235,0.6);display:flex;align-items:center;justify-content:center;font-size:17px;';
                carEl.textContent = '🚕';
                _driverMarker = new maplibregl.Marker({ element: carEl })
                    .setLngLat([Number(_activeDriver.lng), Number(_activeDriver.lat)])
                    .addTo(_map);
            } else {
                _driverMarker.setLngLat([Number(_activeDriver.lng), Number(_activeDriver.lat)]);
            }
        } else if (_driverMarker) {
            _driverMarker.remove();
            _driverMarker = null;
        }

        // 4. Línea de ruta en MapLibre
        const oLat = (_activeTrip && _activeTrip.originLat) ? Number(_activeTrip.originLat) : _origin.lat;
        const oLng = (_activeTrip && _activeTrip.originLng) ? Number(_activeTrip.originLng) : _origin.lng;
        if (_mapReady && oLat && oLng && activeDestLat && activeDestLng) {
            const coords = [[oLng, oLat], [Number(activeDestLng), Number(activeDestLat)]];
            if (_activeDriver && _activeDriver.lat && _activeDriver.lng) {
                coords.unshift([Number(_activeDriver.lng), Number(_activeDriver.lat)]);
            }
            const geojson = {
                type: 'Feature',
                geometry: { type: 'LineString', coordinates: [[oLng, oLat], [Number(activeDestLng), Number(activeDestLat)]] }
            };
            try {
                const src = _map.getSource('passenger-route-src');
                if (src) {
                    src.setData(geojson);
                } else {
                    _map.addSource('passenger-route-src', { type: 'geojson', data: geojson });
                    _map.addLayer({
                        id: 'passenger-route-line',
                        type: 'line',
                        source: 'passenger-route-src',
                        paint: {
                            'line-color': '#38bdf8',
                            'line-width': 4.5,
                            'line-opacity': 0.9
                        }
                    });
                }

                const bounds = new maplibregl.LngLatBounds();
                coords.forEach(c => bounds.extend(c));
                _map.fitBounds(bounds, { padding: 52, maxZoom: 15, duration: 500 });
            } catch (_) {}
        }
    }

    // =====================================================
    // 2. AUTOCOMPLETADO Y COTIZACIÓN EN TIEMPO REAL
    // =====================================================
    function onDestInputChanged(val) {
        _dest.address = String(val || '');
        _dest.lat = null;
        _dest.lng = null;
        _quote = null;

        if (_suggestTimer) clearTimeout(_suggestTimer);
        const box = document.getElementById('rideDestSuggestions');
        if (!val || val.trim().length < 3) {
            if (box) { box.innerHTML = ''; box.style.display = 'none'; }
            _renderQuoteBox();
            return;
        }

        _suggestTimer = setTimeout(async () => {
            try {
                const res = await fetch(`${_getApiBaseUrl()}/api/address-suggest?q=${encodeURIComponent(val.trim())}`);
                const data = await res.json();
                const list = (data.ok && Array.isArray(data.suggestions)) ? data.suggestions : [];
                if (!box) return;
                if (!list.length) {
                    box.innerHTML = '';
                    box.style.display = 'none';
                    return;
                }
                box.innerHTML = list.map((s, idx) => `
                    <button type="button" data-idx="${idx}" onclick="PassengerRidesModule.selectDestSuggestion(${Number(s.lat)}, ${Number(s.lng)}, '${_escape(s.label).replace(/'/g, '&#39;')}')"
                        style="display:block; width:100%; text-align:left; background:var(--bg-secondary); color:var(--text-primary); border:none; border-bottom:1px solid var(--border-color); padding:10px 12px; cursor:pointer; font-size:0.86rem;">
                        📍 ${_escape(s.label)}
                    </button>
                `).join('');
                box.style.display = 'block';
            } catch (_) {}
        }, 320);
    }

    function selectDestSuggestion(lat, lng, label) {
        _dest = { lat: Number(lat), lng: Number(lng), address: label };
        const inp = document.getElementById('rideDestInput');
        if (inp) inp.value = label;
        const box = document.getElementById('rideDestSuggestions');
        if (box) { box.innerHTML = ''; box.style.display = 'none'; }
        requestQuote(true);
    }

    async function requestQuote(silentOriginFallback = false) {
        const originInp = document.getElementById('rideOriginInput');
        const destInp = document.getElementById('rideDestInput');
        if (originInp && originInp.value.trim()) _origin.address = originInp.value.trim();
        if (destInp && destInp.value.trim()) _dest.address = destInp.value.trim();

        const box = document.getElementById('rideDestSuggestions');
        if (box) box.style.display = 'none';

        if (!_dest.address) {
            if (!silentOriginFallback && typeof Components !== 'undefined') {
                Components.showToast('Ingresá una dirección de destino.', 'warning');
            }
            return;
        }

        const btnQuote = document.getElementById('btnPassCalcQuote');
        try {
            if (btnQuote) { btnQuote.disabled = true; btnQuote.textContent = '⏳...'; }
            const payload = {
                fleetId: _getFleetId(),
                originAddress: _origin.address,
                destAddress: _dest.address
            };
            // Si el pasajero usó GPS o movió el pin en el mapa, priorizar esas coordenadas exactas para origen
            if (_origin.lat && _origin.lng && (_origin.address.includes('GPS') || _origin.address.includes('mapa') || _origin.address.includes('marcado'))) {
                payload.originLat = _origin.lat;
                payload.originLng = _origin.lng;
            }
            if (_dest.lat && _dest.lng) {
                payload.destLat = _dest.lat;
                payload.destLng = _dest.lng;
            }

            const res = await fetch(`${_getApiBaseUrl()}/api/dispatch/quote`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'No pudimos cotizar ese recorrido');

            if (data.originGeo && data.originGeo.lat && data.originGeo.lng && !payload.originLat) {
                _origin.lat = Number(data.originGeo.lat);
                _origin.lng = Number(data.originGeo.lng);
            }
            if (data.destGeo && data.destGeo.lat && data.destGeo.lng) {
                _dest.lat = Number(data.destGeo.lat);
                _dest.lng = Number(data.destGeo.lng);
            }

            const estMinutes = Math.max(3, Math.round(((Number(data.distanceKm) || 1) / 26) * 60));
            _quote = { ...data, estimatedMinutes: estMinutes };
            _renderQuoteBox();
            _redrawRouteAndPins();
        } catch (err) {
            if (!silentOriginFallback && typeof Components !== 'undefined') {
                Components.showToast(err.message || 'Error calculando tarifa', 'danger');
            }
        } finally {
            if (btnQuote) { btnQuote.disabled = false; btnQuote.textContent = 'Calcular tarifa'; }
        }
    }

    function setPaymentMethod(method) {
        _paymentMethod = method === 'transferencia_mp' ? 'transferencia_mp' : 'efectivo';
        const btnEf = document.getElementById('payOptEfectivo');
        const btnMp = document.getElementById('payOptTransferencia');
        if (btnEf) {
            btnEf.style.border = _paymentMethod === 'efectivo' ? '2px solid #10b981' : '1px solid var(--border-color)';
            btnEf.style.background = _paymentMethod === 'efectivo' ? 'rgba(16,185,129,0.16)' : 'var(--bg-tertiary)';
        }
        if (btnMp) {
            btnMp.style.border = _paymentMethod === 'transferencia_mp' ? '2px solid #38bdf8' : '1px solid var(--border-color)';
            btnMp.style.background = _paymentMethod === 'transferencia_mp' ? 'rgba(56,189,248,0.16)' : 'var(--bg-tertiary)';
        }
    }

    function _renderQuoteBox() {
        const el = document.getElementById('passengerQuotePreview');
        if (!el) return;
        if (!_quote) {
            el.innerHTML = `<div style="font-size:0.82rem; color:var(--text-secondary);">Ingresá tu destino y tocá <strong>Calcular tarifa</strong> para ver distancia, demora y precio estimado.</div>`;
            return;
        }
        const surTxt = _quote.surchargeApplied ? `<div style="font-size:0.74rem; color:#fbbf24; margin-top:2px;">🌙 Incluye recargo horario +${_quote.surchargePercent}%</div>` : '';
        el.innerHTML = `
            <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:8px; text-align:center;">
                <div style="background:rgba(255,255,255,0.04); border-radius:10px; padding:8px;">
                    <div style="font-size:0.7rem; color:var(--text-secondary);">Distancia</div>
                    <div style="font-weight:800; font-size:1rem;">${_quote.distanceKm} km</div>
                </div>
                <div style="background:rgba(255,255,255,0.04); border-radius:10px; padding:8px;">
                    <div style="font-size:0.7rem; color:var(--text-secondary);">Tiempo aprox.</div>
                    <div style="font-weight:800; font-size:1rem;">~${_quote.estimatedMinutes} min</div>
                </div>
                <div style="background:rgba(16,185,129,0.15); border:1px solid rgba(16,185,129,0.4); border-radius:10px; padding:8px;">
                    <div style="font-size:0.7rem; color:#34d399;">Precio estimado</div>
                    <div style="font-weight:900; font-size:1.1rem; color:#34d399;">${_formatMoney(_quote.suggestedPrice)}</div>
                </div>
            </div>
            ${surTxt}
        `;
    }

    // =====================================================
    // 3. SOLICITAR VIAJE Y SEGUIMIENTO EN VIVO
    // =====================================================
    async function submitRideRequest() {
        const originInp = document.getElementById('rideOriginInput');
        const destInp = document.getElementById('rideDestInput');
        if (originInp && originInp.value.trim()) _origin.address = originInp.value.trim();
        if (destInp && destInp.value.trim()) _dest.address = destInp.value.trim();

        if (!_origin.address || !_dest.address) {
            Components.showToast('Completá Origen y Destino antes de pedir el viaje.', 'warning');
            return;
        }

        if (!_quote) {
            await requestQuote(true);
        }

        const btn = document.getElementById('btnRequestRideSubmit');
        const alertBox = document.getElementById('passengerRequestNotice');
        if (alertBox) alertBox.innerHTML = '';

        try {
            if (btn) { btn.disabled = true; btn.textContent = '🚕 Buscando conductor disponible...'; }
            const u = (typeof Auth !== 'undefined' && Auth.getUser) ? (Auth.getUser() || {}) : {};
            const res = await fetch(`${_getApiBaseUrl()}/api/passenger/trips/request`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fleetId: _getFleetId(),
                    userId: u.globalId || u.id || '',
                    passengerId: u.passengerId || (_profile && _profile.id) || '',
                    whatsapp: u.whatsapp || '',
                    dni: u.dni || '',
                    origen: _origin.address,
                    destino: _dest.address,
                    originLat: _origin.lat,
                    originLng: _origin.lng,
                    destLat: _dest.lat,
                    destLng: _dest.lng,
                    paymentMethod: _paymentMethod
                })
            });
            const data = await res.json();

            if (data.noDrivers) {
                const msg = data.message || 'En este momento todos nuestros vehículos están ocupados, intentá nuevamente en unos minutos';
                if (alertBox) {
                    alertBox.innerHTML = `
                        <div style="background:rgba(245,158,11,0.16); border:1.5px solid #f59e0b; border-radius:12px; padding:12px; color:#fbbf24; font-weight:700; font-size:0.88rem; margin-bottom:10px;">
                            🚕 ${_escape(msg)}
                        </div>
                    `;
                }
                Components.showToast(msg, 'warning');
                return;
            }

            if (!res.ok || !data.ok) {
                throw new Error(data.error || 'No se pudo solicitar el viaje');
            }

            _completedSummaryTrip = null;
            _activeTrip = data.trip;
            _lastTrackedTripId = data.trip.id;
            _activeDriver = null;
            _renderDynamicCard();
            _redrawRouteAndPins();
            Components.showToast('Solicitud enviada. Buscando el conductor más cercano...', 'success');
        } catch (err) {
            if (alertBox) {
                alertBox.innerHTML = `<div style="background:rgba(239,68,68,0.15); border:1px solid #ef4444; border-radius:10px; padding:10px; color:#f87171; font-size:0.85rem; margin-bottom:10px;">⚠️ ${_escape(err.message)}</div>`;
            }
            Components.showToast(err.message || 'Error al solicitar viaje', 'danger');
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = '🚕 Pedir viaje'; }
        }
    }

    async function cancelActiveTrip(tripId) {
        try {
            const res = await fetch(`${_getApiBaseUrl()}/api/passenger/trips/${encodeURIComponent(tripId)}/cancel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ fleetId: _getFleetId() })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo cancelar el viaje');
            _activeTrip = null;
            _activeDriver = null;
            _lastTrackedTripId = null;
            Components.showToast('Viaje cancelado.', 'info');
            _renderDynamicCard();
            _redrawRouteAndPins();
        } catch (err) {
            Components.showToast(err.message || 'Error cancelando viaje', 'danger');
        }
    }

    function resetAfterSummary() {
        _completedSummaryTrip = null;
        _activeTrip = null;
        _activeDriver = null;
        _lastTrackedTripId = null;
        _dest = { lat: null, lng: null, address: '' };
        _quote = null;
        _renderDynamicCard();
        _redrawRouteAndPins();
    }

    function _startActiveTripPolling() {
        if (_pollTimer) clearInterval(_pollTimer);
        _pollTimer = setInterval(() => {
            refreshActiveTrip(false);
        }, 3000);
    }

    async function refreshActiveTrip(isInitial = false) {
        const dyn = document.getElementById('passengerRideDynamicCard');
        if (!dyn) return;

        try {
            const res = await fetch(`${_getApiBaseUrl()}/api/passenger/trips/active?${_buildPassengerIdentityQuery()}`);
            const data = await res.json();
            if (!res.ok || !data.ok) return;

            const prevTripId = _lastTrackedTripId;
            if (data.hasActiveTrip && data.trip) {
                _activeTrip = data.trip;
                _activeDriver = data.driver || null;
                _lastTrackedTripId = data.trip.id;
                _completedSummaryTrip = null;
                _renderDynamicCard();
                _redrawRouteAndPins();
                return;
            }

            // Si estábamos siguiendo un viaje y ya no está abierto, verificar si finalizó o se canceló
            if (prevTripId) {
                const histRes = await fetch(`${_getApiBaseUrl()}/api/passenger/trips/history?${_buildPassengerIdentityQuery()}`);
                const histData = await histRes.json();
                const found = (histData.ok && Array.isArray(histData.trips))
                    ? histData.trips.find(t => t.id === prevTripId)
                    : null;

                _lastTrackedTripId = null;
                _activeTrip = null;
                _activeDriver = null;

                if (found && found.status === 'finalizado') {
                    _completedSummaryTrip = found;
                    _renderDynamicCard();
                    _redrawRouteAndPins();
                    return;
                }
                if (found && found.status === 'cancelado') {
                    const noticeMsg = found.noDriversRemaining
                        ? 'En este momento todos nuestros vehículos están ocupados, intentá nuevamente en unos minutos'
                        : (found.motivo_rechazo || 'El viaje fue cancelado.');
                    _renderDynamicCard();
                    const alertBox = document.getElementById('passengerRequestNotice');
                    if (alertBox) {
                        alertBox.innerHTML = `<div style="background:rgba(245,158,11,0.16); border:1.5px solid #f59e0b; border-radius:12px; padding:12px; color:#fbbf24; font-weight:700; font-size:0.88rem; margin-bottom:10px;">⚠️ ${_escape(noticeMsg)}</div>`;
                    }
                    _redrawRouteAndPins();
                    return;
                }
            }

            if (isInitial || (!_activeTrip && !_completedSummaryTrip && !dyn.innerHTML)) {
                _renderDynamicCard();
                _redrawRouteAndPins();
            }
        } catch (_) {}
    }

    function _renderDynamicCard() {
        const dyn = document.getElementById('passengerRideDynamicCard');
        if (!dyn) return;

        // A. Resumen post-viaje finalizado
        if (_completedSummaryTrip) {
            const t = _completedSummaryTrip;
            const payLabel = t.paymentMethod === 'transferencia_mp' ? '📲 Transferencia / Mercado Pago' : '💵 Efectivo';
            dyn.innerHTML = `
                <div class="card" style="border:2px solid #10b981; background:linear-gradient(135deg, rgba(16,185,129,0.14), rgba(59,130,246,0.08)); text-align:center;">
                    <div style="font-size:2.6rem; margin-bottom:6px;">🏁</div>
                    <h2 style="margin:0 0 6px; color:#34d399;">¡Viaje Finalizado!</h2>
                    <div style="font-size:0.86rem; color:var(--text-secondary); margin-bottom:12px;">
                        Gracias por viajar con nosotros. Este registro ya se guardó en <strong>Mis Viajes</strong>.
                    </div>
                    <div style="background:rgba(0,0,0,0.22); border-radius:12px; padding:14px; text-align:left; font-size:0.88rem; margin-bottom:14px;">
                        <div>📍 <strong>Origen:</strong> ${_escape(t.origen)}</div>
                        <div style="margin-top:4px;">🏁 <strong>Destino:</strong> ${_escape(t.destino)}</div>
                        <div style="margin-top:4px;">🚕 <strong>Conductor:</strong> ${_escape(t.driverName || '-')}</div>
                        <div style="margin-top:4px;">💳 <strong>Pago:</strong> ${payLabel}</div>
                        <div style="margin-top:8px; font-size:1.15rem; font-weight:900; color:#34d399;">
                            💵 Monto final abonado: ${_formatMoney(t.precioEstimado)}
                        </div>
                    </div>
                    <div style="display:flex; gap:10px; flex-wrap:wrap;">
                        <button type="button" class="btn btn-secondary" style="flex:1;" onclick="Router.navigate('passenger-trips')">📋 Ver Mis Viajes</button>
                        <button type="button" class="btn btn-primary" style="flex:1;" onclick="PassengerRidesModule.resetAfterSummary()">🚕 Pedir otro viaje</button>
                    </div>
                </div>
            `;
            return;
        }

        // B. Esperando confirmación del conductor (Buscando conductor cercano...)
        if (_activeTrip && _activeTrip.status === 'pendiente_aceptacion') {
            const t = _activeTrip;
            const secsLeft = t.offerExpiresAt ? Math.max(0, Math.ceil((Number(t.offerExpiresAt) - Date.now()) / 1000)) : 30;
            const payLabel = t.paymentMethod === 'transferencia_mp' ? '📲 Transferencia / Mercado Pago' : '💵 Efectivo';
            dyn.innerHTML = `
                <div class="card" style="border:2px solid #f59e0b; background:rgba(245,158,11,0.1);">
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:10px;">
                        <div style="font-size:1.05rem; font-weight:800; color:#fbbf24;">🔍 Buscando conductor cercano...</div>
                        <span style="background:rgba(245,158,11,0.25); color:#fbbf24; padding:4px 10px; border-radius:999px; font-size:0.76rem; font-weight:800;">
                            ⏱️ ${secsLeft}s
                        </span>
                    </div>
                    <p style="font-size:0.84rem; color:var(--text-secondary); margin:0 0 12px;">
                        Enviamos tu pedido al chofer libre más cercano (${_escape(t.driverName || 'Conductor')}). Si no responde en 30 segundos, el sistema busca automáticamente al siguiente vehículo disponible.
                    </p>
                    <div style="background:rgba(0,0,0,0.2); border-radius:10px; padding:10px 12px; font-size:0.84rem; margin-bottom:12px;">
                        <div>📍 <strong>Origen:</strong> ${_escape(t.origen)}</div>
                        <div>🏁 <strong>Destino:</strong> ${_escape(t.destino)}</div>
                        <div>💵 <strong>Tarifa estimada:</strong> ${_formatMoney(t.precioEstimado)} (${t.distanceKm} km · ${payLabel})</div>
                    </div>
                    <button type="button" class="btn btn-danger btn-block" onclick="PassengerRidesModule.cancelActiveTrip('${_escape(t.id)}')">
                        ✖ Cancelar viaje
                    </button>
                </div>
            `;
            return;
        }

        // C. Conductor asignado y en seguimiento en tiempo real
        if (_activeTrip && ['en_camino', 'llego_encuentro', 'en_viaje', 'active', 'assigned', 'in_progress'].includes(_activeTrip.status)) {
            const t = _activeTrip;
            const d = _activeDriver || {};
            const statusMap = {
                en_camino: { text: '🚕 En camino hacia tu punto de encuentro', color: '#38bdf8', bg: 'rgba(56,189,248,0.16)' },
                llego_encuentro: { text: '📍 El chofer llegó al punto de encuentro', color: '#10b981', bg: 'rgba(16,185,129,0.2)' },
                en_viaje: { text: '🚗 Viaje en curso hacia tu destino', color: '#a855f7', bg: 'rgba(168,85,247,0.18)' },
                active: { text: '🚕 Conductor asignado', color: '#38bdf8', bg: 'rgba(56,189,248,0.16)' }
            };
            const st = statusMap[t.status] || statusMap.active;
            const rawPhone = String(d.whatsapp || d.centralWhatsapp || '').replace(/\D/g, '');
            const waNum = rawPhone ? (rawPhone.startsWith('54') ? rawPhone : `549${rawPhone}`) : '';
            const waHref = waNum
                ? `https://wa.me/${waNum}?text=${encodeURIComponent(`Hola ${d.name || ''}, soy ${_profile?.nombre || 'tu pasajero'} del viaje desde ${t.origen}`)}`
                : '';
            const payLabel = t.paymentMethod === 'transferencia_mp' ? '📲 Transferencia / Mercado Pago' : '💵 Efectivo';

            dyn.innerHTML = `
                <div class="card" style="border:2px solid ${st.color};">
                    <div style="background:${st.bg}; color:${st.color}; padding:8px 12px; border-radius:10px; font-weight:800; font-size:0.9rem; text-align:center; margin-bottom:12px;">
                        ${st.text}
                    </div>
                    <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
                        <div>
                            <div style="font-size:0.75rem; color:var(--text-secondary); text-transform:uppercase; font-weight:700;">Conductor Asignado</div>
                            <div style="font-size:1.15rem; font-weight:900;">🚕 ${_escape(d.name || t.driverName || 'Conductor')}</div>
                            <div style="font-size:0.86rem; color:var(--text-secondary); margin-top:2px;">
                                🚘 <strong>${_escape(d.vehicleModel || 'Vehículo asignado')}</strong> · Color: <strong>${_escape(d.vehicleColor || '-')}</strong>
                            </div>
                        </div>
                        <div style="background:rgba(255,255,255,0.08); border:1px solid var(--border-color); border-radius:10px; padding:8px 14px; text-align:center;">
                            <div style="font-size:0.68rem; color:var(--text-secondary); text-transform:uppercase;">Patente</div>
                            <div style="font-size:1.05rem; font-weight:900; letter-spacing:1px;">${_escape(d.vehiclePlate || '-')}</div>
                        </div>
                    </div>

                    <div style="background:rgba(0,0,0,0.2); border-radius:10px; padding:10px 12px; font-size:0.84rem; margin-bottom:12px;">
                        <div>📍 <strong>Origen:</strong> ${_escape(t.origen)}</div>
                        <div>🏁 <strong>Destino:</strong> ${_escape(t.destino)}</div>
                        <div>💵 <strong>Tarifa estimada:</strong> ${_formatMoney(t.precioEstimado)} (${t.distanceKm} km · ${payLabel})</div>
                    </div>

                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        ${waHref ? `<a href="${waHref}" target="_blank" rel="noopener" class="btn btn-primary" style="flex:1; background:#25D366; border-color:#25D366; text-align:center;">💬 Contactar por WhatsApp</a>` : ''}
                        ${t.status !== 'en_viaje' ? `<button type="button" class="btn btn-danger" onclick="PassengerRidesModule.cancelActiveTrip('${_escape(t.id)}')">✖ Cancelar</button>` : ''}
                    </div>
                </div>
            `;
            return;
        }

        // D. Formulario de solicitud estilo Uber
        dyn.innerHTML = `
            <div class="card">
                <div id="passengerRequestNotice"></div>

                <div class="form-group">
                    <label class="form-label">📍 Origen (tu ubicación actual)</label>
                    <input type="text" class="form-input" id="rideOriginInput" value="${_escape(_origin.address)}"
                        placeholder="Ej: Córdoba 1400, Rosario"
                        oninput="PassengerRidesModule.syncOriginText(this.value)">
                </div>

                <div class="form-group" style="position:relative;">
                    <label class="form-label">🏁 ¿A dónde vas? (Destino)</label>
                    <div style="display:flex; gap:8px;">
                        <input type="text" class="form-input" id="rideDestInput" value="${_escape(_dest.address)}"
                            placeholder="Escribí calle y altura (ej: Pellegrini 2100)"
                            autocomplete="off"
                            oninput="PassengerRidesModule.onDestInputChanged(this.value)"
                            onkeydown="if(event.key==='Enter'){ event.preventDefault(); PassengerRidesModule.requestQuote(false); }">
                        <button type="button" id="btnPassCalcQuote" class="btn btn-secondary" onclick="PassengerRidesModule.requestQuote(false)" style="white-space:nowrap;">
                            Calcular tarifa
                        </button>
                    </div>
                    <div id="rideDestSuggestions" style="display:none; position:relative; z-index:30; border:1px solid var(--border-color); border-radius:10px; overflow:hidden; margin-top:4px; box-shadow:0 8px 20px rgba(0,0,0,0.4);"></div>
                </div>

                <div id="passengerQuotePreview" style="margin-bottom:var(--space-4);"></div>

                <div class="form-group">
                    <label class="form-label">💳 Método de pago preferido</label>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                        <button type="button" id="payOptEfectivo" class="btn btn-sm" onclick="PassengerRidesModule.setPaymentMethod('efectivo')"
                            style="padding:11px; border-radius:10px; font-weight:800; border:${_paymentMethod === 'efectivo' ? '2px solid #10b981' : '1px solid var(--border-color)'}; background:${_paymentMethod === 'efectivo' ? 'rgba(16,185,129,0.16)' : 'var(--bg-tertiary)'}; color:var(--text-primary);">
                            💵 Efectivo
                        </button>
                        <button type="button" id="payOptTransferencia" class="btn btn-sm" onclick="PassengerRidesModule.setPaymentMethod('transferencia_mp')"
                            style="padding:11px; border-radius:10px; font-weight:800; border:${_paymentMethod === 'transferencia_mp' ? '2px solid #38bdf8' : '1px solid var(--border-color)'}; background:${_paymentMethod === 'transferencia_mp' ? 'rgba(56,189,248,0.16)' : 'var(--bg-tertiary)'}; color:var(--text-primary);">
                            📲 Transferencia / MP
                        </button>
                    </div>
                </div>

                <button type="button" id="btnRequestRideSubmit" class="btn btn-primary btn-block btn-lg"
                    style="background:linear-gradient(135deg, #10b981, #059669); border-color:#10b981; font-weight:900; font-size:1.05rem;"
                    onclick="PassengerRidesModule.submitRideRequest()">
                    🚕 Pedir viaje
                </button>
            </div>
        `;
        _renderQuoteBox();
    }

    function syncOriginText(val) {
        _origin.address = String(val || '');
    }

    // =====================================================
    // 4. HISTORIAL "MIS VIAJES" PARA EL PASAJERO
    // =====================================================
    function renderHistory() {
        return `
            <div style="max-width:840px; margin:0 auto;">
                <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:var(--space-4);">
                    <div>
                        <h2 style="margin:0;">📋 Mis Viajes</h2>
                        <div style="font-size:0.84rem; color:var(--text-secondary);">Historial de viajes solicitados y montos abonados</div>
                    </div>
                    <button type="button" class="btn btn-primary btn-sm" onclick="Router.navigate('passenger-ride')">
                        🚕 Pedir nuevo viaje
                    </button>
                </div>
                <div id="passengerHistoryList">
                    <div class="card" style="text-align:center; padding:var(--space-5);">⏳ Cargando historial...</div>
                </div>
            </div>
        `;
    }

    async function loadHistory() {
        if (typeof Auth === 'undefined' || !Auth.isLoggedIn() || !Auth.isPassenger()) {
            Router.navigate(Router.getDefaultRoute());
            return;
        }
        const container = document.getElementById('passengerHistoryList');
        if (!container) return;

        try {
            const res = await fetch(`${_getApiBaseUrl()}/api/passenger/trips/history?${_buildPassengerIdentityQuery()}`);
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'Error cargando viajes');
            const trips = Array.isArray(data.trips) ? data.trips : [];

            if (!trips.length) {
                container.innerHTML = `
                    <div class="card" style="text-align:center; padding:var(--space-6);">
                        <div style="font-size:2.4rem; margin-bottom:8px;">🚕</div>
                        <div style="font-weight:700;">Todavía no realizaste viajes</div>
                        <div style="font-size:0.85rem; color:var(--text-secondary); margin:4px 0 12px;">Cuando completes un viaje, verás acá el resumen y monto abonado.</div>
                        <button type="button" class="btn btn-primary btn-sm" onclick="Router.navigate('passenger-ride')">Pedir mi primer viaje</button>
                    </div>
                `;
                return;
            }

            const statusLabels = {
                finalizado: { text: '🏁 Finalizado', color: '#34d399', bg: 'rgba(16,185,129,0.16)' },
                cancelado: { text: '✖ Cancelado', color: '#f87171', bg: 'rgba(239,68,68,0.16)' },
                en_viaje: { text: '🚗 En viaje', color: '#60a5fa', bg: 'rgba(59,130,246,0.16)' },
                en_camino: { text: '🚕 En camino', color: '#38bdf8', bg: 'rgba(56,189,248,0.16)' },
                llego_encuentro: { text: '📍 Chofer llegó', color: '#34d399', bg: 'rgba(16,185,129,0.2)' },
                pendiente_aceptacion: { text: '⏳ Buscando chofer', color: '#fbbf24', bg: 'rgba(245,158,11,0.18)' }
            };

            container.innerHTML = trips.map(t => {
                const st = statusLabels[t.status] || { text: t.status || 'Viaje', color: '#94a3b8', bg: 'rgba(148,163,184,0.18)' };
                const when = t.createdAt ? new Date(t.createdAt).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : '-';
                const payLabel = t.paymentMethod === 'transferencia_mp' ? '📲 Transferencia / MP' : '💵 Efectivo';
                return `
                    <div class="card" style="margin-bottom:var(--space-3);">
                        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px;">
                            <div style="font-size:0.8rem; color:var(--text-secondary);">🗓️ ${_escape(when)}</div>
                            <span style="background:${st.bg}; color:${st.color}; padding:4px 10px; border-radius:999px; font-size:0.75rem; font-weight:800;">${st.text}</span>
                        </div>
                        <div style="font-size:0.88rem; margin-bottom:6px;">
                            <div>📍 <strong>Origen:</strong> ${_escape(t.origen || '-')}</div>
                            <div>🏁 <strong>Destino:</strong> ${_escape(t.destino || '-')}</div>
                        </div>
                        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; font-size:0.82rem; color:var(--text-secondary); padding-top:8px; border-top:1px solid var(--border-color);">
                            <span>🚕 ${_escape(t.driverName || 'Por asignar')} · ${payLabel}</span>
                            <span style="font-size:0.98rem; font-weight:900; color:#34d399;">${_formatMoney(t.precioEstimado)}</span>
                        </div>
                    </div>
                `;
            }).join('');
        } catch (err) {
            container.innerHTML = `<div class="card" style="color:#f87171;">⚠️ ${_escape(err.message)}</div>`;
        }
    }

    return {
        renderRideRequest,
        loadRideRequest,
        renderHistory,
        loadHistory,
        cleanup,
        cycleMapLayer,
        togglePickOriginMode,
        detectCurrentLocation,
        onDestInputChanged,
        selectDestSuggestion,
        requestQuote,
        setPaymentMethod,
        submitRideRequest,
        cancelActiveTrip,
        resetAfterSummary,
        refreshActiveTrip,
        syncOriginText
    };
})();
