import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DAY_LENGTH, DayCycle, PHASES } from '../src/living/DayCycle';
import { Sluff } from '../src/living/Sluff';
import { TrackMemory, decode, encode } from '../src/living/TrackMemory';
import { Reactions } from '../src/living/Reactions';
import type { Ground, GroundSample } from '../src/terrain/Ground';

/** A plane falling toward -z at `deg` degrees, flattening to `flatDeg` below z = -runout, with a drop of `cliff` m at z = -cliffAt. */
function slope(deg: number, flatDeg = deg, runout = Infinity, cliffAt = Infinity, cliff = 0): Ground {
  const t = Math.tan((deg * Math.PI) / 180), tf = Math.tan((flatDeg * Math.PI) / 180);
  return {
    sample(_x: number, z: number, out: GroundSample): GroundSample {
      const d = -z;
      const steep = d < runout;
      out.height = steep ? -d * t : -runout * t - (d - runout) * tf;
      if (d > cliffAt) out.height -= cliff;
      const k = steep ? t : tf;
      out.normal.set(0, 1, -k).normalize();
      out.surface = 'powder';
      return out;
    },
  };
}
const N38 = [0, Math.cos(0.663), -Math.sin(0.663)] as const;

function run(sl: Sluff, seconds: number, x = 100, z = -60): void {
  for (let t = 0; t < seconds; t += 1 / 60) sl.update(1 / 60, null, x, z, 0, 0, true);
}

