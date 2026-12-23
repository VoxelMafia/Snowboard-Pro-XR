import { describe, expect, it } from 'vitest';
import { TrackMemory } from '../src/living/TrackMemory';
import { BestRun, decode, smoothAt, STEP } from '../src/progress/BestRun';
import { CarRun } from '../src/progress/CarRun';
import { FACE_STRIP } from '../src/terrain/MountainShape';
import { MountainSpline } from '../src/terrain/MountainSpline';

const store = () => { const m = new Map<string, string>(); return { m, get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v) }; };
const sp = new MountainSpline({ seed: 1337 });
/** A ride from face 0 over the ridge to face 1, 1 m of world per step, as the game reads it. */
function ride(): { s: number; l: number; x: number; z: number }[] {
  const out: { s: number; l: number; x: number; z: number }[] = [], a = sp.toWorldXZ(1500, sp.shape.hold(1500, 19000) - 60, new Float64Array(2)), at = new Float64Array(2);
  let x = a[0]!, z = a[1]!, s = 1500;
  const h = (75 * Math.PI) / 180; // across the ridge, which runs down at about 49 degrees
  for (let i = 0; i < 400; i++) { sp.project(x, z, s, at); s = at[0]!; out.push({ s, l: at[1]!, x, z }); x += Math.sin(h); z -= Math.cos(h); }
  return out;
}

describe('a line ridden over a ridge of the mountain', () => {
  const pts = ride();
  it('changes face on the way', () => {
    expect(Math.abs(pts[0]!.l)).toBeLessThan(5000);
    expect(Math.abs(pts.at(-1)!.l - FACE_STRIP)).toBeLessThan(5000);
  });

  it('is kept, stored and read back where it was ridden (ghosts, best run)', () => {
    const st = store(), b = new BestRun(st);
    b.begin('x');
    pts.forEach((p, i) => b.record({ s: p.s, l: p.l, down: true, time: i * 0.06, y: 0, yaw: 0, flip: 0, edge: 0, rail: 0, grab: 0, crashed: false }));
    expect(b.keep(100)).toBe(true);
    const line = decode([...st.m.values()][0]!)[0]!, w = new Float64Array(2);
    expect(line.n).toBeGreaterThan(80);
    let worst = 0;
    for (let i = 0; i < line.n - 1; i++) for (const f of [0, 0.3, 0.5, 0.8]) {
      sp.toWorldXZ(line.s0 + (i + f) * STEP, smoothAt(line.l, line.n, i, f), w);
      worst = Math.max(worst, Math.min(...pts.map((p) => Math.hypot(p.x - w[0]!, p.z - w[1]!))));
    }
    expect(worst).toBeLessThan(3);
  });

  it('leaves its old track where it was ridden', () => {
    const st = store(), t = new TrackMemory(st);
    t.begin('x');
    for (const p of pts) t.record(p.s, p.l, true);
    t.keep();
    t.begin('x');
    let marks = 0, worst = 0;
    for (let s = pts[0]!.s; s < pts.at(-1)!.s; s += 4) t.feed(s, (a, b, o) => sp.toWorldXZ(a, b, o), (x0, z0, x1, z1) => {
      marks++;
      worst = Math.max(worst, Math.hypot(x1 - x0, z1 - z0), Math.min(...pts.map((p) => Math.hypot(p.x - x0, p.z - z0))));
    });
    expect(marks).toBeGreaterThan(20);
    expect(worst).toBeLessThan(30);
  });

  it('gets its car on the face it is on now, never on a ridge', () => {
    const roads = { origin: 0, nearestRoad: () => 0, roadS: (n: number) => n * 500, lotNear: (n: number, l: number) => ({ road: n, index: 0, l, roadS: n * 500, carS: n * 500 + 8 }) };
    const run = new CarRun(roads as never, (s, l) => sp.open(s, l, 60));
    run.begin(1500, 900, 3);
    run.update(0.1, { s: 1600, l: 900, speed: 15, grounded: true, crashed: false });
    expect(sp.open(run.current!.lot!.carS, run.current!.lot!.l, 60)).toBe(true);
    run.update(0.1, { s: 1700, l: FACE_STRIP - 200 - 900, speed: 15, grounded: true, crashed: false });
    const lot = run.current!.lot!;
    expect(Math.abs(lot.l - FACE_STRIP)).toBeLessThan(5000);
    expect(sp.open(lot.carS, lot.l, 60)).toBe(true);
  });
});
