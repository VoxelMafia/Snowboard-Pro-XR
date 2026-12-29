import { Vector3 } from 'three';

/** A straight slide feature in world space; `a` -> `b` is the top surface centre line. */
export interface Rail {
  id: number;
  kind: 'rail' | 'box';
  a: Vector3;
  b: Vector3;
  /** Unit direction a -> b. */
  dir: Vector3;
  length: number;
  /** Kinetic friction coefficient while sliding. */
  friction: number;
  /** Horizontal snap-lock radius, metres. */
  capture: number;
  /**
   * A line: straight pieces laid end to end (bends, kinks, small gaps to hop). `line` is the line's
   * id (0 = a piece on its own), `piece` this one's place in it and `pieces` how many there are.
   */
  line: number;
  piece: number;
  pieces: number;
  /** The piece that carries straight on where this one ends (its `a` meets this `b`), and the one before. Null at a gap or at the line's end. */
  next: Rail | null;
  prev: Rail | null;
  /** What the board slides on: steel throws sparks and rings, wood and bark scrape snow and splinters. */
  surface: RailSurface;
  /** A free-standing steel tube (crazy rails): solid to a body passing at its height, not only a slide. */
  solid: boolean;
  /** An avalanche fence or a wooden one: met at a slant a body scrapes along it. */
  fence: boolean;
  /** A fallen trunk or a fence: how much thicker than a tube it is, m. A body passing at its height is turned aside by it too (0: nothing to run into). */
  thick: number;
  /** Nothing eases a rider round it: who rides into it hits it (the canyon). */
  bare: boolean;
  /** The old ropeway's cable: how high its lower end hangs on a pylon, and its upper one by the ruined station's crib, m over the snow (0 = none there). */
  mast?: { end: number; crib: number; /** The lowest snow under that crib, world height: its walls reach down to there. */ foot: number };
}

export type RailSurface = 'metal' | 'wood';

/** On a line the balance is easier than on one piece: the pendulum tips this much slower, and the rider may lean this much further before falling. */
export const LINE_STIFFNESS = 0.6, LINE_FALL = 1.3;

export interface RailProvider {
  /** Rails near world (x, z). The returned array may be reused between calls; do not hold it. */
  near(x: number, z: number): readonly Rail[];
}

export function makeRail(id: number, kind: 'rail' | 'box', a: Vector3, b: Vector3): Rail {
  const dir = new Vector3().subVectors(b, a);
  const length = dir.length();
  dir.divideScalar(length);
  return {
    id,
    kind,
    a: a.clone(),
    b: b.clone(),
    dir,
    length,
    friction: kind === 'box' ? 0.07 : 0.045,
    capture: kind === 'box' ? 0.4 : 0.28,
    line: 0, piece: 0, pieces: 1, next: null, prev: null, surface: 'metal', solid: false, fence: false, bare: false, thick: 0,
  };
}

/** Ends closer than this (m) carry straight on; further apart is a gap to hop. */
export const JOIN_GAP = 0.35;

/**
 * Make one line of the pieces, given in riding order: each knows its place, and where one ends
 * on the start of the next the board is handed over without leaving the grind.
 */
export function linkRails(line: number, pieces: readonly Rail[]): void {
  for (let i = 0; i < pieces.length; i++) {
    const r = pieces[i]!;
    r.line = line; r.piece = i; r.pieces = pieces.length;
    r.prev = r.next = null;
  }
  for (let i = 1; i < pieces.length; i++) {
    const p = pieces[i - 1]!, r = pieces[i]!;
    if (p.b.distanceTo(r.a) < JOIN_GAP) { p.next = r; r.prev = p; }
  }
}

/** Static list provider (tests, small scenes). */
export class StaticRails implements RailProvider {
  constructor(readonly rails: Rail[]) {}
  near(): readonly Rail[] {
    return this.rails;
  }
}
