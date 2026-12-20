import * as THREE from 'three';
import { valueNoise2 } from '../core/Rng';
import { addSnowCap } from './SnowCap';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import { ARCH_DEPTH, ARCH_WALL, archRise, CAVE_WALL, LEG, type Arch, type Cave, type CaveGround, type IceCaves } from '../terrain/IceCaves';

/** Arc steps over a vault. */
const ARC = 16;
/** Ring spacing down a cave, m. */
const STEP = 2;

export interface CaveRenderSpline {
  toWorldXZ(s: number, l: number, out: Float64Array): Float64Array;
}

/**
 * Draws the ice caves and windows near the rider. A cave is one mesh: its scalloped blue inside
 * (glowing deeper blue the further it is from daylight, bright round the roof shafts), its outer
 * skin with snow on the crown, solid rims at both mouths and short icicles hanging off the rim
 * well over head height. Each roof shaft is a soft additive beam of daylight down to the snow. A
 * window is the same vault, a few metres deep, in ice or rock.
 *
 * Meshes are built once when their section comes near (never per frame) and dropped when it is
 * left behind; the materials are shared.
 */
export class IceCaveRenderer {
  readonly group = new THREE.Group();
  private readonly built = new Map<number, THREE.Object3D>();
  private readonly anchors = new Map<number, THREE.Vector3>();
  private readonly origin = new THREE.Vector3();
  private readonly w = new Float64Array(2);
  private readonly mats: THREE.Material[];
  private readonly rockMats: THREE.Material[];
  private readonly beamMat: THREE.MeshBasicMaterial;
  private readonly beamGeo: THREE.CylinderGeometry;
  private lastKey = NaN;
  private readonly wanted = new Set<number>();

