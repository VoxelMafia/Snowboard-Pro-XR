import * as THREE from 'three';
import { pick, type Detail } from '../render/Shapes';
import { boardShape, type Shape } from './Carriers';
import { LiftBag, Move, Skin } from './LiftKit';

/**
 * The four terminals. Local frame: floor at y = 0, +z out toward the line, carriers come in at -x, go
 * round the wheel at the back and leave at +x. What a rider can touch keeps to the places the ropeway's
 * solid walls and copings are laid on (Gondola.ts, ChairLift.ts): change both together.
 */

const CONCRETE = 0x9d9a92, FLOOR = 0x7e8287, STEEL = 0x9aa3ad, DARK = 0x2b3036, WOOD = 0xb98753, WOOD2 = 0xa27243, YELLOW = 0xe8b820, RUBBER = 0x191a1c, GLASS = 0x14202a, PANE = 0x31424e, SNOW = 0xf4f7fc, RED = 0xc9281c, WARM = 0xffe6bc, WHITE = 0xeef1f4;
const BOARDS = [0xff3b6b, 0x19c3ff, 0xffb000, 0x2fe07a, 0x8a4dff, 0xff6a1a, 0xf4f6f8, 0x2447d8];

export interface StationSpec { top: boolean; grip: number; half: number; wheelZ: number; mouthZ: number; fast: number; slow: number }

