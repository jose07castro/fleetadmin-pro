/* ============================================
   FleetAdmin Pro — Componentes UI Reutilizables
   ============================================ */

const Components = (() => {

    // Helper: escapar valores para insertar de forma segura en atributos HTML (value="...")
    // Previene que comillas, &, < en datos del usuario rompan el HTML en móviles
    function escapeHTML(str) {
        if (str === null || str === undefined) return '';
        return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    // --- Layout principal con sidebar ---
    function renderLayout(content, activeRoute) {
        const user = Auth.getUser();
        const role = Auth.getRole();

        return `
            <div class="app-layout route-${activeRoute}">
                ${renderSidebar(activeRoute, user, role)}
                <div class="sidebar-overlay" id="sidebarOverlay"></div>
                <div class="app-main">
                    ${renderHeader(activeRoute)}
                    ${renderActiveShiftAdminBanner()}
                    <div id="announcement-banner"></div>
                    <div class="app-content" id="pageContent">
                        ${content}
                    </div>
                </div>
                ${renderMobileBottomNav(activeRoute, role)}
            </div>
        `;
    }

    function renderActiveShiftAdminBanner() {
        if (typeof Auth === 'undefined' || !Auth.isLoggedIn() || !Auth.hasAdminCapability()) return '';
        if (Auth.getActiveView() !== 'admin') return '';
        const hasShift = _isDriverShiftExitLocked('driver');
        if (!hasShift) return '';

        return `
            <div class="active-shift-admin-banner" id="activeShiftAdminBanner">
                <div class="active-shift-admin-banner-info">
                    <span class="active-shift-pulse-dot"></span>
                    <span><strong>Turno activo en curso</strong> <span class="active-shift-banner-sub">— Cronómetro y GPS corriendo en segundo plano</span></span>
                </div>
                <button class="active-shift-return-btn" onclick="Auth.switchActiveView('driver')">
                    🚗 Volver a mi Turno
                </button>
            </div>
        `;
    }

    function _isDriverShiftExitLocked(role) {
        const isDriverOrDual = role === 'driver' || (typeof Auth !== 'undefined' && typeof Auth.hasDriverCapability === 'function' && Auth.hasDriverCapability());
        if (!isDriverOrDual) return false;
        if (typeof App !== 'undefined' && typeof App.isDriverShiftLocked === 'function') {
            return App.isDriverShiftLocked();
        }
        const state = localStorage.getItem('active_shift_state');
        const status = localStorage.getItem('active_shift_status');
        if (state === 'false' || status === 'FINALIZADO_TURNO') return false;
        const shiftId = localStorage.getItem('active_shift_id');
        const hasValidId = Boolean(shiftId && shiftId !== 'null' && shiftId !== 'undefined' && String(shiftId).trim() !== '');
        return state === 'true' || hasValidId;
    }

    // --- Sidebar de navegación ---
    function renderSidebar(activeRoute, user, role) {
        const navItems = getNavItems(role);
        const shiftExitLocked = _isDriverShiftExitLocked(role);
        const canSwitchDual = typeof Auth !== 'undefined' && Auth.hasAdminCapability() && Auth.isDualRole();
        const currentView = typeof Auth !== 'undefined' ? Auth.getActiveView() : role;
        const canPinUnlock = typeof Auth !== 'undefined' && !Auth.hasAdminCapability() && Auth.isUserDriverEligible(user);

        return `
            <aside class="app-sidebar" id="sidebar">
                <div class="sidebar-header">
                    <div class="sidebar-logo" ${canPinUnlock ? 'onclick="Auth.promptAdminPinSwitch()" title="Acceso Administrador (PIN)" style="cursor:pointer;"' : ''}>
                        <img src="assets/sidebar-banner.png" class="sidebar-logo-img" alt="Punto Alertas Branding">
                    </div>
                </div>
                <div class="sidebar-scrollable" id="sidebarScrollable">
                    <nav class="sidebar-nav">
                        ${canSwitchDual ? `
                            <div class="nav-item view-switch-sidebar-btn" onclick="document.getElementById('sidebar')?.classList.remove('open'); document.getElementById('sidebarOverlay')?.classList.remove('active'); Auth.switchActiveView('${currentView === 'admin' ? 'driver' : 'admin'}')" style="margin-bottom: var(--space-3); background: ${currentView === 'admin' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(99, 102, 241, 0.16)'}; border: 1px solid ${currentView === 'admin' ? 'rgba(16, 185, 129, 0.4)' : 'rgba(99, 102, 241, 0.45)'}; color: ${currentView === 'admin' ? '#34d399' : '#a5b4fc'}; font-weight: 700; border-radius: var(--radius-md);">
                                <span class="nav-icon">${currentView === 'admin' ? '🚗' : '⚙️'}</span>
                                <span>${currentView === 'admin' ? 'Cambiar a Modo Chofer' : 'Cambiar a Modo Admin'}</span>
                            </div>
                        ` : ''}
                        <div class="nav-section-title">${I18n.t('nav_operations')}</div>
                        ${navItems.filter(n => n.section === 'ops').map(item => {
                            if (item.route === 'apply') {
                                return `<div class="nav-item apply-mobile-btn" onclick="Router.navigate('${item.route}')" style="display:flex !important; visibility:visible !important; opacity:1 !important; margin: var(--space-4) 0; padding: var(--space-3); width: 100% !important; background: rgba(16, 185, 129, 0.15); border: 2px solid #10b981; color: #10b981; border-radius: var(--radius-lg); justify-content: center; align-items: center; font-weight: 700; font-size: 1.1rem; box-sizing: border-box;">
                                    <span style="font-size: 1.3rem; margin-right: 8px;">${item.icon}</span>
                                    <span>${I18n.t(item.label)}</span>
                                </div>`;
                            }
                            return `<div class="nav-item ${activeRoute === item.route ? 'active' : ''}" onclick="Router.navigate('${item.route}')">
                                <span class="nav-icon">${item.icon}</span>
                                <span>${I18n.t(item.label)}</span>
                            </div>`;
                        }).join('')}

                        <div class="nav-section-title">${I18n.t('nav_management')}</div>
                        ${navItems.filter(n => n.section === 'mgmt').map(item => {
                            if (item.route === 'apply') {
                                return `<div class="nav-item apply-mobile-btn" onclick="Router.navigate('${item.route}')" style="display:flex !important; visibility:visible !important; opacity:1 !important; margin: var(--space-4) 0; padding: var(--space-3); width: 100% !important; background: rgba(16, 185, 129, 0.15); border: 2px solid #10b981; color: #10b981; border-radius: var(--radius-lg); justify-content: center; align-items: center; font-weight: 700; font-size: 1.1rem; box-sizing: border-box;">
                                    <span style="font-size: 1.3rem; margin-right: 8px;">${item.icon}</span>
                                    <span>${I18n.t(item.label)}</span>
                                </div>`;
                            }
                            return `<div class="nav-item ${activeRoute === item.route ? 'active' : ''}" onclick="Router.navigate('${item.route}')">
                                <span class="nav-icon">${item.icon}</span>
                                <span>${I18n.t(item.label)}</span>
                            </div>`;
                        }).join('')}
                        ${role === 'owner' ? `<div class="nav-item" onclick="document.getElementById('sidebar')?.classList.remove('open'); document.getElementById('sidebarOverlay')?.classList.remove('active'); (typeof SettingsModule !== 'undefined' ? SettingsModule.showReportModal() : Router.loadModule('settings').then(() => SettingsModule.showReportModal()))">
                                <span class="nav-icon">🚩</span>
                                <span>Veraz de Conductores</span>
                            </div>` : ''}
                    </nav>
                    <div class="sidebar-footer">
                        <div class="nav-item" onclick="Components.showSuggestionModal()" style="margin-bottom: var(--space-2); background: rgba(99, 102, 241, 0.12); border: 1px solid rgba(99, 102, 241, 0.35); color: #818cf8; border-radius: var(--radius-md); font-weight: 700; display: flex; align-items: center; cursor: pointer;">
                            <span class="nav-icon" style="color: #818cf8; margin-right: 8px;">💡</span>
                            <span>Sugerencia Desarrollador</span>
                        </div>
                        <div class="nav-item" onclick="Components.showDonationModal()" style="margin-bottom: var(--space-3); background: rgba(255, 193, 7, 0.08); border: 1px solid rgba(255, 193, 7, 0.3); color: #ffc107; border-radius: var(--radius-md); font-weight: 700; display: flex; align-items: center; cursor: pointer;">
                            <span class="nav-icon" style="color: #ffc107; margin-right: 8px;">💝</span>
                            <span>Colaborar App</span>
                        </div>
                        <div class="sidebar-user">
                            ${user?.profilePhoto
                    ? `<img src="${user.profilePhoto}" style="width:36px;height:36px;border-radius:50%;object-fit:cover;flex-shrink:0;">`
                    : `<div class="sidebar-user-avatar">${(user?.name || 'U')[0].toUpperCase()}</div>`
                }
                            <div class="sidebar-user-info">
                                <div class="sidebar-user-name">${user?.name || ''}</div>
                                <div class="sidebar-user-role">${I18n.t('role_' + role)}</div>
                            </div>
                        </div>
                        ${shiftExitLocked ? `
                        <div class="nav-item" onclick="if(typeof App!=='undefined'&&App.showShiftExitBlockedModal)App.showShiftExitBlockedModal();" title="Turno activo en curso: Debes finalizar el turno formalmente para salir" style="margin-top: var(--space-2); opacity: 0.5; cursor: not-allowed; background: rgba(239, 68, 68, 0.08); border: 1px dashed rgba(239, 68, 68, 0.35); border-radius: var(--radius-md);">
                            <span class="nav-icon">🔒</span>
                            <span>Turno activo (Salida bloqueada)</span>
                        </div>
                        ` : `
                        <div class="nav-item" onclick="App.logout()" style="margin-top: var(--space-2);">
                            <span class="nav-icon">🚪</span>
                            <span>${I18n.t('nav_logout')}</span>
                        </div>
                        `}
                    </div>
                </div>
            </aside>
        `;
    }

    // --- Items de navegación según el rol ---
    function getNavItems(role) {
        // v122: Normalizar rol
        const normalizedRole = (role === 'titular') ? 'owner' : role;

        const items = {
            owner: [
                { icon: '📊', label: 'nav_dashboard', route: 'dashboard', section: 'ops' },
                { icon: '🧾', label: 'nav_invoicing', route: 'invoicing', section: 'ops' },
                { icon: '🧪', label: 'nav_alcoholemia', route: 'alcoholemia', section: 'ops' },
                { icon: '💰', label: 'nav_balances', route: 'balances', section: 'ops' },
                { icon: '📈', label: 'nav_vehicle_costs', route: 'vehicle-costs', section: 'ops' },
                { icon: '🚗', label: 'nav_vehicles', route: 'vehicles', section: 'ops' },
                { icon: '📝', label: 'Candidatos', route: 'applicants', section: 'ops' },
                { icon: '🪪', label: 'Pasajeros', route: 'passengers', section: 'ops' },
                { icon: '🚕', label: 'Despacho de Viajes', route: 'dispatch', section: 'ops' },
                { icon: '💵', label: 'Tarifario', route: 'tariff', section: 'ops' },
                { icon: '⏱️', label: 'nav_shifts', route: 'shifts', section: 'ops' },
                { icon: '🤝', label: 'nav_community', route: 'community', section: 'ops' },
                { icon: '🔧', label: 'nav_maintenance', route: 'maintenance', section: 'mgmt' },
                { icon: '🛢️', label: 'nav_oil', route: 'oil', section: 'mgmt' },
                { icon: '🗺️', label: 'nav_gps', route: 'gps', section: 'mgmt' },
            ],
            driver: [
                { icon: '🗺️', label: 'nav_gps', route: 'gps', section: 'ops' },
                { icon: '⏱️', label: 'nav_shifts', route: 'shifts', section: 'ops' },
                { icon: '🧾', label: 'nav_invoicing', route: 'invoicing', section: 'ops' },
                { icon: '🛢️', label: 'nav_oil', route: 'oil', section: 'ops' },
                { icon: '🤝', label: 'nav_community', route: 'community', section: 'ops' },
                { icon: '🪪', label: 'app_apply_btn', route: 'apply', section: 'ops' },
            ],
            mechanic: [
                { icon: '🔧', label: 'nav_maintenance', route: 'maintenance', section: 'ops' },
                { icon: '🤝', label: 'nav_community', route: 'community', section: 'ops' },
                { icon: '🪪', label: 'app_apply_btn', route: 'apply', section: 'ops' }
            ],
            passenger: [
                { icon: '🚕', label: 'Pedir Viaje', route: 'passenger-ride', section: 'ops' },
                { icon: '📋', label: 'Mis Viajes', route: 'passenger-trips', section: 'ops' },
                { icon: '⚙️', label: 'nav_settings', route: 'settings', section: 'mgmt' }
            ]
        };
        return items[normalizedRole] || [];
    }

    // --- Mobile bottom navigation bar ---
    function renderMobileBottomNav(activeRoute, role) {
        // v122: Normalizar rol para que 'titular' use los mismos items que 'owner'
        const normalizedRole = (role === 'titular') ? 'owner' : role;
        
        const mobileItems = {
            owner: [
                { icon: '📊', label: 'Panel', route: 'dashboard' },
                { icon: '🧾', label: 'Facturar', route: 'invoicing' },
                { icon: '💰', label: 'Balances', route: 'balances' },
                { icon: '⏱️', label: 'Turnos', route: 'shifts' },
                { icon: '🗺️', label: 'Mapa', route: 'gps' },
                { icon: '🚪', label: 'Salir', route: '__logout__' }
            ],
            driver: [
                { icon: '🗺️', label: 'Mapa', route: 'gps' },
                { icon: '⏱️', label: 'Turnos', route: 'shifts' },
                { icon: '🧾', label: 'Facturar', route: 'invoicing' },
                { icon: '🛢️', label: 'Aceite', route: 'oil' },
                { icon: '🤝', label: 'Comunidad', route: 'community' },
                { icon: '🚪', label: 'Salir', route: '__logout__' }
            ],
            mechanic: [
                { icon: '🔧', label: 'Taller', route: 'maintenance' },
                { icon: '🤝', label: 'Comunidad', route: 'community' },
                { icon: '🪪', label: 'Postular', route: 'apply' },
                { icon: '🚪', label: 'Salir', route: '__logout__' }
            ],
            passenger: [
                { icon: '🚕', label: 'Pedir Viaje', route: 'passenger-ride' },
                { icon: '📋', label: 'Mis Viajes', route: 'passenger-trips' },
                { icon: '⚙️', label: 'Ajustes', route: 'settings' },
                { icon: '🚪', label: 'Salir', route: '__logout__' }
            ]
        };
        const shiftExitLocked = _isDriverShiftExitLocked(normalizedRole);
        const items = (mobileItems[normalizedRole] || []).filter(item => {
            // Ocultar opción "Salir" en interfaz móvil mientras el chofer tenga un turno activo en curso
            if (shiftExitLocked && item.route === '__logout__') return false;
            return true;
        });

        return `
            <nav class="mobile-bottom-nav">
                ${items.map(item => {
                    if (item.route === '__logout__') {
                        return `
                        <div class="mobile-nav-item mobile-nav-logout" 
                             onclick="App.logout()">
                            <span class="mobile-nav-icon">${item.icon}</span>
                            <span class="mobile-nav-label">${item.label}</span>
                        </div>`;
                    }
                    return `
                    <div class="mobile-nav-item ${activeRoute === item.route ? 'active' : ''}" 
                         onclick="Router.navigate('${item.route}')"
                         ${item.route === 'apply' ? 'style="display:flex !important; visibility:visible !important; opacity:1 !important;"' : ''}>
                        <span class="mobile-nav-icon">${item.icon}</span>
                        <span class="mobile-nav-label">${item.label}</span>
                    </div>`;
                }).join('')}
            </nav>
        `;
    }

    // --- Voice Alert Floating Action Button (drivers only, mobile) ---
    function renderVoiceAlertFab() {
        return `
            <button class="voice-alert-fab" onclick="VoiceAlertModule.showRecordModal()" title="Reportar Alerta de Voz">
                🎤
            </button>
        `;
    }

    // --- Botón fijo de cambio Chofer ↔ Administrador (Rol Dual) ---
    function renderViewSwitchButton(extraClass = '') {
        if (typeof Auth === 'undefined' || !Auth.isLoggedIn() || !Auth.hasAdminCapability()) return '';
        if (!Auth.isDualRole()) return '';
        const view = Auth.getActiveView();
        if (view === 'driver') {
            return `
                <button class="view-switch-pill view-switch-to-admin ${extraClass}"
                    onclick="Auth.switchActiveView('admin')"
                    title="Ir al Panel de Administrador sin cerrar sesión ni finalizar tu turno">
                    ⚙️ <span class="view-switch-label">Modo Admin</span>
                </button>
            `;
        }
        return `
            <button class="view-switch-pill view-switch-to-driver ${extraClass}"
                onclick="Auth.switchActiveView('driver')"
                title="Pasar a Vista Chofer sin cerrar sesión">
                🚗 <span class="view-switch-label">Modo Chofer</span>
            </button>
        `;
    }

    // --- Header ---
    function renderHeader(activeRoute) {
        const titles = {
            dashboard: 'nav_dashboard',
            invoicing: 'nav_invoicing',
            alcoholemia: 'nav_alcoholemia',
            balances: 'nav_balances',
            'vehicle-costs': 'nav_vehicle_costs',
            vehicles: 'nav_vehicles',
            shifts: 'nav_shifts',
            maintenance: 'nav_maintenance',
            mechanic: 'nav_mechanic',
            oil: 'nav_oil',
            gps: 'nav_gps',
            settings: 'nav_settings',
            community: 'nav_community',
            applicants: 'Candidatos',
            passengers: 'Pasajeros',
            'passenger-ride': 'Pedir Viaje',
            'passenger-trips': 'Mis Viajes',
            dispatch: 'Central de Despacho',
            tariff: 'Tarifario'
        };

        return `
            <header class="app-header">
                <div class="header-left">
                    <button class="header-menu-btn" id="menuBtn" onclick="App.toggleSidebar()">☰</button>
                    <h1 class="header-title">${I18n.t(titles[activeRoute] || 'app_name')}</h1>
                </div>
                <div class="header-right">
                    ${renderViewSwitchButton()}
                    ${renderUnitToggles()}
                </div>
            </header>
        `;
    }

    // --- Toggles de unidades en el header ---
    function renderUnitToggles() {
        const dUnit = Units.getDistanceUnit();
        const vUnit = Units.getVolumeUnit();

        return `
            <div class="toggle-group">
                <button class="toggle-option ${dUnit === 'km' ? 'active' : ''}"
                    onclick="App.setDistanceUnit('km')">KM</button>
                <button class="toggle-option ${dUnit === 'mi' ? 'active' : ''}"
                    onclick="App.setDistanceUnit('mi')">MI</button>
            </div>
            <div class="toggle-group">
                <button class="toggle-option ${vUnit === 'l' ? 'active' : ''}"
                    onclick="App.setVolumeUnit('l')">L</button>
                <button class="toggle-option ${vUnit === 'gal' ? 'active' : ''}"
                    onclick="App.setVolumeUnit('gal')">GAL</button>
            </div>
        `;
    }

    // --- Selector de idioma ---
    function renderLanguageSelector() {
        const langs = I18n.getAvailableLanguages();
        const current = I18n.getLanguage();

        return `
            <div class="toggle-group">
                ${langs.map(l =>
            `<button class="toggle-option ${current === l.code ? 'active' : ''}"
                        onclick="App.setLanguage('${l.code}')">${l.flag} ${l.code.toUpperCase()}</button>`
        ).join('')}
            </div>
        `;
    }

    // --- Modal genérico ---
    // options: { staticBackdrop: boolean, onClose: function }
    //   staticBackdrop = true → clic fuera NO cierra el modal
    //   onClose = fn → el botón ✕ ejecuta fn() en vez de closeModal()
    function showModal(title, bodyHTML, footerHTML = '', options = {}) {
        const prevModal = document.getElementById('activeModal');
        if (prevModal) prevModal.remove();

        const modal = document.createElement('div');
        modal.className = 'modal-overlay';
        modal.id = 'activeModal';

        // Determinar la acción del botón ✕
        const closeButtonId = 'modalCloseBtn_' + Date.now();

        modal.innerHTML = `
            <div class="modal">
                <div class="modal-header">
                    <h3 class="modal-title">${title}</h3>
                    <button class="modal-close" id="${closeButtonId}">✕</button>
                </div>
                <div class="modal-body">${bodyHTML}</div>
                ${footerHTML ? `<div class="modal-footer">${footerHTML}</div>` : ''}
            </div>
        `;

        // Backdrop click: solo si NO es static
        if (!options.staticBackdrop) {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) Components.closeModal();
            });
        }

        document.body.appendChild(modal);

        // Wiring del botón ✕
        const closeBtn = document.getElementById(closeButtonId);
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                if (typeof options.onClose === 'function') {
                    options.onClose();
                } else {
                    Components.closeModal();
                }
            });
        }
    }

    function closeModal() {
        const modal = document.getElementById('activeModal');
        if (modal) modal.remove();
    }

    // --- Notificación toast ---
    function showToast(message, type = 'success') {
        const toast = document.createElement('div');
        toast.className = `alert-banner alert-banner-${type}`;
        toast.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:100005;max-width:400px;box-shadow:var(--shadow-lg);';
        toast.innerHTML = `
            <span class="alert-icon">${type === 'success' ? '✅' : type === 'danger' ? '❌' : '⚠️'}</span>
            <div class="alert-content">${message}</div>
            <button class="alert-close" onclick="this.parentElement.remove()">✕</button>
        `;
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), 4000);
    }

    // --- Componente de captura de foto ---
    // v106: FileReader.readAsDataURL() ELIMINADO
    // Ya no se convierte la imagen a Base64 en memoria.
    // El preview usa URL.createObjectURL (no toca la RAM).
    // La subida real a Storage la hace StorageUtil directamente.
    function renderPhotoCapture(id, label) {
        return `
            <div class="form-group">
                <label class="form-label">${label}</label>
                <div class="photo-capture" id="${id}Wrapper" style="display:flex; flex-direction:column; gap:10px; padding:var(--space-4);">
                    <div style="display:flex; gap:10px;">
                        <!-- Botón para Cámara -->
                        <div style="flex:1; position:relative; border:2px dashed var(--border-color); border-radius:var(--radius-lg); padding:var(--space-4); text-align:center; cursor:pointer;">
                            <input type="file" accept="image/*" capture="environment" id="${id}InputCamera" onchange="Components.handlePhoto('${id}', event, this)" style="position:absolute; inset:0; opacity:0; cursor:pointer; width:100%; height:100%;">
                            <div style="font-size:2rem; margin-bottom:5px;">📷</div>
                            <div style="font-size:var(--font-size-xs); color:var(--text-secondary);">Cámara</div>
                        </div>
                        <!-- Botón para Galería -->
                        <div style="flex:1; position:relative; border:2px dashed var(--border-color); border-radius:var(--radius-lg); padding:var(--space-4); text-align:center; cursor:pointer;">
                            <input type="file" accept="image/*" id="${id}InputGallery" onchange="Components.handlePhoto('${id}', event, this)" style="position:absolute; inset:0; opacity:0; cursor:pointer; width:100%; height:100%;">
                            <div style="font-size:2rem; margin-bottom:5px;">🖼️</div>
                            <div style="font-size:var(--font-size-xs); color:var(--text-secondary);">Galería</div>
                        </div>
                    </div>
                </div>
                <!-- Input principal oculto para compatibilidad con código existente -->
                <input type="hidden" id="${id}Input">
                <div id="${id}Preview" style="display:none;" class="photo-preview">
                    <img id="${id}Img" src="" alt="">
                    <button class="photo-preview-remove" onclick="Components.removePhoto('${id}')">✕</button>
                </div>
            </div>
        `;
    }

    // v106: handlePhoto ya NO usa FileReader.readAsDataURL()
    // Usa URL.createObjectURL para preview ligero (0 bytes en RAM)
    function handlePhoto(id, event) {
        const file = event.target.files[0];
        if (!file) return;

        // Preview ligero sin Base64
        const objectUrl = URL.createObjectURL(file);
        document.getElementById(`${id}Img`).src = objectUrl;
        document.getElementById(`${id}Wrapper`).style.display = 'none';
        document.getElementById(`${id}Preview`).style.display = 'inline-block';

        // Guardar referencia al File para que StorageUtil lo suba después
        const hiddenInput = document.getElementById(`${id}Input`);
        if (hiddenInput) hiddenInput.dataset.file = 'pending';

        console.log(`📷 v106 handlePhoto('${id}'): preview con ObjectURL (0 bytes Base64)`);
    }

    function removePhoto(id) {
        const inputCam = document.getElementById(`${id}InputCamera`);
        if (inputCam) inputCam.value = '';
        const inputGal = document.getElementById(`${id}InputGallery`);
        if (inputGal) inputGal.value = '';
        const inputMain = document.getElementById(`${id}Input`);
        if (inputMain) { inputMain.value = ''; delete inputMain.dataset.file; }
        const img = document.getElementById(`${id}Img`);
        if (img && img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
        if (img) img.src = '';
        document.getElementById(`${id}Wrapper`).style.display = 'flex';
        document.getElementById(`${id}Preview`).style.display = 'none';
    }

    // v106: getPhotoData ya NO devuelve Base64 gigante
    // Devuelve el File original del input para que StorageUtil lo comprima y suba
    function getPhotoData(id) {
        const inputCam = document.getElementById(`${id}InputCamera`);
        const inputGal = document.getElementById(`${id}InputGallery`);
        const file = (inputCam && inputCam.files[0]) || (inputGal && inputGal.files[0]);
        return file || null;
    }

    // --- Estado vacío ---
    function renderEmptyState(icon, text, subText = '', actionBtn = '') {
        return `
            <div class="empty-state">
                <div class="empty-state-icon">${icon}</div>
                <div class="empty-state-text">${text}</div>
                <div class="empty-state-sub">${subText}</div>
                ${actionBtn}
            </div>
        `;
    }

    // --- Confirmación ---
    function confirm(message, onConfirm) {
        const suffix = Date.now() + '_' + Math.floor(Math.random() * 10000);
        const cancelBtnId = 'modalCancelBtn_' + suffix;
        const confirmBtnId = 'modalConfirmBtn_' + suffix;

        showModal(I18n.t('confirm'), `<p>${message}</p>`, `
            <button type="button" class="btn btn-secondary" id="${cancelBtnId}">${I18n.t('cancel')}</button>
            <button type="button" class="btn btn-danger" id="${confirmBtnId}">${I18n.t('confirm')}</button>
        `);

        const cancelBtn = document.getElementById(cancelBtnId);
        if (cancelBtn) {
            cancelBtn.addEventListener('click', () => closeModal());
        }

        const confirmBtn = document.getElementById(confirmBtnId);
        if (confirmBtn) {
            confirmBtn.addEventListener('click', async () => {
                if (confirmBtn.disabled) return;
                confirmBtn.disabled = true;
                const originalText = confirmBtn.textContent;
                confirmBtn.textContent = 'Procesando...';
                try {
                    if (typeof onConfirm === 'function') {
                        await onConfirm();
                    }
                    closeModal();
                } catch (err) {
                    console.error('❌ Error en acción confirmada:', err);
                    confirmBtn.disabled = false;
                    confirmBtn.textContent = originalText;
                    const errMsg = (err && err.message) ? err.message : String(err || 'Error inesperado');
                    showToast('Error: ' + errMsg, 'danger');
                }
            });
        }
    }

    // --- Modal de Colaboración Internacional ---
    function showDonationModal() {
        const alias = "Punto.alertas";
        const bodyHTML = `
            <div style="text-align:center; padding:var(--space-2);">
                <div style="font-size:3.5rem; margin-bottom:var(--space-3); animation: pulseYellow 2s infinite;">💝</div>
                <h3 style="font-size:var(--font-size-xl); font-weight:800; margin-bottom:var(--space-2); color:var(--text-primary);">
                    ¡Apoyá el crecimiento de Punto Alertas!
                </h3>
                <p style="font-size:var(--font-size-sm); color:var(--text-secondary); margin-bottom:var(--space-5); line-height:1.5;">
                    Gracias por apoyar el mantenimiento de Punto Alertas. Tu colaboración ayuda a que el servicio siga creciendo a nivel global.
                </p>

                <div style="background:rgba(255, 193, 7, 0.08); border:1px dashed rgba(255,193,7,0.4); border-radius:var(--radius-lg); padding:var(--space-4); margin-bottom:var(--space-5);">
                    <div style="font-size:var(--font-size-xs); color:var(--text-secondary); font-weight:700; text-transform:uppercase; letter-spacing:1px; margin-bottom:4px;">
                        Alias Personal Pay (Principal)
                    </div>
                    <div style="font-size:22px; font-weight:900; color:#ffc107; text-shadow:0 2px 4px rgba(0,0,0,0.2); margin-bottom:var(--space-3); font-family:monospace;">
                        ${alias}
                    </div>
                    <button class="btn btn-primary" onclick="navigator.clipboard.writeText('${alias}').then(() => { Components.showToast('✅ Alias copiado: ¡Gracias por apoyar el mantenimiento de Punto Alertas. Tu colaboración ayuda a que el servicio siga creciendo a nivel global!', 'success'); })" style="background:#ffc107; border-color:#ffc107; color:#000; font-weight:800; width:100%; display:flex; justify-content:center; align-items:center; gap:8px; border-radius:var(--radius-md);">
                        📋 Copiar Alias
                    </button>
                </div>

                <div style="margin-bottom:var(--space-4);">
                    <div style="font-size:var(--font-size-xs); color:var(--text-secondary); margin-bottom:var(--space-3); font-weight:600;">Montos sugeridos</div>
                    <div style="display:grid; grid-template-columns: repeat(2, 1fr); gap:10px;">
                        <button class="btn" onclick="navigator.clipboard.writeText('${alias}').then(() => { Components.showToast('✅ Alias copiado por $1.000. ¡Muchas gracias!', 'success'); })" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.15); color:#ffffff !important; font-weight:700; display:flex; justify-content:center; align-items:center; border-radius:var(--radius-md); padding:12px; width:100%; font-size:14px; cursor:pointer;">$1.000</button>
                        <button class="btn" onclick="navigator.clipboard.writeText('${alias}').then(() => { Components.showToast('✅ Alias copiado por $3.000. ¡Muchas gracias!', 'success'); })" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.15); color:#ffffff !important; font-weight:700; display:flex; justify-content:center; align-items:center; border-radius:var(--radius-md); padding:12px; width:100%; font-size:14px; cursor:pointer;">$3.000</button>
                        <button class="btn" onclick="navigator.clipboard.writeText('${alias}').then(() => { Components.showToast('✅ Alias copiado por $5.000. ¡Muchas gracias!', 'success'); })" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.15); color:#ffffff !important; font-weight:700; display:flex; justify-content:center; align-items:center; border-radius:var(--radius-md); padding:12px; width:100%; font-size:14px; cursor:pointer;">$5.000</button>
                        <button class="btn" onclick="navigator.clipboard.writeText('${alias}').then(() => { Components.showToast('✅ Alias copiado. ¡Muchas gracias por tu aporte libre!', 'success'); })" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.15); color:#ffffff !important; font-weight:700; display:flex; justify-content:center; align-items:center; border-radius:var(--radius-md); padding:12px; width:100%; font-size:14px; cursor:pointer;">Monto Libre</button>
                    </div>
                </div>
            </div>
        `;
        
        showModal('🤝 Colaboración Internacional', bodyHTML, `
            <button class="btn btn-secondary" onclick="Components.closeModal()" style="width:100%; display:flex; justify-content:center; border-radius:var(--radius-md);">Cerrar</button>
        `);
    }

    // --- Modal de Sugerencia para el Desarrollador ---
    function showSuggestionModal() {
        document.getElementById('sidebar')?.classList.remove('open');
        document.getElementById('sidebarOverlay')?.classList.remove('active');

        const bodyHTML = `
            <div style="padding:var(--space-2);">
                <div style="text-align:center; margin-bottom:var(--space-4);">
                    <div style="font-size:3rem; margin-bottom:var(--space-2);">💡</div>
                    <h3 style="font-size:var(--font-size-lg); font-weight:800; color:var(--text-primary); margin-bottom:4px;">
                        Sugerencia para el Desarrollador
                    </h3>
                    <p style="font-size:var(--font-size-xs); color:var(--text-secondary); line-height:1.4;">
                        Tu mensaje será recibido directamente por el desarrollador de Punto Alertas para implementar mejoras o corregir problemas.
                    </p>
                </div>
                <div style="margin-bottom:var(--space-4);">
                    <label style="display:block; font-size:var(--font-size-xs); color:var(--text-secondary); font-weight:700; margin-bottom:6px; text-transform:uppercase;">
                        Tu idea, mejora o reporte:
                    </label>
                    <textarea id="suggestionInput" rows="5" placeholder="Escribí acá tu sugerencia o reporte en detalle..." style="width:100%; box-sizing:border-box; padding:12px; border-radius:var(--radius-md); background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.18); color:#fff; font-family:inherit; font-size:14px; resize:vertical; outline:none;"></textarea>
                </div>
                <div id="suggestionFeedback" style="font-size:var(--font-size-xs); margin-bottom:var(--space-2); text-align:center; min-height:18px;"></div>
            </div>
        `;

        showModal('💡 Sugerencia al Desarrollador', bodyHTML, `
            <div style="display:flex; flex-direction:column; gap:8px; width:100%;">
                <div style="display:flex; gap:10px; width:100%;">
                    <button class="btn btn-secondary" onclick="Components.closeModal()" style="flex:1;">Cancelar</button>
                    <button class="btn btn-primary" id="btnSubmitSuggestion" onclick="Components.submitSuggestion()" style="flex:2; background:linear-gradient(135deg, #6366f1, #818cf8); border:none; font-weight:700;">
                        🚀 Enviar por Sistema
                    </button>
                </div>
                <button type="button" class="btn" onclick="Components.openWhatsAppSuggestion()" style="width:100%; background:rgba(37,211,102,0.18); border:1px solid #25d366; color:#25d366; font-weight:700; font-size:12px; padding:8px; border-radius:var(--radius-md); display:flex; align-items:center; justify-content:center; gap:6px; cursor:pointer;">
                    💬 Abrir WhatsApp directo con Desarrollador
                </button>
            </div>
        `);
    }

    function openWhatsAppSuggestion() {
        const input = document.getElementById('suggestionInput');
        const msg = input ? input.value.trim() : '';
        const user = (typeof Auth !== 'undefined' && typeof Auth.getUser === 'function' ? Auth.getUser() : null) || {};
        const role = (typeof Auth !== 'undefined' && typeof Auth.getRole === 'function' ? Auth.getRole() : user.role) || 'Usuario';
        const roleLabel = (role === 'owner' || role === 'titular') ? 'Titular' : (role === 'driver' ? 'Chofer' : role);
        const fleetId = typeof Auth !== 'undefined' && typeof Auth.getFleetId === 'function' ? Auth.getFleetId() : '';

        const text = `💡 *SUGERENCIA PUNTO ALERTAS*\n👤 *Usuario:* ${user.name || 'Usuario'} (${roleLabel})\n🚗 *Flota:* ${fleetId || 'General'}\n\n💬 *Mensaje:*\n${msg || 'Hola! Te paso una sugerencia para la app:'}`;
        const waUrl = `https://wa.me/5493415707731?text=${encodeURIComponent(text)}`;
        window.open(waUrl, '_blank');
    }

    async function submitSuggestion() {
        const input = document.getElementById('suggestionInput');
        const feedback = document.getElementById('suggestionFeedback');
        const btn = document.getElementById('btnSubmitSuggestion');
        if (!input || !input.value.trim()) {
            if (feedback) feedback.innerHTML = '<span style="color:#f87171;">⚠️ Por favor escribí un mensaje antes de enviar.</span>';
            return;
        }

        const msg = input.value.trim();
        if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }
        if (feedback) feedback.innerHTML = '<span style="color:#818cf8;">⏳ Enviando tu sugerencia al desarrollador...</span>';

        const user = (typeof Auth !== 'undefined' && typeof Auth.getUser === 'function' ? Auth.getUser() : null) || {};
        const role = (typeof Auth !== 'undefined' && typeof Auth.getRole === 'function' ? Auth.getRole() : user.role) || 'Usuario';
        const roleLabel = (role === 'owner' || role === 'titular') ? 'Titular' : (role === 'driver' ? 'Chofer' : role);
        const fleetId = typeof Auth !== 'undefined' && typeof Auth.getFleetId === 'function' ? Auth.getFleetId() : '';
        const payload = {
            userName: user.name || 'Usuario',
            userRole: roleLabel,
            userPhone: user.phone || 'No registrado',
            fleetName: fleetId,
            message: msg,
            timestamp: Date.now(),
            dateStr: new Date().toLocaleString('es-AR')
        };

        // 1. Guardar de forma inmediata en Firebase Realtime Database (< 200ms)
        let savedInFirebase = false;
        try {
            const db = (typeof firebase !== 'undefined' && firebase.database) ? firebase.database() : (typeof firebaseDB !== 'undefined' ? firebaseDB : null);
            if (db) {
                await db.ref('developer_suggestions').push(payload);
                savedInFirebase = true;
                console.log('✅ [SUGGESTION] Guardada exitosamente en Firebase RTDB');
            }
        } catch (fbErr) {
            console.warn('⚠️ [SUGGESTION] Error guardando directo en Firebase:', fbErr);
        }

        // 2. Disparar notificación API al backend de WhatsApp en segundo plano
        const isNativeOrLocal = window.location.hostname === 'localhost' || 
                                window.location.protocol === 'file:' || 
                                window.location.protocol === 'capacitor:';
        const serverUrl = isNativeOrLocal 
            ? 'https://fleetadmin-web-nueva.onrender.com' 
            : window.location.origin;

        const fetchPromise = (async () => {
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 8000);
                const res = await fetch(`${serverUrl}/api/suggestions`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                    signal: controller.signal
                });
                clearTimeout(timeoutId);
                const data = await res.json();
                return data && data.ok;
            } catch (apiErr) {
                console.warn('⚠️ [SUGGESTION] API Render no respondió a tiempo:', apiErr.message);
                return false;
            }
        })();

        if (savedInFirebase) {
            closeModal();
            showToast('✅ ¡Sugerencia enviada al desarrollador con éxito! Muchas gracias.', 'success');
        } else {
            const ok = await fetchPromise;
            if (ok) {
                closeModal();
                showToast('✅ ¡Sugerencia enviada al desarrollador con éxito! Muchas gracias.', 'success');
            } else {
                if (feedback) feedback.innerHTML = '<span style="color:#f87171;">⚠️ No se pudo enviar por conexión. Probá con el botón de WhatsApp abajo.</span>';
                if (btn) { btn.disabled = false; btn.textContent = 'Reintentar'; }
            }
        }
    }

    function getVersionBadge(version) {
        if (!version || version === 'Desconocida') {
            return `<span class="badge" style="background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3); color: #f87171; font-weight: 600; font-size: 11px;">⚠️ Sin versión</span>`;
        }
        
        const verClean = version.replace('v', '').trim();
        const parts = verClean.split('.').map(Number);
        const major = parts[0] || 0;
        const minor = parts[1] || 0;
        const patch = parts[2] || 0;
        
        let isOld = false;
        let isVeryOld = false;
        
        if (major < 1) {
            isVeryOld = true;
        } else if (major === 1) {
            if (minor < 2) {
                isVeryOld = true;
            } else if (minor === 2) {
                if (patch < 38) {
                    isOld = true;
                }
                if (patch < 30) {
                    isVeryOld = true;
                }
            }
        }
        
        if (isVeryOld) {
            return `<span class="badge" style="background: rgba(239, 68, 68, 0.15); border: 1px solid #ef4444; color: #f87171; font-weight: 700; font-size: 11px;" title="Versión crítica — Actualización obligatoria requerida">🔴 ${version}</span>`;
        } else if (isOld) {
            return `<span class="badge" style="background: rgba(234, 179, 8, 0.15); border: 1px solid #eab308; color: #facc15; font-weight: 700; font-size: 11px;" title="Versión vieja — Se recomienda actualizar">🟡 ${version}</span>`;
        } else {
            return `<span class="badge" style="background: rgba(16, 185, 129, 0.15); border: 1px solid #10b981; color: #34d399; font-weight: 700; font-size: 11px;" title="Versión actualizada">🟢 ${version}</span>`;
        }
    }

    return {
        renderLayout, renderSidebar, renderHeader, renderUnitToggles,
        renderViewSwitchButton, renderActiveShiftAdminBanner,
        renderLanguageSelector, showModal, closeModal, showToast,
        renderPhotoCapture, handlePhoto, removePhoto, getPhotoData,
        renderEmptyState, confirm, escapeHTML, showDonationModal,
        showSuggestionModal, submitSuggestion, openWhatsAppSuggestion,
        getVersionBadge
    };
})();
