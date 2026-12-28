export type TrainSeries = '446' | '447' | '450' | '451' | '464' | '465' | '470';

export interface SeriesSpec {
  series: TrainSeries;
  cars: number;
  lengthM: number;
  capacity: number;
  maxSpeedKmh: number;
}

export const SERIES_SPECS: Record<TrainSeries, SeriesSpec> = {
  '446': { series: '446', cars: 3, lengthM: 76, capacity: 750, maxSpeedKmh: 100 },
  '447': { series: '447', cars: 3, lengthM: 76, capacity: 750, maxSpeedKmh: 120 },
  '450': { series: '450', cars: 6, lengthM: 159, capacity: 1200, maxSpeedKmh: 140 },
  '451': { series: '451', cars: 3, lengthM: 80, capacity: 600, maxSpeedKmh: 140 },
  '464': { series: '464', cars: 4, lengthM: 81, capacity: 800, maxSpeedKmh: 120 },
  '465': { series: '465', cars: 5, lengthM: 98, capacity: 990, maxSpeedKmh: 120 },
  '470': { series: '470', cars: 3, lengthM: 78, capacity: 650, maxSpeedKmh: 140 },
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
}

export function precomputePolyline(coords: Array<[number, number]>): PrecomputedPolyline {
  const cumDist = [0];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const dx = coords[i][0] - coords[i - 1][0];
    const dy = coords[i][1] - coords[i - 1][1];
    total += Math.hypot(dx, dy);
    cumDist.push(total);
  }
  return { coords, cumDist, totalDist: total };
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
