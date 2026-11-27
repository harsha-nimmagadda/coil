/**
 * Game screen controller: one loop for every mode.
 *   offline / host: a LocalSim steps the engine on a fixed timestep (host also broadcasts snapshots).
 *   guest: a GuestFeed holds host snapshots; inputs go straight to the host.
 * Renders with interpolation every animation frame, routes keyboard/touch input, turns game events into
 * sound, particles and toasts, and reports the end of the match.
 */
import { ticksUntilShrink } from '../engine';
import type { Dir, GameEvent, GameState, PlayerId, PowerKind } from '../engine/types';
import type { GuestSession } from '../net/api';
import { sfx } from '../audio/sfx';
import { attachKeyboard } from '../input/keyboard';
import { attachSwipe } from '../input/swipe';
import { createDpad } from '../input/dpad';
import type { KeyScheme } from '../input/keys';
import { Renderer } from '../render/renderer';
import { DEFAULT_THEME, snakeColors } from '../render/theme';
import { powerIconUrl } from '../render/icons';
import type { ChatPanel } from '../ui/chat';
import { h } from '../ui/dom';
import { Hud } from '../ui/hud';
import { toast } from '../ui/toast';
import { GuestFeed } from './guestFeed';
import { PERF_ENABLED, PerfMeter } from './perf';
import { LocalSim } from './sim';

export type GameMode = 'offline' | 'host' | 'guest';

export interface ControllerOptions {
  mode: GameMode;
  mount: HTMLElement;
  sim?: LocalSim;
  feed?: GuestFeed;
  guest?: GuestSession;
  /** Which player each input source steers (null = unused). */
  controls: { wasd: PlayerId | null; arrows: PlayerId | null; touch: PlayerId | null };
  dpad: boolean;
  chat?: ChatPanel | null;
  /** Match over (called once, shortly after the final tick so the last moment is visible). */
  onOver(state: GameState): void;
  /** Offline pause key / button. */
  onPause?(): void;
  /** Leave button (top-left). */
  onLeave(): void;
}

const POWER_NAMES: Record<PowerKind, string> = { speed: 'Speed', ghost: 'Ghost', magnet: 'Magnet', shrink: 'Shrink' };
const OVER_DELAY_MS = 1300;
const WARN_SEC = 3;

export class GameController {
  readonly el: HTMLElement;
  readonly renderer: Renderer;
  private hud: Hud;
  private stage: HTMLElement;
  private raf = 0;
  private last = 0;
  private detach: (() => void)[] = [];
  private local: Set<PlayerId>;
  private goUntil = 0;
  private overFired = false;
  private warnedRing = -1;
  private hiddenTimer: ReturnType<typeof setInterval> | null = null;
  private perf: PerfMeter;
  private chatBadge: HTMLElement | null = null;
  private pauseBtn: HTMLButtonElement | null = null;
  destroyed = false;

  constructor(private o: ControllerOptions) {
    const { controls } = o;
    this.local = new Set([controls.wasd, controls.arrows, controls.touch].filter((x): x is PlayerId => x !== null));
    const canvas = h('canvas', { class: 'board' });
    this.renderer = new Renderer(canvas);
    this.perf = new PerfMeter(document.body);
    this.hud = new Hud(this.local);
    this.stage = h('div', { class: 'stage' }, canvas, this.hud.center);
    this.el = h('div', { class: 'screen game-screen' }, this.hud.top, this.hud.players, this.stage);
    if (o.dpad && controls.touch !== null) {
      const t = controls.touch;
      this.el.append(h('div', { class: 'dpad-wrap' }, createDpad((d) => this.press(t, d))));
      this.el.classList.add('with-dpad');
    }

    // HUD buttons.
    const leave = h('button', { class: 'icon-btn', text: '✕', attrs: { type: 'button', 'aria-label': 'Leave match', title: 'Leave' }, on: { click: () => o.onLeave() } });
    this.hud.left.append(leave);
    if (o.mode === 'offline' && o.onPause) {
      this.pauseBtn = h('button', { class: 'icon-btn', text: '❚❚', attrs: { type: 'button', 'aria-label': 'Pause', title: 'Pause (Space)' }, on: { click: () => o.onPause?.() } });
      this.hud.left.append(this.pauseBtn);
    }
    const mute = h('button', { class: 'icon-btn', attrs: { type: 'button', 'aria-label': 'Sound' } });
    const syncMute = () => {
      mute.textContent = sfx.muted ? '🔇' : '🔊';
      mute.title = sfx.muted ? 'Unmute' : 'Mute';
    };
    syncMute();
    mute.addEventListener('click', () => {
      sfx.setMuted(!sfx.muted);
      syncMute();
    });
    if (o.chat) {
      const chat = o.chat;
      this.chatBadge = h('span', { class: 'badge-count', attrs: { hidden: '' } });
      const chatBtn = h('button', { class: 'icon-btn', attrs: { type: 'button', 'aria-label': 'Chat', title: 'Chat (Enter)' }, on: { click: () => chat.setOpen(!chat.open) } }, '💬', this.chatBadge);
      this.hud.right.append(chatBtn);
      chat.setMode('game');
      chat.onUnread = (n) => {
        if (!this.chatBadge) return;
        this.chatBadge.hidden = n === 0;
        this.chatBadge.textContent = String(n);
      };
      this.el.append(chat.el);
    }
    this.hud.right.append(mute);
  }

