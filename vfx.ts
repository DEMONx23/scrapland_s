export interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  gravity: number;
  fade: boolean;
  shape: 'square' | 'circle' | 'spark' | 'ring';
}

export interface FloatingText {
  active: boolean;
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export class VFXSystem {
  private particles: Particle[] = [];
  private texts: FloatingText[] = [];
  private maxParticles = 320;
  private cursor = 0;

  constructor(poolSize = 600) {
    for (let i = 0; i < poolSize; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 1,
        size: 3,
        color: '#ffffff',
        gravity: 0,
        fade: true,
        shape: 'square',
      });
    }
    for (let i = 0; i < 64; i++) {
      this.texts.push({
        active: false,
        x: 0,
        y: 0,
        vy: -36,
        text: '',
        color: '#ffffff',
        life: 0,
        maxLife: 1,
      });
    }
  }

  public setLimit(maxParticles: number): void {
    this.maxParticles = Math.min(this.particles.length, Math.max(40, maxParticles));
  }

  public emit(
    x: number,
    y: number,
    vx: number,
    vy: number,
    color: string,
    size: number,
    life: number,
    gravity = 420,
    shape: Particle['shape'] = 'square'
  ): void {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.maxParticles;
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.color = color;
    p.size = size;
    p.life = 0;
    p.maxLife = life;
    p.gravity = gravity;
    p.fade = true;
    p.shape = shape;
  }

  public burst(
    x: number,
    y: number,
    colors: string[],
    count: number,
    speed = 135,
    size = 4,
    gravity = 480,
    shape: Particle['shape'] = 'square'
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.75);
      const c = colors[i % colors.length];
      this.emit(
        x + (Math.random() - 0.5) * 8,
        y + (Math.random() - 0.5) * 8,
        Math.cos(a) * spd,
        Math.sin(a) * spd - 45,
        c,
        size * (0.7 + Math.random() * 0.6),
        0.28 + Math.random() * 0.42,
        gravity,
        shape
      );
    }
  }

  public explosion(x: number, y: number): void {
    // Shockwave ring
    this.emit(x, y, 0, 0, '#ffe394', 18, 0.34, 0, 'ring');
    // Fire core
    this.burst(x, y, ['#fff3a8', '#ffa834', '#e85220'], 22, 240, 8, -40, 'circle');
    // Dark smoke plume
    this.burst(x, y, ['#3b3d42', '#52565e', '#26282c'], 16, 120, 9, -85, 'circle');
    // Sparks
    this.burst(x, y, ['#ffd670', '#ffffff'], 14, 340, 3.5, 420, 'spark');
  }

  public splash(x: number, y: number, intensity = 1): void {
    const k = Math.max(0.4, Math.min(2.2, intensity));
    const dropCount = Math.round(11 * k);
    const colors = ['#d9f6ff', '#8cdbff', '#48a9e0', '#ffffff'];
    for (let i = 0; i < dropCount; i++) {
      const spread = (Math.random() - 0.5) * 2;
      const vx = spread * (75 + Math.random() * 115) * (0.75 + k * 0.35);
      const vy = -(115 + Math.random() * 195) * (0.65 + k * 0.42);
      const size = 2.4 + Math.random() * 2.6;
      const life = 0.35 + Math.random() * 0.35;
      this.emit(x + spread * 10, y, vx, vy, colors[i % colors.length], size, life, 680, 'circle');
    }
    this.burst(x, y - 2, ['#e8fbff', '#9ee4ff'], Math.max(4, Math.round(5 * k)), 70 * k, 2.8, 320, 'square');
  }

  public floatText(x: number, y: number, text: string, color = '#fff2c2'): void {
    const slot = this.texts.find((t) => !t.active) || this.texts[0];
    slot.active = true;
    slot.x = x + (Math.random() - 0.5) * 14;
    slot.y = y;
    slot.vy = -44;
    slot.text = text;
    slot.color = color;
    slot.life = 0;
    slot.maxLife = 0.9;
  }

  public update(dt: number): void {
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.shape === 'ring') {
        p.size += 210 * dt;
      }
    }

    for (let i = 0; i < this.texts.length; i++) {
      const t = this.texts[i];
      if (!t.active) continue;
      t.life += dt;
      if (t.life >= t.maxLife) {
        t.active = false;
        continue;
      }
      t.y += t.vy * dt;
      t.vy *= 0.95;
    }
  }

  public render(ctx: CanvasRenderingContext2D): void {
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      const alpha = p.fade ? Math.max(0, 1 - p.life / p.maxLife) : 1;
      ctx.globalAlpha = alpha;

      if (p.shape === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, 5 * alpha);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.shape === 'circle') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.shape === 'spark') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.025, p.y - p.vy * 0.025);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
      }
    }
    ctx.globalAlpha = 1;

    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    for (let i = 0; i < this.texts.length; i++) {
      const t = this.texts[i];
      if (!t.active) continue;
      const alpha = Math.max(0, 1 - t.life / t.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(12, 16, 22, 0.85)';
      ctx.fillText(t.text, t.x + 1, t.y + 1);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }

  public clear(): void {
    for (const p of this.particles) p.active = false;
    for (const t of this.texts) t.active = false;
  }
}
