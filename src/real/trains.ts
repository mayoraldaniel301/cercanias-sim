export type TrainSeries = '446' | '447' | '450' | '451' | '453' | '463' | '464' | '465';

export interface SeriesSpec {
  series: TrainSeries;
  name: string;
  cars: number;
  carLengthM: number;
  lengthM: number;
  capacity: number;
  maxSpeedKmh: number;
  accelMps2: number;
  doorsPerSide: number;
  windowsPerSide: number;
  doubleDeck: boolean;
}

export const SERIES_ORDER: TrainSeries[] = ['446', '447', '450', '451', '453', '463', '464', '465'];

export const SERIES_SPECS: Record<TrainSeries, SeriesSpec> = {
  '446': { series: '446', name: 'Serie 446', cars: 3, carLengthM: 25.3, lengthM: 75.9, capacity: 708, maxSpeedKmh: 100, accelMps2: 1.0, doorsPerSide: 3, windowsPerSide: 8, doubleDeck: false },
  '447': { series: '447', name: 'Serie 447', cars: 3, carLengthM: 25.3, lengthM: 75.9, capacity: 713, maxSpeedKmh: 120, accelMps2: 1.0, doorsPerSide: 3, windowsPerSide: 8, doubleDeck: false },
  '450': { series: '450', name: 'Serie 450 (Dos pisos)', cars: 6, carLengthM: 26.5, lengthM: 159.4, capacity: 1844, maxSpeedKmh: 140, accelMps2: 0.8, doorsPerSide: 2, windowsPerSide: 12, doubleDeck: true },
  '451': { series: '451', name: 'Serie 451 (Dos pisos)', cars: 3, carLengthM: 26.6, lengthM: 79.9, capacity: 916, maxSpeedKmh: 140, accelMps2: 0.85, doorsPerSide: 2, windowsPerSide: 12, doubleDeck: true },
  '453': { series: '453', name: 'Serie 453 (Gran capacidad)', cars: 4, carLengthM: 25.0, lengthM: 100.0, capacity: 900, maxSpeedKmh: 140, accelMps2: 1.1, doorsPerSide: 2, windowsPerSide: 11, doubleDeck: true },
  '463': { series: '463', name: 'Civia 463', cars: 3, carLengthM: 21.7, lengthM: 65.1, capacity: 610, maxSpeedKmh: 120, accelMps2: 1.1, doorsPerSide: 2, windowsPerSide: 7, doubleDeck: false },
  '464': { series: '464', name: 'Civia 464', cars: 4, carLengthM: 20.3, lengthM: 81.3, capacity: 806, maxSpeedKmh: 120, accelMps2: 1.1, doorsPerSide: 2, windowsPerSide: 7, doubleDeck: false },
  '465': { series: '465', name: 'Civia 465', cars: 5, carLengthM: 19.6, lengthM: 98.1, capacity: 997, maxSpeedKmh: 120, accelMps2: 1.1, doorsPerSide: 2, windowsPerSide: 7, doubleDeck: false },
};

export function lineCorridorOffset(lineShort: string): number {
  const norm = lineShort.replace('-', '').toUpperCase();
  const base = norm.replace(/[A-Z]+$/, '');
  const map: Record<string, number> = {
    C1: -0.00024,
    C2: -0.00018,
    C3: -0.00012,
    C4: -0.00006,
    C5: 0,
    C7: 0.00006,
    C8: 0.00012,
    C9: 0.00018,
    C10: 0.00024,
  };
  return map[norm] ?? map[base] ?? 0;
}

export type SegSource = 'osm' | 'tunnel' | 'gtfs_shape' | 'estimated';

export interface PrecomputedPolyline {
  coords: Array<[number, number]>;
  cumDist: number[];
  totalDist: number;
  cumDistMeters: number[];
  totalDistMeters: number;
  segTunnels?: boolean[];
  segSources?: SegSource[];
  segCurveMaxKmh?: number[];
  portalDistances?: number[];
}

const METERS_PER_DEG_LAT = 110540;
function metersPerDegLonAt(lat: number): number {
  return 111320 * Math.cos((lat * Math.PI) / 180);
}

