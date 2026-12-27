import * as THREE from 'three';
import { wallFall, wedgeHalf, wedgeRise } from '../terrain/BackcountryKickers';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { Feature, FeaturePlacer } from '../terrain/FeaturePlacer';
import { markKickerSite, type MarkFn } from './KickerSites';
import { DYE_WIDTH, KICKER_DYE } from './SnowMaterial';

/** Dye stations across the far lip, and down each side edge. */
const ACROSS = 8, SIDE = 12;
/** Floats per kicker in the merged buffers (non-indexed triangles, xyz): the lip line, a strip down each side. */
const PAINT_FLOATS = (ACROSS - 1 + 2 * (SIDE - 1)) * 6 * 3;
/** Far wedge: 4 ramp quads x 2 across on top, 4 quads down each side, 2 down the cut face. */
const WEDGE_FLOATS = (4 * 2 + 4 * 2 + 2) * 6 * 3;
/** Kickers looked at per update are those whose section is ready; at most this many sections laid out per update. */
const SECTIONS_PER_UPDATE = 2;
interface Entry {
  f: Feature;
  /** World positions (absolute), built once: the dye on the far wedge, and that wedge. */
  paint: Float64Array | null;
  wedge: Float64Array | null;
  /** Its crew's tracks are cut into the snow (until the snow is wiped). */
  marked: boolean;
}