const span = (a: number, b: number, n: number): number[] => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
const below = (p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => out.set(p.x, p.y - 5, p.z);

/** The foundation under a floor from x0 to x1 and z0 to z1, down to the lowest snow (Move.Deep), with buttresses. */
function foundation(b: LiftBag, x0: number, x1: number, z0: number, z1: number): void {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
  b.is(Skin.Dull).moving(Move.Deep, 0, -0.62, 0, 0, () => {
    // (unlit from below, so it darkens toward the snow it stands in)
    const shade = (p: THREE.Vector3): number => (p.y < -0.5 ? 0.72 : 1);
    b.add(new THREE.BoxGeometry(w, 1, d).translate(cx, -0.5, cz), CONCRETE, shade);
    if (b.how === 'far') return;
    const nx = Math.round(w / 3), nz = Math.round(d / 3);
    for (let k = 0; k <= nx; k++) b.add(new THREE.BoxGeometry(0.45, 1, d + 0.36).translate(x0 + 0.22 + ((w - 0.44) * k) / nx, -0.5, cz), 0x8c8a83, shade);
    for (let k = 0; k <= nz; k++) b.add(new THREE.BoxGeometry(w + 0.36, 1, 0.45).translate(cx, -0.5, z0 + 0.22 + ((d - 0.44) * k) / nz), 0x8c8a83, shade);
  });
}

/** Packed snow with a rolled edge, its top at the floor's height, over x0..x1, z0..z1. */
function snowDeck(b: LiftBag, x0: number, x1: number, z0: number, z1: number, thick = 0.55): void {
  const nx = pick(b.how, 18, 8, 3), nz = pick(b.how, 16, 7, 3), r = 0.5;
  const curve = (n: number, a: number, c: number): number[] => (b.how === 'far' ? span(a, c, 1) : [a, a + r * 0.3, a + r, ...span(a + r, c - r, n - 4).slice(1, -1), c - r, c - r * 0.3, c]);
  const at = (u: number, v: number, o: THREE.Vector3): THREE.Vector3 => {
    const e = Math.min(u - x0, x1 - u, v - z0, z1 - v), roll = e < r ? 1 - Math.sqrt(Math.max(0, 1 - (1 - Math.max(0, e) / r) ** 2)) : 0;
    return o.set(u, -0.015 - roll * thick - 0.012 * (1 + Math.sin(u * 1.7 + v * 0.8) * Math.cos(v * 1.3)), v);
  };
  b.is(Skin.Snow).sheet(curve(nx, x0, x1), curve(nz, z0, z1), at, below, () => SNOW);
  for (const [w, d, x, z] of [[x1 - x0, 0.04, (x0 + x1) / 2, z0], [x1 - x0, 0.04, (x0 + x1) / 2, z1], [0.04, z1 - z0, x0, (z0 + z1) / 2], [0.04, z1 - z0, x1, (z0 + z1) / 2]] as const) b.box(w, 0.5, d, x, -thick - 0.25, z, 0xdfe7f1);
}

/** A snow blanket on a curved roof: `lift` gives the roof's height at x, for x0..x1, z0..z1. */
function roofSnow(b: LiftBag, x0: number, x1: number, z0: number, z1: number, height: (x: number, z: number) => number, thick: number): void {
  const us = span(x0, x1, pick(b.how, 16, 8, 4)), vs = span(z0, z1, pick(b.how, 14, 5, 2));
  b.is(Skin.Snow).sheet(us, vs, (u, v, o) => {
    const e = Math.min(u - x0, x1 - u, v - z0, z1 - v) / 0.6, k = Math.sqrt(Math.min(1, Math.max(0, e)));
    return o.set(u, height(u, v) + 0.02 + thick * k * (0.86 + 0.14 * Math.sin(u * 0.9 + 1) * Math.cos(v * 0.7)), v);
  }, below, () => SNOW);
}

function icicles(b: LiftBag, x: number, y: number, z0: number, z1: number): void {
  if (b.how !== 'fine') return;
  b.is(Skin.Gloss);
  for (let z = z0, k = 0; z < z1; z += 0.17 + 0.14 * (1 + Math.sin(k * 5.1)), k++) { const h = 0.1 + 0.42 * Math.abs(Math.sin(k * 2.3) * Math.sin(k * 0.7)); b.add(new THREE.ConeGeometry(0.022 + h * 0.03, h, 5, 1, true).rotateX(Math.PI).translate(x, y - h / 2, z), 0xcfe4f2); }
}

/** The wheel the rope goes round, its shaft and drive, the rail the carriers crawl on and the tyres that push them. */
function machinery(b: LiftBag, s: StationSpec, floorColumn: number): void {
  const { grip: g, half, wheelZ, mouthZ } = s, y = g + 0.1, fine = b.how === 'fine', far = b.how === 'far';
  // (a mirrored station's carriers still come in at -x: what turns, turns as in the other)
  const turn = b.mirrored ? -1 : 1;
  b.is(Skin.Satin).moving(Move.SpinY, 0, y, wheelZ, (-turn * s.fast) / half, () => {
    if (far) { b.add(new THREE.CylinderGeometry(half, half, 0.12, 10).translate(0, y, wheelZ), 0x59626b); return; }
    b.add(new THREE.TorusGeometry(half - 0.06, 0.11, pick(b.how, 8, 5, 4), pick(b.how, 44, 22, 10)).rotateX(Math.PI / 2).translate(0, y, wheelZ), 0xd8a21c);
    b.is(Skin.Dull).add(new THREE.CylinderGeometry(half + 0.03, half + 0.03, 0.08, pick(b.how, 44, 22, 10), 1, true).translate(0, y, wheelZ), RUBBER);
    b.is(Skin.Satin);
    const spokes = pick(b.how, 10, 6, 0);
    for (let k = 0; k < spokes; k++) b.add(new THREE.BoxGeometry(half - 0.35, 0.14, 0.09).translate((half - 0.35) / 2 + 0.28, 0, 0).rotateY((k / spokes) * Math.PI * 2).translate(0, y, wheelZ), 0xd8a21c);
    b.tube(0.34, 0.34, 0.3, 0, y - 0.15, wheelZ, 0x59626b, 18);
    if (fine) for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; b.tube(0.035, 0.035, 0.34, Math.cos(a) * 0.24, y - 0.17, wheelZ + Math.sin(a) * 0.24, DARK, 6); }
  });
  if (far) return;
  // Shaft, gearbox and motor.
  b.is(Skin.Dull).box(floorColumn, y - 0.45, floorColumn, 0, (y - 0.45) / 2, wheelZ, CONCRETE);
  b.is(Skin.Satin).tube(0.16, 0.16, 0.95, 0, y - 0.5, wheelZ, STEEL, 14);
  b.tube(0.42, 0.36, 0.34, 0, y + 0.3, wheelZ, 0x2f6b46, 18);
  b.add(new THREE.CylinderGeometry(0.24, 0.24, 0.8, b.sides(16)).rotateX(Math.PI / 2).translate(0, y + 0.52, wheelZ + 0.72), 0x2f6b46);
  if (fine) for (let k = 0; k < 9; k++) b.add(new THREE.CylinderGeometry(0.265, 0.265, 0.018, 16).rotateX(Math.PI / 2).translate(0, y + 0.52, wheelZ + 0.45 + k * 0.07), 0x275a3b);
  // The rail in two straights and a half round, hung from the frame over it.
  const seg = pick(b.how, 14, 8, 4), pts: [number, number, number][] = [[-half, y + 0.2, mouthZ], [-half, y + 0.2, wheelZ]];
  for (let k = 1; k < seg; k++) { const a = (k / seg) * Math.PI; pts.push([-half * Math.cos(a), y + 0.2, wheelZ - half * Math.sin(a)]); }
  pts.push([half, y + 0.2, wheelZ], [half, y + 0.2, mouthZ]);
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k]!, c = pts[k + 1]!, dx = c[0] - a[0], dz = c[2] - a[2];
    b.add(new THREE.BoxGeometry(0.13, 0.1, Math.hypot(dx, dz) + 0.05).rotateY(Math.atan2(dx, dz)).translate((a[0] + c[0]) / 2, y + 0.24, (a[2] + c[2]) / 2), DARK);
  }
  // The tyres: fast at the mouth, slowing the carrier to a walk, and up to speed again on the way out.
  const step = fine ? 0.44 : 1.1, r = fine ? 0.2 : 0.26;
  for (const side of [-1, 1]) for (let z = mouthZ - 0.2; z > wheelZ; z -= step) {
    const v = Math.sqrt(s.slow ** 2 + (s.fast ** 2 - s.slow ** 2) * THREE.MathUtils.clamp((z - (mouthZ - 3)) / 8, 0, 1));
    const x = side * half;
    b.moving(Move.SpinX, 0, y + 0.52, z, (-turn * side * v) / r, () => {
      b.is(Skin.Dull).add(new THREE.CylinderGeometry(r, r, 0.1, pick(b.how, 14, 7, 4)).rotateZ(Math.PI / 2).translate(x, y + 0.52, z), RUBBER);
      if (fine) b.is(Skin.Satin).wheel(r * 0.55, 0.115, x, y + 0.52, z, STEEL, 10).box(0.125, 0.05, r, x, y + 0.52, z, DARK);
    });
  }
  b.is(Skin.Satin);
  for (const side of [-1, 1]) b.box(0.1, 0.08, mouthZ - wheelZ, side * (half - 0.17), y + 0.52, (mouthZ + wheelZ) / 2, YELLOW);
}

