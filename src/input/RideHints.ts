import type { FlagStore } from '../flow/DreamPolicy';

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
export type Doing = Exclude<keyof HintRide, 'calm'>;
/** What the player rides with: the keys and the mouse, a pad, or the thumbs on the glass. */
export type Hand = 'keys' | 'pad' | 'touch';
/** The order things are taught in, the same for every hand. */
export const ORDER: readonly Doing[] = ['steered', 'jumped', 'turned', 'grabbed', 'braked'];
/** `[key]` is drawn as a key or a button. */
export const HINTS: Readonly<Record<Hand, Readonly<Record<Doing, string>>>> = {
  keys: {
    steered: 'Mouse or [A] [D]  steer',
    jumped: 'Hold [Space], let go  jump',
    turned: 'Hold [Space] with [A] [D] or [W] [S], let go  spin, flip',
    grabbed: 'In the air  hold [E]  grab',
    braked: 'Hold [Q]  brake',
  },
  pad: {
    steered: 'Left stick  steer',
    jumped: 'Hold [A], let go  jump',
    turned: 'Hold [A], push the left stick, let go  spin, flip',
    grabbed: 'In the air  right stick  grab',
    braked: 'Hold [LT]  brake',
  },
  touch: {
    steered: 'Slide your left thumb  steer',
    jumped: 'Hold [JUMP], let go  jump',
    turned: 'Hold [JUMP], push your left thumb, let go  spin, flip',
    grabbed: 'In the air  hold [GRAB]  grab',
    braked: 'Hold [BRAKE]  brake',
  },
};
/** Where each hand's known hints are kept: someone who rides with the keys still has the pad to learn. */
const KEYS: Readonly<Record<Hand, string>> = { keys: 'sbx.keyHints', pad: 'sbx.padHints', touch: 'sbx.touchHints' };

/** What a button is called on the pad in the player's hands: a PlayStation pad has the same buttons under other names. */
export function onPad(button: string, id = ''): string {
  return /054c|dualsense|dualshock/i.test(id) ? { A: '\u2715', LT: 'L2' }[button] ?? button : button;
}

/** Which hint is due: one at a time, in order, each gone for good once its key was used. */
export class HintPlan {
  private known: number;
  private readonly visits: number;
  private skipped = 0;
  private waited = 0;
  private at = -1;

  constructor(private readonly store: FlagStore, private readonly key = KEYS.keys) {
    const [known, visits, thrown] = (store.get(key) ?? '').split(',').map(Number);
    this.known = known || 0;
    this.visits = visits || 0;
    // Learned before spins and flips were thrown from the take-off: that one hint is new again, for one more visit.
    if (this.known && !thrown) { this.known &= ~(1 << ORDER.indexOf('turned')); this.visits = Math.min(this.visits, VISITS - 1); }
  }

  /** Every hint followed, or shown often enough. */
  get done(): boolean { return this.visits >= VISITS || this.known === (1 << ORDER.length) - 1; }

  /** The index of the hint to show now, or -1. */
  step(dt: number, ride: HintRide): number {
    if (this.done) return -1;
    for (let i = 0; i < ORDER.length; i++) if (ride[ORDER[i]!] && !(this.known & 1 << i)) { this.known |= 1 << i; this.save(this.visits); }
    const open = this.known | this.skipped;
    let next = 0;
    while (next < ORDER.length && open & 1 << next) next++;
    if (next !== this.at) { this.at = next; this.waited = 0; }
    if (next >= ORDER.length || !ride.calm) return -1;
    this.waited += dt;
    if (this.waited > PATIENCE) {
      // (the last one passed over: this visit has shown them all)
      if ((this.skipped |= 1 << next, (this.known | this.skipped) === (1 << ORDER.length) - 1)) this.save(this.visits + 1);
      return -1;
    }
    return next;
  }

  private save(visits: number): void { this.store.set(this.key, `${this.known},${visits},1`); }
}

/** One quiet line low on the screen while the first ride teaches the controls. */
export class RideHints {
  private readonly el = document.createElement('div');
  private readonly plans: Readonly<Record<Hand, HintPlan>>;
  private hand: Hand = 'keys';
  /** What is asked for right now, null = nothing (the touch buttons light up with it). */
  asks: Doing | null = null;

  constructor(store: FlagStore) {
    this.plans = { keys: new HintPlan(store), pad: new HintPlan(store, KEYS.pad), touch: new HintPlan(store, KEYS.touch) };
    this.el.className = 'ride-hint';
    document.body.appendChild(this.el);
  }

  /** `padId`: the name the browser gives the pad. */
  update(dt: number, ride: HintRide, hand: Hand, padId?: string): void {
    const i = this.plans[hand].step(dt, ride), asks = i < 0 ? null : ORDER[i]!;
    if (asks === this.asks && hand === this.hand) return;
    this.asks = asks;
    this.hand = hand;
    if (asks) {
      this.el.dataset.hand = hand;
      this.el.replaceChildren(...HINTS[hand][asks].split(/(\[[^\]]+\])/).filter(Boolean).map((part) => {
        if (part[0] !== '[') return document.createTextNode(part);
        const k = document.createElement('kbd');
        k.textContent = hand === 'pad' ? onPad(part.slice(1, -1), padId) : part.slice(1, -1);
        return k;
      }));
    }
    this.el.classList.toggle('on', asks !== null);
  }
}
