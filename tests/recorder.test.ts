import { describe, expect, it } from 'vitest';
import { BodyInput } from '../src/vr/BodyInput';
import { RIDE_FIELDS, RideRecorder, decodeRide } from '../src/vr/RideRecorder';

describe('ride recorder', () => {
  it('keeps the last frames, and the file reads back exactly', () => {
    const rec = new RideRecorder(1, 90); // one second
    const input = new BodyInput();
    input.tune.reset();
    const state = { travelYaw: 0.1, boardYaw: 0.2, frameYaw: 0.3, forwardSign: 1, slip: 0.05, lateralSpeed: -0.4, speed: 12, grounded: true };
    for (let i = 0; i < 200; i++) {
      input.body.head.x = i * 0.001;
      input.body.left = i % 2 ? { x: 0.3, y: 1, z: 0 } : null;
      state.speed = i;
      rec.push(1 / 90, input, state);
    }
    expect(rec.frames).toBe(90);
    const file = decodeRide(rec.encode(input, 'test'));
    expect(file.header.frames).toBe(90);
    expect(file.header.fields).toEqual([...RIDE_FIELDS]);
    expect((file.header.tune as { dead: number }).dead).toBe(0.15);
    const w = file.width, col = (name: string) => RIDE_FIELDS.indexOf(name as never);
    // Oldest kept frame is number 110, newest 199.
    expect(file.frames[col('speed')]).toBe(110);
    expect(file.frames[89 * w + col('speed')]).toBe(199);
    expect(file.frames[89 * w + col('hx')]).toBeCloseTo(0.199, 5);
    expect(file.frames[89 * w + col('lx')]).toBeCloseTo(0.3, 6);
    expect(Number.isNaN(file.frames[88 * w + col('lx')]!)).toBe(true); // hand not tracked that frame
    expect(rec.duration).toBeCloseTo(89 / 90, 3);
    // Two minutes of riding stay well under 2 MB.
    expect(90 * 120 * RIDE_FIELDS.length * 4).toBeLessThan(2e6);
  });
});
