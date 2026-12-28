import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const OUT_FILE = path.join(ROOT, 'public', 'data', 'incidencias.json');

const CATEGORIES = [
  { cat: 'averia_tren', sev: 'alta', dur: 25, es: 'Avería de tracción en unidad', en: 'Traction fault on train unit' },
  { cat: 'averia_via', sev: 'alta', dur: 35, es: 'Incidencia en aparato de vía', en: 'Track switch fault' },
  { cat: 'senales', sev: 'media', dur: 20, es: 'Fallo en señalización luminosa', en: 'Signalling system fault' },
  { cat: 'persona_via', sev: 'critica', dur: 30, es: 'Persona en zona de vías', en: 'Person on track area' },
  { cat: 'temporal', sev: 'media', dur: 40, es: 'Temporal de lluvia y viento', en: 'Heavy rain and wind' },
  { cat: 'obras', sev: 'baja', dur: 45, es: 'Obras de mantenimiento urgente', en: 'Urgent maintenance works' },
  { cat: 'huelga', sev: 'alta', dur: 60, es: 'Huelga parcial de turnos', en: 'Partial shift strike' },
  { cat: 'energia', sev: 'alta', dur: 30, es: 'Caída de tensión en catenaria', en: 'Overhead line power drop' },
];

const BANDS = ['early', 'morningPeak', 'valley', 'eveningPeak', 'night'];
const LINES = ['C-1', 'C-2', 'C-3', 'C-4', 'C-5', 'C-7', 'C-8', 'C-10'];

const incidents = [];
for (let i = 0; i < 40; i++) {
  const base = CATEGORIES[i % CATEGORIES.length];
  const band = BANDS[i % BANDS.length];
  const line = LINES[i % LINES.length];
  const variant = Math.floor(i / CATEGORIES.length) + 1;

  incidents.push({
    id: `${base.cat}_${i + 1}`,
    category: base.cat,
    severity: base.sev,
    durationMin: base.dur + (i % 4) * 5,
    condition: { band, line },
    title: {
      es: `${base.es} (${line} · #${variant})`,
      en: `${base.en} (${line} · #${variant})`,
    },
    description: {
      es: `Incidencia operativa en ${line} durante franja ${band}. Requiere decisión de despacho.`,
      en: `Operational incident on ${line} during ${band} band. Dispatch decision required.`,
    },
    options: [
      {
        id: 'reserve',
        label: { es: 'Enviar tren de reserva', en: 'Dispatch reserve train' },
        costEur: 1800 + (i % 5) * 300,
        delayDeltaMin: 3 + (i % 3),
        satisfactionDelta: 3,
      },
      {
        id: 'divert',
        label: { es: 'Desviar por túnel alternativo', en: 'Divert via alternative tunnel' },
        costEur: 900 + (i % 4) * 200,
        delayDeltaMin: 6 + (i % 4),
        satisfactionDelta: 0,
      },
      {
        id: 'notify',
        label: { es: 'Avisar por megafonía y app', en: 'Announce via PA and app' },
        costEur: 150,
        delayDeltaMin: 9 + (i % 5),
        satisfactionDelta: -2,
      },
    ],
  });
}

fs.writeFileSync(OUT_FILE, JSON.stringify({ version: 2, incidents }, null, 2), 'utf8');

// Validar esquema y simular 200 jornadas con distintas semillas
const seen = new Set();
const scores = new Set();
for (let seed = 1; seed <= 200; seed++) {
  let x = seed * 2654435761;
  let punctuality = 98;
  for (let step = 0; step < 10; step++) {
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >> 17)) >>> 0;
    const inc = incidents[x % incidents.length];
    seen.add(inc.id);
    const opt = inc.options[x % inc.options.length];
    punctuality = Math.max(0, Math.min(100, punctuality - opt.delayDeltaMin * 0.4));
  }
  scores.add(Math.round(punctuality * 10));
}

console.log(`Incidencias generadas: ${incidents.length}`);
console.log(`Incidencias distintas observadas en 200 jornadas: ${seen.size}/40`);
console.log(`Puntuaciones distintas observadas: ${scores.size}`);
if (seen.size < 40 || scores.size < 5) {
  process.exit(1);
}
