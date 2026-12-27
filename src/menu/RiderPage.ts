import { above, css, KINDS, LOOKS, REWARDS, type Kind, type Looks, type Trail, type Wardrobe } from '../progress/Ladder';
import { needs } from '../progress/Level';
import { points } from '../score/Competition';
import { el } from './controls';

const TITLES: Record<Kind, string> = { jacket: 'Jacket', board: 'Board', trail: 'Snow trail' };

/** The rider's level, what the next one brings, and everything to wear: opened by pressing the level beside the game's name. */
export class RiderPage {
  readonly root: HTMLElement;
  private readonly level = el('h2');
  private readonly next = el('p');
  private readonly meter = el('i');
  private readonly peaks = el('p', { className: 'small' });
  private readonly tiles: { kind: Kind; id: string; level: number; button: HTMLButtonElement; tag: HTMLElement }[] = [];
  /** What was looked at last: the picture turns to it. */
  kind: Kind = 'jacket';
  /** Which looks were new when the page was opened: they stay marked until it is left. */
  private fresh = new Set<string>();

  /** onWear: something was put on (the snow of a trail is only seen when some is thrown). */
  constructor(private readonly wardrobe: Wardrobe, onWear: (kind: Kind) => void) {
    const groups = KINDS.map((kind) => el('div', { className: 'kind' }, el('h3', { textContent: TITLES[kind] }), el('div', { className: 'tiles' }, ...LOOKS[kind].map((l) => {
      const tag = el('small'), button = el('button', { type: 'button', className: 'look', onclick: () => { this.kind = kind; if (wardrobe.wear(kind, l.id)) { this.draw(); onWear(kind); } } }, swatch(kind, l.look), el('span', { textContent: l.name }), tag);
      this.tiles.push({ kind, id: l.id, level: l.level, button, tag });
      return button;
    }))));
    const tabs = KINDS.map((kind, i) => el('button', { type: 'button', textContent: TITLES[kind], onclick: () => show(i) }));
    const show = (at: number): void => { this.kind = KINDS[at]!; groups.forEach((g, i) => { g.classList.toggle('now', i === at); tabs[i]!.setAttribute('aria-pressed', String(i === at)); }); };
    show(0);
    this.root = el('section', { className: 'rider', hidden: true }, el('div', { className: 'rung' }, this.level, this.next, el('div', { className: 'meter' }, this.meter)), el('div', { className: 'kinds' }, ...tabs), ...groups, this.peaks);
  }

  show(): void {
    this.fresh = new Set(this.wardrobe.fresh.map((r) => r.kind + r.id));
    this.wardrobe.look();
    this.root.hidden = false;
    this.draw();
  }
  hide(): void { this.root.hidden = true; }
  /** The piece worn, of the group that is shown. */
  get first(): HTMLElement | null { return this.tiles.find((t) => t.button.offsetParent !== null && t.button.getAttribute('aria-pressed') === 'true')?.button ?? null; }

  draw(): void {
    const w = this.wardrobe, { level } = w, from = needs(level), to = needs(level + 1), coming = above(level);
    this.level.textContent = `Level ${level}`;
    this.next.textContent = `${points(to - w.points)} points to level ${level + 1}.${coming.length ? ` Level ${coming[0]!.level} brings: ${coming.map((r) => r.text).join(', ')}.` : ''}`;
    this.meter.style.width = `${Math.min(100, ((w.points - from) / (to - from)) * 100)}%`;
    for (const t of this.tiles) {
      const open = w.open(t.level);
      t.button.disabled = !open;
      t.button.setAttribute('aria-pressed', String(w.worn(t.kind).id === t.id));
      t.tag.textContent = open ? (this.fresh.has(t.kind + t.id) ? 'New' : '') : `Level ${t.level}`;
    }
    const all = REWARDS.filter((r) => r.kind === 'peak'), open = all.filter((r) => r.level <= level).length;
    this.peaks.textContent = open ? `Helicopter peaks open: ${open} of ${all.length}. Pick one when you save a run at the car.` : 'Your next level also opens the first peak for the helicopter.';
  }
}

/** A look as a small picture of its own. */
function swatch<K extends Kind>(kind: K, look: Looks[K]): HTMLElement {
  const i = el('i', { className: kind }), set = (a: string, b: string): void => { i.style.setProperty('--a', a); i.style.setProperty('--b', b); };
  if (kind === 'jacket') { const j = look as Looks['jacket']; set(css(j.main), css(j.trim)); }
  else if (kind === 'board') { const b = look as Looks['board']; set(b.deck.top, css(b.edge)); }
  else { const t = look as Trail; if (t === 'board') i.classList.add('glow'); else set(...(t ? [css(t[0]), css(t[1])] as const : ['#ffffff', '#c9d6e6'] as const)); }
  return i;
}
