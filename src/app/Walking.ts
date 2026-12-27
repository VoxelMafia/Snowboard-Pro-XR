import * as THREE from 'three';
import type { SoundSystem } from '../audio/SoundSystem';
import type { RunFlow } from '../flow/RunFlow';
import type { Screensaver } from '../flow/Screensaver';
import type { Crosshair } from '../foot/Crosshair';
import { OnFoot } from '../foot/OnFoot';
import type { DesktopController } from '../input/DesktopController';
import type { GamepadPlay } from '../input/GamepadInput';
import type { LiftRide } from '../lifts/LiftRide';
import type { GameMenu } from '../menu/GameMenu';
import type { Room } from '../net/Room';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import { bootsOf } from '../render/BoardModel';
import type { FirstPersonRig } from '../render/FirstPersonRig';
import type { FriendRiders } from '../render/FriendRiders';
import type { RiderModel } from '../render/RiderModel';
import type { SnowSpray } from '../render/SnowSpray';
import type { TrailMap } from '../render/TrailMap';
import type { WalkBody } from '../render/WalkBody';
import type { SledPark } from '../sled/SledPark';
import type { SledRide } from '../sled/SledRide';
import type { DeckGround } from '../living/LiftRails';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { TrickTracker } from '../training/TrickTracker';
import type { Comfort } from '../vr/Comfort';
import { yawOf } from '../vr/Stance';
import type { XRMode } from '../vr/XRMode';
import type { Buildings } from './Buildings';
import type { Ride } from './Ride';

export interface FootDeps {
  rideGround: DeckGround; buildings: Buildings; features: FeaturePlacer; room: Room; friends: FriendRiders; spray: SnowSpray; desktop: DesktopController; trailMap: TrailMap;
  sound: SoundSystem; xr: XRMode; renderer: THREE.WebGLRenderer; physics: SnowboardPhysics; tricks: TrickTracker;
  // Made later than this:
  sledPark: () => SledPark | null; padPlay: () => GamepadPlay; crosshair: () => Crosshair;
}

/** The walker and their snowballs (src/foot): what they walk on, and how a throw, a hit and a step sound and feel. */
export function makeFoot(deps: FootDeps): OnFoot {
  const { rideGround, buildings, features, room, friends, spray, desktop, trailMap, sound, xr, renderer, physics, tricks, sledPark, padPlay, crosshair } = deps;
  const hitCall = { trick: '', verdict: 'HIT', points: 0, time: 0 };
  return new OnFoot({
    ground: rideGround, world: { ground: rideGround, obstacleAt: (x, z, r, at) => features.solidAt(x, z, r, at) ?? (sledPark()?.hits(x, z, r) || buildings.hits(x, z, r, at) ? 'obstacle' : null) }, room, friendAt: friends.at, friendShown: (k) => friends.shown(k),
    friendBall: (k, out) => friends.ball(k, out), friendThrew: (k) => friends.threw(k), friendStruck: (k, vx, vz) => friends.struck(k, vx, vz),
    splash: (at, size) => spray.land(at, size, 0.6), isDown: (code) => desktop.isDown(code),
    feel: (kind, at, k) => {
      if (kind === 'step') { trailMap.crater(at.x, at.z, 0.14, 0.3 + 0.2 * k, at.y); sound.playOneShot('landStomp', 0.05 + 0.05 * k, 1.7, 1400); return; }
      if (kind === 'splash') { trailMap.crater(at.x, at.z, 0.3, 0.5, at.y); sound.playOneShot('landStomp', 0.12 * k + 0.04, 1.5, 2200); return; }
      if (kind === 'hit') { sound.playOneShot('landStomp', 0.25 + 0.35 * k, 1.15, 3000); return; }
      // The throw: a whoosh, and the arm's effort in the hands.
      sound.playOneShot('takeoff', 0.18 + 0.22 * k, 1.35 + 0.2 * k, 4200);
      if (xr.active) xr.haptics.warn(renderer.xr.getSession(), 0.2 + 0.3 * k, 0.05); else padPlay().pulse(0.25 + 0.35 * k, 0, 0.06);
    },
    scored: (slot, how) => {
      // A hit: called out like a trick, marked on the crosshair, and felt; a headshot the loudest.
      const name = slot >= 0 ? room.friends[slot]?.name ?? 'Friend' : 'Snowman';
      hitCall.trick = how === 'head' ? `HEADSHOT ${name}!` : how === 'down' ? `${name} down!` : `Hit ${name}! One more`;
      hitCall.verdict = how === 'head' ? 'BONK' : how === 'down' ? 'DOWN' : 'HIT';
      hitCall.time = physics.state.time;
      tricks.onTrick?.(hitCall);
      crosshair().flash(how, name.toUpperCase());
      if (how === 'head') sound.playOneShot('landStomp', 0.6, 2.1, 5000);
      const k = how === 'hit' ? 0.6 : 1;
      if (xr.active) xr.haptics.warn(renderer.xr.getSession(), 0.7 * k, 0.12 * k); else padPlay().pulse(0.6 * k, 0.35 * k, 0.12 * k);
    },
    stung: () => {
      // One hit taken: a jolt, a stagger, and a warning.
      hitCall.trick = 'Hit! One more and you go down';
      hitCall.verdict = 'OUCH';
      hitCall.time = physics.state.time;
      tricks.onTrick?.(hitCall);
      sound.playOneShot('landStomp', 0.5, 0.9, 2600);
      if (xr.active) xr.haptics.warn(renderer.xr.getSession(), 0.8, 0.15); else padPlay().pulse(0.8, 0.6, 0.15);
    },
  });
}

