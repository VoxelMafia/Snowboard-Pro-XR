import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Bag, mirror, pick, PLAIN, type Detail } from './Shapes';

/**
 * What ground machines (the snowcat, the car) need beyond Shapes.ts: bent sheet-metal panels with
 * rounded edges and real gaps between them, tracks and wheels that turn in the vertex shader, and
 * one material for paint, rubber, metal and lamp glass alike, so a whole machine is one draw call
 * plus its windows.
 */

const HALF = Math.PI / 2;

/** A corner of an outline: along, up, and how round it is (m). */
export type Corner = readonly [number, number, number?];
/** Where the point (u, v) of a flat outline lies on the machine. */
export type Surf = (u: number, v: number, out: THREE.Vector3) => THREE.Vector3;

/** The outline with its round corners laid in `steps` pieces each. */
export function rounded(corners: readonly Corner[], steps: number): [number, number][] {
  const out: [number, number][] = [], n = corners.length;
  corners.forEach(([x, y, r = 0], i) => {
    const a = corners[(i + n - 1) % n]!, b = corners[(i + 1) % n]!;
    const ax = a[0] - x, ay = a[1] - y, bx = b[0] - x, by = b[1] - y, la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    const half = Math.acos(Math.min(1, Math.max(-1, (ax * bx + ay * by) / (la * lb)))) / 2;
    if (r <= 0 || steps < 1 || half > HALF - 0.02) { out.push([x, y]); return; }
    const back = Math.min(r / Math.tan(half), la * 0.49, lb * 0.49);
    const p = [x + (ax / la) * back, y + (ay / la) * back] as const, q = [x + (bx / lb) * back, y + (by / lb) * back] as const;
    // (a parabola through both ends: near enough to a circle for sheet metal)
    for (let k = 0; k <= steps; k++) { const t = k / steps, s = 1 - t; out.push([s * s * p[0] + 2 * s * t * x + t * t * q[0], s * s * p[1] + 2 * s * t * y + t * t * q[1]]); }
  });
  return out;
}

/** Points on a circle from angle a to b (0 = forward, up positive), for wheel arches in an outline. */
export function arc(cu: number, cv: number, r: number, a: number, b: number, steps: number): Corner[] {
  return Array.from({ length: steps + 1 }, (_, k) => { const t = a + ((b - a) * k) / steps; return [cu + Math.cos(t) * r, cv + Math.sin(t) * r] as const; });
}

