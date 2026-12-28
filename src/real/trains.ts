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

export interface PrecomputedPolyline {
  coords: Array<[number, number]>;
  cumDist: number[];
  totalDist: number;
  cumDistMeters: number[];
  totalDistMeters: number;
  segTunnels?: boolean[];
}

const METERS_PER_DEG_LAT = 110540;
function metersPerDegLonAt(lat: number): number {
  return 111320 * Math.cos((lat * Math.PI) / 180);
}

export function precomputePolyline(coords: Array<[number, number]>, segTunnels?: boolean[]): PrecomputedPolyline {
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
  return { coords, cumDist, totalDist: total, cumDistMeters, totalDistMeters: totalMeters, segTunnels };
}

/**
 * Muestrea un punto y tangente/normal exactas en metros reales a `distMeters` del inicio
 * de la polilínea, desplazando `lateralMeters` sobre la normal local en metros reales.
 */
export function samplePolylineAtDistanceMeters(
  poly: PrecomputedPolyline,
  distMeters: number,
  dir: number,
  lateralMeters: number,
  out: { lon: number; lat: number; heading: number; inTunnel?: boolean }
): void {
  const { coords, cumDistMeters, totalDistMeters } = poly;
  if (coords.length === 0) {
    out.lon = -3.7038;
    out.lat = 40.4168;
    out.heading = 0;
    out.inTunnel = false;
    return;
  }
  if (coords.length === 1 || totalDistMeters <= 0) {
    out.lon = coords[0][0];
    out.lat = coords[0][1];
    out.heading = 0;
    out.inTunnel = false;
    return;
  }
  const target = distMeters <= 0 ? 0 : distMeters >= totalDistMeters ? totalDistMeters : distMeters;
  let lo = 0;
  let hi = cumDistMeters.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumDistMeters[mid] <= target) lo = mid;
    else hi = mid;
  }
  out.inTunnel = Boolean(poly.segTunnels?.[lo]);
  const segLen = cumDistMeters[lo + 1] - cumDistMeters[lo] || 1;
  const frac = (target - cumDistMeters[lo]) / segLen;
  const lon = coords[lo][0] + (coords[lo + 1][0] - coords[lo][0]) * frac;
  const lat = coords[lo][1] + (coords[lo + 1][1] - coords[lo][1]) * frac;

  // Tangente local en metros reales (±4 m sobre la curva real, nunca cientos de metros)
  const sign = dir < 0 ? -1 : 1;
  const lonStep = metersPerDegLonAt(lat);
  const dxM = (coords[lo + 1][0] - coords[lo][0]) * lonStep * sign;
  const dyM = (coords[lo + 1][1] - coords[lo][1]) * METERS_PER_DEG_LAT * sign;
  const tLen = Math.hypot(dxM, dyM) || 1;
  const ux = dxM / tLen;
  const uy = dyM / tLen;
  // Normal derecha en metros reales: (-uy, ux)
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
