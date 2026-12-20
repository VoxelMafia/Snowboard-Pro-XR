import * as THREE from 'three';
import { merge, paint } from '../render/Models';
import type { Ground, GroundSample } from '../terrain/Ground';
import type { Rail } from '../physics/Rails';
import { bound, edgeRail, ropeRails, wallRails, type Deck, type DeckSource, type LiftRailSource } from './LiftRails';

/**
 * A gondola that works the way real ones do (see knowledge-dream-world.md): it climbs the fall line
 * beside the rider's line from a valley station to a summit station, over a few towers. In each
 * station the cabins come off the fast rope and crawl along the platform rail, round the bull wheel
 * and out again; skiers and snowboarders take their boards off on a flat snow apron, stand them in
 * the racks by the door and walk in level with the cabin floor. At the summit the arrival side opens
 * onto the apron and a groomed exit track leads from it down onto the run; at the valley station an
 * approach track comes in from the slope above.
 *
 * Nothing is taken away where it can be seen: a gondola is only set out again once its valley station
 * is well behind the rider, and a new one is set out far ahead, beyond what can be seen.
 *
 * Cost: stations, station bases, towers, cabins instanced; ropes one line batch; both tracks one mesh.
 * Per frame only the cabins move. Nothing allocated per frame.
 */

type Slope = { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array };

/** Line length down the fall line, station to station, and towers between. */
const LEN = 560, TOWERS = 4;
/** Rope (cabin grip) height over the station floor, and over the snow at a tower. */
const GRIP_STATION = 4.4, GRIP_TOWER = 14;
/** Half the distance between the down rope and the up rope. */
const HALF = 2.2;
/** Cabin speed on the rope and through a station (detached), m/s. */
const FAST = 6, SLOW = 1.1;
const CABINS = 12, MAXP = 400, TRACK_SEG = 24;

type Part = THREE.BufferGeometry;
function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number): Part {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return paint(g, hex);
}

