import * as THREE from 'three';
import type { FlagStore } from '../flow/DreamPolicy';
import type { Ground } from '../terrain/Ground';
import type { DayCycle } from './DayCycle';
import { Reactions, type ReactionWorld } from './Reactions';
import { Sluff } from './Sluff';
import { SnowPuffs } from './SnowPuffs';
import type { Earlier } from '../progress/BestRun';
import { TrackMemory } from './TrackMemory';

export interface LivingOptions {
  ground: Ground;
  world: ReactionWorld;
  sunDir: THREE.Vector3;
  /** The headset budget: smaller pools, thinner clouds. */
  light: boolean;
  store: FlagStore;
  /** Cuts a mark that is already there into the track map (RiderTracks.mark). */
  mark: (x0: number, z0: number, x1: number, z1: number, halfWidth: number, depth: number) => void;
  /** Parts can be left out (URL switches, measuring one alone). */
  sluff?: boolean;
  reactions?: boolean;
  memory?: boolean;
}

/** The rider this frame, as the living mountain needs it (one object, reused by the caller). */
export interface LivingRider {
  /** World position and velocity. */
  x: number; y: number; z: number; vx: number; vz: number;
  /** Slope coordinates. */
  s: number; l: number;
  /** Board on the snow and riding (not holding at the start, not fallen). */
  riding: boolean;
  /** In a tunnel or cave: no line is laid on the open snow over it later (TrackMemory), and no snow runs off up there. */
  under?: boolean;
  /** In the air, on the way down a run. */
  flying: boolean;
  /** 0..1 how hard the board is turning or skidding in loose snow. */
  turn: number;
  /** Ground normal under the board. */
  nx: number; ny: number; nz: number;
}

/**
 * The living mountain: what the snow and the trees do in answer to the rider, and what the
 * mountain remembers of earlier runs. One draw call while snow is in the air, none otherwise;
 * the same on the desktop and in the headset. Nothing is allocated while riding.
 */
export class LivingWorld {
  /** Add to the scene; kept at -origin (positions inside are world space). */
  readonly group = new THREE.Group();
  readonly puffs: SnowPuffs;
  readonly sluff: Sluff | null;
  readonly reactions: Reactions | null;
  readonly memory: TrackMemory | null;
  private readonly mark: LivingOptions['mark'];
  private readonly sunDir: THREE.Vector3;
  private readonly toWorldXZ: ReactionWorld['toWorldXZ'];

  constructor(o: LivingOptions) {
    this.puffs = new SnowPuffs(o.light ? 300 : 1100, o.sunDir);
    this.group.add(this.puffs.mesh);
    this.mark = o.mark;
    this.sunDir = o.sunDir;
    this.toWorldXZ = o.world.toWorldXZ;
    this.sluff = o.sluff === false ? null : new Sluff(o.ground, o.light ? 32 : 96, o.light ? 0.3 : 0.16, o.mark);
    this.reactions = o.reactions === false ? null : new Reactions(o.world, this.puffs, o.light);
    this.memory = o.memory === false ? null : new TrackMemory(o.store);
  }

  /** A new run from `startKey`: nothing in the air, and the tracks earlier runs left from there. */
  begin(startKey: string, earlier: Earlier | null = null): void {
    this.puffs.clear();
    this.sluff?.clear();
    this.reactions?.reset();
    this.memory?.begin(startKey, earlier);
  }

  /** The hour's light on the snow in the air. */
  lightFrom(day: DayCycle): void {
    // Snow lit like the slope it lies on: by the sky all round and a little sun that came through it on
    // its shaded side, by the sun on the other. (White snow gives back about 0.3 of the light on it;
    // a little more in the dark, or the thin edges of a billow read as holes in the moonlit slope.)
    const lift = 1 + 0.35 * day.night, sun = day.get('sunI') * lift, fill = day.get('fillI') * 0.42 * lift;
    const { shade, light } = this.puffs;
    shade.setRGB(
      fill * (0.6 * day.get('skyR') + 0.4 * day.get('gndR')) + 0.08 * sun * day.get('sunR'),
      fill * (0.6 * day.get('skyG') + 0.4 * day.get('gndG')) + 0.08 * sun * day.get('sunG'),
      fill * (0.6 * day.get('skyB') + 0.4 * day.get('gndB')) + 0.08 * sun * day.get('sunB'));
    light.setRGB(shade.r + 0.2 * sun * day.get('sunR'), shade.g + 0.2 * sun * day.get('sunG'), shade.b + 0.2 * sun * day.get('sunB'));
  }

  /** Once per drawn frame. `recording` = this ride counts as a run whose line is remembered. */
  frame(dt: number, r: LivingRider, origin: THREE.Vector3, recording: boolean): void {
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    const speed = Math.hypot(r.vx, r.vz);
    if (this.sluff) {
      if (r.riding && !r.under) this.sluff.feed(dt, r.x, r.z, r.vx, r.vz, r.turn, r.nx, r.ny, r.nz);
      if (this.sluff.count > 0 || r.riding) this.sluff.update(dt, this.puffs, r.x, r.z, r.vx, r.vz, r.riding && !r.under);
    }
    if (this.reactions && (r.riding || r.flying)) this.reactions.pass(r.s, r.l, speed);
    if (this.memory) {
      if (recording) this.memory.record(r.s, r.l, r.riding && !r.under);
      this.memory.feed(r.s, this.toWorldXZ, this.mark);
    }
    const sun = this.sunDir;
    this.puffs.sunny.value = THREE.MathUtils.smoothstep(r.nx * sun.x + r.ny * sun.y + r.nz * sun.z, -0.04, 0.12);
    this.puffs.update(dt);
  }
}
