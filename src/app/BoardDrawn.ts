import * as THREE from 'three';
import type { OnFoot } from '../foot/OnFoot';
import type { HeliRide } from '../heli/HeliRide';
import type { LiftRide } from '../lifts/LiftRide';
import type { RiderInputState } from '../physics/Biomechanics';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import { AirAttitude } from '../render/AirAttitude';
import type { FirstPersonRig } from '../render/FirstPersonRig';
import type { RiderModel } from '../render/RiderModel';
import { easeLean } from '../render/RidingLean';
import type { SledRide } from '../sled/SledRide';
import { TO_RIDER } from '../sled/SledSeat';
import type { GroundSample } from '../terrain/Ground';
import type { XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';
import { POWDER } from './SnowThrown';

/**
 * The board as of the previous physics step: the picture is drawn between two steps, so its heading,
 * edge and depth in the snow have to be blended like its position, or it judders against the body.
 */
export class LastStep {
  readonly pos = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, -1);
  edge = 0;
  buried = 0;
  flip = 0;
  skew = 0;
  constructor(private readonly physics: SnowboardPhysics) {}

  mark(): void {
    const { physics } = this;
    this.pos.copy(physics.state.position);
    this.forward.copy(physics.state.forward);
    this.edge = physics.state.edgeAngle;
    this.flip = physics.state.flipAngle;
    this.skew = physics.skew;
    this.buried = physics.sinkDistance;
  }
}

export interface BoardDrawnDeps {
  ride: Ride; last: LastStep; physics: SnowboardPhysics; input: RiderInputState; xr: XRMode; gs: GroundSample;
  rig: FirstPersonRig; riderModel: RiderModel; foot: OnFoot; liftRide: LiftRide; heliRide: HeliRide; sledRide: SledRide | null;
  /** The track cut under the board, as of a frame ago (src/app/SnowThrown). */
  cut: { depth: number };
}

