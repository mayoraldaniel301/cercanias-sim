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

  private contentBounds = { minX: 80, maxX: 1120, minY: 80, maxY: 760 };
  private lineOffsetById = new Map<string, number>();
  private densityPct: 25 | 60 | 95 = 95;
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

  setSchematic(_width: number, _height: number, stations: SchematicStation[], lines: SchematicLine[]) {
    this.stations = stations;
    this.lines = lines.map((l) => ({ ...l, visible: l.visible ?? true }));
    this.lineOffsetById.clear();
    this.lines.forEach((l, idx) => {
      this.lineOffsetById.set(l.id, (idx - (this.lines.length - 1) * 0.5) * 5.0);
    });
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const s of stations) {
      if (s.x < minX) minX = s.x;
      if (s.x > maxX) maxX = s.x;
      if (s.y < minY) minY = s.y;
      if (s.y > maxY) maxY = s.y;
    }
    for (const l of this.lines) {
      for (const pt of l.path || []) {
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
    if (Number.isFinite(minX) && maxX > minX && maxY > minY) {
      this.contentBounds = { minX, maxX, minY, maxY };
    }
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

  setDensity(pct: 25 | 60 | 95) {
    this.densityPct = pct;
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
    const padX = 16;
    const padY = 16;
    const contentW = Math.max(1, this.contentBounds.maxX - this.contentBounds.minX);
    const contentH = Math.max(1, this.contentBounds.maxY - this.contentBounds.minY);
    const scaleX = (w - padX * 2) / contentW;
    const scaleY = (h - padY * 2) / contentH;
    const fitY = Math.min(scaleX, scaleY);
    // Garantiza >= 88 % del ancho útil en pantallas panorámicas (p. ej. 1910×864) sin recortar cabeceras
    const fitX = Math.max(fitY, scaleX * 0.92);
    const contentCx = (this.contentBounds.minX + this.contentBounds.maxX) * 0.5;
    const contentCy = (this.contentBounds.minY + this.contentBounds.maxY) * 0.5;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const bx = cx + (sx - contentCx) * fitX;
    const by = cy + (sy - contentCy) * fitY;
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
      const offset = (idx - (this.lines.length - 1) * 0.5) * 5.0;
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

        // Insignias terminales desplazadas hacia fuera siguiendo el vector del tramo
        const p0 = pts[0];
        const p1 = pts[1];
        const d0 = Math.hypot(p0.x - p1.x, p0.y - p1.y) || 1;
        this.drawBadge(ctx, p0.x + ((p0.x - p1.x) / d0) * 20, p0.y + ((p0.y - p1.y) / d0) * 20, line);

        const pn = pts[pts.length - 1];
        const pm = pts[pts.length - 2];
        const dn = Math.hypot(pn.x - pm.x, pn.y - pm.y) || 1;
        this.drawBadge(ctx, pn.x + ((pn.x - pm.x) / dn) * 20, pn.y + ((pn.y - pm.y) / dn) * 20, line);
      }
    });

    const placed: Array<{ x: number; y: number; w: number }> = [];
    const ordered = [...this.stations].sort((a, b) => Number(b.hub) - Number(a.hub));
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const CANDIDATES: Array<[number, number]> = [
      [11, 0],
      [-11, -14],
      [11, -14],
      [11, 14],
      [-11, 14],
      [0, -18],
      [0, 18],
      [-14, 0],
    ];

    const shortLabel = (name: string) =>
      name
        .replace('Madrid-Chamartín-Clara Campoamor', 'Chamartín')
        .replace('Madrid-Atocha Cercanías', 'Atocha')
        .replace('Madrid-Nuevos Ministerios', 'N. Ministerios')
        .replace('Madrid-Recoletos', 'Recoletos')
        .replace('Madrid-Príncipe Pío', 'Príncipe Pío');

    for (const s of ordered) {
      const level = s.level ?? (s.hub ? 1 : 3);
      if (this.densityPct === 25 && !s.hub && s.id !== this.selectedStationId) continue;
      if (this.densityPct === 60 && level > 2 && !s.hub && s.id !== this.selectedStationId) continue;
      if (this.densityPct === 95 && level > 2 && !s.hub && this.camera.scale < 1.15 && s.id !== this.selectedStationId) continue;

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

      const showLabel =
        selected ||
        (this.densityPct === 25 && s.hub) ||
        (this.densityPct === 60 && (s.hub || level <= 2)) ||
        (this.densityPct === 95 && (s.hub || this.camera.scale >= 1.1 || level <= 2));

      if (showLabel) {
        const label = shortLabel(s.name);
        const w = ctx.measureText(label).width;
        let chosen: { x: number; y: number } | null = null;
        for (const [ox, oy] of CANDIDATES) {
          const candX = ox < 0 ? p.x + ox - w : p.x + ox;
          const lx = Math.max(8, Math.min(this.viewWidth - w - 8, candX));
          const ly = Math.max(14, Math.min(this.viewHeight - 10, p.y + oy));
          const clash = placed.some((b) => !(lx + w + 10 < b.x || lx - 10 > b.x + b.w || Math.abs(b.y - ly) >= 16));
          if (!clash) {
            chosen = { x: lx, y: ly };
            break;
          }
        }
        if (chosen || selected) {
          const lx = chosen ? chosen.x : Math.max(8, Math.min(this.viewWidth - w - 8, p.x + 11));
          const ly = chosen ? chosen.y : Math.max(14, Math.min(this.viewHeight - 10, p.y));
          placed.push({ x: lx, y: ly, w });
          ctx.lineWidth = 3;
          ctx.strokeStyle = isDark ? '#0b1120' : '#f8fafc';
          ctx.strokeText(label, lx, ly);
          ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
          ctx.fillText(label, lx, ly);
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
