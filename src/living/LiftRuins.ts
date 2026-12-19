import * as THREE from 'three';
import { chairGeometry, liftTowerGeometry, merge, paint } from '../render/Models';
import type { Ground, GroundSample } from '../terrain/Ground';

/**
 * What is left of lifts on a backcountry mountain (see knowledge-dream-world.md): an old chairlift
 * line climbing a far face, rusted towers leaning, the cable sagging until it lies in the snow in
 * places, a few chairs still hanging; and across the valley ahead an old gondola that still runs,
 * its bright cabins crawling from ridge to ridge. Scenery only, far off the groomed corridor.
 *
 * Cost: towers, chairs, cabins instanced (one call each), both cables one line batch. Placement is
 * recomputed only when a line falls behind; per frame only the cabins move. Nothing allocated.
 */

type Slope = { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array };

const TOWERS = 7, GAP = 55, CHAIRS = 9, CABINS = 8, SPAN = 900, SEG = 24;
const TOP = 10.6;

function cabinGeometry(): THREE.BufferGeometry {
  const b = (w: number, h: number, d: number, x: number, y: number, z: number, c: number): THREE.BufferGeometry => {
    const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return paint(g, c);
  };
  // Origin at the grip on the cable; white so the per-cabin colour shows true.
  return merge([
    b(0.2, 0.2, 0.3, 0, -0.1, 0, 0x555555), b(0.12, 2.2, 0.12, 0, -1.2, 0, 0x777777),
    b(2.2, 2.0, 2.2, 0, -3.3, 0, 0xffffff), b(2.25, 0.9, 2.25, 0, -2.9, 0, 0xbfe4ff),
    b(2.3, 0.2, 2.3, 0, -2.25, 0, 0xdddddd),
  ]);
}

