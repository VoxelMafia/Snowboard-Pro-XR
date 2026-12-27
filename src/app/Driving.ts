import type * as THREE from 'three';
import { Vector3 } from 'three';
import type { SlabRelease } from '../avalanche/SlabRelease';
import type { SummitDecision } from '../avalanche/SummitDecision';
import type { Campaign } from '../campaign/Campaign';
import type { RunFlow } from '../flow/RunFlow';
import type { Screensaver } from '../flow/Screensaver';
import type { OnFoot } from '../foot/OnFoot';
import type { HeliRide } from '../heli/HeliRide';
import type { DesktopController } from '../input/DesktopController';
import { findPad, type GamepadPlay } from '../input/GamepadInput';
import type { LiftRide } from '../lifts/LiftRide';
import type { GameMenu } from '../menu/GameMenu';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { ChaseCamera } from '../render/ChaseCamera';
import type { FirstPersonRig } from '../render/FirstPersonRig';
import type { RiderModel } from '../render/RiderModel';
import { SledInput } from '../sled/SledInput';
import type { ParkedSled } from '../sled/SledPark';
import type { SledRide } from '../sled/SledRide';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { TrickTracker } from '../training/TrickTracker';
import type { Comfort } from '../vr/Comfort';
import { wrapAngle, yawOf } from '../vr/Stance';
import { FLY_BUTTON, type XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';

/** What driving needs of the game; names match main.ts so the bodies read the same. */
export interface DrivingDeps {
  ride: Ride;
  /** null: no snowmobiles (?sled=0). */
  sledRide: SledRide | null;
  physics: SnowboardPhysics; flow: RunFlow; spline: SlopeSpline; tricks: TrickTracker;
  campaign: Campaign; menu: GameMenu; saver: Screensaver; foot: OnFoot; heliRide: HeliRide; liftRide: LiftRide; summit: SummitDecision;
  xr: XRMode; renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; origin: THREE.Vector3; chase: ChaseCamera; comfort: Comfort;
  rig: FirstPersonRig; riderModel: RiderModel; desktop: DesktopController; padPlay: GamepadPlay;
  /** The avalanche the rider can set off (made after this). */
  slide: () => SlabRelease;
  rescueHeld: () => boolean;
  keyDown: (code: string) => boolean;
  keepBest: () => void; markStep: () => void; applyView: () => void;
  /** The board leaves the snow: its tracks end here. */
  cutTracks: () => void;
}

/** The snowmobile: on to one that stands waiting, over the mountain, and off it again (src/sled). */
export function makeDriving(deps: DrivingDeps) {
  const { ride, sledRide, physics, flow, spline, tricks, campaign, menu, saver, foot, heliRide, liftRide, summit, xr, renderer, camera, origin, chase, comfort, rig, riderModel, desktop, padPlay,
    slide, rescueHeld, keyDown, keepBest, markStep, applyView, cutTracks } = deps;
  const renderPos = ride.at, sledAt = new Vector3(), lookDir = new Vector3();
  /** The view to go back to after the drive, where on the mountain it began, and the key that is still held. */
  let sledView = ride.view, sledFromS = 0, sledHeld = true;
  function driving(): boolean { return sledRide !== null && sledRide.active; }
  /** Not in the calm VR ride (it is as strong a motion as flying) nor on a track, nor while a slide runs. */
  function canDrive(): boolean {
    const s = physics.state;
    return !ride.calm && !campaign.track && !ride.atHeli && !ride.over && !menu.open && !saver.on && !summit.active && !flow.dreaming && !heliRide.active && !liftRide.active && !rescueHeld()
      && (flow.state === 'run' || flow.state === 'hold') && (slide().phase === 'none' || slide().phase === 'armed') && (foot.active || (!s.crashed && !s.rail && s.grounded && physics.speed < 5));
  }
  /** The one within reach, or null. */
  function sledNear(): ParkedSled | null {
    if (!sledRide || !canDrive()) return null;
    if (foot.active) return sledRide.near(foot.walker.x, renderPos.y + origin.y, foot.walker.z);
    const p = physics.state.position;
    return sledRide.near(p.x, p.y, p.z);
  }
  function takeSled(p: ParkedSled): void {
    if (!sledRide) return;
    const s = physics.state, time = s.time;
    tricks.bank();
    keepBest();
    ride.jumped = true; // (the way driven is no line to ride against)
    if (slide().phase === 'armed') slide().reset();
    if (!xr.active) sledRide.cut(camera, origin);
    sledRide.take(p, rig.board, riderModel.root, renderPos, origin, xr.active);
    foot.end();
    sledFromS = ride.s;
    const n = sledRide.nose;
    physics.resetEdgeHold(p.at.x, p.at.z, n.x, n.z, p.at.y);
    s.time = time;
    s.holding = false;
    s.edgeAngle = 0;
    s.position.copy(sledRide.drive.position);
    s.forward.copy(n);
    markStep();
    desktop.setDropIn(false);
    cutTracks();
    tricks.bailText = null;
    ride.look = yawOf(n.x, n.z);
    comfort.reset(ride.look);
    sledView = ride.view;
    if (xr.active) comfort.blink();
    else if (ride.view !== 'third') { ride.view = 'third'; applyView(); }
  }
  /** Whatever ends it: the rider is off it, wherever they are put next. */
  function offSled(): void {
    if (!sledRide?.active) return;
    if (!xr.active) sledRide.cut(camera, origin);
    sledRide.end(origin, xr.active);
    ride.fromS += ride.s - sledFromS; // (ridden metres only)
    sledHeld = ride.heliHeld = true;
    if (!xr.active && ride.view === 'third' && sledView !== 'third') { ride.view = sledView; applyView(); } else chase.reset();
  }
  /** Stopped and off: beside it on the board, on the edge, looking down the hill. */
  function leaveSled(): void {
    const s = physics.state, time = s.time;
    sledRide!.offAt(sledAt);
    offSled();
    const h = spline.heading(ride.s, ride.l);
    physics.resetEdgeHold(sledAt.x, sledAt.z, Math.sin(h), -Math.cos(h), sledAt.y);
    s.time = time;
    markStep();
    desktop.setDropIn(false);
    ride.look = yawOf(Math.sin(h), -Math.cos(h));
    comfort.reset(ride.look);
    if (xr.active) comfort.blink();
  }
  /** Once a frame: the hands on the bar. True while driving (nothing else listens then). */
  function updateSled(dt: number): boolean {
    if (!sledRide || heliRide.active) return false;
    const session = xr.active ? renderer.xr.getSession() : null, bare = xr.active && SledInput.bare(session);
    // H, X on the pad, a click of the left stick in the headset; with bare hands both down at the boots.
    const held = xr.active ? xr.riding && !xr.stopped && (xr.manager.status.buttons & FLY_BUTTON) !== 0 : desktop.isDown('KeyH') || (findPad()?.buttons[2]?.pressed ?? false);
    const fresh = held && !sledHeld;
    sledHeld = held;
    if (!sledRide.active) {
      const near = sledNear();
      ride.sledOffer = near !== null;
      if (near) sledRide.input.device = bare ? 'barehands' : xr.active ? 'headset' : desktop.pad.engaged ? 'pad' : 'keys';
      if (!near || !(fresh || (bare && foot.takeToggle(dt, xr.input.body)))) return false;
      takeSled(near);
      ride.heliHeld = true;
      ride.xrButtonsWas = xr.manager.status.buttons;
      return true;
    }
    ride.sledOffer = false;
    ride.heliHeld = true;
    ride.xrButtonsWas = xr.active ? xr.manager.status.buttons : 0;
    if (xr.stopped) { sledRide.input.release(); return true; }
    if (foot.takeToggle(dt, xr.active ? xr.input.body : null) || fresh) sledRide.askOff();
    const yaw = yawOf(sledRide.nose.x, sledRide.nose.z);
    if (xr.active) {
      camera.getWorldDirection(lookDir);
      sledRide.input.headset(session, wrapAngle(yawOf(lookDir.x, lookDir.z) - yaw), Math.asin(Math.max(-1, Math.min(1, lookDir.y))), sledRide.drive.speed);
    } else {
      // The caught mouse looks ahead of the nose, never far from it; the hands take the look along.
      sledRide.input.flat(keyDown, ride.mouse ? wrapAngle(ride.look - yaw) : 0);
      if (!ride.mouse || sledRide.input.turned) ride.look = yaw;
      else ride.look = yaw + Math.max(-1.1, Math.min(1.1, wrapAngle(ride.look - yaw)));
    }
    if (desktop.isDown('KeyR') || padPlay.restart) flow.restart();
    return true;
  }
  return { driving, takeSled, offSled, leaveSled, updateSled };
}
