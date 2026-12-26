import * as THREE from 'three';
import { Bag as Shapes, PLAIN, pick as by, type Detail } from '../render/Shapes';

/**
 * The snowmobile's shape: a mountain sled in the size of a Ski-Doo Summit 165 (3.3 m long, 1 m wide,
 * 1.3 m high, skis 86 cm apart), built once per level of detail as ONE geometry with everything in it.
 * What moves is told to the vertex shader (SledFleet) by two numbers with every vertex, so any number
 * of sleds, each steering, sinking on its springs and turning its track, is one draw.
 *
 * Metres, in the sled's own frame: it stands on the snow at y = 0, +z ahead, +x its left.
 */

/** How a vertex moves: with the body on its springs, with a ski, with the handlebar, with the track. */
export const Move = { body: 0, skiLeft: 1, skiRight: 2, bar: 3, track: 4 } as const;
type MoveKind = (typeof Move)[keyof typeof Move];

/** The skis turn about their spindles, the bar about its post. */
export const SKI_X = 0.43, SPINDLE_Z = 0.98;
export const BAR = { y: 1.1, z: 0.13, reach: 0.37, lean: 0.62 } as const;
/** Where whoever drives stands: on the running boards (sole height, how far apart, how far back). */
export const STAND = { y: 0.35, x: 0.335, z: -0.2 } as const;
/** The snowboard lies on the rack behind the seat: middle of the board, its nose to the back. */
export const RACK = new THREE.Vector3(0, 0.7, -1.32);
/** From one row of the track's paddles to the next. */
export const PITCH = 0.0889;
export const HEADLIGHT = new THREE.Vector3(0, 0.74, 1.2), TAILLIGHT = new THREE.Vector3(0, 0.56, -1.66);
/** Solid for whoever meets it: half width, half length, height. */
export const BODY = { hw: 0.5, hd: 1.55, top: 1.3 } as const;

const INK = 0x101216, PLASTIC = 0x1b1e23, RUBBER = 0x15171a, STEEL = 0x8f979f, ALU = 0xb9c0c7, DARK_ALU = 0x4a5057, VINYL = 0x23262b, SPRING = 0x4fe62f, PAINT = 0xffffff;

/** The paint job's picture: the left side above, the right side below it, the top of the hood under both. */
const Z0 = -1.75, Z_SPAN = 3.3, Y0 = 0.28, Y_SPAN = 0.8, X_SPAN = 0.84;
export const LIVERY = { z0: Z0, zSpan: Z_SPAN, y0: Y0, ySpan: Y_SPAN, xSpan: X_SPAN } as const;
const uOf = (left: boolean, z: number): number => (left ? 1 - (z - Z0) / Z_SPAN : (z - Z0) / Z_SPAN);
const vSide = (left: boolean, y: number): number => (left ? 2 / 3 : 1 / 3) + Math.min(0.995, Math.max(0.005, (y - Y0) / Y_SPAN)) / 3;
const vTop = (x: number): number => Math.min(0.995, Math.max(0.005, 0.5 + x / X_SPAN)) / 3;
const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), n0 = new THREE.Vector3();
type P3 = readonly [number, number, number];

/** How much of the body's travel on its springs a point takes part in. */
type Share = (p: THREE.Vector3) => number;
/** The machines' bag of triangles, each vertex also with its gloss and how it moves. */
class Bag extends Shapes {
  /** kind, gloss (0 rubber .. 1 polished); and what the kind needs: springs' share, or the track's way (y, z). */
  readonly moves: number[] = []; readonly way: number[] = [];
  private kind: MoveKind = Move.body;
  private gloss = 0.3;
  private ty = 1;
  private tz = 0;
  private share: Share | undefined;

  /** What comes next moves like this. `spring`: how much of the body's travel it takes part in. */
  move(kind: MoveKind, spring = 1): this { this.kind = kind; this.ty = spring; this.tz = 0; return this; }
  along(y: number, z: number): this { this.kind = Move.track; this.ty = y; this.tz = z; return this; }
  shine(gloss: number): this { this.gloss = gloss; return this; }

  override vert(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, u = PLAIN.x, v = PLAIN.y): void {
    super.vert(p, n, c, u, v);
    this.moves.push(this.kind, this.gloss); this.way.push(this.share ? this.share(p) : this.ty, this.tz);
  }

  /** A box; `turn` about its own middle. */
  block(w: number, h: number, d: number, at: P3, hex: number, turn?: THREE.Euler): this { return this.box(w, h, d, ...at, hex, turn); }

  /** A rod between what stays on the snow and what rides on the springs. */
  link(points: readonly P3[], r: number, hex: number, share: Share, sides = 7): this {
    this.share = share;
    this.rod(points, r, hex, 1, sides);
    this.share = undefined;
    return this;
  }
  springs(g: THREE.BufferGeometry, hex: number, share: Share): this {
    this.share = share; this.add(g, hex); this.share = undefined;
    return this;
  }

  /** Rubber or metal turning about x. */
  wheel(r: number, wide: number, at: P3, hex: number, sides = 20): this {
    return this.add(new THREE.CylinderGeometry(r, r, wide, by(this.how, sides, 10, 6)).rotateZ(Math.PI / 2).translate(...at), hex);
  }

