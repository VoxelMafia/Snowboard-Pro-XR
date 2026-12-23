import * as THREE from 'three';
import { HeliModel } from '../heli/HeliModel';
import { merge, paint } from '../render/Models';
import type { Ground, GroundSample } from '../terrain/Ground';
import type { SnowPuffs } from './SnowPuffs';

/**
 * Things that move on the mountain far from the rider's line, each going about its own business
 * (Darius: realistic behaviour with an agenda; see knowledge-dream-world.md):
 * - The heli flies drops: out to a high spot on a ridge, sets down for a few seconds, and
 *   drops in, it lifts off and flies to the next. A jump on the rider's line takes priority: it
 *   breaks off and crosses the gap under the lip, then goes back to its drops.
 * - Snowmobiles climb a face and run back down.
 * - The snowcat grooms a far face by day; at dusk it crosses under the jumps on the rider's line,
 *   lights on, just as the rider flies over.
 * Solid (pushRider): a rider who meets a sled, the cat or the set-down heli is put back outside its
 * body and carried along at its speed if it is moving into them, never stopped dead or killed.
 * Nothing sits on the groomed corridors.
 *
 * Cost: one draw call for the snowmobiles (instanced), one for the snowcat, six for the heli (the crew's
 * own machine: it passes a few metres from the rider), nothing allocated per frame. The headset gets
 * fewer snowmobiles and the heli's light build.
 */

type Slope = { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array };

interface Mover { s: number; l: number; dir: number; speed: number; phase: number; x: number; y: number; z: number; yaw: number }

/** The heli's agenda: fly to the drop spot, set down a while, lift off. */
const FERRY = 0, LANDED = 1, LIFT = 2;

/** The cat's speed across the slope when it crosses under a jump, m/s (a fast cat, 22 km/h). */
const CAT_CROSS = 6;
/** The cat waits this far beside a jump until it is sure of a free way through, m. */
const CAT_WAITS = 25;

const CLEAR_OF_CORRIDOR = 45;

function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, rx = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return paint(g, hex);
}

/** Snowmobile, ~3 m long, +z forward. Bright hood so it reads from a long way off. */
function sledGeometry(): THREE.BufferGeometry {
  return merge([
    box(1.1, 0.5, 2.4, 0, 0.55, 0, 0xe8e8ee),
    box(1.0, 0.45, 1.1, 0, 0.75, 0.75, 0xff2a6d, -0.35), // hood (hot pink)
    box(0.5, 0.35, 0.9, 0, 0.95, -0.5, 0x1a1a22), // seat
    box(0.9, 0.35, 2.2, 0, 0.2, -0.3, 0x2a2a30), // track
    box(0.12, 0.08, 1.4, -0.55, 0.05, 1.0, 0x222228), box(0.12, 0.08, 1.4, 0.55, 0.05, 1.0, 0x222228), // skis
    box(0.45, 0.9, 0.35, 0, 1.35, -0.45, 0x14c8ff), // rider jacket
    box(0.32, 0.32, 0.32, 0, 1.95, -0.4, 0xffd23a), // helmet
  ]);
}

/** Snowcat, ~7 m long: red cab, wide dark tracks, front blade, light bar. */
function catGeometry(): THREE.BufferGeometry {
  return merge([
    box(1.2, 1.1, 6.4, -1.9, 0.55, 0, 0x26262c), box(1.2, 1.1, 6.4, 1.9, 0.55, 0, 0x26262c),
    box(3.0, 1.2, 5.6, 0, 1.5, -0.2, 0xd8261c),
    box(2.6, 1.5, 2.2, 0, 2.85, 0.9, 0xd8261c),
    box(2.4, 0.9, 0.1, 0, 2.95, 2.02, 0x8fc4e8), // windscreen
    box(5.4, 1.2, 0.3, 0, 0.8, 3.7, 0x9aa0a8), // blade
    box(2.4, 0.15, 0.25, 0, 3.7, 1.0, 0xffcc33), // light bar
    box(4.2, 0.3, 1.6, 0, 0.25, -4.0, 0x5a5a62), // tiller
  ]);
}

/** The rider's reach round a body: half a board's width. */
const RIDER_R = 0.35;

/** How far a rider held against a body slips along it each physics step, m (3.6 m/s). */
const SLIP = 0.03;

