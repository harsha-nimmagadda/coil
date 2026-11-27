/** Screen flow: home, offline matches, and entry points to online rooms. */
import { parseState } from '../engine';
import type { BotLevel } from '../ai';
import { hostGame, joinGame, NetError, normalizeCode } from '../net';
import { sfx } from '../audio/sfx';
import { GameController } from '../game/controller';
import { LocalSim } from '../game/sim';
import { BOT_LEVELS, newMatch, offlinePlan, type OfflineSetup } from '../game/setup';
import { DEFAULT_THEME } from '../render/theme';
import { closeAllModals, confirmDialog, openModal, type ModalHandle } from './dialog';
import { h } from './dom';
import { Installer } from './install';
import { OnlineRoom } from './online';
import { displayName, loadPrefs, savePrefs, type Prefs } from './prefs';
import { showResults } from './results';
import { settingsForm, settingsSummary } from './settingsForm';
import { clearToasts } from './toast';
import { segmented, toggle } from './widgets';

const LEVEL_TEXT: Record<BotLevel, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

export class App {
  prefs: Prefs = loadPrefs();
  private game: GameController | null = null;
  private room: OnlineRoom | null = null;
  private installer = new Installer();

  constructor(readonly root: HTMLElement) {}

  save(): void {
    savePrefs(this.prefs);
  }

  /** Tear down whatever is running (game, room) and show the home screen. */
  home(): void {
    closeAllModals();
    clearToasts();
    this.game?.destroy();
    this.game = null;
    this.room?.dispose();
    this.room = null;
    this.renderHome();
  }

  private renderHome(): void {
    const name = h('input', {
      class: 'name-input',
      attrs: { type: 'text', maxlength: '20', placeholder: 'Your name', autocomplete: 'nickname', 'aria-label': 'Your name', enterkeyhint: 'done' },
    });
    name.value = this.prefs.name;
    name.addEventListener('input', () => {
      this.prefs.name = name.value.slice(0, 20);
      this.save();
    });
    const big = (text: string, sub: string, onClick: () => void, cls = '') =>
      h('button', { class: `btn big ${cls}`, attrs: { type: 'button' }, on: { click: onClick } }, h('span', { class: 'big-main', text }), h('span', { class: 'big-sub', text: sub }));

    const install = h('button', { class: 'btn small', text: '⤓ Install app', attrs: { type: 'button', hidden: '' }, on: { click: () => void this.installer.prompt() } });
    const syncInstall = () => (install.hidden = !this.installer.canInstall);
    this.installer.onChange = syncInstall;
    syncInstall();
    const mute = h('button', { class: 'btn small', attrs: { type: 'button' } });
    const syncMute = () => (mute.textContent = sfx.muted ? '🔇 Sound off' : '🔊 Sound on');
    syncMute();
    mute.addEventListener('click', () => {
      sfx.setMuted(!sfx.muted);
      syncMute();
    });

    const screen = h(
      'div',
      { class: 'screen home' },
      h('div', { class: 'logo-wrap' }, logoSvg(), h('h1', { class: 'logo', text: 'Coil' }), h('p', { class: 'tagline', text: 'Multiplayer snake. Eat, grow, cut them off.' })),
      h('label', { class: 'field name-field' }, h('span', { class: 'field-label', text: 'Name' }), name),
      h(
        'div',
        { class: 'menu' },
        big('Play vs bots', 'Solo against 1–3 bots', () => this.botsDialog(), 'primary'),
        big('Local 2 players', 'Same keyboard: WASD + arrows', () => this.localDialog()),
        big('Host online', 'Invite friends with a code', () => void this.hostOnline()),
        big('Join online', 'Enter a room code', () => this.joinDialog()),
      ),
      h('div', { class: 'home-row' }, h('button', { class: 'btn small', text: '⚙ Settings', attrs: { type: 'button' }, on: { click: () => this.settingsDialog() } }), mute, install),
      h('p', { class: 'help', text: 'Arrows / WASD or swipe to steer · Space pauses (offline) · Enter to chat (online)' }),
    );
    this.root.replaceChildren(screen);
  }

  // ---- dialogs ----------------------------------------------------------------------------

