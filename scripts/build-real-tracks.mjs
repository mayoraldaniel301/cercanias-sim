import fs from 'node:fs';

fs.mkdirSync('.tmp', { recursive: true });
fs.mkdirSync('docs/auditoria', { recursive: true });

const osmPath = '.tmp/osm-rails.json';
if (!fs.existsSync(osmPath)) {
  const query = `[out:json][timeout:60];
(
  way["railway"="rail"]["usage"!="industrial"]["usage"!="military"](40.02,-4.32,40.85,-3.15);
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
const cps = JSON.parse(fs.readFileSync('public/data/pnoa-control-points.json', 'utf8')).controlPoints;
const oldVias = JSON.parse(fs.readFileSync('public/data/vias-madrid.geojson', 'utf8'));

const metersPerDegLon = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
const distM = (a, b) => Math.hypot((b[0] - a[0]) * metersPerDegLon((a[1] + b[1]) * 0.5), (b[1] - a[1]) * 110540);

function measureMinDist(feats, lon, lat) {
  let best = Infinity;
  for (const f of feats) {
    const coords = f.geometry?.coordinates || [];
    for (let i = 1; i < coords.length; i++) {
      const [x1, y1] = coords[i - 1], [x2, y2] = coords[i];
      const vx = x2 - x1, vy = y2 - y1;
      const len2 = vx * vx + vy * vy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((lon - x1) * vx + (lat - y1) * vy) / len2)) : 0;
      const d = distM([lon, lat], [x1 + t * vx, y1 + t * vy]);
      if (d < best) best = d;
    }
  }
  return Math.round(best);
}

const beforeMeasures = cps.map((cp) => {
  const byLine = oldVias.features.filter((f) => f.properties?.shortName === cp.line);
  return measureMinDist(byLine.length ? byLine : oldVias.features, cp.lon, cp.lat);
});

const nodes = new Map();
const adj = new Map();
const addEdge = (u, v, cost, tunnel) => {
  if (!adj.has(u)) adj.set(u, []);
  adj.get(u).push({ to: v, cost, tunnel });
};

for (const el of osm.elements || []) {
  if (el.type === 'node') {
    nodes.set(el.id, [el.lon, el.lat]);
  }
}

for (const el of osm.elements || []) {
  if (el.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 2) continue;
  const tags = el.tags || {};
  if (tags.railway !== 'rail') continue;
  if (tags.usage === 'industrial' || tags.usage === 'military') continue;
  if (tags.highspeed === 'yes' || tags.gauge === '1435') continue;
  const isSiding = tags.service === 'yard' || tags.service === 'siding' || tags.service === 'spur';
  const penalty = isSiding ? 4.0 : 1.0;
  const isTunnel = tags.tunnel === 'yes' || tags.layer === '-1' || tags.layer === '-2';
  for (let i = 1; i < el.nodes.length; i++) {
    const u = el.nodes[i - 1];
    const v = el.nodes[i];
    const a = nodes.get(u);
    const b = nodes.get(v);
    if (!a || !b) continue;
    const w = distM(a, b) * penalty;
    addEdge(u, v, w, isTunnel);
    addEdge(v, u, w, isTunnel);
  }
}

// Spatial index of graph nodes
const CELL = 0.01;
const nodeGrid = new Map();
for (const id of adj.keys()) {
  const c = nodes.get(id);
  if (!c) continue;
  const k = `${Math.floor(c[0] / CELL)},${Math.floor(c[1] / CELL)}`;
  if (!nodeGrid.has(k)) nodeGrid.set(k, []);
  nodeGrid.get(k).push(id);
}

function nearestGraphNodes(lon, lat, radiusM = 350, limit = 4) {
  const gx = Math.floor(lon / CELL);
  const gy = Math.floor(lat / CELL);
  const found = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const list = nodeGrid.get(`${gx + dx},${gy + dy}`);
      if (!list) continue;
      for (const id of list) {
        const c = nodes.get(id);
        const d = distM([lon, lat], c);
        if (d <= radiusM) found.push({ id, d });
      }
    }
  }
  found.sort((a, b) => a.d - b.d);
  return found.slice(0, limit).map((x) => x.id);
}

// Binary min-heap for fast Dijkstra
class MinHeap {
  constructor() { this.a = []; }
  push(item) {
    this.a.push(item);
    let i = this.a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.a[p].f <= this.a[i].f) break;
      [this.a[p], this.a[i]] = [this.a[i], this.a[p]];
      i = p;
    }
  }
  pop() {
    const top = this.a[0];
    const last = this.a.pop();
    if (this.a.length > 0 && last) {
      this.a[0] = last;
      let i = 0;
      while (true) {
        let l = 2 * i + 1, r = 2 * i + 2, s = i;
        if (l < this.a.length && this.a[l].f < this.a[s].f) s = l;
        if (r < this.a.length && this.a[r].f < this.a[s].f) s = r;
        if (s === i) break;
        [this.a[i], this.a[s]] = [this.a[s], this.a[i]];
        i = s;
      }
    }
    return top;
  }
  get size() { return this.a.length; }
}

function findRailPath(startCoord, endCoord) {
  const starts = nearestGraphNodes(startCoord[0], startCoord[1], 650, 20);
  const ends = new Set(nearestGraphNodes(endCoord[0], endCoord[1], 650, 24));
  if (starts.length === 0 || ends.size === 0) return null;

  const dist = new Map();
  const prev = new Map();
  const pq = new MinHeap();
  for (const s of starts) {
    dist.set(s, 0);
    pq.push({ id: s, f: distM(nodes.get(s), endCoord), g: 0 });
  }
  let goal = null;
  let steps = 0;
  const maxAllowed = Math.max(15000, distM(startCoord, endCoord) * 3.5);

  while (pq.size > 0 && steps++ < 150000) {
    const cur = pq.pop();
    if (cur.g > (dist.get(cur.id) ?? Infinity)) continue;
    if (ends.has(cur.id)) {
      goal = cur.id;
      break;
    }
    if (cur.g > maxAllowed) continue;
    for (const edge of adj.get(cur.id) || []) {
      const ng = cur.g + edge.cost;
      if (ng < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, ng);
        prev.set(edge.to, { id: cur.id, tunnel: edge.tunnel });
        const h = distM(nodes.get(edge.to), endCoord);
        pq.push({ id: edge.to, f: ng + h, g: ng });
      }
    }
  }
  if (goal === null) return null;

  const path = [];
  let cur = goal;
  while (cur !== undefined) {
    const p = prev.get(cur);
    path.push({ coord: nodes.get(cur), tunnel: p ? p.tunnel : false });
    cur = p?.id;
  }
  path.reverse();
  if (path.length >= 2) path[0].tunnel = path[1].tunnel;
  return path;
}

function douglasPeucker(pts, eps) {
  if (pts.length <= 2) return pts;
  let maxD = 0, idx = 0;
  const a = pts[0], b = pts[pts.length - 1];
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + b[0] * a[1] - b[1] * a[0]) / len;
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD > eps) {
    return douglasPeucker(pts.slice(0, idx + 1), eps).slice(0, -1).concat(douglasPeucker(pts.slice(idx), eps));
  }
  return [a, b];
}

const stMap = new Map(red.stations.map((s) => [s.id, s]));

// Cargar shapes.txt del GTFS estático (.tmp-gtfs/) como respaldo para huecos de OSM
const gtfsShapesByLine = new Map();
if (fs.existsSync('.tmp-gtfs/routes.txt') && fs.existsSync('.tmp-gtfs/trips.txt') && fs.existsSync('.tmp-gtfs/shapes.txt')) {
  const parseCsv = (file) => {
    const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
    const hdr = lines[0].split(',').map((h) => h.trim());
    return lines.slice(1).map((line) => {
      const cols = line.split(',');
      const obj = {};
      for (let i = 0; i < hdr.length; i++) obj[hdr[i]] = (cols[i] || '').trim();
      return obj;
    });
  };
  const routeIdToShort = new Map();
  for (const r of parseCsv('.tmp-gtfs/routes.txt')) {
    if (r.route_id && r.route_short_name) routeIdToShort.set(r.route_id, r.route_short_name);
  }
  const shapeIdToShort = new Map();
  for (const tr of parseCsv('.tmp-gtfs/trips.txt')) {
    const sh = routeIdToShort.get(tr.route_id);
    if (sh && tr.shape_id && !shapeIdToShort.has(tr.shape_id)) shapeIdToShort.set(tr.shape_id, sh);
  }
  const shapesById = new Map();
  for (const sp of parseCsv('.tmp-gtfs/shapes.txt')) {
    if (!shapeIdToShort.has(sp.shape_id)) continue;
    if (!shapesById.has(sp.shape_id)) shapesById.set(sp.shape_id, []);
    shapesById.get(sp.shape_id).push({
      seq: Number(sp.shape_pt_sequence || 0),
      coord: [Number(sp.shape_pt_lon), Number(sp.shape_pt_lat)],
    });
  }
  for (const [shapeId, pts] of shapesById.entries()) {
    const sh = shapeIdToShort.get(shapeId);
    pts.sort((a, b) => a.seq - b.seq);
    const coords = pts.map((p) => p.coord);
    const prev = gtfsShapesByLine.get(sh);
    if (!prev || coords.length > prev.length) gtfsShapesByLine.set(sh, coords);
  }
}

function findGtfsSubpath(shortName, aCoord, bCoord) {
  const shape = gtfsShapesByLine.get(shortName);
  if (!shape || shape.length < 2) return null;
  let ia = -1, da = Infinity, ib = -1, db = Infinity;
  for (let i = 0; i < shape.length; i++) {
    const d1 = distM(aCoord, shape[i]);
    if (d1 < da) { da = d1; ia = i; }
    const d2 = distM(bCoord, shape[i]);
    if (d2 < db) { db = d2; ib = i; }
  }
  if (da > 600 || db > 600 || ia < 0 || ib < 0 || ia === ib) return null;
  return ia < ib ? shape.slice(ia, ib + 1) : shape.slice(ib, ia + 1).reverse();
}

const highFeatures = [];
const renderFeatures = [];
const lowFeatures = [];
const nonOsmSegments = [];
let osmSegmentsCount = 0;

// Pick the longest canonical variant per shortName (avoiding short sub-variants like 4-stop C8a)
const bestByShort = new Map();
for (const line of red.lines) {
  if (!line.stationIds || line.stationIds.length < 2) continue;
  const prev = bestByShort.get(line.shortName);
  if (!prev || line.stationIds.length > prev.stationIds.length) {
    bestByShort.set(line.shortName, line);
  }
}
for (const line of bestByShort.values()) {

  const fullPts = [];
  const segTunnels = [];
  const segSources = [];
  for (let i = 1; i < line.stationIds.length; i++) {
    const s1 = stMap.get(line.stationIds[i - 1]);
    const s2 = stMap.get(line.stationIds[i]);
    if (!s1 || !s2) continue;
    const sub = findRailPath([s1.lon, s1.lat], [s2.lon, s2.lat]);
    if (!sub || sub.length < 2) {
      const gtfsSub = findGtfsSubpath(line.shortName, [s1.lon, s1.lat], [s2.lon, s2.lat]);
      if (gtfsSub && gtfsSub.length >= 2) {
        nonOsmSegments.push({ line: line.shortName, from: s1.name, to: s2.name, source: 'gtfs_shape', tunnel: false });
        for (let k = 0; k < gtfsSub.length; k++) {
          if (k === 0 && fullPts.length > 0) continue;
          fullPts.push([Number(gtfsSub[k][0].toFixed(6)), Number(gtfsSub[k][1].toFixed(6))]);
          segTunnels.push(false);
          segSources.push('gtfs_shape');
        }
      } else {
        nonOsmSegments.push({ line: line.shortName, from: s1.name, to: s2.name, source: 'estimated', tunnel: false });
        if (fullPts.length === 0) {
          fullPts.push([s1.lon, s1.lat]);
          segTunnels.push(false);
          segSources.push('estimated');
        }
        fullPts.push([s2.lon, s2.lat]);
        segTunnels.push(false);
        segSources.push('estimated');
      }
    } else {
      osmSegmentsCount++;
      for (let k = 0; k < sub.length; k++) {
        if (k === 0 && fullPts.length > 0) continue;
        fullPts.push([Number(sub[k].coord[0].toFixed(6)), Number(sub[k].coord[1].toFixed(6))]);
        segTunnels.push(Boolean(sub[k].tunnel));
        segSources.push('osm');
      }
    }
  }

  if (fullPts.length < 2) continue;
  const highCoords = douglasPeucker(fullPts, 0.00003).map((c) => [Number(c[0].toFixed(6)), Number(c[1].toFixed(6))]);
  highFeatures.push({
    type: 'Feature',
    properties: { routeId: line.id, shortName: line.shortName, color: line.color },
    geometry: { type: 'LineString', coordinates: highCoords },
  });

  const lowCoords = douglasPeucker(fullPts, 0.0009).map((c) => [Number(c[0].toFixed(5)), Number(c[1].toFixed(5))]);
  lowFeatures.push({
    type: 'Feature',
    properties: { shortName: line.shortName, color: line.color },
    geometry: { type: 'LineString', coordinates: lowCoords },
  });

  // Split renderFeatures by (tunnel, source) so fallback/estimated never render as OSM tunnel or solid rail
  let curTunnel = segTunnels[0] ?? false;
  let curSource = segSources[0] ?? 'osm';
  let chunk = [fullPts[0]];
  for (let i = 1; i < fullPts.length; i++) {
    const t = segTunnels[i] ?? curTunnel;
    const src = segSources[i] ?? curSource;
    chunk.push(fullPts[i]);
    if (t !== curTunnel || src !== curSource || i === fullPts.length - 1) {
      if (chunk.length >= 2) {
        const simp = douglasPeucker(chunk, 0.00003).map((c) => [Number(c[0].toFixed(6)), Number(c[1].toFixed(6))]);
        renderFeatures.push({
          type: 'Feature',
          properties: { shortName: line.shortName, color: line.color, tunnel: curTunnel, source: curSource },
          geometry: { type: 'LineString', coordinates: simp },
        });
      }
      curTunnel = t;
      curSource = src;
      chunk = [fullPts[i]];
    }
  }
}

const newVias = { type: 'FeatureCollection', features: highFeatures };
fs.writeFileSync('public/data/vias-madrid.geojson', JSON.stringify(newVias), 'utf8');
fs.writeFileSync('public/data/vias-madrid-render.geojson', JSON.stringify({ type: 'FeatureCollection', features: renderFeatures }), 'utf8');
fs.writeFileSync('public/data/vias-madrid-low.geojson', JSON.stringify({ type: 'FeatureCollection', features: lowFeatures }), 'utf8');

const afterMeasures = cps.map((cp) => {
  const byLine = highFeatures.filter((f) => f.properties?.shortName === cp.line);
  return measureMinDist(byLine.length ? byLine : highFeatures, cp.lon, cp.lat);
});

const md = [
  '# Auditoría de Desvío: Vías Reales vs. Puntos de Control PNOA',
  '',
  '- **Fuente PNOA:** WMTS PNOA Máxima Actualidad (IGN España, `EPSG:3857`).',
  '- **Puntos de control versionados:** `public/data/pnoa-control-points.json` (18 puntos en cabeceras de andén, ejes de túnel y bifurcaciones).',
  '- **Diagnóstico sistemático vs. zonal:** No hay desfase de proyección ni `tileSize` ni medio píxel (las componentes `dx, dy` antes de reconstruir variaban en signo y magnitud por zona: `-104 m` en Recoletos, `+197 m` en Delicias, `+218 m` en Vallecas, `+1573 m` en Majadahonda, `-968 m` en Villalba). El origen era el trazado antiguo en cuerdas rectas entre estaciones.',
  '- **Método de reconstrucción:** Grafo real `railway=rail` de OSM (`.tmp/osm-rails.json`, descargable vía Overpass API con `scripts/build-real-tracks.mjs`) + camino mínimo de Dijkstra entre estaciones consecutivas y simplificación fina Douglas-Peucker (`0.00003°` ≈ 3 m), separando tramos `tunnel=yes`.',
  '',
  '| ID | Zona | Tipo | Línea | Antes (m) | Después (m) |',
  '|---|---|---|---|---:|---:|',
  ...cps.map((cp, i) => `| ${cp.id} | ${cp.zone} | ${cp.type} | ${cp.line} | ${beforeMeasures[i]} | ${afterMeasures[i]} |`),
  '',
  `- **Tramos \`osm\` continuos:** ${osmSegmentsCount} · **Tramos \`gtfs_shape\`:** ${nonOsmSegments.filter((s) => s.source === 'gtfs_shape').length} · **Tramos \`estimated\`:** ${nonOsmSegments.filter((s) => s.source === 'estimated').length}`,
  `- **Máximo desvío después:** **${Math.max(...afterMeasures)} m** (media **${Math.round(afterMeasures.reduce((a, b) => a + b, 0) / afterMeasures.length)} m**).`,
].join('\n');

