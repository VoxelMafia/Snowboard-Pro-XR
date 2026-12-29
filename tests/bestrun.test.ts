import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { BestRun, TOP, forgetOldRuns, decode, encode, lineAt } from '../src/progress/BestRun';
import { runsFile } from '../src/progress/ExportRuns';
import { GRAB_KINDS, POSE_COUNT, crewUniforms, drawOutfits, poseIndex, wrapForSpin } from '../src/render/CrewModel';
import { BestTrack } from '../src/render/BestTrack';
import { TrackMemory, forgetOldTracks } from '../src/living/TrackMemory';
import { GHOSTS, GhostRiders } from '../src/render/GhostRiders';
import { Object3D } from 'three';
import { runsFrom } from '../src/app/WhichMountain';

function memory() {
  const m = new Map<string, string>();
  return { m, get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } };
}
/** One sample at 10 m/s, spinning slowly. */
function at0(r: BestRun, s: number, l: number, down: boolean, rail = 0): void {
  r.record({ s, l, down: down && !rail, time: s / 10, y: 1 + Math.sin(s / 30), yaw: ((s / 5 + Math.PI) % (2 * Math.PI)) - Math.PI, flip: 0, edge: 0.3, rail, grab: 0, crashed: false });
}
/** Ride from s to e on a weaving line, in the air between a and b. */
function ride(r: BestRun, s: number, e: number, off = 0, a = -1, b = -1): void {
  for (; s <= e; s += 0.4) at0(r, s, off + 8 * Math.sin(s / 12), !(s > a && s < b));
}
const at = new Float32Array(2);

describe('runs kept under another name', () => {
  const fits = (_s: number, l: number): boolean => Math.abs(l) < 50;
  const plain = (store: ReturnType<typeof memory>): void => {
    for (const [score, off] of [[300, 0], [900, 80], [500, 10]] as const) { const r = new BestRun(store); r.begin('a'); ride(r, 20, 400, off); r.keep(score); }
  };

  it('come along where all of them lies on the same ground, and stay where they are', () => {
    const store = memory();
    plain(store);
    const before = [...store.m].toString(), r = new BestRun(store);
    expect(r.begin('am').length).toBe(0);
    expect(r.begin('am', { key: 'a', fits }).map((x) => x.score)).toEqual([500, 300]);
    expect([...store.m].toString()).toBe(before);
    expect(r.begin('bm', { key: 'b', fits })).toEqual([]);
  });

  it('are not there twice once a run of this start is kept with them', () => {
    const store = memory();
    plain(store);
    const r = new BestRun(store);
    for (let round = 0; round < 3; round++) { r.begin('am', { key: 'a', fits }); ride(r, 20, 400, 5); r.keep(400 + round); }
    expect(r.begin('am', { key: 'a', fits }).map((x) => x.score)).toEqual([500, 402, 401, 400, 300]);
    expect(new BestRun(store).begin('a').map((x) => x.score)).toEqual([900, 500, 300]);
  });

  it('leave their old tracks in the snow too', () => {
    const store = memory(), key = (): string => [...store.m.keys()].join();
    for (const off of [0, 80]) { const t = new TrackMemory(store); t.begin('a'); for (let s = 20; s < 200; s++) t.record(s, off, true); t.keep(); }
    const before = key(), t = new TrackMemory(store);
    t.begin('am', { key: 'a', fits });
    expect(t.lines.map((q) => Math.round(q.l[10]!))).toEqual([0]);
    expect(key()).toBe(before);
  });
});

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

  it('keeps the highest scores per start, and a run can outgrow itself', () => {
    const store = memory(), r = new BestRun(store);
    for (let i = 0; i < TOP + 5; i++) { r.begin('a'); ride(r, 0, 100); r.keep(1000 + i); }
    const kept = r.begin('a').map((x) => x.score);
    expect(kept).toHaveLength(TOP);
    expect(kept[0]).toBe(1000 + TOP + 4);
    expect(kept[TOP - 1]).toBe(1005);
    ride(r, 0, 100, 5);
    expect(r.keep(1005)).toBe(false); // an equal score: the older run stays
    expect(r.keep(1006.5)).toBe(true);
    ride(r, 100.4, 200, 5);
    expect(r.keep(5000)).toBe(true);
    const top = r.begin('a');
    expect(top.map((x) => x.score).slice(0, 2)).toEqual([5000, 1000 + TOP + 4]);
    expect(top).toHaveLength(TOP);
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
    expect(raw.length).toBeLessThan(50000); // 5 characters a metre
    expect(encode(decode(raw))).toBe(raw);
    const run = decode(raw)[0]!;
    expect(Math.abs(run.t[2000]! - 400)).toBeLessThan(0.1);
    expect(Math.abs(run.yaw[2000]! - 800)).toBeLessThan(0.1); // runs on through full turns
    expect(decode('[{"score":1}]')).toEqual([]);
    expect(decode('{"score":1}')).toEqual([]);
    expect(decode('nope')).toEqual([]);
    // Kept before rails were: no rail all along.
    const before = JSON.parse(raw) as Record<string, unknown>[];
    delete before[0]!['rail'];
    expect([...decode(JSON.stringify(before))[0]!.rail].every((x) => x === 0)).toBe(true);
    // The single best line as it was first stored: still a track, but no ghost.
    const old = decode('{"score":7,"s0":214,"d":[-4000,20,20,20],"c":[2,1,1]}')[0]!;
    expect([old.n, old.timed, old.l[1], ...old.down].map((x) => (typeof x === 'number' ? Math.round(x) : x))).toEqual([4, false, -199, 1, 1, 0, 1]);
  });
});

