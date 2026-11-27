/**
 * Canvas renderer: fits the arena to the canvas (any aspect, DPR-correct, integer cell size for crisp edges)
 * and draws floor, walls, closing rings, tunnels, pickups, snakes and effects. All colours come from the Theme.
 */
import { ticksUntilShrink, hasEffect, TUNING } from '../engine';
import type { GameState, PlayerId, Snake } from '../engine/types';
import { snakeShape, type Pt } from '../game/interp';
import { Fx } from './particles';
import { drawPowerBadge, roundRect } from './icons';
import { DEFAULT_THEME, font, snakeColors, type Theme } from './theme';

export interface RenderView {
  prev: GameState;
  state: GameState;
  /** 0..1 between prev and state. */
  alpha: number;
  /** performance.now() */
  now: number;
  /** Snakes controlled on this device (get a "you" marker when there are several humans). */
  local: ReadonlySet<PlayerId>;
}

export interface BoardLayout {
  /** Cell size in device pixels. */
  cs: number;
  ox: number;
  oy: number;
  dpr: number;
}

/** Pure: biggest integer cell size that fits cols x rows in w x h device pixels (with a small margin), centred. */
export function fitBoard(w: number, h: number, cols: number, rows: number, margin: number): { cs: number; ox: number; oy: number } {
  const cs = Math.max(2, Math.floor(Math.min((w - margin * 2) / cols, (h - margin * 2) / rows)));
  return { cs, ox: Math.floor((w - cs * cols) / 2), oy: Math.floor((h - cs * rows) / 2) };
}

/** Warn about the next ring this many seconds before it closes. */
const WARN_SEC = 3;

export class Renderer {
  readonly fx = new Fx();
  private ctx: CanvasRenderingContext2D;
  /** Static layer: floor + walls + closed rings, rebuilt only when size/inset/theme change. */
  private floor: HTMLCanvasElement | null = null;
  private floorKey = '';
  private floorTheme: Theme | null = null;
  layout: BoardLayout = { cs: 10, ox: 0, oy: 0, dpr: 1 };
  private lastNow = 0;
  /** CSS size of the canvas, tracked by ResizeObserver (never read from layout inside the frame). */
  private cssW = 0;
  private cssH = 0;
  private ro: ResizeObserver | null = null;
  private sizedFor = '';
  private tagWidths = new Map<string, number>();
  /** Device-pixel cap: 3x phones draw 2.25x the pixels of 2x for no visible gain. */
  maxDpr = 2;

  constructor(
    readonly canvas: HTMLCanvasElement,
    public theme: Theme = DEFAULT_THEME,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    const measure = () => {
      this.cssW = canvas.clientWidth;
      this.cssH = canvas.clientHeight;
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver((entries) => {
        const r = entries[entries.length - 1]!.contentRect;
        this.cssW = r.width;
        this.cssH = r.height;
      });
      this.ro.observe(canvas);
    } else {
      window.addEventListener('resize', measure);
    }
  }

  dispose(): void {
    this.ro?.disconnect();
    this.ro = null;
  }

  /** Match the backing store to the element's CSS size x devicePixelRatio. */
  private syncSize(cols: number, rows: number): void {
    const dpr = Math.min(this.maxDpr, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(this.cssW * dpr));
    const ch = Math.max(1, Math.round(this.cssH * dpr));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    const l = this.layout;
    if (l.dpr !== dpr || this.sizedFor !== `${cw}x${ch}:${cols}x${rows}`) {
      const f = fitBoard(cw, ch, cols, rows, Math.round(4 * dpr));
      this.layout = { ...f, dpr };
      this.sizedFor = `${cw}x${ch}:${cols}x${rows}`;
    }
  }

  /** Convert a client (CSS px) point to board cell coordinates (fractional). */
  toCell(clientX: number, clientY: number): Pt {
    const r = this.canvas.getBoundingClientRect();
    const { cs, ox, oy, dpr } = this.layout;
    return { x: ((clientX - r.left) * dpr - ox) / cs, y: ((clientY - r.top) * dpr - oy) / cs };
  }

