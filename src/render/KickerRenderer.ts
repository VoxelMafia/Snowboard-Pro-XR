import * as THREE from 'three';
import { wedgeHalf, wedgeRise } from '../terrain/BackcountryKickers';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { Feature, FeaturePlacer } from '../terrain/FeaturePlacer';
import { markKickerSite, type MarkFn } from './KickerSites';

/** Cyan-blue dye: the line builders spray along a lip so it reads in flat light. */
const PAINT = 0x22b4f0, PAINT_GLOW = 0x0b6fa8;
/** Dye stations across the lip, and how far the line reaches back from it onto the ramp (it stops at the edge), m. */
const ACROSS = 8, BACK = 0.19, MID = 0.11;
/** Rows of the band down each side edge, and how far back from the lip it runs, m. */
const SIDE = 12, LINE = 0.16;
/** Floats per kicker in the merged buffers (non-indexed triangles, xyz): the lip line, two strips. */
const PAINT_FLOATS = (2 * (ACROSS - 1) + 2 * (SIDE - 1) + 2) * 6 * 3;
/** Far wedge: 4 ramp quads x 2 across on top, 4 quads down each side, 2 down the cut face. */
const WEDGE_FLOATS = (4 * 2 + 4 * 2 + 2) * 6 * 3;
/** Kickers looked at per update are those whose section is ready; at most this many sections laid out per update. */
const SECTIONS_PER_UPDATE = 2;

interface Entry {
  f: Feature;
  /** The lip stands where the near ring draws its own snow: paint on that surface, no wedge. */
  near: boolean;
  /** World positions (absolute), built once: paint glued to the near ring's triangles, paint on the true lip, far wedge. */
  paintNear: Float64Array | null;
  paintFar: Float64Array | null;
  wedge: Float64Array | null;
  /** Its crew's tracks are cut into the snow (until the snow is wiped). */
  marked: boolean;
}

/**
 * Backcountry kickers seen from afar, and their marked lips.
 *
 * Close by, a kicker is the near terrain ring's own snow. Further off, the coarse far ring (8 m
 * cells) smooths a 2-4 m wedge away, so there a snow wedge of the kicker's own shape stands in for
 * it and the kicker never blinks out of the hill. Every lip carries a band of blue marking paint,
 * laid on the very triangles that draw the lip (near) or on the wedge (far), so it never floats.
 * Two draw calls for all of them; buffers are allocated once.
 */
export class KickerRenderer {
  readonly group = new THREE.Group();
  private readonly paint: THREE.Mesh;
  private readonly snow: THREE.Mesh;
  private readonly paintPos: Float32Array;
  private readonly snowPos: Float32Array;
  private readonly entries = new Map<number, Entry>();
  private readonly shown: Entry[] = [];
  private readonly dist: Float64Array;
  private readonly origin = new THREE.Vector3();
  private readonly w = new Float64Array(2);
  /** Scratch points for a kicker's shapes. */
  private readonly grid = new Float64Array(3 * ACROSS * 3);
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private atS = NaN;
  private atL = NaN;
  private dirty = true;
  private readonly lastCovered = new THREE.Vector4(NaN, NaN, NaN, NaN);