/**
 * A rider at pos inside the box round (x, z) facing yaw (half width hw across, half length hd along)
 * is put back out through the nearer side (so a moving body shoves them along), and their speed
 * into it is taken off. True if they were inside.
 */
export function pushOut(pos: THREE.Vector3, vel: THREE.Vector3, x: number, z: number, yaw: number, hw: number, hd: number, bvx: number, bvz: number): boolean {
  const c = Math.cos(yaw), s = Math.sin(yaw), dx = pos.x - x, dz = pos.z - z;
  // local: u across (cos, -sin), v along (sin, cos)
  const u = dx * c - dz * s, v = dx * s + dz * c;
  const eu = hw + RIDER_R - Math.abs(u), ev = hd + RIDER_R - Math.abs(v);
  if (eu <= 0 || ev <= 0) return false;
  let nx: number, nz: number, depth: number;
  if (eu < ev) { const g = u >= 0 ? 1 : -1; nx = g * c; nz = -g * s; depth = eu; } else { const g = v >= 0 ? 1 : -1; nx = g * s; nz = g * c; depth = ev; }
  pos.x += nx * depth; pos.z += nz * depth;
  const vn = vel.x * nx + vel.z * nz, bn = bvx * nx + bvz * nz;
  // (only the speed into it is taken off: given the body's whole speed sideways, the board would catch an edge)
  const keep = Math.min(0, bn);
  if (vn < keep) {
    vel.x += nx * (keep - vn); vel.z += nz * (keep - vn);
    // Held against it they slip along it, the way they go or to the nearer end, and past. (Else a rider met
    // head-on by a snowmobile was carried up the hill on its nose, and one stood behind the snowcat for good.)
    const vt = vel.x * nz - vel.z * nx, near = eu < ev ? (v >= 0 ? 1 : -1) * (s * nz - c * nx) : (u >= 0 ? 1 : -1) * (c * nz + s * nx);
    const g = (Math.abs(vt) > 1 ? vt : near) >= 0 ? SLIP : -SLIP;
    pos.x += nz * g; pos.z -= nx * g;
  }
  return true;
}