/** An operator's cabin at (x, z), w by d, 2.6 m high, its door toward +z: `out` stands in the open and wears snow. */
function hut(b: LiftBag, g: LiftBag, x: number, z: number, w: number, d: number, out: boolean): void {
  const h = 2.45, far = b.how === 'far';
  b.is(Skin.Dull).box(w, 0.95, d, x, 0.475, z, WOOD);
  if (far) { b.is(Skin.Gloss).box(w - 0.04, 1.2, d - 0.04, x, 1.5, z, PANE); b.is(Skin.Snow).box(w + 0.5, 0.3, d + 0.5, x, h + 0.15, z, SNOW); return; }
  if (b.how === 'fine') for (let k = 0; k < 6; k++) b.box(w + 0.03, 0.135, d + 0.03, x, 0.09 + k * 0.158, z, k % 2 ? WOOD : WOOD2);
  b.is(Skin.Satin);
  for (const [px, pz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) b.box(0.12, h - 0.9, 0.12, x + px * (w / 2 - 0.06), 0.9 + (h - 0.9) / 2, z + pz * (d / 2 - 0.06), DARK);
  b.box(w + 0.02, 0.18, d + 0.02, x, h - 0.09, z, DARK);
  g.is(Skin.Gloss).box(w - 0.06, h - 1.13, 0.02, x, 1.6, z + d / 2 - 0.05, GLASS).box(w - 0.06, h - 1.13, 0.02, x, 1.6, z - d / 2 + 0.05, GLASS).box(0.02, h - 1.13, d - 0.06, x + w / 2 - 0.05, 1.6, z, GLASS).box(0.02, h - 1.13, d - 0.06, x - w / 2 + 0.05, 1.6, z, GLASS);
  // Desk, two screens, the big red button, the lamp, and whoever is on shift.
  b.is(Skin.Dull).box(w - 0.3, 0.06, 0.55, x, 1.0, z + d / 2 - 0.42, 0x3a4148);
  for (const s of [-1, 1]) { b.is(Skin.Satin).box(0.52, 0.34, 0.05, x + s * 0.36, 1.26, z + d / 2 - 0.36, DARK); b.is(Skin.Lit).decal('screen', 0.46, 0.28, x + s * 0.36, 1.26, z + d / 2 - 0.39, Math.PI); }
  b.is(Skin.Lamp).tube(0.05, 0.045, 0.05, x, 1.03, z + d / 2 - 0.55, 0xff2a1c, 10);
  b.is(Skin.Lit).box(w * 0.5, 0.03, 0.25, x, h - 0.2, z, WARM);
  b.is(Skin.Satin).add(new THREE.CapsuleGeometry(0.19, 0.5, pick(b.how, 4, 1, 1), b.sides(12)).scale(1.15, 1, 0.8).translate(x - 0.1, 1.15, z - 0.12), 0xd8341e);
  b.is(Skin.Dull).add(b.ball(0.12, 12, 9).translate(x - 0.1, 1.7, z - 0.1), 0xc79a78);
  b.add(b.ball(0.13, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(x - 0.1, 1.73, z - 0.11), 0x23415f);
  if (!out) return;
  b.is(Skin.Satin).box(w + 0.5, 0.08, d + 0.5, x, h + 0.04, z, DARK);
  roofSnow(b, x - w / 2 - 0.3, x + w / 2 + 0.3, z - d / 2 - 0.3, z + d / 2 + 0.3, () => h + 0.07, 0.26);
  b.is(Skin.Satin).tube(0.07, 0.07, 0.8, x + w * 0.3, h, z - d * 0.25, STEEL, 10).tube(0.13, 0.02, 0.12, x + w * 0.3, h + 0.82, z - d * 0.25, DARK, 10);
  icicles(b, x - w / 2 - 0.24, h + 0.03, z - d / 2, z + d / 2);
}

/** Boards standing in a rack along z, leaning on it from -x. */
function rack(b: LiftBag, x: number, z0: number, z1: number, n: number): void {
  b.is(Skin.Satin).box(0.07, 0.07, z1 - z0, x, 1.05, (z0 + z1) / 2, STEEL).box(0.07, 0.07, z1 - z0, x, 0.35, (z0 + z1) / 2, STEEL);
  for (const z of [z0, z1]) b.box(0.08, 1.1, 0.08, x, 0.55, z, DARK).box(0.6, 0.05, 0.08, x, 0.025, z, DARK);
  if (b.how === 'far') return;
  for (let k = 0; k < n; k++) {
    const z = z0 + 0.3 + ((z1 - z0 - 0.6) * k) / (n - 1), m = new THREE.Matrix4().makeRotationZ(-0.16).multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2)).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).setPosition(x - 0.13, 0.8 + 0.03 * Math.sin(k * 3), z);
    if (k % 3 === 2) { b.is(Skin.Gloss); for (const s of [-0.06, 0.06]) b.box(0.03, 1.72, 0.09, x - 0.15, 0.87, z + s, BOARDS[k % BOARDS.length]!, new THREE.Euler(0, 0, -0.16)); }
    else boardShape(b, BOARDS[(k * 3) % BOARDS.length]!, m, 1.5 + 0.08 * (k % 3));
  }
}