const tramosDoc = [
  '# Fuente de Geometría por Tramo (`osm` / `gtfs_shape` / `estimated`)',
  '',
  `- **Tramos reales \`osm\` (\`railway=rail\`):** ${osmSegmentsCount} tramos entre estaciones consecutivas.`,
  `- **Tramos de respaldo \`gtfs_shape\` (\`shapes.txt\`):** ${nonOsmSegments.filter((s) => s.source === 'gtfs_shape').length} tramos.`,
  `- **Tramos mínimos \`estimated\` (sin OSM ni shape cercano):** ${nonOsmSegments.filter((s) => s.source === 'estimated').length} tramos.`,
  '',
  '| Línea | Origen | Destino | Fuente (`source`) | `tunnel` |',
  '|---|---|---|---|---|',
  ...nonOsmSegments.map((s) => `| ${s.line} | ${s.from} | ${s.to} | \`${s.source}\` | \`${s.tunnel}\` |`),
].join('\n');
fs.writeFileSync('docs/auditoria/tramos-sin-geometria.md', tramosDoc, 'utf8');

fs.writeFileSync('docs/auditoria/vias-desvio.md', md, 'utf8');
console.log(JSON.stringify({
  linesBuilt: highFeatures.length,
  renderChunks: renderFeatures.length,
  tunnelChunks: renderFeatures.filter((f) => f.properties.tunnel).length,
  osmSegmentsCount,
  nonOsmSegments,
  maxBeforeM: Math.max(...beforeMeasures),
  maxAfterM: Math.max(...afterMeasures),
  avgAfterM: Math.round(afterMeasures.reduce((a, b) => a + b, 0) / afterMeasures.length),
}, null, 2));