  /** A flat outline in (z, y), `thick` across, its middle at x, edges broken by `bevel`. */
  plate(outline: readonly (readonly [number, number])[], thick: number, x: number, bevel: number, hex: number): this {
    const s = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(-z, y))), b = this.how === 'far' ? 0 : bevel;
    const g = new THREE.ExtrudeGeometry(s, { depth: thick - 2 * b, bevelEnabled: b > 0, bevelSize: b, bevelThickness: b, bevelOffset: -b, bevelSegments: this.how === 'fine' ? 2 : 1, curveSegments: 1 });
    return this.add(g.translate(0, 0, -(thick - 2 * b) / 2).rotateY(Math.PI / 2).translate(x, 0, 0), hex);
  }

  override build(): THREE.BufferGeometry {
    // The material shows both sides and turns the light round by which way a triangle is wound: each must be wound as its normals say.
    const a = p0, b = p1, c = p2, { pos, nor } = this;
    for (let i = 0; i < pos.length; i += 9) {
      a.fromArray(pos, i); b.fromArray(pos, i + 3).sub(a); c.fromArray(pos, i + 6).sub(a);
      b.cross(c);
      if (b.x * (nor[i]! + nor[i + 3]! + nor[i + 6]!) + b.y * (nor[i + 1]! + nor[i + 4]! + nor[i + 7]!) + b.z * (nor[i + 2]! + nor[i + 5]! + nor[i + 8]!) >= 0) continue;
      const v = i / 3;
      for (const [list, n] of [[pos, 3], [nor, 3], [this.col, 3], [this.uv, 2], [this.moves, 2], [this.way, 2]] as const) for (let k = 0; k < n; k++) {
        const x = (v + 1) * n + k, y = (v + 2) * n + k, t = list[x]!;
        list[x] = list[y]!; list[y] = t;
      }
    }
    const g = super.build();
    g.setAttribute('aHow', new THREE.Float32BufferAttribute(this.moves, 2));
    g.setAttribute('aWay', new THREE.Float32BufferAttribute(this.way, 2));
    return g;
  }
}

/** z, half width, belly, top, height of the widest line, squareness (2 = round). */
type Table = readonly (readonly [number, number, number, number, number, number])[];
/** The bodywork: a sharp low nose, wide over the footwells, up to the console before the bar. */
const HOOD: Table = [
  [1.42, 0.06, 0.53, 0.58, 0.555, 2.2], [1.36, 0.18, 0.49, 0.635, 0.56, 2.5], [1.2, 0.27, 0.44, 0.735, 0.575, 2.8], [1.0, 0.33, 0.4, 0.83, 0.6, 3],
  [0.78, 0.375, 0.37, 0.905, 0.625, 3.1], [0.55, 0.395, 0.355, 0.96, 0.64, 3.1], [0.34, 0.37, 0.37, 0.985, 0.655, 3], [0.14, 0.28, 0.42, 0.97, 0.68, 2.7], [-0.04, 0.17, 0.5, 0.905, 0.7, 2.5],
];
/** The seat: narrow, tall at the front, a step down to the rack. */
const SEAT: Table = [
  [0.14, 0.09, 0.55, 0.88, 0.7, 2.4], [0.06, 0.12, 0.52, 0.9, 0.7, 2.8], [-0.2, 0.14, 0.52, 0.885, 0.68, 3], [-0.5, 0.155, 0.52, 0.87, 0.68, 3.2], [-0.68, 0.155, 0.52, 0.86, 0.68, 3.2], [-0.78, 0.13, 0.53, 0.8, 0.66, 2.8], [-0.82, 0.08, 0.55, 0.7, 0.62, 2.4],
];

const cut: number[] = [];
/** A section's numbers at z, on a curve through the table that never overshoots. */
function section(t: Table, z: number): number[] {
  let i = 0;
  while (i < t.length - 2 && z < t[i + 1]![0]) i++;
  const a = t[i]!, b = t[i + 1]!, h = b[0] - a[0], f = Math.min(1, Math.max(0, (z - a[0]) / h)), before = t[i - 1], after = t[i + 2];
  for (let k = 1; k < 6; k++) {
    const d = (b[k]! - a[k]!) / h, d0 = before ? (a[k]! - before[k]!) / (a[0] - before[0]) : d, d1 = after ? (after[k]! - b[k]!) / (after[0] - b[0]) : d;
    const m0 = d0 * d <= 0 ? 0 : (2 * d0 * d) / (d0 + d), m1 = d1 * d <= 0 ? 0 : (2 * d1 * d) / (d1 + d), f2 = f * f, f3 = f2 * f;
    cut[k] = (2 * f3 - 3 * f2 + 1) * a[k]! + (f3 - 2 * f2 + f) * h * m0 + (3 * f2 - 2 * f3) * b[k]! + (f3 - f2) * h * m1;
  }
  return cut;
}
/** The skin at z and the angle round it (0 = left, up positive), lifted off by `out`. */
function skin(t: Table, z: number, angle: number, out: number, p: THREE.Vector3, n: THREE.Vector3): void {
  const at = (zz: number, a: number, to: THREE.Vector3): THREE.Vector3 => {
    const [, w, low, high, mid, sq] = section(t, zz) as [number, number, number, number, number, number];
    const c = Math.cos(a), s = Math.sin(a), e = 2 / sq;
    return to.set(w * Math.sign(c) * Math.abs(c) ** e, mid + (s >= 0 ? high - mid : mid - low) * Math.sign(s) * Math.abs(s) ** e, zz);
  };
  at(z, angle, p);
  at(z, angle + 0.02, p1).sub(at(z, angle - 0.02, p2));
  const up = n0.copy(p1);
  const za = Math.min(t[0]![0], z + 0.01), zb = Math.max(t.at(-1)![0], z - 0.01);
  at(za, angle, p1).sub(at(zb, angle, p2));
  n.crossVectors(up, p1);
  if (n.lengthSq() < 1e-14) n.set(0, 0, z > 0.5 ? 1 : -1); else n.normalize();
  p.addScaledVector(n, out);
}

