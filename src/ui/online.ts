/**
 * An online room, host or guest: lobby screen, chat + voice, and the match itself.
 * Owns the session callbacks for its whole life and routes them to whichever screen is showing.
 */
import type { PlayerId } from '../engine/types';
import type { BotLevel } from '../ai';
import { createVoice, shareLink, type GuestSession, type HostSession, type Lobby, type LobbySlot, type Voice } from '../net';
import { GameController } from '../game/controller';
import { GuestFeed } from '../game/guestFeed';
import { LocalSim } from '../game/sim';
import { BOT_LEVELS, canStart, lobbyPlan, newMatch } from '../game/setup';
import { DEFAULT_THEME, snakeColors } from '../render/theme';
import type { App } from './app';
import { ChatPanel } from './chat';
import { closeAllModals, confirmDialog, type ModalHandle } from './dialog';
import { h } from './dom';
import { showResults } from './results';
import { settingsForm } from './settingsForm';
import { toast, clearToasts } from './toast';

export class OnlineRoom {
  private readonly session: HostSession | GuestSession;
  private voice: Voice | null = null;
  readonly chat: ChatPanel;
  private game: GameController | null = null;
  private sim: LocalSim | null = null;
  private results: ModalHandle | null = null;
  private lobbyEl: HTMLElement | null = null;
  private slotsEl: HTMLElement | null = null;
  private settingsEl: HTMLElement | null = null;
  private actionsEl: HTMLElement | null = null;
  private disposed = false;

  constructor(
    private app: App,
    private host: HostSession | null,
    private guest: GuestSession | null,
  ) {
    this.session = (host ?? guest)!;
    try {
      this.voice = createVoice(this.session);
    } catch {
      this.voice = null;
    }
    this.chat = new ChatPanel(() => this.myId, (t) => this.session.sendChat(t), this.voice);
    this.session.onChat = (line) => this.chat.addLine(line);
    this.session.onLobby = (l) => this.lobbyChanged(l);
    if (host) {
      host.onInput = (id, dirs) => this.sim?.pushDirs(id, dirs);
      host.onGuestLeft = (id) => {
        if (this.sim && !this.sim.over) {
          this.sim.setBot(id, 'normal');
          const sn = this.sim.state.snakes.find((s) => s.id === id);
          toast(`${sn?.name ?? 'A player'} disconnected — a bot takes over`, { color: snakeColors(DEFAULT_THEME, id).body });
        }
      };
    }
    if (guest) {
      guest.onMatchStart = (s) => {
        this.results?.close();
        this.results = null;
        if (this.game) this.game.restart(s);
        else this.startGame(null, new GuestFeed(s, performance.now()));
      };
      guest.onSnapshot = (s, ev) => this.game?.snapshot(s, ev);
      guest.onReturnToLobby = () => this.showLobby();
      guest.onClosed = (reason) => {
        if (this.disposed) return;
        this.app.home();
        void this.app.alert('Disconnected', reason);
      };
    }
  }

  get myId(): PlayerId {
    return this.guest ? this.guest.myId : 0;
  }

  get lobby(): Lobby {
    return this.session.lobby;
  }

  // ---- lobby ------------------------------------------------------------------------------

