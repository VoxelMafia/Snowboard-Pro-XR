import { describe, expect, it } from 'vitest';
import { Route, setTowers, TURN } from '../src/lifts/Route';

describe('the way of a ropeway', () => {
  it('goes from station to station in two straight legs with one gentle turn', () => {
    const r = new Route(), p = new Float64Array(2), at = (t: number): [number, number] => { r.at(t, p); return [p[0]!, p[1]!]; };
    r.lay(10, 20, 60, -540, TURN, 0.45);
    expect(at(0)[0]).toBeCloseTo(10); expect(at(0)[1]).toBeCloseTo(20);
    expect(at(1)[0]).toBeCloseTo(60); expect(at(1)[1]).toBeCloseTo(-540);
    const way = (t: number): number => { const [x0, z0] = at(t - 0.001), [x1, z1] = at(t + 0.001); return Math.atan2(x1 - x0, -(z1 - z0)); };
    expect(way(0.05)).toBeCloseTo(way(0.2), 4); expect(way(0.7)).toBeCloseTo(way(0.95), 4);
    expect(Math.abs(way(0.95) - way(0.05))).toBeCloseTo(TURN, 2);
    let most = 0;
    for (let t = 0.02; t < 0.98; t += 0.01) most = Math.max(most, Math.abs(way(t + 0.01) - way(t)));
    expect(most).toBeLessThan(0.005); // nowhere a corner
  });

  it('sets its towers unevenly: on the rises, never in a tree, spans within what a rope can do', () => {
    const ground = (u: number): number => -0.36 * u + 7 * Math.sin(u / 40), out = new Float64Array(4);
    setTowers(560, ground, { towers: 4, grip: 14, longest: 176, sag: (d) => d * d * 0.00044, least: () => 6, y0: ground(0) + 6, y1: ground(560) + 6, mouth: 4, over: [], wish: (k) => [40, 170, 110, 180, 52][k]!, against: (u) => (u > 200 && u < 230 ? 400 : 0) }, out);
    const us = [4, ...out, 556], spans = us.slice(1).map((u, i) => u - us[i]!);
    expect(Math.min(...spans)).toBeGreaterThan(20); expect(Math.max(...spans)).toBeLessThan(177);
    expect(Math.max(...spans) - Math.min(...spans)).toBeGreaterThan(30);
    for (const u of out) expect(u > 200 && u < 230).toBe(false);
    const rise = (u: number): number => ground(u) - (ground(u - 24) + ground(u + 24)) / 2;
    expect([...out].reduce((n, u) => n + rise(u), 0)).toBeGreaterThan(0);
  });
});