  /** Board rectangle in CSS pixels relative to the canvas (for placing DOM overlays). */
  boardRectCss(cols: number, rows: number): { x: number; y: number; w: number; h: number } {
    const { cs, ox, oy, dpr } = this.layout;
    return { x: ox / dpr, y: oy / dpr, w: (cs * cols) / dpr, h: (cs * rows) / dpr };
  }

  render(v: RenderView): void {
    const s = v.state;
    const { width: W, height: H } = s.config;
    this.syncSize(W, H);
    const dt = this.lastNow ? Math.min(0.1, (v.now - this.lastNow) / 1000) : 0;
    this.lastNow = v.now;
    this.fx.update(dt);

    const ctx = this.ctx;
    const { cs, ox, oy } = this.layout;
    const t = this.theme;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = t.bg;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    this.drawStatic(s);
    this.drawWallWarning(s, v.now);
    this.drawTunnels(s, v.now);
    this.drawPickups(s, v.now);

    const prevById = new Map<PlayerId, Snake>();
    for (const sn of v.prev.snakes) prevById.set(sn.id, sn);
    const shapes: { sn: Snake; head: Pt; runs: Pt[][] }[] = [];
    for (const sn of s.snakes) {
      if (!sn.alive || !sn.body.length) continue;
      const p = prevById.get(sn.id);
      const shape = snakeShape(p && p.alive ? p.body : null, sn.body, v.alpha, W, H);
      if (shape) shapes.push({ sn, ...shape });
    }
    for (const sh of shapes) if (hasEffect(sh.sn, 'magnet')) this.drawMagnet(sh.head, sh.sn.id, v.now);
    for (const sh of shapes) this.drawSnake(sh.sn, sh.runs, sh.head, v.now, dt);
    this.fx.draw(ctx, cs, ox, oy);
    const humans = s.snakes.length > 1;
    if (humans) for (const sh of shapes) this.drawTag(sh.sn, sh.head, v.local.has(sh.sn.id) && v.local.size === 1);
  }

  // ---- board ------------------------------------------------------------------------------

  /** Floor, walls and closed-ring hatching, cached in one offscreen canvas per (size, inset, theme). */
  private drawStatic(s: GameState): void {
    const { width: W, height: H } = s.config;
    const { cs, ox, oy } = this.layout;
    const key = `${W}x${H}@${cs}:${s.inset}`;
    if (!this.floor || this.floorKey !== key || this.floorTheme !== this.theme) {
      this.floorTheme = this.theme;
      const c = this.floor ?? document.createElement('canvas');
      c.width = W * cs;
      c.height = H * cs;
      const g = c.getContext('2d')!;
      g.fillStyle = this.theme.floor;
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = this.theme.floorAlt;
      for (let y = 0; y < H; y++) for (let x = (y & 1); x < W; x += 2) g.fillRect(x * cs, y * cs, cs, cs);
      g.fillStyle = this.theme.grid;
      for (let x = 1; x < W; x++) g.fillRect(x * cs, 0, 1, c.height);
      for (let y = 1; y < H; y++) g.fillRect(0, y * cs, c.width, 1);
      this.drawWalls(g, s, 0, 0);
      this.floor = c;
      this.floorKey = key;
    }
    this.ctx.drawImage(this.floor, ox, oy);
  }

  /** Fill ring band r0..r1 (inclusive) of the board. */
  private ringBand(ctx: CanvasRenderingContext2D, ox: number, oy: number, W: number, H: number, r0: number, r1: number): void {
    const { cs } = this.layout;
    const n = r1 - r0 + 1;
    const x0 = ox + r0 * cs;
    const y0 = oy + r0 * cs;
    const w = (W - 2 * r0) * cs;
    const h = (H - 2 * r0) * cs;
    if (w <= 0 || h <= 0) return;
    ctx.fillRect(x0, y0, w, n * cs);
    ctx.fillRect(x0, y0 + h - n * cs, w, n * cs);
    ctx.fillRect(x0, y0 + n * cs, n * cs, h - 2 * n * cs);
    ctx.fillRect(x0 + w - n * cs, y0 + n * cs, n * cs, h - 2 * n * cs);
  }

