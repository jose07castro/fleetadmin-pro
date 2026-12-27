/* ============================================
   FleetAdmin Pro — Motor de Mapas Vectorial HD (MapLibre GL JS + OpenFreeMap)
   100% Gratuito sin API Key • Oscuro Personalizado (#000/#0A0A0A/#4A4A4A/#707070/#FFF) / Claro / Satélite
   ============================================ */

const FleetMapEngine = (() => {
    const STORAGE_KEY = 'fleet_map_layer';
    const LAYER_ORDER = ['dark', 'light', 'satellite'];

    const STYLE_URLS = {
        dark: 'https://tiles.openfreemap.org/styles/dark',
        light: 'https://tiles.openfreemap.org/styles/liberty'
    };

    const LAYER_META = {
        dark: {
            id: 'dark',
            icon: '🌙',
            label: 'Oscuro',
            title: 'Vista Oscura Vectorial HD (Negro / Calles Grises / Letras Blancas)'
        },
        light: {
            id: 'light',
            icon: '☀️',
            label: 'Claro',
            title: 'Vista Clara Vectorial HD (OpenFreeMap Liberty)'
        },
        satellite: {
            id: 'satellite',
            icon: '🛰️',
            label: 'Satélite',
            title: 'Vista Satélite (Esri World Imagery + Calles)'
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

    function _buildSatelliteStyle() {
        return {
            version: 8,
            sources: {
                'esri-satellite': {
                    type: 'raster',
                    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
                    tileSize: 256,
                    maxzoom: 19,
                    attribution: 'Tiles &copy; Esri'
                },
                'esri-transportation': {
                    type: 'raster',
                    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}'],
                    tileSize: 256,
                    maxzoom: 18
                },
                'esri-places': {
                    type: 'raster',
                    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
                    tileSize: 256,
                    maxzoom: 16
                }
            },
            layers: [
                {
                    id: 'esri-satellite-layer',
                    type: 'raster',
                    source: 'esri-satellite'
                },
                {
                    id: 'esri-transportation-layer',
                    type: 'raster',
                    source: 'esri-transportation',
                    paint: { 'raster-opacity': 0.92 }
                },
                {
                    id: 'esri-places-layer',
                    type: 'raster',
                    source: 'esri-places',
                    paint: { 'raster-opacity': 0.92 }
                }
            ]
        };
    }

    function _getStyleSpec(layerId) {
        const clean = LAYER_META[layerId] ? layerId : 'dark';
        if (clean === 'light') return STYLE_URLS.light;
        if (clean === 'satellite') return _buildSatelliteStyle();
        return STYLE_URLS.dark;
    }

    function _safeSetPaint(mlMap, layerId, prop, value) {
        try {
            mlMap.setPaintProperty(layerId, prop, value);
        } catch (_) {}
    }

    function _safeSetLayout(mlMap, layerId, prop, value) {
        try {
            mlMap.setLayoutProperty(layerId, prop, value);
        } catch (_) {}
    }

    function applyCustomDarkVectorStyle(mlMap) {
        if (!mlMap || typeof mlMap.getStyle !== 'function') return;
        let style;
        try {
            style = mlMap.getStyle();
        } catch (_) {
            return;
        }
        const layers = (style && Array.isArray(style.layers)) ? style.layers : [];

        for (const layer of layers) {
            if (!layer || !layer.id) continue;
            const id = String(layer.id);
            const srcLayer = String(layer['source-layer'] || '');

            // 1. Fondo del mapa (#000000) y manzanas / edificios (#0A0A0A)
            if (id === 'background' || layer.type === 'background') {
                _safeSetPaint(mlMap, id, 'background-color', '#000000');
                continue;
            }

            if (layer.type === 'fill') {
                if (id === 'building' || srcLayer === 'building') {
                    _safeSetPaint(mlMap, id, 'fill-color', '#0A0A0A');
                    _safeSetPaint(mlMap, id, 'fill-outline-color', '#181818');
                } else if (id.includes('water') || srcLayer === 'water') {
                    _safeSetPaint(mlMap, id, 'fill-color', '#050B14');
                } else {
                    _safeSetPaint(mlMap, id, 'fill-color', '#0A0A0A');
                    if (id.includes('residential')) {
                        _safeSetPaint(mlMap, id, 'fill-opacity', 0.85);
                    }
                }
                continue;
            }

            // 2. Calles secundarias (#4A4A4A) y avenidas/bulevares (#707070)
            if (layer.type === 'line') {
                if (srcLayer === 'transportation' || id.startsWith('highway_') || id.startsWith('road_') || id.includes('bridge_') || id.includes('tunnel_')) {
                    if (id.includes('railway')) {
                        _safeSetPaint(mlMap, id, 'line-color', '#2B2B2B');
                    } else if (id.includes('casing')) {
                        _safeSetPaint(mlMap, id, 'line-color', '#383838');
                        _safeSetPaint(mlMap, id, 'line-opacity', 1);
                    } else if (
                        id.includes('major') ||
                        id.includes('motorway') ||
                        id.includes('primary') ||
                        id.includes('trunk') ||
                        id.includes('secondary')
                    ) {
                        _safeSetPaint(mlMap, id, 'line-color', '#707070');
                        _safeSetPaint(mlMap, id, 'line-opacity', 1);
                    } else if (id.includes('path')) {
                        _safeSetPaint(mlMap, id, 'line-color', '#3A3A3A');
                        _safeSetPaint(mlMap, id, 'line-opacity', 0.85);
                    } else {
                        _safeSetPaint(mlMap, id, 'line-color', '#4A4A4A');
                        _safeSetPaint(mlMap, id, 'line-opacity', 1);
                    }
                } else if (id.includes('water') || srcLayer === 'waterway') {
                    _safeSetPaint(mlMap, id, 'line-color', '#081426');
                } else if (id.includes('boundary') || srcLayer === 'boundary') {
                    _safeSetPaint(mlMap, id, 'line-color', '#333333');
                }
                continue;
            }

            // 3. Letras blancas (#FFFFFF) con halo negro (#000000, ancho 1.5) y fuente grande (13px-16px+)
            if (layer.type === 'symbol') {
                if (id.startsWith('road_oneway')) {
                    _safeSetPaint(mlMap, id, 'icon-opacity', 0.7);
                    continue;
                }
                if (
                    srcLayer === 'transportation_name' ||
                    srcLayer === 'place' ||
                    srcLayer === 'water_name' ||
                    id.startsWith('highway_name') ||
                    id.startsWith('place_') ||
                    id.includes('water_name')
                ) {
                    _safeSetPaint(mlMap, id, 'text-color', '#FFFFFF');
                    _safeSetPaint(mlMap, id, 'text-halo-color', '#000000');
                    _safeSetPaint(mlMap, id, 'text-halo-width', 1.5);
                    _safeSetPaint(mlMap, id, 'text-halo-blur', 0.3);
                    _safeSetPaint(mlMap, id, 'text-opacity', 1);

                    if (id.includes('city_large')) {
                        _safeSetLayout(mlMap, id, 'text-size', ['interpolate', ['linear'], ['zoom'], 10, 15, 13, 16.5, 16, 18, 19, 19]);
                    } else if (id.startsWith('place_')) {
                        _safeSetLayout(mlMap, id, 'text-size', ['interpolate', ['linear'], ['zoom'], 10, 13.5, 13, 15, 16, 16.5, 19, 17.5]);
                    } else {
                        _safeSetLayout(mlMap, id, 'text-size', ['interpolate', ['linear'], ['zoom'], 10, 13, 13, 14, 15, 15, 17, 16, 19, 17]);
                        if (id === 'highway_name_other') {
                            _safeSetLayout(mlMap, id, 'symbol-spacing', 260);
                        }
                    }
                }
            }
        }
    }

    function applyLayer(mapInstance, layerId) {
        if (!mapInstance) return 'dark';
        const clean = saveLayer(layerId);
        mapInstance._fleetActiveLayer = clean;

        const outer = mapInstance._fleetOuterContainer || (typeof mapInstance.getContainer === 'function' ? mapInstance.getContainer() : null);
        if (outer && outer.classList) {
            outer.classList.toggle('fleet-map-dark-theme', clean === 'dark');
            outer.classList.toggle('fleet-map-light-theme', clean === 'light');
        }

        const spec = _getStyleSpec(clean);
        if (typeof mapInstance.setStyle === 'function') {
            try {
                mapInstance.setStyle(spec);
            } catch (e) {
                console.warn('[FleetMapEngine] Error aplicando estilo MapLibre:', e);
            }
        }
        return clean;
    }

    function createMap(containerElOrId, options = {}) {
        if (typeof maplibregl === 'undefined') {
            throw new Error('MapLibre GL (maplibregl) no está cargado');
        }
        const el = typeof containerElOrId === 'string'
            ? document.getElementById(containerElOrId)
            : containerElOrId;
        if (!el) return null;

        // Si el contenedor ya posee controles superpuestos (botones, loader), montar MapLibre en un subcontenedor vacío
        let mountEl = el;
        let createdSurface = null;
        if (typeof document !== 'undefined' && typeof el.insertBefore === 'function' && el.children && el.children.length > 0) {
            const existingSurface = typeof el.querySelector === 'function' ? el.querySelector('.fleet-maplibre-surface') : null;
            if (existingSurface) {
                existingSurface.innerHTML = '';
                mountEl = existingSurface;
            } else {
                createdSurface = document.createElement('div');
                createdSurface.className = 'fleet-maplibre-surface';
                createdSurface.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; z-index:1;';
                el.insertBefore(createdSurface, el.firstChild);
                mountEl = createdSurface;
            }
        }

        const tuple = Array.isArray(options.center)
            ? options.center
            : [options.lat ?? -32.9468, options.lng ?? -60.6393];
        const initialZoom = options.zoom ?? 13;
        const initialLayer = LAYER_META[options.layerId] ? options.layerId : getDefaultLayer();

        if (el.classList) {
            el.classList.toggle('fleet-map-dark-theme', initialLayer === 'dark');
            el.classList.toggle('fleet-map-light-theme', initialLayer === 'light');
        }

        const mlMap = new maplibregl.Map({
            container: mountEl,
            style: _getStyleSpec(initialLayer),
            center: [Number(tuple[1]), Number(tuple[0])], // MapLibre usa [lng, lat]
            zoom: initialZoom,
            attributionControl: options.attributionControl !== undefined ? options.attributionControl : false,
            scrollZoom: options.scrollZoom !== undefined ? options.scrollZoom : true,
            dragPan: options.dragPan !== undefined ? options.dragPan : true,
            touchZoomRotate: options.touchZoomRotate !== undefined ? options.touchZoomRotate : true,
            doubleClickZoom: options.doubleClickZoom !== undefined ? options.doubleClickZoom : true,
            pitchWithRotate: false,
            dragRotate: false
        });

        mlMap._fleetActiveLayer = initialLayer;
        mlMap._fleetOuterContainer = el;
        mlMap._fleetSurfaceEl = createdSurface;

        if (options.zoomControl !== false && typeof maplibregl.NavigationControl === 'function' && typeof mlMap.addControl === 'function') {
            try {
                mlMap.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
            } catch (_) {}
        }

        // Personalizar estilo negro/gris/blanco HD cada vez que carga style.load en Modo Oscuro
        if (typeof mlMap.on === 'function') {
            mlMap.on('style.load', () => {
                if (mlMap._fleetActiveLayer === 'dark') {
                    applyCustomDarkVectorStyle(mlMap);
                }
            });
        }

        // Adaptadores de compatibilidad [lat, lng] para GPSModule y RadarModule
        const _origPanTo = typeof mlMap.panTo === 'function' ? mlMap.panTo.bind(mlMap) : null;
        const _origFitBounds = typeof mlMap.fitBounds === 'function' ? mlMap.fitBounds.bind(mlMap) : null;
        const _origRemove = typeof mlMap.remove === 'function' ? mlMap.remove.bind(mlMap) : null;

        mlMap.panTo = (latlng, animOpts) => {
            const t = toLatLngTuple(latlng);
            if (!t || !_origPanTo) return;
            return _origPanTo([t[1], t[0]], animOpts || { duration: 350 });
        };

        mlMap.setView = (latlng, zoom) => {
            const t = toLatLngTuple(latlng);
            if (!t) return;
            if (typeof mlMap.jumpTo === 'function') {
                mlMap.jumpTo({
                    center: [t[1], t[0]],
                    zoom: typeof zoom === 'number' ? zoom : (typeof mlMap.getZoom === 'function' ? mlMap.getZoom() : 13)
                });
            }
        };

        mlMap.fitBounds = (boundsOrPoints, opts = {}) => {
            if (!_origFitBounds || !boundsOrPoints) return;
            let bounds = boundsOrPoints;
            if (Array.isArray(boundsOrPoints)) {
                bounds = createLatLngBounds(boundsOrPoints);
            }
            if (!bounds) return;
            const mappedOpts = { ...opts };
            if (Array.isArray(opts.padding)) {
                mappedOpts.padding = {
                    top: opts.padding[0] ?? 40,
                    bottom: opts.padding[0] ?? 40,
                    left: opts.padding[1] ?? opts.padding[0] ?? 40,
                    right: opts.padding[1] ?? opts.padding[0] ?? 40
                };
            }
            return _origFitBounds(bounds, mappedOpts);
        };

        mlMap.invalidateSize = () => {
            try {
                if (typeof mlMap.resize === 'function') mlMap.resize();
            } catch (_) {}
        };

        mlMap.latLngToContainerPoint = (latlng) => {
            const t = toLatLngTuple(latlng);
            if (!t || typeof mlMap.project !== 'function') return null;
            return mlMap.project([t[1], t[0]]);
        };

        const safeResize = () => {
            try {
                if (typeof mlMap.resize === 'function') mlMap.resize();
            } catch (_) {}
        };
        const t1 = setTimeout(safeResize, 150);
        const t2 = setTimeout(safeResize, 450);

        let onResize = null;
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            onResize = () => safeResize();
            window.addEventListener('resize', onResize);
        }

        mlMap.remove = () => {
            clearTimeout(t1);
            clearTimeout(t2);
            if (onResize && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                try { window.removeEventListener('resize', onResize); } catch (_) {}
                onResize = null;
            }
            if (_origRemove) {
                try { _origRemove(); } catch (_) {}
            }
            if (mlMap._fleetSurfaceEl && mlMap._fleetSurfaceEl.parentNode) {
                try { mlMap._fleetSurfaceEl.parentNode.removeChild(mlMap._fleetSurfaceEl); } catch (_) {}
            }
        };

        return mlMap;
    }

    function createLatLngBounds(positions) {
        if (typeof maplibregl === 'undefined' || typeof maplibregl.LngLatBounds !== 'function') return null;
        const bounds = new maplibregl.LngLatBounds();
        if (Array.isArray(positions)) {
            for (const p of positions) {
                const t = toLatLngTuple(p);
                if (t && !isNaN(t[0]) && !isNaN(t[1])) {
                    bounds.extend([t[1], t[0]]);
                }
            }
        }
        return bounds;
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
                this._mlMarker = null;
                this._mlPopup = null;
                this._rootEl = null;
                this._wrapperEl = null;
                this._onPopupClose = null;
                this._popupClassName = '';
                this._popupCloseBound = false;
                this._suppressPopupClose = false;

                if (typeof maplibregl !== 'undefined' && typeof document !== 'undefined') {
                    const rootEl = document.createElement('div');
                    rootEl.className = 'fleet-maplibre-marker';
                    rootEl.style.width = `${this.width}px`;
                    rootEl.style.height = `${this.height}px`;
                    rootEl.style.cursor = 'pointer';
                    rootEl.style.zIndex = String(this.baseZIndex);

                    const inner = document.createElement('div');
                    inner.className = 'fleet-marker-inner';
                    inner.style.position = 'relative';
                    inner.style.width = `${this.width}px`;
                    inner.style.height = `${this.height}px`;
                    inner.style.boxSizing = 'border-box';
                    inner.innerHTML = this.html;
                    rootEl.appendChild(inner);

                    this._rootEl = rootEl;
                    this._wrapperEl = inner;

                    this._mlMarker = new maplibregl.Marker({
                        element: rootEl,
                        anchor: 'center'
                    }).setLngLat([this._lng, this._lat]);

                    if (this.popupHtml && typeof maplibregl.Popup === 'function') {
                        this._mlPopup = new maplibregl.Popup({
                            offset: Math.round(this.height / 2) + 4,
                            maxWidth: '300px',
                            closeButton: true
                        }).setHTML(this.popupHtml);
                        this._mlMarker.setPopup(this._mlPopup);
                    }
                }
            }

            _syncDom() {
                if (this._rootEl) {
                    this._rootEl.style.zIndex = String(Number(this.baseZIndex) || 10);
                }
                const inner = this._wrapperEl;
                if (!inner) return;

                inner.style.transform = (this.pixelOffsetX || this.pixelOffsetY)
                    ? `translate(${this.pixelOffsetX}px, ${this.pixelOffsetY}px)`
                    : '';

                const lbl = typeof inner.querySelector === 'function' ? inner.querySelector(labelSelector) : null;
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
                if (!this._mlMarker) {
                    this._map = targetMap || null;
                    return;
                }
                if (targetMap) {
                    this._map = targetMap;
                    this._mlMarker.addTo(targetMap);
                    this._syncDom();
                } else {
                    this._suppressPopupClose = true;
                    try { if (this._mlPopup && typeof this._mlPopup.remove === 'function') this._mlPopup.remove(); } catch (_) {}
                    try { if (this._mlMarker && typeof this._mlMarker.remove === 'function') this._mlMarker.remove(); } catch (_) {}
                    this._suppressPopupClose = false;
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
                if (this._mlMarker) {
                    this._mlMarker.setLngLat([this._lng, this._lat]);
                }
            }

            getPosition() {
                return wrapLatLng(this._lat, this._lng);
            }

            setHtml(html) {
                this.html = html || '';
                if (this._wrapperEl) {
                    this._wrapperEl.innerHTML = this.html;
                    this._syncDom();
                }
            }

            setPopupContent(content, popupOpts = null) {
                this.popupHtml = content;
                if (popupOpts && typeof popupOpts.onClose === 'function') {
                    this._onPopupClose = popupOpts.onClose;
                }
                if (popupOpts && popupOpts.className) {
                    this._popupClassName = popupOpts.className;
                }
                if (!this._mlMarker) return;
                if (this._mlPopup) {
                    this._mlPopup.setHTML(content || '');
                    if (this._popupClassName && typeof this._mlPopup.addClassName === 'function') {
                        try { this._mlPopup.addClassName(this._popupClassName); } catch (_) {}
                    }
                } else if (content && typeof maplibregl !== 'undefined' && typeof maplibregl.Popup === 'function') {
                    const pOpts = {
                        offset: Math.round(this.height / 2) + 4,
                        maxWidth: (popupOpts && popupOpts.maxWidth) || '300px',
                        closeButton: true
                    };
                    if (this._popupClassName) pOpts.className = this._popupClassName;
                    this._mlPopup = new maplibregl.Popup(pOpts).setHTML(content);
                    this._popupCloseBound = true;
                    this._mlPopup.on('close', () => {
                        if (!this._suppressPopupClose && typeof this._onPopupClose === 'function') {
                            this._onPopupClose();
                        }
                    });
                    this._mlMarker.setPopup(this._mlPopup);
                }
            }

            setPopupCloseHandler(cb) {
                this._onPopupClose = typeof cb === 'function' ? cb : null;
                if (this._mlPopup && !this._popupCloseBound) {
                    this._popupCloseBound = true;
                    this._mlPopup.on('close', () => {
                        if (!this._suppressPopupClose && typeof this._onPopupClose === 'function') {
                            this._onPopupClose();
                        }
                    });
                }
            }

            setPopupClassName(cls) {
                this._popupClassName = cls || '';
                if (this._mlPopup && cls && typeof this._mlPopup.addClassName === 'function') {
                    try { this._mlPopup.addClassName(cls); } catch (_) {}
                }
            }

            closePopup() {
                if (this._mlPopup && typeof this._mlPopup.isOpen === 'function' && this._mlPopup.isOpen()) {
                    this._suppressPopupClose = true;
                    try { this._mlMarker.togglePopup(); } catch (_) {}
                    this._suppressPopupClose = false;
                }
            }

            openPopup() {
                if (this._mlMarker && this._map && this.popupHtml) {
                    if (this._mlPopup && typeof this._mlPopup.isOpen === 'function' && !this._mlPopup.isOpen()) {
                        this._suppressPopupClose = false;
                        this._mlMarker.togglePopup();
                    }
                }
            }

            setVisualClusterStyle({ carDx = 0, carDy = 0, labelDx = 0, labelDy = 0, zIndex = 10 } = {}) {
                this.pixelOffsetX = carDx;
                this.pixelOffsetY = carDy;
                this.labelDx = labelDx;
                this.labelDy = labelDy;
                this.baseZIndex = zIndex;
                this._syncDom();
            }
        };
    }

    return {
        LAYER_ORDER,
        LAYER_META,
        STYLE_URLS,
        getDefaultLayer,
        saveLayer,
        getNextLayer,
        getLayerMeta,
        applyCustomDarkVectorStyle,
        applyLayer,
        createMap,
        createLatLngBounds,
        updateSwitcherButton,
        toLatLngTuple,
        wrapLatLng,
        createHtmlMarkerClass
    };
})();
