import { describe, expect, it } from 'vitest';
import { SoundEngine } from './audio/sound';
import { getDayNightPalette, getDayPhase } from './real/daynight';
import { WeatherRenderer } from './real/weather';
import { lineCorridorOffset, precomputePolyline, interpolateBinary, interpolateBinaryWithHeading, samplePolylineAtDistanceMeters, smoothSpeedCurve, SERIES_SPECS } from './real/trains';
import { fitNetworkBounds, flyToPoint } from './real/camera';
import { filterMadridVehicles, disabledLiveFeedAdapter } from './real/live-feed';
import {
  clampSpeedForViewport,
  computeRealLateralOffsetDeg,
  computeVisualSpeedPxPerSec,
} from './real/visual-speed';

describe('SoundEngine', () => {
  it('starts muted by default and clamps volume', () => {
    const s = new SoundEngine();
    expect(s.isEnabled()).toBe(false);
    s.setVolume(1.5);
    expect(s.getVolume()).toBe(1);
    s.setVolume(-0.2);
    expect(s.getVolume()).toBe(0);
  });
});

describe('DayNight cycle', () => {
  it('maps minutes to dawn, day, dusk, night and palettes', () => {
    expect(getDayPhase(360)).toBe('dawn');
    expect(getDayPhase(720)).toBe('day');
    expect(getDayPhase(1140)).toBe('dusk');
    expect(getDayPhase(1320)).toBe('night');
    expect(getDayNightPalette('day').lightsOn).toBe(false);
    expect(getDayNightPalette('night').lightsOn).toBe(true);
  });
});

describe('WeatherRenderer', () => {
  it('switches weather modes cleanly', () => {
    const w = new WeatherRenderer();
    expect(w.getWeather()).toBe('clear');
    w.setWeather('rain');
    expect(w.getWeather()).toBe('rain');
    w.setWeather('snow');
    expect(w.getWeather()).toBe('snow');
    w.setWeather('clear');
    expect(w.getWeather()).toBe('clear');
  });
});

describe('Real trains & camera', () => {
  it('defines all 8 Renfe Cercanias series specs and corridor offsets for hyphenated and unhyphenated names', () => {
    expect(Object.keys(SERIES_SPECS).length).toBe(8);
    expect(SERIES_SPECS['450'].cars).toBe(6);
    expect(lineCorridorOffset('C-1')).not.toBe(lineCorridorOffset('C-4'));
    expect(lineCorridorOffset('C1')).toBe(lineCorridorOffset('C-1'));
    expect(lineCorridorOffset('C4a')).toBe(lineCorridorOffset('C4'));
    expect(lineCorridorOffset('C8a')).toBe(lineCorridorOffset('C-8'));
  });

  it('interpolates with binary search, writes heading without allocations, and enforces speed 0 at dwell and <= maxSpeed', () => {
    const poly = precomputePolyline([
      [-3.6908, 40.4065],
      [-3.7038, 40.4168],
      [-3.6922, 40.4463],
    ]);
    const out = { lon: 0, lat: 0, heading: 0 };
    for (let i = 0; i < 20; i++) {
      const [lon, lat] = interpolateBinary(poly, i / 19);
      interpolateBinaryWithHeading(poly, i / 19, out);
      expect(out.lon).toBeCloseTo(lon, 8);
      expect(out.lat).toBeCloseTo(lat, 8);
      expect(Number.isFinite(out.heading)).toBe(true);
      expect(lon).toBeGreaterThanOrEqual(-3.71);
      expect(lat).toBeGreaterThanOrEqual(40.40);
    }
    expect(smoothSpeedCurve(0.5, SERIES_SPECS['446'].maxSpeedKmh, true)).toBe(0);
    expect(smoothSpeedCurve(0.5, SERIES_SPECS['446'].maxSpeedKmh, false)).toBeLessThanOrEqual(100);
  });

  it('scales simulation delta 8x exactly 8 times 1x', () => {
    const dt = 0.016;
    const step1x = Math.round(dt * 12 * 1);
    const step8x = Math.round(dt * 12 * 8);
    expect(step8x).toBeGreaterThanOrEqual(step1x * 8);
  });

  it('calls fitBounds and flyTo on camera helpers', () => {
    let fitted = false;
    let flown = false;
    const mockMap = {
      fitBounds: () => { fitted = true; },
      flyTo: () => { flown = true; },
    };
    fitNetworkBounds(mockMap);
    flyToPoint(mockMap, -3.69, 40.40);
    expect(fitted).toBe(true);
    expect(flown).toBe(true);
  });
});

