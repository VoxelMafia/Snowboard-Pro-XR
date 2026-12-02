import { Vector3 } from 'three';
import type { Ground, GroundSample } from '../src/terrain/Ground';
import type { SurfaceType } from '../src/physics/SurfaceModel';
import type { RiderInputState } from '../src/physics/Biomechanics';
import type { SnowboardPhysics } from '../src/physics/SnowboardPhysics';

/** Infinite plane falling toward -Z at `pitchDeg`. Pitch 0 = flat. */
export class InclinedPlane implements Ground {
  private readonly t: number;
  private readonly ny: number;
  private readonly nz: number;
  constructor(pitchDeg: number, private readonly surface: SurfaceType = 'groomer') {
    const p = (pitchDeg * Math.PI) / 180;
    this.t = Math.tan(p);
    // height = t * z (lower as z decreases) -> normal (0, cos p, -sin p)
    this.ny = Math.cos(p);
    this.nz = -Math.sin(p);
  }
  sample(_x: number, z: number, out: GroundSample): GroundSample {
    out.height = this.t * z;
    out.normal.set(0, this.ny, this.nz);
    out.surface = this.surface;
    return out;
  }
}

/**
 * Ground whose height depends only on distance travelled d = -z (riding toward -Z):
 * y = -tan(pitch) * d + profile(d). Normals from a central difference.
 */
export class ProfileGround implements Ground {
  private readonly t: number;
  constructor(pitchDeg: number, readonly profile: (d: number) => number) {
    this.t = Math.tan((pitchDeg * Math.PI) / 180);
  }
  height(d: number): number {
    return -this.t * d + this.profile(d);
  }
  sample(_x: number, z: number, out: GroundSample): GroundSample {
    const d = -z;
    const e = 0.02;
    out.height = this.height(d);
    const dyd = (this.height(d + e) - this.height(d - e)) / (2 * e); // dy/dd ; dy/dz = -dyd
    out.normal.set(0, 1, dyd).normalize(); // normal of y = f(z) is (0, 1, -f'(z))
    out.surface = 'groomer';
    return out;
  }
}

/** Run until `until` returns true or maxSteps; returns steps taken. */
export function run(
  p: SnowboardPhysics,
  input: RiderInputState,
  maxSteps: number,
  each?: (i: number) => void,
  until?: () => boolean,
): number {
  for (let i = 0; i < maxSteps; i++) {
    each?.(i);
    p.step(input, 1 / 120);
    if (p.state.crashed || until?.()) return i + 1;
  }
  return maxSteps;
}

export const v3 = (x = 0, y = 0, z = 0): Vector3 => new Vector3(x, y, z);
