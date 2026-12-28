export type DayPhase = 'dawn' | 'day' | 'dusk' | 'night';

export interface DayNightPalette {
  phase: DayPhase;
  skyTint: string;
  ambientOpacity: number;
  lightsOn: boolean;
}

export function getDayPhase(minutes: number): DayPhase {
  const m = ((minutes % 1440) + 1440) % 1440;
  if (m < 450) return 'dawn';
  if (m < 1080) return 'day';
  if (m < 1200) return 'dusk';
  return 'night';
}

export function getDayNightPalette(phase: DayPhase): DayNightPalette {
  switch (phase) {
    case 'dawn':
      return { phase, skyTint: 'rgba(251, 146, 60, 0.10)', ambientOpacity: 0.94, lightsOn: true };
    case 'day':
      return { phase, skyTint: 'rgba(255, 255, 255, 0)', ambientOpacity: 1.0, lightsOn: false };
    case 'dusk':
      return { phase, skyTint: 'rgba(249, 115, 22, 0.16)', ambientOpacity: 0.92, lightsOn: true };
    case 'night':
      return { phase, skyTint: 'rgba(15, 23, 42, 0.35)', ambientOpacity: 0.85, lightsOn: true };
  }
}