function fence(b: LiftBag, x0: number, z0: number, x1: number, z1: number, hex = YELLOW): void {
  const dx = x1 - x0, dz = z1 - z0, d = Math.hypot(dx, dz), n = Math.max(1, Math.round(d / 1.6));
  b.is(Skin.Satin);
  if (b.how === 'far') { b.add(new THREE.BoxGeometry(0.05, 0.12, d).rotateY(Math.atan2(dx, dz)).translate((x0 + x1) / 2, 0.9, (z0 + z1) / 2), hex); return; }
  for (const y of [0.52, 0.98]) b.rod([[x0, y, z0], [x1, y, z1]], 0.028, hex, 1, 8);
  for (let k = 0; k <= n; k++) { const x = x0 + (dx * k) / n, z = z0 + (dz * k) / n; b.tube(0.032, 0.032, 1.02, x, 0, z, DARK, 8); if (b.how === 'fine') b.is(Skin.Snow).add(b.ball(0.055, 7, 4).scale(1, 0.6, 1).translate(x, 1.03, z), SNOW).is(Skin.Satin); }
}

/** A lamp on a wall or post: housing and the bright glass under it. */
function lamp(b: LiftBag, x: number, y: number, z: number): void {
  b.is(Skin.Satin).box(0.24, 0.09, 0.24, x, y + 0.06, z, DARK); b.is(Skin.Lamp).box(0.18, 0.05, 0.18, x, y, z, WARM);
}

/**
 * The gondola's station: a hall of timber and glass under an arched roof, a wide snow apron on the -x
 * side at the height of the cabin floors, boards in the rack by the door. Cabins come in at the open end,
 * doors opening, crawl round and go out again.
 */
