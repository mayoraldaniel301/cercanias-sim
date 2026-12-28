import fs from 'node:fs';
import path from 'node:path';

const OUT = path.join(process.cwd(), 'docs', 'CALIBRACION.md');

// Modelo económico anual (estimado):
// Base: 45M€ subvención + 38M€ billetes = 83M€ ingresos
// Gastos: 36M€ personal + 18M€ energía + 22M€ mantenimiento = 76M€
// Eventos anuales: +-8M€ aleatorios por semilla
let bankrupt = 0;
let surplus = 0;
const finals = [];

for (let seed = 1; seed <= 500; seed++) {
  let x = seed * 2654435761;
  let budgetM = 25.0; // 25M€ reserva inicial
  let fleetAge = 10.0;
  let failed = false;

  for (let year = 1; year <= 10; year++) {
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >> 17)) >>> 0;
    const eventShock = ((x % 17) - 8) * 1.1; // -8.8M a +8.8M
    const maintPenalty = fleetAge > 18 ? 6.0 : 0.0;
    const net = 83.0 - (76.0 + maintPenalty) + eventShock;
    budgetM += net;
    fleetAge += 0.8;
    if (budgetM < -15.0) {
      failed = true;
      break;
    }
  }

  if (failed) bankrupt++;
  else if (budgetM > 0) surplus++;
  finals.push(budgetM);
}

finals.sort((a, b) => a - b);
const p10 = finals[Math.floor(finals.length * 0.1)].toFixed(1);
const p50 = finals[Math.floor(finals.length * 0.5)].toFixed(1);
const p90 = finals[Math.floor(finals.length * 0.9)].toFixed(1);

const md = `# Calibración Económica — Carrera de Gestor (Datos Estimados)

Simulación de **500 carreras de 10 años** con distintas semillas deterministas:

- **Quiebras (presupuesto < -15 M€):** ${bankrupt} / 500 (${((bankrupt / 500) * 100).toFixed(1)}%)
- **Acaban con superávit (> 0 M€):** ${surplus} / 500 (${((surplus / 500) * 100).toFixed(1)}%)
- **Distribución de presupuesto final (P10 / Mediana / P90):** ${p10} M€ / ${p50} M€ / ${p90} M€

> Todas las cifras económicas son estimaciones del juego y no representan presupuestos reales de Renfe ni Adif.
`;

fs.writeFileSync(OUT, md, 'utf8');
console.log(`Calibración 500x10 completada: ${bankrupt} quiebras, ${surplus} superávit, mediana ${p50} M€`);
