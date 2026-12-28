import './style.css';
import initWasm, { Simulation } from './wasm/sim_core.js';
import {
  NetworkMap,
  type SchematicLine,
  type SchematicStation,
  type SchematicTrain,
} from './map';
import { SoundEngine } from './audio/sound';
import { getDayNightPalette, getDayPhase } from './real/daynight';
import { WeatherRenderer } from './real/weather';
import {
  BASE_SIM_SEC_PER_REAL_SEC,
  clampSpeedForViewport,
} from './real/visual-speed';
import {
  buildCurveBuckets100m,
  buildSegTunnelsAndSources,
  lineCorridorOffset,
  precomputePolyline,
  projectStationOntoPolylineMeters,
  sampleCurveSpeedLimitKmh,
  samplePolylineAtDistanceMeters,
  SERIES_ORDER,
  SERIES_SPECS,
  type NonOsmSegment,
  type PrecomputedPolyline,
  type SegSource,
  type TrainSeries,
  type TunnelSegment,
} from './real/trains';
import {
  getPxPerMeter,
  REAL_CAR_STRIDE,
  REAL_TRAIN_STRIDE,
  WasmFloat32View,
  type LineAtlasSpec,
} from './render/trainLayer';
import { TRAIN_PALETTE } from './render/train-palette';
import { fitNetworkBounds } from './real/camera';
import type { RealMapHandle } from './real-map';

interface IncidentDef {
  id: string;
  category: string;
  severity: string;
  durationMin: number;
  title: { es: string; en: string };
  description: { es: string; en: string };
  options: Array<{
    id: string;
    label: { es: string; en: string };
    costEur: number;
    delayDeltaMin: number;
    satisfactionDelta: number;
  }>;
}

interface SchemaData {
  width: number;
  height: number;
  stations: SchematicStation[];
  lines: SchematicLine[];
}

const SERIES_LIST = ['446', '447', '450', '451', '453', '463', '464', '465'];

function buildSeriesProfileSvg(series: string, color: string, doubleDeck: boolean, doors: number): string {
  const p = TRAIN_PALETTE;
  const winRows = doubleDeck
    ? `<rect x="34" y="23" width="224" height="8" rx="2" fill="${p.windowDark}"/><rect x="34" y="34" width="224" height="9" rx="2" fill="${p.windowDark}"/>`
    : `<rect x="34" y="28" width="224" height="14" rx="2.5" fill="${p.windowDark}"/>`;
  const doorMarks = Array.from({ length: doors }, (_, idx) => {
    const dx = 56 + (idx * 176) / doors;
    return `<rect x="${dx}" y="25" width="7" height="28" rx="1" fill="${p.doorCutWhite}"/><rect x="${dx + 3}" y="26" width="1" height="25" fill="${p.doorEdgeGray}"/>`;
  }).join('');
  return `<svg class="train-photo" viewBox="0 0 300 92" width="300" height="92" role="img" aria-label="Ilustración propia serie ${series}" style="background:#0b1120;border-radius:10px;border:1px solid #1e293b">
    <line x1="8" y1="74" x2="292" y2="74" stroke="#475569" stroke-width="3"/>
    <path d="M126 18 L142 8 L158 18" fill="none" stroke="${p.pantographGray}" stroke-width="2"/>
    <rect x="24" y="59" width="252" height="7" rx="3" fill="${p.skirtDark}"/>
    <rect x="20" y="18" width="260" height="45" rx="9" fill="${p.bodyWhite}" stroke="${p.outlineDark}" stroke-width="2"/>
    <rect x="32" y="20" width="232" height="3" fill="${color}"/>
    <rect x="22" y="47" width="256" height="2.2" fill="${p.stripeRed}"/>
    <rect x="22" y="50" width="256" height="5" fill="${p.stripePurple}"/>
    ${winRows}
    ${doorMarks}
    <path d="M252 18 L272 18 Q282 22 280 62 L248 62 Z" fill="${p.cabinRed}"/>
    <rect x="256" y="24" width="18" height="16" rx="4" fill="${p.windowDark}"/>
    <path d="M44 18 L26 18 Q18 22 20 62 L48 62 Z" fill="${p.cabinRedDark}"/>
    <rect x="24" y="24" width="15" height="16" rx="4" fill="${p.windowDark}"/>
    <circle cx="48" cy="70" r="5" fill="${p.bogieDark}"/><circle cx="72" cy="70" r="5" fill="${p.bogieDark}"/>
    <circle cx="228" cy="70" r="5" fill="${p.bogieDark}"/><circle cx="252" cy="70" r="5" fill="${p.bogieDark}"/>
    <circle cx="274" cy="54" r="3" fill="${p.headlightWhite}"/><circle cx="26" cy="54" r="3" fill="${p.taillightRed}"/>
  </svg>`;
}

export function formatMinutes(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60) % 24;
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function badgeTextColor(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#ffffff';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 130 ? '#0f172a' : '#ffffff';
}

export function getTimeBandLabel(minutes: number, lang: 'es' | 'en' = 'es'): string {
  const en = lang === 'en';
  if (minutes < 420) return en ? 'Early morning' : 'Madrugada';
  if (minutes < 570) return en ? 'Morning peak' : 'Punta mañana';
  if (minutes < 1050) return en ? 'Midday valley' : 'Valle';
  if (minutes < 1230) return en ? 'Evening peak' : 'Punta tarde';
  return en ? 'Night' : 'Noche';
}

export { getDayPhase };

export function migrateCareerSave(raw: Record<string, unknown>) {
  if (raw.version === 2) return raw;
  return {
    version: 2,
    year: Number(raw.year || 1),
    budgetM: Number(raw.budgetM || 12.0),
    fleet: Number(raw.fleet || 85),
    drivers: 520,
    stationStaff: 420,
    maintStaff: 260,
    worksLevel: Number(raw.worksLevel || 1),
    lastEval: String(raw.lastEval || 'Inicio de mandato'),
  };
}

