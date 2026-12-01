/* ============================================
   FleetAdmin Pro — Control Preventivo de Alcoholemia
   Módulo Privado Exclusivo Administrador (owner / titular)
   Paridad Total Web & Android:
   - Consentimiento informado obligatorio en pantalla
   - Pad de firma electrónica táctil (Android) y mouse/táctil (Web)
   - Metadatos automáticos (fecha/hora exacta, GPS, ID único)
   - Regla de 15 minutos con temporizador persistente + 2da medición
   - Foto opcional de la pantalla del alcoholímetro comprimida
   - Almacenamiento aislado admin_alcoholemia_records/{fleetId}/{id}
   - Generador PDF binario A4 con firma vectorial + foto embebida
   ============================================ */

const AlcoholemiaModule = (() => {
    const CONSENT_TEXT = 'DECLARO HABER SIDO INFORMADO/A QUE LA PRESENTE PRUEBA PREVENTIVA DE ALCOHOLEMIA EN AIRE ESPIRADO ES DE CARÁCTER ESTRICTAMENTE VOLUNTARIO, PREVENTIVO Y ORIENTATIVO INTERNO, NO REVISTIENDO CARÁCTER DE ACTO MÉDICO, CLÍNICO NI PERICIAL OFICIAL. ASIMISMO, PRESTO EXPRESA CONFORMIDAD PARA QUE EL RESULTADO OBTENIDO SEA COMPARTIDO ÚNICAMENTE DE FORMA PRIVADA Y CONFIDENCIAL CON EL TITULAR DE LA FLOTA SOLICITANTE INDICADO EN ESTE REGISTRO, SIENDO DE EXCLUSIVA EVALUACIÓN Y RESPONSABILIDAD DEL TITULAR CUALQUIER DECISIÓN OPERATIVA POSTERIOR.';
    const CONSENT_CHECK_LABEL = 'He leído y acepto realizar la prueba de forma voluntaria';
    const EQUIP_PRESETS_KEY = 'alc_equipment_presets_v1';
    const TIMER_TARGET_KEY = 'alc_15min_timer_target_ms';

    let _fleetDrivers = [];
    let _fleetVehicles = [];
    let _records = [];
    let _lastSavedRecord = null;

    // Estado del pad de firma
    let _canvas = null;
    let _ctx = null;
    let _strokes = [];         // Array<Array<[xNorm, yNorm]>>
    let _currentStroke = null;
    let _isDrawing = false;
    let _signatureConfirmed = false;
    let _signatureDataUrl = null;
    let _signatureMeta = null; // { id, signedAtIso, signedAtLocal, gps: { lat, lng, accuracy, status } }

    // Estado de foto y timer 15m
    let _devicePhotoDataUrl = null;
    let _timerInterval = null;
    let _timerUsed = false;
    let _timerAlarmFired = false;

    function _hasAdminAccess() {
        if (typeof Auth === 'undefined') return false;
        if (!Auth.isLoggedIn()) return false;
        if (typeof Auth.isOwner === 'function' && !Auth.isOwner()) return false;
        if (typeof Auth.hasAdminCapability === 'function' && !Auth.hasAdminCapability()) return false;
        return true;
    }

    function _resolveFleetId() {
        if (typeof Auth !== 'undefined' && Auth.getFleetId && Auth.getFleetId() && Auth.getFleetId() !== 'jose07') {
            return Auth.getFleetId();
        }
        if (typeof DB !== 'undefined' && DB.getFleet && DB.getFleet() && DB.getFleet() !== 'jose07') {
            return DB.getFleet();
        }
        return localStorage.getItem('last_fleet_id') || '-OnPd8HaV1VZWBnYQQX7';
    }

    function _getServerOrigin() {
        if (typeof window !== 'undefined' && (window.location.protocol === 'file:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
            return 'https://fleetadmin-web-nueva.onrender.com';
        }
        return (typeof window !== 'undefined' && window.location && window.location.origin) ? window.location.origin : '';
    }

    function _esc(str) {
        if (typeof Components !== 'undefined' && typeof Components.escapeHTML === 'function') {
            return Components.escapeHTML(String(str ?? ''));
        }
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function _getEquipmentPresets() {
        const defaults = [
            { model: 'Dräger Alcotest 3820 Digital', calibrationDate: '' },
            { model: 'Alcotest Pro Electroquímico Homologado', calibrationDate: '' }
        ];
        try {
            const raw = localStorage.getItem(EQUIP_PRESETS_KEY);
            if (!raw) return defaults;
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) && parsed.length ? parsed : defaults;
        } catch (_) {
            return defaults;
        }
    }

    function saveEquipmentPreset() {
        if (!_hasAdminAccess()) return;
        const model = (document.getElementById('alcEquipModel')?.value || '').trim();
        const calDate = (document.getElementById('alcEquipCalibration')?.value || '').trim();
        if (!model) {
            if (typeof Components !== 'undefined') Components.showToast('Ingresá el modelo de alcoholímetro primero.', 'warning');
            return;
        }
        const list = _getEquipmentPresets().filter(p => p.model.toLowerCase() !== model.toLowerCase());
        list.unshift({ model, calibrationDate: calDate });
        try {
            localStorage.setItem(EQUIP_PRESETS_KEY, JSON.stringify(list.slice(0, 10)));
        } catch (_) {}
        _refreshEquipmentSelect(list.slice(0, 10), model);
        if (typeof Components !== 'undefined') Components.showToast('Equipo guardado en lista rápida ✅', 'success');
    }

    function _refreshEquipmentSelect(presets, selectedModel) {
        const sel = document.getElementById('alcEquipPresetSelect');
        if (!sel) return;
        sel.innerHTML = `<option value="">-- Seleccionar equipo guardado / Otro --</option>` +
            presets.map((p, idx) => `<option value="${idx}" ${selectedModel && p.model === selectedModel ? 'selected' : ''}>${_esc(p.model)}${p.calibrationDate ? ' (Cal. ' + _esc(p.calibrationDate) + ')' : ''}</option>`).join('');
    }

    function onEquipmentPresetChange() {
        const sel = document.getElementById('alcEquipPresetSelect');
        if (!sel || sel.value === '') return;
        const presets = _getEquipmentPresets();
        const item = presets[parseInt(sel.value, 10)];
        if (!item) return;
        const modelEl = document.getElementById('alcEquipModel');
        const calEl = document.getElementById('alcEquipCalibration');
        if (modelEl) modelEl.value = item.model || '';
        if (calEl && item.calibrationDate) calEl.value = item.calibrationDate;
    }

    async function _loadFleetOptions() {
        if (typeof DB === 'undefined') return;
        try {
            const [users, vehicles, activeShifts, recentShifts] = await Promise.all([
                DB.getAll('users').catch(() => []),
                DB.getAll('vehicles').catch(() => []),
                DB.getActiveShifts ? DB.getActiveShifts().catch(() => []) : [],
                DB.getRecentCompletedShifts ? DB.getRecentCompletedShifts(40).catch(() => []) : []
            ]);

            const vehicleById = {};
            const realVehicles = [];
            for (const v of (vehicles || [])) {
                if (!v || !v.id) continue;
                vehicleById[v.id] = v;
                const upName = String(v.name || '').toUpperCase();
                if (!upName.includes('FANTASMA')) realVehicles.push(v);
            }
            _fleetVehicles = realVehicles.sort((a, b) => String(a.plate || '').localeCompare(String(b.plate || '')));

            const shiftVehicleByDriver = {};
            for (const s of [...(activeShifts || []), ...(recentShifts || [])]) {
                if (!s || !s.driverId || !s.vehicleId) continue;
                if (!shiftVehicleByDriver[s.driverId] && vehicleById[s.vehicleId]) {
                    shiftVehicleByDriver[s.driverId] = vehicleById[s.vehicleId];
                }
            }

            const dedup = new Map();
            for (const u of (users || [])) {
                if (!u || !u.name) continue;
                const isEligible = (typeof Auth !== 'undefined' && typeof Auth.isUserDriverEligible === 'function')
                    ? Auth.isUserDriverEligible(u)
                    : (u.role === 'driver' || u.esChofer === true);
                if (!isEligible) continue;
                const norm = u.name.trim().toLowerCase();
                const assignedVeh = shiftVehicleByDriver[u.id] || (u.globalId && shiftVehicleByDriver[u.globalId]) || null;
                if (!dedup.has(norm) || (u.globalId && !dedup.get(norm).globalId)) {
                    dedup.set(norm, {
                        id: u.globalId || u.id,
                        name: u.name.trim(),
                        dni: u.dni || u.licenseNumber || u.nro_licencia || '',
                        plate: assignedVeh ? (assignedVeh.plate || '') : ''
                    });
                }
            }
            _fleetDrivers = Array.from(dedup.values()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
        } catch (e) {
            console.warn('[ALCOHOLEMIA] No se pudieron cargar opciones de flota:', e.message);
        }
    }

    function onDriverPresetChange() {
        const sel = document.getElementById('alcDriverPreset');
        if (!sel || sel.value === '') return;
        const drv = _fleetDrivers[parseInt(sel.value, 10)];
        if (!drv) return;
        const nameEl = document.getElementById('alcDriverName');
        const dniEl = document.getElementById('alcDriverDni');
        const plateEl = document.getElementById('alcVehiclePlate');
        if (nameEl) nameEl.value = drv.name || '';
        if (dniEl && drv.dni) dniEl.value = drv.dni;
        if (plateEl && drv.plate) plateEl.value = drv.plate.toUpperCase();
    }

    function onVehiclePresetChange() {
        const sel = document.getElementById('alcVehiclePreset');
        if (!sel || !sel.value) return;
        const plateEl = document.getElementById('alcVehiclePlate');
        if (plateEl) plateEl.value = sel.value.toUpperCase();
    }

    // ============ RENDER PRINCIPAL ============

    async function render() {
        if (!_hasAdminAccess()) {
            if (typeof Components !== 'undefined') {
                Components.showToast('Acceso exclusivo para Administrador.', 'danger');
            }
            if (typeof Router !== 'undefined' && typeof Router.navigate === 'function') {
                setTimeout(() => Router.navigate(Router.getDefaultRoute()), 50);
            }
            return `
                <div class="card" style="padding:var(--space-8); text-align:center; max-width:520px; margin:40px auto; border:1px solid rgba(239,68,68,0.4);">
                    <div style="font-size:3rem; margin-bottom:12px;">🔒</div>
                    <h3 style="color:#f87171;">Acceso Restringido</h3>
                    <p style="color:var(--text-secondary); margin-top:8px;">El módulo <strong>Control Preventivo de Alcoholemia</strong> es estrictamente privado y exclusivo para el rol Administrador.</p>
                </div>
            `;
        }

        // Reiniciar estado de formulario limpio al abrir
        _strokes = [];
        _currentStroke = null;
        _isDrawing = false;
        _signatureConfirmed = false;
        _signatureDataUrl = null;
        _signatureMeta = null;
        _devicePhotoDataUrl = null;
        _timerUsed = false;
        _timerAlarmFired = false;

        await _loadFleetOptions();
        const presets = _getEquipmentPresets();
        const defaultHolder = (typeof Auth !== 'undefined' && Auth.getUserName && Auth.getUserName() !== 'Usuario Desconocido')
            ? Auth.getUserName()
            : 'JOSE ALBERTO CASTRO';

        setTimeout(() => {
            _initSignaturePad();
            _syncTimerUI();
            loadHistory();
        }, 80);

        return `
            <div class="alc-module" style="max-width:860px; margin:0 auto; padding-bottom:40px; animation: fadeIn 0.3s ease-out;">
                <!-- Header Privado -->
                <div class="card" style="padding:var(--space-5); margin-bottom:var(--space-5); border-left:4px solid #10b981; background:linear-gradient(135deg, rgba(16,185,129,0.12), rgba(15,23,42,0.85));">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap;">
                        <div>
                            <div style="display:inline-flex; align-items:center; gap:6px; font-size:0.72rem; font-weight:800; color:#34d399; background:rgba(16,185,129,0.16); border:1px solid rgba(16,185,129,0.4); padding:3px 10px; border-radius:999px; margin-bottom:8px;">
                                🔒 USO EXCLUSIVO ADMINISTRADOR — PRIVADO
                            </div>
                            <h2 style="font-size:1.35rem; font-weight:800; margin:0; color:var(--text-primary);">
                                🧪 Control Preventivo de Alcoholemia
                            </h2>
                            <p style="font-size:0.84rem; color:var(--text-secondary); margin:6px 0 0 0; line-height:1.45;">
                                Registro voluntario preventivo con firma electrónica, respaldo GPS/horario y comprobante PDF privado para el titular de la flota.
                            </p>
                        </div>
                    </div>
                </div>

                <!-- 1. FORMULARIO DE REGISTRO Y CONSENTIMIENTO -->
                <div class="card" style="padding:var(--space-5); margin-bottom:var(--space-5);">
                    <h3 style="font-size:1.05rem; font-weight:800; margin:0 0 var(--space-4) 0; display:flex; align-items:center; gap:8px;">
                        <span>📋</span> 1. Datos de Registro y Consentimiento
                    </h3>

                    <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:var(--space-3); margin-bottom:var(--space-4);">
                        <div class="form-group" style="margin-bottom:0;">
                            <label class="form-label">Autocompletar Chofer (Opcional)</label>
                            <select id="alcDriverPreset" class="form-input" onchange="AlcoholemiaModule.onDriverPresetChange()">
                                <option value="">-- Carga manual o elegir chofer --</option>
                                ${_fleetDrivers.map((d, i) => `<option value="${i}">${_esc(d.name)}${d.plate ? ' (' + _esc(d.plate) + ')' : ''}</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-group" style="margin-bottom:0;">
                            <label class="form-label">Autocompletar Patente (Flota)</label>
                            <select id="alcVehiclePreset" class="form-input" onchange="AlcoholemiaModule.onVehiclePresetChange()">
                                <option value="">-- Elegir vehículo o escribir --</option>
                                ${_fleetVehicles.map(v => `<option value="${_esc(v.plate || '')}">${_esc(v.plate || 'S/P')} — ${_esc(v.name || '')}</option>`).join('')}
                            </select>
                        </div>
                    </div>

                    <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:var(--space-3); margin-bottom:var(--space-4);">
                        <div class="form-group" style="margin-bottom:0;">
                            <label class="form-label">Nombre completo del chofer *</label>
                            <input type="text" id="alcDriverName" class="form-input" placeholder="Ej: Juan Carlos Pérez" autocomplete="off">
                        </div>
                        <div class="form-group" style="margin-bottom:0;">
                            <label class="form-label">DNI *</label>
                            <input type="text" id="alcDriverDni" class="form-input" placeholder="Ej: 32456789" inputmode="numeric" autocomplete="off">
                        </div>
                        <div class="form-group" style="margin-bottom:0;">
                            <label class="form-label">Titular de la flota solicitante *</label>
                            <input type="text" id="alcFleetHolder" class="form-input" value="${_esc(defaultHolder)}" placeholder="Nombre del titular solicitante">
                        </div>
                        <div class="form-group" style="margin-bottom:0;">
                            <label class="form-label">Patente del vehículo *</label>
                            <input type="text" id="alcVehiclePlate" class="form-input" placeholder="Ej: AB301IT" style="text-transform:uppercase; font-weight:700;" autocomplete="off">
                        </div>
                    </div>

                    <!-- Equipo utilizado -->
                    <div style="padding:var(--space-4); border-radius:var(--radius-md); background:var(--bg-tertiary); border:1px solid var(--border-color); margin-bottom:var(--space-4);">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:var(--space-3);">
                            <strong style="font-size:0.88rem;">🔬 Equipo Alcoholímetro Utilizado *</strong>
                            <button type="button" class="btn btn-sm" style="background:rgba(56,189,248,0.14); color:#38bdf8; border:1px solid rgba(56,189,248,0.35); font-size:0.75rem;" onclick="AlcoholemiaModule.saveEquipmentPreset()">💾 Guardar equipo en lista</button>
                        </div>
                        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:var(--space-3);">
                            <div class="form-group" style="margin-bottom:0;">
                                <label class="form-label" style="font-size:0.78rem;">Equipos guardados</label>
                                <select id="alcEquipPresetSelect" class="form-input" onchange="AlcoholemiaModule.onEquipmentPresetChange()">
                                    <option value="">-- Seleccionar equipo / Otro --</option>
                                    ${presets.map((p, idx) => `<option value="${idx}" ${idx === 0 ? 'selected' : ''}>${_esc(p.model)}${p.calibrationDate ? ' (Cal. ' + _esc(p.calibrationDate) + ')' : ''}</option>`).join('')}
                                </select>
                            </div>
                            <div class="form-group" style="margin-bottom:0;">
                                <label class="form-label" style="font-size:0.78rem;">Modelo / Serie del equipo *</label>
                                <input type="text" id="alcEquipModel" class="form-input" value="${_esc(presets[0]?.model || '')}" placeholder="Ej: Dräger Alcotest 3820">
                            </div>
                            <div class="form-group" style="margin-bottom:0;">
                                <label class="form-label" style="font-size:0.78rem;">Fecha última calibración *</label>
                                <input type="date" id="alcEquipCalibration" class="form-input" value="${_esc(presets[0]?.calibrationDate || '')}">
                            </div>
                        </div>
                    </div>

                    <!-- Texto Consentimiento Informado -->
                    <div style="padding:var(--space-4); border-radius:var(--radius-md); background:rgba(245,158,11,0.08); border:1.5px solid rgba(245,158,11,0.4); margin-bottom:var(--space-3);">
                        <div style="font-size:0.82rem; font-weight:800; color:#fbbf24; margin-bottom:6px; letter-spacing:0.3px;">
                            ⚖️ CONSENTIMIENTO INFORMADO Y ALCANCE PREVENTIVO
                        </div>
                        <p style="font-size:0.8rem; color:var(--text-primary); line-height:1.55; margin:0; text-align:justify;">
                            ${_esc(CONSENT_TEXT)}
                        </p>
                    </div>

                    <label for="alcConsentCheck" style="display:flex; align-items:flex-start; gap:10px; padding:12px 14px; border-radius:var(--radius-md); background:var(--bg-tertiary); border:1.5px solid rgba(16,185,129,0.4); cursor:pointer; user-select:none;">
                        <input type="checkbox" id="alcConsentCheck" style="width:20px; height:20px; margin-top:1px; accent-color:#10b981; flex-shrink:0;">
                        <span style="font-size:0.9rem; font-weight:700; color:var(--text-primary); line-height:1.35;">
                            ${_esc(CONSENT_CHECK_LABEL)} *
                        </span>
                    </label>
                </div>

                <!-- 2. PAD DE FIRMA ELECTRÓNICA -->
                <div class="card" style="padding:var(--space-5); margin-bottom:var(--space-5);">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:var(--space-3);">
                        <h3 style="font-size:1.05rem; font-weight:800; margin:0; display:flex; align-items:center; gap:8px;">
                            <span>✍️</span> 2. Firma Electrónica del Chofer
                        </h3>
                        <span id="alcSigStatusPill" style="font-size:0.76rem; font-weight:700; color:#94a3b8; background:var(--bg-tertiary); padding:4px 10px; border-radius:999px; border:1px solid var(--border-color);">
                            Pendiente de firma
                        </span>
                    </div>

                    <p style="font-size:0.8rem; color:var(--text-secondary); margin:0 0 10px 0;">
                        El chofer debe firmar dentro del recuadro blanco con el dedo (Android/táctil) o mouse (Web), y luego presionar <strong>"Confirmar firma"</strong>.
                    </p>

                    <div id="alcSignatureWrap" style="position:relative; width:100%; height:200px; background:#ffffff; border:2px dashed #64748b; border-radius:var(--radius-md); overflow:hidden; touch-action:none;">
                        <canvas id="alcSignatureCanvas" style="display:block; width:100%; height:100%; touch-action:none; cursor:crosshair; user-select:none; -webkit-user-select:none;"></canvas>
                        <div style="position:absolute; bottom:24px; left:8%; right:8%; border-bottom:1px solid #cbd5e1; pointer-events:none;"></div>
                        <div style="position:absolute; bottom:6px; left:50%; transform:translateX(-50%); font-size:11px; color:#64748b; font-weight:600; pointer-events:none; white-space:nowrap;">
                            Firma aclaratoria voluntaria sobre la línea
                        </div>
                    </div>

                    <div style="display:flex; gap:10px; margin-top:12px; flex-wrap:wrap;">
                        <button type="button" class="btn btn-ghost" onclick="AlcoholemiaModule.clearSignature()" style="flex:1; min-width:140px; border:1px solid var(--border-color);">
                            🧹 Limpiar firma
                        </button>
                        <button type="button" id="alcConfirmSigBtn" class="btn btn-primary" onclick="AlcoholemiaModule.confirmSignature()" style="flex:1.4; min-width:170px; background:linear-gradient(135deg,#059669,#10b981); border:none; font-weight:800;">
                            ✅ Confirmar firma
                        </button>
                    </div>

                    <div id="alcSignatureMetaBox" style="display:none; margin-top:12px; padding:12px 14px; border-radius:var(--radius-md); background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.45); font-size:0.82rem; line-height:1.5;">
                    </div>
                </div>

                <!-- 3. CARGA DE RESULTADO Y REGLA DE 15 MINUTOS -->
                <div class="card" style="padding:var(--space-5); margin-bottom:var(--space-5);">
                    <h3 style="font-size:1.05rem; font-weight:800; margin:0 0 var(--space-4) 0; display:flex; align-items:center; gap:8px;">
                        <span>📊</span> 3. Resultado, Regla de 15 Minutos y Foto
                    </h3>

                    <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:var(--space-3); margin-bottom:var(--space-3);">
                        <div class="form-group" style="margin-bottom:0;">
                            <label class="form-label">1ra Medición (g/L) *</label>
                            <input type="number" id="alcResult1" class="form-input" step="0.01" min="0" max="5" placeholder="0.00" style="font-size:1.25rem; font-weight:800;" oninput="AlcoholemiaModule.onMeasurementInput()">
                        </div>
                        <div class="form-group" style="margin-bottom:0;">
                            <label class="form-label">2da Medición Confirmación (g/L — Opcional)</label>
                            <input type="number" id="alcResult2" class="form-input" step="0.01" min="0" max="5" placeholder="Opcional tras 15 min" style="font-size:1.1rem; font-weight:700;" oninput="AlcoholemiaModule.onMeasurementInput()">
                        </div>
                    </div>

                    <div id="alcResultStatusBanner" style="display:none; padding:10px 14px; border-radius:var(--radius-md); font-size:0.86rem; font-weight:700; margin-bottom:var(--space-4);"></div>

                    <!-- Temporizador Regla de 15 Minutos -->
                    <div style="padding:var(--space-4); border-radius:var(--radius-md); background:var(--bg-tertiary); border:1px solid var(--border-color); margin-bottom:var(--space-4);">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
                            <div>
                                <div style="font-weight:800; font-size:0.9rem;">⏱️ Regla de 15 Minutos (Contraprueba Preventiva)</div>
                                <div style="font-size:0.78rem; color:var(--text-secondary); margin-top:2px;">
                                    Si la 1ra lectura da &gt; 0.00 g/L (o por control de margen), iniciá la espera de 15 minutos antes de la 2da medición.
                                </div>
                            </div>
                            <div id="alcTimerDisplay" style="font-family:monospace; font-size:1.6rem; font-weight:900; color:#38bdf8; min-width:84px; text-align:center;">
                                15:00
                            </div>
                        </div>
                        <div style="display:flex; gap:10px; margin-top:10px; flex-wrap:wrap;">
                            <button type="button" id="alcTimerStartBtn" class="btn btn-sm btn-primary" onclick="AlcoholemiaModule.start15MinTimer()">
                                ▶️ Iniciar Temporizador 15 min
                            </button>
                            <button type="button" class="btn btn-sm btn-ghost" style="border:1px solid var(--border-color);" onclick="AlcoholemiaModule.reset15MinTimer()">
                                ↺ Reiniciar
                            </button>
                        </div>
                    </div>

                    <!-- Foto opcional de la pantalla del alcoholímetro -->
                    <div style="padding:var(--space-4); border-radius:var(--radius-md); background:var(--bg-tertiary); border:1px solid var(--border-color); margin-bottom:var(--space-4);">
                        <div style="font-weight:800; font-size:0.88rem; margin-bottom:8px;">📷 Foto de pantalla del alcoholímetro (Opcional)</div>
                        <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
                            <label class="btn btn-sm btn-primary" style="cursor:pointer; margin:0;">
                                📸 Tomar Foto
                                <input type="file" id="alcPhotoCameraInput" accept="image/*" capture="environment" style="display:none;" onchange="AlcoholemiaModule.handlePhotoUpload(this)">
                            </label>
                            <label class="btn btn-sm btn-ghost" style="cursor:pointer; margin:0; border:1px solid var(--border-color);">
                                🖼️ Elegir de Galería
                                <input type="file" id="alcPhotoGalleryInput" accept="image/*" style="display:none;" onchange="AlcoholemiaModule.handlePhotoUpload(this)">
                            </label>
                            <button type="button" id="alcRemovePhotoBtn" class="btn btn-sm btn-ghost" style="display:none; color:#f87171; border:1px solid rgba(239,68,68,0.4);" onclick="AlcoholemiaModule.removePhoto()">
                                ✕ Quitar foto
                            </button>
                        </div>
                        <div id="alcPhotoPreviewWrap" style="display:none; margin-top:12px;">
                            <img id="alcPhotoPreviewImg" src="" alt="Pantalla alcoholímetro" style="max-width:260px; max-height:190px; border-radius:8px; border:1px solid var(--border-color); display:block;">
                        </div>
                    </div>

                    <div class="form-group" style="margin-bottom:0;">
                        <label class="form-label">Observaciones privadas del administrador (Opcional)</label>
                        <textarea id="alcNotes" class="form-input" rows="2" placeholder="Ej: Control realizado previo al inicio de turno en base. Sin novedades."></textarea>
                    </div>
                </div>

                <!-- 4. ACCIONES DE GUARDADO Y COMPROBANTE PDF -->
                <div class="card" style="padding:var(--space-5); margin-bottom:var(--space-5); border:1px solid rgba(16,185,129,0.35);">
                    <div style="display:flex; gap:12px; flex-wrap:wrap;">
                        <button type="button" id="alcSaveBtn" class="btn btn-primary" onclick="AlcoholemiaModule.saveRecord()" style="flex:1.3; min-width:210px; padding:14px; font-size:1rem; font-weight:800; background:linear-gradient(135deg,#059669,#10b981); border:none;">
                            💾 Guardar Registro Privado
                        </button>
                        <button type="button" id="alcQuickPdfBtn" class="btn" onclick="AlcoholemiaModule.downloadOrShareCurrentPdf()" style="flex:1; min-width:210px; padding:14px; font-size:0.95rem; font-weight:800; background:rgba(56,189,248,0.16); color:#38bdf8; border:1.5px solid rgba(56,189,248,0.45);">
                            📄 Descargar / Compartir Comprobante PDF
                        </button>
                    </div>
                    <div id="alcSavedActionCard" style="display:none; margin-top:14px; padding:14px; border-radius:var(--radius-md); background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.45);"></div>
                </div>

                <!-- 5. HISTORIAL PRIVADO SOLO ADMINISTRADOR -->
                <div class="card" style="padding:var(--space-5);">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:var(--space-3);">
                        <h3 style="font-size:1.05rem; font-weight:800; margin:0; display:flex; align-items:center; gap:8px;">
                            <span>🔐</span> Historial Privado de Controles (Solo Administrador)
                        </h3>
                        <button type="button" class="btn btn-sm btn-ghost" style="border:1px solid var(--border-color);" onclick="AlcoholemiaModule.loadHistory()">
                            🔄 Actualizar
                        </button>
                    </div>
                    <div id="alcHistoryList">
                        <p style="color:var(--text-secondary); font-size:0.85rem;">Cargando registros privados...</p>
                    </div>
                </div>
            </div>
        `;
    }

    // ============ PAD DE FIRMA ELECTRÓNICA (TÁCTIL ANDROID + MOUSE WEB) ============

    function _initSignaturePad() {
        _canvas = document.getElementById('alcSignatureCanvas');
        if (!_canvas) return;
        const wrap = document.getElementById('alcSignatureWrap');
        const rect = (wrap || _canvas).getBoundingClientRect();
        const cssW = Math.max(280, Math.round(rect.width || 560));
        const cssH = Math.max(160, Math.round(rect.height || 200));
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

        _canvas.width = Math.round(cssW * dpr);
        _canvas.height = Math.round(cssH * dpr);
        _ctx = _canvas.getContext('2d');
        _ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        _ctx.lineCap = 'round';
        _ctx.lineJoin = 'round';
        _ctx.lineWidth = 2.6;
        _ctx.strokeStyle = '#0f172a';
        _redrawCanvasStrokes(cssW, cssH);

        const getNormPoint = (clientX, clientY) => {
            const b = _canvas.getBoundingClientRect();
            const x = Math.max(0, Math.min(b.width, clientX - b.left));
            const y = Math.max(0, Math.min(b.height, clientY - b.top));
            return [x / (b.width || 1), y / (b.height || 1), x, y];
        };

        const begin = (clientX, clientY) => {
            if (_signatureConfirmed) return;
            _isDrawing = true;
            const [nx, ny, x, y] = getNormPoint(clientX, clientY);
            _currentStroke = [[Number(nx.toFixed(4)), Number(ny.toFixed(4))]];
            _ctx.beginPath();
            _ctx.moveTo(x, y);
        };

        const move = (clientX, clientY) => {
            if (!_isDrawing || _signatureConfirmed || !_currentStroke) return;
            const [nx, ny, x, y] = getNormPoint(clientX, clientY);
            _currentStroke.push([Number(nx.toFixed(4)), Number(ny.toFixed(4))]);
            _ctx.lineTo(x, y);
            _ctx.stroke();
        };

        const end = () => {
            if (!_isDrawing) return;
            _isDrawing = false;
            if (_currentStroke && _currentStroke.length > 0) {
                if (_currentStroke.length === 1) {
                    const p = _currentStroke[0];
                    _currentStroke.push([Math.min(1, p[0] + 0.002), Math.min(1, p[1] + 0.002)]);
                }
                _strokes.push(_currentStroke);
            }
            _currentStroke = null;
            _updateSigStatusBadge();
        };

        // Prevenir scroll del WebView Android al deslizar dentro del lienzo
        _canvas.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
        _canvas.addEventListener('touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });

        if (typeof window !== 'undefined' && window.PointerEvent) {
            _canvas.addEventListener('pointerdown', (e) => {
                if (e.cancelable) e.preventDefault();
                try { _canvas.setPointerCapture(e.pointerId); } catch (_) {}
                begin(e.clientX, e.clientY);
            });
            _canvas.addEventListener('pointermove', (e) => {
                if (!_isDrawing) return;
                if (e.cancelable) e.preventDefault();
                move(e.clientX, e.clientY);
            });
            _canvas.addEventListener('pointerup', (e) => {
                if (e.cancelable) e.preventDefault();
                end();
            });
            _canvas.addEventListener('pointercancel', end);
        } else {
            _canvas.addEventListener('mousedown', (e) => begin(e.clientX, e.clientY));
            window.addEventListener('mousemove', (e) => move(e.clientX, e.clientY));
            window.addEventListener('mouseup', end);
            _canvas.addEventListener('touchstart', (e) => {
                const t = e.touches && e.touches[0];
                if (t) begin(t.clientX, t.clientY);
            }, { passive: false });
            _canvas.addEventListener('touchmove', (e) => {
                const t = e.touches && e.touches[0];
                if (t) move(t.clientX, t.clientY);
            }, { passive: false });
            _canvas.addEventListener('touchend', end);
        }
    }

    function _redrawCanvasStrokes(cssW, cssH) {
        if (!_ctx || !_canvas) return;
        const w = cssW || _canvas.getBoundingClientRect().width || 560;
        const h = cssH || _canvas.getBoundingClientRect().height || 200;
        _ctx.fillStyle = '#ffffff';
        _ctx.fillRect(0, 0, w, h);
        _ctx.strokeStyle = '#0f172a';
        _ctx.lineWidth = 2.6;
        for (const stroke of _strokes) {
            if (!stroke || stroke.length < 1) continue;
            _ctx.beginPath();
            _ctx.moveTo(stroke[0][0] * w, stroke[0][1] * h);
            for (let i = 1; i < stroke.length; i++) {
                _ctx.lineTo(stroke[i][0] * w, stroke[i][1] * h);
            }
            _ctx.stroke();
        }
    }

    function _updateSigStatusBadge() {
        const pill = document.getElementById('alcSigStatusPill');
        if (!pill) return;
        const totalPts = _strokes.reduce((acc, s) => acc + s.length, 0);
        if (_signatureConfirmed && _signatureMeta) {
            pill.textContent = `✅ Confirmada (${_signatureMeta.id})`;
            pill.style.color = '#34d399';
            pill.style.background = 'rgba(16,185,129,0.18)';
            pill.style.borderColor = 'rgba(16,185,129,0.5)';
        } else if (totalPts > 0) {
            pill.textContent = '✏️ Trazo detectado (Tocá Confirmar)';
            pill.style.color = '#fbbf24';
            pill.style.background = 'rgba(245,158,11,0.16)';
            pill.style.borderColor = 'rgba(245,158,11,0.45)';
        } else {
            pill.textContent = 'Pendiente de firma';
            pill.style.color = '#94a3b8';
            pill.style.background = 'var(--bg-tertiary)';
            pill.style.borderColor = 'var(--border-color)';
        }
    }

    function clearSignature() {
        if (!_hasAdminAccess()) return;
        _strokes = [];
        _currentStroke = null;
        _isDrawing = false;
        _signatureConfirmed = false;
        _signatureDataUrl = null;
        _signatureMeta = null;

        if (_canvas) {
            const rect = _canvas.getBoundingClientRect();
            _redrawCanvasStrokes(rect.width, rect.height);
        }
        const wrap = document.getElementById('alcSignatureWrap');
        if (wrap) wrap.style.borderColor = '#64748b';
        const btn = document.getElementById('alcConfirmSigBtn');
        if (btn) {
            btn.disabled = false;
            btn.textContent = '✅ Confirmar firma';
        }
        const metaBox = document.getElementById('alcSignatureMetaBox');
        if (metaBox) metaBox.style.display = 'none';
        _updateSigStatusBadge();
    }

    function _generateRecordId(nowMs) {
        const d = new Date(nowMs || Date.now());
        const ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
        const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
        return `ALC-${ymd}-${rand}`;
    }

    function _captureCurrentGps() {
        return new Promise((resolve) => {
            try {
                const cached = typeof window !== 'undefined' ? window._cachedGpsPosition : null;
                if (cached && cached.lat && cached.lng && cached.ts && (Date.now() - cached.ts < 60000)) {
                    resolve({
                        lat: Number(Number(cached.lat).toFixed(6)),
                        lng: Number(Number(cached.lng).toFixed(6)),
                        accuracy: cached.accuracy ? Math.round(cached.accuracy) : null,
                        status: 'ok'
                    });
                    return;
                }
            } catch (_) {}

            if (typeof navigator === 'undefined' || !navigator.geolocation) {
                resolve({ lat: null, lng: null, accuracy: null, status: 'unsupported' });
                return;
            }
            let settled = false;
            const timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    resolve({ lat: null, lng: null, accuracy: null, status: 'timeout' });
                }
            }, 6500);

            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve({
                        lat: Number(pos.coords.latitude.toFixed(6)),
                        lng: Number(pos.coords.longitude.toFixed(6)),
                        accuracy: pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null,
                        status: 'ok'
                    });
                },
                () => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve({ lat: null, lng: null, accuracy: null, status: 'denied_or_unavailable' });
                },
                { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
            );
        });
    }

    function _renderSignatureMetaBox() {
        const metaBox = document.getElementById('alcSignatureMetaBox');
        if (!metaBox || !_signatureMeta) return;
        const gps = _signatureMeta.gps || {};
        const gpsText = (gps.lat !== null && gps.lat !== undefined && gps.lng !== null && gps.lng !== undefined)
            ? `${gps.lat}, ${gps.lng}${gps.accuracy ? ` (±${gps.accuracy} m)` : ''}`
            : (gps.status === 'pending' ? '📡 Capturando coordenadas GPS...' : 'GPS no disponible en este navegador/dispositivo');
        metaBox.style.display = 'block';
        metaBox.innerHTML = `
            <div style="font-weight:800; color:#34d399; margin-bottom:4px;">🔒 Firma Electrónica Validada y Sellada</div>
            <div><strong>ID Registro:</strong> <code>${_esc(_signatureMeta.id)}</code></div>
            <div><strong>Fecha y hora exacta:</strong> ${_esc(_signatureMeta.signedAtLocal)}</div>
            <div><strong>Coordenadas GPS:</strong> ${_esc(gpsText)}</div>
        `;
    }

    async function confirmSignature() {
        if (!_hasAdminAccess()) return;
        const driverName = (document.getElementById('alcDriverName')?.value || '').trim();
        const driverDni = (document.getElementById('alcDriverDni')?.value || '').trim();
        const consentOk = Boolean(document.getElementById('alcConsentCheck')?.checked);
        const totalPts = _strokes.reduce((acc, s) => acc + s.length, 0);

        if (!driverName || !driverDni) {
            if (typeof Components !== 'undefined') Components.showToast('Completá Nombre y DNI del chofer antes de confirmar firma.', 'warning');
            return;
        }
        if (!consentOk) {
            if (typeof Components !== 'undefined') Components.showToast('El chofer debe marcar la casilla obligatoria de Consentimiento Informado.', 'warning');
            return;
        }
        if (totalPts < 5) {
            if (typeof Components !== 'undefined') Components.showToast('El chofer debe trazar su firma dentro del recuadro antes de confirmar.', 'warning');
            return;
        }

        const nowMs = Date.now();
        const signedDate = new Date(nowMs);
        _signatureConfirmed = true;
        _signatureDataUrl = _canvas ? _canvas.toDataURL('image/png') : null;
        _signatureMeta = {
            id: _generateRecordId(nowMs),
            createdAtMs: nowMs,
            signedAtIso: signedDate.toISOString(),
            signedAtLocal: signedDate.toLocaleString('es-AR', {
                timeZone: 'America/Argentina/Buenos_Aires',
                year: 'numeric', month: '2-digit', day: '2-digit',
                hour: '2-digit', minute: '2-digit', second: '2-digit'
            }) + ' hs',
            gps: { lat: null, lng: null, accuracy: null, status: 'pending' }
        };

        const wrap = document.getElementById('alcSignatureWrap');
        if (wrap) wrap.style.borderColor = '#10b981';
        const btn = document.getElementById('alcConfirmSigBtn');
        if (btn) {
            btn.disabled = true;
            btn.textContent = '🔒 Firma Confirmada';
        }
        _updateSigStatusBadge();
        _renderSignatureMetaBox();

        const gps = await _captureCurrentGps();
        if (_signatureMeta) {
            _signatureMeta.gps = gps;
            _renderSignatureMetaBox();
        }
        if (typeof Components !== 'undefined') Components.showToast('✍️ Firma confirmada con metadatos de respaldo ✅', 'success');
    }

    // ============ REGLA DE 15 MINUTOS Y MEDICIONES ============

    function onMeasurementInput() {
        const r1Raw = document.getElementById('alcResult1')?.value;
        const r2Raw = document.getElementById('alcResult2')?.value;
        const banner = document.getElementById('alcResultStatusBanner');
        if (!banner) return;

        const has1 = r1Raw !== undefined && r1Raw !== null && String(r1Raw).trim() !== '';
        const has2 = r2Raw !== undefined && r2Raw !== null && String(r2Raw).trim() !== '';
        if (!has1 && !has2) {
            banner.style.display = 'none';
            return;
        }
        const activeVal = has2 ? parseFloat(r2Raw) : parseFloat(r1Raw);
        if (isNaN(activeVal)) {
            banner.style.display = 'none';
            return;
        }
        banner.style.display = 'block';
        if (activeVal <= 0) {
            banner.style.background = 'rgba(16,185,129,0.15)';
            banner.style.border = '1px solid rgba(16,185,129,0.45)';
            banner.style.color = '#34d399';
            banner.textContent = `🟢 ${activeVal.toFixed(2)} g/L — NEGATIVO / CERO PREVENTIVO`;
        } else {
            banner.style.background = 'rgba(239,68,68,0.16)';
            banner.style.border = '1px solid rgba(239,68,68,0.55)';
            banner.style.color = '#fca5a5';
            banner.textContent = has2
                ? `🚨 ${activeVal.toFixed(2)} g/L — POSITIVO CONFIRMADO (Notificar en privado al titular de la flota)`
                : `⚠️ ${activeVal.toFixed(2)} g/L — LECTURA > 0.00 g/L (Se recomienda esperar 15 min y realizar 2da medición)`;
        }
    }

    function _playTimerBeep() {
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            const ctx = new Ctx();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = 880;
            gain.gain.value = 0.25;
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            setTimeout(() => {
                try { osc.stop(); ctx.close(); } catch (_) {}
            }, 600);
        } catch (_) {}
    }

    function _syncTimerUI() {
        const display = document.getElementById('alcTimerDisplay');
        const btn = document.getElementById('alcTimerStartBtn');
        if (!display) return;

        const targetRaw = localStorage.getItem(TIMER_TARGET_KEY);
        const targetMs = targetRaw ? parseInt(targetRaw, 10) : 0;
        if (!targetMs) {
            display.textContent = '15:00';
            display.style.color = '#38bdf8';
            if (btn) btn.textContent = '▶️ Iniciar Temporizador 15 min';
            return;
        }

        _timerUsed = true;
        const remainingMs = Math.max(0, targetMs - Date.now());
        const totalSecs = Math.ceil(remainingMs / 1000);
        const mins = Math.floor(totalSecs / 60);
        const secs = totalSecs % 60;
        display.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

        if (remainingMs <= 0) {
            display.textContent = '00:00';
            display.style.color = '#10b981';
            if (btn) btn.textContent = '✅ 15 min cumplidos';
            if (!_timerAlarmFired) {
                _timerAlarmFired = true;
                _playTimerBeep();
                if (typeof Components !== 'undefined') {
                    Components.showToast('⏱️ ¡Se cumplieron los 15 minutos! Podés cargar la 2da medición.', 'success');
                }
            }
            if (_timerInterval) {
                clearInterval(_timerInterval);
                _timerInterval = null;
            }
        } else {
            display.style.color = '#fbbf24';
            if (btn) btn.textContent = '⏳ Contando 15 min...';
            if (!_timerInterval) {
                _timerInterval = setInterval(_syncTimerUI, 1000);
            }
        }
    }

    function start15MinTimer() {
        if (!_hasAdminAccess()) return;
        const targetMs = Date.now() + (15 * 60 * 1000);
        localStorage.setItem(TIMER_TARGET_KEY, String(targetMs));
        _timerUsed = true;
        _timerAlarmFired = false;
        if (_timerInterval) clearInterval(_timerInterval);
        _timerInterval = setInterval(_syncTimerUI, 1000);
        _syncTimerUI();
        if (typeof Components !== 'undefined') Components.showToast('⏱️ Temporizador de 15 minutos iniciado.', 'info');
    }

    function reset15MinTimer() {
        if (_timerInterval) {
            clearInterval(_timerInterval);
            _timerInterval = null;
        }
        _timerAlarmFired = false;
        localStorage.removeItem(TIMER_TARGET_KEY);
        _syncTimerUI();
    }

    // ============ FOTO DEL ALCOHOLÍMETRO ============

    function _compressPhotoFileToJpeg(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('Formato de imagen inválido'));
                img.onload = () => {
                    const maxDim = 760;
                    let w = img.width || 640;
                    let h = img.height || 480;
                    if (w > maxDim || h > maxDim) {
                        if (w >= h) {
                            h = Math.round(h * (maxDim / w));
                            w = maxDim;
                        } else {
                            w = Math.round(w * (maxDim / h));
                            h = maxDim;
                        }
                    }
                    const c = document.createElement('canvas');
                    c.width = w;
                    c.height = h;
                    const cx = c.getContext('2d');
                    cx.fillStyle = '#ffffff';
                    cx.fillRect(0, 0, w, h);
                    cx.drawImage(img, 0, 0, w, h);
                    resolve(c.toDataURL('image/jpeg', 0.72));
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        });
    }

    async function handlePhotoUpload(inputEl) {
        if (!_hasAdminAccess()) return;
        const file = inputEl && inputEl.files && inputEl.files[0];
        if (!file) return;
        try {
            const jpegDataUrl = await _compressPhotoFileToJpeg(file);
            _devicePhotoDataUrl = jpegDataUrl;
            const wrap = document.getElementById('alcPhotoPreviewWrap');
            const img = document.getElementById('alcPhotoPreviewImg');
            const rmBtn = document.getElementById('alcRemovePhotoBtn');
            if (img) img.src = jpegDataUrl;
            if (wrap) wrap.style.display = 'block';
            if (rmBtn) rmBtn.style.display = 'inline-flex';
            if (typeof Components !== 'undefined') Components.showToast('📷 Foto de alcoholímetro adjuntada ✅', 'success');
        } catch (e) {
            if (typeof Components !== 'undefined') Components.showToast('❌ Error procesando foto: ' + e.message, 'danger');
        }
    }

    function removePhoto() {
        _devicePhotoDataUrl = null;
        const wrap = document.getElementById('alcPhotoPreviewWrap');
        const img = document.getElementById('alcPhotoPreviewImg');
        const rmBtn = document.getElementById('alcRemovePhotoBtn');
        const cIn = document.getElementById('alcPhotoCameraInput');
        const gIn = document.getElementById('alcPhotoGalleryInput');
        if (img) img.src = '';
        if (wrap) wrap.style.display = 'none';
        if (rmBtn) rmBtn.style.display = 'none';
        if (cIn) cIn.value = '';
        if (gIn) gIn.value = '';
    }

    // ============ RECOLECCIÓN, VALIDACIÓN Y GUARDADO PRIVADO ============

    function _collectAndValidateFormRecord() {
        if (!_hasAdminAccess()) throw new Error('Acceso exclusivo para Administrador.');

        const driverName = (document.getElementById('alcDriverName')?.value || '').trim();
        const driverDni = (document.getElementById('alcDriverDni')?.value || '').trim();
        const fleetHolder = (document.getElementById('alcFleetHolder')?.value || '').trim();
        const vehiclePlate = (document.getElementById('alcVehiclePlate')?.value || '').trim().toUpperCase();
        const equipmentModel = (document.getElementById('alcEquipModel')?.value || '').trim();
        const equipmentCalibrationDate = (document.getElementById('alcEquipCalibration')?.value || '').trim();
        const consentAccepted = Boolean(document.getElementById('alcConsentCheck')?.checked);
        const r1Str = (document.getElementById('alcResult1')?.value || '').trim();
        const r2Str = (document.getElementById('alcResult2')?.value || '').trim();
        const notes = (document.getElementById('alcNotes')?.value || '').trim();

        if (!driverName) throw new Error('Ingresá el nombre completo del chofer.');
        if (!driverDni) throw new Error('Ingresá el DNI del chofer.');
        if (!fleetHolder) throw new Error('Ingresá el titular de la flota solicitante.');
        if (!vehiclePlate) throw new Error('Ingresá la patente del vehículo.');
        if (!equipmentModel) throw new Error('Indicá el equipo/modelo de alcoholímetro utilizado.');
        if (!equipmentCalibrationDate) throw new Error('Indicá la fecha de última calibración del equipo.');
        if (!consentAccepted) throw new Error('Debe marcarse la casilla de Consentimiento Informado voluntario.');
        if (!_signatureConfirmed || !_signatureMeta) throw new Error('Primero tocá "Confirmar firma" en el pad de firma electrónica.');
        if (r1Str === '' || isNaN(parseFloat(r1Str))) throw new Error('Cargá el resultado de la 1ra medición en g/L (ej: 0.00).');

        const r1 = Number(parseFloat(r1Str).toFixed(2));
        const r2 = (r2Str !== '' && !isNaN(parseFloat(r2Str))) ? Number(parseFloat(r2Str).toFixed(2)) : null;
        const finalResult = r2 !== null ? r2 : r1;

        return {
            id: _signatureMeta.id,
            fleetId: _resolveFleetId(),
            adminUserId: Auth.getUserId(),
            adminName: Auth.getUserName() || 'Administrador',
            driverName,
            driverDni,
            fleetHolder,
            vehiclePlate,
            equipmentModel,
            equipmentCalibrationDate,
            consentAccepted: true,
            consentText: CONSENT_TEXT,
            signatureConfirmed: true,
            signatureDataUrl: _signatureDataUrl,
            signatureStrokes: _strokes,
            signedAtIso: _signatureMeta.signedAtIso,
            signedAtLocal: _signatureMeta.signedAtLocal,
            gps: _signatureMeta.gps || { lat: null, lng: null, accuracy: null, status: 'unavailable' },
            result1: r1,
            result2: r2,
            finalResult,
            timer15Used: _timerUsed,
            notes,
            devicePhotoDataUrl: _devicePhotoDataUrl || null,
            createdAtMs: _signatureMeta.createdAtMs || Date.now()
        };
    }

    async function saveRecord() {
        if (!_hasAdminAccess()) return;
        const btn = document.getElementById('alcSaveBtn');
        const origText = btn ? btn.textContent : '💾 Guardar Registro Privado';

        let record;
        try {
            record = _collectAndValidateFormRecord();
        } catch (valErr) {
            if (typeof Components !== 'undefined') Components.showToast('⚠️ ' + valErr.message, 'warning');
            return;
        }

        if (btn) { btn.disabled = true; btn.textContent = '⏳ Guardando...'; }

        try {
            let saved = null;
            try {
                const resp = await fetch(`${_getServerOrigin()}/api/admin/alcoholemia/save`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(record)
                });
                const json = await resp.json();
                if (!resp.ok || !json.ok) {
                    throw new Error(json.error || `HTTP ${resp.status}`);
                }
                saved = json.record || record;
            } catch (apiErr) {
                // Solo fallback directo al nodo privado admin_alcoholemia_records si falló la red
                if (!_hasAdminAccess()) throw apiErr;
                if (typeof firebaseDB !== 'undefined') {
                    await firebaseDB.ref(`admin_alcoholemia_records/${record.fleetId}/${record.id}`).set(record);
                    saved = record;
                } else {
                    throw apiErr;
                }
            }

            _lastSavedRecord = saved;
            _records = [saved, ..._records.filter(r => r.id !== saved.id)];
            _renderSavedActionCard(saved);
            _renderHistoryList();
            if (typeof Components !== 'undefined') Components.showToast(`✅ Control privado guardado (${saved.id})`, 'success');
        } catch (e) {
            if (typeof Components !== 'undefined') Components.showToast('❌ Error guardando registro: ' + e.message, 'danger');
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = origText; }
        }
    }

    function _renderSavedActionCard(rec) {
        const box = document.getElementById('alcSavedActionCard');
        if (!box || !rec) return;
        box.style.display = 'block';
        box.innerHTML = `
            <div style="font-weight:800; color:#34d399; margin-bottom:6px;">
                ✅ Constancia Privada Guardada: ${_esc(rec.id)} (${Number(rec.finalResult).toFixed(2)} g/L)
            </div>
            <div style="font-size:0.82rem; color:var(--text-secondary); margin-bottom:10px;">
                Chofer: <strong>${_esc(rec.driverName)}</strong> (DNI ${_esc(rec.driverDni)}) · Patente <strong>${_esc(rec.vehiclePlate)}</strong> · Titular: <strong>${_esc(rec.fleetHolder)}</strong>
            </div>
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
                <button type="button" class="btn btn-sm btn-primary" onclick="AlcoholemiaModule.downloadOrShareRecordPdf('${_esc(rec.id)}', 'download')">
                    📥 Descargar Comprobante PDF
                </button>
                <button type="button" class="btn btn-sm" style="background:#25D366; color:#fff; font-weight:700;" onclick="AlcoholemiaModule.downloadOrShareRecordPdf('${_esc(rec.id)}', 'share')">
                    📲 Enviar PDF Privado al Titular
                </button>
            </div>
        `;
    }

    async function loadHistory() {
        if (!_hasAdminAccess()) return;
        const container = document.getElementById('alcHistoryList');
        if (!container) return;

        const fleetId = _resolveFleetId();
        const adminUserId = Auth.getUserId();
        try {
            let records = null;
            try {
                const resp = await fetch(`${_getServerOrigin()}/api/admin/alcoholemia/list?fleetId=${encodeURIComponent(fleetId)}&adminUserId=${encodeURIComponent(adminUserId)}`);
                const json = await resp.json();
                if (resp.ok && json.ok) records = json.records || [];
            } catch (_) {}

            if (!records && typeof firebaseDB !== 'undefined' && _hasAdminAccess()) {
                const snap = await firebaseDB.ref(`admin_alcoholemia_records/${fleetId}`).once('value');
                const val = snap.val() || {};
                records = Object.values(val).filter(Boolean).sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
            }
            _records = records || [];
            _renderHistoryList();
        } catch (e) {
            container.innerHTML = `<p style="color:#f87171; font-size:0.85rem;">Error cargando historial: ${_esc(e.message)}</p>`;
        }
    }

    function _renderHistoryList() {
        const container = document.getElementById('alcHistoryList');
        if (!container) return;
        if (!_records || _records.length === 0) {
            container.innerHTML = `<p style="color:var(--text-secondary); font-size:0.85rem;">No hay controles preventivos registrados todavía.</p>`;
            return;
        }
        container.innerHTML = _records.map(r => {
            const val = Number(r.finalResult ?? r.result1 ?? 0);
            const isPos = val > 0;
            return `
                <div style="padding:12px 14px; border-radius:var(--radius-md); background:var(--bg-tertiary); border:1px solid ${isPos ? 'rgba(239,68,68,0.45)' : 'rgba(16,185,129,0.35)'}; margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
                    <div style="min-width:210px; flex:1;">
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                            <span style="font-weight:800; color:var(--text-primary);">${_esc(r.driverName)}</span>
                            <span style="font-size:0.74rem; padding:2px 8px; border-radius:999px; font-weight:800; background:${isPos ? 'rgba(239,68,68,0.2)' : 'rgba(16,185,129,0.2)'}; color:${isPos ? '#fca5a5' : '#34d399'};">
                                ${val.toFixed(2)} g/L ${isPos ? 'POSITIVO' : 'NEGATIVO'}
                            </span>
                            <code style="font-size:0.72rem; color:#94a3b8;">${_esc(r.id)}</code>
                        </div>
                        <div style="font-size:0.78rem; color:var(--text-secondary); margin-top:4px; line-height:1.4;">
                            DNI ${_esc(r.driverDni)} · Patente <strong>${_esc(r.vehiclePlate)}</strong> · Titular: ${_esc(r.fleetHolder)}<br>
                            ${_esc(r.signedAtLocal || '')}${r.gps && r.gps.lat ? ` · GPS ${r.gps.lat}, ${r.gps.lng}` : ''}
                        </div>
                    </div>
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        <button type="button" class="btn btn-sm btn-primary" onclick="AlcoholemiaModule.downloadOrShareRecordPdf('${_esc(r.id)}', 'download')">📥 PDF</button>
                        <button type="button" class="btn btn-sm" style="background:#25D366; color:#fff; font-weight:700;" onclick="AlcoholemiaModule.downloadOrShareRecordPdf('${_esc(r.id)}', 'share')">📤 Compartir</button>
                        <button type="button" class="btn btn-sm btn-ghost" style="color:#f87171; border:1px solid rgba(239,68,68,0.35);" onclick="AlcoholemiaModule.deleteRecord('${_esc(r.id)}')">🗑️</button>
                    </div>
                </div>
            `;
        }).join('');
    }

    async function deleteRecord(recordId) {
        if (!_hasAdminAccess() || !recordId) return;
        if (typeof confirm === 'function' && !confirm(`¿Eliminar el registro privado ${recordId}? Esta acción no se puede deshacer.`)) {
            return;
        }
        const fleetId = _resolveFleetId();
        const adminUserId = Auth.getUserId();
        try {
            const resp = await fetch(`${_getServerOrigin()}/api/admin/alcoholemia/${encodeURIComponent(fleetId)}/${encodeURIComponent(recordId)}?adminUserId=${encodeURIComponent(adminUserId)}`, {
                method: 'DELETE'
            });
            if (!resp.ok && typeof firebaseDB !== 'undefined') {
                await firebaseDB.ref(`admin_alcoholemia_records/${fleetId}/${recordId}`).remove();
            }
            _records = _records.filter(r => r.id !== recordId);
            if (_lastSavedRecord && _lastSavedRecord.id === recordId) _lastSavedRecord = null;
            _renderHistoryList();
            if (typeof Components !== 'undefined') Components.showToast('Registro eliminado ✅', 'info');
        } catch (e) {
            if (typeof Components !== 'undefined') Components.showToast('Error eliminando registro: ' + e.message, 'danger');
        }
    }

    // ============ GENERADOR PDF BINARIO A4 (%PDF-1.4 CON FIRMA VECTORIAL + FOTO JPEG) ============

    function _toWinAnsiBytes(str) {
        const s = String(str ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/\(/g, '\\(')
            .replace(/\)/g, '\\)');
        const map = {
            'á': 0xE1, 'é': 0xE9, 'í': 0xED, 'ó': 0xF3, 'ú': 0xFA,
            'Á': 0xC1, 'É': 0xC9, 'Í': 0xCD, 'Ó': 0xD3, 'Ú': 0xDA,
            'ñ': 0xF1, 'Ñ': 0xD1, 'ü': 0xFC, 'Ü': 0xDC,
            '°': 0xB0, '¿': 0xBF, '¡': 0xA1, '·': 0xB7, '±': 0xB1, '—': 0x2D, '–': 0x2D
        };
        const out = [];
        for (let i = 0; i < s.length; i++) {
            const ch = s[i];
            const code = s.charCodeAt(i);
            if (map[ch] !== undefined) out.push(map[ch]);
            else if (code >= 0x20 && code <= 0xFF) out.push(code);
            else out.push(0x20);
        }
        return out;
    }

    function _asciiBytes(str) {
        const out = new Uint8Array(str.length);
        for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xFF;
        return out;
    }

    function _concatUint8Arrays(chunks) {
        let total = 0;
        for (const c of chunks) total += c.length;
        const res = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) {
            res.set(c, off);
            off += c.length;
        }
        return res;
    }

    function _base64ToUint8(b64) {
        const bin = (typeof atob === 'function')
            ? atob(b64)
            : Buffer.from(b64, 'base64').toString('binary');
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i) & 0xFF;
        return arr;
    }

    function _uint8ToBase64(bytes) {
        if (typeof btoa === 'function') {
            let bin = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
                bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
            }
            return btoa(bin);
        }
        return Buffer.from(bytes).toString('base64');
    }

    function _parseJpegInfo(dataUrl) {
        if (!dataUrl || typeof dataUrl !== 'string') return null;
        const m = dataUrl.match(/^data:image\/jpe?g;base64,(.+)$/i);
        if (!m) return null;
        const bytes = _base64ToUint8(m[1]);
        if (bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
        let i = 2;
        while (i + 9 < bytes.length) {
            if (bytes[i] !== 0xFF) { i++; continue; }
            const marker = bytes[i + 1];
            if (marker === 0xC0 || marker === 0xC1 || marker === 0xC2) {
                const height = (bytes[i + 5] << 8) | bytes[i + 6];
                const width = (bytes[i + 7] << 8) | bytes[i + 8];
                if (width > 0 && height > 0) return { bytes, width, height };
                break;
            }
            if (marker === 0xD8 || marker === 0xD9 || marker === 0x00 || (marker >= 0xD0 && marker <= 0xD7)) {
                i += 2;
                continue;
            }
            const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
            if (segLen < 2) break;
            i += 2 + segLen;
        }
        return { bytes, width: 640, height: 480 };
    }

    function generateAlcoholemiaPdfBytes(rec) {
        const PAGE_W = 595.28;
        const PAGE_H = 841.89;
        const streamParts = [];

        const pushAscii = (s) => streamParts.push(_asciiBytes(s + '\n'));
        const drawRect = (x, yTop, w, h, strokeRgb = [0.2, 0.27, 0.38], fillRgb = null, lw = 0.9) => {
            const y = PAGE_H - yTop - h;
            let cmd = `${lw} w `;
            if (strokeRgb) cmd += `${strokeRgb[0]} ${strokeRgb[1]} ${strokeRgb[2]} RG `;
            if (fillRgb) cmd += `${fillRgb[0]} ${fillRgb[1]} ${fillRgb[2]} rg `;
            const op = (fillRgb && strokeRgb) ? 'B' : (fillRgb ? 'f' : 'S');
            cmd += `${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${op}`;
            pushAscii(cmd);
        };
        const drawText = (text, x, yTop, size = 10, font = 'F1', rgb = [0.08, 0.12, 0.2]) => {
            const y = PAGE_H - yTop;
            streamParts.push(_asciiBytes(`BT /${font} ${size} Tf ${rgb[0]} ${rgb[1]} ${rgb[2]} rg ${x.toFixed(2)} ${y.toFixed(2)} Td (`));
            streamParts.push(new Uint8Array(_toWinAnsiBytes(text)));
            streamParts.push(_asciiBytes(`) Tj ET\n`));
        };
        const wrapText = (text, maxChars) => {
            const words = String(text || '').split(/\s+/);
            const lines = [];
            let cur = '';
            for (const w of words) {
                if (!cur) cur = w;
                else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
                else { lines.push(cur); cur = w; }
            }
            if (cur) lines.push(cur);
            return lines;
        };

        // 1. Encabezado Formal
        drawRect(36, 30, 523.28, 62, null, [0.06, 0.12, 0.22], 0);
        drawText('CONTROL PREVENTIVO DE ALCOHOLEMIA', 50, 56, 15, 'F2', [1, 1, 1]);
        drawText('CONSTANCIA PRIVADA Y CONFIDENCIAL - USO EXCLUSIVO ADMINISTRACION / TITULAR', 50, 74, 8.5, 'F1', [0.43, 0.91, 0.72]);
        drawText(`ID: ${rec.id || '-'}`, 418, 56, 9, 'F2', [0.75, 0.9, 1]);
        drawText('PUNTO ALERTAS / FLEETADMIN', 418, 74, 7.5, 'F1', [0.8, 0.85, 0.92]);

        // 2. Franja Metadatos (Fecha/Hora y GPS)
        const gps = rec.gps || {};
        const gpsStr = (gps.lat !== null && gps.lat !== undefined && gps.lng !== null && gps.lng !== undefined)
            ? `${gps.lat}, ${gps.lng}${gps.accuracy ? ` (+/-${gps.accuracy}m)` : ''}`
            : 'No disponible en navegador/dispositivo';
        drawRect(36, 100, 523.28, 34, [0.75, 0.8, 0.88], [0.95, 0.97, 0.99], 0.8);
        drawText(`Fecha y Hora: ${rec.signedAtLocal || rec.signedAtIso || '-'}`, 46, 115, 8.8, 'F2');
        drawText(`Coordenadas GPS: ${gpsStr}`, 46, 128, 8.5, 'F1', [0.22, 0.3, 0.42]);

        // 3. Datos de Identificación y Equipo
        drawRect(36, 144, 523.28, 128, [0.75, 0.8, 0.88], null, 0.9);
        drawRect(36, 144, 523.28, 22, null, [0.91, 0.94, 0.98], 0);
        drawText('1. DATOS DEL CONTROL Y EQUIPAMIENTO', 46, 159, 9.5, 'F2', [0.06, 0.14, 0.28]);

        drawText('Nombre completo del chofer:', 46, 182, 8.8, 'F2');
        drawText(rec.driverName || '-', 186, 182, 9.2, 'F1');
        drawText('DNI:', 390, 182, 8.8, 'F2');
        drawText(rec.driverDni || '-', 422, 182, 9.2, 'F1');

        drawText('Titular solicitante:', 46, 202, 8.8, 'F2');
        drawText(rec.fleetHolder || '-', 186, 202, 9.2, 'F1');
        drawText('Patente:', 390, 202, 8.8, 'F2');
        drawText((rec.vehiclePlate || '-').toUpperCase(), 435, 202, 9.5, 'F2');

        drawText('Equipo alcoholímetro:', 46, 222, 8.8, 'F2');
        drawText(rec.equipmentModel || '-', 186, 222, 9.2, 'F1');
        drawText('Calibración:', 390, 222, 8.8, 'F2');
        drawText(rec.equipmentCalibrationDate || '-', 448, 222, 9.2, 'F1');

        drawText('Registrado por (Admin):', 46, 242, 8.5, 'F2', [0.28, 0.35, 0.46]);
        drawText(rec.adminName || 'Administrador', 186, 242, 8.5, 'F1', [0.28, 0.35, 0.46]);

        // 4. Consentimiento Informado
        drawRect(36, 282, 523.28, 128, [0.85, 0.65, 0.15], [1, 0.98, 0.93], 0.9);
        drawText('2. CONSENTIMIENTO INFORMADO Y ALCANCE PREVENTIVO', 46, 300, 9.5, 'F2', [0.45, 0.28, 0.02]);
        const cLines = wrapText(rec.consentText || CONSENT_TEXT, 96);
        let cY = 316;
        for (const ln of cLines.slice(0, 7)) {
            drawText(ln, 46, cY, 8.1, 'F1', [0.16, 0.18, 0.24]);
            cY += 11.5;
        }
        drawText(`[X] ${CONSENT_CHECK_LABEL}`, 46, 398, 9, 'F2', [0.02, 0.42, 0.25]);

        // 5. Resultados y Regla de 15 Minutos
        const r1 = Number(rec.result1 ?? 0).toFixed(2);
        const hasR2 = rec.result2 !== undefined && rec.result2 !== null && rec.result2 !== '';
        const r2 = hasR2 ? `${Number(rec.result2).toFixed(2)} g/L` : 'No realizada';
        const finalNum = Number(rec.finalResult ?? rec.result1 ?? 0);
        const isPos = finalNum > 0;
        const dictamen = isPos
            ? `POSITIVO PREVENTIVO (${finalNum.toFixed(2)} g/L) - COMUNICACION PRIVADA AL TITULAR`
            : `NEGATIVO (0.00 g/L) - TOLERANCIA CERO PREVENTIVA OK`;

        drawRect(36, 420, 523.28, 118, isPos ? [0.82, 0.22, 0.22] : [0.06, 0.58, 0.36], null, 1.1);
        drawRect(36, 420, 523.28, 22, null, isPos ? [0.99, 0.92, 0.92] : [0.91, 0.98, 0.95], 0);
        drawText('3. RESULTADO DEL CONTROL Y REGLA DE 15 MINUTOS', 46, 435, 9.5, 'F2', isPos ? [0.65, 0.1, 0.1] : [0.03, 0.38, 0.22]);

        drawText(`1ra Medición: ${r1} g/L`, 46, 460, 10.5, 'F2');
        drawText(`2da Medición (15 min): ${r2}`, 265, 460, 10.5, 'F2');
        drawText(`Temporizador 15 min: ${rec.timer15Used ? 'Utilizado' : 'No requerido'}`, 46, 479, 8.8, 'F1');
        drawText(`Dictamen Preventivo: ${dictamen}`, 46, 498, 9.8, 'F2', isPos ? [0.75, 0.08, 0.08] : [0.02, 0.45, 0.25]);
        if (rec.notes) {
            const noteLine = wrapText(`Obs.: ${rec.notes}`, 94)[0] || '';
            drawText(noteLine, 46, 518, 8.2, 'F1', [0.28, 0.35, 0.45]);
        }

        // 6. Firma Electrónica Vectorial (Izquierda) + Foto Alcoholímetro (Derecha)
        const boxTop = 550;
        const boxH = 228;
        drawRect(36, boxTop, 255, boxH, [0.72, 0.78, 0.86], null, 0.9);
        drawText('4. FIRMA ELECTRONICA DEL CHOFER', 46, boxTop + 18, 9, 'F2', [0.06, 0.14, 0.28]);

        // Recuadro blanco de trazos vectoriales
        const sigX = 48;
        const sigYTop = boxTop + 30;
        const sigW = 231;
        const sigH = 128;
        drawRect(sigX, sigYTop, sigW, sigH, [0.85, 0.88, 0.92], [1, 1, 1], 0.6);

        const strokes = Array.isArray(rec.signatureStrokes) ? rec.signatureStrokes : [];
        if (strokes.length > 0) {
            pushAscii('q 0.05 0.09 0.18 RG 1.8 w 1 J 1 j');
            for (const st of strokes) {
                if (!Array.isArray(st) || st.length === 0) continue;
                const p0x = sigX + 6 + st[0][0] * (sigW - 12);
                const p0y = PAGE_H - (sigYTop + 6 + st[0][1] * (sigH - 12));
                pushAscii(`${p0x.toFixed(2)} ${p0y.toFixed(2)} m`);
                for (let k = 1; k < st.length; k++) {
                    const px = sigX + 6 + st[k][0] * (sigW - 12);
                    const py = PAGE_H - (sigYTop + 6 + st[k][1] * (sigH - 12));
                    pushAscii(`${px.toFixed(2)} ${py.toFixed(2)} l`);
                }
                pushAscii('S');
            }
            pushAscii('Q');
        } else {
            drawText('(Firma electronica confirmada)', sigX + 35, sigYTop + 68, 9, 'F1', [0.45, 0.5, 0.6]);
        }

        drawText(`Firmante: ${rec.driverName || '-'}`, 46, boxTop + 176, 8.5, 'F2');
        drawText(`DNI: ${rec.driverDni || '-'}`, 46, boxTop + 190, 8.2, 'F1');
        drawText(`Sellado: ${rec.signedAtLocal || '-'}`, 46, boxTop + 204, 7.6, 'F1', [0.35, 0.42, 0.52]);

        // Caja Foto Alcoholímetro (Derecha)
        const photoBoxX = 304;
        const photoBoxW = 255.28;
        drawRect(photoBoxX, boxTop, photoBoxW, boxH, [0.72, 0.78, 0.86], null, 0.9);
        drawText('5. FOTO PANTALLA ALCOHOLIMETRO', photoBoxX + 10, boxTop + 18, 9, 'F2', [0.06, 0.14, 0.28]);

        const jpegInfo = _parseJpegInfo(rec.devicePhotoDataUrl);
        if (jpegInfo) {
            const availW = photoBoxW - 20;
            const availH = boxH - 40;
            const scale = Math.min(availW / jpegInfo.width, availH / jpegInfo.height);
            const drawW = jpegInfo.width * scale;
            const drawH = jpegInfo.height * scale;
            const imgX = photoBoxX + 10 + (availW - drawW) / 2;
            const imgYTop = boxTop + 28 + (availH - drawH) / 2;
            const imgY = PAGE_H - imgYTop - drawH;
            pushAscii(`q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${imgX.toFixed(2)} ${imgY.toFixed(2)} cm /Im1 Do Q`);
        } else {
            drawText('Sin fotografia adjunta en este control.', photoBoxX + 38, boxTop + 115, 8.6, 'F1', [0.45, 0.5, 0.6]);
        }

        // Footer confidencialidad
        drawText('Documento privado generado por Punto Alertas / FleetAdmin Pro. Uso confidencial exclusivo del Titular.', 36, 804, 7.8, 'F1', [0.42, 0.48, 0.58]);

        const contentBytes = _concatUint8Arrays(streamParts);
        const objects = [];
        objects.push(_asciiBytes('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'));
        objects.push(_asciiBytes('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'));
        const xObjRef = jpegInfo ? ' /XObject << /Im1 7 0 R >>' : '';
        objects.push(_asciiBytes(`3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >>${xObjRef} >> /Contents 6 0 R >>\nendobj\n`));
        objects.push(_asciiBytes('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n'));
        objects.push(_asciiBytes('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n'));
        objects.push(_concatUint8Arrays([
            _asciiBytes(`6 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`),
            contentBytes,
            _asciiBytes('\nendstream\nendobj\n')
        ]));

        if (jpegInfo) {
            objects.push(_concatUint8Arrays([
                _asciiBytes(`7 0 obj\n<< /Type /XObject /Subtype /Image /Width ${jpegInfo.width} /Height ${jpegInfo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegInfo.bytes.length} >>\nstream\n`),
                jpegInfo.bytes,
                _asciiBytes('\nendstream\nendobj\n')
            ]));
        }

        const header = _asciiBytes('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');
        const chunks = [header];
        const offsets = [0];
        let cursor = header.length;
        for (const obj of objects) {
            offsets.push(cursor);
            chunks.push(obj);
            cursor += obj.length;
        }
        const xrefOffset = cursor;
        let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
        for (let i = 1; i <= objects.length; i++) {
            xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
        }
        xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
        chunks.push(_asciiBytes(xref));

        return _concatUint8Arrays(chunks);
    }

    function generateAlcoholemiaPdfBase64(rec) {
        return _uint8ToBase64(generateAlcoholemiaPdfBytes(rec));
    }

    async function _deliverPdf(rec, mode = 'download') {
        if (!_hasAdminAccess()) return;
        const pdfBytes = generateAlcoholemiaPdfBytes(rec);
        const pdfB64 = _uint8ToBase64(pdfBytes);
        const safePlate = String(rec.vehiclePlate || 'SIN_PATENTE').replace(/[^A-Z0-9_-]/gi, '');
        const fileName = `Control_Alcoholemia_${safePlate}_${rec.id || 'ALC'}.pdf`;
        const shareTitle = `Control Alcoholemia ${rec.driverName} (${safePlate}) — ${Number(rec.finalResult ?? rec.result1 ?? 0).toFixed(2)} g/L`;

        // 1. Paridad Android Nativo: visor / compartir PDF nativo del sistema vía FileProvider
        if (typeof window !== 'undefined' && window.NativeServiceBridge && typeof window.NativeServiceBridge.shareInvoicePdf === 'function') {
            const ok = window.NativeServiceBridge.shareInvoicePdf(pdfB64, fileName, shareTitle, 'any', '');
            if (ok) {
                if (typeof Components !== 'undefined') Components.showToast('📄 Abriendo / compartiendo comprobante PDF...', 'success');
                return;
            }
        }

        // 2. Web Móvil / Desktop Share API con archivo PDF si mode === 'share'
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        if (mode === 'share' && typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
            try {
                const file = new File([blob], fileName, { type: 'application/pdf' });
                if (!navigator.canShare || navigator.canShare({ files: [file] })) {
                    await navigator.share({
                        title: shareTitle,
                        text: `Constancia privada Control Preventivo de Alcoholemia — Chofer ${rec.driverName} (${safePlate}): ${Number(rec.finalResult ?? rec.result1 ?? 0).toFixed(2)} g/L`,
                        files: [file]
                    });
                    return;
                }
            } catch (shareErr) {
                if (shareErr && shareErr.name === 'AbortError') return;
            }
        }

        // 3. Descarga directa en Web / PWA
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            try { a.remove(); URL.revokeObjectURL(url); } catch (_) {}
        }, 1200);
        if (typeof Components !== 'undefined') {
            Components.showToast(mode === 'share' ? '📥 PDF descargado listo para enviar en privado al titular' : '📥 Comprobante PDF descargado ✅', 'success');
        }
    }

    async function downloadOrShareCurrentPdf() {
        if (!_hasAdminAccess()) return;
        let rec = _lastSavedRecord;
        try {
            // Si el usuario tiene el formulario completo listo (aunque todavía no guardó), construir PDF desde los datos actuales
            const formRec = _collectAndValidateFormRecord();
            rec = formRec;
        } catch (err) {
            if (!rec) {
                if (typeof Components !== 'undefined') Components.showToast('⚠️ ' + err.message, 'warning');
                return;
            }
        }
        await _deliverPdf(rec, 'share');
    }

    async function downloadOrShareRecordPdf(recordId, mode = 'download') {
        if (!_hasAdminAccess()) return;
        let rec = (_lastSavedRecord && _lastSavedRecord.id === recordId)
            ? _lastSavedRecord
            : _records.find(r => r.id === recordId);

        if (!rec) {
            const fleetId = _resolveFleetId();
            const adminUserId = Auth.getUserId();
            try {
                const resp = await fetch(`${_getServerOrigin()}/api/admin/alcoholemia/record/${encodeURIComponent(fleetId)}/${encodeURIComponent(recordId)}?adminUserId=${encodeURIComponent(adminUserId)}`);
                const json = await resp.json();
                if (resp.ok && json.ok && json.record) rec = json.record;
            } catch (_) {}
        }
        if (!rec) {
            if (typeof Components !== 'undefined') Components.showToast('No se encontró el registro solicitado.', 'danger');
            return;
        }
        await _deliverPdf(rec, mode);
    }

    function cleanup() {
        if (_timerInterval) {
            clearInterval(_timerInterval);
            _timerInterval = null;
        }
        _canvas = null;
        _ctx = null;
    }

    return {
        render,
        cleanup,
        onDriverPresetChange,
        onVehiclePresetChange,
        onEquipmentPresetChange,
        saveEquipmentPreset,
        clearSignature,
        confirmSignature,
        onMeasurementInput,
        start15MinTimer,
        reset15MinTimer,
        handlePhotoUpload,
        removePhoto,
        saveRecord,
        loadHistory,
        deleteRecord,
        downloadOrShareCurrentPdf,
        downloadOrShareRecordPdf,
        generateAlcoholemiaPdfBytes,
        generateAlcoholemiaPdfBase64,
        CONSENT_TEXT,
        CONSENT_CHECK_LABEL
    };
})();
