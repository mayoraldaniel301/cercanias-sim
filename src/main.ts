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
  const [schemaRes, incRes] = await Promise.all([
    fetch('./data/esquema.json'),
    fetch('./data/incidencias.json'),
  ]);
  const schema: SchemaData = await schemaRes.json();
  const incData: { incidents: IncidentDef[] } = await incRes.json();

  const sim = new Simulation(2026n, 330);
  const stationById = new Map<string, SchematicStation>();
  for (const s of schema.stations) {
    stationById.set(s.id, s);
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
  const trainColors = new Map<string, string>();
  let trainIdx = 0;
  for (const line of schema.lines) {
    trainColors.set(line.id, line.color);
    for (let k = 0; k < 2; k++) {
      const series = SERIES_LIST[trainIdx % SERIES_LIST.length];
      trainIdx++;
      sim.add_train_json(
        JSON.stringify({
          id: `${line.id}-${trainIdx}`,
          line_id: line.id,
          line_short: line.id,
          series,
          capacity: series === '450' ? 1200 : 900,
          passengers: 0,
          speed_kmh: 80,
          departure_minute: 330 + k * 6,
          active: false,
          route_station_ids: line.stations,
          current_station_idx: 0,
          progress_to_next: 0,
          dwell_remaining_sec: 0,
          delay_sec: 0,
          lat: 400,
          lon: 600,
        })
      );
    }
  }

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
    inspectorEl.innerHTML = `
      <h2>Estación: ${s.name}</h2>
      <div class="kv-list">
        <div class="kv-row"><span>Pasajeros en andén</span><strong>${s.waiting ?? 0}</strong></div>
        <div class="kv-row"><span>Intercambiador</span><strong>${s.hub ? 'Sí' : 'No'}</strong></div>
      </div>
    `;
  };

  const renderTrainPanel = (t: SchematicTrain) => {
    switchTab('inspector');
    const imgSrc = SERIES_IMAGE[t.series] || './img/renfe/serie-446.jpg';
    inspectorEl.innerHTML = `
      <h2>Tren ${t.id} (${t.lineShort})</h2>
      <img class="train-photo" src="${imgSrc}" alt="Tren serie ${t.series}" width="320" height="180" loading="lazy" />
      <div class="kv-list">
        <div class="kv-row"><span>Serie</span><strong>${t.series}</strong></div>
        <div class="kv-row"><span>Ocupación</span><strong>${t.passengers} / ${t.capacity}</strong></div>
        <div class="kv-row"><span>Retraso</span><strong>${t.delaySec} s</strong></div>
      </div>
    `;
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

  let speed = 1;
  document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      speed = Number(btn.dataset.speed || 0);
      document.querySelectorAll('[data-speed]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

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
    set('[data-speed="0"]', t ? 'Pause' : 'Pausa');
    set('#scenarios-btn', t ? 'Scenarios' : 'Escenarios');
    set('#finish-day-btn', t ? 'End day' : 'Fin jornada');
    set('#view-schematic', t ? 'Schematic' : 'Esquemático');
    set('#view-real', t ? 'Real map' : 'Mapa real');
    set('#toggle-sat', t ? 'Satellite' : 'Satélite');
    set('#toggle-relief', t ? 'Relief' : 'Relieve');
    set('#toggle-weather', t ? 'Weather' : 'Clima');
  };
  applyI18n();

  document.getElementById('zoom-in')?.addEventListener('click', () => {
    if (realMapEl && !realMapEl.classList.contains('hidden') && realMapInstance) {
      (realMapInstance as { zoomIn?: () => void }).zoomIn?.();
    } else {
      map.zoomBy(1.25);
    }
  });
  document.getElementById('zoom-out')?.addEventListener('click', () => {
    if (realMapEl && !realMapEl.classList.contains('hidden') && realMapInstance) {
      (realMapInstance as { zoomOut?: () => void }).zoomOut?.();
    } else {
      map.zoomBy(0.8);
    }
  });
  document.getElementById('zoom-reset')?.addEventListener('click', () => {
    if (realMapEl && !realMapEl.classList.contains('hidden') && realMapInstance) {
      import('./real/camera').then(({ fitNetworkBounds }) => fitNetworkBounds(realMapInstance as never));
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
    if (realMapInstance) {
      import('./real-map').then(({ buildPmtilesStyle }) => {
        (realMapInstance as { setStyle?: (s: unknown) => void }).setStyle?.(buildPmtilesStyle(next));
      });
    }
  });

  // Conmutador Plano esquemático / Mapa real (carga perezosa de MapLibre)
  const realMapEl = document.getElementById('real-map');
  const viewSchBtn = document.getElementById('view-schematic');
  const viewRealBtn = document.getElementById('view-real');
  let realMapLoaded = false;
  let realMapInstance: unknown = null;
  let updateRealTrainsFn: ((m: unknown, t: Array<{ id: string; lineShort: string; color: string; lon: number; lat: number; active: boolean }>) => void) | null = null;
  let realPolylines = new Map<string, Array<[number, number]>>();
  let interpolateFn: ((coords: Array<[number, number]>, t: number) => [number, number]) | null = null;

  viewSchBtn?.addEventListener('click', () => {
    realMapEl?.classList.add('hidden');
    canvas.classList.remove('hidden');
    viewSchBtn.classList.add('active');
    viewRealBtn?.classList.remove('active');
  });

  viewRealBtn?.addEventListener('click', async () => {
    canvas.classList.add('hidden');
    realMapEl?.classList.remove('hidden');
    viewRealBtn.classList.add('active');
    viewSchBtn?.classList.remove('active');
    if (!realMapLoaded && realMapEl) {
      realMapLoaded = true;
      const [netRes, viasRes, { mountRealMap, updateRealTrains, interpolateOnPolyline }] = await Promise.all([
        fetch('./data/red-madrid.json'),
        fetch('./data/vias-madrid.geojson'),
        import('./real-map'),
      ]);
      const viasData = await viasRes.json();
      for (const f of viasData.features || []) {
        if (f.properties?.shortName && f.geometry?.coordinates) {
          realPolylines.set(f.properties.shortName, f.geometry.coordinates);
        }
      }
      interpolateFn = interpolateOnPolyline;
      updateRealTrainsFn = updateRealTrains;
      const netData = await netRes.json();
      const curTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      realMapInstance = await mountRealMap(realMapEl, netData, curTheme, (name) => {
        renderStationPanel({ id: name, name, x: 0, y: 0, hub: true, waiting: 0 });
      });
    }
  });

  let satOn = false;
  let reliefOn = false;
  let weatherOn = false;

  document.getElementById('toggle-sat')?.addEventListener('click', (e) => {
    satOn = !satOn;
    (e.currentTarget as HTMLButtonElement).classList.toggle('active', satOn);
    if (realMapInstance) {
      import('./real-map').then(({ toggleRealLayer }) => toggleRealLayer(realMapInstance, 'ign-pnoa-layer', satOn));
    }
  });

  document.getElementById('toggle-relief')?.addEventListener('click', (e) => {
    reliefOn = !reliefOn;
    (e.currentTarget as HTMLButtonElement).classList.toggle('active', reliefOn);
    if (realMapInstance) {
      import('./real-map').then(({ toggleRealLayer }) => toggleRealLayer(realMapInstance, 'hillshade-layer', reliefOn));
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
  let nextIncidentMinute = 342;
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

  const achModal = document.getElementById('achievements-modal') as HTMLDialogElement | null;
  const achBody = document.getElementById('achievements-body');
  document.getElementById('achievements-btn')?.addEventListener('click', async () => {
    if (!achModal || !achBody) return;
    const { generate50Achievements } = await import('./game/achievements');
    const list = generate50Achievements();
    achBody.innerHTML = list
      .map((a) => `<div class="kv-row"><span>${a.title[lang]}</span><strong>${a.metric} ≥ ${a.threshold}</strong></div>`)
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
        (sc: { id: string; title: { es: string }; description: { es: string }; choices: Array<{ id: string; label: { es: string } }> }) => `
        <div class="incident-card">
          <h3>${sc.title.es}</h3>
          <p class="muted">${sc.description.es}</p>
          <div class="incident-actions">
            ${sc.choices.map((c) => `<button type="button" class="btn-ctrl" data-sc-choice="${sc.id}:${c.id}">${c.label.es}</button>`).join('')}
          </div>
        </div>`
      )
      .join('');
    scenariosBody.querySelectorAll<HTMLButtonElement>('[data-sc-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.scChoice || '';
        if (val.startsWith('temporal_invierno')) {
          weatherOn = true;
          document.documentElement.setAttribute('data-weather', 'rain');
          weatherRenderer.setWeather('rain');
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
    summaryBody.innerHTML = `
      <div class="kv-list">
        <div class="kv-row"><span>Viajeros transportados</span><strong>${snap.total_boarded}</strong></div>
        <div class="kv-row"><span>Puntualidad</span><strong>${Number(snap.punctuality_pct).toFixed(1)}%</strong></div>
        <div class="kv-row"><span>Satisfacción</span><strong>${Number(snap.satisfaction_pct).toFixed(1)}%</strong></div>
        <div class="kv-row"><span>Coste operativo</span><strong>${snap.cost_eur} €</strong></div>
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
    career.budgetM += 7.0 + (career.worksLevel - 1) * 1.2;
    career.lastEval = career.budgetM >= 0 ? 'Aprobado (+bonus)' : 'Alerta presupuestaria';
    saveCareer();
    renderCareer();
  });

  let lastTime = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.1, (now - lastTime) / 1000);
    lastTime = now;

    if (speed > 0 && !document.hidden) {
      const simDelta = Math.max(1, Math.round(dt * 12 * speed));
      sim.step(simDelta);
      const sharedTrains = new Float32Array(wasmMemory.buffer, sim.trains_buffer_ptr(), sim.trains_buffer_len());
      const mins = sim.sim_time_minutes();
      clockEl.textContent = formatMinutes(mins);
      bandEl.textContent = getTimeBandLabel(mins);
      const phase = getDayPhase(mins);
      document.documentElement.setAttribute('data-dayphase', phase);
      const palette = getDayNightPalette(phase);
      if (realMapEl) realMapEl.style.opacity = String(palette.ambientOpacity);
      if (weatherCanvas) {
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
        weatherRenderer.render(weatherCanvas, reduced);
      }

      if (timelineFill) {
        const pct = Math.max(0, Math.min(100, ((mins - 330) / (1440 - 330)) * 100));
        timelineFill.style.width = `${pct.toFixed(1)}%`;
      }

      const trainsView: SchematicTrain[] = [];
      let activeCount = 0;
      for (let i = 0; i < sharedTrains.length; i += 8) {
        const lat = sharedTrains[i];
        const lon = sharedTrains[i + 1];
        const status = sharedTrains[i + 4];
        const occ = sharedTrains[i + 5];
        const lineIdx = Math.round(sharedTrains[i + 6]);
        const seriesNum = Math.round(sharedTrains[i + 7]);
        const active = status > 0;
        if (active) activeCount++;
        const line = schema.lines[lineIdx % schema.lines.length];
        trainsView.push({
          id: `${line.id}-${i / 8 + 1}`,
          lineShort: line.id,
          series: String(seriesNum),
          passengers: Math.round(occ * 900),
          capacity: 900,
          delaySec: 0,
          x: lon,
          y: lat,
          angle: 0,
          color: line.color,
          active,
        });
      }

      hudEl.textContent = `${schema.stations.length} estaciones · ${activeCount} trenes activos`;
      if (kpiPassEl) kpiPassEl.textContent = `${sim.total_boarded()}`;

      if (!activeIncident && mins >= nextIncidentMinute && incData.incidents.length > 0) {
        activeIncident = incData.incidents[incidentCursor % incData.incidents.length];
        incidentCursor++;
        nextIncidentMinute = mins + 45;
        renderIncident();
      }

      map.updateTrains(trainsView);
      if (realMapInstance && updateRealTrainsFn && interpolateFn) {
        const phase = ((mins - 330) % 60) / 60;
        import('./real/trains').then(({ lineCorridorOffset }) => {
          updateRealTrainsFn!(
            realMapInstance,
            trainsView.map((t, idx) => {
              const poly = realPolylines.get(t.lineShort) || [];
              const [lon, lat] = interpolateFn!(poly, (phase + idx * 0.13) % 1);
              const off = lineCorridorOffset(t.lineShort);
              return { id: t.id, lineShort: t.lineShort, color: t.color, lon: lon + off, lat: lat + off * 0.5, active: t.active };
            })
          );
        });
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
