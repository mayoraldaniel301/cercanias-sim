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
  const map: Record<string, number> = {
    'C-1': -0.00018,
    'C-2': -0.00012,
    'C-3': -0.00006,
    'C-4': 0,
    'C-5': 0.00006,
    'C-7': 0.00012,
    'C-8': 0.00018,
    'C-10': 0.00024,
  };
  return map[lineShort] ?? 0;
}
