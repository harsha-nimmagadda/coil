/** Named game sounds built from the synth. Mute state is saved. */
import { readStore, writeStore } from '../ui/storage';
import { Synth } from './synth';

export type SfxName =
  | 'eat'
  | 'bigfood'
  | 'power'
  | 'death'
  | 'respawn'
  | 'beep'
  | 'start'
  | 'tunnel'
  | 'shrink'
  | 'win'
  | 'lose'
  | 'click';

const MUTE_KEY = 'coil.muted';

export class Sfx {
  readonly synth = new Synth();
  private _muted = readStore(MUTE_KEY) === '1';
  private lastAt = new Map<SfxName, number>();
  onMuteChange: ((m: boolean) => void) | null = null;

  get muted(): boolean {
    return this._muted;
  }

  setMuted(m: boolean): void {
    this._muted = m;
    writeStore(MUTE_KEY, m ? '1' : '0');
    this.onMuteChange?.(m);
  }

  /** `vol` scales the sound (e.g. quieter for other players' snakes). */
  play(name: SfxName, vol = 1): void {
    if (this._muted || !this.synth.ready) return;
    // The same sound more than once within 30 ms is just louder noise: skip.
    const now = performance.now();
    if (now - (this.lastAt.get(name) ?? -1e9) < 30) return;
    this.lastAt.set(name, now);
    const s = this.synth;
    const v = (g: number) => g * vol;
    switch (name) {
      case 'eat':
        s.tone({ freq: 520, to: 880, type: 'square', dur: 0.07, gain: v(0.12) });
        break;
      case 'bigfood':
        s.tone({ freq: 523, type: 'square', dur: 0.08, gain: v(0.13) });
        s.tone({ freq: 659, type: 'square', dur: 0.08, gain: v(0.13), at: 0.06 });
        s.tone({ freq: 1046, type: 'square', dur: 0.12, gain: v(0.13), at: 0.12 });
        break;
      case 'power':
        s.tone({ freq: 300, to: 1400, type: 'triangle', dur: 0.25, gain: v(0.25) });
        s.tone({ freq: 600, to: 2000, type: 'sine', dur: 0.25, gain: v(0.1), at: 0.05 });
        break;
      case 'death':
        s.noise({ dur: 0.35, gain: v(0.35), freq: 900, to: 120, q: 0.7 });
        s.tone({ freq: 320, to: 50, type: 'sawtooth', dur: 0.4, gain: v(0.18) });
        break;
      case 'respawn':
        s.tone({ freq: 392, type: 'triangle', dur: 0.1, gain: v(0.18) });
        s.tone({ freq: 587, type: 'triangle', dur: 0.14, gain: v(0.18), at: 0.08 });
        break;
      case 'beep':
        s.tone({ freq: 440, type: 'square', dur: 0.14, gain: v(0.14) });
        break;
      case 'start':
        s.tone({ freq: 880, type: 'square', dur: 0.3, gain: v(0.16) });
        break;
      case 'tunnel':
        s.noise({ dur: 0.22, gain: v(0.22), freq: 400, to: 3000, q: 2 });
        break;
      case 'shrink':
        s.tone({ freq: 110, type: 'sawtooth', dur: 0.18, gain: v(0.2) });
        s.tone({ freq: 104, type: 'sawtooth', dur: 0.22, gain: v(0.2), at: 0.22 });
        break;
      case 'win':
        [523, 659, 784, 1046].forEach((f, i) => s.tone({ freq: f, type: 'triangle', dur: 0.22, gain: v(0.2), at: i * 0.11 }));
        break;
      case 'lose':
        [392, 330, 262].forEach((f, i) => s.tone({ freq: f, type: 'triangle', dur: 0.28, gain: v(0.2), at: i * 0.16 }));
        break;
      case 'click':
        s.tone({ freq: 1200, type: 'sine', dur: 0.03, gain: v(0.06) });
        break;
    }
  }
}

export const sfx = new Sfx();
