import { describe, expect, it, vi } from 'vitest';
import { BodyInput } from '../src/vr/BodyInput';
import { RIDE_FIELDS, RideRecorder, decodeRide } from '../src/vr/RideRecorder';
import { replayRide } from '../src/vr/RideReplay';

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

  it('a recorded ride can be run through the steering again, with other tuning, and measured', () => {
    // A standing regular rider (chest to -Z, nose to -X) rides 12 s: looks down the line, sways a
    // little, looks left for two seconds, takes one air with a half turn; one controller is lost
    // for a while and reported at the room's origin, the way a headset does it.
    const rec = new RideRecorder(20, 72);
    const input = new BodyInput();
    input.tune.reset();
    input.seated = false;
    const DEG = Math.PI / 180, dt = 1 / 72;
    const at = (yaw: number) => { input.body.head.fx = -Math.sin(yaw); input.body.head.fz = -Math.cos(yaw); };
    at(55 * DEG);
    input.calibrateSteering();
    const line = input.lineYaw;
    for (let i = 0; i < 12 * 72; i++) {
      const t = i * dt, air = t > 8 && t < 9.2, turn = smooth((t - 8) / 0.7) * Math.PI;
      at(line + (t > 3 && t < 5 ? 25 * DEG : 0) + (air ? turn : 0));
      input.body.head.x = 0.02 * Math.sin(t * 7);
      input.body.head.y = 1.7;
      const a = Math.PI / 2 + (t > 8 ? turn : 0);
      const lead = { x: -Math.sin(a) * 0.3, y: 1.2, z: -Math.cos(a) * 0.3 };
      input.body.left = t > 6 && t < 7 ? { x: 0, y: 1.7, z: 0 } : lead;
      input.body.right = { x: -lead.x, y: 1.2, z: -lead.z };
      const view = input.viewYaw;
      input.onFrame(dt, view, 1, 0, 0, view, 12, 0, !air);
      rec.push(dt, input, { travelYaw: view, boardYaw: view, frameYaw: 0, forwardSign: 1, slip: 0, lateralSpeed: 0, speed: 12, grounded: !air });
    }
    const bytes = rec.encode(input, 'synthetic');
    const now = replayRide(bytes).stats;
    expect(now.frames).toBe(12 * 72);
    expect(now.riding).toBeGreaterThan(10);
    expect(now.air).toBeCloseTo(0.1, 1);
    expect(now.placeholders).toBeGreaterThan(0.03); // the lost controller is seen for what it is
    expect(now.matchesRecording).toBeGreaterThan(0.95); // same code, same movement: same steering
    expect(now.airEdge).toBeLessThan(0.1); // flat in the air
    expect(now.airTurn).toBeGreaterThan(150); // the half turn
    expect(now.spins).toBe(1);
    expect(now.braking).toBeLessThan(0.02);
    expect(now.wiggle).toBeLessThan(0.12);
    // Other tuning reads the same movement differently: with the look switched off, the two
    // seconds of looking left steer nothing.
    const blind = replayRide(bytes, { gaze: 0 }).stats;
    expect(blind.matchesRecording).toBeLessThan(0.5);
  });
});

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

it('shows its save button after VR for a minute, not for good', () => {
  vi.useFakeTimers();
  const button = { style: { display: 'none' }, textContent: '' };
  vi.stubGlobal('document', { body: { appendChild() {} }, createElement: () => button });
  try {
    const r = new RideRecorder();
    r.attach({} as never);
    (r as unknown as { count: number }).count = 5;
    r.sessionEnded();
    expect(button.style.display).toBe('block');
    vi.advanceTimersByTime(61000);
    expect(button.style.display).toBe('none');
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
