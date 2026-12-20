import * as THREE from 'three';
import { liftTowerGeometry, merge, paint } from '../render/Models';
import type { Ground } from '../terrain/Ground';
import { Ropeway, type RopewaySpec } from './Ropeway';

/**
 * A working detachable chairlift up the fall line beside the rider's line (Darius: the ruin should
 * run, and look great). It works like a real one (knowledge-dream-world.md):
 * - At the bottom terminal riders queue in a maze, pass a gate and stand on a loading carpet. A chair
 *   comes slowly from behind round the bull wheel and scoops them up, boards still on.
 * - On the line the chairs run fast over the towers.
 * - At the top they slow, and riders stand up onto the unload deck and slide away down a short ramp.
 * Both terminals have a big bull wheel under a coloured housing and an operator hut.
 * Scenery only: it sits well off the groomed corridor and nothing collides with it.
 */

const GRIP = 3.3; // grip over the terminal floor: the seat is then ~0.45 m over it
const WHEEL_Z = -4.5, MOUTH_Z = 4.5, HALF = 2.6;
const SNOW = 0xf4f7fb, SNOW_SHADE = 0xdde6f0, STEEL = 0x9aa3ad, STEEL_DARK = 0x3b4048, YELLOW = 0xe2b21c;
const RED = 0xd8402c, CONCRETE = 0x9c9c98, WOOD = 0x6b4a32, GLASS = 0x22344c, RUBBER = 0x1c1c1e;

function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, rz = 0, rx = 0): THREE.BufferGeometry {
  return paint(new THREE.BoxGeometry(w, h, d).rotateX(rx).rotateZ(rz).translate(x, y, z), hex);
}

/** Bull wheel and its housing, column and drive, shared by both terminals. */
function wheelHouse(parts: THREE.BufferGeometry[]): void {
  const zc = (WHEEL_Z + MOUTH_Z) / 2 - 1.5, d = MOUTH_Z - WHEEL_Z + 4;
  // Station frame: the rails the chairs crawl along on each side, under the housing.
  for (const x of [-HALF, HALF]) parts.push(box(0.16, 0.22, MOUTH_Z - WHEEL_Z + 1, x, GRIP + 0.25, (WHEEL_Z + MOUTH_Z) / 2, STEEL_DARK));
  parts.push(paint(new THREE.TorusGeometry(HALF, 0.14, 6, 28).rotateX(Math.PI / 2).translate(0, GRIP + 0.25, WHEEL_Z), STEEL_DARK));
  for (let k = 0; k < 6; k++) parts.push(box(HALF * 2, 0.08, 0.12, 0, GRIP + 0.25, WHEEL_Z, STEEL, 0, 0).rotateY((k / 6) * Math.PI).translate(0, 0, 0));
  // Housing: a long low hood in red with a white snow roof and a darker skirt.
  parts.push(box(HALF * 2 + 1.6, 1.3, d, 0, GRIP + 1.15, zc, RED));
  parts.push(box(HALF * 2 + 1.7, 0.18, d + 0.1, 0, GRIP + 0.5, zc, STEEL_DARK));
  parts.push(box(HALF * 2 + 1.7, 0.22, d + 0.2, 0, GRIP + 1.92, zc, SNOW));
  parts.push(box(HALF * 2 + 1.4, 0.9, 0.2, 0, GRIP + 1.1, zc - d / 2 - 0.05, RED));
  // Column and drive house behind the wheel.
  parts.push(box(1.4, GRIP + 0.5, 1.4, 0, (GRIP + 0.5) / 2, WHEEL_Z - 1, CONCRETE));
  parts.push(box(3.2, 2.4, 2.6, 0, 1.2, WHEEL_Z - 4.2, CONCRETE));
  parts.push(box(3.4, 0.2, 2.8, 0, 2.5, WHEEL_Z - 4.2, SNOW));
}

/** Operator hut with windows on three sides, at local (x, z). */
function hut(parts: THREE.BufferGeometry[], x: number, z: number): void {
  parts.push(box(2.6, 2.5, 2.4, x, 1.25, z, WOOD));
  parts.push(box(2.66, 0.9, 2.46, x, 1.7, z, GLASS));
  parts.push(box(1.0, 1.9, 0.06, x, 0.95, z + 1.24, WOOD));
  parts.push(box(3.1, 0.25, 2.9, x, 2.62, z, SNOW));
}