export function gondolaStation(s: StationSpec, how: Detail, mirrored: boolean): Shape {
  const b = new LiftBag(how, mirrored), g = new LiftBag(how, mirrored), fine = how === 'fine', far = how === 'far';
  const x1 = 6, z0 = -10.45, z1 = 4, eave = 5.85, top = 1.35;
  foundation(b, -15.7, 6.3, -10.4, 3.9);
  snowDeck(b, -16, -6.1, -10.1, 4.1);
  // The hall's floor, the lane the cabins crawl in, the lines nobody waits beyond.
  b.is(Skin.Dull).box(12.4, 0.66, 14.6, 0, -0.33, -3.2, FLOOR);
  if (!far) {
    if (fine) { for (let k = 0; k < 9; k++) b.box(12.3, 0.006, 0.02, 0, 0.004, -9.2 + k * 1.6, 0x666a6f); for (let k = -4; k <= 4; k++) b.box(0.02, 0.006, 14, k * 1.35, 0.004, -3, 0x666a6f); }
    for (const side of [-1, 1]) { b.box(2.5, 0.012, 10.6, side * s.half, 0.008, -1.3, 0x55595e); b.is(Skin.Satin).box(0.16, 0.014, 10.6, side * (s.half + 1.38), 0.012, -1.3, YELLOW).is(Skin.Dull); }
    for (const side of [-1, 1]) b.is(Skin.Satin).box(0.06, 0.1, 10.6, side * (s.half - 1.2), 0.05, -1.3, DARK);
  }
  // Walls: timber below, glass above between steel posts; a doorway to the apron.
  const wall = (x: number, z: number, wide: number, along: 'x' | 'z', low = 1.0): void => {
    const w = along === 'x' ? wide : 0.22, d = along === 'x' ? 0.22 : wide;
    b.is(Skin.Dull).box(w, low, d, x, low / 2, z, WOOD);
    if (fine) for (let k = 0; k < Math.round(low / 0.2); k++) b.box(w + 0.03, 0.17, d + 0.03, x, 0.1 + k * 0.2, z, k % 2 ? WOOD : WOOD2);
    if (far) b.is(Skin.Gloss).box(w * 0.98, 5.2 - low, d * 0.98, x, low + (5.2 - low) / 2, z, PANE);
    else g.is(Skin.Gloss).box(along === 'x' ? wide : 0.03, 5.15 - low, along === 'x' ? 0.03 : wide, x, low + (5.15 - low) / 2, z, GLASS);
    if (far) return;
    const n = Math.max(1, Math.round(wide / 1.75));
    b.is(Skin.Satin);
    for (let k = 0; k <= n; k++) { const o = -wide / 2 + (wide * k) / n; b.box(0.12, 5.2 - low, 0.12, along === 'x' ? x + o : x, low + (5.2 - low) / 2, along === 'x' ? z : z + o, DARK); }
    for (const y of [low + 0.04, 3.1]) b.box(along === 'x' ? wide : 0.12, 0.09, along === 'x' ? 0.12 : wide, x, y, z, DARK);
  };
  wall(0, z0, 12, 'x'); wall(x1, -3.22, 14.45, 'z');
  wall(-x1, -6.72, 7.45, 'z'); wall(-x1, 2, 4, 'z');
  // Over the doorway: glass, the sign, a lamp.
  b.is(Skin.Satin).box(0.26, 0.24, 3.2, -x1, 2.72, -1.5, DARK);
  if (!far) {
    g.is(Skin.Gloss).box(0.03, 2.3, 3, -x1, 4.0, -1.5, GLASS);
    b.box(0.09, 0.62, 3.0, -x1 - 0.16, 3.2, -1.5, DARK); b.is(Skin.Lit).decal(s.top ? 'summit' : 'valley', 2.9, 0.56, -x1 - 0.21, 3.2, -1.5, -Math.PI / 2);
    for (const z of [-2.8, -0.2]) lamp(b, -x1 - 0.32, 2.62, z);
    b.is(Skin.Lit).decal('exit', 1.2, 0.32, -x1 + 0.16, 3.0, -1.5, Math.PI / 2);
    // The sliding door stands open, its two leaves before the walls beside it.
    for (const z of [-3.75, 0.75]) { b.is(Skin.Satin).box(0.05, 2.5, 0.07, -x1 + 0.2, 1.3, z - 0.7, DARK).box(0.05, 2.5, 0.07, -x1 + 0.2, 1.3, z + 0.7, DARK).box(0.05, 0.08, 1.45, -x1 + 0.2, 2.52, z, DARK).box(0.05, 0.14, 1.45, -x1 + 0.2, 0.1, z, DARK); g.is(Skin.Gloss).box(0.02, 2.4, 1.36, -x1 + 0.2, 1.3, z, GLASS); }
  }
  // The roof: an arch whose edges are the steel copings riders grind.
  const arch = (x: number): number => eave + top * Math.max(0, Math.cos((x / 6.7) * (Math.PI / 2))) ** 0.75;
  const us = span(-6.7, 6.7, pick(how, 24, 12, 6)), vs = span(-10.7, 4.7, pick(how, 6, 3, 1));
  b.is(Skin.Satin).sheet(us, vs, (u, v, o) => o.set(u, arch(u), v), below, () => 0x4b545d);
  b.is(Skin.Dull).sheet(us, vs, (u, v, o) => o.set(u, arch(u) - 0.24, v), (p, o) => o.set(p.x, p.y + 5, p.z), () => WOOD);
  for (const z of [-10.7, 4.7]) b.is(Skin.Satin).sheet(us, [0, 1], (u, v, o) => o.set(u, arch(u) - 0.3 * v, z + (z > 0 ? 0.02 : -0.02) * Math.sin(v)), (p, o) => o.set(p.x, p.y, 0), () => 0xc9281c);
  for (const side of [-1, 1]) { b.is(Skin.Satin).box(0.16, 0.2, 15.4, side * 6.66, eave - 0.1, -3, STEEL); if (!far) b.rod([[side * 6.72, eave - 0.03, -10.7], [side * 6.72, eave - 0.03, 4.7]], 0.05, STEEL, 1, 10); }
  roofSnow(b, -6.1, 6.1, -10.4, 4.4, arch, 0.42);
  for (const side of [-1, 1]) icicles(b, side * 6.7, eave - 0.18, -10.5, 4.5);
  if (!far) {
    // Curved timber beams, the light strips between them.
    for (let k = 0; k < 5; k++) {
      const z = -9.6 + k * 3.3, n = fine ? 12 : 6;
      b.is(Skin.Dull);
      for (let i = 0; i < n; i++) { const xa = -5.9 + (11.8 * i) / n, xb = -5.9 + (11.8 * (i + 1)) / n, ya = arch(xa) - 0.42, yb = arch(xb) - 0.42; b.add(new THREE.BoxGeometry(Math.hypot(xb - xa, yb - ya) + 0.03, 0.32, 0.18).rotateZ(Math.atan2(yb - ya, xb - xa)).translate((xa + xb) / 2, (ya + yb) / 2, z), WOOD2); }
      b.is(Skin.Satin); for (const side of [-1, 1]) b.box(0.24, 5.3, 0.24, side * 5.85, 2.65, z, DARK);
    }
    b.is(Skin.Lit); for (const x of [-3.9, 3.9]) for (let k = 0; k < 4; k++) b.box(0.16, 0.05, 2.2, x, arch(x) - 0.45, -7.9 + k * 3.3, WARM);
    // The sign over the open end, and what waits inside: benches, the board of lifts, the map.
    b.is(Skin.Satin).box(6.4, 1.0, 0.14, 0, eave + 0.45, 4.78, DARK); b.is(Skin.Lit).decal(s.top ? 'summit' : 'valley', 4.7, 0.9, 0, eave + 0.45, 4.86);
    b.is(Skin.Lit).decal('board', 2.2, 0.85, x1 - 0.16, 3.1, -5.0, -Math.PI / 2);
    b.is(Skin.Satin).box(0.1, 2.0, 2.8, -x1 - 0.18, 2.0, 2.0, DARK).decal('map', 2.6, 1.8, -x1 - 0.24, 2.0, 2.0, -Math.PI / 2);
    hut(b, g, 4.75, 2.1, 1.9, 2.4, false);
    for (const z of [-7.2, -4.6]) { b.is(Skin.Dull).box(0.45, 0.07, 1.9, 5.45, 0.47, z, WOOD); b.is(Skin.Satin); for (const o of [-0.75, 0.75]) b.box(0.38, 0.44, 0.06, 5.45, 0.22, z + o, DARK); }
    // Between the lanes: a rail to keep to, and the control desk.
    fence(b, 0, -3.2, 0, 3.4);
    b.is(Skin.Satin).box(0.9, 1.0, 0.45, 0, 0.5, -3.7, DARK); b.is(Skin.Lit).decal('screen', 0.7, 0.3, 0, 1.0, -3.46, 0, 0.7);
  } else b.is(Skin.Lit).decal(s.top ? 'summit' : 'valley', 4.7, 0.9, 0, eave + 0.45, 4.8);
  rack(b, -6.95, -9.4, -3.9, 11);
  machinery(b, s, 0.9);
  return { solid: b.build(), glass: far ? null : g.build() };
}