/** From a number, the angles of a panel's two edges at a z. */
type Edge = (z: number) => number;
/**
 * A panel of bodywork: the skin between two lines, standing `out` proud of it, with its edge turned in.
 * `paint`: which part of the picture it takes ('side', 'top') or a plain colour.
 */
function panel(bag: Bag, t: Table, zs: readonly number[], lo: Edge, hi: Edge, round: number, out: number, paint: 'side' | 'top' | number, both = true): void {
  const p = [0, 1, 2, 3].map(() => new THREE.Vector3()), n = [0, 1, 2, 3].map(() => new THREE.Vector3()), c = new THREE.Color(typeof paint === 'number' ? paint : PAINT);
  const deep = new THREE.Vector3(), rim = new THREE.Vector3();
  for (const side of both ? [1, -1] : [1]) {
    const angle = (z: number, k: number): number => { const a = lo(z) + (hi(z) - lo(z)) * (k / round); return side > 0 ? a : Math.PI - a; };
    const lay = (q: THREE.Vector3, m: THREE.Vector3): void => {
      const left = q.x > 0 || (q.x === 0 && side > 0);
      if (paint === 'side') bag.vert(q, m, c, uOf(left, q.z), vSide(left, q.y)); else if (paint === 'top') bag.vert(q, m, c, uOf(false, q.z), vTop(q.x)); else bag.vert(q, m, c);
    };
    const turn = side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (let i = 0; i + 1 < zs.length; i++) for (let k = 0; k < round; k++) {
      const a = zs[i]!, b = zs[i + 1]!;
      skin(t, b, angle(b, k), out, p[0]!, n[0]!); skin(t, b, angle(b, k + 1), out, p[1]!, n[1]!); skin(t, a, angle(a, k + 1), out, p[2]!, n[2]!); skin(t, a, angle(a, k), out, p[3]!, n[3]!);
      for (const v of turn) lay(p[v]!, n[v]!);
    }
    if (out <= 0 || bag.how === 'far') continue;
    // The edge, down to the skin: what makes it a panel and not paint.
    const line: [number, number][] = [];
    for (const z of zs) line.push([z, 0]);
    for (let k = 1; k <= round; k++) line.push([zs.at(-1)!, k]);
    for (const z of [...zs].reverse().slice(1)) line.push([z, round]);
    for (let k = round - 1; k >= 0; k--) line.push([zs[0]!, k]);
    const dark = new THREE.Color(INK);
    for (let i = 0; i + 1 < line.length; i++) {
      skin(t, line[i]![0], angle(...line[i]!), out, p[0]!, n[0]!); skin(t, line[i + 1]![0], angle(...line[i + 1]!), out, p[1]!, n[1]!);
      p[2]!.copy(p[1]!).addScaledVector(n[1]!, -out * 1.6); p[3]!.copy(p[0]!).addScaledVector(n[0]!, -out * 1.6);
      rim.crossVectors(deep.subVectors(p[1]!, p[0]!), n[0]!).multiplyScalar(side).normalize();
      if (!(rim.lengthSq() > 0.5)) continue;
      for (const v of [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]) bag.vert(p[v]!, rim, dark);
    }
  }
}
const span = (a: number, b: number, n: number): number[] => Array.from({ length: n + 1 }, (_, k) => a + ((b - a) * k) / n);

/** The track's way round its wheels, from under the front: (z, y). */
const LOOP: readonly (readonly [number, number])[] = [
  [0.1, 0.03], [-0.35, 0.03], [-0.85, 0.03], [-1.3, 0.03], [-1.5, 0.09], [-1.56, 0.2], [-1.46, 0.31], [-1.1, 0.345], [-0.55, 0.36], [0, 0.4], [0.3, 0.44], [0.46, 0.41], [0.5, 0.29], [0.4, 0.15],
];

function layTrack(bag: Bag): void {
  const path = new THREE.CatmullRomCurve3(LOOP.map(([z, y]) => new THREE.Vector3(0, y, z)), true, 'centripetal'), long = path.getLength();
  path.arcLengthDivisions = 400;
  const n = by(bag.how, 56, 28, 14), w = 0.205, thick = 0.014, rubber = new THREE.Color(RUBBER), inner = new THREE.Color(0x2a2d31), at = new THREE.Vector3(), t = new THREE.Vector3(), out = new THREE.Vector3();
  const ring: { p: THREE.Vector3; o: THREE.Vector3 }[] = [];
  // (The loop runs back along the snow and forward on top; away from its middle is out.)
  const frame = (f: number): void => { path.getPointAt(f % 1, at); path.getTangentAt(f % 1, t); out.set(0, -t.z, t.y).multiplyScalar(-1); if (at.y < 0.05 && out.y > 0) out.negate(); };
  for (let k = 0; k <= n; k++) { frame(k / n); ring.push({ p: at.clone(), o: out.clone() }); }
  bag.shine(0.12);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3(), m = new THREE.Vector3();
  const quad = (col: THREE.Color, na: THREE.Vector3, nb: THREE.Vector3): void => {
    // (seen from both sides: which way round does not matter, the material shows both)
    bag.vert(a, na, col); bag.vert(b, na, col); bag.vert(c, nb, col); bag.vert(a, na, col); bag.vert(c, nb, col); bag.vert(d, nb, col);
  };
  for (let k = 0; k < n; k++) {
    const g = ring[k]!, h = ring[k + 1]!;
    t.subVectors(h.p, g.p).normalize();
    bag.move(Move.body, 0);
    a.copy(g.p).setX(w); b.copy(g.p).setX(-w); c.copy(h.p).setX(-w); d.copy(h.p).setX(w);
    quad(rubber, g.o, h.o);
    if (bag.how !== 'far') for (const v of [a, b]) v.addScaledVector(g.o, -thick);
    if (bag.how !== 'far') { for (const v of [c, d]) v.addScaledVector(h.o, -thick); quad(inner, m.copy(g.o).negate(), p2.copy(h.o).negate()); }
  }
  if (bag.how === 'far') return;
  // The paddles: three to a row, the middle one set back, each a thin curved cup of rubber 6 cm tall.
  const rows = Math.round(long / PITCH), tall = 0.058;
  for (let r = 0; r < rows; r++) {
    frame(r / rows);
    // On top they run hidden in the tunnel.
    if (at.y > 0.33 && at.z < 0.35 && at.z > -1.4) continue;
    bag.along(t.y, t.z);
    for (const [x, wide, back] of bag.how === 'fine' ? [[-0.137, 0.118, 0], [0, 0.128, 0.03], [0.137, 0.118, 0]] as const : [[0, 0.39, 0]] as const) {
      const g = new THREE.BoxGeometry(wide, tall, 0.012, 1, 1, 1);
      // (its own up is out of the track, its own front along it)
      g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), out, new THREE.Vector3().crossVectors(new THREE.Vector3(1, 0, 0), out)));
      g.translate(x, at.y + out.y * tall * 0.5 + t.y * back, at.z + out.z * tall * 0.5 + t.z * back);
      bag.add(g, 0x22252a);
    }
  }
}

