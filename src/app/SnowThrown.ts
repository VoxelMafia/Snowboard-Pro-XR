import * as THREE from 'three';
import type { OnFoot } from '../foot/OnFoot';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { GrindFx } from '../render/GrindFx';
import type { PowderPatch } from '../render/PowderPatch';
import { snowOn } from '../render/SnowedOn';
import type { SnowSpray } from '../render/SnowSpray';
import { boardCut, type TrailMap } from '../render/TrailMap';
import type { WaterWake } from '../render/WaterWake';
import type { SledRide } from '../sled/SledRide';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { GroundSample } from '../terrain/Ground';
import type { SnowRibbon } from '../terrain/SnowRibbon';
import type { Ride } from './Ride';

/** How deep and loose the snow is under the board, 0 (ice/groomer) .. 1 (bottomless powder). */
export const POWDER: Record<string, number> = { powder: 1, crud: 0.55, windcrust: 0.15, ice: 0, groomer: 0.05 };

/** How near a wall counts as touching it, m: a little more than the rider's half width there (terrain/IceWallPush). */
const WALL_REACH = 0.5;

export interface SnowThrownDeps {
  ride: Ride; physics: SnowboardPhysics; features: FeaturePlacer; foot: OnFoot; sledRide: SledRide | null;
  renderer: THREE.WebGLRenderer; camera: THREE.Camera; origin: THREE.Vector3;
  /** The snow under the rider, as sampled this frame. */
  gs: GroundSample;
  spray: SnowSpray; grindFx: GrindFx; trailMap: TrailMap; trailToe: SnowRibbon; trailHeel: SnowRibbon; lastTrail: THREE.Vector3;
  wake: WaterWake | null; powderPatch: PowderPatch | null;
  /** How much bare stone is drawn at slope (s, l), 0..1, under somebody at height y (render space). */
  stoneUnder: (s: number, l: number, y: number) => number;
}

