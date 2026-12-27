import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Rail } from '../physics/Rails';
import { CRIB } from '../terrain/RailMasts';
import { PROP_RADIUS, type Feature, type FeaturePlacer, type Snag } from '../terrain/FeaturePlacer';
import { paint, standIn } from './Models';
import { PROP_SNOW as SNOW, snowOnProps } from './PropSnow';

interface Slot {
  group: THREE.Group;
  /** Brushed steel: rail tube, box coping, posts. */
  metal: THREE.Mesh;
  /** Painted/plastic parts: HDPE deck, side skirts, base skids, snow packed round the feet. */
  paint: THREE.Mesh;
  id: number;
  /** Close enough to the rider to cast a shadow (see SHADOW_NEAR). */
  near: boolean;
}

/** How far off (the ranking distance in update()) a rail still casts a shadow; past this a thin rail's shadow is a few pixels. */
const SHADOW_NEAR = 70;
/** Nearer than this the board can reach a rail, metres: its physics asks for it, made or not. */
const REACHED = 40;
/** How far ahead, and to either side, rails are drawn, metres; and while not all of that is laid out yet, those near the rider alone. */
const AHEAD = 350, SIDE = 250, AHEAD_FIRST = 90, SIDE_FIRST = 60;

const ATTRS = ['position', 'normal', 'color'] as const;

/** One draw for many slots: their parts copied into one buffer (grown, never shrunk), with each slot's offset added. */
class Merged {
  readonly mesh: THREE.Mesh;
  private pos = new Float32Array(0);
  private nor = new Float32Array(0);
  private col: Float32Array | null;
  /** The parts lying in the buffer, in order (null: none, all of it is to be written again). */
  private readonly laid: (THREE.BufferGeometry | null)[] = [];

  constructor(mat: THREE.Material, private readonly colored: boolean, shadow: boolean) {
    this.col = colored ? new Float32Array(0) : null;
    this.mesh = new THREE.Mesh(standIn(colored ? { color: 3 } : {}), mat);
    this.mesh.castShadow = shadow;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** Everything has moved: the next fill() writes all of it again. */
  moved(): void {
    this.laid.length = 0;
  }

  /**
   * Copies in every part whose slot passes `take`, `part` choosing the mesh of the slot. What lies there
   * already stays as it is, up to the first part that differs, and only the rest goes to the graphics
   * card. (Written whole for every slot that changed, a field of long lines sent it 10 MB up to five times a second.)
   */
  fill(slots: readonly Slot[], take: (s: Slot) => boolean, part: (s: Slot) => THREE.Mesh): void {
    let floats = 0;
    for (const s of slots) if (take(s)) floats += count(part(s).geometry) * 3;
    const g = this.mesh.geometry;
    if (floats > this.pos.length) {
      const cap = Math.ceil(floats / 9 * 1.5) * 9; // (whole triangles: a buffer ending inside a vertex makes three.js work out NaN bounds)
      this.pos = new Float32Array(cap); this.nor = new Float32Array(cap);
      g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3));
      if (this.colored) { this.col = new Float32Array(cap); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3)); }
      this.laid.length = 0;
    }
    let at = 0, k = 0, same = true, from = 0;
    for (const s of slots) {
      if (!take(s)) continue;
      const src = part(s).geometry, o = s.group.position;
      const p = src.getAttribute('position'), n = src.getAttribute('normal'), c = this.colored ? src.getAttribute('color') : null, idx = src.index;
      if (!p) continue;
      if (same && this.laid[k] === src) { k++; at += count(src) * 3; from = at; continue; }
      same = false;
      this.laid[k++] = src;
      // (straight from the arrays: a hundred thousand points, in the middle of a ride)
      const m = idx ? idx.count : p.count, P = p.array, N = n?.array, C = c?.array, I = idx?.array, { pos, nor, col } = this;
      for (let i = 0; i < m; i++, at += 3) {
        const v = (I ? I[i]! : i) * 3;
        pos[at] = P[v]! + o.x; pos[at + 1] = P[v + 1]! + o.y; pos[at + 2] = P[v + 2]! + o.z;
        if (N) { nor[at] = N[v]!; nor[at + 1] = N[v + 1]!; nor[at + 2] = N[v + 2]!; }
        if (C && col) { col[at] = C[v]!; col[at + 1] = C[v + 1]!; col[at + 2] = C[v + 2]!; }
      }
    }
    this.laid.length = k;
    if (at > from) for (const name of ATTRS) {
      const a = g.getAttribute(name) as THREE.BufferAttribute | undefined;
      if (!a) continue;
      // (one range for all that has not been sent yet)
      const was = a.updateRanges[0];
      if (was) { const end = Math.max(was.start + was.count, at); was.start = Math.min(was.start, from); was.count = end - was.start; } else a.addUpdateRange(from, at - from);
      a.needsUpdate = true;
    }
    g.setDrawRange(0, at / 3);
    this.mesh.visible = at > 0;
  }
}

/** A round part (snow, bark, boulder): it keeps the normals it came with, so it is lit as one curve and not facet by facet. */
function round(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const whole = g.toNonIndexed(), normal = whole.getAttribute('normal'), out = paint(whole, hex);
  out.setAttribute('normal', normal);
  out.userData.round = true;
  return out;
}

