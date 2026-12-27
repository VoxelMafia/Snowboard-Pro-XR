import { el } from './controls';

/** A place to go on the mountain map: a track, or a peak to ride free from. */
export interface Spot {
  readonly id: string;
  readonly kind: 'track' | 'peak';
  /** Which side of the mountain it is on (WhereSource.sides). */
  readonly side: number;
  readonly name: string;
  /** What is there, a few words. */
  readonly line: string;
  readonly medal?: 0 | 1 | 2 | 3;
  readonly best?: string;
  /** What opens it, e.g. "Finish 2 more tracks in Slopestyle"; empty = open. */
  readonly locked: string;
  /** This is where the ride is, or starts next. */
  readonly here: boolean;
}

/** What the mountain hands the page (src/app/MountainMap.ts). The page only shows and picks. */
export interface WhereSource {
  /** The sides as they stand round the mountain, each the one to the right of the last, by number. */
  readonly sides: readonly { readonly side: number; readonly name: string }[];
  /** The side in the picture now. */
  readonly side: number;
  spots(): readonly Spot[];
  /** Is this side drawn already? */
  ready(side: number): boolean;
  /** On its way from one side to another. */
  readonly turning: boolean;
  look(side: number): void;
  /** A hand turns the mountain, radians (0: let go). */
  drag(by: number): void;
  /** Shine on this one. */
  mark(id: string | null): void;
  /** The names need this much of the picture kept free for them: left, top, right, bottom, 0..1 of the screen. */
  room(left: number, top: number, right: number, bottom: number): void;
  /** Where a spot is on the screen, 0..1; and where the rider is now, null when not out on this side. */
  screen(id: string, out: { x: number; y: number }): void;
  rider(out: { x: number; y: number }): boolean;
  /** Fly there. False when nothing happens (the host picks, it is locked). */
  go(id: string): boolean;
  /** The picture has moved, or a side has been drawn. */
  onMove: (() => void) | null;
}

const MEDALS = ['', 'bronze', 'silver', 'gold'] as const;
const WON = ['', 'Bronze', 'Silver', 'Gold'] as const;
/** A finger or the mouse has to go this far before it turns the mountain, px; and this far of the screen's width turns it to the next side. */
const HOLD = 9, SWIPE = 0.12;

interface Sign { spot: Spot; root: HTMLButtonElement; dot: HTMLElement; line: HTMLElement; x: number; y: number }

/**
 * The page "Where to?": the names of everything there is to ride, standing on the picture of the whole mountain
 * behind the menu. The names hang left and right of their places and never over one another; a press on one goes there.
 */
export class WhereTo {
  readonly root = el('div', { className: 'where' });
  private readonly tabs = el('div', { className: 'sides' });
  private readonly free = el('div', { className: 'open' });
  private readonly told = el('p', { className: 'told' });
  private readonly you = el('i', { className: 'you', textContent: 'You' });
  private signs: Sign[] = [];
  private shown = '';
  private drawn = -1;
  private at: string | null = null;
  private asked = false;
  private readonly p = { x: 0, y: 0 };
  private hand: { id: number; x: number; moved: boolean; on: Spot | null } | null = null;

  constructor(private readonly source: WhereSource, /** A spot was pressed that can be gone to. */ private readonly onGo: (spot: Spot) => void) {
    this.root.append(this.tabs, this.free, this.told, this.you);
    source.onMove = () => { if (this.root.offsetParent) { if (this.drawn !== source.side) this.draw(); else this.place(); } };
    const { root } = this;
    root.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') this.tell(this.under(e)); });
    root.addEventListener('focusin', (e) => this.tell(this.under(e)));
    root.addEventListener('pointerdown', (e) => { if (e.button === 0) this.hand = { id: e.pointerId, x: e.clientX, moved: false, on: this.under(e) }; });
    root.addEventListener('pointermove', (e) => {
      const h = this.hand;
      if (!h || h.id !== e.pointerId) return;
      const by = e.clientX - h.x;
      if (!h.moved && Math.abs(by) < HOLD) return;
      if (!h.moved) { h.moved = true; root.setPointerCapture(e.pointerId); }
      source.drag((by / innerWidth) * 1.5);
    });
    const let_go = (e: PointerEvent): void => {
      const h = this.hand;
      if (!h || h.id !== e.pointerId) return;
      this.hand = null;
      // (the names move with the mountain: what counts is the one that was pressed, not what is under the finger by now)
      if (!h.moved) { if (h.on && e.type === 'pointerup') this.go(h.on); return; }
      const by = e.clientX - h.x;
      if (e.type === 'pointerup' && Math.abs(by) > SWIPE * innerWidth) this.turn(by > 0 ? -1 : 1); else source.drag(0);
    };
    root.addEventListener('pointerup', let_go);
    root.addEventListener('pointercancel', let_go);
    addEventListener('resize', () => { if (root.offsetParent) { this.fit(); this.place(); } });
  }