/** What the board does to the snow: spray, clouds, sparks and ripples (spray), and the track it cuts (tracks). */
export function makeSnowThrown(deps: SnowThrownDeps) {
  const { ride, physics, features, foot, sledRide, renderer, camera, origin, gs, spray, grindFx, trailMap, trailToe, trailHeel, lastTrail, wake, powderPatch, stoneUnder } = deps;
  const renderPos = ride.at, travel = ride.travel;
  const side = new THREE.Vector3(), trailP = new THREE.Vector3(), eyePos = new THREE.Vector3();
  const ownCut = { depth: 0, halfWidth: 0, bank: 0, sluff: 0 };
  let pendingLand = 0;
  /** The boots hit the bindings out of a stunt since the last frame. */
  let slammed = 0;
  /** A slash throws one face shot, and the next only after the board has run straight again. */
  let slashReady = true;
  let sprayHeld = false;
  let onRail = false;
  const stoneAt = new THREE.Vector3(), stoneOut = new THREE.Vector3();

  /** The edge on something hard: sparks off a steel rail, off bare rock, a boulder, the canyon's walls; bark dust off a trunk. */
  function strike(dt: number, onSled: boolean, landed: number): void {
    const s = physics.state;
    grindFx.ownEyes = ride.view === 'first';
    if (s.rail) {
      const { rail, speed, touch } = s.rail, across = s.rail.style === 'boardslide';
      if (!onRail && Math.abs(speed) > 3) grindFx.burst(renderPos, rail.dir, speed, rail.surface, 26);
      onRail = true;
      grindFx.grind(renderPos, rail.dir, speed, rail.surface, across || Math.abs(touch) > 0.3 ? 1 : 0.3, dt, across ? 0.12 : 0.6);
      return;
    }
    onRail = false;
    if (s.crashed || s.holding || onSled || ride.over || foot.active) return;
    // (a boulder is slid over in short hops: a touch counts for a moment)
    if (s.time - physics.stone.time < 0.06) {
      grindFx.stone(stoneAt.copy(renderPos).addScaledVector(physics.stone.normal, -0.1), s.velocity, physics.stone.normal, 1, 1, dt);
      return;
    }
    if (ride.inTunnel) return;
    // The canyon's walls: whoever slides along one is held a hand's breadth from it.
    if (features.sandy(ride.l) && features.wallPush(s.position.x, s.position.z, WALL_REACH, s.position.y, stoneOut) > 0) {
      grindFx.stone(stoneAt.copy(renderPos).addScaledVector(stoneOut, -0.3), s.velocity, stoneOut, 1, 0.7, dt);
      return;
    }
    if (!s.grounded) return;
    // Bare rock in the ground: as much as is drawn there. (A little of it only shows as grit in the snow.)
    const bare = Math.min(1, Math.max(0, (stoneUnder(ride.s, ride.l, renderPos.y) - 0.25) / 0.35));
    if (bare <= 0) return;
    if (landed > 4) grindFx.burst(renderPos, travel, physics.speed, 'stone', Math.round(bare * Math.min(60, landed * 6)));
    grindFx.stone(renderPos, s.velocity, gs.normal, bare, Math.min(1, 0.3 + Math.abs(s.edgeAngle) + Math.abs(Math.sin(physics.lastSlip))), dt);
  }

  /** `drawnSink`: how deep the board is drawn in the snow, m; `plane`: its nose-up pitch in powder, rad. */
  function throwSpray(dt: number, now: number, onSled: boolean, drawnSink: number, plane: number): void {
    const s = physics.state;
    // Twin carve trails from the two edges, glowing brighter on a clean carve.
    if (s.grounded && !onSled && !ride.over && !s.crashed && renderPos.distanceToSquared(lastTrail) > 0.09) {
      side.crossVectors(s.forward, gs.normal).normalize();
      const glow = physics.lastCarving ? 0.6 + Math.min(0.4, Math.abs(s.edgeAngle)) : 0.25;
      trailP.copy(renderPos).addScaledVector(gs.normal, 0.06);
      trailToe.push(trailP.addScaledVector(side, 0.16), side, glow, now / 1000);
      trailP.addScaledVector(side, -0.32);
      trailHeel.push(trailP, side, glow, now / 1000);
      lastTrail.copy(renderPos);
    }
    // Snow spray: a sheet off the edge while carving, a puff on landing.
    if (s.crashed && s.grounded && physics.crash.slideSpeed > 1) {
      // The fall: a body ploughing through the snow throws up a cloud until it stops.
      side.crossVectors(s.forward, gs.normal).normalize();
      spray.plow(renderPos, travel, side, physics.crash.slideSpeed * 1.5, 0.8, dt, 1);
      if (physics.crash.time < 0.1) {
        spray.land(renderPos, 2 + physics.crash.speed * 0.5, POWDER[gs.surface] ?? 0);
        trailMap.crater(renderPos.x, renderPos.z, 0.8, 0.9, renderPos.y);
      }
    } else if (s.grounded && !onSled && !ride.over && !s.holding && !foot.active) {
      const speed = s.velocity.length();
      const edge = Math.abs(s.edgeAngle);
      const skid = Math.abs(Math.sin(physics.lastSlip));
      // (A slash in deep snow throws its wall of snow whatever the speed.)
      const strength = Math.max(Math.min(1, Math.max(Math.max(0, edge - 0.14) * 1.6, skid * 1.15)) * Math.min(1, speed / 11) * (1 + 0.35 * physics.drive), speed > 1 ? physics.slash : 0);
      if (strength > 0.02) {
        const spraySign = Math.abs(s.edgeAngle) > 0.06 ? -Math.sign(s.edgeAngle) : 1;
        side.crossVectors(s.forward, gs.normal).normalize().multiplyScalar(spraySign);
        spray.carve(renderPos, side, s.forward, speed, strength, dt, POWDER[gs.surface] ?? 0, skid);
        // Face shot: once per slash, as it bites.
        if (physics.slash > 0.6 && slashReady && (POWDER[gs.surface] ?? 0) > 0.3) {
          slashReady = false;
          spray.faceShot(renderPos, s.velocity, side, physics.slash);
        }
      }
      const deep = POWDER[gs.surface] ?? 0;
      if (deep > 0.3 && speed > 2) {
        side.crossVectors(s.forward, gs.normal).normalize();
        spray.plow(renderPos, s.forward, side, speed, deep, dt);
        // Bow wave: powder peeling off both sides of the planing nose.
        trailP.copy(renderPos).addScaledVector(s.forward, 0.62);
        trailP.y += drawnSink + 0.04;
        spray.bow(trailP, s.forward, side, speed, deep * Math.min(1, plane / 0.1), dt, physics.slash);
      }
      if (pendingLand > 0) {
        spray.land(renderPos, pendingLand, deep > 0.3 ? deep : 0);
        // A landing punches a bowl into loose snow, wider and deeper the harder it hits.
        if (deep > 0.3) trailMap.crater(renderPos.x, renderPos.z, 0.5 + Math.min(0.5, pendingLand * 0.05), Math.min(1, 0.4 + pendingLand * 0.06), renderPos.y);
      }
    }
    if (physics.slash < 0.4) slashReady = true;
    // Standing (at the start, or up again after a fall) the board throws nothing, and the cloud the
    // ride or the fall left in the air is gone: it hung in front of a rider standing still.
    if (s.holding && !sprayHeld) spray.clear();
    sprayHeld = s.holding;
    const landed = pendingLand;
    if (!s.crashed) snowOn(dt, POWDER[gs.surface] ?? 0, physics.speed, !s.grounded, pendingLand);
    pendingLand = 0;
    if (wake) {
      if (s.grounded && !foot.active) wake.feed(0, s.position.x, s.position.z, s.forward.x, s.forward.z); else wake.lift(0);
      wake.update(dt, origin);
    }
    if (slammed > 0) { spray.land(trailP.copy(renderPos), slammed > 1 ? 15 : 9, slammed > 1 ? 1 : 0.7); slammed = 0; if (s.rail) grindFx.burst(renderPos, s.rail.rail.dir, s.rail.speed, s.rail.rail.surface); }
    spray.update(dt, gs.normal, s.velocity);
    strike(dt, onSled, landed);
    grindFx.update(dt, s.velocity);
  }

  function tracks(dt: number, now: number, aloft: boolean, onSled: boolean): void {
    const s = physics.state;
    // Cut the board's track: wider when skidding sideways, nothing while airborne.
    // (Walking: the walker is no board, and cuts no trench. In a tunnel or cave the track is cut too:
    // the map keeps the height of the snow it lies on, so it shows on the tube's floor only, never on
    // the spur's top over it.)
    if (onSled) {
      // The track's own wide groove, right behind it.
      const d = sledRide!.drive, n = sledRide!.nose, at = sledRide!.at;
      if (d.air) trailMap.lift();
      trailMap.update(renderer, at.x - n.x * 0.9, at.z - n.z * 0.9, n.x, n.z, d.air || Math.abs(d.speed) < 0.2 ? 0 : 0.3 + 0.6 * d.loose, 0.21, 0.45, dt, 0, 0.35 * d.loose * Math.min(1, Math.abs(d.speed) / 12),
        at.y, -gs.normal.x / Math.max(0.2, gs.normal.y), -gs.normal.z / Math.max(0.2, gs.normal.y));
    } else if (s.grounded && !ride.over && !foot.active) {
      const speed = s.velocity.length();
      side.crossVectors(s.forward, gs.normal).normalize();
      const slip = speed > 0.5 ? Math.abs(s.velocity.dot(side)) / speed : 0;
      const deep = POWDER[gs.surface] ?? 0;
      // The trench is real geometry near the rider. In deep snow it opens just ahead of the nose, and the
      // board is seen riding down in it: opened behind the board, the slope hid all of it but the tail,
      // and the rider seemed to float in front of that. On firm snow it opens behind.
      const down = deep > 0.3 ? 1 : 0;
      const back = speed <= 0.5 ? 0 : (0.2 + 0.35 * (1 - slip)) * (1 - down) - 0.8 * (1 - slip) * down;
      boardCut(ownCut, s.edgeAngle, slip, speed, deep, s.crashed);
      // (Standing, the snow gives way only as far as the board lies in it: at a new start that is right on
      // top, and a full-depth cut left it hanging over a hole.)
      if (down && s.holding) ownCut.depth = Math.min(ownCut.depth, (physics.sinkDistance + 0.05) / 0.65);
      trailMap.update(renderer, renderPos.x - travel.x * back, renderPos.z - travel.z * back, s.forward.x, s.forward.z,
        ownCut.depth, ownCut.halfWidth, s.crashed ? 0.5 : 0.45, dt, ownCut.bank, ownCut.sluff,
        renderPos.y, -gs.normal.x / Math.max(0.2, gs.normal.y), -gs.normal.z / Math.max(0.2, gs.normal.y));
    } else {
      trailMap.lift();
      trailMap.update(renderer, renderPos.x, renderPos.z, s.forward.x, s.forward.z, 0, 0.18, 0.45, dt, 0, 0, renderPos.y);
    }
    if (powderPatch) {
      camera.getWorldPosition(eyePos);
      // (the patch re-lays the plain grid near the rider: near a tunnel it would close its mouths, and
      // in one it lies on the roof over the rider, its track drawn up there: off in a tube too)
      powderPatch.hidden = aloft || ride.inTunnel || features.tunnels.overTube(ride.s, ride.l, 14);
      powderPatch.update(ride.s, ride.l, renderPos.x, renderPos.z, origin, eyePos);
    }
    trailToe.update(now / 1000);
    trailHeel.update(now / 1000);
  }

  return {
    /** The board's own cut in the snow, as of the last frame. */
    cut: ownCut,
    spray: throwSpray, tracks,
    landed(impactSpeed: number): void { pendingLand = Math.max(pendingLand, 1 + impactSpeed); },
    slam(perfect: boolean): void { slammed = perfect ? 2 : 1; },
  };
}
