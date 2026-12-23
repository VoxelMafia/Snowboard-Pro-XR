import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { NIGHT_GLOW } from '../render/BoardModel';

/**
 * The crew's helicopter, in the size of an Airbus H125 (main rotor 10.69 m, the machine most heli
 * guides fly): built from cross-sections, so the cabin has real openings, glass and an inside.
 *
 * `root` stands on the ground between the skids; metres, +y up, +z the nose, +x the pilot's left.
 * Fly it by moving `root`; turn `update(dt)` once a frame; `power` runs the rotors up and down, the
 * doors slide with `door` and `doorRight`. Places for riders and cameras are in SEATS, SKID, SILL
 * and COCKPIT, in the root's own frame.
 */

/** The four places on the bench, facing forward, and the seat beside the pilot. */
export const SEATS: readonly THREE.Vector3[] = [0.62, 0.21, -0.21, -0.62].map((x) => new THREE.Vector3(x, 1.19, -0.6)).concat(new THREE.Vector3(0.42, 1.19, 0.72));
/** Standing on the left skid, facing out; mirror x for the right one. */
export const SKID = new THREE.Vector3(1.08, 0.12, -0.25);
/** The edge of the cabin floor in the left door. */
export const SILL = new THREE.Vector3(0.8, 0.81, -0.25);
/** The pilot's eyes (they sit on the right). */
export const COCKPIT = new THREE.Vector3(-0.4, 1.6, 0.86);
/** The main rotor's hub and reach. */
export const ROTOR = { y: 3.2, z: 0, radius: 5.345 } as const;

const INK = 0x14181d, GRAPHITE = 0x23282f, STEEL = 0x8b939c, RUBBER = 0x17191c, SEAT = 0x5b636d, NEON = 0x5dff3b, SNOW = 0xeef3f7;

/** z, half width, belly, roof, height of the widest line, squareness (2 = round). */
const HULL: readonly (readonly [number, number, number, number, number, number])[] = [
  [3.02, 0.03, 1.02, 1.08, 1.05, 2],
  [2.96, 0.25, 0.88, 1.24, 1.05, 2],
  [2.8, 0.46, 0.76, 1.42, 1.06, 2.1],
  [2.5, 0.66, 0.67, 1.64, 1.08, 2.2],
  [2.1, 0.81, 0.62, 1.88, 1.12, 2.35],
  [1.6, 0.9, 0.6, 2.1, 1.18, 2.5],
  [1.05, 0.935, 0.6, 2.24, 1.22, 2.7],
  [0.5, 0.94, 0.6, 2.29, 1.24, 2.8],
  [-1.05, 0.93, 0.6, 2.29, 1.24, 2.8],
  [-1.55, 0.85, 0.7, 2.27, 1.3, 2.6],
  [-2.1, 0.66, 0.92, 2.24, 1.44, 2.4],
  [-2.7, 0.44, 1.2, 2.21, 1.66, 2.2],
  [-3.3, 0.29, 1.48, 2.18, 1.82, 2.1],
  [-4.2, 0.22, 1.67, 2.16, 1.92, 2],
  [-6.9, 0.125, 1.9, 2.15, 2.03, 2],
  [-7.2, 0.02, 1.99, 2.07, 2.03, 2],
];
/** The engine's housing on the roof. */
const COWL: typeof HULL = [
  [1.15, 0.05, 2.05, 2.2, 2.15, 2],
  [0.9, 0.34, 2.0, 2.36, 2.2, 2.4],
  [0.45, 0.5, 2.0, 2.62, 2.25, 2.7],
  [-0.1, 0.55, 2.0, 2.76, 2.3, 2.8],
  [-0.9, 0.55, 2.0, 2.76, 2.3, 2.8],
  [-1.7, 0.47, 1.95, 2.68, 2.3, 2.6],
  [-2.4, 0.33, 1.9, 2.5, 2.25, 2.4],
  [-3.0, 0.15, 1.9, 2.28, 2.15, 2.2],
];

/** The door openings, along the hull and up it (radians round the section: 0 = left, up positive). */
const DOOR = { back: -1.0, front: 0.56, low: -0.66, high: 0.86 };
const FRONT_DOOR = { back: 0.66, front: 1.62 };
const SLIDE = 1.5;

const smooth = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** A section's numbers at z, on a curve through the table that never overshoots. */
function section(table: typeof HULL, z: number, out: number[]): number[] {
  let i = 0;
  while (i < table.length - 2 && z < table[i + 1]![0]) i++;
  const a = table[i]!, b = table[i + 1]!, h = b[0] - a[0], t = Math.min(1, Math.max(0, (z - a[0]) / h));
  const before = table[i - 1], after = table[i + 2];
  for (let k = 1; k < 6; k++) {
    const d = (b[k]! - a[k]!) / h;
    const d0 = before ? (a[k]! - before[k]!) / (a[0] - before[0]) : d, d1 = after ? (after[k]! - b[k]!) / (after[0] - b[0]) : d;
    const m0 = d0 * d <= 0 ? 0 : (2 * d0 * d) / (d0 + d), m1 = d1 * d <= 0 ? 0 : (2 * d1 * d) / (d1 + d);
    const t2 = t * t, t3 = t2 * t;
    out[k] = (2 * t3 - 3 * t2 + 1) * a[k]! + (t3 - 2 * t2 + t) * h * m0 + (3 * t2 - 2 * t3) * b[k]! + (t3 - t2) * h * m1;
  }
  return out;
}

const cut: number[] = [];
function skin(table: typeof HULL, z: number, angle: number, out: THREE.Vector3): THREE.Vector3 {
  const [, w, low, high, mid, n] = section(table, z, cut) as [number, number, number, number, number, number];
  const c = Math.cos(angle), s = Math.sin(angle), e = 2 / n;
  return out.set(w * Math.sign(c) * Math.abs(c) ** e, mid + (s >= 0 ? high - mid : mid - low) * Math.sign(s) * Math.abs(s) ** e, z);
}
const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
function outward(table: typeof HULL, z: number, angle: number, out: THREE.Vector3): THREE.Vector3 {
  skin(table, z, angle, p0); skin(table, z, angle + 0.01, p1); skin(table, z - 0.01, angle, p2);
  // (at the very tips the section is a point: there it looks straight ahead or back)
  p1.sub(p0); p2.sub(p0); out.crossVectors(p2, p1);
  return out.lengthSq() < 1e-14 ? out.set(0, 0, z > 0 ? 1 : -1) : out.normalize();
}

/** Where a point of the hull lies in the paint job: its left side in the picture's upper half, the right side below. */
const U0 = -7.7, U_SPAN = 11, V0 = 0.4, V_SPAN = 2.6;
const paintU = (left: boolean, z: number): number => (left ? 1 - (z - U0) / U_SPAN : (z - U0) / U_SPAN);
const paintV = (left: boolean, y: number): number => (left ? 0.5 : 0) + 0.5 * Math.min(0.99, Math.max(0.01, (y - V0) / V_SPAN));
/** A white spot in it, for everything that has a plain colour. */
const PLAIN = new THREE.Vector2(0.004, 0.996);

