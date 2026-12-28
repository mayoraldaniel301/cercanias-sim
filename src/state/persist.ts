export interface AppPreferences {
  lang: 'es' | 'en';
  theme: 'light' | 'dark';
}

const PREFS_KEY = 'cercanias_sim_prefs_v1';

export function loadPreferences(): AppPreferences {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return {
      lang: raw.lang === 'en' ? 'en' : 'es',
      theme: raw.theme === 'light' ? 'light' : 'dark',
    };
  } catch {
    return { lang: 'es', theme: 'dark' };
  }
}

export function savePreferences(prefs: AppPreferences) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}