  constructor(
    private readonly caves: IceCaves,
    private readonly fp: FeaturePlacer,
    private readonly ground: CaveGround,
    private readonly spline: CaveRenderSpline,
    private readonly shadows: boolean,
  ) {
    // The inside glows: light reaching it has travelled through ice and lost its reds.
    const inside = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.18, metalness: 0, emissive: 0x0b4a8f, emissiveIntensity: 0.6, side: THREE.DoubleSide });
        const outside = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0, emissive: 0x0a2440, emissiveIntensity: 0.3 });
    this.mats = [inside, outside];
    const rockIn = addSnowCap(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide }), 0.55, 'rockArch');
    this.rockMats = [rockIn, rockIn];
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xcff0ff, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.beamGeo = new THREE.CylinderGeometry(1.1, 1.7, 1, 12, 1, true);
    this.beamGeo.translate(0, -0.5, 0); // hangs down from its top
  }

  setOrigin(o: THREE.Vector3): void {
    this.origin.copy(o);
    this.built.forEach((m, id) => { m.position.copy(this.anchors.get(id)!).sub(o); });
  }

  /** Builds what has come near, drops what is behind. Cheap when nothing changed. */
  update(riderS: number, riderL: number): void {
    const L = this.fp.sectionLength, k = Math.floor(riderS / L), b = this.fp.bandOf(riderL);
    const key = k * 64 + b;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.wanted.clear();
    for (let q = k - 1; q <= k + 1; q++) for (let bb = b - 1; bb <= b + 1; bb++) {
      for (const c of this.caves.caves(q, bb)) { this.wanted.add(c.id); if (!this.built.has(c.id)) this.add(c.id, this.buildCave(c)); }
      for (const a of this.caves.arches(q, bb)) { this.wanted.add(a.id); if (!this.built.has(a.id)) this.add(a.id, this.buildArch(a)); }
    }
    this.built.forEach((m, id) => {
      if (this.wanted.has(id)) return;
      this.group.remove(m);
      m.traverse((o) => { if (o instanceof THREE.Mesh && o.geometry !== this.beamGeo) o.geometry.dispose(); });
      this.built.delete(id);
      this.anchors.delete(id);
    });
  }

  private add(id: number, built: { obj: THREE.Object3D; anchor: THREE.Vector3 }): void {
    built.obj.position.copy(built.anchor).sub(this.origin);
    this.group.add(built.obj);
    this.built.set(id, built.obj);
    this.anchors.set(id, built.anchor);
  }

  private buildCave(c: Cave): { obj: THREE.Object3D; anchor: THREE.Vector3 } {
    const ss: number[] = [];
    for (let s = c.s0; s < c.s1; s += STEP) ss.push(s);
    ss.push(c.s1);
    const rise = c.height - LEG;
    const anchor = this.at(c.s0, c.l);
    const obj = new THREE.Group();
    const mesh = this.shell(ss, c.l, c.half, () => rise, CAVE_WALL, true, c.shafts, anchor, c.id);
    obj.add(mesh);
    for (const sh of c.shafts) {
      // Daylight through the hole in the crown, down to the snow.
      const top = this.at(sh, c.l), foot = this.ground.heightLocal(sh, c.l);
      const roofY = foot + LEG + rise;
      const beam = new THREE.Mesh(this.beamGeo, this.beamMat);
      beam.position.set(top.x - anchor.x, roofY - anchor.y, top.z - anchor.z);
      beam.scale.set(1, roofY - foot, 1);
      beam.renderOrder = 2;
      obj.add(beam);
    }
    return { obj, anchor };
  }

  private buildArch(a: Arch): { obj: THREE.Object3D; anchor: THREE.Vector3 } {
    const g = this.ground;
    const rise = archRise(a.top, g.heightLocal(a.s, a.l - a.half), g.heightLocal(a.s, a.l + a.half));
    const ss = [a.s - ARCH_DEPTH / 2, a.s + ARCH_DEPTH / 2];
    const anchor = this.at(ss[0]!, a.l);
    return { obj: this.shell(ss, a.l, a.half, () => rise, ARCH_WALL, a.ice, [], anchor, a.id), anchor };
  }

  /** World point on the snow at (s, l). */
  private at(s: number, l: number): THREE.Vector3 {
    this.spline.toWorldXZ(s, l, this.w);
    return new THREE.Vector3(this.w[0]!, this.ground.heightLocal(s, l), this.w[1]!);
  }

  /**
   * A vault swept down the rings `ss`: inside, outside, both mouth rims, icicles on ice mouths.
   * Positions are relative to `anchor`.
   */
  private shell(ss: readonly number[], l: number, half: number, riseAt: (s: number) => number, wall: number, ice: boolean,
    shafts: readonly number[], anchor: THREE.Vector3, id: number): THREE.Mesh {
    const g = this.ground, sp = this.spline, w = this.w;
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const n = ss.length, seed = id % 100003;
    // Profile points: leg foot, leg top, the arc, the other leg (dl factor, height over foot, arc sine).
    const prof: { c: number; up: number; sn: number }[] = [{ c: 1, up: -0.8, sn: 0 }, { c: 1, up: 0, sn: 0 }];
    for (let j = 1; j < ARC; j++) { const th = (Math.PI * j) / ARC; prof.push({ c: Math.cos(th), up: 0, sn: Math.sin(th) }); }
    prof.push({ c: -1, up: 0, sn: 0 }, { c: -1, up: -0.8, sn: 0 });
    const P = prof.length;
    const shaft = (s: number, j: number): boolean => {
      if (j < P / 2 - 1.5 || j > P / 2 + 0.5) return false;
      for (const sh of shafts) if (Math.abs(s - sh) < 1.6) return true;
      return false;
    };
    const point = (s: number, dl: number, y: number, out: number[]): void => {
      sp.toWorldXZ(s, l + dl, w);
      out.push(w[0]! - anchor.x, y - anchor.y, w[1]! - anchor.z);
    };
    /** One vertex of the inside (k=0) or the outside (k=1) skin. */
    const vert = (i: number, j: number, k: number, colOverride?: [number, number, number]): void => {
      const s = ss[i]!, p = prof[j]!, rise = riseAt(s);
      const lo = g.heightLocal(s, l - half), hi = g.heightLocal(s, l + half);
      const r = k === 0 ? half : half + wall;
      const dl = r * p.c;
      const foot = lo + (hi - lo) * (Math.max(-1, Math.min(1, dl / half)) + 1) / 2;
      const vr = k === 0 ? rise : rise + wall;
      let y = foot + (p.up < 0 ? p.up : LEG + vr * p.sn);
      let d = dl;
      // Air through the tube scallops the inside into dimples (outward, so the ice never closes in).
      const dimple = k === 0 ? valueNoise2(seed, s * 0.9, j * 1.3) : 0;
      if (k === 0 && p.up >= 0) { const o = 0.28 * dimple; d += p.c * o; y += p.sn * o; }
      point(s, d, y, pos);
      if (colOverride) { col.push(...colOverride); return; }
      if (!ice) {
        // Wind-carved rock, a cap of snow on top.
        const snow = k === 1 && p.sn > 0.55 ? 1 : 0;
        const t = 0.32 + 0.12 * valueNoise2(seed + 5, s * 0.5, j * 0.8);
        col.push(snow ? 0.94 : t * 1.05, snow ? 0.96 : t, snow ? 1 : t * 0.92);
        return;
      }
      if (k === 1) {
        // Outside: snow on the crown, blue ice down the flanks.
        // Outside: a mound of old snow over the ice, only its lowest flanks scoured to blue.
        const snow = Math.min(1, Math.max(0, p.sn * 2.2 + (p.up < 0 ? -1 : 0)));
        col.push(0.5 + 0.44 * snow, 0.75 + 0.21 * snow, 0.94 + 0.06 * snow);
        return;
      }
      // Inside: pale cyan at the mouths, deep blue in the middle, bright under a shaft.
      const end = Math.min(s - ss[0]!, ss[n - 1]! - s);
      let deep = Math.min(1, end / 14);
      for (const sh of shafts) deep *= 0.45 + 0.55 * Math.min(1, Math.abs(s - sh) / 7);
      const shade = 0.82 + 0.18 * dimple;
      col.push((0.78 - 0.66 * deep) * shade, (0.93 - 0.5 * deep) * shade, (1 - 0.12 * deep) * shade);
    };
    const quad = (a: number, b: number, c: number, d: number): void => { idx.push(a, b, c, a, c, d); };
    // Skins: inside faces in, outside faces out.
    const base = [0, 0], ends = [0, 0];
    for (let k = 0; k < 2; k++) {
      base[k] = pos.length / 3;
      for (let i = 0; i < n; i++) for (let j = 0; j < P; j++) vert(i, j, k);
      for (let i = 0; i + 1 < n; i++) for (let j = 0; j + 1 < P; j++) {
        if (shaft((ss[i]! + ss[i + 1]!) / 2, j)) continue;
        const a = base[k]! + i * P + j, b = a + P, c = b + 1, d = a + 1;
        if (k === 0) quad(a, d, c, b); else quad(a, b, c, d);
      }
      ends[k] = idx.length;
    }
    // Mouth rims: the ice's thickness, closing inside to outside at both ends.
    const rimCol: [number, number, number] = ice ? [0.8, 0.93, 1] : [0.38, 0.36, 0.34];
    for (const i of [0, n - 1]) {
      const r0 = pos.length / 3;
      for (let j = 0; j < P; j++) { vert(i, j, 0, rimCol); vert(i, j, 1, rimCol); }
      for (let j = 0; j + 1 < P; j++) {
        const a = r0 + j * 2, b = a + 1, c = a + 3, d = a + 2;
        if (i === 0) quad(a, b, c, d); else quad(a, d, c, b);
      }
    }
    // Icicles off the mouth rims, short and high: never down into the riding space.
    if (ice && n > 2) {
      for (const i of [0, n - 1]) {
        const s = ss[i]!, rise = riseAt(s);
        for (let j = 4; j < P - 4; j++) {
          const p = prof[j]!;
          if (((seed + j * 7 + i) % 3) === 0) continue;
          const len = 0.35 + 0.7 * valueNoise2(seed + 11, j * 1.7, i);
          if (p.sn * rise + LEG - len < 3.2) continue;
          const lo = g.heightLocal(s, l - half), hi = g.heightLocal(s, l + half);
          const dl = half * p.c, foot = lo + (hi - lo) * (Math.max(-1, Math.min(1, dl / half)) + 1) / 2;
          const y = foot + LEG + rise * p.sn, ds = i === 0 ? 0.25 : -0.25, rr = 0.13;
          const v0 = pos.length / 3;
          point(s + ds - rr, dl - rr, y, pos); point(s + ds - rr, dl + rr, y, pos);
          point(s + ds + rr, dl + rr, y, pos); point(s + ds + rr, dl - rr, y, pos);
          point(s + ds, dl, y - len, pos);
          for (let q = 0; q < 5; q++) col.push(0.8, 0.94, 1);
          idx.push(v0, v0 + 1, v0 + 4, v0 + 1, v0 + 2, v0 + 4, v0 + 2, v0 + 3, v0 + 4, v0 + 3, v0, v0 + 4);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // The inside skin glows; the outside skin, rims and icicles are lit like the snow round them.
    geo.addGroup(0, ends[0]!, 0);
    geo.addGroup(ends[0]!, idx.length - ends[0]!, 1);
    const mesh = new THREE.Mesh(geo, ice ? this.mats : this.rockMats);
    mesh.castShadow = this.shadows;
    mesh.receiveShadow = this.shadows;
    return mesh;
  }
}