/** The long rounded housing over a chairlift's wheel: its edges are the steel copings riders grind (x = half + 0.85, y = grip + 2.03). */
function housing(b: LiftBag, g: LiftBag, s: StationSpec): void {
  const e = s.half + 0.85, edge = s.grip + 2.03, low = s.grip + 0.62, z0 = -8, z1 = 5, nose = 1.7, far = b.how === 'far';
  // Round the housing: u runs 0..1 across from edge to edge; the ends are drawn in to rounded noses.
  const pull = (z: number): number => { const o = z > z1 ? (z - z1) / nose : z < z0 ? (z0 - z) / nose : 0; return Math.sqrt(Math.max(0, 1 - o * o)); };
  const zs = [...(far ? [z0 - nose, z0 - 0.8] : [z0 - nose, z0 - nose * 0.94, z0 - nose * 0.75, z0 - nose * 0.4]), ...span(z0, z1, pick(b.how, 8, 4, 1)), ...(far ? [z1 + 0.8, z1 + nose] : [z1 + nose * 0.4, z1 + nose * 0.75, z1 + nose * 0.94, z1 + nose])];
  const roof = (u: number, z: number): number => edge + 0.62 * Math.max(0, 1 - u * u) ** 0.6 * pull(z);
  const us = span(-1, 1, pick(b.how, 16, 8, 4));
  const inner = (p: THREE.Vector3, o: THREE.Vector3): THREE.Vector3 => o.set(0, edge - 0.3, THREE.MathUtils.clamp(p.z, z0, z1));
  b.is(Skin.Gloss).sheet(us, zs, (u, z, o) => o.set(u * e * Math.max(0.001, pull(z)), roof(u, z), z), below, () => WHITE);
  // The sides, leaning in toward the bottom, a glass band along them.
  const hs = far ? [0, 0.35, 0.8, 1] : [0, 0.12, 0.3, 0.72, 0.86, 1];
  for (const side of [-1, 1]) {
    const face = (h: number, z: number, o: THREE.Vector3): THREE.Vector3 => o.set(side * (e - 0.28 * h * h) * Math.max(0.001, pull(z)), edge - (edge - low) * h, z);
    b.sheet(hs, zs, face, inner, (h) => { const band = h > 0.3 && h < 0.72; if (band && !far) return null; b.is(Skin.Gloss); return band ? PANE : h > 0.86 ? DARK : RED; });
    if (!far) g.is(Skin.Gloss).sheet([0.3, 0.72], zs, face, inner, () => GLASS);
    b.is(Skin.Satin).box(0.12, 0.12, z1 - z0, side * (e - 0.05), edge - 0.05, (z0 + z1) / 2, STEEL);
    icicles(b, side * (e - 0.02), edge - 0.1, z0, z1);
    if (!far) b.is(Skin.Gloss).decal('express', 3.4, 0.36, side * (e + 0.012), edge - 0.24, -1.5, side * Math.PI / 2);
  }
  // Snow lies on it, thinning out toward the edges all round.
  b.is(Skin.Snow).sheet(us.map((u) => u * 0.9), zs.map((z) => (z < z0 ? z0 + (z - z0) * 0.8 : z > z1 ? z1 + (z - z1) * 0.8 : z)), (u, z, o) => {
    const k = Math.sqrt(Math.max(0, 1 - (u / 0.9) ** 4)) * Math.sqrt(Math.max(0, pull(z) ** 2 - 0.36) / 0.64);
    return o.set(u * e * Math.max(0.001, pull(z)), roof(u, z) + 0.015 + 0.27 * k * (0.88 + 0.12 * Math.sin(u * 3 + z * 0.8)), z);
  }, below, () => SNOW);
  if (far) return;
  b.is(Skin.Satin);
  // The frame inside, held up by the column at the wheel and two legs near the mouth.
  for (const x of [-1.25, 1.25]) b.box(0.22, 0.26, z1 - z0, x, s.grip + 0.95, (z0 + z1) / 2, DARK);
  for (let k = 0; k < 6; k++) b.box(2 * e - 0.8, 0.14, 0.12, 0, s.grip + 1.15, z0 + 0.8 + k * 2.3, DARK);
  b.is(Skin.Lit); for (const x of [-0.55, 0.55]) for (let k = 0; k < 3; k++) b.box(0.14, 0.05, 2.2, x, s.grip + 0.84, -5 + k * 3.6, WARM);
}

