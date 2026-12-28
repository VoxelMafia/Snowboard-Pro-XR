import { describe, expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { type Feature, FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import type { Tunnel } from '../src/terrain/Tunnels';

const FACES = [-2, -1, 0, 1, 2];
function mountain(seed: number): FeaturePlacer {
  const fp = new FeaturePlacer(seed);
  fp.attach(new ChunkGenerator(new SlopeSpline({ seed }), { seed, decorate: fp.decorate, depthAt: (s, l) => fp.snowDepth(s, l) }));
  return fp;
}

describe('flow lines', () => {
  const fp = mountain(7), hits: Feature[] = [], tubes: Tunnel[] = [];
  for (let k = 1; k <= 22; k++) for (const b of FACES) { hits.push(...fp.section(k, b).filter((f) => f.flow)); tubes.push(...fp.tunnels.tunnels(k, b)); }

  it('only add: every hit laid before is still there, in its place', () => {
    // (how deep a drop's landing is dug comes last and moves nothing: free-landings.test.ts)
    const placed = (list: readonly Feature[]): Feature[] => list.map(({ dig: _, ...f }) => f);
    for (let k = 1; k <= 22; k++) for (const b of FACES) expect(placed(fp.section(k, b).filter((f) => !f.flow))).toEqual(placed(fp.laidOut(k, b)));
  });

  it('come in every kind: chains off the tunnels, rim lines, galleries with a sky hole, roof kickers', () => {
    for (const role of ['exit', 'entry', 'rail', 'rim'] as const) expect(hits.some((f) => f.flow === role), role).toBe(true);
    expect(tubes.some((t) => t.gorge && t.routes.some((r) => r.sky))).toBe(true);
    expect(tubes.some((t) => t.end !== undefined)).toBe(true);
  });

  it('start in the first kilometre on every face, and lie across its whole width', () => {
    for (const b of FACES) {
      const open = hits.filter((f) => f.flow === 'open' && Math.abs(f.lateral - fp.bandCenter(b)) < 100);
      expect(Math.min(...open.map((f) => f.s)), `face ${b}`).toBeLessThan(1000);
      const at = open.map((f) => f.lateral - fp.bandCenter(b));
      expect(Math.min(...at), `face ${b}`).toBeLessThan(-50);
      expect(Math.max(...at), `face ${b}`).toBeGreaterThan(50);
    }
  });

  it('put a second of riding between two hits of a line', () => {
    for (const f of hits) for (const g of hits) {
      if (f === g || (f.line !== undefined && f.line === g.line) || Math.abs(f.lateral - g.lateral) > 3) continue;
      const gap = Math.max(f.s, g.s) - Math.min(f.s + (f.runIn === undefined ? f.length : f.inRun), g.s + (g.runIn === undefined ? g.length : g.inRun));
      expect(gap, `${f.flow} ${f.s} and ${g.flow} ${g.s}`).toBeGreaterThanOrEqual(8);
    }
  });

  it('have ids of their own, and are the same on every thread', () => {
    expect(new Set(hits.map((f) => f.id)).size).toBe(hits.length);
    expect(new Set(tubes.map((t) => t.id)).size).toBe(tubes.length);
    const other = mountain(7);
    // (asked for in another order)
    for (const k of [15, 6, 10]) for (const b of [1, -2]) {
      expect(other.section(k, b)).toEqual(fp.section(k, b));
      expect(other.tunnels.tunnels(k, b).map((t) => [t.id, t.sa, t.l])).toEqual(fp.tunnels.tunnels(k, b).map((t) => [t.id, t.sa, t.l]));
    }
  });

  it('a roof kicker climbs to the open snow of its own back, and its landing falls away under the flight', () => {
    for (const t of tubes) {
      if (t.end === undefined) continue;
      const lip = t.sa + t.end, top = (s: number): number => fp.runY(s) + fp.groundOffset(s, t.l) + fp.tunnels.humpOf(t, s, t.l);
      expect(fp.tunnels.at(t, t.routes[0]!, lip).rise).toBeGreaterThan(8);
      for (let s = lip; s < t.sb; s += 4) expect(top(s + 4)).toBeLessThan(top(s));
    }
  });
}, 60_000);
