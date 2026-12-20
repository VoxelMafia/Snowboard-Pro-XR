import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { getUpSpot, openRun } from '../src/flow/GetUp';
import { DreamPolicy, type FlagStore } from '../src/flow/DreamPolicy';
import { coastTime, findDreamSpot } from '../src/flow/DreamSpot';
import { distanceRidden, RunFlow, type FlowSignals } from '../src/flow/RunFlow';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { BAND, FeaturePlacer, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

const DT = 1 / 120;
function harness() {
  const calls: string[] = [];
  const sig: FlowSignals = { crashed: false, settled: false, crashTime: 0, holding: false };
  const flow = new RunFlow({
    startDream: () => { calls.push('dream'); sig.crashed = false; sig.holding = false; },
    startSummit: () => { calls.push('summit'); sig.crashed = sig.settled = false; sig.crashTime = 0; sig.holding = true; },
    getUp: () => { calls.push('up'); sig.crashed = sig.settled = false; sig.crashTime = 0; },
    showResult: () => calls.push('result'),
  });
  const run = (seconds: number): void => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      if (sig.crashed) sig.crashTime += DT;
      flow.update(DT, sig);
    }
  };
  return { flow, sig, calls, run };
}
const memory = (): FlagStore => {
  const m = new Map<string, string>();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) };
};

describe('RunFlow', () => {
  it('a dream crash is not a failure: it whites out and wakes on the summit', () => {
    const { flow, sig, calls, run } = harness();
    flow.begin(true);
    expect(flow.state).toBe('dream');
    expect(flow.veil).toBe(1); // opens out of white
    run(3);
    expect(flow.veil).toBe(0);
    sig.crashed = true;
    run(0.1);
    expect(flow.state).toBe('transition');
    expect(flow.dreaming).toBe(true);
    run(1);
    expect(flow.state).toBe('hold');
    expect(flow.dreamEnd).toBe('crash');
    expect(calls).toEqual(['dream', 'summit']); // never a result card
    expect(flow.veil).toBeGreaterThan(0.8); // the summit appears out of the white
    run(2);
    expect(flow.veil).toBe(0);
  });

  it('the dream ends by itself after about a minute', () => {
    const { flow, calls, run } = harness();
    flow.begin(true);
    run(59.5);
    expect(flow.state).toBe('dream');
    run(2);
    expect(flow.state).toBe('hold');
    expect(flow.dreamEnd).toBe('time');
    expect(calls).toEqual(['dream', 'summit']);
  });

  it('skip leaves the dream quickly; restart does nothing while dreaming', () => {
    const { flow, run } = harness();
    flow.begin(true);
    run(5);
    expect(flow.restart()).toBe(false);
    expect(flow.skip()).toBe(true);
    expect(flow.skip()).toBe(false);
    run(0.5);
    expect(flow.state).toBe('hold');
    expect(flow.dreamEnd).toBe('skip');
  });

  it('the real run: hold, drop in, burial plays out, result, restart to the summit', () => {
    const { flow, sig, calls, run } = harness();
    flow.begin(false);
    expect(flow.state).toBe('hold');
    expect(flow.veil).toBe(0);
    run(2);
    expect(flow.state).toBe('hold');
    sig.holding = false;
    run(0.1);
    expect(flow.state).toBe('run');
    sig.crashed = sig.fatal = true;
    run(0.5);
    expect(flow.state).toBe('crash');
    run(2); // still sliding
    expect(flow.state).toBe('crash');
    sig.settled = true;
    run(0.1);
    expect(flow.state).toBe('result');
    expect(calls).toEqual(['summit', 'result']);
    run(5);
    expect(calls).toEqual(['summit', 'result']); // shown once
    expect(flow.restart()).toBe(true);
    expect(flow.state).toBe('hold');
    expect(calls).toEqual(['summit', 'result', 'summit']);
  });

  it('a rider who never stops sliding still gets the result of a fatal fall, and can restart mid-fall', () => {
    const { flow, sig, run } = harness();
    flow.begin(false);
    sig.holding = false;
    sig.crashed = sig.fatal = true;
    run(3);
    expect(flow.state).toBe('crash');
    run(3.5);
    expect(flow.state).toBe('result');
    flow.restart();
    sig.holding = false; sig.crashed = true;
    run(1);
    expect(flow.restart()).toBe(true);
    expect(flow.state).toBe('hold');
  });
});

