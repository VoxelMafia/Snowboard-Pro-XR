import * as THREE from 'three';
import type { Ground } from '../terrain/Ground';
import { chairShape } from '../lifts/Carriers';
import { chairBottom, chairTop, type StationSpec } from '../lifts/Stations';
import { towerShape } from '../lifts/Towers';
import { Ropeway, type LiftView, type StationSolid } from './Ropeway';

/**
 * A working detachable chairlift up the fall line beside the rider's line, built and run like a real one
 * (knowledge-ropeways.md):
 * - At the bottom terminal riders queue in lanes from the side, pass a gate and stand on a loading
 *   carpet. A chair comes slowly from behind round the bull wheel and scoops them up, boards still on.
 * - On the way out it is brought up to speed; bar and bubble come down; it runs fast over the towers.
 * - At the top bar and bubble open, it slows, and riders stand up onto the unload deck and slide away
 *   down a short ramp.
 */

const GRIP = 3.3; // grip over the terminal floor: the seat is then ~0.45 m over it
const WHEEL_Z = -4.5, MOUTH_Z = 5.4, HALF = 2.6, FAST = 5, SLOW = 0.9, TOWER = 9.9;

/** The housing's edges over the floor, half its width, and its rounded ends (Stations: housing). */
const EDGE = GRIP + 2.03, SIDE = HALF + 0.85, NOSE = 1.7;
/** Its curved roof over the edges with the snow on it, x from the middle; `o` = how far out on a rounded end, 0..1. */
const dome = (x: number, o: number): number => {
  const pull = Math.sqrt(Math.max(0, 1 - o * o)), u = Math.min(1, Math.abs(x) / (SIDE * Math.max(0.2, pull)));
  return 0.62 * (1 - u * u) ** 0.6 * pull + 0.25 * Math.sqrt(1 - Math.min(1, u / 0.9) ** 4) * Math.sqrt(Math.max(0, pull * pull - 0.36) / 0.64);
};
const LOW = GRIP + 0.62;
/** What both terminals share: the housing over the wheel, the column that carries it, the drive house behind. */
const HOUSING: readonly StationSolid[] = [
  { x: 0, z: -1.5, w: 2 * SIDE, d: 13, y0: LOW, y1: EDGE, shape: (x) => dome(x, 0), stand: true },
  { x: 0, z: 5.7, w: 5.2, d: 1.4, y0: LOW, y1: EDGE, shape: (x, z) => dome(x, (z + 0.7) / NOSE), stand: true },
  { x: 0, z: -8.7, w: 5.2, d: 1.4, y0: LOW, y1: EDGE, shape: (x, z) => dome(x, (0.7 - z) / NOSE), stand: true },
  { x: 0, z: WHEEL_Z, w: 1.1, d: 1.1, y0: 0, y1: LOW },
  { x: 0, z: WHEEL_Z - 5.25, w: 3.2, d: 2, y0: 0, y1: 2.4 },
  { x: 0, z: WHEEL_Z - 5.25, w: 3.5, d: 2.3, y0: 2.35, y1: 2.7, stand: true },
];
/** The operator's hut with its snowed-in roof. */
const hut = (x: number, z: number): StationSolid[] => [
  { x, z, w: 2.6, d: 2.4, y0: 0, y1: 2.45 },
  { x, z, w: 3.2, d: 3, y0: 2.45, y1: 2.77, stand: true },
];

export class ChairLift {
  readonly way: Ropeway;
  readonly group: THREE.Group;

  constructor(ground: Ground, slope: { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array }, corridor: (s: number) => number, light: boolean, demo = false) {
    const station: StationSpec = { top: true, grip: GRIP, half: HALF, wheelZ: WHEEL_Z, mouthZ: MOUTH_Z, fast: FAST, slow: SLOW };
    this.way = new Ropeway({
      len: 620, towers: 8, gripStation: GRIP, gripTower: TOWER, longest: 112, half: HALF,
      fast: FAST, slow: SLOW, carriers: 48, clear: 7.75, hang: 3.35, opensOut: true,
      mouthZ: MOUTH_Z, wheelZ: WHEEL_Z, foot: [-9.4, 9.1, -12, 8], footTop: [-9.2, 9, -12, 6], level: [-9, 9, -10, 8.5], mirror: false,
      terminal: (top, how) => (top ? chairTop : chairBottom)({ ...station, top }, how),
      tower: (how) => towerShape({ rope: TOWER + 0.3, half: HALF, wheels: 6, speed: FAST }, how), carrier: chairShape,
      colors: [0xffb000, 0x19c3ff, 0xff3b6b, 0x2fe07a, 0x8a4dff, 0xff6a1a],
      rampTop: [[-9.2, 0.5, -1, 0, 9], [-6.7, 6, 0, 1, 4.2]], rampBottom: [[9.1, -1.2, 1, 0, 5], [6.8, 8, 0, 1, 4], [6.4, -12, 0, -1, 4.6]],
      copings: [[-(HALF + 0.85), GRIP + 2.03, -8, 5], [HALF + 0.85, GRIP + 2.03, -8, 5]],
      // And the fence, the queue's lanes, the boards in their rack, the big maps. (The gate's arms give way.)
      solidsTop: [...HOUSING, ...hut(5.5, 1.5), { x: -4.15, z: -4.25, w: 0.08, d: 5.5, y0: 0, y1: 1 }, { x: 7.6, z: -5.5, w: 0.12, d: 2.7, y0: 0.5, y1: 2.5 }],
      solidsBottom: [...HOUSING, ...hut(-6.5, -2), { x: 6.6, z: -2.9, w: 4.2, d: 0.08, y0: 0, y1: 1 }, { x: 5.95, z: -1.2, w: 2.9, d: 0.08, y0: 0, y1: 1 }, { x: 6.6, z: 0.5, w: 4.2, d: 0.08, y0: 0, y1: 1 },
        { x: -9.45, z: 3, w: 0.5, d: 5.2, y0: 0, y1: 1.5 }, { x: -8.6, z: -8.2, w: 0.12, d: 2.9, y0: 0.5, y1: 2.6 }],
      lane: [130, 210], first: [300, 200], ropeLine: 9_100_000, lit: 0.6,
    }, ground, slope, corridor, light, demo, 77);
    this.group = this.way.group;
  }

  frame(dt: number, riderS: number, riderL: number, origin: THREE.Vector3, view?: LiftView): void {
    this.way.frame(dt, riderS, riderL, origin, view);
  }
}
