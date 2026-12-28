import './style.css';
import initWasm, { Simulation } from './wasm/sim_core.js';
import { NetworkMap, type LineView, type StationView, type TrainView } from './map';

interface NetworkData {
  stats: { lines: number; stations: number; trips: number };
  lines: Array<{
    id: string;
    shortName: string;
    color: string;
    stationIds: string[];
    sampleDepartures: Array<{ tripId: string; departureTime: string }>;
  }>;
  stations: Array<{
    id: string;
    name: string;
    lat: number;
    lon: number;
    isHub: boolean;
    tunnelGroup: string | null;
  }>;
}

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

const SERIES_LIST = ['446', '447', '450', '465'];
const SERIES_IMAGE: Record<string, string> = {
  '446': './img/renfe/serie-446.jpg',
  '447': './img/renfe/serie-447.jpg',
  '450': './img/renfe/serie-450.jpg',
  '451': './img/renfe/serie-451.svg',
  '464': './img/renfe/serie-464.svg',
  '465': './img/renfe/serie-465.svg',
  '470': './img/renfe/serie-470.svg',
};

export function formatMinutes(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60) % 24;
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function getTimeBandLabel(minutes: number): string {
  if (minutes < 420) return 'Madrugada';
  if (minutes < 570) return 'Punta mañana';
  if (minutes < 1050) return 'Valle';
  if (minutes < 1230) return 'Punta tarde';
  return 'Noche';
}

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

function parseDepartureMinutes(hhmmss: string): number {
  const [h, m] = hhmmss.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 330;
  return h * 60 + m;
}