export function precomputePolyline(
  coords: Array<[number, number]>,
  segTunnels?: boolean[],
  segSources?: SegSource[]
): PrecomputedPolyline {
  const cumDist = [0];
  const cumDistMeters = [0];
  let total = 0;
  let totalMeters = 0;
  for (let i = 1; i < coords.length; i++) {
    const dx = coords[i][0] - coords[i - 1][0];
    const dy = coords[i][1] - coords[i - 1][1];
    total += Math.hypot(dx, dy);
    cumDist.push(total);
    const avgLat = (coords[i][1] + coords[i - 1][1]) * 0.5;
    const dxM = dx * metersPerDegLonAt(avgLat);
    const dyM = dy * METERS_PER_DEG_LAT;
    totalMeters += Math.hypot(dxM, dyM);
    cumDistMeters.push(totalMeters);
  }

  // Límite de velocidad por curvatura: v_max = sqrt(a_lat * R), a_lat = 0.65 m/s², con frenado anticipado
  let segCurveMaxKmh: number[] | undefined;
  if (coords.length >= 3) {
    const nSeg = coords.length - 1;
    segCurveMaxKmh = new Array(nSeg).fill(140);
    const aLat = 0.65;
    for (let i = 1; i < coords.length - 1; i++) {
      const lat0 = coords[i][1];
      const kx = metersPerDegLonAt(lat0);
      const ax = (coords[i - 1][0] - coords[i][0]) * kx;
      const ay = (coords[i - 1][1] - coords[i][1]) * METERS_PER_DEG_LAT;
      const bx = (coords[i + 1][0] - coords[i][0]) * kx;
      const by = (coords[i + 1][1] - coords[i][1]) * METERS_PER_DEG_LAT;
      const la = Math.hypot(ax, ay);
      const lb = Math.hypot(bx, by);
      const lc = Math.hypot(bx - ax, by - ay);
      const area2 = Math.abs(ax * by - ay * bx);
      if (la > 5 && lb > 5 && area2 > 1e-3) {
        const radiusM = (la * lb * lc) / (2 * area2);
        const vMaxKmh = Math.max(25, Math.min(140, Math.sqrt(aLat * radiusM) * 3.6));
        segCurveMaxKmh[i - 1] = Math.min(segCurveMaxKmh[i - 1], vMaxKmh);
        segCurveMaxKmh[i] = Math.min(segCurveMaxKmh[i], vMaxKmh);
      }
    }
    // Frenado anticipado hacia atrás (deceleración de servicio 0.70 m/s²)
    for (let i = nSeg - 2; i >= 0; i--) {
      const d = Math.max(1, cumDistMeters[i + 1] - cumDistMeters[i]);
      const vNext = segCurveMaxKmh[i + 1] / 3.6;
      const vEntry = Math.sqrt(vNext * vNext + 2 * 0.70 * d) * 3.6;
      if (vEntry < segCurveMaxKmh[i]) segCurveMaxKmh[i] = vEntry;
    }
  }

  let portalDistances: number[] | undefined;
  if (segTunnels && segTunnels.length > 1) {
    portalDistances = [];
    for (let i = 1; i < segTunnels.length; i++) {
      if (segTunnels[i] !== segTunnels[i - 1]) {
        portalDistances.push(cumDistMeters[i]);
      }
    }
  }

  return {
    coords,
    cumDist,
    totalDist: total,
    cumDistMeters,
    totalDistMeters: totalMeters,
    segTunnels,
    segSources,
    segCurveMaxKmh,
    portalDistances,
  };
}

export function sampleCurveSpeedLimitKmh(poly: PrecomputedPolyline, distMeters: number): number {
  const { cumDistMeters, totalDistMeters, segCurveMaxKmh } = poly;
  if (!segCurveMaxKmh || segCurveMaxKmh.length === 0 || totalDistMeters <= 0) return 140;
  const target = Math.max(0, Math.min(totalDistMeters, distMeters));
  let lo = 0;
  let hi = cumDistMeters.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumDistMeters[mid] <= target) lo = mid;
    else hi = mid;
  }
  return segCurveMaxKmh[Math.min(lo, segCurveMaxKmh.length - 1)] ?? 140;
}

export function projectStationOntoPolylineMeters(poly: PrecomputedPolyline, lon: number, lat: number): number {
  const { coords, cumDistMeters } = poly;
  if (coords.length < 2) return 0;
  let bestDist2 = Infinity;
  let bestPolyM = 0;
  for (let i = 1; i < coords.length; i++) {
    const ax = coords[i - 1][0], ay = coords[i - 1][1];
    const bx = coords[i][0], by = coords[i][1];
    const cosLat = Math.cos(((lat + ay) * 0.5 * Math.PI) / 180);
    const kx = 111320 * cosLat;
    const ky = METERS_PER_DEG_LAT;
    const dx = (bx - ax) * kx;
    const dy = (by - ay) * ky;
    const len2 = dx * dx + dy * dy;
    const rx = (lon - ax) * kx;
    const ry = (lat - ay) * ky;
    const t = len2 <= 1e-6 ? 0 : Math.max(0, Math.min(1, (rx * dx + ry * dy) / len2));
    const d2 = (rx - t * dx) * (rx - t * dx) + (ry - t * dy) * (ry - t * dy);
    if (d2 < bestDist2) {
      bestDist2 = d2;
      bestPolyM = cumDistMeters[i - 1] + t * (cumDistMeters[i] - cumDistMeters[i - 1]);
    }
  }
  return bestPolyM;
}

