import * as THREE from 'three';
import type { OnFoot } from '../foot/OnFoot';
import type { LiftRide } from '../lifts/LiftRide';
import type { RiderInputState } from '../physics/Biomechanics';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import { bootsOf } from '../render/BoardModel';
import { createRiderTrack, poseFromInput, type RiderModel, type RiderPose } from '../render/RiderModel';
import type { WalkBody } from '../render/WalkBody';
import type { SledRide } from '../sled/SledRide';
import { trackToBoard } from '../vr/AvatarTracking';
import type { XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';

export interface RiderPosedDeps {
  ride: Ride; physics: SnowboardPhysics; input: RiderInputState; xr: XRMode; renderer: THREE.WebGLRenderer;
  riderModel: RiderModel; board: THREE.Object3D; foot: OnFoot; liftRide: LiftRide; sledRide: SledRide | null;
}

/** The rider as seen from outside: what the body does with what physics, the hands and the way it is carried say. */
export function makeRiderPosed(deps: RiderPosedDeps) {
  const { ride, physics, input, xr, renderer, riderModel, board, foot, liftRide, sledRide } = deps;
  const riderPose: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false };
  const feetOut: [number, number] = [0, 0];
  const riderTrack = createRiderTrack();

  return {
    /** `flip`: how far the board is turned over; `drawnForward`: where its nose is drawn; `walk`: the walker's body, null on the board. */
    frame(dt: number, drawnEdge: number, flip: number, drawnForward: THREE.Vector3, aloft: boolean, onSled: boolean, walk: WalkBody | null): void {
      const s = physics.state, borne = aloft || onSled;
      riderPose.track = xr.active && !ride.calm && !s.crashed && !onSled ? trackToBoard(xr.input.stance, xr.input.body, riderTrack) : null;
      poseFromInput(input, !s.grounded, riderPose, physics.speed, physics.wobble);
      // Winding up a flip shows as well: back over the tail for a backflip, over the nose for a frontflip.
      if (input.thrown && s.grounded && input.flip) riderPose.foreAft = Math.max(-1, Math.min(1, riderPose.foreAft - input.flip * 0.7));
      riderPose.body = physics.body;
      riderPose.chatter = physics.chatter;
      riderPose.crash = s.crashed ? physics.crash : null;
      riderPose.rag = s.crashed ? physics.ragdoll : null;
      riderPose.grabKind = s.grabKind;
      // Super moves: which feet are out of their bindings, and the board up in the hands.
      feetOut[0] = physics.bindings.front; feetOut[1] = physics.bindings.back;
      riderPose.feetOut = feetOut;
      riderPose.boardOff = physics.bindings.board;
      riderPose.superLook = physics.bindings.look;
      riderPose.stunt = foot.active || aloft ? null : physics.bindings.stunt;
      if (physics.bindings.stunt.active) { feetOut[0] = feetOut[1] = riderPose.boardOff = riderPose.grab = riderPose.foreAft = riderPose.windup = 0; riderPose.grabKind = ''; }
      riderPose.holding = s.holding;
      riderPose.switchStance = s.switchStance;
      riderPose.sink = physics.sink;
      riderPose.edgeAngle = drawnEdge;
      riderPose.spinRate = physics.spinRate;
      riderPose.airStyle = physics.airStyle;
      riderPose.landIn = physics.timeToLand;
      if (foot.active) { riderPose.holding = false; riderPose.edgeAngle = riderPose.edge = riderPose.foreAft = riderPose.windup = riderPose.grab = 0; riderPose.sink = 0; riderPose.air = false; riderPose.speed = 0; riderPose.compression = 0; riderPose.body = null; riderPose.boardOff = 0; }
      riderPose.drive = onSled ? sledRide!.pose : null;
      if (onSled) riderPose.body = null;
      if (borne) { riderPose.holding = riderPose.air = false; riderPose.speed = 0; riderPose.compression = 0.12; riderPose.edgeAngle = riderPose.edge = riderPose.foreAft = riderPose.windup = riderPose.grab = 0; riderPose.sink = 0; }
      riderPose.sit = liftRide.active ? 1 : 0;
      riderPose.landYaw = Math.atan2(drawnForward.z * s.velocity.x - drawnForward.x * s.velocity.z, drawnForward.x * s.velocity.x + drawnForward.z * s.velocity.z);
      riderPose.flipAngle = flip;
      riderPose.rail = s.rail?.style ?? null;
      riderPose.railLean = s.rail?.lean ?? 0;
      // Boardslide travel along the toe axis (toe = forward x up): + = toe side leading.
      riderPose.railDir = s.rail ? Math.sign(s.velocity.z * s.forward.x - s.velocity.x * s.forward.z) : 0;
      riderPose.walk = walk;
      riderModel.update(dt, riderPose);
      if (!foot.active) { riderModel.stuntBoard(board); riderModel.placeBoots(board, bootsOf(board)); }
      if (xr.active) xr.haptics.air(renderer.xr.getSession(), !s.grounded && !s.crashed && !s.rail, s.spinAngle);
    },
  };
}