describe('getting up after a fall', () => {
  it('waits for the body to lie still, then takes about a second, with no card, and the run goes on', () => {
    const { flow, sig, calls, run } = harness();
    flow.begin(false);
    sig.holding = false;
    run(1);
    sig.crashed = true;
    run(2);
    expect(flow.state).toBe('crash');
    expect(flow.upIn).toBe(Infinity);
    sig.lying = true;
    run(0.2);
    sig.lying = false; // a last twitch does not start the wait again
    run(0.5);
    expect(flow.state).toBe('crash');
    run(0.3);
    expect(flow.state).toBe('run');
    expect(calls).toEqual(['summit', 'up']);
  });
  it('however long the fall goes on, the rider stays down until the body lies still', () => {
    const { flow, sig, calls, run } = harness();
    flow.begin(false);
    sig.holding = false;
    run(1);
    sig.crashed = true;
    run(8);
    expect(flow.state).toBe('crash');
    sig.settled = true;
    run(1);
    expect(calls).toEqual(['summit', 'up']);
  });
  it('a button gets the rider up at once, and only for that fall', () => {
    const { flow, sig, calls, run } = harness();
    flow.begin(false);
    sig.holding = false;
    run(1);
    flow.askUp(); // not fallen: nothing to ask for
    sig.crashed = true;
    run(0.1);
    flow.askUp();
    run(0.2);
    expect(calls).toEqual(['summit', 'up']);
    sig.crashed = true;
    run(0.5);
    expect(flow.state).toBe('crash');
  });
  it('rolls on over open snow, wherever on the mountain the rider fell', () => {
    const f = new FeaturePlacer(1337), spline = new SlopeSpline({ seed: 1337 });
    const ground = new ChunkGenerator(spline, { seed: 1337, decorate: f.decorate, surfaceAt: (s, l) => f.surfaceAt(s, l), depthAt: (s, l) => f.snowDepth(s, l) });
    const w = { toWorldXZ: (s: number, l: number, o: Float64Array) => spline.toWorldXZ(s, l, o), obstacleAt: (x: number, z: number, r: number) => f.obstacleAt(x, z, r), ground };
    const g = { height: 0, normal: new Vector3(), surface: 'groomer' as const }, at = new Float64Array(3);
    let shut = 0, n = 0, moved = 0;
    for (let s = 300; s < 6000; s += 285) for (const l of [-180, -60, 0, 75, 190]) {
      for (const going of [-1.5, 0, 0.7]) {
      getUpSpot(w, s, l, going, g, at);
      // Never far from the fall, never turned the other way.
      expect(Math.abs(at[1]! - l)).toBeLessThanOrEqual(10);
      expect(at[2]! * going).toBeGreaterThanOrEqual(0);
      if (at[1] !== l) moved++;
      n++;
      if (openRun(w, at[0]!, at[1]!, at[2]!, g) < 9) shut++;
      }
    }
    expect(shut / n).toBeLessThan(0.05);
    expect(moved / n).toBeLessThan(0.1); // nearly always right where they fell
  }, 30_000);
});

