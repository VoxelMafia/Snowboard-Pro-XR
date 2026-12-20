import * as THREE from 'three';
import { merge, paint } from '../render/Models';
import type { Ground, GroundSample } from '../terrain/Ground';
import type { Rail } from '../physics/Rails';
import { bound, edgeRail, ropeRails, wallRails, type Deck, type DeckSource, type LiftRailSource } from './LiftRails';

/**
 * A detachable ropeway up the fall line beside the rider's line: a top and a bottom terminal, towers
 * between, and carriers (gondola cabins, chairs) going round a loop. On the line they run fast and
 * swing a little; in a terminal they come off the rope and crawl along the rail round the bull wheel
 * (see knowledge-dream-world.md). Gondola.ts and ChairLift.ts say what the terminals, towers and
 * carriers look like and where riders come and go; this class lays the line out and moves it.
 *
 * Nothing is taken away where it can be seen: a line is only set out again once its bottom terminal
 * is well behind the rider, and the new one far ahead, beyond what can be seen.
 *
 * Cost: terminals (up to four meshes, one shown each), terminal bases, towers and carriers instanced;
 * the rope one line batch; both groomed tracks one mesh. Per frame only the carriers move, and nothing
 * is allocated.
 */

type Slope = { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array };

export interface RopewaySpec {
  /** Line length down the fall line, terminal to terminal, and towers between. */
  len: number;
  towers: number;
  /** Carrier grip height over the terminal floor, and over the snow at a tower. */
  gripStation: number;
  gripTower: number;
  /** Half the distance between the down rope and the up rope. */
  half: number;
  /** Carrier speed on the rope and through a terminal, m/s. */
  fast: number;
  slow: number;
  /** Carriers on the loop (the headset gets half). */
  carriers: number;
  /** Lowest a grip may hang over the snow mid-span, m. */
  clear: number;
  /** In a terminal: where the carriers enter (local z of the mouth) and the bull wheel's centre. */
  mouthZ: number;
  wheelZ: number;
  /** Terminal footprint (local, for levelling the floor): x from..to, z from..to. */
  foot: [number, number, number, number];
  /** Terminal geometry, floor at y = 0, +z out toward the line; riders' side on local -x. */
  top: THREE.BufferGeometry;
  bottom: THREE.BufferGeometry;
  /** Mirror a terminal so the riders' side faces the groomed corridor (the gondola can; a chairlift's sides are fixed by its ropes). */
  mirror: boolean;
  /** Base under a terminal: width, depth and local centre (x, z). */
  base: [number, number, number, number];
  tower: THREE.BufferGeometry;
  carrier: THREE.BufferGeometry;
  colors: readonly number[];
  /** Where each groomed track leaves the terminal, outward on the riders' side (local x, z), top then bottom. */
  trackTop: [number, number];
  trackBottom: [number, number];
  /** Steel copings to grind on each terminal (local x, y, z0, z1: a piece along z). */
  copings: [number, number, number, number][];
  /** Buildings on each terminal's deck (local x, z, width, depth), top then bottom: solid to a rider on the deck. */
  solidsTop: [number, number, number, number][];
  solidsBottom: [number, number, number, number][];
  /** Lateral distance from the groomed corridor, m. */
  lane: [number, number];
}

const MAXP = 420, TRACK_SEG = 24;

/** Mirror a painted, non-indexed geometry in x (winding flipped so faces still face out). */
export function mirrorX(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.clone();
  const p = out.getAttribute('position') as THREE.BufferAttribute, c = out.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setX(i, -p.getX(i));
  for (let i = 0; i < p.count; i += 3) {
    for (const a of [p, c]) {
      const x = a.getX(i + 1), y = a.getY(i + 1), z = a.getZ(i + 1);
      a.setXYZ(i + 1, a.getX(i + 2), a.getY(i + 2), a.getZ(i + 2));
      a.setXYZ(i + 2, x, y, z);
    }
  }
  out.computeVertexNormals();
  return out;
}

