import * as THREE from 'three';
import { pick, type Detail } from '../render/Shapes';
import { LiftBag, Move, Skin } from './LiftKit';

/**
 * What hangs on the ropes, origin at the grip on the rope, +z the way it goes, +x away from the towers
 * (the side the doors are on: a carrier goes round every station with its left side out).
 * Sizes after a ten-seat Omega V cabin (2.2 m high, doors 0.9 m) and a four-seat bubble chair.
 */

/** The cabin's floor under the grip: level with the platform, with the grip 4.4 m over it. */
export const CABIN_FLOOR = -4.3;
/** The chair's seat under the grip, and how high its riders' feet hang under that. */
export const CHAIR_SEAT = -2.82;

export interface Shape { solid: THREE.BufferGeometry; glass: THREE.BufferGeometry | null }

const DARK = 0x1b1e22, STEEL = 0xa4adb5, GALV = 0x868f97, RUBBER = 0x17181a, SEAT = 0x2c3138, GLASS = 0x14202a, PANE = 0x2a3a46, BOOT = 0x17191d, SKINTONE = 0xc79a78, WHITE = 0xf2f4f6;
const BOARDS = [0xff4b1f, 0x1fb6ff, 0xffd21f, 0x2fe07a, 0xd84bff, 0xf4f6f8, 0xff3b6b, 0x3a5bff];

/** Somebody sitting at seat number `who`, seat top at (x, y, z), looking along +z or -z, with their board on their feet or not. */
export function sitter(b: LiftBag, x: number, y: number, z: number, way: 1 | -1, who: number, board: boolean): void {
  if (b.how === 'far') return;
  const fine = b.how === 'fine';
  b.moving(Move.Rider, x, y + 0.2, z, who, () => {
    b.is(Skin.Clothes);
    b.add(new THREE.CapsuleGeometry(0.165, 0.27, pick(b.how, 4, 1, 1), b.sides(12)).scale(1.2, 1, 0.82).rotateX(-0.1 * way).translate(x, y + 0.36, z), 0xffffff);
    for (const s of [1, -1]) {
      const hand: [number, number, number] = [x + s * 0.13, y + 0.2, z + way * 0.36];
      if (fine) b.rod([[x + s * 0.2, y + 0.54, z], [x + s * 0.27, y + 0.3, z + way * 0.08], hand], 0.06, 0xdddddd, 5, 7);
      b.is(Skin.Dull);
      if (fine) b.add(b.ball(0.06, 7, 5).translate(...hand), DARK);
      // (thigh, shin, boot)
      const knee: [number, number, number] = [x + s * 0.12, y + 0.07, z + way * 0.44], foot: [number, number, number] = [x + s * 0.13, y - 0.36, z + way * 0.5];
      if (fine) { b.rod([[x + s * 0.1, y + 0.08, z], knee], 0.088, 0x39424c, 3, 8); b.rod([knee, foot], 0.075, 0x39424c, 3, 8); }
      else b.box(0.15, 0.15, 0.46, x + s * 0.11, y + 0.07, z + way * 0.22, 0x39424c).box(0.13, 0.42, 0.14, x + s * 0.12, y - 0.16, z + way * 0.47, 0x39424c);
      b.box(0.12, 0.12, 0.28, foot[0], foot[1] - 0.05, foot[2] + way * 0.06, BOOT);
      b.is(Skin.Clothes);
    }
    b.is(Skin.Gloss);
    b.add(b.ball(0.142, 14, 10).scale(0.95, 1.05, 1.08).translate(x, y + 0.78, z + way * 0.03), who % 3 ? 0x22262b : WHITE);
    b.is(Skin.Dull).add(b.ball(0.1, 8, 6).translate(x, y + 0.72, z + way * 0.085), SKINTONE);
    b.is(Skin.Gloss).box(0.19, 0.085, 0.06, x, y + 0.79, z + way * 0.155, who % 2 ? 0xd8662a : 0x2f8fd6);
    // Riding a chair the board hangs across, off the front foot.
    if (board) boardShape(b, BOARDS[(who * 5) % BOARDS.length]!, new THREE.Matrix4().makeRotationY(0.12 * (who % 2 ? 1 : -1) + Math.PI / 2 * 0.86).setPosition(x, y - 0.5, z + way * 0.56), 1.45);
  });
}

