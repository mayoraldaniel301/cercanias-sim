import 'maplibre-gl/dist/maplibre-gl.css';
import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import {
  createTrainCustomLayer,
  type LineAtlasSpec,
  type SharedTrainLayerProvider,
  type TrainWebGLLayer,
} from './render/trainLayer';

export interface RealNetworkData {
  lines: Array<{ id: string; shortName: string; color: string; stationIds: string[] }>;
  stations: Array<{ id: string; name: string; lat: number; lon: number; isHub: boolean }>;
}

export function interpolateOnPolyline(coords: Array<[number, number]>, t: number): [number, number] {
  if (coords.length === 0) return [-3.7038, 40.4168];
  if (coords.length === 1 || t <= 0) return coords[0];
  if (t >= 1) return coords[coords.length - 1];
  const scaled = t * (coords.length - 1);
  const idx = Math.floor(scaled);
  const frac = scaled - idx;
  const a = coords[idx];
  const b = coords[Math.min(coords.length - 1, idx + 1)];
  return [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
}

let protocolAdded = false;

export function buildPmtilesStyle(theme: 'light' | 'dark'): StyleSpecification {
  const isDark = theme === 'dark';
  const bgColor = isDark ? '#0b1120' : '#f1f5f9';
  const waterColor = isDark ? '#1e293b' : '#bfdbfe';
  // Opacidad 1.0 para evitar costura de doble alfa entre regional y centro
  const parkColor = isDark ? '#0f281f' : '#c6f0d1';
  const minorRoad = isDark ? '#1e293b' : '#cbd5e1';
  const majorRoad = isDark ? '#334155' : '#94a3b8';

  return {
    version: 8,
    glyphs: './glyphs/{fontstack}/{range}.pbf',
    sources: {
      'protomaps-regional': {
        type: 'vector',
        url: 'pmtiles://./data/madrid-regional.pmtiles',
        maxzoom: 12,
      },
      protomaps: {
        type: 'vector',
        url: 'pmtiles://./data/madrid.pmtiles',
        maxzoom: 14,
        attribution: '© OpenStreetMap contributors · Protomaps',
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': bgColor },
      },
      {
        id: 'landuse-park-reg',
        type: 'fill',
        source: 'protomaps-regional',
        'source-layer': 'landuse',
        filter: ['in', ['get', 'pmap:kind'], ['literal', ['park', 'forest', 'wood', 'nature_reserve', 'grass']]] as unknown as ['==', string, string],
        paint: { 'fill-color': parkColor, 'fill-opacity': 1 },
      },
      {
        id: 'water-reg',
        type: 'fill',
        source: 'protomaps-regional',
        'source-layer': 'water',
        filter: ['in', ['get', 'pmap:kind'], ['literal', ['river', 'lake', 'pond', 'reservoir', 'stream', 'canal', 'water']]] as unknown as ['==', string, string],
        paint: { 'fill-color': waterColor, 'fill-opacity': 1, 'fill-antialias': false },
      },
      {
        id: 'roads-major-reg',
        type: 'line',
        source: 'protomaps-regional',
        'source-layer': 'roads',
        minzoom: 9,
        filter: ['in', ['get', 'pmap:kind'], ['literal', ['highway', 'major_road']]] as unknown as ['==', string, string],
        paint: { 'line-color': majorRoad, 'line-width': 1.6 },
      },
      {
        id: 'landuse-park',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landuse',
        minzoom: 12,
        paint: { 'fill-color': parkColor, 'fill-opacity': 1 },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'water',
        minzoom: 12,
        filter: ['in', ['get', 'pmap:kind'], ['literal', ['river', 'lake', 'pond', 'reservoir', 'stream', 'canal', 'water']]] as unknown as ['==', string, string],
        paint: { 'fill-color': waterColor, 'fill-opacity': 1, 'fill-antialias': false },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 12.5,
        paint: { 'line-color': minorRoad, 'line-width': 0.9 },
      },
      {
        id: 'roads-major',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 12,
        filter: ['in', ['get', 'pmap:kind'], ['literal', ['highway', 'major_road']]] as unknown as ['==', string, string],
        paint: { 'line-color': majorRoad, 'line-width': 2.1 },
      },
      {
        id: 'roads-labels',
        type: 'symbol',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 12.5,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name'], ''] as unknown as string,
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
          'text-max-angle': 30,
        },
        paint: {
          'text-color': isDark ? '#cbd5e1' : '#334155',
          'text-halo-color': isDark ? '#020617' : '#ffffff',
          'text-halo-width': 1.5,
        },
      },
      {
        id: 'places-labels',
        type: 'symbol',
        source: 'protomaps-regional',
        'source-layer': 'places',
        minzoom: 9.5,
        layout: {
          'text-field': ['coalesce', ['get', 'name'], ''] as unknown as string,
          'text-font': ['Noto Sans Regular'],
          'text-size': 12,
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': isDark ? '#e2e8f0' : '#0f172a',
          'text-halo-color': isDark ? '#020617' : '#ffffff',
          'text-halo-width': 1.8,
        },
      },
      {
        id: 'buildings-3d',
        type: 'fill-extrusion',
        source: 'protomaps',
        'source-layer': 'buildings',
        minzoom: 15,
        paint: {
          'fill-extrusion-color': isDark ? '#1e293b' : '#cbd5e1',
          'fill-extrusion-height': 12,
          'fill-extrusion-opacity': 0.75,
        },
      },
    ],
  };
}