/** The desktop's build, the headset's and the phones', and what the latter show from FAR_OFF on. */
type Detail = 'fine' | 'light' | 'far';
const pick = (how: Detail, fine: number, light: number, far: number): number => (how === 'fine' ? fine : how === 'light' ? light : far);

/** Triangles being gathered: place, normal, colour, and spot in the paint job. */
class Bag {
  /** `how`: how finely its shapes are laid. Far off, what is thinner than a finger's length is left out. */
  constructor(readonly how: Detail = 'fine') {}
  readonly pos: number[] = []; readonly nor: number[] = []; readonly col: number[] = []; readonly uv: number[] = [];
  private readonly c = new THREE.Color();

  vert(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, u: number, v: number): void {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.col.push(c.r, c.g, c.b); this.uv.push(u, v);
  }

  /** A finished shape in one colour. */
  add(g: THREE.BufferGeometry, hex: number, dim?: (p: THREE.Vector3) => number): this {
    const f = g.index ? g.toNonIndexed() : g, p = f.getAttribute('position'), n = f.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      p0.fromBufferAttribute(p, i); p1.fromBufferAttribute(n, i);
      this.c.set(hex); if (dim) this.c.multiplyScalar(dim(p0));
      this.vert(p0, p1, this.c, PLAIN.x, PLAIN.y);
    }
    return this;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, turn?: THREE.Euler): this {
    const thin = Math.min(w, h, d);
    // (of the thin strips far off only the bright straps on the seats still tell)
    if (this.how === 'far' && (thin < 0.01 || Math.max(w, h, d) * thin < (thin < 0.015 ? 0.006 : 0.013))) return this;
    let g: THREE.BufferGeometry = new THREE.BoxGeometry(w, h, d);
    // A flat strip as thin as paint: only its two broad faces.
    if (this.how !== 'fine' && thin < 0.015 && w + h + d - thin - Math.max(w, h, d) > 2 * thin) {
      const side = thin === w ? 0 : thin === h ? 2 : 4;
      g = g.toNonIndexed();
      for (const name of ['position', 'normal', 'uv']) { const a = g.getAttribute(name), n = a.itemSize * 6; g.setAttribute(name, new THREE.BufferAttribute((a.array as Float32Array).slice(side * n, (side + 2) * n), a.itemSize)); }
    }
    if (turn) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(turn));
    return this.add(g.translate(x, y, z), hex);
  }

  /** A round part of (across, up) pieces on the desktop, fewer elsewhere. `size`: how big it is (m). */
  ball(size: number, across: number, up: number, ...part: number[]): THREE.SphereGeometry {
    const k = pick(this.how, 1, 0.7, 0.45);
    return new THREE.SphereGeometry(size, Math.max(5, Math.round(across * k)), Math.max(3, Math.round(up * k)), ...part);
  }

  /** As many sides for something round. */
  sides(n: number): number { return Math.max(this.how === 'far' ? 4 : 5, Math.round(n * pick(this.how, 1, 0.65, 0.4))); }

  rod(points: readonly (readonly [number, number, number])[], r: number, hex: number, steps = 10, sides = 8): this {
    if (this.how === 'far' && r < 0.02) return this;
    if (this.how !== 'fine') {
      // (what is as thin as a finger shows no edges; its ends sit in something, or are too small to see into)
      sides = this.how === 'far' ? 3 : r < 0.02 ? 3 : Math.max(5, sides - 2);
      steps = Math.max(points.length > 2 ? points.length - 1 : 1, Math.round(steps * pick(this.how, 1, 0.6, 0.3)));
    }
    const path = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
    this.add(new THREE.TubeGeometry(path, steps, r, sides), hex);
    if (this.how === 'fine' || (this.how === 'light' && r > 0.045)) for (const at of [0, 1]) this.add(new THREE.SphereGeometry(r, sides, pick(this.how, 5, 4, 3)).translate(...points[at ? points.length - 1 : 0]!), hex);
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}

/** Sorted, with no two closer than `gap`; the values of `keep` always stay. */
function lines(keep: readonly number[], fill: readonly number[], gap: number): number[] {
  const out = [...keep];
  for (const f of fill) if (out.every((o) => Math.abs(o - f) > gap)) out.push(f);
  return out.sort((a, b) => a - b);
}

type Kind = 'hull' | 'glass' | 'door' | 'doorGlass' | 'doorRight' | 'doorRightGlass';
const inside = (v: number, a: number, b: number): boolean => v > a && v < b;

/** What the hull is made of at (z, angle). */
function kindAt(z: number, angle: number): Kind {
  const right = Math.cos(angle) < 0, a = right ? Math.PI - angle : angle, up = a > Math.PI ? a - 2 * Math.PI : a;
  if (inside(z, DOOR.back, DOOR.front) && inside(up, DOOR.low, DOOR.high)) {
    const pane = inside(z, DOOR.back + 0.13, DOOR.front - 0.12) && inside(up, 0.03, 0.74);
    return right ? (pane ? 'doorRightGlass' : 'doorRight') : pane ? 'doorGlass' : 'door';
  }
  if (inside(z, FRONT_DOOR.back + 0.08, FRONT_DOOR.front - 0.04) && inside(up, -0.02, 0.74)) return 'glass';
  // The windscreen: two panes round the post in the middle, down to the instrument hood.
  if (inside(z, 1.72, 2.86) && inside(up, 0.12, Math.PI / 2 - 0.04)) return 'glass';
  // The windows at the pilots' feet.
  if (inside(z, 2.1, 2.8) && inside(up, -1.05, -0.3)) return 'glass';
  // A pane in the roof over each front seat.
  if (inside(z, 1.12, 1.6) && inside(up, 0.98, Math.PI / 2 - 0.08)) return 'glass';
  return 'hull';
}

const DARK = new THREE.Color(0x333940);
const LINING = 0.035;

