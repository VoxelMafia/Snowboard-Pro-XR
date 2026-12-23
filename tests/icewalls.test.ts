import { describe, expect, it } from 'vitest';
import { FAR, IceBuffers, IceMesher, NEAR, NEAR_LITE, ROOM, IceWallView, type Detail } from '../src/render/IceWallView';
import { buildIceWall, MAX_CORNERS, pushFromIce, RIM, type IceWall, type IceWallPlan } from '../src/terrain/IceWalls';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

const plan = (id: number, n: number, bend = 0): IceWallPlan => ({
  id, path: Array.from({ length: n }, (_, i) => ({ s: 100 + i * 13, l: 20 + bend * Math.sin(i / 2.2), h: 12 + 5 * Math.sin(i * 1.3), w: 10 + 3 * Math.sin(i * 0.9 + 1) })),
});
const PLANS = [plan(1, 10), plan(2, 10, 8), plan(3, 5, 4), plan(4, 18, 12), { id: 5, path: [{ s: 40, l: -30, h: 9, w: 7 }, { s: 52, l: -14, h: 12, w: 8 }, { s: 60, l: 4, h: 10, w: 8 }, { s: 62, l: 20, h: 8, w: 6 }] }];
const spline = new SlopeSpline({ seed: 1337 });
const ground = (s: number, l: number): number => spline.y(s) + Math.sin(s / 17) * 1.2 + Math.cos(l / 13) * 0.8;
const terrain = { ask: () => true, heightLocal: ground };
const each = (f: (w: IceWall, seed: number) => void): void => { for (const seed of [1, 1337]) for (const p of PLANS) for (const w of buildIceWall(seed, p)) f(w, seed); };
const mesh = (w: IceWall, d: Detail): { buf: IceBuffers; m: IceMesher } => {
  const buf = new IceBuffers(ROOM[d]), m = new IceMesher(terrain, spline);
  m.begin(w, buf, d);
  while (!m.step());
  return { buf, m };
};

describe('ice walls: the blocks', () => {
  it('are the same every time, and others with another seed', () => {
    const a = JSON.stringify(buildIceWall(7, PLANS[1]!)), b = JSON.stringify(buildIceWall(7, PLANS[1]!));
    expect(a).toBe(b);
    expect(JSON.stringify(buildIceWall(8, PLANS[1]!))).not.toBe(a);
  });

  it('are convex, in order, inside their bounds and their radius, and all numbers', () => {
    each((w) => {
      expect(w.blocks.length).toBeGreaterThan(3);
      expect(Math.hypot(w.s1 - w.s0, w.l1 - w.l0)).toBeLessThan(76);
      for (const b of w.blocks) {
        for (const v of [b.s, b.l, b.h, b.tiltS, b.tiltL, b.leanS, b.leanL, b.snow, b.r, ...b.plan]) expect(Number.isFinite(v)).toBe(true);
        const n = b.plan.length / 2;
        expect(n).toBeGreaterThanOrEqual(3);
        expect(n).toBeLessThanOrEqual(MAX_CORNERS);
        expect(b.h).toBeGreaterThan(0.5);
        expect(b.h).toBeLessThan(28);
        for (let i = 0; i < n; i++) {
          const p = (k: number, q: number): number => b.plan[((i + k) % n) * 2 + q]!;
          expect((p(1, 0) - p(0, 0)) * (p(2, 1) - p(1, 1)) - (p(1, 1) - p(0, 1)) * (p(2, 0) - p(1, 0))).toBeGreaterThan(-1e-3);
          expect(Math.hypot(p(0, 0), p(0, 1))).toBeLessThanOrEqual(b.r + 1e-5);
          expect(b.s + p(0, 0)).toBeGreaterThanOrEqual(w.s0 - 1e-3); expect(b.s + p(0, 0)).toBeLessThanOrEqual(w.s1 + 1e-3);
          expect(b.l + p(0, 1)).toBeGreaterThanOrEqual(w.l0 - 1e-3); expect(b.l + p(0, 1)).toBeLessThanOrEqual(w.l1 + 1e-3);
        }
      }
    });
  });

  it('run out into low ones at both ends', () => {
    for (const p of PLANS) {
      const all = buildIceWall(3, p).flatMap((w) => w.blocks), a = p.path[0]!, z = p.path[p.path.length - 1]!, top = Math.max(...all.map((b) => b.h));
      for (const e of [a, z]) expect(Math.max(...all.filter((b) => Math.hypot(b.s - e.s, b.l - e.l) < 4).map((b) => b.h))).toBeLessThan(top * 0.6);
    }
  });
});