export class LiftRuins {
  readonly group = new THREE.Group();
  private readonly towers: THREE.InstancedMesh;
  private readonly chairs: THREE.InstancedMesh;
  private readonly cabins: THREE.InstancedMesh;
  private readonly cables: THREE.LineSegments;
  private readonly cablePos: Float32Array;
  private liftS = -1e9;
  private gondS = -1e9;
  private gondT = 0;
  /** Second rope's offset from the first (perpendicular, 4 m). */
  private ox = 0;
  private oz = 0;
  /** Gondola rope ends, world. */
  private readonly ga = new THREE.Vector3();
  private readonly gb = new THREE.Vector3();
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'powder' as GroundSample['surface'], heightOnly: true };
  private readonly xz = new Float64Array(2);
  private readonly tops = new Float32Array(TOWERS * 3);
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly p = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly scale = new THREE.Vector3();
  private seed = 7;

  constructor(
    private readonly ground: Ground,
    private readonly slope: Slope,
    private readonly corridor: (s: number) => number,
    light: boolean,
    private readonly demo = false,
  ) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.15 });
    this.towers = new THREE.InstancedMesh(liftTowerGeometry(), mat, TOWERS + 2);
    this.chairs = new THREE.InstancedMesh(chairGeometry(), mat, CHAIRS);
    this.cabins = new THREE.InstancedMesh(cabinGeometry(), mat, light ? CABINS / 2 : CABINS);
    const rust = new THREE.Color(0.85, 0.6, 0.45), c = new THREE.Color();
    for (let i = 0; i < TOWERS; i++) this.towers.setColorAt(i, rust);
    this.towers.setColorAt(TOWERS, c.setRGB(1, 1, 1)); this.towers.setColorAt(TOWERS + 1, c);
    for (let i = 0; i < CHAIRS; i++) this.chairs.setColorAt(i, rust);
    // Gondola cabins in sunset sweets: the colour the dream world was missing.
    const hues = [0xff3b6b, 0xffb000, 0x19c3ff, 0x8a4dff, 0x2fe07a, 0xff6a1a, 0xff4fd8, 0x00d6c0];
    for (let i = 0; i < this.cabins.count; i++) this.cabins.setColorAt(i, c.setHex(hues[i % hues.length]!));
    this.cablePos = new Float32Array(((TOWERS - 1) * SEG + SEG * 2) * 2 * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.cablePos, 3));
    this.cables = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x2b2622 }));
    for (const m of [this.towers, this.chairs, this.cabins, this.cables]) m.frustumCulled = false;
    this.group.add(this.towers, this.chairs, this.cabins, this.cables);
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

  /** The gondola: a rope across the mountain at `s`, from one far side to the other, high over the snow. */
  private placeGondola(s: number): void {
    const c = this.corridor(s), half = this.demo ? 160 : SPAN / 2;
    this.slope.toWorldXZ(s, c - half, this.xz);
    this.ga.set(this.xz[0]!, 0, this.xz[1]!);
    this.slope.toWorldXZ(s, c + half, this.xz);
    this.gb.set(this.xz[0]!, 0, this.xz[1]!);
    // Rope ends well above the snow at both stations; the rope clears the middle by the sag.
    let top = -1e9;
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      top = Math.max(top, this.height(this.ga.x + (this.gb.x - this.ga.x) * t, this.ga.z + (this.gb.z - this.ga.z) * t));
    }
    this.ga.y = Math.max(top, this.height(this.ga.x, this.ga.z)) + (this.demo ? 30 : 60);
    this.gb.y = this.ga.y + 25;
    const dx = this.gb.x - this.ga.x, dz = this.gb.z - this.ga.z, d = Math.hypot(dx, dz) || 1;
    this.ox = (-dz / d) * 4; this.oz = (dx / d) * 4;
    const k = (TOWERS - 1) * SEG;
    this.span(k, this.ga.x, this.ga.y, this.ga.z, this.gb.x, this.gb.y, this.gb.z, 18, false);
    this.span(k + SEG, this.ga.x + this.ox, this.ga.y, this.ga.z + this.oz, this.gb.x + this.ox, this.gb.y, this.gb.z + this.oz, 18, false);
    // The gondola's two end pylons, stretched from the snow up to the rope.
    for (let e = 0; e < 2; e++) {
      const end = e === 0 ? this.ga : this.gb;
      const y = this.height(end.x, end.z) - 0.5, h = (end.y - y) / TOP;
      this.p.set(end.x + this.ox * 0.5, y, end.z + this.oz * 0.5);
      this.e.set(0, Math.atan2(this.ox, this.oz), 0);
      this.q.setFromEuler(this.e);
      this.scale.set(h * 0.6 + 0.4, h, h * 0.6 + 0.4);
      this.m4.compose(this.p, this.q, this.scale);
      this.towers.setMatrixAt(TOWERS + e, this.m4);
    }
    this.towers.instanceMatrix.needsUpdate = true;
    this.cables.geometry.attributes.position!.needsUpdate = true;
  }

  frame(dt: number, riderS: number, riderL: number, origin: THREE.Vector3): void {
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    if (this.liftS < riderS - 150 || this.liftS > riderS + 2000) {
      this.liftS = riderS + (this.demo ? 90 + (TOWERS - 1) * GAP : 700 + this.rnd() * 500);
      const side = this.rnd() < 0.5 ? -1 : 1;
      this.placeLift(this.liftS, this.demo ? riderL + 35 : this.corridor(this.liftS) + side * (90 + this.rnd() * 120));
    }
    if (this.gondS < riderS + 100 || this.gondS > riderS + 2500) {
      this.gondS = riderS + (this.demo ? 200 : 900 + this.rnd() * 600);
      this.placeGondola(this.gondS);
    }
    // Cabins go round: out on one rope, back on the other.
    this.gondT += dt * 0.012;
    const n = this.cabins.count, yaw = Math.atan2(this.gb.x - this.ga.x, this.gb.z - this.ga.z);
    for (let i = 0; i < n; i++) {
      let u = (this.gondT + i / n) % 1;
      const back = u > 0.5;
      u = back ? (1 - u) * 2 : u * 2;
      const sag = 18 * 4 * u * (1 - u);
      const o = back ? 1 : 0;
      this.p.set(this.ga.x + (this.gb.x - this.ga.x) * u + o * this.ox, this.ga.y + (this.gb.y - this.ga.y) * u - sag, this.ga.z + (this.gb.z - this.ga.z) * u + o * this.oz);
      this.e.set(0, yaw, Math.sin(this.gondT * 40 + i) * 0.03);
      this.q.setFromEuler(this.e);
      this.m4.compose(this.p, this.q, this.one);
      this.cabins.setMatrixAt(i, this.m4);
    }
    this.cabins.instanceMatrix.needsUpdate = true;
  }
}
