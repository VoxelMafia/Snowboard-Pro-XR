import * as THREE from 'three';

/** Radius of the cross-section at path parameter t (0..1) and ring angle a (rad, 0 = reference side). */
export type RadiusFn = (t: number, a: number) => number;

/**
 * A smooth tube swept along a Catmull-Rom path through moving control points, rebuilt on the CPU
 * every frame. Used for cloth (sleeves, pant legs, jacket body): the cross-section can be elliptical
 * and rippled (folds), and bends stay continuous through knees and elbows with no seams or
 * interpenetrating primitives. A few hundred vertices each, so per-frame rebuilds are cheap.
 */
export class Loft {
  readonly mesh: THREE.Mesh;
  readonly geo = new THREE.BufferGeometry();
  readonly points: THREE.Vector3[];
  private readonly curve: THREE.CatmullRomCurve3;
  private readonly pos: Float32Array;
  private readonly nrm: Float32Array;
  private readonly centers: Float32Array;
  private readonly p = new THREE.Vector3();
  private readonly t = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly ref = new THREE.Vector3();

  constructor(controlPoints: number, readonly rings: number, readonly seg: number, mat: THREE.Material, vRepeat = 1) {
    this.points = Array.from({ length: controlPoints }, () => new THREE.Vector3());
    this.curve = new THREE.CatmullRomCurve3(this.points, false, 'centripetal');
    const verts = rings * (seg + 1);
    this.pos = new Float32Array(verts * 3);
    this.nrm = new Float32Array(verts * 3);
    this.centers = new Float32Array(rings * 3);
    const uv = new Float32Array(verts * 2);
    const idx: number[] = [];
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j <= seg; j++) {
        const k = i * (seg + 1) + j;
        uv[k * 2] = j / seg;
        uv[k * 2 + 1] = (i / (rings - 1)) * vRepeat;
        if (i < rings - 1 && j < seg) {
          const a = k, b2 = k + seg + 1;
          idx.push(a, b2, a + 1, a + 1, b2, b2 + 1);
        }
      }
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.geo.setIndex(idx);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false; // vertices move every frame; the rider is always on screen
  }

  /** Bake a static grey multiplier per vertex (fake ambient occlusion); MeshBatch multiplies it into the part colour. */
  shade(fn: RadiusFn): this {
    const { rings, seg } = this;
    const col = new Float32Array(rings * (seg + 1) * 3);
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j <= seg; j++) {
        const s = fn(i / (rings - 1), ((j % seg) / seg) * Math.PI * 2);
        col.fill(s, (i * (seg + 1) + j) * 3, (i * (seg + 1) + j) * 3 + 3);
      }
    }
    this.geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return this;
  }

  /** Bake a static colour per vertex (panels, piping, trims; include any shading). out is [r, g, b] in linear space. */
  paint(fn: (t: number, a: number, out: number[]) => void): this {
    const { rings, seg } = this;
    const col = new Float32Array(rings * (seg + 1) * 3);
    const out = [1, 1, 1];
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j <= seg; j++) {
        fn(i / (rings - 1), ((j % seg) / seg) * Math.PI * 2, out);
        col.set(out, (i * (seg + 1) + j) * 3);
      }
    }
    this.geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return this;
  }

  /**
   * Rebuild the surface. refSide: direction that angle 0 of each ring points toward (projected
   * perpendicular to the path), e.g. "front" for a torso so elliptical sections stay oriented.
   * fix: optional per-vertex correction (position array, offset, path parameter) run before normals are built.
   */
  update(refSide: THREE.Vector3, radius: RadiusFn, fix?: (pos: Float32Array, k: number, u: number) => void): void {
    const { rings, seg, pos, centers } = this;
    // Ring centres along the curve; tangents by central differences (cheaper than getTangent).
    for (let i = 0; i < rings; i++) {
      this.curve.getPoint(i / (rings - 1), this.p);
      centers[i * 3] = this.p.x; centers[i * 3 + 1] = this.p.y; centers[i * 3 + 2] = this.p.z;
    }
    for (let i = 0; i < rings; i++) {
      const i0 = Math.max(0, i - 1) * 3, i1 = Math.min(rings - 1, i + 1) * 3;
      this.t.set(centers[i1]! - centers[i0]!, centers[i1 + 1]! - centers[i0 + 1]!, centers[i1 + 2]! - centers[i0 + 2]!).normalize();
      this.p.set(centers[i * 3]!, centers[i * 3 + 1]!, centers[i * 3 + 2]!);
      // Parallel transport: the first ring is oriented by refSide, later rings carry the previous
      // ring's frame along the path so sections never flip or twist when the path turns toward refSide.
      if (i === 0) {
        this.ref.copy(refSide).addScaledVector(this.t, -refSide.dot(this.t));
        if (this.ref.lengthSq() < 1e-6) this.ref.set(0, 1, 0).addScaledVector(this.t, -this.t.y);
        if (this.ref.lengthSq() < 1e-6) this.ref.set(1, 0, 0).addScaledVector(this.t, -this.t.x);
      } else {
        this.ref.copy(this.n).addScaledVector(this.t, -this.n.dot(this.t));
      }
      this.n.copy(this.ref).normalize();
      this.b.crossVectors(this.t, this.n);
      const u = i / (rings - 1);
      for (let j = 0; j < seg; j++) {
        const a = (j / seg) * Math.PI * 2;
        const r = radius(u, a);
        const c = Math.cos(a) * r, s = Math.sin(a) * r;
        const k = (i * (seg + 1) + j) * 3;
        pos[k] = this.p.x + this.n.x * c + this.b.x * s;
        pos[k + 1] = this.p.y + this.n.y * c + this.b.y * s;
        pos[k + 2] = this.p.z + this.n.z * c + this.b.z * s;
        if (fix) fix(pos, k, u);
      }
      // Seam vertex duplicates the first (UV wrap).
      const k0 = i * (seg + 1) * 3, ks = k0 + seg * 3;
      pos[ks] = pos[k0]!; pos[ks + 1] = pos[k0 + 1]!; pos[ks + 2] = pos[k0 + 2]!;
    }
    // Normals from the surface grid by central differences: cross(d/d angle, d/d length).
    const nrm = this.nrm;
    const row = seg + 1;
    for (let i = 0; i < rings; i++) {
      const ia = Math.max(0, i - 1), ib = Math.min(rings - 1, i + 1);
      for (let j = 0; j < seg; j++) {
        const jp = (j + 1) % seg, jm = (j + seg - 1) % seg;
        const kp = (i * row + jp) * 3, km = (i * row + jm) * 3;
        const ka = (ia * row + j) * 3, kb = (ib * row + j) * 3;
        const ax = pos[kp]! - pos[km]!, ay = pos[kp + 1]! - pos[km + 1]!, az = pos[kp + 2]! - pos[km + 2]!;
        const tx = pos[kb]! - pos[ka]!, ty = pos[kb + 1]! - pos[ka + 1]!, tz = pos[kb + 2]! - pos[ka + 2]!;
        let nx = ay * tz - az * ty, ny = az * tx - ax * tz, nz = ax * ty - ay * tx;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= -l; ny /= -l; nz /= -l; // sign matches the index winding (outward)
        const k = (i * row + j) * 3;
        nrm[k] = nx; nrm[k + 1] = ny; nrm[k + 2] = nz;
      }
      const k0 = i * row * 3, ks = k0 + seg * 3;
      nrm[ks] = nrm[k0]!; nrm[ks + 1] = nrm[k0 + 1]!; nrm[ks + 2] = nrm[k0 + 2]!;
    }
    this.geo.attributes.position!.needsUpdate = true;
    this.geo.attributes.normal!.needsUpdate = true;
  }
}

/** Piecewise-linear profile lookup: keys are [t, value] sorted by t; smoothstepped between keys. */
export function profile(keys: readonly (readonly [number, number])[], t: number): number {
  if (t <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i]!;
    if (t <= t1) {
      const [t0, v0] = keys[i - 1]!;
      const x = (t - t0) / (t1 - t0);
      return v0 + (v1 - v0) * x * x * (3 - 2 * x);
    }
  }
  return keys[keys.length - 1]![1];
}

/** Ellipse radius at angle a for half-axes rx (angle 0 side) and ry (angle 90 degrees side). */
/** Superellipse radius: n = 2 is an ellipse, larger n squares the section off (a torso is boxier than a tube). */
export function superellipse(rx: number, ry: number, a: number, n: number): number {
  const c = Math.abs(Math.cos(a)) / rx, s = Math.abs(Math.sin(a)) / ry;
  return Math.pow(Math.pow(c, n) + Math.pow(s, n), -1 / n);
}

export function ellipse(rx: number, ry: number, a: number): number {
  const c = Math.cos(a) / rx, s = Math.sin(a) / ry;
  return 1 / Math.sqrt(c * c + s * s);
}
