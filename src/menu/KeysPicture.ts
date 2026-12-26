import { el } from './controls';

/** The keys on one small picture (menu.css: .keys): what the hands do, and what comes of it on the snow and in the air. */
const HANDS: readonly (readonly [keys: readonly string[], snow: string, air: string])[] = [
  [['mouse', 'A', 'D'], 'Steer', 'Spin (A, D)'],
  [['W', 'S'], 'Faster (W)', 'Front, back flip'],
  [['Space'], 'Jump', 'Tuck'],
  [['E', 'right'], 'Butter', 'Grab (+ direction)'],
  [['F'], 'Handstand on rails (+ direction)', 'No-footer (E + S: guitar)'],
  [['Q'], 'Brake', ''],
];
const REST: readonly (readonly [key: string, what: string])[] = [['R', 'New run'], ['C', 'Camera'], ['H', 'Fly'], ['U', 'Walk']];

const cap = (key: string): HTMLElement => {
  if (key !== 'mouse' && key !== 'right') return el('kbd', { textContent: key });
  const m = el('i', { className: `mouse ${key}` });
  m.setAttribute('role', 'img');
  m.setAttribute('aria-label', key === 'mouse' ? 'Mouse' : 'Right mouse button');
  return m;
};

export function keysPicture(): HTMLElement {
  const table = el('table', {}, el('thead', {}, el('tr', {}, el('td'), el('th', { textContent: 'On the snow' }), el('th', { textContent: 'In the air' }))),
    el('tbody', {}, ...HANDS.map(([keys, snow, air]) => el('tr', {}, el('th', {}, ...keys.map(cap)), el('td', { textContent: snow }), el('td', { textContent: air })))));
  return el('div', { className: 'keys' }, table, el('p', {}, ...REST.map(([key, what]) => el('span', {}, cap(key), what))));
}
