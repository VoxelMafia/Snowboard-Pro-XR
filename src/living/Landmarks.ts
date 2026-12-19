import * as THREE from 'three';
import { merge, paint } from '../render/Models';
import type { Ground, GroundSample } from '../terrain/Ground';

/**
 * Places worth riding past: a lone timber hut whose windows glow warm after dark, strings of
 * prayer flags between two poles, a frozen waterfall of blue ice, and an arch of ice like the
 * mouth of a cave. One of each set out beside the line, off the groomed corridor; when the rider is
 * past, it is set out again further down. Instanced, a few draw calls, nothing allocated per frame.
 */

type Slope = { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array };

function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, ry = 0, rz = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rz) g.rotateZ(rz);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return paint(g, hex);
}

function hutGeometry(): THREE.BufferGeometry {
  const wood = 0x5a3a22, dark = 0x3a2616, snow = 0xf4f8ff;
  return merge([
    box(6, 3.2, 5, 0, 1.6, 0, wood),
    box(3.6, 0.35, 5.6, -1.45, 3.9, 0, snow, 0, 0.62), box(3.6, 0.35, 5.6, 1.45, 3.9, 0, snow, 0, -0.62),
    box(1.0, 1.9, 0.12, 0, 0.95, 2.52, dark),
    box(0.7, 1.4, 0.8, 2.0, 4.4, -1.2, 0x6b6b70), // chimney
  ]);
}

/** Window panes: separate so they can glow. */
function windowGeometry(): THREE.BufferGeometry {
  return merge([box(1.1, 0.9, 0.08, -1.8, 1.9, 2.53, 0xffffff), box(1.1, 0.9, 0.08, 1.8, 1.9, 2.53, 0xffffff), box(0.08, 0.9, 1.1, 3.03, 1.9, 0, 0xffffff)]);
}

/** Prayer flags: two poles and 14 flags along a sagging line, 16 m. */
function flagsGeometry(): THREE.BufferGeometry {
  const parts = [box(0.12, 4.5, 0.12, -8, 2.25, 0, 0x6b4a2a), box(0.12, 4.5, 0.12, 8, 2.25, 0, 0x6b4a2a)];
  const cols = [0x1e5bff, 0xf8f8f8, 0xff2a2a, 0x18b24a, 0xffd000];
  for (let i = 0; i < 14; i++) {
    const t = (i + 0.5) / 14, x = -8 + 16 * t, y = 4.4 - 1.6 * 4 * t * (1 - t);
    parts.push(box(0.75, 0.6, 0.03, x, y - 0.35, 0, cols[i % 5]!));
  }
  return merge(parts);
}

/** Frozen waterfall: blue ice columns down a 14 m wall. */
function iceFallGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const x = -4 + i, h = 8 + ((i * 37) % 7);
    const g = new THREE.CylinderGeometry(0.35 + (i % 3) * 0.15, 0.15, h, 6);
    g.translate(x, 14 - h / 2, (i % 2) * 0.4);
    parts.push(paint(g, i % 2 ? 0x9fe0ff : 0xc8f0ff));
  }
  parts.push(box(10, 1.2, 2.5, 0, 0.6, 0.8, 0xb8ecff)); // the frozen pool
  return merge(parts);
}

/** An ice arch: a cave mouth of blue blocks, 8 m across. */
function archGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * Math.PI, x = Math.cos(a) * 4, y = Math.sin(a) * 4.5;
    parts.push(box(1.6, 1.6, 3.5, x, y + 0.4, 0, i % 2 ? 0x7cc8f0 : 0xa8def8, 0, a));
  }
  parts.push(box(9, 0.5, 4, 0, 5.2, -0.3, 0xf4f8ff)); // snow on top
  return merge(parts);
}

const KINDS = 4;

