import fs from 'node:fs';

fs.mkdirSync('.tmp', { recursive: true });
fs.mkdirSync('docs/auditoria', { recursive: true });

const osmPath = '.tmp/osm-rails.json';
if (!fs.existsSync(osmPath)) {
  const query = `[out:json][timeout:60];
(
  way["railway"="rail"]["usage"!="industrial"]["usage"!="military"](40.02,-4.32,40.85,-3.15);
  relation["route"="train"]["network"~"Cercan",i](40.02,-4.32,40.85,-3.15);
);
out body;
>;
out skel qt;`;
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      'User-Agent': 'cercanias-sim/1.0 (personal educational project; Madrid Cercanias)',
    },
    body: 'data=' + encodeURIComponent(query),
  });
  if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
  fs.writeFileSync(osmPath, await res.text(), 'utf8');
}

const osm = JSON.parse(fs.readFileSync(osmPath, 'utf8'));
const red = JSON.parse(fs.readFileSync('public/data/red-madrid.json', 'utf8'));
const vias = JSON.parse(fs.readFileSync('public/data/vias-madrid.geojson', 'utf8'));

const nodes = new Map();
const ways = [];
for (const el of osm.elements || []) {
  if (el.type === 'node') nodes.set(el.id, [el.lon, el.lat]);
  else if (el.type === 'way' && Array.isArray(el.nodes) && el.nodes.length >= 2) ways.push(el.nodes);
}

