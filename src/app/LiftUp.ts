import * as THREE from 'three';
import type { SlabRelease } from '../avalanche/SlabRelease';
import type { SummitDecision } from '../avalanche/SummitDecision';
import type { Campaign } from '../campaign/Campaign';
import type { RunFlow } from '../flow/RunFlow';
import type { Screensaver } from '../flow/Screensaver';
import type { OnFoot } from '../foot/OnFoot';
import type { HeliRide } from '../heli/HeliRide';
import type { DesktopController } from '../input/DesktopController';
import type { GamepadPlay } from '../input/GamepadInput';
import type { LiftRide } from '../lifts/LiftRide';
import type { GameMenu } from '../menu/GameMenu';
import type { Room } from '../net/Room';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { ChaseCamera } from '../render/ChaseCamera';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { TrickTracker } from '../training/TrickTracker';
import type { Comfort } from '../vr/Comfort';
import { yawOf } from '../vr/Stance';
import type { XRMode } from '../vr/XRMode';
import type { Arrival } from './Arrival';
import type { Ride } from './Ride';

/** What going up needs of the game; names match main.ts so the bodies read the same. */
export interface LiftUpDeps {
  ride: Ride; liftRide: LiftRide;
  physics: SnowboardPhysics; flow: RunFlow; spline: SlopeSpline; tricks: TrickTracker;
  campaign: Campaign; room: Room; menu: GameMenu; saver: Screensaver; foot: OnFoot; heliRide: HeliRide; summit: SummitDecision; goingTo: Arrival;
  xr: XRMode; renderer: THREE.WebGLRenderer; chase: ChaseCamera; comfort: Comfort; desktop: DesktopController; padPlay: GamepadPlay;
  /** Ridden by a script (autopilot, virtual driver): never taken along. */
  scripted: boolean;
  driving: () => boolean;
  /** The avalanche the rider can set off (made after this). */
  slide: () => SlabRelease;
  rescueHeld: () => boolean;
  keyDown: (code: string) => boolean;
  keepBest: () => void; markStep: () => void; applyView: () => void;
  /** The board leaves the snow: its tracks end here. */
  cutTracks: () => void;
  /** The next trail does not run on from the last one. */
  forgetTrail: () => void;
}

/** Up again on the gondola or the chairlift (src/lifts/LiftRide): how the rider gets on, along and off. */
export function makeLiftUp(deps: LiftUpDeps) {
  const { ride, liftRide, physics, flow, spline, tricks, campaign, room, menu, saver, foot, heliRide, summit, goingTo, xr, renderer, chase, comfort, desktop, padPlay,
    scripted, driving, slide, rescueHeld, keyDown, keepBest, markStep, applyView, cutTracks, forgetTrail } = deps;
  const loc = new Float64Array(2);
  const liftOff = new THREE.Vector4(), liftV = new THREE.Vector3(), liftF = new THREE.Vector3();
  let liftFromS = 0, viewBeforeLift: 'first' | 'third' = 'third';
  /** Free to be taken along: riding the mountain for yourself. (Not in the calm VR ride, whose view stays close to the snow.) */
  function canLift(): boolean {
    return flow.state === 'run' && !ride.over && !campaign.track && !ride.calm && !menu.open && !saver.on && !foot.active && !heliRide.active && !driving() && !summit.active && slide().phase === 'none' && !rescueHeld()
      && !scripted && !physics.state.crashed && !physics.state.rail && physics.state.grounded && !(xr.active && (!xr.riding || xr.stopped || xr.paused));
  }
  /** Set down somewhere else at once, behind a blink: nothing may follow from where the rider was. */
  function liftBlink(yaw: number): void {
    markStep();
    cutTracks();
    forgetTrail();
    tricks.bailText = null;
    chase.reset();
    ride.look = yaw;
    comfort.reset(yaw);
    comfort.blink();
  }
  /** Once a frame, after the ride's own controls: the way on, and while aboard the two buttons. True while aboard (nothing else listens then). */
  function updateLift(dt: number, raised: boolean): boolean {
    const s = physics.state;
    if (!liftRide.active) {
      if (!liftRide.offer(dt, canLift(), s.position, physics.speed, xr.active)) return false;
      // (a line with a ride up in it is no best run)
      keepBest();
      ride.jumped = true;
      liftFromS = ride.s;
      viewBeforeLift = ride.view;
      if (!xr.active && ride.view !== 'third') { ride.view = 'third'; applyView(); }
      placeOnLift();
      liftBlink(yawOf(liftRide.ahead.x, liftRide.ahead.z) - 0.62);
      return true;
    }
    if (xr.active) {
      ride.xrButtonsWas = xr.manager.status.buttons;
      if (xr.stopped) { liftRide.input.reset(); return true; }
      liftRide.input.headset(renderer.xr.getSession(), 0, 0, raised);
    } else liftRide.input.flat(keyDown, 0);
    liftRide.tell(xr.active);
    if (liftRide.jumps) jumpOffLift();
    else if (desktop.isDown('KeyR') || padPlay.restart) flow.restart();
    return true;
  }
  function placeOnLift(): void {
    const s = physics.state;
    s.position.copy(liftRide.at);
    s.velocity.copy(liftRide.velocity);
    // The board lies across, toes ahead.
    s.forward.crossVectors(THREE.Object3D.DEFAULT_UP, liftRide.ahead).normalize();
    s.holding = s.grounded = s.crashed = false;
    s.rail = null;
    s.edgeAngle = 0;
    markStep();
  }
  /** Before the frame's rider is placed: along with the carrier, and off at the top. */
  function carryLift(dt: number): void {
    if (flow.state !== 'run') { leaveLift(); return; }
    const waits = goingTo.waiting || menu.open && room.count === 0 || xr.active && (!xr.riding || xr.stopped || xr.paused);
    if (!liftRide.carry(waits ? 0 : dt)) { placeOnLift(); return; }
    liftRide.end(liftOff);
    // Rolling off onto the ramp.
    physics.getUp(liftOff.x, liftOff.y, liftOff.z, liftOff.w, 3.2);
    afterLift();
    liftBlink(yawOf(liftOff.z, liftOff.w));
  }
  /** Off a chair on its way: down the hill, clear of the rope. */
  function jumpOffLift(): void {
    liftF.copy(liftRide.ahead).negate();
    liftV.copy(liftRide.velocity).multiplyScalar(0.3).addScaledVector(liftF, 4);
    liftV.x += liftRide.ahead.z * 2; liftV.z -= liftRide.ahead.x * 2;
    liftV.y = 0.4;
    liftRide.end();
    const time = physics.state.time;
    physics.dropFrom(physics.state.position, liftF, liftV);
    physics.state.time = time;
    ride.flightHands = !xr.active;
    afterLift();
    liftBlink(yawOf(liftV.x, liftV.z));
  }
  /** Whatever ends the ride up: off it, wherever the rider is put next. */
  function leaveLift(): void { if (liftRide.active) { liftRide.end(); afterLift(); } }
  function afterLift(): void {
    const s = physics.state;
    spline.project(s.position.x, s.position.z, ride.s, loc);
    // Ridden metres only: the way up does not count against them.
    ride.fromS += Math.max(0, loc[0]!) - liftFromS;
    if (!xr.active && viewBeforeLift !== 'third' && ride.view === 'third') { ride.view = viewBeforeLift; applyView(); }
  }
  return { updateLift, carryLift, leaveLift };
}