/** A low fence of posts and two rails from (x0, z0) to (x1, z1). */
function fence(parts: THREE.BufferGeometry[], x0: number, z0: number, x1: number, z1: number, hex = YELLOW): void {
  const dx = x1 - x0, dz = z1 - z0, d = Math.hypot(dx, dz), ry = Math.atan2(dx, dz);
  for (const y of [0.55, 0.95]) parts.push(paint(new THREE.BoxGeometry(0.05, 0.05, d).rotateY(ry).translate((x0 + x1) / 2, y, (z0 + z1) / 2), hex));
  const n = Math.max(1, Math.round(d / 1.5));
  for (let k = 0; k <= n; k++) parts.push(box(0.07, 1.0, 0.07, x0 + (dx * k) / n, 0.5, z0 + (dz * k) / n, STEEL_DARK));
}

/** Bottom terminal, +z uphill toward the line. Loading on +x, where the chairs leave. */
function bottomTerminal(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(box(22, 0.5, 20, 0, -0.25, -2, SNOW)); // levelled snow deck
  wheelHouse(parts);
  // Loading: maze from behind, gate, carpet carrying riders up to the load line under the chairs.
  const lx = HALF;
  fence(parts, lx - 1.1, -9, lx - 1.1, -1.6);
  fence(parts, lx + 1.1, -9, lx + 1.1, -1.6);
  fence(parts, lx + 3.2, -9, lx + 3.2, -1.6);
  fence(parts, lx + 1.1, -9, lx + 3.2, -9);
  for (const x of [lx - 0.7, lx + 0.7]) parts.push(box(0.12, 1.1, 0.12, x, 0.55, -1.4, STEEL_DARK)); // gate posts
  parts.push(box(1.3, 0.06, 0.06, lx, 0.9, -1.4, YELLOW, 0.25)); // gate arm, half open
  parts.push(box(1.3, 0.1, 4.6, lx, 0.04, 1.0, RUBBER)); // loading carpet
  for (const x of [lx - 0.72, lx + 0.72]) parts.push(box(0.12, 0.16, 4.7, x, 0.08, 1.0, YELLOW));
  parts.push(box(1.6, 0.03, 0.18, lx, 0.1, 3.45, YELLOW)); // load line
  parts.push(box(1.6, 0.03, 0.18, lx, 0.1, -1.1, 0x2fbf5a)); // wait line
  // Load board sign: a tall post with a board facing the queue.
  parts.push(box(0.1, 3.0, 0.1, lx + 1.9, 1.5, 3.2, STEEL_DARK));
  parts.push(box(1.2, 0.7, 0.06, lx + 1.9, 2.8, 3.15, YELLOW));
  hut(parts, -6.5, -2);
  // Ski and board racks by the hut, for riders who take a break.
  for (let k = 0; k < 6; k++) parts.push(box(0.12, 1.5, 0.3, -9 + k * 0.45, 0.75, 1.5, [0xff3b6b, 0x19c3ff, 0xffb000, 0x8a4dff, 0x2fe07a, 0xff6a1a][k]!, 0.12));
  parts.push(box(3, 0.08, 0.08, -7.9, 1.2, 1.4, STEEL_DARK));
  return merge(parts);
}

/** Top terminal, +z downhill toward the line. Unloading on -x, where the chairs arrive; a ramp off it. */
function topTerminal(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(box(16, 0.5, 20, 1, -0.25, -2, SNOW)); // levelled snow deck
  wheelHouse(parts);
  // Unload deck under the arriving chairs, then a ramp falling away outward (-x) for riders to slide off.
  parts.push(box(3.4, 0.03, 0.18, -HALF, 0.02, 2.2, YELLOW)); // stand-up line
  const rampLen = 10, drop = 2.2, ang = Math.atan2(drop, rampLen);
  parts.push(box(Math.hypot(rampLen, drop), 0.6, 9, -7 - rampLen / 2 + 0.2, -drop / 2 - 0.3, 0.5, SNOW_SHADE, ang));
  parts.push(box(Math.hypot(rampLen, drop), 0.05, 9.05, -7 - rampLen / 2 + 0.2, -drop / 2 + 0.01, 0.5, SNOW, ang));
  // Safety fences: along the chair path past the unload zone, and along the ramp's downhill edge.
  fence(parts, -HALF - 1.4, -1.5, -HALF - 1.4, -7);
  fence(parts, -7, 5, -7 - rampLen, 5, 0xff6a1a);
  hut(parts, 5.5, 1.5);
  return merge(parts);
}

