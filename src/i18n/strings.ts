export type Lang = 'es' | 'en';

export const UI_STRINGS: Record<Lang, Record<string, string>> = {
  es: {
    pause: 'Pausa',
    scenarios: 'Escenarios',
    achievements: 'Logros (50)',
    endDay: 'Fin jornada',
    schematic: 'Esquemático',
    realMap: 'Mapa real',
    satellite: 'Satélite',
    relief: 'Relieve',
    weather: 'Clima',
  },
  en: {
    pause: 'Pause',
    scenarios: 'Scenarios',
    achievements: 'Achievements (50)',
    endDay: 'End day',
    schematic: 'Schematic',
    realMap: 'Real map',
    satellite: 'Satellite',
    relief: 'Relief',
    weather: 'Weather',
  },
};
