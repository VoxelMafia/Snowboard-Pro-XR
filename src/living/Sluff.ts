import { Vector3 } from 'three';
import type { Ground, GroundSample } from '../terrain/Ground';
import type { SnowPuffs } from './SnowPuffs';

const G = 9.81;
/** Loose dry snow keeps running on anything steeper than about 23 degrees and stops below it. */
const FRICTION = 0.42;
/** Air and bed drag: a running sluff tops out around 13 m/s on a 35 degree face. */
const DRAG = 0.012;
/** The slope must be at least this steep for a turn to set snow running (cosine of 30 degrees). */
const STEEP_NY = 0.866;

/**
 * Sluff: the loose surface snow a rider's own turns set running on a steep face. Each hard turn
 * releases a few parcels at the board. A parcel is pulled down the real fall line under it, gathers
 * snow and speed while the face stays steep, pours off cliffs in free fall, and spreads out and
 * stops where the slope eases. The rider is faster than it; stop in its path and it catches up
 * and pushes. Nothing here ends a run. Fixed pool, nothing allocated after construction.
 */
export class Sluff {
  /** Parcels running now. */
  count = 0;
  /** 0..1 how much snow is running close to the rider (for sound, rumble and haptics). */
  near = 0;
  /** 0..1 how much of it is behind and closing in. */
  chasing = 0;
  /** What the running snow does to the rider this frame, m/s^2 (world XZ). */
  readonly push = new Vector3();
  private readonly pos: Float32Array; // x, y, z
  private readonly vel: Float32Array; // x, y, z
  private readonly nrm: Float32Array; // ground normal under it, and the ground height there
  private readonly mass: Float32Array;
  private readonly age: Float32Array;
  private readonly puffIn: Float32Array;
  private readonly flowIn: Float32Array;
  private readonly markAt: Float32Array; // x, z of the last runnel mark
  private readonly air: Float32Array; // metres fallen in the air
  private readonly grip: Float32Array; // each parcel's own friction: the stream strings out down the face
  // (it runs far down the face and to the side: snow not made yet is never made for it in the middle of a frame)
  private readonly gs: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'powder', ifReady: true };
  private feedIn = 0;
  private frame = 0;
  private seed = 1;

  /**
   * `mark` leaves the runnel a sluff scours in the snow (world XZ from, to, half width m, depth 0..1);
   * `puffEvery` = seconds between two billows of one parcel (lower = denser cloud).
   */
  constructor(private readonly ground: Ground, readonly cap: number, private readonly puffEvery: number,
    private readonly mark: ((x0: number, z0: number, x1: number, z1: number, halfWidth: number, depth: number) => void) | null = null) {
    this.pos = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.nrm = new Float32Array(cap * 4);
    this.mass = new Float32Array(cap);
    this.age = new Float32Array(cap);
    this.puffIn = new Float32Array(cap);
    this.flowIn = new Float32Array(cap);
    this.markAt = new Float32Array(cap * 2);
    this.air = new Float32Array(cap);
    this.grip = new Float32Array(cap);
  }

  private rnd(): number {
    // (xorshift: cheap, and the same sluff every time for the same ride)
    let s = this.seed;
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    this.seed = s;
    return ((s >>> 0) % 10000) / 10000;
  }

  clear(): void {
    this.mass.fill(0);
    this.count = 0;
    this.near = this.chasing = 0;
    this.push.set(0, 0, 0);
  }

  /**
   * The rider's turn: `strength` 0..1 (edge and skid in loose snow) at world (x, z) moving at (vx, vz),
   * on ground with normal (nx, ny, nz). Sets snow running if the face is steep enough.
   */
  feed(dt: number, x: number, z: number, vx: number, vz: number, strength: number, nx: number, ny: number, nz: number): void {
    if (strength < 0.2 || ny > STEEP_NY) { this.feedIn = Math.min(this.feedIn, 0.1); return; }
    // Steeper and harder turns release more.
    const steep = Math.min(1, (STEEP_NY - ny) / 0.09 + 0.35);
    this.feedIn -= dt * strength * steep;
    if (this.feedIn > 0) return;
    this.feedIn = 0.16;
    const h = Math.hypot(nx, nz) || 1;
    const side = this.rnd() - 0.5;
    this.spawn(x + side * 1.2, z + side * 0.8, vx * 0.3 + (nx / h) * 2.5, vz * 0.3 + (nz / h) * 2.5, 0.35 + 0.45 * strength);
  }

  private spawn(x: number, z: number, vx: number, vz: number, mass: number): number {
    // A free parcel, else the lightest one (it was about to stop anyway).
    let i = -1, low = Infinity;
    for (let k = 0; k < this.cap; k++) {
      const m = this.mass[k]!;
      if (m <= 0) { i = k; break; }
      if (m < low) { low = m; i = k; }
    }
    if (i < 0) return -1;
    const o = i * 3, gs = this.gs;
    gs.heightOnly = false;
    this.ground.sample(x, z, gs);
    if (gs.height !== gs.height) return -1;
    this.pos[o] = x; this.pos[o + 1] = gs.height; this.pos[o + 2] = z;
    this.vel[o] = vx; this.vel[o + 1] = 0; this.vel[o + 2] = vz;
    this.nrm[i * 4] = gs.normal.x; this.nrm[i * 4 + 1] = gs.normal.y; this.nrm[i * 4 + 2] = gs.normal.z; this.nrm[i * 4 + 3] = gs.height;
    this.mass[i] = mass;
    this.age[i] = 0;
    this.air[i] = 0;
    this.grip[i] = FRICTION * (0.86 + 0.28 * this.rnd());
    this.puffIn[i] = this.rnd() * this.puffEvery;
    this.markAt[i * 2] = x; this.markAt[i * 2 + 1] = z;
    return i;
  }

  /** Run the snow. (riderX, riderZ) and the rider's velocity are world XZ; `riderDown` = board on the snow. */
  update(dt: number, puffs: SnowPuffs | null, riderX: number, riderZ: number, riderVx: number, riderVz: number, riderDown: boolean): void {
    this.push.set(0, 0, 0);
    this.frame++;
    let count = 0, near = 0, chasing = 0;
    const { pos, vel, nrm, mass, gs } = this;
    for (let i = 0; i < this.cap; i++) {
      let m = mass[i]!;
      if (m <= 0) continue;
      const o = i * 3, q = i * 4;
      const age = (this.age[i] = this.age[i]! + dt);
      // The ground under it: a third of the parcels look again each frame, the rest glide on the plane they last saw.
      if ((i + this.frame) % 3 === 0) {
        gs.heightOnly = false;
        this.ground.sample(pos[o]!, pos[o + 2]!, gs);
        // (not made yet: it glides on)
        if (gs.height === gs.height) { nrm[q] = gs.normal.x; nrm[q + 1] = gs.normal.y; nrm[q + 2] = gs.normal.z; nrm[q + 3] = gs.height; }
      }
      const nx = nrm[q]!, ny = Math.max(0.2, nrm[q + 1]!), nz = nrm[q + 2]!;
      const flying = pos[o + 1]! > nrm[q + 3]! + 0.5;
      let vx = vel[o]!, vz = vel[o + 2]!;
      const speed = Math.hypot(vx, vz);
      if (flying) {
        // Off a cliff: a waterfall of snow.
        vel[o + 1] = vel[o + 1]! - G * dt;
        this.air[i] = this.air[i]! - vel[o + 1]! * dt;
      } else {
        const sin = Math.sqrt(Math.max(0, 1 - ny * ny)), h = Math.hypot(nx, nz) || 1;
        // Down the fall line; friction and drag against the way it runs.
        const pull = G * sin * ny;
        vx += (nx / h) * pull * dt;
        vz += (nz / h) * pull * dt;
        const brake = (G * this.grip[i]! * ny * ny + DRAG * speed * speed) * dt;
        const s1 = Math.hypot(vx, vz), keep = s1 > brake ? (s1 - brake) / s1 : 0;
        vx *= keep;
        vz *= keep;
        // It gathers the snow it runs over while the face is steep, and drops it where the slope lets go.
        const steep = sin - FRICTION * ny;
        m += steep > 0 ? 0.05 * s1 * steep * 4 * dt : -0.7 * dt;
        if (m > 3) m = 3;
        if (this.air[i]! > 1.5 && puffs) {
          // It lands: the waterfall bursts into a cloud.
          for (let b = 0; b < 3; b++) puffs.puff(pos[o]!, nrm[q + 3]! + 0.6, pos[o + 2]!, vx * 0.5 + (this.rnd() - 0.5) * 5, 1.5 + this.rnd() * 2.5, vz * 0.5 + (this.rnd() - 0.5) * 5, 1.2, 2.5 + m, 1.6 + this.rnd());
        }
        this.air[i] = 0;
        vel[o + 1] = 0;
        // A big one sets its neighbours going: the stream widens as it runs.
        if (m > 1.6 && this.rnd() < dt * 0.6) {
          const side = (this.rnd() - 0.5) * 3;
          const j = this.spawn(pos[o]! - (nz / h) * side, pos[o + 2]! + (nx / h) * side, vx * 0.8, vz * 0.8, m * 0.4);
          if (j >= 0) m *= 0.75;
        }
      }
      vel[o] = vx; vel[o + 2] = vz;
      const dx = vx * dt, dz = vz * dt;
      pos[o] = pos[o]! + dx;
      pos[o + 2] = pos[o + 2]! + dz;
      // Glide on the plane last seen (exact again at the next look).
      nrm[q + 3] = nrm[q + 3]! - (nx * dx + nz * dz) / ny;
      pos[o + 1] = flying ? Math.max(nrm[q + 3]!, pos[o + 1]! + vel[o + 1]! * dt) : nrm[q + 3]!;

      const rx = pos[o]! - riderX, rz = pos[o + 2]! - riderZ, dist = Math.hypot(rx, rz);
      const s2 = Math.hypot(vx, vz);
      if (m <= 0.08 || (age > 1 && s2 < 0.5 && !flying) || age > 45 || dist > 260) { mass[i] = 0; continue; }
      mass[i] = m;
      count++;

      if (dist < 30) {
        const w = m / (1 + dist * 0.25);
        near += w;
        // Behind the rider and faster: it is coming.
        if (rx * riderVx + rz * riderVz < 0 || Math.hypot(riderVx, riderVz) < 2) chasing += w * Math.min(1, Math.max(0, (s2 - Math.hypot(riderVx, riderVz) + 2) / 6));
        if (dist < 2 && riderDown && !flying) {
          const k = Math.min(1, m) * (1 - dist / 2) * 2.2;
          this.push.x += (vx - riderVx) * k;
          this.push.z += (vz - riderVz) * k;
        }
      }
      if (puffs && dist < 160) {
        this.puffIn[i] = this.puffIn[i]! - dt * (0.35 + Math.min(1, s2 / 8));
        if (this.puffIn[i]! <= 0) {
          this.puffIn[i] = this.puffEvery * (0.7 + 0.6 * this.rnd());
          const r1 = this.rnd(), r2 = this.rnd();
          // Low rolling billows that fall behind the snow that throws them; bigger off a heavier stream.
          puffs.puff(pos[o]! + (r1 - 0.5) * 0.8, pos[o + 1]! + 0.25 + 0.2 * m, pos[o + 2]! + (r2 - 0.5) * 0.8,
            vx * (0.55 + 0.3 * r1), (flying ? -1 : 0.5) + r2 * (0.8 + 0.5 * m), vz * (0.55 + 0.3 * r1),
            0.5 + 0.35 * m, 0.9 + 1.1 * m, 1.0 + 0.9 * r2);
        }
      }
      if (puffs && dist < 90 && !flying) {
        // The stream itself: thick churning snow on the ground under the cloud.
        this.flowIn[i] = this.flowIn[i]! - dt;
        if (this.flowIn[i]! <= 0) {
          this.flowIn[i] = this.puffEvery * (0.45 + 0.3 * this.rnd());
          const r1 = this.rnd() - 0.5, r2 = this.rnd() - 0.5;
          puffs.flow(pos[o]! + r1 * (0.6 + 0.5 * m), pos[o + 1]! + 0.12, pos[o + 2]! + r2 * (0.6 + 0.5 * m), vx * 0.85, 0.6 + r1, vz * 0.85, 0.35 + 0.22 * m, 0.45 + 0.2 * (r2 + 0.5));
        }
      }
      if (this.mark && m > 0.7 && !flying && dist < 36 && i % 3 === 0) {
        const mx = this.markAt[i * 2]!, mz = this.markAt[i * 2 + 1]!;
        const d2 = (pos[o]! - mx) * (pos[o]! - mx) + (pos[o + 2]! - mz) * (pos[o + 2]! - mz);
        if (d2 > 900) { this.markAt[i * 2] = pos[o]!; this.markAt[i * 2 + 1] = pos[o + 2]!; }
        else if (d2 > 16) {
          this.mark(mx, mz, pos[o]!, pos[o + 2]!, 0.35 + 0.2 * m, Math.min(0.3, 0.08 + 0.07 * m));
          this.markAt[i * 2] = pos[o]!; this.markAt[i * 2 + 1] = pos[o + 2]!;
        }
      }
    }
    this.count = count;
    this.near = Math.min(1, near * 0.5);
    this.chasing = Math.min(1, chasing * 0.6);
    const p = this.push, pl = Math.hypot(p.x, p.z);
    // Never more than a firm shove.
    if (pl > 6) p.multiplyScalar(6 / pl);
  }

  /** Parcel i (tests, debug): is it running, and where. */
  at(i: number, out: Vector3): boolean {
    out.set(this.pos[i * 3]!, this.pos[i * 3 + 1]!, this.pos[i * 3 + 2]!);
    return this.mass[i]! > 0;
  }
  massOf(i: number): number { return this.mass[i]!; }
  speedOf(i: number): number { return Math.hypot(this.vel[i * 3]!, this.vel[i * 3 + 2]!); }
}