export class Landmarks {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.Mesh[] = [];
  private readonly windows: THREE.Mesh;
  private readonly windowMat: THREE.MeshBasicMaterial;
  private readonly at = new Float64Array(KINDS).fill(-1e9);
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'powder' as GroundSample['surface'], heightOnly: true };
  private readonly xz = new Float64Array(2);
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly dark = new THREE.Color(0x2a3442);
  private readonly warm = new THREE.Color(0xffb54a);
  private seed = 23;
  private lo = 0;
  private hi = 0;
  private readonly scale = new THREE.Vector3();
  private readonly base: THREE.Mesh;

  constructor(
    private readonly ground: Ground,
    private readonly slope: Slope,
    private readonly corridor: (s: number) => number,
    private readonly demo = false,
  ) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    const ice = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.15, metalness: 0.05, transparent: true, opacity: 0.88 });
    for (const [g, m] of [[hutGeometry(), mat], [flagsGeometry(), mat], [iceFallGeometry(), ice], [archGeometry(), ice]] as const) {
      const mesh = new THREE.Mesh(g, m);
      mesh.matrixAutoUpdate = false;
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
    this.windowMat = new THREE.MeshBasicMaterial({ color: this.dark.clone() });
    this.windows = new THREE.Mesh(windowGeometry(), this.windowMat);
    this.windows.matrixAutoUpdate = false;
    this.group.add(this.windows);
    // Dry-stone base under the hut: 1 m tall, hanging down from the floor, stretched to the slope.
    const stone = new THREE.BoxGeometry(6.4, 1, 5.4);
    stone.translate(0, -0.5, 0);
    this.base = new THREE.Mesh(merge([paint(stone, 0x6d6a66)]), mat);
    this.base.matrixAutoUpdate = false;
    this.group.add(this.base);
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  /** Height spread under a 9 m square at (x, z), and the lowest and highest corner. */
  private spread(x: number, z: number): number {
    let lo = 1e9, hi = -1e9;
    for (let i = 0; i < 4; i++) {
      const h = this.ground.sample(x + (i & 1 ? 4.5 : -4.5), z + (i & 2 ? 4.5 : -4.5), this.gs).height;
      lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    this.lo = lo; this.hi = hi;
    return hi - lo;
  }

  /**
   * Set landmark k out ahead. Huts, flags and arches look for the flattest of a few spots (a hut
   * stands on a bench, not a 35 degree face); the ice fall looks for the steepest, and turns its back
   * to the slope so the ice hangs down the rise behind it.
   */
  private place(k: number, riderS: number, riderL: number): void {
    const steep = k === 2;
    const s0 = riderS + (this.demo ? 45 + k * 35 : 300 + this.rnd() * 900);
    let best = steep ? -1 : 1e9, bs = s0, bl = 0, bside = 1;
    for (let c = 0; c < 8; c++) {
      const s = s0 + c * 9;
      const side = this.rnd() < 0.5 ? -1 : 1;
      const l = this.demo ? riderL + side * (20 + c * 3) : this.corridor(s) + side * (40 + this.rnd() * 70);
      this.slope.toWorldXZ(s, l, this.xz);
      const d = this.spread(this.xz[0]!, this.xz[1]!);
      if (steep ? d > best : d < best) { best = d; bs = s; bl = l; bside = side; }
    }
    this.slope.toWorldXZ(bs, bl, this.xz);
    const x = this.xz[0]!, z = this.xz[1]!;
    this.spread(x, z);
    // Facing: the line it stands beside; the ice fall faces down the mountain.
    if (steep) this.slope.toWorldXZ(bs + 10, bl, this.xz);
    else this.slope.toWorldXZ(bs, bl - bside * 10, this.xz);
    const yaw = Math.atan2(this.xz[0]! - x, this.xz[1]! - z);
    const m = this.meshes[k]!;
    this.e.set(0, yaw, 0);
    // The hut sits on its uphill corner on a stone base down to the lowest; the rest sink in a little.
    const y = k === 0 ? this.hi - 0.15 : steep ? this.lo - 0.5 : this.lo - 0.3;
    m.matrix.makeRotationFromEuler(this.e).setPosition(x, y, z);
    if (k === 0) {
      this.windows.matrix.copy(m.matrix);
      const h = Math.max(0.2, this.hi - this.lo + 0.4);
      this.scale.set(1, h, 1);
      this.base.matrix.makeRotationFromEuler(this.e).scale(this.scale).setPosition(x, y, z);
    }
    this.at[k] = bs;
  }

  /** `night` 0 day .. 1 night: the hut's windows light up as it gets dark. */
  frame(riderS: number, riderL: number, origin: THREE.Vector3, night: number): void {
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    for (let k = 0; k < KINDS; k++) if (this.at[k]! < riderS - 150 || this.at[k]! > riderS + 2500) this.place(k, riderS, riderL);
    this.windowMat.color.copy(this.dark).lerp(this.warm, THREE.MathUtils.smoothstep(night, 0.15, 0.6));
  }
}
