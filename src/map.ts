export interface SchematicStation {
  id: string;
  name: string;
  x: number;
  y: number;
  hub: boolean;
  waiting?: number;
}

export interface SchematicLine {
  id: string;
  color: string;
  shape: 'circle' | 'square' | 'diamond' | 'triangle' | 'hexagon';
  stations: string[];
  visible?: boolean;
}

export interface SchematicTrain {
  id: string;
  lineShort: string;
  series: string;
  passengers: number;
  capacity: number;
  delaySec: number;
  x: number;
  y: number;
  angle: number;
  color: string;
  active: boolean;
}

export class NetworkMap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private camera = { scale: 1, offsetX: 0, offsetY: 0 };
  private dragging = false;
  private dragStart = { x: 0, y: 0 };
  private movedDist = 0;

  private schemaWidth = 1200;
  private schemaHeight = 800;
  private stations: SchematicStation[] = [];
  private stationById = new Map<string, SchematicStation>();
  private lines: SchematicLine[] = [];
  private trains: SchematicTrain[] = [];
  private selectedStationId: string | null = null;
  private selectedTrainId: string | null = null;

  private onSelectStation: (s: SchematicStation) => void;
  private onSelectTrain: (t: SchematicTrain) => void;

  constructor(
    canvas: HTMLCanvasElement,
    onSelectStation: (s: SchematicStation) => void,
    onSelectTrain: (t: SchematicTrain) => void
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

  setSchematic(width: number, height: number, stations: SchematicStation[], lines: SchematicLine[]) {
    this.schemaWidth = width;
    this.schemaHeight = height;
    this.stations = stations;
    this.lines = lines.map((l) => ({ ...l, visible: l.visible ?? true }));
    this.stationById.clear();
    for (const s of stations) this.stationById.set(s.id, s);
    this.render();
  }

  toggleLine(lineId: string) {
    const line = this.lines.find((l) => l.id === lineId);
    if (line) {
      line.visible = !line.visible;
      this.render();
    }
  }

  updateTrains(trains: SchematicTrain[], waitingByName?: Map<string, number>) {
    this.trains = trains;
    if (waitingByName) {
      for (const s of this.stations) {
        s.waiting = waitingByName.get(s.name) ?? s.waiting ?? 0;
      }
    }
    this.render();
  }

  zoomBy(factor: number) {
    this.camera.scale = Math.max(0.65, Math.min(4.5, this.camera.scale * factor));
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

  private toScreen(sx: number, sy: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const fitScale = Math.min(rect.width / this.schemaWidth, rect.height / this.schemaHeight) * 0.92;
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const bx = cx + (sx - this.schemaWidth / 2) * fitScale;
    const by = cy + (sy - this.schemaHeight / 2) * fitScale;
    return {
      x: (bx - cx) * this.camera.scale + cx + this.camera.offsetX,
      y: (by - cy) * this.camera.scale + cy + this.camera.offsetY,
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
      const p = this.toScreen(t.x, t.y);
      if (Math.hypot(p.x - x, p.y - y) <= 16) {
        this.selectedTrainId = t.id;
        this.selectedStationId = null;
        this.onSelectTrain(t);
        this.render();
        return;
      }
    }

    let best: SchematicStation | null = null;
    let bestDist = 20;
    for (const s of this.stations) {
      const p = this.toScreen(s.x, s.y);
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

  private drawBadge(x: number, y: number, line: SchematicLine) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = line.color;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (line.shape === 'square') {
      ctx.rect(-11, -11, 22, 22);
    } else if (line.shape === 'diamond') {
      ctx.moveTo(0, -13);
      ctx.lineTo(13, 0);
      ctx.lineTo(0, 13);
      ctx.lineTo(-13, 0);
      ctx.closePath();
    } else if (line.shape === 'triangle') {
      ctx.moveTo(0, -13);
      ctx.lineTo(12, 10);
      ctx.lineTo(-12, 10);
      ctx.closePath();
    } else {
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(line.id.replace('-', ''), 0, 1);
    ctx.restore();
  }

  render() {
    const rect = this.canvas.getBoundingClientRect();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, rect.width, rect.height);
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

    // 1. Fondo sutil de contexto (anillo M-30 + río Manzanares)
    const center = this.toScreen(580, 420);
    ctx.save();
    ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(15, 23, 42, 0.06)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.ellipse(center.x, center.y, 175 * this.camera.scale, 135 * this.camera.scale, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.10)' : 'rgba(14, 165, 233, 0.12)';
    ctx.lineWidth = 6 * this.camera.scale;
    ctx.beginPath();
    const r1 = this.toScreen(300, 300);
    const r2 = this.toScreen(440, 470);
    const r3 = this.toScreen(660, 680);
    ctx.moveTo(r1.x, r1.y);
    ctx.lineTo(r2.x, r2.y);
    ctx.lineTo(r3.x, r3.y);
    ctx.stroke();
    ctx.restore();

    // 2. Líneas octilineares con ligero offset paralelo en troncal
    const lineWidth = Math.max(3, 4.5 * Math.min(this.camera.scale, 1.5));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    this.lines.forEach((line, idx) => {
      if (!line.visible) return;
      const offset = (idx - 4) * 1.8;
      ctx.strokeStyle = line.color;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      let started = false;
      for (const sid of line.stations) {
        const st = this.stationById.get(sid);
        if (!st) continue;
        const p = this.toScreen(st.x + offset, st.y);
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      }
      ctx.stroke();

      // Insignias en ambos extremos
      const first = this.stationById.get(line.stations[0]);
      const last = this.stationById.get(line.stations[line.stations.length - 1]);
      if (first) {
        const p = this.toScreen(first.x + offset, first.y);
        this.drawBadge(p.x, p.y, line);
      }
      if (last && last !== first) {
        const p = this.toScreen(last.x + offset, last.y);
        this.drawBadge(p.x, p.y, line);
      }
    });

    // 3. Estaciones e intercambiadores + etiquetas sin solapamiento
    const placed: Array<{ x: number; y: number; w: number }> = [];
    const ordered = [...this.stations].sort((a, b) => Number(b.hub) - Number(a.hub));
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (const s of ordered) {
      // Niveles de detalle por zoom: nivel 1 (hubs) al alejar, todas las 95 al acercar
      if (!s.hub && this.camera.scale < 1.35 && s.id !== this.selectedStationId) continue;

      const p = this.toScreen(s.x, s.y);
      const selected = s.id === this.selectedStationId;
      const r = s.hub ? 6.5 : 4;

      ctx.beginPath();
      ctx.arc(p.x, p.y, selected ? r + 3 : r, 0, Math.PI * 2);
      ctx.fillStyle = selected ? '#e30613' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = s.hub ? 2.5 : 1.5;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();

      if (s.hub || this.camera.scale >= 1.25 || selected) {
        const w = ctx.measureText(s.name).width;
        const lx = Math.max(8, Math.min(rect.width - w - 8, p.x + 10));
        const ly = Math.max(14, Math.min(rect.height - 10, p.y));
        const clash = placed.some((b) => Math.abs(b.x - lx) < Math.max(w, b.w) + 8 && Math.abs(b.y - ly) < 15);
        if (!clash || selected) {
          placed.push({ x: lx, y: ly, w });
          ctx.lineWidth = 3;
          ctx.strokeStyle = isDark ? '#0b1120' : '#f8fafc';
          ctx.strokeText(s.name, lx, ly);
          ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
          ctx.fillText(s.name, lx, ly);
        }
      }
    }

    // 4. Trenes como pictogramas orientados + indicador de ocupación
    for (const t of this.trains) {
      if (!t.active) continue;
      const p = this.toScreen(t.x, t.y);
      const occ = t.capacity > 0 ? t.passengers / t.capacity : 0;
      const occColor = occ > 0.85 ? '#ef4444' : occ > 0.6 ? '#f59e0b' : '#22c55e';
      const selected = t.id === this.selectedTrainId;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(t.angle);
      ctx.fillStyle = t.color;
      ctx.strokeStyle = selected ? '#facc15' : '#ffffff';
      ctx.lineWidth = selected ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.roundRect(-9, -5, 18, 10, 4);
      ctx.fill();
      ctx.stroke();

      // Indicador de ocupación
      ctx.fillStyle = occColor;
      ctx.beginPath();
      ctx.arc(4, 0, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (this.camera.scale >= 1.5 || selected) {
        ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
        ctx.font = 'bold 9px system-ui, sans-serif';
        ctx.fillText(t.series, p.x + 12, p.y - 6);
      }
    }

    // 5. Clima ligero (lluvia) respetando prefers-reduced-motion
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reducedMotion && document.documentElement.getAttribute('data-weather') === 'rain') {
      ctx.strokeStyle = 'rgba(148, 197, 255, 0.35)';
      ctx.lineWidth = 1;
      const t = performance.now() * 0.25;
      ctx.beginPath();
      for (let i = 0; i < 45; i++) {
        const rx = ((i * 97 + t) % rect.width);
        const ry = ((i * 53 + t * 2) % rect.height);
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx - 4, ry + 12);
      }
      ctx.stroke();
    }
  }
}
