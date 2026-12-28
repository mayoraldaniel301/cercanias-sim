export interface SchematicStation {
  id: string;
  name: string;
  x: number;
  y: number;
  hub: boolean;
  level?: number;
  waiting?: number;
}

export interface SchematicLine {
  id: string;
  color: string;
  shape: 'circle' | 'square' | 'diamond' | 'triangle' | 'hexagon';
  stations: string[];
  path?: Array<{ x: number; y: number }>;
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
  private staticCanvas: HTMLCanvasElement;
  private staticCtx: CanvasRenderingContext2D;
  private staticDirty = true;
  private lastTheme = '';

  private viewWidth = 300;
  private viewHeight = 240;
  private dpr = 1;
  private camera = { scale: 1, offsetX: 0, offsetY: 0 };
  private dragging = false;
  private dragStart = { x: 0, y: 0 };
  private movedDist = 0;

  private schemaWidth = 1200;
  private schemaHeight = 800;
  private lineOffsetById = new Map<string, number>();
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

    this.staticCanvas = document.createElement('canvas');
    const sCtx = this.staticCanvas.getContext('2d');
    if (!sCtx) throw new Error('Canvas 2D offscreen no disponible');
    this.staticCtx = sCtx;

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
    this.lineOffsetById.clear();
    this.lines.forEach((l, idx) => {
      this.lineOffsetById.set(l.id, (idx - 6) * 3.8);
    });
    this.stationById.clear();
    for (const s of stations) this.stationById.set(s.id, s);
    this.staticDirty = true;
    this.render();
  }

  toggleLine(lineId: string) {
    const line = this.lines.find((l) => l.id === lineId);
    if (line) {
      line.visible = !line.visible;
      this.staticDirty = true;
      this.render();
    }
  }

  invalidateStatic() {
    this.staticDirty = true;
    this.render();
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
    this.staticDirty = true;
    this.render();
  }

  resetView() {
    this.camera = { scale: 1, offsetX: 0, offsetY: 0 };
    this.staticDirty = true;
    this.render();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.dpr = window.devicePixelRatio || 1;
    this.viewWidth = Math.max(300, Math.floor(rect.width));
    this.viewHeight = Math.max(240, Math.floor(rect.height));

    this.canvas.width = Math.floor(this.viewWidth * this.dpr);
    this.canvas.height = Math.floor(this.viewHeight * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.staticCanvas.width = this.canvas.width;
    this.staticCanvas.height = this.canvas.height;
    this.staticCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.staticDirty = true;
    this.render();
  }

  private toScreen(sx: number, sy: number): { x: number; y: number } {
    const w = this.viewWidth;
    const h = this.viewHeight;
    const fitScale = Math.min(w / this.schemaWidth, h / this.schemaHeight) * 0.92;
    const cx = w / 2;
    const cy = h / 2;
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
      this.staticDirty = true;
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
      const off = this.lineOffsetById.get(t.lineShort) ?? 0;
      const p = this.toScreen(t.x + off, t.y);
      if (Math.hypot(p.x - x, p.y - y) <= 18) {
        this.selectedTrainId = t.id;
        this.selectedStationId = null;
        this.onSelectTrain(t);
        this.staticDirty = true;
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
      this.staticDirty = true;
      this.render();
    }
  }

  private drawBadge(ctx: CanvasRenderingContext2D, x: number, y: number, line: SchematicLine) {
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

  private renderStaticLayer(theme: string) {
    const ctx = this.staticCtx;
    const isDark = theme === 'dark';
    ctx.clearRect(0, 0, this.viewWidth, this.viewHeight);

    const lineWidth = Math.max(3, 4.5 * Math.min(this.camera.scale, 1.5));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    this.lines.forEach((line, idx) => {
      if (!line.visible) return;
      const offset = (idx - 6) * 3.8;
      ctx.strokeStyle = line.color;
      ctx.lineWidth = lineWidth;

      const pts: Array<{ x: number; y: number }> = [];
      if (line.path && line.path.length >= 2) {
        for (const pt of line.path) {
          pts.push(this.toScreen(pt.x + offset, pt.y));
        }
      } else {
        for (const sid of line.stations) {
          const st = this.stationById.get(sid);
          if (st) pts.push(this.toScreen(st.x + offset, st.y));
        }
      }

      if (pts.length >= 2) {
        const cornerR = Math.max(4, 9 * Math.min(this.camera.scale, 1.6));
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          ctx.arcTo(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, cornerR);
        }
        ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
        ctx.stroke();
      }

      const first = this.stationById.get(line.stations[0]);
      const last = this.stationById.get(line.stations[line.stations.length - 1]);
      if (first) {
        const p = this.toScreen(first.x + offset, first.y);
        this.drawBadge(ctx, p.x - 18, p.y, line);
      }
      if (last && last !== first) {
        const p = this.toScreen(last.x + offset, last.y);
        this.drawBadge(ctx, p.x + 18, p.y, line);
      }
    });

    const placed: Array<{ x: number; y: number; w: number }> = [];
    const ordered = [...this.stations].sort((a, b) => Number(b.hub) - Number(a.hub));
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (const s of ordered) {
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
        const lx = Math.max(8, Math.min(this.viewWidth - w - 8, p.x + 10));
        const ly = Math.max(14, Math.min(this.viewHeight - 10, p.y));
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

    this.lastTheme = theme;
    this.staticDirty = false;
  }

  render() {
    const theme = document.documentElement.getAttribute('data-theme') || 'dark';
    if (this.staticDirty || theme !== this.lastTheme) {
      this.renderStaticLayer(theme);
    }

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.viewWidth, this.viewHeight);
    ctx.drawImage(this.staticCanvas, 0, 0, this.viewWidth, this.viewHeight);

    const isDark = theme === 'dark';
    for (const t of this.trains) {
      if (!t.active) continue;
      const off = this.lineOffsetById.get(t.lineShort) ?? 0;
      const p = this.toScreen(t.x + off, t.y);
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
      ctx.roundRect(-11, -5.5, 22, 11, 4);
      ctx.fill();
      ctx.stroke();

      // Cabina frontal blanca en proa
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(5, -3.5, 4.5, 7, 2);
      ctx.fill();

      // Indicador de ocupación en zaga
      ctx.fillStyle = occColor;
      ctx.beginPath();
      ctx.arc(-6, 0, 2.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (this.camera.scale >= 1.5 || selected) {
        ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
        ctx.font = 'bold 9px system-ui, sans-serif';
        ctx.fillText(t.series, p.x + 13, p.y - 6);
      }
    }
  }
}
