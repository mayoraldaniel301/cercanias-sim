export interface StationView {
  id: string;
  name: string;
  lat: number;
  lon: number;
  is_hub: boolean;
  waiting_passengers: number;
  platform_capacity: number;
}

export interface LineView {
  id: string;
  shortName: string;
  color: string;
  stationIds: string[];
}

export interface TrainView {
  id: string;
  line_id: string;
  line_short: string;
  series: string;
  capacity: number;
  passengers: number;
  active: boolean;
  delay_sec: number;
  lat: number;
  lon: number;
}

export interface CameraState {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export class NetworkMap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private camera: CameraState = { scale: 1, offsetX: 0, offsetY: 0 };
  private dragging = false;
  private dragStart = { x: 0, y: 0 };
  private movedDist = 0;

  private bounds = { minLat: 40.0, maxLat: 40.8, minLon: -4.2, maxLon: -3.2 };
  private stations: StationView[] = [];
  private stationById = new Map<string, StationView>();
  private lines: LineView[] = [];
  private trains: TrainView[] = [];
  private selectedStationId: string | null = null;
  private selectedTrainId: string | null = null;

  private onSelectStation: (s: StationView) => void;
  private onSelectTrain: (t: TrainView) => void;

  constructor(
    canvas: HTMLCanvasElement,
    onSelectStation: (s: StationView) => void,
    onSelectTrain: (t: TrainView) => void
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D no disponible');
    this.ctx = ctx;
    this.onSelectStation = onSelectStation;
    this.onSelectTrain = onSelectTrain;

    this.bindEvents();
    this.resize();
  }

  setStaticNetwork(stations: StationView[], lines: LineView[]) {
    this.stations = stations;
    this.lines = lines;
    this.stationById.clear();
    let minLat = 90,
      maxLat = -90,
      minLon = 180,
      maxLon = -180;
    for (const s of stations) {
      this.stationById.set(s.id, s);
      if (s.lat < minLat) minLat = s.lat;
      if (s.lat > maxLat) maxLat = s.lat;
      if (s.lon < minLon) minLon = s.lon;
      if (s.lon > maxLon) maxLon = s.lon;
    }
    this.bounds = { minLat, maxLat, minLon, maxLon };
    this.render();
  }

  updateDynamic(stations: StationView[], trains: TrainView[]) {
    this.stations = stations;
    this.trains = trains;
    for (const s of stations) this.stationById.set(s.id, s);
    this.render();
  }

  zoomBy(factor: number) {
    this.camera.scale = Math.max(0.6, Math.min(8, this.camera.scale * factor));
    this.render();
  }

  resetView() {
    this.camera = { scale: 1, offsetX: 0, offsetY: 0 };
    this.render();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(300, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(240, Math.floor(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.render();
  }

  private project(lat: number, lon: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const pad = 40;
    const w = Math.max(100, rect.width - pad * 2);
    const h = Math.max(100, rect.height - pad * 2);
    const nx = (lon - this.bounds.minLon) / (this.bounds.maxLon - this.bounds.minLon || 1);
    const ny = 1 - (lat - this.bounds.minLat) / (this.bounds.maxLat - this.bounds.minLat || 1);
    const baseX = pad + nx * w;
    const baseY = pad + ny * h;
    return {
      x: (baseX - rect.width / 2) * this.camera.scale + rect.width / 2 + this.camera.offsetX,
      y: (baseY - rect.height / 2) * this.camera.scale + rect.height / 2 + this.camera.offsetY,
    };
  }

  private bindEvents() {
    window.addEventListener('resize', () => this.resize());

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoomBy(e.deltaY < 0 ? 1.15 : 0.87);
      },
      { passive: false }
    );

    this.canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.movedDist = 0;
      this.dragStart = { x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.dragStart.x;
      const dy = e.clientY - this.dragStart.y;
      this.movedDist += Math.hypot(dx, dy);
      this.camera.offsetX += dx;
      this.camera.offsetY += dy;
      this.dragStart = { x: e.clientX, y: e.clientY };
      this.render();
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (this.movedDist < 6) {
        const rect = this.canvas.getBoundingClientRect();
        this.handleTap(e.clientX - rect.left, e.clientY - rect.top);
      }
    });
  }

  private handleTap(x: number, y: number) {
    for (const t of this.trains) {
      if (!t.active) continue;
      const p = this.project(t.lat, t.lon);
      if (Math.hypot(p.x - x, p.y - y) <= 14) {
        this.selectedTrainId = t.id;
        this.selectedStationId = null;
        this.onSelectTrain(t);
        this.render();
        return;
      }
    }

    let best: StationView | null = null;
    let bestDist = 18;
    for (const s of this.stations) {
      const p = this.project(s.lat, s.lon);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    if (best) {
      this.selectedStationId = best.id;
      this.selectedTrainId = null;
      this.onSelectStation(best);
      this.render();
    }
  }

  render() {
    const rect = this.canvas.getBoundingClientRect();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, rect.width, rect.height);

    // 1. Líneas
    ctx.lineWidth = Math.max(2, 3 * Math.min(this.camera.scale, 1.8));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const line of this.lines) {
      ctx.strokeStyle = line.color;
      ctx.beginPath();
      let started = false;
      for (const sid of line.stationIds) {
        const st = this.stationById.get(sid);
        if (!st) continue;
        const p = this.project(st.lat, st.lon);
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      }
      ctx.stroke();
    }

    // 2. Estaciones + culling de etiquetas para evitar solapamiento y recorte en bordes
    const placedLabels: Array<{ x: number; y: number; w: number }> = [];
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    ctx.font = '11px system-ui, sans-serif';

    const shortLabel = (name: string): string => {
      return name
        .replace(/^Madrid-/i, '')
        .replace(/Clara Campoamor/i, 'C. Campoamor')
        .replace(/Atocha Cercanías/i, 'Atocha')
        .slice(0, 22);
    };

    const orderedStations = [...this.stations].sort((a, b) => Number(b.is_hub) - Number(a.is_hub));
    for (const s of orderedStations) {
      const p = this.project(s.lat, s.lon);
      const selected = s.id === this.selectedStationId;
      const r = s.is_hub ? 5.5 : 3.5;

      ctx.beginPath();
      ctx.arc(p.x, p.y, selected ? r + 3 : r, 0, Math.PI * 2);
      ctx.fillStyle = selected ? '#d52b1e' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = selected ? 2.5 : 1.5;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();

      if (s.is_hub || this.camera.scale >= 1.6 || selected) {
        const label = shortLabel(s.name);
        const w = ctx.measureText(label).width;
        const lx = Math.max(8, Math.min(rect.width - w - 8, p.x + 8));
        const ly = Math.max(16, Math.min(rect.height - 8, p.y + 4));
        const tooClose = placedLabels.some((l) => Math.abs(l.x - lx) < Math.max(w, l.w) + 10 && Math.abs(l.y - ly) < 16);
        if (!tooClose || selected) {
          placedLabels.push({ x: lx, y: ly, w });
          ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
          ctx.fillText(label, lx, ly);
        }
      }
    }

    // 3. Trenes activos
    for (const t of this.trains) {
      if (!t.active) continue;
      const p = this.project(t.lat, t.lon);
      const selected = t.id === this.selectedTrainId;
      ctx.beginPath();
      ctx.arc(p.x, p.y, selected ? 8 : 5.5, 0, Math.PI * 2);
      ctx.fillStyle = selected ? '#facc15' : '#0f172a';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
  }
}
