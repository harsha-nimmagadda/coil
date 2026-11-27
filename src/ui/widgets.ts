import { clear, h } from './dom';

export function segmented<T extends string | number>(
  label: string,
  options: { value: T; text: string; sub?: string }[],
  get: () => T,
  set: (v: T) => void,
  opts: { disabled?: boolean } = {},
): HTMLElement {
  const group = h('div', { class: 'segmented', attrs: { role: 'radiogroup', 'aria-label': label } });
  const render = () => {
    clear(group);
    for (const o of options) {
      const on = get() === o.value;
      const b = h(
        'button',
        {
          class: `seg${on ? ' on' : ''}`,
          attrs: { type: 'button', role: 'radio', 'aria-checked': String(on) },
          on: {
            click: () => {
              set(o.value);
              render();
            },
          },
        },
        h('span', { class: 'seg-main', text: o.text }),
        o.sub ? h('span', { class: 'seg-sub', text: o.sub }) : null,
      );
      b.disabled = !!opts.disabled;
      group.append(b);
    }
  };
  render();
  return h('div', { class: 'field' }, h('div', { class: 'field-label', text: label }), group);
}

export function toggle(label: string, get: () => boolean, set: (v: boolean) => void, opts: { disabled?: boolean; hint?: string } = {}): HTMLElement {
  const input = h('input', { attrs: { type: 'checkbox', role: 'switch' } });
  input.checked = get();
  input.disabled = !!opts.disabled;
  input.addEventListener('change', () => set(input.checked));
  return h(
    'label',
    { class: 'toggle' },
    h('span', { class: 'toggle-text' }, h('span', { text: label }), opts.hint ? h('small', { text: opts.hint }) : null),
    input,
    h('span', { class: 'switch', attrs: { 'aria-hidden': 'true' } }),
  );
}

export function button(text: string, onClick: () => void, cls = ''): HTMLButtonElement {
  return h('button', { class: `btn ${cls}`.trim(), text, attrs: { type: 'button' }, on: { click: onClick } });
}
