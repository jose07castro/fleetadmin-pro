/* ============================================
   FleetAdmin Pro — Motor de Mapas Gratuito (Leaflet)
   Soporte Retina/HD + Selector de Capas (Oscuro / Claro / Satélite)
   ============================================ */

const FleetMapEngine = (() => {
    const STORAGE_KEY = 'fleet_map_layer';
    const LAYER_ORDER = ['dark', 'light', 'satellite'];

    const LAYER_META = {
        dark: {
            id: 'dark',
            icon: '🌙',
            label: 'Oscuro',
            title: 'Vista Oscura (Esri Dark Gray)'
        },
        light: {
            id: 'light',
            icon: '☀️',
            label: 'Claro',
            title: 'Vista Clara (Esri Calles)'
        },
        satellite: {
            id: 'satellite',
            icon: '🛰️',
            label: 'Satélite',
            title: 'Vista Satélite (Esri + Calles)'
        }
    };

    function getDefaultLayer() {
        try {
            const saved = localStorage.getItem(STORAGE_KEY)
                || localStorage.getItem('gpsMapStyle')
                || localStorage.getItem('radarMapStyle');
            if (saved && LAYER_META[saved]) {
                return saved;
            }
        } catch (_) {}

        try {
            if (typeof document !== 'undefined' && document.body && document.body.classList.contains('light-theme')) {
                return 'light';
            }
        } catch (_) {}

        return 'dark';
    }

    function saveLayer(layerId) {
        const clean = LAYER_META[layerId] ? layerId : 'dark';
        try {
            localStorage.setItem(STORAGE_KEY, clean);
            localStorage.setItem('gpsMapStyle', clean);
            localStorage.setItem('radarMapStyle', clean);
        } catch (_) {}
        return clean;
    }

    function getNextLayer(currentLayer) {
        const idx = LAYER_ORDER.indexOf(currentLayer);
        if (idx === -1) return 'dark';
        return LAYER_ORDER[(idx + 1) % LAYER_ORDER.length];
    }

    function getLayerMeta(layerId) {
        return LAYER_META[layerId] || LAYER_META.dark;
    }

    function _createTileLayers(layerId) {
        if (typeof L === 'undefined') return [];
        const clean = LAYER_META[layerId] ? layerId : 'dark';

        if (clean === 'light') {
            return [
                L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
                    maxNativeZoom: 19,
                    maxZoom: 20,
                    attribution: 'Tiles &copy; Esri'
                })
            ];
        }

        if (clean === 'satellite') {
            return [
                L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
                    maxNativeZoom: 19,
                    maxZoom: 20,
                    attribution: 'Tiles &copy; Esri'
                }),
                L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', {
                    maxNativeZoom: 18,
                    maxZoom: 20,
                    pane: 'overlayPane',
                    opacity: 0.92
                }),
                L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
                    maxNativeZoom: 16,
                    maxZoom: 20,
                    pane: 'overlayPane',
                    opacity: 0.92
                })
            ];
        }

        // 'dark' (default)
        return [
            L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
                maxNativeZoom: 16,
                maxZoom: 19,
                attribution: 'Tiles &copy; Esri'
            }),
            L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {
                maxNativeZoom: 16,
                maxZoom: 19,
                pane: 'overlayPane',
                opacity: 0.92
            })
        ];
    }

    function applyLayer(leafletMap, layerId) {
        if (!leafletMap || typeof L === 'undefined') return 'dark';
        const clean = saveLayer(layerId);

        if (Array.isArray(leafletMap._fleetBaseLayers)) {
            leafletMap._fleetBaseLayers.forEach(tl => {
                try { leafletMap.removeLayer(tl); } catch (_) {}
            });
        }

        const nextLayers = _createTileLayers(clean);
        nextLayers.forEach(tl => tl.addTo(leafletMap));
        leafletMap._fleetBaseLayers = nextLayers;
        leafletMap._fleetActiveLayer = clean;
        return clean;
    }

    function createMap(containerElOrId, options = {}) {
        if (typeof L === 'undefined') {
            throw new Error('Leaflet (L) no está cargado');
        }
        const el = typeof containerElOrId === 'string'
            ? document.getElementById(containerElOrId)
            : containerElOrId;
        if (!el) return null;

        const center = Array.isArray(options.center)
            ? options.center
            : [options.lat ?? -32.9468, options.lng ?? -60.6393];
        const zoom = options.zoom ?? 13;

        const leafletMap = L.map(el, {
            center,
            zoom,
            zoomControl: options.zoomControl !== undefined ? options.zoomControl : false,
            attributionControl: options.attributionControl !== undefined ? options.attributionControl : false,
            preferCanvas: false,
            tap: true
        });

        const initialLayer = options.layerId || getDefaultLayer();
        applyLayer(leafletMap, initialLayer);

        // Asegurar render correcto cuando el contenedor termina animaciones de layout
        const safeInvalidate = () => {
            try { leafletMap.invalidateSize(false); } catch (_) {}
        };
        setTimeout(safeInvalidate, 150);
        setTimeout(safeInvalidate, 450);

        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            const onResize = () => safeInvalidate();
            window.addEventListener('resize', onResize);
            if (typeof leafletMap.on === 'function') {
                leafletMap.on('unload', () => {
                    try { window.removeEventListener('resize', onResize); } catch (_) {}
                });
            }
        }

        return leafletMap;
    }

    function updateSwitcherButton(btnOrId, layerId) {
        const btn = typeof btnOrId === 'string' ? document.getElementById(btnOrId) : btnOrId;
        if (!btn) return;
        const meta = getLayerMeta(layerId);
        btn.title = `${meta.title} — Tocá para cambiar vista`;
        btn.setAttribute('aria-label', btn.title);
        btn.dataset.layer = meta.id;
        btn.innerHTML = `<span class="fleet-layer-icon">${meta.icon}</span><span class="fleet-layer-text">${meta.label}</span>`;
        btn.classList.remove('layer-dark', 'layer-light', 'layer-satellite');
        btn.classList.add(`layer-${meta.id}`);
    }

    function toLatLngTuple(pos) {
        if (!pos) return null;
        if (Array.isArray(pos) && pos.length >= 2) {
            return [Number(pos[0]), Number(pos[1])];
        }
        if (typeof pos.lat === 'function' && typeof pos.lng === 'function') {
            return [Number(pos.lat()), Number(pos.lng())];
        }
        if (pos.lat !== undefined && pos.lng !== undefined) {
            return [Number(pos.lat), Number(pos.lng)];
        }
        return null;
    }

    function wrapLatLng(lat, lng) {
        const numLat = Number(lat);
        const numLng = Number(lng);
        return {
            lat: () => numLat,
            lng: () => numLng,
            latValue: numLat,
            lngValue: numLng
        };
    }

    function createHtmlMarkerClass(options = {}) {
        const labelSelector = options.labelSelector || '.gps-fleet-label';
        const useCssVars = Boolean(options.useCssVars);

        return class FleetHtmlMarker {
            constructor(latlng, html, popupHtml = null, width = 30, height = 30) {
                const tuple = toLatLngTuple(latlng) || [0, 0];
                this._lat = tuple[0];
                this._lng = tuple[1];
                this.html = html || '';
                this.popupHtml = popupHtml || null;
                this.width = width;
                this.height = height;
                this.pixelOffsetX = 0;
                this.pixelOffsetY = 0;
                this.labelDx = 0;
                this.labelDy = 0;
                this.baseZIndex = 10;
                this._map = null;
                this._lMarker = null;
                this._wrapperEl = null;

                if (typeof L !== 'undefined') {
                    const icon = L.divIcon({
                        className: 'fleet-leaflet-div-icon',
                        html: `<div class="fleet-marker-inner" style="position:relative;width:${this.width}px;height:${this.height}px;box-sizing:border-box;">${this.html}</div>`,
                        iconSize: [this.width, this.height],
                        iconAnchor: [this.width / 2, this.height / 2],
                        popupAnchor: [0, -(this.height / 2)]
                    });

                    this._lMarker = L.marker([this._lat, this._lng], {
                        icon,
                        interactive: true,
                        keyboard: false,
                        zIndexOffset: this.baseZIndex
                    });

                    if (this.popupHtml) {
                        this._lMarker.bindPopup(this.popupHtml, {
                            maxWidth: 300,
                            autoPan: true
                        });
                    }

                    this._lMarker.on('add', () => {
                        this._syncDom();
                    });
                }
            }

            _syncDom() {
                if (!this._lMarker) return;
                const el = typeof this._lMarker.getElement === 'function' ? this._lMarker.getElement() : null;
                if (!el) return;
                const inner = el.querySelector('.fleet-marker-inner');
                this._wrapperEl = inner || el;
                if (inner) {
                    inner.style.transform = (this.pixelOffsetX || this.pixelOffsetY)
                        ? `translate(${this.pixelOffsetX}px, ${this.pixelOffsetY}px)`
                        : '';
                }
                const lbl = el.querySelector(labelSelector);
                if (lbl) {
                    if (useCssVars) {
                        lbl.style.setProperty('--label-dx', `${this.labelDx}px`);
                        lbl.style.setProperty('--label-dy', `${this.labelDy}px`);
                        if (this.labelDx !== 0 || this.labelDy !== 0) {
                            lbl.classList.add('label-offset-active');
                        } else {
                            lbl.classList.remove('label-offset-active');
                        }
                    } else {
                        lbl.style.transform = `translate(calc(-50% + ${this.labelDx}px), ${this.labelDy}px)`;
                        if (this.labelDx !== 0 || this.labelDy !== 0) {
                            lbl.style.boxShadow = '0 6px 14px rgba(0,0,0,0.78)';
                        }
                    }
                }
            }

            setMap(targetMap) {
                if (!this._lMarker) {
                    this._map = targetMap || null;
                    return;
                }
                if (targetMap) {
                    this._map = targetMap;
                    if (!targetMap.hasLayer(this._lMarker)) {
                        this._lMarker.addTo(targetMap);
                    }
                    this._syncDom();
                } else {
                    if (this._map) {
                        try { this._map.removeLayer(this._lMarker); } catch (_) {}
                    } else {
                        try { this._lMarker.remove(); } catch (_) {}
                    }
                    this._map = null;
                }
            }

            getMap() {
                return this._map;
            }

            setPosition(latlng) {
                const tuple = toLatLngTuple(latlng);
                if (!tuple) return;
                this._lat = tuple[0];
                this._lng = tuple[1];
                if (this._lMarker) {
                    this._lMarker.setLatLng(tuple);
                }
            }

            getPosition() {
                return wrapLatLng(this._lat, this._lng);
            }

            setHtml(html) {
                this.html = html || '';
                if (!this._lMarker) return;
                const el = typeof this._lMarker.getElement === 'function' ? this._lMarker.getElement() : null;
                const inner = el ? el.querySelector('.fleet-marker-inner') : null;
                if (inner) {
                    inner.innerHTML = this.html;
                    this._syncDom();
                } else {
                    const icon = L.divIcon({
                        className: 'fleet-leaflet-div-icon',
                        html: `<div class="fleet-marker-inner" style="position:relative;width:${this.width}px;height:${this.height}px;box-sizing:border-box;">${this.html}</div>`,
                        iconSize: [this.width, this.height],
                        iconAnchor: [this.width / 2, this.height / 2],
                        popupAnchor: [0, -(this.height / 2)]
                    });
                    this._lMarker.setIcon(icon);
                    this._syncDom();
                }
            }

            setPopupContent(content) {
                this.popupHtml = content;
                if (!this._lMarker) return;
                if (typeof this._lMarker.getPopup === 'function' && this._lMarker.getPopup()) {
                    this._lMarker.setPopupContent(content || '');
                } else if (content) {
                    this._lMarker.bindPopup(content, { maxWidth: 300, autoPan: true });
                }
            }

            openPopup() {
                if (this._lMarker && this._map && this.popupHtml) {
                    this._lMarker.openPopup();
                }
            }

            setVisualClusterStyle({ carDx = 0, carDy = 0, labelDx = 0, labelDy = 0, zIndex = 10 } = {}) {
                this.pixelOffsetX = carDx;
                this.pixelOffsetY = carDy;
                this.labelDx = labelDx;
                this.labelDy = labelDy;
                this.baseZIndex = zIndex;
                if (this._lMarker && typeof this._lMarker.setZIndexOffset === 'function') {
                    this._lMarker.setZIndexOffset(Number(zIndex) || 10);
                }
                this._syncDom();
            }
        };
    }

    return {
        LAYER_ORDER,
        LAYER_META,
        getDefaultLayer,
        saveLayer,
        getNextLayer,
        getLayerMeta,
        applyLayer,
        createMap,
        updateSwitcherButton,
        toLatLngTuple,
        wrapLatLng,
        createHtmlMarkerClass
    };
})();