/** Lay the hull out quad by quad: paint and glass outside, a dark lining inside. */
function layHull(bags: Record<Kind, Bag>, how: Detail): void {
  const zs = lines(
    [HULL[0]![0], 2.86, 2.8, 2.1, 1.72, FRONT_DOOR.front, FRONT_DOOR.front - 0.04, 1.6, 1.12, FRONT_DOOR.back + 0.08, FRONT_DOOR.back, DOOR.front, DOOR.front - 0.12, DOOR.back + 0.13, DOOR.back, HULL.at(-1)![0]],
    [2.99, 2.94, 2.7, 2.6, 2.45, 2.3, 1.9, 1.4, 1.25, 0.9, -1.2, -1.4, -1.6, -1.85, -2.1, -2.4, -2.7, -3, -3.4, -4.2, -5.2, -6.9, -7.1].filter((_, i) => i % pick(how, 1, 2, 4) === 0), 0.045);
  const quarter = lines([-Math.PI / 2, -1.05, DOOR.low, -0.02, 0.03, 0.12, 0.74, DOOR.high, ...(how === 'far' ? [1.2] : [-0.3, 0.98, Math.PI / 2 - 0.08]), Math.PI / 2 - 0.04, Math.PI / 2],
    [-1.4, -1.22, -0.88, -0.48, -0.15, 0.24, 0.36, 0.48, 0.61, 1.12, 1.26, 1.4].filter((_, i) => how === 'fine' || (how === 'light' && i % 2 === 1)), 0.03);
  const round = [...quarter, ...quarter.slice(0, -1).reverse().map((a) => Math.PI - a)];
  const n = Array.from({ length: 4 }, () => new THREE.Vector3()), p = Array.from({ length: 4 }, () => new THREE.Vector3());
  const white = new THREE.Color(1, 1, 1), flip = new THREE.Vector3(), deep = new THREE.Vector3();
  for (let i = 0; i + 1 < zs.length; i++) {
    for (let j = 0; j + 1 < round.length; j++) {
      const za = zs[i]!, zb = zs[i + 1]!, a = round[j]!, b = round[j + 1]!;
      const kind = kindAt((za + zb) / 2, (a + b) / 2), bag = bags[kind], left = Math.cos((a + b) / 2) > 0;
      const at: [number, number][] = [[za, a], [za, b], [zb, b], [zb, a]];
      at.forEach(([z, t], k) => { skin(HULL, z, t, p[k]!); outward(HULL, z, t, n[k]!); });
      const pane = kind.endsWith('lass');
      for (const k of [0, 1, 2, 0, 2, 3]) bag.vert(p[k]!, n[k]!, white, paintU(left, p[k]!.z), paintV(left, p[k]!.y));
      // The lining, seen through the glass and the open door: only round the cabin.
      if (!pane && za > -1.3 && zb < 2.95 && !(how === 'far' && Math.sin((a + b) / 2) < Math.sin(DOOR.low))) for (const k of [0, 2, 1, 0, 3, 2]) bag.vert(deep.copy(p[k]!).addScaledVector(n[k]!, -LINING), flip.copy(n[k]!).negate(), DARK, PLAIN.x, PLAIN.y);
    }
  }
  // The frame round each door opening closes the gap between paint and lining.
  for (const side of [1, -1]) {
    const edge: [number, number][] = [];
    const ups = quarter.filter((a) => a >= DOOR.low && a <= DOOR.high), along = zs.filter((z) => z >= DOOR.back && z <= DOOR.front);
    for (const a of ups) edge.push([DOOR.back, a]);
    for (const z of along) edge.push([z, DOOR.high]);
    for (const a of [...ups].reverse()) edge.push([DOOR.front, a]);
    for (const z of [...along].reverse()) edge.push([z, DOOR.low]);
    const c = new THREE.Color(0x0e1013), mid = new THREE.Vector3(side * 0.9, 1.4, (DOOR.back + DOOR.front) / 2);
    for (let i = 0; i + 1 < edge.length; i++) {
      [edge[i]!, edge[i + 1]!].forEach(([z, a], k) => {
        const t = side > 0 ? a : Math.PI - a;
        skin(HULL, z, t, p[k]!); outward(HULL, z, t, n[k]!);
        p[k + 2]!.copy(p[k]!).addScaledVector(n[k]!, -0.07);
      });
      flip.copy(mid).sub(p[0]!); flip.x = 0; flip.normalize();
      for (const k of [0, 1, 2, 1, 3, 2, 0, 2, 1, 1, 2, 3]) bags.hull.vert(p[k]!, flip, c, PLAIN.x, PLAIN.y);
    }
  }
}

function layCowl(bag: Bag): void {
  const zs = [1.15, 1.05, 0.9, 0.68, 0.45, 0.15, -0.1, -0.5, -0.9, -1.3, -1.7, -2.05, -2.4, -2.7, -3].filter((_, i) => i % pick(bag.how, 1, 2, 2) === 0), around = pick(bag.how, 20, 14, 10), p = new THREE.Vector3(), n = new THREE.Vector3(), white = new THREE.Color(1, 1, 1);
  for (let i = 0; i + 1 < zs.length; i++) for (let j = 0; j < around; j++) {
    // (down past its widest line, into the roof)
    const at = (k: number): number => -1.1 + (k / around) * (Math.PI + 2.2), a = at(j), b = at(j + 1), left = j < around / 2, za = zs[i + 1]!, zb = zs[i]!;
    for (const [z, t] of [[za, a], [za, b], [zb, b], [za, a], [zb, b], [zb, a]] as const) {
      skin(COWL, z, t, p); outward(COWL, z, t, n);
      bag.vert(p, n, white, paintU(left, z), paintV(left, p.y));
    }
  }
}

/** A flat fin: its outline in (z, y), `thick` across, standing at x, painted plain. */
function fin(outline: readonly (readonly [number, number])[], thick: number, x: number, bevel: number, how: Detail): THREE.BufferGeometry {
  const s = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(-z, y)));
  return new THREE.ExtrudeGeometry(s, { depth: thick - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: how === 'fine' ? 2 : 1, curveSegments: 1 })
    .translate(0, 0, -(thick - 2 * bevel) / 2).rotateY(Math.PI / 2).translate(x, 0, 0);
}