export function toggleRealLayer(map: unknown, layerId: string, visible: boolean) {
  const m = map as {
    setLayoutProperty?: (id: string, prop: string, val: string) => void;
    setLayerZoomRange?: (id: string, minzoom: number, maxzoom: number) => void;
    setPaintProperty?: (id: string, prop: string, val: unknown) => void;
  };
  try {
    m.setLayoutProperty?.(layerId, 'visibility', visible ? 'visible' : 'none');
    if (layerId === 'ign-pnoa-layer') {
      // En modo Satélite, el halo oscuro en las vías es permanente en todos los zooms
      m.setLayerZoomRange?.('cercanias-lines-casing', visible ? 0 : 11.5, 24);
      if (visible) {
        m.setPaintProperty?.('cercanias-lines-casing', 'line-color', '#020617');
        m.setPaintProperty?.('cercanias-lines-casing', 'line-width', 7);
        m.setPaintProperty?.('cercanias-lines-casing', 'line-opacity', 0.95);
      } else {
        const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
        m.setPaintProperty?.('cercanias-lines-casing', 'line-color', isDark ? '#020617' : '#ffffff');
        m.setPaintProperty?.('cercanias-lines-casing', 'line-width', 6);
        m.setPaintProperty?.('cercanias-lines-casing', 'line-opacity', 0.85);
      }
    }
  } catch {
    // ignore if layer not yet loaded
  }
}

export interface RealMapMountOptions {
  container: HTMLElement;
  data: RealNetworkData;
  viasGeoJson: GeoJSON.FeatureCollection;
  theme: 'light' | 'dark';
  lineAtlas: LineAtlasSpec[];
  trainProvider: SharedTrainLayerProvider;
  hitTestTrain: (px: number, py: number, map: MapLibreMap) => { idx: number; lon: number; lat: number } | null;
  onSelectStation: (stationIdOrName: string) => void;
  onSelectTrain?: (idx: number) => void;
  onHoverTrain?: (idx: number, px: number, py: number) => void;
  onHoverStation?: (station: { id: string; name: string } | null, px: number, py: number) => void;
  onUserPan?: () => void;
}

export interface RealMapHandle {
  map: MapLibreMap;
  trainLayer: TrainWebGLLayer;
  applyTheme: (theme: 'light' | 'dark', satOn: boolean, reliefOn: boolean) => void;
}

