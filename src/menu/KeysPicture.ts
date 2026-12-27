import { el } from './controls';

type Hands = readonly (readonly [keys: readonly string[], snow: string, air: string])[];
type Rest = readonly (readonly [key: string, what: string])[];
/** The keys on one small picture (menu.css: .keys): what the hands do, and what comes of it on the snow and in the air. */
const HANDS: Hands = [
  [['mouse', 'A', 'D'], 'Steer', ''],
  [['W'], 'Faster', ''],
  [['Space'], 'Hold, let go: jump', 'Turn faster'],
  [['Space', 'A', 'D'], 'Hold, let go: spin', ''],
  [['Space', 'W', 'S'], 'Hold, let go: front, back flip', ''],
  [['E', 'right'], 'Butter', 'Grab (+ direction)'],
  [['F'], 'Handstand on rails (+ direction)', 'No-footer (E + S: guitar)'],
  [['Q'], 'Brake', ''],
];
const REST: Rest = [['R', 'New run'], ['C', 'Camera'], ['H', 'Fly'], ['U', 'Walk']];

/** The same for a pad: shown instead while one is in the player's hands. */
const PAD_HANDS: Hands = [
  [['Left stick'], 'Steer', ''],
  [['A'], 'Hold, let go: jump', 'Turn faster'],
  [['A', 'Left stick'], 'Hold, let go: spin, flip', ''],
  [['Right stick'], 'Butter', 'Grab'],
  [['LB', 'RB'], '', 'Feet out'],
  [['LT'], 'Brake', 'Slow the spin'],
];
const PAD_REST: Rest = [['Menu', 'New run'], ['Y', 'Camera'], ['D-pad \u2193', 'Walk']];

const cap = (key: string): HTMLElement => {
  if (key !== 'mouse' && key !== 'right') return el('kbd', { textContent: key });
  const m = el('i', { className: `mouse ${key}` });
  m.setAttribute('role', 'img');
  m.setAttribute('aria-label', key === 'mouse' ? 'Mouse' : 'Right mouse button');
  return m;
};

export function keysPicture(pad = false): HTMLElement {
  const hands = pad ? PAD_HANDS : HANDS, rest = pad ? PAD_REST : REST;
  const table = el('table', {}, el('thead', {}, el('tr', {}, el('td'), el('th', { textContent: 'On the snow' }), el('th', { textContent: 'In the air' }))),
    el('tbody', {}, ...hands.map(([keys, snow, air]) => el('tr', {}, el('th', {}, ...keys.map(cap)), el('td', { textContent: snow }), el('td', { textContent: air })))));
  return el('div', { className: pad ? 'keys for-pad' : 'keys' }, table, el('p', {}, ...rest.map(([key, what]) => el('span', {}, cap(key), what))));
}