/** A four-seat chair: grip at y = 0, hanger, bar, seat with coloured back (white parts take the chair's colour). */
function chairGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(box(0.2, 0.2, 0.34, 0, -0.06, 0, 0x55585e));
  parts.push(box(0.07, 2.4, 0.07, 0, -1.3, 0, 0x7d8288));
  parts.push(box(2.3, 0.07, 0.07, 0, -2.5, -0.05, 0x7d8288));
  for (const x of [-1.12, 1.12]) parts.push(box(0.06, 0.8, 0.06, x, -2.85, 0, 0x7d8288));
  parts.push(box(2.3, 0.12, 0.55, 0, -3.27, 0.25, 0x2b2b30)); // seat
  parts.push(box(2.3, 0.7, 0.1, 0, -2.85, -0.05, 0xffffff, 0, -0.15)); // back, painted by the chair colour
  for (const x of [-0.58, 0, 0.58]) parts.push(box(0.05, 0.72, 0.11, x, -2.85, -0.06, 0x2b2b30, 0, -0.15));
  parts.push(box(2.2, 0.05, 0.05, 0, -2.25, 0.62, 0x7d8288)); // safety bar, raised
  parts.push(box(2.0, 0.05, 0.32, 0, -3.75, 0.72, 0x7d8288)); // footrest
  return merge(parts);
}

/** Two riders sitting in a chair (grip at y = 0), boards hanging; white parts take the jacket colour. */
function seatedGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const x of [-0.6, 0.55]) {
    parts.push(box(0.42, 0.55, 0.3, x, -2.9, 0.12, 0xffffff, 0, 0.12)); // jacket
    parts.push(box(0.38, 0.16, 0.5, x, -3.15, 0.45, 0x2a2d36)); // thighs
    parts.push(box(0.34, 0.5, 0.14, x, -3.45, 0.68, 0x2a2d36)); // shins
    parts.push(box(0.26, 0.28, 0.26, x, -2.45, 0.12, 0x22252c)); // helmet
    parts.push(box(0.3, 0.03, 1.5, x + 0.05, -3.75, 0.78, 0x1b1b1f, 0, 0.5)); // board hanging off one foot
  }
  return merge(parts);
}

export class ChairLift {
  readonly way: Ropeway;
  readonly group: THREE.Group;

  constructor(ground: Ground, slope: { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array }, corridor: (s: number) => number, light: boolean, demo = false) {
    const spec: RopewaySpec = {
      len: 620, towers: 7, gripStation: GRIP, gripTower: 9.9, half: HALF,
      fast: 5, slow: 0.9, carriers: 48, clear: 6.5,
      mouthZ: MOUTH_Z, wheelZ: WHEEL_Z, foot: [-9, 9, -10, 6],
      top: topTerminal(), bottom: bottomTerminal(), mirror: false,
      base: [22, 20, 0, -2],
      tower: liftTowerGeometry(), carrier: chairGeometry(), occupants: seatedGeometry(),
      colors: [0xffb000, 0x19c3ff, 0xff3b6b, 0x2fe07a, 0x8a4dff, 0xff6a1a],
      trackTop: [16, 0.5], trackBottom: [-8, -6],
      copings: [[-(HALF + 0.85), GRIP + 2.03, -8, 5], [HALF + 0.85, GRIP + 2.03, -8, 5]],
      lane: [130, 210],
    };
    this.way = new Ropeway(spec, ground, slope, corridor, light, demo, 77);
    this.group = this.way.group;
  }

  frame(dt: number, riderS: number, riderL: number, origin: THREE.Vector3): void {
    this.way.frame(dt, riderS, riderL, origin);
  }
}