export function extractTunnelPortals(viasGeoJson: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  const portals: GeoJSON.Feature[] = [];
  const seen: Array<[number, number]> = [];
  for (const f of viasGeoJson.features || []) {
    const props = f.properties as { tunnel?: boolean; shortName?: string } | null;
    if (!props?.tunnel || f.geometry?.type !== 'LineString') continue;
    const coords = f.geometry.coordinates as Array<[number, number]>;
    if (coords.length < 3) continue; // ignorar pasos inferiores cortos de 2 puntos
    const endpoints: Array<{ pt: [number, number]; next: [number, number] }> = [
      { pt: coords[0], next: coords[1] },
      { pt: coords[coords.length - 1], next: coords[coords.length - 2] },
    ];
    for (const ep of endpoints) {
      const dup = seen.some(
        (s) => Math.hypot((s[0] - ep.pt[0]) * 85000, (s[1] - ep.pt[1]) * 110540) < 35
      );
      if (dup) continue;
      seen.push(ep.pt);
      const dx = (ep.next[0] - ep.pt[0]) * 0.7615;
      const dy = ep.next[1] - ep.pt[1];
      const bearing = (Math.atan2(dx, dy) * 180) / Math.PI;
      portals.push({
        type: 'Feature',
        properties: { shortName: props.shortName || '', bearing },
        geometry: { type: 'Point', coordinates: ep.pt },
      });
    }
  }
  return { type: 'FeatureCollection', features: portals };
}

function ensureTunnelPortalIcon(map: MapLibreMap): void {
  if (map.hasImage('tunnel-portal')) return;
  const size = 28;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.roundRect(4, 6, 20, 16, 4);
  ctx.fill();
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(6, 21);
  ctx.lineTo(6, 13);
  ctx.arc(14, 13, 8, Math.PI, 0, false);
  ctx.lineTo(22, 21);
  ctx.stroke();
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(9, 20, 10, 2.5);
  const imgData = ctx.getImageData(0, 0, size, size);
  map.addImage('tunnel-portal', { width: size, height: size, data: imgData.data });
}

