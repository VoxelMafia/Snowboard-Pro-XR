import type { FlagStore } from '../flow/DreamPolicy';

const KEY = 'sbx.keyHints';
/** Riding seconds a hint waits to be followed before the next one has its turn (it comes back on the next visit), and visits it does that for. */
const PATIENCE = 14, VISITS = 3;

/** What the rider does right now, for telling which keys are known. */
export interface HintRide {
  /** Riding on the snow, out in the open: only then is there time to read. */
  calm: boolean;
  /** Steered by the mouse or a key. */
  steered: boolean;
  jumped: boolean;
  /** Spun or flipped on purpose. */
  turned: boolean;
  grabbed: boolean;
  braked: boolean;
}
type Doing = Exclude<keyof HintRide, 'calm'>;
/** `[key]` is drawn as a key. */
export const HINTS: readonly (readonly [doing: Doing, text: string])[] = [
  ['steered', 'Mouse or [A] [D]  steer'],
  ['jumped', 'Hold [Space], let go  jump'],
  ['turned', 'In the air  [A] [D] spin   [W] [S] flip'],
  ['grabbed', 'In the air  hold [E]  grab'],
  ['braked', 'Hold [Q]  brake'],
];

/** Which hint is due: one at a time, in order, each gone for good once its key was used. */
export class HintPlan {
  private known: number;
  private readonly visits: number;
  private skipped = 0;
  private waited = 0;
  private at = -1;

  constructor(private readonly store: FlagStore) {
    const [known, visits] = (store.get(KEY) ?? '').split(',').map(Number);
    this.known = known || 0;
    this.visits = visits || 0;
  }

  /** Every hint followed, or shown often enough. */
  get done(): boolean { return this.visits >= VISITS || this.known === (1 << HINTS.length) - 1; }

  /** The index of the hint to show now, or -1. */
  step(dt: number, ride: HintRide): number {
    if (this.done) return -1;
    for (let i = 0; i < HINTS.length; i++) if (ride[HINTS[i]![0]] && !(this.known & 1 << i)) { this.known |= 1 << i; this.save(this.visits); }
    const open = this.known | this.skipped;
    let next = 0;
    while (next < HINTS.length && open & 1 << next) next++;
    if (next !== this.at) { this.at = next; this.waited = 0; }
    if (next >= HINTS.length || !ride.calm) return -1;
    this.waited += dt;
    if (this.waited > PATIENCE) {
      // (the last one passed over: this visit has shown them all)
      if ((this.skipped |= 1 << next, (this.known | this.skipped) === (1 << HINTS.length) - 1)) this.save(this.visits + 1);
      return -1;
    }
    return next;
  }

  private save(visits: number): void { this.store.set(KEY, `${this.known},${visits}`); }
}

/** One quiet line low on the screen while the first ride teaches the keys. */
export class RideHints {
  private readonly el = document.createElement('div');
  private shown = -1;
  readonly plan: HintPlan;

  constructor(store: FlagStore) {
    this.plan = new HintPlan(store);
    this.el.className = 'ride-hint';
    document.body.appendChild(this.el);
  }

  update(dt: number, ride: HintRide): void { this.show(this.plan.step(dt, ride)); }

  /** -1 hides it. */
  show(hint: number): void {
    if (hint === this.shown) return;
    this.shown = hint;
    if (hint >= 0) this.el.replaceChildren(...HINTS[hint]![1].split(/(\[[^\]]+\])/).filter(Boolean).map((part) => {
      if (part[0] !== '[') return document.createTextNode(part);
      const k = document.createElement('kbd');
      k.textContent = part.slice(1, -1);
      return k;
    }));
    this.el.classList.toggle('on', hint >= 0);
  }
}
