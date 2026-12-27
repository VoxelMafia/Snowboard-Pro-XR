import type { Environment } from '../render/Environment';
import { SUN_DIR, sunTurn, turnSun } from '../render/Sun';
import type { DayCycle } from '../living/DayCycle';
import type { MountainShape } from '../terrain/MountainShape';
import type { SlopeSpline } from '../terrain/SlopeSpline';

/** How fast the sun goes round where a rider crosses a ridge to a side with another light, radians a second. */
const PACE = 0.5;
/** Put down further off than this, m, they find it where it belongs. */
const LEAP = 300;

/** Keeps the sun over the way down on the sides of the giant mountain that would lie in its shade (render/Sun.sunTurn). */
export class SunSide {
  private turn = 0;
  private x = NaN;
  private z = NaN;
  private readonly home = SUN_DIR.clone();

  constructor(private readonly shape: MountainShape, private readonly spline: SlopeSpline, private readonly env: Environment, private readonly day: DayCycle | null) {}

  /** (x, z): where the viewer is in the world. */
  update(x: number, z: number, dt: number): void {
    const f = this.spline.faceAt(x, z), to = sunTurn(f, this.shape.faces[f]!.heading), leap = !(Math.hypot(x - this.x, z - this.z) < LEAP);
    this.x = x; this.z = z;
    let d = (to - this.turn) % (2 * Math.PI);
    if (d === 0) return;
    // (the shorter way round)
    if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
    this.turn = leap || Math.abs(d) < PACE * dt ? to : this.turn + Math.sign(d) * PACE * dt;
    this.env.turnTo(this.turn);
    if (this.day) this.day.face(this.turn); else turnSun(this.home, this.turn, SUN_DIR);
  }
}