function layRunning(bag: Bag): void {
  // The skid inside the track: two slide rails, wheels, the rear arm. They stay down on the snow.
  bag.move(Move.body, 0).shine(0.45);
  for (const s of [1, -1]) {
    bag.plate([[0.22, 0.15], [0.1, 0.055], [-1.36, 0.055], [-1.42, 0.1], [-1.3, 0.12], [0.02, 0.12], [0.18, 0.2]], 0.022, s * 0.125, 0.004, 0x3a3f45);
    bag.shine(0.2);
    bag.wheel(0.085, 0.03, [s * 0.16, 0.155, -1.43], 0x24272c); bag.wheel(0.032, 0.034, [s * 0.16, 0.155, -1.43], ALU, 10);
    for (const z of [-0.95, -0.5, -0.05]) { bag.wheel(0.055, 0.026, [s * 0.165, 0.11, z], 0x24272c, 14); bag.shine(0.7).wheel(0.02, 0.03, [s * 0.165, 0.11, z], ALU, 8).shine(0.2); }
    bag.wheel(0.09, 0.03, [s * 0.12, 0.34, 0.36], 0x2b2f35, 14);
  }
  // Arms and shocks from the rails up to the tunnel: their upper ends ride with the body.
  const rise = (p: THREE.Vector3): number => Math.min(1, Math.max(0, (p.y - 0.1) / 0.3));
  bag.shine(0.6);
  for (const s of [1, -1]) {
    bag.link([[s * 0.18, 0.12, -0.3], [s * 0.19, 0.4, 0.08]], 0.014, DARK_ALU, rise, 7);
    bag.link([[s * 0.18, 0.12, -1.1], [s * 0.19, 0.4, -0.72]], 0.014, DARK_ALU, rise, 7);
  }
  shock(bag, [0, 0.12, -0.42], [0, 0.4, -0.08], rise);
  shock(bag, [0, 0.12, -1.16], [0, 0.4, -0.76], rise);

  // The skis: a keel under a broad plate that curls up in front into a loop to pull it by.
  for (const s of [1, -1]) {
    const x = s * SKI_X;
    bag.move(s > 0 ? Move.skiLeft : Move.skiRight, 0).shine(0.4);
    const top: P3[] = [[x, 0.022, 0.42], [x, 0.02, 0.7], [x, 0.02, 1.15], [x, 0.03, 1.38], [x, 0.085, 1.56], [x, 0.18, 1.68]];
    ski(bag, top, 0.085, 0.022, PLASTIC);
    bag.shine(0.7).block(0.012, 0.022, 0.62, [x, 0.0, 0.98], STEEL);
    bag.shine(0.35).plate([[0.6, 0.03], [0.72, 0.075], [1.24, 0.075], [1.4, 0.045], [1.3, 0.03]], 0.05, x, 0.008, 0x2a2e34);
    // The loop, in the colour of the machine.
    bag.shine(0.5).rod([[x - 0.055, 0.14, 1.62], [x - 0.05, 0.235, 1.63], [x, 0.27, 1.6], [x + 0.05, 0.235, 1.63], [x + 0.055, 0.14, 1.62]], 0.011, SPRING, 10, 7);
    if (bag.how === 'far') bag.block(0.13, 0.03, 0.22, [x, 0.2, 1.62], SPRING, new THREE.Euler(-0.9, 0, 0));
    // The spindle.
    bag.shine(0.6).block(0.05, 0.11, 0.1, [x, 0.115, SPINDLE_Z], DARK_ALU).rod([[x, 0.1, SPINDLE_Z + 0.02], [x - s * 0.025, 0.44, SPINDLE_Z - 0.1]], 0.024, DARK_ALU, 1, 9);
    // The arms from the body: the outer end stays with the ski, the inner one goes with the body.
    const swing = (p: THREE.Vector3): number => Math.min(1, Math.max(0, (0.4 - Math.abs(p.x)) / 0.2));
    bag.move(Move.body, 1).shine(0.65);
    bag.link([[s * 0.4, 0.17, SPINDLE_Z], [s * 0.15, 0.41, SPINDLE_Z + 0.14]], 0.013, ALU, swing, 7).link([[s * 0.4, 0.17, SPINDLE_Z], [s * 0.16, 0.38, SPINDLE_Z - 0.24]], 0.013, ALU, swing, 7);
    bag.link([[s * 0.395, 0.36, SPINDLE_Z - 0.08], [s * 0.18, 0.52, SPINDLE_Z + 0.1]], 0.011, ALU, swing, 7).link([[s * 0.395, 0.36, SPINDLE_Z - 0.08], [s * 0.2, 0.5, SPINDLE_Z - 0.26]], 0.011, ALU, swing, 7);
    bag.shine(0.5).link([[s * 0.39, 0.23, SPINDLE_Z - 0.12], [s * 0.12, 0.4, SPINDLE_Z - 0.12]], 0.008, STEEL, swing, 6);
    shock(bag, [s * 0.33, 0.21, SPINDLE_Z - 0.02], [s * 0.2, 0.6, SPINDLE_Z - 0.1], swing);
  }
}

