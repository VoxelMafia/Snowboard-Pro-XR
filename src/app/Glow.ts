import * as THREE from 'three';
import type { GameMenu } from '../menu/GameMenu';
import { placeGroundGlow, setBoardGlow } from '../render/BoardModel';
import { FLOW_GLOW } from '../render/Fabric';
import type { Headlamp } from '../render/Headlamp';
import type { RiderModel } from '../render/RiderModel';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { GroundSample } from '../terrain/Ground';
import type { TrickTracker } from '../training/TrickTracker';
import type { XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';

export interface GlowDeps {
  ride: Ride; tricks: TrickTracker; menu: GameMenu; xr: XRMode; camera: THREE.Camera; origin: THREE.Vector3; terrain: ChunkGenerator;
  board: THREE.Object3D; riderModel: RiderModel; groundGlow: ReturnType<typeof import('../render/BoardModel').makeGroundGlow>; glowGround: GroundSample; headlamp: Headlamp;
  /** ?flow=1 rides with it always full (for pictures and practice). */
  always: boolean;
}

/** The light the rider brings: the board's and jacket's glow, its shine on the snow, the headlamp. */
export function makeGlow(deps: GlowDeps) {
  const { ride, tricks, menu, xr, camera, origin, terrain, board, riderModel, groundGlow, glowGround, headlamp, always } = deps;
  const glowAt = new THREE.Vector3(), glowNose = new THREE.Vector3();
  const lampAt = new THREE.Vector3(), lampQ = new THREE.Quaternion();
  /** Flow as it is drawn on the board and the jacket, eased; its flare as it fills up. */
  let flowShown = 0, flowFlare = 0, flowFull = false;

  return {
    frame(dt: number, now: number, onSled: boolean): void {
      // Flow is energy: every clean trick lights the board and the jacket a little more, full it breathes, a fall puts it out.
      const energy = always ? 1 : tricks.energy, lit = energy * energy * (3 - 2 * energy);
      if (energy === 1 && flowShown < 0.97 && !flowFull) { flowFull = true; flowFlare = 1; } else if (energy < 0.9) flowFull = false;
      flowFlare = Math.max(0, flowFlare - dt / 0.8);
      flowShown += (lit - flowShown) * Math.min(1, dt * (lit < flowShown ? 6 : 2.5));
      const flowNow = flowShown * (1 + (flowFull ? 0.12 * Math.sin(now * 0.0045) : 0)) + flowFlare * 0.6;
      setBoardGlow(menu.dressing ? 1 : ride.dark, flowNow); // (chosen by its glow, whatever the hour)
      FLOW_GLOW.value = flowNow;
      if (onSled) groundGlow.visible = false; // (the board lies on the rack)
      if (groundGlow.visible) {
        board.getWorldPosition(glowAt);
        glowNose.set(0, 0, -1).transformDirection(board.matrixWorld);
        terrain.sample(glowAt.x + origin.x, glowAt.z + origin.z, glowGround);
        placeGroundGlow(groundGlow, glowAt, glowNose, glowGround.height - origin.y, glowGround.normal);
      }
      if (ride.view === 'third') riderModel.getEyePose(lampAt, lampQ);
      else { const eye = xr.active ? xr.manager.head : camera; eye.getWorldPosition(lampAt); eye.getWorldQuaternion(lampQ); }
      headlamp.update(lampAt, lampQ, ride.view === 'third' ? 1 : -1, ride.dark);
    },
  };
}
