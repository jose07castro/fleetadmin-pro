/* ============================================
   FleetAdmin Pro — Router (SPA)
   Navegación entre módulos sin recargar la página
   ============================================ */

const Router = (() => {
    let currentRoute = null;

    // Mapa de rutas a archivos para Lazy Loading
    const modulePaths = {
        radar: 'js/modules/radar-v126.js',
        login: 'js/modules/login.js',
        dashboard: 'js/modules/dashboard.js',
        vehicles: 'js/modules/vehicles.js',
        shifts: 'js/modules/shifts.js',
        maintenance: 'js/modules/maintenance.js',
        oil: 'js/modules/maintenance.js',
        gps: 'js/modules/gps.js',
        settings: 'js/modules/settings.js',
        community: 'js/modules/community.js',
        applicants: 'js/modules/applicants.js',
        passengers: 'js/modules/passengers.js',
        'passenger-ride': 'js/modules/passenger-rides.js',
        'passenger-trips': 'js/modules/passenger-rides.js',
        dispatch: 'js/modules/dispatch.js',
        tariff: 'js/modules/dispatch.js',
        balances: 'js/modules/balances.js',
        'vehicle-costs': 'js/modules/vehicle-costs.js',
        invoicing: 'js/modules/invoicing.js',
        alcoholemia: 'js/modules/alcoholemia.js'
    };

    // Función auxiliar para importar scripts de forma asíncrona
    function _loadModuleScript(path) {
        return new Promise((resolve, reject) => {
            const existingScript = document.querySelector(`script[src^="${path}"]`);
            if (existingScript) {
                existingScript.remove(); // Remover el script viejo inyectado para forzar la recarga del archivo actualizado
            }
            const script = document.createElement('script');
            script.src = `${path}?v=271_${Date.now()}`;
            script.onload = resolve;
            script.onerror = reject;
            document.body.appendChild(script);
        });
    }

    const routes = {
        login: async () => { await _loadModuleScript(modulePaths.login); return LoginModule.render() },
        dashboard: async () => { await _loadModuleScript(modulePaths.dashboard); return DashboardModule.render() },
        vehicles: async () => { await _loadModuleScript(modulePaths.vehicles); return VehiclesModule.render() },
        shifts: async () => { await _loadModuleScript(modulePaths.shifts); return ShiftsModule.render() },
        maintenance: async () => { await _loadModuleScript(modulePaths.maintenance); return MaintenanceModule.render() },
        oil: async () => { await _loadModuleScript(modulePaths.oil); return OilModule.render() },
        gps: async () => { await _loadModuleScript(modulePaths.gps); return GPSModule.render() },
        settings: async () => { await _loadModuleScript(modulePaths.settings); return SettingsModule.render() },
        community: async () => { await _loadModuleScript(modulePaths.community); return CommunityModule.render() },
        balances: async () => { await _loadModuleScript(modulePaths.balances); return BalancesModule.render() },
        'vehicle-costs': async () => { await _loadModuleScript(modulePaths['vehicle-costs']); return VehicleCostsModule.render() },
        invoicing: async () => { await _loadModuleScript(modulePaths.invoicing); return InvoicingModule.render() },
        alcoholemia: async () => { await _loadModuleScript(modulePaths.alcoholemia); return AlcoholemiaModule.render() },
        'complete-profile': async () => { await _loadModuleScript(modulePaths.settings); return SettingsModule.renderCompleteProfile() },
        apply: async () => { await _loadModuleScript(modulePaths.applicants); return ApplicantsModule.renderApply() },
        applicants: async () => { await _loadModuleScript(modulePaths.applicants); return ApplicantsModule.renderAdmin() },
        'passenger-register': async () => { await _loadModuleScript(modulePaths.passengers); return PassengersModule.renderRegister() },
        passengers: async () => { await _loadModuleScript(modulePaths.passengers); return PassengersModule.renderAdmin() },
        dispatch: async () => { await _loadModuleScript(modulePaths.dispatch); return DispatchModule.renderDispatchAdmin() },
        tariff: async () => { await _loadModuleScript(modulePaths.tariff); return DispatchModule.renderTariffAdmin() },
        'passenger-ride': async () => {
            await _loadModuleScript(modulePaths['passenger-ride']);
            setTimeout(() => { if (typeof PassengerRidesModule !== 'undefined') PassengerRidesModule.loadRideRequest(); }, 40);
            return PassengerRidesModule.renderRideRequest();
        },
        'passenger-trips': async () => {
            await _loadModuleScript(modulePaths['passenger-trips']);
            setTimeout(() => { if (typeof PassengerRidesModule !== 'undefined') PassengerRidesModule.loadHistory(); }, 40);
            return PassengerRidesModule.renderHistory();
        },
    };

    async function navigate(route) {
        // Bloqueo de salida/login para Chofer con turno activo ('IN_PROGRESS')
        if (route === 'login' && typeof App !== 'undefined' && typeof App.isDriverShiftLocked === 'function' && App.isDriverShiftLocked()) {
            App.showShiftExitBlockedModal();
            if (currentRoute && currentRoute !== 'login') {
                return;
            }
            route = 'shifts';
        }

        // Si no está logueado, forzar login
        if (!Auth.isLoggedIn() && route !== 'login' && route !== 'apply' && route !== 'passenger-register') {
            route = 'login';
        }

        // Verificar permisos
        if (route !== 'login' && route !== 'apply' && route !== 'passenger-register' && route !== 'complete-profile' && !Auth.canAccess(route)) {
            const defaultRoutes = {
                owner: 'dashboard',
                driver: 'shifts',
                mechanic: 'maintenance',
                passenger: 'passenger-ride'
            };
            route = defaultRoutes[Auth.getRole()] || 'login';
        }

        // Bloqueo/Desbloqueo inteligente de perfil para conductores
        // Si el perfil está incompleto, fuerza 'complete-profile'. 
        // Si está completo y el usuario está en 'complete-profile', lo libera al Default Route.
        if (Auth.isLoggedIn() && Auth.isDriver() && !(typeof Auth.hasAdminCapability === 'function' && Auth.hasAdminCapability()) && route !== 'login' && route !== 'apply' && route !== 'passenger-register') {
            Auth.isProfileComplete().then(profileOk => {
                if (!profileOk) {
                    if (Router.getCurrentRoute() !== 'complete-profile') {
                        console.log('🚀 Router: Perfil incompleto detected, redireccionando a completar...');
                        Router.navigate('complete-profile');
                    }
                } else {
                    if (route === 'complete-profile') {
                        console.log('🚀 Router: Perfil completo detected, rompiendo bucle y redirigiendo...');
                        Router.navigate(Router.getDefaultRoute());
                    }
                }
            }).catch(() => { /* error de red, no bloquear */ });
        }

        // Cleanup previous module if needed
        if (currentRoute === 'community' && route !== 'community') {
            if (typeof CommunityModule !== 'undefined' && typeof CommunityModule.cleanup === 'function') {
                CommunityModule.cleanup();
            }
        }
        if (currentRoute === 'gps' && route !== 'gps') {
            if (typeof GPSModule !== 'undefined' && typeof GPSModule.cleanup === 'function') {
                GPSModule.cleanup();
            }
        }
        if (currentRoute === 'alcoholemia' && route !== 'alcoholemia') {
            if (typeof AlcoholemiaModule !== 'undefined' && typeof AlcoholemiaModule.cleanup === 'function') {
                AlcoholemiaModule.cleanup();
            }
        }
        if (currentRoute === 'vehicles' && route !== 'vehicles') {
            if (typeof VehiclesModule !== 'undefined' && typeof VehiclesModule.cleanup === 'function') {
                VehiclesModule.cleanup();
            }
        }
        if (currentRoute === 'passenger-ride' && route !== 'passenger-ride') {
            if (typeof PassengerRidesModule !== 'undefined' && typeof PassengerRidesModule.cleanup === 'function') {
                PassengerRidesModule.cleanup();
            }
        }

        currentRoute = route;

        // Cerrar sidebar en móvil
        const sidebar = document.getElementById('sidebar');
        if (sidebar) sidebar.classList.remove('open');
        const overlay = document.getElementById('sidebarOverlay');
        if (overlay) overlay.classList.remove('active');

        // Renderizar la ruta — cada módulo hace su propio fetch y devuelve HTML completo
        const app = document.getElementById('app');
        if (routes[route]) {
            try {
                const content = await routes[route]();
                // Guard: si el módulo devuelve undefined/null/empty, mostrar error
                if (!content && route !== 'login' && route !== 'apply') {
                    throw new Error('El módulo no devolvió contenido');
                }
                if (route === 'login' || route === 'apply' || route === 'passenger-register' || route === 'complete-profile') {
                    app.innerHTML = content;
                    if (route === 'login') {
                        if (typeof LoginModule !== 'undefined' && typeof LoginModule.init === 'function') {
                            setTimeout(() => {
                                try { LoginModule.init(); } catch(e) { console.error('Login init error:', e); }
                            }, 50);
                        }
                    }
                } else {
                    app.innerHTML = Components.renderLayout(content, route);
                    // Reactivar el sidebar overlay para móvil
                    setupMobileMenu();
                    if (typeof App !== 'undefined' && typeof App.armShiftBackLock === 'function') {
                        App.armShiftBackLock();
                    }
                }
                // Iniciar listener de anuncios (para todos los roles)
                if (typeof AnnouncementModule !== 'undefined') {
                    setTimeout(() => AnnouncementModule.startListening(), 100);
                }
            } catch (renderError) {
                console.error('🔴 Router: Error renderizando ruta "' + route + '":', renderError);
                // NUNCA dejar pantalla en blanco — mostrar error con retry
                app.innerHTML = `
                    <div style="min-height:100vh; display:flex; align-items:center; justify-content:center; background:rgba(15,23,42,0.95);">
                        <div style="text-align:center; padding:2rem; max-width:400px;">
                            <div style="font-size:3rem; margin-bottom:1rem;">⚠️</div>
                            <h2 style="color:#f1f5f9; margin-bottom:0.5rem;">Error de Carga</h2>
                            <p style="color:#ef4444; margin-bottom:1rem; font-size:0.9rem; font-weight:bold;">${renderError.message || renderError}</p>
                            <button onclick="Router.navigate('${route}')" style="background:linear-gradient(135deg,#6366f1,#06b6d4); color:white; border:none; padding:12px 24px; border-radius:12px; font-size:1rem; font-weight:600; cursor:pointer; margin-right:8px;">🔄 Reintentar</button>
                            ${(typeof App !== 'undefined' && typeof App.isDriverShiftLocked === 'function' && App.isDriverShiftLocked()) ? '' : `<button onclick="Router.navigate('login')" style="background:#334155; color:#f1f5f9; border:1px solid #475569; padding:12px 24px; border-radius:12px; font-size:1rem; font-weight:600; cursor:pointer;">🚪 Ir a Login</button>`}
                        </div>
                    </div>`;
            }
        }
    }

    function getCurrentRoute() {
        return currentRoute;
    }

    function getDefaultRoute() {
        const role = Auth.getRole();
        const defaults = {
            owner: 'dashboard',
            driver: 'shifts',
            mechanic: 'maintenance',
            passenger: 'passenger-ride'
        };
        return defaults[role] || 'login';
    }

    function setupMobileMenu() {
        const overlay = document.getElementById('sidebarOverlay');
        if (overlay) {
            overlay.onclick = () => {
                document.getElementById('sidebar')?.classList.remove('open');
                overlay.classList.remove('active');
            };
        }
    }

    async function loadModule(name) {
        if (modulePaths[name]) {
            await _loadModuleScript(modulePaths[name]);
        }
    }

    return { navigate, getCurrentRoute, getDefaultRoute, loadModule };
})();
