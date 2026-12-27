import type * as THREE from 'three';
import type { SummitDecision } from '../avalanche/SummitDecision';
import type { OnFoot } from '../foot/OnFoot';
import type { DesktopController } from '../input/DesktopController';
import type { GazeFrame } from '../input/GazeSteer';
import type { Settings } from '../menu/Settings';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { FirstPersonRig } from '../render/FirstPersonRig';
import { wrapAngle, yawOf } from '../vr/Stance';
import type { XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';

export interface LookingDeps {
  ride: Ride; physics: SnowboardPhysics; desktop: DesktopController; xr: XRMode; settings: Settings; foot: OnFoot; rig: FirstPersonRig;
  canvas: HTMLCanvasElement;
  summit: SummitDecision; summitPointer: { mouse: { x: number; y: number } | null; pad: boolean; commit: boolean };
  /** Where the toes point across the hill. */
  controlToe: THREE.Vector3;
  /** World yaw of straight down the mountain at (s, l). */
  fallYawAt: (s: number, l: number) => number;
  callMenu: () => void;
}

/** Looking about with the mouse, and the board that follows the look (the flat screen; the headset has its own: src/vr). */
export function makeLooking(deps: LookingDeps) {
  const { ride, physics, desktop, xr, settings, foot, rig, canvas, summit, summitPointer, controlToe, fallYawAt, callMenu } = deps;
  const gazeFrame: GazeFrame = { gazeYaw: 0, travelYaw: 0, boardYaw: 0, forwardSign: 1, slip: 0, lateralSpeed: 0, speed: 0 };
  // Click the canvas to capture the mouse; Escape releases it. The first click also swings the board
  // downhill from the standing start. Mouse motion sets gaze in world space, in both views.
  /** Behind the rider nobody looks about: there the board follows the mouse almost at once. */
  const EYES_FREE = desktop.gaze.freeLook, BEHIND_FREE = 0.09;
  /**
   * The look starts where the picture points now: from the rider's own eyes that is desktopGazeYaw already. (Read back
   * from the last frame's rig.lookYaw it was wrong by a quarter turn when a track was picked in the middle of a ride:
   * the board already stood across the new start, the look was still the old ride's, and the rider set off sideways.)
   */
  function aimLook(): void {
    if (ride.view === 'first') return;
    const v = physics.state.velocity;
    ride.look = v.lengthSq() > 0.25 ? yawOf(v.x, v.z) : fallYawAt(ride.s, ride.l);
  }
  canvas.addEventListener('click', () => {
    if (summit.active) summitPointer.commit = true;
    if (!xr.active && !ride.mouse && (ride.view === 'first' || !summit.active)) canvas.requestPointerLock();
    // After a restart the mouse is still captured: the same click drops in again (not while walking: it throws).
    else if (ride.mouse && physics.state.holding && !foot.active) desktop.setDropIn(true);
  });
  document.addEventListener('pointerlockchange', () => {
    ride.mouse = document.pointerLockElement === canvas;
    if (ride.mouse) {
      if (!foot.active || ride.view === 'first') aimLook();
      desktop.setDropIn(physics.state.holding);
    } else {
      desktop.setDropIn(false);
      desktop.setGaze(null);
      // Esc lets the mouse go: that calls the menu.
      callMenu();
    }
  });
  canvas.addEventListener('mousemove', (e) => {
    summitPointer.mouse = ride.mouse ? null : { x: (e.clientX / innerWidth) * 2 - 1, y: -(e.clientY / innerHeight) * 2 + 1 };
    summitPointer.pad = false;
    if (!ride.mouse || xr.active) return;
    ride.look = wrapAngle(ride.look - e.movementX * 0.0024 * settings.now.mouse);
    if (foot.active) foot.tilt(-e.movementY * 0.0018 * settings.now.mouse);
    else rig.lookPitch = Math.max(-0.25, Math.min(1.15, rig.lookPitch + e.movementY * 0.0018 * settings.now.mouse));
  });

  return {
    aimLook,

    /** One step with the mouse captured: the look goes to the board as what the rider wants. */
    steer(dt: number): void {
      const st = physics.state;
      const direction = st.velocity.lengthSq() > 0.25 ? st.velocity : st.forward;
      const forwardSign = st.velocity.dot(st.forward) < 0 ? -1 : 1;
      physics.toeDirection(controlToe);
      gazeFrame.travelYaw = yawOf(direction.x, direction.z);
      desktop.gaze.freeLook = ride.view === 'first' ? EYES_FREE : BEHIND_FREE;
      // Turning by key the look goes along; behind the rider also in the air, where nothing is steered.
      const along = desktop.keys.steering ? 4 : ride.view === 'third' && !st.grounded && st.airTime > 0.2 ? 6 : 0;
      if (ride.view === 'third' && st.holding) ride.look = fallYawAt(ride.s, ride.l);
      else if (along > 0) ride.look = wrapAngle(ride.look + wrapAngle(gazeFrame.travelYaw - ride.look) * (1 - Math.exp(-along * dt)));
      // A neck only turns so far from the board: the view stops there and the board is dragged round after it.
      if (!st.holding) {
        const off = wrapAngle(ride.look - gazeFrame.travelYaw), lim = desktop.gaze.maxLook;
        if (Math.abs(off) > lim) ride.look = wrapAngle(gazeFrame.travelYaw + Math.sign(off) * lim);
      }
      gazeFrame.gazeYaw = ride.look;
      gazeFrame.boardYaw = yawOf(st.forward.x * forwardSign, st.forward.z * forwardSign);
      gazeFrame.forwardSign = forwardSign;
      gazeFrame.slip = st.grounded ? physics.lastSlip : 0;
      gazeFrame.lateralSpeed = st.velocity.dot(controlToe);
      gazeFrame.speed = physics.speed;
      desktop.setGaze(st.holding ? null : gazeFrame);
    },
  };
}