  private under(e: Event): Spot | null {
    const b = (e.target as Element).closest?.('[data-spot]') as HTMLElement | null;
    return this.signs.find((s) => s.spot.id === b?.dataset.spot)?.spot ?? null;
  }

  /** On to the next side, to the right (1) or left. */
  turn(by: number): void {
    const { sides, side } = this.source, n = sides.length;
    this.look(sides[(sides.findIndex((s) => s.side === side) + by + n) % n]!.side);
  }

  private look(side: number): void {
    this.source.look(side);
    this.asked = false;
    this.saying = 0;
    this.draw();
  }

  /** Where the focus goes when the page opens: where the ride is, else the first place that is open. */
  get first(): HTMLElement | undefined {
    return (this.signs.find((s) => s.spot.here) ?? this.signs.find((s) => !s.spot.locked) ?? this.signs[0])?.root ?? (this.tabs.firstElementChild as HTMLElement | null) ?? undefined;
  }

  /** The page is drawn anew: whatever may have changed. */
  draw(): void {
    const { source } = this, all = source.spots(), here = all.filter((s) => s.side === source.side), key = JSON.stringify([source.side, all]);
    this.drawn = source.side;
    if (key !== this.shown) {
      const had = this.signs.find((s) => s.root === document.activeElement)?.spot.id, tab = [...this.tabs.children].indexOf(document.activeElement!);
      this.shown = key;
      this.tabs.replaceChildren(...source.sides.map(({ side, name }) => {
        const of = all.filter((s) => s.side === side), peaks = of.some((s) => s.kind === 'peak'), done = of.filter((s) => (peaks ? !s.locked : s.medal)).length;
        const b = el('button', { type: 'button', onclick: () => this.look(side) }, el('span', { textContent: name }), el('small', { textContent: `${done} / ${of.length} ${peaks ? 'peaks' : 'medals'}` }));
        b.setAttribute('aria-pressed', String(side === source.side));
        return b;
      }));
      for (const s of this.signs) { s.root.remove(); s.dot.remove(); s.line.remove(); }
      this.signs = here.map((spot) => this.sign(spot));
      this.root.append(...this.signs.flatMap((s) => [s.line, s.dot, s.root]));
      this.at = null;
      if (had !== undefined) (this.signs.find((s) => s.spot.id === had)?.root ?? this.first)?.focus({ preventScroll: true });
      else if (tab >= 0) (this.tabs.children[tab] as HTMLElement).focus({ preventScroll: true });
    }
    if (!this.root.offsetParent) return;
    const on = this.signs.find((s) => s.root === document.activeElement)?.spot;
    if (!this.asked) this.tell(on ?? null);
    this.fit();
    this.place();
  }

  private go(spot: Spot): void {
    // (a locked place says what opens it)
    if (spot.locked) { this.asked = true; this.tell(spot); } else this.onGo(spot);
  }

  private sign(spot: Spot): Sign {
    const medal = MEDALS[spot.medal ?? 0]!, state = spot.locked ? ' locked' : '';
    // (a click without a pointer: Enter, the pad)
    const root = el('button', { type: 'button', className: `spot${state}`, onclick: (e) => { if (e.detail === 0) this.go(spot); } }, el('i', { className: spot.locked ? 'lock' : medal }), el('span', { textContent: spot.name }));
    const dot = el('i', { className: `dot to-${spot.kind}${state}` }), line = el('i', { className: 'lead' });
    root.dataset.spot = dot.dataset.spot = spot.id;
    root.setAttribute('aria-pressed', String(spot.here));
    root.setAttribute('aria-label', [spot.name, spot.locked || spot.line].join(': '));
    if (spot.locked) root.setAttribute('aria-disabled', 'true');
    return { spot, root, dot, line, x: 0, y: 0 };
  }