function addNetworkAndTrainLayers(
  map: MapLibreMap,
  data: RealNetworkData,
  viasGeoJson: GeoJSON.FeatureCollection,
  theme: 'light' | 'dark',
  trainLayer: TrainWebGLLayer,
  satOn: boolean,
  reliefOn: boolean
) {
  if (!map.getSource('cercanias-lines')) {
    map.addSource('cercanias-lines', { type: 'geojson', data: viasGeoJson, tolerance: 0.2 });
  }
  if (!map.getLayer('cercanias-lines-casing')) {
    map.addLayer({
      id: 'cercanias-lines-casing',
      type: 'line',
      source: 'cercanias-lines',
      minzoom: satOn ? 0 : 11.5,
      filter: ['all', ['!=', ['get', 'tunnel'], true], ['==', ['coalesce', ['get', 'source'], 'osm'], 'osm']] as unknown as ['==', string, string],
      paint: {
        'line-color': satOn || theme === 'dark' ? '#020617' : '#ffffff',
        'line-width': satOn ? 7 : 6,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, satOn ? 0.92 : 0.85, 14.8, 0],
      },
    });
  }
  if (!map.getLayer('cercanias-lines-layer')) {
    map.addLayer({
      id: 'cercanias-lines-layer',
      type: 'line',
      source: 'cercanias-lines',
      filter: ['all', ['!=', ['get', 'tunnel'], true], ['==', ['coalesce', ['get', 'source'], 'osm'], 'osm']] as unknown as ['==', string, string],
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3.5, 15.2, 1.4],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0.95, 15.2, 0.35],
      },
    });
  }
  if (!map.getLayer('cercanias-tunnels-casing')) {
    map.addLayer({
      id: 'cercanias-tunnels-casing',
      type: 'line',
      source: 'cercanias-lines',
      filter: ['==', ['get', 'tunnel'], true] as unknown as ['==', string, string],
      paint: {
        'line-color': 'rgba(15, 23, 42, 0.58)',
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 6, 15.5, 10],
        'line-opacity': 0.72,
      },
    });
  }
  if (!map.getLayer('cercanias-tunnels-layer')) {
    map.addLayer({
      id: 'cercanias-tunnels-layer',
      type: 'line',
      source: 'cercanias-lines',
      filter: ['==', ['get', 'tunnel'], true] as unknown as ['==', string, string],
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2.8, 15.2, 1.8],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0.75, 15.2, 0.48],
        'line-dasharray': [2.5, 2],
      },
    });
  }
  ensureTunnelPortalIcon(map);
  if (!map.getSource('cercanias-tunnel-portals')) {
    map.addSource('cercanias-tunnel-portals', {
      type: 'geojson',
      data: extractTunnelPortals(viasGeoJson),
    });
  }
  if (!map.getLayer('cercanias-tunnel-portals-layer')) {
    map.addLayer({
      id: 'cercanias-tunnel-portals-layer',
      type: 'symbol',
      source: 'cercanias-tunnel-portals',
      minzoom: 12.5,
      layout: {
        'icon-image': 'tunnel-portal',
        'icon-size': ['interpolate', ['linear'], ['zoom'], 12.5, 0.65, 16, 0.95],
        'icon-allow-overlap': true,
      },
    });
  }
  if (!map.getLayer('cercanias-gtfs-fallback-layer')) {
    map.addLayer({
      id: 'cercanias-gtfs-fallback-layer',
      type: 'line',
      source: 'cercanias-lines',
      filter: ['==', ['get', 'source'], 'gtfs_shape'] as unknown as ['==', string, string],
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 2.0,
        'line-opacity': 0.75,
        'line-dasharray': [1.2, 2],
      },
    });
  }
  if (!map.getLayer('cercanias-estimated-layer')) {
    map.addLayer({
      id: 'cercanias-estimated-layer',
      type: 'line',
      source: 'cercanias-lines',
      filter: ['==', ['get', 'source'], 'estimated'] as unknown as ['==', string, string],
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 1.6,
        'line-opacity': 0.55,
        'line-dasharray': [0.5, 2.5],
      },
    });
  }

  if (!map.getSource('cercanias-stations')) {
    const stationFeatures: GeoJSON.Feature[] = data.stations.map((s) => ({
      type: 'Feature',
      properties: { id: s.id, name: s.name, isHub: s.isHub },
      geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
    }));
    map.addSource('cercanias-stations', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: stationFeatures },
    });
  }
  if (!map.getLayer('cercanias-stations-layer')) {
    map.addLayer({
      id: 'cercanias-stations-layer',
      type: 'circle',
      source: 'cercanias-stations',
      paint: {
        'circle-radius': ['case', ['get', 'isHub'], 6, 3.5],
        'circle-color': '#ffffff',
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 1, 15, 0.25],
        'circle-stroke-width': 2,
        'circle-stroke-color': '#0f172a',
        'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 1, 15, 0.25],
      },
    });
  }

  if (!map.getLayer(trainLayer.id)) {
    map.addLayer(trainLayer);
  }

  try {
    if (!map.getSource('ign-pnoa')) {
      map.addSource('ign-pnoa', {
        type: 'raster',
        tiles: [
          'https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=OI.OrthoimageCoverage&STYLE=default&FORMAT=image/jpeg&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
        ],
        tileSize: 256,
        maxzoom: 17,
        attribution: 'PNOA © Instituto Geográfico Nacional de España, CC BY 4.0',
      });
    }
    if (!map.getLayer('ign-pnoa-layer')) {
      map.addLayer(
        {
          id: 'ign-pnoa-layer',
          type: 'raster',
          source: 'ign-pnoa',
          layout: { visibility: satOn ? 'visible' : 'none' },
        },
        'cercanias-lines-casing'
      );
    }

    if (!map.getSource('terrarium-dem')) {
      map.addSource('terrarium-dem', {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        tileSize: 256,
        encoding: 'terrarium',
      });
    }
    if (!map.getLayer('hillshade-layer')) {
      map.addLayer(
        {
          id: 'hillshade-layer',
          type: 'hillshade',
          source: 'terrarium-dem',
          layout: { visibility: reliefOn ? 'visible' : 'none' },
          paint: {
            'hillshade-exaggeration': 0.65,
            'hillshade-shadow-color': '#020617',
            'hillshade-highlight-color': '#f8fafc',
          },
        },
        'cercanias-lines-casing'
      );
    }
  } catch {
    // Si falla la red, el mapa sigue funcionando offline con PMTiles
  }
}