describe('ice walls: the triangles', () => {
  it('face outward, close up into blocks, and stay within their room', () => {
    each((w, seed) => {
      if (seed !== 1) return;
      for (const d of [FAR, NEAR_LITE, NEAR] as const) {
        const { buf, m } = mesh(w, d), a = m.anchor, len = Math.max(1, Math.hypot(w.s1 - w.s0, w.l1 - w.l0) / 60);
        expect(m.dropped).toBe(0);
        expect(buf.n).toBeGreaterThan(100);
        // For 60 m: a headset may draw 15,000 in all with at most three fine pieces near, a desktop 60,000.
        expect(buf.n / 3 / len).toBeLessThan([2000, 4700, 9500][d]!);
        const edges = new Map<string, number>(), at = (v: number): string => `${buf.pos[v * 3]!.toFixed(3)},${buf.pos[v * 3 + 1]!.toFixed(3)},${buf.pos[v * 3 + 2]!.toFixed(3)}`;
        let wrong = 0, broken = 0;
        for (let v = 0; v < buf.n; v += 3) {
          const p = (k: number, q: number): number => buf.pos[(v + k) * 3 + q]!, ux = p(1, 0) - p(0, 0), uy = p(1, 1) - p(0, 1), uz = p(1, 2) - p(0, 2), vx = p(2, 0) - p(0, 0), vy = p(2, 1) - p(0, 1), vz = p(2, 2) - p(0, 2);
          const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
          if (!n.every(Number.isFinite)) broken++;
          // The light's normal and the triangle's own look the same way.
          for (let k = 0; k < 3; k++) if (n[0]! * buf.nor[(v + k) * 4]! + n[1]! * buf.nor[(v + k) * 4 + 1]! + n[2]! * buf.nor[(v + k) * 4 + 2]! < -1e-3) wrong++;
          if (buf.iceB[v * 4 + 1]! > 0) continue; // (snow lies on the blocks and is open underneath)
          for (let k = 0; k < 3; k++) {
            const i = at(v + k), j = at(v + (k + 1) % 3);
            edges.set(`${i}|${j}`, buf.ice[(v + k) * 4 + 1]!);
          }
        }
        expect(broken).toBe(0);
        expect(wrong / buf.n).toBeLessThan(0.045);
        // Every edge of the ice is there once each way; only the foot is open, and that is under the snow.
        for (const [e, up] of edges) {
          const [i, j] = e.split('|') as [string, string];
          if (edges.has(`${j}|${i}`)) continue;
          const [x, y, z] = i.split(',').map(Number) as [number, number, number], loc = spline.project(x + a[0]!, z + a[2]!, w.s0, new Float64Array(2));
          if (d === FAR && up === 0) continue; // (from afar a snowy top is counted as snow)
          expect(y + a[1]!).toBeLessThan(ground(loc[0]!, loc[1]!) - 0.5);
        }
      }
    });
  });

  it('look away from their block on every side', () => {
    const w = buildIceWall(1, PLANS[2]!)[0]!, one: IceWall = { ...w, blocks: [w.blocks.reduce((a, b) => (b.h * b.r > a.h * a.r ? b : a))], rim: new Float32Array(0) }, { buf, m } = mesh(one, NEAR), b = one.blocks[0]!;
    const c = spline.toWorldXZ(b.s + b.leanS / 2, b.l + b.leanL / 2, new Float64Array(2)), x0 = c[0]! - m.anchor[0]!, z0 = c[1]! - m.anchor[2]!, y0 = ground(b.s, b.l) - m.anchor[1]! + b.h / 2;
    let vol = 0;
    for (let v = 0; v < buf.n; v += 3) {
      if (buf.iceB[v * 4 + 1]! > 0) continue;
      const q = (k: number): number[] => [buf.pos[(v + k) * 3]! - x0, buf.pos[(v + k) * 3 + 1]! - y0, buf.pos[(v + k) * 3 + 2]! - z0], [p, r, s] = [q(0), q(1), q(2)] as [number[], number[], number[]];
      vol += (p[0]! * (r[1]! * s[2]! - r[2]! * s[1]!) + p[1]! * (r[2]! * s[0]! - r[0]! * s[2]!) + p[2]! * (r[0]! * s[1]! - r[1]! * s[0]!)) / 6;
    }
    // (a face has pieces broken out of it, a metre or two deep all round)
    let area = 0;
    for (let i = 0, n = b.plan.length; i < n; i += 2) area += (b.plan[i]! * b.plan[(i + 3) % n]! - b.plan[(i + 2) % n]! * b.plan[i + 1]!) / 2;
    expect(vol).toBeGreaterThan(b.h * area * 0.35); expect(vol).toBeLessThan(b.h * area * 1.3);
  });
});