  /** The line at the foot of the page, about the spot looked at. */
  private tell(spot: Spot | null): void {
    if (performance.now() < this.saying) return;
    if (!spot) { if (!this.told.childNodes.length || this.at === null) this.hint(); return; }
    if (this.at === spot.id && this.told.dataset.of === spot.id) return;
    this.at = this.told.dataset.of = spot.id;
    this.source.mark(spot.id);
    for (const s of this.signs) { const on = s.spot.id === spot.id; s.root.classList.toggle('on', on); s.dot.classList.toggle('on', on); }
    this.told.replaceChildren(el('strong', { textContent: spot.name }), el('span', { textContent: spot.locked ? `Locked. ${spot.locked}` : spot.line }),
      el('small', { textContent: spot.locked ? '' : [WON[spot.medal ?? 0], spot.best ? `Best ${spot.best}` : ''].filter(Boolean).join('  ·  ') }));
  }

  private hint(): void {
    delete this.told.dataset.of;
    this.source.mark(null);
    this.told.replaceChildren(el('span', { textContent: this.source.ready(this.source.side) ? 'Press a name and you are there. Drag the mountain to turn it.' : 'Drawing the mountain…' }));
  }

  /** On the way: said until the ride begins (the place may still have to be laid out, a few seconds). */
  say(text: string): void {
    this.at = null;
    delete this.told.dataset.of;
    this.told.replaceChildren(el('strong', { textContent: text }));
    this.saying = performance.now() + 7000;
  }
  private saying = 0;

  /** Keep room for the names on both sides of the places. */
  private fit(): void {
    const r = this.free.getBoundingClientRect(), wide = Math.max(0, ...this.signs.map((s) => s.root.offsetWidth)) + 22, w = innerWidth, h = innerHeight;
    if (r.width < 10) return;
    // (on a narrow screen the names may lie over the mountain, or there is none of it left)
    const side = Math.min(wide, r.width * (r.width < r.height ? 0.29 : 0.36));
    this.source.room((r.left + side) / w, (r.top + 14) / h, (r.right - side) / w, (r.bottom - 14) / h);
  }

  /** Every name to its place, one under the other where they would meet. */
  private place(): void {
    const { source, p } = this, r = this.free.getBoundingClientRect(), o = this.root.getBoundingClientRect(), ready = source.ready(source.side);
    this.root.classList.toggle('drawn', ready);
    this.root.classList.toggle('turning', source.turning);
    if (this.at === null && ready && this.told.textContent === 'Drawing the mountain…') this.hint();
    for (const s of this.signs) { source.screen(s.spot.id, p); s.x = p.x * innerWidth - o.left; s.y = p.y * innerHeight - o.top; }
    const xs = this.signs.map((s) => s.x), mid = (Math.min(...xs) + Math.max(...xs)) / 2, high = this.signs[0]?.root.offsetHeight ?? 0;
    for (const right of [false, true]) {
      const of = this.signs.filter((s) => s.x > mid === right).sort((a, b) => a.y - b.y), gap = high + 3, top = r.top - o.top, end = r.bottom - o.top - high / 2;
      const y = of.map((s) => s.y);
      for (let i = 0; i < y.length; i++) y[i] = Math.max(y[i]!, i ? y[i - 1]! + gap : top + high / 2);
      for (let i = y.length - 1; i >= 0; i--) y[i] = Math.min(y[i]!, i < y.length - 1 ? y[i + 1]! - gap : end);
      of.forEach((s, i) => {
        const wide = s.root.offsetWidth, least = r.left - o.left, most = r.right - o.left - wide, out = right ? s.x + 18 : s.x - 18 - wide;
        // (no room for it on the outside: on the inside of its place)
        const edge = out < least || out > most ? Math.max(least, Math.min(most, right ? s.x - 18 - wide : s.x + 18)) : out;
        s.root.style.transform = `translate(${edge.toFixed(1)}px, ${(y[i]! - high / 2).toFixed(1)}px)`;
        s.dot.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px)`;
        const tx = edge > s.x ? edge : edge + wide, dx = tx - s.x, dy = y[i]! - s.y, long = Math.hypot(dx, dy);
        s.line.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) rotate(${Math.atan2(dy, dx).toFixed(3)}rad) scaleX(${long.toFixed(1)})`;
      });
    }
    this.you.hidden = !source.rider(p);
    this.you.style.transform = `translate(${(p.x * innerWidth - o.left).toFixed(1)}px, ${(p.y * innerHeight - o.top).toFixed(1)}px)`;
  }
}