describe('falls and stops', () => {
  const sample = { s: 0, l: 0, down: true, time: 0, y: 0, yaw: 0, flip: 0, edge: 0, rail: 0, grab: 0, crashed: false };
  it('notes where the rider fell and where they stood still, and keeps it', () => {
    const store = memory(), r = new BestRun(store);
    r.begin('a');
    let time = 0;
    const go = (s: number, crashed = false): void => { r.record({ ...sample, s, time, crashed }); time += 0.1; };
    go(0); time += 30; // looking round before dropping in is no stop
    for (let s = 1; s <= 100; s++) go(s);
    for (let s = 101; s <= 110; s++) go(s, true); // falls at 101 m
    time += 5; // and lies there
    for (let s = 111; s <= 200; s++) go(s);
    r.keep(10);
    const line = r.begin('a')[0]!;
    expect(line.notes!.map((n) => [line.s0 + n.i * 2, Math.round(n.stood)])).toEqual([[102, 0], [112, 5]]);
    // The next run starts with none, and a run kept before they were noted still loads.
    for (let s = 0; s <= 50; s++) go(s);
    r.keep(20);
    expect(r.begin('a')[0]!.notes).toEqual([]);
    const old = JSON.parse([...store.m.values()][0]!) as Record<string, unknown>[];
    delete old[0]!['notes'];
    expect(decode(JSON.stringify(old))[0]!.notes).toBeUndefined();
  });

  it('exports every kept run and old track, and nothing else', () => {
    const store = memory(), r = new BestRun(store);
    for (const k of ['a', 'b']) { r.begin(k); ride(r, 0, 100); r.keep(5); }
    store.set('sbx.tracks.v2.a', '[]');
    store.set('sbx.riderName', 'private');
    const file = runsFile({ length: store.m.size, key: (i) => [...store.m.keys()][i] ?? null, getItem: store.get });
    expect(file.runs).toBe(2);
    const kept = (JSON.parse(file.text) as { kept: Record<string, string> }).kept;
    expect(Object.keys(kept).every((k) => /^sbx\.(best|tracks)\./.test(k))).toBe(true);
    expect(Object.values(kept).flatMap((raw) => decode(raw)).map((x) => x.score)).toEqual([5, 5]);
  });
});