/** A snowboard lying flat, nose along +z, put where `m` says. */
export function boardShape(b: LiftBag, hex: number, m: THREE.Matrix4, long = 1.55): void {
  const s = new THREE.Shape(), w = 0.135, l = long / 2;
  s.absarc(0, l - w, w, 0, Math.PI, false); s.absarc(0, -l + w, w, Math.PI, Math.PI * 2, false);
  const curve = pick(b.how, 7, 2, 1);
  b.is(Skin.Gloss).add(new THREE.ExtrudeGeometry(s, { depth: 0.014, bevelEnabled: false, curveSegments: curve }).rotateX(-Math.PI / 2).applyMatrix4(m), hex);
  if (b.how === 'fine') for (const z of [0.25, -0.25]) b.add(new THREE.BoxGeometry(0.2, 0.05, 0.13).translate(0, 0.035, z).applyMatrix4(m), DARK);
}

/** The clamp on the rope with its rollers, and the arm that swings out round the towers' wheels: down to (0, low). */
function gripAndArm(b: LiftBag, low: number, thick: number, back = 0): void {
  b.is(Skin.Satin);
  if (b.how === 'far') { b.box(thick, -low - 0.1, thick, 0.16, low / 2, 0, GALV); return; }
  b.box(0.17, 0.17, 0.44, 0, 0.1, 0, 0x5b636b).box(0.1, 0.16, 0.3, 0, -0.03, 0, DARK);
  b.wheel(0.075, 0.05, -0.16, 0.2, 0, RUBBER, 12).box(0.22, 0.03, 0.5, 0, 0.21, 0, STEEL);
  if (b.how === 'fine') { for (const z of [-0.17, 0.17]) b.wheel(0.055, 0.04, 0.12, 0.27, z, RUBBER, 10); b.rod([[0.05, 0.12, -0.3], [0.05, 0.12, 0.3]], 0.038, 0xc8372b, 2, 8); }
  b.rod([[0.05, 0.08, 0], [0.4, 0.02, 0], [0.47, -0.3, 0], [0.45, -0.85, back * 0.25], [0.18, low + 0.35, back * 0.8], [0, low, back]], thick / 2, GALV, 16, 10);
}