  private drawWalls(ctx: CanvasRenderingContext2D, s: GameState, ox: number, oy: number): void {
    const { width: W, height: H } = s.config;
    const { cs } = this.layout;
    const t = this.theme;
    ctx.fillStyle = t.wall;
    this.ringBand(ctx, ox, oy, W, H, 0, s.inset);
    // Diagonal hatching on closed rings (not the permanent border) so they read as "arena closed".
    if (s.inset > 0) {
      ctx.save();
      ctx.beginPath();
      const a = cs;
      ctx.rect(ox + a, oy + a, (W - 2) * cs, (H - 2) * cs);
      ctx.rect(ox + (s.inset + 1) * cs, oy + (s.inset + 1) * cs, (W - 2 * (s.inset + 1)) * cs, (H - 2 * (s.inset + 1)) * cs);
      ctx.clip('evenodd');
      ctx.strokeStyle = t.wallHatch;
      ctx.lineWidth = Math.max(1, cs * 0.15);
      ctx.beginPath();
      for (let d = -H * cs; d < W * cs; d += cs * 0.7) {
        ctx.moveTo(ox + d, oy);
        ctx.lineTo(ox + d + H * cs, oy + H * cs);
      }
      ctx.stroke();
      ctx.restore();
    }
    // Inner edge highlight.
    const r = s.inset + 1;
    ctx.strokeStyle = t.wallEdge;
    ctx.lineWidth = Math.max(1, Math.round(cs * 0.1));
    const lw = ctx.lineWidth / 2;
    ctx.strokeRect(ox + r * cs - lw, oy + r * cs - lw, (W - 2 * r) * cs + lw * 2, (H - 2 * r) * cs + lw * 2);
  }

  private drawWallWarning(s: GameState, now: number): void {
    const { width: W, height: H } = s.config;
    const { ox, oy } = this.layout;
    const ctx = this.ctx;
    const t = this.theme;
    // Next ring warning: pulsing red band.
    const ticks = ticksUntilShrink(s);
    if (ticks !== null && s.phase === 'playing' && ticks <= WARN_SEC * s.config.tickRate) {
      const urgency = 1 - ticks / (WARN_SEC * s.config.tickRate);
      const pulse = 0.5 + 0.5 * Math.sin(now / (urgency > 0.6 ? 70 : 130));
      ctx.globalAlpha = 0.18 + 0.4 * pulse * (0.5 + urgency * 0.5);
      ctx.fillStyle = t.warn;
      this.ringBand(ctx, ox, oy, W, H, s.inset + 1, s.inset + 1);
      ctx.globalAlpha = 1;
    }
  }

