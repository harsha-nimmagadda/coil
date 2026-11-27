/** Tiny particle system in cell units (so it scales with the board). */
export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
}

/** Floating text (e.g. "+3") and expanding rings live here too. */
export interface Ring {
  x: number;
  y: number;
  life: number;
  max: number;
  color: string;
  radius: number;
}

const MAX_PARTICLES = 600;

export class Fx {
  particles: Particle[] = [];
  rings: Ring[] = [];

  burst(x: number, y: number, color: string, n: number, speed = 4, size = 0.18, life = 0.6): void {
    for (let i = 0; i < n; i++) {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.65);
      const l = life * (0.6 + Math.random() * 0.4);
      this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: l, max: l, size: size * (0.6 + Math.random() * 0.6), color });
    }
  }

  ring(x: number, y: number, color: string, radius = 1.6, life = 0.45): void {
    this.rings.push({ x, y, color, radius, life, max: life });
  }

  update(dt: number): void {
    const drag = Math.exp(-3 * dt);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= drag;
      p.vy *= drag;
    }
    compact(this.particles);
    for (const r of this.rings) r.life -= dt;
    compact(this.rings);
  }

  draw(ctx: CanvasRenderingContext2D, cs: number, ox: number, oy: number): void {
    for (const r of this.rings) {
      const k = 1 - r.life / r.max;
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = Math.max(1, cs * 0.12 * (1 - k));
      ctx.beginPath();
      ctx.arc(ox + r.x * cs, oy + r.y * cs, cs * (0.3 + r.radius * k), 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      const s = p.size * cs;
      ctx.fillRect(ox + p.x * cs - s / 2, oy + p.y * cs - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  }

  clear(): void {
    this.particles = [];
    this.rings = [];
  }
}

/** Remove dead entries in place (no per-frame array allocation). */
function compact<T extends { life: number }>(a: T[]): void {
  let j = 0;
  for (let i = 0; i < a.length; i++) if (a[i]!.life > 0) a[j++] = a[i]!;
  a.length = j;
}