  settingsDialog(): void {
    const p = this.prefs;
    const m = openModal({
      title: 'Settings',
      body: [
        h('h3', { class: 'sub', text: 'Match (offline and when hosting)' }),
        settingsForm(
          () => p.settings,
          (patch) => {
            p.settings = { ...p.settings, ...patch };
            this.save();
          },
        ),
        h('h3', { class: 'sub', text: 'Controls & sound' }),
        h(
          'div',
          { class: 'toggles' },
          toggle('On-screen d-pad', () => p.dpad, (v) => {
            p.dpad = v;
            this.save();
          }, { hint: 'Touch buttons under the arena (swipe always works)' }),
          toggle('Sound effects', () => !sfx.muted, (v) => sfx.setMuted(!v)),
        ),
      ],
      footer: [h('button', { class: 'btn primary', text: 'Done', attrs: { type: 'button' }, on: { click: () => m.close() } })],
      onClose: () => this.renderHome(),
    });
  }

  private summaryLine(): HTMLElement {
    return h(
      'p',
      { class: 'summary' },
      settingsSummary(this.prefs.settings) + ' ',
      h('button', { class: 'link', text: 'Change', attrs: { type: 'button' }, on: { click: () => this.settingsDialog() } }),
    );
  }

  private botsDialog(): void {
    const p = this.prefs;
    const m = openModal({
      title: 'Play vs bots',
      variant: 'small',
      body: [
        segmented('Bots', [1, 2, 3].map((n) => ({ value: n, text: String(n) })), () => p.bots, (v) => ((p.bots = v), this.save())),
        segmented('Bot level', BOT_LEVELS.map((l) => ({ value: l, text: LEVEL_TEXT[l] })), () => p.botLevel, (v) => ((p.botLevel = v), this.save())),
        this.summaryLine(),
      ],
      footer: [
        h('button', {
          class: 'btn primary',
          text: 'Start',
          attrs: { type: 'button' },
          on: {
            click: () => {
              m.close();
              this.startOffline({ humans: [displayName(p)], bots: p.bots, botLevel: p.botLevel, settings: p.settings });
            },
          },
        }),
      ],
    });
  }

  private localDialog(): void {
    const p = this.prefs;
    const m = openModal({
      title: 'Local 2 players',
      variant: 'small',
      body: [
        h('p', { class: 'keys-help' }, h('b', { text: displayName(p) }), ': W A S D   ·   ', h('b', { text: 'Player 2' }), ': arrow keys'),
        segmented('Extra bots', [0, 1, 2].map((n) => ({ value: n, text: String(n) })), () => p.localBots, (v) => ((p.localBots = v), this.save())),
        segmented('Bot level', BOT_LEVELS.map((l) => ({ value: l, text: LEVEL_TEXT[l] })), () => p.botLevel, (v) => ((p.botLevel = v), this.save())),
        this.summaryLine(),
      ],
      footer: [
        h('button', {
          class: 'btn primary',
          text: 'Start',
          attrs: { type: 'button' },
          on: {
            click: () => {
              m.close();
              this.startOffline({ humans: [displayName(p), 'Player 2'], bots: p.localBots, botLevel: p.botLevel, settings: p.settings });
            },
          },
        }),
      ],
    });
  }

