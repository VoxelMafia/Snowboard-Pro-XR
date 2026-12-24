import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { ChunkGenerator, type TerrainChunk } from '../src/terrain/ChunkGenerator';
import { SPAWN_L, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { FACE_0_L, FACE_STRIP, FACES } from '../src/terrain/MountainShape';
import type { MountainSpline } from '../src/terrain/MountainSpline';
import { makeWorld } from '../src/terrain/MountainWorld';
import { TILE, TileBaker, tileLayout, type TileGrid } from '../src/terrain/TileBaker';

const SEED = 1337;
function build(mountain: boolean, cell = 1) {
  const world = makeWorld(SEED, mountain), { spline, features, shape } = world;
  const decorate = (c: TerrainChunk, g: ChunkGenerator): void => { features.decorate(c, g); world.finish(c, g); };
  const terrain = new ChunkGenerator(spline, { seed: SEED, cell, decorate, depthAt: (s, l) => features.snowDepth(s, l), seam: shape });
  features.attach(terrain);
  return { ...world, shape: shape!, spline: spline as MountainSpline, terrain };
}
const a = new Float64Array(2), b = new Float64Array(2);
/** A point on the ridge right of face i, `down` metres below the top along its fall line, `off` metres past the line. */
function atSeam(m: ReturnType<typeof build>, i: number, s: number, off: number): Float64Array {
  const f = m.shape.faces[i]!, l = m.shape.hold(s, f.centre + 19000) - 0.05;
  m.spline.toWorldXZ(s, l, a);
  // (square to the ridge line, away from face i)
  const h = f.heading + Math.atan2(f.halfSin[1], f.halfCos[1]);
  b[0] = a[0]! + Math.cos(h) * off; b[1] = a[1]! + Math.sin(h) * off;
  return b;
}

describe('the mountain with every face (?mountain=1)', () => {
  const m = build(true);

  it('has its addresses and world points matching both ways on every face', () => {
    for (let i = 0; i < FACES; i++) for (const s of [300, 900, 2500, 7000]) for (const t of [-0.8, 0, 0.6]) {
      const w = m.shape.halfWidth(i, s, t < 0 ? -1 : 1), l = m.shape.faces[i]!.centre + t * w;
      m.spline.toWorldXZ(s, l, a);
      m.spline.project(a[0]!, a[1]!, s + 40, b);
      expect(b[0]).toBeCloseTo(s, 2);
      expect(b[1]).toBeCloseTo(l, 4);
    }
  });

  it('knows where its snow is still that of the plain slope (runs from there are kept)', () => {
    const plain = build(false), wide: number[] = [];
    let n = 0, other = 0;
    for (const s of [260, 420, 640, 1010, 1620]) {
      let w = 0;
      for (let l = -1000; l <= 600; l += 20) {
        if (!m.shape.asBefore(s, l)) continue;
        w += 20; n++;
        if (Math.abs(plain.terrain.heightLocal(s, l) - m.terrain.heightLocal(s, l)) > 0.01) other++;
      }
      wide.push(w);
    }
    expect(other).toBeLessThanOrEqual(1);
    expect(n).toBeGreaterThan(100);
    expect(wide[0]).toBeGreaterThan(250);
    expect(wide[4]!).toBeGreaterThan(1000);
    expect([m.shape.asBefore(700, -1600), m.shape.asBefore(3000, FACE_0_L + FACE_STRIP), m.shape.asBefore(700, FACE_0_L + 420)]).toEqual([false, false, false]);
  }, 60000);

  it('has every peak of the helicopter on today\'s face, clear of the ridges; the plain slope keeps its own', () => {
    for (const p of m.features.peaks) {
      expect(m.shape.faceOf(p.l)).toBe(0);
      expect(m.shape.hold(p.s, p.l)).toBe(p.l);
      if (p.id !== 'pillows') expect(m.shape.onRidge(p.s, p.l)).toBe(false); // (that one starts at a ridge's foot)
    }
    expect(build(false).features.peaks.find((p) => p.id === 'tooth')).toMatchObject({ s: 712, l: -1600 });
    expect(m.features.peaks.filter((p) => p.id !== 'tooth')).toEqual(build(false).features.peaks.filter((p) => p.id !== 'tooth'));
  });

  it('fills empty sections of the other faces with a tunnel, clear of every hit and the ridges; today\'s face gets none', () => {
    const fp = m.features, T = fp.tunnels, per = [0, 0, 0, 0];
    let more = 0;
    for (let f = 0; f < 4; f++) for (let k = 1; k < 9; k++) for (let q = -5; q <= 5; q++) {
      const b = fp.bandOf(-200 + f * 40000) + q, zoned = T.zoned(k, b), all = T.tunnels(k, b);
      per[f]! += all.length;
      expect(all.slice(0, zoned.length)).toEqual(zoned);
      if ((zoned.length > 0 && f !== 1) || f === 0) { expect(all.length).toBe(zoned.length); continue; } // (the glacier has room for a second one)
      for (const t of all.slice(zoned.length)) {
        more++;
        expect(t.more).toBe(true);
        expect(m.shape.onRidge(t.sa, t.l) || m.shape.onRidge(t.sb, t.l)).toBe(false);
        for (const h of [...fp.section(k - 1, b), ...fp.section(k, b)]) if (h.kind !== 'glade' && [t.sa, t.sb].some((mouth) => h.s < mouth + 4 && h.s + h.length > mouth - 4)) expect(Math.abs(h.lateral - t.l) - h.width / 2, `${h.kind} at ${h.s | 0} by ${t.sa | 0}`).toBeGreaterThan(6.5);
      }
    }
    expect(more).toBeGreaterThan(8);
    // (the hits lie the same whoever is asked first: the filled-in tunnels go round them, never they round a tunnel)
    const again = build(true).features, at = (p: typeof fp): string[] => [1, 2, 3].flatMap((f) => [1, 2, 3, 4].flatMap((k) => p.section(k, p.bandOf(-200 + f * 40000)).map((h) => `${h.kind} ${h.s.toFixed(1)} ${h.lateral.toFixed(1)}`)));
    for (const f of [1, 2, 3]) for (let k = 5; k > 0; k--) again.tunnels.tunnels(k, again.bandOf(-200 + f * 40000));
    expect(at(again)).toEqual(at(fp));
    for (const f of [1, 2, 3]) expect(per[f]!).toBeGreaterThan(per[0]! * 0.4);
  }, 60000);

  it('turns a face without stretching it', () => {
    for (let i = 0; i < FACES; i++) {
      const c = m.shape.faces[i]!.centre, p = [[2000, 30], [2040, -25]].map(([s, l]) => m.spline.toWorldXZ(s!, c + l!, new Float64Array(2)));
      const q = [[2000, 30], [2040, -25]].map(([s, l]) => m.spline.toWorldXZ(s!, FACE_0_L + l!, new Float64Array(2)));
      expect(Math.hypot(p[0]![0]! - p[1]![0]!, p[0]![1]! - p[1]![1]!)).toBeCloseTo(Math.hypot(q[0]![0]! - q[1]![0]!, q[0]![1]! - q[1]![1]!), 6);
    }
  });

  it('is one unbroken surface across every ridge: no step, no kink in the snow', () => {
    const g = { height: 0, normal: new THREE.Vector3(), surface: 'groomer' as const, depth: 0 };
    let worst = 0, turn = 0;
    for (let i = 0; i < FACES; i++) for (const s of [120, 260, 800, 1700, 3100]) {
      const n0 = new THREE.Vector3();
      let last = NaN;
      for (let off = -6; off <= 6; off += 0.25) {
        const p = atSeam(m, i, s, off);
        m.terrain.sample(p[0]!, p[1]!, g as never);
        if (off > -6) { worst = Math.max(worst, Math.abs(g.height - last)); turn = Math.max(turn, n0.angleTo(g.normal)); }
        last = g.height; n0.copy(g.normal);
      }
      // the very line, from both sides
      const p = atSeam(m, i, s, -0.01); m.terrain.sample(p[0]!, p[1]!, g as never); const h = g.height;
      const q = atSeam(m, i, s, 0.01); m.terrain.sample(q[0]!, q[1]!, g as never);
      expect(Math.abs(g.height - h)).toBeLessThan(0.03);
    }
    console.log('across the ridges: largest height change over 25 cm', worst.toFixed(3), 'm, normal', (turn * 57.3).toFixed(1), 'deg');
    expect(worst).toBeLessThan(0.55); // (60 degrees: the flank of the pointed top)
    expect(turn).toBeLessThan(0.2);
  }, 120000);

  it('falls away from the summit in every direction', () => {
    // (from the pointed top behind the start: MountainShape's PEAK_X, PEAK_Z)
    const g = { height: 0, normal: new THREE.Vector3(), surface: 'groomer' as const, heightOnly: true };
    const x = m.shape.x0 + 25, z = m.shape.z0 + 265, top = m.terrain.sample(x, z, g as never).height;
    expect(top - m.terrain.heightLocal(SPAWN_S, SPAWN_L)).toBeGreaterThan(60);
    const drops: string[] = [];
    for (let k = 0; k < 24; k++) {
      const h = (k / 24) * Math.PI * 2, at = (r: number): number => { m.terrain.sample(x + Math.sin(h) * r, z - Math.cos(h) * r, g as never); return top - g.height; };
      drops.push([150, 400, 1200, 3000].map((r) => at(r).toFixed(0)).join('/'));
      expect(at(400)).toBeGreaterThan(60);
      expect(at(3000)).toBeGreaterThan(at(1200) + 200);
    }
    console.log('drop at 150/400/1200/3000 m, every 15 deg:', drops.join('  '));
  }, 120000);

  it('runs down from the summit on every side: whoever rides straight down its middle is never stopped by a climb', () => {
    for (const seed of [1337, 7]) {
      const { spline, features } = campaignWorld(seed, true);
      for (let face = 0; face < FACES; face++) for (let x = -160; x <= 160; x += 40) {
        const l = FACE_0_L + face * FACE_STRIP + x;
        let low = Infinity, climb = 0, at = 0;
        for (let s = 440; s <= 1700; s += 4) {
          const y = spline.y(s) + features.groundOffset(s, l);
          low = Math.min(low, y);
          if (y - low > climb) { climb = y - low; at = s; }
        }
        // (55 m on the canyon's side, where its gullies came up again out of 137 m)
        expect(climb, `seed ${seed}, side ${face}, ${x} m off its middle, up to s ${at}`).toBeLessThan(12);
      }
    }
  });

  it('keeps the middle of today\'s face as it is: ground, snow and hits', () => {
    const plain = build(false);
    let far = 0;
    for (let s = 800; s < 4200; s += 37) for (let l = FACE_0_L - 300; l <= FACE_0_L + 300; l += 31) {
      far = Math.max(far, Math.abs(m.terrain.heightLocal(s, l) - plain.terrain.heightLocal(s, l)));
    }
    expect(far).toBe(0);
    // The first kilometre too, 300 m to either side of the start's line: all of it that is not on a ridge's edge.
    // (one crevasse at s 282 lies right on the ridge line and cannot stay: the snow beside it, above s 350, is the exception)
    let first = 0, points = 0, edge = 0, beside = 0;
    for (let s = 262; s < 1040; s += 13) for (let l = FACE_0_L - 300; l <= FACE_0_L + 300; l += 12) {
      if (m.shape.onRidge(s, l)) { edge++; continue; }
      points++;
      const d = Math.abs(m.terrain.heightLocal(s, l) - plain.terrain.heightLocal(s, l));
      if (s < 350 && d > 0) beside++; else first = Math.max(first, d);
    }
    console.log('first kilometre: largest change', first, 'm over', points, 'points,', edge, 'more on a ridge');
    expect(first).toBe(0);
    expect(beside).toBeLessThan(25);
    expect(edge / points).toBeLessThan(0.15);
    for (let k = 5; k < 16; k++) for (const band of [-2, -1, 0]) expect(m.features.section(k, band)).toEqual(plain.features.section(k, band));
  }, 240000);

  it('builds nothing on a ridge and plenty on every face', () => {
    for (let i = 0; i < FACES; i++) {
      let n = 0;
      const mid = Math.round(m.shape.faces[i]!.centre / 200);
      for (let k = 2; k < 14; k += 3) for (let q = -8; q <= 8; q++) for (const f of m.features.section(k, mid + q)) {
        if (f.kind === 'glade') continue;
        n++;
        for (const s of [f.s, f.s + f.length]) for (const l of [f.lateral - f.width / 2, f.lateral + f.width / 2]) expect(m.shape.onRidge(s, l)).toBe(false);
      }
      expect(n).toBeGreaterThan(60);
      for (let k = 2; k < 14; k++) for (let q = -20; q <= 20; q++) for (const t of m.features.tunnels.tunnels(k, mid + q)) {
        expect(Math.floor(t.sa / 260) - k).toBeLessThanOrEqual(1);
        expect(m.features.bandOf(t.l) - mid - q === 0).toBe(true);
        expect(m.shape.onRidge(t.sa, t.l)).toBe(false);
      }
    }
  }, 240000);

  it('draws both faces\' edges on the same line', () => {
    const grid: TileGrid = { seed: SEED, cell: 32, ns: 33, nl: 33, tileLength: 1024, tileWidth: 1024, yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0 };
    const gen = new ChunkGenerator(m.spline, { seed: SEED, cell: 32, chunkLength: 1024, width: 1024, seam: m.shape, decorate: (c, g) => { m.features.decorate(c, g); m.finish(c, g); } });
    const edge = (l: number, row: number): number[][] => {
      const d = new Float32Array(tileLayout(grid).size), li = Math.floor(l / 1024);
      for (const _ of new TileBaker(gen, null, grid).bake(d, row, li)) void _;
      const at = tileLayout(grid), out: number[][] = [];
      for (let i = 0; i < 33; i++) {
        const s = row * 1024 + i * 32;
        for (let j = 0; j < 33; j++) {
          const k = i * 33 + j, vl = d[at.uv + k * 2]! * 4;
          expect(Number.isFinite(d[at.normal + k * 3]!) && Math.hypot(d[at.normal + k * 3]!, d[at.normal + k * 3 + 1]!, d[at.normal + k * 3 + 2]!) > 0.99).toBe(true);
          if (Math.abs(m.shape.inside(s, vl)) < 0.06) { out[i] = [d[TILE.x]! + d[at.position + k * 3]!, d[TILE.y]! + d[at.position + k * 3 + 1]!, d[TILE.z]! + d[at.position + k * 3 + 2]!]; break; }
        }
      }
      return out;
    };
    const s = 1500, right = m.shape.hold(s, FACE_0_L + 19000), left = m.shape.hold(s, FACE_0_L + FACE_STRIP - 19000);
    const p = edge(right, 1), q = edge(left, 1);
    let shared = 0;
    for (let i = 0; i < 33; i++) if (p[i] && q[i]) { shared++; for (let c = 0; c < 3; c++) expect(Math.abs(p[i]![c]! - q[i]![c]!)).toBeLessThan(0.15); }
    expect(shared).toBeGreaterThan(5);
  }, 120000);

  it('shows no granite on today\'s slope beside a ridge, where the ground is as it always was, and shows it on the ridges', () => {
    const { shape } = m;
    let snow = 0, stone = 0;
    // (as steep as a dune's lee side, down the first two kilometres: black stripes there)
    for (let s = 300; s <= 2000; s += 25) for (let l = FACE_0_L - 1200; l <= FACE_0_L + 1200; l += 25) {
      if (shape.inside(s, l) < 0) continue;
      if (shape.asBefore(s, l)) { snow++; expect(shape.rock(s, l, 0.6), `s ${s}, l ${l}`).toBe(0); }
    }
    for (let s = 1200; s <= 4000; s += 100) for (const side of [-19000, 19000]) { stone++; const l = shape.hold(s, FACE_0_L + side) - Math.sign(side) * 15; expect(shape.rock(s, l, 0.55), `s ${s}, l ${l}`).toBeGreaterThan(0.5); }
    expect(snow).toBeGreaterThan(300);
    expect(stone).toBeGreaterThan(5);
  });
});
