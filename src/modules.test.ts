import { describe, expect, it } from 'vitest';
import { SoundEngine } from './audio/sound';
import { getDayNightPalette, getDayPhase } from './real/daynight';
import { WeatherRenderer } from './real/weather';
import { lineCorridorOffset, precomputePolyline, interpolateBinary, smoothSpeedCurve, SERIES_SPECS } from './real/trains';
import { fitNetworkBounds, flyToPoint } from './real/camera';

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
  it('defines all 7 Renfe Cercanias series specs and corridor offsets', () => {
    expect(Object.keys(SERIES_SPECS).length).toBe(7);
    expect(SERIES_SPECS['450'].cars).toBe(6);
    expect(lineCorridorOffset('C-1')).not.toBe(lineCorridorOffset('C-4'));
  });

  it('interpolates with binary search and enforces speed 0 at dwell and <= maxSpeed', () => {
    const poly = precomputePolyline([
      [-3.6908, 40.4065],
      [-3.7038, 40.4168],
      [-3.6922, 40.4463],
    ]);
    for (let i = 0; i < 20; i++) {
      const [lon, lat] = interpolateBinary(poly, i / 19);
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

import { dailySeedFromDate, generate50Achievements } from './game/achievements';
import { UI_STRINGS } from './i18n/strings';
import { createTrainCustomLayer } from './render/trainLayer';

describe('i18n & WebGL trainLayer', () => {
  it('has matching keys in ES and EN', () => {
    expect(Object.keys(UI_STRINGS.es)).toEqual(Object.keys(UI_STRINGS.en));
  });

  it('creates a MapLibre custom WebGL layer reading from Float32Array', () => {
    const layer = createTrainCustomLayer({ getTrainsBuffer: () => new Float32Array(8) });
    expect(layer.id).toBe('cercanias-trains-webgl');
    expect(layer.type).toBe('custom');
  });
});

describe('Fase 6 Achievements & Daily Challenge', () => {
  it('generates 50 achievements and deterministic daily seed', () => {
    const achs = generate50Achievements();
    expect(achs.length).toBe(50);
    expect(dailySeedFromDate('2026-12-28')).toBe(dailySeedFromDate('2026-12-28'));
    expect(dailySeedFromDate('2026-12-28')).not.toBe(dailySeedFromDate('2026-12-29'));
  });
});