  private drawTunnels(s: GameState, now: number): void {
    const { width: W } = s.config;
    const { cs, ox, oy } = this.layout;
    const ctx = this.ctx;
    s.tunnels.forEach((tn, i) => {
      const color = this.theme.tunnels[i % this.theme.tunnels.length]!;
      for (const cell of [tn.a, tn.b]) {
        const x = cell % W;
        const y = Math.floor(cell / W);
        const px = ox + x * cs;
        const py = oy + y * cs;
        if (!tn.open) {
          // Sealed: a faint coloured scar in the wall.
          ctx.globalAlpha = 0.35;
          ctx.fillStyle = color;
          ctx.fillRect(px + cs * 0.3, py + cs * 0.3, cs * 0.4, cs * 0.4);
          ctx.globalAlpha = 1;
          continue;
        }
        ctx.fillStyle = this.theme.floor;
        ctx.fillRect(px, py, cs, cs);
        // Glowing mouth: coloured frame on the two sides that touch the wall, plus chevrons pointing out.
        const vertical = x === 0 || x === W - 1; // gap in the left/right wall: opening runs horizontally
        ctx.fillStyle = color;
        const th = Math.max(2, Math.round(cs * 0.16));
        if (vertical) {
          ctx.fillRect(px, py - th, cs, th);
          ctx.fillRect(px, py + cs, cs, th);
        } else {
          ctx.fillRect(px - th, py, th, cs);
          ctx.fillRect(px + cs, py, th, cs);
        }
        const pulse = 0.55 + 0.45 * Math.sin(now / 220 + i);
        ctx.globalAlpha = 0.25 + 0.35 * pulse;
        ctx.fillRect(px, py, cs, cs);
        ctx.globalAlpha = 1;
        // Outward chevron.
        const out = x === 0 ? [-1, 0] : x === W - 1 ? [1, 0] : y === 0 ? [0, -1] : [0, 1];
        const cx = px + cs / 2;
        const cy = py + cs / 2;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.5, cs * 0.12);
        ctx.lineCap = 'round';
        ctx.beginPath();
        const k = cs * 0.22;
        ctx.moveTo(cx - out[0]! * k + out[1]! * k, cy - out[1]! * k + out[0]! * k);
        ctx.lineTo(cx + out[0]! * k, cy + out[1]! * k);
        ctx.lineTo(cx - out[0]! * k - out[1]! * k, cy - out[1]! * k - out[0]! * k);
        ctx.stroke();
      }
    });
  }

  private drawPickups(s: GameState, now: number): void {
    const { width: W } = s.config;
    const { cs, ox, oy } = this.layout;
    const ctx = this.ctx;
    const t = this.theme;
    const blinkTicks = 3 * s.config.tickRate;
    for (const p of s.pickups) {
      const cx = ox + ((p.cell % W) + 0.5) * cs;
      const cy = oy + (Math.floor(p.cell / W) + 0.5) * cs;
      if (p.ttl !== undefined && p.ttl < blinkTicks && Math.floor(now / 120) % 2 === 0) ctx.globalAlpha = 0.35;
      if (p.kind === 'food') {
        ctx.fillStyle = t.foodGlow;
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = t.food;
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.24, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'bigfood') {
        const pulse = 1 + 0.08 * Math.sin(now / 150 + p.cell);
        ctx.fillStyle = t.bigfood;
        ctx.globalAlpha *= 0.3;
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.55 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha /= 0.3;
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.36 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.beginPath();
        ctx.arc(cx - cs * 0.11, cy - cs * 0.11, cs * 0.09, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const bob = Math.sin(now / 260 + p.cell) * cs * 0.05;
        drawPowerBadge(ctx, t, p.kind, cx, cy + bob, cs * 0.92);
      }
      ctx.globalAlpha = 1;
    }
  }

  // ---- snakes -----------------------------------------------------------------------------

  private path(runs: Pt[][]): void {
    const { cs, ox, oy } = this.layout;
    const ctx = this.ctx;
    ctx.beginPath();
    for (const r of runs) {
      ctx.moveTo(ox + r[0]!.x * cs, oy + r[0]!.y * cs);
      if (r.length === 1) ctx.lineTo(ox + r[0]!.x * cs + 0.01, oy + r[0]!.y * cs);
      for (let i = 1; i < r.length; i++) ctx.lineTo(ox + r[i]!.x * cs, oy + r[i]!.y * cs);
    }
  }

  private drawSnake(sn: Snake, runs: Pt[][], head: Pt, now: number, dt: number): void {
    const { cs, ox, oy } = this.layout;
    const ctx = this.ctx;
    const t = this.theme;
    const col = snakeColors(t, sn.id);
    let alpha = 1;
    if (hasEffect(sn, 'ghost')) alpha = 0.42;
    if (sn.invulnerable > 0 && Math.floor(now / 110) % 2 === 0) alpha *= 0.3;
    const fast = hasEffect(sn, 'speed');

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = alpha;
    if (fast) {
      // Speed trail: a wide soft glow along the body.
      ctx.globalAlpha = alpha * 0.28;
      ctx.strokeStyle = col.light;
      ctx.lineWidth = cs * 1.25;
      this.path(runs);
      ctx.stroke();
      ctx.globalAlpha = alpha;
      if (Math.random() < dt * 40) this.fx.burst(head.x, head.y, col.light, 1, 1.5, 0.14, 0.35);
    }
    ctx.strokeStyle = col.dark;
    ctx.lineWidth = cs * t.outlineWidth;
    this.path(runs);
    ctx.stroke();
    ctx.strokeStyle = col.body;
    ctx.lineWidth = cs * t.bodyWidth;
    ctx.stroke();
    ctx.strokeStyle = col.light;
    ctx.globalAlpha = alpha * 0.35;
    ctx.lineWidth = cs * 0.16;
    ctx.stroke();
    ctx.globalAlpha = alpha;

    // Head with eyes looking along the direction of travel.
    const hx = ox + head.x * cs;
    const hy = oy + head.y * cs;
    const nxt = runs[0]?.[1];
    let dx = [0, 1, 0, -1][sn.dir]!;
    let dy = [-1, 0, 1, 0][sn.dir]!;
    if (nxt) {
      const ex = head.x - nxt.x;
      const ey = head.y - nxt.y;
      const len = Math.hypot(ex, ey);
      if (len > 0.05 && len < 1.6) {
        dx = ex / len;
        dy = ey / len;
      }
    }
    ctx.fillStyle = col.dark;
    ctx.beginPath();
    ctx.arc(hx, hy, cs * (t.headRadius + 0.06), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = col.body;
    ctx.beginPath();
    ctx.arc(hx, hy, cs * t.headRadius, 0, Math.PI * 2);
    ctx.fill();
    const px = -dy;
    const py = dx;
    for (const side of [-1, 1]) {
      const ex = hx + dx * cs * 0.12 + px * side * cs * 0.2;
      const ey = hy + dy * cs * 0.12 + py * side * cs * 0.2;
      ctx.fillStyle = t.eyeWhite;
      ctx.beginPath();
      ctx.arc(ex, ey, cs * 0.13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = t.pupil;
      ctx.beginPath();
      ctx.arc(ex + dx * cs * 0.05, ey + dy * cs * 0.05, cs * 0.07, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawMagnet(head: Pt, id: PlayerId, now: number): void {
    const { cs, ox, oy } = this.layout;
    const ctx = this.ctx;
    const col = this.theme.power.magnet;
    const r = (TUNING.MAGNET_RADIUS + 0.5) * cs;
    const x = ox + head.x * cs;
    const y = oy + head.y * cs;
    ctx.save();
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.45;
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(1, cs * 0.08);
    ctx.setLineDash([cs * 0.5, cs * 0.4]);
    ctx.lineDashOffset = -now / 40 + id * 7;
    ctx.stroke();
    ctx.restore();
  }

  private drawTag(sn: Snake, head: Pt, you: boolean): void {
    const { cs, ox, oy, dpr } = this.layout;
    const ctx = this.ctx;
    const t = this.theme;
    const px = Math.max(10 * dpr, Math.min(cs * 0.62, 14 * dpr));
    ctx.font = font(t, px);
    const label = you ? `${sn.name} (you)` : sn.name;
    const tk = `${px}|${label}`;
    let tw = this.tagWidths.get(tk);
    if (tw === undefined) {
      if (this.tagWidths.size > 64) this.tagWidths.clear();
      tw = ctx.measureText(label).width;
      this.tagWidths.set(tk, tw);
    }
    const w = tw + px * 0.9;
    const h = px * 1.45;
    let x = ox + head.x * cs - w / 2;
    let y = oy + head.y * cs - cs * 0.75 - h;
    x = Math.max(2, Math.min(this.canvas.width - w - 2, x));
    if (y < 2) y = oy + head.y * cs + cs * 0.75;
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = t.tagBg;
    roundRect(ctx, x, y, w, h, h / 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = snakeColors(t, sn.id).light;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2 + px * 0.04);
  }

  // ---- effects ----------------------------------------------------------------------------

  /** Centre of a cell in board units. */
  cellPt(s: GameState, cell: number): Pt {
    const W = s.config.width;
    return { x: (cell % W) + 0.5, y: Math.floor(cell / W) + 0.5 };
  }
}
