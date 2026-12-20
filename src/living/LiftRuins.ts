import * as THREE from 'three';
import { chairGeometry, liftTowerGeometry, merge, paint } from '../render/Models';
import type { Ground, GroundSample } from '../terrain/Ground';

/**
 * What is left of lifts on a backcountry mountain (see knowledge-dream-world.md): an old chairlift
 * line climbing a far face, rusted towers leaning, the cable sagging until it lies in the snow in
 * places, a few chairs still hanging. Scenery only, far off the groomed corridor. (The running
 * gondola is Gondola.ts.)
 *
 * Cost: towers and chairs instanced (one call each), the cable one line batch. Placement is
 * recomputed only when the line is behind the rider; nothing moves per frame.
 */

type Slope = { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array };

const TOWERS = 7, GAP = 55, CHAIRS = 9, SEG = 24;
const TOP = 10.6;

export class LiftRuins {
  readonly group = new THREE.Group();
  private readonly towers: THREE.InstancedMesh;
  private readonly chairs: THREE.InstancedMesh;
  private readonly cables: THREE.LineSegments;
  private readonly cablePos: Float32Array;
  private liftS = -1e9;
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'powder' as GroundSample['surface'], heightOnly: true };
  private readonly xz = new Float64Array(2);
  private readonly tops = new Float32Array(TOWERS * 3);
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly p = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private seed = 7;

  constructor(
    private readonly ground: Ground,
    private readonly slope: Slope,
    private readonly corridor: (s: number) => number,
    private readonly demo = false,
  ) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.15 });
    this.towers = new THREE.InstancedMesh(liftTowerGeometry(), mat, TOWERS);
    this.chairs = new THREE.InstancedMesh(chairGeometry(), mat, CHAIRS);
    const rust = new THREE.Color(0.85, 0.6, 0.45);
    for (let i = 0; i < TOWERS; i++) this.towers.setColorAt(i, rust);
    for (let i = 0; i < CHAIRS; i++) this.chairs.setColorAt(i, rust);
    this.cablePos = new Float32Array((TOWERS - 1) * SEG * 2 * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.cablePos, 3));
    this.cables = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x2b2622 }));
    for (const m of [this.towers, this.chairs, this.cables]) m.frustumCulled = false;
    this.group.add(this.towers, this.chairs, this.cables);
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  private height(x: number, z: number): number {
    return this.ground.sample(x, z, this.gs).height;
  }

  /** Write a sagging span from a to b into the cable buffer at segment `k`; it may lie in the snow. */
  private span(k: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, sag: number, snow: boolean): number {
    let o = k * 6;
    let px = ax, py = ay, pz = az;
    for (let i = 1; i <= SEG; i++) {
      const t = i / SEG;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      let y = ay + (by - ay) * t - sag * 4 * t * (1 - t);
      if (snow) y = Math.max(y, this.height(x, z) - 0.15);
      const c = this.cablePos;
      c[o++] = px; c[o++] = py; c[o++] = pz; c[o++] = x; c[o++] = y; c[o++] = z;
      px = x; py = y; pz = z;
    }
    return k + SEG;
  }

  /** Lay out the chairlift ruin climbing the fall line from `s0` up, at lateral `l`. */
  private placeLift(s0: number, l: number): void {
    for (let i = 0; i < TOWERS; i++) {
      const s = s0 - i * GAP;
      this.slope.toWorldXZ(s, l + (this.rnd() - 0.5) * 6, this.xz);
      const x = this.xz[0]!, z = this.xz[1]!, y = this.height(x, z) - 0.4;
      this.slope.toWorldXZ(s - 5, l, this.xz);
      const yaw = Math.atan2(this.xz[0]! - x, this.xz[1]! - z) + Math.PI / 2;
      // Some lean, a couple badly (frost heave, an old slide).
      const lean = i % 3 === 2 ? 0.18 + this.rnd() * 0.12 : this.rnd() * 0.06;
      this.e.set(lean * (this.rnd() < 0.5 ? -1 : 1), yaw, (this.rnd() - 0.5) * 0.08);
      this.q.setFromEuler(this.e);
      this.p.set(x, y, z);
      this.m4.compose(this.p, this.q, this.one);
      this.towers.setMatrixAt(i, this.m4);
      this.p.set(0, TOP, 0).applyMatrix4(this.m4);
      this.tops[i * 3] = this.p.x; this.tops[i * 3 + 1] = this.p.y; this.tops[i * 3 + 2] = this.p.z;
    }
    this.towers.instanceMatrix.needsUpdate = true;
    let k = 0;
    for (let i = 0; i < TOWERS - 1; i++) {
      const t = this.tops;
      k = this.span(k, t[i * 3]!, t[i * 3 + 1]!, t[i * 3 + 2]!, t[i * 3 + 3]!, t[i * 3 + 4]!, t[i * 3 + 5]!, 6 + this.rnd() * 10, true);
    }
    // Chairs: a few left hanging mid-span, some swung crooked, the rest gone.
    for (let j = 0; j < CHAIRS; j++) {
      const span = j % (TOWERS - 1), t = 0.3 + 0.4 * this.rnd();
      const t3 = this.tops, a = span * 3, b = a + 3;
      const sag = 4 * t * (1 - t) * 7;
      this.p.set(t3[a]! + (t3[b]! - t3[a]!) * t, t3[a + 1]! + (t3[b + 1]! - t3[a + 1]!) * t - sag, t3[a + 2]! + (t3[b + 2]! - t3[a + 2]!) * t);
      const g = this.height(this.p.x, this.p.z);
      if (this.p.y - g < 2.5) this.p.y = -1e4; // buried: hidden under the mountain
      this.e.set((this.rnd() - 0.5) * 0.5, Math.atan2(t3[b]! - t3[a]!, t3[b + 2]! - t3[a + 2]!), (this.rnd() - 0.5) * 0.4);
      this.q.setFromEuler(this.e);
      this.m4.compose(this.p, this.q, this.one);
      this.chairs.setMatrixAt(j, this.m4);
    }
    this.chairs.instanceMatrix.needsUpdate = true;
    this.cables.geometry.attributes.position!.needsUpdate = true;
  }

  frame(riderS: number, riderL: number, origin: THREE.Vector3): void {
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    // Set out again only once its lowest tower is behind the rider; the new one beyond sight.
    if (this.liftS < riderS - 150) {
      this.liftS = riderS + (this.demo ? 90 + (TOWERS - 1) * GAP : this.liftS < -1e8 ? 500 + this.rnd() * 300 : 1000 + this.rnd() * 300);
      const side = this.rnd() < 0.5 ? -1 : 1;
      this.placeLift(this.liftS, this.demo ? riderL + 35 : this.corridor(this.liftS) + side * (90 + this.rnd() * 120));
    }
  }
}
