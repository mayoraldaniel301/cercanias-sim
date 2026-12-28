import { describe, expect, it } from 'vitest';
import { SoundEngine } from './audio/sound';
import { getDayNightPalette, getDayPhase } from './real/daynight';
import { WeatherRenderer } from './real/weather';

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
