import 'maplibre-gl/dist/maplibre-gl.css';

export interface RealNetworkData {
  lines: Array<{
    id: string;
    shortName: string;
    color: string;
    stationIds: string[];
  }>;
  stations: Array<{
    id: string;
    name: string;
    lat: number;
    lon: number;
    isHub: boolean;
  }>;
}

export async function mountRealMap(
  container: HTMLElement,
  data: RealNetworkData,
  onSelectStation: (name: string) => void
) {
  const maplibregl = await import('maplibre-gl');
  const map = new maplibregl.Map({
    container,
    style: 'https://tiles.openfreemap.org/styles/liberty',
    center: [-3.7038, 40.4168],
    zoom: 10.5,
  });

  map.on('load', async () => {
    try {
      const geoRes = await fetch('./data/vias-madrid.geojson');
      const geoData = await geoRes.json();
      map.addSource('cercanias-lines', { type: 'geojson', data: geoData });
    } catch {
      const stationMap = new Map(data.stations.map((s) => [s.id, s]));
      const lineFeatures = data.lines
        .filter((l) => l.stationIds.length >= 2)
        .map((l) => ({
          type: 'Feature' as const,
          properties: { color: l.color, name: l.shortName },
          geometry: {
            type: 'LineString' as const,
            coordinates: l.stationIds
              .map((id) => stationMap.get(id))
              .filter((s): s is NonNullable<typeof s> => Boolean(s))
              .map((s) => [s.lon, s.lat]),
          },
        }));
      map.addSource('cercanias-lines', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: lineFeatures },
      });
    }

    map.addLayer({
      id: 'cercanias-lines-layer',
      type: 'line',
      source: 'cercanias-lines',
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 3.5,
        'line-opacity': 0.9,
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

    map.on('click', 'cercanias-stations-layer', (e) => {
      const name = e.features?.[0]?.properties?.name;
      if (name) onSelectStation(String(name));
    });
  });

  return map;
}
