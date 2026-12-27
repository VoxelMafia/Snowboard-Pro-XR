import * as THREE from 'three';
import type { Campaign } from '../campaign/Campaign';
import type { RunFlow } from '../flow/RunFlow';
import type { Screensaver } from '../flow/Screensaver';
import type { OnFoot } from '../foot/OnFoot';
import type { SummitDecision } from '../avalanche/SummitDecision';
import { findDrop, JUMP_MOST, type Target } from '../heli/Flight';
import type { HeliRide } from '../heli/HeliRide';
import type { HeliScene } from '../heli/HeliScene';
import type { DesktopController } from '../input/DesktopController';
import { findPad, type GamepadPlay } from '../input/GamepadInput';
import type { TouchControls } from '../input/TouchControls';
import type { LiftRide } from '../lifts/LiftRide';
import type { Room } from '../net/Room';
import type { RiderInputState } from '../physics/Biomechanics';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { TrailMap } from '../render/TrailMap';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { SnowRibbon } from '../terrain/SnowRibbon';
import type { TrickTracker } from '../training/TrickTracker';
import type { Comfort } from '../vr/Comfort';
import { wrapAngle, yawOf } from '../vr/Stance';
import { FLY_BUTTON, type XRMode } from '../vr/XRMode';
import type { Arrival } from './Arrival';
import type { Ride } from './Ride';

/** What flying needs; names match main.ts. */
export interface FlyingDeps {
  ride: Ride; physics: SnowboardPhysics; flow: RunFlow; tricks: TrickTracker; spline: SlopeSpline;
  campaign: Campaign; room: Room; foot: OnFoot; saver: Screensaver; summit: SummitDecision; goingTo: Arrival;
  desktop: DesktopController; padPlay: GamepadPlay; touch: TouchControls | null;
  renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; xr: XRMode; comfort: Comfort;
  /** The one from the menu (null: none), the one you fly, and the lifts. */
  heli: HeliScene | null; heliRide: HeliRide; liftRide: LiftRide;
  trailToe: SnowRibbon; trailHeel: SnowRibbon; trailMap: TrailMap;
  /** The rider was put somewhere: nothing is drawn between there and where they were. */
  markStep: () => void;
  /** The camera to where ride.view says. */
  applyView: () => void;
}

