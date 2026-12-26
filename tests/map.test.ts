import { afterEach, describe, expect, it, vi } from 'vitest';
import { MountainMap } from '../src/app/MountainMap';
import { Campaign } from '../src/campaign/Campaign';
import { LocalBook } from '../src/campaign/ScoreBook';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { buildSide, heightOn, MapProfile, MAP_LONG } from '../src/map/MapShape';
import { Room } from '../src/net/Room';
import { type HeliPeak, Progress } from '../src/progress/Progress';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';

describe('the mountain on the menu\'s map', () => {
  const world = campaignWorld(1337, true), profile = new MapProfile(world.spline);
  world.features.attach(new ChunkGenerator(world.spline, { seed: 1337, seam: world.shape }));
  const t = performance.now(), sides = [0, 1, 2, 3].map((n) => buildSide(world, profile, n, 60, 80));
  console.info(`map: ${(performance.now() - t).toFixed(0)} ms, trees ${sides.map((m) => m.trees.length / 4)}`);

  it('closes all round: neighbouring sides meet on their ridge', () => {
    for (let n = 0; n < 4; n++) {
      const a = sides[n]!, b = sides[(n + 1) % 4]!;
      for (let i = 0; i < a.rows; i++) for (let c = 0; c < 3; c++) {
        expect(Math.abs(a.at[(i * a.cols + a.cols - 1) * 3 + c]! - b.at[i * b.cols * 3 + c]!), `side ${n}, row ${i}`).toBeLessThan(2);
      }
    }
  });

  it('falls from the summit to the foot, and holds every place there is to go', () => {
    const at: number[] = [];
    for (const m of sides) expect(heightOn(m, 0, MAP_LONG * 0.95)).toBeLessThan(heightOn(m, 0, MAP_LONG * 0.2) - 1500);
    let above = Infinity;
    for (const p of [...world.features.peaks].sort((x, y) => x.s - y.s)) {
      profile.place(p.s, p.l, at);
      expect(at[1]).toBeLessThan(MAP_LONG * 0.97);
      expect(at[0]! / Math.max(1, at[1]!)).toBeGreaterThan(sides[0]!.left);
      expect(at[0]! / Math.max(1, at[1]!)).toBeLessThan(sides[0]!.right);
      const h = heightOn(sides[0]!, at[0]!, at[1]!);
      expect(h, p.name).toBeLessThan(above + 250);
      above = h;
    }
  });

  it('is the same for the same mountain', () => {
    expect(buildSide(world, profile, 2, 60, 80).at).toEqual(sides[2]!.at);
  });
});

describe('where to?', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const open = (level: number): { map: MountainMap; campaign: Campaign; gone: string[] } => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.useFakeTimers();
    const kept = new Map<string, string>([['sbx.progress.v1', JSON.stringify({ level })]]), store = { get: (k: string) => kept.get(k) ?? null, set: (k: string, v: string) => void kept.set(k, v) };
    const world = campaignWorld(1337, true), gone: string[] = [];
    const campaign: Campaign = new Campaign(new Room({} as ConstructorParameters<typeof Room>[0], 1337), new LocalBook(store), { say: () => {}, lift: () => {}, restart: () => void gone.push(`start ${campaign.current}`), ride: () => {}, result: () => {}, friendAt: () => 0, place: () => ({ s: 3000, l: 40 }), flying: () => false });
    const map = new MountainMap(world, 1337, true, campaign, new Progress(store, world.features.peaks), { rider: () => null, peak: (p: HeliPeak) => { campaign.leave(); gone.push(p.id); } });
    (map as unknown as { shown: boolean }).shown = true; // (its page is up)
    return { map, campaign, gone };
  };

  it('shows every track and peak on its side, with what opens the locked ones', () => {
    const { map } = open(2), spots = map.spots(), of = (id: string) => spots.find((s) => s.id === id)!;
    expect(map.sides.map(({ side }) => spots.filter((s) => s.side === side).length)).toEqual([7, 7, 8, 7]);
    expect([of('home').locked, of('tooth').locked, of('spines').locked]).toEqual(['', '', '']);
    expect(of('pillows').locked).toContain('8 km');
    expect(of('sunset-triple').locked).toBe('');
    expect(of('glow-pipe').locked).toContain('Big Air');
    expect(of('home').here).toBe(true);
  });

  it('goes to an open peak or track, and to no locked one', () => {
    const { map, campaign, gone } = open(1);
    expect(map.go('alaska')).toBe(false);
    expect(map.go('twin-lips')).toBe(true);
    vi.runAllTimers();
    expect(campaign.current).toBe('twin-lips');
    expect(map.go('tooth')).toBe(true);
    vi.runAllTimers();
    // (from the peak's own top, not on from where the mountain was left for the track)
    expect([campaign.current, campaign.startPoint(), gone]).toEqual([null, null, ['start twin-lips', 'tooth']]);
  });
});