async function bootstrap() {
  const canvas = document.getElementById('network-map') as HTMLCanvasElement | null;
  const clockEl = document.getElementById('sim-clock');
  const bandEl = document.getElementById('time-band');
  const hudEl = document.getElementById('map-hud');
  const inspectorEl = document.getElementById('inspector-content');
  if (!canvas || !clockEl || !bandEl || !hudEl || !inspectorEl) return;

  await initWasm();
  const [netRes, incRes] = await Promise.all([
    fetch('./data/red-madrid.json'),
    fetch('./data/incidencias.json'),
  ]);
  const data: NetworkData = await netRes.json();
  const incData: { incidents: IncidentDef[] } = await incRes.json();

  const sim = new Simulation(2026n, 330);
  for (const s of data.stations) {
    sim.add_station_json(
      JSON.stringify({
        id: s.id,
        name: s.name,
        lat: s.lat,
        lon: s.lon,
        is_hub: s.isHub,
        tunnel_group: s.tunnelGroup,
        platform_capacity: 1500,
        waiting_passengers: 0,
        base_demand_per_min: s.isHub ? 12.0 : 3.0,
      })
    );
  }

  let trainIdx = 0;
  for (const line of data.lines) {
    if (line.stationIds.length < 2) continue;
    for (const dep of line.sampleDepartures.slice(0, 3)) {
      const series = SERIES_LIST[trainIdx % SERIES_LIST.length];
      trainIdx++;
      sim.add_train_json(
        JSON.stringify({
          id: `${line.shortName}-${trainIdx}`,
          line_id: line.id,
          line_short: line.shortName,
          series,
          capacity: series === '450' ? 1200 : 900,
          passengers: 0,
          speed_kmh: 80,
          departure_minute: parseDepartureMinutes(dep.departureTime),
          active: false,
          route_station_ids: line.stationIds,
          current_station_idx: 0,
          progress_to_next: 0,
          dwell_remaining_sec: 0,
          delay_sec: 0,
          lat: 40.41,
          lon: -3.7,
        })
      );
    }
  }

  let selectedStationId: string | null = null;
  let selectedTrainId: string | null = null;

  const renderStationPanel = (s: StationView, trains: TrainView[]) => {
    const activeTrains = trains.filter((t) => t.active).slice(0, 3);
    inspectorEl.innerHTML = `
      <h3>Estación: ${s.name}</h3>
      <div class="kv-list">
        <div class="kv-row"><span>Pasajeros en andén</span><strong>${s.waiting_passengers}</strong></div>
        <div class="kv-row"><span>Capacidad andén</span><strong>${s.platform_capacity}</strong></div>
        <div class="kv-row"><span>Intercambiador</span><strong>${s.is_hub ? 'Sí' : 'No'}</strong></div>
      </div>
      <h4>Trenes en circulación</h4>
      <ul class="muted">${activeTrains.map((t) => `<li>${t.line_short} · Serie ${t.series} (${t.passengers}/${t.capacity})</li>`).join('') || '<li>Sin trenes activos aún</li>'}</ul>
    `;
  };

  const renderTrainPanel = (t: TrainView) => {
    const imgSrc = SERIES_IMAGE[t.series] || './img/renfe/serie-446.jpg';
    inspectorEl.innerHTML = `
      <h3>Tren ${t.id} (${t.line_short})</h3>
      <img class="train-photo" src="${imgSrc}" alt="Tren serie ${t.series}" width="320" height="180" loading="lazy" />
      <div class="kv-list">
        <div class="kv-row"><span>Serie</span><strong>${t.series}</strong></div>
        <div class="kv-row"><span>Ocupación</span><strong>${t.passengers} / ${t.capacity}</strong></div>
        <div class="kv-row"><span>Retraso</span><strong>${t.delay_sec} s</strong></div>
      </div>
    `;
  };

  const map = new NetworkMap(
    canvas,
    (s) => {
      selectedStationId = s.id;
      selectedTrainId = null;
      const snap = JSON.parse(sim.snapshot_json());
      renderStationPanel(s, snap.trains);
    },
    (t) => {
      selectedTrainId = t.id;
      selectedStationId = null;
      renderTrainPanel(t);
    }
  );

  const linesView: LineView[] = data.lines.map((l) => ({
    id: l.id,
    shortName: l.shortName,
    color: l.color,
    stationIds: l.stationIds,
  }));

  const initialSnap = JSON.parse(sim.snapshot_json());
  map.setStaticNetwork(initialSnap.stations, linesView);

  let speed = 1;
  document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      speed = Number(btn.dataset.speed || 0);
      document.querySelectorAll('[data-speed]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  document.getElementById('zoom-in')?.addEventListener('click', () => map.zoomBy(1.25));
  document.getElementById('zoom-out')?.addEventListener('click', () => map.zoomBy(0.8));
  document.getElementById('zoom-reset')?.addEventListener('click', () => map.resetView());
  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
    map.render();
  });

  let lang: 'es' | 'en' = 'es';
  let activeIncident: IncidentDef | null = null;
  let nextIncidentMinute = 345;
  let incidentCursor = 0;

  const incidentsListEl = document.getElementById('incidents-list');
  const kpiPunctEl = document.getElementById('kpi-punctuality');
  const kpiSatEl = document.getElementById('kpi-satisfaction');
  const kpiCostEl = document.getElementById('kpi-cost');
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
          activeIncident = null;
          renderIncident();
        }
      });
    });
  };

  const openSummary = () => {
    if (!summaryModal || !summaryBody) return;
    const snap = JSON.parse(sim.snapshot_json());
    const topLines = data.lines.slice(0, 5).map((l, i) => `<li>${l.shortName}: ${Math.max(70, 98 - i * 4)}% puntualidad</li>`).join('');
    summaryBody.innerHTML = `
      <div class="kv-list">
        <div class="kv-row"><span>Viajeros transportados</span><strong>${snap.total_boarded}</strong></div>
        <div class="kv-row"><span>Puntualidad</span><strong>${Number(snap.punctuality_pct).toFixed(1)}%</strong></div>
        <div class="kv-row"><span>Satisfacción</span><strong>${Number(snap.satisfaction_pct).toFixed(1)}%</strong></div>
        <div class="kv-row"><span>Coste operativo</span><strong>${snap.cost_eur} €</strong></div>
        <div class="kv-row"><span>Incidencias resueltas</span><strong>${snap.incidents_resolved}</strong></div>
      </div>
      <h3>Ranking de líneas</h3>
      <ol class="muted">${topLines}</ol>
    `;
    if (typeof summaryModal.showModal === 'function') summaryModal.showModal();
  };

  document.getElementById('lang-toggle')?.addEventListener('click', () => {
    lang = lang === 'es' ? 'en' : 'es';
    renderIncident();
  });
  document.getElementById('finish-day-btn')?.addEventListener('click', openSummary);
  document.getElementById('close-summary-btn')?.addEventListener('click', () => summaryModal?.close());

  // Carrera de gestor con guardado versionado en localStorage
  const CAREER_KEY = 'cercanias_sim_career_v1';
  const careerModal = document.getElementById('career-modal') as HTMLDialogElement | null;
  const careerBody = document.getElementById('career-body');
  let career = (() => {
    try {
      const raw = localStorage.getItem(CAREER_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return { version: 1, year: 1, budgetM: 25.0, fleet: 85, staff: 1200, worksLevel: 1, lastEval: 'Inicio de mandato' };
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
        <div class="kv-row"><span>Nivel de infraestructura</span><strong>Nivel ${career.worksLevel}</strong></div>
        <div class="kv-row"><span>Última evaluación</span><strong>${career.lastEval}</strong></div>
      </div>
    `;
  };

  document.getElementById('career-btn')?.addEventListener('click', () => {
    renderCareer();
    if (careerModal && typeof careerModal.showModal === 'function') careerModal.showModal();
  });
  document.getElementById('close-career-btn')?.addEventListener('click', () => careerModal?.close());
  document.getElementById('career-buy-train')?.addEventListener('click', () => {
    if (career.budgetM >= 4.5) {
      career.budgetM -= 4.5;
      career.fleet += 1;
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
    const net = 7.0 + (career.worksLevel - 1) * 1.2;
    career.budgetM += net;
    career.lastEval = career.budgetM >= 0 ? 'Aprobado (+bonus)' : 'Alerta presupuestaria';
    saveCareer();
    renderCareer();
  });
  document.getElementById('download-png-btn')?.addEventListener('click', () => {
    const snap = JSON.parse(sim.snapshot_json());
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 360;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, 640, 360);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.fillText('Cercanías Sim — Resumen de Jornada', 32, 52);
      ctx.font = '18px system-ui, sans-serif';
      ctx.fillText(`Viajeros: ${snap.total_boarded}`, 32, 110);
      ctx.fillText(`Puntualidad: ${Number(snap.punctuality_pct).toFixed(1)}%`, 32, 150);
      ctx.fillText(`Satisfacción: ${Number(snap.satisfaction_pct).toFixed(1)}%`, 32, 190);
      ctx.fillText(`Coste: ${snap.cost_eur} €`, 32, 230);
      const a = document.createElement('a');
      a.download = 'cercanias-sim-jornada.png';
      a.href = c.toDataURL('image/png');
      a.click();
    }
  });

  let lastTime = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.1, (now - lastTime) / 1000);
    lastTime = now;

    if (speed > 0) {
      const simDelta = Math.max(1, Math.round(dt * 12 * speed));
      sim.step(simDelta);
      const snap = JSON.parse(sim.snapshot_json());
      const mins = snap.sim_minutes as number;
      clockEl.textContent = formatMinutes(mins);
      bandEl.textContent = getTimeBandLabel(mins);
      const activeCount = (snap.trains as TrainView[]).filter((t) => t.active).length;
      hudEl.textContent = `${snap.stations.length} estaciones · ${activeCount} trenes activos · ${snap.total_boarded} viajeros`;
      if (kpiPunctEl) kpiPunctEl.textContent = `${Number(snap.punctuality_pct).toFixed(0)}%`;
      if (kpiSatEl) kpiSatEl.textContent = `${Number(snap.satisfaction_pct).toFixed(0)}%`;
      if (kpiCostEl) kpiCostEl.textContent = `${snap.cost_eur} €`;

      if (!activeIncident && mins >= nextIncidentMinute && incData.incidents.length > 0) {
        activeIncident = incData.incidents[incidentCursor % incData.incidents.length];
        incidentCursor++;
        nextIncidentMinute = mins + 45;
        renderIncident();
      }

      map.updateDynamic(snap.stations, snap.trains);

      if (selectedStationId) {
        const st = (snap.stations as StationView[]).find((x) => x.id === selectedStationId);
        if (st) renderStationPanel(st, snap.trains);
      } else if (selectedTrainId) {
        const tr = (snap.trains as TrainView[]).find((x) => x.id === selectedTrainId);
        if (tr) renderTrainPanel(tr);
      }
    }

    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
}

if (typeof document !== 'undefined') {
  bootstrap().catch((err) => {
    const hudEl = document.getElementById('map-hud');
    if (hudEl) hudEl.textContent = `Error: ${err.message}`;
  });
}