  constructor(
    private readonly features: FeaturePlacer,
    private readonly terrain: ChunkGenerator,
    /** Cell of the near ring's grid (its vertices sit on multiples of it). */
    private readonly nearCell: number,
    /** The slope-space rectangle the near ring currently draws (TerrainRenderer.covered). */
    private readonly covered: THREE.Vector4,
    /** Metres ahead kickers are drawn, and to either side. */
    private readonly range: number,
    private readonly side: number,
    private readonly max = 24,
  ) {
    this.dist = new Float64Array(max);
    this.paintPos = new Float32Array(max * PAINT_FLOATS);
    this.snowPos = new Float32Array(max * WEDGE_FLOATS);
    const make = (pos: Float32Array, mat: THREE.Material): THREE.Mesh => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length), 3).setUsage(THREE.DynamicDrawUsage));
      g.setDrawRange(0, 0);
      const m = new THREE.Mesh(g, mat);
      m.frustumCulled = false;
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    };
    this.paint = make(this.paintPos, new THREE.MeshStandardMaterial({
      color: PAINT, emissive: PAINT_GLOW, emissiveIntensity: 0.55, roughness: 0.8, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }));
    this.snow = make(this.snowPos, new THREE.MeshStandardMaterial({ color: 0xf3f6fb, roughness: 0.92, metalness: 0, side: THREE.DoubleSide }));
  }

  /** Cuts the building tracks round a kicker into the snow (RiderTracks.mark); null = none. */
  mark: MarkFn | null = null;
  private readonly toWorld = (s: number, l: number, out: Float64Array): void => { this.terrain.spline.toWorldXZ(s, l, out); };

  setOrigin(o: THREE.Vector3): void {
    this.origin.copy(o);
    this.dirty = true;
  }

  update(riderS: number, riderL: number): void {
    const cv = this.covered;
    const moved = !(Math.abs(riderS - this.atS) < 4 && Math.abs(riderL - this.atL) < 4);
    if (!moved && !this.dirty && cv.equals(this.lastCovered)) return;
    this.lastCovered.copy(cv);
    const fp = this.features, L = fp.sectionLength;
    // The nearest kickers in range, nearest first.
    const shown = this.shown, dist = this.dist;
    let n = 0, laid = 0;
    const k0 = Math.max(1, Math.floor((riderS - 80) / L)), k1 = Math.floor((riderS + this.range) / L);
    const b0 = fp.bandOf(riderL - this.side), b1 = fp.bandOf(riderL + this.side);
    let pending = false;
    for (let k = k0; k <= k1; k++) for (let b = b0; b <= b1; b++) {
      // (laying out a far section costs a few milliseconds: a couple per update, nearest first)
      if (!fp.sectionReady(k, b)) { if (laid >= SECTIONS_PER_UPDATE) { pending = true; continue; } laid++; }
      const list = fp.kickers(k, b);
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!;
        if (f.s + f.length < riderS - 40) continue;
        const d = Math.abs(f.s + f.inRun - riderS) + Math.abs(f.lateral - riderL);
        if (n === this.max && d >= dist[n - 1]!) continue;
        let e = this.entries.get(f.id);
        if (!e) { e = { f, near: false, paintNear: null, paintFar: null, wedge: null, marked: false }; this.entries.set(f.id, e); }
        let j = n < this.max ? n++ : n - 1;
        for (; j > 0 && dist[j - 1]! > d; j--) { shown[j] = shown[j - 1]!; dist[j] = dist[j - 1]!; }
        shown[j] = e;
        dist[j] = d;
      }
    }
    this.atS = pending ? NaN : riderS; // (come back next frame for the sections still to lay out)
    this.atL = riderL;
    this.dirty = false;
    // Write the visible ones; a kicker's shapes are worked out the first time it is needed.
    let pf = 0, sf = 0;
    for (let i = 0; i < n; i++) {
      const e = shown[i]!, f = e.f;
      const lip = f.s + f.inRun, hw = wedgeHalf(f);
      // A kicker whose ground is not made yet waits for it (the mountain thread is making it):
      // reading it now would build whole chunks in the middle of a frame.
      if (!(e.paintNear && e.paintFar && e.wedge) && !this.groundReady(f, hw)) { this.atS = NaN; continue; }
      e.near = cv.y > cv.x && lip - 2 >= cv.x && lip + 2 <= cv.y && f.lateral - hw - 2 >= cv.z && f.lateral + hw + 2 <= cv.w;
      if (e.near) {
        e.paintNear ??= this.buildPaint(f, true);
        if (!e.marked && this.mark) { e.marked = true; markKickerSite(this.mark, this.toWorld, f, hw); }
        pf = this.copy(e.paintNear, this.paintPos, pf);
      } else {
        e.paintFar ??= this.buildPaint(f, false);
        e.wedge ??= this.buildWedge(f);
        pf = this.copy(e.paintFar, this.paintPos, pf);
        // (only where the near ring draws none of it: a wedge half over the near ring's own snow
        // floated above it as flat grey slabs on the run-in)
        const apart = !(cv.y > cv.x) || f.s + f.runIn! > cv.y || lip + 1 < cv.x || f.lateral - hw - 1 > cv.w || f.lateral + hw + 1 < cv.z;
        if (apart) sf = this.copy(e.wedge, this.snowPos, sf);
      }
    }
    this.finish(this.paint, pf);
    this.finish(this.snow, sf);
    // Forget kickers left far behind (rebuilt if the rider comes back).
    if (this.entries.size > this.max * 4) {
      for (const [id, e] of this.entries) if (e.f.s + e.f.length < riderS - 200 || Math.abs(e.f.lateral - riderL) > this.side * 2) this.entries.delete(id);
    }
  }

  /** True if the ground under f's whole footprint is there to read (asking for what is not). */
  private groundReady(f: Feature, hw: number): boolean {
    const t = this.terrain, end = f.s + f.length;
    let ok = true;
    for (let s = f.s; ; s = Math.min(end, s + 40)) {
      if (!t.ask(s, f.lateral - hw - 2)) ok = false;
      if (!t.ask(s, f.lateral + hw + 2)) ok = false;
      if (s >= end) return ok;
    }
  }

  /** Copies absolute positions in, relative to the origin; returns the next free float. */
  private copy(src: Float64Array, dst: Float32Array, at: number): number {
    const o = this.origin;
    for (let i = 0; i < src.length; i += 3) {
      dst[at + i] = src[i]! - o.x;
      dst[at + i + 1] = src[i + 1]! - o.y;
      dst[at + i + 2] = src[i + 2]! - o.z;
    }
    return at + src.length;
  }

  /** Flat normals for the written triangles, and the draw range. */
  private finish(m: THREE.Mesh, floats: number): void {
    const g = m.geometry, pos = g.getAttribute('position') as THREE.BufferAttribute, nor = g.getAttribute('normal') as THREE.BufferAttribute;
    const p = pos.array as Float32Array, q = nor.array as Float32Array;
    const { a, b, c } = this;
    for (let i = 0; i < floats; i += 9) {
      a.set(p[i]!, p[i + 1]!, p[i + 2]!);
      b.set(p[i + 3]!, p[i + 4]!, p[i + 5]!).sub(a);
      c.set(p[i + 6]!, p[i + 7]!, p[i + 8]!).sub(a);
      b.cross(c).normalize();
      for (let v = 0; v < 3; v++) { q[i + v * 3] = b.x; q[i + v * 3 + 1] = b.y; q[i + v * 3 + 2] = b.z; }
    }
    pos.needsUpdate = true;
    nor.needsUpdate = true;
    g.setDrawRange(0, floats / 3);
  }

  /** The surface the near ring draws at (s, l): its own triangles over the grid it samples. */
  private drawn(s: number, l: number): number {
    const t = this.terrain, c = this.nearCell;
    const i = Math.floor(s / c), j = Math.floor(l / c), ti = s / c - i, tj = l / c - j;
    const s0 = i * c, l0 = j * c;
    const ha = t.heightLocal(s0, l0), hb = t.heightLocal(s0, l0 + c), hd = t.heightLocal(s0 + c, l0);
    // (two triangles a-b-d and b-e-d, split along b-d, as TerrainRenderer indexes them)
    if (ti + tj <= 1) return ha + (hb - ha) * tj + (hd - ha) * ti;
    const he = t.heightLocal(s0 + c, l0 + c);
    return he + (hd - he) * (1 - tj) + (hb - he) * (1 - ti);
  }

  /** Writes world (x, y, z) for slope point (s, l) at height y into out at index i (floats). */
  private put(out: Float64Array, i: number, s: number, l: number, y: number): number {
    this.terrain.spline.toWorldXZ(s, l, this.w);
    out[i] = this.w[0]!; out[i + 1] = y; out[i + 2] = this.w[1]!;
    return i + 3;
  }

  /** Two triangles of a quad p00 p01 p10 p11 (rows along the run, columns across); drawn double-sided. */
  private quad(out: Float64Array, i: number, v: Float64Array, a: number, b: number, c: number, d: number): number {
    i = this.vert(out, i, v, a); i = this.vert(out, i, v, c); i = this.vert(out, i, v, b);
    i = this.vert(out, i, v, b); i = this.vert(out, i, v, c);
    return this.vert(out, i, v, d);
  }

  private vert(out: Float64Array, i: number, v: Float64Array, k: number): number {
    out[i] = v[k * 3]!; out[i + 1] = v[k * 3 + 1]!; out[i + 2] = v[k * 3 + 2]!;
    return i + 3;
  }

  /**
   * The blue paint: a band along the lip, from BACK metres up the ramp to OVER metres over the
   * edge, and a line down each side edge of the wedge back up the ramp, the way a crew marks a
   * take-off so it reads from the top of the line. On the near ring it follows the drawn
   * triangles; afar it sits on the wedge.
   */
  private buildPaint(f: Feature, near: boolean): Float64Array {
    const lip = f.s + f.inRun, hw = wedgeHalf(f) - 0.15, ramp = f.inRun - f.runIn!;
    const y = (s: number, l: number): number => (near ? Math.max(this.drawn(s, l), this.terrain.heightLocal(s, l)) : this.terrain.heightLocal(s, l)) + 0.08;
    const out = new Float64Array(PAINT_FLOATS), v = this.grid;
    const rows = [lip - BACK, lip - MID, lip - 0.03];
    for (let r = 0; r < 3; r++) for (let j = 0; j < ACROSS; j++) {
      const l = f.lateral - hw + (2 * hw * j) / (ACROSS - 1), s = rows[r]!;
      this.put(v, (r * ACROSS + j) * 3, s, l, y(s, l));
    }
    let i = 0;
    for (let r = 0; r < 2; r++) for (let j = 0; j < ACROSS - 1; j++) {
      const p = r * ACROSS + j;
      i = this.quad(out, i, v, p, p + 1, p + ACROSS, p + ACROSS + 1);
    }
    // (and a thin line down each side edge the whole ramp long, so the wedge's outline reads as one frame)
    for (const side of [-1, 1]) {
      for (let r = 0; r < SIDE; r++) {
        const s = lip - 0.03 - ramp * (r / (SIDE - 1));
        for (let j = 0; j < 2; j++) { const l = f.lateral + side * (hw + 0.1 - LINE * j); this.put(v, (r * 2 + j) * 3, s, l, y(s, l)); }
      }
      for (let r = 0; r < SIDE - 1; r++) i = this.quad(out, i, v, r * 2, r * 2 + 1, r * 2 + 2, r * 2 + 3);
    }
    // (and straight down each corner of the cut face to the snow below, closing the frame)
    for (const side of [-1, 1]) {
      const s = lip + 0.04;
      for (let j = 0; j < 2; j++) {
        const l = f.lateral + side * (hw + 0.1 - LINE * j), base = (near ? this.drawn(lip + 1.2, l) : this.terrain.heightLocal(lip + 1.2, l)) - 0.1;
        this.put(v, j * 3, s, l, y(lip - 0.03, l));
        this.put(v, (2 + j) * 3, s, l, base);
      }
      i = this.quad(out, i, v, 0, 1, 2, 3);
    }
    return out;
  }

  /**
   * The kicker as the far ring cannot draw it: its ramp to the lip on the true snow surface, the
   * side walls and the cut face going down into the coarse snow below.
   */
  private buildWedge(f: Feature): Float64Array {
    const t = this.terrain, hw = wedgeHalf(f), lip = f.s + f.inRun, ramp = f.inRun - f.runIn!;
    // Points: top 5 stations x 3 across (0..14), side bases 5 x 2 (15..24), face base 3 (25..27).
    const v = new Float64Array(28 * 3);
    for (let r = 0; r < 5; r++) {
      const u = f.runIn! + (ramp * r) / 4, s = f.s + u, sink = wedgeRise(f, u) + 1.2;
      for (let j = 0; j < 3; j++) {
        const l = f.lateral - hw + hw * j;
        const y = t.heightLocal(s, l);
        this.put(v, (r * 3 + j) * 3, s, l, y);
        if (j !== 1) this.put(v, (15 + r * 2 + (j === 0 ? 0 : 1)) * 3, s, l, y - sink);
      }
    }
    for (let j = 0; j < 3; j++) {
      const l = f.lateral - hw + hw * j;
      this.put(v, (25 + j) * 3, lip + 1, l, t.heightLocal(lip + 1, l) - 1);
    }
    const out = new Float64Array(WEDGE_FLOATS);
    let i = 0;
    for (let r = 0; r < 4; r++) for (let j = 0; j < 2; j++) {
      const p = r * 3 + j;
      i = this.quad(out, i, v, p, p + 1, p + 3, p + 4);
    }
    for (let r = 0; r < 4; r++) {
      // left wall (faces -l): base, top, next base, next top; right wall the other way round
      i = this.quad(out, i, v, 15 + r * 2, r * 3, 15 + (r + 1) * 2, (r + 1) * 3);
      i = this.quad(out, i, v, r * 3 + 2, 16 + r * 2, (r + 1) * 3 + 2, 16 + (r + 1) * 2);
    }
    for (let j = 0; j < 2; j++) i = this.quad(out, i, v, 12 + j, 13 + j, 25 + j, 26 + j);
    return out;
  }
}