/** The part of a polygon with coordinate `axis` between lo and hi. */
function between(poly: readonly [number, number][], axis: 0 | 1, lo: number, hi: number): [number, number][] {
  let from = poly as [number, number][];
  for (const [at, sign] of [[lo, 1], [hi, -1]] as const) {
    if (!Number.isFinite(at)) continue;
    const to: [number, number][] = [];
    from.forEach((p, i) => {
      const q = from[(i + 1) % from.length]!, dp = (p[axis] - at) * sign, dq = (q[axis] - at) * sign;
      if (dp >= 0) to.push(p);
      if ((dp > 1e-9 && dq < -1e-9) || (dp < -1e-9 && dq > 1e-9)) { const t = dp / (dp - dq); to.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    });
    from = to;
  }
  return from;
}

/** Every corner moved inward by d (the outline runs anticlockwise). */
function shrunk(poly: readonly [number, number][], d: number): [number, number][] {
  const n = poly.length;
  return poly.map(([x, y], i) => {
    const a = poly[(i + n - 1) % n]!, b = poly[(i + 1) % n]!;
    let ax = x - a[0], ay = y - a[1], bx = b[0] - x, by = b[1] - y;
    const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
    ax /= la; ay /= la; bx /= lb; by /= lb;
    const k = d / Math.max(0.5, 1 + ax * bx + ay * by);
    return [x + (-ay - by) * k, y + (ax + bx) * k];
  });
}

export interface PanelLook {
  hex: number;
  /** A point inside the machine: the panel faces away from it. */
  core: THREE.Vector3;
  /** Lines along which the panel may bend. */
  u?: readonly number[]; v?: readonly number[];
  /** How round its edge is, and how far the edge goes in (m). */
  edge?: number; deep?: number;
  /** Colour of the edge, if another. */
  rim?: number;
  /** Spot in the machine's picture for a point of it; without, it is painted plainly. */
  picture?: (p: THREE.Vector3) => readonly [number, number];
}

const P = Array.from({ length: 6 }, () => new THREE.Vector3()), N = Array.from({ length: 6 }, () => new THREE.Vector3());
const d1 = new THREE.Vector3(), d2 = new THREE.Vector3(), at0 = new THREE.Vector3();
/** Which way the surface faces at (u, v), times `side`. */
function facing(surf: Surf, u: number, v: number, side: number, out: THREE.Vector3): THREE.Vector3 {
  const h = 2e-3;
  surf(u + h, v, d1).sub(surf(u - h, v, at0)); surf(u, v + h, d2).sub(surf(u, v - h, at0));
  return out.crossVectors(d1, d2).normalize().multiplyScalar(side);
}

/** Triangles of a machine: as Bag, and for each its shine, which lamp it belongs to, and how it moves. */
export class Works extends Bag {
  /** What is laid from now on: 0 = dull (rubber, snow, plastic), 1 = lacquer; and its lamp, 1 to 3 (0 = none). */
  shine = 0;
  lamp = 0;
  /** What is laid from now on turns round a level axle: height, place along, 1 / radius. Null = it stands. */
  axle: readonly [number, number, number] | null = null;
  private readonly finish: number[] = []; private readonly next: number[] = []; private readonly nextNor: number[] = []; private readonly turn: number[] = [];

  /** `moves`: it has tracks or wheels that turn. */
  constructor(how: Detail, readonly moves = false) { super(how); }

  /** pn, nn: where the point is, and faces, when its track link has moved on by one. */
  override vert(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, u: number, v: number, pn = p, nn = n): void {
    super.vert(p, n, c, u, v);
    this.finish.push(this.shine, this.lamp);
    if (!this.moves) return;
    this.next.push(pn.x, pn.y, pn.z); this.nextNor.push(nn.x, nn.y, nn.z);
    const a = this.axle;
    if (a) this.turn.push(a[0], a[1], a[2]); else this.turn.push(0, 0, 0);
  }

  /** Lay the next shapes with this shine (and lamp). */
  as(shine: number, lamp = 0): this { this.shine = shine; this.lamp = lamp; return this; }

  /** A piece of sheet metal cut to `outline`, bent over `surf`, its edge rounded and turned in. */
  panel(outline: readonly Corner[], surf: Surf, look: PanelLook): this {
    const edge = this.how === 'far' ? 0 : look.edge ?? 0.014, deep = look.deep ?? 0.035, c = new THREE.Color(look.hex), rim = new THREE.Color(look.rim ?? look.hex);
    let poly = rounded(outline, pick(this.how, 4, 2, 0));
    if (THREE.ShapeUtils.area(poly.map(([x, y]) => new THREE.Vector2(x, y))) < 0) poly = poly.reverse();
    const inner = edge ? shrunk(poly, edge) : poly;
    let cu = 0, cv = 0;
    for (const [u, v] of poly) { cu += u / poly.length; cv += v / poly.length; }
    const side = facing(surf, cu, cv, 1, N[0]!).dot(surf(cu, cv, P[0]!).sub(look.core)) >= 0 ? 1 : -1;
    const put = (p: THREE.Vector3, n: THREE.Vector3, col: THREE.Color): void => { const uv = look.picture?.(p); this.vert(p, n, col, uv ? uv[0] : PLAIN.x, uv ? uv[1] : PLAIN.y); };
    const us = [-Infinity, ...(look.u ?? []), Infinity], vs = [-Infinity, ...(look.v ?? []), Infinity];
    for (let i = 0; i + 1 < us.length; i++) {
      const strip = between(inner, 0, us[i]!, us[i + 1]!);
      if (strip.length < 3) continue;
      for (let j = 0; j + 1 < vs.length; j++) {
        const cell = between(strip, 1, vs[j]!, vs[j + 1]!);
        if (cell.length < 3) continue;
        for (const t of THREE.ShapeUtils.triangulateShape(cell.map(([x, y]) => new THREE.Vector2(x, y)), [])) {
          const [a, b, d] = t.map((k) => cell[k]!) as [[number, number], [number, number], [number, number]];
          const area = (b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1]);
          if (Math.abs(area) < 1e-8) continue;
          for (const q of (area > 0) === (side > 0) ? [a, b, d] : [a, d, b]) put(surf(q[0], q[1], P[0]!), facing(surf, q[0], q[1], side, N[0]!), c);
        }
      }
    }
    if (!edge) return this;
    // The edge: rounded over, then straight in, so the gap beside the next panel is a dark line with a light one.
    const ring = poly.map((o, i) => {
      const inn = inner[i]!, top = surf(inn[0], inn[1], new THREE.Vector3()), up = facing(surf, inn[0], inn[1], side, new THREE.Vector3());
      const low = surf(o[0], o[1], new THREE.Vector3()), out = low.clone().sub(top).addScaledVector(up, -low.clone().sub(top).dot(up)).normalize();
      low.addScaledVector(up, -edge);
      return { top, up, low, out, end: low.clone().addScaledVector(up, -Math.max(0, deep - edge)) };
    });
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      const quad = (p: THREE.Vector3[], n: THREE.Vector3[], col: THREE.Color): void => { for (const k of side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) put(p[k]!, n[k]!, col); };
      quad([a.low, b.low, b.top, a.top], [a.out, b.out, b.up, a.up], rim);
      if (this.how === 'fine' && deep > edge) quad([a.end, b.end, b.low, a.low], [a.out, b.out, b.out, a.out], rim);
    });
    return this;
  }

  /** A sheet over a grid of (u, v), seen from both sides. */
  sheet(us: readonly number[], vs: readonly number[], surf: Surf, hex: number, core: THREE.Vector3, tint?: (u: number, v: number) => number): this {
    const c = new THREE.Color(), mu = (us[0]! + us.at(-1)!) / 2, mv = (vs[0]! + vs.at(-1)!) / 2;
    const side = facing(surf, mu, mv, 1, N[0]!).dot(surf(mu, mv, P[0]!).sub(core)) >= 0 ? 1 : -1;
    for (let i = 0; i + 1 < us.length; i++) for (let j = 0; j + 1 < vs.length; j++) {
      const q = [[us[i]!, vs[j]!], [us[i + 1]!, vs[j]!], [us[i + 1]!, vs[j + 1]!], [us[i]!, vs[j + 1]!]] as const;
      for (const k of side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) {
        const [u, v] = q[k]!;
        c.set(hex); if (tint) c.multiplyScalar(tint(u, v));
        this.vert(surf(u, v, P[0]!), facing(surf, u, v, side, N[0]!), c, PLAIN.x, PLAIN.y);
      }
    }
    return this;
  }

  /** A flat rim of `width` along the inside of an outline: the rubber round a window. */
  band(outline: readonly Corner[], surf: Surf, width: number, hex: number, core: THREE.Vector3): this {
    if (this.how === 'far') return this;
    let poly = rounded(outline, pick(this.how, 4, 2, 0));
    if (THREE.ShapeUtils.area(poly.map(([x, y]) => new THREE.Vector2(x, y))) < 0) poly = poly.reverse();
    const inner = shrunk(poly, width), c = new THREE.Color(hex);
    const side = facing(surf, poly[0]![0], poly[0]![1], 1, N[0]!).dot(surf(poly[0]![0], poly[0]![1], P[0]!).sub(core)) >= 0 ? 1 : -1;
    poly.forEach((a, i) => {
      const k = (i + 1) % poly.length, q = [a, poly[k]!, inner[k]!, inner[i]!];
      for (const j of side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) { const [u, v] = q[j]!; this.vert(surf(u, v, P[0]!), facing(surf, u, v, side, N[0]!), c, PLAIN.x, PLAIN.y); }
    });
    return this;
  }

  /** Fresh snow lying on `base` (a height for every x, z), `high` thick, thin and round at its edges. */
  drift(x0: number, x1: number, z0: number, z1: number, high: number, base: (x: number, z: number) => number): this {
    const n = (l: number, step: number): number[] => { const k = Math.max(2, Math.round(l / (step * pick(this.how, 1, 1.8, 4)))); return Array.from({ length: k + 1 }, (_, i) => { const t = (i / k) * 2 - 1; return Math.sign(t) * (1 - (1 - Math.abs(t)) ** 1.4); }); };
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, wx = (x1 - x0) / 2, wz = (z1 - z0) / 2, was = this.shine;
    this.shine = 0;
    this.sheet(n(x1 - x0, 0.14), n(z1 - z0, 0.14), (u, v, out) => {
      const x = mx + u * wx, z = mz + v * wz, lump = 0.82 + 0.12 * Math.sin(x * 7.3 + z * 3.1) + 0.08 * Math.sin(z * 9.7 - x * 4.4);
      return out.set(x, base(x, z) + high * lump * (1 - u ** 4) * (1 - v ** 4), z);
    }, 0xf1f5fa, new THREE.Vector3(mx, base(mx, mz) - 5, mz));
    this.shine = was;
    return this;
  }

  /** A box with rounded edges. */
  soft(w: number, h: number, d: number, r: number, x: number, y: number, z: number, hex: number, turn?: THREE.Euler): this {
    // (light: only what is thicker than a hand still shows it)
    if (this.how === 'far' || (this.how === 'light' && Math.min(w, h, d) < 0.13)) return this.box(w, h, d, x, y, z, hex, turn);
    const g = new RoundedBoxGeometry(w, h, d, pick(this.how, 2, 1, 1), Math.min(r, Math.min(w, h, d) * 0.49));
    if (turn) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(turn));
    return this.add(g.translate(x, y, z), hex);
  }

  /** Something turned on a lathe, its outline in (radius, along its axis); the axis points to `way`. */
  turned(profile: readonly (readonly [number, number])[], way: 'x' | '-x' | 'y' | 'z' | '-z', x: number, y: number, z: number, hex: number, sides = 20): this {
    const g = new THREE.LatheGeometry(profile.map(([r, a]) => new THREE.Vector2(r, a)), this.sides(sides));
    if (way === 'x' || way === '-x') g.rotateZ(way === 'x' ? -HALF : HALF); else if (way !== 'y') g.rotateX(way === 'z' ? HALF : -HALF);
    return this.add(g.translate(x, y, z), hex);
  }

  override build(): THREE.BufferGeometry {
    const g = super.build();
    g.setAttribute('aFinish', new THREE.Float32BufferAttribute(this.finish, 2));
    if (this.moves) {
      g.setAttribute('aNext', new THREE.Float32BufferAttribute(this.next, 3));
      g.setAttribute('aNextNormal', new THREE.Float32BufferAttribute(this.nextNor, 3));
      g.setAttribute('aTurn', new THREE.Float32BufferAttribute(this.turn, 3));
    }
    return g;
  }
}