  get state(): GameState {
    return this.o.sim ? this.o.sim.state : this.o.feed!.state;
  }

  start(): void {
    this.o.mount.replaceChildren(this.el);
    const o = this.o;
    this.detach.push(
      attachKeyboard({
        dir: (scheme: KeyScheme, d: Dir) => {
          const id = o.controls[scheme];
          if (id !== null) this.press(id, d);
        },
        pause: o.mode === 'offline' ? () => o.onPause?.() : undefined,
        enter: o.chat ? () => o.chat?.focus() : undefined,
      }),
    );
    if (o.controls.touch !== null) {
      const t = o.controls.touch;
      this.detach.push(attachSwipe(this.stage, (d) => this.press(t, d)));
    }
    const onVis = () => this.visibility();
    document.addEventListener('visibilitychange', onVis);
    this.detach.push(() => document.removeEventListener('visibilitychange', onVis));
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    if (o.mode === 'host') {
      // The host is authoritative: never let rAF throttling (covered/unfocused/background windows)
      // stall the match for guests. rAF still drives drawing; this timer guarantees ticks.
      this.hiddenTimer = setInterval(() => this.tickSim(performance.now()), 25);
    }
  }

  /** A direction press from a local input source. */
  press(id: PlayerId, d: Dir): void {
    if (this.o.sim) this.o.sim.press(id, d);
    else this.o.guest?.sendInput([d]);
  }

  setPaused(p: boolean): void {
    if (this.o.sim && this.o.mode === 'offline') {
      this.o.sim.paused = p;
      this.last = performance.now();
    }
  }

  get paused(): boolean {
    return !!this.o.sim?.paused;
  }

  /** Guest: a snapshot arrived. */
  snapshot(state: GameState, events: GameEvent[]): void {
    const feed = this.o.feed;
    if (!feed) return;
    // Buffered: events fire from frame() when playback reaches this snapshot.
    feed.push(state, performance.now(), events);
  }

  /** Start a new match in this controller (rematch). */
  restart(state: GameState): void {
    if (this.o.sim) this.o.sim.reset(state);
    else if (this.o.feed) this.o.feed = new GuestFeed(state, performance.now());
    this.overFired = false;
    this.warnedRing = -1;
    this.renderer.fx.clear();
    this.hud.reset();
    this.goUntil = 0;
    this.last = performance.now();
  }

  private visibility(): void {
    const sim = this.o.sim;
    if (!sim) return;
    if (document.hidden) {
      if (this.o.mode === 'offline') {
        if (!sim.paused && sim.state.phase !== 'over') this.o.onPause?.();
      }
    }
  }

  private tickSim(now: number): void {
    const sim = this.o.sim;
    if (!sim) return;
    const before = sim.state;
    // rAF timestamps can be slightly older than the timer's performance.now(); never step backwards.
    if (now <= this.last) return;
    const events = sim.advance(now - this.last);
    this.last = now;
    if (events.length) this.handleEvents(events, before, sim.state);
  }

