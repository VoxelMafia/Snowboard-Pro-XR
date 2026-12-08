import * as THREE from 'three';
import type { GroundSample } from '../terrain/Ground';
import { PowderCloud } from './PowderCloud';
import type { SlopeWorld } from './SlopeHazard';
import type { SlabRelease } from './SlabRelease';

/**
 * What the slide looks like, cheaply: shooting cracks racing across the snow (dark ribbons a few
 * centimetres wide with a lighter rim, flat on the snow: one mesh),
 * the crown fracture wall above (one strip mesh), the slab broken into tumbling blocks (one
 * InstancedMesh) and the powder cloud boiling off the front (one instanced billboard draw).
 * Four draw calls, buffers allocated once; positions are kept in world space under a group that sits at
 * -origin, so the floating-origin re-centre needs nothing from here.
 */
const CRACKS = 18, CRACK_SEGS = 7, CROWN_COLS = 40;

export class AvalancheFx {
  readonly group = new THREE.Group();
  /** Per crack segment two flat quads (rim under, dark core over): 8 vertices, 12 indices. */
  private readonly crackPos = new Float32Array(CRACKS * CRACK_SEGS * 8 * 3);
  private readonly crackGeo = new THREE.BufferGeometry();
  private readonly cracks: THREE.Mesh;
  readonly cloud: PowderCloud;
  private readonly a = new Float64Array(3);
  private readonly b = new Float64Array(3);
  private readonly crownPos = new Float32Array(CROWN_COLS * 2 * 3);
  private readonly crownGeo = new THREE.BufferGeometry();
  private readonly crown: THREE.Mesh;
  private readonly blocks: THREE.InstancedMesh;
  /** Per block: place in the debris (0 tail .. 1 front), across (-1..1), size, spin rate, phase. */
  private readonly bu: Float32Array;
  private readonly bv: Float32Array;
  private readonly bs: Float32Array;
  private readonly bw: Float32Array;
  private readonly bp: Float32Array;
  private readonly dummy = new THREE.Object3D();
  private readonly w = new Float64Array(2);
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'powder' };
  private crackGrow = 0;
  private crownBuilt = false;
  private cloudCarry = 0;
  private time = 0;

  constructor(private readonly world: SlopeWorld, readonly blockCount: number, cloudCount = 48) {
    const nSeg = CRACKS * CRACK_SEGS;
    const col = new Float32Array(nSeg * 8 * 3), cIdx: number[] = [];
    for (let i = 0; i < nSeg; i++) {
      for (let v = 0; v < 8; v++) {
        // Rim: sunlit broken edge, pale blue; core: the dark gap.
        const c = v < 4 ? [0.97, 0.98, 1] : [0.04, 0.06, 0.09];
        col.set(c, (i * 8 + v) * 3);
      }
      for (const q of [0, 4]) { const o = i * 8 + q; cIdx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
    }
    this.crackGeo.setIndex(cIdx);
    this.crackGeo.setAttribute('position', new THREE.BufferAttribute(this.crackPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.crackGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.cracks = new THREE.Mesh(this.crackGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false }));
    this.cracks.frustumCulled = false;
    this.cloud = new PowderCloud(cloudCount);
    const idx: number[] = [];
    for (let i = 0; i < CROWN_COLS - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    this.crownGeo.setIndex(idx);
    this.crownGeo.setAttribute('position', new THREE.BufferAttribute(this.crownPos, 3).setUsage(THREE.DynamicDrawUsage));
    // The fracture face: compacted blue-white slab, shaded darker than the surface around it.
    this.crown = new THREE.Mesh(this.crownGeo, new THREE.MeshBasicMaterial({ color: 0x9fb8d0, side: THREE.DoubleSide }));
    this.crown.frustumCulled = false;
    this.blocks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.55, 0.8), new THREE.MeshLambertMaterial({ color: 0xf2f7ff }), blockCount);
    this.blocks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.blocks.frustumCulled = false;
    this.bu = new Float32Array(blockCount); this.bv = new Float32Array(blockCount); this.bs = new Float32Array(blockCount);
    this.bw = new Float32Array(blockCount); this.bp = new Float32Array(blockCount);
    // Fixed scatter (golden-ratio sequence): the same slab breaks the same way every time.
    for (let i = 0; i < blockCount; i++) {
      this.bu[i] = (i * 0.6180339) % 1;
      this.bv[i] = ((i * 0.7548777) % 1) * 2 - 1;
      this.bs[i] = 0.9 + ((i * 0.5698403) % 1) * 1.9;
      this.bw[i] = 1 + ((i * 0.3247) % 1) * 4;
      this.bp[i] = i * 1.7;
    }
    this.group.add(this.cracks, this.crown, this.blocks, this.cloud.mesh);
    this.hide();
  }

  hide(): void {
    this.group.visible = false;
    this.cracks.visible = this.crown.visible = this.blocks.visible = false;
    this.crackGrow = 0;
    this.crownBuilt = false;
    this.cloud.clear();
  }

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
        const w = 1 - 0.5 * (j / CRACK_SEGS);
        k = this.ribbon(k, s, l, s2, l2, 0.06 * w, 0.03 * w);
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
    for (const [half, up] of [[rim, 0.02], [core, 0.03]] as const) {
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

  private buildCrown(slide: SlabRelease): void {
    const p = this.crownPos;
    let k = 0;
    for (let i = 0; i < CROWN_COLS; i++) {
      const u = i / (CROWN_COLS - 1) * 2 - 1;
      const l = slide.centreL + u * slide.halfWidth;
      // A crown bows slightly uphill in the middle and is ragged.
      const s = slide.crownS - (1 - u * u) * 4 + Math.sin(i * 2.7) * 0.6;
      k = this.put(p, k, s, l, -0.3);
      k = this.put(p, k, s, l, 0.9 + Math.sin(i * 1.3) * 0.25);
    }
    this.crownGeo.attributes.position!.needsUpdate = true;
    this.crownGeo.computeBoundingSphere();
  }

  /** Write the world point (s, l, ground + up) into p at k; returns k + 3. */
  private put(p: Float32Array, k: number, s: number, l: number, up: number): number {
    this.world.toWorldXZ(s, l, this.w);
    const x = this.w[0]!, z = this.w[1]!;
    p[k] = x; p[k + 1] = this.world.ground.sample(x, z, this.gs).height + up; p[k + 2] = z;
    return k + 3;
  }

  /** Per frame. `origin` is the render origin. */
  update(dt: number, slide: SlabRelease, origin: THREE.Vector3): void {
    const ph = slide.phase;
    if (ph === 'none' || ph === 'armed') { if (this.group.visible) this.hide(); return; }
    this.time += dt;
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
    this.crown.visible = true;
    // The blocks: spread between the crown and the front, tumbling, dense at the front.
    const tail = slide.crownS, front = slide.frontS, len = Math.max(1, front - tail);
    const n = this.blockCount;
    this.blocks.visible = true;
    for (let i = 0; i < n; i++) {
      const u = Math.sqrt(this.bu[i]!); // more blocks toward the front
      const s = tail + len * u;
      const narrow = 1 - 0.25 * u;
      const l = slide.centreL + this.bv[i]! * slide.halfWidth * narrow;
      this.world.toWorldXZ(s, l, this.w);
      const x = this.w[0]!, z = this.w[1]!;
      const size = this.bs[i]! * (1 - 0.5 * u * Math.min(1, len / 120)); // grinding smaller as they go
      const bob = Math.abs(Math.sin(this.time * this.bw[i]! + this.bp[i]!)) * 0.5 * u;
      this.dummy.position.set(x, this.world.ground.sample(x, z, this.gs).height + size * 0.3 + bob, z);
      const spin = this.time * this.bw[i]! * u + this.bp[i]!;
      this.dummy.rotation.set(spin, this.bp[i]!, spin * 0.6);
      this.dummy.scale.setScalar(size);
      this.dummy.updateMatrix();
      this.blocks.setMatrixAt(i, this.dummy.matrix);
    }
    this.blocks.instanceMatrix.needsUpdate = true;
    // The powder cloud: a wall of billows off the front while it runs, hanging after it stops.
    const running = front < slide.crownS + slide.tuning.runout;
    if (running) {
      this.cloudCarry += dt * (this.cloud.cap / 4); // the pool turns over every ~4 s
      while (this.cloudCarry >= 1) {
        this.cloudCarry -= 1;
        const r = Math.random();
        const l = slide.centreL + (r * 2 - 1) * slide.halfWidth * 0.85;
        this.world.toWorldXZ(front, l, this.w);
        const x = this.w[0]!, z = this.w[1]!;
        this.world.toWorldXZ(front + 1, l, this.w);
        this.cloud.puff(x, this.world.ground.sample(x, z, this.gs).height, z, this.w[0]! - x, this.w[1]! - z, slide.frontV, Math.random());
      }
    }
    this.cloud.update(dt);
  }
}