/** A sign on a post, facing `yaw`. */
function post(b: LiftBag, what: 'wait' | 'load' | 'stand' | 'bar' | 'caution', w: number, h: number, x: number, z: number, yaw: number): void {
  if (b.how === 'far') return;
  const up = 2.1;
  b.is(Skin.Satin).tube(0.045, 0.045, up + h, x, 0, z, STEEL, 9);
  b.add(new THREE.BoxGeometry(w + 0.06, h + 0.06, 0.03).rotateY(yaw).translate(x + Math.sin(yaw) * 0.05, up + h / 2, z + Math.cos(yaw) * 0.05), DARK);
  b.decal(what, w, h, x + Math.sin(yaw) * 0.075, up + h / 2, z + Math.cos(yaw) * 0.075, yaw);
  b.is(Skin.Snow).add(new THREE.BoxGeometry(w, 0.06, 0.09).rotateY(yaw).translate(x + Math.sin(yaw) * 0.05, up + h + 0.05, z + Math.cos(yaw) * 0.05), SNOW);
}

/** What both chairlift terminals share: housing, wheel, the drive house behind it, on a snow deck out to z1 toward the line. */
function chairTerminal(s: StationSpec, how: Detail, x0: number, x1: number, z1: number): { b: LiftBag; g: LiftBag } {
  const b = new LiftBag(how), g = new LiftBag(how), dz = s.wheelZ - 5.25, dx = 0;
  foundation(b, x0 + 0.3, x1 - 0.3, -11.7, z1 - 0.3);
  snowDeck(b, x0, x1, -12, z1);
  housing(b, g, s);
  machinery(b, s, 1.0);
  b.is(Skin.Dull).box(1.3, 0.4, 1.3, 0, 0.2, s.wheelZ, CONCRETE);
  // The drive house: concrete, a steel door, a grille, snow on its roof.
  b.box(3.2, 2.4, 2.0, dx, 1.2, dz, CONCRETE);
  if (how !== 'far') {
    b.is(Skin.Satin).box(0.9, 1.95, 0.05, 0.75, 1.0, dz - 1.02, 0x4d5a66).box(0.05, 0.16, 0.05, 1.08, 1.0, dz - 1.07, STEEL);
    b.box(0.9, 0.9, 0.04, -0.75, 1.5, dz - 1.01, DARK); for (let k = 0; k < 7; k++) b.box(0.86, 0.05, 0.06, -0.75, 1.14 + k * 0.12, dz - 1.03, STEEL);
    b.decal('caution', 0.8, 0.34, -1.62, 1.6, dz, -Math.PI / 2); lamp(b, 0.75, 2.2, dz - 1.15);
  }
  roofSnow(b, dx - 1.75, dx + 1.75, dz - 1.15, dz + 1.15, () => 2.4, 0.32);
  return { b, g };
}