  private frame = (now: number) => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.frame);
    let prev: GameState;
    let state: GameState;
    let alpha: number;
    if (this.o.sim) {
      this.tickSim(now);
      prev = this.o.sim.prev;
      state = this.o.sim.state;
      alpha = this.o.sim.alpha;
    } else {
      const f = this.o.feed!;
      for (const fe of f.update(now)) this.handleEvents(fe.events, fe.before, fe.after);
      prev = f.prev;
      state = f.state;
      alpha = f.alpha;
    }
    const t0 = PERF_ENABLED ? performance.now() : 0;
    this.renderer.render({ prev, state, alpha, now, local: this.local });
    if (PERF_ENABLED) {
      const feed = this.o.feed;
      this.perf.frame(now, performance.now() - t0, feed ? () => `buffer ${feed.delay.toFixed(0)} ms  behind ${feed.latest.tick - feed.state.tick} t` : undefined);
    }
    this.hud.update(state, this.goUntil, now);
    this.shrinkWarning(state);
    if (state.phase === 'over' && !this.overFired) {
      this.overFired = true;
      setTimeout(() => {
        if (!this.destroyed) this.o.onOver(this.state);
      }, OVER_DELAY_MS);
    }
  };

  private shrinkWarning(s: GameState): void {
    if (s.phase !== 'playing') return;
    const t = ticksUntilShrink(s);
    if (t === null || t > WARN_SEC * s.config.tickRate) return;
    if (this.warnedRing === s.inset) return;
    this.warnedRing = s.inset;
    toast('Arena shrinking!', { color: DEFAULT_THEME.warn });
    sfx.play('shrink');
  }

  private name(s: GameState, id: PlayerId | undefined): string {
    if (id === undefined) return '?';
    if (this.local.size === 1 && this.local.has(id)) return 'You';
    return s.snakes.find((x) => x.id === id)?.name ?? `P${id + 1}`;
  }

  /** Sounds, particles and toasts. `before` is the state before these events (for body positions). */
  handleEvents(events: GameEvent[], before: GameState, after: GameState): void {
    const fx = this.renderer.fx;
    const W = after.config.width;
    const pt = (cell: number) => ({ x: (cell % W) + 0.5, y: Math.floor(cell / W) + 0.5 });
    const vol = (id: PlayerId) => (this.local.has(id) ? 1 : 0.35);
    const col = (id: PlayerId) => snakeColors(DEFAULT_THEME, id);
    for (const e of events) {
      switch (e.type) {
        case 'eat': {
          const p = pt(e.cell);
          if (e.kind === 'food') {
            fx.burst(p.x, p.y, DEFAULT_THEME.food, 6, 3, 0.14, 0.4);
            sfx.play('eat', vol(e.id));
          } else if (e.kind === 'bigfood') {
            fx.burst(p.x, p.y, DEFAULT_THEME.bigfood, 14, 5, 0.2, 0.55);
            fx.ring(p.x, p.y, DEFAULT_THEME.bigfood, 1.4);
            sfx.play('bigfood', vol(e.id));
          } else {
            fx.ring(p.x, p.y, DEFAULT_THEME.power[e.kind], 2.2, 0.6);
          }
          break;
        }
        case 'power': {
          sfx.play('power', vol(e.id));
          const who = this.name(after, e.id);
          const text = e.kind === 'shrink' ? `${who} shrank everyone!` : `${who} got ${POWER_NAMES[e.kind]}`;
          toast(text, { color: col(e.id).body, icon: powerIconUrl(e.kind) });
          break;
        }
        case 'death': {
          const prevSn = before.snakes.find((x) => x.id === e.id);
          const c = col(e.id);
          const cells = prevSn?.body.length ? prevSn.body : [e.cell];
          cells.forEach((cell, i) => {
            if (i % 2) return;
            const p = pt(cell);
            fx.burst(p.x, p.y, i === 0 ? c.light : c.body, i === 0 ? 14 : 3, i === 0 ? 7 : 3, 0.22, 0.8);
          });
          const hp = pt(cells[0]!);
          fx.ring(hp.x, hp.y, c.body, 2.5, 0.6);
          sfx.play('death', this.local.has(e.id) ? 1 : 0.5);
          if (e.killer !== undefined && e.killer !== e.id) {
            const verb = e.cause === 'head-on' ? 'collided head-on with' : 'cut off';
            toast(e.cause === 'head-on' ? `${this.name(after, e.id)} ${verb} ${this.name(after, e.killer)}` : `${this.name(after, e.killer)} ${verb} ${this.name(after, e.id)}`, { color: col(e.killer).body });
          } else if (this.local.has(e.id)) {
            const why = { wall: 'hit a wall', self: 'bit yourself', starved: 'starved', arena: 'were crushed by the arena', snake: 'crashed', 'head-on': 'crashed head-on' }[e.cause];
            toast(this.local.size === 1 ? `You ${why}` : `${this.name(after, e.id)} died`, { color: c.body });
          }
          break;
        }
        case 'respawn': {
          const sn = after.snakes.find((x) => x.id === e.id);
          if (sn?.body.length) {
            const p = pt(sn.body[0]!);
            fx.ring(p.x, p.y, col(e.id).light, 1.8, 0.6);
          }
          if (this.local.has(e.id)) sfx.play('respawn');
          break;
        }
        case 'out':
          toast(`${this.name(after, e.id)} ${this.local.size === 1 && this.local.has(e.id) ? 'are' : 'is'} out!`, { color: col(e.id).body });
          break;
        case 'tunnel': {
          const tn = after.tunnels.findIndex((t) => t.a === e.to || t.b === e.to);
          const color = DEFAULT_THEME.tunnels[Math.max(0, tn) % DEFAULT_THEME.tunnels.length]!;
          const a = pt(e.to);
          fx.ring(a.x, a.y, color, 1.2, 0.4);
          sfx.play('tunnel', vol(e.id) * 0.8);
          break;
        }
        case 'shrink-arena':
          sfx.play('shrink', 0.6);
          break;
        case 'countdown':
          sfx.play('beep');
          break;
        case 'start':
          this.goUntil = performance.now() + 700;
          sfx.play('start');
          break;
        case 'over': {
          const w = e.result.winner;
          const iWon = w !== null && this.local.has(w);
          sfx.play(iWon || (this.local.size !== 1 && w !== null) ? 'win' : 'lose');
          break;
        }
      }
    }
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    if (this.hiddenTimer) clearInterval(this.hiddenTimer);
    for (const d of this.detach.splice(0)) d();
    if (this.o.chat) this.o.chat.onUnread = null;
    this.renderer.dispose();
    this.perf.dispose();
    this.el.remove();
  }
}
