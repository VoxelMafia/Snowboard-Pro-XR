/**
 * Super moves: the feet come out of the bindings in the air and strap back in before the snow.
 *
 * - One-foot:  one foot kicked off the board, which hangs on the other.
 * - No-foot:   both feet off, the board held under the rider by a grab.
 * - Board-off: both feet off and no grab: the board comes up into the hands, away from the body.
 *
 * The rider asks for a foot out (RiderInputState.feet); it comes out, or straps back in, over
 * STRAP_TIME. Near the snow (AUTO_STRAP_AT seconds before touchdown) the feet strap in by
 * themselves (earlier with the board up: it has to come back under them first), the way a grab lets go by itself: late on one foot the landing is sketchy, only a
 * board still up in the hands at touchdown is a fall. Pure numbers, nothing allocated per step.
 */
export type SuperKind = '' | 'One-foot' | 'No-foot' | 'Board-off';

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

const RANK: Record<SuperKind, number> = { '': 0, 'One-foot': 1, 'No-foot': 2, 'Board-off': 3 };

export class Bindings {
  /** 0 strapped in .. 1 right out: the leading foot, the trailing foot. */
  front = 0;
  back = 0;
  /** 0 under the feet .. 1 up in the hands. */
  board = 0;
  /** The move being held now. */
  kind: SuperKind = '';
  /** Seconds each move has been held this air. */
  private oneFoot = 0;
  private noFoot = 0;
  private boardOff = 0;

  /** Every foot in and the board under it. */
  get strapped(): boolean {
    return this.front === 0 && this.back === 0 && this.board === 0;
  }

  reset(): void {
    this.front = this.back = this.board = 0;
    this.kind = '';
    this.oneFoot = this.noFoot = this.boardOff = 0;
  }

  /** On the snow, on a rail or crashed: strapped in, and this air's tally starts again next time. */
  ground(): void {
    this.reset();
  }

  /**
   * One step in the air. `feet`: FRONT_FOOT | BACK_FOOT bits asked for; `grab`: a hand is on the
   * board; `airTime` s into the air; `timeToLand` s to the snow.
   */
  step(feet: number, grab: boolean, airTime: number, timeToLand: number, dt: number): void {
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
    this.kind = this.board > 0.9 ? 'Board-off' : this.front > 0.9 && this.back > 0.9 ? 'No-foot' : this.front > 0.9 || this.back > 0.9 ? 'One-foot' : '';
    if (this.kind === 'One-foot') this.oneFoot += dt;
    else if (this.kind === 'No-foot') this.noFoot += dt;
    else if (this.kind === 'Board-off') this.boardOff += dt;
  }

  /** Best move's kind and time without allocating: written into `out`. */
  bestInto(out: { superKind?: SuperKind; superTime?: number }): void {
    out.superKind = '';
    out.superTime = 0;
    const tally: [SuperKind, number][] = BEST_ORDER;
    tally[0]![1] = this.boardOff; tally[1]![1] = this.noFoot; tally[2]![1] = this.oneFoot;
    for (let i = 0; i < tally.length; i++) if (tally[i]![1] >= SUPER_MIN) { out.superKind = tally[i]![0]; out.superTime = tally[i]![1]; return; }
  }

  /** What touching down now means: 'fall' with the board still up, 'late' with a foot still out, else 'clean'. */
  touchdown(): 'fall' | 'late' | 'clean' {
    if (this.board > LATE_BOARD) return 'fall';
    if (this.front > LATE_FOOT || this.back > LATE_FOOT) return 'late';
    return 'clean';
  }

  static rank(k: SuperKind): number {
    return RANK[k];
  }
}

const BEST_ORDER: [SuperKind, number][] = [['Board-off', 0], ['No-foot', 0], ['One-foot', 0]];

function toward(v: number, to: number, k: number): number {
  return v < to ? Math.min(to, v + k) : Math.max(to, v - k);
}
