export type WeatherKind = 'clear' | 'rain' | 'fog' | 'snow';

export interface WeatherParticle {
  x: number;
  y: number;
  speed: number;
  size: number;
}

export class WeatherRenderer {
  private kind: WeatherKind = 'clear';
  private particles: WeatherParticle[] = [];

  setWeather(kind: WeatherKind) {
    this.kind = kind;
    if (kind === 'clear') {
      this.particles = [];
    } else if (this.particles.length === 0) {
      for (let i = 0; i < 60; i++) {
        this.particles.push({
          x: (i * 73) % 1000,
          y: (i * 41) % 800,
          speed: kind === 'snow' ? 0.6 + (i % 4) * 0.25 : 3.5 + (i % 5) * 0.8,
          size: kind === 'snow' ? 2 + (i % 3) : 10,
        });
      }
    }
  }

  getWeather(): WeatherKind {
    return this.kind;
  }

  render(canvas: HTMLCanvasElement, reducedMotion: boolean) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    if (canvas.width !== Math.floor(rect.width) || canvas.height !== Math.floor(rect.height)) {
      canvas.width = Math.max(1, Math.floor(rect.width));
      canvas.height = Math.max(1, Math.floor(rect.height));
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (this.kind === 'clear') return;

    if (this.kind === 'fog') {
      ctx.fillStyle = 'rgba(203, 213, 225, 0.22)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return;
    }

    if (reducedMotion) return;

    ctx.strokeStyle = 'rgba(148, 197, 255, 0.45)';
    ctx.fillStyle = 'rgba(248, 250, 252, 0.75)';
    ctx.lineWidth = 1.2;

    for (const p of this.particles) {
      p.y = (p.y + p.speed) % canvas.height;
      if (this.kind === 'rain') {
        p.x = (p.x - 0.8 + canvas.width) % canvas.width;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - 4, p.y + p.size);
        ctx.stroke();
      } else if (this.kind === 'snow') {
        p.x = (p.x + Math.sin(p.y * 0.03) * 0.5 + canvas.width) % canvas.width;
        ctx.beginPath();
        ctx.arc(p.x % canvas.width, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