describe('DreamPolicy', () => {
  const desk = { override: null, tooling: false, vr: false, firstRun: true };
  it('plays on the first run of a visit, never on restarts, and is skippable once seen', () => {
    const p = new DreamPolicy(memory());
    expect(p.shouldDream(desk)).toBe(true);
    expect(p.canSkip).toBe(false);
    p.markSeen();
    expect(p.canSkip).toBe(true);
    expect(p.shouldDream(desk)).toBe(true);
    expect(p.shouldDream({ ...desk, firstRun: false })).toBe(false);
  });
  it('stays out of the way of debug starts and attract mode unless forced', () => {
    const p = new DreamPolicy(memory());
    expect(p.shouldDream({ ...desk, tooling: true })).toBe(false);
    expect(p.shouldDream({ ...desk, tooling: true, override: true })).toBe(true);
    expect(p.shouldDream({ ...desk, override: false })).toBe(false);
  });
  it('VR: never in the first session, only offered after a completed calibrated run', () => {
    const p = new DreamPolicy(memory());
    const vr = { ...desk, vr: true };
    expect(p.shouldDream(vr)).toBe(false);
    expect(p.shouldDream({ ...vr, override: true })).toBe(false);
    expect(p.vrOffer).toBe(false);
    p.markVrRunDone();
    expect(p.vrOffer).toBe(true);
    expect(p.shouldDream(vr)).toBe(false); // offered, not yet accepted
    p.vrOptIn = true;
    expect(p.shouldDream(vr)).toBe(true);
    p.vrOptIn = false;
    expect(p.shouldDream(vr)).toBe(false);
  });
});

describe('findDreamSpot', () => {
  it('opens on a full-difficulty freeride face in deep snow, lined up above a cliff', () => {
    for (const seed of [1337, 7, 20261204]) {
      const f = new FeaturePlacer(seed);
      const spot = findDreamSpot(f);
      const b = f.bandOf(spot.l);
      expect(f.isFreeride(b)).toBe(true);
      expect(f.difficultyAt(spot.s)).toBeGreaterThan(0.95);
      expect(f.surfaceAt(spot.s, spot.l)).not.toBe('groomer');
      expect(f.snowDepth(spot.s, spot.l)).toBeGreaterThan(0.5);
      expect(f.snowDepth(spot.s, spot.l)).toBeLessThan(0.8);
      expect(Math.abs(spot.l - b * BAND)).toBeLessThan(BAND / 2);
      const drops = f.featuresIn(spot.s, spot.s + 120, [], spot.l, spot.l).filter((x) => x.kind === 'cliff' && Math.abs(x.lateral - spot.l) < 1);
      expect(drops.length).toBeGreaterThan(0);
      expect(findDreamSpot(new FeaturePlacer(seed))).toEqual(spot); // deterministic
    }
  }, 60000);

  it('with the terrain to test-ride, a rider who does nothing still gets seconds of dream', () => {
    for (const seed of [1337, 7]) {
      const f = new FeaturePlacer(seed);
      const terrain = new ChunkGenerator(new SlopeSpline({ seed }), { seed, decorate: f.decorate, surfaceAt: (s, l) => f.surfaceAt(s, l), depthAt: (s, l) => f.snowDepth(s, l) });
      const spot = findDreamSpot(f, terrain);
      expect(f.isFreeride(f.bandOf(spot.l))).toBe(true);
      expect(coastTime(spot, terrain, f, 9)).toBeGreaterThan(5);
    }
  }, 60000);
});

describe('the real run', () => {
  it('begins already extreme (the whole mountain is backcountry), far above the dream terrain', () => {
    const f = new FeaturePlacer(1337);
    expect(f.difficultyAt(SPAWN_S)).toBeGreaterThan(0.5);
    expect(findDreamSpot(f).s - SPAWN_S).toBeGreaterThan(5000);
  });
  it('the result shows metres ridden, not the position on the mountain', () => {
    expect(distanceRidden(SPAWN_S + 97.4, SPAWN_S)).toBe(97);
    expect(distanceRidden(8828, 8731)).toBe(97);
    expect(distanceRidden(SPAWN_S - 3, SPAWN_S)).toBe(0); // slid back over the lip
  });
});
