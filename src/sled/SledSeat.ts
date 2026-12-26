import { Quaternion, Vector3 } from 'three';
import { BAR, STAND } from './SledShape';

/**
 * Where whoever drives stands, in the sled's own frame: between the running boards, their soles on them.
 * The rider's own frame is the board's (nose along -z, toes along +x): they face ahead over their toes, the
 * nose side is their left, as on a snowboard ridden regular.
 */
export const SEAT = new Vector3(0, STAND.y - 0.035, STAND.z);
/** From the sled's frame to the rider's, and back. */
export const TO_RIDER = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.PI / 2);
export const FROM_RIDER = TO_RIDER.clone().invert();

/** The bar's post and the middle of a grip, in the rider's frame (ahead = +x, their left = -z). */
const POST_AT = new Vector3(BAR.z - SEAT.z, BAR.y - SEAT.y, 0), POST = new Vector3(-0.08, 0.11, 0).normalize();
/** Where hand i (0 = the left) holds the bar while it is turned by `steer` (rad, + left), in the rider's frame. */
export function gripOnSeat(steer: number, i: number, out: Vector3): Vector3 {
  return out.set(-0.04, 0.005, i === 0 ? -0.315 : 0.315).applyAxisAngle(POST, steer).add(POST_AT);
}
