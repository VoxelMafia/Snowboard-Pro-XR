import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { DeckGround } from '../living/LiftRails';
import { FALLEN, RIDER, Solids, type Body, type SolidSource } from '../physics/Solids';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { GroundSample } from '../terrain/Ground';
import { RailMasts } from '../terrain/RailMasts';

/** A snowmobile and its driver, as walls meet them. */
const SLED: Body = { r: 0.9, low: 0.5, high: 1.7 };

export interface BuildingsDeps {
  rideGround: DeckGround; terrain: ChunkGenerator; features: FeaturePlacer; physics: SnowboardPhysics; bus: EventBus;
}

/**
 * What is built on the mountain and nobody passes through: stations, towers, the old ropeway, the parked car, the
 * masts of a start and a finish. Whoever builds something says so with `add`; its roofs are ground to ride on.
 */
export function makeBuildings(deps: BuildingsDeps) {
  const { rideGround, terrain, features, physics, bus } = deps;
  const solids = rideGround.solids = new Solids(), masts = new RailMasts(features);
  solids.sources = [masts];
  const gs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer', heightOnly: true };
  const knock = { cause: 'tree' as const, strength: 0, time: 0 };
  let quiet = 0;

  function meet(dt: number, body: { position: THREE.Vector3; velocity: THREE.Vector3 }, size: Body): void {
    masts.look(body.position.x, body.position.z);
    const hit = solids.push(body, size);
    quiet = Math.max(0, quiet - dt);
    if (hit < 2.5 || quiet > 0) return;
    quiet = 0.6;
    knock.strength = Math.min(1, hit / 14);
    knock.time = physics.state.time;
    bus.emit('stumble', knock);
  }

  return {
    add: (...more: readonly SolidSource[]): void => { solids.sources = [...solids.sources, ...more]; },
    /** Is there something built within r of a world place, at height y? */
    hits: (x: number, z: number, r: number, y?: number): boolean => solids.hits(x, z, r, y),
    /** Out of whatever is built there again, once a step. A hard hit is heard and felt like any other knock; it is never a fall. */
    meetRider(dt: number): void { if (!physics.state.rail) meet(dt, physics.solid, physics.state.crashed ? FALLEN : RIDER); },
    meetSled(dt: number, sled: { position: THREE.Vector3; velocity: THREE.Vector3 }): void { meet(dt, sled, SLED); },
    /** Does the rider stand or lie on something built, a deck or a roof? They get up there, not in the snow beside it. */
    under(): boolean {
      const p = physics.state.position;
      gs.probeY = p.y + 1;
      return p.y > terrain.sample(p.x, p.z, gs).height + 0.4 && rideGround.sample(p.x, p.z, gs).height > p.y - 0.6 && solids.hits(p.x, p.z, 0);
    },
  };
}

export type Buildings = ReturnType<typeof makeBuildings>;