export class Vehicles {
  /** Solid bodies this frame: x, z, yaw, half width, half length, base y, top y, velocity x, z (world). */
  private readonly bodies: Float64Array;
  private nBodies = 0;
  private catPrevX = NaN;
  private catPrevZ = NaN;
  readonly group = new THREE.Group();
  private readonly sleds: THREE.InstancedMesh;
  private readonly cat: THREE.Mesh;
  private readonly heli: HeliModel;
  private readonly sledState: Mover[] = [];
  private readonly catState: Mover;
  private heliT = 0;
  private heliS = -1e9;
  private heliL = 0;
  /** Where the heli is and how fast it goes (world, m and m/s): it flies there, it never jumps. */
  private readonly hp = new THREE.Vector3(NaN, 0, 0);
  private readonly hv = new THREE.Vector3();
  /** Last frame's target, to feed its speed forward. */
  private readonly ht = new THREE.Vector3(NaN, 0, 0);
  private readonly htv = new THREE.Vector3();
  private heliYaw = 0;
  /** Its height over the snow a frame ago (NaN: not known). */
  private heliAlt = NaN;
  /** A jump gap the heli is crossing (lip s, pass s, lateral, heights of the lip and of the snow in the gap), or passS < 0 for none. */
  private readonly gap = { lipS: 0, passS: -1, l: 0, lipY: 0, snowY: 0 };
  /** Rider speed down the fall line, smoothed (timing the crossing). */
  private riderV = 10;
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'powder' as GroundSample['surface'], heightOnly: true, ifReady: true };
  private readonly xz = new Float64Array(2);
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly p = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private seed = 1;
  /** Lamps: sled headlights and the snowcat's light bar (the heli has its own). One batch, lit after dark. */
  private readonly lamps: THREE.InstancedMesh;
  private readonly lampColor = new THREE.Color();
  private readonly lampLocal = new THREE.Matrix4();
  private night = 0;

  constructor(
    private readonly ground: Ground,
    private readonly slope: Slope,
    /** Lateral centre of the groomed corridor at s (where the rail lines are): vehicles keep clear of it. */
    private readonly corridor: (s: number) => number,
    private readonly puffs: SnowPuffs | null,
    light: boolean,
    /** Screenshots: everything spawns close to the rider. */
    private readonly demo = false,
    /**
     * The next jump ahead on the rider's line: writes lip s, the s of the gap the rider flies over,
     * and the jump's lateral into `out` and returns true, or false if there is none in reach.
     */
    private readonly nextJump: ((fromS: number, toS: number, l: number, out: { lipS: number; passS: number; l: number }) => boolean) | null = null,
  ) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 });
    const n = light ? 2 : 4;
    // (one material per kind of draw: three.js rebuilds a shared material's shader setup each time it
    // switches between plain, instanced and instance-coloured meshes, several times a frame)
    this.sleds = new THREE.InstancedMesh(sledGeometry(), mat.clone(), n);
    this.sleds.frustumCulled = false;
    this.cat = new THREE.Mesh(catGeometry(), mat);
    this.heli = new HeliModel(!light, false);
    this.heli.power = 1;
    this.heli.root.visible = false;
    // (single meshes keep frustum culling: their bounds follow the matrix; the instanced sleds move too far for theirs)
    this.cat.matrixAutoUpdate = false;
    this.group.add(this.sleds, this.cat, this.heli.root);
    this.lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.3, 0.12), new THREE.MeshBasicMaterial({ toneMapped: false }), n + 1);
    this.lamps.frustumCulled = false;
    this.lamps.setColorAt(0, this.lampColor); // (coloured from the start: else its shader is made once more in the ride)
    this.group.add(this.lamps);
    for (let i = 0; i < n; i++) this.sledState.push({ s: -1e9, l: 0, dir: 1, speed: 0, phase: 0, x: 0, y: 0, z: 0, yaw: 0 });
    this.bodies = new Float64Array((n + 2) * 9);
    this.catState = { s: -1e9, l: 0, dir: -1, speed: 3, phase: 0, x: 0, y: 0, z: 0, yaw: 0 };
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  /** A lateral spot well off the corridor, `min`..`max` m to one side. */
  private lane(s: number, min: number, max: number): number {
    const c = this.corridor(s);
    const side = this.rnd() < 0.5 ? -1 : 1;
    return c + side * Math.max(CLEAR_OF_CORRIDOR, min + this.rnd() * (max - min));
  }

  private height(x: number, z: number): number {
    return this.ground.sample(x, z, this.gs).height;
  }

  /**
   * Place a ground vehicle at (s, l) facing along its travel, pitched and rolled to the snow, into m4.
   * False (the vehicle and m4 left as they were) while the snow there is still being made.
   */
  private onGround(v: Mover, len: number, wid: number): boolean {
    const s = v.s, l = v.l + Math.sin(v.phase) * 18;
    // Have the snow 40 m round it made in good time, wherever it heads next.
    for (let k = 0; k < 4; k++) this.ground.ask?.(s + (k === 0 ? 40 : k === 1 ? -40 : 0), l + (k === 2 ? 40 : k === 3 ? -40 : 0));
    this.slope.toWorldXZ(s, l, this.xz);
    const x = this.xz[0]!, z = this.xz[1]!;
    const dx = x - v.x, dz = z - v.z;
    const yaw = dx * dx + dz * dz > 1e-4 ? Math.atan2(dx, dz) : v.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const hf = this.height(x + fx * len, z + fz * len), hb = this.height(x - fx * len, z - fz * len);
    const hr = this.height(x + fz * wid, z - fx * wid), hl = this.height(x - fz * wid, z + fx * wid);
    const y = (hf + hb + hr + hl) * 0.25;
    if (y !== y) return false;
    v.x = x; v.z = z; v.yaw = yaw; v.y = y;
    this.e.set(-Math.atan2(hf - hb, 2 * len), v.yaw, Math.atan2(hr - hl, 2 * wid) * -1);
    this.q.setFromEuler(this.e);
    this.p.set(x, v.y, z);
    this.m4.compose(this.p, this.q, this.one);
    return true;
  }

  /** Once per frame. `s` is the rider's distance down the fall line; positions are world space. */
  /** Lamp i at `local` offset (m, in the vehicle's frame) of the vehicle matrix in m4, coloured hex at `k` 0..1 brightness. */
  private lamp(i: number, lx: number, ly: number, lz: number, sx: number, hex: number, k: number): void {
    this.lampLocal.makeScale(sx, 1, 1).setPosition(lx, ly, lz);
    this.lampLocal.premultiply(this.m4);
    this.lamps.setMatrixAt(i, this.lampLocal);
    // Dull glass by day; past 1 at night so the bloom catches it.
    const b = 0.25 + k * 3.5 * this.night;
    this.lampColor.setHex(hex).multiplyScalar(b);
    this.lamps.setColorAt(i, this.lampColor);
  }

  private heliBank = 0;
  private heliState = FERRY;
  private heliClock = 0;
  /** The jump the cat crosses under (as the heli's gap). */
  private readonly catGap = { lipS: 0, passS: -1, l: 0 };
  /**
   * Each pass is its own: the crossing speed and a small timing slip are drawn fresh, so the vehicle
   * is not exactly in the middle at exactly the moment the rider is (Darius: must not feel scripted).
   */
  private heliCross = 22;
  private heliSlip = 0;
  /** How high it crosses the gap, absolute. */
  private gapY = 0;
  private catCross = CAT_CROSS;
  private catSlip = 0;
  /** How far the cat still has to the middle of the gap, m (less than nothing: across it). */
  private catOff = 0;

  /**
   * How low a rider going as fast as now comes over the gap (absolute; NaN while its snow is still being
   * made): off a lip that points down the hill, or slowly, they come down in the gap itself.
   */
  private lowOver(g: { lipS: number; passS: number; l: number }): number {
    this.slope.toWorldXZ(g.lipS - 0.3, g.l, this.xz);
    const lip = this.height(this.xz[0]!, this.xz[1]!);
    this.slope.toWorldXZ(g.lipS - 2.3, g.l, this.xz);
    const up = (lip - this.height(this.xz[0]!, this.xz[1]!)) / 2;
    let low = Infinity;
    for (let d = Math.max(0, g.passS - g.lipS - 4); d <= g.passS - g.lipS + 4; d += 2) {
      const t = d / this.riderV;
      low = Math.min(low, lip + up * d - 4.905 * t * t);
    }
    return low;
  }

  /** A drop spot near (s, l): the highest of a few spots around it (a ridge top, where helis land). */
  private dropSpot(s: number, l: number): void {
    let best = -1e9;
    for (let k = 0; k < 7; k++) {
      const cs = s + (this.rnd() - 0.5) * 120, cl = l + (this.rnd() - 0.5) * 160;
      this.slope.toWorldXZ(cs, cl, this.xz);
      const h = this.height(this.xz[0]!, this.xz[1]!);
      if (h > best) { best = h; this.heliS = cs; this.heliL = cl; }
    }
    // (snow not built there yet: take the spot itself; the heli waits until the snow is there)
    if (best === -1e9) { this.heliS = s; this.heliL = l; }
  }

  /**
   * Where the heli wants to be. Most of the time it circles a ridge ahead, 25..85 m over the snow.
   * When a jump comes up on the rider's line it breaks off and crosses the gap below the lip just
   * as the rider flies over: its lateral place is set from the rider's time to the gap, so it is
   * in the middle exactly when the rider is above it (a heli parked in the gap is how Candide
   * Thovex jumped one, see knowledge-dream-world.md). Rotor tips stay under the lip line; if the
   * rider is on the snow past the lip instead of flying, it climbs out of the way. Then it flies on.
   * The heli is always flown to its target, never set down somewhere new, so it cannot pop in view.
   */
  private flyHeli(dt: number, riderS: number, riderL: number, flying: boolean, vs: number): void {
    this.riderV += (Math.max(4, vs) - this.riderV) * Math.min(1, dt * 1.5);
    const g = this.gap;
    // Done with a gap once the rider is well past it.
    if (g.passS >= 0 && riderS > g.passS + 25) { g.passS = -1; this.heliState = LIFT; this.heliClock = 0; }
    if (g.passS < 0 && this.heliState !== LANDED && this.nextJump && this.nextJump(riderS + (this.demo ? 40 : 120), riderS + (this.demo ? 160 : 420), riderL, g)) {
      this.slope.toWorldXZ(g.lipS, g.l, this.xz);
      g.lipY = this.height(this.xz[0]!, this.xz[1]!);
      // Fits only if the snow in the gap lies 7 m or more under the lip: the heli is 4 m tall to the rotor.
      this.slope.toWorldXZ(g.passS, g.l, this.xz);
      // (NaN while the snow there is still being made: no pass yet, looked for again next frame)
      g.snowY = this.height(this.xz[0]!, this.xz[1]!);
      if (!(g.lipY - g.snowY >= 7)) g.passS = -1;
      else { this.heliCross = 17 + this.rnd() * 10; this.heliSlip = (this.rnd() - 0.5) * 0.7; }
    }
    let tx: number, ty: number, tz: number;
    if (g.passS >= 0) {
      // Seconds until the rider is over the gap; the heli crosses at 22 m/s and is in the middle then.
      const tArrive = (g.passS - riderS) / this.riderV;
      const side = (g.l >= this.corridor(g.passS) ? 1 : -1);
      const lat = g.l + side * Math.min(400, this.heliCross * (tArrive + this.heliSlip));
      // A pilot's line, not a rail: it drifts a few metres up and down the slope as it comes across.
      this.slope.toWorldXZ(g.passS + Math.sin(lat * 0.025 + this.heliSlip * 9) * 5, lat, this.xz);
      tx = this.xz[0]!; tz = this.xz[1]!;
      const snow = this.height(tx, tz);
      // Rotor top (4 m) 2 m under the lip line, lower where the rider drops in; never closer than 1 m to the snow under it.
      if (riderS < g.lipS) this.gapY = Math.min(g.lipY - 6, this.lowOver(g) - 5);
      ty = Math.max(snow + 1, this.gapY);
      if (Math.abs(lat - g.l) > 60) ty = Math.max(ty, snow + 25); // far out it cruises higher, then drops in
      // The rider stayed on the snow past the lip, or is not lined up for this jump: get out of the way.
      // (Nor does it stay where the rider would come down on it.)
      if (!(this.gapY >= g.snowY + 1) || (riderS > g.lipS + 1 && !flying) || (tArrive < 3 && Math.abs(riderL - g.l) > 15)) ty = snow + 30;
    } else {
      // The drop agenda. A new spot once the old one is behind (or on the first frame), far ahead.
      this.heliT += dt;
      if (this.heliState !== LANDED && (this.heliS < riderS + (this.demo ? 30 : 120) || this.heliS > riderS + 1500)) {
        const s = riderS + (this.demo ? 110 : 500 + this.rnd() * 400);
        this.dropSpot(s, this.demo ? riderL + 40 : this.lane(s, 80, 200));
        this.heliState = FERRY;
      }
      this.slope.toWorldXZ(this.heliS, this.heliL, this.xz);
      tx = this.xz[0]!; tz = this.xz[1]!;
      const snow = this.height(tx, tz);
      const far = this.hp.x === this.hp.x ? Math.hypot(this.hp.x - tx, this.hp.z - tz) : 1e9;
      // A rider comes straight at the spot: it does not set down there, or is up again before they arrive.
      const near = this.heliS > riderS - 5 && this.heliS - riderS < 4 * this.riderV + 15 && Math.abs(this.heliL - riderL) < 15;
      if (this.heliState === FERRY) {
        // Cruise in high, flare and settle on the skids once over the spot.
        ty = snow + (far > 120 ? 60 : far > 25 ? 15 + far * 0.35 : 0.3);
        if (near) ty = Math.max(ty, snow + 15);
        if (far < 3 && this.hp.y - snow < 1.5) { this.heliState = LANDED; this.heliClock = 0; }
      } else if (this.heliState === LANDED) {
        // Rotor turning on the ridge a few seconds, as for a drop.
        ty = snow + 0.3;
        this.heliClock += dt;
        if (this.heliClock > 6.5 || near) { this.heliState = LIFT; this.heliClock = 0; }
      } else {
        // Straight up off the ridge, then away to the next drop.
        this.heliClock += dt;
        ty = snow + Math.min(45, this.heliClock * 8);
        if (this.heliClock > 5) {
          const s = riderS + (this.demo ? 160 : 500 + this.rnd() * 400);
          this.dropSpot(s, this.demo ? riderL - 40 : this.lane(s, 80, 200));
          this.heliState = FERRY;
        }
      }
    }
    if (!Number.isFinite(ty)) {
      // The snow under the target is not made yet: it waits where it is, well up. (Left as it was it stood
      // in the air a metre over the snow, now and then on the rider's own line.)
      if (this.hp.x !== this.hp.x) return;
      const here = this.height(this.hp.x, this.hp.z);
      if (!Number.isFinite(here)) return;
      tx = this.hp.x; tz = this.hp.z; ty = here + 40;
    }
    if (this.hp.x !== this.hp.x) { this.hp.set(tx, ty, tz); this.ht.set(tx, ty, tz); }
    // Fly to the target: its own speed fed forward, the gap closed at 2/s, at most 70 m/s.
    if (dt > 0) this.htv.set((tx - this.ht.x) / dt, (ty - this.ht.y) / dt, (tz - this.ht.z) / dt);
    if (this.htv.lengthSq() > 120 * 120) this.htv.set(0, 0, 0); // (the circle's centre moved on: no leap)
    this.ht.set(tx, ty, tz);
    this.hv.set(this.htv.x + (tx - this.hp.x) * 2, this.htv.y + (ty - this.hp.y) * 2, this.htv.z + (tz - this.hp.z) * 2);
    const sp = this.hv.length();
    if (sp > 70) this.hv.multiplyScalar(70 / sp);
    this.hp.addScaledVector(this.hv, dt);
    // Never under the snow on the way, and well over it until it is nearly there: the straight way to a
    // spot far down the mountain leads through every rise between.
    const under = this.height(this.hp.x, this.hp.z), togo = Math.hypot(tx - this.hp.x, tz - this.hp.z);
    if (under === under) {
      const least = under + Math.max(1, Math.min(25, (togo - 25) * 0.35));
      // (It follows the snow at the height it has and gains the rest over a second or so: no leap.)
      const alt = this.heliAlt === this.heliAlt ? this.heliAlt : this.hp.y - under;
      if (this.hp.y < least) this.hp.y = Math.max(this.hp.y, under + 1, Math.min(least, under + alt + Math.max(0, least - under - alt) * Math.min(1, dt * 2)));
      this.heliAlt = this.hp.y - under;
    } else this.heliAlt = NaN;
    const flat = Math.hypot(this.hv.x, this.hv.z);
    if (flat > 3) {
      const want = Math.atan2(this.hv.x, this.hv.z);
      let d = want - this.heliYaw;
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      const turn = d * Math.min(1, dt * 2.5);
      this.heliYaw += turn;
      this.heliBank += (THREE.MathUtils.clamp((turn / Math.max(dt, 1e-3)) * 0.5, -0.5, 0.5) - this.heliBank) * Math.min(1, dt * 3);
    }
  }

  private body(x: number, z: number, yaw: number, hw: number, hd: number, y0: number, y1: number, vx: number, vz: number): void {
    const o = this.nBodies * 9;
    if (o + 9 > this.bodies.length) return;
    const b = this.bodies;
    b[o] = x; b[o + 1] = z; b[o + 2] = yaw; b[o + 3] = hw; b[o + 4] = hd; b[o + 5] = y0; b[o + 6] = y1; b[o + 7] = vx; b[o + 8] = vz;
    this.nBodies++;
  }

  /** Put a rider at `pos` (world) who is inside a vehicle's body back outside it; returns true on a hit. */
  pushRider(pos: THREE.Vector3, vel: THREE.Vector3): boolean {
    let hit = false;
    for (let k = 0; k < this.nBodies; k++) {
      const b = this.bodies, o = k * 9;
      if (pos.y < b[o + 5]! - 0.5 || pos.y > b[o + 6]!) continue;
      if (pushOut(pos, vel, b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!, b[o + 4]!, b[o + 7]!, b[o + 8]!)) hit = true;
    }
    return hit;
  }

  /** 0 day .. 1 night: how strongly the lamps burn. */
  setNight(night: number): void {
    this.night = night;
    this.heli.setNight(night);
  }

  /**
   * `flying`: the rider is in the air on a run; `vs`: the rider's speed down the fall line, m/s.
   */
  frame(dt: number, riderS: number, riderL: number, origin: THREE.Vector3, _time: number, flying = false, vs = 10): void {
    this.nBodies = 0;
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    // Snowmobiles: carve down (or climb) the open faces off to the sides, weaving, throwing snow.
    for (let i = 0; i < this.sledState.length; i++) {
      const v = this.sledState[i]!;
      // Set out again only behind the rider, or once it has run off far beyond sight; the new one far
      // ahead, out of sight (Darius: nothing may vanish or appear where it can be seen).
      if (v.s < riderS - (this.demo ? 20 : 200) || v.s > riderS + 1800) {
        v.dir = this.demo || this.rnd() < 0.6 ? 1 : -1;
        v.s = riderS + (this.demo ? 40 + this.rnd() * 50 : v.s < -1e8 ? 250 + this.rnd() * 350 : 950 + this.rnd() * 300);
        v.l = this.demo ? riderL + (i % 2 ? 1 : -1) * (22 + i * 8) : this.lane(v.s, 60, 160);
        v.speed = 10 + this.rnd() * 8;
        v.phase = this.rnd() * 6.28;
        v.x = 1e9;
      }
      const first = v.x === 1e9;
      v.s += v.dir * v.speed * dt;
      v.phase += dt * 0.9;
      // It gives a rider who comes its way a wide berth.
      const aside = v.l + Math.sin(v.phase) * 18 - riderL;
      if (!first && Math.abs(v.s - riderS) < 50 && Math.abs(aside) < 8) v.l += (aside < 0 ? -9 : 9) * dt;
      if (this.onGround(v, 1.2, 0.6)) {
        if (first) this.onGround(v, 1.2, 0.6);
      } else if (first) this.m4.makeScale(0, 0, 0); // (its snow is still being made: not out yet)
      else this.sleds.getMatrixAt(i, this.m4); // (waits a frame where it was)
      this.sleds.setMatrixAt(i, this.m4);
      this.body(v.x, v.z, v.yaw, 0.7, 1.5, v.y, v.y + 1.4, Math.sin(v.yaw) * v.speed, Math.cos(v.yaw) * v.speed);
      this.lamp(i, 0, 0.85, 1.35, 1, 0xfff2d0, 1);
      if (this.puffs && v.x !== 1e9 && this.rnd() < dt * 14) {
        const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
        this.puffs.puff(v.x - fx * 1.6, v.y + 0.3, v.z - fz * 1.6, -fx * 3, 2.5, -fz * 3, 0.8, 2.2, 1.2);
      }
    }
    this.sleds.instanceMatrix.needsUpdate = true;
    // Snowcat: crawls up a far face, light bar on.
    const c = this.catState;
    if (c.s < riderS - 300 || c.s > riderS + 1900) {
      c.s = riderS + (this.demo ? 120 : c.s < -1e8 ? 500 + this.rnd() * 250 : 1000 + this.rnd() * 300);
      c.l = this.demo ? riderL + 50 : this.lane(c.s, 120, 220);
      c.x = 1e9;
      this.onGround(c, 3, 2);
    }
    // Dusk and night: the cat crosses under the next big jump on the rider's line just as the rider
    // flies over it (Darius: right underneath), its lateral place timed from the rider's time to the
    // gap like the heli's. Off a jump it grooms its far face.
    const cg = this.catGap;
    if (cg.passS >= 0 && riderS > cg.passS + 30) { cg.passS = -1; c.s = riderS - 1e9; }
    if (this.night > 0.2 && cg.passS < 0 && this.nextJump && this.nextJump(riderS + (this.demo ? 60 : 300), riderS + (this.demo ? 200 : 700), riderL, cg)) {
      this.slope.toWorldXZ(cg.lipS, cg.l, this.xz);
      const lipY = this.height(this.xz[0]!, this.xz[1]!);
      this.slope.toWorldXZ(cg.passS, cg.l, this.xz);
      // Only where the landing lies 5 m or more under the lip: the cat is 4 m tall to its light bar.
      if (!(lipY - this.height(this.xz[0]!, this.xz[1]!) >= 5)) cg.passS = -1;
      else {
        this.catCross = CAT_CROSS * (0.85 + this.rnd() * 0.4); this.catSlip = (this.rnd() - 0.5) * 0.6;
        this.catOff = this.catCross * ((cg.passS - riderS) / this.riderV + this.catSlip);
      }
    }
    if (cg.passS >= 0) {
      const tArrive = (cg.passS - riderS) / this.riderV, side = cg.l >= this.corridor(cg.passS) ? 1 : -1;
      // It drives in from far out, through the landing and on out the other side, a little faster or slower
      // to be there with the rider. Where the rider would come down on it, it waits beside the jump; once
      // under way it drives on, whatever the rider does. (Placed by the rider's time alone, it stood still
      // on a rider who had landed short, and held them there for good.)
      if (this.catOff > 60 && riderS < cg.lipS - 150) this.catOff = this.catCross * (tArrive + this.catSlip); // (far off still: to the second)
      const late = this.catOff / this.catCross - (tArrive + this.catSlip), waits = this.catOff > CAT_WAITS;
      const step = this.catCross * Math.max(waits ? 0 : 0.6, Math.min(this.catOff > 60 ? 3 : 1.8, 1 + late * 0.5)) * dt; // (far out it may hurry)
      if (this.catOff - step > CAT_WAITS || !waits) this.catOff -= step;
      else {
        this.slope.toWorldXZ(cg.passS, cg.l, this.xz);
        const roof = this.height(this.xz[0]!, this.xz[1]!) + 4;
        if (riderS < cg.lipS && this.lowOver(cg) > roof + 1) this.catOff -= step;
      }
      c.l = cg.l + side * this.catOff;
      // It follows the fall of the snow a little as a driver would, not a ruler line.
      c.s = cg.passS + Math.sin((c.l - cg.l) * 0.04 + this.catSlip * 7) * 3; c.phase = 0;
      // Tracks throw a little snow, more where it works hard.
      if (this.puffs && c.x !== 1e9 && this.rnd() < dt * 6) {
        this.puffs.puff(c.x + (this.rnd() - 0.5) * 4, c.y + 0.4, c.z + (this.rnd() - 0.5) * 4, (this.rnd() - 0.5) * 2, 1.2, (this.rnd() - 0.5) * 2, 1.2, 2.5, 1.5);
      }
      if (c.x === 1e9) this.onGround(c, 3, 2);
    } else {
      c.s += c.dir * c.speed * dt;
      c.phase += dt * 0.05;
    }
    if (this.onGround(c, 3, 2)) this.cat.matrix.copy(this.m4);
    else if (c.x === 1e9) this.m4.makeScale(0, 0, 0); // (its snow is still being made)
    else this.m4.copy(this.cat.matrix);
    this.cat.visible = c.x !== 1e9;
    const cvx = dt > 0 && this.catPrevX === this.catPrevX ? (c.x - this.catPrevX) / dt : 0, cvz = dt > 0 && this.catPrevZ === this.catPrevZ ? (c.z - this.catPrevZ) / dt : 0;
    this.catPrevX = c.x; this.catPrevZ = c.z;
    if (Math.hypot(cvx, cvz) < 40) this.body(c.x, c.z, c.yaw, 2.2, 3.4, c.y, c.y + 3.8, cvx, cvz);
    this.lamp(this.sledState.length, 0, 3.85, 1.0, 4.6, 0xffc640, 1);
    this.lamps.instanceMatrix.needsUpdate = true;
    if (this.lamps.instanceColor) this.lamps.instanceColor.needsUpdate = true;
    this.flyHeli(dt, riderS, riderL, flying, vs);
    // (no snow under its first target yet: nothing to draw, and never sample the ground at NaN,
    // which would spoil the terrain's shared lookup hint)
    if (this.hp.x !== this.hp.x || this.hp.y !== this.hp.y) {
      return;
    }
    const hx = this.hp.x, hy = this.hp.y, hz = this.hp.z;
    // Nose down into its speed, banked into its turn.
    const speed = Math.hypot(this.hv.x, this.hv.z);
    this.e.set(Math.min(0.3, speed * 0.006), this.heliYaw, -this.heliBank);
    this.heli.root.quaternion.setFromEuler(this.e);
    this.heli.root.position.set(hx, hy, hz);
    this.heli.root.visible = true;
    this.slope.toWorldXZ(riderS, riderL, this.xz);
    this.heli.update(dt, Math.hypot(this.xz[0]! - hx, this.xz[1]! - hz));
    const alt = hy - this.height(hx, hz);
    // Set down (or hovering low): solid round its cabin and skids; up in the air, out of reach.
    if (alt < 4) this.body(hx, hz, this.heliYaw, 1.5, 3, hy, hy + 3.5, this.hv.x, this.hv.z);
    if (this.puffs && alt < 32 && this.rnd() < dt * 10) {
      const g = this.height(hx, hz);
      if (g === g) this.puffs.puff(hx + (this.rnd() - 0.5) * 10, g + 0.5, hz + (this.rnd() - 0.5) * 10, (this.rnd() - 0.5) * 8, 1, (this.rnd() - 0.5) * 8, 2, 5, 2);
    }
  }
}
