import type { StuntKind } from '../physics/Stunts';
import type { SuperKind } from '../physics/Bindings';
/**
 * What a trick is worth, and how tricks link into a combo. Pure numbers in, numbers out: no clock,
 * no randomness, nothing of the game. TrickTracker feeds it from the physics events.
 */
export const POINTS = {
  /** A spin: 100 for each half turn, and each further half turn is worth 50 more than the one before (180 = 100, 360 = 250, 540 = 450, 720 = 700, 1080 = 1350). */
  spinHalf: 100, spinGrowth: 25,
  /** A flip: 500, and each further one is worth 200 more than the one before (double = 1200, triple = 2100). */
  flip: 500, flipGrowth: 100,
  /** A flip with a full turn or more in it (cork, rodeo, misty): the whole rotation counts this much more. */
  offAxis: 1.2,
  /** A grab: this for the touch, this for each second held (up to grabHoldMax s), all of it times (1 + tweak). */
  grab: 100, grabPerSecond: 150, grabHoldMax: 2,
  /** Each second in the air. */
  airPerSecond: 100,
  /** Taken off switch: rotation and grab count this much more. Landed switch: the whole trick. */
  switchTakeoff: 1.25, switchLanding: 1.1,
  /** The landing: stomped, or sketchy. A crash scores nothing. */
  stomp: 1.2, sketchy: 0.5,
  /** Landed in a jump's sweet spot; landed on a hidden stash. */
  sweetSpot: 1.5, stash: 2,
  /** Rails, boxes and logs: getting on, each metre slid, each quarter turn spun on, each change of slide, and lying across (anything but a 50-50). */
  railOn: 50, railMetre: 25, railSpinQuarter: 100, railChange: 100, railAcross: 75, railFlip: 600,
  /** A line of pieces ridden whole, first piece to the far end of the last, without touching snow; going from one line onto another without touching snow. */
  railLine: 500, railTransfer: 400,
  /** A butter: this for the press, this for each second held (up to butterMax s). Shorter than butterMin s is no butter. */
  butter: 60, butterPerSecond: 150, butterMax: 2, butterMin: 0.4,
  /**
   * Super moves (feet out of the bindings in the air): this for the move, this for each second held
   * (up to superHoldMax s). With a spin or flip in the same air the whole rotation counts superSpin more.
   */
  oneFoot: 300, oneFootPerSecond: 200, canCan: 450, canCanPerSecond: 250, noFoot: 600, noFootPerSecond: 300, superman: 850, supermanPerSecond: 350, boardOff: 1000, boardOffPerSecond: 400, headliner: 1300, headlinerPerSecond: 500, superHoldMax: 2, superSpin: 1.3,
  /** Stunts on a rail, feet out of the bindings (src/physics/Stunts.ts): for the shape, for each second held (up to stuntHoldMax s), and what the same one is worth again on the same rail. */
  flamingo: 250, flamingoPerSecond: 150, skyscraper: 900, skyscraperPerSecond: 350, whirlybird: 1100, whirlybirdPerSecond: 400, lighthouse: 1300, lighthousePerSecond: 450, stuntHoldMax: 4, /** The board hammered back on in the button moment (SlamMoment.ts). */ perfectSlam: 900, stuntAgain: 0.25,
  /** An edge catch pulled back: edgeSave + edgeSaveClose x how close it was (0..1). */
  edgeSave: 40, edgeSaveClose: 60,
} as const;

export const COMBO = {
  /** Seconds on the snow between a landing and the next take-off. In the air, on a rail and in a butter the clock stands still. */
  window: 3,
  /** The multiplier is the number of different tricks in the chain, up to this. */
  maxMultiplier: 10,
  /** What a trick is worth the 1st, 2nd, 3rd ... time among the last `memory` tricks. */
  repeat: [1, 0.6, 0.35, 0.2],
  memory: 8,
} as const;

export function spinPoints(halves: number): number {
  return POINTS.spinHalf * halves + POINTS.spinGrowth * halves * (halves - 1);
}

export function flipPoints(flips: number): number {
  return POINTS.flip * flips + POINTS.flipGrowth * flips * (flips - 1);
}

export function grabPoints(held: number, tweak: number): number {
  if (held <= 0) return 0;
  return (POINTS.grab + POINTS.grabPerSecond * Math.min(POINTS.grabHoldMax, held)) * (1 + Math.max(0, Math.min(1, tweak)));
}

/** What riding lines is worth on top of the sliding itself: `whole` lines ridden end to end, `transfers` from one line to another without touching snow. */
export function linePoints(whole: number, transfers: number): number {
  return POINTS.railLine * whole + POINTS.railTransfer * transfers;
}

/** What a super move is worth: `kind` held for `held` s. */
export function superPoints(kind: SuperKind | '' | undefined, held: number): number {
  if (!kind || held <= 0) return 0;
  const h = Math.min(POINTS.superHoldMax, held);
  if (kind === 'One-foot') return Math.round(POINTS.oneFoot + POINTS.oneFootPerSecond * h);
  if (kind === 'Can-can') return Math.round(POINTS.canCan + POINTS.canCanPerSecond * h);
  if (kind === 'No-foot') return Math.round(POINTS.noFoot + POINTS.noFootPerSecond * h);
  if (kind === 'Superman') return Math.round(POINTS.superman + POINTS.supermanPerSecond * h);
  if (kind === 'Headliner') return Math.round(POINTS.headliner + POINTS.headlinerPerSecond * h);
  return Math.round(POINTS.boardOff + POINTS.boardOffPerSecond * h);
}

