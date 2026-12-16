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

  /**
   * up: the body's long axis (already eased); takeoff: which way the board pointed leaving the snow;
   * flip: the flip so far (ignored on the snow, where what was left of it at touchdown eases out).
   */
  update(dt: number, air: boolean, forward: THREE.Vector3, up: THREE.Vector3, takeoff: THREE.Vector3, flip: number, spinRate: number): void {
    this.forward.copy(forward);
    if (air) {
      // The nose was pitched up by the lip. Kept while the board turns, it would lean the body a new
      // way at every point of the spin: lay the board square under the body instead.
      this.forward.addScaledVector(up, -forward.dot(up));
      if (this.forward.lengthSq() < 1e-6) this.forward.copy(forward);
      this.forward.normalize();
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
