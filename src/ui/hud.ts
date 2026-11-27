/** In-game DOM HUD: timer, per-player chips (length, lives, effects), centre overlay. */
import type { GameState, PlayerId, Snake } from '../engine/types';
import { formatTime } from '../game/setup';
import { powerIconUrl } from '../render/icons';
import { DEFAULT_THEME, snakeColors } from '../render/theme';
import { h } from './dom';

export class Hud {
  readonly top: HTMLElement;
  readonly players: HTMLElement;
  readonly center: HTMLElement;
  readonly left: HTMLElement;
  readonly right: HTMLElement;
  private timer: HTMLElement;
  private chips = new Map<PlayerId, { el: HTMLElement; key: string }>();
  private centerKey = '';

  constructor(private local: ReadonlySet<PlayerId>) {
    this.timer = h('div', { class: 'hud-timer', text: '0:00' });
    this.left = h('div', { class: 'hud-side left' });
    this.right = h('div', { class: 'hud-side right' });
    this.top = h('div', { class: 'hud-top' }, this.left, this.timer, this.right);
    this.players = h('div', { class: 'hud-players' });
    this.center = h('div', { class: 'hud-center', attrs: { 'aria-live': 'assertive' } });
  }

  /** Forget per-player chips (new match, possibly with different players). */
  reset(): void {
    this.chips.clear();
    this.players.replaceChildren();
  }

  update(s: GameState, goUntil: number, now: number): void {
    const rate = s.config.tickRate;
    const secs = s.phase === 'countdown' ? s.config.timeLimitSec : s.timeLeft / rate;
    const t = formatTime(secs);
    if (this.timer.textContent !== t) this.timer.textContent = t;
    this.timer.classList.toggle('low', s.phase === 'playing' && secs <= 10);

    for (const sn of s.snakes) this.updateChip(sn, s);

    // Centre overlay: countdown number, GO!, or my respawn state.
    let text = '';
    let cls = '';
    if (s.phase === 'countdown') {
      text = String(Math.max(1, Math.ceil(s.countdown / rate)));
      cls = 'count';
    } else if (now < goUntil) {
      text = 'GO!';
      cls = 'count go';
    } else if (s.phase === 'playing' && this.local.size === 1) {
      const me = s.snakes.find((x) => this.local.has(x.id));
      if (me && !me.alive) {
        if (me.respawnIn > 0) text = `Respawning in ${Math.ceil(me.respawnIn / rate)}…`;
        else text = 'You are out — spectating';
        cls = 'note';
      }
    }
    const key = `${cls}|${text}`;
    if (key !== this.centerKey) {
      this.centerKey = key;
      this.center.className = `hud-center ${cls}`;
      this.center.replaceChildren(text ? h('span', { text }) : '');
      if (cls.startsWith('count')) {
        // restart the pop animation
        void this.center.offsetWidth;
        this.center.classList.add('pop');
      }
    }
  }

  private updateChip(sn: Snake, s: GameState): void {
    const rate = s.config.tickRate;
    const out = !sn.alive && sn.respawnIn === 0;
    const effects = sn.effects.map((e) => `${e.kind}:${Math.ceil(e.ticksLeft / rate)}`).join(',');
    const key = `${sn.name}|${sn.body.length}|${sn.livesLeft}|${sn.alive}|${out}|${effects}|${sn.kills}`;
    let chip = this.chips.get(sn.id);
    if (chip && chip.key === key) return;
    if (!chip) {
      chip = { el: h('div', { class: 'chip' }), key: '' };
      chip.el.style.setProperty('--c', snakeColors(DEFAULT_THEME, sn.id).body);
      this.chips.set(sn.id, chip);
      this.players.append(chip.el);
    }
    chip.key = key;
    chip.el.classList.toggle('me', this.local.has(sn.id));
    chip.el.classList.toggle('out', out);
    chip.el.classList.toggle('dead', !sn.alive && !out);
    const lives = out ? h('span', { class: 'lives', text: 'OUT' }) : h('span', { class: 'lives', text: '♥'.repeat(Math.min(sn.livesLeft, 5)) + (sn.livesLeft > 5 ? `+${sn.livesLeft - 5}` : ''), attrs: { title: `${sn.livesLeft} respawns left` } });
    const fx = h(
      'span',
      { class: 'fx' },
      ...sn.effects.map((e) =>
        h('span', { class: 'fx-item', attrs: { title: e.kind } }, h('img', { attrs: { src: powerIconUrl(e.kind), alt: e.kind } }), String(Math.ceil(e.ticksLeft / rate))),
      ),
    );
    chip.el.replaceChildren(
      h('i', { class: 'dot' }),
      h('span', { class: 'name', text: sn.name }),
      h('b', { class: 'len', text: String(sn.body.length || '–'), attrs: { title: 'Length' } }),
      lives,
      fx,
    );
  }
}