/** A closed way round the wheels of a track, by its corners in (along, up), and where it is after d metres. */
export class Loop {
  readonly length: number;
  private readonly pts: [number, number][];
  private readonly far: number[] = [0];
  /** (it runs forward over the top and back along the snow, as the track of a machine that drives forward) */
  constructor(corners: readonly Corner[], steps = 10) {
    this.pts = rounded(corners, steps);
    if (THREE.ShapeUtils.area(this.pts.map(([x, y]) => new THREE.Vector2(x, y))) > 0) this.pts.reverse();
    this.pts.forEach((p, i) => { const q = this.pts[(i + 1) % this.pts.length]!; this.far.push(this.far[i]! + Math.hypot(q[0] - p[0], q[1] - p[1])); });
    this.length = this.far.at(-1)!;
  }
  /** Along, up, and the way it goes there (over the chord of `reach` metres). */
  at(d: number, out: number[], reach = 0.08): number[] {
    const [az, ay] = this.point(d - reach / 2), [bz, by] = this.point(d + reach / 2), [z, y] = this.point(d), l = Math.hypot(bz - az, by - ay) || 1;
    out[0] = z; out[1] = y; out[2] = (bz - az) / l; out[3] = (by - ay) / l;
    return out;
  }
  private point(d: number): [number, number] {
    const L = this.length; d = ((d % L) + L) % L;
    let i = 0;
    while (i < this.pts.length - 1 && this.far[i + 1]! < d) i++;
    const a = this.pts[i]!, b = this.pts[(i + 1) % this.pts.length]!, t = (d - this.far[i]!) / Math.max(1e-9, this.far[i + 1]! - this.far[i]!);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
}

export interface TrackLook {
  /** Middle of the track across the machine, its width, and how many links it has. */
  x: number; width: number; links: number;
  /** How high a link stands off the belt, and how long it is (m). */
  high: number; long: number;
  /** The rubber belts, by their middles across the track and their width. */
  belts: readonly number[]; belt: number;
  metal: number; rubber: number;
}

/** A track round `loop`: rubber belts, which look the same wherever they are, and links that move along by one, over and over. */
export function layTrack(bag: Works, loop: Loop, t: TrackLook): void {
  const step = loop.length / t.links, f: number[] = [], g: number[] = [], c = new THREE.Color(t.rubber);
  const p = new THREE.Vector3(), n = new THREE.Vector3(), pn = new THREE.Vector3(), nn = new THREE.Vector3();
  // (x across, a along the belt, h off it) at a frame of the belt; the belt's outside is on the left of its way.
  const place = (k: readonly number[], x: number, a: number, h: number, out: THREE.Vector3): THREE.Vector3 => out.set(x, k[1]! + k[3]! * a + k[2]! * h, k[0]! + k[2]! * a - k[3]! * h);
  const round = Math.max(16, Math.round(t.links * pick(bag.how, 1, 0.7, 0.4)));
  for (const mid of bag.how === 'far' ? [0] : t.belts) {
    const w = bag.how === 'far' ? t.width / 2 : t.belt / 2, x0 = t.x + mid - w, x1 = t.x + mid + w;
    for (let i = 0; i < round; i++) {
      loop.at((i / round) * loop.length, f); loop.at(((i + 1) / round) * loop.length, g);
      const quad = (rows: readonly (readonly [readonly number[], number, number, number, number, number])[]): void => { for (const k of [0, 1, 2, 0, 2, 3]) { const [fr, x, h, nx, na, nh] = rows[k]!; place(fr, x, 0, h, p); place(fr, nx, na, nh, n); n.y -= fr[1]!; n.z -= fr[0]!; bag.vert(p, n, c, PLAIN.x, PLAIN.y); } };
      quad([[f, x0, 0, 0, 0, 1], [g, x0, 0, 0, 0, 1], [g, x1, 0, 0, 0, 1], [f, x1, 0, 0, 0, 1]]);
      if (bag.how !== 'fine') continue;
      quad([[f, x0, -0.025, 0, 0, -1], [f, x1, -0.025, 0, 0, -1], [g, x1, -0.025, 0, 0, -1], [g, x0, -0.025, 0, 0, -1]]);
    }
  }
  if (bag.how === 'far') return;
  // A link: a foot across the belts and a rib standing on it, both ends bent up a little.
  const half = t.width / 2, l = t.long / 2, rib = t.long * 0.16, foot = t.high * 0.3, metal = new THREE.Color(t.metal), dark = metal.clone().multiplyScalar(0.62);
  type Face = readonly [readonly [number, number, number][], readonly [number, number, number], THREE.Color];
  const faces: Face[] = [];
  const block = (a0: number, a1: number, h0: number, h1: number, w: number, col: THREE.Color): void => {
    faces.push([[[-w, a0, h1], [-w, a1, h1], [w, a1, h1], [w, a0, h1]], [0, 0, 1], col], [[[-w, a1, h0], [w, a1, h0], [w, a1, h1], [-w, a1, h1]], [0, 1, 0], col], [[[-w, a0, h0], [w, a0, h0], [w, a0, h1], [-w, a0, h1]], [0, -1, 0], col]);
    for (const s of [1, -1]) faces.push([[[s * w, a0, h0], [s * w, a1, h0], [s * w, a1, h1], [s * w, a0, h1]], [s, 0, 0], col]);
  };
  if (bag.how === 'fine') { block(-l, l, 0, foot, half, dark); block(-rib, rib, foot, t.high, half - 0.02, metal); } else block(-l * 0.6, l * 0.6, 0, t.high, half, metal);
  const face = new THREE.Vector3(), way = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (let i = 0; i < t.links; i++) {
    loop.at(i * step, f, t.long); loop.at((i + 1) * step, g, t.long);
    for (const [q, no, col] of faces) {
      // (which way round its corners go, so that it faces out)
      place(f, ...q[0]!, p); e1.copy(place(f, ...q[1]!, way)).sub(p); e2.copy(place(f, ...q[2]!, way)).sub(p); face.crossVectors(e1, e2);
      place(f, ...no, n); n.y -= f[1]!; n.z -= f[0]!; place(g, ...no, nn); nn.y -= g[1]!; nn.z -= g[0]!;
      for (const k of face.dot(n) > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) {
        place(f, ...q[k]!, p).x += t.x; place(g, ...q[k]!, pn).x += t.x;
        bag.vert(p, n, col, PLAIN.x, PLAIN.y, pn, nn);
      }
    }
  }
}

/** What a machine's material listens to: how far it has driven in links of its track and in metres, and how bright its three lamps are. */
export interface Drive { uDrive: { value: THREE.Vector2 }; uLamps: { value: THREE.Vector3 } }

/** Paint, rubber, metal, snow and lamp glass in one: each corner of a triangle says how much it shines and whose lamp it is. */
export function worksMaterial(moves: boolean, map: THREE.Texture | null): { material: THREE.MeshStandardMaterial; drive: Drive } {
  const drive: Drive = { uDrive: { value: new THREE.Vector2() }, uLamps: { value: new THREE.Vector3() } };
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map, roughness: 0.3, metalness: 0, side: THREE.DoubleSide });
  mirror(m, 0.08, 0.6);
  const mirrored = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    mirrored.call(m, sh, r);
    Object.assign(sh.uniforms, drive);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 aFinish; varying vec2 vFinish;
        ${moves ? `uniform vec2 uDrive; attribute vec3 aNext, aNextNormal, aTurn;
        vec3 turned(vec3 v) { float a = uDrive.y * aTurn.z, c = cos(a), s = sin(a); return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c); }` : ''}`)
      .replace('#include <beginnormal_vertex>', moves ? 'vec3 objectNormal = mix(normal, aNextNormal, uDrive.x); if (aTurn.z > 0.0) objectNormal = turned(objectNormal);' : '#include <beginnormal_vertex>')
      .replace('#include <begin_vertex>', `vFinish = aFinish;