/** y over the floor, half width, half length. */
const PROFILE: readonly (readonly [number, number, number])[] = [[0, 0.88, 1.12], [0.12, 0.95, 1.2], [0.45, 1.02, 1.28], [0.95, 1.05, 1.31], [1.5, 1.01, 1.26], [1.88, 0.94, 1.17], [2.06, 0.84, 1.05], [2.17, 0.6, 0.8], [2.21, 0.02, 0.02]];
const reach = (y: number, k: 1 | 2): number => {
  let i = 0;
  while (i < PROFILE.length - 2 && y > PROFILE[i + 1]![0]) i++;
  const a = PROFILE[i]!, c = PROFILE[i + 1]!, before = PROFILE[i - 1] ?? a, after = PROFILE[i + 2] ?? c, h = c[0] - a[0], t = Math.min(1, Math.max(0, (y - a[0]) / h));
  const slope = (p: typeof a, q: typeof a): number => (q[0] === p[0] ? 0 : (q[k] - p[k]) / (q[0] - p[0]));
  const m0 = slope(before, c) * h, m1 = slope(a, after) * h, t2 = t * t, t3 = t2 * t;
  return Math.max(0.01, (2 * t3 - 3 * t2 + 1) * a[k] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * c[k] + (t3 - t2) * m1);
};
/** Round the cabin: t runs 0..8, two for each side (+x, +z, -x, -z), rounded at the corners. */
const round = (t: number, y: number, out: THREE.Vector3, grow = 0): THREE.Vector3 => {
  const k = ((t % 8) + 8) % 8, side = Math.floor(k / 2), w = k - side * 2 - 1;
  const a = side === 0 ? 1 : side === 1 ? -w : side === 2 ? -1 : w, b = side === 0 ? w : side === 1 ? 1 : side === 2 ? -w : -1;
  const s = (Math.abs(a) ** 5 + Math.abs(b) ** 5) ** -0.2;
  return out.set(a * s * (reach(y, 1) + grow), CABIN_FLOOR + y, b * s * (reach(y, 2) + grow));
};
const middle = (p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => out.set(0, CABIN_FLOOR + 1.1, 0).setY(THREE.MathUtils.clamp(p.y, CABIN_FLOOR + 0.4, CABIN_FLOOR + 1.9));
const beyond = (p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => out.set(p.x * 2, p.y, p.z * 2);
/** The glass starts and ends here; the door's half width along the side (in t). */
const SILL = 0.6, HEAD = 1.86, DOOR = 0.36;

export function cabinShape(how: Detail): Shape {
  const b = new LiftBag(how), g = new LiftBag(how), far = how === 'far';
  const w = how === 'fine' ? [-1, -0.9, -0.8, -0.66, -0.5, -0.4, -DOOR, -0.18, 0, 0.18, DOOR, 0.4, 0.5, 0.66, 0.8, 0.9] : how === 'light' ? [-1, -0.8, -0.4, -DOOR, 0, DOOR, 0.4, 0.8] : [-1, -0.7, 0.7];
  const ts = [0, 1, 2, 3].flatMap((s) => w.map((x) => s * 2 + x + 1)).concat(8);
  const ys = how === 'fine' ? [0, 0.06, 0.12, 0.3, 0.45, SILL, 0.8, 1.05, 1.35, 1.65, HEAD, 1.96, 2.06, 2.13, 2.17, 2.195, 2.21] : how === 'light' ? [0, 0.12, SILL, 1.1, HEAD, 2.08, 2.18, 2.21] : [0, SILL, HEAD, 2.1, 2.21];
  const wide = (t: number): number => (((t % 2) + 2) % 2) - 1, isDoor = (t: number, y: number): boolean => t < 2 && Math.abs(wide(t)) < DOOR && y > 0.05 && y < 1.99;
  const isPane = (t: number, y: number): boolean => y > SILL && y < HEAD && Math.abs(wide(t)) < (far ? 0.7 : 0.8) && (t >= 2 || Math.abs(wide(t)) > 0.4 || far);
  const shell = (_: number, y: number): number => {
    if (y < 0.12) { b.is(Skin.Dull); return RUBBER; }
    b.is(y < HEAD || y > 1.96 ? Skin.Own : Skin.Gloss);
    return y > 2.06 ? 0xd9dde0 : 0xffffff;
  };
  b.sheet(ts, ys, (t, y, o) => round(t, y, o), middle, (t, y) => {
    if (!far && isDoor(t, y)) return null;
    if (isPane(t, y)) { if (!far) return null; b.is(Skin.Gloss); return PANE; }
    return shell(t, y);
  });
  b.is(Skin.Satin);
  if (far) { b.box(1.7, 0.05, 2.1, 0, CABIN_FLOOR + 0.02, 0, DARK); gripAndArm(b, CABIN_FLOOR + 2.2, 0.12); return { solid: b.build(), glass: null }; }

  g.is(Skin.Gloss).sheet(ts, ys, (t, y, o) => round(t, y, o, -0.012), middle, (t, y) => (isPane(t, y) && !isDoor(t, y) ? GLASS : null));
  // The two door leaves: out of the frame, then apart along the side.
  for (const s of [1, -1]) {
    const leaf = [0.004, 0.05, 0.2, DOOR - 0.05, DOOR].map((k) => 1 + s * k).sort((p, q) => p - q), up = [0.05, 0.12, 0.3, SILL, 0.9, 1.3, 1.65, HEAD, 1.99], pane = (t: number, y: number): boolean => y > SILL - 0.01 && y < HEAD && inLeaf(t);
    const inLeaf = (t: number): boolean => { const k = Math.abs(t - 1); return k > 0.05 && k < DOOR - 0.05; };
    b.moving(Move.Slide, 0.09, 0, s * 0.47, 0, () => {
      b.sheet(leaf, up, (t, y, o) => round(t, y, o, 0.016), middle, (t, y) => (pane(t, y) ? null : shell(t, y)));
      b.is(Skin.Dull).sheet(leaf, up, (t, y, o) => round(t, y, o, -0.01), beyond, (t, y) => (pane(t, y) ? null : 0x3a4148));
    });
    g.moving(Move.Slide, 0.09, 0, s * 0.47, 0, () => { g.is(Skin.Gloss).sheet(leaf, up, (t, y, o) => round(t, y, o, 0.006), middle, (t, y) => (pane(t, y) ? GLASS : null)); });
  }
  // Inside: lining, floor, two benches face to face, the light in the ceiling.
  b.is(Skin.Dull).sheet(ts, ys.filter((y) => y >= 0.05), (t, y, o) => round(t, y, o, -0.045), beyond, (t, y) => (isPane(t, y) || isDoor(t, y) ? null : 0x565e66));
  b.box(1.78, 0.05, 2.24, 0, CABIN_FLOOR + 0.03, 0, 0x4a5057);
  if (how === 'fine') for (let k = -5; k <= 5; k++) b.box(1.6, 0.008, 0.015, 0, CABIN_FLOOR + 0.06, k * 0.17, 0x7c858d);
  for (const s of [1, -1] as const) {
    b.is(Skin.Dull).box(1.6, 0.36, 0.4, 0, CABIN_FLOOR + 0.24, s * 0.92, 0x3a4148);
    for (let k = 0; k < 4; k++) {
      const x = -0.63 + k * 0.42;
      b.is(Skin.Satin).box(0.4, 0.06, 0.42, x, CABIN_FLOOR + 0.45, s * 0.88, SEAT);
      if (how === 'fine') b.box(0.4, 0.42, 0.06, x, CABIN_FLOOR + 0.74, s * 1.1, SEAT, new THREE.Euler(s * 0.12, 0, 0));
      sitter(b, x, CABIN_FLOOR + 0.48, s * 0.86, s > 0 ? -1 : 1, k + (s > 0 ? 4 : 0), false);
    }
  }
  b.is(Skin.Lit).box(0.5, 0.02, 1.3, 0, CABIN_FLOOR + 2.06, 0, 0xfff0d2);
  if (how === 'fine') { b.is(Skin.Satin); for (const x of [-0.35, 0.35]) b.rod([[x, CABIN_FLOOR + 2.06, -0.6], [x, CABIN_FLOOR + 1.92, -0.52], [x, CABIN_FLOOR + 1.92, 0.52], [x, CABIN_FLOOR + 2.06, 0.6]], 0.013, 0xd8a800, 10, 6); }
  // Racks beside the doors, each board there while its rider is.
  for (const s of [1, -1]) {
    b.is(Skin.Satin);
    for (const y of [0.3, 1.0]) b.box(0.26, 0.03, 0.4, 1.13, CABIN_FLOOR + y, s * 0.82, DARK);
    if (how === 'fine') for (const k of [-1, 0, 1]) b.box(0.13, 0.05, 0.02, 1.2, CABIN_FLOOR + 1.02, s * 0.82 + k * 0.14, STEEL);
    for (let k = 0; k < 2; k++) {
      const who = (s > 0 ? 0 : 4) + k * 2;
      b.moving(Move.Rider, 1.18, CABIN_FLOOR + 0.5, s * 0.8, who, () => boardShape(b, BOARDS[(who * 3 + 1) % BOARDS.length]!, new THREE.Matrix4().makeRotationX(-Math.PI / 2 + 0.03).premultiply(new THREE.Matrix4().makeRotationY(Math.PI / 2)).setPosition(1.215, CABIN_FLOOR + 1.02, s * (0.75 + k * 0.14)), 1.5));
    }
  }
  // Numbers front and back, the name on the closed side, a warm lamp under the bumper line.
  b.is(Skin.Number);
  for (const s of [1, -1]) b.decal('number', 0.42, 0.26, 0, CABIN_FLOOR + 0.37, s * 1.29, s > 0 ? 0 : Math.PI, -0.09);
  b.is(Skin.Satin).decal('brand', 1.3, 0.17, -1.025, CABIN_FLOOR + 0.36, 0, -Math.PI / 2, -0.09);
  // The sprung frame on the roof, a little snow round it.
  b.is(Skin.Satin).box(0.5, 0.1, 1.0, 0, CABIN_FLOOR + 2.24, 0, GALV);
  if (how === 'fine') for (const z of [-0.36, 0.36]) b.tube(0.07, 0.07, 0.12, 0, CABIN_FLOOR + 2.28, z, RUBBER, 12);
  b.box(0.12, 0.08, 0.9, 0, CABIN_FLOOR + 2.4, 0, GALV);
  b.is(Skin.Snow).sheet(how === 'fine' ? ts.filter((_, i) => i % 2 === 0) : ts.filter((_, i) => i % 3 === 0 || i === ts.length - 1), [0, 0.4, 0.8, 1], (t, k, o) => { round(t, 2.1, o); const r = 0.93 * (1 - k * k * 0.55); return o.set(o.x * r, CABIN_FLOOR + 2.12 + 0.14 * Math.sin(Math.min(1, k) * Math.PI / 2) + 0.02 * Math.sin(t * 5), o.z * r); }, middle, () => 0xf6f9fd);
  gripAndArm(b, CABIN_FLOOR + 2.4, 0.1);
  return { solid: b.build(), glass: g.build() };
}

/** Where the bar and the bubble hang on the chair (y, z), and how far they swing up. */
const HINGE: readonly [number, number] = [CHAIR_SEAT + 0.72, -0.3], BAR_UP = -1.75, BUBBLE_UP = -1.15;

export function chairShape(how: Detail): Shape {
  const b = new LiftBag(how), far = how === 'far', S = CHAIR_SEAT, wide = 2.2;
  const seats = [-0.81, -0.27, 0.27, 0.81];
  if (far) {
    b.is(Skin.Dull).box(wide, 0.1, 0.5, 0, S - 0.05, 0.05, SEAT);
    b.is(Skin.Own).box(wide, 0.62, 0.08, 0, S + 0.36, -0.22, 0xffffff, new THREE.Euler(-0.16, 0, 0));
    b.is(Skin.Satin).box(0.07, 1.0, 0.07, 0, -1.55, -0.3, GALV); gripAndArm(b, -1.0, 0.1);
    return { solid: b.build(), glass: null };
  }
  for (const [k, x] of seats.entries()) {
    b.is(Skin.Dull).box(0.5, 0.09, 0.5, x, S - 0.045, 0.08, SEAT, new THREE.Euler(-0.05, 0, 0));
    b.is(Skin.Own).box(0.5, 0.6, 0.07, x, S + 0.36, -0.2, 0xffffff, new THREE.Euler(-0.16, 0, 0));
    if (how === 'fine') {
      b.is(Skin.Dull).box(0.4, 0.46, 0.03, x, S + 0.36, -0.15, SEAT, new THREE.Euler(-0.16, 0, 0)).box(0.4, 0.1, 0.05, x, S + 0.62, -0.19, 0x3a4148, new THREE.Euler(-0.16, 0, 0));
      b.is(Skin.Satin).box(0.46, 0.02, 0.025, x, S + 0.36, -0.245, GALV);
    }
    sitter(b, x, S, 0.02, 1, k, true);
  }
  // The frame: under the seats, up both ends, across behind the heads.
  b.is(Skin.Satin);
  b.rod([[-1.06, S - 0.12, 0.2], [1.06, S - 0.12, 0.2]], 0.03, GALV, 1, 8).rod([[-1.06, S - 0.12, -0.12], [1.06, S - 0.12, -0.12]], 0.03, GALV, 1, 8);
  for (const s of [1, -1]) {
    b.rod([[s * 1.12, S - 0.12, 0.28], [s * 1.12, S - 0.1, -0.1], [s * 1.12, S + 0.3, -0.26], [s * 1.12, S + 0.85, -0.36]], 0.032, GALV, 10, 8);
    b.rod([[s * 1.12, S + 0.85, -0.36], [s * 0.7, S + 1.16, -0.36], [0, S + 1.24, -0.35]], 0.032, GALV, 8, 8);
    if (how === 'fine') b.is(Skin.Dull).box(0.07, 0.05, 0.34, s * 1.1, S + 0.26, 0.02, 0x3a4148).is(Skin.Satin);
  }
  b.rod([[-1.12, S + 0.72, -0.32], [1.12, S + 0.72, -0.32]], 0.024, GALV, 1, 8);
  b.box(0.18, 0.16, 0.16, 0, S + 1.26, -0.33, GALV);
  gripAndArm(b, S + 1.3, 0.09, -0.33);
  b.is(Skin.Satin).moving(Move.Hinge, 0, HINGE[0], HINGE[1], BAR_UP, () => {
    for (const s of [1, -1]) b.rod([[s * 1.08, HINGE[0], HINGE[1]], [s * 1.08, S + 0.5, 0.3], [s * 1.0, S + 0.34, 0.42]], 0.022, STEEL, 8, 7);
    b.rod([[-1.0, S + 0.34, 0.42], [1.0, S + 0.34, 0.42]], 0.026, 0x2b3036, 1, 8);
    for (const x of [-0.54, 0, 0.54]) { b.rod([[x, S + 0.34, 0.42], [x, S - 0.1, 0.62], [x, S - 0.47, 0.55]], 0.018, STEEL, 6, 6); b.rod([[x - 0.2, S - 0.47, 0.55], [x + 0.2, S - 0.47, 0.55]], 0.02, STEEL, 1, 6); }
  });
  b.is(Skin.Number).decal('number', 0.36, 0.22, 0, S + 0.42, -0.262, Math.PI, 0.16);
  // The bubble: a clear shell in the chair's colour from behind the heads to the knees.
  const g = new LiftBag(how), a0 = 1.75, a1 = -0.2, around = pick(how, 14, 7, 2), across = pick(how, 8, 4, 1);
  const dome = (u: number, v: number, o: THREE.Vector3): THREE.Vector3 => { const e = Math.sqrt(Math.max(0, 1 - (Math.abs(u) / 1.03) ** 6)); const r = 0.55 + 0.45 * e; return o.set(u * 1.2, S + 0.42 + Math.sin(v) * 0.9 * r, 0.02 + Math.cos(v) * 0.78 * r); };
  g.moving(Move.Hinge, 0, HINGE[0], HINGE[1], BUBBLE_UP, () => {
    g.is(Skin.Own).sheet(Array.from({ length: across + 1 }, (_, i) => -1 + (2 * i) / across), Array.from({ length: around + 1 }, (_, i) => a1 + ((a0 - a1) * i) / around), dome, (_p, o) => o.set(0, S + 0.42, 0), () => 0xffffff);
  });
  b.moving(Move.Hinge, 0, HINGE[0], HINGE[1], BUBBLE_UP, () => {
    b.is(Skin.Satin);
    const rim = (v: number): void => { const at = [-1, -0.6, 0, 0.6, 1].map((u) => { const p = dome(u, v, new THREE.Vector3()); return [p.x, p.y, p.z] as [number, number, number]; }); b.rod(at, 0.018, DARK, 10, 6); };
    rim(a1); rim(a0);
    for (const s of [1, -1]) b.rod([[s * 1.12, HINGE[0], HINGE[1]], ...[1.2, 0.5, a1].map((v) => { const p = dome(s, v, new THREE.Vector3()); return [p.x, p.y, p.z] as [number, number, number]; })], 0.016, DARK, 12, 6);
  });
  return { solid: b.build(), glass: g.build() };
}