describe('ice walls: holding a body out', () => {
  const walls = buildIceWall(1337, PLANS[0]!), out = new Float64Array(2), at = (s: number, l: number, up = 0.5): number => pushFromIce(walls, s, l, ground(s, l) + up, 0.5, ground, out);

  it('says nothing in the open or over the top, and pushes to the near side in the ice', () => {
    expect(at(160, 45)).toBe(0);
    expect(at(160, -5)).toBe(0);
    expect(at(160, 20, 40)).toBe(0);
    for (let s = 125; s < 195; s += 1.7) {
      let l = 45;
      while (at(s, l) === 0 && l > 0) l -= 0.05;
      expect(l).toBeGreaterThan(20); expect(l).toBeLessThan(31);
      at(s, l - 0.8);
      expect(out[1]!).toBeGreaterThan(0.6);
      l = -5;
      while (at(s, l) === 0 && l < 40) l += 0.05;
      at(s, l + 0.8);
      expect(out[1]!).toBeLessThan(-0.6);
      expect(Math.hypot(out[0]!, out[1]!)).toBeCloseTo(1, 5);
    }
  });

  it('takes a body out where it says', () => {
    for (let s = 120; s < 200; s += 2.3) for (const l of [12, 15, 26, 29]) {
      const d = at(s, l);
      if (d > 0 && d < 5) expect(at(s + out[0]! * (d + 0.15), l + out[1]! * (d + 0.15))).toBeLessThan(0.45);
    }
  });

  it('is even along the wall: no jolt at a crack or where two pieces meet', () => {
    for (const side of [1, -1]) {
      let l0 = 0, nx = 0, nz = 0;
      for (let s = 122; s < 196; s += 0.25) {
        let l = 20 + side * 14;
        while (at(s, l) < 0.2 && Math.abs(l - 20) > 0.5) l -= side * 0.02;
        const d = at(s, l);
        expect(d).toBeGreaterThan(0);
        if (l0) {
          expect(Math.abs(l - l0)).toBeLessThan(0.45);
          expect(nx * out[0]! + nz * out[1]!).toBeGreaterThan(0.93);
        }
        l0 = l; nx = out[0]!; nz = out[1]!;
      }
    }
  });

  it('stays near what is drawn: never more than a man\'s width in front of the blocks', () => {
    for (const w of walls) for (let k = 0; k < w.rim.length; k += RIM) {
      if (w.rim[k + 4] !== 1) continue;
      const s = w.rim[k]!, l = w.rim[k + 1]!;
      let near = Infinity;
      for (const v of walls) for (const b of v.blocks) {
        let d = -Infinity;
        for (let i = 0, n = b.plan.length; i < n; i += 2) {
          const x = b.plan[i]!, y = b.plan[i + 1]!, ex = b.plan[(i + 2) % n]! - x, ey = b.plan[(i + 3) % n]! - y;
          d = Math.max(d, ((s - b.s - x) * ey - (l - b.l - y) * ex) / Math.hypot(ex, ey));
        }
        near = Math.min(near, d);
      }
      expect(near).toBeLessThan(1.7);
      expect(near).toBeGreaterThan(-1.7);
    }
  });
});

describe('ice walls: the view', () => {
  it('draws what is near finely, what is far simply, waits for its ground and then does nothing', () => {
    const walls = PLANS.flatMap((p) => buildIceWall(5, p)), asked: number[] = [];
    let there = false;
    const v = new IceWallView({ walls: (k, b) => (k === 0 && b === 0 ? walls : []), ready: () => true }, { ask: (s) => { asked.push(s); return there; }, heightLocal: ground }, spline, { desktop: true, shadows: true, sectionLength: 1000, band: 200 });
    for (let i = 0; i < 5; i++) v.update(20, 0);
    expect(v.settled).toBe(false);
    expect(v.group.children.some((c) => c.visible)).toBe(false);
    there = true;
    for (let i = 0; i < 4000 && !v.settled; i++) v.update(20, 0);
    expect(v.settled).toBe(true);
    const seen = v.group.children.filter((c) => c.visible).length, n = asked.length;
    expect(seen).toBeGreaterThan(4);
    for (let i = 0; i < 50; i++) v.update(20 + i * 0.05, 0);
    expect(asked.length).toBe(n);
    for (let i = 0; i < 4000 && (i < 2 || !v.settled); i++) v.update(3000, 0);
    expect(v.group.children.some((c) => c.visible)).toBe(false);
  });
});