${moves ? 'vec3 transformed = mix(position, aNext, uDrive.x); if (aTurn.z > 0.0) { vec3 hub = vec3(0.0, aTurn.xy); transformed = hub + turned(transformed - hub); }' : '#include <begin_vertex>'}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFinish; uniform vec3 uLamps;')
      // (the inside of lacquered sheet metal is a dark lining, not the picture mirrored)
      .replace('#include <color_fragment>', '#include <color_fragment>\nif (!gl_FrontFacing && vFinish.x > 0.95) diffuseColor.rgb = vec3(0.03, 0.033, 0.037);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.85, roughnessFactor, vFinish.x);')
      .replace('indirectSpecular += sky * f;', 'indirectSpecular += sky * f * vFinish.x;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (vFinish.y > 0.5) totalEmissiveRadiance += diffuseColor.rgb * (vFinish.y < 1.5 ? uLamps.x : vFinish.y < 2.5 ? uLamps.y : uLamps.z);`);
  };
  m.customProgramCacheKey = () => `works ${moves}`;
  return { material: m, drive };
}

/** Window glass, as the helicopter's. */
export function paneMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0x0d1418, vertexColors: false, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide });
  mirror(m, 0.1, 0.95);
  return m;
}

/** The picture on a machine's flanks: its left side in the upper half, the right side in the lower. */
export class SidePicture {
  /** It covers `long` metres from z0 forward and `high` metres from y0 up. */
  constructor(private readonly z0: number, private readonly long: number, private readonly y0: number, private readonly high: number) {}