/** What a stunt on a rail is worth, held for `held` s; `again`: done before on the same way to the snow. */
export function stuntPoints(kind: StuntKind, held: number, again: boolean): number {
  if (kind === '') return 0;
  const h = Math.min(POINTS.stuntHoldMax, held);
  const p = kind === 'Flamingo' ? POINTS.flamingo + POINTS.flamingoPerSecond * h
    : kind === 'Skyscraper' ? POINTS.skyscraper + POINTS.skyscraperPerSecond * h
    : kind === 'Whirlybird' ? POINTS.whirlybird + POINTS.whirlybirdPerSecond * h
    : kind === 'Lighthouse' ? POINTS.lighthouse + POINTS.lighthousePerSecond * h
    : POINTS.headliner + POINTS.headlinerPerSecond * h;
  return Math.round(p * (again ? POINTS.stuntAgain : 1));
}

export function butterPoints(held: number): number {
  return held < POINTS.butterMin ? 0 : Math.round(POINTS.butter + POINTS.butterPerSecond * Math.min(POINTS.butterMax, held));
}

/** One landed trick, as far as the points go. */
export interface TrickFacts {
  /** Half turns spun and whole flips, both counted from zero. */
  halves: number;
  flips: number;
  /** Seconds a grab was held (0 = none) and how hard it was tweaked, 0..1. */
  grabTime: number;
  tweak: number;
  airTime: number;
  switchTakeoff: boolean;
  switchLanding: boolean;
  /** Points made on rails before this landing. */
  rail: number;
  stomped: boolean;
  sweetSpot: boolean;
  stash: boolean;
  /** Super move held this air ('' = none) and for how long, s. Absent = none. */
  superKind?: SuperKind | '';
  superTime?: number;
  /** Perfect slams since the last landing. */
  slams?: number;
}

export function trickPoints(f: TrickFacts): number {
  let rotation = spinPoints(f.halves) + flipPoints(f.flips);
  if (f.flips > 0 && f.halves >= 2) rotation *= POINTS.offAxis;
  if (f.superKind) rotation *= POINTS.superSpin;
  let p = rotation + grabPoints(f.grabTime, f.tweak) + superPoints(f.superKind, f.superTime ?? 0);
  if (f.switchTakeoff) p *= POINTS.switchTakeoff;
  p += f.rail + (f.slams ?? 0) * POINTS.perfectSlam + f.airTime * POINTS.airPerSecond;
  if (f.switchLanding) p *= POINTS.switchLanding;
  p *= f.stomped ? POINTS.stomp : POINTS.sketchy;
  if (f.sweetSpot) p *= POINTS.sweetSpot;
  if (f.stash) p *= POINTS.stash;
  return Math.round(p);
}

const CHAIN = 64;

/**
 * Tricks linked one after the other. Each adds its points; the chain is worth those points times
 * the number of different tricks in it. It banks when the rider has ridden on for `window` seconds
 * without the next trick, and a crash loses it. A trick done again and again is worth less each time.
 */
export class Combo {
  /** Tricks in the chain, how many of them differ, and their points before the multiplier. */
  links = 0;
  distinct = 0;
  points = 0;
  /** Seconds left on the snow before it banks. */
  timer = 0;
  private readonly chain: string[] = new Array<string>(CHAIN).fill('');
  private readonly recent: string[] = new Array<string>(COMBO.memory).fill('');
  private at = 0;

  get multiplier(): number {
    return Math.min(COMBO.maxMultiplier, Math.max(1, this.distinct));
  }

  /** What the chain banks for as it stands. */
  get value(): number {
    return Math.round(this.points * this.multiplier);
  }

  /** Link a trick in. Returns what it counted for, after the cut for repeating it. */
  add(name: string, points: number): number {
    let before = 0;
    for (let i = 0; i < this.recent.length; i++) if (this.recent[i] === name) before++;
    this.recent[this.at] = name;
    this.at = (this.at + 1) % this.recent.length;
    const worth = Math.round(points * COMBO.repeat[Math.min(before, COMBO.repeat.length - 1)]!);
    let fresh = true;
    const n = Math.min(this.links, CHAIN);
    for (let i = 0; i < n; i++) if (this.chain[i] === name) { fresh = false; break; }
    if (this.links < CHAIN) this.chain[this.links] = name;
    this.links++;
    if (fresh) this.distinct++;
    this.points += worth;
    this.timer = COMBO.window;
    return worth;
  }

  /** Time passing on the snow (`held`: in the air, on a rail or in a butter, where the clock stands still). True when the chain has just run out and is to be banked. */
  tick(dt: number, held: boolean): boolean {
    if (this.links === 0 || held) return false;
    this.timer -= dt;
    return this.timer <= 0;
  }

  /** End the chain and return what it banks for. */
  bank(): number {
    const v = this.value;
    this.drop();
    return v;
  }

  /** A crash: the chain is gone. */
  drop(): void {
    this.links = this.distinct = this.points = this.timer = 0;
  }

  reset(): void {
    this.drop();
    this.recent.fill('');
    this.at = 0;
  }
}