  joinDialog(prefill = ''): void {
    const name = h('input', { class: 'name-input', attrs: { type: 'text', maxlength: '20', placeholder: 'Your name', autocomplete: 'nickname' } });
    name.value = this.prefs.name;
    const code = h('input', { class: 'code-input', attrs: { type: 'text', maxlength: '9', placeholder: 'ABC123', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', 'aria-label': 'Room code' } });
    code.value = prefill;
    const err = h('p', { class: 'error', attrs: { hidden: '', role: 'alert' } });
    const go = () => {
      const c = normalizeCode(code.value);
      if (!c) {
        err.textContent = 'Room codes are 6 letters/numbers.';
        err.hidden = false;
        code.focus();
        return;
      }
      this.prefs.name = name.value.trim().slice(0, 20);
      this.save();
      m.close();
      void this.joinOnline(c);
    };
    const form = h(
      'form',
      { class: 'join-form', on: { submit: (e) => (e.preventDefault(), go()) } },
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Name' }), name),
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Room code' }), code),
      err,
      h('button', { attrs: { type: 'submit', hidden: '' } }),
    );
    const m = openModal({
      title: 'Join online',
      variant: 'small',
      body: [form],
      footer: [h('button', { class: 'btn primary', text: 'Join', attrs: { type: 'button' }, on: { click: go } })],
      initialFocus: () => (name.value ? code : name),
    });
    code.addEventListener('input', () => {
      const pos = code.selectionStart;
      code.value = code.value.toUpperCase();
      code.setSelectionRange(pos, pos);
    });
  }

  private busy(title: string): ModalHandle {
    return openModal({ title, variant: 'small', dismissible: false, body: [h('div', { class: 'spinner', attrs: { 'aria-hidden': 'true' } })] });
  }

  async alert(title: string, text: string): Promise<void> {
    await confirmDialog({ title, text, ok: 'OK' });
  }

  // ---- offline ----------------------------------------------------------------------------

  startOffline(setup: OfflineSetup): void {
    closeAllModals();
    clearToasts();
    this.game?.destroy();
    const plan = offlinePlan(setup);
    const sim = new LocalSim(newMatch(plan), { bots: plan.bots });
    const two = setup.humans.length >= 2;
    let results: ModalHandle | null = null;
    let pauseMenu: ModalHandle | null = null;
    const rematch = () => {
      results?.close();
      results = null;
      const next = offlinePlan(setup);
      for (const [id, lvl] of Object.entries(next.bots)) sim.setBot(Number(id) as 0, lvl);
      ctrl.restart(newMatch(next));
    };
    const pause = () => {
      if (pauseMenu || sim.over) return;
      ctrl.setPaused(true);
      const item = (label: string, cls: string, fn: () => void) =>
        h('button', { class: `btn big ${cls}`, text: label, attrs: { type: 'button' }, on: { click: () => (pauseMenu?.close(), fn()) } });
      pauseMenu = openModal({
        title: 'Paused',
        variant: 'small',
        body: [h('div', { class: 'menu-list' }, item('Resume', 'primary', () => undefined), item('Restart', '', rematch), item('Quit to menu', 'danger', () => this.home()))],
        initialFocus: () => document.querySelector<HTMLElement>('.menu-list .primary'),
        onClose: () => {
          pauseMenu = null;
          if (!ctrl.destroyed) ctrl.setPaused(false);
        },
      });
    };
    const ctrl: GameController = new GameController({
      mode: 'offline',
      mount: this.root,
      sim,
      controls: two ? { wasd: 0, arrows: 1, touch: 0 } : { wasd: 0, arrows: 0, touch: 0 },
      dpad: this.prefs.dpad,
      onPause: pause,
      onLeave: () => {
        ctrl.setPaused(true);
        void confirmDialog({ title: 'Quit this match?', ok: 'Quit', cancel: 'Keep playing', danger: true }).then((yes) => {
          if (yes) this.home();
          else ctrl.setPaused(false);
        });
      },
      onOver: (s) => {
        results = showResults(s, new Set(two ? [0, 1] : [0]), [
          { label: 'Menu', onClick: () => this.home() },
          { label: 'Rematch', primary: true, onClick: rematch },
        ]);
      },
    });
    this.game = ctrl;
    ctrl.start();
  }

  // ---- online -----------------------------------------------------------------------------

  async hostOnline(): Promise<void> {
    const wait = this.busy('Opening a room…');
    try {
      const session = await hostGame(displayName(this.prefs), { validateState: parseState });
      wait.close();
      session.setSettings(this.prefs.settings);
      this.enterRoom(new OnlineRoom(this, session, null));
    } catch (e) {
      wait.close();
      await this.alert('Could not host', e instanceof Error ? e.message : String(e));
    }
  }

  async joinOnline(code: string): Promise<void> {
    const wait = this.busy(`Joining ${code}…`);
    try {
      const session = await joinGame(code, displayName(this.prefs), { validateState: parseState });
      wait.close();
      this.enterRoom(new OnlineRoom(this, null, session));
    } catch (e) {
      wait.close();
      const msg = e instanceof NetError || e instanceof Error ? e.message : String(e);
      await this.alert('Could not join', msg);
    }
  }

  private enterRoom(room: OnlineRoom): void {
    this.game?.destroy();
    this.game = null;
    this.room?.dispose();
    this.room = room;
    room.showLobby();
  }
}

/** Simple coiled-snake emblem (also the app icon motif). */
export function logoSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('class', 'emblem');
  svg.setAttribute('aria-hidden', 'true');
  const c = DEFAULT_THEME.snakes;
  svg.innerHTML = `
    <rect x="4" y="4" width="92" height="92" rx="22" fill="#111626" stroke="#262d48" stroke-width="3"/>
    <path d="M30 70 V30 H70 V62 H42 V42 H58" fill="none" stroke="${c[0]!.dark}" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M30 70 V30 H70 V62 H42 V42 H58" fill="none" stroke="${c[0]!.body}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="58" cy="42" r="7.5" fill="${c[0]!.body}" stroke="${c[0]!.dark}" stroke-width="2"/>
    <circle cx="60" cy="39.5" r="2" fill="#fff"/><circle cx="60" cy="44.5" r="2" fill="#fff"/>
    <circle cx="30" cy="79" r="4" fill="#fff1c1"/>`;
  return svg;
}
