import { SlamMoment } from './SlamMoment';
import { Stunt, SLAM_AT, type StuntKind } from './Stunts';

/**
 * Super moves: the feet come out of the bindings in the air and strap back in before the snow.
 * Big, arcade, held shapes for long hang time:
 *
 * - One-foot:  one foot off, the board hanging on the other. With a grab and the trailing foot off,
 *              that leg is boned out long in front ("One-foot Indy").
 * - Can-can:   the leading foot off with a grab: that leg kicked high across over the board.
 * - No-foot:   both feet off, a hand on the board: a wide split over it.
 * - Superman:  both feet off, the hands on the nose of the board: the body stretched out flat
 *              behind it, flying (both feet off with the nose grab, right stick up on the pad).
 * - Board-off: both feet off and no grab: the board comes up into the hands, held up high.
 *
 * The rider asks for a foot out (RiderInputState.feet); it comes out, or straps back in, over
 * STRAP_TIME. Near the snow (AUTO_STRAP_AT seconds before touchdown) the feet strap in by
 * themselves (earlier with the board up: it has to come back under them first), the way a grab lets go by itself: late on one foot the landing is sketchy, only a
 * board still up in the hands at touchdown is a fall. Pure numbers, nothing allocated per step.
 *
 * The biggest ones are played as stunts (Stunts.ts), in the air and on rails:
 * - Headliner: both feet off with the tail grab (right stick down): the board as a guitar, then hammered back on.
 */
export type SuperKind = '' | 'One-foot' | 'Can-can' | 'No-foot' | 'Superman' | 'Board-off' | 'Headliner';

/** Seconds for a foot to come out of its binding, or to strap back in. */
export const STRAP_TIME = 0.25;
/** Seconds for the board to come up into the hands, or back down under the feet. */
export const BOARD_TIME = 0.25;
/** The feet strap in by themselves this many seconds before the snow. */
export const AUTO_STRAP_AT = 0.4;
/** No foot comes out in the first part of an air: a hop over a bump is not a super move. */
export const MIN_AIR = 0.15;
/** Held at least this long, a super move counts. */
export const SUPER_MIN = 0.2;
/** A foot further out than this at touchdown makes the landing sketchy; a board further up, a fall. */
export const LATE_FOOT = 0.15;
export const LATE_BOARD = 0.3;

/** `feet` bits in RiderInputState: the leading foot, the trailing foot. */
export const FRONT_FOOT = 1, BACK_FOOT = 2;

const RANK: Record<SuperKind, number> = { '': 0, 'One-foot': 1, 'Can-can': 2, 'No-foot': 3, 'Superman': 4, 'Board-off': 5, 'Headliner': 6 };
/** Best first. */
const KINDS: readonly SuperKind[] = ['Headliner', 'Board-off', 'Superman', 'No-foot', 'Can-can', 'One-foot'];

export class Bindings {
  /** 0 strapped in .. 1 right out: the leading foot, the trailing foot. */
  front = 0;
  back = 0;
  /** 0 under the feet .. 1 up in the hands. */
  board = 0;
  /** The move being held now. */
  kind: SuperKind = '';
  /** The shape the body is in or easing out of: the last move held this air ('' once strapped in). */
  look: SuperKind = '';
  /** The big one being played, on a rail or in the air. */
  readonly stunt = new Stunt();
  /** Full of flow (TrickTracker.energy): the biggest moves are open. Without it both feet out on a rail is the squat, and the guitar the no-footer. */
  charged = true;
  /** The button moment as its board comes back down. */
  readonly moment = new SlamMoment();
  /** The stunt began on a rail: it belongs to that rail's trick, wherever it ends. */
  private fromRail = false;
  /** Seconds each move has been held this air, by RANK. */
  private readonly held = new Float64Array(7);

  /** Every foot in and the board under it. */
  get strapped(): boolean {
    return this.front === 0 && this.back === 0 && this.board === 0;
  }

  reset(): void {
    this.front = this.back = this.board = 0;
    this.kind = this.look = '';
    this.held.fill(0);
    this.stunt.reset();
    this.moment.reset();
    this.fromRail = false;
  }

  /** On the snow or crashed: strapped in, and this air's tally starts again next time. */
  ground(): void {
    this.reset();
  }

  /**
   * The board has come down on a rail, with `left` s of it ahead. Feet asked for go straight on into the rail's
   * own stunt from wherever they are in the air (a Superman folds into the handstand); else they strap in.
   */
  lock(feet: number, foreAft: number, left: number): void {
    const st = this.stunt, out = Math.min(this.front, this.back);
    this.held.fill(0);
    this.kind = this.look = '';
    this.front = this.back = this.board = 0;
    this.fromRail = st.active;
    if (st.active || (feet & 3) !== 3 || out < 0.5 || !this.charged) return;
    const to: StuntKind = foreAft < -0.45 ? 'Headliner' : 'Skyscraper';
    // (the feet are out already: the first part of the way is behind them)
    if (st.fits(to, left)) { st.start(to, 0.12); this.fromRail = true; }
  }

  /** One step on a rail: the shape asked for, and the seconds to the end of the line. */
  slide(want: StuntKind, foot: 0 | 1, left: number, dt: number): void {
    const st = this.stunt;
    if (!st.active || st.u < 0.2) st.foot = foot;
    if (!st.active) this.fromRail = true;
    st.step(want, left, dt);
    this.moment.step(st, left, dt);
    this.fromStunt();
  }

