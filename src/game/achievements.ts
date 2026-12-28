export function dailySeedFromDate(dateStr: string): number {
  let hash = 2166136261;
  for (let i = 0; i < dateStr.length; i++) {
    hash ^= dateStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export interface AchievementDef {
  id: string;
  title: { es: string; en: string };
  threshold: number;
  metric: 'boarded' | 'incidents' | 'year';
}

export function generate50Achievements(): AchievementDef[] {
  const list: AchievementDef[] = [];
  for (let i = 1; i <= 50; i++) {
    const metric = i <= 20 ? 'boarded' : i <= 35 ? 'incidents' : 'year';
    const threshold = metric === 'boarded' ? i * 500 : metric === 'incidents' ? i - 20 : i - 35;
    list.push({
      id: `ach_${i}`,
      title: {
        es: `Logro operativo #${i}`,
        en: `Operational achievement #${i}`,
      },
      threshold,
      metric,
    });
  }
  return list;
}