function layParts(paint: Bag, matte: Bag): void {
  // The skids: long tubes with their front ends bent up, on two bowed legs.
  for (const s of [1, -1]) {
    matte.rod([[s * 1.08, 0.055, -1.75], [s * 1.08, 0.055, 0], [s * 1.08, 0.055, 1.75], [s * 1.08, 0.12, 2.1], [s * 1.07, 0.38, 2.42]], 0.048, INK, 26, 8);
    for (const z of [0.98, -0.82]) matte.rod([[s * 1.08, 0.06, z], [s * 1.05, 0.2, z], [s * 0.8, 0.52, z], [s * 0.35, 0.63, z], [0, 0.65, z]], 0.042, INK, 14, 8);
    // The step riders stand on, with a rough top.
    matte.box(0.17, 0.02, 1.15, s * 1.08, 0.115, -0.25, 0x2b3036);
    for (let k = 0; k < 6; k++) matte.box(0.17, 0.014, 0.03, s * 1.08, 0.13, -0.75 + k * 0.2, STEEL);
  }
  // The tail: stabiliser, fins, the guard under the tail rotor.
  paint.add(fin([[-4.72, 0], [-5.17, 0], [-5.17, 0.02], [-4.72, 0.05]], 2.56, 0, 0.012, paint.how).translate(0, 1.98, 0), GRAPHITE);
  for (const s of [1, -1]) paint.add(fin([[-4.68, 1.82], [-5.12, 1.76], [-5.3, 2.22], [-4.98, 2.26]], 0.045, s * 1.29, 0.02, paint.how), NEON);
  paint.add(fin([[-6.35, 2.1], [-6.98, 2.1], [-7.62, 3.12], [-7.2, 3.14]], 0.1, 0, 0.035, paint.how), SNOW);
  paint.add(fin([[-6.45, 1.98], [-6.95, 1.98], [-7.28, 1.22], [-7.0, 1.2]], 0.09, 0, 0.03, paint.how), GRAPHITE);
  matte.rod([[0, 1.24, -7.02], [0, 1.1, -7.2], [0, 1.12, -7.55]], 0.018, INK, 6, 6);
  // Mast, swash plate and the star that carries the blades.
  matte.add(new THREE.CylinderGeometry(0.2, 0.34, 0.2, matte.sides(18)).translate(0, 2.82, 0), INK);
  matte.add(new THREE.CylinderGeometry(0.075, 0.085, 0.5, matte.sides(12)).translate(0, 2.98, 0), STEEL);
  matte.add(new THREE.CylinderGeometry(0.19, 0.19, 0.05, matte.sides(16)).translate(0, 2.98, 0), STEEL);
  for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2; matte.rod([[Math.sin(a) * 0.2, 2.8, Math.cos(a) * 0.2], [Math.sin(a) * 0.18, 3.0, Math.cos(a) * 0.18]], 0.014, STEEL, 1, 5); }
  // Exhaust, air intakes, aerials.
  matte.add(new THREE.CylinderGeometry(0.17, 0.15, 0.5, matte.sides(16), 1, true).rotateX(Math.PI / 2 + 0.34).translate(0, 2.66, -2.45), 0x6f665d);
  matte.add(new THREE.CircleGeometry(0.155, matte.sides(16)).rotateY(Math.PI).rotateX(0.34).translate(0, 2.72, -2.62), 0x08090a);
  for (const s of [1, -1]) {
    matte.add(matte.ball(1, 12, 8).scale(0.05, 0.15, 0.3).translate(s * 0.53, 2.48, 0.05), 0x0a0b0d);
    for (let k = 0; k < 4; k++) matte.box(0.02, 0.012, 0.52, s * 0.575, 2.4 + k * 0.05, 0.05, STEEL);
  }
  matte.rod([[0, 2.18, -3.6], [0, 2.5, -3.85]], 0.012, SNOW, 2, 5);
  matte.rod([[0, 0.62, 0.3], [0, 0.38, 0.12]], 0.012, INK, 2, 5);
  // Wire cutters on the nose post, the lamp under it.
  matte.rod([[0, 2.12, 1.66], [0, 2.34, 1.52]], 0.014, INK, 2, 5);
  matte.add(new THREE.CylinderGeometry(0.1, 0.07, 0.1, matte.sides(14)).rotateX(Math.PI / 2 - 0.3).translate(0, 0.66, 2.32), INK);
  // Wipers.
  for (const s of [1, -1]) matte.rod([[s * 0.1, 1.42, 2.83], [s * 0.42, 1.55, 2.6]], 0.009, INK, 3, 4);

  // --- Inside ---
  const floor = 0.81;
  matte.box(1.55, 0.04, 2.75, 0, floor - 0.02, 0.38, 0x6a727b);
  for (let k = 0; k < 9; k++) matte.box(1.45, 0.008, 0.02, 0, floor + 0.004, -0.9 + k * 0.17, 0x8e96a0);
  // The bulkhead behind the bench, quilted.
  const rim = pick(matte.how, 40, 28, 16), wall = new THREE.Shape(Array.from({ length: rim }, (_, k) => { const p = skin(HULL, -1, (k / rim) * Math.PI * 2, new THREE.Vector3()); return new THREE.Vector2(p.x * 0.97, 1.4 + (p.y - 1.4) * 0.97); }));
  matte.add(new THREE.ShapeGeometry(wall).translate(0, 0, -1.0), 0x3a4048);
  // (only their front halves show)
  if (matte.how !== 'far') for (let k = 0; k < 4; k++) for (let j = 0; j < 3; j++) matte.add(new THREE.SphereGeometry(1, matte.sides(8), matte.how === 'fine' ? 5 : 2, 0, Math.PI * 2, 0, matte.how === 'fine' ? Math.PI : Math.PI / 2).rotateX(matte.how === 'fine' ? 0 : Math.PI / 2).scale(0.19, 0.19, 0.03).translate(-0.61 + k * 0.405, 1.0 + j * 0.42, -1.0), 0x464d56);
  const seat = (x: number, z: number, w: number, tall: number): void => {
    matte.box(w, 0.1, 0.46, x, floor + 0.32, z + 0.05, SEAT, new THREE.Euler(-0.06, 0, 0));
    matte.box(w * 0.9, 0.24, 0.36, x, floor + 0.14, z + 0.03, 0x30353b);
    matte.box(w, tall, 0.09, x, floor + 0.34 + tall / 2, z - 0.22, SEAT, new THREE.Euler(-0.14, 0, 0));
    matte.box(w * 0.55, 0.17, 0.08, x, floor + 0.46 + tall, z - 0.3, 0x444b53, new THREE.Euler(-0.1, 0, 0));
    for (const s of [1, -1]) matte.box(0.045, tall * 0.98, 0.012, x + s * w * 0.24, floor + 0.35 + tall / 2, z - 0.165, 0x2fae1c, new THREE.Euler(-0.14, 0, 0));
  };
  for (const s of SEATS) seat(s.x, s.z, s.z > 0 ? 0.48 : 0.385, 0.56);
  seat(-0.42, 0.72, 0.48, 0.6);
  // The instruments: hood, two bright screens, the centre stalk, stick and lever.
  matte.box(1.15, 0.26, 0.2, 0, 1.18, 1.94, INK, new THREE.Euler(-0.3, 0, 0));
  matte.box(1.24, 0.04, 0.34, 0, 1.33, 1.98, 0x0c0d0f, new THREE.Euler(0.12, 0, 0));
  matte.box(0.26, 0.42, 0.34, 0, 0.94, 1.86, INK);
  for (const x of [-0.42, -0.12, 0.2]) matte.box(0.24, 0.16, 0.012, x, 1.185, 1.832, 0x2c5f78, new THREE.Euler(-0.3, 0, 0));
  matte.rod([[-0.42, floor, 1.28], [-0.42, 1.05, 1.2], [-0.42, 1.24, 1.16]], 0.017, INK, 6, 6);
  matte.rod([[-0.12, floor + 0.12, 0.55], [-0.14, 1.12, 0.98]], 0.018, INK, 3, 6);
  // Grab handles beside the doors and along the roof.
  for (const s of [1, -1]) {
    matte.rod([[s * 0.82, 1.45, 0.62], [s * 0.76, 1.55, 0.62], [s * 0.76, 1.8, 0.62], [s * 0.8, 1.9, 0.62]], 0.014, 0xd8a800, 8, 6);
    matte.rod([[s * 0.6, 2.14, 0.35], [s * 0.6, 2.06, 0.25], [s * 0.6, 2.06, -0.65], [s * 0.6, 2.14, -0.75]], 0.013, 0xd8a800, 10, 6);
  }
  layPilot(matte);
  layBasket(matte);
}

