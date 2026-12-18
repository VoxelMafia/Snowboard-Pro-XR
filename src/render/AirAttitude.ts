import * as THREE from 'three';

const TAU = Math.PI * 2;

/**
 * How the rider and board hang in the air. Physics counts the spin and the flip as two angles; drawn
 * one on top of the other they would swing the axis about with the board. A real rider turns about
 * two steady lines: the spin about the long axis of the body, and the flip about one level line
 * across the take-off, which stays put however far the spin has gone.
 */
export class AirAttitude {
  /** Along the board, level with its base. */
  readonly forward = new THREE.Vector3(0, 0, -1);
  /** The line the flip turns about, and how far round it is (+ = backflip). */
  readonly axis = new THREE.Vector3(1, 0, 0);
  flip = 0;
  /** How much of the edge angle is drawn: spinning or flipping, the board hangs level under the body. */
  edge = 1;
  private readonly v = new THREE.Vector3();
  private readonly e = new THREE.Vector3();

  /**
   * up: the body's long axis (already eased); takeoff: which way the board pointed leaving the snow;
   * flip: the flip so far (ignored on the snow, where what was left of it at touchdown eases out);
   * ttl: seconds to the snow.
   */
  update(dt: number, air: boolean, forward: THREE.Vector3, up: THREE.Vector3, takeoff: THREE.Vector3, flip: number, spinRate: number, ttl = 1): void {
    this.forward.copy(forward);
    if (air) {
      // The nose was pitched by the lip, and physics turns it about the vertical while the body's
      // long axis leans with the slope. Laid flat under the body as it is, the board would turn in
      // fits and starts (off a steep face it stood still, then whipped half round in a frame, as the
      // nose swung past that axis). So the spin is drawn as what it is: the board as it left the
      // snow, turned about the body's axis by exactly as much as it has spun, at an even rate.
      const u = this.forward, e = this.e;
      const spun = Math.atan2(takeoff.z * forward.x - takeoff.x * forward.z, takeoff.x * forward.x + takeoff.z * forward.z);
      u.copy(takeoff).addScaledVector(up, -takeoff.dot(up));
      if (u.lengthSq() < 1e-6) u.copy(takeoff);
      u.normalize().applyAxisAngle(up, spun);
      // Coming down it eases onto the line the board will lie on in the snow: the same compass heading.
      const near = Math.max(0, Math.min(1, 1 - ttl / 0.35)), w = near * near * (3 - 2 * near);
      if (w > 0 && up.y > 0.2) {
        e.set(forward.x, -(up.x * forward.x + up.z * forward.z) / up.y, forward.z);
        if (e.lengthSq() > 1e-6) u.lerp(e.normalize(), w).normalize();
      }
      this.v.crossVectors(takeoff, up);
      if (this.v.lengthSq() > 1e-6) this.axis.copy(this.v).normalize();
      this.flip = flip;
    } else if (this.flip !== 0) {
      this.flip = (this.flip - Math.round(this.flip / TAU) * TAU) * Math.exp(-10 * dt);
      if (Math.abs(this.flip) < 1e-3) this.flip = 0;
    }
    const turning = air ? Math.min(1, Math.max(Math.abs(spinRate) / 4, Math.abs(flip) / 0.8)) : 0;
    this.edge += (1 - 0.8 * turning - this.edge) * Math.min(1, dt * 6);
  }
}