/** Mirror a painted, non-indexed geometry in x (winding flipped so faces still face out). */
function mirrorX(g: Part): Part {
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

/**
 * Station, floor at y = 0, +z out toward the line (the cabins leave and arrive at z = +4), the bull
 * wheel at the back. The door, the snow apron and the board racks are on the -x side.
 */
function stationGeometry(): Part {
  const wood = 0x6b4a2a, glass = 0x9cc8e0, steel = 0x3c3f44, concrete = 0x9a978f, snow = 0xf4f8ff, yellow = 0xffc400;
  const parts: Part[] = [
    box(12, 0.4, 14, 0, -0.2, -3, concrete), // floor slab, level with the cabin floors
    box(12, 6, 0.4, 0, 3, -10, wood), // back wall behind the bull wheel
    box(0.3, 2.4, 14, 6, 1.2, -3, wood), box(0.2, 2.6, 14, 6, 3.7, -3, glass), // far wall
    // Near wall with the door (z -3..0) out to the apron
    box(0.3, 2.4, 7, -6, 1.2, -6.5, wood), box(0.3, 2.4, 4, -6, 1.2, 2, wood),
    box(0.2, 2.6, 14, -6, 3.7, -3, glass), box(0.3, 0.3, 3, -6, 2.55, -1.5, wood),
    box(13, 0.4, 15, 0, 5.2, -3, steel), box(13.4, 0.5, 15.4, 0, 5.6, -3, snow), // roof under snow
    box(0.6, 1.2, 0.6, 0, 4.4, -6.5, steel), // bull wheel hub
    // Platform rails the cabins crawl along, and the yellow lines riders wait behind
    box(0.25, 0.25, 11, HALF, GRIP_STATION + 0.15, -1.5, steel), box(0.25, 0.25, 11, -HALF, GRIP_STATION + 0.15, -1.5, steel),
    box(0.15, 0.02, 11, 3.6, 0.01, -1.5, yellow), box(0.15, 0.02, 11, -3.6, 0.01, -1.5, yellow),
    // Snow apron outside the door, level with the floor: boards come off here
    box(10, 1, 14, -11, -0.5, -3, snow),
  ];
  // The bull wheel: a ring of short spokes round the hub
  const wheel = new THREE.CylinderGeometry(HALF + 0.15, HALF + 0.15, 0.35, 20, 1, true);
  wheel.translate(0, GRIP_STATION + 0.15, -6.5);
  parts.push(paint(wheel, steel));
  // Board racks along the wall by the door: a rail, snowboards and pairs of skis standing in it
  parts.push(box(0.12, 0.12, 6, -6.9, 1.1, -7, steel), box(0.12, 1.1, 0.12, -6.9, 0.55, -10, steel), box(0.12, 1.1, 0.12, -6.9, 0.55, -4, steel));
  const boards = [0xff3b6b, 0x19c3ff, 0xffb000, 0x2fe07a, 0x8a4dff, 0xff6a1a];
  for (let i = 0; i < 8; i++) {
    const z = -9.6 + i * 0.75, c = boards[i % boards.length]!;
    if (i % 3 === 2) parts.push(box(0.08, 1.75, 0.08, -7.05, 0.88, z - 0.08, c), box(0.08, 1.75, 0.08, -7.05, 0.88, z + 0.08, c));
    else parts.push(box(0.28, 1.5, 0.04, -7.0, 0.75, z, c));
  }
  return merge(parts);
}

/** Line tower, ~14 m: lattice-looking steel post, crossarm with two sheave trains. */
function towerGeometry(): Part {
  const steel = 0x8a9099, dark = 0x3c3f44;
  return merge([
    box(1.6, 0.5, 1.6, 0, 0.25, 0, 0x9a978f),
    box(0.8, GRIP_TOWER, 0.8, 0, GRIP_TOWER / 2, 0, steel),
    box(2 * HALF + 1.2, 0.4, 0.6, 0, GRIP_TOWER + 0.6, 0, steel),
    box(0.4, 0.4, 2.4, HALF, GRIP_TOWER + 0.35, 0, dark), box(0.4, 0.4, 2.4, -HALF, GRIP_TOWER + 0.35, 0, dark),
  ]);
}

function cabinGeometry(): Part {
  // Origin at the grip; white so each cabin's own colour shows true. Floor 4.3 m under the grip.
  return merge([
    box(0.2, 0.2, 0.3, 0, -0.1, 0, 0x555555), box(0.12, 1.9, 0.12, 0, -1.05, 0, 0x777777),
    box(2.2, 2.2, 2.2, 0, -3.2, 0, 0xffffff), box(2.25, 0.9, 2.25, 0, -2.8, 0, 0xbfe4ff),
    box(2.3, 0.2, 2.3, 0, -2.05, 0, 0xdddddd),
    box(1.0, 0.06, 0.9, 0, -4.31, 1.12, 0x888888), // door sill, level with the platform
  ]);
}

export class Gondola implements LiftRailSource, DeckSource {
  /** The two station floors with their aprons, to ride on (DeckGround). */
  readonly decks: Deck[] = [{ x: 0, y: -1e9, z: 0, yaw: 0, hw: 0, hd: 0 }, { x: 0, y: -1e9, z: 0, yaw: 0, hw: 0, hd: 0 }];
  /** What can be ridden: ropes, roof copings, solid deck edges and tower feet (LiftRails). */
  readonly rails: Rail[] = [];
  boundX = 0;
  boundZ = 1e9;
  boundR = 0;
  readonly group = new THREE.Group();
  private readonly stations: THREE.InstancedMesh;
  private readonly stationsFlip: THREE.InstancedMesh;
  private readonly bases: THREE.InstancedMesh;
  private readonly towers: THREE.InstancedMesh;
  private readonly cabins: THREE.InstancedMesh;
  private readonly ropes: THREE.LineSegments;
  private readonly ropePos: Float32Array;
  private readonly track: THREE.Mesh;
  private readonly trackPos: Float32Array;
  /** The cabin loop: points (world) and the time to reach each one from the first. */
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
  private readonly hidden = new THREE.Matrix4().makeTranslation(0, -1e5, 0);
  /** Station frames: origin on the floor at the mouth line's centre, yaw facing out along the line. */
  private readonly st = [{ x: 0, y: 0, z: 0, yaw: 0, lo: 0 }, { x: 0, y: 0, z: 0, yaw: 0, lo: 0 }];
  private seed = 31;

  constructor(
    private readonly ground: Ground,
    private readonly slope: Slope,
    private readonly corridor: (s: number) => number,
    light: boolean,
    private readonly demo = false,
  ) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.1 });
    const sg = stationGeometry();
    this.stations = new THREE.InstancedMesh(sg, mat, 2);
    this.stationsFlip = new THREE.InstancedMesh(mirrorX(sg), mat, 2);
    // (wide enough for the apron on either side, so it never needs mirroring)
    const base = new THREE.BoxGeometry(32, 1, 14);
    base.translate(0, -0.5, -3);
    this.bases = new THREE.InstancedMesh(merge([paint(base, 0x77736c)]), mat, 2);
    this.towers = new THREE.InstancedMesh(towerGeometry(), mat, TOWERS);
    // (one material per kind of draw: three.js rebuilds a shared material's shader setup each time it
    // switches between plain, instanced and instance-coloured meshes, several times a frame)
    this.cabins = new THREE.InstancedMesh(cabinGeometry(), mat.clone(), light ? CABINS / 2 : CABINS);
    const c = new THREE.Color(), hues = [0xff3b6b, 0xffb000, 0x19c3ff, 0x8a4dff, 0x2fe07a, 0xff6a1a, 0xff4fd8, 0x00d6c0];
    for (let i = 0; i < this.cabins.count; i++) this.cabins.setColorAt(i, c.setHex(hues[i % hues.length]!));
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
    for (const m of [this.stations, this.stationsFlip, this.bases, this.towers, this.cabins, this.ropes, this.track]) m.frustumCulled = false;
    this.group.add(this.stations, this.stationsFlip, this.bases, this.towers, this.cabins, this.ropes, this.track);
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

  /** Height difference over a station's footprint at (s, l), m. */
  private steepness(s: number, l: number): number {
    let hi = -1e9, lo = 1e9;
    for (let a = -1; a <= 1; a += 2) for (let b = -1; b <= 1; b += 2) {
      this.slope.toWorldXZ(s + a * 8, l + b * 12, this.xz);
      const h = this.height(this.xz[0]!, this.xz[1]!);
      hi = Math.max(hi, h); lo = Math.min(lo, h);
    }
    return hi - lo;
  }

  /** World point of station i's local (x, y, z) into this.p. */
  private local(i: number, x: number, y: number, z: number): THREE.Vector3 {
    const f = this.st[i]!, c = Math.cos(f.yaw), s = Math.sin(f.yaw);
    // yaw: local +z points along (sin yaw, cos yaw); local +x along (cos yaw, -sin yaw)
    return this.p.set(f.x + x * c + z * s, f.y + y, f.z - x * s + z * c);
  }

  private addPoint(x: number, y: number, z: number, speed: number): void {
    const n = this.np;
    if (n >= MAXP) return;
    this.px[n] = x; this.py[n] = y; this.pz[n] = z;
    this.pt[n] = n === 0 ? 0 : this.pt[n - 1]! + Math.hypot(x - this.px[n - 1]!, y - this.py[n - 1]!, z - this.pz[n - 1]!) / speed;
    this.np = n + 1;
  }

  /** Station i: from the mouth in to the bull wheel, round it, and out again (local x from +side to -side). */
  private stationLoop(i: number, inSide: number): void {
    for (let k = 0; k <= 6; k++) { const z = 4 - (k / 6) * 10.5; this.local(i, inSide * HALF, GRIP_STATION, z); this.addPoint(this.p.x, this.p.y, this.p.z, SLOW); }
    for (let k = 1; k < 10; k++) {
      const a = (k / 10) * Math.PI;
      this.local(i, inSide * HALF * Math.cos(a), GRIP_STATION, -6.5 - HALF * Math.sin(a));
      this.addPoint(this.p.x, this.p.y, this.p.z, SLOW);
    }
    for (let k = 0; k <= 6; k++) { const z = -6.5 + (k / 6) * 10.5; this.local(i, -inSide * HALF, GRIP_STATION, z); this.addPoint(this.p.x, this.p.y, this.p.z, SLOW); }
  }

  /** A sagging rope span from station/tower point a to b (world), cabins never lower than 6 m over the snow. */
  private ropeSpan(ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    const n = 16, d = Math.hypot(bx - ax, bz - az), sag = d * 0.03;
    for (let k = 1; k <= n; k++) {
      const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      let y = ay + (by - ay) * t - sag * 4 * t * (1 - t);
      if (k < n) y = Math.max(y, this.height(x, z) + 6);
      this.addPoint(x, y, z, FAST);
    }
  }

  /** Lay out a gondola whose summit station stands at `topS` and valley station LEN further down, at lateral `l`. */
  private place(topS: number, l: number): void {
    this.topS = topS;
    this.gl = l;
    const botS = topS + LEN;
    // Station frames: each faces the other along the line; the floor is level with the highest snow
    // under it (the base reaches down to the lowest), so the platform and apron are flat.
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? topS : botS, f = this.st[i]!;
      this.slope.toWorldXZ(s, l, this.xz);
      f.x = this.xz[0]!; f.z = this.xz[1]!;
      this.slope.toWorldXZ(i === 0 ? s + 20 : s - 20, l, this.xz);
      f.yaw = Math.atan2(this.xz[0]! - f.x, this.xz[1]! - f.z);
      let hi = -1e9, lo = 1e9;
      f.y = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        this.local(i, -5 + a * 11, 0, -3 + b * 7);
        const h = this.height(this.p.x, this.p.z);
        hi = Math.max(hi, h); lo = Math.min(lo, h);
      }
      // Built into the slope like real ones on a steep face: the uphill end dug into the snow, the
      // downhill end on its base.
      f.y = lo + (hi - lo) * 0.6 + 0.1;
      f.lo = lo;
    }
    // Which way the apron opens: toward the groomed corridor, where the riders come from and go to.
    const toward = this.corridor(topS) >= l ? 1 : -1;
    this.slope.toWorldXZ(topS, l + 1, this.xz);
    const latX = this.xz[0]! - this.st[0]!.x, latZ = this.xz[1]! - this.st[0]!.z;
    let ns = 0, nf = 0;
    for (let i = 0; i < 2; i++) {
      const f = this.st[i]!;
      this.e.set(0, f.yaw, 0);
      this.q.setFromEuler(this.e);
      this.p.set(f.x, f.y, f.z);
      this.m4.compose(this.p, this.q, this.one);
      // The plain station has its apron on local -x; the mirrored one on +x.
      const minusX = -(Math.cos(f.yaw) * latX - Math.sin(f.yaw) * latZ) >= 0 ? 1 : -1;
      const flip = minusX !== toward;
      if (flip) this.stationsFlip.setMatrixAt(nf++, this.m4); else this.stations.setMatrixAt(ns++, this.m4);
      this.apronSide[i] = flip ? 1 : -1;
      this.scale.set(1, Math.max(0.2, f.y - f.lo + 0.5), 1);
      this.m4.compose(this.p, this.q, this.scale);
      this.bases.setMatrixAt(i, this.m4);
    }
    for (; ns < 2; ns++) this.stations.setMatrixAt(ns, this.hidden);
    for (; nf < 2; nf++) this.stationsFlip.setMatrixAt(nf, this.hidden);
    // Towers along the line, rope sheaves 14 m over the snow.
    for (let k = 0; k < TOWERS; k++) {
      const s = topS + ((k + 1) / (TOWERS + 1)) * LEN;
      this.slope.toWorldXZ(s, l, this.xz);
      const x = this.xz[0]!, z = this.xz[1]!;
      this.slope.toWorldXZ(s + 5, l, this.xz);
      this.e.set(0, Math.atan2(this.xz[0]! - x, this.xz[1]! - z), 0);
      this.q.setFromEuler(this.e);
      this.p.set(x, this.height(x, z) - 0.3, z);
      this.m4.compose(this.p, this.q, this.one);
      this.towers.setMatrixAt(k, this.m4);
      this.towerY[k] = this.p.y + GRIP_TOWER + 0.3;
      this.towerX[k] = x; this.towerZ[k] = z;
      this.towerYaw[k] = this.e.y;
    }
    // The loop: down the +x rope of the summit station (local +x of the top = the down side) to the
    // valley station, round its wheel, back up, round the summit wheel.
    this.np = 0;
    this.stationLoop(0, -1); // summit: arrive on -x (the apron side when not flipped), leave on +x
    this.lineRun(0, 1, true);
    this.stationLoop(1, -1);
    this.lineRun(1, 0, false);
    this.loopTime = this.pt[this.np - 1]! + 1;
    // Ropes: the path itself drawn as line segments (the slow station runs are the platform rails).
    for (let k = 0; k < MAXP; k++) {
      const a = k, b = (k + 1) % this.np, o = k * 6;
      if (k >= this.np) { this.ropePos.fill(0, o, o + 6); continue; }
      this.ropePos[o] = this.px[a]!; this.ropePos[o + 1] = this.py[a]!; this.ropePos[o + 2] = this.pz[a]!;
      this.ropePos[o + 3] = this.px[b]!; this.ropePos[o + 4] = this.py[b]!; this.ropePos[o + 5] = this.pz[b]!;
    }
    this.layTrack(0, 1);
    this.layTrack(1, -1);
    this.buildRails();
    for (const m of [this.stations, this.stationsFlip, this.bases, this.towers]) m.instanceMatrix.needsUpdate = true;
    this.ropes.geometry.attributes.position!.needsUpdate = true;
    this.track.geometry.attributes.position!.needsUpdate = true;
    this.track.geometry.computeBoundingSphere();
  }

  private readonly corners: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
  /** Solid walls round station i's local rectangle; `onDeck` ones stand on the floor. */
  private walls(i: number, x0: number, x1: number, z0: number, z1: number, floorY: number, onDeck: boolean): void {
    const cx = [x0, x1, x1, x0], cz = [z0, z0, z1, z1];
    for (let k = 0; k < 4; k++) { this.local(i, cx[k]!, 0, cz[k]!); this.corners[k * 2] = this.p.x; this.corners[k * 2 + 1] = this.p.z; }
    wallRails(this.rails, this.corners, floorY, onDeck ? () => floorY : (x, z) => this.height(x, z));
  }

  /** The rideable pieces of this line, rebuilt only when it is set out again. */
  private buildRails(): void {
    const out = this.rails, a = new THREE.Vector3(), b = new THREE.Vector3();
    out.length = 0;
    ropeRails(this.px, this.py, this.pz, this.pt, this.np, (FAST + SLOW) / 2, out, 9_200_000);
    for (let i = 0; i < 2; i++) {
      // Roof edges under the snow cap: two long copings.
      for (const x of [-6.7, 6.7]) { a.copy(this.local(i, x, 5.85, -10.7)); b.copy(this.local(i, x, 5.85, 4.7)); out.push(edgeRail(a, b, false)); }
      // Station floor and apron edges: solid where they stand at body height.
      // The station and its apron from the snow; the station building itself solid on its floor too.
      const side = this.apronSide[i]!, fy = this.st[i]!.y;
      const ax0 = Math.min(side * 16, -side * 6.7), ax1 = Math.max(side * 16, -side * 6.7);
      this.walls(i, ax0, ax1, -10.7, 4.7, fy, false);
      const dk = this.decks[i]!;
      this.local(i, (ax0 + ax1) / 2, 0, -3);
      dk.x = this.p.x; dk.z = this.p.z; dk.y = fy; dk.yaw = this.st[i]!.yaw; dk.hw = (ax1 - ax0) / 2 - 0.6; dk.hd = 7.1; // (inside the walls)
      this.walls(i, -6.7, 6.7, -10.7, 4.7, fy, true);
    }
    for (let k = 0; k < TOWERS; k++) {
      const x = this.towerX[k]!, z = this.towerZ[k]!, y = this.height(x, z) + 1;
      a.set(x - 0.8, y, z); b.set(x + 0.8, y, z); out.push(edgeRail(a, b, true));
      a.set(x, y, z - 0.8); b.set(x, y, z + 0.8); out.push(edgeRail(a, b, true));
    }
    bound(out, this);
  }

  private readonly apronSide = [-1, -1];
  private readonly towerX = new Float64Array(TOWERS);
  private readonly towerY = new Float64Array(TOWERS);
  private readonly towerZ = new Float64Array(TOWERS);
  private readonly towerYaw = new Float64Array(TOWERS);

  /** Rope from station `from`'s mouth to station `to`'s over the towers, on rope side `down` (+x of the top) or the other. */
  private lineRun(from: number, to: number, down: boolean): void {
    // Lateral offset of this rope in world terms: perpendicular to the line at each support.
    const sgn = down ? 1 : -1;
    this.local(from, from === 0 ? sgn * HALF : -sgn * HALF, GRIP_STATION, 4);
    let ax = this.p.x, ay = this.p.y, az = this.p.z;
    for (let j = 0; j < TOWERS; j++) {
      const k = from === 0 ? j : TOWERS - 1 - j;
      const c = Math.cos(this.towerYaw[k]!), s = Math.sin(this.towerYaw[k]!);
      // tower local +x = (cos, -sin); the down rope is on the top station's +x, which is the towers' +x too
      const bx = this.towerX[k]! + sgn * HALF * c, bz = this.towerZ[k]! - sgn * HALF * s, by = this.towerY[k]!;
      this.ropeSpan(ax, ay, az, bx, by, bz);
      ax = bx; ay = by; az = bz;
    }
    this.local(to, to === 0 ? sgn * HALF : -sgn * HALF, GRIP_STATION, 4);
    this.ropeSpan(ax, ay, az, this.p.x, this.p.y, this.p.z);
  }

  /**
   * A groomed track on the snow from the apron of station i: at the summit it leads out and down onto
   * the run; at the valley station it comes in from the slope above. `dir` +1 downhill, -1 uphill.
   */
  private layTrack(i: number, dir: number): void {
    const side = this.apronSide[i]!;
    this.local(i, side * 16, 0, -3);
    const x0 = this.p.x, z0 = this.p.z;
    const s = i === 0 ? this.topS : this.topS + LEN;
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
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    // Set out again only once the valley station is well behind; the new one far ahead, out of sight.
    if (this.topS + LEN < riderS - 200 && this.ready(riderS + (this.demo ? 40 : this.topS < -1e8 ? 350 : 1000), riderL)) {
      const seed0 = this.seed;
      const s = riderS + (this.demo ? 40 : this.topS < -1e8 ? 350 : 1000 + this.rnd() * 300);
      // Of a few candidate lines, the one whose two stations stand on the gentlest snow.
      let best = 1e9, bs = s, bl = 0, waiting = false;
      for (let c = 0; c < (this.demo ? 1 : 6); c++) {
        const cs = s + c * 40, side = this.rnd() < 0.5 ? -1 : 1;
        const cl = this.demo ? riderL + 45 : this.corridor(cs) + side * (60 + this.rnd() * 50);
        if (!this.lineReady(cs, cl, LEN)) { waiting = true; continue; }
        const d = this.steepness(cs, cl) + this.steepness(cs + LEN, cl);
        if (d < best) { best = d; bs = cs; bl = cl; }
      }
      // (the same candidates again next frame, once their snow is made)
      if (waiting) this.seed = seed0;
      else {
        this.place(bs, bl);
        this.track.geometry.computeVertexNormals();
      }
    }
    if (this.np < 2) return;
    this.clock = (this.clock + dt) % this.loopTime;
    const n = this.cabins.count;
    for (let i = 0; i < n; i++) {
      const t = (this.clock + (i / n) * this.loopTime) % this.loopTime;
      // Find the segment holding t (the loop is a few hundred points: a binary search, no allocation).
      let lo = 0, hi = this.np - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.pt[m]! <= t) lo = m; else hi = m; }
      const a = lo, b = Math.min(this.np - 1, lo + 1);
      const span = this.pt[b]! - this.pt[a]!, u = span > 0 ? Math.min(1, (t - this.pt[a]!) / span) : 0;
      this.p.set(this.px[a]! + (this.px[b]! - this.px[a]!) * u, this.py[a]! + (this.py[b]! - this.py[a]!) * u, this.pz[a]! + (this.pz[b]! - this.pz[a]!) * u);
      this.v.set(this.px[b]! - this.px[a]!, 0, this.pz[b]! - this.pz[a]!);
      const fast = span > 0 && Math.hypot(this.v.x, this.py[b]! - this.py[a]!, this.v.z) / span > (FAST + SLOW) / 2;
      // A cabin on the rope swings a little; on the station rail it hangs still.
      this.e.set(0, Math.atan2(this.v.x, this.v.z), fast ? Math.sin(this.clock * 1.3 + i) * 0.03 : 0);
      this.q.setFromEuler(this.e);
      this.m4.compose(this.p, this.q, this.one);
      this.cabins.setMatrixAt(i, this.m4);
    }
    this.cabins.instanceMatrix.needsUpdate = true;
  }
}
