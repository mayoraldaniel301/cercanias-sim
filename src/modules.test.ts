import { describe, expect, it } from 'vitest';
import { SoundEngine } from './audio/sound';
import { getDayNightPalette, getDayPhase } from './real/daynight';
import { WeatherRenderer } from './real/weather';
import { lineCorridorOffset, SERIES_SPECS } from './real/trains';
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

describe('Fase 6 Achievements & Daily Challenge', () => {
  it('generates 50 achievements and deterministic daily seed', () => {
    const achs = generate50Achievements();
    expect(achs.length).toBe(50);
    expect(dailySeedFromDate('2026-12-28')).toBe(dailySeedFromDate('2026-12-28'));
    expect(dailySeedFromDate('2026-12-28')).not.toBe(dailySeedFromDate('2026-12-29'));
  });
});