/** The pilot, at the controls: helmet with a dark visor, jacket, gloves. */
function layPilot(bag: Bag): void {
  const x = -0.42, z = 0.68, coat = 0x2c3b2a, dark = 0x15171a;
  bag.add(new THREE.CapsuleGeometry(0.17, 0.3, pick(bag.how, 5, 3, 1), bag.sides(12)).scale(1.15, 1, 0.8).translate(x, 1.38, z - 0.04), coat);
  bag.add(bag.ball(0.145, 16, 12).scale(0.95, 1.04, 1.08).translate(x, 1.79, z + 0.04), SNOW);
  bag.add(bag.ball(0.147, 16, 8, 0, Math.PI, 1.05, 0.85).scale(0.96, 1.04, 1.1).translate(x, 1.79, z + 0.045), 0x0a0c10);
  bag.add(bag.ball(0.07, 8, 6).translate(x, 1.69, z + 0.13), 0xc79a78);
  bag.box(0.31, 0.04, 0.3, x, 1.9, z + 0.02, NEON);
  for (const s of [1, -1]) {
    const hand: [number, number, number] = s > 0 ? [x + 0.29, 1.12, z + 0.3] : [x, 1.24, z + 0.48];
    bag.rod([[x + s * 0.2, 1.54, z - 0.02], [x + s * 0.28, 1.3, z + 0.1], hand], 0.055, coat, 7, 7);
    if (bag.how !== 'far') bag.add(bag.ball(0.055, 8, 6).translate(...hand), dark);
    bag.rod([[x + s * 0.09, 1.16, z + 0.02], [x + s * 0.11, 1.2, z + 0.45], [x + s * 0.12, 0.84, z + 0.78]], 0.078, 0x23272c, 9, 7);
    bag.box(0.1, 0.1, 0.26, x + s * 0.12, 0.8, z + 0.86, dark);
  }
}

/** The basket on the left side with the crew's spare boards in it. */
function layBasket(bag: Bag): void {
  const x = 1.22, y0 = 0.62, y1 = 0.92, z0 = -1.35, z1 = 0.75;
  for (const y of [y0, y1]) for (const dx of [-0.17, 0.17]) bag.rod([[x + dx, y, z0], [x + dx, y, z1]], 0.013, STEEL, 1, 5);
  for (let k = 0; k <= 7; k++) { const z = z0 + ((z1 - z0) * k) / 7; bag.rod([[x - 0.17, y1, z], [x - 0.17, y0, z], [x + 0.17, y0, z], [x + 0.17, y1, z]], 0.008, STEEL, 9, 4); }
  for (const z of [-0.82, 0.4]) bag.rod([[x - 0.17, y0, z], [0.85, 0.7, z]], 0.018, INK, 1, 5);
  [0xff4b1f, 0x1fb6ff, 0xffd21f].forEach((c, k) => {
    const board = new THREE.Shape(), l = 0.77, w = 0.13;
    board.absarc(-l + w, 0, w, Math.PI / 2, -Math.PI / 2, false); board.absarc(l - w, 0, w, -Math.PI / 2, Math.PI / 2, false);
    bag.add(new THREE.ExtrudeGeometry(board, { depth: 0.012, bevelEnabled: false, curveSegments: pick(bag.how, 8, 4, 1) }).rotateY(Math.PI / 2).translate(x - 0.09 + k * 0.085, y0 + 0.2, -0.3 + k * 0.05), c);
  });
}

/** One rotor blade reaching along +z from the hub: thin, a little twisted, its tip bright. */
function blade(length: number, chord: number, root: number, hex: number, tip: number): Bag {
  const bag = new Bag(), steps = 10, c = new THREE.Color(), n = new THREE.Vector3();
  const at = (k: number, side: number, lift: number, out: THREE.Vector3): THREE.Vector3 => {
    const f = k / steps, r = root + (length - root) * f, w = chord * (f < 0.08 ? 0.45 + 6.9 * f : f > 0.97 ? 0.7 : 1), twist = 0.16 * (1 - f) + 0.03;
    const x = side * w * 0.5;
    return out.set(x * Math.cos(twist), lift * chord * 0.045 + x * Math.sin(twist), r);
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), e = new THREE.Vector3();
  for (let k = 0; k < steps; k++) {
    c.set(k >= steps - 1 ? tip : hex);
    for (const [s0, s1, l0, l1, up] of [[-1, 0.3, 0, 1, 1], [0.3, 1, 1, 0, 1], [-1, 0.3, 0, -1, -1], [0.3, 1, -1, 0, -1]] as const) {
      at(k, s0, l0, a); at(k, s1, l1, b); at(k + 1, s1, l1, d); at(k + 1, s0, l0, e);
      n.set(0, up, 0);
      const q = up > 0 ? [a, d, b, a, e, d] : [a, b, d, a, d, e];
      for (const v of q) bag.vert(v, n, c, PLAIN.x, PLAIN.y);
    }
  }
  return bag;
}

function rotorGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) {
    // Blades cone up a little under load, and droop at rest (the shader does the rest).
    parts.push(blade(ROTOR.radius, 0.35, 0.55, 0x1c1f23, 0xffe23a).build().rotateY((k / 3) * Math.PI * 2));
    const arm = new Bag().box(0.2, 0.05, 0.62, 0, 0, 0.36, STEEL).box(0.12, 0.09, 0.22, 0, 0, 0.6, INK);
    parts.push(arm.build().rotateY((k / 3) * Math.PI * 2));
  }
  parts.push(new Bag().add(new THREE.CylinderGeometry(0.12, 0.17, 0.12, 14), INK).add(new THREE.SphereGeometry(0.11, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.06, 0), STEEL).build());
  return mergeGeometries(parts)!;
}
const TAIL_R = 0.93;
function tailRotorGeometry(): THREE.BufferGeometry {
  const parts = [0, 1].map((k) => blade(TAIL_R, 0.18, 0.1, 0xe8ecef, 0xe0261c).build().rotateY(k * Math.PI));
  parts.push(new Bag().add(new THREE.CylinderGeometry(0.06, 0.09, 0.2, 10), STEEL).build());
  return mergeGeometries(parts)!.rotateZ(Math.PI / 2);
}

/**
 * The paint job: graphite over black, a green blaze running back from the nose and up the tail, the
 * game's name on the boom. Left side in the upper half, right side in the lower.
 */
