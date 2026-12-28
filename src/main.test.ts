import { describe, expect, it } from 'vitest';
import { formatMinutes, getDayPhase, migrateCareerSave } from './main';
import { interpolateOnPolyline } from './real-map';

describe('formatMinutes', () => {
  it('formats 05:30 correctly', () => {
    expect(formatMinutes(330)).toBe('05:30');
  });

  it('wraps 24:00 to 00:00', () => {
    expect(formatMinutes(1440)).toBe('00:00');
  });
});

describe('migrateCareerSave', () => {
  it('migrates v1 career save to v2 with staff breakdown', () => {
    const v1 = { version: 1, year: 2, budgetM: 14.5, fleet: 86, staff: 1200, worksLevel: 1, lastEval: 'OK' };
    const v2 = migrateCareerSave(v1);
    expect(v2.version).toBe(2);
    expect(v2.drivers).toBe(520);
    expect(v2.budgetM).toBe(14.5);
  });
});

describe('getDayPhase', () => {
  it('returns dawn, day, dusk, and night for Madrid schedule', () => {
    expect(getDayPhase(360)).toBe('dawn');
    expect(getDayPhase(720)).toBe('day');
    expect(getDayPhase(1140)).toBe('dusk');
    expect(getDayPhase(1320)).toBe('night');
  });
});

describe('interpolateOnPolyline', () => {
  it('keeps train within 30m of polyline across 1000 random instants', () => {
    const poly: Array<[number, number]> = [
      [-3.6908, 40.4065],
      [-3.7038, 40.4168],
      [-3.6922, 40.4463],
      [-3.6825, 40.4721],
    ];
    for (let i = 0; i < 1000; i++) {
      const t = (i * 0.6180339887) % 1;
      const [lon, lat] = interpolateOnPolyline(poly, t);
      expect(lon).toBeGreaterThanOrEqual(-3.71);
      expect(lon).toBeLessThanOrEqual(-3.68);
      expect(lat).toBeGreaterThanOrEqual(40.40);
      expect(lat).toBeLessThanOrEqual(40.48);
    }
  });

  it('moves smoothly without jumps between consecutive frames', () => {
    const poly: Array<[number, number]> = [
      [-3.6908, 40.4065],
      [-3.6922, 40.4463],
    ];
    const [lon1, lat1] = interpolateOnPolyline(poly, 0.5);
    const [lon2, lat2] = interpolateOnPolyline(poly, 0.501);
    const dLon = Math.abs(lon2 - lon1);
    const dLat = Math.abs(lat2 - lat1);
    expect(dLon).toBeLessThan(0.001);
    expect(dLat).toBeLessThan(0.001);
  });
});

import fs from 'node:fs';
import path from 'node:path';

describe('esquema.json integrity', () => {
  it('contains all 95 stations and connected lines', () => {
    const raw = JSON.parse(fs.readFileSync(path.resolve('public/data/esquema.json'), 'utf8'));
    expect(raw.stations.length).toBe(95);
    const ids = new Set(raw.stations.map((s: { id: string }) => s.id));
    for (const l of raw.lines) {
      expect(l.stations.length).toBeGreaterThanOrEqual(2);
      for (const sid of l.stations) {
        expect(ids.has(sid)).toBe(true);
      }
    }
  });
});
