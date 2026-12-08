import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2 } from '../core/Rng';
import type { GroundSample } from '../terrain/Ground';
import { PowderCloud } from './PowderCloud';
import type { SlopeWorld } from './SlopeHazard';
import type { SlabRelease } from './SlabRelease';

/**
 * What the slide looks like, in five draw calls with every buffer allocated once:
 *
 * - cracks: shooting cracks racing across the snow, dark ribbons with a pale rim, flat on it;
 * - crown:  one extruded fracture wall following the terrain across the slab, 0.5-1.5 m of clean
 *           blue-white face with the darker weak layer near its foot and a jagged top, its flanks
 *           running down the sides of the slide;
 * - debris: a churning sheet of moving snow (a deforming rough surface) with lumpy, rounded slab
 *           chunks of mixed sizes tumbling half sunk in it, piling up at the run-out;
 * - chunks: one InstancedMesh of a displaced icosahedron, scaled non-uniformly per chunk;
 * - cloud:  the powder cloud (PowderCloud): golden-lit billows 30-60 m tall off the front.
 *
 * World-space positions under a group sitting at -origin (the floating-origin re-centre needs
 * nothing from here). `whiteout` is 0..1 how deep the camera is inside the cloud (the host
 * whitens the view with it).
 */
const CRACKS = 18, CRACK_SEGS = 7;
/** Crown path: flank columns down each side plus columns across; rows up the face. */
const FLANK = 10, ACROSS = 40, CROWN_COLS = FLANK + ACROSS + FLANK, CROWN_ROWS = 5;
/** How far the flanks run down the sides, m. */
const FLANK_LEN = 45;

export interface FxQuality {
  chunks: number;
  cloud: number;
  /** Debris sheet grid: across x along. */
  sheetX: number;
  sheetS: number;
}

export const FX_DESKTOP: FxQuality = { chunks: 240, cloud: 90, sheetX: 14, sheetS: 24 };
export const FX_QUEST: FxQuality = { chunks: 90, cloud: 36, sheetX: 9, sheetS: 14 };

