import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { BestRun, decode, encode, lineAt } from '../src/progress/BestRun';
import { POSE_COUNT, crewUniforms, drawOutfits, poseIndex, wrapForSpin } from '../src/render/CrewModel';
import { BestTrack } from '../src/render/BestTrack';
import { GhostRiders } from '../src/render/GhostRiders';

function memory() {
  const m = new Map<string, string>();
  return { m, get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } };
}
/** One sample at 10 m/s, spinning slowly. */
function at0(r: BestRun, s: number, l: number, down: boolean): void {
  r.record({ s, l, down, time: s / 10, y: 1 + Math.sin(s / 30), yaw: ((s / 5 + Math.PI) % (2 * Math.PI)) - Math.PI, flip: 0, edge: 0.3 });
}
/** Ride from s to e on a weaving line, in the air between a and b. */
function ride(r: BestRun, s: number, e: number, off = 0, a = -1, b = -1): void {
  for (; s <= e; s += 0.4) at0(r, s, off + 8 * Math.sin(s / 12), !(s > a && s < b));
}
const at = new Float32Array(2);

describe('best run line', () => {
  it('follows the ridden line and breaks over a jump', () => {
    const store = memory(), r = new BestRun(store);
    expect(r.begin('a')).toEqual([]);
    ride(r, 20, 400, 0, 100, 130);
    expect(r.keep(500)).toBe(true);
    const line = r.begin('a')[0]!;
    expect(line.score).toBe(500);
    for (let s = 30; s < 390; s += 0.7) {
      lineAt(line, s, at);
      expect(Math.abs(at[0]! - 8 * Math.sin(s / 12))).toBeLessThan(0.08);
      if (s > 104 && s < 128) expect(at[1]).toBe(0);
      if (s < 96 || s > 134) expect(at[1]).toBe(1);
    }
    lineAt(line, 500, at);
    expect(at[1]).toBe(0);
  });

  it('keeps the three highest scores per start, and a run can outgrow itself', () => {
    const store = memory(), r = new BestRun(store);
    for (const score of [300, 100, 200, 100, 250]) { r.begin('a'); ride(r, 0, 100); r.keep(score); }
    expect(r.begin('a').map((x) => x.score)).toEqual([300, 250, 200]);
    ride(r, 0, 100, 5);
    expect(r.keep(200)).toBe(false);
    expect(r.keep(260)).toBe(true);
    ride(r, 100.4, 200, 5);
    expect(r.keep(400)).toBe(true);
    const top = r.begin('a');
    expect(top.map((x) => x.score)).toEqual([400, 300, 260].map((x) => (x === 260 ? 250 : x)));
    expect(top[0]!.n).toBeGreaterThan(95);
    expect(r.begin('b')).toEqual([]);
    ride(r, 0, 50);
    expect(r.keep(0)).toBe(false);
  });

  it('does not bridge being put back elsewhere, and ignores riding back up', () => {
    const store = memory(), r = new BestRun(store);
    r.begin('a');
    for (let s = 0; s <= 50; s += 0.5) at0(r, s, 0, true);
    for (let s = 50; s >= 45; s -= 0.5) at0(r, s, 3, true);
    for (let s = 45; s <= 100; s += 0.5) at0(r, s, 12, true);
    r.keep(1);
    const line = r.begin('a')[0]!;
    expect([...line.down].filter((d) => !d).length).toBeLessThan(3);
    lineAt(line, 51, at);
    expect(at[1]).toBe(0);
  });

  it('stays small and survives damaged storage', () => {
    const store = memory(), r = new BestRun(store);
    r.begin('a'); ride(r, 0, 10000); r.keep(9);
    const raw = [...store.m.values()][0]!;
    expect(raw.length).toBeLessThan(40000);
    expect(encode(decode(raw))).toBe(raw);
    const run = decode(raw)[0]!;
    expect(Math.abs(run.t[2000]! - 400)).toBeLessThan(0.1);
    expect(Math.abs(run.yaw[2000]! - 800)).toBeLessThan(0.1); // runs on through full turns
    expect(decode('[{"score":1}]')).toEqual([]);
    expect(decode('{"score":1}')).toEqual([]);
    expect(decode('nope')).toEqual([]);
    // The single best line as it was first stored: still a track, but no ghost.
    const old = decode('{"score":7,"s0":214,"d":[-4000,20,20,20],"c":[2,1,1]}')[0]!;
    expect([old.n, old.timed, old.l[1], ...old.down].map((x) => (typeof x === 'number' ? Math.round(x) : x))).toEqual([4, false, -199, 1, 1, 0, 1]);
  });
});