function livery(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const W = 2048, H = 1024, canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d')!, tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mx = W / U_SPAN, my = H / 2 / V_SPAN;
  const draw = (): void => {
    for (const left of [true, false]) {
      g.save();
      g.beginPath(); g.rect(0, left ? 0 : H / 2, W, H / 2); g.clip();
      const X = (z: number): number => paintU(left, z) * W, Y = (y: number): number => (left ? H / 2 : H) - (y - V0) * my;
      const curve = (first: readonly [number, number], ...rest: (readonly number[])[]): void => {
        g.beginPath(); g.moveTo(X(first[0]), Y(first[1]));
        for (const r of rest) r.length === 2 ? g.lineTo(X(r[0]!), Y(r[1]!)) : g.bezierCurveTo(X(r[0]!), Y(r[1]!), X(r[2]!), Y(r[3]!), X(r[4]!), Y(r[5]!));
        g.closePath();
      };
      const base = g.createLinearGradient(0, Y(2.9), 0, Y(0.6));
      base.addColorStop(0, '#3a424c'); base.addColorStop(0.45, '#262c34'); base.addColorStop(1, '#12151a');
      g.fillStyle = base; g.fillRect(0, 0, W, H);
      // White sweeps up from the belly behind the cabin into the tail.
      g.fillStyle = '#eef3f7';
      curve([-0.7, 0.4], [-2.2, 0.55, -2.9, 1.5, -4.6, 1.86], [-7.7, 1.98], [-7.7, 3], [-6.3, 3], [-5.2, 2.05, -3.4, 2.05, -2.2, 1.3], [-1.6, 0.95, -0.6, 0.7, 0.9, 0.4]);
      g.fill();
      // The blaze.
      g.fillStyle = '#4fe62f';
      curve([3.05, 0.94], [1.6, 0.9, 0.2, 0.86, -1.1, 1.06], [-2.3, 1.26, -3.0, 1.98, -5.6, 2.12], [-5.6, 2.2], [-3.2, 2.12, -2.6, 1.56, -1.2, 1.22], [0.2, 0.98, 1.6, 1.04, 3.05, 1.1]);
      g.fill();
      g.fillStyle = '#b9ff9f';
      curve([2.2, 1.12], [0.6, 1.02, -0.4, 1.1, -1.4, 1.36], [-2.5, 1.7, -2.9, 2.06, -4.2, 2.17], [-2.9, 2.1, -2.5, 1.76, -1.4, 1.4], [-0.4, 1.13, 0.6, 1.05, 2.2, 1.14]);
      g.fill();
      // Panel lines, rivets, the outline of the doors.
      g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = 2.5;
      const line = (...pts: [number, number][]): void => { g.beginPath(); pts.forEach(([z, y], i) => (i ? g.lineTo(X(z), Y(y)) : g.moveTo(X(z), Y(y)))); g.stroke(); };
      line([DOOR.front + 0.05, 0.7], [DOOR.front + 0.05, 2.15]); line([FRONT_DOOR.front + 0.03, 0.75], [FRONT_DOOR.front + 0.03, 1.4]);
      line([-1.55, 0.7], [-1.55, 2.25]); line([-3.3, 1.45], [-3.3, 2.2]); line([0.4, 2.3], [0.4, 2.7]); line([-0.95, 2.3], [-0.95, 2.8]); line([-1.75, 2.25], [-1.75, 2.7]);
      line([0.9, 2.31], [-3, 2.26]); line([-1.6, 1.2], [-2.3, 1.3], [-2.3, 1.85], [-1.6, 1.85], [-1.6, 1.2]);
      g.fillStyle = 'rgba(255,255,255,.16)';
      for (let z = -6.8; z < -1.6; z += 0.12) for (const y of [2.12, z < -3.3 ? 1.93 : 1.5]) g.fillRect(X(z), Y(y), 2, 2);
      // Rails the doors slide on.
      g.strokeStyle = 'rgba(190,200,210,.85)'; g.lineWidth = 4; line([-1.02, 1.3], [-2.55, 1.3]);
      // Vents of the engine.
      g.fillStyle = 'rgba(0,0,0,.6)'; for (let k = 0; k < 7; k++) g.fillRect(X(-1.2 - k * 0.07) - 3, Y(2.62), 6, 0.2 * my);
      // Handles.
      g.fillStyle = '#c9d2da'; for (const z of [DOOR.front - 0.3, FRONT_DOOR.back + 0.14]) g.fillRect(X(z) - 13, Y(1.14), 26, 7);
      const word = (text: string, z: number, y: number, high: number, colour: string, wide: number, lean = 0): void => {
        g.save(); g.translate(X(z), Y(y)); g.rotate(lean * (left ? 1 : -1)); g.scale(mx / my, 1);
        g.font = `${high * my}px Anton, Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = colour;
        g.fillText(text, 0, 0, (wide * mx) / (mx / my)); g.restore();
      };
      word('SNOWBOARD PRO XR', -5.05, 2.03, 0.19, '#14181d', 2.1, 0.02);
      word('PRO XR', -0.2, 1.0, 0.3, '#ffffff', 1.1);
      word('N1 HELI CREW', -1.25, 2.5, 0.1, '#dfe7ee', 1);
      g.restore();
    }
    g.fillStyle = '#fff'; g.fillRect(0, 0, 20, 14);
    tex.needsUpdate = true;
  };
  draw();
  // The game's letters may still be on their way.
  void document.fonts?.load('40px Anton').then((f) => { if (f.length) draw(); }, () => undefined);
  return tex;
}

/** Sky and snow mirrored in paint and glass, from the light that is there: no environment map to load. */
function mirror(m: THREE.MeshStandardMaterial, low: number, high: number, glow = false): void {
  m.onBeforeCompile = (sh) => {
    if (glow) sh.uniforms.uGlow = NIGHT_GLOW;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${glow ? 'uniform float uGlow;' : ''}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_HEMI_LIGHTS > 0
        {
          vec3 r = reflect(-geometryViewDir, normal), up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float h = dot(r, up), face = clamp(dot(geometryViewDir, normal), 0.0, 1.0), f = mix(${low.toFixed(2)}, ${high.toFixed(2)}, pow(1.0 - face, 4.0));
          vec3 sky = mix(hemisphereLights[0].groundColor * 0.55, hemisphereLights[0].skyColor * mix(1.25, 0.6, smoothstep(0.0, 0.8, h)), smoothstep(-0.06, 0.05, h));
          reflectedLight.indirectSpecular += sky * f;
          ${m.transparent ? 'diffuseColor.a = min(1.0, diffuseColor.a + f * 0.8);' : ''}
        }
        #endif`)
      // The green in the paint glows at night like the edge of the board.
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${glow ? 'totalEmissiveRadiance += diffuseColor.rgb * uGlow * smoothstep(0.25, 0.6, diffuseColor.g - diffuseColor.r) * 1.6;' : ''}`);
  };
  m.customProgramCacheKey = () => `heli ${low} ${high} ${glow}`;
}

/** The turning blades as the eye sees them: a thin disc with a smear behind each blade. */
function blurMaterial(blades: number, inner: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTurn: { value: 0 }, uShow: { value: 0 }, uLight: { value: new THREE.Color(0.1, 0.11, 0.13) } }]),
    vertexShader: `#include <common>
      #include <fog_pars_vertex>
      varying vec2 vP;
      void main() { vP = uv; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <fog_pars_fragment>
      uniform float uTurn, uShow; uniform vec3 uLight; varying vec2 vP;
      void main() {
        float r = length(vP), a = atan(vP.x, vP.y) / 6.2831853 * ${blades.toFixed(1)} - uTurn * ${blades.toFixed(1)} / 6.2831853;
        // (Both sides of a blade meet at the same value: a step there is a ruled line across the sky.)
        float back = fract(-a), smear = exp(-back * 5.0) + exp(-(1.0 - back) * 13.0);
        float edge = smoothstep(1.0, 0.985, r) * smoothstep(${inner.toFixed(2)}, ${(inner + 0.06).toFixed(2)}, r), tip = smoothstep(0.955, 0.965, r);
        gl_FragColor = vec4(mix(uLight, vec3(0.95, 0.8, 0.15) * (0.25 + uLight * 3.0), tip), uShow * edge * (0.09 + 0.36 * smear) * mix(1.25, 0.75, r));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
  });
}

/** Lamps: soft round glows that always face the eye. x, y, z, size (m), colour, how it blinks. */
const LAMPS: readonly (readonly [number, number, number, number, number, 'steady' | 'beacon' | 'landing' | 'cabin'])[] = [
  [1.31, 2.06, -4.9, 0.34, 0xff2a1c, 'steady'], [-1.31, 2.06, -4.9, 0.34, 0x24ff5a, 'steady'], [0, 3.17, -7.5, 0.3, 0xffffff, 'steady'],
  [0, 2.84, -1.35, 0.55, 0xff3a22, 'beacon'], [0, 0.62, 2.42, 0.85, 0xfff2d8, 'landing'], [0, 2.12, -0.25, 0.5, 0xffd9a0, 'cabin'],
];

function lampGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), at: number[] = [], corner: number[] = [], col: number[] = [], kind: number[] = [], c = new THREE.Color();
  LAMPS.forEach(([x, y, z, size, hex, k]) => {
    c.set(hex);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
      at.push(x, y, z); corner.push(u, v, size); col.push(c.r, c.g, c.b); kind.push(['steady', 'beacon', 'landing', 'cabin'].indexOf(k));
    }
  });
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 3));
  g.setAttribute('aColour', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  return g;
}