export function buildCurveBuckets100m(poly: PrecomputedPolyline): Float32Array {
  const n = Math.max(1, Math.ceil(poly.totalDistMeters / 100));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = sampleCurveSpeedLimitKmh(poly, (i + 0.5) * 100);
  }
  return out;
}

export interface TunnelSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface NonOsmSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  src: 'gtfs_shape' | 'estimated';
}

function pointToSegmentDistMeters(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const cosLat = Math.cos(((py + ay) * 0.5 * Math.PI) / 180);
  const kx = 111320 * cosLat;
  const ky = METERS_PER_DEG_LAT;
  const dx = (bx - ax) * kx;
  const dy = (by - ay) * ky;
  const len2 = dx * dx + dy * dy;
  const rx = (px - ax) * kx;
  const ry = (py - ay) * ky;
  if (len2 <= 1e-6) return Math.hypot(rx, ry);
  const t = Math.max(0, Math.min(1, (rx * dx + ry * dy) / len2));
  return Math.hypot(rx - t * dx, ry - t * dy);
}

/**
 * Clasifica cada segmento de `coords` por distancia segmento-a-segmento (<= maxDistM)
 * contra los tramos `tunnel=true` y `gtfs_shape`/`estimated` de renderData.
 */
export function buildSegTunnelsAndSources(
  coords: Array<[number, number]>,
  tunnelSegs: TunnelSegment[] | undefined,
  nonOsmSegs: NonOsmSegment[] | undefined,
  maxDistM = 35
): { segTunnels: boolean[]; segSources: SegSource[] } {
  const n = Math.max(0, coords.length - 1);
  const segTunnels = new Array<boolean>(n).fill(false);
  const segSources = new Array<SegSource>(n).fill('osm');
  for (let j = 0; j < n; j++) {
    const mx = (coords[j][0] + coords[j + 1][0]) * 0.5;
    const my = (coords[j][1] + coords[j + 1][1]) * 0.5;
    if (tunnelSegs && tunnelSegs.length > 0) {
      for (let k = 0; k < tunnelSegs.length; k++) {
        const s = tunnelSegs[k];
        if (pointToSegmentDistMeters(mx, my, s.ax, s.ay, s.bx, s.by) <= maxDistM) {
          segTunnels[j] = true;
          segSources[j] = 'tunnel';
          break;
        }
      }
    }
    if (!segTunnels[j] && nonOsmSegs && nonOsmSegs.length > 0) {
      for (let k = 0; k < nonOsmSegs.length; k++) {
        const s = nonOsmSegs[k];
        if (pointToSegmentDistMeters(mx, my, s.ax, s.ay, s.bx, s.by) <= maxDistM) {
          segSources[j] = s.src;
          break;
        }
      }
    }
  }
  return { segTunnels, segSources };
}

/**
 * Muestrea un punto y tangente/normal suavizadas en metros reales a `distMeters` del inicio
 * de la polilínea, desplazando `lateralMeters` sobre la normal local en metros reales.
 */
