import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const TMP = path.join(ROOT, '.tmp-gtfs');
const OUT = path.join(ROOT, 'public', 'data', 'vias-madrid.geojson');

function parseCsvLine(line) {
  const res = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') q = !q;
    else if (ch === ',' && !q) {
      res.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  res.push(cur.trim());
  return res;
}

function readCsv(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    const obj = {};
    headers.forEach((h, i) => (obj[h] = cols[i] ?? ''));
    return obj;
  });
}

// Simplificación ligera por paso uniforme para mantener geometría fiel y tamaño reducido
function simplifyCoords(coords, maxPoints = 120) {
  if (coords.length <= maxPoints) return coords;
  const step = Math.ceil(coords.length / maxPoints);
  const out = [];
  for (let i = 0; i < coords.length; i += step) out.push(coords[i]);
  if (out[out.length - 1] !== coords[coords.length - 1]) out.push(coords[coords.length - 1]);
  return out;
}

const routes = readCsv(path.join(TMP, 'routes.txt')).filter((r) =>
  (r.route_id || '').toUpperCase().startsWith('10T')
);
const routeIds = new Set(routes.map((r) => r.route_id));
const trips = readCsv(path.join(TMP, 'trips.txt')).filter((t) => routeIds.has(t.route_id));

const shapeByRoute = new Map();
for (const t of trips) {
  if (t.shape_id && !shapeByRoute.has(t.route_id)) {
    shapeByRoute.set(t.route_id, t.shape_id);
  }
}

const neededShapes = new Set(shapeByRoute.values());
const shapePoints = new Map();
const shapesRaw = fs.readFileSync(path.join(TMP, 'shapes.txt'), 'utf8').replace(/^\uFEFF/, '');
const shapeLines = shapesRaw.split(/\r?\n/).filter((l) => l.trim().length > 0);
const sHeaders = parseCsvLine(shapeLines[0]);
const idxId = sHeaders.indexOf('shape_id');
const idxLat = sHeaders.indexOf('shape_pt_lat');
const idxLon = sHeaders.indexOf('shape_pt_lon');
const idxSeq = sHeaders.indexOf('shape_pt_sequence');

for (let i = 1; i < shapeLines.length; i++) {
  const cols = parseCsvLine(shapeLines[i]);
  const sid = cols[idxId];
  if (!neededShapes.has(sid)) continue;
  if (!shapePoints.has(sid)) shapePoints.set(sid, []);
  shapePoints.get(sid).push({
    seq: Number(cols[idxSeq] || 0),
    coord: [Number(cols[idxLon]), Number(cols[idxLat])],
  });
}

const features = [];
for (const r of routes) {
  const sid = shapeByRoute.get(r.route_id);
  const pts = (shapePoints.get(sid) || []).sort((a, b) => a.seq - b.seq).map((p) => p.coord);
  if (pts.length < 2) continue;
  features.push({
    type: 'Feature',
    properties: {
      routeId: r.route_id,
      shortName: (r.route_short_name || r.route_id).trim(),
      color: r.route_color ? `#${r.route_color}` : '#e30613',
    },
    geometry: {
      type: 'LineString',
      coordinates: simplifyCoords(pts, 120),
    },
  });
}

fs.writeFileSync(OUT, JSON.stringify({ type: 'FeatureCollection', features }), 'utf8');
console.log(`GeoJSON de vías reales generado: ${features.length} rutas en public/data/vias-madrid.geojson`);
