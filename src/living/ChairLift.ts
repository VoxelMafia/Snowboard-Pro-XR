import * as THREE from 'three';
import type { Ground } from '../terrain/Ground';
import { chairShape } from '../lifts/Carriers';
import { chairBottom, chairTop, type StationSpec } from '../lifts/Stations';
import { towerShape } from '../lifts/Towers';
import { Ropeway, type LiftView } from './Ropeway';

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

export class ChairLift {
  readonly way: Ropeway;
  readonly group: THREE.Group;

  constructor(ground: Ground, slope: { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array }, corridor: (s: number) => number, light: boolean, demo = false) {
    const station: StationSpec = { top: true, grip: GRIP, half: HALF, wheelZ: WHEEL_Z, mouthZ: MOUTH_Z, fast: FAST, slow: SLOW };
    this.way = new Ropeway({
      len: 620, towers: 7, gripStation: GRIP, gripTower: TOWER, half: HALF,
      fast: FAST, slow: SLOW, carriers: 48, clear: 6.5, hang: 3.35, opensOut: true,
      mouthZ: MOUTH_Z, wheelZ: WHEEL_Z, foot: [-9, 9, -10, 6], level: [-9, 9, -10, 8.5], mirror: false,
      terminal: (top, how) => (top ? chairTop : chairBottom)({ ...station, top }, how),
      tower: (how) => towerShape({ rope: TOWER + 0.3, half: HALF, wheels: 6, speed: FAST }, how), carrier: chairShape,
      colors: [0xffb000, 0x19c3ff, 0xff3b6b, 0x2fe07a, 0x8a4dff, 0xff6a1a],
      rampTop: [[-9, 0.5, -1, 0, 9], [-6.7, 6, 0, 1, 4.2]], rampBottom: [[9, -1.2, 1, 0, 5], [6.8, 6, 0, 1, 4], [6.4, -10, 0, -1, 4.6]],
      copings: [[-(HALF + 0.85), GRIP + 2.03, -8, 5], [HALF + 0.85, GRIP + 2.03, -8, 5]],
      // Wheel column, drive house and the operator hut on each deck.
      solidsTop: [[0, WHEEL_Z, 1.4, 1.4], [0, WHEEL_Z - 5.25, 3.4, 2.2], [5.5, 1.5, 2.8, 2.6]],
      solidsBottom: [[0, WHEEL_Z, 1.4, 1.4], [0, WHEEL_Z - 5.25, 3.4, 2.2], [-6.5, -2, 2.8, 2.6]],
      towerFoot: 0.7, lane: [130, 210], first: [300, 200], ropeLine: 9_100_000, lit: 0.6,
    }, ground, slope, corridor, light, demo, 77);
    this.group = this.way.group;
  }

  frame(dt: number, riderS: number, riderL: number, origin: THREE.Vector3, view?: LiftView): void {
    this.way.frame(dt, riderS, riderL, origin, view);
  }
}
