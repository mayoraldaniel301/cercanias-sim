import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const RED = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'red-madrid.json'), 'utf8'));
const OUT = path.join(ROOT, 'public', 'data', 'esquema.json');

let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
for (const s of RED.stations) {
  if (s.lat < minLat) minLat = s.lat;
  if (s.lat > maxLat) maxLat = s.lat;
  if (s.lon < minLon) minLon = s.lon;
  if (s.lon > maxLon) maxLon = s.lon;
}

const snap = (v, step = 40) => Math.round(v / step) * step;
const stations = RED.stations.map((s, idx) => {
  const nx = (s.lon - minLon) / (maxLon - minLon || 1);
  const ny = 1 - (s.lat - minLat) / (maxLat - minLat || 1);
  const level = s.isHub || idx % 4 === 0 ? 1 : idx % 2 === 0 ? 2 : 3;
  return {
    id: s.id,
    name: s.name,
    x: snap(80 + nx * 1040),
    y: snap(60 + ny * 680),
    hub: Boolean(s.isHub),
    level,
  };
});

const byId = new Map(stations.map((s) => [s.id, s]));

// Enrutado octilinear estricto (0°, 45°, 90°): si un tramo no es 0/45/90, añade codo octilinear
function octilinearPath(stationIds) {
  const pts = [];
  for (let i = 0; i < stationIds.length; i++) {
    const cur = byId.get(stationIds[i]);
    if (!cur) continue;
    if (pts.length > 0) {
      const prev = pts[pts.length - 1];
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      if (dx !== 0 && dy !== 0 && Math.abs(dx) !== Math.abs(dy)) {
        const diag = Math.min(Math.abs(dx), Math.abs(dy));
        const sx = Math.sign(dx);
        const sy = Math.sign(dy);
        pts.push({ x: prev.x + sx * diag, y: prev.y + sy * diag });
      }
    }
    pts.push({ x: cur.x, y: cur.y });
  }
  return pts;
}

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
    path: octilinearPath(l.stationIds),
  });
}

fs.writeFileSync(OUT, JSON.stringify({ width: 1200, height: 800, stations, lines }, null, 2), 'utf8');
console.log(`Esquema octilinear generado: ${stations.length} estaciones, ${lines.length} líneas.`);