describe('a changed mountain', () => {
  it('keeps the runs of the last mountain for export, drops older ones, and touches nothing else', () => {
    const m = new Map([['sbx.best.v1.1337.212.-200', 'old'], ['sbx.best.v2.1337.212.-200', 'last'], ['sbx.best.v3.a', 'new'], ['sbx.tracks.v2.a', 'old'], ['sbx.tracks.v3.a', 'last'], ['sbx.progress.v1', 'keep']]);
    const storage = { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, removeItem: (k: string) => { m.delete(k); } };
    expect(forgetOldRuns(storage) + forgetOldTracks(storage)).toBe(2);
    expect([...m.keys()]).toEqual(['sbx.best.v2.1337.212.-200', 'sbx.best.v3.a', 'sbx.tracks.v3.a', 'sbx.progress.v1']);
    const r = new BestRun({ get: (k) => m.get(k) ?? null, set: (k, v) => { m.set(k, v); } });
    r.begin('x'); ride(r, 0, 100); r.keep(5);
    expect(m.has('sbx.best.v3.x')).toBe(true); // new runs go under the new version
  });
});

describe('ghost riders', () => {
  const spline = { toWorldXZ: (s: number, l: number, o: Float64Array) => { o[0] = l; o[1] = -s; return o; }, y: (s: number) => -0.4 * s };
  const ground = { sample: (_x: number, z: number, o: { height: number; normal: Vector3 }) => { o.height = 0.4 * z; o.normal.set(0, 0.928, -0.371); return o; } };
  const origin = new Vector3();
  /** `runs` kept runs (each on its own line), the best one with a boardslide from 300 to 312 m. */
  function crew(runs = 1, bodies = false) {
    const r = new BestRun(memory());
    for (let k = 0; k < runs; k++) {
      r.begin('a');
      for (let s = 0; s <= 3000; s += 0.4) at0(r, s, 8 * Math.sin(s / 12) + k * 2, true, k === 0 && s > 300 && s < 312 ? 2 : 0);
      r.keep(100 - k);
    }
    const g = new GhostRiders(spline, ground as never);
    const rides: number[] = [];
    g.tracks = { ride: (k: number) => { rides.push(k); }, lift: () => undefined, forget: () => undefined } as never;
    // Their bodies are baked from the rider's model in a browser; here they only need to count as worn.
    if (bodies) for (const cut of ['near', 'far'] as const) (g as unknown as Record<string, { dressed: boolean }>)[cut]!.dressed = true;
    g.show(r.begin('a'), 0, 0);
    return { g, rides };
  }
  const drawnNow = (g: GhostRiders): number => Array.from({ length: GHOSTS }, (_, k) => g.shown(k)).filter((f) => f > 0).length;

  it('waits at the start, then rides its line in its own time', () => {
    const { g } = crew();
    for (let i = 0; i < 120; i++) g.update(1 / 60, 0, 0, origin, true, false);
    expect(g.mesh.visible).toBe(false); // nothing to show before their bodies are built
    expect(g.shown(0)).toBe(0);
    expect(g.lineEnd()).toBe(-Infinity); // and no line in the snow without a ghost to ride it
    expect(g.at(0)).toBe(0);
    for (let i = 0; i < 660; i++) g.update(1 / 60, 1 / 60, i / 6, origin, true, true);
    expect(g.at(0)).toBeGreaterThan(108); // 11 s at 10 m/s, and a little ahead of the rider
    expect(g.at(0)).toBeLessThan(120);
  });

  it('rides up a kicker that was built bigger since its run was kept and down its landing, never through the snow, and never jumps', () => {
    const { g } = crew(1, true), over: number[] = [], ys: number[] = [];
    const lift = (s: number): number => 1 + Math.sin(s / 30) + (s < 80 ? 2 * ((s - 66) / 14) ** 2 : s < 84 ? 1.2 : 1.2 * (1 - (s - 84) / 26)); // (a wedge, the drop behind its lip, a heaped landing)
    g.builtSnow = (s) => (s > 66 && s < 110 ? spline.y(s) + lift(s) : NaN);
    g.tracks = { ride: (_k: number, _x: number, z: number, _fx: number, _fz: number, _e: number, y: number) => { const s = -z; ys.push(y - spline.y(s)); if (s > 66 && s < 110) over.push(y - spline.y(s) - lift(s)); }, lift: () => undefined, forget: () => undefined } as never;
    for (let i = 0; i < 780; i++) g.update(1 / 60, 1 / 60, i / 6, origin, true, true);
    expect(over.length).toBeGreaterThan(100);
    expect(Math.min(...over)).toBeGreaterThan(-0.01);
    expect(Math.max(...over)).toBeLessThan(0.9); // (off the lip it comes down over a few frames)
    for (let i = 60; i < ys.length; i++) expect(Math.abs(ys[i]! - ys[i - 1]!)).toBeLessThan(0.2);
  });

  // (2026-12-29: there it sank up to 2.6 m into a landing that lies higher now)
  it('never goes through snow that was built up right below the start either, while it rides over onto its line', () => {
    const { g } = crew(1, true), over: number[] = [];
    const lift = (s: number): number => (s > 8 && s < 60 ? 4 * Math.sin(((s - 8) / 52) * Math.PI) : 0); // (the runs of this crew lie up to 2 m over the slope)
    g.builtSnow = (s) => (lift(s) > 0 ? spline.y(s) + lift(s) : NaN);
    const inner = g as unknown as { ground: typeof ground; pos: Vector3; place: (...a: unknown[]) => void }, place = inner.place;
    inner.ground = { sample: (x, z, o) => { ground.sample(x, z, o); o.height += lift(-z); return o; } };
    inner.place = function (...a) { place.apply(this, a); over.push(this.pos.y - spline.y(-this.pos.z) - lift(-this.pos.z)); };
    for (let i = 0; i < 480; i++) g.update(1 / 60, 1 / 60, i / 6, origin, true, true);
    expect(over.length).toBeGreaterThan(300);
    expect(Math.min(...over)).toBeGreaterThan(-0.05);
  });

  it('is out of sight where the snow of its run is gone, and back behind it', () => {
    const { g } = crew(1, true), seen = { before: 0, over: 0, after: 0 };
    g.open = (s) => s > 60 && s < 80;
    for (let i = 0; i < 900; i++) {
      g.update(1 / 60, 1 / 60, i / 6, origin, true, true);
      const s = g.at(0), n = g.shown(0);
      if (s > 50 && s < 59) seen.before = Math.max(seen.before, n); else if (s > 72 && s < 79) seen.over = Math.max(seen.over, n); else if (s > 100) seen.after = Math.max(seen.after, n);
    }
    expect(seen.before).toBeGreaterThan(0.5);
    expect(seen.over).toBeLessThan(0.1);
    expect(seen.after).toBeGreaterThan(0.5);
  });

  it('rides every kept run, but draws only the nearest few in sight', () => {
    const { g, rides } = crew(TOP, true);
    const eye = new Object3D();
    eye.position.set(0, 2, 0);
    eye.updateMatrixWorld();
    g.view = eye; // looking down the hill (-z)
    for (let i = 0; i < 60 * 30; i++) {
      eye.position.z = -i / 6;
      eye.position.y = 2 + 0.4 * eye.position.z;
      eye.updateMatrixWorld();
      g.update(1 / 60, 1 / 60, i / 6, origin, true, true);
      expect(drawnNow(g)).toBeLessThanOrEqual(8);
      expect(g.mesh.count).toBeLessThanOrEqual(3);
    }
    expect(drawnNow(g)).toBeGreaterThanOrEqual(6);
    for (let k = 0; k < TOP; k++) expect(g.at(k)).toBeGreaterThan(300); // all of them rode on, drawn or not
    expect([...g.mesh.instanceMatrix.array.slice(0, 16)].every(Number.isFinite)).toBe(true);
    const w = g.mesh.geometry.getAttribute('aWeight');
    expect(w.getX(0) + w.getY(0) + w.getZ(0) + w.getW(0)).toBeCloseTo(1, 5);
    // Turned round, uphill: the ones down the hill are out of sight, they fade out and stop cutting the snow.
    eye.rotation.y = Math.PI;
    eye.updateMatrixWorld();
    for (let i = 0; i < 60; i++) g.update(1 / 60, 1 / 60, 300, origin, true, true);
    rides.length = 0;
    for (let i = 0; i < 60; i++) g.update(1 / 60, 1 / 60, 300, origin, true, true);
    expect(rides).toEqual([]);
    expect(drawnNow(g)).toBe(0);
  });

  it('slides a rail the way the run slid it, and leaves no track on it', () => {
    const { g, rides } = crew(1, true);
    const slide = poseIndex('slide');
    const eye = new Object3D();
    g.view = eye;
    let onRail = 0;
    for (let i = 0; i < 60 * 40; i++) {
      rides.length = 0;
      const riderS = Math.max(0, g.at(0) - 20);
      eye.position.set(0, 2 - 0.4 * riderS, -riderS);
      eye.updateMatrixWorld();
      g.update(1 / 60, 1 / 60, riderS, origin, true, true);
      const s = g.at(0);
      if (s > 302 && s < 308) {
        const p = g.mesh.geometry.getAttribute('aPose'), w = g.mesh.geometry.getAttribute('aWeight');
        if (p.getX(0) === slide && w.getX(0) > 0.9) onRail++;
        if (s > 304) expect(rides).toEqual([]); // the board is on the rail, not in the snow
      } else if (s > 100 && s < 296) {
        expect(rides.length).toBeGreaterThan(0);
      } else if (s > 320) break;
    }
    expect(onRail).toBeGreaterThan(10);
    expect(g.lineEnd()).toBeGreaterThan(300);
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
    const { g } = crew();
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
  it('holds the grab the run held, for as long as it held it', () => {
    const r = new BestRun(memory());
    r.begin('a');
    for (let s = 0; s <= 1000; s += 0.4) {
      const air = s > 500 && s < 530, grab = s > 506 && s < 522 ? 5 : 0; // a stalefish in the middle of the air
      r.record({ s, l: 0, down: !air, time: s / 10, y: 1, yaw: 0, flip: 0, edge: 0, rail: 0, grab, crashed: false });
    }
    r.keep(9);
    const g = new GhostRiders(spline, ground as never), eye = new Object3D();
    for (const cut of ['near', 'far'] as const) (g as unknown as Record<string, { dressed: boolean }>)[cut]!.dressed = true;
    g.view = eye;
    g.show(r.begin('a'), 0, 0);
    const seen = new Map<number, number>();
    for (let i = 0; i < 60 * 80 && g.at(0) < 540; i++) {
      const riderS = Math.max(0, g.at(0) - 20);
      eye.position.set(0, 2 - 0.4 * riderS, -riderS);
      eye.updateMatrixWorld();
      g.update(1 / 60, 1 / 60, riderS, origin, true, true);
      const s = g.at(0), p = g.mesh.geometry.getAttribute('aPose'), w = g.mesh.geometry.getAttribute('aWeight');
      if (s >= 498 && s <= 534 && w.getX(0) > 0.9) seen.set(s, p.getX(0));
    }
    const at = (s: number): number | undefined => seen.get(s);
    expect(at(512)).toBe(poseIndex('stalefish'));
    expect(at(516)).toBe(poseIndex('stalefish'));
    expect(at(502)).not.toBe(poseIndex('stalefish')); // not before it was taken
    expect(at(528)).not.toBe(poseIndex('stalefish')); // and let go before the landing
    expect(GRAB_KINDS[4]).toBe('Stalefish');
  });
  it('rides on through a tunnel and stays in sight inside it', () => {
    // A tube under 12 m of snow from 200 to 400 m down: the floor for anyone inside, the top for anyone above.
    const tube = { sample: (_x: number, z: number, o: { height: number; normal: Vector3; probeY?: number }) => {
      const s = -z, floor = 0.4 * z, inside = s > 200 && s < 400 && (o.probeY ?? Infinity) < floor + 6;
      o.height = floor + (s > 200 && s < 400 && !inside ? 12 : 0); o.normal.set(0, 0.928, -0.371); return o; } };
    const r = new BestRun(memory());
    r.begin('a');
    for (let s = 0; s <= 1000; s += 0.4) r.record({ s, l: 0, down: true, time: s / 10, y: 0, yaw: 0, flip: 0, edge: 0, rail: 0, grab: 0, crashed: false });
    r.keep(9);
    const g = new GhostRiders(spline, tube as never), eye = new Object3D();
    for (const cut of ['near', 'far'] as const) (g as unknown as Record<string, { dressed: boolean }>)[cut]!.dressed = true;
    g.view = eye;
    g.show(r.begin('a'), 0, 0);
    let inside = 0, seen = 0;
    for (let i = 0; i < 60 * 80 && g.at(0) < 390; i++) {
      const riderS = Math.max(0, g.at(0) - 15);
      eye.position.set(0, 2 - 0.4 * riderS, -riderS);
      eye.updateMatrixWorld();
      g.update(1 / 60, 1 / 60, riderS, origin, true, true);
      if (riderS > 220 && g.at(0) < 390) { inside++; if (g.shown(0) > 0.9) seen++; }
    }
    expect(inside).toBeGreaterThan(100);
    expect(seen / inside).toBeGreaterThan(0.95);
  });

  it('rides on the floor of a tunnel that was reshaped since its run was kept, never in it', () => {
    const { g } = crew(1, true), lift = (s: number): number => 1 + Math.sin(s / 30) + 1.2 * Math.max(0, 1 - Math.abs(s - 80) / 10), up: number[] = []; // (its own line, and up to 1.2 m over it)
    g.floor = (s) => (s > 60 && s < 100 ? spline.y(s) + lift(s) : NaN);
    g.tracks = { ride: (_k: number, _x: number, z: number, _fx: number, _fz: number, _e: number, y: number) => { const s = -z; if (s > 72 && s < 88) up.push(y - spline.y(s) - lift(s)); }, lift: () => undefined, forget: () => undefined } as never;
    for (let i = 0; i < 660; i++) g.update(1 / 60, 1 / 60, i / 6, origin, true, true);
    expect(up.length).toBeGreaterThan(10);
    expect(Math.min(...up)).toBeGreaterThan(-0.3);
  });
});

describe('where runs are kept', () => {
  it('the slope keeps the name it always had, the mountain has its own', () => {
    const at = { s: 212.3, l: -199.8 };
    expect(runsFrom(1337, false, at)).toBe('1337.212.-200');
    expect(runsFrom(1337, true, at)).toBe('1337m2.212.-200');
  });
  it('new ground on one side takes the runs of that side only', () => {
    const names = (laid: number[]) => [0, 1, 2, 3].flatMap((side) => [-9000, 0, 9000].map((l) => runsFrom(1337, true, { s: 600, l: side * 40000 - 200 + l }, laid)));
    const was = names([2, 2, 2, 2]), now = names([2, 3, 2, 2]);
    expect(now.map((n, i) => n !== was[i])).toEqual([...Array(12).keys()].map((i) => i >= 3 && i < 6));
    expect(new Set(was).size).toBe(12);
  });
});