/** A coil-over: body, bright rod, and the spring wound round it. */
function shock(bag: Bag, from: P3, to: P3, spring: Share): void {
  if (bag.how === 'far') return;
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), d = b.clone().sub(a), long = d.length();
  bag.shine(0.85).link([from, to], 0.009, STEEL, spring, 7);
  const mid = a.clone().addScaledVector(d, 0.52);
  bag.shine(0.6).link([mid.toArray() as unknown as P3, to], 0.02, INK, spring, 9);
  const turns = 7, steps = turns * (bag.how === 'fine' ? 9 : 5), side = new THREE.Vector3(0, 0, 1).cross(d).normalize(), out = side.clone().cross(d).normalize(), pts: P3[] = [];
  for (let k = 0; k <= steps; k++) {
    const f = k / steps, w = f * turns * Math.PI * 2;
    p0.copy(a).addScaledVector(d, 0.16 + 0.72 * f).addScaledVector(side, Math.cos(w) * 0.033).addScaledVector(out, Math.sin(w) * 0.033);
    pts.push([p0.x, p0.y, p0.z]);
  }
  const path = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
  bag.shine(0.55).springs(new THREE.TubeGeometry(path, steps, Math.min(0.006, long * 0.02), bag.how === 'fine' ? 5 : 3), SPRING, spring);
}

/** A broad strip along a line, its edges a little up. */
function ski(bag: Bag, line: readonly P3[], half: number, thick: number, hex: number): void {
  const path = new THREE.CatmullRomCurve3(line.map((p) => new THREE.Vector3(...p)), false, 'centripetal'), n = by(bag.how, 16, 10, 5), c = new THREE.Color(hex);
  const cross: readonly (readonly [number, number])[] = [[-1, 0.7], [-0.72, 0], [0.72, 0], [1, 0.7], [0.7, 1], [-0.7, 1]];
  const at = (k: number, j: number, to: THREE.Vector3): THREE.Vector3 => {
    const f = k / n, p = path.getPointAt(f), t = path.getTangentAt(f), [x, y] = cross[j % cross.length]!, w = half * (f < 0.06 ? 0.75 : f > 0.8 ? 1 - 0.35 * ((f - 0.8) / 0.2) ** 2 : 1);
    return to.set(p.x + x * w, p.y + (y - 0.5) * thick * t.z, p.z - (y - 0.5) * thick * t.y);
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), e = new THREE.Vector3(), m = new THREE.Vector3(), r = new THREE.Vector3();
  for (let k = 0; k < n; k++) for (let j = 0; j < cross.length; j++) {
    at(k, j, a); at(k, j + 1, b); at(k + 1, j + 1, d); at(k + 1, j, e);
    m.subVectors(e, a).cross(r.subVectors(b, a)).normalize();
    for (const v of [a, d, b, a, e, d]) bag.vert(v, m, c);
  }
}

