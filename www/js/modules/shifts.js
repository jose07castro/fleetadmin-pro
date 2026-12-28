/* ============================================
   FleetAdmin Pro — Módulo de Turnos
   12 horas, fotos de odómetro y ganancias
   Privacidad: chofer solo ve su turno actual
   ============================================ */

const ShiftsModule = (() => {

    let shiftTimer = null;
    let selectedShiftType = 'day'; // 'day' o 'night'
    let _activeShiftId = null;
    let _activeVehicleId = null;
    let _activeVehicleName = '';
    let _lastActiveShiftsQueryFailed = false;
    let _vehicleLastOdoMap = {};

    const MAX_SHIFT_KM = 400;
    const MIN_SHIFT_EARNINGS = 1000;

    function _isAdminOrOwnerAccount() {
        if (typeof Auth === 'undefined') return false;
        if (typeof Auth.isOwner === 'function' && Auth.isOwner()) return true;
        if (typeof Auth.hasAdminCapability === 'function' && Auth.hasAdminCapability()) return true;
        try {
            const u = typeof Auth.getUser === 'function' ? Auth.getUser() : null;
            if (u && typeof Auth.isUserAdminEligible === 'function' && Auth.isUserAdminEligible(u)) return true;
        } catch (_) {}
        return false;
    }

    function _formatKmAR(n) {
        const num = Number(n);
        if (isNaN(num)) return '0';
        return Math.round(num).toLocaleString('es-AR');
    }

    function _formatMoneyAR(n) {
        const num = Number(n);
        if (isNaN(num)) return '$0';
        const isInt = Math.abs(num - Math.round(num)) < 0.001;
        return '$' + num.toLocaleString('es-AR', {
            minimumFractionDigits: isInt ? 0 : 2,
            maximumFractionDigits: 2
        });
    }

    function _parseOdometerValue(raw) {
        if (raw === undefined || raw === null) return NaN;
        let s = String(raw).trim().replace(/\s+/g, '');
        if (!s) return NaN;
        if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
            s = s.replace(/\./g, '');
        } else {
            s = s.replace(/,/g, '.');
            const parts = s.split('.');
            if (parts.length > 2) s = parts.slice(0, -1).join('') + '.' + parts[parts.length - 1];
        }
        const n = parseFloat(s);
        return (isNaN(n) || n <= 0) ? NaN : n;
    }

    function _parseEarningsARS(raw) {
        if (raw === undefined || raw === null) return NaN;
        let s = String(raw).trim().replace(/[\$\s]/g, '');
        if (!s) return NaN;
        if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) {
            s = s.replace(/\./g, '').replace(',', '.');
        } else if (/^\d+\.\d{3}$/.test(s)) {
            s = s.replace(/\./g, '');
        } else if (/^\d+(,\d{1,2})?$/.test(s)) {
            s = s.replace(',', '.');
        } else {
            const dots = (s.match(/\./g) || []).length;
            if (dots > 1) s = s.replace(/\./g, '').replace(',', '.');
            else s = s.replace(/,/g, '.');
        }
        const n = parseFloat(s);
        return isNaN(n) ? NaN : n;
    }

    function _parseEarningsInput(raw) {
        const rawStr = (raw === undefined || raw === null) ? '' : String(raw).trim();
        if (!rawStr) {
            return { rawText: '', hasLetters: false, hasTextNote: false, amount: NaN, earningsNote: '' };
        }
        const hasLetters = /[a-zA-ZáéíóúÁÉÍÓÚñÑ]/.test(rawStr);
        const hasTextNote = /[a-zA-ZáéíóúÁÉÍÓÚñÑ]{2,}/.test(rawStr);

        if (!hasLetters) {
            const amount = _parseEarningsARS(rawStr);
            return { rawText: rawStr, hasLetters: false, hasTextNote: false, amount, earningsNote: '' };
        }

        // Si escribió texto mezclado con un monto (ej: "60000 efectivo" o "$65.000 MP"), extraer el monto válido
        const matches = rawStr.match(/\d[\d.,]*/g) || [];
        let bestAmount = NaN;
        for (const token of matches) {
            const parsed = _parseEarningsARS(token);
            if (!isNaN(parsed) && (isNaN(bestAmount) || parsed > bestAmount)) {
                bestAmount = parsed;
            }
        }
        return {
            rawText: rawStr,
            hasLetters: true,
            hasTextNote,
            amount: bestAmount,
            earningsNote: rawStr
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

    function _getLatestCompletedShiftForVehicle(vehicleId, shiftsList) {
        const vid = vehicleId ? String(vehicleId) : '';
        if (!vid || !Array.isArray(shiftsList)) return null;
        const closed = [];
        for (const s of shiftsList) {
            if (!s || String(s.vehicleId) !== vid) continue;
            const isClosed = s.status === 'completed' || s.shiftState === 'FINALIZADO_TURNO';
            const endOdo = Number(s.endOdometer);
            if (!isClosed || isNaN(endOdo) || endOdo <= 0) continue;
            closed.push({
                shift: s,
                chronoMs: _getShiftChronoMs(s),
                startMs: s.startTime ? (Date.parse(s.startTime) || 0) : 0,
                updMs: (s.updatedAt || s.createdAt) ? (Date.parse(s.updatedAt || s.createdAt) || 0) : 0,
                odometer: endOdo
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

    function _getVehicleLastOdometer(vehicle, completedShiftsList) {
        // Fuente única de verdad: el odómetro actual guardado en la ficha del vehículo
        const vehOdo = Number(vehicle?.currentOdometer);
        if (!isNaN(vehOdo) && vehOdo > 0) {
            return vehOdo;
        }
        const vid = vehicle && vehicle.id ? String(vehicle.id) : '';
        const latest = _getLatestCompletedShiftForVehicle(vid, completedShiftsList);
        return (latest && latest.odometer > 0) ? latest.odometer : 0;
    }

    async function recalculateVehicleOdometer(vehicleId) {
        if (!vehicleId) return null;
        const vid = String(vehicleId);
        let vehicle = null;
        try {
            vehicle = await DB.get('vehicles', vid);
        } catch (_) {}

        let resolvedOdo = vehicle ? (Number(vehicle.currentOdometer) || 0) : 0;
        try {
            const recentCompleted = await DB.getRecentCompletedShifts(120).catch(() => []);
            const latest = _getLatestCompletedShiftForVehicle(vid, recentCompleted);
            if (vehicle && latest && latest.odometer > 0) {
                // Permite expresamente bajar o subir el odómetro del vehículo según el último turno cronológico
                vehicle.currentOdometer = latest.odometer;
                await DB.put('vehicles', vehicle);
                resolvedOdo = latest.odometer;
                _vehicleLastOdoMap[vid] = latest.odometer;
            }
        } catch (err) {
            console.warn('⚠️ Error recalculando odómetro local del vehículo:', err);
        }

        // Respaldo autoritativo en backend sobre TODO el historial de turnos (permite corregir incluso si hay >360 registros)
        if (typeof fetch === 'function') {
            try {
                const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
                const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 4000) : null;
                const fleetId = (typeof DB !== 'undefined' && typeof DB.getFleet === 'function' && DB.getFleet())
                    || (typeof Auth !== 'undefined' && typeof Auth.getFleetId === 'function' ? Auth.getFleetId() : '')
                    || '-OnPd8HaV1VZWBnYQQX7';
                const res = await fetch(`${_getServerOriginShifts()}/api/vehicles/recalculate-odometer`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    signal: ctrl ? ctrl.signal : undefined,
                    body: JSON.stringify({ fleetId, vehicleId: vid })
                });
                if (timer) clearTimeout(timer);
                const json = await res.json().catch(() => null);
                if (json && json.ok && Number(json.currentOdometer) > 0) {
                    const srvOdo = Number(json.currentOdometer);
                    resolvedOdo = srvOdo;
                    _vehicleLastOdoMap[vid] = srvOdo;
                    if (vehicle && Number(vehicle.currentOdometer) !== srvOdo) {
                        vehicle.currentOdometer = srvOdo;
                        try { localStorage.setItem(`fleetadmin_cache_vehicles_${vid}`, JSON.stringify(vehicle)); } catch (_) {}
                    }
                }
            } catch (_) {}
        }

        return resolvedOdo;
    }

    function syncVehicleOdometersInDom(vehiclesList) {
        if (!Array.isArray(vehiclesList)) return;
        for (const v of vehiclesList) {
            if (!v || !v.id) continue;
            const odo = Number(v.currentOdometer) || 0;
            if (odo > 0) _vehicleLastOdoMap[String(v.id)] = odo;
        }
        if (typeof document === 'undefined') return;
        const sel = document.getElementById('shiftVehicle');
        if (!sel) return;

        for (const v of vehiclesList) {
            if (!v || !v.id) continue;
            const vid = String(v.id);
            const opt = Array.from(sel.options).find(o => String(o.value) === vid);
            if (!opt) continue;
            const odo = Number(v.currentOdometer) || 0;
            opt.setAttribute('data-last-odo', String(odo));
            const newTag = odo > 0 ? `(Último: ${_formatKmAR(odo)} km)` : '(Sin registro previo)';
            if (/\((Último:[^)]+|Sin registro previo)\)/.test(opt.textContent)) {
                opt.textContent = opt.textContent.replace(/\((Último:[^)]+|Sin registro previo)\)/, newTag);
            }
        }
        onStartShiftInputChange();
    }

    function _validateStartShiftData({ odometerKm, lastOdometer, isAdmin }) {
        const skipLimit = typeof isAdmin === 'boolean' ? isAdmin : _isAdminOrOwnerAccount();
        if (isNaN(odometerKm) || odometerKm <= 0) {
            return {
                ok: false,
                error: 'Revisar datos de kilometraje: ingresá un odómetro inicial válido.'
            };
        }
        const last = Number(lastOdometer) || 0;
        if (!skipLimit && last > 0 && (odometerKm < last || (odometerKm - last) > MAX_SHIFT_KM)) {
            return {
                ok: false,
                error: `Revisar datos de kilometraje: el valor ingresado no coincide con el último registro de este vehículo (Último: ${_formatKmAR(last)} km). Verificá que hayas seleccionado el auto correcto y revisá el tablero.`
            };
        }
        return { ok: true };
    }

    function _validateEndShiftData({ startOdometer, endOdometer, earningsRaw, isAdmin }) {
        const skipLimit = typeof isAdmin === 'boolean' ? isAdmin : _isAdminOrOwnerAccount();
        const startKm = Number(startOdometer) || 0;
        const endKm = typeof endOdometer === 'number' ? endOdometer : _parseOdometerValue(endOdometer);
        const parsedEarn = typeof earningsRaw === 'number'
            ? { rawText: String(earningsRaw), hasLetters: false, hasTextNote: false, amount: earningsRaw, earningsNote: '' }
            : _parseEarningsInput(earningsRaw);

        if (isNaN(endKm) || endKm <= startKm) {
            return {
                ok: false,
                field: 'endOdometer',
                error: skipLimit
                    ? `Revisar datos de kilometraje: el odómetro final debe ser mayor al odómetro inicial (${_formatKmAR(startKm)} km).`
                    : `Revisar datos de kilometraje: el odómetro final debe ser mayor al odómetro inicial (${_formatKmAR(startKm)} km) y no superar el límite permitido de ${MAX_SHIFT_KM} km por turno.`
            };
        }
        const kmRecorridos = endKm - startKm;
        if (!skipLimit && kmRecorridos > MAX_SHIFT_KM) {
            return {
                ok: false,
                field: 'endOdometer',
                error: `Revisar datos de kilometraje: la diferencia entre el odómetro inicial y final supera el límite permitido de ${MAX_SHIFT_KM} km por turno.`
            };
        }

        // Si escribió texto/letras (ej: "60000 efectivo" o "Sin viajes"), permitir guardar con monto extraído o 0 + nota
        if (parsedEarn.hasTextNote) {
            const finalAmount = (!isNaN(parsedEarn.amount) && parsedEarn.amount >= 0) ? parsedEarn.amount : 0;
            return {
                ok: true,
                kmRecorridos,
                endOdometer: endKm,
                earnings: finalAmount,
                earningsNote: parsedEarn.earningsNote
            };
        }

        const earnings = parsedEarn.amount;
        if (isNaN(earnings) || earnings < MIN_SHIFT_EARNINGS) {
            return {
                ok: false,
                field: 'earnings',
                error: 'Revisar datos de dinero: el monto ingresado no puede ser menor a $1.000. Ingresá el importe completo sin abreviar (ej. 60000 en lugar de 60) o escribí un detalle.'
            };
        }
        return { ok: true, kmRecorridos, endOdometer: endKm, earnings, earningsNote: parsedEarn.earningsNote || '' };
    }

    function _getServerOriginShifts() {
        try {
            if (typeof window !== 'undefined' && window.location) {
                if (window.location.protocol === 'file:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
                    return 'https://fleetadmin-web-nueva.onrender.com';
                }
                return window.location.origin || 'https://fleetadmin-web-nueva.onrender.com';
            }
        } catch (_) {}
        return 'https://fleetadmin-web-nueva.onrender.com';
    }

    async function _validateShiftOnServer(payload) {
        if (typeof fetch !== 'function') return null;
        try {
            const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 3500) : null;
            const res = await fetch(`${_getServerOriginShifts()}/api/shifts/validate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: ctrl ? ctrl.signal : undefined,
                body: JSON.stringify(payload)
            });
            if (timer) clearTimeout(timer);
            const json = await res.json().catch(() => null);
            return { status: res.status, data: json };
        } catch (_) {
            return null; // Offline fallback a validación local
        }
    }

    function onStartShiftInputChange() {
        const sel = document.getElementById('shiftVehicle');
        const opt = sel && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
        const vid = sel ? sel.value : '';
        const lastOdo = Number(opt?.getAttribute('data-last-odo') ?? _vehicleLastOdoMap[vid] ?? 0);
        const isAdminActor = _isAdminOrOwnerAccount();

        const hintEl = document.getElementById('shiftVehicleLastOdoHint');
        if (hintEl) {
            if (lastOdo > 0) {
                hintEl.innerHTML = isAdminActor
                    ? `🧭 Último odómetro registrado: <strong>${_formatKmAR(lastOdo)} km</strong> <span style="color:#34d399;">(Cuenta Administrador: sin tope de 400 km)</span>`
                    : `🧭 Último odómetro registrado: <strong>${_formatKmAR(lastOdo)} km</strong> (Rango válido al iniciar: <strong>${_formatKmAR(lastOdo)}</strong> a <strong>${_formatKmAR(lastOdo + MAX_SHIFT_KM)} km</strong>)`;
            } else {
                hintEl.innerHTML = `🧭 Vehículo sin odómetro previo registrado.`;
            }
        }

        const rawStart = document.getElementById('shiftOdometerStart')?.value;
        const errBox = document.getElementById('shiftStartErrorBox');
        if (!errBox) return;

        if (!rawStart || !String(rawStart).trim()) {
            errBox.style.display = 'none';
            errBox.textContent = '';
            return;
        }
        const odoKm = Units.toKm(_parseOdometerValue(rawStart));
        const check = _validateStartShiftData({ odometerKm: odoKm, lastOdometer: lastOdo, isAdmin: isAdminActor });
        if (!check.ok) {
            errBox.style.display = 'block';
            errBox.textContent = '🚨 ' + check.error;
        } else {
            errBox.style.display = 'none';
            errBox.textContent = '';
        }
    }

    function onEndShiftInputChange(startOdoKm) {
        const startKm = Number(startOdoKm) || 0;
        const isAdminActor = _isAdminOrOwnerAccount();
        const rawEnd = document.getElementById('shiftOdometerEnd')?.value;
        const rawEarn = document.getElementById('shiftEarnings')?.value;

        const kmPrevEl = document.getElementById('shiftEndKmPreview');
        const odoErrEl = document.getElementById('shiftEndOdoErrorBox');
        if (rawEnd && String(rawEnd).trim()) {
            const endKm = Units.toKm(_parseOdometerValue(rawEnd));
            if (isNaN(endKm) || endKm <= startKm) {
                if (kmPrevEl) kmPrevEl.style.display = 'none';
                if (odoErrEl) {
                    odoErrEl.style.display = 'block';
                    odoErrEl.textContent = isAdminActor
                        ? `🚨 Revisar datos de kilometraje: el odómetro final debe ser mayor al odómetro inicial (${_formatKmAR(startKm)} km).`
                        : `🚨 Revisar datos de kilometraje: el odómetro final debe ser mayor al odómetro inicial (${_formatKmAR(startKm)} km) y no superar el límite permitido de ${MAX_SHIFT_KM} km por turno.`;
                }
            } else {
                const diff = endKm - startKm;
                if (!isAdminActor && diff > MAX_SHIFT_KM) {
                    if (kmPrevEl) kmPrevEl.style.display = 'none';
                    if (odoErrEl) {
                        odoErrEl.style.display = 'block';
                        odoErrEl.textContent = `🚨 Revisar datos de kilometraje: la diferencia entre el odómetro inicial y final supera el límite permitido de ${MAX_SHIFT_KM} km por turno. (Calculado: ${_formatKmAR(diff)} km)`;
                    }
                } else {
                    if (odoErrEl) odoErrEl.style.display = 'none';
                    if (kmPrevEl) {
                        kmPrevEl.style.display = 'block';
                        kmPrevEl.textContent = isAdminActor
                            ? `📏 Recorrido calculado: ${_formatKmAR(diff)} km (Cuenta Administrador: sin tope de 400 km)`
                            : `📏 Recorrido calculado: ${_formatKmAR(diff)} km (máximo permitido: ${MAX_SHIFT_KM} km)`;
                    }
                }
            }
        } else {
            if (kmPrevEl) kmPrevEl.style.display = 'none';
            if (odoErrEl) odoErrEl.style.display = 'none';
        }

        const earnPrevEl = document.getElementById('shiftEarningsPreview');
        const earnErrEl = document.getElementById('shiftEndEarningsErrorBox');
        if (rawEarn !== undefined && rawEarn !== null && String(rawEarn).trim() !== '') {
            const parsedEarn = _parseEarningsInput(rawEarn);
            const earnVal = parsedEarn.amount;
            if (parsedEarn.hasTextNote) {
                if (earnErrEl) earnErrEl.style.display = 'none';
                if (earnPrevEl) {
                    earnPrevEl.style.display = 'block';
                    earnPrevEl.style.color = '#34d399';
                    if (!isNaN(earnVal) && earnVal > 0) {
                        earnPrevEl.textContent = `💰 Monto a registrar: ${_formatMoneyAR(earnVal)} — 📝 "${parsedEarn.earningsNote}"`;
                    } else {
                        earnPrevEl.textContent = `📝 Detalle a registrar: "${parsedEarn.earningsNote}"`;
                    }
                }
            } else if (isNaN(earnVal) || earnVal < MIN_SHIFT_EARNINGS) {
                if (earnPrevEl) {
                    earnPrevEl.style.display = 'block';
                    earnPrevEl.style.color = '#f87171';
                    earnPrevEl.textContent = `Monto a registrar: ${isNaN(earnVal) ? '$0' : _formatMoneyAR(earnVal)} (Mínimo requerido: $1.000)`;
                }
                if (earnErrEl) {
                    earnErrEl.style.display = 'block';
                    earnErrEl.textContent = '🚨 Revisar datos de dinero: el monto ingresado no puede ser menor a $1.000. Ingresá el importe completo sin abreviar (ej. 60000 en lugar de 60) o escribí un detalle.';
                }
            } else {
                if (earnPrevEl) {
                    earnPrevEl.style.display = 'block';
                    earnPrevEl.style.color = '#34d399';
                    earnPrevEl.textContent = `💰 Monto a registrar: ${_formatMoneyAR(earnVal)}`;
                }
                if (earnErrEl) earnErrEl.style.display = 'none';
            }
        } else {
            if (earnPrevEl) earnPrevEl.style.display = 'none';
            if (earnErrEl) earnErrEl.style.display = 'none';
        }
    }

    function selectShiftType(type) {
        selectedShiftType = type;
        document.querySelectorAll('.shift-type-option').forEach(el => {
            el.classList.toggle('selected', el.dataset.type === type);
        });
    }

    // --- RENDER TRADICIONAL: fetch datos async, devolver HTML completo ---
    async function render() {
        const role = Auth.getRole();
        const userId = Auth.getUserId();

        try {
            if (role === 'driver') {
                return await renderDriverView(userId);
            } else {
                return await renderOwnerView();
            }
        } catch (e) {
            console.error('⏱️ Shifts: render error:', e);
            return `
                <div style="text-align:center; padding:var(--space-8);">
                    <div style="font-size:3rem; margin-bottom:var(--space-4);">⚠️</div>
                    <h3>Error cargando turnos</h3>
                    <p style="color:var(--text-secondary); margin-top:var(--space-2);">${e.message || 'Error de conexión'}</p>
                    <button class="btn btn-primary" onclick="Router.navigate('shifts')" style="margin-top:var(--space-4);">🔄 Reintentar</button>
                </div>`;
        }
    }

    // --- Limpieza de Clones (Race Condition) ---
    async function cleanupDuplicateShifts(driverId) {
        const activeShifts = await DB.getActiveShifts();
        _lastActiveShiftsQueryFailed = Boolean(activeShifts && activeShifts._isErrorFallback);
        const driverActiveShifts = activeShifts.filter(s => String(s.driverId) === String(driverId));

        if (driverActiveShifts.length > 1) {
            console.warn(`🚨 MULTIPLES TURNOS ACTIVOS DETECTADOS para chofer ${driverId}. Limpiando clones...`);
            // Ordenar por fecha (el más reciente primero)
            driverActiveShifts.sort((a, b) => new Date(b.startTime) - new Date(a.startTime));

            const keepShift = driverActiveShifts[0]; // Mantener el más actual
            const duplicates = driverActiveShifts.slice(1);

            for (const dup of duplicates) {
                console.log(`🧹 Eliminando turno clon: ${dup.id}`);
                await DB.remove('shifts', dup.id);
            }
            return keepShift;
        }

        if (driverActiveShifts.length === 1) {
            return driverActiveShifts[0];
        }

        // Fallback directo de 1 solo nodo si existe active_shift_id en caché local
        const cachedShiftId = localStorage.getItem('active_shift_id');
        if (cachedShiftId) {
            try {
                const directShift = await DB.get('shifts', cachedShiftId);
                if (directShift && String(directShift.driverId) === String(driverId) && directShift.status === 'active') {
                    return directShift;
                }
            } catch (e) {
                console.warn('Error verificando cachedShiftId directo:', e);
            }
        }
        return undefined;
    }

    // --- Vista del Chofer ---
    async function renderDriverView(driverId) {
        // LAZY LOADING: Devolver esqueleto inmediatamente
        setTimeout(() => _hydratedDriverView(driverId), 50);

        const cachedShiftId = localStorage.getItem('active_shift_id');

        if (cachedShiftId) {
            // Priority 0: Instant Load
            return `
                <div id="shiftsContent">
                    <div class="shift-status">
                        <div class="stat-icon success" style="width:48px;height:48px;">🟢</div>
                        <div style="flex:1;">
                            <div style="font-weight:600; font-size:var(--font-size-lg);">${I18n.t('shift_active') || 'Turno Activo'}</div>
                            <div style="color:var(--text-secondary); font-size:var(--font-size-sm);">Recuperando conexión...</div>
                        </div>
                    </div>
                    <div class="shift-timer">
                        <div class="splash-loader-bar" style="max-width:100px; margin:0 auto var(--space-4);"></div>
                        <p style="text-align:center; color:var(--text-secondary); font-size:14px;">Sincronizando estado...</p>
                    </div>
                </div>
            `;
        } else {
            return `
                <div id="shiftsContent">
                    <div style="text-align:center; padding:var(--space-8);">
                        <div class="splash-loader-bar" style="max-width:200px; margin:0 auto;"></div>
                        <p style="margin-top:var(--space-4); font-weight:600; color:var(--text-secondary);">Cargando tu turno...</p>
                    </div>
                </div>
            `;
        }
    }

    async function _hydratedDriverView(driverId) {
        try {
            const vehicles = await DB.getAll('vehicles');

            // v122: Banner de Advertencia por Optimización de Batería (Android)
            let batteryBannerHTML = '';
            const isBannerDismissed = localStorage.getItem('battery_banner_dismissed') === 'true' || localStorage.getItem('battery_exemption_granted') === 'true';

            if (!isBannerDismissed && typeof window !== 'undefined' && window.NativeServiceBridge && typeof window.NativeServiceBridge.isBatteryOptimized === 'function') {
                try {
                    if (!window.NativeServiceBridge.isBatteryOptimized()) {
                        localStorage.setItem('battery_exemption_granted', 'true');
                        localStorage.setItem('battery_banner_dismissed', 'true');
                    } else {
                        batteryBannerHTML = `
                            <div id="batteryOptimizationBanner" style="position:relative; background:linear-gradient(135deg, #eab308, #ca8a04); color:#ffffff; padding:16px; border-radius:12px; margin-bottom:20px; box-shadow: 0 4px 12px rgba(202,138,4,0.2); transition: opacity 0.3s ease, transform 0.3s ease;">
                                <button onclick="ShiftsModule.dismissBatteryBanner()" style="position:absolute; top:10px; right:12px; background:rgba(0,0,0,0.15); border:none; color:#ffffff; width:28px; height:28px; border-radius:50%; font-size:14px; font-weight:bold; cursor:pointer; display:flex; align-items:center; justify-content:center;" aria-label="Cerrar">✕</button>
                                <div style="display:flex; align-items:flex-start; gap:12px; padding-right:24px;">
                                    <span style="font-size:1.8rem; line-height:1;">⚠️</span>
                                    <div style="flex:1;">
                                        <div style="font-weight:800; font-size:14px; margin-bottom:4px; letter-spacing:0.5px;">⚠️ BATERÍA OPTIMIZADA</div>
                                        <div style="font-size:12px; opacity:0.95; line-height:1.4; margin-bottom:12px;">El sistema podría apagar el GPS si bloquéas la pantalla. Desactivá el ahorro de batería para esta app.</div>
                                        <button onclick="ShiftsModule.dismissBatteryBanner(); localStorage.setItem('battery_exemption_granted','true'); if(typeof AndroidServices !== 'undefined') { AndroidServices.requestBatteryExemption(); } else if(window.NativeServiceBridge && window.NativeServiceBridge.requestBatteryExemption) { window.NativeServiceBridge.requestBatteryExemption(); }" style="background:#ffffff; color:#854d0e; font-weight:700; border:none; border-radius:8px; padding:8px 12px; font-size:11px; cursor:pointer; text-transform:uppercase; display:inline-flex; align-items:center; gap:6px; box-shadow:0 2px 4px rgba(0,0,0,0.1);">
                                            🔋 Configurar Ahora
                                        </button>
                                    </div>
                                </div>
                            </div>
                        `;
                    }
                } catch (e) { console.warn(e); }
            }

            // 1. Limpiar duplicados automáticamente (ahora rápido, sin cargar todo)
            let activeShift = await cleanupDuplicateShifts(driverId);
            const cachedShiftId = localStorage.getItem('active_shift_id');

            const container = document.getElementById('shiftsContent');
            if (!container) return; // El usuario cambió de pantalla

            // Verificación puntual directa antes de declarar cierre remoto
            if (!activeShift && cachedShiftId) {
                let verifyShift = undefined;
                let directFetchFailed = false;
                try {
                    verifyShift = await DB.get('shifts', cachedShiftId);
                } catch (e) {
                    directFetchFailed = true;
                }

                if (verifyShift && verifyShift.status === 'active') {
                    activeShift = verifyShift;
                } else {
                    const confirmedClosed =
                        (verifyShift && (verifyShift.status === 'completed' || verifyShift.shiftState === 'FINALIZADO_TURNO')) ||
                        (verifyShift === undefined && !directFetchFailed && !_lastActiveShiftsQueryFailed && navigator.onLine !== false);

                    if (confirmedClosed) {
                        console.log('🔄 Turno confirmado como finalizado en servidor. Limpiando localStorage.');
                        _cleanupAfterShiftEnded();
                        if (typeof Components !== 'undefined') {
                            Components.showToast('Tu turno fue finalizado por el administrador.', 'info');
                        }
                    } else {
                        console.warn('⚠️ Timeout/offline verificando turno activo; se preserva active_shift_id localmente.');
                        if (typeof Components !== 'undefined') {
                            Components.showToast('⚠️ Conexión lenta al verificar turno. Reintentando en segundo plano...', 'warning');
                        }
                    }
                }
            }

            if (activeShift) {
                // Sincronización silenciosa (mantener localStorage actualizado si venía de otro lado)
                localStorage.setItem('active_shift_id', activeShift.id);
                localStorage.setItem('active_shift_state', 'true');
                localStorage.setItem('active_shift_status', 'IN_PROGRESS');
                // Guardar caché puntual del turno activo para resiliencia offline
                try { localStorage.setItem(`fleetadmin_cache_shifts_${activeShift.id}`, JSON.stringify(activeShift)); } catch (ce) { /* quota */ }
                // Sincronizar estado turno activo en AndroidServices y bloqueo/heartbeat Web
                if (typeof AndroidServices !== 'undefined') {
                    const activeVeh = vehicles.find(v => v && String(v.id) === String(activeShift.vehicleId));
                    if (typeof AndroidServices.enableForegroundService === 'function' && (!AndroidServices.isTrackingActive || !AndroidServices.isTrackingActive())) {
                        AndroidServices.enableForegroundService(activeShift.id, activeVeh ? activeVeh.plate : null);
                    }
                    if (typeof AndroidServices.setShiftActive === 'function') { AndroidServices.setShiftActive(true); }
                }
                if (typeof App !== 'undefined') {
                    if (typeof App.armShiftBackLock === 'function') App.armShiftBackLock();
                    if (typeof App.startShiftHeartbeat === 'function') App.startShiftHeartbeat();
                }

                container.innerHTML = batteryBannerHTML + renderActiveShift(activeShift, vehicles);
                return;
            }

            // Detectar vehículos ocupados por CUALQUIER turno activo
            const allActiveShifts = await DB.getActiveShifts();
            const occupiedVehicleIds = new Set(allActiveShifts.map(s => String(s.vehicleId)));
            const vehicleDriverMap = {};
            for (const s of allActiveShifts) {
                vehicleDriverMap[String(s.vehicleId)] = s.driverName || 'Otro chofer';
            }

            // Solo traemos los últimos 60 completados para historial y odómetro de referencia por vehículo
            const completed = await DB.getRecentCompletedShifts(60);
            _vehicleLastOdoMap = {};
            for (const v of vehicles) {
                _vehicleLastOdoMap[String(v.id)] = _getVehicleLastOdometer(v, completed);
            }
            const myCompleted = completed.filter(s => String(s.driverId) === String(driverId))
                .sort((a, b) => new Date(b.startTime) - new Date(a.startTime));

            // Renderizar tabla asíncronamente para no bloquear el hilo
            const tableHtml = myCompleted.length > 0 ? await renderShiftTable(myCompleted) : `<p style="color:var(--text-tertiary);">${I18n.t('shift_no_history')}</p>`;

            container.innerHTML = batteryBannerHTML + `
                <div class="shift-status" style="justify-content:center; flex-direction:column; text-align:center;">
                    <div style="font-size:2.5rem; margin-bottom:var(--space-3);">🕐</div>
                    <div style="font-size:var(--font-size-lg); font-weight:600;">${I18n.t('shift_inactive')}</div>
                </div>

            <!-- Widget Estado Copiloto de Fotomultas y Tránsito -->
            <div class="card" style="padding: 12px 14px; margin-bottom: var(--space-4); background: linear-gradient(135deg, rgba(15,23,42,0.03), rgba(239,68,68,0.06)); border: 1px solid rgba(239,68,68,0.25); border-radius: 12px; display: flex; flex-direction: column; gap: 10px;">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px;">
                    <div style="display: flex; align-items: center; gap: 10px;">
                        <span style="font-size: 22px;">🛡️</span>
                        <div>
                            <div style="font-weight: 700; font-size: 13px; color: var(--text-primary); display: flex; align-items: center; gap: 6px;">
                                Copiloto Fotomultas y Tránsito
                                <span style="background: #10b981; color: white; font-size: 9px; padding: 1px 6px; border-radius: 8px; font-weight: 800;">ACTIVO</span>
                            </div>
                            <div style="font-size: 11px; color: var(--text-secondary);">80 cámaras oficiales + alertas de operativos en vivo</div>
                        </div>
                    </div>
                </div>
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                    <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                        <span style="font-size: 11px; font-weight: 600; color: var(--text-secondary); display: flex; align-items: center; gap: 4px;">
                            🔊 Audio prioritario del sistema
                        </span>
                        <button type="button" class="btn btn-outline" onclick="Components.showSuggestionModal()" style="padding: 6px 10px; font-size: 11px; font-weight: 700; border-color: rgba(99, 102, 241, 0.45); background: rgba(99, 102, 241, 0.12); color: #818cf8; border-radius: 8px; white-space: nowrap; cursor: pointer;">
                            💡 Sugerencia Desarrollador
                        </button>
                        <button type="button" class="btn btn-outline" onclick="Router.navigate('invoicing')" style="padding: 6px 10px; font-size: 11px; font-weight: 800; border-color: rgba(56, 189, 248, 0.5); background: rgba(30, 58, 138, 0.35); color: #38bdf8; border-radius: 8px; white-space: nowrap; cursor: pointer;">
                            🧾 Facturar Viaje (Factura C)
                        </button>
                    </div>
                    <button type="button" class="copilot-mic-circle-btn" onclick="VoiceAlertModule.showRecordModal()" title="Reportar control policial u operativo de tránsito por voz" aria-label="Reportar Alerta por Voz">
                        🎤
                    </button>
                </div>
            </div>

            <!-- Iniciar nuevo turno -->
            <div class="card" style="margin-bottom:var(--space-6);">
                <h3 style="margin-bottom:var(--space-4);">${I18n.t('shift_start')}</h3>

                <div class="form-group">
                    <label class="form-label">${I18n.t('shift_type')}</label>
                    <div class="role-selector" id="shiftTypeSelector" style="margin-bottom:var(--space-2);">
                        <button class="role-option shift-type-option selected" data-type="day" onclick="ShiftsModule.selectShiftType('day')">
                            <span class="role-icon">🌅</span>
                            <span class="role-label">06:00 - 18:00</span>
                        </button>
                        <button class="role-option shift-type-option" data-type="night" onclick="ShiftsModule.selectShiftType('night')">
                            <span class="role-icon">🌙</span>
                            <span class="role-label">18:00 - 06:00</span>
                        </button>
                    </div>
                </div>

                <div class="form-group">
                    <label class="form-label">${I18n.t('shift_select_vehicle')}</label>
                    <select class="form-select" id="shiftVehicle" onchange="ShiftsModule.onStartShiftInputChange()">
                        ${vehicles.map(v => {
                const isOccupied = occupiedVehicleIds.has(String(v.id));
                const usedBy = vehicleDriverMap[String(v.id)] || '';
                const vIcon = v.vehicleType === 'moto' ? '🏍️' : '🚗';
                const vSub = (v.vehicleType === 'moto' && v.motoSubType) ? ` [${v.motoSubType === 'cadete' ? 'Cadete' : 'Remis'}]` : '';
                const lastOdo = _vehicleLastOdoMap[String(v.id)] || 0;
                const lastLabel = lastOdo > 0 ? `Último: ${_formatKmAR(lastOdo)} km` : 'Sin registro previo';
                if (isOccupied) {
                    return `<option value="${v.id}" data-last-odo="${lastOdo}" disabled style="color:#ef4444; font-weight:600;">🔒 ${vIcon} ${v.name} — ${v.plate}${vSub} (${lastLabel}) — En uso por ${usedBy}</option>`;
                }
                return `<option value="${v.id}" data-last-odo="${lastOdo}">✅ ${vIcon} ${v.name} — ${v.plate}${vSub} (${lastLabel})</option>`;
            }).join('')}
                    </select>
                    <div id="shiftVehicleLastOdoHint" style="margin-top:6px; font-size:0.8rem; color:#38bdf8; font-weight:600;"></div>
                </div>

                <div class="form-group">
                    <label class="form-label">${I18n.t('shift_odometer_start')} (${Units.distanceLabel()})</label>
                    <input type="text" class="form-input" id="shiftOdometerStart"
                        placeholder="Ej: 196149" inputmode="numeric" oninput="ShiftsModule.onStartShiftInputChange()">
                    <div id="shiftStartErrorBox" style="display:none; margin-top:8px; padding:10px 12px; border-radius:8px; background:rgba(239,68,68,0.14); border:1.5px solid #ef4444; color:#fecaca; font-size:0.84rem; font-weight:700; line-height:1.4;"></div>
                </div>

                ${Components.renderPhotoCapture('shiftOdoStart', I18n.t('shift_odometer_photo'))}

                <button class="btn btn-success btn-block btn-lg" onclick="ShiftsModule.startShift(event)">
                    ▶️ ${I18n.t('shift_start')}
                </button>
            </div>

            <!-- Historial -->
            <div class="dashboard-section">
                <div class="dashboard-section-title">📋 Últimos Turnos</div>
                ${tableHtml}
            </div>
        `;
        setTimeout(() => ShiftsModule.onStartShiftInputChange(), 40);
        } catch (e) {
            console.error('Error in _hydratedDriverView', e);
            document.getElementById('shiftsContent').innerHTML = `<p style="color:red; text-align:center;">Error cargando turnos: ${e.message}</p>`;
        }
    }

    // --- Turno activo ---
    function renderActiveShift(shift, vehicles) {
        const vehicle = vehicles.find(v => v.id === shift.vehicleId);

        // Guardar datos del turno activo para el SOS FAB
        _activeShiftId = shift.id;
        _activeVehicleId = shift.vehicleId;
        _activeVehicleName = vehicle ? `${vehicle.name} — ${vehicle.plate}` : '';

        const startTime = new Date(shift.startTime);
        const extensionMs = (shift.extendedHours || 0) * 60 * 60 * 1000;
        const shiftDuration = (12 * 60 * 60 * 1000) + extensionMs; // 12 horas + extensión dinámica
        const endTime = new Date(startTime.getTime() + shiftDuration);
        const now = Date.now();
        const remaining = Math.max(0, endTime - now);
        const elapsed = now - startTime;
        const progress = Math.min(100, (elapsed / shiftDuration) * 100);

        const hours = Math.floor(remaining / 3600000);
        const mins = Math.floor((remaining % 3600000) / 60000);
        const secs = Math.floor((remaining % 60000) / 1000);

        const html = `
            <div class="shift-status">
                <div class="stat-icon success" style="width:48px;height:48px;">🟢</div>
                <div style="flex:1;">
                    <div style="font-weight:600; font-size:var(--font-size-lg);">${I18n.t('shift_active')}</div>
                    <div style="color:var(--text-secondary); font-size:var(--font-size-sm); display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                        <span>${vehicle?.vehicleType === 'moto' ? '🏍️' : '🚗'}</span>
                        <span>${vehicle?.name || ''} — ${vehicle?.plate || ''}</span>
                        ${vehicle?.vehicleType === 'moto' ? `<span class="badge" style="font-size:0.65rem; background:#f59e0b; color:#fff; padding:1px 6px; border-radius:4px;">${vehicle.motoSubType === 'cadete' ? 'Cadete' : 'Remis'}</span>` : ''}
                        <span style="font-size:10px; color:#f59e0b; background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.3); padding:1px 6px; border-radius:6px; font-weight:700;" title="No se permite cambiar de vehículo ni cerrar sesión hasta finalizar el turno">🔒 Vehículo bloqueado en turno</span>
                    </div>
                    ${(vehicle && vehicle.companiaSeguro) ? `
                    <div style="margin-top:var(--space-2); padding-top:var(--space-2); border-top:1px solid rgba(0,0,0,0.05); display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:var(--space-2);">
                        <div style="font-size:var(--font-size-xs); line-height:1.2; color:var(--text-secondary);">
                            <strong style="color:var(--text-primary);">${I18n.t('shift_insurance') || 'Seguro'}:</strong> ${vehicle.companiaSeguro} ${vehicle.tipoCobertura ? `(${vehicle.tipoCobertura})` : ''}
                        </div>
                        ${vehicle.telefonoAuxilio ? `
                        <a href="tel:${vehicle.telefonoAuxilio}" onclick="event.stopPropagation();" style="display:inline-flex; align-items:center; gap:4px; padding:4px 8px; background:var(--bg-tertiary); color:var(--text-primary); border:1px solid var(--border-color); border-radius:4px; text-decoration:none; font-size:11px; font-weight:600;">
                            🚜 ${I18n.t('shift_call_tow') || 'Auxilio'}
                        </a>` : ''}
                    </div>` : ''}
                </div>
                <span class="badge ${shift.shiftType === 'night' ? 'badge-warning' : 'badge-success'}" style="align-self:flex-start;">
                    ${shift.shiftType === 'night' ? '🌙 18-06' : '🌅 06-18'}
                </span>
            </div>

            <div class="shift-timer">
                <div class="shift-timer-label">${I18n.t('shift_time_remaining')}</div>
                <div class="shift-timer-display" id="shiftTimerDisplay">
                    ${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}
                </div>
                <div class="progress-bar" style="margin-top:var(--space-4);">
                    <div class="progress-fill ${progress > 90 ? 'danger' : progress > 75 ? 'warning' : ''}"
                        style="width:${progress}%"></div>
                </div>
                <div style="margin-top:var(--space-4); display:flex; gap:var(--space-2); align-items:center; justify-content:space-between; flex-wrap:wrap;">
                    <div style="font-size:var(--font-size-xs); color:var(--text-tertiary); text-align:left;">
                        ${I18n.t('shift_odometer_start')}: ${Units.formatDistance(shift.startOdometer)}
                        ${shift.extendedHours ? `<br><strong style="color:#10b981; font-size:11px;">⚡ Extendido +${shift.extendedHours}hs</strong>` : ''}
                    </div>
                    <button class="btn btn-outline" onclick="ShiftsModule.extendActiveShift('${shift.id}')" style="padding:var(--space-2) var(--space-3); font-size:var(--font-size-sm); display:inline-flex; align-items:center; gap:6px; border-color:rgba(16,185,129,0.4); color:#10b981; font-weight:600; min-height:unset; height:auto;">
                        ➕ Extender 2hs
                    </button>
                    <button class="btn btn-outline" onclick="Router.navigate('invoicing')" style="padding:var(--space-2) var(--space-3); font-size:var(--font-size-sm); display:inline-flex; align-items:center; gap:6px; border-color:rgba(56,189,248,0.5); background:rgba(30,58,138,0.3); color:#38bdf8; font-weight:700; min-height:unset; height:auto;">
                        🧾 Emitir Factura C
                    </button>
                </div>
            </div>

            <!-- Widget Estado Copiloto de Fotomultas y Tránsito -->
            <div class="card" style="padding: 12px 14px; margin-bottom: var(--space-4); background: linear-gradient(135deg, rgba(15,23,42,0.03), rgba(239,68,68,0.06)); border: 1px solid rgba(239,68,68,0.25); border-radius: 12px; display: flex; flex-direction: column; gap: 10px;">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px;">
                    <div style="display: flex; align-items: center; gap: 10px;">
                        <span style="font-size: 22px;">🛡️</span>
                        <div>
                            <div style="font-weight: 700; font-size: 13px; color: var(--text-primary); display: flex; align-items: center; gap: 6px;">
                                Copiloto Fotomultas y Tránsito
                                <span style="background: #10b981; color: white; font-size: 9px; padding: 1px 6px; border-radius: 8px; font-weight: 800;">ACTIVO</span>
                            </div>
                            <div style="font-size: 11px; color: var(--text-secondary);">80 cámaras oficiales + alertas de operativos en vivo</div>
                        </div>
                    </div>
                </div>
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                    <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                        <span style="font-size: 11px; font-weight: 600; color: var(--text-secondary); display: flex; align-items: center; gap: 4px;">
                            🔊 Audio prioritario del sistema
                        </span>
                        <button type="button" class="btn btn-outline" onclick="Components.showSuggestionModal()" style="padding: 6px 10px; font-size: 11px; font-weight: 700; border-color: rgba(99, 102, 241, 0.45); background: rgba(99, 102, 241, 0.12); color: #818cf8; border-radius: 8px; white-space: nowrap; cursor: pointer;">
                            💡 Sugerencia Desarrollador
                        </button>
                        <button type="button" class="btn btn-outline" onclick="Router.navigate('invoicing')" style="padding: 6px 10px; font-size: 11px; font-weight: 800; border-color: rgba(56, 189, 248, 0.5); background: rgba(30, 58, 138, 0.35); color: #38bdf8; border-radius: 8px; white-space: nowrap; cursor: pointer;">
                            🧾 Facturar Viaje (Factura C)
                        </button>
                    </div>
                    <button type="button" class="copilot-mic-circle-btn" onclick="VoiceAlertModule.showRecordModal()" title="Reportar control policial u operativo de tránsito por voz" aria-label="Reportar Alerta de Control">
                        🎤
                    </button>
                </div>
            </div>

            <!-- Estado de Disponibilidad y Pasajero Asignado -->
            <div id="driverAvailabilitySlot">${typeof DispatchModule !== 'undefined' && typeof DispatchModule.renderAvailabilitySelector === 'function' ? DispatchModule.renderAvailabilitySelector() : ''}</div>
            <div id="driverAssignedPassengerBox"></div>

            <!-- Botón SOS de Emergencia (solo chofer en turno activo) -->
            ${Auth.isDriver() && typeof SOSModule !== 'undefined' ? SOSModule.renderSOSButton(shift.id, shift.vehicleId, vehicle ? `${vehicle.name} — ${vehicle.plate}` : '') : ''}

            <!-- Finalizar turno -->
            <div class="card">
                <h3 style="margin-bottom:var(--space-4);">⏹️ ${I18n.t('shift_end')}</h3>

                <div class="form-group">
                    <label class="form-label">${I18n.t('shift_odometer_end')} (${Units.distanceLabel()}) — Inicial: ${_formatKmAR(shift.startOdometer)} km</label>
                    <input type="text" class="form-input" id="shiftOdometerEnd"
                        placeholder="Ej: ${_formatKmAR((Number(shift.startOdometer) || 0) + 120)}" inputmode="numeric"
                        oninput="ShiftsModule.onEndShiftInputChange(${Number(shift.startOdometer) || 0})">
                    <div id="shiftEndKmPreview" style="display:none; margin-top:6px; font-size:0.82rem; color:#38bdf8; font-weight:700;"></div>
                    <div id="shiftEndOdoErrorBox" style="display:none; margin-top:8px; padding:10px 12px; border-radius:8px; background:rgba(239,68,68,0.14); border:1.5px solid #ef4444; color:#fecaca; font-size:0.84rem; font-weight:700; line-height:1.4;"></div>
                </div>

                ${Components.renderPhotoCapture('shiftOdoEnd', I18n.t('shift_odometer_photo'))}

                <div class="form-group">
                    <label class="form-label">${I18n.t('shift_earnings')} (${I18n.t('unit_currency')} — Podés escribir monto o texto)</label>
                    <input type="text" class="form-input" id="shiftEarnings"
                        placeholder="Ej: 60000 o 60000 efectivo" inputmode="text" autocomplete="off"
                        oninput="ShiftsModule.onEndShiftInputChange(${Number(shift.startOdometer) || 0})">
                    <div id="shiftEarningsPreview" style="display:none; margin-top:6px; font-size:0.86rem; font-weight:800;"></div>
                    <div id="shiftEndEarningsErrorBox" style="display:none; margin-top:8px; padding:10px 12px; border-radius:8px; background:rgba(239,68,68,0.14); border:1.5px solid #ef4444; color:#fecaca; font-size:0.84rem; font-weight:700; line-height:1.4;"></div>
                </div>

                ${Components.renderPhotoCapture('shiftEarningsPhoto', I18n.t('shift_earnings_photo'))}

                <button class="btn btn-danger btn-block btn-lg btn-end-shift" onclick="ShiftsModule.endShift('${shift.id}', event)">
                    ⏹️ ${I18n.t('shift_end')}
                </button>
            </div>
        `;

        // Iniciar timer en tiempo real después de renderizar
        setTimeout(() => startTimer(shift), 100);
        setTimeout(() => {
            if (typeof Router !== 'undefined' && typeof Router.loadModule === 'function') {
                Router.loadModule('dispatch').then(() => {
                    if (typeof DispatchModule !== 'undefined') {
                        const slot = document.getElementById('driverAvailabilitySlot');
                        if (slot && typeof DispatchModule.renderAvailabilitySelector === 'function') {
                            slot.innerHTML = DispatchModule.renderAvailabilitySelector();
                        }
                        if (typeof DispatchModule.hydrateDriverTripPanel === 'function') {
                            DispatchModule.hydrateDriverTripPanel('driverAssignedPassengerBox');
                        }
                    }
                }).catch(() => {});
            }
        }, 120);

        return html;
    }

    // --- Vista del Dueño (todos los turnos) ---
    async function renderOwnerView() {
        // LAZY LOADING
        setTimeout(() => _hydratedOwnerView(), 50);

        return `
            <div id="ownerShiftsContent">
                <div style="text-align:center; padding:var(--space-8);">
                    <div class="splash-loader-bar" style="max-width:200px; margin:0 auto;"></div>
                    <p style="margin-top:var(--space-4); font-weight:600; color:var(--text-secondary);">Cargando panel de turnos...</p>
                </div>
            </div>
        `;
    }

    async function _hydratedOwnerView() {
        try {
            const activeShifts = await DB.getActiveShifts();

            // Detectar si hay conductores con múltiples turnos activos y corregirlos silenciosamente
            const activeDrivers = new Set();
            let hadDuplicates = false;
            for (const s of activeShifts) {
                if (activeDrivers.has(s.driverId)) {
                    hadDuplicates = true;
                    await cleanupDuplicateShifts(s.driverId);
                } else {
                    activeDrivers.add(s.driverId);
                }
            }

            // Solo reconsultar si realmente se limpiaron duplicados
            let cleanActiveShifts = hadDuplicates ? await DB.getActiveShifts() : [...activeShifts];

            // Obtener versiones y posiciones en tiempo real desde driver_positions (una sola vez)
            let positionsMap = {};
            try {
                if (typeof firebase !== 'undefined' && firebase.database) {
                    const posSnap = await firebase.database().ref('driver_positions').once('value');
                    positionsMap = posSnap.val() || {};
                }
            } catch (e) {
                console.warn('No se pudieron obtener driver_positions para conciliación:', e);
            }

            // Conciliar choferes que reportan IN_PROGRESS en driver_positions vs turnos activos reales
            const nowMs = Date.now();
            const currentFleet = (typeof Auth !== 'undefined' && Auth.getFleetId()) || (typeof DB.getFleet === 'function' ? DB.getFleet() : '');
            const cleanFleetId = String(currentFleet || '').replace(/^fleets\//, '');
            const activeDriverIds = new Set(cleanActiveShifts.map(s => String(s.driverId)));

            for (const [driverKey, pos] of Object.entries(positionsMap)) {
                if (!pos || typeof pos !== 'object') continue;
                if (cleanFleetId && pos.fleetId && String(pos.fleetId) !== cleanFleetId) continue;

                const hb = pos.last_heartbeat ? Number(pos.last_heartbeat) : (pos.updated_at ? new Date(pos.updated_at).getTime() : 0);
                const isRecent = hb && (nowMs - hb <= 15 * 60 * 1000);
                if (!isRecent) continue;

                if (pos.shift_status === 'IN_PROGRESS' && pos.status === 'active' && !activeDriverIds.has(String(driverKey))) {
                    if (pos.shiftId) {
                        const refShift = await DB.get('shifts', pos.shiftId);
                        if (refShift && (refShift.status === 'active' || refShift.shiftState === 'IN_PROGRESS')) {
                            cleanActiveShifts.push({ ...refShift, id: refShift.id || pos.shiftId });
                            activeDriverIds.add(String(driverKey));
                        } else if (refShift && (refShift.status === 'completed' || refShift.shiftState === 'FINALIZADO_TURNO')) {
                            // Auto-sanear shiftId obsoleto en driver_positions para eliminar desincronización mapa/turnos
                            firebase.database().ref(`driver_positions/${driverKey}`).update({
                                shiftId: null,
                                shift_status: 'IDLE'
                            }).catch(() => {});
                        }
                    }
                }
            }

            // Cargar solo los últimos 20 completados usando la función optimizada
            const completed = await DB.getRecentCompletedShifts(20);
            completed.sort((a, b) => new Date(b.startTime) - new Date(a.startTime));

            const container = document.getElementById('ownerShiftsContent');
            if (!container) return;

            const tableHtml = completed.length > 0 ? await renderShiftTable(completed) : `<p style="color:var(--text-tertiary);">${I18n.t('shift_no_history')}</p>`;
            const cardsHtml = await renderActiveShiftsCards(cleanActiveShifts, positionsMap);

            container.innerHTML = `
                <!-- Turnos activos -->
                ${cleanActiveShifts.length > 0 ? `
                    <div class="dashboard-section">
                        <div class="dashboard-section-title">🟢 ${I18n.t('dash_active_shifts')} (${cleanActiveShifts.length})</div>
                        ${cardsHtml}
                    </div>
                ` : `
                    <div class="shift-status" style="justify-content:center; flex-direction:column; text-align:center;">
                        <div style="font-size:2rem; margin-bottom:var(--space-2);">😴</div>
                        <div style="color:var(--text-secondary);">${I18n.t('shift_inactive')}</div>
                    </div>
                `}

                <!-- Historial completo -->
                <div class="dashboard-section">
                    <div class="dashboard-section-title">📋 Últimos Turnos (Historial Rápido)</div>
                    ${tableHtml}
                </div>
            `;
        } catch (e) {
            console.error('Error in _hydratedOwnerView', e);
            document.getElementById('ownerShiftsContent').innerHTML = `<p style="color:red; text-align:center;">Error: ${e.message}</p>`;
        }
    }

    async function renderActiveShiftsCards(shifts, preloadedPositionsMap = null) {
        let html = '<div class="content-grid">';
        
        // Obtener versiones de app en tiempo real desde driver_positions (reusar mapa si ya se cargó)
        let positionsMap = preloadedPositionsMap || {};
        if (!preloadedPositionsMap) {
            try {
                if (typeof firebase !== 'undefined' && firebase.database) {
                    const posSnap = await firebase.database().ref('driver_positions').once('value');
                    positionsMap = posSnap.val() || {};
                }
            } catch (e) {
                console.warn('No se pudieron obtener driver_positions para versiones:', e);
            }
        }

        for (const s of shifts) {
            const driver = await DB.get('users', s.driverId);
            const vehicle = await DB.get('vehicles', s.vehicleId);
            const driverDisplayName = driver?.name || s.driverName || 'Conductor desconocido';

            const posData = positionsMap[s.driverId] || {};
            const appVersion = driver?.appVersion || s.appVersion || posData.appVersion || 'Desconocida';
            const versionBadge = typeof Components !== 'undefined' && Components.getVersionBadge
                ? Components.getVersionBadge(appVersion)
                : '';

            html += `
                <div class="card">
                    <div style="display:flex; align-items:center; gap:var(--space-3); margin-bottom:var(--space-3);">
                        <div class="stat-icon success">⏱️</div>
                        <div style="flex:1;">
                            <div style="font-weight:700; font-size:var(--font-size-base); color:var(--color-primary-light); display:flex; align-items:center; gap:8px;">
                                👤 ${driverDisplayName} ${versionBadge}
                            </div>
                            <div style="font-size:var(--font-size-xs); color:var(--text-tertiary);">
                                🚗 ${vehicle?.name || ''} — ${vehicle?.plate || ''}
                            </div>
                        </div>
                        <span class="badge ${s.shiftType === 'night' ? 'badge-warning' : 'badge-success'}">
                            ${s.shiftType === 'night' ? '🌙 18-06' : '🌅 06-18'}
                        </span>
                    </div>
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                        <div style="font-size:var(--font-size-xs); color:var(--text-secondary);">
                            ${I18n.t('shift_odometer_start')}: ${Units.formatDistance(s.startOdometer)} |
                            ${new Date(s.startTime).toLocaleString([], { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}
                        </div>
                        ${Auth.isOwner() ? `
                        <div style="display:flex; gap:var(--space-2); align-items:center; flex-wrap:wrap;">
                            <button class="btn btn-sm btn-warning" onclick="ShiftsModule.openAdminCloseShiftModal('${s.id}')" title="Cerrar turno manualmente" style="padding:5px 10px; font-size:12px; font-weight:700; min-height:unset; height:auto;">🔒 Cerrar Turno</button>
                            <button class="btn btn-icon btn-primary" onclick="ShiftsModule.editShift('${s.id}')" title="Editar" style="padding:4px; font-size:12px;">✏️</button>
                            <button class="btn btn-icon btn-danger" onclick="ShiftsModule.deleteShift('${s.id}')" title="Eliminar" style="padding:4px; font-size:12px;">🗑️</button>
                        </div>
                        ` : ''}
                    </div>
                </div>
            `;
        }
        html += '</div>';
        return html;
    }

    async function renderShiftTable(shifts) {
        // Resolver nombres de choferes y vehículos
        let rows = '';
        for (const s of shifts.slice(0, 50)) { // Mostrar hasta 50
            const driver = await DB.get('users', s.driverId);
            const vehicle = await DB.get('vehicles', s.vehicleId);
            // Prioridad: nombre guardado en el turno > nombre del usuario en DB > email > guion
            const driverName = s.driverName || driver?.name || driver?.email || '-';
            // Vehículo: nombre guardado en turno > lookup en DB > ID
            const vehicleName = s.vehicleName || (vehicle ? `${vehicle.name} — ${vehicle.plate}` : `#${s.vehicleId}`);
            rows += `
                <tr>
                    <td data-label="${I18n.t('date')}">${new Date(s.startTime).toLocaleDateString()} ${new Date(s.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}</td>
                    <td data-label="${I18n.t('mech_vehicle')}">${vehicleName}</td>
                    <td data-label="${I18n.t('shift_type')}">
                        <div style="display:flex; align-items:center; gap:6px;">
                            ${s.shiftType === 'night' ? '🌙' : '🌅'}
                            <span>${new Date(s.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })} - ${s.endTime ? new Date(s.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '--:--'}</span>
                        </div>
                    </td>
                    <td data-label="${I18n.t('shift_driver')}">${driverName}</td>
                    <td data-label="${I18n.t('shift_odometer_start')}">${Units.formatDistance(s.startOdometer)}</td>
                    <td data-label="${I18n.t('shift_odometer_end')}">${s.endOdometer ? Units.formatDistance(s.endOdometer) : '-'}</td>
                    <td data-label="${I18n.t('shift_total_km')}">${s.endOdometer ? Units.formatDistance(s.endOdometer - s.startOdometer) : '-'}</td>
                    <td data-label="${I18n.t('shift_earnings')}">
                        ${Auth.isOwner() ? (
                            s.earningsNote && !(Number(s.earnings) > 0)
                                ? `<span style="font-weight:700; color:#fbbf24;">📝 ${Components.escapeHTML(s.earningsNote)}</span><div style="font-size:11px; color:var(--text-tertiary); margin-top:2px;">(${I18n.t('unit_currency')}0)</div>`
                                : `${I18n.t('unit_currency')}${(Number(s.earnings) || 0).toLocaleString()}${s.earningsNote ? `<div style="font-size:11px; color:var(--text-secondary); margin-top:2px;">📝 ${Components.escapeHTML(s.earningsNote)}</div>` : ''}`
                        ) : '-'}
                    </td>
                    <td data-label="📷">
                        ${s.earningsPhoto ? `<button class="btn btn-ghost btn-sm" onclick="ShiftsModule.previewPhoto('${s.id}')" title="Ver captura">👁️</button>` : '-'}
                    </td>
                    ${Auth.isOwner() ? `
                    <td data-label="Acciones">
                        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; justify-content:flex-end;">
                            <button class="btn btn-sm btn-secondary" onclick="ShiftsModule.openSpeedAudit('${s.id}')" title="Auditar Velocidad (OSM)" style="padding:4px 8px; font-size:12px; border-color:#38bdf8; color:#38bdf8; font-weight:700;">🚦 Auditar</button>
                            <button class="btn btn-icon btn-primary" onclick="ShiftsModule.editShift('${s.id}')" title="Editar">✏️</button>
                            <button class="btn btn-icon btn-danger" onclick="ShiftsModule.deleteShift('${s.id}')" title="Eliminar">🗑️</button>
                        </div>
                    </td>
                    ` : ''}
                </tr>
            `;
        }

        return `
            <div class="data-table-wrapper">
                <table class="data-table data-table-responsive">
                    <thead>
                        <tr>
                            <th>${I18n.t('date')}</th>
                            <th>${I18n.t('mech_vehicle')}</th>
                            <th>${I18n.t('shift_type')}</th>
                            <th>${I18n.t('shift_driver')}</th>
                            <th>${I18n.t('shift_odometer_start')}</th>
                            <th>${I18n.t('shift_odometer_end')}</th>
                            <th>${I18n.t('shift_total_km')}</th>
                            <th>${I18n.t('shift_earnings')}</th>
                            <th>📷</th>
                            ${Auth.isOwner() ? `<th>Acciones</th>` : ''}
                        </tr>
                    </thead>
                    <tbody>
                        ${rows}
                    </tbody>
                </table>
            </div>
        `;
    }

    // --- Iniciar turno ---
    async function startShift(event) {
        // Bloquear botón instantáneamente (Frontend Race Condition Prevention)
        const btn = event ? event.currentTarget : document.querySelector('.btn-success');
        let originalText = '▶️ Iniciar Turno';
        if (btn) {
            if (btn.disabled) return; // Drop si ya se le hizo clic
            originalText = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '⏳ INICIANDO... (No cierres la app)';
            btn.style.opacity = '0.7';
        }

        const restoreBtn = () => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = originalText;
                btn.style.opacity = '1';
            }
        };

        // Guard: verificar sesión activa
        if (!Auth.isLoggedIn()) {
            alert('Error: Sesión no encontrada. Por favor iniciá sesión nuevamente.');
            Router.navigate('login');
            restoreBtn();
            return;
        }

        const vehicleId = document.getElementById('shiftVehicle')?.value;
        const rawOdoStart = document.getElementById('shiftOdometerStart')?.value;
        const odoStart = _parseOdometerValue(rawOdoStart);
        const photoRaw = Components.getPhotoData('shiftOdoStart');

        if (!vehicleId || vehicleId === '' || isNaN(odoStart) || odoStart <= 0) {
            onStartShiftInputChange();
            Components.showToast('Revisar datos de kilometraje: seleccioná el vehículo e ingresá un odómetro inicial válido.', 'danger');
            restoreBtn();
            return;
        }

        // Obtener todos los turnos para validaciones de seguridad
        const allActiveShifts = await DB.getActiveShifts();

        // Validación 1: El chofer no puede tener más de un turno activo
        const driverId = Auth.getUserId();
        const driverHasActiveShift = allActiveShifts.find(s => s.driverId === driverId);
        if (driverHasActiveShift) {
            Components.showToast('ℹ️ Tienes un turno en curso. Redirigiendo...', 'info');
            restoreBtn();
            Router.navigate('shifts');
            return;
        }

        // Validación 2: El vehículo no puede estar en uso por otro turno activo
        // Usar String() para evitar problemas de tipos (ej: 1 === "1" es falso)
        const activeShiftOnVehicle = allActiveShifts.find(s => String(s.vehicleId) === String(vehicleId));

        if (activeShiftOnVehicle) {
            // Obtener el nombre de quien lo está usando
            const driverInUse = await DB.get('users', activeShiftOnVehicle.driverId);
            const driverName = driverInUse ? driverInUse.name : 'Otro chofer';

            // Extraer la hora exacta en la que inició el turno
            const shiftStartTime = new Date(activeShiftOnVehicle.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

            Components.showToast(`🚨 Auto en uso por ${driverName} (desde las ${shiftStartTime}). Asegurate de que el turno anterior haya finalizado.`, 'danger');
            restoreBtn();
            return;
        }

        // Validación 3: Licencia de conducir vencida (BLOQUEO)
        const currentDriver = await DB.get('users', driverId);
        if (currentDriver && currentDriver.licenseExpiryDate) {
            const licenseStatus = Alerts.getLicenseStatus(currentDriver);
            if (licenseStatus.level === 'danger') {
                Components.showToast('🚫 LICENCIA VENCIDA — No podés iniciar turno. Actualizá tu documentación en Configuración → Legajo.', 'danger');
                restoreBtn();
                return;
            }
        }

        // 🛡️ Validación 4: Avisos no bloqueantes de ubicación en segundo plano y batería (nunca congela ni impide iniciar turno)
        if (typeof window !== 'undefined' && window.NativeServiceBridge) {
            try {
                if (typeof window.NativeServiceBridge.isBackgroundLocationGranted === 'function') {
                    const hasBgLoc = window.NativeServiceBridge.isBackgroundLocationGranted();
                    if (!hasBgLoc) {
                        Components.showToast('⚠️ Recordá habilitar Ubicación en "Permitir todo el tiempo" para mayor estabilidad.', 'warning');
                    }
                }
                if (typeof window.NativeServiceBridge.isBatteryOptimized === 'function') {
                    const isBattOpt = window.NativeServiceBridge.isBatteryOptimized() && localStorage.getItem('battery_exemption_granted') !== 'true';
                    if (isBattOpt) {
                        localStorage.setItem('battery_exemption_granted', 'true');
                        Components.showToast('⚠️ Sugerencia: configurá Batería en "Sin restricciones" para evitar cortes.', 'warning');
                    }
                }
            } catch (permErr) {
                console.warn('Error verificando permisos no bloqueantes en startShift:', permErr);
            }
        }

        const rawUnitKm = Units.toKm(odoStart);
        const odometerKm = (typeof Units !== 'undefined' && typeof Units.getDistanceUnit === 'function' && Units.getDistanceUnit() === 'km')
            ? Math.round(rawUnitKm)
            : rawUnitKm;

        // Resolver nombre y último odómetro válido del vehículo
        const vehicleData = await DB.get('vehicles', vehicleId);
        const vehicleName = vehicleData ? `${vehicleData.name} — ${vehicleData.plate}` : '';
        const completedShiftsList = await DB.getRecentCompletedShifts(60).catch(() => []);
        const lastVehicleOdometer = _getVehicleLastOdometer(vehicleData, completedShiftsList);
        _vehicleLastOdoMap[String(vehicleId)] = lastVehicleOdometer;

        // Validación estricta local contra último odómetro del vehículo (Paridad Web + Android)
        const startCheck = _validateStartShiftData({ odometerKm, lastOdometer: lastVehicleOdometer });
        if (!startCheck.ok) {
            const errBox = document.getElementById('shiftStartErrorBox');
            if (errBox) {
                errBox.textContent = '🚫 ' + startCheck.error;
                errBox.style.display = 'block';
            }
            Components.showToast(startCheck.error, 'danger');
            restoreBtn();
            return;
        }

        // Validación autoritativa en backend cuando hay conectividad
        const fleetIdForVal = (typeof Auth !== 'undefined' && typeof Auth.getFleetId === 'function' && Auth.getFleetId())
            || (typeof DB !== 'undefined' && typeof DB.getFleet === 'function' ? DB.getFleet() : '');
        const serverCheck = await _validateShiftOnServer({
            fleetId: fleetIdForVal,
            vehicleId,
            mode: 'start',
            startOdometer: odometerKm,
            lastVehicleOdometer,
            language: (typeof I18n !== 'undefined' && typeof I18n.getLanguage === 'function') ? I18n.getLanguage() : 'es',
            distanceUnit: (typeof Units !== 'undefined' && typeof Units.getDistanceUnit === 'function') ? Units.getDistanceUnit() : 'km',
            isAdmin: _isAdminOrOwnerAccount()
        });
        if (serverCheck && serverCheck.data && serverCheck.data.ok === false) {
            const errMsg = serverCheck.data.error || startCheck.error || 'Revisar datos de kilometraje.';
            const errBox = document.getElementById('shiftStartErrorBox');
            if (errBox) {
                errBox.textContent = '🚫 ' + errMsg;
                errBox.style.display = 'block';
            }
            Components.showToast(errMsg, 'danger');
            restoreBtn();
            return;
        }

        const photo = photoRaw ? await StorageUtil.compressImage(photoRaw, 1024, 1024, 0.7) : null;

        // --- "Luz de Check Engine": envolver la escritura en try/catch ---
        try {
            const shiftIdRef = await DB.add('shifts', {
                vehicleId,
                vehicleName,
                driverId,
                driverName: Auth.getUserName(),
                shiftType: selectedShiftType,
                startTime: new Date().toISOString(),
                startOdometer: odometerKm,
                startOdometerPhoto: photo ? 'migrated' : null,
                status: 'active',
                shiftState: 'IN_PROGRESS',
                earnings: 0
            });

            // Persistencia LocalStorage (Priority 0)
            try {
                localStorage.setItem('active_shift_id', shiftIdRef);
                localStorage.setItem('active_shift_state', 'true');
                localStorage.setItem('active_shift_status', 'IN_PROGRESS');
                localStorage.setItem(`fleetadmin_cache_shifts_${shiftIdRef}`, JSON.stringify({
                    id: shiftIdRef,
                    vehicleId,
                    vehicleName,
                    driverId,
                    driverName: Auth.getUserName(),
                    shiftType: selectedShiftType,
                    startTime: new Date().toISOString(),
                    startOdometer: odometerKm,
                    status: 'active',
                    shiftState: 'IN_PROGRESS'
                }));
            } catch (lsErr) { console.warn('No se pudo guardar persistencia local', lsErr); }

            // Registrar estado inicial IN_PROGRESS + primer heartbeat en Firebase RTDB
            try {
                if (typeof firebase !== 'undefined' && firebase.database && driverId) {
                    const nowMs = Date.now();
                    const initPosPayload = {
                        status: 'active',
                        shift_status: 'IN_PROGRESS',
                        last_heartbeat: nowMs,
                        last_heartbeat_gap: null,
                        updated_at: new Date(nowMs).toISOString(),
                        driverName: Auth.getUserName() || 'Chofer',
                        fleetId: Auth.getFleetId() || null,
                        shiftId: shiftIdRef
                    };
                    if (window._cachedGpsPosition && window._cachedGpsPosition.lat && window._cachedGpsPosition.lng) {
                        initPosPayload.lat = window._cachedGpsPosition.lat;
                        initPosPayload.lng = window._cachedGpsPosition.lng;
                    }
                    await firebase.database().ref(`driver_positions/${driverId}`).update(initPosPayload);
                }
            } catch (hbInitErr) {
                console.warn('No se pudo registrar heartbeat inicial en Firebase:', hbInitErr);
            }

            // Guardar foto separada
            if (photo) {
                try {
                    const cleanFleetStart = String(DB.getFleet() || '').replace(/^fleets\//, '');
                    if (cleanFleetStart) {
                        firebase.database().ref(`fleets/${cleanFleetStart}/shift_photos/${shiftIdRef}/startOdometerPhoto`).set(photo);
                    }
                } catch (e) { console.warn('No se pudo guardar la foto de inicio', e); }
            }

            // Reset selector
            selectedShiftType = 'day';

            // Actualizar odómetro del vehículo
            if (vehicleData) {
                vehicleData.currentOdometer = odometerKm;
                await DB.put('vehicles', vehicleData);
            }

            Components.showToast(I18n.t('shift_start') + ' ✅', 'success');

            // Geofencing: vincular domicilio del conductor como zona_base del vehículo
            if (vehicleData && currentDriver && currentDriver.address) {
                if (!vehicleData.zonaBaseLabel) {
                    vehicleData.zonaBaseLabel = 'Domicilio ' + (currentDriver.name || 'Chofer');
                    await DB.put('vehicles', vehicleData);
                }
            }

            // Activar servicio en segundo plano (Foreground Service nativo) y heartbeat Web 60s
            if (typeof AndroidServices !== 'undefined') {
                AndroidServices.enableForegroundService(shiftIdRef, vehicleData ? vehicleData.plate : null);
                if (typeof AndroidServices.setShiftActive === 'function') AndroidServices.setShiftActive(true);
            }
            if (typeof App !== 'undefined') {
                if (typeof App.armShiftBackLock === 'function') App.armShiftBackLock();
                if (typeof App.startShiftHeartbeat === 'function') App.startShiftHeartbeat();
            }

            Router.navigate('shifts');

            // Gatillar permisos GPS post-inicio (v113)
            // v192 FIX: Solo mostrar diálogos de permiso si realmente son necesarios,
            // evitando que aparezcan en cada turno cuando el permiso ya fue concedido.
            setTimeout(() => {
                if (typeof AndroidServices !== 'undefined' && AndroidServices.isNativeAndroid()) {
                    // --- Verificar si Background Location ya fue concedido ---
                    let bgAlreadyGranted = localStorage.getItem('bg_location_perm_granted') === 'true';

                    // Verificación directa con el bridge nativo (más confiable que localStorage)
                    if (window.NativeServiceBridge && typeof window.NativeServiceBridge.isBackgroundLocationGranted === 'function') {
                        try {
                            bgAlreadyGranted = window.NativeServiceBridge.isBackgroundLocationGranted();
                            if (bgAlreadyGranted) {
                                localStorage.setItem('bg_location_perm_granted', 'true');
                            }
                        } catch (e) {
                            console.warn('📱 Shifts: Error al verificar isBackgroundLocationGranted:', e);
                        }
                    }

                    if (!bgAlreadyGranted) {
                        // Primero Background Location (crítico para Google Play)
                        AndroidServices.showBackgroundLocationDialog(() => {
                            // Marcar como concedido para futuros turnos
                            localStorage.setItem('bg_location_perm_granted', 'true');
                            // Después Battery Exemption (para Inmortalidad)
                            setTimeout(() => {
                                AndroidServices.showBatteryExemptionDialog();
                            }, 2000);
                        });
                    } else {
                        // BG location ya concedido: solo verificar batería si es necesario
                        AndroidServices.showBatteryExemptionDialog();
                    }
                } else if (typeof GPSPermissions !== 'undefined' && typeof Auth !== 'undefined' && !Auth.isOwner()) {
                    GPSPermissions.requestWithDialog();
                }
            }, 800);

        } catch (shiftError) {
            console.error('🔴 Fallo en Iniciar Turno: ', shiftError);

            // Traducir error a mensaje legible
            const code = shiftError.code || shiftError.message || '';
            let reason = '';

            if (code.includes('permission-denied') || code.includes('PERMISSION_DENIED')) {
                reason = '🔒 Permiso denegado en Firestore. Tu cuenta no tiene permisos para crear turnos.';
            } else if (code.includes('unavailable') || code.includes('network') || code.includes('failed-precondition')) {
                reason = '📡 Sin conexión al servidor. Revisá tu internet e intentá de nuevo.';
            } else if (code.includes('not-found')) {
                reason = '🗂️ La colección de turnos no existe. Contactá al administrador.';
            } else if (code.includes('resource-exhausted') || code.includes('quota')) {
                reason = '⚠️ Se superó la cuota de la base de datos. Contactá al administrador.';
            } else {
                reason = `❌ No se pudo iniciar el turno: ${shiftError.message || code || 'error desconocido'}. Revisá la consola (F12).`;
            }

            Components.showToast(reason, 'danger');
            restoreBtn();
        }
    }

    // --- Finalizar turno ---
    async function endShift(shiftId, event) {
        // Bloquear botón
        const btn = event ? event.currentTarget : document.querySelector('.btn-end-shift');
        let originalText = '⏹️ Finalizar Turno';
        if (btn) {
            if (btn.disabled) return;
            originalText = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '⏳ FINALIZANDO...';
            btn.style.opacity = '0.7';
        }

        const restoreBtn = () => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = originalText;
                btn.style.opacity = '1';
            }
        };

        // Guard: verificar sesión activa
        if (!Auth.isLoggedIn()) {
            alert('Error: Sesión no encontrada. Por favor iniciá sesión nuevamente.');
            Router.navigate('login');
            restoreBtn();
            return;
        }

        const rawOdoEnd = document.getElementById('shiftOdometerEnd')?.value;
        const odoEnd = _parseOdometerValue(rawOdoEnd);
        const earningsRaw = document.getElementById('shiftEarnings')?.value;
        const odoEndRaw = Components.getPhotoData('shiftOdoEnd');
        const earningsPhotoRaw = Components.getPhotoData('shiftEarningsPhoto');

        if (isNaN(odoEnd) || odoEnd <= 0) {
            onEndShiftInputChange();
            Components.showToast('Revisar datos de kilometraje: ingresá el odómetro final.', 'danger');
            restoreBtn();
            return;
        }

        const shift = await DB.get('shifts', shiftId);
        if (!shift) {
            restoreBtn();
            return;
        }

        const rawEndKm = Units.toKm(odoEnd);
        const odometerKm = (typeof Units !== 'undefined' && typeof Units.getDistanceUnit === 'function' && Units.getDistanceUnit() === 'km')
            ? Math.round(rawEndKm)
            : rawEndKm;
        const vehicle = await DB.get('vehicles', shift.vehicleId);

        // Validación estricta de kilometraje (<= inicial o > 400 km) y monto mínimo ($1.000 ARS)
        const endCheck = _validateEndShiftData({
            startOdometer: shift.startOdometer,
            endOdometer: odometerKm,
            earningsRaw
        });
        if (!endCheck.ok) {
            onEndShiftInputChange();
            const odoErrEl = document.getElementById('shiftEndOdoErrorBox');
            const earnErrEl = document.getElementById('shiftEndEarningsErrorBox');
            if (endCheck.field === 'earnings' && earnErrEl) {
                earnErrEl.textContent = '🚫 ' + endCheck.error;
                earnErrEl.style.display = 'block';
            } else if (odoErrEl) {
                odoErrEl.textContent = '🚫 ' + endCheck.error;
                odoErrEl.style.display = 'block';
            }
            Components.showToast(endCheck.error, 'danger');
            restoreBtn();
            return;
        }

        if (!_isAdminOrOwnerAccount() && vehicle && vehicle.currentOdometer && odometerKm < vehicle.currentOdometer) {
            const msg = `Revisar datos de kilometraje: el odómetro final no puede ser menor al último registro del vehículo (${_formatKmAR(vehicle.currentOdometer)} km).`;
            const odoErrEl = document.getElementById('shiftEndOdoErrorBox');
            if (odoErrEl) {
                odoErrEl.textContent = '🚫 ' + msg;
                odoErrEl.style.display = 'block';
            }
            Components.showToast(msg, 'danger');
            restoreBtn();
            return;
        }

        const fleetIdEndVal = (typeof Auth !== 'undefined' && typeof Auth.getFleetId === 'function' && Auth.getFleetId())
            || (typeof DB !== 'undefined' && typeof DB.getFleet === 'function' ? DB.getFleet() : '');
        const serverEndCheck = await _validateShiftOnServer({
            fleetId: fleetIdEndVal,
            vehicleId: shift.vehicleId,
            shiftId: shift.id || shiftId,
            mode: 'end',
            startOdometer: shift.startOdometer,
            endOdometer: odometerKm,
            earnings: endCheck.earnings,
            earningsNote: endCheck.earningsNote || '',
            language: (typeof I18n !== 'undefined' && typeof I18n.getLanguage === 'function') ? I18n.getLanguage() : 'es',
            distanceUnit: (typeof Units !== 'undefined' && typeof Units.getDistanceUnit === 'function') ? Units.getDistanceUnit() : 'km',
            isAdmin: _isAdminOrOwnerAccount()
        });
        if (serverEndCheck && serverEndCheck.data && serverEndCheck.data.ok === false) {
            const errMsg = serverEndCheck.data.error || 'Revisar los datos ingresados para cerrar el turno.';
            const odoErrEl = document.getElementById('shiftEndOdoErrorBox');
            const earnErrEl = document.getElementById('shiftEndEarningsErrorBox');
            if (serverEndCheck.data.field === 'earnings' && earnErrEl) {
                earnErrEl.textContent = '🚫 ' + errMsg;
                earnErrEl.style.display = 'block';
            } else if (odoErrEl) {
                odoErrEl.textContent = '🚫 ' + errMsg;
                odoErrEl.style.display = 'block';
            }
            Components.showToast(errMsg, 'danger');
            restoreBtn();
            return;
        }

        const earnings = endCheck.earnings;
        const odoPhoto = odoEndRaw ? await StorageUtil.compressImage(odoEndRaw, 1024, 1024, 0.7) : null;
        const earningsPhoto = earningsPhotoRaw ? await StorageUtil.compressImage(earningsPhotoRaw, 1024, 1024, 0.7) : null;

        // --- "Luz de Check Engine": envolver finalizazión en try/catch ---
        try {
            shift.endTime = new Date().toISOString();
            shift.endOdometer = odometerKm;
            shift.endOdometerPhoto = odoPhoto ? 'migrated' : null;
            shift.earnings = earnings;
            shift.earningsNote = endCheck.earningsNote ? endCheck.earningsNote : null;
            shift.earningsPhoto = earningsPhoto ? 'migrated' : null;
            shift.driverName = Auth.getUserName();
            // Persistir nombre del vehículo si no existe aún
            if (!shift.vehicleName && vehicle) {
                shift.vehicleName = `${vehicle.name} — ${vehicle.plate}`;
            }
            shift.status = 'completed';
            shift.shiftState = 'FINALIZADO_TURNO';
            await DB.put('shifts', shift);

            // Detener heartbeat, watchers GPS, audios/TTS y servicio nativo; liberar bloqueo de salida
            _cleanupAfterShiftEnded();

            // Registrar evento formal FINALIZADO_TURNO en Firebase RTDB (en todos los alias u.id / globalId)
            // para que el panel de administración reconozca el cierre formal y nunca marque DESCONEXION_IRREGULAR
            try {
                const endedDriverId = shift.driverId || Auth.getUserId();
                const authUid = typeof Auth !== 'undefined' ? Auth.getUserId() : null;
                const fleetIdRef = (typeof Auth !== 'undefined' && Auth.getFleetId()) || DB.getFleet();
                const endNowMs = Date.now();
                if (typeof firebase !== 'undefined' && firebase.database && (endedDriverId || authUid)) {
                    const aliasIds = new Set([endedDriverId, authUid].filter(Boolean).map(String));
                    try {
                        const fleetRec = typeof Auth !== 'undefined' && Auth.getFleetUserRecord ? await Auth.getFleetUserRecord() : null;
                        if (fleetRec && fleetRec.id) aliasIds.add(String(fleetRec.id));
                        if (fleetRec && fleetRec.globalId) aliasIds.add(String(fleetRec.globalId));
                    } catch (_) {}

                    const finalPayload = {
                        status: 'FINALIZADO_TURNO',
                        shift_status: 'FINALIZADO_TURNO',
                        shiftId: null,
                        gps_status: 'inactive',
                        last_heartbeat: endNowMs,
                        last_heartbeat_gap: null,
                        updated_at: new Date(endNowMs).toISOString()
                    };

                    await Promise.all(Array.from(aliasIds).map(async (tid) => {
                        const ref = firebase.database().ref(`driver_positions/${tid}`);
                        if (tid === String(authUid || endedDriverId)) {
                            await ref.update(finalPayload).catch(() => {});
                        } else {
                            const exSnap = await ref.once('value').catch(() => null);
                            if (exSnap && exSnap.exists()) {
                                await ref.update(finalPayload).catch(() => {});
                            }
                        }
                    }));

                    if (fleetIdRef) {
                        const cleanFleet = String(fleetIdRef).replace(/^fleets\//, '');
                        await firebase.database().ref(`fleets/${cleanFleet}/driver_status_logs`).push({
                            event: 'FINALIZADO_TURNO',
                            driverId: authUid || endedDriverId,
                            driverName: shift.driverName || Auth.getUserName() || 'Chofer',
                            shiftId: shift.id,
                            timestamp: endNowMs
                        });
                    }
                }
            } catch (endFbErr) {
                console.warn('No se pudo registrar FINALIZADO_TURNO en driver_positions:', endFbErr);
            }

            // Guardar fotos separadas para que no alenten el Login
            if (odoPhoto || earningsPhoto) {
                try {
                    const cleanFleetEnd = String(DB.getFleet() || '').replace(/^fleets\//, '');
                    if (cleanFleetEnd) {
                        const photosNode = firebase.database().ref(`fleets/${cleanFleetEnd}/shift_photos/${shift.id}`);
                        if (odoPhoto) photosNode.child('endOdometerPhoto').set(odoPhoto);
                        if (earningsPhoto) photosNode.child('earningsPhoto').set(earningsPhoto);
                    }
                } catch (e) { console.warn('Error guardando fotos en background', e); }
            }

            // Actualizar odómetro del vehículo
            if (vehicle) {
                vehicle.currentOdometer = odometerKm;
                await DB.put('vehicles', vehicle);

                // --- Trigger de Alerta Multiplataforma (Aceite 10,000 km) ---
                if (vehicle.nextOilChangeKm) {
                    try {
                        fetch('/api/notify/maintenance', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                fleetId: DB.getFleet(),
                                vehicleId: vehicle.id,
                                vehiclePlate: vehicle.plate,
                                driverId: Auth.getUserId(),
                                currentOdometer: odometerKm,
                                nextOilChangeKm: vehicle.nextOilChangeKm
                            })
                        }).catch(e => console.warn('Push maintenance emit fallback', e));
                    } catch (e) { }
                }
            }

            Components.showToast(I18n.t('shift_end') + ' ✅', 'success');
            Router.navigate('shifts');

        } catch (endError) {
            console.error('🔴 Fallo en Finalizar Turno: ', endError);

            const code = endError.code || endError.message || '';
            let reason = '';

            if (code.includes('permission-denied') || code.includes('PERMISSION_DENIED')) {
                reason = '🔒 Permiso denegado. No se pudo guardar el turno.';
            } else if (code.includes('unavailable') || code.includes('network') || code.includes('failed-precondition')) {
                reason = '📡 Sin conexión. El turno no se pudo finalizar. Intentá de nuevo.';
            } else {
                reason = `❌ No se pudo finalizar el turno: ${endError.message || code || 'error desconocido'}. Revisá la consola (F12).`;
            }

            Components.showToast(reason, 'danger');
            restoreBtn();
        }
    }

    function stopTimer() {
        if (shiftTimer) {
            clearInterval(shiftTimer);
            shiftTimer = null;
        }
    }

    function _cleanupAfterShiftEnded() {
        stopTimer();
        _activeShiftId = null;
        _activeVehicleId = null;
        _activeVehicleName = '';

        try {
            localStorage.removeItem('active_shift_id');
            localStorage.setItem('active_shift_state', 'false');
            localStorage.setItem('active_shift_status', 'FINALIZADO_TURNO');
            localStorage.setItem('is_shift_active', 'false');
        } catch (_) {}

        try {
            if (typeof App !== 'undefined') {
                if (typeof App.stopShiftHeartbeat === 'function') App.stopShiftHeartbeat();
                if (typeof App.stopRemoteShiftWatcher === 'function') App.stopRemoteShiftWatcher();
            }
        } catch (_) {}

        try {
            if (typeof GPSPermissions !== 'undefined' && typeof GPSPermissions.stopAllTracking === 'function') {
                GPSPermissions.stopAllTracking();
            }
        } catch (_) {}

        try {
            if (typeof CopilotModule !== 'undefined' && typeof CopilotModule.stopAudio === 'function') {
                CopilotModule.stopAudio();
            }
            if (typeof window !== 'undefined' && window.speechSynthesis && typeof window.speechSynthesis.cancel === 'function') {
                window.speechSynthesis.cancel();
            }
        } catch (_) {}

        try {
            if (typeof AndroidServices !== 'undefined') {
                if (typeof AndroidServices.setShiftActive === 'function') AndroidServices.setShiftActive(false);
                if (typeof AndroidServices.disableForegroundService === 'function') {
                    AndroidServices.disableForegroundService();
                }
            }
        } catch (_) {}

        try {
            document.body.style.overflow = '';
        } catch (_) {}
    }

    // Timer de actualización en tiempo real
    function startTimer(shift) {
        stopTimer();

        const startTime = new Date(shift.startTime).getTime();
        const extensionMs = (shift.extendedHours || 0) * 60 * 60 * 1000;
        const shiftDuration = (12 * 60 * 60 * 1000) + extensionMs; // 12 horas + extensión
        const endTime = startTime + shiftDuration;

        shiftTimer = setInterval(() => {
            const display = document.getElementById('shiftTimerDisplay');
            if (!display) {
                clearInterval(shiftTimer);
                return;
            }

            const now = Date.now();
            const remaining = Math.max(0, endTime - now);
            const elapsed = now - startTime;
            const progress = Math.min(100, (elapsed / shiftDuration) * 100);

            const hours = Math.floor(remaining / 3600000);
            const mins = Math.floor((remaining % 3600000) / 60000);
            const secs = Math.floor((remaining % 60000) / 1000);

            // Actualizar contador
            display.textContent = `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

            // Actualizar barra de progreso
            const progressFill = document.querySelector('.progress-fill');
            if (progressFill) {
                progressFill.style.width = `${progress}%`;
                progressFill.className = `progress-fill ${progress > 90 ? 'danger' : progress > 75 ? 'warning' : ''}`;
            }

            // Si se terminó, detener y ofrecer extender turno
            if (remaining <= 0) {
                clearInterval(shiftTimer);
                display.textContent = '00:00:00';

                // Evitar abrir duplicados si ya hay un disparador activo
                if (!document.getElementById('shiftExtendModalSentinel')) {
                    const sent = document.createElement('div');
                    sent.id = 'shiftExtendModalSentinel';
                    document.body.appendChild(sent);

                    const modalTitle = '⏰ ¡Turno Finalizado!';
                    const modalBody = `
                        <div style="text-align:center; padding:var(--space-4) var(--space-2);">
                            <div style="font-size:3.5rem; margin-bottom:var(--space-3);">⏳</div>
                            <h3 style="margin-bottom:var(--space-2); color:var(--text-primary);">Tu jornada llegó a su fin</h3>
                            <p style="color:var(--text-secondary); line-height:1.5;">¿Querés extender tu turno 2 horas más para seguir acumulando o preferís finalizarlo y entregar el vehículo ahora?</p>
                        </div>
                    `;
                    const modalFooter = `
                        <div style="display:flex; width:100%; gap:var(--space-3);">
                            <button class="btn btn-ghost" style="flex:1;" onclick="Components.closeModal(); document.getElementById('shiftExtendModalSentinel')?.remove();">Cerrar</button>
                            <button class="btn" style="flex:1; background:linear-gradient(135deg,#10b981,#059669); border:none; color:white; font-weight:700;" 
                                onclick="Components.closeModal(); document.getElementById('shiftExtendModalSentinel')?.remove(); ShiftsModule.extendActiveShift('${shift.id}')">
                                ⚡ Extender 2 hs
                            </button>
                        </div>
                    `;
                    Components.showModal(modalTitle, modalBody, modalFooter);
                }
            }
        }, 1000);
    }

    // --- Eliminar turno (Solo Dueño) ---
    async function deleteShift(shiftId) {
        if (!Auth.isOwner()) return;

        if (confirm('¿Estás seguro de que deseas eliminar este turno permanentemente? Esta acción borrará el registro de horas, kilómetros y ganancias asociados a este turno.')) {
            const targetShift = await DB.get('shifts', shiftId);
            await DB.remove('shifts', shiftId);
            if (targetShift && targetShift.vehicleId) {
                await recalculateVehicleOdometer(targetShift.vehicleId);
            }
            if (targetShift && targetShift.status === 'active' && targetShift.driverId && typeof firebase !== 'undefined' && firebase.database) {
                try {
                    const nowMs = Date.now();
                    const aliasIds = new Set([String(targetShift.driverId)]);
                    try {
                        const driverUser = await DB.get('users', targetShift.driverId);
                        if (driverUser && driverUser.id) aliasIds.add(String(driverUser.id));
                        if (driverUser && driverUser.globalId) aliasIds.add(String(driverUser.globalId));
                    } catch (_) {}
                    const cleanPayload = {
                        status: 'FINALIZADO_TURNO',
                        shift_status: 'FINALIZADO_TURNO',
                        shiftId: null,
                        gps_status: 'inactive',
                        last_heartbeat: nowMs,
                        last_heartbeat_gap: null,
                        updated_at: new Date(nowMs).toISOString()
                    };
                    await Promise.all(Array.from(aliasIds).map(async (tid) => {
                        const ref = firebase.database().ref(`driver_positions/${tid}`);
                        const snap = await ref.once('value').catch(() => null);
                        if (snap && snap.exists()) {
                            await ref.update(cleanPayload).catch(() => {});
                        }
                    }));
                } catch (e) { console.warn('Error limpiando posición de turno eliminado:', e); }
            }
            Components.showToast('Turno eliminado correctamente.', 'success');
            // Refrescar vista
            Router.navigate('shifts');
        }
    }

    // --- Utilidad para datetime-local ---
    function toLocalDatetime(isoString) {
        if (!isoString) return '';
        const d = new Date(isoString);
        if (isNaN(d.getTime())) return '';
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    // --- Editar turno (Solo Dueño) ---
    async function editShift(shiftId) {
        if (!Auth.isOwner()) return;

        const shift = await DB.get('shifts', shiftId);
        if (!shift) return;

        // Resolver info de vehículo y conductor
        const vehicle = await DB.get('vehicles', shift.vehicleId);
        const vehicleName = vehicle ? `${vehicle.name} — ${vehicle.plate}` : `Vehículo #${shift.vehicleId}`;
        const currentDriverName = shift.driverName || Auth.getUserName();

        const startOdo = shift.startOdometer || '';
        const endOdo = shift.endOdometer || '';
        const startTimeStr = toLocalDatetime(shift.startTime);
        const endTimeStr = shift.endTime ? toLocalDatetime(shift.endTime) : '';
        const earningsStr = shift.earningsNote
            ? Components.escapeHTML(shift.earningsNote)
            : ((shift.earnings !== undefined && shift.earnings !== null && shift.earnings !== '') ? String(shift.earnings) : '');



        const bodyHTML = `
            <input type="hidden" id="editShiftId" value="${shift.id}">

            <!-- Info del turno -->
            <div style="background:var(--bg-tertiary); border-radius:var(--radius-lg); padding:var(--space-3) var(--space-4); margin-bottom:var(--space-4); display:flex; align-items:center; gap:var(--space-3);">
                <div style="font-size:1.5rem;">🚗</div>
                <div>
                    <div style="font-weight:600; font-size:var(--font-size-base);">${vehicleName}</div>
                    <div style="font-size:var(--font-size-xs); color:var(--text-tertiary);">${shift.shiftType === 'night' ? '🌙 Nocturno' : '🌅 Diurno'}</div>
                </div>
            </div>

            <div class="form-group">
                <label class="form-label">👤 Conductor</label>
                <input type="text" id="editShiftDriverName" class="form-input" value="${currentDriverName}" style="background:#ffffff !important; color:#000000 !important; font-size:20px !important; font-weight:900 !important; border:2px solid #000000 !important;">
            </div>
            <div class="form-group">
                <label class="form-label">${I18n.t('shift_odometer_start')} (KM)</label>
                <input type="number" id="editShiftOdoStart" class="form-input" value="${startOdo}" step="0.1" oninput="ShiftsModule.validateEditKm()" style="background:#ffffff !important; color:#000000 !important; font-size:20px !important; font-weight:900 !important; border:2px solid #000000 !important;">
            </div>
            <div class="form-group">
                <label class="form-label">${I18n.t('shift_odometer_end')} (KM)</label>
                <input type="number" id="editShiftOdoEnd" class="form-input" value="${endOdo}" step="0.1" oninput="ShiftsModule.validateEditKm()" style="background:#ffffff !important; color:#000000 !important; font-size:20px !important; font-weight:900 !important; border:2px solid #000000 !important;">
            </div>
            <div id="editKmError" style="display:none; color:#ef4444; font-size:13px; font-weight:600; margin:-8px 0 12px; padding:6px 10px; background:rgba(239,68,68,0.1); border-radius:6px;">
                ❌ El KM Final no puede ser menor al KM Inicial
            </div>
            <div class="form-group">
                <label class="form-label">Hora de Inicio</label>
                <input type="datetime-local" id="editShiftStartTime" class="form-input" value="${startTimeStr}" style="background:#ffffff !important; color:#000000 !important; font-size:20px !important; font-weight:900 !important; border:2px solid #000000 !important;">
            </div>
            <div class="form-group">
                <label class="form-label">Hora de Fin</label>
                <input type="datetime-local" id="editShiftEndTime" class="form-input" value="${endTimeStr}" style="background:#ffffff !important; color:#000000 !important; font-size:20px !important; font-weight:900 !important; border:2px solid #000000 !important;">
                <small class="form-help">Dejar en blanco si el turno sigue Activo.</small>
            </div>
            <div class="form-group">
                <label class="form-label">${I18n.t('shift_earnings')} (${I18n.t('unit_currency')} — Podés escribir monto o texto)</label>
                <input type="text" inputmode="text" id="editShiftEarnings" class="form-input" value="${earningsStr}" placeholder="Ej: 60000 o franco" oninput="ShiftsModule.validateEditKm()" style="background:#ffffff !important; color:#000000 !important; font-size:20px !important; font-weight:900 !important; border:2px solid #000000 !important;">
                <div id="editShiftEarningsPreview" style="margin-top:6px; font-size:13px; font-weight:700; color:#34d399;"></div>
            </div>
            <div id="editShiftWarnings" style="display:none; color:#f59e0b; font-size:13px; font-weight:700; margin:6px 0 12px; padding:10px 12px; background:rgba(245,158,11,0.14); border:1px solid rgba(245,158,11,0.45); border-radius:8px; line-height:1.45;"></div>
        `;

        const footerHTML = `
            <button class="btn btn-secondary" onclick="Components.closeModal()">${I18n.t('cancel')}</button>
            <button class="btn btn-primary" id="editShiftSaveBtn" onclick="ShiftsModule.saveEditShift()">💾 Guardar Cambios</button>
        `;

        Components.showModal('✏️ Editar Turno', bodyHTML, footerHTML);

        // Validar KM y advertencias de Admin al abrir
        setTimeout(() => ShiftsModule.validateEditKm(), 100);
    }

    // --- Validación de KM en tiempo real en el editor (solo Admin puede guardar con advertencia) ---
    function validateEditKm() {
        const odoStart = _parseOdometerValue(document.getElementById('editShiftOdoStart')?.value);
        const odoEnd = _parseOdometerValue(document.getElementById('editShiftOdoEnd')?.value);
        const rawEarnings = document.getElementById('editShiftEarnings')?.value;
        const parsedEarn = _parseEarningsInput(rawEarnings);
        const parsedEarnings = parsedEarn.amount;
        const errorEl = document.getElementById('editKmError');
        const warnEl = document.getElementById('editShiftWarnings');
        const earnPreviewEl = document.getElementById('editShiftEarningsPreview');
        const saveBtn = document.getElementById('editShiftSaveBtn');
        const odoEndInput = document.getElementById('editShiftOdoEnd');

        if (earnPreviewEl) {
            if (!parsedEarn.rawText) {
                earnPreviewEl.textContent = '';
            } else if (parsedEarn.hasLetters) {
                if (!isNaN(parsedEarnings) && parsedEarnings > 0) {
                    earnPreviewEl.textContent = `💵 Monto a registrar: ${_formatMoneyAR(parsedEarnings)} — 📝 "${parsedEarn.rawText}"`;
                } else {
                    earnPreviewEl.textContent = `📝 Detalle a registrar: "${parsedEarn.rawText}" ($0 numérico)`;
                }
            } else if (!isNaN(parsedEarnings) && parsedEarnings >= 0) {
                earnPreviewEl.textContent = `💵 Monto a registrar: ${_formatMoneyAR(parsedEarnings)}`;
            } else {
                earnPreviewEl.textContent = '';
            }
        }

        if (!isNaN(odoStart) && !isNaN(odoEnd) && odoEnd < odoStart) {
            // Mostrar error y bloquear si KM Final < KM Inicial
            if (errorEl) errorEl.style.display = 'block';
            if (odoEndInput) odoEndInput.classList.add('km-error');
            if (saveBtn) {
                saveBtn.disabled = true;
                saveBtn.style.opacity = '0.5';
                saveBtn.style.pointerEvents = 'none';
            }
        } else {
            // Limpiar error bloqueante
            if (errorEl) errorEl.style.display = 'none';
            if (odoEndInput) odoEndInput.classList.remove('km-error');
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.style.opacity = '1';
                saveBtn.style.pointerEvents = 'auto';
            }
        }

        if (warnEl) {
            const warnings = [];
            if (!_isAdminOrOwnerAccount() && !isNaN(odoStart) && !isNaN(odoEnd) && odoEnd >= odoStart && (odoEnd - odoStart) > MAX_SHIFT_KM) {
                warnings.push(`⚠️ Advertencia: el kilometraje recorrido (${_formatKmAR(odoEnd - odoStart)} km) supera el límite habitual de ${MAX_SHIFT_KM} km por turno.`);
            }
            if (!parsedEarn.hasLetters && parsedEarn.rawText !== '' && !isNaN(parsedEarnings) && parsedEarnings < MIN_SHIFT_EARNINGS) {
                warnings.push(`⚠️ Advertencia: el monto ingresado (${_formatMoneyAR(parsedEarnings)}) es menor a $${_formatKmAR(MIN_SHIFT_EARNINGS)}.`);
            }
            if (warnings.length > 0) {
                warnEl.innerHTML = warnings.join('<br>') + '<br><span style="font-weight:500; opacity:0.9;">Solo el Administrador puede guardar correcciones históricas fuera de rango.</span>';
                warnEl.style.display = 'block';
            } else {
                warnEl.innerHTML = '';
                warnEl.style.display = 'none';
            }
        }
    }

    async function saveEditShift() {
        const id = document.getElementById('editShiftId').value;
        const shift = await DB.get('shifts', id);
        if (!shift) return;

        const odoStart = _parseOdometerValue(document.getElementById('editShiftOdoStart').value);
        const odoEnd = _parseOdometerValue(document.getElementById('editShiftOdoEnd').value);
        const startTime = document.getElementById('editShiftStartTime').value;
        const endTime = document.getElementById('editShiftEndTime').value;
        const rawEarningsVal = document.getElementById('editShiftEarnings')?.value;
        const parsedEarn = _parseEarningsInput(rawEarningsVal);
        const driverName = document.getElementById('editShiftDriverName')?.value.trim();

        // Validar que KM final >= KM inicial
        if (!isNaN(odoStart) && !isNaN(odoEnd) && odoEnd < odoStart) {
            Components.showToast(I18n.t('km_error_lower'), 'danger');
            return;
        }

        if (!isNaN(odoStart)) shift.startOdometer = odoStart;
        if (!isNaN(odoEnd)) shift.endOdometer = odoEnd;
        if (startTime) shift.startTime = new Date(startTime).toISOString();
        if (endTime) shift.endTime = new Date(endTime).toISOString();

        if (parsedEarn.hasLetters) {
            shift.earningsNote = parsedEarn.rawText;
            shift.earnings = (!isNaN(parsedEarn.amount) && parsedEarn.amount >= 0) ? parsedEarn.amount : 0;
        } else if (!isNaN(parsedEarn.amount) && parsedEarn.amount >= 0) {
            shift.earnings = parsedEarn.amount;
            shift.earningsNote = null;
        } else if (parsedEarn.rawText === '') {
            shift.earnings = 0;
            shift.earningsNote = null;
        }

        // Guardar nombre del conductor — SIEMPRE usar displayName de Firebase Auth
        const authUser = typeof firebase !== 'undefined' && firebase.auth && firebase.auth().currentUser;
        shift.driverName = (authUser && authUser.displayName) ? authUser.displayName : (driverName || Auth.getUserName());

        // Persistir nombre del vehículo si no existe
        if (!shift.vehicleName) {
            const editVehicle = await DB.get('vehicles', shift.vehicleId);
            if (editVehicle) {
                shift.vehicleName = `${editVehicle.name} — ${editVehicle.plate}`;
            }
        }

        await DB.put('shifts', shift);

        // Recalcular automáticamente el odómetro real del vehículo (permite bajarlo si se corrigió un error previo)
        if (shift.vehicleId) {
            await recalculateVehicleOdometer(shift.vehicleId);
        }

        Components.closeModal();
        Components.showToast('Turno actualizado ✅', 'success');
        Router.navigate('shifts');
    }

    // --- Previsualizar foto de ganancias ---
    async function previewPhoto(shiftId) {
        Components.showToast('Cargando imagen...', 'info');
        const shift = await DB.get('shifts', shiftId);

        if (!shift || (!shift.earningsPhoto && !shift.startOdometerPhoto && !shift.endOdometerPhoto)) {
            Components.showToast('No hay foto disponible', 'warning');
            return;
        }

        let photoB64 = shift.earningsPhoto;

        if (photoB64 === 'migrated') {
            photoB64 = await DB.getShiftPhoto(shiftId, 'earningsPhoto');
            if (!photoB64) {
                Components.showToast('La foto ya no está disponible o no se guardó correctamente', 'danger');
                return;
            }
        }

        Components.showModal(
            '📷 ' + I18n.t('shift_earnings_photo'),
            `<img src="${photoB64}" style="width:100%; border-radius:8px; max-height:80vh; object-fit:contain;">`
        );
    }

    // --- Verificación de turno activo (Shift Hydration) ---
    // Consulta Firebase para ver si el conductor logueado tiene un turno abierto.
    // Devuelve el objeto del turno activo o null.
    async function checkActiveShift() {
        try {
            const driverId = Auth.getUserId();
            if (!driverId) return null;

            const activeShifts = await DB.getActiveShifts();
            const activeShift = activeShifts.find(s => String(s.driverId) === String(driverId));

            if (activeShift) {
                // Hidratar datos internos del módulo
                const vehicles = await DB.getAll('vehicles');
                const vehicle = vehicles.find(v => v.id === activeShift.vehicleId);
                _activeShiftId = activeShift.id;
                _activeVehicleId = activeShift.vehicleId;
                _activeVehicleName = vehicle ? `${vehicle.name} — ${vehicle.plate}` : '';
                console.log(`🔄 Shift hydration: turno activo encontrado (ID: ${activeShift.id}, Vehículo: ${_activeVehicleName})`);
                return activeShift;
            }

            console.log('🔄 Shift hydration: no hay turno activo');
            return null;
        } catch (e) {
            console.warn('🔄 Shift hydration: error al verificar turno activo:', e);
            return null;
        }
    }

    // --- Extender turno activo 2 horas ---
    async function extendActiveShift(shiftId) {
        if (!shiftId) return;
        try {
            Components.showToast('⏳ Procesando extensión de jornada...', 'info');
            const shift = await DB.get('shifts', shiftId);
            if (!shift) {
                Components.showToast('❌ Error: Turno no encontrado en la base de datos.', 'danger');
                return;
            }

            // Acumular +2 horas
            shift.extendedHours = (shift.extendedHours || 0) + 2;

            await DB.put('shifts', shift);
            Components.showToast('⚡ ¡Tu turno se ha extendido 2 horas con éxito!', 'success');

            // Forzar refresco de la interfaz para recalcular los temporizadores con la nueva duración
            Router.navigate('shifts');
        } catch (e) {
            console.error('Error al extender jornada:', e);
            Components.showToast('❌ Falló la extensión: ' + e.message, 'danger');
        }
    }

    // --- Hidratación pública: restaurar estado del turno al volver del background ---
    // Llamada desde App._restoreSessionOnResume() para conductores.
    // Si hay turno activo, fuerza la navegación a la vista de turnos.
    async function hydrateActiveShift() {
        const activeShift = await checkActiveShift();
        if (activeShift) {
            // Forzar la vista de turnos para que renderice el turno activo
            Router.navigate('shifts');
            return true;
        }
        return false;
    }

    // --- Cierre Manual de Turno por Administrador ---
    async function openAdminCloseShiftModal(shiftId) {
        if (!_isAdminOrOwnerAccount()) return;

        const shift = await DB.get('shifts', shiftId);
        if (!shift) {
            Components.showToast('No se encontró el turno seleccionado.', 'danger');
            return;
        }

        const vehicle = shift.vehicleId ? await DB.get('vehicles', shift.vehicleId) : null;
        const driver = shift.driverId ? await DB.get('users', shift.driverId) : null;
        const driverName = driver?.name || shift.driverName || 'Conductor';
        const vehicleLabel = shift.vehicleName || (vehicle ? `${vehicle.name} — ${vehicle.plate}` : 'Vehículo sin especificar');
        const startOdo = Number(shift.startOdometer) || 0;
        const suggestedEndOdo = Math.max(startOdo, Number(vehicle?.currentOdometer) || 0);
        const nowLocalStr = toLocalDatetime(new Date().toISOString());

        const bodyHTML = `
            <input type="hidden" id="adminCloseShiftId" value="${shift.id}">
            <input type="hidden" id="adminCloseStartOdo" value="${startOdo}">

            <div style="margin-bottom:14px; padding:12px; background:rgba(59,130,246,0.12); border:1px solid rgba(59,130,246,0.35); border-radius:10px; line-height:1.5;">
                <div style="font-weight:800; color:#93c5fd; font-size:15px;">👤 ${Components.escapeHTML(driverName)}</div>
                <div style="font-size:13px; color:var(--text-secondary);">🚗 ${Components.escapeHTML(vehicleLabel)}</div>
                <div style="font-size:12px; color:var(--text-tertiary); margin-top:4px;">
                    ⏱️ Inicio: ${new Date(shift.startTime).toLocaleString([], { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}
                    &nbsp;•&nbsp; Odómetro Inicial: <strong>${_formatKmAR(startOdo)} km</strong>
                </div>
            </div>

            <div class="form-group">
                <label class="form-label">${I18n.t('shift_odometer_end')} (KM) — Inicial: ${_formatKmAR(startOdo)} km</label>
                <input type="text" inputmode="numeric" id="adminCloseEndOdo" class="form-input"
                    value="${suggestedEndOdo > startOdo ? suggestedEndOdo : ''}"
                    placeholder="Ej: ${startOdo + 150}"
                    oninput="ShiftsModule.onAdminCloseShiftInputChange()">
                <div id="adminCloseKmPreview" style="margin-top:6px; font-size:0.84rem; font-weight:700; color:#38bdf8;"></div>
                <div id="adminCloseOdoError" style="display:none; margin-top:6px; padding:8px 10px; border-radius:8px; background:rgba(239,68,68,0.14); border:1px solid #ef4444; color:#fecaca; font-size:0.82rem; font-weight:700;"></div>
            </div>

            <div class="form-group">
                <label class="form-label">Hora de Cierre</label>
                <input type="datetime-local" id="adminCloseEndTime" class="form-input" value="${nowLocalStr}">
            </div>

            <div class="form-group">
                <label class="form-label">${I18n.t('shift_earnings')} (${I18n.t('unit_currency')} — Podés escribir monto, 0 o texto)</label>
                <input type="text" inputmode="text" id="adminCloseEarnings" class="form-input"
                    placeholder="Ej: 60000 o franco" autocomplete="off"
                    oninput="ShiftsModule.onAdminCloseShiftInputChange()">
                <div id="adminCloseEarningsPreview" style="margin-top:6px; font-size:0.84rem; font-weight:700; color:#34d399;"></div>
            </div>

            <div class="form-group">
                <label class="form-label">📝 Observaciones (Opcional)</label>
                <textarea id="adminCloseObservations" class="form-input" rows="2" placeholder="Motivo del cierre manual o novedades del vehículo..."></textarea>
            </div>

            <div class="form-group" style="padding:10px 12px; border-radius:10px; background:rgba(245,158,11,0.08); border:1px solid rgba(245,158,11,0.28);">
                <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-weight:700; color:#fbbf24; margin:0;">
                    <input type="checkbox" id="adminCloseOilAdded" onchange="ShiftsModule.toggleAdminCloseOilFields()" style="width:18px; height:18px;">
                    🛢️ ¿Se agregó o cambió aceite durante este turno?
                </label>
                <div id="adminCloseOilFieldsWrap" style="display:none; margin-top:10px; padding-top:10px; border-top:1px dashed rgba(245,158,11,0.3);">
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                        <div class="form-group" style="margin-bottom:8px;">
                            <label class="form-label" style="font-size:12px;">Litros agregados</label>
                            <input type="number" step="0.1" min="0" id="adminCloseOilLiters" class="form-input" placeholder="Ej: 1.0">
                        </div>
                        <div class="form-group" style="margin-bottom:8px;">
                            <label class="form-label" style="font-size:12px;">Tipo de aceite</label>
                            <input type="text" id="adminCloseOilType" class="form-input" placeholder="Ej: 10W40">
                        </div>
                    </div>
                    <label style="display:flex; align-items:center; gap:6px; font-size:12px; font-weight:600; color:var(--text-secondary); cursor:pointer; margin-bottom:6px;">
                        <input type="checkbox" id="adminCloseOilFullChange" onchange="ShiftsModule.onAdminCloseShiftInputChange()">
                        Es cambio completo (actualizar próximo service de aceite)
                    </label>
                    <div id="adminCloseNextOilWrap" style="display:none;">
                        <label class="form-label" style="font-size:12px;">Próximo cambio de aceite (KM)</label>
                        <input type="number" id="adminCloseNextOilKm" class="form-input" placeholder="Ej: ${(suggestedEndOdo || startOdo) + 10000}">
                    </div>
                </div>
            </div>

            <div style="font-size:12px; color:var(--text-tertiary); margin-bottom:6px; font-weight:600;">📷 Fotos de cierre (Opcionales para Administrador)</div>
            ${Components.renderPhotoCapture('adminCloseOdoPhoto', 'Foto Odómetro Final (Opcional)')}
            ${Components.renderPhotoCapture('adminCloseEarningsPhoto', 'Foto Ganancias / Planilla (Opcional)')}
        `;

        const footerHTML = `
            <button class="btn btn-secondary" onclick="Components.closeModal()">${I18n.t('cancel')}</button>
            <button class="btn btn-warning" id="adminCloseConfirmBtn" onclick="ShiftsModule.submitAdminCloseShift('${shift.id}')" style="font-weight:800;">🔒 Confirmar y Cerrar Turno</button>
        `;

        Components.showModal('🔒 Cerrar Turno Manualmente (Admin)', bodyHTML, footerHTML, { staticBackdrop: true });
        setTimeout(() => ShiftsModule.onAdminCloseShiftInputChange(), 60);
    }

    function toggleAdminCloseOilFields() {
        const checked = Boolean(document.getElementById('adminCloseOilAdded')?.checked);
        const wrap = document.getElementById('adminCloseOilFieldsWrap');
        if (wrap) wrap.style.display = checked ? 'block' : 'none';
        onAdminCloseShiftInputChange();
    }

    function onAdminCloseShiftInputChange() {
        const startKm = Number(document.getElementById('adminCloseStartOdo')?.value) || 0;
        const rawEnd = document.getElementById('adminCloseEndOdo')?.value;
        const rawEarn = document.getElementById('adminCloseEarnings')?.value;
        const endKm = Units.toKm(_parseOdometerValue(rawEnd));

        const kmPrevEl = document.getElementById('adminCloseKmPreview');
        const odoErrEl = document.getElementById('adminCloseOdoError');
        if (rawEnd && String(rawEnd).trim()) {
            if (isNaN(endKm) || endKm < startKm) {
                if (kmPrevEl) kmPrevEl.textContent = '';
                if (odoErrEl) {
                    odoErrEl.style.display = 'block';
                    odoErrEl.textContent = `❌ El odómetro final debe ser mayor o igual al inicial (${_formatKmAR(startKm)} km).`;
                }
            } else {
                if (odoErrEl) odoErrEl.style.display = 'none';
                if (kmPrevEl) kmPrevEl.textContent = `📏 Recorrido: ${_formatKmAR(endKm - startKm)} km (Admin sin límite de 400 km)`;
            }
        } else {
            if (kmPrevEl) kmPrevEl.textContent = '';
            if (odoErrEl) odoErrEl.style.display = 'none';
        }

        const earnPrevEl = document.getElementById('adminCloseEarningsPreview');
        if (earnPrevEl) {
            const parsedEarn = _parseEarningsInput(rawEarn);
            if (!parsedEarn.rawText) {
                earnPrevEl.textContent = 'Sin monto especificado (se guardará $0)';
            } else if (parsedEarn.hasLetters) {
                earnPrevEl.textContent = (!isNaN(parsedEarn.amount) && parsedEarn.amount > 0)
                    ? `💵 ${_formatMoneyAR(parsedEarn.amount)} — 📝 "${parsedEarn.rawText}"`
                    : `📝 "${parsedEarn.rawText}" ($0)`;
            } else if (!isNaN(parsedEarn.amount) && parsedEarn.amount >= 0) {
                earnPrevEl.textContent = `💵 Monto a registrar: ${_formatMoneyAR(parsedEarn.amount)}`;
            } else {
                earnPrevEl.textContent = '';
            }
        }

        const fullChange = Boolean(document.getElementById('adminCloseOilFullChange')?.checked);
        const nextWrap = document.getElementById('adminCloseNextOilWrap');
        const nextInp = document.getElementById('adminCloseNextOilKm');
        if (nextWrap) nextWrap.style.display = fullChange ? 'block' : 'none';
        if (fullChange && nextInp && !nextInp.value && !isNaN(endKm) && endKm > 0) {
            nextInp.placeholder = String(Math.round(endKm) + 10000);
        }
    }

    async function submitAdminCloseShift(shiftId) {
        if (!_isAdminOrOwnerAccount()) return;

        const btn = document.getElementById('adminCloseConfirmBtn');
        const restoreBtn = () => {
            if (btn) {
                btn.disabled = false;
                btn.textContent = '🔒 Confirmar y Cerrar Turno';
            }
        };
        if (btn) {
            if (btn.disabled) return;
            btn.disabled = true;
            btn.textContent = '⏳ Cerrando turno...';
        }

        try {
            const shift = await DB.get('shifts', shiftId);
            if (!shift) {
                Components.showToast('El turno ya no existe.', 'danger');
                Components.closeModal();
                return;
            }

            const startKm = Number(shift.startOdometer) || 0;
            const rawEndVal = document.getElementById('adminCloseEndOdo')?.value;
            const parsedEnd = _parseOdometerValue(rawEndVal);
            if (isNaN(parsedEnd) || parsedEnd < startKm) {
                const odoErrEl = document.getElementById('adminCloseOdoError');
                if (odoErrEl) {
                    odoErrEl.style.display = 'block';
                    odoErrEl.textContent = `❌ Ingresá un odómetro final válido (mayor o igual a ${_formatKmAR(startKm)} km).`;
                }
                Components.showToast('Revisá el odómetro final antes de cerrar el turno.', 'danger');
                restoreBtn();
                return;
            }

            const rawEndKm = Units.toKm(parsedEnd);
            const endOdoKm = (typeof Units !== 'undefined' && typeof Units.getDistanceUnit === 'function' && Units.getDistanceUnit() === 'km')
                ? Math.round(rawEndKm)
                : rawEndKm;

            const endTimeVal = document.getElementById('adminCloseEndTime')?.value;
            const endTimeIso = endTimeVal ? new Date(endTimeVal).toISOString() : new Date().toISOString();

            const rawEarningsVal = document.getElementById('adminCloseEarnings')?.value;
            const parsedEarn = _parseEarningsInput(rawEarningsVal);
            const finalEarnings = (!isNaN(parsedEarn.amount) && parsedEarn.amount >= 0) ? parsedEarn.amount : 0;
            const finalEarningsNote = parsedEarn.hasLetters ? parsedEarn.rawText : null;
            const observations = (document.getElementById('adminCloseObservations')?.value || '').trim();

            const odoPhotoRaw = typeof Components !== 'undefined' && typeof Components.getPhotoData === 'function' ? Components.getPhotoData('adminCloseOdoPhoto') : null;
            const earnPhotoRaw = typeof Components !== 'undefined' && typeof Components.getPhotoData === 'function' ? Components.getPhotoData('adminCloseEarningsPhoto') : null;
            const odoPhoto = odoPhotoRaw ? await StorageUtil.compressImage(odoPhotoRaw, 1024, 1024, 0.7) : null;
            const earnPhoto = earnPhotoRaw ? await StorageUtil.compressImage(earnPhotoRaw, 1024, 1024, 0.7) : null;

            const vehicle = shift.vehicleId ? await DB.get('vehicles', shift.vehicleId) : null;
            const driver = shift.driverId ? await DB.get('users', shift.driverId) : null;
            const driverName = driver?.name || shift.driverName || 'Conductor';
            const cleanFleet = String((typeof Auth !== 'undefined' && Auth.getFleetId && Auth.getFleetId()) || DB.getFleet() || '').replace(/^fleets\//, '');

            if (!shift.vehicleName && vehicle) {
                shift.vehicleName = `${vehicle.name} — ${vehicle.plate}`;
            }
            if (!shift.driverName && driver?.name) {
                shift.driverName = driver.name;
            }

            shift.endTime = endTimeIso;
            shift.endOdometer = endOdoKm;
            shift.earnings = finalEarnings;
            shift.earningsNote = finalEarningsNote;
            if (observations) shift.observations = observations;
            if (odoPhoto) shift.endOdometerPhoto = 'migrated';
            if (earnPhoto) shift.earningsPhoto = 'migrated';
            shift.status = 'completed';
            shift.shiftState = 'FINALIZADO_TURNO';
            shift.closedByAdmin = true;
            shift.closedByAdminId = Auth.getUserId ? Auth.getUserId() : null;
            shift.closedByAdminName = Auth.getUserName ? Auth.getUserName() : 'Administrador';
            shift.closedAt = new Date().toISOString();

            await DB.put('shifts', shift);

            // Guardar fotos opcionales en RTDB si se cargaron
            if ((odoPhoto || earnPhoto) && cleanFleet && typeof firebase !== 'undefined' && firebase.database) {
                try {
                    const photosNode = firebase.database().ref(`fleets/${cleanFleet}/shift_photos/${shift.id}`);
                    if (odoPhoto) await photosNode.child('endOdometerPhoto').set(odoPhoto);
                    if (earnPhoto) await photosNode.child('earningsPhoto').set(earnPhoto);
                } catch (e) { console.warn('Error guardando fotos cierre admin:', e); }
            }

            // Registrar aceite opcional si el Administrador lo tildó
            const oilAdded = Boolean(document.getElementById('adminCloseOilAdded')?.checked);
            if (oilAdded && shift.vehicleId) {
                const rawLiters = parseFloat(document.getElementById('adminCloseOilLiters')?.value) || 0;
                const oilType = (document.getElementById('adminCloseOilType')?.value || '').trim() || 'No especificado';
                const fullChange = Boolean(document.getElementById('adminCloseOilFullChange')?.checked);
                const nextOilRaw = parseFloat(document.getElementById('adminCloseNextOilKm')?.value) || (fullChange ? endOdoKm + 10000 : 0);
                const liters = (typeof Units !== 'undefined' && typeof Units.toLiters === 'function') ? Units.toLiters(rawLiters) : rawLiters;
                const nextOilKm = fullChange ? Math.round((typeof Units !== 'undefined' && typeof Units.toKm === 'function') ? Units.toKm(nextOilRaw) : nextOilRaw) : 0;

                const oilRecord = {
                    vehicleId: String(shift.vehicleId),
                    driverId: String(shift.driverId || Auth.getUserId() || 'admin'),
                    driverName: String(shift.driverName || driver?.name || 'Administrador'),
                    odometer: endOdoKm,
                    nextOilChangeKm: nextOilKm,
                    litros: liters,
                    quantity: liters,
                    tipo_aceite: oilType,
                    oilType: oilType,
                    type: fullChange ? 'change' : 'topup',
                    date: new Date().toISOString().split('T')[0],
                    fecha_service: new Date().toISOString().split('T')[0],
                    notes: observations || 'Registrado al cerrar turno por Administrador',
                    timestamp: new Date().toISOString()
                };
                await DB.add('oilLogs', oilRecord).catch(err => console.warn('Error guardando oilLog en cierre admin:', err));

                if (vehicle) {
                    if (nextOilKm > 0) vehicle.nextOilChangeKm = nextOilKm;
                    if (liters > 0) vehicle.ultimoAceiteLitros = liters;
                    if (oilType !== 'No especificado') vehicle.ultimoAceiteTipo = oilType;
                    vehicle.currentOdometer = endOdoKm;
                    await DB.put('vehicles', vehicle).catch(() => {});
                }
            }

            // Recalcular odómetro del vehículo (garantizando reflejar el cierre y liberar la unidad)
            if (shift.vehicleId) {
                await recalculateVehicleOdometer(shift.vehicleId);
                const refreshedVehicle = await DB.get('vehicles', shift.vehicleId).catch(() => vehicle);
                if (refreshedVehicle && refreshedVehicle.nextOilChangeKm) {
                    try {
                        fetch('/api/notify/maintenance', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                fleetId: DB.getFleet(),
                                vehicleId: refreshedVehicle.id,
                                vehicleName: refreshedVehicle.name,
                                vehiclePlate: refreshedVehicle.plate,
                                driverId: shift.driverId || Auth.getUserId(),
                                currentOdometer: refreshedVehicle.currentOdometer || endOdoKm,
                                nextOilChangeKm: refreshedVehicle.nextOilChangeKm
                            })
                        }).catch(() => {});
                    } catch (_) {}
                }
            }

            // Liberar driver_positions en Firebase RTDB para Web + Android en tiempo real
            if (shift.driverId && typeof firebase !== 'undefined' && firebase.database) {
                try {
                    const endNowMs = Date.now();
                    const aliasIds = new Set([String(shift.driverId)]);
                    if (driver?.id) aliasIds.add(String(driver.id));
                    if (driver?.globalId) aliasIds.add(String(driver.globalId));

                    const finalPayload = {
                        status: 'FINALIZADO_TURNO',
                        shift_status: 'FINALIZADO_TURNO',
                        shiftId: null,
                        gps_status: 'inactive',
                        last_heartbeat: endNowMs,
                        last_heartbeat_gap: null,
                        updated_at: new Date(endNowMs).toISOString(),
                        closedByAdmin: true
                    };

                    await Promise.all(Array.from(aliasIds).map(async (tid) => {
                        const ref = firebase.database().ref(`driver_positions/${tid}`);
                        const exSnap = await ref.once('value').catch(() => null);
                        if ((exSnap && exSnap.exists()) || tid === String(shift.driverId)) {
                            await ref.update(finalPayload).catch(() => {});
                        }
                    }));

                    if (cleanFleet) {
                        await firebase.database().ref(`fleets/${cleanFleet}/driver_status_logs`).push({
                            event: 'FINALIZADO_TURNO',
                            driverId: shift.driverId,
                            driverName: shift.driverName || driver?.name || 'Chofer',
                            shiftId: shift.id,
                            closedByAdmin: true,
                            closedByAdminName: shift.closedByAdminName,
                            timestamp: endNowMs
                        });
                    }
                } catch (fbErr) {
                    console.warn('No se pudo actualizar driver_positions tras cierre admin:', fbErr);
                }
            }

            Components.closeModal();
            Components.showToast(`✅ Turno de ${driverName} cerrado correctamente.`, 'success');
            const currentRoute = typeof Router !== 'undefined' ? Router.getCurrentRoute() : 'shifts';
            if (typeof Router !== 'undefined') {
                Router.navigate(currentRoute === 'dashboard' ? 'dashboard' : 'shifts');
            }
        } catch (err) {
            console.error('❌ Error cerrando turno como Admin:', err);
            Components.showToast(`Error al cerrar turno: ${err.message || err}`, 'danger');
            restoreBtn();
        }
    }

    function dismissBatteryBanner() {
        const banner = document.getElementById('batteryOptimizationBanner');
        if (banner) {
            banner.style.opacity = '0';
            banner.style.transform = 'translateY(-10px)';
            setTimeout(() => banner.remove(), 300);
        }
        try {
            localStorage.setItem('battery_banner_dismissed', 'true');
        } catch(e) {}
    }

    // =====================================================
    // AUDITORÍA DE VELOCIDAD EN TURNOS FINALIZADOS (SOLO ADMIN)
    // =====================================================
    let _auditMapInstance = null;
    let _auditMapMarkers = [];
    let _lastAuditData = null;

    function _getAuditApiBaseUrl() {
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

    function closeSpeedAuditModal() {
        _auditMapMarkers.forEach(m => { try { m.remove(); } catch (_) {} });
        _auditMapMarkers = [];
        if (_auditMapInstance) {
            try { _auditMapInstance.remove(); } catch (_) {}
            _auditMapInstance = null;
        }
        const existing = document.getElementById('speedAuditModalOverlay');
        if (existing) existing.remove();
    }

    function _renderAuditMapAndMarkers(audit) {
        const mapEl = document.getElementById('speedAuditMapCanvas');
        if (!mapEl || typeof FleetMapEngine === 'undefined' || typeof maplibregl === 'undefined') return;

        _auditMapMarkers.forEach(m => { try { m.remove(); } catch (_) {} });
        _auditMapMarkers = [];
        if (_auditMapInstance) {
            try { _auditMapInstance.remove(); } catch (_) {}
            _auditMapInstance = null;
        }

        const coords = Array.isArray(audit.routePreviewCoords) ? audit.routePreviewCoords : [];
        const events = Array.isArray(audit.events) ? audit.events : [];
        const centerCoord = coords[0] || (events[0] ? [events[0].lng, events[0].lat] : [-60.6393, -32.9468]);

        _auditMapInstance = FleetMapEngine.createMap(mapEl, {
            center: [centerCoord[1], centerCoord[0]],
            zoom: 13
        });
        if (!_auditMapInstance) return;

        const addRouteLayerAndPins = () => {
            if ((_auditMapInstance._fleetActiveLayer || 'dark') === 'dark') {
                FleetMapEngine.applyCustomDarkVectorStyle(_auditMapInstance);
            }
            if (coords.length >= 2) {
                try {
                    const geojson = {
                        type: 'Feature',
                        geometry: { type: 'LineString', coordinates: coords }
                    };
                    if (_auditMapInstance.getSource('audit-route-src')) {
                        _auditMapInstance.getSource('audit-route-src').setData(geojson);
                    } else {
                        _auditMapInstance.addSource('audit-route-src', { type: 'geojson', data: geojson });
                        _auditMapInstance.addLayer({
                            id: 'audit-route-line',
                            type: 'line',
                            source: 'audit-route-src',
                            paint: { 'line-color': '#38bdf8', 'line-width': 3.5, 'line-opacity': 0.85 }
                        });
                    }
                } catch (_) {}
            }

            const catColors = { calles: '#ef4444', avenidas: '#f59e0b', rutas: '#a855f7' };
            events.forEach((ev, idx) => {
                if (!ev.lat || !ev.lng) return;
                const el = document.createElement('div');
                const col = catColors[ev.category] || '#ef4444';
                el.style.cssText = `width:26px;height:26px;border-radius:50%;background:${col};border:2.5px solid #fff;color:#fff;font-size:11px;font-weight:900;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,0.55);`;
                el.textContent = String(idx + 1);
                const popup = new maplibregl.Popup({ offset: 14 }).setHTML(`
                    <div style="color:#0f172a; font-size:12px; line-height:1.35;">
                        <strong>#${idx + 1} · ${Components.escapeHTML(ev.categoryLabel || '')}</strong><br>
                        🛣️ ${Components.escapeHTML(ev.roadName || '-')}<br>
                        🕒 ${Components.escapeHTML(ev.timeLabel || '')}<br>
                        🚨 <strong style="color:#dc2626;">${ev.maxSpeed} km/h</strong> (Límite ${ev.limit} km/h)
                    </div>
                `);
                const marker = new maplibregl.Marker({ element: el })
                    .setLngLat([Number(ev.lng), Number(ev.lat)])
                    .setPopup(popup)
                    .addTo(_auditMapInstance);
                marker._auditIndex = idx;
                _auditMapMarkers.push(marker);
            });

            if (coords.length >= 2 || events.length >= 1) {
                try {
                    const bounds = new maplibregl.LngLatBounds();
                    coords.forEach(c => bounds.extend(c));
                    events.forEach(e => { if (e.lat && e.lng) bounds.extend([Number(e.lng), Number(e.lat)]); });
                    _auditMapInstance.fitBounds(bounds, { padding: 36, maxZoom: 15, duration: 400 });
                } catch (_) {}
            }
        };

        _auditMapInstance.on('style.load', addRouteLayerAndPins);
        _auditMapInstance.on('load', addRouteLayerAndPins);
    }

    function focusSpeedAuditEvent(index) {
        const ev = _lastAuditData && Array.isArray(_lastAuditData.events) ? _lastAuditData.events[index] : null;
        if (!ev || !_auditMapInstance || !ev.lat || !ev.lng) return;
        _auditMapInstance.flyTo({ center: [Number(ev.lng), Number(ev.lat)], zoom: 16, duration: 500 });
        const marker = _auditMapMarkers.find(m => m._auditIndex === index);
        if (marker && typeof marker.togglePopup === 'function') {
            const popup = marker.getPopup();
            if (!popup || !popup.isOpen()) marker.togglePopup();
        }
    }

    async function openSpeedAudit(shiftId, forceRecalc = false) {
        if (typeof Auth === 'undefined' || !Auth.isOwner()) {
            Components.showToast('Solo el Administrador puede auditar velocidad.', 'danger');
            return;
        }

        closeSpeedAuditModal();
        const modal = document.createElement('div');
        modal.id = 'speedAuditModalOverlay';
        modal.style.cssText = 'position:fixed; inset:0; z-index:2147483640; background:rgba(2,6,23,0.84); backdrop-filter:blur(5px); display:flex; align-items:center; justify-content:center; padding:12px; overflow-y:auto;';
        modal.innerHTML = `
            <div style="width:100%; max-width:860px; max-height:92vh; overflow-y:auto; background:var(--bg-secondary, #0f172a); color:var(--text-primary, #f8fafc); border:1px solid var(--border-color); border-radius:16px; padding:18px; box-shadow:0 20px 50px rgba(0,0,0,0.65);">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:12px; border-bottom:1px solid var(--border-color); padding-bottom:10px;">
                    <div>
                        <h3 style="margin:0; font-size:1.15rem; font-weight:800;">🚦 Auditoría de Velocidad (OpenStreetMap)</h3>
                        <div style="font-size:0.78rem; color:var(--text-secondary);">Análisis de excesos sostenidos (&gt; 45 km/h · tolerancia +5 km/h)</div>
                    </div>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="ShiftsModule.closeSpeedAuditModal()">✕ Cerrar</button>
                </div>
                <div id="speedAuditModalBody" style="text-align:center; padding:26px;">
                    <div style="font-size:2rem; margin-bottom:8px;">⏳</div>
                    <div style="font-weight:700;">Analizando recorrido GPS con OpenStreetMap...</div>
                    <div style="font-size:0.8rem; color:var(--text-secondary); margin-top:4px;">Esto puede demorar unos segundos la primera vez; luego queda guardado en caché.</div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        try {
            const fleetId = String(Auth.getFleetId() || DB.getFleet() || '').replace(/^fleets\//, '');
            const res = await fetch(`${_getAuditApiBaseUrl()}/api/shifts/${encodeURIComponent(shiftId)}/speed-audit`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fleetId,
                    requesterId: Auth.getUserId(),
                    force: Boolean(forceRecalc)
                })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'Error ejecutando auditoría');

            _lastAuditData = data;
            const body = document.getElementById('speedAuditModalBody');
            if (!body) return;

            if (!data.hasRouteData) {
                body.innerHTML = `
                    <div style="background:rgba(245,158,11,0.12); border:1.5px solid #f59e0b; border-radius:12px; padding:18px; text-align:left;">
                        <div style="font-size:1.05rem; font-weight:800; color:#fbbf24; margin-bottom:6px;">📭 Turno sin traza GPS histórica</div>
                        <div style="font-size:0.88rem; color:var(--text-primary); line-height:1.45;">
                            ${Components.escapeHTML(data.message || 'Este turno no cuenta con historial de puntos GPS guardado.')}
                        </div>
                        <div style="font-size:0.8rem; color:var(--text-secondary); margin-top:10px;">
                            👤 <strong>Chofer:</strong> ${Components.escapeHTML(data.driverName || '-')} · 🚘 ${Components.escapeHTML(data.vehicleName || '-')}
                        </div>
                    </div>
                `;
                return;
            }

            const s = data.summary || {};
            const cal = s.calles || { count: 0, maxSpeed: 0 };
            const ave = s.avenidas || { count: 0, maxSpeed: 0 };
            const rut = s.rutas || { count: 0, maxSpeed: 0 };
            const events = Array.isArray(data.events) ? data.events : [];
            const catBadges = {
                calles: { txt: '🏘️ Calle (40)', bg: 'rgba(239,68,68,0.18)', col: '#f87171' },
                avenidas: { txt: '🛣️ Avenida (60)', bg: 'rgba(245,158,11,0.18)', col: '#fbbf24' },
                rutas: { txt: '🛣️ Ruta / Au. (100)', bg: 'rgba(168,85,247,0.2)', col: '#c084fc' }
            };

            body.innerHTML = `
                <div style="text-align:left;">
                    <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
                        <div style="font-size:0.85rem;">
                            👤 <strong>${Components.escapeHTML(data.driverName || '-')}</strong> · 🚘 ${Components.escapeHTML(data.vehicleName || '-')}
                            <div style="font-size:0.75rem; color:var(--text-secondary);">
                                Puntos GPS: <strong>${data.pointsCount}</strong> · Vel. Máx. Global: <strong>${data.maxSpeedOverall} km/h</strong>
                            </div>
                        </div>
                        <div style="display:flex; align-items:center; gap:8px;">
                            <span style="background:rgba(56,189,248,0.16); color:#38bdf8; padding:4px 10px; border-radius:999px; font-size:0.74rem; font-weight:800;">
                                ${data.cached ? '💾 Guardado' : '🔍 Recién auditado'}
                            </span>
                            <button type="button" class="btn btn-secondary btn-sm" onclick="ShiftsModule.openSpeedAudit('${Components.escapeHTML(shiftId)}', true)">🔄 Re-auditar</button>
                        </div>
                    </div>

                    <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(175px, 1fr)); gap:10px; margin-bottom:12px;">
                        <div style="background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.35); border-radius:12px; padding:10px;">
                            <div style="font-size:0.74rem; color:#f87171; font-weight:800;">🏘️ CALLES (LÍMITE 40 km/h)</div>
                            <div style="font-size:1.35rem; font-weight:900; margin:2px 0;">${cal.count} excesos</div>
                            <div style="font-size:0.76rem; color:var(--text-secondary);">Máx: <strong>${cal.maxSpeed || 0} km/h</strong> (tol. 45)</div>
                        </div>
                        <div style="background:rgba(245,158,11,0.1); border:1px solid rgba(245,158,11,0.35); border-radius:12px; padding:10px;">
                            <div style="font-size:0.74rem; color:#fbbf24; font-weight:800;">🛣️ AVENIDAS (LÍMITE 60 km/h)</div>
                            <div style="font-size:1.35rem; font-weight:900; margin:2px 0;">${ave.count} excesos</div>
                            <div style="font-size:0.76rem; color:var(--text-secondary);">Máx: <strong>${ave.maxSpeed || 0} km/h</strong> (tol. 65)</div>
                        </div>
                        <div style="background:rgba(168,85,247,0.12); border:1px solid rgba(168,85,247,0.4); border-radius:12px; padding:10px;">
                            <div style="font-size:0.74rem; color:#c084fc; font-weight:800;">🛣️ RUTAS / AU. (LÍMITE 100 km/h)</div>
                            <div style="font-size:1.35rem; font-weight:900; margin:2px 0;">${rut.count} excesos</div>
                            <div style="font-size:0.76rem; color:var(--text-secondary);">Máx: <strong>${rut.maxSpeed || 0} km/h</strong> (tol. 105)</div>
                        </div>
                    </div>

                    <div id="speedAuditMapCanvas" style="width:100%; height:240px; border-radius:12px; overflow:hidden; border:1px solid var(--border-color); margin-bottom:12px; position:relative; background:#0b1120;"></div>

                    <div style="font-size:0.86rem; font-weight:800; margin-bottom:8px;">📋 Detalle de Excesos (${events.length})</div>
                    ${events.length === 0 ? `
                        <div style="background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.4); border-radius:10px; padding:12px; color:#34d399; font-weight:700;">
                            ✅ Sin excesos de velocidad sostenidos registrados en todo el turno.
                        </div>
                    ` : `
                        <div style="display:flex; flex-direction:column; gap:8px;">
                            ${events.map((ev, idx) => {
                                const cb = catBadges[ev.category] || catBadges.calles;
                                return `
                                    <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; background:rgba(255,255,255,0.03); border:1px solid var(--border-color); border-radius:10px; padding:10px 12px;">
                                        <div>
                                            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                                                <span style="font-weight:900; font-size:0.82rem;">#${idx + 1}</span>
                                                <span style="background:${cb.bg}; color:${cb.col}; padding:2px 8px; border-radius:999px; font-size:0.72rem; font-weight:800;">${cb.txt}</span>
                                                <strong style="font-size:0.9rem;">${Components.escapeHTML(ev.roadName || '-')}</strong>
                                            </div>
                                            <div style="font-size:0.78rem; color:var(--text-secondary); margin-top:3px;">
                                                🕒 ${Components.escapeHTML(ev.timeLabel || '-')} · 🚨 <strong style="color:#f87171;">${ev.maxSpeed} km/h</strong> vs Límite ${ev.limit} km/h (+${ev.excessKmH} km/h) · ~${ev.durationSec}s
                                            </div>
                                        </div>
                                        <button type="button" class="btn btn-secondary btn-sm" onclick="ShiftsModule.focusSpeedAuditEvent(${idx})">📍 Ver mapa</button>
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    `}
                </div>
            `;

            _renderAuditMapAndMarkers(data);
        } catch (err) {
            const body = document.getElementById('speedAuditModalBody');
            if (body) {
                body.innerHTML = `<div style="color:#f87171; font-weight:700;">❌ ${Components.escapeHTML(err.message || 'Error cargando auditoría')}</div>`;
            }
        }
    }

    return {
        render, startShift, endShift, selectShiftType, deleteShift, editShift, saveEditShift, previewPhoto, validateEditKm,
        openAdminCloseShiftModal, onAdminCloseShiftInputChange, toggleAdminCloseOilFields, submitAdminCloseShift,
        onStartShiftInputChange, onEndShiftInputChange, recalculateVehicleOdometer, syncVehicleOdometersInDom,
        getActiveShiftData: () => ({ shiftId: _activeShiftId, vehicleId: _activeVehicleId, vehicleName: _activeVehicleName }),
        checkActiveShift, hydrateActiveShift, extendActiveShift, dismissBatteryBanner, stopTimer,
        openSpeedAudit, closeSpeedAuditModal, focusSpeedAuditEvent,
        _debug: {
            isAdminOrOwnerAccount: _isAdminOrOwnerAccount,
            validateStartShiftData: _validateStartShiftData,
            validateEndShiftData: _validateEndShiftData,
            parseOdometerValue: _parseOdometerValue,
            parseEarningsARS: _parseEarningsARS,
            getVehicleLastOdometer: _getVehicleLastOdometer,
            getLatestCompletedShiftForVehicle: _getLatestCompletedShiftForVehicle,
            formatKmAR: _formatKmAR,
            formatMoneyAR: _formatMoneyAR
        }
    };
})();
