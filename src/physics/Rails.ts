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
}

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
  };
}

/** Static list provider (tests, small scenes). */
export class StaticRails implements RailProvider {
  constructor(readonly rails: Rail[]) {}
  near(): readonly Rail[] {
    return this.rails;
  }
}
