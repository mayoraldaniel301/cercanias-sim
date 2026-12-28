import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const EVENTS_OUT = path.join(ROOT, 'public', 'data', 'eventos-anuales.json');
const CAL_OUT = path.join(ROOT, 'docs', 'CALIBRACION.md');

const CATS = [
  { cat: 'elecciones', es: 'Cambio de prioridades presupuestarias tras elecciones', en: 'Budget priority shift after elections', b: -3.5, d: 0.02, s: -2 },
  { cat: 'huelga', es: 'Conflictividad laboral en turnos de conducción', en: 'Labor dispute in driving shifts', b: -4.2, d: -0.05, s: -6 },
  { cat: 'gran_evento', es: 'Gran cita internacional en Madrid (feria y conciertos)', en: 'Major international event in Madrid (fair & concerts)', b: 4.5, d: 0.12, s: 3 },
  { cat: 'crisis', es: 'Repunte del coste energético de tracción', en: 'Traction energy cost spike', b: -6.0, d: 0.0, s: -1 },
  { cat: 'tecnologia', es: 'Mejora de señalización y ahorro energético', en: 'Signalling and energy-saving upgrade', b: 3.2, d: 0.04, s: 5 },
];

const events = [];
for (let i = 0; i < 30; i++) {
  const c = CATS[i % CATS.length];
  const v = Math.floor(i / CATS.length) + 1;
  events.push({
    id: `${c.cat}_${i + 1}`,
    category: c.cat,
    title: { es: `${c.es} (#${v})`, en: `${c.en} (#${v})` },
    description: {
      es: `Evento anual de impacto operativo y presupuestario (estimación del juego).`,
      en: `Annual operational and budget impact event (game estimate).`,
    },
    budgetDeltaM: Number((c.b + ((i % 3) - 1) * 0.8).toFixed(2)),
    demandDeltaPct: c.d,
    satisfactionDelta: c.s,
  });
}

fs.writeFileSync(EVENTS_OUT, JSON.stringify({ version: 1, events }, null, 2), 'utf8');

function simulateStrategy(strategy) {
  let bankruptOrFired = 0;
  let surplus = 0;
  const finals = [];

  for (let seed = 1; seed <= 500; seed++) {
    let x = seed * 2654435761;
    let budgetM = 12.0;
    let fleetAge = 11.0;
    let satisfaction = 85.0;
    let ended = false;

    for (let year = 1; year <= 10; year++) {
      x = (x ^ (x << 13)) >>> 0;
      x = (x ^ (x >> 17)) >>> 0;
      const ev = events[x % events.length];

      let investCost = 0;
      let ageReduce = 0;
      if (strategy === 'agresiva' && budgetM > 6) {
        investCost = 5.5;
        ageReduce = 1.4;
      } else if (strategy === 'conservadora' && budgetM > 10) {
        investCost = 2.5;
        ageReduce = 0.6;
      } else if (strategy === 'aleatoria' && x % 2 === 0 && budgetM > 5) {
        investCost = 4.0;
        ageReduce = 1.0;
      }

      fleetAge = Math.max(3, fleetAge + 0.9 - ageReduce);
      const maintCost = fleetAge > 15 ? 7.0 : 3.2;
      const baseNet = 5.8 - maintCost + ev.budgetDeltaM - investCost;
      budgetM += baseNet;
      satisfaction = Math.max(0, Math.min(100, satisfaction + ev.satisfactionDelta + (investCost > 0 ? 2 : -1)));

      if (budgetM < -8.0 || satisfaction < 55.0) {
        ended = true;
        break;
      }
    }

    if (ended) bankruptOrFired++;
    else if (budgetM > 0) surplus++;
    finals.push(budgetM);
  }

  finals.sort((a, b) => a - b);
  const q = (p) => finals[Math.floor(finals.length * p)].toFixed(1);
  return {
    strategy,
    failPct: ((bankruptOrFired / 500) * 100).toFixed(1),
    surplusPct: ((surplus / 500) * 100).toFixed(1),
    p10: q(0.1),
    p25: q(0.25),
    p50: q(0.5),
    p75: q(0.75),
    p90: q(0.9),
  };
}

const results = ['pasiva', 'agresiva', 'conservadora', 'aleatoria'].map(simulateStrategy);
const md = `# Calibración Económica — Carrera de Gestor (500 × 10 años)

> Todas las cifras económicas son estimaciones del juego y no representan presupuestos reales de Renfe ni Adif.

| Estrategia | Quiebra / Despido | Superávit | P10 (M€) | P25 (M€) | Mediana (M€) | P75 (M€) | P90 (M€) |
|---|---|---|---|---|---|---|---|
${results
  .map(
    (r) =>
      `| ${r.strategy} | ${r.failPct}% | ${r.surplusPct}% | ${r.p10} | ${r.p25} | ${r.p50} | ${r.p75} | ${r.p90} |`
  )
  .join('\n')}
`;

fs.writeFileSync(CAL_OUT, md, 'utf8');
console.log('Eventos anuales:', events.length);
console.table(results);
