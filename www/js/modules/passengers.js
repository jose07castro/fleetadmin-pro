/* ============================================
   FleetAdmin Pro — Módulo de Pasajeros ("Cliente Seguro")
   - Registro con DNI Frente, DNI Dorso, Selfie en vivo, WhatsApp y autorización obligatoria
   - Verificación automática con Gemini Vision en Backend
   - Panel de gestión exclusivo Administrador (filtros, fotos DNI/Selfie, aprobar/bloquear, asignar viaje)
   - Vista segura para Conductor (solo Nombre, insignia Cliente Seguro y Selfie durante viaje activo)
   ============================================ */

const PassengersModule = (() => {
    let _passengersCache = [];
    let _activeFilter = 'all';
    let _regFiles = {
        dniFront: null,
        dniBack: null,
        selfie: null
    };
    let _regPreviewUrls = {
        dniFront: '',
        dniBack: '',
        selfie: ''
    };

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

    function _getActiveFleetId() {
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

    function _compressFileToDataUrl(file, maxDim = 1280, quality = 0.82) {
        return new Promise((resolve, reject) => {
            if (!file) return reject(new Error('Archivo de imagen faltante'));
            const reader = new FileReader();
            reader.onload = (ev) => {
                const img = new Image();
                img.onload = () => {
                    let { width, height } = img;
                    if (width > height) {
                        if (width > maxDim) {
                            height = Math.round(height * (maxDim / width));
                            width = maxDim;
                        }
                    } else if (height > maxDim) {
                        width = Math.round(width * (maxDim / height));
                        height = maxDim;
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);
                    resolve(canvas.toDataURL('image/jpeg', quality));
                };
                img.onerror = () => reject(new Error('No se pudo procesar la imagen'));
                img.src = ev.target.result;
            };
            reader.onerror = () => reject(new Error('No se pudo leer el archivo'));
            reader.readAsDataURL(file);
        });
    }

    function _renderPhotoField(key, title, subtitle, isFrontCamera = false) {
        const captureAttr = isFrontCamera ? 'user' : 'environment';
        return `
            <div class="form-group" style="background:rgba(255,255,255,0.03); border:1px solid var(--border-color); border-radius:var(--radius-lg); padding:var(--space-3); margin-bottom:var(--space-3);">
                <label class="form-label" style="margin-bottom:4px;">${title} *</label>
                <div style="font-size:0.78rem; color:var(--text-secondary); margin-bottom:10px;">${subtitle}</div>
                <div id="passCapWrapper_${key}" style="display:flex; gap:10px;">
                    <div style="flex:1; position:relative; border:2px dashed var(--border-color); border-radius:var(--radius-md); padding:12px 8px; text-align:center; cursor:pointer;">
                        <input type="file" accept="image/*" capture="${captureAttr}" id="passCam_${key}"
                            onchange="PassengersModule.handleRegisterPhoto('${key}', this)"
                            style="position:absolute; inset:0; opacity:0; cursor:pointer; width:100%; height:100%;">
                        <div style="font-size:1.6rem;">📷</div>
                        <div style="font-size:0.76rem; color:var(--text-secondary); font-weight:600;">Cámara</div>
                    </div>
                    <div style="flex:1; position:relative; border:2px dashed var(--border-color); border-radius:var(--radius-md); padding:12px 8px; text-align:center; cursor:pointer;">
                        <input type="file" accept="image/*" id="passGal_${key}"
                            onchange="PassengersModule.handleRegisterPhoto('${key}', this)"
                            style="position:absolute; inset:0; opacity:0; cursor:pointer; width:100%; height:100%;">
                        <div style="font-size:1.6rem;">🖼️</div>
                        <div style="font-size:0.76rem; color:var(--text-secondary); font-weight:600;">Galería</div>
                    </div>
                </div>
                <div id="passPreview_${key}" style="display:none; position:relative; margin-top:6px; text-align:center;">
                    <img id="passImg_${key}" src="" alt="${title}" style="max-width:100%; max-height:190px; border-radius:10px; border:1px solid var(--border-color); object-fit:contain;">
                    <button type="button" onclick="PassengersModule.removeRegisterPhoto('${key}')"
                        style="position:absolute; top:6px; right:6px; width:28px; height:28px; border-radius:50%; border:none; background:rgba(239,68,68,0.92); color:#fff; font-weight:800; cursor:pointer;">✕</button>
                </div>
            </div>
        `;
    }

    function handleRegisterPhoto(key, inputEl) {
        const file = inputEl && inputEl.files && inputEl.files[0];
        if (!file) return;
        _regFiles[key] = file;
        if (_regPreviewUrls[key]) {
            try { URL.revokeObjectURL(_regPreviewUrls[key]); } catch (_) {}
        }
        const objUrl = URL.createObjectURL(file);
        _regPreviewUrls[key] = objUrl;

        const wrapper = document.getElementById(`passCapWrapper_${key}`);
        const preview = document.getElementById(`passPreview_${key}`);
        const img = document.getElementById(`passImg_${key}`);
        if (img) img.src = objUrl;
        if (wrapper) wrapper.style.display = 'none';
        if (preview) preview.style.display = 'block';
    }

    function removeRegisterPhoto(key) {
        _regFiles[key] = null;
        if (_regPreviewUrls[key]) {
            try { URL.revokeObjectURL(_regPreviewUrls[key]); } catch (_) {}
            _regPreviewUrls[key] = '';
        }
        const cam = document.getElementById(`passCam_${key}`);
        const gal = document.getElementById(`passGal_${key}`);
        if (cam) cam.value = '';
        if (gal) gal.value = '';
        const img = document.getElementById(`passImg_${key}`);
        if (img) img.src = '';
        const wrapper = document.getElementById(`passCapWrapper_${key}`);
        const preview = document.getElementById(`passPreview_${key}`);
        if (wrapper) wrapper.style.display = 'flex';
        if (preview) preview.style.display = 'none';
    }

    function onAuthCheckboxChange() {
        const chk = document.getElementById('passAuthSelfieCheck');
        const btn = document.getElementById('btnVerifyPassengerSheet');
        if (btn) {
            btn.disabled = !(chk && chk.checked);
            btn.style.opacity = (chk && chk.checked) ? '1' : '0.55';
        }
    }

    // =====================================================
    // 1. PANTALLA DE REGISTRO DE PASAJEROS (Web & Android)
    // =====================================================
    function renderRegister() {
        _regFiles = { dniFront: null, dniBack: null, selfie: null };
        _regPreviewUrls = { dniFront: '', dniBack: '', selfie: '' };

        return `
            <div class="login-screen" style="flex-direction:column; padding: var(--space-4); align-items:center; justify-content:flex-start; min-height:100vh; overflow-y:auto;">
                <div style="width:100%; max-width:520px; background:var(--bg-secondary); border:1px solid var(--border-color); border-radius:var(--radius-xl); padding:var(--space-6); box-shadow:var(--shadow-lg); margin: var(--space-4) auto;">
                    <div style="text-align:center; margin-bottom:var(--space-5);">
                        <div style="font-size:2.6rem; margin-bottom:6px;">🛡️</div>
                        <h2 style="font-size:1.4rem; font-weight:800; margin:0;">Registro Pasajero — Cliente Seguro</h2>
                        <p style="color:var(--text-secondary); font-size:0.85rem; margin-top:6px;">
                            Verificamos tu DNI argentino y selfie con IA para viajar seguro. Tus datos de DNI son confidenciales y solo visibles para Administración.
                        </p>
                    </div>

                    <div id="passRegFormArea">
                        ${_renderPhotoField('dniFront', '🪪 Foto DNI Frente', 'Enfocá bien el frente del DNI tarjeta sin reflejos ni dedos tapando datos.', false)}
                        ${_renderPhotoField('dniBack', '🪪 Foto DNI Dorso', 'Enfocá el dorso del DNI donde figuran domicilio y código.', false)}
                        ${_renderPhotoField('selfie', '🤳 Selfie en Vivo', 'Tomate una foto clara de tu rostro con buena luz (sin gorra ni lentes oscuros).', true)}

                        <div class="form-group">
                            <label class="form-label">📱 Número de teléfono / WhatsApp *</label>
                            <input type="tel" class="form-input" id="passRegWhatsapp" placeholder="Ej: 3415551234" inputmode="tel" autocomplete="tel">
                        </div>

                        <div class="form-group">
                            <label class="form-label">🔑 PIN de acceso (4 o más dígitos, para iniciar sesión)</label>
                            <input type="password" class="form-input" id="passRegPin" placeholder="Ej: 1234" maxlength="15" inputmode="numeric">
                        </div>

                        <div style="background:rgba(59,130,246,0.1); border:1px solid rgba(59,130,246,0.35); border-radius:var(--radius-lg); padding:12px; margin:var(--space-4) 0;">
                            <label style="display:flex; align-items:flex-start; gap:10px; cursor:pointer; margin:0;">
                                <input type="checkbox" id="passAuthSelfieCheck" onchange="PassengersModule.onAuthCheckboxChange()"
                                    style="width:20px; height:20px; margin-top:2px; flex-shrink:0; accent-color:#3b82f6; cursor:pointer;">
                                <span style="font-size:0.84rem; line-height:1.45; color:var(--text-primary); font-weight:500;">
                                    Autorizo que mi foto de perfil (selfie) sea visible únicamente para el conductor asignado durante el viaje, con fines exclusivos de seguridad y verificación de identidad.
                                </span>
                            </label>
                        </div>

                        <div id="passRegError" class="form-error" style="display:none; margin-bottom:var(--space-3); text-align:center;"></div>
                        <div id="passRegLoading" style="display:none; text-align:center; padding:12px; border-radius:10px; background:rgba(59,130,246,0.12); color:#60a5fa; font-weight:700; font-size:0.9rem; margin-bottom:var(--space-3);">
                            🤖 Analizando DNI y selfie con Gemini Vision... Por favor esperá unos segundos.
                        </div>

                        <button type="button" id="btnVerifyPassengerSheet" class="btn btn-primary btn-block btn-lg" disabled
                            onclick="PassengersModule.submitRegister()"
                            style="opacity:0.55; font-weight:800;">
                            ✅ Verificar y completar ficha
                        </button>

                        <div style="text-align:center; margin-top:var(--space-4);">
                            <button type="button" class="btn btn-secondary" onclick="Router.navigate('login')" style="width:100%;">
                                ← Volver al inicio
                            </button>
                        </div>
                    </div>

                    <div id="passRegResultArea" style="display:none;"></div>
                </div>
            </div>
        `;
    }

    async function submitRegister() {
        const errorEl = document.getElementById('passRegError');
        const loadingEl = document.getElementById('passRegLoading');
        const btn = document.getElementById('btnVerifyPassengerSheet');
        const whatsapp = document.getElementById('passRegWhatsapp')?.value.trim();
        const pin = document.getElementById('passRegPin')?.value.trim();
        const authChecked = Boolean(document.getElementById('passAuthSelfieCheck')?.checked);

        if (errorEl) errorEl.style.display = 'none';

        if (!_regFiles.dniFront || !_regFiles.dniBack || !_regFiles.selfie) {
            if (errorEl) {
                errorEl.style.display = 'block';
                errorEl.textContent = '❌ Debés capturar las 3 fotos obligatorias: DNI Frente, DNI Dorso y Selfie en vivo.';
            }
            return;
        }
        if (!whatsapp) {
            if (errorEl) {
                errorEl.style.display = 'block';
                errorEl.textContent = '❌ Ingresá tu número de teléfono / WhatsApp.';
            }
            return;
        }
        if (pin && pin.length < 4) {
            if (errorEl) {
                errorEl.style.display = 'block';
                errorEl.textContent = '❌ El PIN debe tener al menos 4 dígitos.';
            }
            return;
        }
        if (!authChecked) {
            if (errorEl) {
                errorEl.style.display = 'block';
                errorEl.textContent = '❌ Debés marcar la casilla obligatoria de autorización de selfie para continuar.';
            }
            return;
        }

        try {
            if (loadingEl) loadingEl.style.display = 'block';
            if (btn) btn.disabled = true;

            const [dniFrontBase64, dniBackBase64, selfieBase64] = await Promise.all([
                _compressFileToDataUrl(_regFiles.dniFront, 1280, 0.84),
                _compressFileToDataUrl(_regFiles.dniBack, 1280, 0.84),
                _compressFileToDataUrl(_regFiles.selfie, 1024, 0.82)
            ]);

            const fleetId = _getActiveFleetId();
            const currentUserId = (typeof Auth !== 'undefined' && Auth.isLoggedIn()) ? Auth.getUserId() : null;
            const authFecha = new Date().toISOString();

            const response = await fetch(`${_getApiBaseUrl()}/api/passengers/register-verify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fleetId,
                    whatsapp,
                    pin: pin || null,
                    dniFrontBase64,
                    dniBackBase64,
                    selfieBase64,
                    autoriza_selfie_chofer: true,
                    autoriza_selfie_fecha: authFecha,
                    userId: currentUserId
                })
            });

            const data = await response.json();
            if (!response.ok || !data.ok) {
                throw new Error(data.error || 'No se pudo completar la verificación.');
            }

            if (data.userAccount && typeof Auth !== 'undefined' && !Auth.isLoggedIn()) {
                Auth.login({
                    id: data.userAccount.id,
                    name: data.userAccount.name,
                    pin: data.userAccount.pin,
                    role: 'passenger',
                    fleetId: data.userAccount.fleetId,
                    passengerId: data.passengerId
                });
            }

            _renderRegisterSuccess(data);
        } catch (err) {
            if (errorEl) {
                errorEl.style.display = 'block';
                errorEl.textContent = '❌ ' + (err.message || 'Error conectando con el servidor.');
            }
            if (btn) btn.disabled = !Boolean(document.getElementById('passAuthSelfieCheck')?.checked);
        } finally {
            if (loadingEl) loadingEl.style.display = 'none';
        }
    }

    function _renderRegisterSuccess(data) {
        const formArea = document.getElementById('passRegFormArea');
        const resultArea = document.getElementById('passRegResultArea');
        if (formArea) formArea.style.display = 'none';
        if (!resultArea) return;

        const isSafe = data.estado === 'cliente_seguro';
        const ext = data.extracted || {};
        const badgeHtml = isSafe
            ? `<span style="display:inline-flex; align-items:center; gap:6px; background:rgba(16,185,129,0.16); color:#34d399; border:1px solid rgba(16,185,129,0.45); padding:6px 14px; border-radius:999px; font-weight:800; font-size:0.95rem;">Cliente Seguro ✅</span>`
            : `<span style="display:inline-flex; align-items:center; gap:6px; background:rgba(245,158,11,0.16); color:#fbbf24; border:1px solid rgba(245,158,11,0.45); padding:6px 14px; border-radius:999px; font-weight:800; font-size:0.95rem;">Pendiente de revisión ⏳</span>`;

        resultArea.style.display = 'block';
        resultArea.innerHTML = `
            <div style="text-align:center; margin-bottom:var(--space-4);">
                ${badgeHtml}
                <p style="color:var(--text-secondary); font-size:0.86rem; margin-top:10px; line-height:1.45;">
                    ${_escape(data.motivo_revision || '')}
                </p>
            </div>
            <div style="background:rgba(255,255,255,0.03); border:1px solid var(--border-color); border-radius:var(--radius-lg); padding:var(--space-4); font-size:0.88rem; margin-bottom:var(--space-4);">
                <div style="font-weight:700; margin-bottom:8px; color:var(--text-primary);">📋 Ficha extraída</div>
                <div><strong>Nombre:</strong> ${_escape(ext.nombre || 'Pendiente')}</div>
                <div><strong>Apellido:</strong> ${_escape(ext.apellido || 'Pendiente')}</div>
                <div><strong>DNI:</strong> ${_escape(ext.dni || 'Pendiente')}</div>
                <div><strong>Fecha nacimiento:</strong> ${_escape(ext.fecha_nacimiento || '-')}</div>
                <div><strong>Domicilio:</strong> ${_escape(ext.domicilio || '-')}</div>
                <div><strong>Sexo:</strong> ${_escape(ext.sexo || '-')}</div>
                <div style="margin-top:6px; color:#34d399;"><strong>Autorización selfie:</strong> Aceptada (${new Date(data.autoriza_selfie_fecha || Date.now()).toLocaleString()})</div>
            </div>
            <button type="button" class="btn btn-primary btn-block btn-lg"
                onclick="if (typeof Auth !== 'undefined' && Auth.isLoggedIn()) { App.startRealtimeSync(); Router.navigate(Router.getDefaultRoute()); } else { Router.navigate('login'); }">
                ${typeof Auth !== 'undefined' && Auth.isLoggedIn() ? 'Continuar a la App →' : 'Ir a Iniciar Sesión →'}
            </button>
        `;
    }

    // =====================================================
    // 2. PANEL ADMINISTRADOR — GESTIÓN DE PASAJEROS
    // =====================================================
    async function renderAdmin() {
        if (typeof Auth === 'undefined' || !Auth.isOwner()) {
            return `
                <div class="card" style="text-align:center; padding:var(--space-8);">
                    <div style="font-size:2.5rem; margin-bottom:10px;">🔒</div>
                    <h3>Acceso Restringido</h3>
                    <p style="color:var(--text-secondary);">La gestión y verificación de DNI de pasajeros es exclusiva del Administrador.</p>
                </div>
            `;
        }

        setTimeout(() => loadAdminPassengers(), 40);
        return `
            <div class="mechanic-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
                <div>
                    <h2 style="font-size:var(--font-size-2xl); font-weight:700; margin:0;">🪪 Pasajeros — Cliente Seguro</h2>
                    <p style="color:var(--text-secondary); margin-top:4px;">Verificación de identidad con Gemini Vision, inspección de DNI/Selfie y asignación de viajes.</p>
                </div>
                <button type="button" class="btn btn-secondary" onclick="PassengersModule.loadAdminPassengers()">🔄 Actualizar</button>
            </div>

            <div id="passengersFilterBar" style="display:flex; gap:8px; flex-wrap:wrap; margin:var(--space-4) 0;">
                <button type="button" class="btn btn-primary btn-sm" onclick="PassengersModule.setFilter('all')" id="passFilter_all">Todos</button>
                <button type="button" class="btn btn-secondary btn-sm" onclick="PassengersModule.setFilter('cliente_seguro')" id="passFilter_cliente_seguro">✅ Cliente Seguro</button>
                <button type="button" class="btn btn-secondary btn-sm" onclick="PassengersModule.setFilter('pendiente_revision')" id="passFilter_pendiente_revision">⏳ Pendiente de revisión</button>
                <button type="button" class="btn btn-secondary btn-sm" onclick="PassengersModule.setFilter('bloqueado')" id="passFilter_bloqueado">🚫 Bloqueado / Rechazado</button>
            </div>

            <div id="passengersAdminList">
                <div style="text-align:center; padding:var(--space-8);">
                    <div class="splash-loader-bar" style="max-width:200px; margin:0 auto;"></div>
                    <p style="margin-top:var(--space-4); color:var(--text-secondary);">Cargando fichas de pasajeros...</p>
                </div>
            </div>
        `;
    }

    async function loadAdminPassengers() {
        const container = document.getElementById('passengersAdminList');
        if (!container) return;
        if (typeof Auth === 'undefined' || !Auth.isOwner()) return;

        try {
            const fleetId = _getActiveFleetId();
            const requesterId = Auth.getUserId();
            const res = await fetch(`${_getApiBaseUrl()}/api/passengers?fleetId=${encodeURIComponent(fleetId)}&requesterId=${encodeURIComponent(requesterId || '')}`);
            const data = await res.json();
            if (!res.ok || !data.ok) {
                throw new Error(data.error || 'No se pudieron cargar los pasajeros');
            }
            _passengersCache = Array.isArray(data.passengers) ? data.passengers : [];
            _renderAdminList();
        } catch (err) {
            container.innerHTML = `<div class="card" style="color:#f87171; text-align:center;">❌ ${_escape(err.message)}</div>`;
        }
    }

    function setFilter(filterKey) {
        _activeFilter = filterKey || 'all';
        ['all', 'cliente_seguro', 'pendiente_revision', 'bloqueado'].forEach((k) => {
            const btn = document.getElementById(`passFilter_${k}`);
            if (btn) {
                btn.className = (k === _activeFilter) ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
            }
        });
        _renderAdminList();
    }

    function _renderAdminList() {
        const container = document.getElementById('passengersAdminList');
        if (!container) return;

        const filtered = _activeFilter === 'all'
            ? _passengersCache
            : _passengersCache.filter(p => p.estado === _activeFilter);

        if (!filtered.length) {
            container.innerHTML = Components.renderEmptyState(
                '🪪',
                'Sin pasajeros en esta vista',
                'Cuando los pasajeros se registren con DNI y Selfie aparecerán acá.'
            );
            return;
        }

        container.innerHTML = `<div class="vehicle-cards">${filtered.map(_renderAdminCard).join('')}</div>`;
    }

    function _renderAdminCard(p) {
        const statusMeta = {
            cliente_seguro: { label: 'Cliente Seguro ✅', bg: 'rgba(16,185,129,0.16)', color: '#34d399', border: 'rgba(16,185,129,0.4)' },
            pendiente_revision: { label: 'Pendiente de revisión ⏳', bg: 'rgba(245,158,11,0.16)', color: '#fbbf24', border: 'rgba(245,158,11,0.4)' },
            bloqueado: { label: 'Bloqueado / Rechazado 🚫', bg: 'rgba(239,68,68,0.16)', color: '#f87171', border: 'rgba(239,68,68,0.4)' }
        }[p.estado] || { label: _escape(p.estado || 'Pendiente'), bg: 'rgba(148,163,184,0.16)', color: '#cbd5e1', border: 'rgba(148,163,184,0.4)' };

        const fullName = _escape(p.nombre_completo || [p.nombre, p.apellido].filter(Boolean).join(' ') || 'Sin nombre');
        const authText = p.autoriza_selfie_chofer
            ? `✅ Sí (${p.autoriza_selfie_fecha ? new Date(p.autoriza_selfie_fecha).toLocaleString() : 'Aceptada'})`
            : '❌ No otorgada';
        const activeTrip = p.activeTrip;

        return `
            <div class="vehicle-card">
                <div class="vehicle-card-header" style="align-items:flex-start; gap:8px;">
                    <div>
                        <div class="vehicle-name">🙋 ${fullName}</div>
                        <div style="font-size:0.78rem; color:var(--text-tertiary); margin-top:2px;">
                            DNI: <strong>${_escape(p.dni || 'No legible')}</strong> · Sexo: ${_escape(p.sexo || '-')}
                        </div>
                    </div>
                    <span style="background:${statusMeta.bg}; color:${statusMeta.color}; border:1px solid ${statusMeta.border}; font-size:0.74rem; font-weight:800; padding:4px 10px; border-radius:999px; white-space:nowrap;">
                        ${statusMeta.label}
                    </span>
                </div>

                <div style="font-size:0.83rem; color:var(--text-secondary); margin:var(--space-3) 0; display:flex; flex-direction:column; gap:4px;">
                    <div><strong>Nacimiento:</strong> ${_escape(p.fecha_nacimiento || '-')}</div>
                    <div><strong>Domicilio:</strong> ${_escape(p.domicilio || '-')}</div>
                    <div><strong>WhatsApp:</strong> ${_escape(p.whatsapp || '-')}</div>
                    <div><strong>Autoriza selfie a chofer:</strong> ${authText}</div>
                    ${p.motivo_revision ? `<div style="margin-top:6px; padding:8px; border-radius:8px; background:rgba(255,255,255,0.04); border:1px solid var(--border-color);"><strong>Dictamen Gemini / Revisión:</strong> ${_escape(p.motivo_revision)}</div>` : ''}
                    ${activeTrip ? `<div style="margin-top:6px; padding:8px; border-radius:8px; background:rgba(59,130,246,0.12); border:1px solid rgba(59,130,246,0.35); color:#93c5fd;">🚕 <strong>Viaje activo</strong> con ${_escape(activeTrip.driverName || 'Conductor')} <button type="button" class="btn btn-sm btn-secondary" style="margin-left:8px; padding:2px 8px;" onclick="PassengersModule.finishTrip('${_escape(activeTrip.id)}')">Finalizar viaje</button></div>` : ''}
                </div>

                <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:var(--space-3);">
                    <button type="button" class="btn btn-secondary btn-sm" style="flex:1;" onclick="PassengersModule.inspectPhotos('${_escape(p.id)}')">
                        🖼️ Ver DNI y Selfie
                    </button>
                    ${p.estado !== 'cliente_seguro' ? `
                    <button type="button" class="btn btn-sm" style="flex:1; background:#059669; color:#fff; border:none;" onclick="PassengersModule.updateStatus('${_escape(p.id)}', 'cliente_seguro')">
                        ✅ Aprobar
                    </button>` : ''}
                    ${p.estado !== 'bloqueado' ? `
                    <button type="button" class="btn btn-sm" style="flex:1; background:#dc2626; color:#fff; border:none;" onclick="PassengersModule.updateStatus('${_escape(p.id)}', 'bloqueado')">
                        🚫 Bloquear
                    </button>` : ''}
                </div>
                ${p.estado !== 'bloqueado' && !activeTrip ? `
                <div style="margin-top:8px;">
                    <button type="button" class="btn btn-outline btn-sm" style="width:100%;" onclick="PassengersModule.openAssignTripModal('${_escape(p.id)}')">
                        🚕 Asignar Viaje a Conductor
                    </button>
                </div>` : ''}
            </div>
        `;
    }

    function inspectPhotos(passengerId) {
        if (typeof Auth === 'undefined' || !Auth.isOwner()) return;
        const p = _passengersCache.find(x => String(x.id) === String(passengerId));
        if (!p) return;

        Components.showModal(`🪪 Documentación — ${_escape(p.nombre_completo || p.nombre || 'Pasajero')}`, `
            <div style="display:flex; flex-direction:column; gap:14px;">
                <div>
                    <div style="font-weight:700; font-size:0.85rem; margin-bottom:4px;">Selfie en vivo</div>
                    ${p.foto_selfie ? `<img src="${_escape(p.foto_selfie)}" style="width:100%; max-height:240px; object-fit:contain; border-radius:10px; border:1px solid var(--border-color);">` : '<div style="color:var(--text-tertiary);">Sin foto</div>'}
                </div>
                <div>
                    <div style="font-weight:700; font-size:0.85rem; margin-bottom:4px;">DNI Frente</div>
                    ${p.foto_dni_frente ? `<img src="${_escape(p.foto_dni_frente)}" style="width:100%; max-height:240px; object-fit:contain; border-radius:10px; border:1px solid var(--border-color);">` : '<div style="color:var(--text-tertiary);">Sin foto</div>'}
                </div>
                <div>
                    <div style="font-weight:700; font-size:0.85rem; margin-bottom:4px;">DNI Dorso</div>
                    ${p.foto_dni_dorso ? `<img src="${_escape(p.foto_dni_dorso)}" style="width:100%; max-height:240px; object-fit:contain; border-radius:10px; border:1px solid var(--border-color);">` : '<div style="color:var(--text-tertiary);">Sin foto</div>'}
                </div>
            </div>
        `, `
            <button type="button" class="btn btn-secondary" onclick="Components.closeModal()" style="width:100%;">Cerrar</button>
        `);
    }

    async function updateStatus(passengerId, newStatus) {
        if (typeof Auth === 'undefined' || !Auth.isOwner()) return;
        try {
            const res = await fetch(`${_getApiBaseUrl()}/api/passengers/${encodeURIComponent(passengerId)}/status`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fleetId: _getActiveFleetId(),
                    requesterId: Auth.getUserId(),
                    estado: newStatus
                })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo actualizar estado');
            Components.showToast(newStatus === 'cliente_seguro' ? 'Pasajero aprobado como Cliente Seguro ✅' : 'Pasajero bloqueado 🚫', 'success');
            await loadAdminPassengers();
        } catch (err) {
            Components.showToast(err.message || 'Error actualizando estado', 'danger');
        }
    }

    async function openAssignTripModal(passengerId) {
        if (typeof Auth === 'undefined' || !Auth.isOwner()) return;
        const users = await DB.getAll('users').catch(() => []);
        const drivers = (users || []).filter(u => Auth.isUserDriverEligible ? Auth.isUserDriverEligible(u) : u.role === 'driver');
        if (!drivers.length) {
            Components.showToast('No hay conductores registrados en la flota.', 'warning');
            return;
        }
        const optionsHtml = drivers.map(d => `<option value="${_escape(d.globalId || d.id)}" data-name="${_escape(d.name)}">${_escape(d.name)}</option>`).join('');

        Components.showModal('🚕 Asignar Viaje Activo', `
            <div class="form-group">
                <label class="form-label">Conductor asignado</label>
                <select class="form-select" id="assignTripDriver">${optionsHtml}</select>
            </div>
            <div class="form-group">
                <label class="form-label">Origen (opcional)</label>
                <input type="text" class="form-input" id="assignTripOrigin" placeholder="Ej: Av. Pellegrini 1200">
            </div>
            <div class="form-group">
                <label class="form-label">Destino (opcional)</label>
                <input type="text" class="form-input" id="assignTripDest" placeholder="Ej: Terminal Mariano Moreno">
            </div>
        `, `
            <button type="button" class="btn btn-secondary" onclick="Components.closeModal()">Cancelar</button>
            <button type="button" class="btn btn-primary" onclick="PassengersModule.confirmAssignTrip('${_escape(passengerId)}')">Asignar Viaje</button>
        `);
    }

    async function confirmAssignTrip(passengerId) {
        const sel = document.getElementById('assignTripDriver');
        const driverId = sel ? sel.value : '';
        const driverName = sel && sel.selectedOptions[0] ? sel.selectedOptions[0].dataset.name : 'Conductor';
        const origen = document.getElementById('assignTripOrigin')?.value.trim() || '';
        const destino = document.getElementById('assignTripDest')?.value.trim() || '';

        try {
            const res = await fetch(`${_getApiBaseUrl()}/api/passengers/${encodeURIComponent(passengerId)}/assign-trip`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fleetId: _getActiveFleetId(),
                    requesterId: Auth.getUserId(),
                    driverId,
                    driverName,
                    origen,
                    destino
                })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo asignar el viaje');
            Components.closeModal();
            Components.showToast('Viaje asignado ✅ El conductor verá la verificación del pasajero.', 'success');
            await loadAdminPassengers();
        } catch (err) {
            Components.showToast(err.message || 'Error asignando viaje', 'danger');
        }
    }

    async function finishTrip(tripId, onDone) {
        try {
            const res = await fetch(`${_getApiBaseUrl()}/api/passenger-trips/${encodeURIComponent(tripId)}/finish`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ fleetId: _getActiveFleetId() })
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo finalizar el viaje');
            Components.showToast('Viaje finalizado. La selfie del pasajero dejó de mostrarse.', 'info');
            if (typeof onDone === 'function') onDone();
            if (document.getElementById('passengersAdminList')) {
                await loadAdminPassengers();
            }
            const driverBox = document.getElementById('driverAssignedPassengerBox');
            if (driverBox) driverBox.innerHTML = '';
        } catch (err) {
            Components.showToast(err.message || 'Error finalizando viaje', 'danger');
        }
    }

    // =====================================================
    // 3. WIDGET CONDUCTOR (SOLO NOMBRE, INSIGNIA Y SELFIE EN VIAJE ACTIVO)
    // =====================================================
    async function hydrateDriverAssignedPassenger(containerId = 'driverAssignedPassengerBox') {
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
            const fleetId = _getActiveFleetId();
            const res = await fetch(`${_getApiBaseUrl()}/api/driver/active-passenger?fleetId=${encodeURIComponent(fleetId)}&driverId=${encodeURIComponent(driverId)}`);
            const data = await res.json();
            if (!res.ok || !data.ok || !data.hasActiveTrip || !data.passenger) {
                container.innerHTML = '';
                return;
            }

            const p = data.passenger;
            const trip = data.trip || {};
            const badge = p.cliente_seguro
                ? `<span style="display:inline-flex; align-items:center; gap:4px; background:rgba(16,185,129,0.18); color:#34d399; border:1px solid rgba(16,185,129,0.45); padding:3px 10px; border-radius:999px; font-size:0.75rem; font-weight:800;">Cliente Seguro ✅</span>`
                : `<span style="display:inline-flex; align-items:center; gap:4px; background:rgba(245,158,11,0.18); color:#fbbf24; border:1px solid rgba(245,158,11,0.45); padding:3px 10px; border-radius:999px; font-size:0.75rem; font-weight:800;">Verificación en revisión</span>`;

            const selfieHtml = (p.autoriza_selfie_chofer && p.selfie)
                ? `<img src="${_escape(p.selfie)}" alt="Selfie pasajero" style="width:72px; height:72px; border-radius:50%; object-fit:cover; border:2px solid #34d399; flex-shrink:0;">`
                : `<div style="width:72px; height:72px; border-radius:50%; background:var(--bg-tertiary); display:flex; align-items:center; justify-content:center; font-size:1.8rem; flex-shrink:0;">🙋</div>`;

            container.innerHTML = `
                <div class="card" style="margin-bottom:var(--space-4); border:1px solid rgba(16,185,129,0.4); background:linear-gradient(135deg, rgba(16,185,129,0.08), rgba(15,23,42,0.03));">
                    <div style="display:flex; align-items:center; gap:14px;">
                        ${selfieHtml}
                        <div style="flex:1; min-width:0;">
                            <div style="font-size:0.72rem; text-transform:uppercase; letter-spacing:0.5px; color:var(--text-tertiary); font-weight:700;">Pasajero Asignado (Viaje Activo)</div>
                            <div style="font-size:1.1rem; font-weight:800; color:var(--text-primary); margin:2px 0;">${_escape(p.nombre)}</div>
                            ${badge}
                            ${trip.origen || trip.destino ? `<div style="font-size:0.78rem; color:var(--text-secondary); margin-top:6px;">📍 ${_escape(trip.origen || 'Origen')} → ${_escape(trip.destino || 'Destino')}</div>` : ''}
                        </div>
                    </div>
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:10px; padding-top:8px; border-top:1px solid var(--border-color);">
                        <span style="font-size:0.72rem; color:var(--text-tertiary);">Selfie visible solo durante el viaje activo</span>
                        <button type="button" class="btn btn-secondary btn-sm" onclick="PassengersModule.finishTrip('${_escape(trip.id)}')">
                            ✅ Finalizar Viaje
                        </button>
                    </div>
                </div>
            `;
        } catch (_) {
            container.innerHTML = '';
        }
    }

    return {
        renderRegister,
        submitRegister,
        handleRegisterPhoto,
        removeRegisterPhoto,
        onAuthCheckboxChange,
        renderAdmin,
        loadAdminPassengers,
        setFilter,
        inspectPhotos,
        updateStatus,
        openAssignTripModal,
        confirmAssignTrip,
        finishTrip,
        hydrateDriverAssignedPassenger
    };
})();