function layBody(bag: Bag): void {
  const { how: detail } = bag, fine = detail === 'fine', far = detail === 'far';
  bag.move(Move.body, 1);
  // The tunnel: folded aluminium over the track, open at the back, the snow flap hanging there.
  bag.shine(0.55);
  const top = 0.5, w = 0.235;
  bag.block(2 * w, 0.02, 1.98, [0, top, -0.66], DARK_ALU);
  for (const s of [1, -1]) {
    sidePlate(bag, s, w);
    bag.shine(0.6).rod([[s * w, top - 0.002, 0.3], [s * w, top - 0.002, -1.64]], 0.013, ALU, 1, 6);
  }
  if (!far) for (let k = 0; k < 5; k++) bag.shine(0.5).block(0.3, 0.008, 0.02, [0, top + 0.013, -0.96 - k * 0.14], ALU);
  bag.shine(0.15).block(0.44, 0.3, 0.012, [0, 0.33, -1.7], INK, new THREE.Euler(0.22, 0, 0));
  // The bumper round the back, and the lamp in it.
  bag.shine(0.7).rod([[w + 0.01, 0.46, -1.3], [w + 0.015, 0.5, -1.62], [w - 0.04, 0.53, -1.74], [0, 0.54, -1.77], [-w + 0.04, 0.53, -1.74], [-w - 0.015, 0.5, -1.62], [-w - 0.01, 0.46, -1.3]], 0.0155, 0x2b2f35, 22, 8);
  bag.shine(0.9).block(0.24, 0.045, 0.03, [0, 0.545, -1.655], 0xc01410);
  // The running boards: a frame with open teeth between, so the snow falls through, and toe holds in front.
  for (const s of [1, -1]) {
    const x0 = w + 0.005, x1 = 0.465, y = STAND.y - 0.012;
    bag.shine(0.5).rod([[s * x1, y, -1.02], [s * x1, y, -0.3], [s * x1, y + 0.004, 0.14], [s * (x1 - 0.02), y + 0.1, 0.36], [s * 0.36, y + 0.2, 0.46]], 0.016, 0x2b2f35, 14, 8);
    bag.rod([[s * x0, y - 0.004, -1.02], [s * x1, y - 0.004, -1.02]], 0.013, 0x2b2f35, 1, 7);
    if (far) { bag.block(x1 - x0, 0.02, 1.25, [s * (x0 + x1) / 2, y, -0.42], 0x30343a); continue; }
    const teeth = fine ? 17 : 9;
    for (let k = 0; k < teeth; k++) bag.shine(0.55).block(x1 - x0, 0.014, 0.014, [s * (x0 + x1) / 2, y + 0.006, -0.96 + (k / (teeth - 1)) * 1.12], ALU);
    bag.shine(0.4).block(0.03, 0.012, 1.14, [s * (x0 + x1) / 2, y - 0.004, -0.4], DARK_ALU);
    // Heat exchanger along the tunnel, and the kick-up plate before the toes.
    bag.shine(0.6).block(0.03, 0.045, 0.72, [s * (w + 0.012), 0.44, -0.28], ALU);
    bag.shine(0.2).block(x1 - x0 - 0.02, 0.012, 0.3, [s * (x0 + x1) / 2, y + 0.075, 0.28], INK, new THREE.Euler(-0.52, 0, 0));
  }
  // The hood: a black tub, and over it the panels, with dark gaps between them.
  const rings = (n: number): number[] => span(HOOD[0]![0], HOOD.at(-1)![0], n);
  bag.shine(0.3);
  panel(bag, HOOD, rings(by(detail, 20, 12, 7)), () => -Math.PI / 2, () => Math.PI / 2, by(detail, 14, 9, 5), 0, PLASTIC);
  const line = (a: number, b: number, za: number, zb: number): Edge => (z) => a + ((b - a) * (z - za)) / (zb - za);
  bag.shine(0.95);
  const gap = far ? 0 : 0.011, side = by(detail, 8, 5, 3), len = (n: number): number => by(detail, n, Math.ceil(n * 0.6), 3);
  // Over the middle, from the nose lamp to the console.
  panel(bag, HOOD, span(1.3, 0.38, len(12)), line(1.08, 0.92, 1.3, 0.38), (z) => Math.PI - line(1.08, 0.92, 1.3, 0.38)(z), by(detail, 12, 8, 4), gap, 'top', false);
  // The flanks: an upper panel running into a point behind, a lower one round the footwell.
  panel(bag, HOOD, span(1.12, 0.1, len(12)), line(0.1, 0.36, 1.12, 0.1), line(1.0, 0.84, 1.12, 0.1), side, gap, 'side');
  panel(bag, HOOD, span(0.98, 0.3, len(9)), line(-0.86, -0.62, 0.98, 0.3), line(0.02, 0.22, 0.98, 0.3), side, gap * 0.8, 'side');
  // The nose: a chin with the lamps over it.
  bag.shine(0.4);
  panel(bag, HOOD, span(1.385, 1.16, len(5)), () => -0.75, () => -0.05, by(detail, 6, 4, 2), gap, 0x2b2f36);
  if (!far) {
    // Vents: louvres in the flank, a scoop each side of the middle.
    for (const s of [1, -1]) {
      for (let k = 0; k < (fine ? 5 : 3); k++) onHood(bag, 0.86 - k * 0.07, 0.62, s, 0.016, [0.012, 0.1, 0.03], INK, -0.5);
      onHood(bag, 0.62, 1.0, s, 0.016, [0.012, 0.075, 0.2], INK, 0);
      if (fine) for (let k = 0; k < 4; k++) onHood(bag, 0.55 + k * 0.047, 1.0, s, 0.024, [0.012, 0.07, 0.014], DARK_ALU, 0);
      // Quarter-turn fasteners.
      bag.shine(0.8);
      if (fine) for (const [z, a] of [[1.02, 0.86], [0.24, 0.6], [0.4, -0.3], [0.88, -0.5]] as const) onHood(bag, z, a, s, 0.014, [0.016, 0.016, 0.016], STEEL, 0.78);
      bag.shine(0.4);
    }
  }
  // Lamps: two slim lenses in a dark mask.
  bag.shine(1);
  for (const s of [1, -1]) {
    onHood(bag, 1.205, 0.62, s, 0.006, [0.02, 0.075, 0.15], 0x07090b, 0.12);
    onHood(bag, 1.21, 0.62, s, 0.014, [0.016, 0.034, 0.12], 0xf4f8ff, 0.12);
    if (fine) onHood(bag, 1.2, 0.44, s, 0.012, [0.012, 0.009, 0.13], SPRING, 0.12);
  }
  // The frame the front arms hang from.
  bag.shine(0.3).block(0.32, 0.1, 0.44, [0, 0.4, 0.92], 0x24282d);
  // The windscreen: low, smoked, bent round.
  windscreen(bag);
  // The seat, its stitched top and the grab strap behind.
  bag.shine(0.22);
  panel(bag, SEAT, span(SEAT[0]![0], SEAT.at(-1)![0], by(detail, 14, 9, 5)), () => -Math.PI / 2, () => Math.PI / 2, by(detail, 10, 6, 4), 0, VINYL);
  if (!far) {
    bag.shine(0.3);
    panel(bag, SEAT, span(0.04, -0.72, fine ? 10 : 5), () => 0.72, () => 0.8, 1, 0.003, SPRING);
    for (let k = 0; k < (fine ? 7 : 3); k++) panel(bag, SEAT, [-0.1 - k * 0.09, -0.112 - k * 0.09], () => 0.86, () => Math.PI - 0.86, 4, 0.003, 0x3a3f46, false);
  }
  layRack(bag);
  layBar(bag);
}