export async function mountRealMap(opts: RealMapMountOptions): Promise<RealMapHandle> {
  const maplibregl = await import('maplibre-gl');
  (maplibregl as unknown as { setWorkerUrl: (u: string) => void; config?: { MAX_PARALLEL_IMAGE_REQUESTS?: number } }).setWorkerUrl('./maplibre-gl-worker.mjs');
  const cfg = (maplibregl as unknown as { config?: { MAX_PARALLEL_IMAGE_REQUESTS?: number } }).config;
  if (cfg) cfg.MAX_PARALLEL_IMAGE_REQUESTS = 4;

  if (!protocolAdded) {
    const protocol = new Protocol();
    maplibregl.addProtocol('pmtiles', protocol.tile);
    protocolAdded = true;
  }

  const map = new maplibregl.Map({
    container: opts.container,
    style: buildPmtilesStyle(opts.theme),
    center: [-3.7038, 40.4168],
    zoom: 10.2,
    minZoom: 9.2,
    fadeDuration: 0,
    maxTileCacheSize: 64,
    maxBounds: [
      [-4.45, 39.95],
      [-3.15, 41.05],
    ],
  });

  const trainLayer = createTrainCustomLayer(opts.trainProvider, opts.lineAtlas);
  (window as unknown as { __map?: unknown; __trainLayer?: unknown }).__map = map;
  (window as unknown as { __map?: unknown; __trainLayer?: unknown }).__trainLayer = trainLayer;

  // Etiquetas permanentes con halo para las 5 estaciones principales (anclas separadas para evitar solapes)
  const MAIN_HUBS: Array<{ id: string; label: string; anchor: 'left' | 'right' | 'top-left' | 'bottom-left'; offset: [number, number] }> = [
    { id: '18000', label: 'Atocha', anchor: 'bottom-left', offset: [18, -10] },
    { id: '17000', label: 'Chamartín', anchor: 'left', offset: [22, 0] },
    { id: '18101', label: 'Sol', anchor: 'right', offset: [-10, -4] },
    { id: '18002', label: 'Nuevos Ministerios', anchor: 'left', offset: [10, 0] },
    { id: '18003', label: 'Méndez Álvaro', anchor: 'top-left', offset: [8, 8] },
  ];
  let hoveredHubLabel: { id: string; name: string } | null = null;
  for (const hub of MAIN_HUBS) {
    const st = opts.data.stations.find((s) => s.id === hub.id);
    if (!st) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'real-hub-label';
    btn.textContent = hub.label;
    btn.setAttribute('aria-label', `Estación ${st.name}`);
    btn.addEventListener('mouseenter', () => {
      hoveredHubLabel = { id: st.id, name: st.name };
      const pt = map.project([st.lon, st.lat]);
      opts.onHoverTrain?.(-1, 0, 0);
      opts.onHoverStation?.(hoveredHubLabel, pt.x, pt.y);
    });
    btn.addEventListener('mousemove', (ev) => {
      ev.stopPropagation();
    });
    btn.addEventListener('mouseleave', () => {
      hoveredHubLabel = null;
      opts.onHoverStation?.(null, 0, 0);
    });
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      map.flyTo({ center: [st.lon, st.lat], zoom: Math.max(map.getZoom(), 13.5), duration: 600 });
      opts.onSelectStation(st.id);
    });
    new maplibregl.Marker({ element: btn, anchor: hub.anchor, offset: hub.offset })
      .setLngLat([st.lon, st.lat])
      .addTo(map);
  }

  map.on('dragstart', () => {
    opts.onUserPan?.();
  });

  map.on('mousemove', (e) => {
    if (hoveredHubLabel) {
      const st = opts.data.stations.find((s) => s.id === hoveredHubLabel?.id);
      if (st) {
        const pt = map.project([st.lon, st.lat]);
        opts.onHoverStation?.(hoveredHubLabel, pt.x, pt.y);
      }
      return;
    }
    // Prioridad: estación sobre tren con tolerancia ±8 px alrededor del icono (ordenado por cercanía al cursor)
    const bbox: [[number, number], [number, number]] = [
      [e.point.x - 8, e.point.y - 8],
      [e.point.x + 8, e.point.y + 8],
    ];
    const stFeats = map.queryRenderedFeatures(bbox, {
      layers: map.getLayer('cercanias-stations-layer') ? ['cercanias-stations-layer'] : [],
    });
    if (stFeats.length > 1) {
      stFeats.sort((a, b) => {
        const ca = (a.geometry as GeoJSON.Point).coordinates;
        const cb = (b.geometry as GeoJSON.Point).coordinates;
        const pa = map.project([ca[0], ca[1]]);
        const pb = map.project([cb[0], cb[1]]);
        return Math.hypot(pa.x - e.point.x, pa.y - e.point.y) - Math.hypot(pb.x - e.point.x, pb.y - e.point.y);
      });
    }
    const stFeat = stFeats[0];
    if (stFeat?.properties?.name) {
      map.getCanvas().style.cursor = 'pointer';
      opts.onHoverTrain?.(-1, 0, 0);
      opts.onHoverStation?.(
        { id: String(stFeat.properties.id || stFeat.properties.name), name: String(stFeat.properties.name) },
        e.point.x,
        e.point.y
      );
      return;
    }
    opts.onHoverStation?.(null, 0, 0);

    const hit = opts.hitTestTrain(e.point.x, e.point.y, map);
    if (hit) {
      map.getCanvas().style.cursor = 'pointer';
      opts.onHoverTrain?.(hit.idx, e.point.x, e.point.y);
      return;
    }
    map.getCanvas().style.cursor = '';
    opts.onHoverTrain?.(-1, 0, 0);
  });

  const clusterPool: HTMLSpanElement[] = Array.from({ length: 8 }, () => {
    const el = document.createElement('span');
    el.className = 'train-cluster-badge hidden';
    opts.container.appendChild(el);
    return el;
  });
  let lastClusterUpdate = 0;
  map.on('render', () => {
    const now = performance.now();
    if (now - lastClusterUpdate < 200) return;
    lastClusterUpdate = now;
    const clusters = trainLayer.getClusters();
    for (let i = 0; i < clusterPool.length; i++) {
      const badge = clusterPool[i];
      if (i >= clusters.length) {
        badge.classList.add('hidden');
        continue;
      }
      const c = clusters[i];
      const lon = c.mercX * 360 - 180;
      const n = Math.PI - 2 * Math.PI * c.mercY;
      const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
      const pt = map.project([lon, lat]);
      badge.textContent = `×${c.count}`;
      badge.style.left = `${Math.round(pt.x + 12)}px`;
      badge.style.top = `${Math.round(pt.y - 12)}px`;
      badge.classList.remove('hidden');
    }
  });

  map.on('load', () => {
    addNetworkAndTrainLayers(map, opts.data, opts.viasGeoJson, opts.theme, trainLayer, false, false);
    map.triggerRepaint();
  });

  map.on('click', (e) => {
    const hit = opts.hitTestTrain(e.point.x, e.point.y, map);
    if (hit) {
      map.flyTo({ center: [hit.lon, hit.lat], zoom: Math.max(map.getZoom(), 14), duration: 600 });
      opts.onSelectTrain?.(hit.idx);
      return;
    }
    const feats = map.queryRenderedFeatures(e.point, {
      layers: map.getLayer('cercanias-stations-layer') ? ['cercanias-stations-layer'] : [],
    });
    const stFeat = feats[0];
    const stId = stFeat?.properties?.id || stFeat?.properties?.name;
    if (stId) {
      if (stFeat.geometry?.type === 'Point') {
        const coords = stFeat.geometry.coordinates as [number, number];
        map.flyTo({ center: coords, zoom: Math.max(map.getZoom(), 13.5), duration: 600 });
      }
      opts.onSelectStation(String(stId));
    }
  });

  const applyTheme = (theme: 'light' | 'dark', satOn: boolean, reliefOn: boolean) => {
    map.once('style.load', () => {
      addNetworkAndTrainLayers(map, opts.data, opts.viasGeoJson, theme, trainLayer, satOn, reliefOn);
      map.triggerRepaint();
    });
    map.setStyle(buildPmtilesStyle(theme));
  };

  return { map, trainLayer, applyTheme };
}
