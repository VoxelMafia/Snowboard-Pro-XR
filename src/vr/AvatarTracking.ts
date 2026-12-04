import * as THREE from 'three';
import type { RiderTrack } from '../render/RiderModel';
import type { TrackedBody } from './PoseMapper';
import { stanceAxes, type Stance } from './Stance';

const ax = { tx: 0, tz: 0, nx: 0, nz: 0 };

/**
 * Maps the tracked body (player/room space, metres) into the rider model's board frame
 * (x = toe, y = up from the board base, z = toward the tail), so the third-person avatar mirrors
 * the player: hips, hands and head direction. The real floor under the calibrated stance spot is
 * the board base. Missing parts become null and the model falls back to its procedural pose.
 */
export function trackToBoard(stance: Stance, body: TrackedBody, out: RiderTrack): RiderTrack {
  stanceAxes(stance, ax);
  const map = (p: { x: number; y: number; z: number } | null, v: THREE.Vector3): THREE.Vector3 | null => {
    if (!p) return null;
    const dx = p.x - stance.cx, dz = p.z - stance.cz;
    return v.set(dx * ax.tx + dz * ax.tz, p.y, -(dx * ax.nx + dz * ax.nz));
  };
  out.hip = map(body.hips, out.hipV);
  // The model's arm 0 is the nose-side arm: the left hand for regular, the right for goofy.
  const front = stance.side === 'regular' ? body.left : body.right;
  const back = stance.side === 'regular' ? body.right : body.left;
  out.hands[0] = map(front, out.handV[0]);
  out.hands[1] = map(back, out.handV[1]);
  const h = body.head;
  out.headDir.set(h.fx * ax.tx + h.fz * ax.tz, -0.25, -(h.fx * ax.nx + h.fz * ax.nz)).normalize();
  out.hasHead = true;
  return out;
}

/** A short rumble on every connected controller that has a haptic actuator (no-op otherwise). */
export function hapticPulse(session: XRSession | null, strength: number, ms: number): void {
  if (!session || strength <= 0.01) return;
  for (const src of session.inputSources) {
    const act = src.gamepad?.hapticActuators?.[0] as { pulse?: (v: number, d: number) => Promise<boolean> } | undefined;
    void act?.pulse?.(Math.min(1, strength), ms);
  }
}
