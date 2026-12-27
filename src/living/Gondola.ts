import * as THREE from 'three';
import type { Ground } from '../terrain/Ground';
import { cabinShape } from '../lifts/Carriers';
import { gondolaStation } from '../lifts/Stations';
import { towerShape } from '../lifts/Towers';
import { Ropeway, type LiftView, type RampEdge, type StationSolid } from './Ropeway';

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

/** The arched roof over its eaves with the snow on it, x from the ridge and z from the roof's middle (Stations: arch, roofSnow). */
const roof = (x: number, z: number): number => {
  const k = Math.min(1, Math.max(0, Math.min(6.1 - Math.abs(x), 7.4 - Math.abs(z)) / 1.2));
  return 1.35 * Math.max(0, Math.cos((x / 6.7) * (Math.PI / 2))) ** 0.75 + 0.4 * k * k * (3 - 2 * k);
};
/** The hall as it is drawn: in through the doorway or the open end, and nowhere else. */
const HALL: readonly StationSolid[] = [
  { x: 0, z: -3, w: 13.4, d: 15.4, y0: 0, y1: 5.85, shape: roof, thick: 0.5, stand: true },
  { x: 0, z: -10.45, w: 12.2, d: 0.3, y0: 0, y1: 5.9 },
  { x: 6, z: -3.22, w: 0.3, d: 14.45, y0: 0, y1: 5.9 },
  { x: -6, z: -6.72, w: 0.3, d: 7.45, y0: 0, y1: 5.9 },
  { x: -6, z: 2, w: 0.3, d: 4, y0: 0, y1: 5.9 },
  // Over the doorway, and the sign over the open end.
  { x: -6, z: -1.5, w: 0.3, d: 3, y0: 2.6, y1: 5.9 },
  { x: 0, z: 4.78, w: 6.4, d: 0.16, y0: 5.8, y1: 6.8 },
  // The wheel's column, the control desk, the fence between the lanes, the operator's hut, the boards by the door.
  { x: 0, z: WHEEL_Z, w: 0.9, d: 0.9, y0: 0, y1: 4.05 },
  { x: 0, z: -3.7, w: 0.9, d: 0.45, y0: 0, y1: 1 },
  { x: 0, z: 0.1, w: 0.1, d: 6.6, y0: 0, y1: 1 },
  { x: 4.75, z: 2.1, w: 1.9, d: 2.4, y0: 0, y1: 2.45 },
  { x: -7.05, z: -6.65, w: 0.5, d: 5.5, y0: 0, y1: 1.5 },
];

export class Gondola {
  readonly way: Ropeway;
  readonly group: THREE.Group;

  constructor(ground: Ground, slope: { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array }, corridor: (s: number) => number, light: boolean, demo = false) {
    const station = { grip: GRIP, half: HALF, wheelZ: WHEEL_Z, mouthZ: MOUTH_Z, fast: FAST, slow: SLOW };
    this.way = new Ropeway({
      len: 560, towers: 6, gripStation: GRIP, gripTower: TOWER, longest: 136, half: HALF,
      fast: FAST, slow: SLOW, carriers: 12, clear: 8.75, hang: 4.35, opensOut: false,
      mouthZ: MOUTH_Z, wheelZ: WHEEL_Z, foot: [-16, 6.7, -10.7, 4.7], level: [-16, 6, -10, 9], mirror: true,
      terminal: (top, how, mirrored) => gondolaStation({ ...station, top }, how, mirrored),
      tower: (how) => towerShape({ rope: TOWER + 0.3, half: HALF, wheels: 8, speed: FAST }, how), carrier: cabinShape,
      colors: [0xff3b6b, 0xffb000, 0x19c3ff, 0x8a4dff, 0x2fe07a, 0xff6a1a, 0xff4fd8, 0x00d6c0],
      rampTop: APRON, rampBottom: APRON,
      // The roof's two long edges.
      copings: [[-6.7, 5.85, -10.7, 4.7], [6.7, 5.85, -10.7, 4.7]],
      solidsTop: HALL, solidsBottom: HALL,
      lane: [60, 110], first: [350, 0], ropeLine: 9_200_000, lit: 1,
    }, ground, slope, corridor, light, demo);
    this.group = this.way.group;
  }

  frame(dt: number, riderS: number, riderL: number, origin: THREE.Vector3, view?: LiftView): void {
    this.way.frame(dt, riderS, riderL, origin, view);
  }
}