describe('day cycle', () => {
  it('starts and ends in the same morning and names the hours', () => {
    const d = new DayCycle(null);
    d.ride(0);
    const first = Array.from(d.now);
    d.ride(DAY_LENGTH);
    expect(Array.from(d.now)).toEqual(first);
    expect(d.hour).toBe('morning');
    d.ride(DAY_LENGTH * 0.16);
    expect(d.hour).toBe('midday');
    expect(d.get('elev')).toBeGreaterThan(0.9);
    d.ride(DAY_LENGTH * 0.75);
    expect(d.night).toBe(1);
    // A bright moon: the direct light at night is at least a quarter of the golden-hour sun.
    expect(d.get('sunI')).toBeGreaterThan(0.9);
  });
  it('never jumps: a metre of riding changes no value by more than a hair', () => {
    const d = new DayCycle(null), was = new Float32Array(d.now.length);
    let worst = 0;
    for (let m = 0; m <= DAY_LENGTH; m += 1) {
      d.ride(m);
      if (m > 0) for (let i = 0; i < was.length; i++) worst = Math.max(worst, Math.abs(d.now[i]! - was[i]!));
      was.set(d.now);
    }
    expect(worst).toBeLessThan(0.006);
  });
  it('every look has every value', () => {
    const n = new DayCycle(null).now.length;
    for (const p of PHASES) {
      expect(p.look.length).toBe(n);
      for (const v of p.look) expect(v).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('sluff', () => {
  it('a hard turn on a steep face sets snow running; it reaches a real sluff pace and no more', () => {
    const sl = new Sluff(slope(38), 32, 0.2);
    for (let i = 0; i < 60; i++) sl.feed(1 / 60, 0, 0, 8, -6, 0.9, ...N38);
    run(sl, 0.1);
    expect(sl.count).toBeGreaterThan(1);
    run(sl, 8);
    let fastest = 0;
    const p = new Vector3();
    for (let i = 0; i < 32; i++) if (sl.at(i, p)) { fastest = Math.max(fastest, sl.speedOf(i)); expect(p.z).toBeLessThan(-20); }
    expect(fastest).toBeGreaterThan(7);
    expect(fastest).toBeLessThan(16);
  });
  it('no sluff from a gentle turn or on a mellow slope', () => {
    const sl = new Sluff(slope(24), 32, 0.2);
    for (let i = 0; i < 120; i++) sl.feed(1 / 60, 0, 0, 8, -6, 1, 0, Math.cos(0.419), -Math.sin(0.419));
    run(sl, 0.1);
    expect(sl.count).toBe(0);
    const steep = new Sluff(slope(38), 32, 0.2);
    for (let i = 0; i < 120; i++) steep.feed(1 / 60, 0, 0, 8, -6, 0.1, ...N38);
    run(steep, 0.1);
    expect(steep.count).toBe(0);
  });
  it('stops where the slope eases', () => {
    const sl = new Sluff(slope(38, 12, 60), 32, 0.2);
    for (let i = 0; i < 60; i++) sl.feed(1 / 60, 0, 0, 8, -6, 0.9, ...N38);
    run(sl, 40);
    expect(sl.count).toBe(0);
  });
  it('pours off a cliff and runs on below', () => {
    const g = slope(38, 38, Infinity, 30, 12);
    const sl = new Sluff(g, 32, 0.2);
    for (let i = 0; i < 60; i++) sl.feed(1 / 60, 0, 0, 8, -6, 0.9, ...N38);
    run(sl, 9);
    const p = new Vector3(), gs: GroundSample = { height: 0, normal: new Vector3(), surface: 'powder' };
    let below = 0;
    for (let i = 0; i < 32; i++) if (sl.at(i, p) && -p.z > 45) { below++; expect(Math.abs(p.y - g.sample(p.x, p.z, gs).height)).toBeLessThan(1.5); }
    expect(below).toBeGreaterThan(0);
  });
  it('catches a rider standing in its path, pushes downhill, and is felt coming', () => {
    const sl = new Sluff(slope(38), 32, 0.2);
    for (let i = 0; i < 90; i++) sl.feed(1 / 60, 0, 0, 8, -6, 1, ...N38);
    let pushed = 0, felt = 0;
    for (let t = 0; t < 12; t += 1 / 60) {
      sl.update(1 / 60, null, 4.5, -40, 0, 0, true);
      if (sl.push.z < -0.5) pushed++;
      if (sl.chasing > 0.1) felt++;
      expect(Math.hypot(sl.push.x, sl.push.z)).toBeLessThanOrEqual(6.001);
    }
    expect(felt).toBeGreaterThan(10);
    expect(pushed).toBeGreaterThan(0);
  });
});

describe('track memory', () => {
  const store = (): { get(k: string): string | null; set(k: string, v: string): void } => {
    const m = new Map<string, string>();
    return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) };
  };
  it('a stored line comes back within 5 cm', () => {
    const n = 500, l = new Float32Array(n), down = new Uint8Array(n);
    for (let i = 0; i < n; i++) { l[i] = Math.sin(i * 0.1) * 30 - 200; down[i] = i % 50 < 45 ? 1 : 0; }
    const back = decode(encode([{ s0: 212, n, l, down }]))[0]!;
    expect(back.n).toBe(n);
    for (let i = 0; i < n; i++) { expect(Math.abs(back.l[i]! - l[i]!)).toBeLessThan(0.051); expect(back.down[i]).toBe(down[i]); }
  });
  it('remembers the last three runs, newest first, and lays them ahead of the rider', () => {
    const st = store(), mem = new TrackMemory(st);
    for (let runNo = 0; runNo < 4; runNo++) {
      mem.begin('peak');
      expect(mem.lines.length).toBe(Math.min(3, runNo));
      for (let s = 200; s < 900; s += 0.7) mem.record(s, runNo * 10 + Math.sin(s * 0.05) * 5, true);
      mem.keep();
      mem.keep(); // (page hidden, then the run ends: still one line)
    }
    mem.begin('peak');
    expect(mem.lines.length).toBe(3);
    expect(mem.lines[0]!.l[100]!).toBeGreaterThan(20); // the newest run rode at lateral ~30
    const marks: number[][] = [];
    const flat = (s: number, l: number, out: Float64Array): Float64Array => { out[0] = l; out[1] = -s; return out; };
    for (let s = 300; s < 400; s += 0.25) mem.feed(s, flat, (x0, z0, x1, z1, half, depth) => marks.push([x0, z0, x1, z1, half, depth]));
    expect(marks.length).toBeGreaterThan(60);
    // Older lines are shallower and wider.
    expect(new Set(marks.map((m) => m[5]!)).size).toBe(3);
    for (const m of marks) { expect(-m[1]!).toBeGreaterThan(270); expect(-m[3]!).toBeLessThan(450); }
    // Riding on lays every stretch once.
    const before = mem.laid;
    for (let s = 400; s < 500; s += 0.25) mem.feed(s, flat, () => undefined);
    expect(mem.laid - before).toBeLessThan((3 * 100) / 4 + 9);
  });
  it('another start has its own tracks', () => {
    const st = store(), mem = new TrackMemory(st);
    mem.begin('a');
    for (let s = 200; s < 400; s += 1) mem.record(s, 0, true);
    mem.keep();
    mem.begin('b');
    expect(mem.lines.length).toBe(0);
  });
});

describe('reactions', () => {
  const puffs = { clumps: 0, soft: 0, puff(): void { this.soft++; }, clump(): void { this.clumps++; } };
  const trees = [{ s: 300, l: 5, r: 0.4, scale: 1 }, { s: 330, l: -3, r: 0.4, scale: 1.2 }];
  const pillows = [{ kind: 'pillows', s: 395, length: 12, lateral: 0, width: 10 }];
  const world = {
    toWorldXZ: (s: number, l: number, out: Float64Array): Float64Array => { out[0] = l; out[1] = -s; return out; },
    ground: slope(35),
    features: {
      sectionLength: 260, bandOf: (): number => 0, trees: (): typeof trees => trees,
      featuresIn: (s0: number, s1: number): typeof pillows => (s1 > 395 && s0 < 407 ? pillows : []),
    },
  };
  it('a tree lets go once when the rider brushes past, and not from far away', () => {
    const r = new Reactions(world as never, puffs as never, false);
    r.pass(300, 12, 12);
    expect(r.dumps).toBe(0);
    r.pass(299, 6, 12);
    expect(r.dumps).toBe(1);
    expect(r.dumped).toBeGreaterThan(0);
    expect(puffs.clumps).toBeGreaterThan(5);
    r.pass(300, 6, 12);
    expect(r.dumps).toBe(1);
    expect(r.dumped).toBe(0);
    r.pass(330, -2, 2); // creeping past: nothing
    expect(r.dumps).toBe(1);
  });
  it('a hard landing shakes the trees around it and puffs a pillow', () => {
    const r = new Reactions(world as never, puffs as never, false);
    r.land(327, 2, 11, 0, -10);
    expect(r.dumps).toBe(1);
    r.land(400, 1, 9, 0, -10);
    expect(r.poofs).toBe(1);
    r.land(600, 1, 2, 0, -10);
    expect(r.poofs).toBe(1);
  });
});
