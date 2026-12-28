import './style.css';
import initWasm, { Simulation } from './wasm/sim_core.js';

interface NetworkData {
  stats: {
    lines: number;
    stations: number;
    trips: number;
  };
  stations: Array<{
    id: string;
    name: string;
    lat: number;
    lon: number;
    isHub: boolean;
    tunnelGroup: string | null;
  }>;
}

export function formatMinutes(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60) % 24;
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

async function bootstrap() {
  const statusEl = document.getElementById('status');
  const stepBtn = document.getElementById('step-btn') as HTMLButtonElement | null;
  if (!statusEl || !stepBtn) return;

  await initWasm();
  const res = await fetch('./data/red-madrid.json');
  const data: NetworkData = await res.json();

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

  const updateText = () => {
    statusEl.textContent = `Red cargada: ${data.stats.lines} líneas, ${sim.station_count()} estaciones, ${data.stats.trips} viajes reales. Hora sim: ${formatMinutes(sim.sim_time_minutes())} (tick ${sim.tick_count()}).`;
  };

  updateText();
  stepBtn.disabled = false;
  stepBtn.addEventListener('click', () => {
    sim.step(60);
    updateText();
  });
}

if (typeof document !== 'undefined') {
  bootstrap().catch((err) => {
    const statusEl = document.getElementById('status');
    if (statusEl) statusEl.textContent = `Error: ${err.message}`;
  });
}