  spot(left: boolean): (p: THREE.Vector3) => readonly [number, number] {
    return (p) => {
      const u = (p.z - this.z0) / this.long, v = Math.min(0.985, Math.max(0.015, (p.y - this.y0) / this.high));
      return [left ? 1 - u : u, (left ? 0.5 : 0) + 0.5 * v];
    };
  }

  /** Draw both sides: X and Y turn metres on the machine into the picture's own, `m` is one metre up. Null without a page. */
  paint(width: number, height: number, draw: (g: CanvasRenderingContext2D, X: (z: number) => number, Y: (y: number) => number, m: number, left: boolean) => void): THREE.Texture | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!, tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const all = (): void => {
      for (const left of [true, false]) {
        g.save();
        g.beginPath(); g.rect(0, left ? 0 : height / 2, width, height / 2); g.clip();
        const m = height / 2 / this.high;
        draw(g, (z) => { const u = (z - this.z0) / this.long; return (left ? 1 - u : u) * width; }, (y) => (left ? height / 2 : height) - (y - this.y0) * m, m, left);
        g.restore();
      }
      // The white spot for everything painted plainly.
      g.fillStyle = '#fff'; g.fillRect(0, 0, width * 0.01, height * 0.012);
      tex.needsUpdate = true;
    };
    all();
    // (the game's letters may still be on their way)
    void document.fonts?.load('40px Anton').then((f) => { if (f.length) all(); }, () => undefined);
    return tex;
  }
}

/** A word in the game's letters, its middle at (x, y), `high` pixels tall. */
export function word(g: CanvasRenderingContext2D, text: string, x: number, y: number, high: number, colour: string, wide = 1): void {
  g.save(); g.translate(x, y); g.scale(wide, 1);
  g.font = `${high}px Anton, Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = colour;
  g.fillText(text, 0, 0); g.restore();
}