export function samplePolylineAtDistanceMeters(
  poly: PrecomputedPolyline,
  distMeters: number,
  dir: number,
  lateralMeters: number,
  out: {
    lon: number;
    lat: number;
    heading: number;
    inTunnel?: boolean;
    tunnelFactor?: number;
    segSource?: SegSource;
  }
): void {
  const { coords, cumDistMeters, totalDistMeters } = poly;
  if (coords.length === 0) {
    out.lon = -3.7038;
    out.lat = 40.4168;
    out.heading = 0;
    out.inTunnel = false;
    out.tunnelFactor = 1.0;
    out.segSource = 'osm';
    return;
  }
  if (coords.length === 1 || totalDistMeters <= 0) {
    out.lon = coords[0][0];
    out.lat = coords[0][1];
    out.heading = 0;
    out.inTunnel = false;
    out.tunnelFactor = 1.0;
    out.segSource = 'osm';
    return;
  }
  const sampleRawAt = (dM: number): [number, number, number] => {
    const t = dM <= 0 ? 0 : dM >= totalDistMeters ? totalDistMeters : dM;
    let lo = 0;
    let hi = cumDistMeters.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cumDistMeters[mid] <= t) lo = mid;
      else hi = mid;
    }
    const segLen = cumDistMeters[lo + 1] - cumDistMeters[lo] || 1;
    const frac = (t - cumDistMeters[lo]) / segLen;
    return [
      coords[lo][0] + (coords[lo + 1][0] - coords[lo][0]) * frac,
      coords[lo][1] + (coords[lo + 1][1] - coords[lo][1]) * frac,
      lo,
    ];
  };

  const target = distMeters <= 0 ? 0 : distMeters >= totalDistMeters ? totalDistMeters : distMeters;
  const [lon, lat, lo] = sampleRawAt(target);
  const inTun = Boolean(poly.segTunnels?.[lo]);
  out.inTunnel = inTun;
  out.segSource = inTun ? 'tunnel' : (poly.segSources?.[lo] ?? 'osm');

  // Transición gradual de opacidad en 25 m alrededor de cada boca de túnel (0.35 dentro -> 1.0 fuera)
  let tf = inTun ? 0.35 : 1.0;
  if (poly.portalDistances && poly.portalDistances.length > 0) {
    let minPortalDist = 1e9;
    for (let p = 0; p < poly.portalDistances.length; p++) {
      const d = Math.abs(target - poly.portalDistances[p]);
      if (d < minPortalDist) minPortalDist = d;
    }
    if (minPortalDist < 25) {
      const blend = minPortalDist / 25;
      tf = inTun ? 0.675 - 0.325 * blend : 0.675 + 0.325 * blend;
    }
  }
  out.tunnelFactor = tf;

  // Tangente suavizada (±10 m sobre la polilínea real) para articulación limpia en curvas
  const sign = dir < 0 ? -1 : 1;
  const [lonA, latA] = sampleRawAt(target - 10);
  const [lonB, latB] = sampleRawAt(target + 10);
  const lonStep = metersPerDegLonAt(lat);
  const dxM = (lonB - lonA) * lonStep * sign;
  const dyM = (latB - latA) * METERS_PER_DEG_LAT * sign;
  const tLen = Math.hypot(dxM, dyM) || 1;
  const ux = dxM / tLen;
  const uy = dyM / tLen;
  const nxM = -uy;
  const nyM = ux;

  out.lon = lon + (nxM * lateralMeters) / lonStep;
  out.lat = lat + (nyM * lateralMeters) / METERS_PER_DEG_LAT;
  out.heading = Math.atan2(-uy, ux);
}

export function interpolateBinaryWithHeading(
  poly: PrecomputedPolyline,
  t: number,
  out: { lon: number; lat: number; heading: number },
  dir = 1
): void {
  const { coords, cumDist, totalDist } = poly;
  if (coords.length === 0) {
    out.lon = -3.7038;
    out.lat = 40.4168;
    out.heading = 0;
    return;
  }
  if (coords.length === 1 || totalDist === 0) {
    out.lon = coords[0][0];
    out.lat = coords[0][1];
    out.heading = 0;
    return;
  }
  const sampleAt = (u: number): [number, number] => {
    const cu = u <= 0 ? 0 : u >= 1 ? 1 : u;
    const target = cu * totalDist;
    let lo = 0;
    let hi = cumDist.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cumDist[mid] <= target) lo = mid;
      else hi = mid;
    }
    const segLen = cumDist[lo + 1] - cumDist[lo] || 1;
    const frac = (target - cumDist[lo]) / segLen;
    return [
      coords[lo][0] + (coords[lo + 1][0] - coords[lo][0]) * frac,
      coords[lo][1] + (coords[lo + 1][1] - coords[lo][1]) * frac,
    ];
  };

  const clamped = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const [lon, lat] = sampleAt(clamped);
  // Tangente suavizada (±0.004 de ruta) para evitar giros bruscos > 90° por vértices cortos
  const eps = 0.004;
  const [lonA, latA] = sampleAt(clamped - eps);
  const [lonB, latB] = sampleAt(clamped + eps);
  const dx = (lonB - lonA) * (dir < 0 ? -1 : 1);
  const dy = (latB - latA) * (dir < 0 ? -1 : 1);
  out.lon = lon;
  out.lat = lat;
  out.heading = Math.atan2(-dy, dx);
}

export function interpolateBinary(poly: PrecomputedPolyline, t: number): [number, number] {
  const tmp = { lon: 0, lat: 0, heading: 0 };
  interpolateBinaryWithHeading(poly, t, tmp);
  return [tmp.lon, tmp.lat];
}

export function smoothSpeedCurve(progress: number, maxSpeedKmh: number, isDwelling: boolean): number {
  if (isDwelling) return 0;
  const p = Math.max(0, Math.min(1, progress));
  const ramp = Math.min(p / 0.15, (1 - p) / 0.15, 1);
  return Math.max(0, Math.min(maxSpeedKmh, maxSpeedKmh * ramp));
}
