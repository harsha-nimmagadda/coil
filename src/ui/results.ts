/** End-of-match results dialog: winner banner + ranking table. */
import type { GameState, PlayerId } from '../engine/types';
import { DEFAULT_THEME, snakeColors } from '../render/theme';
import { openModal, type ModalHandle } from './dialog';
import { h } from './dom';

export interface ResultsAction {
  label: string;
  primary?: boolean;
  onClick(): void;
}

export function resultTitle(s: GameState, local: ReadonlySet<PlayerId>): string {
  const r = s.result;
  if (!r || r.winner === null) return 'Draw!';
  if (local.size === 1 && local.has(r.winner)) return 'You win!';
  const w = s.snakes.find((x) => x.id === r.winner);
  return `${w?.name ?? 'Someone'} wins!`;
}

const REASONS = { time: 'Time up — longest snake wins', 'last-alive': 'Last snake standing', 'all-out': 'Everyone is out — longest peak wins' } as const;

export function showResults(s: GameState, local: ReadonlySet<PlayerId>, actions: ResultsAction[], note?: string): ModalHandle {
  const r = s.result;
  const ranking = r?.ranking ?? s.snakes.map((x) => x.id);
  const rows = ranking.map((id, i) => {
    const sn = s.snakes.find((x) => x.id === id)!;
    const c = snakeColors(DEFAULT_THEME, id);
    const name = h('td', { class: 'res-name' }, h('i', { class: 'dot' }), sn.name + (local.size === 1 && local.has(id) ? ' (you)' : ''));
    const tr = h(
      'tr',
      { class: local.has(id) ? 'me' : '' },
      h('td', { class: 'res-rank', text: i === 0 && r?.winner === id ? '🏆' : String(i + 1) }),
      name,
      h('td', { text: String(sn.body.length) }),
      h('td', { text: String(sn.peakLength) }),
      h('td', { text: String(sn.kills) }),
      h('td', { text: String(sn.deaths) }),
    );
    tr.style.setProperty('--c', c.body);
    return tr;
  });
  const table = h(
    'table',
    { class: 'results' },
    h('thead', null, h('tr', null, h('th', { text: '#' }), h('th', { text: 'Player' }), h('th', { text: 'Length' }), h('th', { text: 'Peak' }), h('th', { text: 'Kills' }), h('th', { text: 'Deaths' }))),
    h('tbody', null, ...rows),
  );
  const buttons = actions.map((a) => h('button', { class: `btn${a.primary ? ' primary' : ''}`, text: a.label, attrs: { type: 'button' }, on: { click: () => a.onClick() } }));
  return openModal({
    title: resultTitle(s, local),
    variant: 'over',
    dismissible: false,
    body: [h('p', { class: 'res-reason', text: r ? REASONS[r.reason] : '' }), table, note ? h('p', { class: 'res-note', text: note }) : null],
    footer: buttons,
  });
}
