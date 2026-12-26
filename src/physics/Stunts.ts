/**
 * Stunts: the big moves with the feet out of the bindings, on rails and logs (and, for the board guitar, in
 * the air too). One small state machine says which one the rider is in, which one they are on the way to, and
 * how far along; Bindings owns it, the physics feeds it, and everything drawn or heard reads it.
 *
 * - Flamingo:   one foot out on a rail: a one-legged squat, the free leg long out in front.
 * - Skyscraper: a handstand on the board while it slides.
 * - Whirlybird: that handstand spinning round, the legs thrown wide.
 * - Lighthouse: one arm on the bare rail, the board held out in the other hand.
 * - Headliner:  the board played like a guitar, standing on the rail in the boots or in mid-air; it ends in a
 *               turn round the body's own axis, the board swung overhead and hammered back on under the feet.
 *
 * A move once begun is finished before the next one starts, so the body always has somewhere to go and nothing
 * snaps. Near the end of the line (or the snow) the rider comes back by themself, quicker if time is short.
 * Pure numbers, nothing allocated per step.
 */
export type StuntKind = '' | 'Flamingo' | 'Skyscraper' | 'Whirlybird' | 'Lighthouse' | 'Headliner';
export const STUNTS: readonly StuntKind[] = ['', 'Flamingo', 'Skyscraper', 'Whirlybird', 'Lighthouse', 'Headliner'];

/** Held at least this long before the next move begins: each shape gets to be seen. */
export const STUNT_HOLD = 0.3;
/** The moment on the way back to riding when the boots hit the bindings (a share of that move). */
export const SLAM_AT = 0.8;
/** A move may be played this much quicker than its own time when the air or the rail is short. */
const RUSH = 2;
/** A move this young may still become another one, s: two buttons and a stick are never pressed in the same instant. */
const YOUNG = 0.12;
/** Room kept between the last boot in and the end of the rail, s. */
const SPARE = 0.12;

/** Seconds a move from one shape to another takes ('' = riding). */
export function stuntTime(from: StuntKind, to: StuntKind): number {
  if (from === 'Flamingo' || to === 'Flamingo') return 0.3;
  if (to === '') return from === 'Headliner' ? 0.85 : from === 'Lighthouse' ? 0.75 : 0.7;
  if (from === '') return to === 'Headliner' ? 0.55 : 0.6;
  if (to === 'Headliner') return 0.85;
  if (from === 'Headliner') return 0.8;
  return from === 'Lighthouse' || to === 'Lighthouse' ? 0.65 : 0.4;
}

/** The next shape on the way from one to another: the spin and the one-arm stand grow out of the handstand. */
export function stuntVia(from: StuntKind, to: StuntKind): StuntKind {
  if (from === to) return to;
  if (from === 'Flamingo' || (to === 'Flamingo' && from !== '')) return '';
  const top = to === 'Whirlybird' || to === 'Lighthouse';
  if (top && (from === '' || from === 'Headliner')) return 'Skyscraper';
  if (from === 'Lighthouse' && to === 'Whirlybird') return 'Skyscraper';
  return to;
}

export class Stunt {
  /** On the way from one shape to the next; `u` 0..1 of that move, 1 = there and holding. */
  from: StuntKind = '';
  to: StuntKind = '';
  u = 1;
  /** Seconds `to` has been held since the move into it was done. */
  held = 0;
  /** The foot that is out in a Flamingo: 0 leading, 1 trailing. */
  foot: 0 | 1 = 0;
  /** The tail leads: the shapes that face the way back are mirrored. */
  tail = false;
  /** What happened in this step: a shape was reached, a shape was left after `endedHeld` s, the boots hit the bindings. */
  reached: StuntKind = '';
  ended: StuntKind = '';
  endedHeld = 0;
  slam = false;

  /** Out of the ordinary riding stance at all. */
  get active(): boolean { return this.to !== '' || this.from !== ''; }
  /** On the way back to riding. */
  get closing(): boolean { return this.to === '' && this.from !== ''; }
  /** Both feet out, and so none of the ordinary board tricks underneath. */
  get big(): boolean { return this.active && this.from !== 'Flamingo' && this.to !== 'Flamingo'; }

  reset(): void {
    this.from = this.to = this.reached = this.ended = '';
    this.u = 1;
    this.held = this.endedHeld = 0;
    this.slam = false;
  }

  /** Seconds until the rider would be strapped in again if they started back now. */
  needed(): number {
    if (!this.active) return 0;
    const rest = (1 - this.u) * stuntTime(this.from, this.to);
    return this.to === '' ? rest : rest + stuntTime(this.to, '');
  }

  /** Is there time for `to` and back in `left` seconds? */
  fits(to: StuntKind, left: number): boolean {
    return left > 0.62 * (stuntTime(this.to, to) + stuntTime(to, '')) + STUNT_HOLD + SPARE;
  }

  /** Begin a move at once, `u` of it already done (straight out of a move in the air). */
  start(to: StuntKind, u = 0): void {
    if (this.to !== '') { this.ended = this.to; this.endedHeld = this.held; }
    this.from = this.to;
    this.to = to;
    this.u = u;
    this.held = 0;
  }

  /** One step: `want` is the shape asked for, `left` the seconds to the end of the rail or to the snow. */
  step(want: StuntKind, left: number, dt: number): void {
    this.reached = this.ended = '';
    this.slam = false;
    const young = this.u * stuntTime(this.from, this.to);
    if (this.from === '' && this.to !== '' && young < YOUNG && want !== '' && this.u < 1) {
      const to = stuntVia('', want);
      if (to !== this.to && this.fits(to, left)) { this.to = to; this.u = young / stuntTime('', to); }
    }
    if (this.u < 1) {
      const rush = Math.max(1, Math.min(RUSH, this.needed() / Math.max(0.05, left - SPARE)));
      const was = this.u;
      this.u = Math.min(1, was + (dt * rush) / stuntTime(this.from, this.to));
      if (this.to === '' && was < SLAM_AT && this.u >= SLAM_AT) this.slam = true;
      // (named as the shape opens, not once it has been standing a while)
      if (this.to !== '' && was < 0.6 && this.u >= 0.6) this.reached = this.to;
      if (this.u === 1 && this.to === '') this.from = '';
      return;
    }
    if (this.to !== '') {
      this.held += dt;
      if (left < stuntTime(this.to, '') + SPARE) { this.start(''); return; }
      if (this.held < STUNT_HOLD) return;
    }
    const next = stuntVia(this.to, want);
    if (next === this.to) return;
    // (too little rail left for the next shape: straight back to riding from here)
    if (next === '' || this.fits(next, left)) this.start(next);
  }
}