export interface WalkingDeps {
  foot: OnFoot; ride: Ride; physics: SnowboardPhysics; spline: SlopeSpline; tricks: TrickTracker; menu: GameMenu; saver: Screensaver;
  xr: XRMode; comfort: Comfort; rig: FirstPersonRig; riderModel: RiderModel; desktop: DesktopController; camera: THREE.PerspectiveCamera; origin: THREE.Vector3;
  driving: () => boolean; offSled: () => void; markStep: () => void; rescueHeld: () => boolean;
  /** The ride's clock as of the last picture, s. */
  rideTime: () => number;
  // Made later than this:
  liftRide: () => LiftRide; sledRide: () => SledRide | null; flow: () => RunFlow;
}

/** Off the board and on again, walking about, and knocked over by a snowball. */
export function makeWalking(deps: WalkingDeps) {
  const {
    foot, ride, physics, spline, tricks, menu, saver, xr, comfort, rig, riderModel, desktop, camera, origin,
    driving, offSled, markStep, rescueHeld, rideTime, liftRide, sledRide, flow,
  } = deps;
  const travel = ride.travel, lookDir = new THREE.Vector3(), lookPos = new THREE.Vector3();
  foot.onHit = (vx, vy, vz, head) => {
    const s = physics.state;
    if (s.crashed || ride.over || menu.open || liftRide().active || flow().dreaming || rescueHeld() || (flow().state !== 'run' && flow().state !== 'hold')) return;
    if (driving()) {
      // Off the snowmobile, which rolls on without a rider.
      const p = s.position, n = sledRide()!.nose, speed = physics.speed;
      offSled();
      physics.reset(p.x, p.z, n.x, n.z, speed);
      markStep();
    }
    if (foot.active) {
      // Down where you walked: the fall begins from the snow under your feet.
      const w = foot.walker;
      physics.reset(w.x, w.z, w.fz, -w.fx, 0, true, w.y);
      foot.end();
      markStep();
    }
    // Knocked over the way the ball flew.
    const m = Math.hypot(vx, vz) || 1;
    // A headshot lifts you off your feet: the comedy is in the flight.
    const shove = head ? 5.5 : 3;
    s.velocity.x += (vx / m) * shove; s.velocity.z += (vz / m) * shove; s.velocity.y += head ? 3 : 1;
    physics.knockDown('impact');
    tricks.bailText = head ? 'Headshot! Bonk' : 'Snowballed';
  };
  /** U, D-pad down, the boot key, a hand at the bindings: off the board when standing still, and on again anywhere. */
  function toggleFoot(): void {
    const s = physics.state;
    if (foot.active) {
      const w = foot.walker, h = spline.heading(ride.s, ride.l);
      physics.resetEdgeHold(w.x, w.z, Math.sin(h), -Math.cos(h), w.y);
      physics.state.time = rideTime();
      foot.end();
      markStep();
      desktop.setDropIn(false);
      if (xr.active) comfort.blink();
      return;
    }
    if (s.crashed || s.rail || !s.grounded || physics.speed > 1.5 || ride.over || flow().dreaming || rescueHeld() || saver.on || (flow().state !== 'run' && flow().state !== 'hold')) return;
    foot.unstrap(rig.board, riderModel.root, s.position, xr.active ? yawOf(travel.x, travel.z) : ride.look);
    if (xr.active) comfort.blink();
  }
  /** The walker follows the keys, or the headset. */
  function updateFoot(dt: number): void {
    if (foot.active) {
      if (xr.active) {
        camera.getWorldDirection(lookDir);
        foot.walkHeadset(dt, xr.input.body, yawOf(lookDir.x, lookDir.z), xr.manager.status.stickX, xr.manager.status.stickY, xr.rig.dolly);
      } else {
        foot.setLook(camera.getWorldPosition(lookPos), camera.getWorldDirection(lookDir), origin);
        ride.look = foot.walkFlat(dt, ride.look, ride.mouse);
      }
    }
  }

  /** The walker's body in this picture, null on the board. */
  function stride(dt: number): WalkBody | null {
    return foot.active ? foot.gait(dt, xr.input.stance.side === 'regular') : null;
  }
  /** The boots are off the board, on the walker's feet. */
  let walked = false;
  /** Once a picture, everything in its place: the balls, the board where it was left, and the boots with the feet that wear them. */
  function frame(dt: number, walk: WalkBody | null): void {
    foot.frame(dt, origin, !xr.active, ride.view === 'first' ? rig.ballAt : null);
    if (foot.active) {
      foot.park(rig.board, origin);
      if (walk) riderModel.walkBoots(rig.board, bootsOf(rig.board), walk, foot.body);
      walked = true;
    } else if (walked) { walked = false; riderModel.parkBoots(bootsOf(rig.board)); }
  }

  return { toggleFoot, updateFoot, stride, frame };
}