/** Parts without an index in one geometry: flat-shaded, but for the round ones. */
function joined(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  for (const g of parts) { g.deleteAttribute('uv'); if (!g.userData.round) g.computeVertexNormals(); }
  return mergeGeometries(parts)!;
}

/** Vertices a part draws (its index, or its positions). */
function count(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position');
  return !p ? 0 : g.index ? g.index.count : p.count;
}

const SKID = 0x262a31, DECK = 0xe9eef2, SKIRT = 0x1d3550, STRIPE = 0x3fd6e0;
const BARK = 0x66503d, HEARTWOOD = 0xc4a47a, GRANITE = 0x70747a;
/**
 * Lines (deadfall, fences, cable) drawn at once on desktop: each is one mesh. A bowl alone holds a
 * cable and six fence rows, so two were far too few and lines blinked out while still in sight.
 */
export const LINES_IN_VIEW = 8;
/** The same on a headset or phone, which have fewer draw calls to spare. */
export const LINES_IN_VIEW_LOW = 5;
/** Sun-bleached deadwood, silver-grey, a little warmer where the bark has gone. */
const DEADWOOD = 0xb3aa9c, DEADWOOD_DARK = 0x857c70;
/** Crazy rails: powder-coated steel tube, 15 cm across (the 6 in of a big park rail), on dark legs. */
const TUBE_ORANGE = 0xff5a0a, TUBE_PURPLE = 0x8b2cff, LEG = 0x2a2d33, TUBE_R = 0.075;
/** Old snow-bridge steel, rusted through to brown. */
const RUST = 0x7a4a2c, RUST_DARK = 0x52301d;
/** Ropeway steel: weathered grey with rust coming through. */
const PYLON = 0x5e5650;
/** A dead birch keeps its bark: chalk white, banded with dark lenticels. */
const BIRCH_WHITE = new THREE.Color(0xe8e4da), BIRCH_MARK = new THREE.Color(0x2e2823);

const has = (list: readonly Feature[], n: number, id: number): boolean => {
  for (let i = 0; i < n; i++) if (list[i]!.id === id) return true;
  return false;
};

/**
 * Park rails and boxes built like real terrain-park features: a round-bar rail on vertical posts
 * with base skids, or a box with a white HDPE deck, steel coping and painted skirts down to the
 * snow. Geometry is rebuilt for a pooled slot only when a new feature streams into range.
 * A natural rail is a fallen tree: a tapered barked trunk whose top is the rail line, a snow
 * cap along its back, branch stubs and a sawn-pale broken tip; its uphill end lies drifted in, so
 * the snow runs level onto it.
 * A snag kicker's dead tree is drawn here too: a bleached, leaning trunk with broken limbs.
 * A deadfall line (fallen trunks end to end) is one merged mesh in one slot, held by its first
 * trunk; only the nearest few lines are drawn (LINES_IN_VIEW).
 */
export class RailRenderer {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private readonly scratch: Feature[] = [];
  private readonly pieces: Feature[] = [];
  private readonly origin = new THREE.Vector3();
  /** The nearest drawn features, closest first (the first few of the array), and how far off they are. */
  private readonly near: Feature[] = [];
  private readonly nearD: Float64Array;
  /** Where the rider was at the last look, and whether something was still to be built then. */
  private atS = NaN;
  private atL = NaN;
  private waiting = true;
  private readonly up = new THREE.Vector3(0, 1, 0);
  /**
   * Every slot drawn as four meshes, steel and paint, near (casting shadows) and far: four draws
   * (plus two shadow draws) instead of two per slot and two more for each slot's shadow.
   */
  private readonly merged: Merged[];
  private dirty = false;
  private readonly isNear = (s: Slot): boolean => s.id >= 0 && s.near;
  private readonly isFar = (s: Slot): boolean => s.id >= 0 && !s.near;
  private readonly metalOf = (s: Slot): THREE.Mesh => s.metal;
  private readonly paintOf = (s: Slot): THREE.Mesh => s.paint;