describe('ghost riders', () => {
  const spline = { toWorldXZ: (s: number, l: number, o: Float64Array) => { o[0] = l; o[1] = -s; return o; }, y: (s: number) => -0.4 * s };
  const ground = { sample: (_x: number, z: number, o: { height: number; normal: Vector3 }) => { o.height = 0.4 * z; o.normal.set(0, 0.928, -0.371); return o; } };
  const origin = new Vector3();
  function crew() {
    const r = new BestRun(memory());
    r.begin('a'); ride(r, 0, 3000); r.keep(5);
    const g = new GhostRiders(spline, ground as never);
    g.show(r.begin('a'), 0, 0);
    return g;
  }

  it('waits at the start, then rides its line in its own time', () => {
    const g = crew();
    for (let i = 0; i < 120; i++) g.update(1 / 60, 0, 0, origin, true, false);
    expect(g.mesh.visible).toBe(false); // nothing to show before their bodies are built
    expect(g.mesh.geometry.getAttribute('aFade').getX(0)).toBe(1);
    expect(g.at(0)).toBe(0);
    for (let i = 0; i < 660; i++) g.update(1 / 60, 1 / 60, i / 6, origin, true, true);
    expect(g.at(0)).toBeGreaterThan(108); // 11 s at 10 m/s, and a little ahead of the rider
    expect(g.at(0)).toBeLessThan(120);
    expect([...g.mesh.instanceMatrix.array.slice(0, 16)].every(Number.isFinite)).toBe(true);
    const w = g.mesh.geometry.getAttribute('aWeight');
    expect(w.getX(0) + w.getY(0) + w.getZ(0) + w.getW(0)).toBeCloseTo(1, 5);
  });

  it('dresses every rider differently, and not alike each drop', () => {
    const u = crewUniforms(3), shells = () => [0, 1, 2].map((k) => u.uPalette.value[(k * u.uPalette.value.length) / 3]!.getHex());
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      drawOutfits(u);
      expect(new Set(shells()).size).toBe(3);
      seen.add(shells().join());
    }
    expect(seen.size).toBeGreaterThan(5);
  });

  it('waits for a slow rider and catches up with a fast one', () => {
    const g = crew();
    for (let i = 0; i < 60 * 120; i++) g.update(1 / 60, 1 / 60, 20, origin, true, true);
    expect(g.at(0)).toBeLessThan(155);
    g.update(1 / 60, 1 / 60, 1500, origin, true, true);
    expect(g.at(0)).toBeGreaterThan(1400);
  });

  it('pulls in for a spin, the way round it turns, and leaves a slow turn alone', () => {
    const air = poseIndex('air'), want = () => { const w = new Float32Array(POSE_COUNT); w[air] = 1; return w; };
    const slow = want(), left = want(), right = want(), half = want();
    wrapForSpin(slow, 1.5);
    expect(slow[air]).toBe(1);
    wrapForSpin(left, 8);
    expect(left[poseIndex('spinLeft')]).toBe(1);
    expect(left[air]).toBe(0);
    wrapForSpin(right, -8);
    expect(right[poseIndex('spinRight')]).toBe(1);
    wrapForSpin(half, 4);
    expect(half[poseIndex('spinLeft')]! + half[air]!).toBeCloseTo(1, 6);
    expect(half[air]).toBeCloseTo(0.5, 6);
  });

  it('shows the best line only up to the ghost that rides it', () => {
    const r = new BestRun(memory());
    r.begin('a'); ride(r, 0, 3000); r.keep(5);
    const track = new BestTrack(), win = track.uniforms.uBestWin.value;
    track.show(r.begin('a')[0]!);
    track.update(300);
    const all = win.z;
    expect(all).toBeGreaterThan(1000);
    track.update(300, 320);
    expect(win.x + win.z / win.y).toBeCloseTo(320, 0);
    track.update(300, 100); // the ghost is still behind where the strip begins: no line at all
    expect(win.z).toBe(0);
    track.update(300);
    expect(win.z).toBe(all);
  });
});
