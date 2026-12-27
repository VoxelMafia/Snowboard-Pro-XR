import { describe, expect, it } from 'vitest';
import { type CampaignMountain, type CampaignPlacer, campaignWorld } from '../src/campaign/CampaignPlacer';
import { REACH } from '../src/campaign/Region';
import { HEAD, SECTION, TAIL } from '../src/campaign/TrackBuilder';
import { trackNo, trackOn, TRACKS } from '../src/campaign/Tracks';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import type { MountainShape } from '../src/terrain/MountainShape';
import type { SlopeSpline } from '../src/terrain/SlopeSpline';
import { rideTrack } from './trackRider';

export const ground = (seed: number, mountain = true): { terrain: ChunkGenerator; features: CampaignPlacer | CampaignMountain; shape: MountainShape | null; spline: SlopeSpline } => {
  const { spline, features, shape, finish } = campaignWorld(seed, mountain), terrain = new ChunkGenerator(spline, { seed, seam: shape, decorate: (c, g) => { features.decorate(c, g); finish(c, g); }, surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l), lipAt: (s, l) => features.lipAt(s, l) });
  features.attach(terrain);
  return { terrain, features, shape, spline };
};

/** What every track has to be, for every third of them from `first` on: three files, so that three can be tested at once. */
export function testTracks(first: number): void {
  describe.each(TRACKS.map((d, n) => [d.id, n] as const).filter(([, n]) => n % 3 === first))('%s', (_, n) => {
    const t = trackNo(n)!, d = t.def;

    it('is ridden to the finish without a fall, fast, slow and off the middle', () => {
      for (const o of [{}, { keep: 14 }, { weave: 0.3 }, { lane: -5 }, { lane: 5 }]) {
        const r = rideTrack(t, o);
        expect(r.falls, JSON.stringify(o)).toEqual([]);
        expect(r.time, JSON.stringify(o)).toBeGreaterThan(25);
        expect(r.time, JSON.stringify(o)).toBeLessThan(150);
        // (a rider thrown off a wall comes down where nobody laid a landing)
        for (const a of r.airs) if (Math.abs(a.dl) < 9) expect(a.hit, `landing after ${Math.round(a.s)} m, ${JSON.stringify(o)}`).toBeLessThan(15);
      }
    }, 120000);

    it('has its highlight, a goal for every medal, and room for eight at the start', () => {
      expect(t.zones.filter((z) => z.kind === 'highlight')).toHaveLength(1);
      expect(d.highlight.length).toBeGreaterThan(10);
      if (d.scoring !== 'time' && d.scoring !== 'race') expect(d.points![0] < d.points![1] && d.points![1] < d.points![2]).toBe(true);
      if (d.scoring !== 'points') expect(d.times![0] > d.times![1] && d.times![1] > d.times![2]).toBe(true);
      const { terrain, features, spline } = ground(1337), at = new Float64Array(2), y = terrain.heightLocal(t.start, t.centre);
      for (const x of [-12, -9, -6, -3, 3, 6, 9, 12]) {
        expect(Math.abs(terrain.heightLocal(t.start, t.centre + x) - y)).toBeLessThan(1.2);
        spline.toWorldXZ(t.start, t.centre + x, at);
        expect(features.obstacleAt(at[0]!, at[1]!, 1)).toBeNull();
      }
    });

    it('the mountain runs on over its edges: no wall across the face or down its sides', () => {
      const { features } = ground(1337), step = (s0: number, l0: number, s1: number, l1: number): number => Math.abs(features.mountainRelief(s0, l0) - features.mountainRelief(s1, l1));
      const top = Math.floor((t.start - HEAD) / SECTION + 1) * SECTION, end = Math.floor((t.finish + TAIL) / SECTION + 1) * SECTION;
      // (10 m from one metre to the next at the ends, 20 m down the sides)
      for (const s of [top - SECTION, top, end - SECTION, end]) for (let x = -290; x <= 290; x += 29) expect(step(s - 0.05, t.centre + x, s + 0.05, t.centre + x), `across at ${s}, ${x} m off the middle`).toBeLessThan(0.5);
      for (const side of [-REACH, REACH]) for (let s = t.start; s < t.finish; s += 31) expect(step(s, t.centre + side - 0.05, s, t.centre + side + 0.05), `down its side at ${s}`).toBeLessThan(0.5);
      // The same height whatever was asked before it (the threads ask in their own order).
      for (const x of [-REACH + 1, REACH - 1]) for (let s = t.start; s < t.finish; s += 173) {
        features.mountainRelief(s + 900, t.centre + 5000); const a = features.mountainRelief(s, t.centre + x);
        features.mountainRelief(s - 700, t.centre - 4000); expect(features.mountainRelief(s, t.centre + x)).toBe(a);
      }
    }, 60000);

    it('is the same on every mountain, and on the slope without an end', () => {
      const a0 = ground(1337), a = a0.terrain;
      for (const b of [ground(99).terrain, ground(1337, false).terrain]) for (let s = t.start - 20; s < t.finish; s += 37) for (const x of [-20, 0, 7, 40]) {
        const l = t.centre + t.mid[Math.round(s - t.from)]! + x;
        expect(Math.abs(b.heightLocal(s, l) - a.heightLocal(s, l))).toBeLessThan(a0.features.kickerPacked(s, l) > 0 ? 0.7 : 0.05); // (beside the middle of a kicker the mountain's own ripple stays in)
      }
    }, 60000);

    it('lies alone on its ground, clear of the ridges and of the free ride', () => {
      for (let s = t.start - HEAD; s <= t.finish + TAIL; s += 50) for (const x of [-REACH, 0, REACH]) expect(trackOn(s, t.centre + x)).toBe(t);
      expect(Math.floor((t.finish + TAIL) / SECTION) * SECTION + SECTION - t.from).toBeLessThan(2220);
      expect([1, 2, 3]).toContain(d.face);
      expect(Math.abs(d.off % 200)).toBe(0);
      for (const seed of [1337, 1, 99, 4242]) {
        const { shape } = ground(seed);
        for (let s = t.start - 20; s < t.finish; s += 40) {
          const i = s - t.from;
          for (const x of [-1, 1]) expect(shape!.onRidge(s, t.centre + t.mid[i]! + x * (t.half[i]! + 12)), `${s - t.start} m, seed ${seed}`).toBe(false);
        }
      }
      // (the line swings only as far as the track's own snow goes)
      for (const m of t.mid) expect(Math.abs(m)).toBeLessThan(95);
    });
  });
}
