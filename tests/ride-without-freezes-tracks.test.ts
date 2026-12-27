import { describe, expect, it } from 'vitest';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { ride } from './freezeRide';

describe('drawing never makes ground', () => {
  // Three of the campaign's tracks, one of each kind of ground; all 21 with ALL_TRACKS=1 (a quarter of an hour).
  const all = !!(globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env.ALL_TRACKS;
  it.each(TRACKS.flatMap((d, n) => (all || ['sunset-triple', 'skylight', 'canyon-race'].includes(d.id) ? [[d.id, n] as const] : [])))('down the track %s', (_, n) => {
    const t = trackNo(n)!;
    for (const mountain of [false, true]) expect(ride(1337, (s) => t.centre + t.mid[Math.min(t.count - 1, Math.max(0, Math.round(s - t.from)))]!, t.start, t.finish, 33, 25, 110, 20, mountain), mountain ? 'on the giant mountain' : 'on the plain slope').toEqual([]);
  });
});
