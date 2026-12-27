import * as THREE from 'three';
import type { GameLoop } from '../core/GameLoop';
import type { Screensaver } from '../flow/Screensaver';
import type { OnFoot } from '../foot/OnFoot';
import type { HeliRide } from '../heli/HeliRide';
import type { HeliScene } from '../heli/HeliScene';
import type { DesktopController } from '../input/DesktopController';
import type { InputSource } from '../input/InputSource';
import type { TouchControls } from '../input/TouchControls';
import type { LiftRide } from '../lifts/LiftRide';
import type { Room } from '../net/Room';
import type { RiderInputState } from '../physics/Biomechanics';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { ChaseCamera } from '../render/ChaseCamera';
import type { MomentCue } from '../render/MomentCue';
import { TubeCamera } from '../render/TubeCamera';
import type { SledRide } from '../sled/SledRide';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { Comfort } from '../vr/Comfort';
import { wrapAngle, yawOf } from '../vr/Stance';
import type { XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';

export interface CamerasDeps {
  ride: Ride; physics: SnowboardPhysics; input: RiderInputState; features: FeaturePlacer; spline: SlopeSpline; terrain: ChunkGenerator;
  xr: XRMode; camera: THREE.PerspectiveCamera; chase: ChaseCamera; loop: GameLoop; board: THREE.Object3D;
  /** The slam button's moment and the sign that shows it. */
  moment: SnowboardPhysics['bindings']['moment']; momentCue: MomentCue;
  desktop: DesktopController; touch: TouchControls | null; source: () => InputSource;
  foot: OnFoot; liftRide: LiftRide; heliRide: HeliRide; sledRide: SledRide | null; saver: Screensaver; heli: HeliScene | null;
  room: Room; comfort: Comfort;
  /** The point of the picture (moved along with the rider), and what stands under or in it there. */
  origin: THREE.Vector3; groundAt(x: number, z: number): number; rockAt(x: number, y: number, z: number): boolean;
  /** Where the toes point across the hill. */
  controlToe: THREE.Vector3;
  /** ?orbit: the camera is moved by hand. */
  orbit: boolean;
}

/** Slow motion while it shows: only alone, never in a headset (time that is not your own is what makes ill). */
const SLOW = 0.45;
const HEEL_GRABS = new Set(['Method', 'Melon', 'Stalefish', 'Roast beef']);

/** The camera behind the rider, in the lift, the helicopter, on the snowmobile and on foot, and the slow motion that goes with it. */
export function makeCameras(deps: CamerasDeps) {
  const {
    ride, physics, input, features, spline, terrain, xr, camera, chase, loop, moment, momentCue, desktop, touch, source, board,
    foot, liftRide, heliRide, sledRide, saver, heli, room, comfort, origin, groundAt, rockAt, controlToe, orbit,
  } = deps;
  const renderPos = ride.at, travel = ride.travel;
  /** Headset drone view: metres behind the rider in a fall and while riding, and above the rider's head. */
  const FALL_BACK = 4.5, RIDE_BACK = xr.rig.droneBack, RIDE_UP = xr.rig.droneUp;
  // Tunnels (src/terrain/Tunnels): their walls and vault push the rider back into the tube (never a crash).
  const tubeCam = new TubeCamera(features.tunnels, spline, terrain, origin);
  const chaseGround = (x: number, z: number): number => tubeCam.ground(x, z, groundAt(x, z));
  const trickSide = new THREE.Vector3(), cueAt = new THREE.Vector3();

  return {
    /** How near the camera sees, and where the headset's view from behind hangs. */
    lens(third: boolean): void {
      const s = physics.state;
      // Depth starts where the first thing can be: 5 cm before a player's own eyes, a hand's length before the camera behind
      // the rider. Five times as many depths are then left for the far mountains, whose ridges flickered through each other.
      const near = third && !xr.active && !(heli && heli.view > 0) ? 0.25 : 0.05;
      if (camera.near !== near && !orbit) { camera.near = near; camera.updateProjectionMatrix(); }
      if (xr.active) {
        xr.rig.thirdPerson = third;
        // A fall is watched from further back, so the body is in view, and from above the slope behind it.
        xr.rig.droneBack = s.crashed ? FALL_BACK : RIDE_BACK;
        xr.rig.droneUp = s.crashed
          ? Math.max(RIDE_UP, groundAt(renderPos.x + Math.sin(comfort.yaw) * FALL_BACK, renderPos.z + Math.cos(comfort.yaw) * FALL_BACK) - renderPos.y)
          : RIDE_UP;
      }
    },

    frame(dt: number, third: boolean, aloft: boolean, onSled: boolean): void {
      const s = physics.state, borne = aloft || onSled;
      if (third && !xr.active && liftRide.active) liftRide.follow(camera, ride.mouse ? ride.look : NaN, origin, groundAt);
      else if (third && !xr.active && aloft) heliRide.follow(camera, dt, origin, groundAt);
      if (third && !xr.active && onSled) sledRide!.follow(camera, dt, origin, chaseGround, ride.mouse ? wrapAngle(ride.look - yawOf(travel.x, travel.z)) : 0);
      if (third && !xr.active && !borne) {
        chase.flat = xr.active; // a headset keeps its horizon level and its height steady
        chase.gaze = ride.mouse && source() === desktop && s.grounded && !s.holding && !s.crashed ? wrapAngle(ride.look - yawOf(travel.x, travel.z)) : 0;
        tubeCam.at(ride.s, ride.l, renderPos.y, ride.inTunnel);
        chase.noAirView = ride.inTunnel || s.crashed || foot.active; chase.film = saver.on;
        chase.update(dt * loop.rate, camera, renderPos, // (in slow motion the camera slows with the ride)
          travel, physics.pace, chaseGround, !s.grounded && !s.rail,
          physics.jolt > 0 ? physics.joltStrength * Math.min(1, physics.jolt * 5) : 0, rockAt,
          // In the start hold the rider faces down the hill over the toe edge: the camera waits behind their back.
          s.holding && !foot.active ? physics.toeDirection(controlToe) : undefined,
          // A held grab swings the camera round to the side it shows best from: heel-edge grabs from behind the back.
          s.grabKind ? input.grab : 0, trickSide.crossVectors(s.forward, THREE.Object3D.DEFAULT_UP).multiplyScalar(HEEL_GRABS.has(s.grabKind) ? -1 : 1));
      }
      if (third && !xr.active && !foot.active && !aloft && (ride.inTunnel || features.tunnels.overTube(ride.s, ride.l, 10))) tubeCam.keep(camera, renderPos, dt);
      if (third && !xr.active && !borne) { heliRide.handOver(camera, dt, origin); sledRide?.handOver(camera, dt, origin); }
      if (third && !xr.active && foot.active) foot.follow(camera, renderPos, dt, groundAt);
      {
        const slow = moment.open && !xr.active && room.count === 0 ? SLOW : 1;
        loop.rate += (slow - loop.rate) * Math.min(1, dt * (slow < 1 ? 14 : 9));
        if (slow === 1 && loop.rate > 0.98) loop.rate = 1;
        const eye = xr.active ? xr.manager.head : camera;
        eye.updateMatrixWorld();
        board.getWorldPosition(cueAt);
        momentCue.update(dt, xr.active ? 'xr' : touch ? 'touch' : desktop.pad.engaged ? 'pad' : 'keys', camera, eye, cueAt);
        if (touch) { touch.spotX = momentCue.x * innerWidth; touch.spotY = momentCue.y * innerHeight; }
      }
    },
  };
}
