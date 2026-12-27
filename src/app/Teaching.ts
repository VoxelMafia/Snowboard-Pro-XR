import type { StartHint } from '../campaign/StartHint';
import { browserStore } from '../flow/DreamPolicy';
import type { RunFlow } from '../flow/RunFlow';
import type { OnFoot } from '../foot/OnFoot';
import type { HeliRide } from '../heli/HeliRide';
import type { DesktopController } from '../input/DesktopController';
import { type GamepadPlay, PAD } from '../input/GamepadInput';
import type { InputSource } from '../input/InputSource';
import { RideHints, type Hand, type HintRide } from '../input/RideHints';
import type { TouchControls } from '../input/TouchControls';
import type { LiftRide } from '../lifts/LiftRide';
import type { GameMenu } from '../menu/GameMenu';
import type { createInput } from '../physics/Biomechanics';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';

/** What the hints need to know of the game; names match main.ts. */
export interface TeachingDeps {
  params: URLSearchParams; tooling: boolean;
  desktop: DesktopController; touch: TouchControls | null; padPlay: GamepadPlay; source: () => InputSource;
  physics: SnowboardPhysics; input: ReturnType<typeof createInput>; flow: RunFlow; ride: Ride;
  menu: GameMenu; xr: XRMode; heliRide: HeliRide; liftRide: LiftRide; foot: OnFoot; startHint: StartHint;
  driving: () => boolean;
}

/** Teaches the first ride: what to press next, for whatever is in the player's hands. */
export function makeTeaching(deps: TeachingDeps) {
  const { params, tooling, desktop, touch, padPlay, source, physics, input, flow, ride, menu, xr, heliRide, liftRide, foot, startHint, driving } = deps;
  /** The first ride's hints for whatever is in the player's hands (not in the headset). */
  const rideHints = tooling && !params.has('hints') ? null : new RideHints(browserStore());
  const doing: HintRide = { calm: false, steered: false, jumped: false, turned: false, grabbed: false, braked: false };
  let steerTime = 0, crouchedAgo = 1, hand: Hand = 'keys';
  function teachRide(dt: number): void {
    if (!rideHints) return;
    const pad = desktop.pad, looks = Math.abs(desktop.gaze.value) > 0.15, was = hand;
    if (touch && (!pad.pad || pad.pad === touch.pad)) hand = 'touch';
    else if (pad.engaged || padPlay.pressed) hand = 'pad'; // (Ride pressed in the menu with it counts too)
    else if (looks || desktop.keys.steering || desktop.isDown('Space')) hand = 'keys';
    if (hand !== was) steerTime = 0;
    const s = physics.state, air = !s.grounded && !s.rail && !s.holding && !s.crashed;
    const mine = !menu.open && !xr.active && source() === desktop && flow.state === 'run' && !heliRide.active && !foot.active && !driving() && !ride.sledOffer && !liftRide.speaks;
    const held = hand === 'keys' ? desktop.keys.pad : pad.pad, b = held?.buttons;
    if (mine && s.grounded && (hand === 'keys' ? looks || desktop.keys.steering : Math.abs(held?.axes[0] ?? 0) > 0.3)) steerTime += dt;
    doing.calm = mine && s.grounded && physics.speed > 2 && !startHint.on && !touch?.covered;
    doing.steered = steerTime > 0.8;
    crouchedAgo = mine && s.grounded && Math.max(b?.[PAD.A]?.value ?? 0, b?.[PAD.RT]?.value ?? 0) > 0.35 ? 0 : crouchedAgo + dt;
    doing.jumped = mine && air && crouchedAgo < 0.3;
    // (A thrown one is done by itself: seen by the rider going round.)
    doing.turned = mine && air && (input.thrown ? Math.abs(s.spinAngle) > 2 || Math.abs(s.flipAngle) > 2 : Math.abs(input.spin ?? 0) > 0.5 || Math.abs(input.flip ?? 0) > 0.5);
    doing.grabbed = mine && air && s.grabTime > 0.15;
    doing.braked = mine && (b?.[PAD.LT]?.value ?? 0) > 0.5;
    rideHints.update(dt, doing, hand, pad.pad?.id);
    touch?.ask(rideHints.asks);
  }
  /** Once a frame. */
  return { update: teachRide };
}