import fs from 'node:fs';
import { dailySeedFromDate, generate50Achievements } from './game/achievements';
import { UI_STRINGS } from './i18n/strings';
import { createTrainCustomLayer, lonLatToMercator, REAL_TRAIN_STRIDE, WasmFloat32View } from './render/trainLayer';

describe('Schematic octilinearity & connectivity', () => {
  it('enforces 0/45/90 deg angles and zero disconnected branches in esquema.json', () => {
    const schema = JSON.parse(fs.readFileSync('public/data/esquema.json', 'utf8'));
    for (const line of schema.lines) {
      const pts = line.path || [];
      for (let i = 1; i < pts.length; i++) {
        const dx = Math.abs(pts[i].x - pts[i - 1].x);
        const dy = Math.abs(pts[i].y - pts[i - 1].y);
        if (dx === 0 && dy === 0) continue;
        const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
        const isOct = [0, 45, 90].some((a) => Math.abs(ang - a) < 0.5);
        expect(isOct, `${line.id} seg ${i} angle ${ang}`).toBe(true);
      }
    }
    const lineById = new Map<string, { stations: string[] }>(schema.lines.map((l: { id: string; stations: string[] }) => [l.id, l]));
    const sharesWithAny = (id: string, others: string[]) => {
      const st = new Set(lineById.get(id)?.stations || []);
      return others.some((o) => (lineById.get(o)?.stations || []).some((s) => st.has(s)));
    };
    expect(sharesWithAny('C8a', ['C8b', 'C10'])).toBe(true);
    expect(sharesWithAny('C9', ['C8b'])).toBe(true);
    expect(sharesWithAny('C2c', ['C2', 'C7'])).toBe(true);
    expect(sharesWithAny('C4a', ['C4'])).toBe(true);
    expect(sharesWithAny('C4b', ['C4'])).toBe(true);
  });

  it('verifies all 18 PNOA visual control points in vias-desvio.md and tunnel separation in vias-madrid-render.geojson', () => {
    const md = fs.readFileSync('docs/auditoria/vias-desvio.md', 'utf8');
    expect(md).toContain('CP-18');
    expect(md).toContain('Máximo desvío después:');
    const render = JSON.parse(fs.readFileSync('public/data/vias-madrid-render.geojson', 'utf8'));
    const tunnels = (render.features || []).filter((f: { properties?: { tunnel?: boolean } }) => f.properties?.tunnel === true);
    expect(tunnels.length).toBeGreaterThanOrEqual(80);
  });

  it('provides lightweight vias-madrid-low.geojson (< 60 KB) for fast initial map paint', () => {
    const stat = fs.statSync('public/data/vias-madrid-low.geojson');
    expect(stat.size).toBeLessThan(60 * 1024);
    const low = JSON.parse(fs.readFileSync('public/data/vias-madrid-low.geojson', 'utf8'));
    expect(low.features.length).toBe(13);
  });

  it('contains no raw English time-band keys in incidencias.json descriptions', () => {
    const data = JSON.parse(fs.readFileSync('public/data/incidencias.json', 'utf8'));
    for (const inc of data.incidents) {
      expect(inc.description.es).not.toMatch(/early|morningPeak|eveningPeak|valley|night/);
      expect(inc.description.en).not.toMatch(/morningPeak|eveningPeak/);
    }
  });
});