export class AvalancheFx {
  readonly group = new THREE.Group();
  readonly cloud: PowderCloud;
  /** 0..1 how far inside the powder cloud the camera is (read after update()). */
  whiteout = 0;
  /** A white sheet just in front of the eye, shown only while the cloud swallows the camera. */
  readonly veil = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ color: 0xf4f7fb, transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false, toneMapped: false }));
  /** Per crack segment two flat quads (rim under, dark core over): 8 vertices, 12 indices. */
  private readonly crackPos = new Float32Array(CRACKS * CRACK_SEGS * 8 * 3);
  private readonly crackGeo = new THREE.BufferGeometry();
  private readonly cracks: THREE.Mesh;
  private readonly crownPos = new Float32Array(CROWN_COLS * CROWN_ROWS * 3);
  private readonly crownGeo = new THREE.BufferGeometry();
  private readonly crown: THREE.Mesh;
  private readonly sheetPos: Float32Array;
  private readonly sheetGeo = new THREE.BufferGeometry();
  private readonly sheet: THREE.Mesh;
  private readonly chunks: THREE.InstancedMesh;
  /** Per chunk: place in the debris (0 tail .. 1 front), across (-1..1), size, shape, spin, phase. */
  private readonly bu: Float32Array;
  private readonly bv: Float32Array;
  private readonly bs: Float32Array;
  private readonly bx: Float32Array;
  private readonly bz: Float32Array;
  private readonly bw: Float32Array;
  private readonly bp: Float32Array;
  private readonly a = new Float64Array(3);
  private readonly b = new Float64Array(3);
  private readonly dummy = new THREE.Object3D();
  private readonly w = new Float64Array(2);
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'powder' };
  private crackGrow = 0;
  private crownBuilt = false;
  private cloudCarry = 0;
  /** Tumble clock: runs while the debris moves, stops when it piles up. */
  private churn = 0;
  /** 0 flowing .. 1 come to rest at the run-out. */
  private settle = 0;

  constructor(private readonly world: SlopeWorld, readonly q: FxQuality = FX_DESKTOP) {
    // Cracks.
    const nSeg = CRACKS * CRACK_SEGS;
    const col = new Float32Array(nSeg * 8 * 3), cIdx: number[] = [];
    for (let i = 0; i < nSeg; i++) {
      for (let v = 0; v < 8; v++) col.set(v < 4 ? [0.97, 0.98, 1] : [0.04, 0.06, 0.09], (i * 8 + v) * 3);
      for (const o of [i * 8, i * 8 + 4]) cIdx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    this.crackGeo.setIndex(cIdx);
    this.crackGeo.setAttribute('position', new THREE.BufferAttribute(this.crackPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.crackGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.cracks = new THREE.Mesh(this.crackGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false }));

    // Crown: rows 0 foot (in the bed), 1 top of the weak layer, 2 first slab layer, 3 top of the face, 4 lip.
    const crownCol = new Float32Array(CROWN_COLS * CROWN_ROWS * 3);
    const ROW_COL = [[0.36, 0.45, 0.58], [0.42, 0.52, 0.66], [0.74, 0.83, 0.94], [0.9, 0.95, 1], [1, 1, 1]];
    const crIdx: number[] = [];
    for (let i = 0; i < CROWN_COLS; i++) {
      for (let r = 0; r < CROWN_ROWS; r++) {
        // Faint layering in the slab: every other column a shade bluer.
        const k = r >= 2 && r < 4 && i % 3 === 0 ? 0.95 : 1;
        crownCol.set(ROW_COL[r]!.map((c) => c * k), (i * CROWN_ROWS + r) * 3);
      }
      if (i < CROWN_COLS - 1) {
        for (let r = 0; r < CROWN_ROWS - 1; r++) {
          const a = i * CROWN_ROWS + r, b = a + CROWN_ROWS;
          crIdx.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
    }
    this.crownGeo.setIndex(crIdx);
    this.crownGeo.setAttribute('position', new THREE.BufferAttribute(this.crownPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.crownGeo.setAttribute('color', new THREE.BufferAttribute(crownCol, 3));
    this.crownGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(CROWN_COLS * CROWN_ROWS * 3), 3));
    this.crown = new THREE.Mesh(this.crownGeo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));

    // Debris sheet: a grid from the tail to the front, rebuilt in place each frame.
    const { sheetX: nx, sheetS: ns } = q;
    this.sheetPos = new Float32Array(nx * ns * 3);
    const sIdx: number[] = [];
    for (let j = 0; j < ns - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i, b = a + nx;
        sIdx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    this.sheetGeo.setIndex(sIdx);
    this.sheetGeo.setAttribute('position', new THREE.BufferAttribute(this.sheetPos, 3).setUsage(THREE.DynamicDrawUsage));
    // Rough, broken-up snow: flat shading gives every facet its own light without per-frame normals.
    this.sheet = new THREE.Mesh(this.sheetGeo, new THREE.MeshLambertMaterial({ color: 0xb4c2d4, flatShading: true, side: THREE.DoubleSide }));

    // Chunks: one lumpy rounded rock of snow, shaded darker underneath.
    this.chunks = new THREE.InstancedMesh(lumpGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), q.chunks);
    this.chunks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const n = q.chunks;
    this.bu = new Float32Array(n); this.bv = new Float32Array(n); this.bs = new Float32Array(n);
    this.bx = new Float32Array(n); this.bz = new Float32Array(n); this.bw = new Float32Array(n); this.bp = new Float32Array(n);
    // Fixed scatter: the same slab breaks the same way every time. Many small, a few big.
    for (let i = 0; i < n; i++) {
      const h = (k: number): number => hash2(i, k) / 4294967296;
      this.bu[i] = h(1);
      this.bv[i] = h(2) * 2 - 1;
      this.bs[i] = 0.4 + 1.6 * h(3) ** 1.3;
      this.bx[i] = 0.7 + 0.6 * h(4);
      this.bz[i] = 0.7 + 0.6 * h(5);
      this.bw[i] = 1.5 + 3 * h(6);
      this.bp[i] = h(7) * 6.283;
    }

    this.cloud = new PowderCloud(q.cloud);
    for (const m of [this.cracks, this.crown, this.sheet, this.chunks, this.cloud.mesh]) m.frustumCulled = false;
    this.group.add(this.cracks, this.crown, this.sheet, this.chunks, this.cloud.mesh);
    this.veil.position.z = -0.3;
    this.veil.renderOrder = 60;
    this.veil.frustumCulled = false;
    this.veil.visible = false;
    this.hide();
  }

  /** Hang the whiteout veil on the camera (desktop and headset alike). */
  attachVeil(camera: THREE.Camera): void {
    camera.add(this.veil);
  }

  hide(): void {
    this.group.visible = false;
    this.cracks.visible = this.crown.visible = this.sheet.visible = this.chunks.visible = false;
    this.crackGrow = 0;
    this.crownBuilt = false;
    this.churn = this.settle = 0;
    this.whiteout = 0;
    this.veil.visible = false;
    this.cloud.clear();
  }

  // --- Cracks -------------------------------------------------------------------------------------

  /** Shooting cracks from the rider's feet, jagged lines racing out across the slope. */
  private buildCracks(slide: SlabRelease): void {
    let k = 0;
    for (let c = 0; c < CRACKS; c++) {
      // Mostly across the slope (that's how a slab fails), a few up and down it.
      const side = c % 2 ? 1 : -1;
      const ang = side * (Math.PI / 2) + ((c * 0.618) % 1 - 0.5) * 1.1;
      let s = slide.triggerS, l = slide.centreL;
      const len = 4 + ((c * 0.7548) % 1) * 9;
      for (let j = 0; j < CRACK_SEGS; j++) {
        const s2 = s + Math.cos(ang) * len / CRACK_SEGS + Math.sin(c * 7 + j * 3.1) * 0.5;
        const l2 = l + Math.sin(ang) * len / CRACK_SEGS + Math.cos(c * 5 + j * 2.3) * 0.5;
        // Wide at the rider, tapering out: 6 cm core with a 12 cm rim, down to half.
        const wdt = 1 - 0.5 * (j / CRACK_SEGS);
        k = this.ribbon(k, s, l, s2, l2, 0.06 * wdt, 0.03 * wdt);
        s = s2; l = l2;
      }
    }
    this.crackGeo.attributes.position!.needsUpdate = true;
  }

  /** Two flat quads from (s, l) to (s2, l2): rim (half-width `rim`) then the dark core (`core`). */
  private ribbon(k: number, s: number, l: number, s2: number, l2: number, rim: number, core: number): number {
    const a = this.a, b = this.b, p = this.crackPos;
    this.ground(s, l, a);
    this.ground(s2, l2, b);
    let px = -(b[2]! - a[2]!), pz = b[0]! - a[0]!;
    const n = Math.hypot(px, pz) || 1;
    px /= n; pz /= n;
    for (let pass = 0; pass < 2; pass++) {
      const half = pass ? core : rim, up = pass ? 0.03 : 0.02;
      p[k++] = a[0]! + px * half; p[k++] = a[1]! + up; p[k++] = a[2]! + pz * half;
      p[k++] = a[0]! - px * half; p[k++] = a[1]! + up; p[k++] = a[2]! - pz * half;
      p[k++] = b[0]! + px * half; p[k++] = b[1]! + up; p[k++] = b[2]! + pz * half;
      p[k++] = b[0]! - px * half; p[k++] = b[1]! + up; p[k++] = b[2]! - pz * half;
    }
    return k;
  }

  /** World (x, ground height, z) of (s, l). */
  private ground(s: number, l: number, out: Float64Array): void {
    this.world.toWorldXZ(s, l, this.w);
    out[0] = this.w[0]!; out[2] = this.w[1]!;
    out[1] = this.world.ground.sample(out[0], out[2], this.gs).height;
  }

  // --- Crown --------------------------------------------------------------------------------------

  /**
   * One continuous fracture wall: down the left flank's foot, up to the crown, across, and down
   * the right flank, each column a vertical cut from the bed to the jagged top of the slab.
   */
  private buildCrown(slide: SlabRelease): void {
    const p = this.crownPos, hw = slide.halfWidth;
    let k = 0;
    for (let i = 0; i < CROWN_COLS; i++) {
      let s: number, l: number, tall: number;
      if (i < FLANK) {
        const f = 1 - i / FLANK; // 1 at the flank's lower end
        s = slide.crownS + FLANK_LEN * f; l = slide.centreL - hw - 1.5 * f; tall = 1 - 0.8 * f;
      } else if (i >= FLANK + ACROSS) {
        const f = (i - FLANK - ACROSS + 1) / FLANK;
        s = slide.crownS + FLANK_LEN * f; l = slide.centreL + hw + 1.5 * f; tall = 1 - 0.8 * f;
      } else {
        const u = ((i - FLANK) / (ACROSS - 1)) * 2 - 1;
        // A crown bows uphill in the middle and wanders a little.
        s = slide.crownS - (1 - u * u) * 4 + Math.sin(i * 2.7) * 0.5;
        l = slide.centreL + u * hw;
        tall = 1;
      }
      this.ground(s, l, this.a);
      const g = this.a[1]!;
      // Slab depth 0.5-1.5 m: deeper where it was loaded; the top edge broken and jagged.
      const depth = (0.85 + 0.45 * Math.sin(i * 0.37) + 0.2 * Math.sin(i * 2.9)) * tall;
      const rows = [-0.35, 0.12 * tall, 0.22 * tall, depth, depth - 0.12];
      for (let r = 0; r < CROWN_ROWS; r++) {
        // The lip curls out over the bed by a hand's width, downhill.
        const lip = r === 4 ? 0.35 : 0;
        if (lip) this.world.toWorldXZ(s + lip, l, this.w); else this.world.toWorldXZ(s, l, this.w);
        p[k++] = this.w[0]!; p[k++] = g + rows[r]!; p[k++] = this.w[1]!;
      }
    }
    this.crownGeo.attributes.position!.needsUpdate = true;
    this.crownGeo.computeVertexNormals();
    this.crownGeo.computeBoundingSphere();
  }

  // --- Per frame ----------------------------------------------------------------------------------

  /** Per frame. `origin` is the render origin, `eye` the camera in render space. */
  update(dt: number, slide: SlabRelease, origin: THREE.Vector3, eye?: THREE.Vector3): void {
    const ph = slide.phase;
    if (ph === 'none' || ph === 'armed') { if (this.group.visible) this.hide(); return; }
    this.group.visible = true;
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    // Cracks shoot out in the first fraction of a second, then linger until the slab has gone.
    if (slide.whumpf || (ph === 'warning' && this.crackGrow === 0)) { this.buildCracks(slide); this.crackGrow = 0.001; }
    if (this.crackGrow > 0) {
      this.crackGrow = Math.min(1, this.crackGrow + dt * 3);
      this.cracks.visible = ph === 'warning' || (ph === 'sliding' && slide.time < 2);
      this.crackGeo.setDrawRange(0, Math.floor(CRACKS * CRACK_SEGS * this.crackGrow) * 12);
    }
    if (ph === 'warning') return;
    if (!this.crownBuilt) { this.buildCrown(slide); this.crownBuilt = true; }
    this.crown.visible = this.sheet.visible = this.chunks.visible = true;

    const runEnd = slide.crownS + slide.tuning.runout;
    const running = slide.frontS < runEnd - 0.5;
    if (running) this.churn += dt * (0.4 + slide.frontV / 14);
    else this.settle = Math.min(1, this.settle + dt / 2.5);
    // The moving mass: up to 140 m long behind its front; at rest it piles up into the last 70 m.
    const front = slide.frontS;
    const long = Math.min(front - slide.crownS, 140 - 70 * this.settle);
    const tail = front - Math.max(4, long);
    this.updateSheet(slide, tail, front);
    this.updateChunks(slide, tail, front);
    // The cloud: billows keep rolling off the whole width of the front while it runs.
    if (running) {
      this.cloudCarry += dt * (this.cloud.cap / 5);
      while (this.cloudCarry >= 1) {
        this.cloudCarry -= 1;
        const r = Math.random();
        const l = slide.centreL + (Math.random() * 2 - 1) * slide.halfWidth * 0.95;
        const s = front - Math.random() * 12;
        this.world.toWorldXZ(s, l, this.w);
        const x = this.w[0]!, z = this.w[1]!;
        this.world.toWorldXZ(s + 1, l, this.w);
        this.cloud.puff(x, this.world.ground.sample(x, z, this.gs).height, z, this.w[0]! - x, this.w[1]! - z, slide.frontV, r);
      }
    }
    this.cloud.update(dt);
    // Overtaken by the cloud: the view goes white for as long as the camera is inside it.
    const target = eye ? this.cloud.density(eye.x + origin.x, eye.y + origin.y, eye.z + origin.z) : 0;
    this.whiteout += (target - this.whiteout) * Math.min(1, dt * 4);
    const m = this.veil.material as THREE.MeshBasicMaterial;
    m.opacity = this.whiteout * 0.92;
    this.veil.visible = this.whiteout > 0.02;
  }

  /** The churning snow surface the chunks ride in: thick at the front, rough, moving. */
  private updateSheet(slide: SlabRelease, tail: number, front: number): void {
    const { sheetX: nx, sheetS: ns } = this.q;
    const p = this.sheetPos, t = this.churn;
    let k = 0;
    for (let j = 0; j < ns; j++) {
      const u = j / (ns - 1); // 0 tail .. 1 front
      const s = tail + (front - tail) * u;
      for (let i = 0; i < nx; i++) {
        const v = (i / (nx - 1)) * 2 - 1;
        const l = slide.centreL + v * slide.halfWidth * (1 - 0.2 * u);
        this.ground(s, l, this.a);
        // Thickest in the body and just behind the snout, thin at the edges, rolling lumps moving with the flow.
        const edge = 1 - v * v * v * v;
        const body = (0.35 + 1.1 * Math.sin(Math.min(1, u * 1.08) * Math.PI * 0.92)) * (1 + 0.6 * this.settle * u);
        const lumps = 0.35 * Math.sin(s * 0.9 - t * 4 + i * 1.7) * Math.sin(l * 0.7 + t * 2.3 + j);
        const h = u > 0.985 ? 0 : Math.max(0, edge * (body + lumps * (1 - this.settle * 0.7)));
        p[k++] = this.a[0]!; p[k++] = this.a[1]! - 0.1 + h; p[k++] = this.a[2]!;
      }
    }
    this.sheetGeo.attributes.position!.needsUpdate = true;
  }

  /** Chunks tumbling half sunk in the sheet; still at the run-out. */
  private updateChunks(slide: SlabRelease, tail: number, front: number): void {
    const n = this.q.chunks, t = this.churn;
    for (let i = 0; i < n; i++) {
      const u = this.bu[i]!;
      const s = tail + (front - tail) * u;
      const v = this.bv[i]!;
      const l = slide.centreL + v * slide.halfWidth * (1 - 0.2 * u) * 0.95;
      this.ground(s, l, this.a);
      // Bigger slabs near the crown end break down toward the snout.
      const size = this.bs[i]! * (1.15 - 0.5 * u);
      const edge = 1 - v * v * v * v;
      const body = (0.35 + 1.1 * Math.sin(Math.min(1, u * 1.08) * Math.PI * 0.92)) * (1 + 0.6 * this.settle * u);
      // Half sunk: the centre sits a little below the churning surface, bobbing as it rolls.
      const bob = 0.25 * Math.sin(t * this.bw[i]! + this.bp[i]!) * (1 - this.settle);
      this.dummy.position.set(this.a[0]!, this.a[1]! + edge * body - size * 0.08 + bob, this.a[2]!);
      const spin = t * this.bw[i]! * 0.6 + this.bp[i]!;
      this.dummy.rotation.set(spin, this.bp[i]! * 2, spin * 0.7);
      this.dummy.scale.set(size * this.bx[i]!, size * 0.7, size * this.bz[i]!);
      this.dummy.updateMatrix();
      this.chunks.setMatrixAt(i, this.dummy.matrix);
    }
    this.chunks.instanceMatrix.needsUpdate = true;
  }
}

/** A rounded, lumpy chunk of slab: an icosahedron pushed in and out by a fixed noise, smooth-shaded, darker underneath. */
function lumpGeometry(): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(0.5, 1);
  base.deleteAttribute('uv');
  base.deleteAttribute('normal');
  const g = mergeVertices(base);
  const pos = g.attributes.position!;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r = 0.78 + 0.32 * (hash2(Math.round(x * 40) * 7 + Math.round(y * 40), Math.round(z * 40)) / 4294967296);
    // A broken slab is flatter than a ball: squash it, and cut one face nearly flat.
    pos.setXYZ(i, x * r, Math.max(-0.32, y * r * 0.8), z * r);
    const shade = 0.55 + 0.45 * Math.min(1, Math.max(0, y * 2 + 0.6));
    col.set([0.78 * shade + 0.1, 0.84 * shade + 0.1, 0.92 * shade + 0.08], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
