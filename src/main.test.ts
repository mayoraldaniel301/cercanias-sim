import { describe, expect, it } from 'vitest';
import { formatMinutes, getDayPhase, migrateCareerSave } from './main';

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
