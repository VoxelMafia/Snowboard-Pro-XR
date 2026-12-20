import * as THREE from 'three';
import { merge, paint } from '../render/Models';
import type { Ground, GroundSample } from '../terrain/Ground';

/**
 * Places worth riding past: a frozen waterfall of blue ice and an arch of ice like the mouth of a
 * cave (Darius had the hut and the prayer flags taken out, 2026-12-20). One of each is set out
 * beside the line, off the groomed corridor; when the rider is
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

const KINDS = 2;

export class Landmarks {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.Mesh[] = [];
  private readonly at = new Float64Array(KINDS).fill(-1e9);
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'powder' as GroundSample['surface'], heightOnly: true };
  private readonly xz = new Float64Array(2);
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private seed = 23;
  private lo = 0;

  constructor(
    private readonly ground: Ground,
    private readonly slope: Slope,
    private readonly corridor: (s: number) => number,
    private readonly demo = false,
  ) {
    const ice = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.15, metalness: 0.05, transparent: true, opacity: 0.88 });
    for (const g of [iceFallGeometry(), archGeometry()]) {
      const mesh = new THREE.Mesh(g, ice);
      mesh.matrixAutoUpdate = false;
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  /** Height spread under a 9 m square at (x, z); keeps the lowest corner. */
  private spread(x: number, z: number): number {
    let lo = 1e9, hi = -1e9;
    for (let i = 0; i < 4; i++) {
      const h = this.ground.sample(x + (i & 1 ? 4.5 : -4.5), z + (i & 2 ? 4.5 : -4.5), this.gs).height;
      lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    this.lo = lo;
    return hi - lo;
  }

  /**
   * Set landmark k out ahead. The arch looks for the flattest of a few spots; the ice fall looks for
   * the steepest, and turns its back to the slope so the ice hangs down the rise behind it.
   */
  private place(k: number, riderS: number, riderL: number): void {
    const steep = k === 0;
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
    // Sunk in a little at the lowest corner.
    const y = steep ? this.lo - 0.5 : this.lo - 0.3;
    m.matrix.makeRotationFromEuler(this.e).setPosition(x, y, z);
    this.at[k] = bs;
  }

  frame(riderS: number, riderL: number, origin: THREE.Vector3): void {
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    for (let k = 0; k < KINDS; k++) if (this.at[k]! < riderS - 150 || this.at[k]! > riderS + 2500) this.place(k, riderS, riderL);
  }
}