async function bootstrap() {
  const canvas = document.getElementById('network-map') as HTMLCanvasElement | null;
  const clockEl = document.getElementById('sim-clock');
  const bandEl = document.getElementById('time-band');
  const hudEl = document.getElementById('map-hud');
  const inspectorEl = document.getElementById('inspector-content');
  const legendEl = document.getElementById('map-legend');
  const linesStatusEl = document.getElementById('lines-status');
  const timelineFill = document.getElementById('timeline-fill');
  if (!canvas || !clockEl || !bandEl || !hudEl || !inspectorEl) return;

  const wasmExports = await initWasm();
  const wasmMemory = wasmExports.memory;
  const [schemaRes, incRes, rollingRes] = await Promise.all([
    fetch('./data/esquema.json'),
    fetch('./data/incidencias.json'),
    fetch('./data/material-rodante.json').catch(() => null),
  ]);
  const schema: SchemaData = await schemaRes.json();
  const incData: { incidents: IncidentDef[] } = await incRes.json();
  const rollingCatalog = rollingRes && rollingRes.ok
    ? ((await rollingRes.json()) as { series?: Array<{ id: string; name: string; cars: number; carLengthM: number; totalLengthM: number; capacity: number; maxSpeedKmh: number; accelMps2: number; doorsPerSide: number; doubleDeck: boolean }> }).series ?? []
    : [];
  const rollingById = new Map(rollingCatalog.map((s) => [s.id, s]));

  const sim = new Simulation(2026n, 330);
  for (const s of schema.stations) {
    sim.add_station_json(
      JSON.stringify({
        id: s.id,
        name: s.name,
        lat: s.y,
        lon: s.x,
        is_hub: s.hub,
        tunnel_group: null,
        platform_capacity: 1500,
        waiting_passengers: 0,
        base_demand_per_min: s.hub ? 12.0 : 3.5,
      })
    );
  }

  // Crear trenes en el plano esquemático
  const lineAtlas: LineAtlasSpec[] = schema.lines.map((l) => ({ id: l.id, color: l.color }));
  const trainMeta: Array<{ id: string; lineShort: string; lineIdx: number; series: string; capacity: number }> = [];
  let trainIdx = 0;
  const LINE_LENGTH_M: Record<string, number> = {
    C1: 9800, C10: 52600, C2: 64300, C3: 56000, C4: 41300,
    C4a: 48100, C4b: 58900, C5: 45800, C8a: 136900, C7: 79200,
    C8b: 122600, C2c: 64300, C9: 17800,
  };
  for (let lIdx = 0; lIdx < schema.lines.length; lIdx++) {
    const line = schema.lines[lIdx];
    sim.add_line_json(
      JSON.stringify({
        id: line.id,
        short_name: line.id,
        color: line.color,
        station_ids: line.stations,
      })
    );
    for (let k = 0; k < 2; k++) {
      const series = SERIES_LIST[trainIdx % SERIES_LIST.length];
      const cat = rollingById.get(series);
      const spec = SERIES_SPECS[series as TrainSeries];
      const cap = cat?.capacity ?? spec?.capacity ?? 750;
      const tid = `${line.id}-${trainIdx + 1}`;
      trainIdx++;
      trainMeta.push({ id: tid, lineShort: line.id, lineIdx: lIdx, series, capacity: cap });
      sim.add_train_json(
        JSON.stringify({
          id: tid,
          line_id: line.id,
          line_short: line.id,
          series,
          capacity: cap,
          passengers: 0,
          speed_kmh: 0,
          departure_minute: 330 + k * 6,
          active: false,
          route_station_ids: line.stations,
          current_station_idx: 0,
          progress_to_next: 0,
          dwell_remaining_sec: 0,
          delay_sec: 0,
          lat: 400,
          lon: 600,
          reversed: false,
          line_length_m: LINE_LENGTH_M[line.id] ?? 45000,
        })
      );
    }
  }
  const sharedTrainsView = new WasmFloat32View();
  const realTrainsBuf = new Float32Array(trainMeta.length * REAL_TRAIN_STRIDE);
  const realCarsBuf = new Float32Array(trainMeta.length * 6 * REAL_CAR_STRIDE);
  let realCarCount = 0;
  const realTrainLonLat = new Float32Array(trainMeta.length * 2);
  const realTrainInTunnel = new Uint8Array(trainMeta.length);
  const realTrainSegSource: SegSource[] = new Array(trainMeta.length).fill('osm');
  const realTrainHeadDistM = new Float32Array(trainMeta.length);
  let selectedRealTrainIdx = -1;
  let selectedTrainObj: SchematicTrain | null = null;
  let followTrainIdx = -1;
  const lineOffsets = schema.lines.map((l) => lineCorridorOffset(l.id));
  const interpScratch: {
    lon: number;
    lat: number;
    heading: number;
    inTunnel?: boolean;
    tunnelFactor?: number;
    segSource?: SegSource;
  } = { lon: 0, lat: 0, heading: 0 };
  const carScratch: {
    lon: number;
    lat: number;
    heading: number;
    inTunnel?: boolean;
    tunnelFactor?: number;
    segSource?: SegSource;
  } = { lon: 0, lat: 0, heading: 0 };
  const preallocatedTrains: SchematicTrain[] = trainMeta.map((m) => ({
    id: m.id,
    lineShort: m.lineShort,
    series: m.series,
    passengers: 0,
    capacity: m.capacity,
    delaySec: 0,
    x: 0,
    y: 0,
    angle: 0,
    color: schema.lines[m.lineIdx].color,
    active: false,
  }));

  const switchTab = (tabName: string) => {
    document.querySelectorAll('.tab-btn').forEach((b) => {
      const active = (b as HTMLElement).dataset.tab === tabName;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-pane').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${tabName}`);
    });
  };

  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab || 'incidents'));
  });

  const renderStationPanel = (s: SchematicStation) => {
    switchTab('inspector');
    selectedTrainObj = null;
    let details: {
      id: string;
      name: string;
      is_hub: boolean;
      waiting_passengers: number;
      lines: Array<{ id: string; color: string }>;
      next_trains: Array<{ train_id: string; line_short: string; destination: string; eta_min: number; dwelling: boolean }>;
    } = {
      id: s.id,
      name: s.name,
      is_hub: s.hub,
      waiting_passengers: s.waiting ?? 0,
      lines: [],
      next_trains: [],
    };
    try {
      details = JSON.parse(sim.station_details_json(s.id || s.name));
    } catch {}

    const badgesHtml = details.lines.length
      ? `<div class="line-badges-row">${details.lines
          .map((l) => `<span class="line-badge-pill" style="background:${l.color};color:${badgeTextColor(l.color)}">${l.id}</span>`)
          .join('')}</div>`
      : '';

    const nextHtml = details.next_trains.length
      ? `<div class="next-trains-list">${details.next_trains
          .map((tr) => {
            const etaTxt = tr.dwelling || tr.eta_min === 0 ? 'En andén' : `${tr.eta_min} min`;
            const col = schema.lines.find((l) => l.id === tr.line_short)?.color || '#e30613';
            return `<div class="next-train-item"><span class="line-badge-pill" style="background:${col};color:${badgeTextColor(col)}">${tr.line_short}</span><span>→ ${tr.destination}</span><strong>${etaTxt}</strong></div>`;
          })
          .join('')}</div>`
      : '<p class="muted">Sin circulaciones próximas inmediatas.</p>';

    inspectorEl.innerHTML = `
      <h2>Estación: ${details.name}</h2>
      ${badgesHtml}
      <div class="kv-list">
        <div class="kv-row"><span>Pasajeros en andén (est.)</span><strong>${details.waiting_passengers}</strong></div>
        <div class="kv-row"><span>Intercambiador</span><strong>${details.is_hub || s.hub ? 'Sí' : 'No'}</strong></div>
      </div>
      <h3>Próximos 3 trenes</h3>
      ${nextHtml}
    `;
  };

  const renderTrainPanel = (t: SchematicTrain, idx = -1) => {
    switchTab('inspector');
    selectedTrainObj = t;
    const resolvedIdx = idx >= 0 ? idx : preallocatedTrains.findIndex((x) => x.id === t.id);
    if (resolvedIdx >= 0) selectedRealTrainIdx = resolvedIdx;
    let td: {
      speed_kmh?: number;
      dwell_remaining_sec?: number;
      passengers?: number;
      capacity?: number;
      delay_sec?: number;
      next_station?: string;
      destination?: string;
    } = {};
    try {
      td = JSON.parse(sim.train_details_json(t.id));
    } catch {}
    const speedTxt =
      (td.dwell_remaining_sec ?? 0) > 0
        ? `0 km/h (en andén, ${td.dwell_remaining_sec} s sim)`
        : `${td.speed_kmh ?? 0} km/h`;
    const isFollowing = followTrainIdx >= 0 && followTrainIdx === resolvedIdx;
    const pass = td.passengers ?? t.passengers;
    const cap = Math.max(1, td.capacity ?? t.capacity);
    const occPct = Math.min(100, Math.round((pass / cap) * 100));
    const occColor = occPct > 85 ? '#ef4444' : occPct > 60 ? '#f59e0b' : '#22c55e';
    const delaySec = td.delay_sec ?? t.delaySec;
    const delayTxt = delaySec >= 60 ? `+${Math.round(delaySec / 60)} min` : delaySec > 0 ? `+${delaySec} s` : 'En hora';
    const spec = SERIES_SPECS[t.series as TrainSeries];
    const cat = rollingById.get(t.series);
    const seriesName = cat?.name || spec?.name || t.series;
    const carsN = cat?.cars ?? spec?.cars ?? 3;
    const totalLenM = cat?.totalLengthM ?? spec?.lengthM ?? 76;
    const accelVal = cat?.accelMps2 ?? spec?.accelMps2 ?? 1.0;
    const doubleDeck = cat?.doubleDeck ?? spec?.doubleDeck ?? false;
    const doors = cat?.doorsPerSide ?? spec?.doorsPerSide ?? 2;
    const svgSprite = buildSeriesProfileSvg(t.series, t.color || '#e30613', doubleDeck, doors);

    const inTunnelBadge =
      resolvedIdx >= 0 && realTrainInTunnel[resolvedIdx]
        ? ` <span class="badge-tunnel" style="background:rgba(15,23,42,0.85);color:#f59e0b;border:1px solid #f59e0b;border-radius:6px;padding:1px 6px;font-size:11px;margin-left:6px">${lang === 'en' ? 'In tunnel' : 'En túnel'}</span>`
        : '';

    inspectorEl.innerHTML = `
      <h2>Tren ${t.id} (${t.lineShort})${inTunnelBadge}</h2>
      ${svgSprite}
      <div class="occ-bar" role="progressbar" aria-label="Ocupación" aria-valuenow="${occPct}" aria-valuemin="0" aria-valuemax="100">
        <div id="train-occ-bar" class="occ-bar-fill" style="width:${occPct}%;background:${occColor}"></div>
      </div>
      <div class="kv-list">
        <div class="kv-row"><span>Serie</span><strong>${seriesName}</strong></div>
        <div class="kv-row"><span>Composición</span><strong>${carsN} coches · ${totalLenM} m · ${accelVal.toFixed(2)} m/s²</strong></div>
        <div class="kv-row"><span>Velocidad</span><strong id="train-speed-val">${speedTxt}</strong></div>
        <div class="kv-row"><span>Destino</span><strong id="train-dest-val">${td.destination || '-'}</strong></div>
        <div class="kv-row"><span>Próxima parada</span><strong id="train-next-val">${td.next_station || '-'}</strong></div>
        <div class="kv-row"><span>Ocupación</span><strong id="train-occ-val">${pass} / ${cap} (${occPct}%)</strong></div>
        <div class="kv-row"><span>Retraso horario</span><strong id="train-delay-val">${delayTxt}</strong></div>
      </div>
      <div class="train-actions-row">
        <button type="button" id="follow-train-btn" class="btn-ctrl ${isFollowing ? 'active' : ''}">
          ${isFollowing ? 'Dejar de seguir' : 'Seguir tren'}
        </button>
        <button type="button" id="train-dispatch-btn" class="btn-ctrl">
          ${speed === 0 ? 'Reanudar' : 'Pausa / Despacho'}
        </button>
      </div>
    `;

    document.getElementById('follow-train-btn')?.addEventListener('click', () => {
      if (resolvedIdx < 0) return;
      followTrainIdx = followTrainIdx === resolvedIdx ? -1 : resolvedIdx;
      renderTrainPanel(t, resolvedIdx);
      if (followTrainIdx >= 0 && realMapHandle && realTrainsBuf[resolvedIdx * REAL_TRAIN_STRIDE + 5] > 0) {
        realMapHandle.map.flyTo({
          center: [realTrainLonLat[resolvedIdx * 2], realTrainLonLat[resolvedIdx * 2 + 1]],
          zoom: Math.max(realMapHandle.map.getZoom(), 14),
          duration: 500,
        });
      }
    });

    document.getElementById('train-dispatch-btn')?.addEventListener('click', () => {
      setSimSpeed(speed === 0 ? 1 : 0);
      renderTrainPanel(t, resolvedIdx);
    });
  };

  const map = new NetworkMap(canvas, renderStationPanel, renderTrainPanel);
  map.setSchematic(schema.width, schema.height, schema.stations, schema.lines);

  if (legendEl) {
    const grouped = new Map<string, SchematicLine>();
    for (const l of schema.lines) {
      const base = l.id.replace(/[a-z]+$/i, '');
      if (!grouped.has(base)) grouped.set(base, { ...l, id: base });
    }
    legendEl.innerHTML = Array.from(grouped.values())
      .map(
        (l) =>
          `<button type="button" class="legend-chip" data-line-toggle="${l.id}"><span class="legend-dot" style="background:${l.color}"></span>${l.id}</button>`
      )
      .join('');
    legendEl.querySelectorAll<HTMLButtonElement>('[data-line-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.classList.toggle('off');
        const base = btn.dataset.lineToggle || '';
        for (const l of schema.lines) {
          if (l.id.startsWith(base)) map.toggleLine(l.id);
        }
      });
    });
  }

  if (linesStatusEl) {
    linesStatusEl.innerHTML = `<div class="kv-list">${schema.lines
      .map((l) => `<div class="kv-row"><span>${l.id}</span><strong>${l.stations.length} paradas</strong></div>`)
      .join('')}</div>`;
  }

  let speed = 0.5;
  let lastTime = performance.now();
  const setSimSpeed = (nextSpeed: number) => {
    if (speed === 0 && nextSpeed > 0) {
      lastTime = performance.now();
    }
    speed = nextSpeed;
    document.querySelectorAll('[data-speed]').forEach((b) => {
      b.classList.toggle('active', Number((b as HTMLElement).dataset.speed) === speed);
    });
  };
  document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSimSpeed(Number(btn.dataset.speed || 0));
    });
  });
  setSimSpeed(0.5);

  // Persistencia de preferencias (tema, idioma)
  const PREFS_KEY = 'cercanias_sim_prefs_v1';
  const prefs = (() => {
    try {
      return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    } catch {
      return {};
    }
  })();
  let lang: 'es' | 'en' = prefs.lang === 'en' ? 'en' : 'es';
  let lastActiveCount = -1;
  if (prefs.theme === 'light' || prefs.theme === 'dark') {
    document.documentElement.setAttribute('data-theme', prefs.theme);
  }
  const savePrefs = () => {
    try {
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({
          lang,
          theme: document.documentElement.getAttribute('data-theme') || 'dark',
        })
      );
    } catch {}
  };

  const applyI18n = () => {
    const t = lang === 'en';
    const set = (sel: string, txt: string) => {
      const el = document.querySelector(sel);
      if (el) el.textContent = txt;
    };
    set('.subtitle', t ? 'Operations Center · Madrid' : 'Centro de Operaciones · Madrid');
    set('[data-speed="0"]', t ? 'Pause' : 'Pausa');
    set('#theme-toggle', t ? 'Theme' : 'Tema');
    set('#scenarios-btn', t ? 'Scenarios' : 'Escenarios');
    set('#achievements-btn', t ? 'Achievements (50)' : 'Logros (50)');
    set('#finish-day-btn', t ? 'End day' : 'Fin jornada');
    set('#view-schematic', t ? 'Schematic' : 'Esquemático');
    set('#view-real', t ? 'Real map' : 'Mapa real');
    set('#toggle-sat', t ? 'Satellite' : 'Satélite');
    set('#toggle-relief', t ? 'Relief' : 'Relieve');
    set('#toggle-weather', t ? 'Weather' : 'Clima');
    set('[data-tab="incidents"]', t ? 'Incidents' : 'Incidencias');
    set('[data-tab="inspector"]', t ? 'Station/Train' : 'Estación/Tren');
    set('[data-tab="lines"]', t ? 'Lines' : 'Líneas');
    set('[data-tab="career"]', t ? 'Career' : 'Carrera');
    set('#career-buy-train', t ? 'Buy train (4.5 M€)' : 'Comprar tren (4.5 M€)');
    set('#career-works', t ? 'Track works (3.0 M€)' : 'Obras vía (3.0 M€)');
    set('#career-next-year', t ? 'Advance 1 year' : 'Avanzar 1 año');
    set('#career-reset-btn', t ? 'Reset game' : 'Reiniciar partida');
    set('#career-reset-msg', t ? 'Reset to Year 1, 12.0 M€ and clock 05:30?' : '¿Reiniciar a Año 1, 12.0 M€ y reloj 05:30?');
    set('#career-reset-yes', t ? 'Confirm reset' : 'Confirmar reinicio');
    set('#career-reset-no', t ? 'Cancel' : 'Cancelar');
    set('#scenarios-title', t ? 'Project Scenarios' : 'Escenarios de Proyecto');
    set('#close-scenarios-btn', t ? 'Close' : 'Cerrar');
    set('#achievements-title', t ? 'Achievements (50)' : 'Logros (50)');
    set('#close-achievements-btn', t ? 'Close' : 'Cerrar');
    const kpiLabels = document.querySelectorAll('.kpi-label');
    const kpiTexts = t ? ['Punctuality', 'Satisfaction', 'Cost', 'Passengers'] : ['Puntualidad', 'Satisfacción', 'Coste', 'Viajeros'];
    kpiLabels.forEach((el, idx) => {
      if (kpiTexts[idx]) el.textContent = kpiTexts[idx];
    });
    bandEl.textContent = getTimeBandLabel(sim.sim_time_minutes(), lang);
    const shownCount = lastActiveCount >= 0 ? lastActiveCount : 0;
    hudEl.textContent = t
      ? `${schema.stations.length} stations · ${shownCount} active trains`
      : `${schema.stations.length} estaciones · ${shownCount} trenes activos`;
  };
  applyI18n();

  document.querySelectorAll<HTMLButtonElement>('[data-density]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-density]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const val = Number(btn.dataset.density || 95);
      map.setDensity(val === 25 ? 25 : val === 60 ? 60 : 95);
    });
  });

  // Conmutador Plano esquemático / Mapa real (carga perezosa de MapLibre)
  const realMapEl = document.getElementById('real-map');
  const viewSchBtn = document.getElementById('view-schematic');
  const viewRealBtn = document.getElementById('view-real');
  let realMapLoaded = false;
  let realMapLoading = false;
  let realMapHandle: RealMapHandle | null = null;
  let realPolylinesByLine: PrecomputedPolyline[] = [];
  let toggleRealLayerFn: ((map: unknown, layerId: string, visible: boolean) => void) | null = null;
  let satOn = false;
  let reliefOn = false;
  let weatherOn = false;
  let lastSharedTrains: Float32Array = new Float32Array(0);
  let lastSharedCount = 0;

  const hitTestRealTrain = (
    px: number,
    py: number,
    m: { project: (ll: [number, number]) => { x: number; y: number } }
  ) => {
    let bestIdx = -1;
    let bestDist = 22;
    for (let i = 0; i < trainMeta.length; i++) {
      if (realTrainsBuf[i * REAL_TRAIN_STRIDE + 5] <= 0) continue;
      const lon = realTrainLonLat[i * 2];
      const lat = realTrainLonLat[i * 2 + 1];
      const p = m.project([lon, lat]);
      const d = Math.hypot(p.x - px, p.y - py);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return null;
    return {
      idx: bestIdx,
      lon: realTrainLonLat[bestIdx * 2],
      lat: realTrainLonLat[bestIdx * 2 + 1],
    };
  };

  const syncRealTrainsBuffer = (sharedTrains: Float32Array, count: number) => {
    if (realPolylinesByLine.length === 0) return;
    const invTwoPi = 1 / (4 * Math.PI);
    const degToRad = Math.PI / 180;
    const currentZoom = realMapHandle ? realMapHandle.map.getZoom() : 10.2;
    const tZoom = Math.max(0, Math.min(1, (14 - currentZoom) / 2.5));
    realCarCount = 0;

    for (let i = 0; i < count; i++) {
      const o = i * 10;
      const base = i * REAL_TRAIN_STRIDE;
      const status = sharedTrains[o + 4];
      if (status <= 0) {
        realTrainsBuf[base + 5] = 0;
        continue;
      }
      const lIdx = Math.max(0, Math.min(realPolylinesByLine.length - 1, Math.round(sharedTrains[o + 6])));
      const poly = realPolylinesByLine[lIdx];
      const routeFrac = sharedTrains[o + 8];
      const dir = sharedTrains[o + 9] || 1;
      // Offset lateral en metros reales sobre la normal local: ~2.4 m a zoom >= 14
      const dirMeters = dir * (2.4 + tZoom * 16.0);
      const lineMeters = (lineOffsets[lIdx] || 0) * 85000 * (0.12 + tZoom * 0.88);
      const lateralMeters = currentZoom >= 14 ? dir * 2.4 : dirMeters + lineMeters;

      const sKey = trainMeta[i]?.series as TrainSeries | undefined;
      const spec = sKey ? SERIES_SPECS[sKey] : undefined;
      const seriesIdx = sKey ? Math.max(0, SERIES_ORDER.indexOf(sKey)) : 0;
      const rowIdx = lIdx * SERIES_ORDER.length + seriesIdx;
      const cars = spec ? spec.cars : 4;
      const carLenM = spec ? spec.carLengthM : 21.0;
      const occ = sharedTrains[o + 5];
      const sel = i === selectedRealTrainIdx ? 1.0 : 0.0;
      const carStepM = carLenM + 1.2;
      const convoyLenM = Math.max(0, (cars - 1) * carStepM);

      // Parametrización en metros reales con convoy centrado en andén/eje
      const rawHeadDistM = routeFrac * poly.totalDistMeters;
      const headDistM = Math.max(0, Math.min(poly.totalDistMeters, rawHeadDistM + dir * (convoyLenM * 0.5)));
      samplePolylineAtDistanceMeters(poly, headDistM, dir, lateralMeters, interpScratch);
      realTrainInTunnel[i] = interpScratch.inTunnel ? 1 : 0;
      realTrainSegSource[i] = interpScratch.segSource ?? 'osm';
      realTrainHeadDistM[i] = headDistM;

      const lon = interpScratch.lon;
      const lat = interpScratch.lat;
      realTrainLonLat[i * 2] = lon;
      realTrainLonLat[i * 2 + 1] = lat;

      const clampedLat = lat < -85.051129 ? -85.051129 : lat > 85.051129 ? 85.051129 : lat;
      const sinLat = Math.sin(clampedLat * degToRad);
      const mx = (lon + 180) / 360;
      const my = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) * invTwoPi;

      realTrainsBuf[base] = mx;
      realTrainsBuf[base + 1] = my;
      realTrainsBuf[base + 2] = interpScratch.heading;
      realTrainsBuf[base + 3] = lIdx;
      realTrainsBuf[base + 4] = occ;
      realTrainsBuf[base + 5] = status;

      for (let c = 0; c < cars; c++) {
        const carDistM = headDistM - dir * (c * carStepM);
        samplePolylineAtDistanceMeters(poly, carDistM, dir, lateralMeters, carScratch);
        const cLat = carScratch.lat < -85.051129 ? -85.051129 : carScratch.lat > 85.051129 ? 85.051129 : carScratch.lat;
        const cSin = Math.sin(cLat * degToRad);
        const cb = realCarCount * REAL_CAR_STRIDE;
        realCarsBuf[cb] = (carScratch.lon + 180) / 360;
        realCarsBuf[cb + 1] = 0.5 - Math.log((1 + cSin) / (1 - cSin)) * invTwoPi;
        realCarsBuf[cb + 2] = carScratch.heading;
        realCarsBuf[cb + 3] = rowIdx;
        realCarsBuf[cb + 4] = c === 0 ? 1 : c === cars - 1 ? 3 : 2;
        const tf = carScratch.tunnelFactor ?? 1.0;
        realCarsBuf[cb + 5] = tf < 0.99 ? -tf : occ;
        realCarsBuf[cb + 6] = sel;
        realCarsBuf[cb + 7] = carLenM;
        realCarCount++;
      }
    }
  };

  // Acceso de solo lectura para pruebas E2E y diagnóstico CDP (sin coste por fotograma)
  (window as unknown as { __getRealTrains?: () => Array<{ id: string; lineShort: string; color: string; lon: number; lat: number; active: boolean }> }).__getRealTrains = () =>
    preallocatedTrains.map((t, i) => ({
      id: t.id,
      lineShort: t.lineShort,
      color: t.color,
      lon: realTrainLonLat[i * 2],
      lat: realTrainLonLat[i * 2 + 1],
      active: realTrainsBuf[i * REAL_TRAIN_STRIDE + 5] > 0,
    }));

  document.getElementById('zoom-in')?.addEventListener('click', () => {
    if (realMapEl && !realMapEl.classList.contains('hidden') && realMapHandle) {
      realMapHandle.map.zoomIn();
    } else {
      map.zoomBy(1.25);
    }
  });
  document.getElementById('zoom-out')?.addEventListener('click', () => {
    if (realMapEl && !realMapEl.classList.contains('hidden') && realMapHandle) {
      realMapHandle.map.zoomOut();
    } else {
      map.zoomBy(0.8);
    }
  });
  document.getElementById('zoom-reset')?.addEventListener('click', () => {
    if (realMapEl && !realMapEl.classList.contains('hidden') && realMapHandle) {
      fitNetworkBounds(realMapHandle.map);
    } else {
      map.resetView();
    }
  });
  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    savePrefs();
    map.render();
    if (realMapHandle) {
      realMapHandle.applyTheme(next, satOn, reliefOn);
    }
  });

  viewSchBtn?.addEventListener('click', () => {
    realMapEl?.classList.add('hidden');
    canvas.classList.remove('hidden');
    viewSchBtn.classList.add('active');
    viewRealBtn?.classList.remove('active');
    map.resize();
    map.render();
  });

  viewRealBtn?.addEventListener('click', async () => {
    canvas.classList.add('hidden');
    realMapEl?.classList.remove('hidden');
    viewRealBtn.classList.add('active');
    viewSchBtn?.classList.remove('active');
    if (realMapHandle) {
      realMapHandle.map.resize();
      if (lastSharedCount > 0) {
        syncRealTrainsBuffer(lastSharedTrains, lastSharedCount);
      }
      realMapHandle.map.triggerRepaint();
      return;
    }
    if (!realMapLoaded && !realMapLoading && realMapEl) {
      realMapLoading = true;
      const loadingBadge = document.getElementById('map-loading-badge');
      loadingBadge?.classList.remove('hidden');
      try {
        // Carga inicial rápida con LOD ligero (vias-madrid-low.geojson ~42 KB)
        const [netRes, viasLowRes, realMapMod] = await Promise.all([
          fetch('./data/red-madrid.json'),
          fetch('./data/vias-madrid-low.geojson'),
          import('./real-map'),
        ]);
        const viasLowData = (await viasLowRes.json()) as GeoJSON.FeatureCollection;
        const polyByName = new Map<string, PrecomputedPolyline>();
        for (const f of viasLowData.features || []) {
          const shortName = (f.properties as { shortName?: string } | null)?.shortName;
          if (shortName && f.geometry?.type === 'LineString') {
            polyByName.set(shortName, precomputePolyline(f.geometry.coordinates as Array<[number, number]>));
          }
        }
        realPolylinesByLine = schema.lines.map(
          (l) => polyByName.get(l.id) ?? precomputePolyline([])
        );
        const netData = (await netRes.json()) as {
          stations: Array<{ id: string; name: string; lon: number; lat: number; isHub: boolean }>;
          lines: Array<{ id: string; shortName: string; color: string; stationIds: string[] }>;
        };
        const stGeoMap = new Map(netData.stations.map((s) => [s.id, s]));
        const syncLineProfilesToSim = (polylines: PrecomputedPolyline[]) => {
          for (let li = 0; li < schema.lines.length; li++) {
            const line = schema.lines[li];
            const poly = polylines[li];
            if (!poly || poly.totalDistMeters <= 0) continue;
            const netLine = netData.lines.find((nl) => (nl.shortName || nl.id) === line.id);
            const stIds = netLine?.stationIds ?? line.stations;
            const stMeters = new Float32Array(stIds.length);
            for (let si = 0; si < stIds.length; si++) {
              const st = stGeoMap.get(stIds[si]);
              stMeters[si] = st ? projectStationOntoPolylineMeters(poly, st.lon, st.lat) : (si / Math.max(1, stIds.length - 1)) * poly.totalDistMeters;
            }
            const buckets = buildCurveBuckets100m(poly);
            sim.set_line_polyline_profile(line.id, stMeters, poly.totalDistMeters, buckets);
          }
        };
        syncLineProfilesToSim(realPolylinesByLine);
        toggleRealLayerFn = realMapMod.toggleRealLayer;
        const curTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        const trainTooltipEl = document.getElementById('train-tooltip');
        realMapHandle = await realMapMod.mountRealMap({
          container: realMapEl,
          data: netData,
          viasGeoJson: viasLowData,
          theme: curTheme,
          lineAtlas,
          trainProvider: {
            getRealTrainsBuffer: () => realTrainsBuf,
            getTrainCount: () => trainMeta.length,
            getRealCarsBuffer: () => realCarsBuf,
            getCarCount: () => realCarCount,
            getSelectedTrainIdx: () => selectedRealTrainIdx,
            getTrainCars: (idx) => {
              const s = trainMeta[idx]?.series as TrainSeries | undefined;
              return s && SERIES_SPECS[s] ? SERIES_SPECS[s].cars : 4;
            },
          },
          hitTestTrain: hitTestRealTrain,
          onSelectStation: (stationIdOrName) => {
            selectedRealTrainIdx = -1;
            followTrainIdx = -1;
            renderStationPanel({ id: stationIdOrName, name: stationIdOrName, x: 0, y: 0, hub: true, waiting: 0 });
            realMapHandle?.map.triggerRepaint();
          },
          onSelectTrain: (idx) => {
            selectedRealTrainIdx = idx;
            if (idx >= 0 && idx < preallocatedTrains.length) {
              renderTrainPanel(preallocatedTrains[idx], idx);
              realMapHandle?.map.triggerRepaint();
            }
          },
          onHoverTrain: (idx, px, py) => {
            if (!trainTooltipEl) return;
            if (idx < 0 || idx >= preallocatedTrains.length) {
              trainTooltipEl.classList.add('hidden');
              return;
            }
            const tr = preallocatedTrains[idx];
            const sLabel = tr.series === '465' || tr.series === '464' ? `${tr.series} Civia` : tr.series;
            let spd = 0;
            try {
              const td = JSON.parse(sim.train_details_json(tr.id));
              spd = Number(td.speed_kmh ?? 0);
            } catch {}
            trainTooltipEl.textContent = `${tr.lineShort} · ${sLabel} · ${spd} km/h`;
            trainTooltipEl.style.left = `${Math.round(px + 14)}px`;
            trainTooltipEl.style.top = `${Math.max(8, Math.round(py - 28))}px`;
            trainTooltipEl.classList.remove('hidden');
          },
          onHoverStation: (st, px, py) => {
            if (!trainTooltipEl) return;
            if (!st) {
              trainTooltipEl.classList.add('hidden');
              return;
            }
            let linesText = '';
            try {
              const sd = JSON.parse(sim.station_details_json(st.id || st.name));
              linesText = (sd.lines || []).map((l: { id: string }) => l.id).join(', ');
            } catch {}
            trainTooltipEl.textContent = linesText ? `${st.name} (${linesText})` : st.name;
            trainTooltipEl.style.left = `${Math.round(px + 14)}px`;
            trainTooltipEl.style.top = `${Math.max(8, Math.round(py - 28))}px`;
            trainTooltipEl.classList.remove('hidden');
          },
          onUserPan: () => {
            if (followTrainIdx >= 0) {
              followTrainIdx = -1;
            }
          },
        });
        if (lastSharedCount > 0) {
          syncRealTrainsBuffer(lastSharedTrains, lastSharedCount);
        }
        realMapHandle.map.once('load', () => {
          if (satOn) toggleRealLayerFn?.(realMapHandle?.map, 'ign-pnoa-layer', true);
          if (reliefOn) toggleRealLayerFn?.(realMapHandle?.map, 'hillshade-layer', true);
          // Carga diferida de alta resolución con aviso y reintento si supera 10 s
          const loadHighDetail = async () => {
            const tDetail0 = performance.now();
            let timedOut = false;
            const warnTimer = setTimeout(() => {
              timedOut = true;
              if (loadingBadge) {
                loadingBadge.innerHTML = `${lang === 'en' ? 'Detail slow…' : 'Detalle lento…'} <button type="button" id="retry-detail-btn" class="btn-ctrl" style="min-height:24px;padding:0 6px;margin-left:6px">${lang === 'en' ? 'Retry' : 'Reintentar'}</button>`;
                loadingBadge.classList.remove('hidden');
                document.getElementById('retry-detail-btn')?.addEventListener('click', () => {
                  if (loadingBadge) loadingBadge.textContent = lang === 'en' ? 'Loading detail…' : 'Cargando detalle…';
                  void loadHighDetail();
                });
              }
            }, 10000);
            try {
              const [resTracks, resRender] = await Promise.all([
                fetch('./data/vias-madrid.geojson'),
                fetch('./data/vias-madrid-render.geojson'),
              ]);
              if (!resTracks.ok || !resRender.ok) throw new Error('HTTP error');
              const highData = (await resTracks.json()) as GeoJSON.FeatureCollection;
              const renderData = (await resRender.json()) as GeoJSON.FeatureCollection;
              const tunnelSegsByLine = new Map<string, TunnelSegment[]>();
              const nonOsmSegsByLine = new Map<string, NonOsmSegment[]>();
              for (const rf of renderData.features || []) {
                const rp = rf.properties as { shortName?: string; tunnel?: boolean; source?: string } | null;
                if (!rp?.shortName || rf.geometry?.type !== 'LineString') continue;
                const rCoords = rf.geometry.coordinates as Array<[number, number]>;
                if (rp.tunnel) {
                  const arr = tunnelSegsByLine.get(rp.shortName) ?? [];
                  for (let k = 1; k < rCoords.length; k++) {
                    arr.push({ ax: rCoords[k - 1][0], ay: rCoords[k - 1][1], bx: rCoords[k][0], by: rCoords[k][1] });
                  }
                  tunnelSegsByLine.set(rp.shortName, arr);
                } else if (rp.source === 'gtfs_shape' || rp.source === 'estimated') {
                  const arr = nonOsmSegsByLine.get(rp.shortName) ?? [];
                  for (let k = 1; k < rCoords.length; k++) {
                    arr.push({
                      ax: rCoords[k - 1][0],
                      ay: rCoords[k - 1][1],
                      bx: rCoords[k][0],
                      by: rCoords[k][1],
                      src: rp.source,
                    });
                  }
                  nonOsmSegsByLine.set(rp.shortName, arr);
                }
              }
              const hiMap = new Map<string, PrecomputedPolyline>();
              for (const f of highData.features || []) {
                const sn = (f.properties as { shortName?: string } | null)?.shortName;
                if (sn && f.geometry?.type === 'LineString') {
                  const coords = f.geometry.coordinates as Array<[number, number]>;
                  const { segTunnels, segSources } = buildSegTunnelsAndSources(
                    coords,
                    tunnelSegsByLine.get(sn),
                    nonOsmSegsByLine.get(sn),
                    35
                  );
                  hiMap.set(sn, precomputePolyline(coords, segTunnels, segSources));
                }
              }
              realPolylinesByLine = schema.lines.map((l) => hiMap.get(l.id) ?? precomputePolyline([]));
              syncLineProfilesToSim(realPolylinesByLine);
              const src = realMapHandle?.map.getSource('cercanias-lines') as { setData?: (d: unknown) => void } | undefined;
              src?.setData?.(renderData);
              const { extractTunnelPortals } = await import('./real-map');
              const rm = realMapHandle?.map;
              if (rm) {
                if (rm.getLayer('cercanias-tunnel-portals-layer')) rm.removeLayer('cercanias-tunnel-portals-layer');
                if (rm.getSource('cercanias-tunnel-portals')) rm.removeSource('cercanias-tunnel-portals');
                rm.addSource('cercanias-tunnel-portals', { type: 'geojson', data: extractTunnelPortals(renderData) });
                rm.addLayer({
                  id: 'cercanias-tunnel-portals-layer',
                  type: 'symbol',
                  source: 'cercanias-tunnel-portals',
                  minzoom: 12.5,
                  layout: {
                    'icon-image': 'tunnel-portal',
                    'icon-size': ['interpolate', ['linear'], ['zoom'], 12.5, 0.65, 16, 0.95],
                    'icon-allow-overlap': true,
                  },
                });
              }
              clearTimeout(warnTimer);
              (window as unknown as { __detailLoadMs?: number }).__detailLoadMs = Math.round(performance.now() - tDetail0);
              if (!timedOut) loadingBadge?.classList.add('hidden');
              else loadingBadge?.classList.add('hidden');
            } catch {
              clearTimeout(warnTimer);
              if (loadingBadge) {
                loadingBadge.innerHTML = `${lang === 'en' ? 'Detail failed' : 'Error al cargar detalle'} <button type="button" id="retry-detail-btn" class="btn-ctrl" style="min-height:24px;padding:0 6px;margin-left:6px">${lang === 'en' ? 'Retry' : 'Reintentar'}</button>`;
                loadingBadge.classList.remove('hidden');
                document.getElementById('retry-detail-btn')?.addEventListener('click', () => void loadHighDetail());
              }
            }
          };
          if (typeof requestIdleCallback === 'function') {
            requestIdleCallback(() => void loadHighDetail());
          } else {
            setTimeout(() => void loadHighDetail(), 120);
          }
        });
        realMapLoaded = true;
      } finally {
        realMapLoading = false;
      }
    }
  });

  document.getElementById('toggle-sat')?.addEventListener('click', (e) => {
    satOn = !satOn;
    (e.currentTarget as HTMLButtonElement).classList.toggle('active', satOn);
    if (satOn && realMapEl?.classList.contains('hidden')) {
      viewRealBtn?.click();
    }
    if (realMapHandle && toggleRealLayerFn) {
      toggleRealLayerFn(realMapHandle.map, 'ign-pnoa-layer', satOn);
    }
  });

  document.getElementById('toggle-relief')?.addEventListener('click', (e) => {
    reliefOn = !reliefOn;
    (e.currentTarget as HTMLButtonElement).classList.toggle('active', reliefOn);
    if (reliefOn && realMapEl?.classList.contains('hidden')) {
      viewRealBtn?.click();
    }
    if (realMapHandle && toggleRealLayerFn) {
      toggleRealLayerFn(realMapHandle.map, 'hillshade-layer', reliefOn);
    }
  });

  const soundEngine = new SoundEngine();
  const weatherRenderer = new WeatherRenderer();
  const weatherCanvas = document.getElementById('weather-overlay') as HTMLCanvasElement | null;

  document.getElementById('toggle-weather')?.addEventListener('click', (e) => {
    weatherOn = !weatherOn;
    (e.currentTarget as HTMLButtonElement).classList.toggle('active', weatherOn);
    document.documentElement.setAttribute('data-weather', weatherOn ? 'rain' : 'clear');
    weatherRenderer.setWeather(weatherOn ? 'rain' : 'clear');
    if (weatherCanvas) {
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      weatherRenderer.render(weatherCanvas, reduced);
    }
    map.render();
  });

  // Audio opcional (Web Audio API, silenciado por defecto)
  let soundOn = false;
  document.getElementById('sound-toggle')?.addEventListener('click', (e) => {
    soundOn = !soundOn;
    soundEngine.setEnabled(soundOn);
    if (soundOn) soundEngine.play('click');
    (e.currentTarget as HTMLButtonElement).textContent = soundOn ? 'Audio: On' : 'Audio: Off';
  });

  // Registrar Service Worker para funcionamiento sin conexión
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  let activeIncident: IncidentDef | null = null;
  let nextIncidentMinute = 334;
  let incidentCursor = 0;

  const incidentsListEl = document.getElementById('incidents-list');
  const kpiPunctEl = document.getElementById('kpi-punctuality');
  const kpiSatEl = document.getElementById('kpi-satisfaction');
  const kpiCostEl = document.getElementById('kpi-cost');
  const kpiPassEl = document.getElementById('kpi-passengers');
  const summaryModal = document.getElementById('summary-modal') as HTMLDialogElement | null;
  const summaryBody = document.getElementById('summary-body');

  const renderIncident = () => {
    if (!incidentsListEl) return;
    if (!activeIncident) {
      incidentsListEl.textContent = lang === 'es' ? 'Sin incidencias activas.' : 'No active incidents.';
      return;
    }
    const inc = activeIncident;
    incidentsListEl.innerHTML = `
      <div class="incident-card">
        <h3>${inc.title[lang]} (${inc.severity})</h3>
        <p class="muted">${inc.description[lang]}</p>
        <div class="incident-actions">
          ${inc.options
            .map(
              (opt, idx) =>
                `<button type="button" class="btn-ctrl" data-inc-opt="${idx}">${opt.label[lang]} (${opt.costEur} €)</button>`
            )
            .join('')}
        </div>
      </div>
    `;
    incidentsListEl.querySelectorAll<HTMLButtonElement>('[data-inc-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const opt = inc.options[Number(btn.dataset.incOpt)];
        if (opt) {
          sim.apply_decision(BigInt(opt.costEur), opt.delayDeltaMin, opt.satisfactionDelta);
          const snapKpi = JSON.parse(sim.snapshot_json());
          if (kpiPunctEl) kpiPunctEl.textContent = `${Number(snapKpi.punctuality_pct).toFixed(0)}%`;
          if (kpiSatEl) kpiSatEl.textContent = `${Number(snapKpi.satisfaction_pct).toFixed(0)}%`;
          if (kpiCostEl) kpiCostEl.textContent = `${snapKpi.cost_eur} €`;
          activeIncident = null;
          renderIncident();
        }
      });
    });
  };

  document.getElementById('lang-toggle')?.addEventListener('click', () => {
    lang = lang === 'es' ? 'en' : 'es';
    savePrefs();
    applyI18n();
    renderIncident();
  });

  let activeScenarioId: string | null = null;
  const achModal = document.getElementById('achievements-modal') as HTMLDialogElement | null;
  const achBody = document.getElementById('achievements-body');
  document.getElementById('achievements-btn')?.addEventListener('click', async () => {
    if (!achModal || !achBody) return;
    const { generate50Achievements } = await import('./game/achievements');
    const list = generate50Achievements();
    const snap = JSON.parse(sim.snapshot_json());
    const stats = {
      boarded: Number(snap.total_boarded || 0),
      incidents: Number(snap.incidents_resolved || 0),
      year: Number(career.year || 1),
    };
    achBody.innerHTML = list
      .map((a) => {
        const unlocked = stats[a.metric] >= a.threshold;
        const badge = unlocked
          ? lang === 'en' ? 'Unlocked ✓' : 'Desbloqueado ✓'
          : lang === 'en' ? 'Locked' : 'Bloqueado';
        return `<div class="kv-row"><div><strong>${a.title[lang]}</strong><div class="muted" style="font-size:11px">${a.description[lang]}</div></div><strong>${badge}</strong></div>`;
      })
      .join('');
    if (typeof achModal.showModal === 'function') achModal.showModal();
  });
  document.getElementById('close-achievements-btn')?.addEventListener('click', () => achModal?.close());

  const scenariosModal = document.getElementById('scenarios-modal') as HTMLDialogElement | null;
  const scenariosBody = document.getElementById('scenarios-body');
  document.getElementById('scenarios-btn')?.addEventListener('click', async () => {
    if (!scenariosModal || !scenariosBody) return;
    const res = await fetch('./data/escenarios.json');
    const scData = await res.json();
    scenariosBody.innerHTML = scData.scenarios
      .map(
        (sc: { id: string; title: { es: string; en: string }; description: { es: string; en: string }; choices: Array<{ id: string; label: { es: string; en: string } }> }) => `
        <div class="incident-card">
          <h3>${sc.title[lang]}</h3>
          <p class="muted">${sc.description[lang]}</p>
          <div class="incident-actions">
            ${sc.choices.map((c) => `<button type="button" class="btn-ctrl" data-sc-choice="${sc.id}:${c.id}">${c.label[lang]}</button>`).join('')}
          </div>
        </div>`
      )
      .join('');
    scenariosBody.querySelectorAll<HTMLButtonElement>('[data-sc-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.scChoice || '';
        const bannerEl = document.getElementById('scenario-banner');
        if (val.startsWith('temporal_invierno')) {
          weatherOn = true;
          document.getElementById('toggle-weather')?.classList.add('active');
          document.documentElement.setAttribute('data-weather', 'rain');
          weatherRenderer.setWeather('rain');
          if (weatherCanvas) {
            weatherRenderer.render(weatherCanvas, reducedMotionQuery?.matches ?? false);
          }
          if (bannerEl) {
            bannerEl.textContent = lang === 'en' ? 'Scenario: Winter Storm' : 'Escenario: Temporal de Invierno';
            bannerEl.classList.remove('hidden');
          }
        } else if (val.startsWith('colapso_atocha')) {
          activeScenarioId = 'colapso_atocha';
          sim.trigger_atocha_collapse();
          const snapKpi = JSON.parse(sim.snapshot_json());
          if (kpiPunctEl) kpiPunctEl.textContent = `${Number(snapKpi.punctuality_pct).toFixed(0)}%`;
          if (kpiSatEl) kpiSatEl.textContent = `${Number(snapKpi.satisfaction_pct).toFixed(0)}%`;
          if (kpiCostEl) kpiCostEl.textContent = `${snapKpi.cost_eur} €`;
          activeIncident = incData.incidents.find((i) => i.severity === 'alta') || incData.incidents[0] || null;
          renderIncident();
          switchTab('incidents');
          if (bannerEl) {
            bannerEl.textContent =
              lang === 'en'
                ? 'Goal: Atocha Hub Collapse — keep punctuality ≥ 80%'
                : 'Objetivo: Colapso en Atocha — mantén puntualidad ≥ 80%';
            bannerEl.classList.remove('hidden');
          }
        }
        scenariosModal.close();
      });
    });
    if (typeof scenariosModal.showModal === 'function') scenariosModal.showModal();
  });
  document.getElementById('close-scenarios-btn')?.addEventListener('click', () => scenariosModal?.close());

  document.getElementById('finish-day-btn')?.addEventListener('click', () => {
    if (!summaryModal || !summaryBody) return;
    const snap = JSON.parse(sim.snapshot_json());
    const punct = Number(snap.punctuality_pct);
    const scenarioResult =
      activeScenarioId === 'colapso_atocha'
        ? punct >= 80
          ? `<div class="kv-row"><span>${lang === 'en' ? 'Scenario result' : 'Resultado escenario'}</span><strong>${lang === 'en' ? 'Success (punctuality ≥ 80%)' : 'Superado (puntualidad ≥ 80%)'}</strong></div>`
          : `<div class="kv-row"><span>${lang === 'en' ? 'Scenario result' : 'Resultado escenario'}</span><strong>${lang === 'en' ? 'Failed (< 80%)' : 'No superado (< 80%)'}</strong></div>`
        : '';
    summaryBody.innerHTML = `
      <div class="kv-list">
        <div class="kv-row"><span>${lang === 'en' ? 'Passengers carried' : 'Viajeros transportados'}</span><strong>${snap.total_boarded}</strong></div>
        <div class="kv-row"><span>${lang === 'en' ? 'Punctuality' : 'Puntualidad'}</span><strong>${punct.toFixed(1)}%</strong></div>
        <div class="kv-row"><span>${lang === 'en' ? 'Satisfaction' : 'Satisfacción'}</span><strong>${Number(snap.satisfaction_pct).toFixed(1)}%</strong></div>
        <div class="kv-row"><span>${lang === 'en' ? 'Operating cost' : 'Coste operativo'}</span><strong>${snap.cost_eur} €</strong></div>
        ${scenarioResult}
      </div>
    `;
    if (typeof summaryModal.showModal === 'function') summaryModal.showModal();
  });
  document.getElementById('close-summary-btn')?.addEventListener('click', () => summaryModal?.close());

  // Carrera
  const CAREER_KEY = 'cercanias_sim_career_v1';
  const careerBody = document.getElementById('career-body');
  let career = (() => {
    try {
      const raw = localStorage.getItem(CAREER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.year === 'number' && parsed.year >= 1 && parsed.year <= 50) {
          return parsed;
        }
      }
    } catch {}
    return { version: 2, year: 1, budgetM: 12.0, fleet: 85, staff: 1200, worksLevel: 1, lastEval: 'Inicio de mandato' };
  })();

  const saveCareer = () => {
    try {
      localStorage.setItem(CAREER_KEY, JSON.stringify(career));
    } catch {}
  };

  const renderCareer = () => {
    if (!careerBody) return;
    careerBody.innerHTML = `
      <div class="kv-list">
        <div class="kv-row"><span>Año de gestión</span><strong>Año ${career.year}</strong></div>
        <div class="kv-row"><span>Presupuesto</span><strong>${career.budgetM.toFixed(1)} M€</strong></div>
        <div class="kv-row"><span>Flota (unidades)</span><strong>${career.fleet}</strong></div>
        <div class="kv-row"><span>Plantilla</span><strong>${career.staff}</strong></div>
        <div class="kv-row"><span>Infraestructura</span><strong>Nivel ${career.worksLevel}</strong></div>
        <div class="kv-row"><span>Evaluación</span><strong>${career.lastEval}</strong></div>
      </div>
    `;
  };
  renderCareer();

  document.getElementById('career-buy-train')?.addEventListener('click', () => {
    if (career.budgetM >= 4.5) {
      career.budgetM -= 4.5;
      career.fleet += 1;
      saveCareer();
      renderCareer();
    }
  });
  document.getElementById('career-retire-old')?.addEventListener('click', () => {
    if (career.budgetM >= 3.5) {
      career.budgetM -= 3.5;
      let replaced = 0;
      for (let i = 0; i < trainMeta.length; i++) {
        if (trainMeta[i].series === '446' || trainMeta[i].series === '450') {
          const nextSer = replaced % 2 === 0 ? '465' : '453';
          trainMeta[i].series = nextSer;
          trainMeta[i].capacity = SERIES_SPECS[nextSer].capacity;
          preallocatedTrains[i].series = nextSer;
          preallocatedTrains[i].capacity = SERIES_SPECS[nextSer].capacity;
          replaced++;
        }
      }
      career.worksLevel += 1;
      career.lastEval = lang === 'en'
        ? `Fleet renewed (${replaced} units → 465/453)`
        : `Flota renovada (${replaced} uds → 465/453)`;
      saveCareer();
      renderCareer();
    }
  });
  document.getElementById('career-works')?.addEventListener('click', () => {
    if (career.budgetM >= 3.0) {
      career.budgetM -= 3.0;
      career.worksLevel += 1;
      saveCareer();
      renderCareer();
    }
  });
  document.getElementById('career-next-year')?.addEventListener('click', () => {
    career.year += 1;
    const ticketRevM = 4.2 + Math.min(3.5, Number(sim.total_boarded()) * 0.00015) + (career.worksLevel - 1) * 0.9;
    const maintCostM = career.fleet * 0.05;
    career.budgetM += ticketRevM - maintCostM;
    career.lastEval = career.budgetM >= 0 ? `Superávit (+${(ticketRevM - maintCostM).toFixed(1)} M€)` : 'Alerta presupuestaria';
    saveCareer();
    renderCareer();
  });
  const resetConfirmBox = document.getElementById('career-reset-confirm');
  const performFullReset = () => {
    resetConfirmBox?.classList.add('hidden');
    try {
      localStorage.removeItem(CAREER_KEY);
      localStorage.removeItem(PREFS_KEY);
    } catch {}
    sim.reset_clock(330);
    setSimSpeed(0);
    followTrainIdx = -1;
    selectedRealTrainIdx = -1;
    selectedTrainObj = null;
    lastMins = -1;
    lastBand = '';
    lastActiveCount = -1;
    lastBoarded = -1;
    clockEl.textContent = '05:30';
    bandEl.textContent = getTimeBandLabel(330, lang);
    if (timelineFill) timelineFill.style.transform = 'scaleX(0)';
    if (kpiPunctEl) kpiPunctEl.textContent = '98%';
    if (kpiSatEl) kpiSatEl.textContent = '90%';
    if (kpiCostEl) kpiCostEl.textContent = '0 €';
    if (kpiPassEl) kpiPassEl.textContent = '0';
    activeIncident = null;
    activeScenarioId = null;
    document.getElementById('scenario-banner')?.classList.add('hidden');
    renderIncident();
    career = { version: 2, year: 1, budgetM: 12.0, fleet: 85, staff: 1200, worksLevel: 1, lastEval: 'Inicio de mandato' };
    saveCareer();
    renderCareer();
    hudEl.textContent = lang === 'en'
      ? `${schema.stations.length} stations · 0 active trains`
      : `${schema.stations.length} estaciones · 0 trenes activos`;
    const sharedTrains = sharedTrainsView.get(wasmMemory, sim.trains_buffer_ptr(), sim.trains_buffer_len());
    const cnt = Math.min(preallocatedTrains.length, Math.floor(sharedTrains.length / 10));
    syncRealTrainsBuffer(sharedTrains, cnt);
    map.updateTrains(preallocatedTrains.map((t) => ({ ...t, active: false })));
    realMapHandle?.map.triggerRepaint();
  };
  document.getElementById('career-reset-btn')?.addEventListener('click', () => {
    const skip = (window as unknown as { __skipConfirm?: boolean }).__skipConfirm;
    if (skip) {
      performFullReset();
      return;
    }
    resetConfirmBox?.classList.remove('hidden');
  });
  document.getElementById('career-reset-yes')?.addEventListener('click', performFullReset);
  document.getElementById('career-reset-no')?.addEventListener('click', () => {
    resetConfirmBox?.classList.add('hidden');
  });

  const isDebug = new URLSearchParams(window.location.search).get('debug') === '1';
  const debugOverlay = document.getElementById('debug-overlay');
  if (isDebug && debugOverlay) debugOverlay.classList.remove('hidden');
  const debugFpsSamples: number[] = [];
  let lastDebugPrint = 0;

  const speedLimitBadge = document.getElementById('speed-limit-badge');
  let lastSpeedCapText = '';

  let lastDomUpdate = 0;
  let lastSpeedPanelUpdate = 0;
  let lastRealRepaint = 0;
  let lastMins = -1;
  let lastBand = '';
  let lastPhase = '';
  let lastBoarded = -1;
  let rafStarted = false;
  const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');

  const loop = (now: number) => {
    // Tope de dt para evitar saltos tras volver de pestaña en segundo plano
    const rawDtMs = now - lastTime;
    const dt = Math.min(0.05, rawDtMs / 1000);
    lastTime = now;

    if (isDebug && debugOverlay && rawDtMs > 0 && rawDtMs < 500) {
      debugFpsSamples.push(1000 / rawDtMs);
      if (debugFpsSamples.length > 60) debugFpsSamples.shift();
      if (now - lastDebugPrint >= 500 && debugFpsSamples.length > 0) {
        lastDebugPrint = now;
        const avg = debugFpsSamples.reduce((a, b) => a + b, 0) / debugFpsSamples.length;
        const sorted = [...debugFpsSamples].sort((a, b) => a - b);
        const p5 = sorted[Math.floor(sorted.length * 0.05)] ?? avg;
        const drawn = realMapHandle && !realMapEl?.classList.contains('hidden')
          ? realMapHandle.trainLayer.getRenderedCount()
          : preallocatedTrains.filter((t) => t.active).length;
        const netReqs = performance.getEntriesByType('resource').length;
        const dbgIdx = followTrainIdx >= 0 ? followTrainIdx : selectedRealTrainIdx;
        let extraDbg = '';
        if (dbgIdx >= 0 && dbgIdx < preallocatedTrains.length && realMapHandle) {
          const z = realMapHandle.map.getZoom();
          const pxM = getPxPerMeter(z);
          const lon = realTrainLonLat[dbgIdx * 2];
          const lat = realTrainLonLat[dbgIdx * 2 + 1];
          const segT = realTrainSegSource[dbgIdx] || 'osm';
          const lIdx = trainMeta[dbgIdx]?.lineIdx ?? 0;
          const poly = realPolylinesByLine[lIdx];
          const curveCap = poly ? Math.round(sampleCurveSpeedLimitKmh(poly, realTrainHeadDistM[dbgIdx])) : 140;
          extraDbg = ` · ${preallocatedTrains[dbgIdx].id} (${lon.toFixed(5)},${lat.toFixed(5)}) [${segT}] ${pxM.toFixed(2)} px/m · Vcurva ${curveCap} km/h`;
        }
        debugOverlay.textContent = `FPS ${avg.toFixed(1)} (p5 ${p5.toFixed(1)}) · Trenes ${drawn} · Red ${netReqs} req${extraDbg}`;
      }
    }

    if (speed > 0 && !document.hidden) {
      const realVisible = Boolean(realMapHandle && realMapEl && !realMapEl.classList.contains('hidden'));
      const curZoom = realVisible && realMapHandle ? realMapHandle.map.getZoom() : 10.2;
      const { effectiveSpeed, capped } = clampSpeedForViewport(speed, curZoom, realVisible);
      const capText = capped
        ? (lang === 'en' ? `Zoom cap: ${effectiveSpeed.toFixed(2)}x (≤150 px/s)` : `Límite zoom: ${effectiveSpeed.toFixed(2)}x (≤150 px/s)`)
        : '';
      if (speedLimitBadge && capText !== lastSpeedCapText) {
        lastSpeedCapText = capText;
        speedLimitBadge.textContent = capText;
        speedLimitBadge.classList.toggle('hidden', !capped);
      }
      // Escala realista (1x = 3 s sim/s real) con interpolación continua por fotograma
      sim.step_f32(dt * BASE_SIM_SEC_PER_REAL_SEC * effectiveSpeed);

      const sharedTrains = sharedTrainsView.get(
        wasmMemory,
        sim.trains_buffer_ptr(),
        sim.trains_buffer_len()
      );
      lastSharedTrains = sharedTrains;
      const count = Math.min(preallocatedTrains.length, Math.floor(sharedTrains.length / 10));
      lastSharedCount = count;

      const mins = sim.sim_time_minutes();

      if (weatherCanvas && weatherOn) {
        weatherRenderer.render(weatherCanvas, reducedMotionQuery?.matches ?? false);
      }

      let activeCount = 0;
      for (let i = 0; i < count; i++) {
        const o = i * 10;
        const status = sharedTrains[o + 4];
        const active = status > 0;
        if (active) activeCount++;
        const lIdx = Math.max(0, Math.min(schema.lines.length - 1, Math.round(sharedTrains[o + 6])));
        const line = schema.lines[lIdx];
        const t = preallocatedTrains[i];
        t.lineShort = line.id;
        t.color = line.color;
        t.y = sharedTrains[o];
        t.x = sharedTrains[o + 1];
        t.angle = sharedTrains[o + 2];
        t.passengers = Math.round(sharedTrains[o + 5] * t.capacity);
        t.series = String(Math.round(sharedTrains[o + 7]));
        t.active = active;
      }

      // Actualizar DOM (reloj, KPIs, insignias) a <= 5 Hz (200 ms) y solo si cambió el valor
      if (now - lastDomUpdate >= 200) {
        lastDomUpdate = now;
        if (mins !== lastMins) {
          lastMins = mins;
          clockEl.textContent = formatMinutes(mins);
          const band = getTimeBandLabel(mins, lang);
          if (band !== lastBand) {
            lastBand = band;
            bandEl.textContent = band;
          }
          const phase = getDayPhase(mins);
          if (phase !== lastPhase) {
            lastPhase = phase;
            document.documentElement.setAttribute('data-dayphase', phase);
            const palette = getDayNightPalette(phase);
            if (realMapEl) realMapEl.style.opacity = String(palette.ambientOpacity);
          }
          if (timelineFill) {
            const frac = Math.max(0, Math.min(1, (mins - 330) / (1440 - 330)));
            timelineFill.style.transform = `scaleX(${frac.toFixed(4)})`;
          }
        }
        if (activeCount !== lastActiveCount) {
          lastActiveCount = activeCount;
          hudEl.textContent = lang === 'en'
            ? `${schema.stations.length} stations · ${activeCount} active trains`
            : `${schema.stations.length} estaciones · ${activeCount} trenes activos`;
        }
        const boarded = Number(sim.total_boarded());
        if (kpiPassEl && boarded !== lastBoarded) {
          lastBoarded = boarded;
          kpiPassEl.textContent = `${boarded}`;
        }
        const livePunct = Math.round(sim.punctuality_pct());
        const liveSat = Math.round(sim.satisfaction_pct());
        if (kpiPunctEl) kpiPunctEl.textContent = `${livePunct}%`;
        if (kpiSatEl) kpiSatEl.textContent = `${liveSat}%`;
        if (selectedTrainObj && document.getElementById('tab-inspector')?.classList.contains('active')) {
          try {
            const td = JSON.parse(sim.train_details_json(selectedTrainObj.id)) as {
              speed_kmh?: number;
              dwell_remaining_sec?: number;
              passengers?: number;
              capacity?: number;
              delay_sec?: number;
              next_station?: string;
              destination?: string;
            };
            const dstEl = document.getElementById('train-dest-val');
            const nxtEl = document.getElementById('train-next-val');
            const occEl = document.getElementById('train-occ-val');
            const dlyEl = document.getElementById('train-delay-val');
            const barEl = document.getElementById('train-occ-bar');
            const pass = td.passengers ?? 0;
            const cap = Math.max(1, td.capacity ?? 900);
            const pct = Math.min(100, Math.round((pass / cap) * 100));
            const dSec = td.delay_sec ?? 0;
            if (dstEl && td.destination) dstEl.textContent = td.destination;
            if (nxtEl && td.next_station) nxtEl.textContent = td.next_station;
            if (occEl) occEl.textContent = `${pass} / ${cap} (${pct}%)`;
            if (dlyEl) dlyEl.textContent = dSec >= 60 ? `+${Math.round(dSec / 60)} min` : dSec > 0 ? `+${dSec} s` : 'En hora';
            if (barEl) {
              barEl.style.width = `${pct}%`;
              barEl.style.background = pct > 85 ? '#ef4444' : pct > 60 ? '#f59e0b' : '#22c55e';
            }
          } catch {}
        }
        if (!activeIncident && mins >= nextIncidentMinute && incData.incidents.length > 0) {
          activeIncident = incData.incidents[incidentCursor % incData.incidents.length];
          incidentCursor++;
          nextIncidentMinute = mins + 45;
          renderIncident();
        }
      }

      // Actualización >= 10 Hz (cada ~100 ms) de la velocidad ACTUAL del tren seleccionado desde el buffer WASM
      if (selectedTrainObj && selectedRealTrainIdx >= 0 && lastSharedTrains && now - lastSpeedPanelUpdate >= 100) {
        lastSpeedPanelUpdate = now;
        const spdEl = document.getElementById('train-speed-val');
        if (spdEl) {
          const o = selectedRealTrainIdx * 10;
          const st = lastSharedTrains[o + 4];
          const spd = lastSharedTrains[o + 3];
          spdEl.textContent = st === 1 ? `0 km/h (en andén)` : `${spd.toFixed(1)} km/h`;
        }
      }

      if (!canvas.classList.contains('hidden')) {
        map.updateTrains(preallocatedTrains);
      }
      if (realMapHandle && realMapEl && !realMapEl.classList.contains('hidden')) {
        if (activeCount > 0 && now - lastRealRepaint >= 32) {
          lastRealRepaint = now;
          syncRealTrainsBuffer(sharedTrains, count);
          if (followTrainIdx >= 0 && realTrainsBuf[followTrainIdx * REAL_TRAIN_STRIDE + 5] > 0) {
            realMapHandle.map.jumpTo({
              center: [realTrainLonLat[followTrainIdx * 2], realTrainLonLat[followTrainIdx * 2 + 1]],
            });
          }
          realMapHandle.map.triggerRepaint();
        }
      }
    }

    requestAnimationFrame(loop);
  };

  if (!rafStarted) {
    rafStarted = true;
    requestAnimationFrame(loop);
  }
}

if (typeof document !== 'undefined') {
  bootstrap().catch((err) => {
    const hudEl = document.getElementById('map-hud');
    if (hudEl) hudEl.textContent = `Error: ${err.message}`;
  });
}