/** Bottom terminal: queue lanes, gates, the loading carpet and the line where the chair picks riders up, on +x where the chairs leave. */
export function chairBottom(s: StationSpec, how: Detail): Shape {
  const { b, g } = chairTerminal(s, how, -10, 9.2, 8), lx = s.half;
  // Riders come from the outer side: chairs swing round the wheel behind, where nobody may stand.
  const gate = lx + 1.75, z0 = -2.9, z1 = 0.5;
  for (const z of [z0, (z0 + z1) / 2, z1]) fence(b, gate + 0.1, z, z === (z0 + z1) / 2 ? 7.4 : 8.7, z);
  if (how !== 'far') {
    // The gate: short arms on a row of posts, a green lamp on each.
    for (let k = 0; k < 7; k++) {
      const z = z0 + 0.3 + k * 0.47;
      b.is(Skin.Satin).box(0.26, 1.05, 0.11, gate, 0.525, z, DARK); b.is(Skin.Lamp).box(0.07, 0.05, 0.07, gate, 1.08, z, 0x35ff6a);
      if (k < 6) b.is(Skin.Satin).add(new THREE.BoxGeometry(0.045, 0.045, 0.38).rotateY(-0.9).translate(gate - 0.14, 0.85, z + 0.14), YELLOW);
    }
    // The carpet: ribs that run up to the load line.
    b.is(Skin.Dull).box(2.2, 0.07, 4.2, lx, 0.012, -0.8, RUBBER);
    if (how === 'fine') for (let k = 0; k < 20; k++) b.box(2.16, 0.012, 0.05, lx, 0.052, -2.75 + k * 0.205, 0x2c2e31);
    b.is(Skin.Satin); for (const x of [-1.16, 1.16]) b.box(0.1, 0.05, 4.2, lx + x, 0.03, -0.8, YELLOW);
    b.decal('stripes', 2.2, 0.2, lx, 0.066, 1.4, 0, -Math.PI / 2); b.is(Skin.Satin).box(0.14, 0.02, 3.2, gate - 0.36, 0.02, -1.2, 0x2fbf5a);
  }
  post(b, 'wait', 1.1, 0.3, gate + 0.15, z1 + 0.35, Math.PI / 2); post(b, 'load', 1.1, 0.3, lx + 1.9, 1.75, Math.PI); post(b, 'bar', 0.9, 0.5, lx + 1.9, 6.6, Math.PI);
  hut(b, g, -6.5, -2, 2.6, 2.4, true);
  rack(b, -9.4, 0.4, 5.6, 10);
  if (how !== 'far') { b.is(Skin.Satin).box(0.1, 2.1, 2.9, -8.6, 1.55, -8.2, DARK).decal('map', 2.7, 1.9, -8.67, 1.6, -8.2, -Math.PI / 2).decal('map', 2.7, 1.9, -8.53, 1.6, -8.2, Math.PI / 2); for (const z of [-9.5, -6.9]) b.tube(0.06, 0.06, 2.7, -8.6, 0, z, STEEL, 9); roofSnow(b, -8.75, -8.45, -9.7, -6.7, () => 2.6, 0.1); }
  return { solid: b.build(), glass: how === 'far' ? null : g.build() };
}

/** Top terminal: riders stand up at the line under the arriving chairs (-x) and slide off to the ramp at the deck's edge (Ropeway). */
export function chairTop(s: StationSpec, how: Detail): Shape {
  const { b, g } = chairTerminal(s, how, -9.2, 9, 6) /* (the chairs swing down the hill past it) */;
  if (how !== 'far') b.is(Skin.Satin).decal('stripes', 2.6, 0.22, -s.half, 0.01, 2.2, 0, -Math.PI / 2);
  fence(b, -s.half - 1.55, -1.5, -s.half - 1.55, -7);
  post(b, 'stand', 1.1, 0.3, -s.half - 1.7, 1.9, 0);
  hut(b, g, 5.5, 1.5, 2.6, 2.4, true);
  if (how !== 'far') { b.is(Skin.Satin).box(0.1, 1.9, 2.7, 7.6, 1.5, -5.5, DARK).decal('map', 2.5, 1.7, 7.53, 1.5, -5.5, -Math.PI / 2); for (const z of [-6.7, -4.3]) b.tube(0.06, 0.06, 2.6, 7.6, 0, z, STEEL, 9); }
  return { solid: b.build(), glass: how === 'far' ? null : g.build() };
}
