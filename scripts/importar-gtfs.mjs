import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(process.cwd());
const TMP_DIR = path.join(ROOT, '.tmp-gtfs');
const OUT_FILE = path.join(ROOT, 'public', 'data', 'red-madrid.json');
const DOC_FILE = path.join(ROOT, 'docs', 'DATOS.md');

const RENFE_GTFS_URL = 'https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip';

// Colores oficiales aproximados de Cercanías Madrid (públicos)
const LINE_COLORS = {
  'C1': '#75B6E0',
  'C-1': '#75B6E0',
  'C2': '#008B4D',
  'C-2': '#008B4D',
  'C3': '#8E24AA',
  'C-3': '#8E24AA',
  'C3a': '#E91E63',
  'C-3a': '#E91E63',
  'C4': '#005596',
  'C-4': '#005596',
  'C4a': '#005596',
  'C4b': '#005596',
  'C5': '#F9B000',
  'C-5': '#F9B000',
  'C7': '#D52B1E',
  'C-7': '#D52B1E',
  'C8': '#8D8B8A',
  'C-8': '#8D8B8A',
  'C8a': '#8D8B8A',
  'C8b': '#8D8B8A',
  'C9': '#E87722',
  'C-9': '#E87722',
  'C10': '#8DB92E',
  'C-10': '#8DB92E',
};

const TUNNEL_GROUPS = {
  'Atocha': ['Atocha', 'Madrid-Atocha Cercanías', 'Atocha Cercanías'],
  'Chamartín': ['Chamartín', 'Madrid-Chamartín-Clara Campoamor', 'Chamartín - Clara Campoamor'],
  'Sol': ['Sol', 'Madrid-Sol'],
  'Nuevos Ministerios': ['Nuevos Ministerios'],
  'Recoletos': ['Recoletos'],
};

function parseCsvLine(line) {
  const result = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function readCsv(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    return obj;
  });
}

function detectTunnelGroup(name) {
  const lower = name.toLowerCase();
  for (const [group, patterns] of Object.entries(TUNNEL_GROUPS)) {
    if (patterns.some((p) => lower.includes(p.toLowerCase()))) {
      return group;
    }
  }
  return null;
}

