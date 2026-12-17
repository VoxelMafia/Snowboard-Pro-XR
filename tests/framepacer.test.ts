import { describe, expect, it } from 'vitest';
import { FramePacer } from '../src/vr/FramePacer';

const run = (p: FramePacer, fps: number, seconds: number): void => { for (let i = 0; i < fps * seconds; i++) p.update(1 / fps); };

describe('FramePacer', () => {
  it('leaves a headset that holds its rate alone', () => {
    const p = new FramePacer(90);
    run(p, 90, 20);
    expect(p.scale).toBe(1);
    expect(p.dropped).toBe(0);
    expect(p.hitches).toBe(0);
  });

  it('renders fewer pixels while frames come late, down to the floor, then asks for a lower rate', () => {
    const p = new FramePacer(90);
    run(p, 45, 1);
    expect(p.scale).toBeLessThan(1);
    expect(p.dropped).toBeGreaterThan(30);
    run(p, 45, 8);
    expect(p.scale).toBeCloseTo(0.6, 5);
    expect(p.wantsLowerRate).toBe(true);
    expect(p.droppedLastSecond).toBeGreaterThan(30);
  });

  it('brings the sharpness back once frames are on time again', () => {
    const p = new FramePacer(90);
    run(p, 45, 2);
    const low = p.scale;
    run(p, 90, 60);
    expect(low).toBeLessThan(0.8);
    expect(p.scale).toBe(1);
  });

  it('waits longer before trying again when a step back up brought the drops back', () => {
    const p = new FramePacer(90);
    run(p, 45, 1); // down
    let raises = 0;
    // Each time the size rises, the next second is late again.
    for (let t = 0; t < 120; t++) {
      const s = p.scale;
      run(p, 90, 1);
      if (p.scale > s) { raises++; run(p, 45, 1); }
    }
    expect(raises).toBeLessThan(10); // without the back-off it would try about 24 times
  });

  it('counts one long stall as a hitch, not as load', () => {
    const p = new FramePacer(90);
    run(p, 90, 2);
    p.update(0.2);
    run(p, 90, 2);
    expect(p.hitches).toBe(1);
    expect(p.dropped).toBe(0);
    expect(p.scale).toBe(1);
  });

  it('judges late frames against the new rate after a change to 72 Hz', () => {
    const p = new FramePacer(90);
    p.reset(72, true);
    run(p, 72, 10);
    expect(p.dropped).toBe(0);
  });
});
