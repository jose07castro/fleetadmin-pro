/* ============================================
   FleetAdmin Pro — Módulo de Vehículos
   CRUD de vehículos con odómetro, estado y RTO/VTV
   ============================================ */

const VehiclesModule = (() => {
    const CAR_CATALOG_ARG = [
        "Baic Senova (5p)", "Baic X25 (5p)", "Baic X35 (5p)", "Baic X55 (5p)",
        "Changan CS15 (5p)", "Changan CS35 (5p)",
        "Chery Arrizo 5 (4p)", "Chery Fulwin (5p)", "Chery QQ (5p)", "Chery Tiggo 2 (5p)", "Chery Tiggo 3 (5p)", "Chery Tiggo 4 (5p)", "Chery Tiggo 5 (5p)", "Chery Tiggo 8 (5p)",
        "Chevrolet Aveo (4p)", "Chevrolet Classic (4p)", "Chevrolet Cobalt (4p)", "Chevrolet Corsa (4p)", "Chevrolet Corsa II (5p)", "Chevrolet Cruze (4p)", "Chevrolet Cruze (5p)", "Chevrolet Equinox (5p)", "Chevrolet Onix (5p)", "Chevrolet Onix Plus (4p)", "Chevrolet Prisma (4p)", "Chevrolet S10 (4p)", "Chevrolet Spin (5p)", "Chevrolet Tracker (5p)",
        "Citroën Berlingo (5p)", "Citroën C3 (5p)", "Citroën C3 Aircross (5p)", "Citroën C4 Cactus (5p)", "Citroën C4 Lounge (4p)", "Citroën C4 Sedan (4p)",
        "DFSK Glory 580 (5p)",
        "FAW X40 (5p)",
        "Fiat Argo (5p)", "Fiat Cronos (4p)", "Fiat Fastback (5p)", "Fiat Grand Siena (4p)", "Fiat Mobi (5p)", "Fiat Palio (5p)", "Fiat Pulse (5p)", "Fiat Punto (5p)", "Fiat Siena (4p)", "Fiat Toro (4p)", "Fiat Uno Way (5p)",
        "Ford EcoSport (5p)", "Ford Fiesta Kinetic (5p)", "Ford Fiesta Kinetic Sedan (4p)", "Ford Focus (5p)", "Ford Focus Sedan (4p)", "Ford Ka (5p)", "Ford Ka+ (4p)", "Ford Kuga (5p)", "Ford Mondeo (4p)", "Ford Ranger (4p)", "Ford Territory (5p)",
        "Geely Emgrand (4p)", "Geely Emgrand X7 (5p)", "Geely LC (5p)",
        "Haval H1 (5p)", "Haval H2 (5p)", "Haval H6 (5p)", "Haval Jolion (5p)",
        "Honda City (4p)", "Honda Civic (4p)", "Honda CR-V (5p)", "Honda Fit (5p)", "Honda HR-V (5p)",
        "Hyundai Creta (5p)", "Hyundai Grand i10 (5p)", "Hyundai HB20 (5p)", "Hyundai HB20S (4p)", "Hyundai i10 (5p)", "Hyundai Tucson (5p)",
        "JAC S2 (5p)", "JAC S3 (5p)", "JAC S5 (5p)", "JAC T6 (4p)",
        "Jetour X70 (5p)",
        "Kia Cerato (4p)", "Kia Picanto (5p)", "Kia Rio (5p)", "Kia Seltos (5p)", "Kia Sportage (5p)",
        "Lifan 530 (4p)", "Lifan Myway (5p)", "Lifan X60 (5p)", "Lifan X70 (5p)",
        "Nissan Frontier (4p)", "Nissan Kicks (5p)", "Nissan March (5p)", "Nissan Note (5p)", "Nissan Sentra (4p)", "Nissan Tiida (5p)", "Nissan Versa (4p)",
        "Peugeot 2008 (5p)", "Peugeot 207 Compact (5p)", "Peugeot 207 Sedan (4p)", "Peugeot 208 (5p)", "Peugeot 3008 (5p)", "Peugeot 307 (5p)", "Peugeot 308 (5p)", "Peugeot 408 (4p)", "Peugeot 5008 (5p)", "Peugeot Partner (5p)",
        "Renault Alaskan (4p)", "Renault Clio IV (5p)", "Renault Clio Mio (5p)", "Renault Duster (5p)", "Renault Fluence (4p)", "Renault Kangoo (5p)", "Renault Koleos (5p)", "Renault Logan (4p)", "Renault Oroch (4p)", "Renault Sandero (5p)", "Renault Stepway (5p)", "Renault Symbol (4p)",
        "Shineray X30 (5p)",
        "Toyota Corolla (4p)", "Toyota Corolla Cross (5p)", "Toyota Etios (5p)", "Toyota Etios Sedan (4p)", "Toyota Hilux (4p)", "Toyota SW4 (5p)", "Toyota Yaris (5p)", "Toyota Yaris Sedan (4p)",
        "VW Amarok (4p)", "VW Bora (4p)", "VW Fox (5p)", "VW Gol Trend (5p)", "VW Nivus (5p)", "VW Polo (5p)", "VW Suran (5p)", "VW T-Cross (5p)", "VW Taos (5p)", "VW Tiguan (5p)", "VW Vento (4p)", "VW Virtus (4p)", "VW Voyage (4p)"
    ];

    const MOTO_CATALOG_ARG = [
        "Bajaj Boxer 150", "Bajaj Dominar 250", "Bajaj Dominar 400", "Bajaj Rouser NS 125", "Bajaj Rouser NS 160", "Bajaj Rouser NS 200", "Bajaj Rouser 220",
        "Benelli 180S", "Benelli TNT 15", "Benelli TRK 251", "Benelli TRK 502",
        "Beta Motard 200", "Beta Tempo 150",
        "Corven Energy 110", "Corven Hunter 150", "Corven Mirage 110", "Corven Touring 250", "Corven Triax 150", "Corven Triax 250",
        "Gilera Sahel 150", "Gilera Smash 110", "Gilera VC 150",
        "Honda CB 125F Twister", "Honda CB 190R", "Honda CB 250 Twister", "Honda CB 300F Twister", "Honda CG 150 Titan", "Honda DIO 110", "Honda GLH 150 Gaucha", "Honda Navi 110", "Honda PCX 150", "Honda Wave 110S", "Honda XR 150L", "Honda XR 190L", "Honda XR 250 Tornado", "Honda XRE 300",
        "Keeway K-Light 202", "Keeway RK 150",
        "Keller Crono Classic 110", "Keller Miracle 150", "Keller Stratus 150",
        "KTM Duke 200", "KTM Duke 250", "KTM Duke 390", "KTM RC 200",
        "Kymco Agility 125", "Kymco Agility RS 125", "Kymco Like 125",
        "Mondial LD 110", "Mondial MD 150", "Mondial RD 150",
        "Motomel B110", "Motomel Blitz 110", "Motomel CG 150 S2", "Motomel Sirius 150", "Motomel Skua 150", "Motomel Skua 250", "Motomel Strato Euro 150",
        "RVM CZ 250", "RVM Tekken 250",
        "Suzuki AX 100", "Suzuki EN 125", "Suzuki GN 125", "Suzuki Gixxer 150",
        "Sym Citycom 300", "Sym Orbit II 125",
        "Vespa Primavera 150", "Vespa VXL 150",
        "Yamaha Crypton 110", "Yamaha FZ 16", "Yamaha FZ 25", "Yamaha FZ-FI 150", "Yamaha MT-03", "Yamaha Ray ZR 125", "Yamaha XTZ 125", "Yamaha XTZ 150", "Yamaha XTZ 250 Lander", "Yamaha YBR 125",
        "Zanella Ceccato 150", "Zanella Exclusive 150", "Zanella Hot 90", "Zanella Patagonian Eagle 150", "Zanella RX 150", "Zanella Sapucai 150", "Zanella Styler 150", "Zanella ZB 110", "Zanella ZR 150", "Zanella ZR 250"
    ];


    let _openVehicleId = null;
    let _escKeyHandler = null;
    let _capBackListener = null;

    function _esc(str) {
        if (typeof Components !== 'undefined' && typeof Components.escapeHTML === 'function') {
            return Components.escapeHTML(str);
        }
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function _formatCurrency(val) {
        const num = Number(val) || 0;
        return Math.round(num).toLocaleString('es-AR');
    }

    function _formatShortDate(dateStr) {
        if (!dateStr) return 'Sin cargar';
        try {
            const parsed = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr).trim())
                ? new Date(String(dateStr).trim() + 'T00:00:00')
                : new Date(dateStr);
            if (isNaN(parsed.getTime())) return String(dateStr);
            return parsed.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
        } catch (_) {
            return String(dateStr);
        }
    }

    function _formatShiftStart(isoStr) {
        if (!isoStr) return '';
        try {
            const d = new Date(isoStr);
            if (isNaN(d.getTime())) return '';
            const timeStr = d.toLocaleString('es-AR', {
                timeZone: 'America/Argentina/Buenos_Aires',
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            });
            const diffMin = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
            const hrs = Math.floor(diffMin / 60);
            const mins = diffMin % 60;
            const elapsed = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
            return `Desde ${timeStr} (${elapsed})`;
        } catch (_) {
            return '';
        }
    }

    function _getMotorMeta(motorType) {
        if (motorType === 'electric') {
            return { icon: '⚡', label: 'Eléctrico', bg: 'rgba(16, 185, 129, 0.2)', border: 'rgba(16, 185, 129, 0.45)', color: '#34d399' };
        }
        if (motorType === 'hybrid') {
            return { icon: '🔋', label: 'Híbrido', bg: 'rgba(6, 182, 212, 0.2)', border: 'rgba(6, 182, 212, 0.45)', color: '#22d3ee' };
        }
        if (motorType === 'nafta') {
            return { icon: '🛢️', label: 'Nafta', bg: 'rgba(100, 116, 139, 0.25)', border: 'rgba(148, 163, 184, 0.4)', color: '#cbd5e1' };
        }
        if (motorType === 'diesel') {
            return { icon: '🚜', label: 'Diésel', bg: 'rgba(217, 119, 6, 0.2)', border: 'rgba(245, 158, 11, 0.45)', color: '#fbbf24' };
        }
        return { icon: '⛽', label: 'GNC', bg: 'rgba(59, 130, 246, 0.2)', border: 'rgba(59, 130, 246, 0.45)', color: '#60a5fa' };
    }

    function _resolveVehicleStatus(vehicle, activeShift) {
        const rawStatus = String(vehicle?.status || 'active').toLowerCase();
        if (rawStatus === 'maintenance' || rawStatus === 'workshop' || rawStatus === 'taller') {
            return { key: 'maintenance', label: 'En taller', icon: '🔧', badgeClass: 'veh-status-workshop' };
        }
        if (rawStatus === 'inactive') {
            return { key: 'inactive', label: 'En taller', subLabel: I18n.t('veh_inactive') || 'Inactivo', icon: '🔧', badgeClass: 'veh-status-workshop' };
        }
        if (activeShift) {
            return { key: 'active', label: 'Activo', icon: '🟢', badgeClass: 'veh-status-active' };
        }
        return { key: 'available', label: 'Disponible', icon: '🔵', badgeClass: 'veh-status-available' };
    }

    function _computeCreditInfo(v) {
        const isCredit = v.metodoPago === 'Crédito' && Number(v.cuotasTotales) > 0;
        if (!isCredit) {
            return { isCredit: false, totales: 0, pagas: 0, restantes: 0, daysLeft: null, dueSoon: false, almostDone: false };
        }
        const totales = Number(v.cuotasTotales) || 0;
        const pagas = Number(v.cuotasPagas) || 0;
        const restantes = Math.max(0, totales - pagas);
        const almostDone = restantes === 3;
        let daysLeft = null;
        let dueSoon = false;

        if (v.diaVencimiento) {
            const today = new Date();
            const currentDay = today.getDate();
            const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
            let targetDay = Number(v.diaVencimiento);
            if (targetDay > daysInMonth) targetDay = daysInMonth;

            if (currentDay > targetDay) {
                const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, targetDay);
                daysLeft = Math.ceil((nextMonth - today) / (1000 * 60 * 60 * 24));
            } else {
                daysLeft = targetDay - currentDay;
            }
            if (daysLeft <= 5 && daysLeft >= 0) {
                dueSoon = true;
            }
        }

        return { isCredit: true, totales, pagas, restantes, daysLeft, dueSoon, almostDone };
    }

    function _collectVehicleAlerts(v, belt, oil, vtv, creditInfo) {
        const list = [];

        if (vtv.level === 'danger') {
            list.push({ level: 'danger', icon: '🔴', title: 'RTO / VTV vencida', detail: _formatShortDate(v.vtvExpiryDate) });
        } else if (vtv.level === 'warning') {
            list.push({ level: 'warning', icon: '🟡', title: `RTO / VTV vence en ${vtv.daysLeft}d`, detail: _formatShortDate(v.vtvExpiryDate) });
        }

        if (v.motorType !== 'electric') {
            if (oil.level === 'danger') {
                list.push({ level: 'danger', icon: '🔴', title: 'Service de Aceite vencido', detail: oil.remainingKm !== null ? Units.formatDistance(Math.abs(oil.remainingKm)) + ' excedido' : '' });
            } else if (oil.level === 'warning') {
                list.push({ level: 'warning', icon: '🟡', title: 'Aceite próximo', detail: oil.remainingKm !== null ? `Restan ${Units.formatDistance(oil.remainingKm)}` : '' });
            }
        }

        if (belt.level === 'danger') {
            list.push({ level: 'danger', icon: '🔴', title: 'Correa de Distribución vencida', detail: Units.formatDistance(Math.abs(belt.remainingKm)) + ' excedido' });
        } else if (belt.level === 'warning') {
            list.push({ level: 'warning', icon: '🟡', title: 'Correa próxima a cambio', detail: `Restan ${Units.formatDistance(belt.remainingKm)}` });
        }

        if (creditInfo && creditInfo.dueSoon) {
            const alertText = creditInfo.daysLeft === 1
                ? (I18n.t('veh_due_in_1_day') || 'Cuota vence mañana')
                : (I18n.t('veh_due_in_days', { days: creditInfo.daysLeft }) || `Cuota vence en ${creditInfo.daysLeft} días`);
            list.push({ level: 'danger', icon: '💳', title: alertText, detail: v.valorCuota ? `$${_formatCurrency(v.valorCuota)}` : '' });
        }

        const hasDanger = list.some(a => a.level === 'danger');
        const hasWarning = list.some(a => a.level === 'warning');
        return { list, hasDanger, hasWarning, count: list.length };
    }

    async function _buildCompactListHtml() {
        const [vehicles, activeShiftsRaw, users] = await Promise.all([
            DB.getAll('vehicles'),
            typeof DB.getActiveShifts === 'function' ? DB.getActiveShifts() : DB.getAll('shifts').then(all => all.filter(s => s.status === 'active')),
            DB.getAll('users').catch(() => [])
        ]);

        if (!vehicles || vehicles.length === 0) {
            return Components.renderEmptyState(
                '🚗',
                I18n.t('veh_no_vehicles'),
                I18n.t('veh_add_first'),
                Auth.isOwner() ? `<button class="btn btn-primary" onclick="VehiclesModule.showForm()">➕ ${I18n.t('veh_add')}</button>` : ''
            );
        }

        const userNameMap = {};
        (users || []).forEach(u => {
            if (u && u.id) userNameMap[String(u.id)] = u.name || u.username || '';
        });

        const activeShiftByVehicle = {};
        (activeShiftsRaw || [])
            .filter(s => s && s.status === 'active' && s.vehicleId)
            .sort((a, b) => new Date(b.startTime || 0) - new Date(a.startTime || 0))
            .forEach(s => {
                const vid = String(s.vehicleId);
                if (!activeShiftByVehicle[vid]) {
                    activeShiftByVehicle[vid] = s;
                }
            });

        const belts = await Promise.all(vehicles.map(v => Alerts.getBeltStatus(v).catch(() => ({ level: 'ok', remainingKm: 0, percentage: 0 }))));

        const itemsHtml = vehicles.map((v, idx) => {
            const belt = belts[idx];
            const oil = Alerts.getOilChangeStatus(v);
            const vtv = Alerts.getVtvStatus(v);
            const creditInfo = _computeCreditInfo(v);
            const alertsSummary = _collectVehicleAlerts(v, belt, oil, vtv, creditInfo);

            const activeShift = activeShiftByVehicle[String(v.id)] || null;
            const statusInfo = _resolveVehicleStatus(v, activeShift);
            const driverName = activeShift
                ? (activeShift.driverName || userNameMap[String(activeShift.driverId)] || 'Chofer en turno')
                : '';

            const alertClass = alertsSummary.hasDanger
                ? 'has-alert-danger'
                : (alertsSummary.hasWarning ? 'has-alert-warning' : '');

            const alertIndicatorHtml = alertsSummary.hasDanger
                ? `<span class="veh-alert-pill veh-alert-danger" title="${_esc(alertsSummary.list.map(a => a.title).join(' • '))}">⚠️ ${alertsSummary.count} ${alertsSummary.count === 1 ? 'Alerta' : 'Alertas'}</span>`
                : (alertsSummary.hasWarning
                    ? `<span class="veh-alert-pill veh-alert-warning" title="${_esc(alertsSummary.list.map(a => a.title).join(' • '))}">🟡 ${alertsSummary.count} ${alertsSummary.count === 1 ? 'Aviso' : 'Avisos'}</span>`
                    : '');

            const safeId = _esc(v.id);
            const safeName = _esc(v.name || 'Vehículo');
            const safePlate = _esc(v.plate || 'Sin patente');
            const safeDriver = driverName ? _esc(driverName) : '';

            return `
                <button type="button" class="veh-compact-btn ${alertClass}" data-vehicle-id="${safeId}" onclick="VehiclesModule.openDetail('${safeId}')">
                    <div class="veh-compact-left">
                        <div class="veh-compact-icon">${v.vehicleType === 'moto' ? '🏍️' : '🚗'}</div>
                        <div class="veh-compact-info">
                            <div class="veh-compact-title">${safeName}</div>
                            <div class="veh-compact-meta">
                                <span class="veh-compact-plate">${safePlate}</span>
                                <span class="veh-compact-sep">•</span>
                                <span class="veh-compact-driver ${driverName ? 'is-assigned' : ''}">
                                    ${driverName ? `👤 ${safeDriver}` : 'Sin chofer actual'}
                                </span>
                            </div>
                        </div>
                    </div>
                    <div class="veh-compact-right">
                        <div class="veh-compact-badges">
                            ${alertIndicatorHtml}
                            <span class="veh-status-badge ${statusInfo.badgeClass}">${statusInfo.icon} ${statusInfo.label}</span>
                        </div>
                        <span class="veh-compact-chevron" aria-hidden="true">›</span>
                    </div>
                </button>
            `;
        }).join('');

        return `<div class="veh-compact-list">${itemsHtml}</div>`;
    }

    async function render() {
        const listHtml = await _buildCompactListHtml();

        return `
            <div class="mechanic-header veh-page-header">
                <div>
                    <h2 style="font-size:var(--font-size-2xl); font-weight:700;">🚗 ${I18n.t('nav_vehicles')}</h2>
                    <p style="font-size:0.82rem; color:var(--text-secondary); margin-top:2px;">Tocá una unidad para ver su ficha completa</p>
                </div>
                ${Auth.isOwner() ? `
                    <button class="btn btn-primary" onclick="VehiclesModule.showForm()">
                        ➕ ${I18n.t('veh_add')}
                    </button>
                ` : ''}
            </div>

            <div id="veh-compact-list-wrapper" class="veh-compact-list-wrapper">
                ${listHtml}
            </div>
        `;
    }

    async function _refreshListInPlace() {
        const wrapper = document.getElementById('veh-compact-list-wrapper');
        if (!wrapper) return false;
        try {
            wrapper.innerHTML = await _buildCompactListHtml();
            return true;
        } catch (err) {
            console.warn('⚠️ VehiclesModule: error actualizando lista en vivo:', err);
            return false;
        }
    }

    async function openDetail(vehicleId, options = {}) {
        if (!vehicleId) return;
        const vid = String(vehicleId);
        _openVehicleId = vid;

        const [vehicle, shiftsRaw, repairsRaw, users] = await Promise.all([
            DB.get('vehicles', vid),
            DB.getAllByIndex('shifts', 'vehicleId', vid).catch(() => []),
            DB.getAllByIndex('repairs', 'vehicleId', vid).catch(() => []),
            DB.getAll('users').catch(() => [])
        ]);

        if (!vehicle) {
            closeDetail();
            Components.showToast('Vehículo no encontrado', 'danger');
            return;
        }

        const belt = await Alerts.getBeltStatus(vehicle).catch(() => ({ level: 'ok', currentKm: vehicle.currentOdometer || 0, lastChangeKm: 0, nextChangeKm: 60000, remainingKm: 60000, interval: 60000, percentage: 0 }));
        const oil = Alerts.getOilChangeStatus(vehicle);
        const vtv = Alerts.getVtvStatus(vehicle);
        const creditInfo = _computeCreditInfo(vehicle);
        const alertsSummary = _collectVehicleAlerts(vehicle, belt, oil, vtv, creditInfo);

        const userNameMap = {};
        (users || []).forEach(u => {
            if (u && u.id) userNameMap[String(u.id)] = u.name || u.username || '';
        });

        const shifts = Array.isArray(shiftsRaw) ? shiftsRaw : [];
        const activeShifts = shifts
            .filter(s => s && s.status === 'active')
            .sort((a, b) => new Date(b.startTime || 0) - new Date(a.startTime || 0));
        const activeShift = activeShifts[0] || null;

        const completedShifts = shifts
            .filter(s => s && s.status === 'completed')
            .sort((a, b) => new Date(b.endTime || b.startTime || 0) - new Date(a.endTime || a.startTime || 0));
        const lastCompletedShift = completedShifts[0] || null;

        const totalKm = completedShifts.reduce((sum, s) => {
            const diff = (Number(s.endOdometer) || 0) - (Number(s.startOdometer) || 0);
            return sum + (diff > 0 ? diff : 0);
        }, 0);

        const repairs = Array.isArray(repairsRaw) ? repairsRaw : [];
        const totalEarnings = completedShifts.reduce((sum, s) => sum + (Number(s.earnings) || 0), 0);
        const totalRepairs = repairs.reduce((sum, r) => sum + (Number(r.cost) || 0), 0);
        const netBalance = totalEarnings - totalRepairs;

        const statusInfo = _resolveVehicleStatus(vehicle, activeShift);
        const motorMeta = _getMotorMeta(vehicle.motorType);

        const currentDriverName = activeShift
            ? (activeShift.driverName || userNameMap[String(activeShift.driverId)] || 'Chofer en turno')
            : '';
        const lastDriverName = !activeShift && lastCompletedShift
            ? (lastCompletedShift.driverName || userNameMap[String(lastCompletedShift.driverId)] || '')
            : '';

        const isOwner = typeof Auth !== 'undefined' && Auth.isOwner();
        const isMechanic = typeof Auth !== 'undefined' && typeof Auth.getRole === 'function' && Auth.getRole() === 'mechanic';
        const canManageMaint = isOwner || isMechanic;

        const safeId = _esc(vehicle.id);
        const safeName = _esc(vehicle.name || 'Vehículo');
        const safePlate = _esc(vehicle.plate || '-');
        const safeYear = _esc(vehicle.year || '-');
        const safeInsurance = _esc(vehicle.companiaSeguro || 'Sin aseguradora cargada');
        const safeCoverage = _esc(vehicle.tipoCobertura || 'Cobertura sin especificar');
        const safePhone = _esc(vehicle.telefonoAuxilio || '');
        const cleanTelHref = vehicle.telefonoAuxilio ? String(vehicle.telefonoAuxilio).replace(/[^\d+*#]/g, '') : '';

        // Aceite display
        let oilValueHtml = '';
        let oilSubText = '';
        let oilPillClass = 'veh-pill-muted';
        if (vehicle.motorType === 'electric') {
            oilValueHtml = '⚡ No aplica';
            oilSubText = 'Vehículo 100% eléctrico (sin aceite de motor)';
            oilPillClass = 'veh-pill-success';
        } else if (oil.level === 'danger') {
            oilValueHtml = `🔴 Vencido (${Units.formatDistance(Math.abs(oil.remainingKm))})`;
            oilSubText = vehicle.nextOilChangeKm ? `Límite: ${Units.formatDistance(vehicle.nextOilChangeKm)}` : '';
            oilPillClass = 'veh-pill-danger';
        } else if (oil.level === 'warning') {
            oilValueHtml = `🟡 ${Units.formatDistance(oil.remainingKm)}`;
            oilSubText = vehicle.nextOilChangeKm ? `Próximo cambio: ${Units.formatDistance(vehicle.nextOilChangeKm)}` : '';
            oilPillClass = 'veh-pill-warning';
        } else if (oil.level === 'ok') {
            oilValueHtml = `🟢 ${Units.formatDistance(oil.remainingKm)}`;
            oilSubText = vehicle.nextOilChangeKm ? `Próximo cambio: ${Units.formatDistance(vehicle.nextOilChangeKm)}` : '';
            oilPillClass = 'veh-pill-success';
        } else {
            oilValueHtml = '⚪ Sin configurar';
            oilSubText = 'Registrá el próximo cambio de aceite para activar la alerta';
        }

        // Correa display
        const beltPillClass = belt.level === 'danger' ? 'veh-pill-danger' : (belt.level === 'warning' ? 'veh-pill-warning' : 'veh-pill-success');
        const beltStatusLabel = belt.level === 'danger'
            ? `🔴 Vencida (${Units.formatDistance(Math.abs(belt.remainingKm))} exced.)`
            : (belt.level === 'warning'
                ? `🟡 Próxima (${Units.formatDistance(belt.remainingKm)})`
                : `🟢 ${Units.formatDistance(belt.remainingKm)}`);
        const beltPct = Math.max(0, Math.min(100, Math.round(Number(belt.percentage) || 0)));

        // RTO / VTV display
        let vtvValueHtml = '⚪ Sin cargar';
        let vtvSubText = 'Cargá la fecha de vencimiento de RTO / VTV';
        let vtvPillClass = 'veh-pill-muted';
        if (vtv.level === 'danger') {
            vtvValueHtml = `🔴 ${I18n.t('vtv_expired') || 'Vencida'} (${Math.abs(vtv.daysLeft)}d atrás)`;
            vtvSubText = `Venció el ${_formatShortDate(vehicle.vtvExpiryDate)}`;
            vtvPillClass = 'veh-pill-danger';
        } else if (vtv.level === 'warning') {
            vtvValueHtml = `🟡 Vence en ${vtv.daysLeft} días`;
            vtvSubText = `Vencimiento: ${_formatShortDate(vehicle.vtvExpiryDate)}`;
            vtvPillClass = 'veh-pill-warning';
        } else if (vtv.level === 'ok') {
            vtvValueHtml = `🟢 Vigente (${vtv.daysLeft} días)`;
            vtvSubText = `Vencimiento: ${_formatShortDate(vehicle.vtvExpiryDate)}`;
            vtvPillClass = 'veh-pill-success';
        }

        // Active Alerts Strip (inside Mantenimiento y Alertas if any)
        const alertsStripHtml = alertsSummary.count > 0 ? `
            <div class="veh-fs-alert-banner ${alertsSummary.hasDanger ? 'is-danger' : 'is-warning'}">
                <div class="veh-fs-alert-banner-title">
                    ${alertsSummary.hasDanger ? '⚠️ Alertas activas en esta unidad' : '🟡 Avisos preventivos'}
                </div>
                <div class="veh-fs-alert-banner-list">
                    ${alertsSummary.list.map(a => `
                        <div class="veh-fs-alert-item">
                            <span>${a.icon} <strong>${_esc(a.title)}</strong></span>
                            ${a.detail ? `<span class="veh-fs-alert-detail">${_esc(a.detail)}</span>` : ''}
                        </div>
                    `).join('')}
                </div>
            </div>
        ` : '';

        // Cuotas Restantes block
        let cuotasHtml = '';
        if (creditInfo.isCredit) {
            const dueNote = creditInfo.dueSoon
                ? `<span class="veh-fs-inline-pill veh-pill-danger">⚠️ Vence en ${creditInfo.daysLeft}d</span>`
                : (vehicle.diaVencimiento ? `<span class="veh-fs-subtext">Vencimiento mensual: día ${_esc(vehicle.diaVencimiento)}</span>` : '');
            const almostDoneNote = creditInfo.almostDone
                ? `<span class="veh-fs-inline-pill veh-pill-success">🎉 ${I18n.t('veh_installments_almost_done') || 'Últimas 3 cuotas'}</span>`
                : '';
            cuotasHtml = `
                <div class="veh-fs-row">
                    <div class="veh-fs-row-label">Cuotas Restantes</div>
                    <div class="veh-fs-row-value">${creditInfo.restantes} cuotas <span class="veh-fs-row-muted">(${creditInfo.pagas} / ${creditInfo.totales} pagas)</span></div>
                    <div class="veh-fs-row-sub">
                        ${vehicle.valorCuota ? `Valor cuota: <strong>$${_formatCurrency(vehicle.valorCuota)}</strong>` : ''}
                        ${vehicle.esPrendario ? ' • 🔒 Prendario' : ''}
                    </div>
                    ${(dueNote || almostDoneNote) ? `<div class="veh-fs-row-tags">${dueNote}${almostDoneNote}</div>` : ''}
                </div>
            `;
        } else {
            cuotasHtml = `
                <div class="veh-fs-row">
                    <div class="veh-fs-row-label">Cuotas Restantes</div>
                    <div class="veh-fs-row-value veh-fs-row-muted">Contado (Sin cuotas)</div>
                </div>
            `;
        }

        // Tow button at the very bottom of Acciones y Emergencia
        const towButtonHtml = vehicle.telefonoAuxilio
            ? `<a href="tel:${_esc(cleanTelHref || safePhone)}" class="veh-fs-tow-btn">
                    <span class="veh-fs-tow-icon">🚨</span>
                    <span>${I18n.t('veh_call_tow') || 'LLAMAR GRÚA'}</span>
                    <span class="veh-fs-tow-phone">(${safePhone})</span>
               </a>`
            : (isOwner
                ? `<button type="button" class="veh-fs-tow-btn veh-fs-tow-btn-empty" onclick="VehiclesModule.showForm('${safeId}')">
                        <span class="veh-fs-tow-icon">🚨</span>
                        <span>${I18n.t('veh_call_tow') || 'LLAMAR GRÚA'} — Cargar teléfono de auxilio</span>
                   </button>`
                : `<button type="button" class="veh-fs-tow-btn veh-fs-tow-btn-empty" disabled>
                        <span class="veh-fs-tow-icon">🚨</span>
                        <span>${I18n.t('veh_call_tow') || 'LLAMAR GRÚA'} — Sin teléfono cargado</span>
                   </button>`);

        const overlayHtml = `
            <header class="veh-fs-header">
                <div class="veh-fs-header-inner">
                    <div class="veh-fs-topbar">
                        <button type="button" class="veh-fs-back-btn" onclick="VehiclesModule.closeDetail()" aria-label="Volver a Vehículos">
                            <span>←</span>
                            <span>Volver</span>
                        </button>
                        <button type="button" class="veh-fs-close-btn" onclick="VehiclesModule.closeDetail()" aria-label="Cerrar ventana">
                            ✕
                        </button>
                    </div>
                    <div class="veh-fs-identity">
                        <div class="veh-fs-title-row">
                            <span class="veh-fs-title-icon">${vehicle.vehicleType === 'moto' ? '🏍️' : '🚗'}</span>
                            <h2 class="veh-fs-title">${safeName}</h2>
                        </div>
                        <div class="veh-fs-chips">
                            <span class="veh-fs-chip veh-fs-chip-plate">${safePlate}</span>
                            <span class="veh-fs-chip">${safeYear}</span>
                            <span class="veh-fs-chip" style="background:${motorMeta.bg}; border-color:${motorMeta.border}; color:${motorMeta.color};">
                                ${motorMeta.icon} ${motorMeta.label}
                            </span>
                            ${vehicle.vehicleType === 'moto' ? `
                                <span class="veh-fs-chip" style="background:rgba(245,158,11,0.18); border-color:rgba(245,158,11,0.4); color:#fbbf24;">
                                    ${vehicle.motoSubType === 'cadete' ? '📦 Cadete' : '🙋‍♂️ Remis'}
                                </span>
                            ` : ''}
                            <span class="veh-status-badge ${statusInfo.badgeClass}">${statusInfo.icon} ${statusInfo.label}</span>
                        </div>
                    </div>
                </div>
            </header>

            <div class="veh-fs-body" id="veh-fs-scroll-body">
                <div class="veh-fs-column">

                    <!-- 1) TURNO Y ODÓMETRO -->
                    <section class="veh-fs-section" data-section="turno-odometro">
                        <h3 class="veh-fs-section-title">⏱️ Turno y Odómetro</h3>
                        <div class="veh-fs-row-list">
                            <div class="veh-fs-row">
                                <div class="veh-fs-row-label">Chofer actual</div>
                                <div class="veh-fs-row-value ${currentDriverName ? 'is-highlight' : 'veh-fs-row-muted'}">
                                    ${currentDriverName ? `👤 ${_esc(currentDriverName)}` : 'Sin chofer en turno'}
                                </div>
                                ${lastDriverName ? `<div class="veh-fs-row-sub">Último chofer registrado: ${_esc(lastDriverName)}</div>` : ''}
                            </div>

                            <div class="veh-fs-row">
                                <div class="veh-fs-row-label">Estado del turno</div>
                                <div class="veh-fs-row-value">
                                    ${activeShift
                                        ? `<span class="veh-fs-inline-pill veh-pill-success">🟢 En turno activo</span>`
                                        : `<span class="veh-fs-inline-pill veh-pill-muted">⚪ Sin turno activo</span>`}
                                </div>
                                <div class="veh-fs-row-sub">
                                    ${activeShift
                                        ? `${_formatShiftStart(activeShift.startTime)}${activeShift.startOdometer ? ` • Inicio: ${Units.formatDistance(activeShift.startOdometer)}` : ''}`
                                        : (statusInfo.key === 'maintenance' || statusInfo.key === 'inactive' ? 'Unidad fuera de servicio / En taller' : 'Unidad lista para iniciar turno')}
                                </div>
                            </div>

                            <div class="veh-fs-row">
                                <div class="veh-fs-row-label">${I18n.t('veh_odometer') || 'Odómetro'}</div>
                                <div class="veh-fs-row-value veh-fs-value-lg">${Units.formatDistance(vehicle.currentOdometer || 0)}</div>
                            </div>

                            <div class="veh-fs-row">
                                <div class="veh-fs-row-label">${I18n.t('shift_total_km') || 'KM Recorridos'}</div>
                                <div class="veh-fs-row-value veh-fs-value-lg">${Units.formatDistance(totalKm)}</div>
                                <div class="veh-fs-row-sub">${completedShifts.length} ${completedShifts.length === 1 ? 'turno completado' : 'turnos completados'}${vehicle.zonaBaseLabel ? ` • 📍 ${_esc(vehicle.zonaBaseLabel)}` : ''}</div>
                            </div>
                        </div>
                    </section>

                    <!-- 2) MANTENIMIENTO Y ALERTAS -->
                    <section class="veh-fs-section" data-section="mantenimiento-alertas">
                        <h3 class="veh-fs-section-title">🔧 Mantenimiento y Alertas</h3>
                        ${alertsStripHtml}
                        <div class="veh-fs-row-list">
                            <div class="veh-fs-row">
                                <div class="veh-fs-row-label">Rest. Aceite</div>
                                <div class="veh-fs-row-value">
                                    <span class="veh-fs-inline-pill ${oilPillClass}">${oilValueHtml}</span>
                                </div>
                                ${oilSubText ? `<div class="veh-fs-row-sub">${_esc(oilSubText)}</div>` : ''}
                            </div>

                            <div class="veh-fs-row">
                                <div class="veh-fs-row-label">Rest. Correa</div>
                                <div class="veh-fs-row-value">
                                    <span class="veh-fs-inline-pill ${beltPillClass}">${beltStatusLabel}</span>
                                </div>
                                <div class="veh-fs-progress-track" aria-hidden="true">
                                    <div class="veh-fs-progress-fill is-${belt.level}" style="width:${beltPct}%;"></div>
                                </div>
                            </div>

                            <div class="veh-fs-row">
                                <div class="veh-fs-row-label">${I18n.t('maint_timing_belt') || 'Correa de Distribución'}</div>
                                <div class="veh-fs-row-value">Próximo cambio: ${Units.formatDistance(belt.nextChangeKm)}</div>
                                <div class="veh-fs-row-sub">Último cambio: ${Units.formatDistance(belt.lastChangeKm)} • Intervalo: ${Units.formatDistance(belt.interval)}</div>
                                ${canManageMaint ? `
                                    <div class="veh-fs-inline-actions">
                                        <button type="button" class="veh-fs-btn veh-fs-btn-accent" onclick="VehiclesModule.openBeltEditor('${safeId}')">
                                            🔧 Gestionar Correa de Distribución
                                        </button>
                                        ${vehicle.motorType !== 'electric' ? `
                                            <button type="button" class="veh-fs-btn veh-fs-btn-secondary" onclick="VehiclesModule.openOilEditor('${safeId}')">
                                                🛢️ Registrar Cambio de Aceite
                                            </button>
                                        ` : ''}
                                    </div>
                                ` : ''}
                            </div>

                            <div class="veh-fs-row">
                                <div class="veh-fs-row-label">Próxima ${I18n.t('vtv_title') || 'RTO / VTV'}</div>
                                <div class="veh-fs-row-value">
                                    <span class="veh-fs-inline-pill ${vtvPillClass}">${vtvValueHtml}</span>
                                </div>
                                <div class="veh-fs-row-sub">
                                    ${_esc(vtvSubText)}${vehicle.vtvIssueDate ? ` • Otorgada: ${_formatShortDate(vehicle.vtvIssueDate)}` : ''}
                                </div>
                                ${isOwner ? `
                                    <div class="veh-fs-inline-actions">
                                        <button type="button" class="veh-fs-btn veh-fs-btn-secondary" onclick="VehiclesModule.showVtvEditor('${safeId}')">
                                            📋 Actualizar RTO / VTV
                                        </button>
                                    </div>
                                ` : ''}
                            </div>
                        </div>
                    </section>

                    <!-- 3) FINANZAS Y COSTOS -->
                    <section class="veh-fs-section" data-section="finanzas-costos">
                        <h3 class="veh-fs-section-title">💰 Finanzas y Costos</h3>
                        <div class="veh-fs-row-list">
                            <div class="veh-fs-row veh-fs-row-cta">
                                <button type="button" class="veh-fs-btn veh-fs-btn-info" onclick="VehiclesModule.openVehicleCosts('${safeId}')">
                                    📊 Ver Costos x Km
                                </button>
                            </div>

                            <div class="veh-fs-row">
                                <div class="veh-fs-row-label">Seguro</div>
                                <div class="veh-fs-row-value">🛡️ ${safeInsurance}</div>
                                <div class="veh-fs-row-sub">
                                    ${safeCoverage}${vehicle.costoSeguroMensual !== undefined && vehicle.costoSeguroMensual !== null && vehicle.costoSeguroMensual !== '' ? ` • $${_formatCurrency(vehicle.costoSeguroMensual)}/mes` : ''}
                                </div>
                            </div>

                            ${cuotasHtml}

                            <div class="veh-fs-row">
                                <div class="veh-fs-row-label">Balance del vehículo</div>
                                <div class="veh-fs-balance-stack">
                                    <div class="veh-fs-balance-line">
                                        <span>Ingresos (Turnos)</span>
                                        <strong class="veh-text-success">+$${_formatCurrency(totalEarnings)}</strong>
                                    </div>
                                    <div class="veh-fs-balance-line">
                                        <span>Gastos (Reparaciones · ${repairs.length})</span>
                                        <strong class="veh-text-danger">-$${_formatCurrency(totalRepairs)}</strong>
                                    </div>
                                    <div class="veh-fs-balance-line is-total">
                                        <span>Balance Neto</span>
                                        <strong class="${netBalance >= 0 ? 'veh-text-success' : 'veh-text-danger'}">
                                            ${netBalance >= 0 ? '+' : '-'}$${_formatCurrency(Math.abs(netBalance))}
                                        </strong>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </section>

                    <!-- 4) ACCIONES Y EMERGENCIA -->
                    <section class="veh-fs-section" data-section="acciones-emergencia">
                        <h3 class="veh-fs-section-title">🚨 Acciones y Emergencia</h3>
                        <div class="veh-fs-action-stack">
                            ${isOwner ? `
                                <button type="button" class="veh-fs-btn veh-fs-btn-primary" onclick="VehiclesModule.showForm('${safeId}')">
                                    ✏️ ${I18n.t('edit') || 'Editar'} Vehículo
                                </button>
                                <button type="button" class="veh-fs-btn veh-fs-btn-danger-outline" onclick="VehiclesModule.deleteVehicle('${safeId}')">
                                    🗑️ ${I18n.t('delete') || 'Eliminar'} Vehículo
                                </button>
                            ` : ''}
                            ${towButtonHtml}
                        </div>
                    </section>

                </div>
            </div>
        `;

        let overlay = document.getElementById('vehicle-detail-fullscreen-modal');
        const prevScrollTop = (options.preserveScroll && overlay)
            ? (document.getElementById('veh-fs-scroll-body')?.scrollTop || 0)
            : 0;

        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'vehicle-detail-fullscreen-modal';
            overlay.className = 'veh-fs-overlay';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            document.body.appendChild(overlay);
        }

        overlay.setAttribute('aria-label', `Detalle de ${vehicle.name || 'Vehículo'}`);
        overlay.innerHTML = overlayHtml;
        document.body.classList.add('veh-fs-open');

        if (prevScrollTop > 0) {
            const scrollBody = document.getElementById('veh-fs-scroll-body');
            if (scrollBody) scrollBody.scrollTop = prevScrollTop;
        }

        if (!_escKeyHandler) {
            _escKeyHandler = (e) => {
                if (e.key === 'Escape') {
                    // Si hay un modal superior de edición/confirmación abierto, no cerrar la vista de vehículo
                    if (document.querySelector('.modal-overlay')) return;
                    closeDetail();
                }
            };
            window.addEventListener('keydown', _escKeyHandler);
        }

        // Botón físico / gesto Atrás en Android (Capacitor): cierra el modal superior o el detalle fullscreen
        if (!_capBackListener) {
            try {
                const capApp = typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
                if (capApp && typeof capApp.addListener === 'function') {
                    const maybePromise = capApp.addListener('backButton', () => {
                        if (document.querySelector('.modal-overlay')) {
                            if (typeof Components !== 'undefined' && typeof Components.closeModal === 'function') {
                                Components.closeModal();
                            }
                            return;
                        }
                        if (_openVehicleId) {
                            closeDetail();
                        }
                    });
                    _capBackListener = maybePromise;
                }
            } catch (_) {}
        }
    }

    function closeDetail() {
        _openVehicleId = null;
        const overlay = document.getElementById('vehicle-detail-fullscreen-modal');
        if (overlay) {
            overlay.remove();
        }
        document.body.classList.remove('veh-fs-open');
        if (_escKeyHandler) {
            window.removeEventListener('keydown', _escKeyHandler);
            _escKeyHandler = null;
        }
        if (_capBackListener) {
            const handle = _capBackListener;
            _capBackListener = null;
            try {
                if (typeof handle.then === 'function') {
                    handle.then(h => { if (h && typeof h.remove === 'function') h.remove(); }).catch(() => {});
                } else if (typeof handle.remove === 'function') {
                    handle.remove();
                }
            } catch (_) {}
        }
    }

    function cleanup() {
        closeDetail();
    }

    async function openVehicleCosts(vehicleId) {
        closeDetail();
        await Router.navigate('vehicle-costs');
        setTimeout(() => {
            if (typeof VehicleCostsModule !== 'undefined' && typeof VehicleCostsModule.selectVehicle === 'function') {
                VehicleCostsModule.selectVehicle(vehicleId);
            }
        }, 150);
    }

    async function openBeltEditor(vehicleId) {
        try {
            if (typeof MaintenanceModule === 'undefined') {
                await Router.loadModule('maintenance');
            }
            if (typeof MaintenanceModule !== 'undefined' && typeof MaintenanceModule.registerBeltChange === 'function') {
                MaintenanceModule.registerBeltChange(vehicleId);
            } else {
                closeDetail();
                Router.navigate('maintenance');
            }
        } catch (err) {
            console.error('Error abriendo editor de correa:', err);
            closeDetail();
            Router.navigate('maintenance');
        }
    }

    async function openOilEditor(vehicleId) {
        try {
            if (typeof OilModule === 'undefined') {
                await Router.loadModule('maintenance');
            }
            if (typeof OilModule !== 'undefined' && typeof OilModule.registerOilChange === 'function') {
                OilModule.registerOilChange(vehicleId);
            } else {
                closeDetail();
                Router.navigate('oil');
            }
        } catch (err) {
            console.error('Error abriendo editor de aceite:', err);
            closeDetail();
            Router.navigate('oil');
        }
    }

    async function showForm(vehicleId = null) {
        let vehicle = null;
        if (vehicleId) {
            vehicle = await DB.get('vehicles', vehicleId);
        }

        const isMoto = vehicle?.vehicleType === 'moto';
        const motoSub = vehicle?.motoSubType || 'remis';
        const catalog = isMoto ? MOTO_CATALOG_ARG : CAR_CATALOG_ARG;

        Components.showModal(
            vehicle ? I18n.t('veh_edit') : I18n.t('veh_add'),
            `
                <!-- Selector Tipo de Vehículo: Auto vs Moto -->
                <div class="form-group" style="margin-bottom:var(--space-3);">
                    <label class="form-label" style="font-weight:700;">${I18n.t('veh_type')} *</label>
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
                        <button type="button" id="btnTypeAuto" onclick="VehiclesModule.onVehicleTypeChange('auto')"
                            style="display:flex; align-items:center; justify-content:center; gap:8px; padding:12px; border-radius:10px; border:2px solid ${!isMoto ? 'var(--color-primary, #6366f1)' : 'var(--border-color, #334155)'}; background:${!isMoto ? 'rgba(99,102,241,0.18)' : 'var(--bg-secondary, #1e293b)'}; cursor:pointer; color:var(--text-primary); font-weight:700; font-size:0.95rem; transition:all 0.2s;">
                            <span style="font-size:1.3rem;">🚗</span>
                            <span>${I18n.t('veh_type_auto')}</span>
                        </button>
                        <button type="button" id="btnTypeMoto" onclick="VehiclesModule.onVehicleTypeChange('moto')"
                            style="display:flex; align-items:center; justify-content:center; gap:8px; padding:12px; border-radius:10px; border:2px solid ${isMoto ? '#f59e0b' : 'var(--border-color, #334155)'}; background:${isMoto ? 'rgba(245,158,11,0.18)' : 'var(--bg-secondary, #1e293b)'}; cursor:pointer; color:var(--text-primary); font-weight:700; font-size:0.95rem; transition:all 0.2s;">
                            <span style="font-size:1.3rem;">🏍️</span>
                            <span>${I18n.t('veh_type_moto')}</span>
                        </button>
                    </div>
                    <input type="hidden" id="vehType" value="${isMoto ? 'moto' : 'auto'}">
                </div>

                <!-- Subtipo de Motocicleta (Remis vs Cadete) -->
                <div id="motoSubtypeSection" style="display:${isMoto ? 'block' : 'none'}; background:linear-gradient(135deg, rgba(245, 158, 11, 0.12), rgba(217, 119, 6, 0.05)); border:1.5px solid rgba(245, 158, 11, 0.4); border-radius:12px; padding:14px; margin-bottom:var(--space-4);">
                    <label class="form-label" style="color:#f59e0b; font-weight:800; font-size:0.85rem; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
                        <span>🏍️</span> ${I18n.t('veh_moto_subtype')} *
                    </label>
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
                        <button type="button" id="btnSubRemis" onclick="VehiclesModule.onMotoSubtypeChange('remis')"
                            style="display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; padding:10px 8px; border-radius:10px; border:2px solid ${motoSub === 'remis' ? '#f59e0b' : 'var(--border-color, #334155)'}; background:${motoSub === 'remis' ? 'rgba(245,158,11,0.22)' : 'var(--bg-secondary, #1e293b)'}; cursor:pointer; color:var(--text-primary); font-weight:700; transition:all 0.2s;">
                            <span style="font-size:1.25rem;">🙋‍♂️</span>
                            <span style="font-size:0.9rem;">Remis</span>
                            <span style="font-size:0.7rem; color:var(--text-secondary); font-weight:normal;">Pasajeros / Viajes</span>
                        </button>
                        <button type="button" id="btnSubCadete" onclick="VehiclesModule.onMotoSubtypeChange('cadete')"
                            style="display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; padding:10px 8px; border-radius:10px; border:2px solid ${motoSub === 'cadete' ? '#f59e0b' : 'var(--border-color, #334155)'}; background:${motoSub === 'cadete' ? 'rgba(245,158,11,0.22)' : 'var(--bg-secondary, #1e293b)'}; cursor:pointer; color:var(--text-primary); font-weight:700; transition:all 0.2s;">
                            <span style="font-size:1.25rem;">📦</span>
                            <span style="font-size:0.9rem;">Cadete</span>
                            <span style="font-size:0.7rem; color:var(--text-secondary); font-weight:normal;">Cadetería / Envíos</span>
                        </button>
                    </div>
                    <input type="hidden" id="vehMotoSubType" value="${motoSub}">
                </div>

                <div class="form-group">
                    <label class="form-label" id="vehNameLabel">${isMoto ? 'Marca / Modelo de la Moto' : I18n.t('veh_name')} *</label>
                    <input type="text" class="form-input" id="vehName" list="vehCatalogList"
                        value="${vehicle?.name || ''}" placeholder="${isMoto ? 'Ej: Honda Wave 110S o Rouser 200' : 'Ej: Toyota Corolla 2020 (Busca marca o modelo)'}">
                    <datalist id="vehCatalogList">
                        ${catalog.map(c => `<option value="${c}">`).join('')}
                    </datalist>
                </div>
                <div class="repair-form-grid">
                    <div class="form-group">
                        <label class="form-label">${I18n.t('veh_plate')} *</label>
                        <input type="text" class="form-input" id="vehPlate"
                            value="${vehicle?.plate || ''}" placeholder="ABC-1234" style="text-transform:uppercase;">
                    </div>
                    <div class="form-group">
                        <label class="form-label">${I18n.t('veh_year')} *</label>
                        <input type="number" class="form-input" id="vehYear"
                            value="${vehicle?.year || ''}" placeholder="2020" inputmode="numeric">
                    </div>
                </div>
                <div class="repair-form-grid">
                    <div class="form-group">
                        <label class="form-label">${I18n.t('veh_odometer')} (${Units.distanceLabel()}) *</label>
                        <input type="number" class="form-input" id="vehOdometer"
                            value="${vehicle ? Units.displayDistance(vehicle.currentOdometer || 0) : ''}"
                            inputmode="numeric">
                    </div>
                    <div class="form-group">
                        <label class="form-label" id="vehColorLabel">${isMoto ? I18n.t('veh_color_moto') : I18n.t('veh_color')} *</label>
                        <select class="form-select" id="vehColor">
                            <option value="">-- ${I18n.t('search')} --</option>
                            <option value="white" ${vehicle?.color === 'white' ? 'selected' : ''}>${I18n.t('color_white')}</option>
                            <option value="black" ${vehicle?.color === 'black' ? 'selected' : ''}>${I18n.t('color_black')}</option>
                            <option value="taxi" ${vehicle?.color === 'taxi' ? 'selected' : ''}>${I18n.t('color_taxi')}</option>
                            <option value="gray" ${vehicle?.color === 'gray' ? 'selected' : ''}>${I18n.t('color_gray')}</option>
                            <option value="silver" ${vehicle?.color === 'silver' ? 'selected' : ''}>${I18n.t('color_silver')}</option>
                            <option value="red" ${vehicle?.color === 'red' ? 'selected' : ''}>${I18n.t('color_red')}</option>
                            <option value="blue" ${vehicle?.color === 'blue' ? 'selected' : ''}>${I18n.t('color_blue')}</option>
                            <option value="maroon" ${vehicle?.color === 'maroon' ? 'selected' : ''}>${I18n.t('color_maroon')}</option>
                        </select>
                    </div>
                </div>
                <div class="form-group">
                    <label class="form-label">${I18n.t('veh_status')} *</label>
                    <select class="form-select" id="vehStatus">
                        <option value="active" ${!vehicle || vehicle?.status === 'active' ? 'selected' : ''}>${I18n.t('veh_active')} / Disponible</option>
                        <option value="maintenance" ${vehicle?.status === 'maintenance' ? 'selected' : ''}>🔧 En taller</option>
                        <option value="inactive" ${vehicle?.status === 'inactive' ? 'selected' : ''}>${I18n.t('veh_inactive')}</option>
                    </select>
                </div>

                <!-- Finanzas y Protección -->
                <div style="border-top:1px solid var(--border-color); padding-top:var(--space-4); margin-top:var(--space-2);">
                    <div style="font-weight:600; margin-bottom:var(--space-3); color:var(--color-primary);">
                        ${I18n.t('veh_finance_title')}
                    </div>

                    <div class="form-group">
                        <label class="form-label">${I18n.t('veh_payment_method')} *</label>
                        <select class="form-select" id="vehMetodoPago" onchange="VehiclesModule.toggleFinanceFields()">
                            <option value="Contado" ${vehicle?.metodoPago === 'Contado' || !vehicle?.metodoPago ? 'selected' : ''}>${I18n.t('veh_method_cash')}</option>
                            <option value="Crédito" ${vehicle?.metodoPago === 'Crédito' ? 'selected' : ''}>${I18n.t('veh_method_credit')}</option>
                        </select>
                    </div>

                    <div id="financeFields" style="display: ${vehicle?.metodoPago === 'Crédito' ? 'block' : 'none'}; padding-left:0.5rem; border-left:3px solid var(--color-primary);">
                        <div class="form-group">
                            <label class="form-label" style="display:flex; align-items:center; gap:0.5rem; cursor:pointer;">
                                <input type="checkbox" id="vehEsPrendario" ${vehicle?.esPrendario ? 'checked' : ''} onchange="VehiclesModule.togglePrendario()">
                                ${I18n.t('veh_is_secured')}
                            </label>
                            <div id="prendarioWarning" style="display: ${vehicle?.esPrendario ? 'block' : 'none'}; color: var(--color-warning); font-size: 0.8rem; margin-top: 0.2rem;">
                                ${I18n.t('veh_secured_warning')}
                            </div>
                        </div>

                        <div class="repair-form-grid">
                            <div class="form-group">
                                <label class="form-label">${I18n.t('veh_grant_date')}</label>
                                <input type="date" class="form-input" id="vehFechaOtorgamiento" value="${vehicle?.fechaOtorgamiento || ''}">
                            </div>
                            <div class="form-group">
                                <label class="form-label">${I18n.t('veh_due_day')}</label>
                                <input type="number" class="form-input" id="vehDiaVencimiento" value="${vehicle?.diaVencimiento || ''}" min="1" max="31">
                            </div>
                        </div>

                        <div class="repair-form-grid">
                            <div class="form-group">
                                <label class="form-label">${I18n.t('veh_total_installments')}</label>
                                <input type="number" class="form-input" id="vehCuotasTotales" value="${vehicle?.cuotasTotales || ''}" placeholder="36" oninput="VehiclesModule.calcRemaining()">
                            </div>
                            <div class="form-group">
                                <label class="form-label">${I18n.t('veh_paid_installments')}</label>
                                <input type="number" class="form-input" id="vehCuotasPagas" value="${vehicle?.cuotasPagas || ''}" placeholder="10" oninput="VehiclesModule.calcRemaining()">
                            </div>
                        </div>
                        
                        <div class="repair-form-grid">
                            <div class="form-group">
                                <label class="form-label">${I18n.t('veh_installment_value')} (${I18n.t('unit_currency')})</label>
                                <input type="number" class="form-input" id="vehValorCuota" value="${vehicle?.valorCuota || ''}" placeholder="50000">
                            </div>
                            <div class="form-group">
                                <label class="form-label">${I18n.t('veh_remaining_installments')}</label>
                                <input type="text" class="form-input" id="vehCuotasRestantes" readonly style="background:var(--bg-tertiary);" value="${(vehicle?.cuotasTotales || 0) - (vehicle?.cuotasPagas || 0) || ''}">
                            </div>
                        </div>
                    </div>

                    <div style="font-weight:600; margin-top:var(--space-4); margin-bottom:var(--space-3); color:var(--color-primary);">
                        ${I18n.t('veh_insurance_title')}
                    </div>
                    <div class="repair-form-grid">
                        <div class="form-group">
                            <label class="form-label">${I18n.t('veh_insurance_company')} *</label>
                            <input type="text" class="form-input" id="vehCompaniaSeguro" value="${vehicle?.companiaSeguro || ''}" placeholder="La Caja, Sancor, etc.">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Costo Seguro Mensual ($)</label>
                            <input type="number" class="form-input" id="vehCostoSeguroMensual" value="${vehicle?.costoSeguroMensual !== undefined ? vehicle.costoSeguroMensual : 70000}" placeholder="70000">
                        </div>
                    </div>
                    <div class="repair-form-grid">
                        <div class="form-group">
                            <label class="form-label">${I18n.t('veh_coverage_type')}</label>
                            <input type="text" class="form-input" id="vehTipoCobertura" value="${vehicle?.tipoCobertura || ''}" placeholder="Terceros Completo">
                        </div>
                        <div class="form-group">
                            <label class="form-label">${I18n.t('veh_emergency_phone')}</label>
                            <input type="tel" class="form-input" id="vehTelefonoAuxilio" value="${vehicle?.telefonoAuxilio || ''}" placeholder="0800...">
                        </div>
                    </div>
                </div>

                <!-- Propulsión y Costos Operativos por Km -->
                <div style="border-top:1px solid var(--border-color); padding-top:var(--space-4); margin-top:var(--space-2);">
                    <div style="font-weight:700; margin-bottom:var(--space-3); color:var(--color-primary); display:flex; align-items:center; gap:8px;">
                        <span>⚡ Propulsión y Costos Operativos por Km</span>
                    </div>

                    <div class="repair-form-grid">
                        <div class="form-group">
                            <label class="form-label">Tipo de Motorización *</label>
                            <select class="form-select" id="vehMotorType" onchange="VehiclesModule.onMotorTypeChanged()">
                                <option value="gnc" ${vehicle?.motorType === 'gnc' || !vehicle?.motorType ? 'selected' : ''}>⛽ Nafta + GNC</option>
                                <option value="electric" ${vehicle?.motorType === 'electric' ? 'selected' : ''}>⚡ 100% Eléctrico (EV)</option>
                                <option value="hybrid" ${vehicle?.motorType === 'hybrid' ? 'selected' : ''}>🔋 Híbrido (HEV / PHEV)</option>
                                <option value="nafta" ${vehicle?.motorType === 'nafta' ? 'selected' : ''}>🛢️ Nafta Tradicional</option>
                                <option value="diesel" ${vehicle?.motorType === 'diesel' ? 'selected' : ''}>🚜 Diésel / Gasoil</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label class="form-label">Costo Combustible/GNC/Energía ($/km)</label>
                            <input type="number" step="0.5" class="form-input" id="vehCostoCombustibleKm" 
                                value="${vehicle?.costoCombustibleKm !== undefined ? vehicle.costoCombustibleKm : (vehicle?.motorType === 'electric' ? 20 : (vehicle?.motorType === 'hybrid' ? 55 : (vehicle?.motorType === 'nafta' ? 115 : 48)))}" 
                                placeholder="Ej: 48">
                        </div>
                    </div>

                    <div class="repair-form-grid">
                        <div class="form-group">
                            <label class="form-label">Costo 4 Neumáticos c/60.000 km ($)</label>
                            <input type="number" class="form-input" id="vehCostoNeumaticos" 
                                value="${vehicle?.costoNeumaticos !== undefined ? vehicle.costoNeumaticos : 540000}" 
                                placeholder="540000">
                        </div>
                        <div class="form-group" id="vehAceiteGroup">
                            <label class="form-label">Cambio Aceite c/10.000 km ($)</label>
                            <input type="number" class="form-input" id="vehCostoCambioAceite" 
                                value="${vehicle?.motorType === 'electric' ? 0 : (vehicle?.costoCambioAceite !== undefined ? vehicle.costoCambioAceite : 85000)}" 
                                ${vehicle?.motorType === 'electric' ? 'disabled style="background:var(--bg-tertiary); opacity:0.6;"' : ''} 
                                placeholder="85000">
                            <div id="vehAceiteHint" style="font-size:0.75rem; color:${vehicle?.motorType === 'electric' ? '#10b981' : 'var(--text-tertiary)'}; margin-top:2px;">
                                ${vehicle?.motorType === 'electric' ? '⚡ $0/km (Autos eléctricos no usan aceite de motor)' : 'Service completo cada 10.000 km'}
                            </div>
                        </div>
                    </div>

                    <div class="form-group">
                        <label class="form-label">Kilómetros Mensuales Estimados</label>
                        <input type="number" class="form-input" id="vehKmMensualesEstimados" 
                            value="${vehicle?.kmMensualesEstimados || 5000}" placeholder="5000">
                    </div>
                </div>

                <!-- RTO/VTV -->
                <div style="border-top:1px solid var(--border-color); padding-top:var(--space-4); margin-top:var(--space-2);">
                    <div style="font-weight:600; margin-bottom:var(--space-3); color:var(--color-primary);">
                        🔧 ${I18n.t('vtv_title')}
                    </div>
                    <div class="repair-form-grid">
                        <div class="form-group">
                            <label class="form-label">${I18n.t('vtv_issue_date')}</label>
                            <input type="date" class="form-input" id="vehVtvIssue"
                                value="${vehicle?.vtvIssueDate || ''}">
                        </div>
                        <div class="form-group">
                            <label class="form-label">${I18n.t('vtv_expiry_date')}</label>
                            <input type="date" class="form-input" id="vehVtvExpiry"
                                value="${vehicle?.vtvExpiryDate || ''}">
                        </div>
                    </div>
                </div>

                <!-- Alertas de Mantenimiento Flexibles -->
                <div style="border-top:1px solid var(--border-color); padding-top:var(--space-4); margin-top:var(--space-2);">
                    <div style="font-weight:600; margin-bottom:var(--space-3); color:var(--color-primary);">
                        🔧 Alertas de Mantenimiento Flexibles
                    </div>
                    <div class="repair-form-grid">
                        <div class="form-group">
                            <label class="form-label">Intervalo Correa (${Units.distanceLabel()}) *</label>
                            <input type="number" class="form-input" id="vehBeltInterval"
                                value="${vehicle ? Units.displayDistance(vehicle.beltIntervalKm !== undefined ? vehicle.beltIntervalKm : 60000) : Units.displayDistance(60000)}"
                                inputmode="numeric">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Advertencia Previa (${Units.distanceLabel()}) *</label>
                            <input type="number" class="form-input" id="vehBeltWarning"
                                value="${vehicle ? Units.displayDistance(vehicle.beltWarningKm !== undefined ? vehicle.beltWarningKm : 5000) : Units.displayDistance(5000)}"
                                inputmode="numeric">
                        </div>
                    </div>
                    <div style="font-size:0.75rem; color:var(--text-tertiary); margin-top:-5px; margin-bottom:var(--space-3);">
                        Define cuándo generar alertas críticas y preventivas según el kilometraje de este coche en particular.
                    </div>
                </div>

                <!-- Zona Base (GPS Geofencing) -->
                <div style="border-top:1px solid var(--border-color); padding-top:var(--space-4); margin-top:var(--space-2);">
                    <div style="font-weight:600; margin-bottom:var(--space-3); color:var(--color-primary);">
                        ${I18n.t('veh_base_zone')}
                    </div>
                    <div class="form-group">
                        <label class="form-label">${I18n.t('veh_zone_label')}</label>
                        <input type="text" class="form-input" id="vehZonaBaseLabel"
                            value="${vehicle?.zonaBaseLabel || ''}" placeholder="Domicilio Chofer / Zona Base"
                            style="background:#ffffff !important; color:#000000 !important; font-size:14px !important; font-weight:700 !important; border:2px solid #000000 !important;">
                    </div>
                    <div class="repair-form-grid">
                        <div class="form-group">
                            <label class="form-label">Latitud</label>
                            <input type="number" class="form-input" id="vehZonaBaseLat"
                                value="${vehicle?.zonaBaseLat || ''}" step="0.0001" placeholder="-33.0232"
                                style="background:#ffffff !important; color:#000000 !important; font-size:14px !important; font-weight:700 !important; border:2px solid #000000 !important;">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Longitud</label>
                            <input type="number" class="form-input" id="vehZonaBaseLng"
                                value="${vehicle?.zonaBaseLng || ''}" step="0.0001" placeholder="-60.6389"
                                style="background:#ffffff !important; color:#000000 !important; font-size:14px !important; font-weight:700 !important; border:2px solid #000000 !important;">
                        </div>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Radio (metros)</label>
                        <input type="number" class="form-input" id="vehZonaBaseRadius"
                            value="${vehicle?.zonaBaseRadiusM || 200}" placeholder="200"
                            style="background:#ffffff !important; color:#000000 !important; font-size:14px !important; font-weight:700 !important; border:2px solid #000000 !important;">
                    </div>
                </div>
            `,
            `
                <button class="btn btn-secondary" onclick="Components.closeModal()">${I18n.t('cancel')}</button>
                <button class="btn btn-primary" onclick="VehiclesModule.saveVehicle('${vehicleId || ''}')">${I18n.t('save')}</button>
            `
        );
    }

    async function saveVehicle(vehicleId) {
        const name = document.getElementById('vehName')?.value.trim();
        const plate = document.getElementById('vehPlate')?.value.trim().toUpperCase();
        const year = parseInt(document.getElementById('vehYear')?.value) || null;
        const odometer = parseFloat(document.getElementById('vehOdometer')?.value);
        const status = document.getElementById('vehStatus')?.value;
        const color = document.getElementById('vehColor')?.value;
        const vtvIssueDate = document.getElementById('vehVtvIssue')?.value || null;
        const vtvExpiryDate = document.getElementById('vehVtvExpiry')?.value || null;

        // Finanzas y Seguros
        const metodoPago = document.getElementById('vehMetodoPago')?.value;
        const esPrendario = document.getElementById('vehEsPrendario')?.checked || false;
        const fechaOtorgamiento = document.getElementById('vehFechaOtorgamiento')?.value || null;
        const diaVencimientoStr = document.getElementById('vehDiaVencimiento')?.value;
        const diaVencimiento = diaVencimientoStr ? parseInt(diaVencimientoStr) : null;
        const cuotasTotales = parseInt(document.getElementById('vehCuotasTotales')?.value) || 0;
        const cuotasPagas = parseInt(document.getElementById('vehCuotasPagas')?.value) || 0;
        const valorCuota = parseFloat(document.getElementById('vehValorCuota')?.value) || 0;
        const companiaSeguro = document.getElementById('vehCompaniaSeguro')?.value.trim();
        const tipoCobertura = document.getElementById('vehTipoCobertura')?.value.trim() || '';
        const telefonoAuxilio = document.getElementById('vehTelefonoAuxilio')?.value.trim() || '';

        // VALIDACIÓN DE CAMPOS OBLIGATORIOS
        if (!name || !plate || !year || isNaN(odometer) || !status || !color || !metodoPago || !companiaSeguro) {
            Components.showToast(I18n.t('error') + ': ' + I18n.t('required') + ' (Completa todos los campos con *)', 'danger');
            return;
        }

        const odometerKm = Units.toKm(odometer);

        const vehicleType = document.getElementById('vehType')?.value || 'auto';
        const motoSubType = (vehicleType === 'moto') ? (document.getElementById('vehMotoSubType')?.value || 'remis') : null;

        const data = {
            name, plate, year,
            currentOdometer: odometerKm,
            status,
            color,
            vehicleType,
            motoSubType,
            metodoPago,
            esPrendario,
            cuotasTotales,
            cuotasPagas,
            valorCuota,
            companiaSeguro,
            tipoCobertura,
            telefonoAuxilio
        };

        // Costos Operativos por Km y Propulsión
        const costoSeguroMensual = parseFloat(document.getElementById('vehCostoSeguroMensual')?.value);
        if (!isNaN(costoSeguroMensual)) data.costoSeguroMensual = costoSeguroMensual;

        const motorType = document.getElementById('vehMotorType')?.value || 'gnc';
        data.motorType = motorType;

        const costoCombustibleKm = parseFloat(document.getElementById('vehCostoCombustibleKm')?.value);
        if (!isNaN(costoCombustibleKm)) data.costoCombustibleKm = costoCombustibleKm;

        const costoNeumaticos = parseFloat(document.getElementById('vehCostoNeumaticos')?.value);
        if (!isNaN(costoNeumaticos)) data.costoNeumaticos = costoNeumaticos;

        const costoCambioAceite = motorType === 'electric' ? 0 : parseFloat(document.getElementById('vehCostoCambioAceite')?.value);
        if (!isNaN(costoCambioAceite)) data.costoCambioAceite = costoCambioAceite;

        const kmMensualesEstimados = parseInt(document.getElementById('vehKmMensualesEstimados')?.value);
        if (!isNaN(kmMensualesEstimados)) data.kmMensualesEstimados = kmMensualesEstimados;
        
        if (fechaOtorgamiento) data.fechaOtorgamiento = fechaOtorgamiento;
        if (diaVencimiento !== null) data.diaVencimiento = diaVencimiento;

        // Mantenimiento Flexible
        const beltInterval = parseFloat(document.getElementById('vehBeltInterval')?.value);
        const beltWarning = parseFloat(document.getElementById('vehBeltWarning')?.value);
        data.beltIntervalKm = !isNaN(beltInterval) ? Units.toKm(beltInterval) : 60000;
        data.beltWarningKm = !isNaN(beltWarning) ? Units.toKm(beltWarning) : 5000;

        // Zona Base (GPS Geofencing)
        const zonaBaseLabel = document.getElementById('vehZonaBaseLabel')?.value.trim();
        const zonaBaseLat = parseFloat(document.getElementById('vehZonaBaseLat')?.value);
        const zonaBaseLng = parseFloat(document.getElementById('vehZonaBaseLng')?.value);
        const zonaBaseRadiusM = parseInt(document.getElementById('vehZonaBaseRadius')?.value) || 200;

        if (zonaBaseLabel) data.zonaBaseLabel = zonaBaseLabel;
        if (!isNaN(zonaBaseLat)) data.zonaBaseLat = zonaBaseLat;
        if (!isNaN(zonaBaseLng)) data.zonaBaseLng = zonaBaseLng;
        data.zonaBaseRadiusM = zonaBaseRadiusM;

        if (vtvIssueDate) data.vtvIssueDate = vtvIssueDate;
        if (vtvExpiryDate) data.vtvExpiryDate = vtvExpiryDate;

        if (vehicleId && vehicleId !== '' && vehicleId !== 'null') {
            // Preservar datos existentes que no están en el form (aceite, neumáticos, VTV, zona base, etc.)
            const existing = await DB.get('vehicles', vehicleId);
            const merged = Object.assign({}, existing || {}, data, { id: vehicleId });
            if (existing) {
                if (!vtvIssueDate && existing.vtvIssueDate) merged.vtvIssueDate = existing.vtvIssueDate;
                if (!vtvExpiryDate && existing.vtvExpiryDate) merged.vtvExpiryDate = existing.vtvExpiryDate;
                if (!zonaBaseLabel && existing.zonaBaseLabel) merged.zonaBaseLabel = existing.zonaBaseLabel;
                if (isNaN(zonaBaseLat) && existing.zonaBaseLat) merged.zonaBaseLat = existing.zonaBaseLat;
                if (isNaN(zonaBaseLng) && existing.zonaBaseLng) merged.zonaBaseLng = existing.zonaBaseLng;
                if (!merged.zonaBaseRadiusM && existing.zonaBaseRadiusM) merged.zonaBaseRadiusM = existing.zonaBaseRadiusM;
                if (merged.beltIntervalKm === undefined && existing.beltIntervalKm !== undefined) merged.beltIntervalKm = existing.beltIntervalKm;
                if (merged.beltWarningKm === undefined && existing.beltWarningKm !== undefined) merged.beltWarningKm = existing.beltWarningKm;
            }
            await DB.put('vehicles', merged);
        } else {
            await DB.add('vehicles', data);
        }

        Components.closeModal();
        Components.showToast(I18n.t('success') + ' ✅', 'success');
        if (_openVehicleId && vehicleId && String(_openVehicleId) === String(vehicleId)) {
            await _refreshListInPlace();
            await openDetail(vehicleId, { preserveScroll: true });
        } else {
            const refreshed = await _refreshListInPlace();
            if (!refreshed) Router.navigate('vehicles');
        }
    }

    // --- Editor RTO/VTV para vehículos existentes ---
    async function showVtvEditor(vehicleId) {
        const vehicle = await DB.get('vehicles', vehicleId);
        if (!vehicle) return;

        Components.showModal(
            `🔧 ${I18n.t('vtv_title')} — ${vehicle.name}`,
            `
                <div class="form-group">
                    <label class="form-label">${I18n.t('vtv_issue_date')} *</label>
                    <input type="date" class="form-input" id="editVtvIssue"
                        value="${vehicle.vtvIssueDate || ''}">
                </div>
                <div class="form-group">
                    <label class="form-label">${I18n.t('vtv_expiry_date')} *</label>
                    <input type="date" class="form-input" id="editVtvExpiry"
                        value="${vehicle.vtvExpiryDate || ''}">
                </div>
            `,
            `
                <button class="btn btn-secondary" onclick="Components.closeModal()">${I18n.t('cancel')}</button>
                <button class="btn btn-primary" onclick="VehiclesModule.saveVtv('${vehicleId}')">${I18n.t('save')}</button>
            `
        );
    }

    async function saveVtv(vehicleId) {
        const issueDate = document.getElementById('editVtvIssue')?.value;
        const expiryDate = document.getElementById('editVtvExpiry')?.value;

        if (!issueDate || !expiryDate) {
            Components.showToast(I18n.t('vtv_required'), 'danger');
            return;
        }

        const vehicle = await DB.get('vehicles', vehicleId);
        if (!vehicle) return;

        vehicle.vtvIssueDate = issueDate;
        vehicle.vtvExpiryDate = expiryDate;

        await DB.put('vehicles', vehicle);
        Components.closeModal();
        Components.showToast(I18n.t('success') + ' ✅', 'success');
        if (_openVehicleId && String(_openVehicleId) === String(vehicleId)) {
            await _refreshListInPlace();
            await openDetail(vehicleId, { preserveScroll: true });
        } else {
            const refreshed = await _refreshListInPlace();
            if (!refreshed) Router.navigate('vehicles');
        }
    }

    function deleteVehicle(id) {
        const targetId = String(id || _openVehicleId || '').trim();
        if (!targetId || targetId === 'undefined' || targetId === 'null') {
            Components.showToast('Error: ID de vehículo inválido. Volvé a abrir la unidad e intentá nuevamente.', 'danger');
            return;
        }

        Components.confirm(
            I18n.t('veh_delete_confirm'),
            async () => {
                const removed = await DB.remove('vehicles', targetId);
                if (removed === false) {
                    throw new Error('No se pudo eliminar el vehículo en la base de datos (ID inválido o sin permisos).');
                }
                closeDetail();
                try {
                    const rowBtn = document.querySelector(`.veh-compact-btn[data-vehicle-id="${targetId.replace(/"/g, '\\"')}"]`);
                    if (rowBtn) rowBtn.remove();
                } catch (_) {}
                Components.showToast('Vehículo eliminado ✅', 'success');
                const refreshed = await _refreshListInPlace();
                if (!refreshed) {
                    await Router.navigate('vehicles');
                }
            }
        );
    }

    // Funciones dinámicas del formulario de finanzas
    function calcRemaining() {
        const total = parseInt(document.getElementById('vehCuotasTotales')?.value) || 0;
        const pagas = parseInt(document.getElementById('vehCuotasPagas')?.value) || 0;
        const rest = document.getElementById('vehCuotasRestantes');
        if (rest) {
            let val = total - pagas;
            rest.value = val < 0 ? 0 : val;
        }
    }

    function toggleFinanceFields() {
        const method = document.getElementById('vehMetodoPago')?.value;
        const fields = document.getElementById('financeFields');
        if (fields) {
            fields.style.display = method === 'Crédito' ? 'block' : 'none';
        }
    }

    function togglePrendario() {
        const isChecked = document.getElementById('vehEsPrendario')?.checked;
        const warning = document.getElementById('prendarioWarning');
        if (warning) {
            warning.style.display = isChecked ? 'block' : 'none';
        }
    }

    function toggleExpand(vehicleId) {
        return openDetail(vehicleId);
    }

    function onMotorTypeChanged() {
        const type = document.getElementById('vehMotorType')?.value;
        const isElectric = type === 'electric';
        const inputCombustible = document.getElementById('vehCostoCombustibleKm');
        const inputAceite = document.getElementById('vehCostoCambioAceite');
        const hintAceite = document.getElementById('vehAceiteHint');

        if (inputCombustible) {
            if (type === 'electric') inputCombustible.value = 20;
            else if (type === 'hybrid') inputCombustible.value = 55;
            else if (type === 'nafta') inputCombustible.value = 115;
            else if (type === 'diesel') inputCombustible.value = 105;
            else inputCombustible.value = 48;
        }

        if (inputAceite && hintAceite) {
            if (isElectric) {
                inputAceite.value = 0;
                inputAceite.disabled = true;
                inputAceite.style.background = 'var(--bg-tertiary)';
                inputAceite.style.opacity = '0.6';
                hintAceite.innerHTML = '⚡ $0/km (Autos eléctricos no usan aceite de motor)';
                hintAceite.style.color = '#10b981';
            } else {
                if (parseFloat(inputAceite.value) === 0) inputAceite.value = 85000;
                inputAceite.disabled = false;
                inputAceite.style.background = '';
                inputAceite.style.opacity = '';
                hintAceite.innerHTML = 'Service completo cada 10.000 km';
                hintAceite.style.color = 'var(--text-tertiary)';
            }
        }
    }

    function onVehicleTypeChange(type) {
        const hiddenInput = document.getElementById('vehType');
        if (hiddenInput) hiddenInput.value = type;

        const btnAuto = document.getElementById('btnTypeAuto');
        const btnMoto = document.getElementById('btnTypeMoto');
        const subSection = document.getElementById('motoSubtypeSection');
        const nameLabel = document.getElementById('vehNameLabel');
        const nameInput = document.getElementById('vehName');
        const colorLabel = document.getElementById('vehColorLabel');
        const datalist = document.getElementById('vehCatalogList');
        const motorType = document.getElementById('vehMotorType');

        if (type === 'moto') {
            if (btnAuto) {
                btnAuto.style.borderColor = 'var(--border-color, #334155)';
                btnAuto.style.background = 'var(--bg-secondary, #1e293b)';
            }
            if (btnMoto) {
                btnMoto.style.borderColor = '#f59e0b';
                btnMoto.style.background = 'rgba(245,158,11,0.18)';
            }
            if (subSection) subSection.style.display = 'block';
            if (nameLabel) nameLabel.innerText = 'Marca / Modelo de la Moto *';
            if (colorLabel) colorLabel.innerText = `${I18n.t('veh_color_moto') || 'Color de la Moto'} *`;
            if (nameInput && (!nameInput.value || nameInput.value.trim() === '')) {
                nameInput.placeholder = 'Ej: Honda Wave 110S o Rouser 200';
            }
            if (datalist) {
                datalist.innerHTML = MOTO_CATALOG_ARG.map(c => `<option value="${c}">`).join('');
            }
            if (motorType && motorType.value === 'gnc') {
                motorType.value = 'nafta';
                onMotorTypeChanged();
            }
        } else {
            if (btnAuto) {
                btnAuto.style.borderColor = 'var(--color-primary, #6366f1)';
                btnAuto.style.background = 'rgba(99,102,241,0.18)';
            }
            if (btnMoto) {
                btnMoto.style.borderColor = 'var(--border-color, #334155)';
                btnMoto.style.background = 'var(--bg-secondary, #1e293b)';
            }
            if (subSection) subSection.style.display = 'none';
            if (nameLabel) nameLabel.innerText = `${I18n.t('veh_name')} *`;
            if (colorLabel) colorLabel.innerText = `${I18n.t('veh_color')} *`;
            if (nameInput) {
                nameInput.placeholder = 'Ej: Toyota Corolla 2020 (Busca marca o modelo)';
            }
            if (datalist) {
                datalist.innerHTML = CAR_CATALOG_ARG.map(c => `<option value="${c}">`).join('');
            }
        }
    }

    function onMotoSubtypeChange(sub) {
        const hiddenInput = document.getElementById('vehMotoSubType');
        if (hiddenInput) hiddenInput.value = sub;

        const btnRemis = document.getElementById('btnSubRemis');
        const btnCadete = document.getElementById('btnSubCadete');

        if (sub === 'remis') {
            if (btnRemis) {
                btnRemis.style.borderColor = '#f59e0b';
                btnRemis.style.background = 'rgba(245,158,11,0.22)';
            }
            if (btnCadete) {
                btnCadete.style.borderColor = 'var(--border-color, #334155)';
                btnCadete.style.background = 'var(--bg-secondary, #1e293b)';
            }
        } else {
            if (btnRemis) {
                btnRemis.style.borderColor = 'var(--border-color, #334155)';
                btnRemis.style.background = 'var(--bg-secondary, #1e293b)';
            }
            if (btnCadete) {
                btnCadete.style.borderColor = '#f59e0b';
                btnCadete.style.background = 'rgba(245,158,11,0.22)';
            }
        }
    }

    return {
        render, openDetail, closeDetail, cleanup,
        openVehicleCosts, openBeltEditor, openOilEditor,
        showForm, saveVehicle, deleteVehicle, showVtvEditor, saveVtv,
        calcRemaining, toggleFinanceFields, togglePrendario, toggleExpand,
        onMotorTypeChanged, onVehicleTypeChange, onMotoSubtypeChange
    };
})();
