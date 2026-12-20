import * as THREE from 'three';

/**
 * How much of a trick the first-person view turns with (Darius 2026-12-20: "spin the camera with
 * first person spins and flips also vr").
 *  - full: spins and flips both turn the view, the horizon goes round with the rider;
 *  - spins: only spins turn it, the horizon stays level through flips;
 *  - off: the view keeps looking down the line (the old behaviour).
 * In VR, spins already turn the view through the body itself (input.turn), so there only flips are added.
 */
export type TrickCam = 'full' | 'spins' | 'off';
export const TRICK_CAMS: readonly TrickCam[] = ['full', 'spins', 'off'];

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * The extra world rotation the first-person view takes from the trick in progress. In the air it
 * follows the spin 1:1; back on the snow it unwinds the short way round to the line of travel
 * (a 180 carries on round in the spin's own direction and settles in about 0.6 s, a 360 has nothing left to undo).
 * Allocates nothing per frame.
 */
export class TrickView {
  mode: TrickCam = 'full';
  /** Spin turned into the view, rad about world up. */
  spin = 0;
  private spinVel = 0;
  private wasFlying = false;
  private readonly spinQ = new THREE.Quaternion();
  private readonly flipQ = new THREE.Quaternion();
  /** World rotation to put in front of the view (identity when nothing turns). */
  readonly q = new THREE.Quaternion();
  private readonly inv = new THREE.Quaternion();

  /** Spin and flip as the drawn rider has them; spinsFromBody: VR, where the body already turns the view. */
  update(dt: number, flying: boolean, spinAngle: number, flip: number, flipAxis: THREE.Vector3, spinsFromBody: boolean): void {
    const useSpin = this.mode !== 'off' && !spinsFromBody;
    if (flying && useSpin) {
      // Spin rate carried into the landing, so the unwind starts as a continuation, not a jerk.
      if (this.wasFlying && dt > 0) this.spinVel = (spinAngle - this.spin) / dt;
      else this.spinVel = 0;
      this.spin = spinAngle;
    } else {
      if (this.wasFlying || !useSpin) {
        this.spin -= Math.round(this.spin / TAU) * TAU;
        // Keep only the part of the spin rate heading back to the line, and no more than lands there
        // without overshooting (critically damped from x0 with v0 ≥ -k·x0 never crosses zero).
        this.spinVel = this.spinVel * this.spin < 0 ? Math.sign(this.spinVel) * Math.min(Math.abs(this.spinVel), 7 * Math.abs(this.spin)) : 0;
      }
      // Critically damped back to the line of travel (no overshoot, eases in and out, ~0.6 s).
      const k = 7, h = Math.min(dt, 0.05);
      this.spinVel += (-k * k * this.spin - 2 * k * this.spinVel) * h;
      this.spin += this.spinVel * h;
      if (Math.abs(this.spin) < 1e-3 && Math.abs(this.spinVel) < 1e-2) this.spin = this.spinVel = 0;
    }
    this.wasFlying = flying && useSpin;
    this.spinQ.setFromAxisAngle(UP, this.spin);
    this.flipQ.setFromAxisAngle(flipAxis, this.mode === 'full' ? flip : 0);
    this.q.multiplyQuaternions(this.flipQ, this.spinQ);
  }

  get turning(): boolean {
    return this.q.w < 0.99999;
  }

  /** Local rotation for a child (camera) whose parent has world rotation parentWorld: parent⁻¹ · q · parent. */
  local(parentWorld: THREE.Quaternion, out: THREE.Quaternion): THREE.Quaternion {
    this.inv.copy(parentWorld).invert();
    return out.copy(this.inv).multiply(this.q).multiply(parentWorld);
  }
}

export function parseTrickCam(v: string | null | undefined): TrickCam | null {
  return v === 'full' || v === 'spins' || v === 'off' ? v : null;
}