/**
 * Backcountry kickers seen from afar, and their marked lips.
 *
 * Close by, a kicker is the near terrain ring's own snow, the blue along its edges a dye in that snow (KickerPatch,
 * terrain/Dye). Further off, the coarse far ring (8 m cells) smooths a 2-4 m wedge away, so there a snow wedge of the
 * kicker's own shape stands in for it, with the same blue line, and the kicker never blinks out of the hill.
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
  private readonly grid = new Float64Array(3 * Math.max(2 * ACROSS, 2 * SIDE));
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private atS = NaN;
  private atL = NaN;
  private dirty = true;
  private readonly lastCovered = new THREE.Vector4(NaN, NaN, NaN, NaN);
  private lastBuilds = -1;

  constructor(
    private readonly features: FeaturePlacer,
    private readonly terrain: ChunkGenerator,
    /** The slope-space rectangle the near ring currently draws (TerrainRenderer.covered). */
    private readonly covered: THREE.Vector4,
    /** Metres ahead kickers are drawn, and to either side. */
    private readonly range: number,
    private readonly side: number,
    private readonly max = 24,
    /** Which tiles the near ring draws (each kicker in one is the snow itself there, KickerPatch). */
    private readonly near: { drawnAt(s: number, l: number): boolean; rebuilds: number } | null = null,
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
      color: KICKER_DYE, roughness: 0.92, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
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

  /** True while another thread lays the sections out: then none is laid out here, a missing one is waited for. */
  waits: (() => boolean) | null = null;

  update(riderS: number, riderL: number): void {
    const cv = this.covered;
    const moved = !(Math.abs(riderS - this.atS) < 4 && Math.abs(riderL - this.atL) < 4);
    const builds = this.near ? this.near.rebuilds : 0;
    if (!moved && !this.dirty && cv.equals(this.lastCovered) && builds === this.lastBuilds) return;
    this.lastCovered.copy(cv);
    this.lastBuilds = builds;
    const fp = this.features, L = fp.sectionLength;
    // The nearest kickers in range, nearest first.
    const shown = this.shown, dist = this.dist;
    let n = 0, laid = 0;
    const k0 = Math.max(1, Math.floor((riderS - 80) / L)), k1 = Math.floor((riderS + this.range) / L);
    const b0 = fp.bandOf(riderL - this.side), b1 = fp.bandOf(riderL + this.side);
    let pending = false;
    const most = this.waits?.() ? 0 : SECTIONS_PER_UPDATE;
    for (let k = k0; k <= k1; k++) for (let b = b0; b <= b1; b++) {
      // (laying out a far section costs a few milliseconds: a couple per update, nearest first)
      if (!fp.sectionReady(k, b)) { if (laid >= most) { pending = true; continue; } laid++; }
      const list = fp.kickers(k, b);
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!;
        if (f.s + f.length < riderS - 40) continue;
        const d = Math.abs(f.s + f.inRun - riderS) + Math.abs(f.lateral - riderL);
        if (n === this.max && d >= dist[n - 1]!) continue;
        let e = this.entries.get(f.id);
        if (!e) { e = { f, paint: null, wedge: null, marked: false }; this.entries.set(f.id, e); }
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
      if (!(e.paint && e.wedge) && !this.groundReady(f, hw)) { this.atS = NaN; continue; }
      // Near: every tile under it is drawn by the near ring (its fine patch is the kicker); apart: none is.
      const a = f.s + f.runIn!, z = lip + 1, lo = f.lateral - hw - 1, hi = f.lateral + hw + 1;
      let inNear = 0;
      if (this.near) {
        if (this.near.drawnAt(a, lo)) inNear++;
        if (this.near.drawnAt(a, hi)) inNear++;
        if (this.near.drawnAt(z, lo)) inNear++;
        if (this.near.drawnAt(z, hi)) inNear++;
      } else if (cv.y > cv.x) {
        inNear = a >= cv.x && z <= cv.y && lo >= cv.z && hi <= cv.w ? 4 : z < cv.x || a > cv.y || hi < cv.z || lo > cv.w ? 0 : 2;
      }
      if (inNear === 4) {
        if (!e.marked && this.mark) { e.marked = true; markKickerSite(this.mark, this.toWorld, f, hw); }
      } else if (inNear === 0) {
        // (only where the near ring draws none of it: half in it, the snow under the far frame is not the far wedge)
        e.paint ??= this.buildPaint(f);
        e.wedge ??= this.buildWedge(f);
        pf = this.copy(e.paint, this.paintPos, pf);
        sf = this.copy(e.wedge, this.snowPos, sf);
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
    // (one ask per chunk row: a longer step skipped rows, and the wedge then built them mid-frame)
    for (let s = f.s; ; s = Math.min(end, s + t.chunkLength)) {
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
    m.visible = floats > 0; // (an empty one still costs a draw call)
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
   * The blue line on the far wedge, as the snow close by carries it: along the lip, down each side edge back up the ramp.
   * (A little wider than close by: seen from here a hand's breadth is less than a pixel.)
   */
  private buildPaint(f: Feature): Float64Array {
    const lip = f.s + f.inRun, hw = wedgeHalf(f) - 0.15, wide = 1.3 * DYE_WIDTH, fall = wallFall(f);
    // (the side lines start where the ramp stands off the run-in, not on the flat in front of it)
    let foot = f.runIn!;
    while (foot < f.inRun - 1 && wedgeRise(f, foot) < 0.12) foot += 0.25;
    const ramp = f.inRun - foot;
    const y = (s: number, l: number): number => this.terrain.heightLocal(s, f.lateral + Math.max(-hw + fall, Math.min(hw - fall, l - f.lateral))) + 0.08;
    const out = new Float64Array(PAINT_FLOATS), v = this.grid;
    for (let r = 0; r < 2; r++) for (let j = 0; j < ACROSS; j++) {
      const l = f.lateral - hw + (2 * hw * j) / (ACROSS - 1), s = lip - 0.03 - wide * r;
      this.put(v, (r * ACROSS + j) * 3, s, l, y(s, l));
    }
    let i = 0;
    for (let j = 0; j < ACROSS - 1; j++) i = this.quad(out, i, v, j, j + 1, j + ACROSS, j + ACROSS + 1);
    for (const side of [-1, 1]) {
      for (let r = 0; r < SIDE; r++) {
        const s = lip - 0.03 - ramp * (r / (SIDE - 1));
        for (let j = 0; j < 2; j++) { const l = f.lateral + side * (hw + 0.1 - wide * j); this.put(v, (r * 2 + j) * 3, s, l, y(s, l)); }
      }
      for (let r = 0; r < SIDE - 1; r++) i = this.quad(out, i, v, r * 2, r * 2 + 1, r * 2 + 2, r * 2 + 3);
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
        const y = t.heightLocal(s, f.lateral + (j - 1) * (hw - wallFall(f) - 0.01));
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
