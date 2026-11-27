/**
 * Text chat + voice controls for online rooms. One instance per room; it moves between the lobby (docked panel)
 * and the game screen (collapsible overlay). Message text is always inserted with textContent.
 */
import type { PlayerId } from '../engine/types';
import type { ChatLine } from '../net/api';
import { MAX_CHAT_LENGTH } from '../net/protocol';
import type { Voice, VoicePeer } from '../net/voice';
import { DEFAULT_THEME, snakeColors } from '../render/theme';
import { h } from './dom';

export class ChatPanel {
  readonly el: HTMLElement;
  private log: HTMLElement;
  private input: HTMLInputElement;
  private voiceBtn: HTMLButtonElement;
  private muteBtn: HTMLButtonElement;
  private peersEl: HTMLElement;
  private noteEl: HTMLElement;
  private mode: 'lobby' | 'game' = 'lobby';
  private isOpen = false;
  private unread = 0;
  onUnread: ((n: number) => void) | null = null;

  constructor(
    private myId: () => PlayerId,
    private send: (text: string) => void,
    private voice: Voice | null,
  ) {
    this.log = h('div', { class: 'chat-log', attrs: { role: 'log', 'aria-live': 'polite' } });
    this.input = h('input', {
      class: 'chat-input',
      attrs: { type: 'text', maxlength: String(MAX_CHAT_LENGTH), placeholder: 'Message (Enter)', autocomplete: 'off', enterkeyhint: 'send', 'aria-label': 'Chat message' },
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.input.blur();
        if (this.mode === 'game') this.setOpen(false);
      }
    });
    const form = h(
      'form',
      {
        class: 'chat-form',
        on: {
          submit: (e) => {
            e.preventDefault();
            const text = this.input.value.trim();
            if (text) this.send(text);
            this.input.value = '';
            if (this.mode === 'game') {
              this.input.blur();
              this.setOpen(false);
            }
          },
        },
      },
      this.input,
      h('button', { class: 'btn small primary', text: 'Send', attrs: { type: 'submit' } }),
    );

    this.voiceBtn = h('button', { class: 'btn small', text: '🎤 Join voice', attrs: { type: 'button' }, on: { click: () => this.voiceClick() } });
    this.muteBtn = h('button', { class: 'btn small', text: 'Mute', attrs: { type: 'button', hidden: '' }, on: { click: () => this.toggleMute() } });
    this.peersEl = h('div', { class: 'voice-peers' });
    this.noteEl = h('div', { class: 'voice-note', attrs: { hidden: '' } });
    if (!voice || !voice.supported) {
      this.voiceBtn.title = 'Voice chat needs microphone support and a secure (https) page';
    }
    if (voice) {
      voice.onJoined = () => this.renderVoice();
      voice.onPeers = (p) => this.renderPeers(p);
      voice.onMessage = (t) => this.note(t);
    } else {
      this.voiceBtn.disabled = true;
    }
    const closeBtn = h('button', { class: 'icon-btn chat-close', text: '✕', attrs: { type: 'button', 'aria-label': 'Close chat' }, on: { click: () => this.setOpen(false) } });
    this.el = h(
      'aside',
      { class: 'chat', attrs: { 'aria-label': 'Chat' } },
      h('div', { class: 'chat-head' }, h('strong', { text: 'Chat' }), h('div', { class: 'voice-bar' }, this.voiceBtn, this.muteBtn), closeBtn),
      this.peersEl,
      this.noteEl,
      this.log,
      form,
    );
    this.renderVoice();
  }

  private voiceClick(): void {
    const v = this.voice;
    if (!v) return;
    if (v.joined) v.leave();
    else {
      this.note('Joining voice…');
      void v.join().then(() => {
        if (v.joined) this.note('');
      });
    }
    this.renderVoice();
  }

  private toggleMute(): void {
    const v = this.voice;
    if (!v) return;
    v.setMuted(!v.muted);
    this.renderVoice();
  }

  private renderVoice(): void {
    const v = this.voice;
    const joined = !!v?.joined;
    this.voiceBtn.textContent = joined ? 'Leave voice' : '🎤 Join voice';
    this.voiceBtn.classList.toggle('active', joined);
    this.muteBtn.hidden = !joined;
    this.muteBtn.textContent = v?.muted ? 'Unmute' : 'Mute';
    this.muteBtn.classList.toggle('danger', !!v?.muted);
    if (!joined) this.peersEl.replaceChildren();
  }

  private renderPeers(peers: VoicePeer[]): void {
    this.peersEl.replaceChildren(
      ...peers.map((p) =>
        h(
          'span',
          { class: `voice-peer ${p.status}`, attrs: { title: `${p.name}: ${p.status}` } },
          h('i', { class: 'dot' }),
          `${p.name} ${p.status === 'connected' ? '🔊' : p.status === 'failed' ? '✕' : '…'}`,
        ),
      ),
    );
  }

  private note(text: string): void {
    this.noteEl.textContent = text;
    this.noteEl.hidden = !text;
  }

  setMode(mode: 'lobby' | 'game'): void {
    this.mode = mode;
    this.el.classList.toggle('in-game', mode === 'game');
    this.setOpen(mode === 'lobby');
  }

  get open(): boolean {
    return this.isOpen;
  }

  setOpen(o: boolean): void {
    this.isOpen = o;
    this.el.classList.toggle('open', o);
    if (o) {
      this.unread = 0;
      this.onUnread?.(0);
      this.log.scrollTop = this.log.scrollHeight;
    }
  }

  /** Open (in game) and put the cursor in the message box. */
  focus(): void {
    this.setOpen(true);
    this.input.focus();
  }

  addLine(line: ChatLine): void {
    const mine = line.from === this.myId();
    const row = h('div', { class: `msg ${line.from === null ? 'system' : mine ? 'me' : 'them'}` });
    if (line.from !== null) {
      const who = h('b', { class: 'msg-who', text: mine ? 'You' : line.name });
      who.style.color = snakeColors(DEFAULT_THEME, line.from).body;
      row.append(who);
    }
    row.append(h('span', { class: 'msg-text', text: line.text }));
    const atEnd = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 40;
    this.log.append(row);
    while (this.log.childElementCount > 200) this.log.firstElementChild?.remove();
    if (atEnd || mine) this.log.scrollTop = this.log.scrollHeight;
    if (!this.isOpen && line.from !== null && !mine) {
      this.unread++;
      this.onUnread?.(this.unread);
    }
  }

  dispose(): void {
    if (this.voice) this.voice.onJoined = this.voice.onPeers = this.voice.onMessage = null;
    this.el.remove();
  }
}