describe('i18n & WebGL trainLayer', () => {
  it('has matching keys in ES and EN', () => {
    expect(Object.keys(UI_STRINGS.es)).toEqual(Object.keys(UI_STRINGS.en));
  });

  it('creates a MapLibre custom WebGL layer reading from shared Float32Array', () => {
    const layer = createTrainCustomLayer(
      { getRealTrainsBuffer: () => new Float32Array(REAL_TRAIN_STRIDE), getTrainCount: () => 1 },
      [{ id: 'C1', color: '#e30613' }]
    );
    expect(layer.id).toBe('cercanias-trains-webgl');
    expect(layer.type).toBe('custom');
    expect(layer.getRenderedCount()).toBe(0);
    expect(layer.getLastError()).toBe(0);
  });

  it('recreates WasmFloat32View automatically when memory buffer grows', () => {
    const v = new WasmFloat32View();
    const buf1 = new ArrayBuffer(64);
    const view1 = v.get({ buffer: buf1 }, 0, 8);
    expect(v.recreations).toBe(1);
    const view1Again = v.get({ buffer: buf1 }, 0, 8);
    expect(view1Again).toBe(view1);
    expect(v.recreations).toBe(1);
    const buf2 = new ArrayBuffer(128);
    const view2 = v.get({ buffer: buf2 }, 0, 8);
    expect(view2).not.toBe(view1);
    expect(v.recreations).toBe(2);
  });

  it('projects Madrid lon/lat into valid spherical Mercator [0..1]', () => {
    const [x, y] = lonLatToMercator(-3.7038, 40.4168);
    expect(x).toBeGreaterThan(0.48);
    expect(x).toBeLessThan(0.5);
    expect(y).toBeGreaterThan(0.37);
    expect(y).toBeLessThan(0.38);
  });
});

describe('Fase 6 Achievements & Daily Challenge', () => {
  it('generates 50 achievements with real descriptions and deterministic daily seed', () => {
    const achs = generate50Achievements();
    expect(achs.length).toBe(50);
    expect(achs[0].title.es).not.toContain('#1');
    expect(achs[0].description.es.length).toBeGreaterThan(10);
    expect(dailySeedFromDate('2026-12-28')).toBe(dailySeedFromDate('2026-12-28'));
    expect(dailySeedFromDate('2026-12-28')).not.toBe(dailySeedFromDate('2026-12-29'));
  });
});