/** The tunnel's flank with the paint job on it. */
function sidePlate(bag: Bag, s: number, w: number): void {
  const c = new THREE.Color(PAINT), n = new THREE.Vector3(s, 0, 0), low = (z: number): number => (z > -0.2 ? 0.3 : 0.32 + Math.max(0, -1.2 - z) * 0.18);
  bag.shine(0.75);
  const zs = span(0.32, -1.64, bag.how === 'far' ? 2 : 6), quad: [number, number][] = [[1, 0], [1, 1], [0, 1], [1, 0], [0, 1], [0, 0]];
  for (let i = 0; i + 1 < zs.length; i++) for (const [e, up] of s > 0 ? quad : [...quad].reverse()) {
    const z = zs[i + e]!;
    p2.set(s * w, up ? 0.505 : low(z), z);
    bag.vert(p2, n, c, uOf(s > 0, z), vSide(s > 0, p2.y));
  }
}

/** A small box set on the hood's skin, square to it. */
function onHood(bag: Bag, z: number, angle: number, s: number, out: number, size: P3, hex: number, tilt: number): void {
  const at = new THREE.Vector3(), n = new THREE.Vector3(), fore = new THREE.Vector3(), up = new THREE.Vector3();
  skin(HOOD, z, s > 0 ? angle : Math.PI - angle, out, at, n);
  fore.set(0, 0, 1).addScaledVector(n, -n.z).normalize();
  up.crossVectors(fore, n).multiplyScalar(s);
  // Its own axes: x out of the skin, y up round it, z ahead.
  const g = new THREE.BoxGeometry(...size).rotateX(tilt), m = new THREE.Matrix4().makeBasis(n, up, new THREE.Vector3().crossVectors(n, up));
  bag.add(g.applyMatrix4(m).translate(at.x, at.y, at.z), hex);
}

function windscreen(bag: Bag): void {
  const c = new THREE.Color(0x0b1013), n = by(bag.how, 14, 9, 4), rows = by(bag.how, 6, 4, 2), at = (j: number, k: number, p: THREE.Vector3): void => {
    const f = j / rows, a = (k / n - 0.5) * 2, wide = 0.29 - 0.05 * f - 0.05 * f * f;
    // (bent round the console, its top edge kicked out a little)
    p.set(a * wide, 0.925 + 0.235 * f - 0.07 * a * a * (1 - 0.3 * f) - 0.035 * f * a * a, 0.7 - 0.3 * f + 0.02 * f * f - 0.2 * a * a * (1 - 0.35 * f));
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), e = new THREE.Vector3(), m = new THREE.Vector3(), t = new THREE.Vector3();
  const normal = (j: number, k: number, to: THREE.Vector3): THREE.Vector3 => { at(j, k + 0.1, to); at(j, k - 0.1, t); to.sub(t); at(j + 0.1, k, p1); at(j - 0.1, k, t); return to.cross(p1.sub(t)).normalize(); };
  bag.shine(1);
  const na = new THREE.Vector3(), nb = new THREE.Vector3(), nd = new THREE.Vector3(), ne = new THREE.Vector3();
  for (let j = 0; j < rows; j++) for (let k = 0; k < n; k++) {
    at(j, k, a); at(j, k + 1, b); at(j + 1, k + 1, d); at(j + 1, k, e);
    normal(j, k, na); normal(j, k + 1, nb); normal(j + 1, k + 1, nd); normal(j + 1, k, ne);
    for (const [v, w] of [[a, na], [b, nb], [d, nd], [a, na], [d, nd], [e, ne]] as const) bag.vert(v, w, c);
  }
  // Its rim, in the machine's colour.
  if (bag.how === 'far') return;
  const rim: P3[] = [];
  for (let k = 0; k <= n; k++) { at(rows, k, m); rim.push([m.x, m.y, m.z]); }
  bag.shine(0.5).rod(rim, 0.006, SPRING, n, 5);
}

/** The board rack: two padded cradles and the straps that hold the board. */
function layRack(bag: Bag): void {
  bag.shine(0.6);
  for (const z of [-1.0, -1.56]) {
    bag.rod([[0.2, 0.51, z], [0.18, 0.645, z], [0, 0.655, z], [-0.18, 0.645, z], [-0.2, 0.51, z]], 0.014, 0x2b2f35, 12, 7);
    bag.shine(0.15).block(0.27, 0.026, 0.05, [0, 0.668, z], INK).shine(0.6);
  }
  for (const s of [1, -1]) bag.rod([[s * 0.18, 0.64, -1.0], [s * 0.18, 0.64, -1.56]], 0.011, 0x2b2f35, 1, 7);
  // Fuel and tools: a roll bag between seat and board.
  bag.shine(0.2);
  if (bag.how !== 'far') bag.add(new THREE.CapsuleGeometry(0.075, 0.2, bag.how === 'fine' ? 5 : 2, bag.how === 'fine' ? 14 : 8).rotateZ(Math.PI / 2).translate(0, 0.585, -0.885), 0x30353c).block(0.02, 0.16, 0.16, [0.07, 0.585, -0.885], SPRING).block(0.02, 0.16, 0.16, [-0.07, 0.585, -0.885], SPRING);
}

