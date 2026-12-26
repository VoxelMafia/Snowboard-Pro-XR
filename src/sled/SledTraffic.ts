import * as THREE from 'three';
import { CrewCut, POSE_COUNT, blendPoses, crewUniforms, drawOutfits, poseIndex } from '../render/CrewModel';
import type { GhostRiders } from '../render/GhostRiders';
import { LOCK } from './SledDrive';
import { sledLook, type SledFleet, type SledLook } from './SledFleet';
import { SEAT, TO_RIDER } from './SledSeat';

const DRIVE = poseIndex('drive'), LEFT = poseIndex('driveLeft'), RIGHT = poseIndex('driveRight');
/** Further off than this (m) the driver is not to be seen on it any more: with a small budget. */
const SEEN = 130;

/** How the crew's drive poses share a turn of the bar (-1 right .. 1 left). */
export function drivePoses(w: Float32Array, steer: number): void {
  const k = Math.min(1, Math.abs(steer));
  w[steer > 0 ? LEFT : RIGHT] = k;
  w[DRIVE] = 1 - k;
}

class Driver {
  readonly at = new THREE.Vector3();
  readonly q = new THREE.Quaternion();
  readonly look: SledLook;
  readonly outfit = crewUniforms(1);
  yaw = NaN;
  out = false;
  constructor(k: number) {
    this.look = sledLook(1 + k);
    this.look.lamps = 1;
    let h = 7717 * (k + 3);
    drawOutfits(this.outfit, () => { h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x6d2b79f5) | 0; return (h >>> 0) / 4294967296; });
  }
}

/**
 * The snowmobiles that work the far slopes (Vehicles moves them): the same machine as yours with one of
 * the crew at the bar, who steers and leans as it turns.
 */
export class SledTraffic {
  readonly group = new THREE.Group();
  private readonly drivers: readonly Driver[];
  private readonly cut: CrewCut;
  private readonly share: Float32Array;
  private readonly want = new Float32Array(POSE_COUNT);
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly m = new THREE.Matrix4();
  private readonly one = new THREE.Vector3(1, 1, 1);

  constructor(count: number, private readonly crew: Pick<GhostRiders, 'coarse'>, private readonly desktop: boolean) {
    this.drivers = Array.from({ length: count }, (_, k) => new Driver(k));
    this.cut = new CrewCut(count, desktop);
    this.share = new Float32Array(count * POSE_COUNT);
    this.group.add(this.cut.mesh);
  }

  /** Number i stands at (x, y, z), world space, turned by q and heading along `yaw` (atan2(x, z)); out: is it to be seen at all? */
  put(i: number, x: number, y: number, z: number, q: THREE.Quaternion, yaw: number, speed: number, dt: number, out: boolean): void {
    const d = this.drivers[i];
    if (!d) return;
    d.out = out;
    if (!out) { d.yaw = NaN; return; }
    d.at.set(x, y, z);
    d.q.copy(q);
    d.look.roll += speed * dt;
    // The skis stand as the way it goes bends.
    const turned = dt > 0 && d.yaw === d.yaw ? Math.atan2(Math.sin(yaw - d.yaw), Math.cos(yaw - d.yaw)) / dt : 0;
    d.yaw = yaw;
    const steer = Math.max(-LOCK, Math.min(LOCK, (turned * 2.6) / Math.max(4, speed) * 1.4));
    d.look.steer += (steer - d.look.steer) * Math.min(1, dt * 6);
  }

  /** Once a frame, between the fleet's begin and end. `eye`: render space. */
  draw(fleet: SledFleet, dt: number, origin: THREE.Vector3, eye: THREE.Vector3): void {
    const { cut } = this, body = this.crew.coarse;
    if (!cut.dressed && body.dressed) cut.wear(body.mesh.geometry, body.look);
    cut.n = 0;
    for (let k = 0; k < this.drivers.length; k++) {
      const d = this.drivers[k]!;
      if (!d.out) continue;
      this.p.copy(d.at).sub(origin);
      fleet.put(this.p, d.q, d.look);
      if (!cut.dressed || (!this.desktop && this.p.distanceTo(eye) > SEEN)) continue;
      this.p.add(this.one.copy(SEAT).applyQuaternion(d.q));
      this.q.copy(d.q).multiply(TO_RIDER);
      const i = cut.add(this.m.compose(this.p, this.q, this.one.set(1, 1, 1)), 1, d.outfit.uPalette.value, true);
      drivePoses(this.want.fill(0), d.look.steer / LOCK);
      blendPoses(this.share, k, this.want, Math.min(1, dt * 8), cut.pose, cut.weight, i);
    }
    this.one.set(1, 1, 1);
    cut.flush();
  }
}