  showLobby(): void {
    closeAllModals();
    clearToasts();
    this.results = null;
    this.game?.destroy();
    this.game = null;
    this.sim = null;
    const code = this.lobby.code;
    const link = shareLink(code, location);
    const copyBtn = h('button', { class: 'btn small', text: '📋 Copy invite link', attrs: { type: 'button' } });
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(link);
        copyBtn.textContent = '✓ Copied';
      } catch {
        window.prompt('Copy this invite link:', link);
      }
      setTimeout(() => (copyBtn.textContent = '📋 Copy invite link'), 1800);
    });
    const leave = h('button', { class: 'btn small', text: 'Leave', attrs: { type: 'button' }, on: { click: () => void this.leave() } });
    this.slotsEl = h('div', { class: 'slots' });
    this.settingsEl = h('div', { class: 'lobby-settings' });
    this.actionsEl = h('div', { class: 'lobby-actions' });
    this.chat.setMode('lobby');
    this.lobbyEl = h(
      'div',
      { class: 'screen lobby' },
      h(
        'header',
        { class: 'lobby-head' },
        h('div', { class: 'room' }, h('span', { class: 'field-label', text: 'Room code' }), h('div', { class: 'room-code', text: code, attrs: { 'aria-label': `Room code ${code.split('').join(' ')}` } })),
        h('div', { class: 'room-btns' }, copyBtn, leave),
      ),
      this.slotsEl,
      h('div', { class: 'lobby-main' }, h('section', { class: 'panel' }, h('h3', { class: 'sub', text: this.host ? 'Match settings' : 'Match settings (host decides)' }), this.settingsEl), this.chat.el),
      this.actionsEl,
    );
    this.app.root.replaceChildren(this.lobbyEl);
    this.lobbyChanged(this.lobby);
  }

  private lobbyChanged(l: Lobby): void {
    if (!this.lobbyEl || this.game) return;
    this.renderSlots(l);
    this.renderSettings(l);
    this.renderActions(l);
  }

  private renderSlots(l: Lobby): void {
    const el = this.slotsEl!;
    el.replaceChildren(...l.slots.map((s) => this.slotCard(s)));
  }

  private slotCard(s: LobbySlot): HTMLElement {
    const col = snakeColors(DEFAULT_THEME, s.id);
    const card = h('div', { class: `slot ${s.kind}${s.id === this.myId ? ' me' : ''}` });
    card.style.setProperty('--c', col.body);
    const badges: (HTMLElement | null)[] = [];
    if (s.kind === 'host') badges.push(h('span', { class: 'tag', text: 'Host' }));
    if (s.kind === 'bot') badges.push(h('span', { class: 'tag', text: `Bot · ${s.botLevel ?? 'normal'}` }));
    if (s.kind === 'guest') badges.push(h('span', { class: `tag ${s.ready ? 'ok' : 'wait'}`, text: s.ready ? 'Ready' : 'Not ready' }));
    if (s.rtt !== undefined) badges.push(h('span', { class: 'tag dim', text: `${s.rtt} ms` }));
    if (s.voiceId) badges.push(h('span', { class: 'tag voice', text: '🎤', attrs: { title: 'In voice chat' } }));
    const title = s.kind === 'empty' ? 'Open slot' : s.name + (s.id === this.myId ? ' (you)' : '');
    card.append(h('i', { class: 'dot' }), h('div', { class: 'slot-body' }, h('div', { class: 'slot-name', text: title }), h('div', { class: 'slot-tags' }, ...badges)));

    const host = this.host;
    if (host && s.id !== 0) {
      const ctl = h('div', { class: 'slot-ctl' });
      if (s.kind === 'empty') {
        for (const lvl of BOT_LEVELS) ctl.append(h('button', { class: 'btn tiny', text: `+ ${lvl} bot`, attrs: { type: 'button' }, on: { click: () => host.setSlot(s.id, 'bot', lvl) } }));
      } else if (s.kind === 'bot') {
        const sel = h('select', { class: 'tiny-select', attrs: { 'aria-label': 'Bot level' } }, ...BOT_LEVELS.map((lvl) => h('option', { text: lvl, attrs: { value: lvl } })));
        sel.value = s.botLevel ?? 'normal';
        sel.addEventListener('change', () => host.setSlot(s.id, 'bot', sel.value as BotLevel));
        ctl.append(sel, h('button', { class: 'btn tiny', text: 'Remove', attrs: { type: 'button' }, on: { click: () => host.setSlot(s.id, 'empty') } }));
      } else if (s.kind === 'guest') {
        ctl.append(
          h('button', {
            class: 'btn tiny danger',
            text: 'Kick',
            attrs: { type: 'button' },
            on: {
              click: () =>
                void confirmDialog({ title: `Remove ${s.name}?`, ok: 'Remove', cancel: 'Cancel', danger: true }).then((y) => {
                  if (y) host.kick(s.id);
                }),
            },
          }),
        );
      }
      card.append(ctl);
    } else if (s.kind === 'empty') {
      card.append(h('div', { class: 'slot-ctl dim', text: 'Waiting for a player…' }));
    }
    return card;
  }

  private renderSettings(l: Lobby): void {
    const host = this.host;
    this.settingsEl!.replaceChildren(
      settingsForm(
        () => this.lobby.settings,
        (patch) => {
          if (!host) return;
          host.setSettings(patch);
          this.app.prefs.settings = { ...host.lobby.settings };
          this.app.save();
        },
        !host,
      ),
    );
    void l;
  }

  private renderActions(l: Lobby): void {
    const el = this.actionsEl!;
    if (this.host) {
      const ok = canStart(l);
      const used = l.slots.filter((s) => s.kind !== 'empty').length;
      const hint = used < 2 ? 'Invite a friend or add a bot' : ok ? '' : 'Waiting for everyone to be ready…';
      const start = h('button', { class: 'btn big primary', text: 'Start match', attrs: { type: 'button' }, on: { click: () => this.hostStart() } });
      start.disabled = !ok;
      el.replaceChildren(hint ? h('p', { class: 'hint', text: hint }) : '', start);
    } else {
      const me = l.slots[this.myId];
      const ready = !!me?.ready;
      const btn = h('button', {
        class: `btn big ${ready ? '' : 'primary'}`,
        text: ready ? 'Not ready' : "I'm ready",
        attrs: { type: 'button', 'aria-pressed': String(ready) },
        on: { click: () => this.guest!.setReady(!ready) },
      });
      el.replaceChildren(h('p', { class: 'hint', text: ready ? 'Waiting for the host to start…' : 'Press ready when you are set.' }), btn);
    }
  }

  // ---- match ------------------------------------------------------------------------------

  private hostStart(): void {
    const host = this.host!;
    if (!canStart(host.lobby)) return;
    const plan = lobbyPlan(host.lobby);
    const state = newMatch(plan);
    if (this.game && this.sim) {
      this.results?.close();
      this.results = null;
      for (const s of state.snakes) this.sim.setBot(s.id, plan.bots[s.id] ?? null);
      host.startMatch(state);
      this.game.restart(state);
      return;
    }
    host.startMatch(state);
    this.sim = new LocalSim(state, { bots: plan.bots, host });
    this.startGame(this.sim, null);
  }

  private startGame(sim: LocalSim | null, feed: GuestFeed | null): void {
    closeAllModals();
    clearToasts();
    this.lobbyEl = null;
    const me = this.myId;
    const ctrl: GameController = new GameController({
      mode: this.host ? 'host' : 'guest',
      mount: this.app.root,
      sim: sim ?? undefined,
      feed: feed ?? undefined,
      guest: this.guest ?? undefined,
      controls: { wasd: me, arrows: me, touch: me },
      dpad: this.app.prefs.dpad,
      chat: this.chat,
      onLeave: () => void this.leave(),
      onOver: (s) => this.over(s),
    });
    this.game = ctrl;
    ctrl.start();
  }

  private over(s: import('../engine/types').GameState): void {
    const local = new Set<PlayerId>([this.myId]);
    if (this.host) {
      this.results = showResults(s, local, [
        { label: 'Back to lobby', onClick: () => (this.host!.returnToLobby(), this.showLobby()) },
        { label: 'Rematch', primary: true, onClick: () => this.hostStart() },
      ]);
    } else {
      this.results = showResults(s, local, [{ label: 'Leave room', onClick: () => void this.leave() }], 'Waiting for the host: rematch or back to the lobby…');
    }
  }

  async leave(): Promise<void> {
    const yes = await confirmDialog({
      title: this.host ? 'Close the room?' : 'Leave the room?',
      text: this.host ? 'Everyone in the room will be disconnected.' : undefined,
      ok: this.host ? 'Close room' : 'Leave',
      cancel: 'Stay',
      danger: true,
    });
    if (yes) this.app.home();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.game?.destroy();
    this.game = null;
    this.voice?.dispose();
    this.chat.dispose();
    const s = this.session;
    s.onChat = null;
    s.onLobby = null;
    if (this.host) {
      this.host.onInput = this.host.onGuestLeft = null;
      this.host.close();
    }
    if (this.guest) {
      const g = this.guest;
      g.onMatchStart = g.onSnapshot = g.onReturnToLobby = g.onClosed = null;
      g.leave();
    }
  }
}