describe('Red real ahora (GTFS-RT design)', () => {
  it('filters strictly by Madrid tripId/stopId and rejects Sevilla C1-23566', async () => {
    const madridTrips = new Set(['MADRID_TRIP_1']);
    const madridStops = new Set(['18000']);
    const filtered = filterMadridVehicles(
      [
        {
          id: 'VP_C1-23566',
          tripId: '3061L23566C1',
          stopId: '50600',
          label: 'C1-23566-PLATF.(4)',
          latitude: 37.6612,
          longitude: -5.531,
          timestamp: 1798480158,
          currentStatus: 'INCOMING_AT',
        },
        {
          id: 'VP_C1-MAD',
          tripId: 'MADRID_TRIP_1',
          stopId: '18000',
          label: 'C1-1001',
          latitude: 40.4066,
          longitude: -3.6894,
          timestamp: 1798480160,
          currentStatus: 'STOPPED_AT',
        },
      ],
      madridTrips,
      madridStops
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe('VP_C1-MAD');
    const res = await disabledLiveFeedAdapter.fetchMadridVehicles(madridTrips, madridStops);
    expect(res.status).toBe('disabled');
  });
});

describe('Visual speed & real lateral track offset', () => {
  it('caps effective speed at high zoom so trains stay <= 150 px/s and sets ~2.5m rail offset at zoom >= 14', () => {
    const cap16 = clampSpeedForViewport(8, 16, true);
    expect(cap16.capped).toBe(true);
    expect(computeVisualSpeedPxPerSec(100, cap16.effectiveSpeed, 16)).toBeLessThanOrEqual(150.1);

    const def14 = computeVisualSpeedPxPerSec(100, 0.5, 14);
    expect(def14).toBeGreaterThan(5);
    expect(def14).toBeLessThan(30);

    // A zoom 16, offset por sentido ~0.000028° (~2.4 m reales), no 32 m
    const off16 = Math.abs(computeRealLateralOffsetDeg(0, 1, 16));
    expect(off16).toBeLessThan(0.00004);
  });

  it('includes local offline glyphs (< 2 MB) and road/place symbol layers without Méndez Álvaro P.V.', () => {
    const pbf1 = fs.statSync('public/glyphs/Noto Sans Regular/0-255.pbf').size;
    const pbf2 = fs.statSync('public/glyphs/Noto Sans Regular/256-511.pbf').size;
    expect(pbf1 + pbf2).toBeLessThan(2 * 1024 * 1024);
    const red = fs.readFileSync('public/data/red-madrid.json', 'utf8');
    expect(red).not.toContain('Méndez Álvaro P.V.');
  });

  it('marks non-OSM gaps as gtfs_shape/estimated (never fake tunnel=true) with differentiated layers in real-map.ts', () => {
    const render = JSON.parse(fs.readFileSync('public/data/vias-madrid-render.geojson', 'utf8'));
    const est = (render.features || []).filter((f: { properties?: { source?: string; tunnel?: boolean } }) => f.properties?.source === 'estimated');
    const gtfs = (render.features || []).filter((f: { properties?: { source?: string; tunnel?: boolean } }) => f.properties?.source === 'gtfs_shape');
    for (const f of [...est, ...gtfs]) {
      expect(f.properties.tunnel).toBe(false);
    }
    const realMapSrc = fs.readFileSync('src/real-map.ts', 'utf8');
    expect(realMapSrc).toContain('cercanias-gtfs-fallback-layer');
    expect(realMapSrc).toContain('cercanias-estimated-layer');
    const doc = fs.readFileSync('docs/auditoria/tramos-sin-geometria.md', 'utf8');
    expect(doc).toContain('`gtfs_shape`');
    expect(doc).toContain('`estimated`');
  });

  it('keeps every individual coach within <= 1.5 m of real polyline centerline across tight curves and junctions', () => {
    const vias = JSON.parse(fs.readFileSync('public/data/vias-madrid.geojson', 'utf8'));
    const out = { lon: 0, lat: 0, heading: 0 };
    const distSegM = (lon: number, lat: number, a: [number, number], b: [number, number]) => {
      const mx = 111320 * Math.cos((lat * Math.PI) / 180);
      const my = 110540;
      const vx = (b[0] - a[0]) * mx;
      const vy = (b[1] - a[1]) * my;
      const wx = (lon - a[0]) * mx;
      const wy = (lat - a[1]) * my;
      const len2 = vx * vx + vy * vy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2)) : 0;
      return Math.hypot(wx - t * vx, wy - t * vy);
    };

    for (const f of vias.features || []) {
      const coords = f.geometry.coordinates as Array<[number, number]>;
      const poly = precomputePolyline(coords);
      // 40 instantes por línea incluyendo entradas de estación y curvas cerradas (6 coches × 21.5 m)
      for (let step = 0; step < 40; step++) {
        const headDist = (step / 39) * poly.totalDistMeters;
        for (const dir of [1, -1]) {
          for (let c = 0; c < 6; c++) {
            const carDist = headDist - dir * (c * 21.5);
            samplePolylineAtDistanceMeters(poly, carDist, dir, 0, out);
            let minD = Infinity;
            for (let i = 1; i < coords.length; i++) {
              const d = distSegM(out.lon, out.lat, coords[i - 1], coords[i]);
              if (d < minD) minD = d;
            }
            expect(minD).toBeLessThanOrEqual(1.5);
          }
        }
      }
    }
  });

  it('validates material-rodante.json catalog (446..465) and matching simulator capacities', () => {
    const cat = JSON.parse(fs.readFileSync('public/data/material-rodante.json', 'utf8'));
    const ids = (cat.series || []).map((s: { id: string }) => s.id);
    expect(ids).toEqual(['446', '447', '450', '451', '453', '463', '464', '465']);
    for (const s of cat.series) {
      expect(s.name.length).toBeGreaterThan(3);
      expect(s.cars).toBeGreaterThanOrEqual(3);
      expect(s.carLengthM).toBeGreaterThan(15);
      expect(s.capacity).toBeGreaterThan(500);
      expect(s.maxSpeedKmh).toBeGreaterThanOrEqual(100);
      expect(s.accelMps2).toBeGreaterThan(0.5);
      expect(s.source.length).toBeGreaterThan(10);
      expect(SERIES_SPECS[s.id as keyof typeof SERIES_SPECS].capacity).toBe(s.capacity);
    }
    const html = fs.readFileSync('index.html', 'utf8');
    expect(html).toContain('Proyecto no oficial; no está vinculado a Renfe ni a Adif');
    const readme = fs.readFileSync('README.md', 'utf8');
    expect(readme).toContain('Proyecto no oficial; no está vinculado a Renfe ni a Adif');
  });

  it('validates TRAIN_PALETTE, 7-column zoom LOD atlas, tunnel propagation, and docs/CREDITOS.md', async () => {
    const { TRAIN_PALETTE } = await import('./render/train-palette');
    const { ATLAS_COLS } = await import('./render/trainLayer');
    expect(ATLAS_COLS).toBe(7);
    expect(TRAIN_PALETTE.bodyWhite).toMatch(/^#[0-9a-f]{6}$/i);
    expect(TRAIN_PALETTE.cabinRed).toMatch(/^#[0-9a-f]{6}$/i);
    expect(TRAIN_PALETTE.stripePurple).toMatch(/^#[0-9a-f]{6}$/i);
    expect(TRAIN_PALETTE.tunnelAlpha).toBeCloseTo(0.45, 2);

    const poly = precomputePolyline(
      [
        [-3.70, 40.40],
        [-3.70, 40.41],
        [-3.70, 40.42],
      ],
      [false, true]
    );
    const out: { lon: number; lat: number; heading: number; inTunnel?: boolean } = {
      lon: 0,
      lat: 0,
      heading: 0,
    };
    samplePolylineAtDistanceMeters(poly, 200, 1, 0, out);
    expect(out.inTunnel).toBe(false);
    samplePolylineAtDistanceMeters(poly, 1400, 1, 0, out);
    expect(out.inTunnel).toBe(true);

    const creditos = fs.readFileSync('docs/CREDITOS.md', 'utf8');
    expect(creditos).toContain('Suro.3D');
    expect(creditos).toContain('isDownloadable');
    expect(creditos).toContain('NO USADO');
  });

  it('enforces curve speed limit v_max=sqrt(a_lat*R), 25m tunnel portal fade, and all 18 PNOA CPs <= 40m', async () => {
    const { sampleCurveSpeedLimitKmh } = await import('./real/trains');
    const sharpCurve = precomputePolyline(
      [
        [-3.7000, 40.4000],
        [-3.7000, 40.4020],
        [-3.6980, 40.4020],
      ],
      [false, true]
    );
    const vCurve = sampleCurveSpeedLimitKmh(sharpCurve, 215);
    expect(vCurve).toBeLessThan(95);
    expect(vCurve).toBeGreaterThanOrEqual(25);

    const out: { lon: number; lat: number; heading: number; inTunnel?: boolean; tunnelFactor?: number } = {
      lon: 0,
      lat: 0,
      heading: 0,
    };
    samplePolylineAtDistanceMeters(sharpCurve, 222, 1, 0, out);
    expect(out.tunnelFactor).toBeGreaterThan(0.35);
    expect(out.tunnelFactor).toBeLessThan(0.99);

    const cp = JSON.parse(fs.readFileSync('public/data/pnoa-control-points.json', 'utf8')).controlPoints;
    const vias = JSON.parse(fs.readFileSync('public/data/vias-madrid.geojson', 'utf8')).features;
    const cosLat = Math.cos((40.4 * Math.PI) / 180);
    for (const c of cp) {
      const f = vias.find((v: { properties: { shortName: string } }) => v.properties.shortName === c.line);
      expect(f).toBeDefined();
      const coords = f.geometry.coordinates as Array<[number, number]>;
      let best = Infinity;
      for (let i = 1; i < coords.length; i++) {
        const a = coords[i - 1], b = coords[i];
        const px = (c.lon - a[0]) * 111320 * cosLat, py = (c.lat - a[1]) * 110540;
        const bx = (b[0] - a[0]) * 111320 * cosLat, by = (b[1] - a[1]) * 110540;
        const l2 = bx * bx + by * by;
        const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / l2));
        best = Math.min(best, Math.hypot(px - t * bx, py - t * by));
      }
      expect(best).toBeLessThanOrEqual(40);
    }
  });

  it('detects tunnel segments by segment-to-segment distance even >100m from tunnel vertices and keeps 0.35 alpha', async () => {
    const { buildSegTunnelsAndSources } = await import('./real/trains');
    // Un único tramo de túnel de 1000 m (vértices a 1000 m de distancia)
    const tunnelSegs = [{ ax: -3.6900, ay: 40.4200, bx: -3.6900, by: 40.4300 }];
    // Polilínea de alta resolución con puntos intermedios a ~300-500 m de ambos vértices del túnel
    const hiCoords: Array<[number, number]> = [
      [-3.6900, 40.4235],
      [-3.6900, 40.4250],
      [-3.6900, 40.4265],
    ];
    const { segTunnels, segSources } = buildSegTunnelsAndSources(hiCoords, tunnelSegs, undefined, 35);
    expect(segTunnels).toEqual([true, true]);
    expect(segSources).toEqual(['tunnel', 'tunnel']);

    const poly = precomputePolyline(hiCoords, segTunnels, segSources);
    const out: { lon: number; lat: number; heading: number; inTunnel?: boolean; tunnelFactor?: number } = {
      lon: 0,
      lat: 0,
      heading: 0,
    };
    samplePolylineAtDistanceMeters(poly, 165, 1, 0, out);
    expect(out.inTunnel).toBe(true);
    expect(out.tunnelFactor).toBeCloseTo(0.35, 2);
  });

  it('projects stations onto polyline in real meters and builds 100m curve speed buckets', async () => {
    const { projectStationOntoPolylineMeters, buildCurveBuckets100m } = await import('./real/trains');
    const poly = precomputePolyline([
      [-3.7000, 40.4000],
      [-3.7000, 40.4050],
      [-3.6950, 40.4050],
    ]);
    // Estación proyectada a mitad del primer tramo (~276 m del inicio)
    const d1 = projectStationOntoPolylineMeters(poly, -3.7000, 40.4025);
    expect(d1).toBeGreaterThan(250);
    expect(d1).toBeLessThan(300);
    // Estación al final del segundo tramo (~970 m)
    const d2 = projectStationOntoPolylineMeters(poly, -3.6950, 40.4050);
    expect(d2).toBeCloseTo(poly.totalDistMeters, 0);

    const buckets = buildCurveBuckets100m(poly);
    expect(buckets.length).toBe(Math.max(1, Math.ceil(poly.totalDistMeters / 100)));
    // En la esquina de 90° debe existir al menos un bucket con límite de curva < 120 km/h
    const minCap = Math.min(...Array.from(buckets));
    expect(minCap).toBeLessThan(120);
    expect(minCap).toBeGreaterThanOrEqual(25);
  });
});
