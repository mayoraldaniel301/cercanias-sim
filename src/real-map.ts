import 'maplibre-gl/dist/maplibre-gl.css';
import { Protocol } from 'pmtiles';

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

export function updateRealTrains(
  map: unknown,
  trains: Array<{ id: string; lineShort: string; color: string; lon: number; lat: number; active: boolean }>
) {
  const m = map as { getSource?: (id: string) => { setData?: (d: unknown) => void } | undefined };
  const src = m.getSource?.('cercanias-trains');
  if (!src?.setData) return;
  const features = trains
    .filter((t) => t.active)
    .map((t) => ({
      type: 'Feature',
      properties: { id: t.id, lineShort: t.lineShort, color: t.color },
      geometry: { type: 'Point', coordinates: [t.lon, t.lat] },
    }));
  src.setData({ type: 'FeatureCollection', features });
}

let protocolAdded = false;

export function buildPmtilesStyle(theme: 'light' | 'dark') {
  const isDark = theme === 'dark';
  return {
    version: 8 as const,
    sources: {
      'protomaps-regional': {
        type: 'vector' as const,
        url: 'pmtiles://./data/madrid-regional.pmtiles',
        maxzoom: 12,
      },
      protomaps: {
        type: 'vector' as const,
        url: 'pmtiles://./data/madrid.pmtiles',
        maxzoom: 14,
        attribution: '© OpenStreetMap contributors · Protomaps',
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background' as const,
        paint: { 'background-color': isDark ? '#0b1120' : '#f1f5f9' },
      },
      {
        id: 'water-reg',
        type: 'fill' as const,
        source: 'protomaps-regional',
        'source-layer': 'water',
        paint: { 'fill-color': isDark ? '#082f49' : '#7dd3fc' },
      },
      {
        id: 'landuse-park-reg',
        type: 'fill' as const,
        source: 'protomaps-regional',
        'source-layer': 'landuse',
        paint: { 'fill-color': isDark ? '#064e3b' : '#bbf7d0', 'fill-opacity': 0.55 },
      },
      {
        id: 'roads-minor-reg',
        type: 'line' as const,
        source: 'protomaps-regional',
        'source-layer': 'roads',
        paint: { 'line-color': isDark ? '#1e293b' : '#cbd5e1', 'line-width': 0.8 },
      },
      {
        id: 'roads-major-reg',
        type: 'line' as const,
        source: 'protomaps-regional',
        'source-layer': 'roads',
        filter: ['in', ['get', 'pmap:kind'], ['literal', ['highway', 'major_road']]] as unknown as ['==', string, string],
        paint: { 'line-color': isDark ? '#475569' : '#94a3b8', 'line-width': 1.8 },
      },
      {
        id: 'water',
        type: 'fill' as const,
        source: 'protomaps',
        'source-layer': 'water',
        paint: { 'fill-color': isDark ? '#082f49' : '#7dd3fc' },
      },
      {
        id: 'landuse-park',
        type: 'fill' as const,
        source: 'protomaps',
        'source-layer': 'landuse',
        paint: { 'fill-color': isDark ? '#064e3b' : '#bbf7d0', 'fill-opacity': 0.55 },
      },
      {
        id: 'roads-minor',
        type: 'line' as const,
        source: 'protomaps',
        'source-layer': 'roads',
        paint: { 'line-color': isDark ? '#1e293b' : '#cbd5e1', 'line-width': 0.8 },
      },
      {
        id: 'roads-major',
        type: 'line' as const,
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['in', ['get', 'pmap:kind'], ['literal', ['highway', 'major_road']]] as unknown as ['==', string, string],
        paint: { 'line-color': isDark ? '#475569' : '#94a3b8', 'line-width': 2 },
      },
      {
        id: 'buildings-3d',
        type: 'fill-extrusion' as const,
        source: 'protomaps',
        'source-layer': 'buildings',
        minzoom: 13.5,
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
  const m = map as { setLayoutProperty?: (id: string, prop: string, val: string) => void };
  try {
    m.setLayoutProperty?.(layerId, 'visibility', visible ? 'visible' : 'none');
  } catch {}
}

export async function mountRealMap(
  container: HTMLElement,
  data: RealNetworkData,
  theme: 'light' | 'dark',
  onSelectStation: (name: string) => void,
  onSelectTrain?: (id: string, lineShort: string) => void
) {
  const maplibregl = await import('maplibre-gl');
  (maplibregl as unknown as { setWorkerUrl: (u: string) => void }).setWorkerUrl('./maplibre-gl-worker.mjs');

  if (!protocolAdded) {
    const protocol = new Protocol();
    maplibregl.addProtocol('pmtiles', protocol.tile);
    protocolAdded = true;
  }

  const map = new maplibregl.Map({
    container,
    style: buildPmtilesStyle(theme),
    center: [-3.7038, 40.4168],
    zoom: 10.2,
    minZoom: 9.2,
    maxBounds: [
      [-4.45, 39.95],
      [-3.15, 41.05],
    ],
  });

  (window as unknown as { __map?: unknown }).__map = map;

  map.on('load', async () => {
    try {
      const geoRes = await fetch('./data/vias-madrid.geojson');
      const geoData = await geoRes.json();
      map.addSource('cercanias-lines', { type: 'geojson', data: geoData });
    } catch {
      map.addSource('cercanias-lines', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    map.addLayer({
      id: 'cercanias-lines-casing',
      type: 'line',
      source: 'cercanias-lines',
      paint: {
        'line-color': theme === 'dark' ? '#020617' : '#ffffff',
        'line-width': 6,
        'line-opacity': 0.85,
      },
    });

    map.addLayer({
      id: 'cercanias-lines-layer',
      type: 'line',
      source: 'cercanias-lines',
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 3.5,
        'line-opacity': 0.95,
      },
    });

    map.addSource('cercanias-trains', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    map.addLayer({
      id: 'cercanias-trains-layer',
      type: 'circle',
      source: 'cercanias-trains',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 7, 13, 10, 16, 14],
        'circle-color': ['get', 'color'],
        'circle-stroke-width': 2.5,
        'circle-stroke-color': '#ffffff',
      },
    });

    map.addLayer({
      id: 'cercanias-trains-labels',
      type: 'symbol',
      source: 'cercanias-trains',
      layout: {
        'text-field': ['get', 'lineShort'],
        'text-size': 10,
        'text-allow-overlap': true,
      },
      paint: {
        'text-color': '#ffffff',
        'text-halo-color': '#0f172a',
        'text-halo-width': 1.5,
      },
    });

    const stationFeatures = data.stations.map((s) => ({
      type: 'Feature' as const,
      properties: { name: s.name, isHub: s.isHub },
      geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] },
    }));

    map.addSource('cercanias-stations', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: stationFeatures },
    });

    map.addLayer({
      id: 'cercanias-stations-layer',
      type: 'circle',
      source: 'cercanias-stations',
      paint: {
        'circle-radius': ['case', ['get', 'isHub'], 6, 3.5],
        'circle-color': '#ffffff',
        'circle-stroke-width': 2,
        'circle-stroke-color': '#0f172a',
      },
    });

    map.on('click', 'cercanias-stations-layer', (e: { features?: Array<{ properties?: Record<string, unknown> }> }) => {
      const name = e.features?.[0]?.properties?.name;
      if (name) onSelectStation(String(name));
    });

    map.on('click', 'cercanias-trains-layer', (e) => {
      const props = e.features?.[0]?.properties;
      map.flyTo({ center: [e.lngLat.lng, e.lngLat.lat], zoom: Math.max(map.getZoom(), 13.5), duration: 600 });
      if (props?.id && onSelectTrain) onSelectTrain(String(props.id), String(props.lineShort || 'C-1'));
    });

    // Capa opcional Satélite PNOA (IGN, CC BY 4.0) y Relieve Terrarium (AWS Open Data)
    try {
      map.addSource('ign-pnoa', {
        type: 'raster',
        tiles: [
          'https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=OI.OrthoimageCoverage&STYLE=default&FORMAT=image/jpeg&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
        ],
        tileSize: 256,
        attribution: 'PNOA © Instituto Geográfico Nacional de España, CC BY 4.0',
      });
      map.addLayer(
        {
          id: 'ign-pnoa-layer',
          type: 'raster',
          source: 'ign-pnoa',
          layout: { visibility: 'none' },
        },
        'cercanias-lines-casing'
      );

      map.addSource('terrarium-dem', {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        tileSize: 256,
        encoding: 'terrarium',
      });
      map.addLayer(
        {
          id: 'hillshade-layer',
          type: 'hillshade',
          source: 'terrarium-dem',
          layout: { visibility: 'none' },
          paint: { 'hillshade-exaggeration': 0.35 },
        },
        'cercanias-lines-casing'
      );
    } catch {
      // Si falla la red, el mapa sigue funcionando offline con PMTiles
    }
  });

  return map;
}
