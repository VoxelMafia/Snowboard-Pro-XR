import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { Doing, PACKET, pack, still, unpack } from '../src/net/Motion';
import { SledInput } from '../src/sled/SledInput';
import { sledLook } from '../src/sled/SledFleet';
import { SledPark } from '../src/sled/SledPark';
import type { MountainWorld } from '../src/sled/SledWorld';
import type { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import type { SlopeSpline } from '../src/terrain/SlopeSpline';

/** A plain mountain: s runs along -z, l along x, 0.2 down for each metre on; trees at l > 20 in the piste's own lane. */
const world: MountainWorld = {
  inTunnel: false, laid: () => true, ready: () => true, ahead: () => undefined,
  height: (_x, z) => z * 0.2, solid: () => false, loose: () => 1, walls: () => undefined,
};
const spline = { toWorldXZ: (s: number, l: number, out: Float64Array) => { out[0] = l; out[1] = -s; return out; }, heading: () => 0 } as unknown as SlopeSpline;
const features = {
  bandOf: (l: number) => Math.round(l / 200), bandCenter: (b: number) => b * 200, isFreeride: (b: number) => b !== 0,
  corridorCenter: () => 0, corridorHalf: () => 12, nearFeature: (s: number) => s % 300 < 60, inLiftLine: () => false, waterAt: () => 0,
  tunnels: { onSystem: () => false }, iceAt: () => 0, rockFaceAt: () => 0, solidAt: (x: number) => (x > 20 && x < 100 ? 'tree' : null),
} as unknown as FeaturePlacer;
const ride = (p: SledPark, l: number, to: number, each?: (s: number) => void): void => { for (let s = 0; s < to; s += 0.4) { p.update(s, l, l, -s); each?.(s); } };
const own = (p: SledPark): string[] => p.all.slice(0, 9).filter((o) => o.here).map((o) => `${o.at.x.toFixed(1)} ${o.at.z.toFixed(1)}`).sort();

describe('snowmobiles standing on the mountain', () => {
  it('stand in the same places for everybody, off the piste, clear of jumps and trees, and never turn up close by', () => {
    const seen = new Map<number, Set<string>>();
    for (const l of [0, 6]) {
      const p = new SledPark(world, features, spline, 7), all = new Set<string>(), was = p.all.map(() => false);
      p.begin(0, l);
      ride(p, l, 3000, (s) => p.all.slice(0, 9).forEach((o, i) => {
        const off = Math.hypot(o.at.x - l, o.at.z + s);
        if (o.here && !was[i]) { expect(off).toBeGreaterThan(120); all.add(`${o.at.x.toFixed(1)} ${o.at.z.toFixed(1)}`); }
        if (!o.here && was[i]) expect(off).toBeGreaterThan(400);
        was[i] = o.here;
      }));
      seen.set(l, all);
      for (const at of all) {
        const [x, z] = at.split(' ').map(Number) as [number, number];
        if (Math.abs(x) < 100) { expect(Math.abs(x)).toBeGreaterThan(12); expect(x).toBeLessThan(20); }
        expect(-z % 300).toBeGreaterThanOrEqual(60);
      }
    }
    expect(seen.get(0)!.size).toBeGreaterThan(5);
    expect([...seen.get(6)!].sort()).toEqual([...seen.get(0)!].sort());
  });

  it('puts one by the start, which is gone once it is taken and back on the next run', () => {
    const p = new SledPark(world, features, spline, 7);
    p.begin(100, 0);
    p.update(100, 0, 0, -100);
    const o = p.all[9]!;
    expect(o.here).toBe(true);
    expect(Math.hypot(o.at.x, o.at.z + 100)).toBeGreaterThan(12.5);
    expect(o.at.y).toBeCloseTo(o.at.z * 0.2, 1);
    expect(p.nearest(o.at.x + 3, o.at.y, o.at.z, 5)).toBe(o);
    expect(p.hits(o.at.x, o.at.z, 0.3)).toBe(true);
    p.take(o);
    expect(p.hits(o.at.x, o.at.z, 0.3)).toBe(false);
    for (let i = 0; i < 50; i++) p.update(100, 0, 0, -100);
    expect(o.here).toBe(false);
    const left = p.leave(99, new Vector3(5, -20, -100), new Quaternion(), 0, sledLook(2));
    expect(left.here).toBe(true);
    p.begin(100, 0);
    p.update(100, 0, 0, -100);
    expect([o.here, left.here]).toEqual([true, false]);
  });

  it('one that was taken stays away for the run, and those left lie where they were left until far away', () => {
    const p = new SledPark(world, features, spline, 7);
    p.begin(NaN, 0);
    ride(p, 0, 400);
    const o = p.all.slice(0, 9).find((a) => a.here && -a.at.z > 500)!, at = `${o.at.x.toFixed(1)} ${o.at.z.toFixed(1)}`;
    p.take(o);
    ride(p, 0, 420);
    expect(own(p)).not.toContain(at);
    const left = p.leave(3, new Vector3(0, -80, -400), new Quaternion(), 0, sledLook(1));
    for (let s = 420; s < 1250; s += 0.4) p.update(s, 0, 0, -s);
    expect(left.here).toBe(true);
    for (let s = 1250; s < 1400; s += 0.4) p.update(s, 0, 0, -s);
    expect(left.here).toBe(false);
  });
});

describe('driving over the wire and by hand', () => {
  it('is told to the friends', () => {
    const m = still(), out = still(), v = new DataView(new ArrayBuffer(PACKET));
    Object.assign(m, { x: 10, y: 20, z: 30, doing: Doing.Sledding, edge: -0.5, crouch: 0.4, grab: 5, slide: true });
    pack(m, 77, v);
    expect(unpack(v, out)).toBe(77);
    expect([out.doing, out.grab, out.slide]).toEqual([Doing.Sledding, 5, true]);
    expect(out.edge).toBeCloseTo(-0.5, 1);
    v.setUint8(1, 9);
    expect(unpack(v, out)).toBeNaN();
  });

  it('keys drive and steer, the look steers when no key does', () => {
    const i = new SledInput(), down = (...k: string[]) => (c: string): boolean => k.includes(c);
    i.flat(down('KeyW', 'KeyA'), -0.5);
    expect(i.hands).toMatchObject({ gas: 1, brake: 0, steer: 1 });
    i.flat(down('ArrowDown'), -0.5);
    expect(i.hands).toMatchObject({ gas: 0, brake: 1 });
    expect(i.hands.steer).toBeLessThan(-0.5);
  });

  it('bare hands: it goes ahead by itself, a look at the snow stops it and never backs it up', () => {
    const i = new SledInput(), none = { inputSources: [] } as unknown as XRSession;
    i.headset(none, 0.05, 0, 5);
    expect(i.device).toBe('barehands');
    expect(i.hands.gas).toBeGreaterThan(0.3);
    expect(i.hands.steer).toBeCloseTo(0);
    i.headset(none, 0.6, -0.8, 5);
    expect(i.hands).toMatchObject({ gas: 0, brake: 0.7 });
    expect(i.hands.steer).toBeGreaterThan(0.2);
    i.headset(none, 0, -0.8, 0.1);
    expect(i.hands).toMatchObject({ gas: 0, brake: 0 });
  });
});
