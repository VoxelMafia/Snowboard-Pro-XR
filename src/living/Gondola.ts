import * as THREE from 'three';
import type { Ground } from '../terrain/Ground';
import { cabinShape } from '../lifts/Carriers';
import { gondolaStation } from '../lifts/Stations';
import { towerShape } from '../lifts/Towers';
import { Ropeway, type LiftView, type RampEdge } from './Ropeway';

/**
 * A gondola that works the way real ones do (knowledge-ropeways.md): it climbs the fall line beside the
 * rider's line from a valley station to a summit station, over a few towers. In each station the cabins
 * come off the fast rope, are slowed to a walk by rows of tyres, open their doors and crawl round the
 * bull wheel and out again; skiers and snowboarders take their boards off on a flat snow apron, stand
 * them in the racks by the door and walk in level with the cabin floor. A groomed exit track leads from
 * the summit's apron down onto the run; at the valley station one comes in from the slope above.
 */

/** The snow apron's three edges. */
const APRON: readonly RampEdge[] = [[-16, -3, -1, 0, 6.5], [-11.8, 4.7, 0, 1, 6.5], [-11.8, -10.7, 0, -1, 6.5]];
/** Rope (cabin grip) height over the station floor, and over the snow at a tower; half the distance between the ropes. */
const GRIP = 4.4, TOWER = 14, HALF = 2.2, WHEEL_Z = -6.5, MOUTH_Z = 4, FAST = 6, SLOW = 1.1;

export class Gondola {
  readonly way: Ropeway;
  readonly group: THREE.Group;

  constructor(ground: Ground, slope: { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array }, corridor: (s: number) => number, light: boolean, demo = false) {
    const station = { grip: GRIP, half: HALF, wheelZ: WHEEL_Z, mouthZ: MOUTH_Z, fast: FAST, slow: SLOW };
    this.way = new Ropeway({
      len: 560, towers: 4, gripStation: GRIP, gripTower: TOWER, half: HALF,
      fast: FAST, slow: SLOW, carriers: 12, clear: 6, hang: 4.35, opensOut: false,
      mouthZ: MOUTH_Z, wheelZ: WHEEL_Z, foot: [-16, 6.7, -10.7, 4.7], level: [-16, 6, -10, 6.5], mirror: true,
      terminal: (top, how, mirrored) => gondolaStation({ ...station, top }, how, mirrored),
      tower: (how) => towerShape({ rope: TOWER + 0.3, half: HALF, wheels: 8, speed: FAST }, how), carrier: cabinShape,
      colors: [0xff3b6b, 0xffb000, 0x19c3ff, 0x8a4dff, 0x2fe07a, 0xff6a1a, 0xff4fd8, 0x00d6c0],
      rampTop: APRON, rampBottom: APRON,
      // The roof's two long edges; the hall itself is solid on its floor.
      copings: [[-6.7, 5.85, -10.7, 4.7], [6.7, 5.85, -10.7, 4.7]],
      solidsTop: [[0, -3, 13.4, 15.4]], solidsBottom: [[0, -3, 13.4, 15.4]],
      towerFoot: 0.8, lane: [60, 110], first: [350, 0], ropeLine: 9_200_000, lit: 1,
    }, ground, slope, corridor, light, demo);
    this.group = this.way.group;
  }

  frame(dt: number, riderS: number, riderL: number, origin: THREE.Vector3, view?: LiftView): void {
    this.way.frame(dt, riderS, riderL, origin, view);
  }
}
