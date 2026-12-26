import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as THREE from 'three';
import { FramePace } from '../src/render/FramePace';

/** A phone: its screen, what a frame costs its processor (ms) and its graphics chip (ms, fixed and per million pixels), and its display. */
interface Phone { w: number; h: number; dpr: number; cpu: number; gpu: number; perMpx: number; hz: number }
const REDMI: Phone = { w: 873, h: 393, dpr: 2.75, cpu: 5, gpu: 2, perMpx: 10, hz: 60 };

let store: Record<string, string>;
let now = 0;

function start(phone: Phone, asked: string | null = null) {
  vi.stubGlobal('innerWidth', phone.w); vi.stubGlobal('innerHeight', phone.h); vi.stubGlobal('devicePixelRatio', phone.dpr);
  let ratio = 1, steps = 0;
  const pace = new FramePace({ setPixelRatio: (r: number) => { if (r !== ratio) steps++; ratio = r; } } as unknown as THREE.WebGLRenderer, () => undefined, asked);
  const ride = (seconds: number, now2: Partial<Phone> = {}, hitchEvery = 0): number => {
    const p = { ...phone, ...now2 }, end = now + seconds * 1000;
    let frames = 0, hitch = now + hitchEvery * 1000;
    while (now < end) {
      let ms = Math.max(1000 / p.hz, p.cpu, p.gpu + p.perMpx * (p.w * p.h * ratio * ratio) / 1e6);
      if (hitchEvery && now >= hitch) { ms = 400; hitch += hitchEvery * 1000; }
      now += ms; frames++;
      pace.frame(now, true);
    }
    return frames / seconds;
  };
  return { pace, ride, get ratio() { return ratio; }, get steps() { return steps; } };
}

beforeEach(() => {
  store = {}; now = 1000;
  vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } });
});
afterEach(() => vi.unstubAllGlobals());

describe('FramePace', () => {
  it('starts sharper than the page and climbs to two pixels per point on a phone that can', () => {
    const p = start(REDMI);
    expect(p.ratio).toBeGreaterThan(1.4);
    p.ride(30);
    expect(p.ratio).toBe(2);
    expect(p.steps).toBeLessThan(5);
  });

  it('gives resolution away on a slow graphics chip until the ride is smooth, soon, and remembers it', () => {
    const slow = { ...REDMI, perMpx: 40 };
    const p = start(slow);
    p.ride(9);
    expect(p.ratio).toBeLessThan(1.3);
    expect(p.ride(10)).toBeGreaterThan(45);
    expect(start(slow).ratio).toBe(p.ratio);
  });

  it('gets coarser than the page only where the ride is really slow', () => {
    // 40 frames at one pixel per point: bearable, and stays there.
    const p = start({ ...REDMI, gpu: 0, perMpx: 1000 / 40 / 0.3431 });
    p.ride(40);
    expect(p.ratio).toBe(1);
    const worse = start({ ...REDMI, gpu: 0, perMpx: 1000 / 25 / 0.3431 });
    worse.ride(40);
    expect(worse.ratio).toBeLessThan(1);
  });

  it('keeps the picture sharp where something else holds the frames up', () => {
    for (const held of [{ cpu: 33 }, { hz: 30 }]) {
      store = {};
      const p = start({ ...REDMI, ...held });
      let blurry = 0;
      for (let i = 0; i < 120; i++) { p.ride(1); if (p.ratio < 1.4) blurry++; }
      expect(p.ratio).toBeGreaterThan(1.4);
      expect(blurry).toBeLessThan(20);
      expect(start({ ...REDMI, ...held }).ratio).toBeGreaterThan(1.4);
    }
  });

  it('single hitches do not cost sharpness', () => {
    const p = start(REDMI);
    p.ride(60, {}, 2);
    expect(p.ratio).toBe(2);
  });

  it('a busy start costs little sharpness, and not for long', () => {
    const p = start(REDMI);
    p.ride(8, { cpu: 40 });
    p.ride(25);
    expect(p.ratio).toBe(2);
  });

  it('comes back from one slow minute in the same visit', () => {
    const p = start(REDMI);
    p.ride(30);
    p.ride(60, { perMpx: 45 });
    expect(p.ratio).toBeLessThan(1.3);
    p.ride(120);
    expect(p.ratio).toBe(2);
  });

  it('does not hunt up and down at the edge of what the phone can do', () => {
    const p = start({ ...REDMI, perMpx: 18 });
    p.ride(600);
    expect(p.steps).toBeLessThan(16);
  });

  it('never draws more than the screen has, nor a tablet as sharp as a phone', () => {
    expect(start({ ...REDMI, dpr: 1.5 }, '0').ratio).toBe(1.5);
    const tablet = start({ ...REDMI, w: 1366, h: 1024 }, '0').ratio;
    expect(tablet).toBeGreaterThanOrEqual(1);
    expect(tablet * tablet * 1366 * 1024).toBeLessThan(1_750_000);
  });

  it('holds a step asked for by hand', () => {
    const p = start({ ...REDMI, perMpx: 60 }, '1');
    p.ride(20);
    expect(p.pace.level).toBe(1);
    expect(store).toEqual({});
  });
});