/** The bar: a tall post, a braced riser, grips, levers, guards for the hands, the strap over the middle, the screen. */
function layBar(bag: Bag): void {
  const { y, z, reach } = BAR, fine = bag.how === 'fine';
  bag.move(Move.body, 1).shine(0.3);
  bag.add(new THREE.CylinderGeometry(0.05, 0.085, 0.16, by(bag.how, 14, 8, 5)).rotateX(-0.62).translate(0, 0.94, 0.25), INK);
  // The screen on the console, lit.
  bag.shine(0.35).block(0.2, 0.13, 0.03, [0, 1.03, 0.335], INK, new THREE.Euler(0.95, 0, 0));
  if (bag.how !== 'far') {
    bag.shine(1).block(0.165, 0.1, 0.006, [0, 1.041, 0.322], 0x0d2a3a, new THREE.Euler(0.95, 0, 0));
    if (fine) for (const [x, h, w, c] of [[-0.04, 0.05, 0.055, 0xe9fbff], [0.045, 0.02, 0.05, 0x5dff3b], [0.045, 0.006, 0.05, 0x39c6ff]] as const) bag.block(w, h, 0.004, [x, 1.045, 0.3175], c, new THREE.Euler(0.95, 0, 0));
  }
  // Switches beside it, and the cord that stops the engine if the driver falls.
  if (fine) {
    for (const s of [1, -1]) for (let k = 0; k < 2; k++) bag.shine(0.5).block(0.022, 0.035, 0.012, [s * 0.135, 1.03 - k * 0.028, 0.325 - k * 0.04], k ? 0xc22a1c : 0x3b424a, new THREE.Euler(0.95, 0, 0));
    bag.shine(0.5).rod([[0.1, 0.985, 0.2], [0.13, 1.01, 0.12], [0.1, 0.99, 0.02], [0.12, 0.93, -0.02]], 0.004, 0xd8261c, 12, 5);
  }
  bag.move(Move.bar, 1).shine(0.6);
  if (bag.how === 'far') bag.block(0.72, 0.05, 0.05, [0, y, z - 0.01], INK);
  bag.rod([[0, y - 0.14, z + 0.1], [0, y - 0.03, z + 0.02]], 0.026, DARK_ALU, 1, 9);
  bag.rod([[reach, y + 0.004, z - 0.045], [0.2, y + 0.01, z - 0.005], [0.09, y - 0.035, z + 0.02], [-0.09, y - 0.035, z + 0.02], [-0.2, y + 0.01, z - 0.005], [-reach, y + 0.004, z - 0.045]], 0.0125, 0x2b2f35, 18, 8);
  bag.rod([[0.17, y + 0.004, z], [-0.17, y + 0.004, z]], 0.009, DARK_ALU, 1, 7);
  bag.shine(0.15).add(new THREE.CapsuleGeometry(0.026, 0.12, 3, by(bag.how, 10, 6, 4)).rotateZ(Math.PI / 2).translate(0, y + 0.006, z), INK);
  // The strap a rider holds with one hand on a steep sidehill.
  bag.shine(0.25).rod([[0.075, y - 0.02, z + 0.01], [0.06, y + 0.085, z], [0, y + 0.11, z - 0.005], [-0.06, y + 0.085, z], [-0.075, y - 0.02, z + 0.01]], 0.011, SPRING, 14, 6);
  for (const s of [1, -1]) {
    const grip = (r: number, a: number, b: number, hex: number): void => { bag.rod([[s * a, y + 0.005, z - 0.034 - (a - 0.27) * 0.12], [s * b, y + 0.004, z - 0.034 - (b - 0.27) * 0.12]], r, hex, 1, 9); };
    bag.shine(0.12); grip(0.0175, 0.255, 0.375, INK);
    if (fine) for (let k = 0; k < 5; k++) grip(0.0195, 0.268 + k * 0.021, 0.274 + k * 0.021, 0x2c3036);
    // Throttle on the right, brake on the left, each on its block.
    bag.shine(0.5).block(0.05, 0.05, 0.05, [s * 0.225, y + 0.012, z - 0.025], INK);
    bag.shine(0.7).rod([[s * 0.225, y - 0.004, z + 0.012], [s * 0.28, y - 0.012, z + 0.03], [s * (s > 0 ? 0.36 : 0.31), y - 0.012, z + 0.012]], 0.007, STEEL, 5, 6);
    // Guards.
    const guard = (f: number, up: number, p: THREE.Vector3): void => { const a = f * Math.PI * 0.62; p.set(s * (0.2 + 0.215 * Math.sin(a)), y + (up - 0.42) * 0.115 * (1 - 0.45 * f), z + 0.02 + 0.085 * Math.cos(a * 1.05) - 0.02 * f); };
    if (bag.how === 'far') continue;
    const n = fine ? 10 : 5, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3(), m = new THREE.Vector3(), r = new THREE.Vector3(), col = new THREE.Color(PLASTIC), lit = new THREE.Color(SPRING);
    bag.shine(0.6);
    for (let k = 0; k < n; k++) for (const [u0, u1, hue] of [[0, 0.84, col], [0.84, 1, lit]] as const) {
      guard(k / n, u0, a); guard((k + 1) / n, u0, b); guard((k + 1) / n, u1, c); guard(k / n, u1, d);
      m.subVectors(b, a).cross(r.subVectors(d, a)).multiplyScalar(s).normalize();
      if (m.z < 0 && Math.abs(m.z) > Math.abs(m.x)) m.negate();
      for (const v of [a, b, c, a, c, d]) bag.vert(v, m, hue);
    }
  }
}

const made = new Map<Detail, THREE.BufferGeometry>();
/** The whole machine at one level of detail; built once. */
export function sledGeometry(detail: Detail): THREE.BufferGeometry {
  let g = made.get(detail);
  if (!g) {
    const bag = new Bag(detail);
    layTrack(bag); layRunning(bag); layBody(bag);
    g = bag.build();
    made.set(detail, g);
  }
  return g;
}