  constructor(private readonly features: FeaturePlacer, count = 10, private readonly detail = true, private readonly linesInView = detail ? LINES_IN_VIEW : LINES_IN_VIEW_LOW) {
    const steel = new THREE.MeshStandardMaterial({ color: 0xc9d1d9, metalness: 0.55, roughness: 0.32 }) // no env map: keep it readable;
    const painted = snowOnProps(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05 }));
    this.nearD = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      const metal = new THREE.Mesh(new THREE.BufferGeometry(), steel);
      const pnt = new THREE.Mesh(new THREE.BufferGeometry(), painted);
      // (a slot only holds its parts and its offset: the merged meshes draw them)
      g.add(metal, pnt);
      g.visible = false;
      this.slots.push({ group: g, metal, paint: pnt, id: -1, near: false });
    }
    // Rail shadows: desktop only, and only the near ones.
    this.merged = [new Merged(steel, false, detail), new Merged(painted, true, detail), new Merged(steel, false, false), new Merged(painted, true, false)];
    for (const m of this.merged) this.group.add(m.mesh);
  }

  /** Draws the slots again into the merged meshes (after a slot, the origin or a slot's nearness changed). */
  private redraw(): void {
    this.dirty = false;
    const [nm, np, fm, fp] = this.merged as [Merged, Merged, Merged, Merged];
    nm.fill(this.slots, this.isNear, this.metalOf);
    np.fill(this.slots, this.isNear, this.paintOf);
    fm.fill(this.slots, this.isFar, this.metalOf);
    fp.fill(this.slots, this.isFar, this.paintOf);
  }

  setOrigin(o: THREE.Vector3): void {
    // The built ones move with the origin instead of being built again.
    for (const s of this.slots) s.group.position.add(this.origin).sub(o);
    this.origin.copy(o);
    for (const m of this.merged) m.moved();
    this.dirty = true;
  }

  /** Are the sections of a stretch there to read (MountainClient.laidOut)? */
  laidOut: ((s0: number, s1: number, l0: number, l1: number) => boolean) | null = null;
  /** Seen from the helicopter: nothing here is ridden in the next moment, so everything waits for the snow under it (made on the spot it stops the picture). */
  aloft = false;

  update(riderS: number, riderL = 0): void {
    // The nearest ones get the pooled slots: whatever the rider can reach is always drawn.
    const near = this.near, nearD = this.nearD;
    // What is in range hardly changes within a few metres.
    if (!this.waiting && Math.abs(riderS - this.atS) < 3 && Math.abs(riderL - this.atL) < 3) { if (this.dirty) this.redraw(); return; }
    // Sections still being laid out on the mountain thread: what was drawn stays until they are here. But what the board
    // can reach is drawn as soon as its own are: physics rides it from then on, and waiting for all of them took seconds
    // on a busy machine, with rails to hit that nobody saw.
    const all = !this.laidOut || this.laidOut(riderS - 220, riderS + AHEAD, riderL - SIDE, riderL + SIDE);
    if (!all && !this.laidOut!(riderS - 220, riderS + AHEAD_FIRST, riderL - SIDE_FIRST, riderL + SIDE_FIRST)) return;
    const ahead = all ? AHEAD : AHEAD_FIRST, side = all ? SIDE : SIDE_FIRST;
    this.atS = riderS;
    this.atL = riderL;
    this.waiting = !all;
    // Building a line and drawing it into the merged meshes each take a while: far ahead, one a frame.
    const due = this.dirty;
    let later = false;
    // (from further back than the rest: a line's first piece holds the whole line, up to the
    // ropeway cable's 192 m, so a long line never vanishes under the rider partway down it)
    const list = this.features.featuresIn(riderS - 220, riderS + ahead, this.scratch, riderL - side, riderL + side);
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const f = list[i]!;
      if ((f.kind !== 'box' && f.kind !== 'rail' && !f.snag) || f.stump) continue; // (stumps are instanced by the terrain)
      if (f.line ? f.piece !== 0 : f.s + f.length <= riderS - 40) continue; // (a line is drawn whole, with its first trunk)
      // (a line counts from wherever the rider is along it)
      const along = f.line ? Math.max(0, Math.min(1, (riderS - f.s) / (f.length * f.pieces!))) * f.length * f.pieces! : f.length / 2;
      const d = Math.abs(f.s + along - riderS) + 0.5 * Math.abs(f.lateral - riderL);
      if (n === nearD.length && d >= nearD[n - 1]!) continue;
      let j = n < nearD.length ? n++ : n - 1;
      for (; j > 0 && nearD[j - 1]! > d; j--) { near[j] = near[j - 1]!; nearD[j] = nearD[j - 1]!; }
      near[j] = f;
      nearD[j] = d;
    }
    // Only the nearest few lines: the ones further off drop out of the list.
    let lines = 0, kept = 0;
    for (let i = 0; i < n; i++) {
      if (near[i]!.line && ++lines > this.linesInView) continue;
      near[kept] = near[i]!;
      nearD[kept++] = nearD[i]!;
    }
    n = kept;
    if (all) for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      if (s.id >= 0 && !has(near, n, s.id)) { s.id = -1; s.group.visible = false; this.dirty = true; }
    }
    for (let i = 0; i < n; i++) {
      const f = near[i]!;
      if (this.slotOf(f.id)) continue;
      const soon = !this.aloft && !(nearD[i]! >= 120);
      // It waits until the snow under it has been made; within the board's reach the physics has built it already.
      // (Far ahead it also waits while another far-off line is on its way to the picture; and while the mountain is
      // still being laid out, also in reach: a line's snow made on the spot would stop the picture.)
      if ((!soon && due) || ((this.aloft || !all || nearD[i]! >= REACHED) && !this.features.groundReady(f))) { this.waiting = true; continue; }
      const slot = this.slotOf(-1) ?? (all ? null : this.spare(near, n));
      if (!slot) break;
      if (f.snag) {
        const snag = this.features.snagFor(f);
        if (!snag) continue;
        this.buildSnag(slot, snag, f.s);
      } else if (f.line) {
        if (!this.buildLine(slot, f)) continue;
      } else {
        const rail = this.features.railFor(f);
        if (!rail) continue;
        this.build(slot, rail, f);
      }
      slot.group.position.set(0, 0, 0);
      slot.id = f.id;
      this.dirty = true;
      this.waiting = true;
      if (!soon) { later = !due; break; } // one a frame is plenty this far out
    }
    // Which slots are near enough to cast a shadow.
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      if (s.id < 0) continue;
      let d = Infinity;
      for (let j = 0; j < n; j++) if (near[j]!.id === s.id) { d = nearD[j]!; break; }
      if (!all && d === Infinity) continue;
      const close = d < SHADOW_NEAR;
      if (close !== s.near) { s.near = close; this.dirty = true; }
    }
    if (this.dirty && !later) this.redraw();
  }

  /** A slot that holds none of the nearest `n`, emptied. */
  private spare(near: readonly Feature[], n: number): Slot | null {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      if (has(near, n, s.id)) continue;
      s.id = -1; s.group.visible = false; this.dirty = true;
      return s;
    }
    return null;
  }

  private slotOf(id: number): Slot | null {
    for (let i = 0; i < this.slots.length; i++) if (this.slots[i]!.id === id) return this.slots[i]!;
    return null;
  }

  /** A cylinder from p to q (render space); `open`: without its caps, where both ends are out of sight. */
  private rod(p: THREE.Vector3, q: THREE.Vector3, r: number, seg: number, open = false): THREE.BufferGeometry {
    const d = new THREE.Vector3().subVectors(q, p);
    const g = new THREE.CylinderGeometry(r, r, d.length(), seg, 1, open);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(this.up, d.clone().normalize()));
    g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
    return g.toNonIndexed();
  }

  /** An oriented box centred at c: x across, y up, z along `dir` (yaw only unless `pitched`). */
  private slab(c: THREE.Vector3, w: number, h: number, l: number, dir: THREE.Vector3, pitched: boolean, hex: number): THREE.BufferGeometry {
    const g = new THREE.BoxGeometry(w, h, l);
    const fwd = pitched ? dir.clone() : new THREE.Vector3(dir.x, 0, dir.z).normalize();
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), fwd, this.up);
    g.applyMatrix4(m.setPosition(c));
    return paint(g, hex);
  }

  private readonly slope = new THREE.Vector3();
  /**
   * Snow drifted round something at p (render space; reaching up to there and `over` more): a swell on the slope itself, `wide` and
   * `long` metres to each side, that runs out along the slope and is lit like it at its rim, so that it has no edge.
   */
  private drift(p: THREE.Vector3, along: THREE.Vector3, wide: number, long: number, over: number, s: number): THREE.BufferGeometry {
    const n = this.slope, y0 = this.features.snowUnder(p.x + this.origin.x, p.z + this.origin.z, s, n) - this.origin.y;
    const high = Math.max(0.06, p.y - y0 + over), gx = -n.x / n.y, gz = -n.z / n.y;
    const d = Math.hypot(along.x, along.z) || 1, ax = along.x / d, az = along.z / d;
    const rings = this.detail ? 6 : 3, seg = this.detail ? 20 : 10, disc = new THREE.RingGeometry(0, 1, seg, rings), at = disc.getAttribute('position'), nor = disc.getAttribute('normal');
    for (let i = 0; i < at.count; i++) {
      // (across, along: 0 in the middle, 1 at the rim; the swell is (1 - r2)^2 high, which ends level)
      const u = at.getX(i), v = at.getY(i), low = Math.max(0, 1 - u * u - v * v), x = -az * u * wide + ax * v * long, z = ax * u * wide + az * v * long;
      const rise = -4 * high * low, du = rise * u / wide, dv = rise * v / long;
      at.setXYZ(i, p.x + x, y0 + gx * x + gz * z + high * low * low - 0.015, p.z + z);
      n.set(-gx + az * du - ax * dv, 1, -gz - ax * du - az * dv).normalize();
      nor.setXYZ(i, n.x, n.y, n.z);
    }
    return round(disc, SNOW);
  }

  /** A fallen trunk from root end a to tip b (render space; a and b on its top line). */
  private log(a: THREE.Vector3, b: THREE.Vector3, dir: THREE.Vector3, s: number, drifted = true, out: THREE.BufferGeometry[] = []): THREE.BufferGeometry[] {
    const r0 = 0.27, r1 = 0.17; // root end, tip
    const ca = a.clone().setY(a.y - r0), cb = b.clone().setY(b.y - r1);
    const d = new THREE.Vector3().subVectors(cb, ca);
    const seg = this.detail ? 12 : 7;
    const q = new THREE.Quaternion().setFromUnitVectors(this.up, d.clone().normalize());
    const trunk = new THREE.CylinderGeometry(r1, r0, d.length(), seg, 1, true).applyQuaternion(q);
    trunk.translate((ca.x + cb.x) / 2, (ca.y + cb.y) / 2, (ca.z + cb.z) / 2);
    out.push(round(trunk, BARK));
    // Snow lying along its back.
    const cap = new THREE.CylinderGeometry(r1 * 0.85, r0 * 0.85, d.length() * 0.96, seg, 1, true, -Math.PI / 2, Math.PI)
      .scale(1, 1, 0.7).applyQuaternion(q);
    cap.translate((ca.x + cb.x) / 2, (ca.y + cb.y) / 2 + (r0 + r1) * 0.3, (ca.z + cb.z) / 2);
    out.push(round(cap, SNOW));
    // The broken tip, pale heartwood.
    out.push(paint(new THREE.CircleGeometry(r1, seg).applyQuaternion(q).translate(cb.x, cb.y, cb.z).toNonIndexed(), HEARTWOOD));
    // The drift it disappears into at the uphill end, over the trunk's root and no higher.
    if (drifted) out.push(this.drift(a, dir, 0.75, 1.3, 0.05, s));
    // Branch stubs sticking out sideways (never up into the slide line).
    const side = new THREE.Vector3().crossVectors(dir, this.up).normalize();
    for (const [t, sd] of [[0.35, 1], [0.55, -1], [0.78, 1]] as const) {
      const p = ca.clone().lerp(cb, t);
      const rr = r0 + (r1 - r0) * t;
      const tipP = p.clone().addScaledVector(side, sd * (rr + 0.5)).addScaledVector(dir, 0.25).setY(p.y - 0.05);
      out.push(paint(this.rod(p, tipP, 0.045, 5), BARK));
    }
    return out;
  }

  /**
   * A deadfall line: every trunk of it in one mesh. A trunk that starts the line or lies beyond a
   * gap is drifted in at its root end; one that kinks up rests on a snow-capped boulder.
   */
  private buildLine(slot: Slot, f: Feature): boolean {
    const o = this.origin, parts: THREE.BufferGeometry[] = [];
    const ps = this.features.linePieces(f, this.pieces);
    if (ps[0]?.look === 'tubeOrange' || ps[0]?.look === 'tubePurple') {
      if (!this.tubeLane(ps, parts)) return false;
    } else for (let i = 0; i < ps.length; i++) {
      const p = ps[i]!, r = this.features.railFor(p);
      if (!r) return false;
      const a = r.a.clone().sub(o), b = r.b.clone().sub(o);
      const look = p.look ?? 'trunk';
      if (look === 'avyFence') this.fenceBay(a, b, r.dir, p.topStart, p.topEnd, i === ps.length - 1, parts);
      else if (look === 'pasture') this.pastureBay(a, b, r.dir, p.topStart, p.topEnd, i === ps.length - 1, parts);
      else if (look === 'cable') this.cableSpan(a, b, p.topStart, p.topEnd, r.mast && i === 0 ? r.mast.foot - o.y : null, i === ps.length - 1, parts);
      else this.log(a, b, r.dir, p.s, !r.prev, parts);
      if (p.prop) {
        // (as wide as what the board hits, its top just under the trunk)
        const seg = this.detail ? 10 : 7, foot = a.y - p.topStart;
        parts.push(paint(new THREE.SphereGeometry(1, seg, 5).scale(PROP_RADIUS, p.prop + 0.3, PROP_RADIUS * 1.15).translate(a.x, foot - 0.3, a.z).toNonIndexed(), GRANITE));
        parts.push(round(new THREE.SphereGeometry(1, seg, 3, 0, Math.PI * 2, 0, Math.PI * 0.42).scale(PROP_RADIUS * 0.92, p.prop + 0.36, PROP_RADIUS * 1.06).translate(a.x, foot - 0.3, a.z), SNOW));
      }
    }
    slot.metal.geometry.dispose();
    slot.paint.geometry.dispose();
    slot.metal.geometry = new THREE.BufferGeometry();
    slot.paint.geometry = joined(parts);
    slot.group.visible = true;
    return true;
  }

  /**
   * A crazy-rail lane: each run of joined pieces is one smooth powder-coated steel tube through
   * the piece ends (the ends bent down into the snow the way park rails are, so nothing snags the
   * board), on dark steel legs with base plates every other joint. Orange or purple.
   */
  private tubeLane(ps: readonly Feature[], out: THREE.BufferGeometry[]): boolean {
    const o = this.origin, color = ps[0]!.look === 'tubePurple' ? TUBE_PURPLE : TUBE_ORANGE;
    const radial = this.detail ? 10 : 6, seg = this.detail ? 6 : 4;
    let pts: THREE.Vector3[] = [];
    const flush = (dir: THREE.Vector3): void => {
      if (pts.length < 2) { pts = []; return; }
      // (bent down at both ends: 40 cm out and 25 cm down)
      const a = pts[0]!, b = pts[pts.length - 1]!;
      const d0 = new THREE.Vector3().subVectors(pts[1]!, a).setY(0).normalize();
      const d1 = dir.clone().setY(0).normalize();
      pts.unshift(a.clone().addScaledVector(d0, -0.4).setY(a.y - 0.28), a.clone().addScaledVector(d0, -0.22).setY(a.y - 0.05));
      pts.push(b.clone().addScaledVector(d1, 0.22).setY(b.y - 0.05), b.clone().addScaledVector(d1, 0.4).setY(b.y - 0.28));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      // (its rings by the joints, not evenly along it: they sit where it bends, close together in the bent-down ends)
      curve.getPointAt = curve.getPoint;
      curve.getTangentAt = curve.getTangent;
      out.push(paint(new THREE.TubeGeometry(curve, (pts.length - 1) * (this.detail ? 5 : 2), TUBE_R, radial, false).toNonIndexed(), color));
      pts = [];
    };
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i]!, r = this.features.railFor(p);
      if (!r) return false;
      const a = r.a.clone().sub(o), b = r.b.clone().sub(o);
      // (the tube's centre sits its radius under the grind line)
      a.y -= TUBE_R; b.y -= TUBE_R;
      if (!r.prev) pts.push(a);
      pts.push(b);
      if ((p.piece ?? i) % 2 === 0) {
        const h = p.topStart + (p.lift ?? 0) + 0.5;
        out.push(paint(this.rod(a.clone().setY(a.y - h), a.clone().setY(a.y - TUBE_R), 0.035, seg, true), LEG));
        out.push(paint(new THREE.CylinderGeometry(0.16, 0.18, 0.05, seg).translate(a.x, a.y - p.topStart - (p.lift ?? 0) + 0.02, a.z).toNonIndexed(), LEG));
      }
      if (!r.next) flush(r.dir);
    }
    return true;
  }

  /** An upright post from a point on a line down into the snow, `h` m below it (and a little further in). */
  private post(top: THREE.Vector3, h: number, w: number, dir: THREE.Vector3, hex: number, out: THREE.BufferGeometry[]): void {
    out.push(this.slab(new THREE.Vector3(top.x, top.y - (h + 0.4) / 2 + 0.04, top.z), w, h + 0.4 + 0.08, w, dir, false, hex));
  }

  /**
   * One bay of an old wooden avalanche fence: weathered posts at both ends, four horizontal boards
   * below the top one the board grinds on, a crust of snow along that top board.
   */
  private fenceBay(a: THREE.Vector3, b: THREE.Vector3, dir: THREE.Vector3, ha: number, hb: number, last: boolean, out: THREE.BufferGeometry[]): void {
    // A rusted steel snow bridge: a grate of flat beams leaning back on its posts, each post
    // propped by a strut down to a footing behind, the top beam the rail the board slides on.
    const seg = this.detail ? 6 : 4;
    const across = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    const frame = (p: THREE.Vector3, h: number): void => {
      const foot = p.clone().addScaledVector(across, -0.45 * h).setY(p.y - h - 0.35);
      out.push(paint(this.rod(foot, p.clone().setY(p.y - 0.02), 0.06, seg), RUST_DARK)); // the leaning post
      const mid = foot.clone().lerp(p, 0.62);
      const back = foot.clone().addScaledVector(across, 0.85 * h + 0.3); // (behind the grate, the strut's footing)
      out.push(paint(this.rod(back, mid, 0.045, seg), RUST_DARK));
    };
    frame(a, ha);
    if (last) frame(b, hb);
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), len = a.distanceTo(b);
    const h = Math.min(ha, hb);
    for (let k = 0; k < 5; k++) {
      const drop = 0.06 + k * 0.19;
      if (drop > h - 0.05) break;
      const c = mid.clone().setY(mid.y - drop).addScaledVector(across, -0.45 * drop);
      out.push(this.slab(c, 0.06, 0.12, len, dir, true, k === 0 ? RUST : k % 2 ? RUST_DARK : RUST));
    }
    out.push(this.slab(mid.clone().setY(mid.y + 0.02), 0.08, 0.04, len, dir, true, SNOW));
  }

  /** One bay of a pasture fence: round posts, a split-rail top the board slides on, a lower rail, wire between. */
  private pastureBay(a: THREE.Vector3, b: THREE.Vector3, dir: THREE.Vector3, ha: number, hb: number, last: boolean, out: THREE.BufferGeometry[]): void {
    const seg = this.detail ? 7 : 5, down = new THREE.Vector3(0, 1, 0);
    out.push(paint(this.rod(a.clone().addScaledVector(down, -ha - 0.4), a.clone().addScaledVector(down, 0.05), 0.09, seg), BARK));
    if (last) out.push(paint(this.rod(b.clone().addScaledVector(down, -hb - 0.4), b.clone().addScaledVector(down, 0.05), 0.09, seg), BARK));
    out.push(paint(this.rod(a.clone().setY(a.y - 0.07), b.clone().setY(b.y - 0.07), 0.07, seg), DEADWOOD));
    if (Math.min(ha, hb) > 0.6) out.push(paint(this.rod(a.clone().setY(a.y - 0.5), b.clone().setY(b.y - 0.5), 0.05, seg), DEADWOOD_DARK));
    out.push(paint(this.rod(a.clone().setY(a.y + 0.01), b.clone().setY(b.y + 0.01), 0.075, 4), SNOW));
  }

  /**
   * One span of the ropeway cable: a thin steel rope, rime white on its back. Where it hangs
   * highest a timber pylon stands under it (two legs splayed across the cable, a cross beam, the
   * saddle); at the top a low ruined station holds its anchor, at the foot a post holds its end.
   */
  private cableSpan(a: THREE.Vector3, b: THREE.Vector3, ha: number, hb: number, crib: number | null, last: boolean, out: THREE.BufferGeometry[]): void {
    const seg = this.detail ? 6 : 4;
    out.push(paint(this.rod(a, b, 0.035, seg), 0x3a3d42));
    out.push(paint(this.rod(a.clone().setY(a.y + 0.03), b.clone().setY(b.y + 0.03), 0.02, 3), SNOW));
    const d = new THREE.Vector3().subVectors(b, a).setY(0).normalize();
    const across = new THREE.Vector3(-d.z, 0, d.x);
    const pylon = (p: THREE.Vector3, h: number): void => {
      // A steel lattice tower: four legs tapering to the head, braced in rings and crosses, a
      // cross arm on top with the saddle the cable rests in.
      const head = p.clone().setY(p.y - 0.3), base = head.y - h - 0.6, w0 = 0.35 + h * 0.12, w1 = 0.3;
      const corner = (t: number, i: number, out3: THREE.Vector3): THREE.Vector3 => {
        const w = w0 + (w1 - w0) * t;
        return out3.copy(head).setY(base + (head.y - base) * t).addScaledVector(across, (i & 1 ? 1 : -1) * w).addScaledVector(d, (i & 2 ? 1 : -1) * w);
      };
      const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), q0 = new THREE.Vector3(), q1 = new THREE.Vector3();
      for (let i = 0; i < 4; i++) out.push(paint(this.rod(corner(0, i, p0), corner(1, i, p1), 0.06, 4), PYLON));
      const rings = Math.max(2, Math.round(h / 1.5));
      const order = [0, 1, 3, 2, 0];
      for (let r = 0; r < rings; r++) {
        const t0 = r / rings, t1 = (r + 1) / rings;
        for (let e = 0; e < 4; e++) {
          const i = order[e]!, j = order[e + 1]!;
          out.push(paint(this.rod(corner(t1, i, p0), corner(t1, j, p1), 0.03, 3), PYLON));
          out.push(paint(this.rod(corner(t0, i, q0), corner(t1, j, q1), 0.025, 3), PYLON));
        }
      }
      out.push(paint(this.rod(head.clone().addScaledVector(across, -1.1), head.clone().addScaledVector(across, 1.1), 0.07, 4), PYLON));
      out.push(paint(this.rod(head, p.clone().setY(p.y - 0.04), 0.09, 5), RUST_DARK)); // the saddle
    };
    if (hb > 5) pylon(b, hb);
    if (crib !== null) {
      // The ruined top station: a low timber crib, half drifted in, beside the cable's anchor, its walls down to
      // the lowest snow under it (on a cross slope it hung in the air, and riders went through below it).
      const top = a.y - ha + 1.1, foot = Math.min(top - 1.5, crib - CRIB.deep);
      const c = a.clone().addScaledVector(across, CRIB.beside); // (beside the anchor, never in the way onto it)
      out.push(this.slab(c.clone().setY((top + foot) / 2), CRIB.wide * 2, top - foot, CRIB.long * 2, d, false, DEADWOOD_DARK));
      out.push(this.slab(c.clone().setY(top + 0.1), CRIB.wide * 2 + 0.3, 0.3, CRIB.long * 2 + 0.3, d, false, SNOW));
    }
    if (last) this.post(b, hb, 0.22, d, DEADWOOD_DARK, out);
  }

  /** A dead snag: a bleached trunk leaning from its foot to a broken top, limbs snapped short. */
  private buildSnag(slot: Slot, snag: Snag, s: number): void {
    const o = this.origin;
    const a = snag.base.clone().sub(o), b = snag.tip.clone().sub(o);
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length(), dir = d.clone().normalize();
    const seg = this.detail ? 9 : 6;
    const parts: THREE.BufferGeometry[] = [];
    // The snag is a dead birch (the tree powder world is birch wood): white bark in dark bands.
    const trunk = new THREE.CylinderGeometry(0.09, 0.32, len, seg, this.detail ? 12 : 7, false).toNonIndexed();
    const tp = trunk.getAttribute('position'), tc = new Float32Array(tp.count * 3), c = new THREE.Color();
    for (let i = 0; i < tp.count; i++) {
      const y = tp.getY(i) + len / 2, ang = Math.atan2(tp.getZ(i), tp.getX(i));
      c.copy(BIRCH_WHITE);
      if (Math.sin(y * 8.7) * Math.sin(y * 2.9 + 1.3) > 0.5 && Math.sin(ang * 2 + y) > -0.3) c.lerp(BIRCH_MARK, 0.75);
      tc.set([c.r, c.g, c.b], i * 3);
    }
    trunk.setAttribute('color', new THREE.BufferAttribute(tc, 3));
    trunk.deleteAttribute('normal');
    trunk.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(this.up, dir)).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    parts.push(trunk);
    // Snow lying along the top of the lean, and drifted round the foot.
    parts.push(paint(this.rod(a.clone().lerp(b, 0.12).add(new THREE.Vector3(0, 0.16, 0)), a.clone().lerp(b, 0.62).add(new THREE.Vector3(0, 0.1, 0)), 0.1, 5), SNOW));
    parts.push(this.drift(a, dir, 1.3, 1.3, 0.95, s)); // (its foot is half a metre under the snow)
    // Snapped limbs: short, stiff, pointing up and out, alternating round the trunk.
    const side = new THREE.Vector3().crossVectors(dir, this.up).normalize();
    for (const [t, sd, l] of [[0.3, 1, 1.5], [0.42, -1, 1.2], [0.55, 1, 1.9], [0.68, -1, 1.1], [0.8, 1, 0.8], [0.9, -1, 0.6]] as const) {
      const p = a.clone().lerp(b, t);
      const tipP = p.clone().addScaledVector(side, sd * l).addScaledVector(this.up, l * 0.55).addScaledVector(dir, l * 0.2);
      parts.push(paint(this.rod(p, tipP, 0.045 + 0.04 * (1 - t), 4), t > 0.6 ? DEADWOOD : DEADWOOD_DARK));
    }
    slot.metal.geometry.dispose();
    slot.paint.geometry.dispose();
    slot.metal.geometry = new THREE.BufferGeometry();
    slot.paint.geometry = joined(parts);
    slot.group.visible = true;
  }

  private build(slot: Slot, r: Rail, f: Feature): void {
    const o = this.origin;
    const a = r.a.clone().sub(o), b = r.b.clone().sub(o);
    if (f.natural) {
      slot.metal.geometry.dispose();
      slot.paint.geometry.dispose();
      slot.metal.geometry = new THREE.BufferGeometry();
      slot.paint.geometry = joined(this.log(a, b, r.dir, f.s));
      slot.group.visible = true;
      return;
    }
    const dir = r.dir;
    const isBox = r.kind === 'box';
    const snowA = a.y - f.topStart, snowB = b.y - f.topEnd;
    const at = (t: number) => a.clone().lerp(b, t);
    const snowAt = (t: number) => snowA + (snowB - snowA) * t;
    const metal: THREE.BufferGeometry[] = [];
    const pnt: THREE.BufferGeometry[] = [];
    const seg = this.detail ? 14 : 8;
    // Posts: one every ~2.2 m, inset from the ends.
    const n = Math.max(2, Math.round(r.length / 2.2) + 1);
    const ts: number[] = [];
    for (let i = 0; i < n; i++) ts.push((0.35 + (i / (n - 1)) * (r.length - 0.7)) / r.length);

    if (!isBox) {
      const rr = 0.045;
      metal.push(this.rod(a, b, rr, seg));
      for (const e of [a, b]) {
        const cap = new THREE.SphereGeometry(rr, seg, 6).translate(e.x, e.y, e.z).toNonIndexed();
        metal.push(cap);
      }
      for (const t of ts) {
        const top = at(t);
        const foot = top.clone();
        foot.y = snowAt(t) - 0.05;
        top.y -= rr * 0.6;
        metal.push(this.rod(top, foot, 0.035, this.detail ? 10 : 6));
        // Saddle where the post meets the bar.
        metal.push(this.rod(top.clone().addScaledVector(dir, -0.12), top.clone().addScaledVector(dir, 0.12), 0.05, 6));
        // Base skid half-buried, with snow packed round it.
        const base = foot.clone();
        base.y = snowAt(t) + 0.02;
        pnt.push(this.slab(base, 0.4, 0.08, 0.7, dir, false, SKID));
        pnt.push(this.drift(base, dir, 0.5, 0.7, 0.08, f.s + f.length * t));
      }
    } else {
      const w = 0.5, deck = 0.04;
      // HDPE deck following the rail line, coping strips along both top edges.
      const mid = at(0.5);
      pnt.push(this.slab(mid.clone().setY(mid.y - deck / 2), w, deck, r.length, dir, true, DECK));
      const side = new THREE.Vector3().crossVectors(dir, this.up).normalize();
      for (const sd of [-1, 1]) {
        const off = side.clone().multiplyScalar(sd * (w / 2 + 0.01));
        metal.push(this.rod(a.clone().add(off).setY(a.y - 0.02), b.clone().add(off).setY(b.y - 0.02), 0.022, 8));
      }
      // Painted skirts down to the snow, one panel per post span, with a cyan stripe.
      for (let i = 0; i < ts.length - 1; i++) {
        const t0 = i === 0 ? 0 : ts[i]!, t1 = i === ts.length - 2 ? 1 : ts[i + 1]!;
        const tm = (t0 + t1) / 2;
        const p = at(tm);
        const h = Math.max(0.1, p.y - deck - snowAt(tm) + 0.1);
        const len = (t1 - t0) * r.length;
        pnt.push(this.slab(new THREE.Vector3(p.x, p.y - deck - h / 2, p.z), w - 0.04, h, len, dir, false, SKIRT));
        pnt.push(this.slab(new THREE.Vector3(p.x, p.y - deck - 0.09, p.z), w - 0.02, 0.05, len, dir, false, STRIPE));
      }
      for (const t of [0, 1]) {
        const e = at(t);
        pnt.push(this.drift(e.setY(snowAt(t)), dir, 0.8, 0.8, 0.14, f.s + f.length * t));
      }
    }
    for (const g of metal) { g.deleteAttribute('uv'); }
    slot.metal.geometry.dispose();
    slot.paint.geometry.dispose();
    slot.metal.geometry = mergeGeometries(metal.map((g) => { g.deleteAttribute('normal'); return g; }))!;
    slot.metal.geometry.computeVertexNormals();
    slot.paint.geometry = joined(pnt);
    slot.group.visible = true;
  }
}
