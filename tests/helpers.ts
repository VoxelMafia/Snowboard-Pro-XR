import type { Ground, GroundSample } from '../src/terrain/Ground';
import type { SurfaceType } from '../src/physics/SurfaceModel';

/** Infinite plane falling toward -Z at `pitchDeg`. Pitch 0 = flat. */
export class InclinedPlane implements Ground {
  private readonly t: number;
  private readonly nx = 0;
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
    out.normal.set(this.nx, this.ny, this.nz);
    out.surface = this.surface;
    return out;
  }
}
