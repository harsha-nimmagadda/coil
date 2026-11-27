/**
 * Optional performance overlay: add `?debug` to the URL (or `#...&debug`). Shows frames per second, worst frame gap,
 * time spent in render() and, for guests, the jitter-buffer delay. Cheap when off (one boolean check per frame).
 */
export const PERF_ENABLED = /[?&#]debug\b/.test(location.search + location.hash);

export class PerfMeter {
  private el: HTMLElement | null = null;
  private frames = 0;
  private renderMs = 0;
  private renderMax = 0;
  private gapMax = 0;
  private last = 0;
  private since = 0;

  constructor(parent: HTMLElement) {
    if (!PERF_ENABLED) return;
    this.el = document.createElement('div');
    this.el.style.cssText =
      'position:fixed;left:6px;bottom:6px;z-index:40;padding:4px 7px;border-radius:6px;background:rgba(0,0,0,.7);color:#9f9;font:11px/1.3 ui-monospace,monospace;white-space:pre;pointer-events:none';
    parent.append(this.el);
  }

  /** Call once per frame with rAF time and how long render took. `extra` is appended (e.g. guest delay). */
  frame(now: number, renderMs: number, extra?: () => string): void {
    if (!this.el) return;
    if (this.last) this.gapMax = Math.max(this.gapMax, now - this.last);
    this.last = now;
    this.frames++;
    this.renderMs += renderMs;
    this.renderMax = Math.max(this.renderMax, renderMs);
    if (!this.since) this.since = now;
    const span = now - this.since;
    if (span >= 1000) {
      const fps = (this.frames * 1000) / span;
      this.el.textContent =
        `${fps.toFixed(0)} fps  worst gap ${this.gapMax.toFixed(0)} ms\n` +
        `render avg ${(this.renderMs / this.frames).toFixed(2)} max ${this.renderMax.toFixed(1)} ms\n` +
        `dpr ${Math.min(2, devicePixelRatio).toFixed(2)}${extra ? '  ' + extra() : ''}`;
      this.frames = 0;
      this.renderMs = 0;
      this.renderMax = 0;
      this.gapMax = 0;
      this.since = now;
    }
  }

  dispose(): void {
    this.el?.remove();
  }
}
