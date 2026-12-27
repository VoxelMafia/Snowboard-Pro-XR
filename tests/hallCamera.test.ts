import { describe, expect, it } from 'vitest';
import { read } from '../src/terrain/halls/Cave';
import { HEART } from '../src/terrain/halls/Heart';
import { hallWorld } from './hallRider';
import { watchCamera } from './watchCamera';

/** The chase camera through the Heart, looked at 60 times a second: every way, slow and fast, straight down it and weaving. */
const w = hallWorld(), last = HEART.ways.length - 1;
/** Speed, way in, way out, and metres of weaving about it. The late ones cross over only between the pillars. */
const rides = [...HEART.ways.flatMap((_, k) => [[18, k, k, 4], [33, k, k, 0]] as const), [33, 0, 1, 0], [33, 1, last, 0], [18, last, 1, 0], [18, 1, 0, 0]] as const;

/** Up into the gallery, and out of it where? By a window, or off its end into the second hall. */
const up = HEART.gallery!, leave = [up.windows[0]!.from + 8, up.windows[1]!.from + 6, up.lane.to];
const high = [18, 33].flatMap((v) => leave.map((u) => [v, 0, 0, 0, u] as const));

describe('camera in the Heart', () => {
  it.each([...rides.map((r) => [...r, 0] as const), ...high])('at %i m/s toward way %i, out by %i, weaving %i m, in the gallery to %i: in the air, the rider in the picture, no hop', (v, from, to, weave, off) => {
    const lane = (k: number, u: number): number => read(HEART.ways[k]!.lane.c, u);
    const line = (u: number): number => u > 78 && u < off ? read(up.lane.c, u) : lane(u < 100 ? 0 : u < 200 ? from : to, u) + weave * Math.sin(u / 14);
    expect(watchCamera(w, HEART, v, line)).toBe(HEART.ways[to]!.name);
  }, 60_000);
});
