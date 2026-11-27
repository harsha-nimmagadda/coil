/** Code-drawn pickup icons. Each draws centred at (cx, cy) inside a box of side `s`. */
import type { PowerKind } from '../engine/types';
import { DEFAULT_THEME, type Theme } from './theme';

export function drawPowerGlyph(ctx: CanvasRenderingContext2D, kind: PowerKind, cx: number, cy: number, s: number, color: string): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s / 20, s / 20); // glyphs are authored in a 20x20 box centred on 0,0
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  switch (kind) {
    case 'speed': // lightning bolt
      ctx.moveTo(2, -9);
      ctx.lineTo(-6, 1);
      ctx.lineTo(-0.5, 1);
      ctx.lineTo(-2, 9);
      ctx.lineTo(6, -2);
      ctx.lineTo(0.5, -2);
      ctx.closePath();
      ctx.fill();
      break;
    case 'ghost': {
      ctx.moveTo(-7, 8);
      ctx.lineTo(-7, -1);
      ctx.arc(0, -1, 7, Math.PI, 0);
      ctx.lineTo(7, 8);
      ctx.lineTo(4.7, 5.5);
      ctx.lineTo(2.3, 8);
      ctx.lineTo(0, 5.5);
      ctx.lineTo(-2.3, 8);
      ctx.lineTo(-4.7, 5.5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = DEFAULT_THEME.powerBg;
      ctx.beginPath();
      ctx.arc(-2.6, -1, 1.6, 0, Math.PI * 2);
      ctx.arc(2.6, -1, 1.6, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'magnet':
      ctx.lineWidth = 4.2;
      ctx.lineCap = 'butt';
      ctx.moveTo(-5.5, -8);
      ctx.lineTo(-5.5, 1);
      ctx.arc(0, 1, 5.5, Math.PI, 0, true);
      ctx.lineTo(5.5, -8);
      ctx.stroke();
      ctx.fillStyle = '#e9edf7';
      ctx.fillRect(-7.6, -9, 4.2, 3.2);
      ctx.fillRect(3.4, -9, 4.2, 3.2);
      break;
    case 'shrink': // four arrows pointing in
      ctx.lineWidth = 2.6;
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI) / 2);
        ctx.beginPath();
        ctx.moveTo(-7.5, -7.5);
        ctx.lineTo(-2.5, -2.5);
        ctx.moveTo(-2.5, -6.5);
        ctx.lineTo(-2.5, -2.5);
        ctx.lineTo(-6.5, -2.5);
        ctx.stroke();
        ctx.restore();
      }
      break;
  }
  ctx.restore();
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** A power-up badge (rounded tile + glyph). */
export function drawPowerBadge(ctx: CanvasRenderingContext2D, theme: Theme, kind: PowerKind, cx: number, cy: number, s: number): void {
  const color = theme.power[kind];
  ctx.fillStyle = theme.powerBg;
  roundRect(ctx, cx - s / 2, cy - s / 2, s, s, s * 0.24);
  ctx.fill();
  ctx.lineWidth = Math.max(1, s * 0.08);
  ctx.strokeStyle = color;
  ctx.stroke();
  drawPowerGlyph(ctx, kind, cx, cy, s * 0.72, color);
}

const iconCache = new Map<string, string>();

/** PNG data URL of a power-up glyph for DOM use (HUD chips, toasts). */
export function powerIconUrl(kind: PowerKind, theme: Theme = DEFAULT_THEME, px = 40): string {
  const key = `${kind}:${px}`;
  const hit = iconCache.get(key);
  if (hit) return hit;
  if (typeof document === 'undefined') return '';
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  drawPowerGlyph(ctx, kind, px / 2, px / 2, px * 0.9, theme.power[kind]);
  const url = c.toDataURL();
  iconCache.set(key, url);
  return url;
}
