import { describe, expect, it } from 'vitest';
import { DEFAULT_SLIDE, SLIDE_SETTLE, SlabRelease, SwimMeter, type SlideTuning } from '../src/avalanche/SlabRelease';
import { makeSnowpack } from '../src/avalanche/Snowpack';
import type { Line } from '../src/avalanche/LineChoice';

const DT = 1 / 60;
/** The tuning before 2026-12-19: the debris topped out at 28 m/s and a straight rider outran it. */
const OLD: SlideTuning = { ...DEFAULT_SLIDE, v0: 4, accel: 5, vMax: 28, runout: 320 };
const line = {} as Line;

/** Ride at `speed` m/s, heading `angle` rad off the fall line, from a release 40 m in; how does it end? */
function ride(speed: number, angle = 0, tuning = DEFAULT_SLIDE): string {
  const slide = new SlabRelease(tuning);
  slide.armAt(line, makeSnowpack(1337, 4), 40);
  let s = 0, l = 0;
  for (let i = 0; i < 60 * 60 && slide.phase !== 'caught' && slide.phase !== 'escaped'; i++) {
    s += speed * Math.cos(angle) * DT;
    l += speed * Math.sin(angle) * DT;
    slide.update(DT, s, l);
  }
  return slide.escape ?? slide.phase;
}

/** Caught, swimming with input x(t) on the pad stick: buried or surfaced? */
function swimWith(x: (t: number) => number): string {
  const slide = new SlabRelease();
  slide.armAt(line, makeSnowpack(1337, 4), 1);
  let t = 0;
  while (slide.phase !== 'caught') slide.update(DT, 2, 0);
  const swim = new SwimMeter();
  while (slide.phase === 'caught') { t += DT; slide.update(DT, 2, 0, swim.stick(DT, x(t))); }
  return slide.phase;
}

describe('a slab you ride into', () => {
  it('outruns a rider straight down the fall line at normal speed (it used not to)', () => {
    const before = [20, 25, 30].map((v) => ride(v, 0, OLD));
    const after = [20, 25, 30].map((v) => ride(v));
    console.log('straight down at 20/25/30 m/s: before', before.join(','), '| after', after.join(','));
    expect(after).toEqual(['caught', 'caught', 'caught']);
  });

  it('cutting out hard to the flank still gets clear', () => {
    expect(ride(25, Math.PI / 4)).toBe('flank');
  });

  it('doing nothing in the debris ends buried; slow steering is no swim; fast side to side is', () => {
    expect(swimWith(() => 0)).toBe('buried');
    expect(swimWith((t) => 0.5 * Math.sin(t * Math.PI))).toBe('buried'); // ordinary carving on the stick
    expect(swimWith((t) => (Math.sin(t * 2 * Math.PI * 3) > 0 ? 1 : -1))).toBe('surfaced'); // full swings, 3 a second
  });

  it('hands: drifting is no swim, hard strokes are', () => {
    const run = (amp: number): string => {
      const slide = new SlabRelease();
      slide.armAt(line, makeSnowpack(1337, 4), 1);
      while (slide.phase !== 'caught') slide.update(DT, 2, 0);
      const swim = new SwimMeter();
      let t = 0;
      while (slide.phase === 'caught') {
        t += DT;
        const y = amp * Math.sin(t * 2 * Math.PI * 1.5);
        slide.update(DT, 2, 0, swim.hands(DT, { x: -0.3, y, z: 0 }, { x: 0.3, y: -y, z: 0 }));
      }
      return slide.phase;
    };
    expect(run(0.03)).toBe('buried');
    expect(run(0.35)).toBe('surfaced');
  });

  it('once out and settled the slide is over, so the next zone can go', () => {
    const slide = new SlabRelease();
    slide.armAt(line, makeSnowpack(1337, 4), 40);
    let s = 0, l = 0;
    while (slide.phase !== 'escaped') { s += 25 * DT * Math.SQRT1_2; l += 25 * DT * Math.SQRT1_2; slide.update(DT, s, l); }
    expect(slide.settled).toBe(false);
    for (let i = 0; i < SLIDE_SETTLE * 60 + 2; i++) slide.update(DT, s, l);
    expect(slide.settled).toBe(true);
  });
});