/** What every helicopter in the world shares: built once, on first use. */
interface Shapes {
  body: THREE.BufferGeometry; matte: THREE.BufferGeometry; glass: THREE.BufferGeometry;
  door: THREE.BufferGeometry; doorGlass: THREE.BufferGeometry; doorRight: THREE.BufferGeometry; doorRightGlass: THREE.BufferGeometry;
  /** The hull and its glass with the shut doors in them, two meshes less to draw for each: none, the left, the right, both. */
  hulls: THREE.BufferGeometry[]; panes: THREE.BufferGeometry[];
}
interface Turning {
  rotor: THREE.BufferGeometry; tail: THREE.BufferGeometry; disc: THREE.BufferGeometry; tailDisc: THREE.BufferGeometry; lamps: THREE.BufferGeometry;
}
interface Looks {
  paint: THREE.MeshStandardMaterial; dull: THREE.MeshStandardMaterial; pane: THREE.MeshStandardMaterial;
}
type Kit = Shapes & Turning & Looks;
const kits = new Map<Detail, Kit>();
function kit(how: Detail): Kit {
  const had = kits.get(how);
  if (had) return had;
  const bags: Record<Kind, Bag> = { hull: new Bag(how), glass: new Bag(how), door: new Bag(how), doorGlass: new Bag(how), doorRight: new Bag(how), doorRightGlass: new Bag(how) };
  const matte = new Bag(how);
  layHull(bags, how);
  layCowl(bags.hull);
  layParts(bags.hull, matte);
  const made: Kit = how === 'far' ? { ...kit('light'), ...shapes(bags, matte) } : { ...looks(), ...shapes(bags, matte), ...turning(how) };
  kits.set(how, made);
  return made;
}

/** The bags closed, and the hull and its glass once more for each pair of shut doors. */
function shapes(bags: Record<Kind, Bag>, matte: Bag): Shapes {
  const made: Shapes = { body: bags.hull.build(), matte: matte.build(), glass: bags.glass.build(), door: bags.door.build(), doorGlass: bags.doorGlass.build(), doorRight: bags.doorRight.build(), doorRightGlass: bags.doorRightGlass.build(), hulls: [], panes: [] };
  for (let m = 0; m < 4; m++) {
    made.hulls.push(m ? mergeGeometries([made.body, ...(m & 1 ? [made.door] : []), ...(m & 2 ? [made.doorRight] : [])]) : made.body);
    made.panes.push(m ? mergeGeometries([made.glass, ...(m & 1 ? [made.doorGlass] : []), ...(m & 2 ? [made.doorRightGlass] : [])]) : made.glass);
  }
  return made;
}

function looks(): Looks {
  const paint = new THREE.MeshStandardMaterial({ vertexColors: true, map: livery(), roughness: 0.32, metalness: 0 });
  const dull = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, side: THREE.DoubleSide });
  const pane = new THREE.MeshStandardMaterial({ color: 0x0d1418, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide });
  mirror(paint, 0.09, 0.7, true);
  mirror(pane, 0.1, 0.95);
  return { paint, dull, pane };
}

function turning(how: Detail): Turning {
  const cone = (r: number, inner: number, rise: number): THREE.BufferGeometry => {
    const g = new THREE.RingGeometry(inner, r, how === 'fine' ? 72 : 40, 1).rotateX(-Math.PI / 2), p = g.getAttribute('position'), uv = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) { uv.setXY(i, p.getX(i) / r, p.getZ(i) / r); p.setY(i, Math.hypot(p.getX(i), p.getZ(i)) * rise); }
    return g;
  };
  return { rotor: rotorGeometry(), tail: tailRotorGeometry(), disc: cone(ROTOR.radius, 0.5, 0.035), tailDisc: cone(TAIL_R, 0.08, 0).rotateZ(Math.PI / 2), lamps: lampGeometry() };
}

/** From here on (m) the light build is drawn with a few big shapes, and back again a little nearer. */
const FAR_OFF = 34, BACK = 6;

/** Radians a second at full power: 394 turns a minute; the tail turns five times as fast. */
const FULL = 41;

export class HeliModel {
  readonly root = new THREE.Group();
  /** 0 = standing still, 1 = flying: the rotors' speed. They follow what you set at once. */
  power = 0;
  /** 0 = shut, 1 = slid open: the left cabin door, and the right one. */
  door = 0;
  doorRight = 0;
  private readonly rotor: THREE.Mesh;
  private readonly tail: THREE.Mesh;
  private readonly disc: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly tailDisc: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly doors: readonly THREE.Group[];
  private readonly hull: THREE.Mesh;
  private readonly glass: THREE.Mesh;
  private readonly inner: THREE.Mesh;
  private far = false;
  private readonly lamps: THREE.ShaderMaterial;
  private turn = 0;
  private tailTurn = 0;
  private smear = 0;
  private time = 0;