/** The helicopter you fly to your own start: aboard, the hands on the controls, and off the skid. */
export function makeFlying(deps: FlyingDeps) {
  const { ride, physics, flow, tricks, spline, campaign, room, foot, saver, summit, goingTo, desktop, padPlay, touch, renderer, camera, xr, comfort, heli, heliRide, liftRide, trailToe, trailHeel, trailMap, markStep, applyView } = deps;
  /** The view to go back to after the jump. */
  let heliView = ride.view;
  /** Off the helicopter: the snowmobiles stay where they are, though a new run begins. */
  let jumping = false;
  const dropV = new THREE.Vector3(), dropP = new THREE.Vector3(), dropF = new THREE.Vector3(), dropXZ = { x: 0, z: 0 };
  const below = new Float64Array(2), lookDir = new THREE.Vector3();
  /** Not in the calm VR ride: flying is the strongest motion in the game. Nor off a track the room rides together. */
  function canFly(): boolean { return !ride.calm && !(campaign.track && room.count > 0) && (ride.atHeli || flow.state === 'hold' && physics.state.holding) && !ride.over && !summit.active && !foot.active && !liftRide.active && !saver.on; }
  /** Aboard, standing on the snow beside the rider's start: it lifts off by itself, then it is yours. `target`: where the flight is meant to go (a track's start). */
  function takeHeli(target: Target | null = null): void {
    if (heliRide.active || !canFly()) return;
    // From a track's start back to the mountain: it was left there to ride the track.
    campaign.fly();
    goingTo.frame(true);
    if (!flow.fly()) return;
    const p = physics.state.position;
    // The menu's hovers close by, is just climbing away, or the rider stopped at it: onto its skid, and it goes on from there.
    // (already far up and away: it is fetched, and lifts off beside the rider as ever)
    const lent = heli && (ride.atHeli || heli.state === 'hover' || heli.state === 'leave') ? heli.release() : null, at = lent?.position;
    if (lent && at && Math.hypot(at.x - p.x, at.y - p.y, at.z - p.z) < 40) heliRide.board(at.x, at.y, at.z, wrapAngle(lent.yaw + Math.PI), lent.model.power, target);
    else heliRide.board(p.x, p.y, p.z, ride.look, 0.35, target);
    ride.atHeli = false;
    aboard();
  }
  function boardFriend(slot: number): void {
    if (heliRide.active && heliRide.guest) return;
    if (heliRide.active) heliRide.end();
    if (heliRide.boardFriend(slot) && flow.fly()) aboard(); else heliRide.end();
  }
  function aboard(): void {
    const s = physics.state;
    s.holding = s.grounded = s.crashed = false;
    s.rail = null;
    s.edgeAngle = 0;
    heliRide.step(0, s.position, s.velocity);
    s.forward.copy(heliRide.nose);
    markStep();
    trailToe.break(); trailHeel.break(); trailMap.lift();
    tricks.bailText = null;
    comfort.reset(yawOf(heliRide.nose.x, heliRide.nose.z));
    ride.heliHeld = true;
    if (xr.active) { comfort.blink(); return; }
    // From outside, whatever the riding view is: you see where you fly. (C still changes it.)
    heliView = ride.view;
    if (ride.view !== 'third') { ride.view = 'third'; applyView(); }
  }
  /** Off the skid: a fresh run begins in the air. */
  function jumpOff(): void {
    const s = physics.state, down = heliRide.flight.downhillAt(s.position.x, s.position.z);
    dropP.copy(s.position); dropV.copy(s.velocity); dropF.copy(heliRide.nose);
    // R starts again from the snow below. (Let go high over woods or a wall: from the nearest open place.)
    const w = heliRide.flight.world, high = s.position.y - w.height(s.position.x, s.position.z) > JUMP_MOST;
    const at = high && findDrop(w, dropP.x, dropP.z, dropXZ) && w.ready(dropXZ.x, dropXZ.z) ? dropXZ : dropP;
    spline.project(at.x, at.z, ride.s, below);
    ride.dropAt = { s: Math.max(0, below[0]!), l: below[1]! };
    const from = ride.view;
    jumping = true;
    flow.begin(false);
    jumping = false;
    // The first ride from here is not the same line from the same start as the next ones: only those are kept.
    ride.jumped = true;
    // A push off the skid: out to the right, clear of its tip, and a little down the hill.
    dropV.x -= dropF.z * 2.4; dropV.z += dropF.x * 2.4;
    if (down === down) { dropV.x -= Math.sin(down) * 1.6; dropV.z -= Math.cos(down) * 1.6; }
    dropV.y += 0.6;
    physics.dropFrom(dropP, dropF, dropV);
    ride.flightHands = !xr.active;
    markStep();
    desktop.setDropIn(false);
    ride.look = yawOf(dropV.x, dropV.z);
    comfort.reset(ride.look);
    if (xr.active) comfort.blink();
    else if (from === 'third' && heliView !== 'third') { ride.view = heliView; applyView(); }
  }
  /** Nothing asked of the rider in the air. */
  function letHang(i: RiderInputState): void {
    i.edge = i.foreAft = i.pop = i.windup = i.grab = i.compression = 0;
    if (i.flip !== undefined) i.flip = 0;
    if (i.spin !== undefined) i.spin = 0;
    if (i.style !== undefined) i.style = 0;
    if (i.feet !== undefined) i.feet = 0;
  }
  /** Once a frame: the hands on the controls. True while flying (nothing else listens then). */
  function updateFlight(raised: boolean): boolean {
    if (!heliRide.active) {
      // H, X, or a click of the left stick in the headset (A and X stop everything there),
      // not before the countdown is over: its end begins the run anew. (A click during it is kept until then.)
      const held = xr.active ? xr.riding && !xr.stopped && (xr.manager.status.buttons & FLY_BUTTON) !== 0 : desktop.isDown('KeyH') || (findPad()?.buttons[2]?.pressed ?? false);
      const fresh = held && !ride.heliHeld;
      ride.heliHeld = held;
      const kept = xr.flySoon && xr.riding && !xr.stopped;
      if (fresh || kept && canFly()) { xr.flySoon = false; takeHeli(); }
      else if (kept && flow.state === 'run') xr.flySoon = false; // (off on the board before it could)
      heliRide.offer(!xr.active && !campaign.track && canFly() && !touch && !ride.sledOffer && flow.time > 1.5 && flow.time < 9);
      return heliRide.active;
    }
    const yaw = yawOf(heliRide.nose.x, heliRide.nose.z);
    heliRide.flight.model.gentle = xr.active;
    // Everything stands still: what is pressed now answers the stop card, not the helicopter.
    if (xr.stopped) { heliRide.input.reset(); heliRide.flight.model.still(); ride.xrButtonsWas = xr.manager.status.buttons; return true; }
    if (xr.active) {
      camera.getWorldDirection(lookDir);
      heliRide.input.headset(renderer.xr.getSession(), wrapAngle(yawOf(lookDir.x, lookDir.z) - yaw), Math.asin(Math.max(-1, Math.min(1, lookDir.y))), raised);
      ride.xrButtonsWas = xr.manager.status.buttons;
      if (heliRide.blind) comfort.blink();
    } else {
      heliRide.input.flat((code) => desktop.isDown(code), ride.mouse ? wrapAngle(ride.look - yaw) : 0);
      // The caught mouse looks ahead of the nose, never far from it; the hands take the look along.
      if (!ride.mouse || heliRide.input.turned) ride.look = yaw;
      else ride.look = yaw + Math.max(-1.2, Math.min(1.2, wrapAngle(ride.look - yaw)));
      comfort.fade = heliRide.blind ? 1 : comfort.fade;
    }
    // R / Menu: back to where the last run began.
    if (desktop.isDown('KeyR') || padPlay.restart) flow.restart();
    return true;
  }
  return {
    canFly, take: takeHeli, boardFriend, jumpOff, letHang, update: updateFlight,
    /** In the middle of jumpOff: the new run it begins leaves the snowmobiles where they are. */
    get jumping() { return jumping; },
  };
}
