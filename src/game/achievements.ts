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
  description: { es: string; en: string };
  threshold: number;
  metric: 'boarded' | 'incidents' | 'year';
}

const BOARDED_NAMES: Array<[string, string]> = [
  ['Primer tren en servicio', 'First train in service'],
  ['Hora punta en Sol', 'Rush hour at Sol'],
  ['Pasillo de Atocha', 'Atocha concourse'],
  ['Enlace Chamartín', 'Chamartín link'],
  ['Corredor del Henares', 'Henares corridor'],
  ['Sierra de Guadarrama', 'Guadarrama range'],
  ['Circulación fluida', 'Smooth operations'],
  ['Andenes despejados', 'Clear platforms'],
  ['Red sincronizada', 'Synchronized network'],
  ['Alta demanda sur', 'High south demand'],
  ['Túnel de la Risa', 'Central tunnel'],
  ['Conexión Aeropuerto', 'Airport connection'],
  ['Eje Prado–Recoletos', 'Prado–Recoletos axis'],
  ['Frecuencia constante', 'Steady headway'],
  ['Operador experimentado', 'Seasoned operator'],
  ['Capacidad al límite', 'Capacity at full tilt'],
  ['Flota Civia en marcha', 'Civia fleet rolling'],
  ['Despacho maestro', 'Master dispatch'],
  ['Movilidad metropolitana', 'Metropolitan mobility'],
  ['Récord de viajeros', 'Passenger record'],
];

const INCIDENT_NAMES: Array<[string, string]> = [
  ['Primera incidencia resuelta', 'First incident resolved'],
  ['Respuesta rápida', 'Rapid response'],
  ['Agujas bajo control', 'Switches under control'],
  ['Desvío por túnel', 'Tunnel diversion'],
  ['Catenaria restablecida', 'Overhead line restored'],
  ['Reserva a tiempo', 'Reserve train on time'],
  ['Megafonía clara', 'Clear announcements'],
  ['Temporal superado', 'Storm weathered'],
  ['Señalización estable', 'Signalling stable'],
  ['Crisis en Atocha', 'Atocha crisis'],
  ['Coordinación en Sol', 'Sol coordination'],
  ['Mantenimiento preventivo', 'Preventive maintenance'],
  ['Cero colapsos', 'Zero gridlock'],
  ['Jefe de circulación', 'Traffic chief'],
  ['Control total de red', 'Full network control'],
];

const YEAR_NAMES: Array<[string, string]> = [
  ['Primer año de mandato', 'First year in office'],
  ['Presupuesto saneado', 'Balanced budget'],
  ['Renovación de flota', 'Fleet renewal'],
  ['Modernización de vía', 'Track modernization'],
  ['Quinquenio ferroviario', 'Five-year rail plan'],
  ['Expansión regional', 'Regional expansion'],
  ['Superávit sostenido', 'Sustained surplus'],
  ['Infraestructura nivel 5', 'Infrastructure tier 5'],
  ['Referente nacional', 'National benchmark'],
  ['Década de servicio', 'Decade of service'],
  ['Cercanías del futuro', 'Future Cercanías'],
  ['Cero déficits', 'Zero deficits'],
  ['Red de alta capacidad', 'High-capacity network'],
  ['Dirección vitalicia', 'Lifetime directorate'],
  ['Leyenda ferroviaria', 'Railway legend'],
];

export function generate50Achievements(): AchievementDef[] {
  const list: AchievementDef[] = [];
  for (let i = 1; i <= 50; i++) {
    if (i <= 20) {
      const [es, en] = BOARDED_NAMES[i - 1];
      const threshold = i * 500;
      list.push({
        id: `ach_${i}`,
        title: { es, en },
        description: {
          es: `Transporta al menos ${threshold.toLocaleString('es-ES')} viajeros en una jornada.`,
          en: `Carry at least ${threshold.toLocaleString('en-US')} passengers in a day.`,
        },
        threshold,
        metric: 'boarded',
      });
    } else if (i <= 35) {
      const idx = i - 21;
      const [es, en] = INCIDENT_NAMES[idx];
      const threshold = idx + 1;
      list.push({
        id: `ach_${i}`,
        title: { es, en },
        description: {
          es: `Resuelve ${threshold} incidencia${threshold > 1 ? 's' : ''} de explotación.`,
          en: `Resolve ${threshold} operational incident${threshold > 1 ? 's' : ''}.`,
        },
        threshold,
        metric: 'incidents',
      });
    } else {
      const idx = i - 36;
      const [es, en] = YEAR_NAMES[idx];
      const threshold = idx + 1;
      list.push({
        id: `ach_${i}`,
        title: { es, en },
        description: {
          es: `Alcanza el Año ${threshold} en el Modo Carrera.`,
          en: `Reach Year ${threshold} in Career Mode.`,
        },
        threshold,
        metric: 'year',
      });
    }
  }
  return list;
}