/** Where and how the board is drawn: its depth in the powder, its lie on the slope, its turn in the air, its angle under the rider. */
export function makeBoardDrawn(deps: BoardDrawnDeps) {
  const { ride, last, physics, input, xr, rig, riderModel, foot, liftRide, heliRide, sledRide, cut, gs } = deps;
  const renderPos = ride.at, travel = ride.travel;
  /** How far the drawn board is raised from its buried physics position to the snow surface, and how deep it is then drawn (eased), m. */
  let lifted = 0, drawnDepth = 0;
  let wasHolding = false;
  const forward = new THREE.Vector3(0, 0, -1);
  const rideNormal = new THREE.Vector3(0, 1, 0), airUp = new THREE.Vector3(0, 1, 0), railUp = new THREE.Vector3(0, 1, 0);
  const toeAxis = new THREE.Vector3();
  const boardOpenQ = new THREE.Quaternion();
  const attitude = new AirAttitude();

  return {
    attitude, forward,
    /** Where a rider standing across the hill in the start hold faces: down over the toes. */
    holdDown: new THREE.Vector3(0, 0, -1),
    /** The board as it rides, before a stunt takes it into the hands: what friends are sent. */
    rodeP: new THREE.Vector3(), rodeQ: new THREE.Quaternion(),
    /** Smoothed nose-up pitch of the board planing in powder, rad. */
    plane: 0,
    /** How deep the board is meant to be drawn this frame, m, and how far it stands on its edge, rad. */
    sink: 0, edge: 0,
    /** How far the drawn board is turned open under a rider seen through their own eyes, rad. */
    open: 0,

    /** Raises the rider's place in the picture to where the board floats. */
    surf(dt: number, alpha: number): void {
      const s = physics.state;
      // Powder surfing: physics rides the board deep inside the loose snow, which would draw it (and
      // the rider's shins) under the surface. The drawn board planes instead: at speed it floats up to
      // just under the surface, tail down, nose up over the powder. Standing still it settles in.
      const loose = s.grounded && !s.crashed ? POWDER[gs.surface] ?? 0 : 0;
      const buried = physics.sinkDistance;
      const planing = Math.min(1, Math.max(0, (physics.speed - 1) / 6));
      // From the rider's own eyes (headset, desktop first person) the board has to be seen, and so has
      // how deep the snow is: there the track is cut around the board itself (see SnowThrown)
      // and the board rides down in that trough, the snow standing shin high beside it. (Sunk into
      // uncut snow it was hidden but for the tip of the nose: "is the board so small?")
      const ownEyes = xr.active || ride.view === 'first';
      // How deep it rides is the physics' own float now: up with speed and with the weight back, down
      // into it when slow, nose-heavy or thrown across in a slash (then back up like a cork).
      // It lies on the floor of its own track, light straight on and deep in a turn (ownCut, as cut a frame ago), or the snow
      // closes over it: seen from behind only the tail stuck out after a landing.
      this.sink = Math.min(buried, ownEyes ? Math.min(0.3 - 0.08 * planing, 0.03 + 0.8 * cut.depth) : Math.min(0.6 - 0.42 * planing + 0.3 * physics.slash, Math.max(0, 0.65 * cut.depth - 0.05)));
      // The nose lifts as it planes, further with the weight on the back foot.
      const backFoot = s.grounded ? Math.max(0, -input.foreAft * (s.velocity.dot(s.forward) < 0 ? -1 : 1)) : 0;
      const planeWant = buried > 0 ? (0.05 + 0.09 * loose) * planing + 0.12 * loose * backFoot * Math.min(1, physics.speed / 5) : 0;
      this.plane += (planeWant - this.plane) * Math.min(1, dt * (planeWant > this.plane ? 3 : 6));
      // (Own eyes: the view goes down with the board, so it settles in gently.)
      // (On a rail the board stands on the rail's top at once: eased out of the powder over half a
      // second it was drawn sunk through the rail for the first part of the grind.)
      drawnDepth += ((loose > 0.3 ? this.sink : 0) - drawnDepth) * Math.min(1, dt * (s.rail ? 30 : ownEyes ? 3 : 8));
      // Back up to the surface by exactly what physics sank it, then down by the eased drawn depth: the
      // board leaves and meets the snow without a jump.
      // (A fall is drawn where the body lies.)
      lifted = s.crashed ? lifted * Math.max(0, 1 - dt * 8) : last.buried + (buried - last.buried) * alpha;
      renderPos.y += lifted - drawnDepth;
    },

    /** Lays the board on the slope, the rail or the air. */
    lay(dt: number, alpha: number, flying: boolean, aloft: boolean, onSled: boolean): void {
      const s = physics.state, borne = aloft || onSled;
      // The legs soak the small stuff: the drawn board follows the snow's tilt a beat behind instead of
      // snapping to every ripple. It lies on the same eased slope the physics rides; in the air it only
      // turns over to meet the landing, spread over the time that is left, not to every shape passing far below.
      const riding = s.grounded && !s.rail && !s.holding;
      if (flying) {
        // A rider in the air stands up against gravity, not against the hill passing below: off a steep
        // face a spin turned about the slope's own normal looked tipped half over, like a cork nobody
        // threw. The body's axis comes upright over the first moments of the flight and leans back onto
        // the landing only as the snow comes up.
        const ttl = physics.timeToLand, k = Math.max(0, Math.min(1, 1 - (ttl - 0.12) / 0.45)), meet = 0.25 + 0.75 * k * k * (3 - 2 * k);
        airUp.set(gs.normal.x * meet, 1 - meet + gs.normal.y * meet, gs.normal.z * meet).normalize();
        rideNormal.lerp(airUp, Math.min(1, dt * Math.min(9, Math.max(3, 1.6 / Math.max(0.05, ttl))))).normalize();
      } else if (s.rail) {
        // On a rail the board stands on the rail, not on the snow under it: its base faces straight up
        // off the rail's own slope (no roll from the hill's side tilt) and it lies along or square across
        // the rail in that plane. (Turned about the world's vertical, a boardslide on a steep rail kept
        // the rail's pitch along the board, nose dipping through the rail; and the snow's tilt rolled it.)
        const d = s.rail.rail.dir;
        railUp.set(-d.x * d.y, 1 - d.y * d.y, -d.z * d.y).normalize();
        rideNormal.lerp(railUp, Math.min(1, dt * 28)).normalize();
      } else rideNormal.lerp(riding ? physics.rideNormal : gs.normal, Math.min(1, dt * (s.holding ? 60 : riding || s.rail ? 28 : Math.min(8, Math.max(0.7, 1.5 / Math.max(0.05, physics.timeToLand)))))).normalize();
      if (aloft) rideNormal.copy(liftRide.active ? liftRide.up : heliRide.lean()); else if (onSled) rideNormal.copy(sledRide!.up);
      forward.lerpVectors(last.forward, s.forward, alpha).normalize();
      if (s.rail) {
        // Along the rail (d) or square across it (level, perpendicular), by its heading seen from above:
        // no part of the board dips into the rail.
        const d = s.rail.rail.dir, dh = Math.hypot(d.x, d.z) || 1;
        const along = (forward.x * d.x + forward.z * d.z) / dh, across = (forward.x * d.z - forward.z * d.x) / dh;
        forward.set(along * d.x + across * d.z / dh, along * d.y, along * d.z - across * d.x / dh).normalize();
      }
      // A board that came down turned skids onto its line over a few tenths (drawn only, see physics.skew).
      if (last.skew !== 0 || physics.skew !== 0) forward.applyAxisAngle(rideNormal, last.skew + (physics.skew - last.skew) * alpha);
      // (The flip count starts again from nothing on the snow: between the last step in the air and the
      // first on the ground that is no turn at all, not a whole flip run backwards in one frame.)
      const flipStep = s.flipAngle - last.flip;
      attitude.update(dt, flying, forward, rideNormal, physics.takeoffForward, last.flip + (flipStep - Math.round(flipStep / (2 * Math.PI)) * 2 * Math.PI) * alpha, physics.spinRate, physics.timeToLand);
      // How far the slope itself tips the rider toward the toes: on a steep face the drawn lean eases off.
      toeAxis.crossVectors(attitude.forward, rideNormal);
      this.edge = s.rail ? 0 : easeLean((last.edge + (s.edgeAngle - last.edge) * alpha) * attitude.edge, -Math.atan2(toeAxis.y, Math.max(0.2, rideNormal.y)));
      rig.update(dt, renderPos, foot.active ? foot.nose : attitude.forward, rideNormal, travel, foot.active || onSled ? 0 : this.edge, onSled ? 0.1 : input.compression, onSled ? 0 : physics.chatter, !s.grounded && !s.rail, physics.speed);
      // First person: the rider faces down the line, so a board drawn along it lies under
      // them like a pair of skis. A snowboarder stands sideways: the drawn board (and the feet and
      // legs that follow its bindings) is turned diagonal under the body, lead foot ahead, a little
      // squarer to the line on the heel edge and a little more along it on the toe edge. The other
      // way round when the tail leads. Only the picture turns: the ride and the snow it marks do not.
      {
        // The same on the desktop's first-person view: one game, whichever way it is played.
        const openTo = ride.view === 'first' && !s.crashed && !borne ? xr.input.tune.v.boardOpen * (Math.PI / 180) : 0;
        const lead = (xr.input.stance.side === 'regular' ? 1 : -1) * (s.velocity.dot(s.forward) < 0 ? -1 : 1);
        const edge = s.grounded ? Math.max(-1, Math.min(1, s.edgeAngle / physics.cfg.maxEdgeAngle)) : 0;
        // In the hold the board really is across the hill. Dropping in, physics swings it to 30 degrees
        // off the fall line at once: the drawn board starts from where it lay and turns in smoothly.
        const want = openTo > 0 && !s.holding ? lead * Math.max(0, openTo - edge * 0.2) : 0;
        if (wasHolding && !s.holding && openTo > 0) this.open = lead * (Math.PI / 3);
        wasHolding = s.holding;
        this.open += (want - this.open) * Math.min(1, dt * (s.holding ? 8 : 2.5 + 2.5 * Math.min(1, physics.speed / 8)));
        if (onSled) this.open = 0;
        if (Math.abs(this.open) > 1e-4) rig.board.quaternion.multiply(boardOpenQ.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, this.open));
      }
      // The rider's frame goes with the snowmobile, the board itself lies on its rack.
      if (onSled) { rig.board.position.copy(renderPos); rig.board.quaternion.copy(sledRide!.q).multiply(TO_RIDER); }
      sledRide?.turning(rig.board.quaternion);
      if (!s.crashed && !onSled) rig.applyFlip(attitude.flip, 0.9, attitude.axis);
    },

    /** What the rider does to the board on top: pressed, turned in a grab, or thrown along in a fall. */
    bend(onSled: boolean): void {
      const s = physics.state;
      // Powder: the tail stays down in the snow and the nose surfs up over the surface.
      if (!onSled) rig.applyPress((ride.view === 'third' ? riderModel.press : 0) - this.plane);
      // Grab tweak: the drawn board turns against the rider (boned legs, a method kicked up behind the back).
      if (ride.view === 'third' && !onSled) riderModel.tweakBoard(rig.board);
      // A fall: the board goes wherever the tumbling body takes it. The view stays on the eased point
      // under the body, so it follows the fall without being thrown around by it.
      if (s.crashed) {
        rig.board.position.copy(renderPos).add(physics.ragdoll.boardPos).sub(s.position);
        rig.board.quaternion.copy(physics.ragdoll.boardQ);
      }
    },
  };
}