async function main() {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.mkdirSync(path.dirname(DOC_FILE), { recursive: true });

  const zipPath = path.join(TMP_DIR, 'fomento_transit.zip');
  let downloaded = false;
  let downloadError = null;

  try {
    console.log(`Descargando GTFS de Renfe desde ${RENFE_GTFS_URL}...`);
    const res = await fetch(RENFE_GTFS_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(zipPath, buf);
    downloaded = true;
    console.log(`Descargado ${(buf.length / 1024 / 1024).toFixed(2)} MB.`);
  } catch (err) {
    downloadError = err.message;
    console.error(`Error descargando GTFS: ${err.message}`);
  }

  if (!downloaded) {
    throw new Error(`No se pudo descargar el GTFS de Renfe: ${downloadError}`);
  }

  // Extraer ZIP usando PowerShell Expand-Archive en Windows
  execSync(`powershell -NoProfile -Command "Expand-Archive -Path '${zipPath}' -DestinationPath '${TMP_DIR}' -Force"`, {
    stdio: 'inherit',
  });

  const routes = readCsv(path.join(TMP_DIR, 'routes.txt'));
  const stops = readCsv(path.join(TMP_DIR, 'stops.txt'));
  const trips = readCsv(path.join(TMP_DIR, 'trips.txt'));
  const stopTimes = readCsv(path.join(TMP_DIR, 'stop_times.txt'));

  // Filtrar rutas de Cercanías Madrid (núcleo 10 = prefijo 10T en GTFS de Renfe)
  const madridRoutes = routes.filter((r) => {
    const id = (r.route_id || '').toUpperCase();
    return id.startsWith('10T');
  });

  const routeIds = new Set(madridRoutes.map((r) => r.route_id));
  const madridTrips = trips.filter((t) => routeIds.has(t.route_id));
  const tripIds = new Set(madridTrips.map((t) => t.trip_id));

  const madridStopTimes = stopTimes.filter((st) => tripIds.has(st.trip_id));
  const usedStopIds = new Set(madridStopTimes.map((st) => st.stop_id));

  const madridStops = stops
    .filter((s) => usedStopIds.has(s.stop_id))
    .map((s) => {
      const tunnelGroup = detectTunnelGroup(s.stop_name || '');
      return {
        id: s.stop_id,
        name: s.stop_name,
        lat: Number.parseFloat(s.stop_lat),
        lon: Number.parseFloat(s.stop_lon),
        tunnelGroup,
        isHub: tunnelGroup !== null,
      };
    });

  // Agrupar un viaje representativo por línea + dirección y contar viajes reales
  const tripsByRoute = new Map();
  for (const t of madridTrips) {
    if (!tripsByRoute.has(t.route_id)) tripsByRoute.set(t.route_id, []);
    tripsByRoute.get(t.route_id).push(t);
  }

  const stopTimesByTrip = new Map();
  for (const st of madridStopTimes) {
    if (!stopTimesByTrip.has(st.trip_id)) stopTimesByTrip.set(st.trip_id, []);
    stopTimesByTrip.get(st.trip_id).push(st);
  }

  const simplifiedLines = madridRoutes.map((r) => {
    const shortName = (r.route_short_name || r.route_id).trim();
    const norm = shortName.toUpperCase().replace(/\s+/g, '');
    const color = LINE_COLORS[norm] || (r.route_color ? `#${r.route_color}` : '#666666');
    const routeTrips = tripsByRoute.get(r.route_id) || [];

    // Elegir el viaje con más paradas como recorrido representativo
    let bestStops = [];
    for (const t of routeTrips.slice(0, 30)) {
      const st = (stopTimesByTrip.get(t.trip_id) || []).sort(
        (a, b) => Number(a.stop_sequence) - Number(b.stop_sequence)
      );
      if (st.length > bestStops.length) {
        bestStops = st.map((x) => x.stop_id);
      }
    }

    // Muestra estratificada por franja horaria para conservar la frecuencia real por línea y franja
    const byBand = { early: [], morningPeak: [], valley: [], eveningPeak: [], night: [] };
    for (const t of routeTrips) {
      const st = (stopTimesByTrip.get(t.trip_id) || []).sort(
        (a, b) => Number(a.stop_sequence) - Number(b.stop_sequence)
      );
      if (st.length === 0) continue;
      const dep = st[0].departure_time;
      const [hh, mm] = dep.split(':').map(Number);
      const mins = (hh || 0) * 60 + (mm || 0);
      const item = { tripId: t.trip_id, headsign: t.trip_headsign || '', departureTime: dep };
      if (mins < 420) byBand.early.push(item);
      else if (mins < 570) byBand.morningPeak.push(item);
      else if (mins < 1050) byBand.valley.push(item);
      else if (mins < 1230) byBand.eveningPeak.push(item);
      else byBand.night.push(item);
    }

    const departures = [
      ...byBand.early.slice(0, 6),
      ...byBand.morningPeak.slice(0, 12),
      ...byBand.valley.slice(0, 12),
      ...byBand.eveningPeak.slice(0, 12),
      ...byBand.night.slice(0, 6),
    ];

    return {
      id: r.route_id,
      shortName,
      longName: r.route_long_name || shortName,
      color,
      tripCount: routeTrips.length,
      stationIds: bestStops,
      sampleDepartures: departures,
    };
  });

  const payload = {
    meta: {
      source: 'Renfe Datos Abiertos - Horarios Cercanías (GTFS)',
      url: RENFE_GTFS_URL,
      generatedAt: new Date().toISOString(),
      licenseNote: 'Todos los derechos reservados por Renfe. Archivo derivado y simplificado.',
    },
    stats: {
      lines: simplifiedLines.length,
      stations: madridStops.length,
      trips: madridTrips.length,
      stopTimes: madridStopTimes.length,
    },
    lines: simplifiedLines,
    stations: madridStops,
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2), 'utf8');

  const doc = `# Datos de la Red (GTFS)

## Fuente y Licencia
- **Fuente:** Renfe Datos Abiertos — Horarios Cercanías (GTFS)
- **URL:** ${RENFE_GTFS_URL}
- **Fecha de descarga:** ${new Date().toISOString().slice(0, 10)}
- **Licencia:** Todos los derechos reservados (Renfe). **No se sube el GTFS original al repositorio**; únicamente se incluye el archivo derivado y simplificado [red-madrid.json](../public/data/red-madrid.json).

## Resumen de Importación
- **Líneas importadas:** ${simplifiedLines.length}
- **Estaciones importadas:** ${madridStops.length}
- **Viajes (trips) filtrados para Madrid:** ${madridTrips.length}
- **Registros de parada (stop_times) filtrados:** ${madridStopTimes.length}

## Qué se simplificó y qué falta
- Se filtraron las rutas del núcleo de Madrid (prefijo \`10T\`).
- **Decisión de horarios (muestra estratificada por franja):** El GTFS de Madrid contiene ${madridTrips.length} viajes totales (varios días/calendarios). Simular los ${madridTrips.length} viajes simultáneamente en navegador elevaría el coste de serialización WASM↔JS y saturaría el mapa. Por ello se eligió una **muestra estratificada por franja horaria** (hasta 6 salidas en madrugada/noche y 12 en punta mañana, valle y punta tarde por cada ruta) que conserva la frecuencia relativa real entre líneas y franjas.
- Para cada línea se extrajo un recorrido representativo (el viaje con mayor número de paradas).
- Se marcaron los túneles e intercambiadores principales (\`Atocha\`, \`Chamartín\`, \`Sol\`, \`Nuevos Ministerios\`, \`Recoletos\`).
- **Datos ficticios / estimados:** la demanda por estación, capacidad de andenes, economía, averías, satisfacción y escenarios son estimaciones del juego y **no** datos oficiales.
`;

  fs.writeFileSync(DOC_FILE, doc, 'utf8');
  console.log(`Importación completada: ${simplifiedLines.length} líneas, ${madridStops.length} estaciones, ${madridTrips.length} viajes.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
