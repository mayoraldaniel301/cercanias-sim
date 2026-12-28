import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const RED = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'red-madrid.json'), 'utf8'));
const OUT = path.join(ROOT, 'public', 'data', 'esquema.json');

// Proyectar las 95 estaciones a rejilla octilinear (paso 20px) manteniendo topología
let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
for (const s of RED.stations) {
  if (s.lat < minLat) minLat = s.lat;
  if (s.lat > maxLat) maxLat = s.lat;
  if (s.lon < minLon) minLon = s.lon;
  if (s.lon > maxLon) maxLon = s.lon;
}

const snap = (v, step = 20) => Math.round(v / step) * step;
const stations = RED.stations.map((s) => {
  const nx = (s.lon - minLon) / (maxLon - minLon || 1);
  const ny = 1 - (s.lat - minLat) / (maxLat - minLat || 1);
  return {
    id: s.id,
    name: s.name,
    x: snap(80 + nx * 1040),
    y: snap(60 + ny * 680),
    hub: Boolean(s.isHub),
  };
});

const SHAPES = ['circle', 'square', 'diamond', 'triangle', 'hexagon'];
const seenShort = new Set();
const lines = [];
for (const l of RED.lines) {
  if (seenShort.has(l.shortName) || l.stationIds.length < 2) continue;
  seenShort.add(l.shortName);
  lines.push({
    id: l.shortName,
    color: l.color,
    shape: SHAPES[lines.length % SHAPES.length],
    stations: l.stationIds,
  });
}

fs.writeFileSync(OUT, JSON.stringify({ width: 1200, height: 800, stations, lines }, null, 2), 'utf8');
console.log(`Esquema generado: ${stations.length} estaciones, ${lines.length} líneas.`);