const CELL = 0.01;
const grid = new Map();
const segments = [];
for (const wNodes of ways) {
  for (let i = 1; i < wNodes.length; i++) {
    const a = nodes.get(wNodes[i - 1]);
    const b = nodes.get(wNodes[i]);
    if (!a || !b) continue;
    const segIdx = segments.length;
    segments.push([a, b]);
    const minGx = Math.floor(Math.min(a[0], b[0]) / CELL);
    const maxGx = Math.floor(Math.max(a[0], b[0]) / CELL);
    const minGy = Math.floor(Math.min(a[1], b[1]) / CELL);
    const maxGy = Math.floor(Math.max(a[1], b[1]) / CELL);
    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gy = minGy; gy <= maxGy; gy++) {
        const k = `${gx},${gy}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(segIdx);
      }
    }
  }
}

const metersPerDegLon = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
const distM = (a, b) => Math.hypot((b[0] - a[0]) * metersPerDegLon((a[1] + b[1]) * 0.5), (b[1] - a[1]) * 110540);

function projectToSeg(p, a, b) {
  const mx = metersPerDegLon(p[1]);
  const my = 110540;
  const ax = (a[0] - p[0]) * mx;
  const ay = (a[1] - p[1]) * my;
  const bx = (b[0] - p[0]) * mx;
  const by = (b[1] - p[1]) * my;
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  const t = Math.max(0, Math.min(1, len2 > 0 ? -(ax * vx + ay * vy) / len2 : 0));
  return {
    lon: a[0] + (b[0] - a[0]) * t,
    lat: a[1] + (b[1] - a[1]) * t,
    distM: Math.hypot(ax + vx * t, ay + vy * t),
  };
}

function snap(lon, lat, maxM = 250) {
  const gx = Math.floor(lon / CELL);
  const gy = Math.floor(lat / CELL);
  let best = null;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const list = grid.get(`${gx + dx},${gy + dy}`);
      if (!list) continue;
      for (const sIdx of list) {
        const res = projectToSeg([lon, lat], segments[sIdx][0], segments[sIdx][1]);
        if (res.distM <= maxM && (!best || res.distM < best.distM)) best = res;
      }
    }
  }
  return best;
}

// Douglas-Peucker para generar LOD ligero (vias-madrid-low.geojson)
function douglasPeucker(pts, eps) {
  if (pts.length <= 2) return pts;
  let maxD = 0;
  let idx = 0;
  const a = pts[0];
  const b = pts[pts.length - 1];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + b[0] * a[1] - b[1] * a[0]) / len;
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD > eps) {
    const left = douglasPeucker(pts.slice(0, idx + 1), eps);
    const right = douglasPeucker(pts.slice(idx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [a, b];
}

const missingSegments = [];
const lowFeatures = [];
let totalHighPts = 0;
let totalLowPts = 0;

for (const feat of vias.features || []) {
  const coords = feat.geometry?.coordinates || [];
  if (coords.length < 2) continue;
  let misses = 0;
  const cleanHigh = coords.map((pt) => {
    const hit = snap(pt[0], pt[1], 240);
    if (!hit) {
      misses++;
      return [Number(pt[0].toFixed(6)), Number(pt[1].toFixed(6))];
    }
    return [Number(hit.lon.toFixed(6)), Number(hit.lat.toFixed(6))];
  });
  if (misses > 0) {
    missingSegments.push({ routeId: feat.properties?.routeId, shortName: feat.properties?.shortName, missingVertices: misses, totalVertices: coords.length });
  }
  feat.geometry.coordinates = cleanHigh;
  totalHighPts += cleanHigh.length;

  const lowCoords = douglasPeucker(cleanHigh, 0.0009).map((c) => [Number(c[0].toFixed(5)), Number(c[1].toFixed(5))]);
  totalLowPts += lowCoords.length;
  lowFeatures.push({
    type: 'Feature',
    properties: { shortName: feat.properties?.shortName, color: feat.properties?.color },
    geometry: { type: 'LineString', coordinates: lowCoords },
  });
}

// Verificar estaciones clave
const missingStations = [];
for (const st of red.stations) {
  const hit = snap(st.lon, st.lat, 250);
  if (hit) {
    st.lon = Number(hit.lon.toFixed(6));
    st.lat = Number(hit.lat.toFixed(6));
  } else {
    missingStations.push({ id: st.id, name: st.name, lon: st.lon, lat: st.lat });
  }
}

fs.writeFileSync('public/data/red-madrid.json', JSON.stringify(red, null, 2), 'utf8');
fs.writeFileSync('public/data/vias-madrid.geojson', JSON.stringify(vias), 'utf8');
fs.writeFileSync('public/data/vias-madrid-low.geojson', JSON.stringify({ type: 'FeatureCollection', features: lowFeatures }), 'utf8');

const report = [
  '# Tramos sin geometría OSM exacta (< 240 m)',
  '',
  `- Vértices totales alta resolución (\`vias-madrid.geojson\`): **${totalHighPts}** (${(fs.statSync('public/data/vias-madrid.geojson').size / 1024).toFixed(1)} KB)`,
  `- Vértices LOD zoom general (\`vias-madrid-low.geojson\`): **${totalLowPts}** (${(fs.statSync('public/data/vias-madrid-low.geojson').size / 1024).toFixed(1)} KB)`,
  `- Estaciones fuera de 250 m de \`railway=rail\`: **${missingStations.length}** / ${red.stations.length}`,
  '',
  missingStations.length ? '## Estaciones sin ajuste < 250 m\n' + missingStations.map((s) => `- ${s.name} (${s.id}): [${s.lon}, ${s.lat}]`).join('\n') : 'Todas las estaciones ajustadas a vías OSM dentro de 250 m.',
  '',
  missingSegments.length ? '## Rutas con vértices sin vía OSM < 240 m\n' + missingSegments.map((m) => `- ${m.shortName} (${m.routeId}): ${m.missingVertices}/${m.totalVertices} vértices`).join('\n') : 'Todas las polilíneas ajustadas al 100% sobre vías OSM.',
].join('\n');

fs.writeFileSync('docs/auditoria/tramos-sin-geometria.md', report, 'utf8');
console.log(JSON.stringify({
  totalHighPts,
  totalLowPts,
  highKB: Number((fs.statSync('public/data/vias-madrid.geojson').size / 1024).toFixed(1)),
  lowKB: Number((fs.statSync('public/data/vias-madrid-low.geojson').size / 1024).toFixed(1)),
  missingStations: missingStations.length,
  routesWithMisses: missingSegments.length,
}, null, 2));
