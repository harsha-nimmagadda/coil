import { h } from './dom';

let host: HTMLElement | null = null;

/** Short message at the top of the screen. `color` tints the left edge (e.g. a snake colour). */
export function toast(text: string, opts: { color?: string; icon?: string; ms?: number } = {}): void {
  if (!host || !document.body.contains(host)) {
    host = h('div', { class: 'toasts', attrs: { 'aria-live': 'polite' } });
    document.body.append(host);
  }
  const el = h('div', { class: 'toast' }, opts.icon ? h('img', { class: 'toast-icon', attrs: { src: opts.icon, alt: '' } }) : null, h('span', { text }));
  if (opts.color) el.style.borderLeftColor = opts.color;
  host.append(el);
  while (host.childElementCount > 4) host.firstElementChild?.remove();
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 300);
  }, opts.ms ?? 2200);
}

export function clearToasts(): void {
  host?.replaceChildren();
}
