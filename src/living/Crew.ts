import * as THREE from 'three';
import { merge, paint } from '../render/Models';
import type { Ground, GroundSample } from '../terrain/Ground';

/**
 * The other riders on the mountain, each with somewhere they came from: dropped on a ridge by the
 * heli, towed up behind a snowmobile, off the chairlift or out of the gondola. A crew member waits a
 * moment (strapping in, looking at the line), then rides the fall line down in wide turns.
 *
 * One state each: free, waiting, riding, or held (placed by whatever is carrying them, like a tow).
 * They only disappear behind the rider or far beyond sight. Scenery: they never meet the player.
 * Cost: one instanced draw call, a fixed pool, nothing allocated per frame.
 */

type Slope = { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array };

const FREE = 0, WAIT = 1, RIDE = 2, HELD = 3;

interface Member { mode: number; s: number; l: number; l0: number; wait: number; speed: number; phase: number; yaw: number; x: number; z: number }

function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, rx = 0, rz = 0): THREE.BufferGeometry {
  return paint(new THREE.BoxGeometry(w, h, d).rotateX(rx).rotateZ(rz).translate(x, y, z), hex);
}

/** A rider sideways on a board in a ready stance, facing +x, board along z. White parts take the jacket colour. */
function riderGeometry(): THREE.BufferGeometry {
  return merge([
    box(0.28, 0.03, 1.55, 0, 0.04, 0, 0x1b1b1f), // board
    box(0.16, 0.5, 0.16, 0.02, 0.35, 0.22, 0x2a2d36, 0, -0.15), // legs
    box(0.16, 0.5, 0.16, 0.02, 0.35, -0.22, 0x2a2d36, 0, -0.15),
    box(0.3, 0.6, 0.42, 0.06, 0.88, 0, 0xffffff, 0, -0.25), // jacket
    box(0.1, 0.45, 0.1, 0.1, 0.8, 0.32, 0xffffff, 0.6), // arms out for balance
    box(0.1, 0.45, 0.1, 0.1, 0.8, -0.32, 0xffffff, -0.6),
    box(0.24, 0.26, 0.24, 0.18, 1.32, 0, 0x22252c), // helmet
    box(0.05, 0.1, 0.18, 0.31, 1.32, 0, 0xffb000), // goggles
  ]);
}

export class Crew {
  readonly mesh: THREE.InstancedMesh;
  private readonly m: Member[] = [];
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'powder' as GroundSample['surface'], heightOnly: true };
  private readonly xz = new Float64Array(2);
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly p = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private seed = 5;

  constructor(private readonly ground: Ground, private readonly slope: Slope, size: number) {
    this.mesh = new THREE.InstancedMesh(riderGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), size);
    this.mesh.frustumCulled = false;
    const jackets = [0xff3b6b, 0x19c3ff, 0xffb000, 0x2fe07a, 0x8a4dff, 0xff6a1a, 0xf4f4f4, 0x111111];
    const c = new THREE.Color();
    for (let i = 0; i < size; i++) {
      this.m.push({ mode: FREE, s: 0, l: 0, l0: 0, wait: 0, speed: 0, phase: 0, yaw: 0, x: 0, z: 0 });
      this.mesh.setColorAt(i, c.setHex(jackets[i % jackets.length]!));
      this.mesh.setMatrixAt(i, this.zero);
    }
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  private free(): number {
    for (let i = 0; i < this.m.length; i++) if (this.m[i]!.mode === FREE) return i;
    return -1;
  }

  /** How many riders the pool has left to give. */
  freeCount(): number {
    let n = 0;
    for (let i = 0; i < this.m.length; i++) if (this.m[i]!.mode === FREE) n++;
    return n;
  }

  /** A rider at (s, l) who waits `wait` s, then rides down. Returns their index, or -1 if the pool is full. */
  spawn(s: number, l: number, wait: number): number {
    const i = this.free();
    if (i < 0) return -1;
    const k = this.m[i]!;
    k.mode = WAIT; k.s = s; k.l = l; k.l0 = l; k.wait = wait;
    k.speed = 9 + this.rnd() * 6; k.phase = this.rnd() * 6.28;
    this.slope.toWorldXZ(s, l, this.xz);
    k.x = this.xz[0]!; k.z = this.xz[1]!;
    return i;
  }

  /** A rider whose place someone else sets each frame (a tow). Returns the index or -1. */
  hold(s: number, l: number): number {
    const i = this.spawn(s, l, 0);
    if (i >= 0) this.m[i]!.mode = HELD;
    return i;
  }

  /** Move a held rider to (s, l). */
  place(i: number, s: number, l: number): void {
    const k = this.m[i]!;
    k.s = s; k.l = l;
  }

  /** Let a held rider go: they ride off from where they are. */
  release(i: number): void {
    const k = this.m[i]!;
    if (k.mode !== HELD) return;
    k.mode = WAIT; k.wait = 1.5; k.l0 = k.l; k.phase = 0;
  }

  frame(dt: number, riderS: number, origin: THREE.Vector3): void {
    this.mesh.position.set(-origin.x, -origin.y, -origin.z);
    for (let i = 0; i < this.m.length; i++) {
      const k = this.m[i]!;
      if (k.mode === FREE) continue;
      // Gone only behind the rider or far beyond sight.
      if (k.mode !== HELD && (k.s < riderS - 250 || k.s > riderS + 1900)) { k.mode = FREE; this.mesh.setMatrixAt(i, this.zero); continue; }
      if (k.mode === WAIT) { k.wait -= dt; if (k.wait <= 0) k.mode = RIDE; }
      if (k.mode === RIDE) {
        // Wide turns down the fall line: across the slope and back every few seconds.
        k.phase += dt * 0.7;
        k.s += k.speed * dt * (0.75 + 0.25 * Math.abs(Math.cos(k.phase)));
        k.l = k.l0 + Math.sin(k.phase) * 14;
      }
      this.slope.toWorldXZ(k.s, k.l, this.xz);
      const x = this.xz[0]!, z = this.xz[1]!, dx = x - k.x, dz = z - k.z;
      if (dx * dx + dz * dz > 1e-4) k.yaw = Math.atan2(dx, dz);
      k.x = x; k.z = z;
      const y = this.ground.sample(x, z, this.gs).height;
      if (!Number.isFinite(y)) { this.mesh.setMatrixAt(i, this.zero); continue; }
      // Facing across the board (sideways stance), leaning into the turn.
      const lean = k.mode === RIDE ? Math.cos(k.phase) * 0.35 : 0;
      this.e.set(0, k.yaw, lean);
      this.q.setFromEuler(this.e);
      this.p.set(x, y, z);
      this.m4.compose(this.p, this.q, this.one);
      this.mesh.setMatrixAt(i, this.m4);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