  /** The stunt that just ended belongs to the rail trick (and not to an air of its own). */
  get onRail(): boolean { return this.fromRail; }

  /** Feet and board as the stunt has them, for everything that only asks those. */
  private fromStunt(): void {
    const st = this.stunt;
    if (!st.active) { this.front = this.back = this.board = 0; this.kind = this.look = ''; return; }
    const back = Math.max(0, 1 - st.u / SLAM_AT), out = st.closing ? back : st.from === '' ? Math.min(1, st.u * 3) : 1;
    const one = !st.big;
    this.front = one && st.foot === 1 ? 0 : out;
    this.back = one && st.foot === 0 ? 0 : out;
    // (in the hands, or the rider standing on them: neither may meet the snow)
    this.board = one ? 0 : out;
    this.kind = '';
    this.look = '';
  }

  /**
   * One step in the air. `feet`: FRONT_FOOT | BACK_FOOT bits asked for; `grab`: a hand is on the
   * board (`noseGrab`: on its nose, for the Superman); `guitar`: the board asked for as one (`tail`: riding switch);
   * `airTime` s into the air; `timeToLand` s to the snow.
   */
  step(feet: number, grab: boolean, airTime: number, timeToLand: number, dt: number, noseGrab = false, guitar = false, tail = false): void {
    const st = this.stunt;
    const play = (feet & 3) === 3 && guitar && (this.charged || st.active);
    if (st.active || (play && airTime > MIN_AIR && st.fits('Headliner', timeToLand))) {
      if (!st.active) { this.fromRail = false; st.tail = tail; }
      st.step(play || ((feet & 3) === 3 && st.to === 'Headliner') ? 'Headliner' : '', timeToLand, dt);
      this.moment.step(st, timeToLand, dt);
      if (st.to === 'Headliner' && st.u >= 0.6 && !this.fromRail) this.held[6] = Math.max(SUPER_MIN, this.held[6]! + dt); // (once the shape is there it counts, however short the air)
      this.fromStunt();
      if (this.board > 0.9 && st.to === 'Headliner') this.kind = 'Headliner';
      return;
    }
    // Time enough left to get the board back down and both feet in, with a little to spare: else strap in now.
    const open = airTime > MIN_AIR && timeToLand > Math.max(AUTO_STRAP_AT, this.board * BOARD_TIME + STRAP_TIME + 0.1);
    const wantF = open && (feet & FRONT_FOOT) !== 0 ? 1 : 0;
    const wantB = open && (feet & BACK_FOOT) !== 0 ? 1 : 0;
    const wantBoard = wantF && wantB && !grab ? 1 : 0;
    const k = dt / STRAP_TIME, kb = dt / BOARD_TIME;
    // The board comes up only once both feet are out, and goes back under them before any foot straps in.
    if (wantBoard && this.front >= 1 && this.back >= 1) this.board = Math.min(1, this.board + kb);
    else if (!wantBoard) this.board = Math.max(0, this.board - kb);
    const boardUp = this.board > 0;
    this.front = boardUp ? this.front : toward(this.front, wantF, k);
    this.back = boardUp ? this.back : toward(this.back, wantB, k);
    const f = this.front > 0.9, b = this.back > 0.9;
    this.kind = this.board > 0.9 ? 'Board-off'
      : f && b ? (grab && noseGrab ? 'Superman' : 'No-foot')
      : f && grab ? 'Can-can'
      : f || b ? 'One-foot' : '';
    if (this.kind) { const r = RANK[this.kind]; this.held[r] = this.held[r]! + dt; this.look = this.kind; }
    // (easing in or out of a shape the look stays, so the body goes back the way it came)
    else if (this.strapped) this.look = '';
    else if (!this.look) this.look = f || b ? 'One-foot' : this.front > 0 && this.back > 0 ? (grab && noseGrab ? 'Superman' : wantBoard ? 'Board-off' : 'No-foot') : this.front > 0 && grab ? 'Can-can' : 'One-foot';
  }

  /** Best move held long enough this air, and for how long, without allocating: written into `out` ('' and 0 if none). */
  bestInto(out: { superKind?: SuperKind; superTime?: number }): void {
    out.superKind = '';
    out.superTime = 0;
    for (let i = 0; i < KINDS.length; i++) {
      const t = this.held[RANK[KINDS[i]!]]!;
      if (t >= SUPER_MIN) { out.superKind = KINDS[i]!; out.superTime = t; return; }
    }
  }

  /** What touching down now means: 'fall' with the board still up, 'late' with a foot still out, else 'clean'. */
  touchdown(): 'fall' | 'late' | 'clean' {
    if (this.stunt.active && !this.stunt.closing) return 'fall';
    if (this.board > LATE_BOARD) return 'fall';
    if (this.front > LATE_FOOT || this.back > LATE_FOOT) return 'late';
    return 'clean';
  }

  static rank(k: SuperKind): number {
    return RANK[k];
  }
}

function toward(v: number, to: number, k: number): number {
  return v < to ? Math.min(to, v + k) : Math.max(to, v - k);
}