export class Ropeway implements LiftRailSource, DeckSource {
  /** The two terminal decks, to ride on (DeckGround). */
  readonly decks: Deck[] = [{ x: 0, y: -1e9, z: 0, yaw: 0, hw: 0, hd: 0 }, { x: 0, y: -1e9, z: 0, yaw: 0, hw: 0, hd: 0 }];
  readonly group = new THREE.Group();
  /** What can be ridden: ropes, copings, solid deck edges and tower feet (LiftRails). */
  readonly rails: Rail[] = [];
  boundX = 0;
  boundZ = 1e9;
  boundR = 0;
  /** Terminal meshes: [top, top mirrored, bottom, bottom mirrored]; one of each pair is shown. */
  private readonly terminals: THREE.Mesh[] = [];
  private readonly bases: THREE.InstancedMesh;
  private readonly towers: THREE.InstancedMesh;
  private readonly carriers: THREE.InstancedMesh;
  private readonly ropes: THREE.LineSegments;
  private readonly ropePos: Float32Array;
  private readonly track: THREE.Mesh;
  private readonly trackPos: Float32Array;
  /** The carrier loop: points (world) and the time to reach each one from the first. */
  private readonly px = new Float64Array(MAXP);
  private readonly py = new Float64Array(MAXP);
  private readonly pz = new Float64Array(MAXP);
  private readonly pt = new Float64Array(MAXP);
  private np = 0;
  private loopTime = 1;
  private clock = 0;
  private topS = -1e9;
  private gl = 0;
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'powder' as GroundSample['surface'], heightOnly: true };
  private readonly xz = new Float64Array(2);
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly p = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly scale = new THREE.Vector3();
  /** Terminal frames, 0 top and 1 bottom: origin on the floor at the mouth line's centre, yaw facing out along the line. */
  private readonly st = [{ x: 0, y: 0, z: 0, yaw: 0, lo: 0 }, { x: 0, y: 0, z: 0, yaw: 0, lo: 0 }];
  /** Riders' side of each terminal in local x: -1 as built, +1 mirrored. */
  private readonly riderSide = [-1, -1];
  private readonly towerX: Float64Array;
  private readonly towerY: Float64Array;
  private readonly towerZ: Float64Array;
  private readonly towerYaw: Float64Array;

  constructor(
    private readonly spec: RopewaySpec,
    private readonly ground: Ground,
    private readonly slope: Slope,
    private readonly corridor: (s: number) => number,
    light: boolean,
    private readonly demo = false,
    private seed = 31,
  ) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.1 });
    for (const g of [spec.top, spec.mirror ? mirrorX(spec.top) : null, spec.bottom, spec.mirror ? mirrorX(spec.bottom) : null]) {
      const m = new THREE.Mesh(g ?? spec.top, mat);
      m.matrixAutoUpdate = false;
      m.visible = false;
      this.terminals.push(m);
      if (g) this.group.add(m);
    }
    const [bw, bd, bx, bz] = spec.base;
    const base = new THREE.BoxGeometry(bw, 1, bd);
    base.translate(bx, -1.0, bz); // top just under the snow deck
    // (one material per kind of draw: three.js rebuilds a shared material's shader setup each time it
    // switches between plain, instanced and instance-coloured meshes, several times a frame)
    const inst = mat.clone();
    this.bases = new THREE.InstancedMesh(merge([paint(base, 0x77736c)]), inst, 2);
    this.towers = new THREE.InstancedMesh(spec.tower, inst, spec.towers);
    this.carriers = new THREE.InstancedMesh(spec.carrier, mat.clone(), light ? Math.ceil(spec.carriers / 2) : spec.carriers);
    const c = new THREE.Color();
    for (let i = 0; i < this.carriers.count; i++) this.carriers.setColorAt(i, c.setHex(spec.colors[i % spec.colors.length]!));
    this.towerX = new Float64Array(spec.towers);
    this.towerY = new Float64Array(spec.towers);
    this.towerZ = new Float64Array(spec.towers);
    this.towerYaw = new Float64Array(spec.towers);
    this.ropePos = new Float32Array(MAXP * 6);
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(this.ropePos, 3));
    this.ropes = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0x2b2622 }));
    // Two groomed tracks, each a strip of TRACK_SEG quads laid on the snow.
    this.trackPos = new Float32Array(2 * (TRACK_SEG + 1) * 2 * 3);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(this.trackPos, 3));
    const idx: number[] = [];
    for (let t = 0; t < 2; t++) for (let i = 0; i < TRACK_SEG; i++) {
      const a = (t * (TRACK_SEG + 1) + i) * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    tg.setIndex(idx);
    this.track = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ color: 0xe6eef8, roughness: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }));
    for (const m of [this.bases, this.towers, this.carriers, this.ropes, this.track]) m.frustumCulled = false;
    this.group.add(this.bases, this.towers, this.carriers, this.ropes, this.track);
  }

  /** The snow there is built (heights come from the terrain workers a moment after start). */
  private ready(s: number, l: number): boolean {
    return this.ground.ask ? this.ground.ask(s, l) : true;
  }

  /**
   * Is the snow along the line (s to s + len at l) and round both ends made yet? What is not is asked
   * for in the background. Laying a line out on snow not yet made used to make it on the spot: a
   * second or more frozen while the menu was up or the ride began.
   */
  private lineReady(s: number, l: number, len: number): boolean {
    const g = this.ground;
    if (!g.ask) return true;
    let ok = true;
    for (let d = -32; d <= len + 32; d += 16) if (!g.ask(s + d, l)) ok = false;
    for (let e = 0; e < 2; e++) {
      const at = s + e * len;
      for (let a = -32; a <= 32; a += 16) if (!g.ask(at + a, l - 32) || !g.ask(at + a, l + 32)) ok = false;
    }
    return ok;
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  private height(x: number, z: number): number {
    return this.ground.sample(x, z, this.gs).height;
  }

  /** Height difference over a terminal's footprint at (s, l), m. */
  private steepness(s: number, l: number): number {
    let hi = -1e9, lo = 1e9;
    for (let a = -1; a <= 1; a += 2) for (let b = -1; b <= 1; b += 2) {
      this.slope.toWorldXZ(s + a * 8, l + b * 12, this.xz);
      const h = this.height(this.xz[0]!, this.xz[1]!);
      hi = Math.max(hi, h); lo = Math.min(lo, h);
    }
    return hi - lo;
  }

  /** World point of terminal i's local (x, y, z) into this.p. */
  private local(i: number, x: number, y: number, z: number): THREE.Vector3 {
    const f = this.st[i]!, c = Math.cos(f.yaw), s = Math.sin(f.yaw);
    // local +z points along (sin yaw, cos yaw); local +x along (cos yaw, -sin yaw)
    return this.p.set(f.x + x * c + z * s, f.y + y, f.z - x * s + z * c);
  }

  private addPoint(x: number, y: number, z: number, speed: number): void {
    const n = this.np;
    if (n >= MAXP) return;
    this.px[n] = x; this.py[n] = y; this.pz[n] = z;
    this.pt[n] = n === 0 ? 0 : this.pt[n - 1]! + Math.hypot(x - this.px[n - 1]!, y - this.py[n - 1]!, z - this.pz[n - 1]!) / speed;
    this.np = n + 1;
  }

  /** Terminal i: in at the mouth on the -x rail, round the bull wheel, out on the +x rail. */
  private terminalLoop(i: number): void {
    const { half, gripStation: g, mouthZ, wheelZ, slow } = this.spec;
    for (let k = 0; k <= 6; k++) { this.local(i, -half, g, mouthZ - (k / 6) * (mouthZ - wheelZ)); this.addPoint(this.p.x, this.p.y, this.p.z, slow); }
    for (let k = 1; k < 10; k++) {
      const a = (k / 10) * Math.PI;
      this.local(i, -half * Math.cos(a), g, wheelZ - half * Math.sin(a));
      this.addPoint(this.p.x, this.p.y, this.p.z, slow);
    }
    for (let k = 0; k <= 6; k++) { this.local(i, half, g, wheelZ + (k / 6) * (mouthZ - wheelZ)); this.addPoint(this.p.x, this.p.y, this.p.z, slow); }
  }

  /** A sagging rope span from a to b (world); grips never lower than `clear` over the snow. */
  private ropeSpan(ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    const n = 16, d = Math.hypot(bx - ax, bz - az), sag = d * 0.03;
    for (let k = 1; k <= n; k++) {
      const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      let y = ay + (by - ay) * t - sag * 4 * t * (1 - t);
      if (k < n) y = Math.max(y, this.height(x, z) + this.spec.clear);
      this.addPoint(x, y, z, this.spec.fast);
    }
  }

  /**
   * The rope from terminal `from`'s mouth to terminal `to`'s over the towers. Leaving a terminal on its
   * +x rail: the top's +x is the towers' +x (the down rope); the bottom's +x is their -x (the up rope).
   */
  private lineRun(from: number, to: number): void {
    const { half, gripStation, mouthZ, towers } = this.spec;
    const sgn = from === 0 ? 1 : -1;
    this.local(from, half, gripStation, mouthZ);
    let ax = this.p.x, ay = this.p.y, az = this.p.z;
    for (let j = 0; j < towers; j++) {
      const k = from === 0 ? j : towers - 1 - j;
      const c = Math.cos(this.towerYaw[k]!), s = Math.sin(this.towerYaw[k]!);
      const bx = this.towerX[k]! + sgn * half * c, bz = this.towerZ[k]! - sgn * half * s, by = this.towerY[k]!;
      this.ropeSpan(ax, ay, az, bx, by, bz);
      ax = bx; ay = by; az = bz;
    }
    this.local(to, -half, gripStation, mouthZ);
    this.ropeSpan(ax, ay, az, this.p.x, this.p.y, this.p.z);
  }

  /** Lay out a line whose top terminal stands at `topS` and bottom terminal len further down, at lateral `l`. */
  private place(topS: number, l: number): void {
    const sp = this.spec;
    this.topS = topS;
    this.gl = l;
    const botS = topS + sp.len;
    // Terminal frames: each faces the other along the line. Built into the slope as real ones are on a
    // steep face: the floor at six tenths of the way from the lowest snow under it to the highest.
    const [fx0, fx1, fz0, fz1] = sp.foot;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? topS : botS, f = this.st[i]!;
      this.slope.toWorldXZ(s, l, this.xz);
      f.x = this.xz[0]!; f.z = this.xz[1]!;
      this.slope.toWorldXZ(i === 0 ? s + 20 : s - 20, l, this.xz);
      f.yaw = Math.atan2(this.xz[0]! - f.x, this.xz[1]! - f.z);
      f.y = 0;
      let hi = -1e9, lo = 1e9;
      for (let a = 0; a <= 2; a++) for (let b = 0; b <= 2; b++) {
        this.local(i, fx0 + ((fx1 - fx0) * a) / 2, 0, fz0 + ((fz1 - fz0) * b) / 2);
        const h = this.height(this.p.x, this.p.z);
        hi = Math.max(hi, h); lo = Math.min(lo, h);
      }
      f.y = lo + (hi - lo) * 0.6 + 0.1;
      f.lo = lo;
    }
    // Riders' side: toward the groomed corridor, where riders come from and go to (if it may be mirrored).
    const toward = this.corridor(topS) >= l ? 1 : -1;
    this.slope.toWorldXZ(topS, l + 1, this.xz);
    const latX = this.xz[0]! - this.st[0]!.x, latZ = this.xz[1]! - this.st[0]!.z;
    for (let i = 0; i < 2; i++) {
      const f = this.st[i]!;
      this.e.set(0, f.yaw, 0);
      this.q.setFromEuler(this.e);
      this.p.set(f.x, f.y, f.z);
      this.m4.compose(this.p, this.q, this.one);
      const minusX = -(Math.cos(f.yaw) * latX - Math.sin(f.yaw) * latZ) >= 0 ? 1 : -1;
      const flip = sp.mirror && minusX !== toward;
      this.riderSide[i] = flip ? 1 : -1;
      const plain = this.terminals[i * 2]!, mirrored = this.terminals[i * 2 + 1]!;
      plain.visible = !flip; mirrored.visible = flip;
      (flip ? mirrored : plain).matrix.copy(this.m4);
      this.scale.set(1, Math.max(0.2, f.y - f.lo + 0.5), 1);
      this.m4.compose(this.p, this.q, this.scale);
      this.bases.setMatrixAt(i, this.m4);
    }
    for (let k = 0; k < sp.towers; k++) {
      const s = topS + ((k + 1) / (sp.towers + 1)) * sp.len;
      this.slope.toWorldXZ(s, l, this.xz);
      const x = this.xz[0]!, z = this.xz[1]!;
      this.slope.toWorldXZ(s + 5, l, this.xz);
      this.e.set(0, Math.atan2(this.xz[0]! - x, this.xz[1]! - z), 0);
      this.q.setFromEuler(this.e);
      this.p.set(x, this.height(x, z) - 0.3, z);
      this.m4.compose(this.p, this.q, this.one);
      this.towers.setMatrixAt(k, this.m4);
      this.towerY[k] = this.p.y + sp.gripTower + 0.3;
      this.towerX[k] = x; this.towerZ[k] = z;
      this.towerYaw[k] = this.e.y;
    }
    // The loop: round the top wheel, down to the bottom, round its wheel, back up.
    this.np = 0;
    this.terminalLoop(0);
    this.lineRun(0, 1);
    this.terminalLoop(1);
    this.lineRun(1, 0);
    this.loopTime = this.pt[this.np - 1]! + 1;
    for (let k = 0; k < MAXP; k++) {
      const a = k, b = (k + 1) % this.np, o = k * 6;
      if (k >= this.np) { this.ropePos.fill(0, o, o + 6); continue; }
      this.ropePos[o] = this.px[a]!; this.ropePos[o + 1] = this.py[a]!; this.ropePos[o + 2] = this.pz[a]!;
      this.ropePos[o + 3] = this.px[b]!; this.ropePos[o + 4] = this.py[b]!; this.ropePos[o + 5] = this.pz[b]!;
    }
    this.layTrack(0, 1);
    this.layTrack(1, -1);
    this.buildRails();
    this.bases.instanceMatrix.needsUpdate = true;
    this.towers.instanceMatrix.needsUpdate = true;
    this.ropes.geometry.attributes.position!.needsUpdate = true;
    this.track.geometry.attributes.position!.needsUpdate = true;
    this.track.geometry.computeVertexNormals();
  }

  private readonly corners: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
  /** Solid walls round terminal i's local rectangle; `onDeck` ones stand on the floor. */
  private walls(i: number, x0: number, x1: number, z0: number, z1: number, floorY: number, onDeck = false): void {
    const cx = [x0, x1, x1, x0], cz = [z0, z0, z1, z1];
    for (let k = 0; k < 4; k++) { this.local(i, cx[k]!, 0, cz[k]!); this.corners[k * 2] = this.p.x; this.corners[k * 2 + 1] = this.p.z; }
    wallRails(this.rails, this.corners, floorY, onDeck ? () => floorY : (x, z) => this.height(x, z));
  }

  /** The rideable pieces of this line, rebuilt only when it is set out again. */
  private buildRails(): void {
    const sp = this.spec, out = this.rails, a = new THREE.Vector3(), b = new THREE.Vector3();
    out.length = 0;
    ropeRails(this.px, this.py, this.pz, this.pt, this.np, (sp.fast + sp.slow) / 2, out, 9_100_000);
    const [fx0, fx1, fz0, fz1] = sp.foot;
    for (let i = 0; i < 2; i++) {
      for (const [x, y, z0, z1] of sp.copings) {
        a.copy(this.local(i, x, y, z0)); b.copy(this.local(i, x, y, z1));
        out.push(edgeRail(a, b, false));
      }
      // The terminal's walls from the snow, and the buildings on its deck.
      this.walls(i, fx0, fx1, fz0, fz1, this.st[i]!.y);
      const dk = this.decks[i]!;
      this.local(i, (fx0 + fx1) / 2, 0, (fz0 + fz1) / 2);
      dk.x = this.p.x; dk.z = this.p.z; dk.y = this.st[i]!.y; dk.yaw = this.st[i]!.yaw; dk.hw = (fx1 - fx0) / 2 - 0.6; dk.hd = (fz1 - fz0) / 2 - 0.6; // (inside the walls: a rider held at a wall never stands on it)
      for (const [x, z, w, d] of i === 0 ? sp.solidsTop : sp.solidsBottom) this.walls(i, x - w / 2, x + w / 2, z - d / 2, z + d / 2, this.st[i]!.y, true);
    }
    // Tower feet: two short crossed solid pieces at hip height, so a rider glances off the mast.
    for (let k = 0; k < sp.towers; k++) {
      const x = this.towerX[k]!, z = this.towerZ[k]!, y = this.height(x, z) + 1;
      a.set(x - 0.7, y, z); b.set(x + 0.7, y, z); out.push(edgeRail(a, b, true));
      a.set(x, y, z - 0.7); b.set(x, y, z + 0.7); out.push(edgeRail(a, b, true));
    }
    bound(out, this);
  }

  /**
   * A groomed track on the snow from terminal i's riders' side: from the top it leads out and down onto
   * the run; into the bottom it comes from the slope above. `dir` +1 downhill, -1 uphill.
   */
  private layTrack(i: number, dir: number): void {
    const [tx, tz] = i === 0 ? this.spec.trackTop : this.spec.trackBottom;
    this.local(i, -this.riderSide[i]! * -tx, 0, tz);
    const x0 = this.p.x, z0 = this.p.z;
    const s = i === 0 ? this.topS : this.topS + this.spec.len;
    this.slope.toWorldXZ(s + dir * 45, this.gl + (this.corridor(s) >= this.gl ? 1 : -1) * 30, this.xz);
    const x1 = this.xz[0]!, z1 = this.xz[1]!;
    const dx = x1 - x0, dz = z1 - z0, d = Math.hypot(dx, dz) || 1, wx = (-dz / d) * 1.6, wz = (dx / d) * 1.6;
    let o = i * (TRACK_SEG + 1) * 6;
    for (let k = 0; k <= TRACK_SEG; k++) {
      const u = k / TRACK_SEG, x = x0 + dx * u, z = z0 + dz * u;
      const p = this.trackPos;
      p[o++] = x + wx; p[o++] = this.height(x + wx, z + wz) + 0.06; p[o++] = z + wz;
      p[o++] = x - wx; p[o++] = this.height(x - wx, z - wz) + 0.06; p[o++] = z - wz;
    }
  }

  frame(dt: number, riderS: number, riderL: number, origin: THREE.Vector3): void {
    const sp = this.spec;
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    // Set out again only once the bottom terminal is well behind; the new one far ahead, out of sight.
    if (this.topS + sp.len < riderS - 200 && this.ready(riderS + (this.demo ? 40 : this.topS < -1e8 ? 300 : 1000), riderL)) {
      const seed0 = this.seed;
      const s = riderS + (this.demo ? 40 : this.topS < -1e8 ? 300 + this.rnd() * 200 : 1000 + this.rnd() * 300);
      // Of a few candidate lines, the one whose terminals stand on the gentlest snow.
      let best = 1e9, bs = s, bl = 0, waiting = false;
      for (let c = 0; c < (this.demo ? 1 : 6); c++) {
        const cs = s + c * 40, side = this.rnd() < 0.5 ? -1 : 1;
        const cl = this.demo ? riderL + side * 45 : this.corridor(cs) + side * (sp.lane[0] + this.rnd() * (sp.lane[1] - sp.lane[0]));
        if (!this.lineReady(cs, cl, sp.len)) { waiting = true; continue; }
        const d = this.steepness(cs, cl) + this.steepness(cs + sp.len, cl);
        if (d < best) { best = d; bs = cs; bl = cl; }
      }
      // (the same candidates again next frame, once their snow is made)
      if (waiting) this.seed = seed0;
      else this.place(bs, bl);
    }
    if (this.np < 2) return;
    this.clock = (this.clock + dt) % this.loopTime;
    const n = this.carriers.count;
    for (let i = 0; i < n; i++) {
      const t = (this.clock + (i / n) * this.loopTime) % this.loopTime;
      // The segment holding t: a binary search over the loop, no allocation.
      let lo = 0, hi = this.np - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.pt[m]! <= t) lo = m; else hi = m; }
      const a = lo, b = Math.min(this.np - 1, lo + 1);
      const span = this.pt[b]! - this.pt[a]!, u = span > 0 ? Math.min(1, (t - this.pt[a]!) / span) : 0;
      this.p.set(this.px[a]! + (this.px[b]! - this.px[a]!) * u, this.py[a]! + (this.py[b]! - this.py[a]!) * u, this.pz[a]! + (this.pz[b]! - this.pz[a]!) * u);
      this.v.set(this.px[b]! - this.px[a]!, 0, this.pz[b]! - this.pz[a]!);
      const fast = span > 0 && Math.hypot(this.v.x, this.py[b]! - this.py[a]!, this.v.z) / span > (sp.fast + sp.slow) / 2;
      // On the rope a carrier swings a little; on the terminal rail it hangs still.
      this.e.set(fast ? Math.sin(this.clock * 0.9 + i * 1.7) * 0.025 : 0, Math.atan2(this.v.x, this.v.z), fast ? Math.sin(this.clock * 1.3 + i) * 0.03 : 0);
      this.q.setFromEuler(this.e);
      this.m4.compose(this.p, this.q, this.one);
      this.carriers.setMatrixAt(i, this.m4);
    }
    this.carriers.instanceMatrix.needsUpdate = true;
  }
}