  /** `fine`: the desktop's build; the headset and phones get a lighter one of the same shape. */
  constructor(private readonly fine = true, shadows = fine) {
    const k = kit(fine ? 'fine' : 'light'), mesh = (g: THREE.BufferGeometry, m: THREE.Material, shadow = shadows): THREE.Mesh => {
      const out = new THREE.Mesh(g, m);
      out.castShadow = shadow; out.receiveShadow = shadow;
      return out;
    };
    const slider = (g: THREE.BufferGeometry, pane: THREE.BufferGeometry): THREE.Group => new THREE.Group().add(mesh(g, k.paint), this.glazed(mesh(pane, k.pane, false)));
    this.doors = [slider(k.door, k.doorGlass), slider(k.doorRight, k.doorRightGlass)];
    this.rotor = mesh(k.rotor, k.dull);
    this.rotor.position.set(0, ROTOR.y, ROTOR.z);
    this.tail = mesh(k.tail, k.dull, false);
    this.tail.position.set(-0.27, 2.06, -6.86);
    const disc = (g: THREE.BufferGeometry, blades: number, inner: number, at: THREE.Vector3): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> => {
      const out = new THREE.Mesh(g, blurMaterial(blades, inner));
      out.position.copy(at); out.renderOrder = 4; out.visible = false;
      return out;
    };
    this.disc = disc(k.disc, 3, 0.1, this.rotor.position);
    this.tailDisc = disc(k.tailDisc, 2, 0.08, this.tail.position);
    this.lamps = new THREE.ShaderMaterial({
      uniforms: { uNight: { value: 0 }, uBeat: { value: 0 }, uPower: { value: 0 } },
      vertexShader: `attribute vec3 aCorner, aColour; attribute float aKind; uniform float uNight, uBeat, uPower; varying vec2 vC; varying vec3 vCol;
        void main() {
          vC = aCorner.xy;
          float on = aKind < 0.5 ? 0.35 + 0.65 * uNight : aKind < 1.5 ? uBeat * uPower : aKind < 2.5 ? uPower * (0.35 + 0.65 * uNight) : uNight * 0.8;
          vCol = aColour * on;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // Toward the eye by its own size, so the hull behind it does not cut it.
          mv.xyz += normalize(-mv.xyz) * aCorner.z * 0.35;
          mv.xy += aCorner.xy * aCorner.z * (0.55 + 0.45 * uNight);
          gl_Position = on > 0.01 ? projectionMatrix * mv : vec4(0.0, 0.0, 2.0, 1.0);
        }`,
      fragmentShader: `varying vec2 vC; varying vec3 vCol; void main() { float r = length(vC); if (r > 1.0) discard; float a = pow(1.0 - r, 3.0) + 1.6 * smoothstep(0.16, 0.06, r); gl_FragColor = vec4(vCol * a, 1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    });
    const lamps = new THREE.Mesh(k.lamps, this.lamps);
    lamps.frustumCulled = false; lamps.renderOrder = 6;
    this.hull = mesh(k.body, k.paint); this.glass = this.glazed(mesh(k.glass, k.pane, false));
    this.inner = mesh(k.matte, k.dull);
    if (!fine) kit('far'); // (made now, not in the ride)
    this.root.add(this.hull, this.inner, this.glass, ...this.doors, this.rotor, this.tail, this.disc, this.tailDisc, lamps);
  }

  private glazed(m: THREE.Mesh): THREE.Mesh { m.renderOrder = 3; m.receiveShadow = false; return m; }

  /** 0 = day, 1 = night: the lamps, and how light the whirling blades look. */
  setNight(k: number): void {
    this.lamps.uniforms.uNight!.value = k;
    for (const d of [this.disc, this.tailDisc]) (d.material.uniforms.uLight!.value as THREE.Color).setRGB(0.1, 0.11, 0.13).multiplyScalar(1 - 0.75 * k);
  }

  /** Once a frame. off: how far it is from whoever looks (m). */
  update(dt: number, off = 0): void {
    this.time += dt;
    const w = FULL * this.power;
    this.turn = (this.turn + w * dt) % (Math.PI * 2);
    this.tailTurn = (this.tailTurn + w * 5 * dt) % (Math.PI * 2);
    // The smear is drawn slower than the blades: at their true speed 60 pictures a second show a flicker.
    this.smear = (this.smear + Math.min(w, 13) * dt) % (Math.PI * 2);
    const blur = smooth(0.18, 0.5, this.power);
    this.rotor.rotation.y = this.turn;
    this.tail.rotation.x = this.tailTurn;
    // Blades that stand still hang down a little; under load they cone up. A squash of the mesh does it well enough.
    // (The light build draws the blades or their smear, never both.)
    this.rotor.visible = this.tail.visible = blur < (this.fine ? 0.98 : 0.4);
    this.disc.visible = this.tailDisc.visible = blur > (this.fine ? 0.01 : 0.4);
    this.disc.material.uniforms.uShow!.value = blur; this.disc.material.uniforms.uTurn!.value = this.smear;
    this.tailDisc.material.uniforms.uShow!.value = blur; this.tailDisc.material.uniforms.uTurn!.value = this.smear * 1.7;
    this.lamps.uniforms.uBeat!.value = Math.max(0, 1 - ((this.time * 0.9) % 1) * 5);
    this.lamps.uniforms.uPower!.value = Math.min(1, this.power * 2);
    const shut = (this.door < 1e-3 ? 1 : 0) | (this.doorRight < 1e-3 ? 2 : 0), far = !this.fine && off > (this.far ? FAR_OFF - BACK : FAR_OFF), k = kit(this.fine ? 'fine' : far ? 'far' : 'light');
    if (far !== this.far) {
      this.far = far;
      this.inner.geometry = k.matte;
      [[k.door, k.doorGlass], [k.doorRight, k.doorRightGlass]].forEach((g, i) => g.forEach((shape, j) => { (this.doors[i]!.children[j] as THREE.Mesh).geometry = shape!; }));
    }
    this.hull.geometry = k.hulls[shut]!;
    this.glass.geometry = k.panes[shut]!;
    this.doors[0]!.visible = !(shut & 1); this.doors[1]!.visible = !(shut & 2);
    for (const [i, open] of [this.door, this.doorRight].entries()) {
      const d = this.doors[i]!, side = i === 0 ? 1 : -1;
      // Out of its frame first, then back along the rail; the hull narrows there, so it swings in a little.
      d.position.set(side * (0.085 * smooth(0, 0.16, open)), 0, -SLIDE * smooth(0.1, 1, open));
      d.rotation.y = 0;
    }
  }
}
