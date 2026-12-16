import { describe, expect, it } from 'vitest';
import { makeSnowpack, sectorOf, type Snowpack } from '../src/avalanche/Snowpack';
import { angleFactor, rateSlope, type SlopeProfile, type SlopeWorld } from '../src/avalanche/SlopeHazard';
import { chooseLines, debrief, hasReasonableLine, pickByBearing, stickPointer } from '../src/avalanche/LineChoice';
import { SummitGuide } from '../src/avalanche/SummitGuide';
import { SummitDecision } from '../src/avalanche/SummitDecision';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, SPAWN_L, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { freeZoneOf } from '../src/terrain/FreerideDesigner';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { createInput } from '../src/physics/Biomechanics';
import { resultRestarts } from '../src/vr/XRMode';

function mountain(seed: number): { world: SlopeWorld; fp: FeaturePlacer } {
  const spline = new SlopeSpline({ seed });
  const fp = new FeaturePlacer(seed);
  const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate, surfaceAt: (s, l) => fp.surfaceAt(s, l) });
  terrain.getChunk(0);
  const world: SlopeWorld = {
    toWorldXZ: (s, l, out) => spline.toWorldXZ(s, l, out),
    ground: terrain,
    zoneAt: (s, l) => freeZoneOf(fp, Math.floor(s / fp.sectionLength), fp.bandOf(l)),
  };
  return { world, fp };
}

const windSlabDay = (danger: 1 | 2 | 3 | 4 | 5): Snowpack => ({
  day: 5, danger, problem: 'wind slab', loaded: [true, true, false, false, false, false, false, true],
  elevation: 'alpine', newSnowCm: 20, windFrom: 4, windStrength: 3, signs: [],
});

describe('snowpack', () => {
  it('is deterministic per seed and day', () => {
    expect(makeSnowpack(1337, 3)).toEqual(makeSnowpack(1337, 3));
    const days = Array.from({ length: 12 }, (_, d) => JSON.stringify(makeSnowpack(1337, d)));
    expect(new Set(days).size).toBeGreaterThan(6);
  });

  it('teaches gradually: the first runs are never above moderate', () => {
    for (let seed = 1; seed < 60; seed++) {
      expect(makeSnowpack(seed, 0).danger).toBeLessThanOrEqual(2);
      expect(makeSnowpack(seed, 1).danger).toBeLessThanOrEqual(2);
      expect(makeSnowpack(seed, 2).danger).toBeLessThanOrEqual(3);
    }
    const late = Array.from({ length: 200 }, (_, s) => makeSnowpack(s, 9).danger);
    expect(Math.max(...late)).toBeGreaterThanOrEqual(4);
  });

  it('loads the lee of the wind for a wind slab', () => {
    const sp = makeSnowpack(7, 0);
    expect(sp.problem).toBe('wind slab');
    expect(sp.loaded[(sp.windFrom + 4) % 8]).toBe(true);
    expect(sp.loaded[sp.windFrom]).toBe(false);
  });

  it('maps directions to compass sectors with north = -Z', () => {
    expect(sectorOf(0, -1)).toBe(0);
    expect(sectorOf(1, 0)).toBe(2);
    expect(sectorOf(0, 1)).toBe(4);
    expect(sectorOf(-1, -1)).toBe(7);
  });
});

describe('slope hazard', () => {
  it('follows the 30 degree rule: low under 30, peak near 38, sluffing past 50', () => {
    expect(angleFactor(27)).toBeLessThan(0.25);
    expect(angleFactor(38)).toBe(1);
    expect(angleFactor(55)).toBeLessThan(angleFactor(42));
  });

  it('rates a loaded steep convex slope over a trap far above a scoured mellow one with an escape', () => {
    const sp = windSlabDay(3);
    const bad: SlopeProfile = { steepestDeg: 39, aspect: 0, convexity: 0.8, trap: 'gully', escape: false };
    const good: SlopeProfile = { steepestDeg: 33, aspect: 4, convexity: 0, trap: 'none', escape: true };
    const hb = rateSlope(sp, bad), hg = rateSlope(sp, good);
    expect(hb.hazard).toBeGreaterThan(hg.hazard * 3);
    expect(hb.go).toBe(false);
    expect(hg.go).toBe(true);
    expect(hb.concept).toBe('aspect and wind loading');
  });

  it('separates lines on the same 33-36 degree pitch by aspect, convexity and trap', () => {
    const sp = windSlabDay(3);
    const base: SlopeProfile = { steepestDeg: 35, aspect: 4, convexity: 0, trap: 'none', escape: true };
    const h0 = rateSlope(sp, base).hazard;
    expect(rateSlope(sp, { ...base, aspect: 0 }).hazard).toBeGreaterThan(h0);
    expect(rateSlope(sp, { ...base, convexity: 1 }).hazard).toBeGreaterThan(h0);
    expect(rateSlope(sp, { ...base, trap: 'cliff', escape: false }).hazard).toBeGreaterThan(h0);
  });
});

describe('line choice', () => {
  it('offers two or three lines and at least one reasonable one, every day', () => {
    for (const seed of [1337, 7, 42]) {
      const { world, fp } = mountain(seed);
      for (let day = 0; day < 10; day++) {
        const sp = makeSnowpack(seed, day);
        const lines = chooseLines(world, sp, SPAWN_S, SPAWN_L, fp.bandCenter(fp.bandOf(SPAWN_L)), seed);
        expect(lines.length).toBeGreaterThanOrEqual(2);
        expect(lines.length).toBeLessThanOrEqual(3);
        expect(hasReasonableLine(lines), `seed ${seed} day ${day} danger ${sp.danger}`).toBe(true);
        for (const l of lines) expect(l.profile.steepestDeg).toBeGreaterThan(10);
        // Left to right, distinct.
        for (let i = 1; i < lines.length; i++) expect(lines[i]!.lateral).toBeGreaterThan(lines[i - 1]!.lateral);
      }
    }
  });

  it('debriefs a NO-GO ridden as the wrong call with one lesson', () => {
    const sp = windSlabDay(4);
    const mk = (name: string, p: SlopeProfile) => ({ name, lateral: 0, profile: p, hazard: rateSlope(sp, p) });
    const safe = mk('Safe', { steepestDeg: 28, aspect: 4, convexity: 0, trap: 'none', escape: true });
    const bad = mk('Bad', { steepestDeg: 40, aspect: 0, convexity: 0.9, trap: 'cliff', escape: false });
    const d = debrief(bad, [safe, bad]);
    expect(d.call).toBe('wrong');
    expect(d.lesson.length).toBeGreaterThan(10);
    const r = debrief(safe, [safe, bad]);
    expect(r.call).toBe('right');
    expect(r.headline).toContain('turned down');
  });

  it('picks the line under the gaze or the mouse, and by stick on the pad', () => {
    const b = [0.4, 0, -0.4];
    expect(pickByBearing(b, 0.05)).toBe(1);
    expect(pickByBearing(b, -0.45)).toBe(2);
    expect(pickByBearing(b, 1.5)).toBe(null);
    // Pad: full right walks the pointer onto the rightmost line (lowest yaw), a released stick stays.
    let y = 0;
    for (let i = 0; i < 40; i++) y = stickPointer(y, 1, 0.05, b);
    expect(pickByBearing(b, y)).toBe(2);
    expect(stickPointer(y, 0.1, 1, b)).toBe(y);
    for (let i = 0; i < 40; i++) y = stickPointer(y, -1, 0.05, b);
    expect(pickByBearing(b, y)).toBe(0);
  });
});

describe('guided flow', () => {
  const run = (g: SummitGuide, seconds: number, hover: number | null, commit = false): number | null => {
    let out: number | null = null;
    for (let t = 0; t < seconds; t += 0.05) out = g.update(0.05, hover, commit && t === 0) ?? out;
    return out;
  };

  it('walks read -> hover -> decide -> commit and refuses an early commit', () => {
    const g = new SummitGuide(3);
    expect(g.step).toBe('read');
    expect(g.update(0.05, null, true)).toBe(null);
    expect(g.nudge).not.toBe('');
    run(g, 4, null);
    expect(g.step).toBe('hover');
    run(g, 1, 0);
    expect(g.update(0.05, 0, true)).toBe(null); // not every line seen yet
    expect(g.prompt(false, false)).toContain('every line');
    run(g, 1, 1);
    run(g, 1, 2);
    expect(g.step).toBe('decide');
    expect(g.update(0.05, null, true)).toBe(null); // nothing under the gaze
    expect(g.update(0.05, 1, true)).toBe(1);
    expect(g.step).toBe('committed');
    expect(g.active).toBe(false);
  });

  it('names the right action for VR, pad and mouse', () => {
    const g = new SummitGuide(2);
    run(g, 4, null);
    expect(g.prompt(true, false)).toContain('Look at');
    expect(g.prompt(false, true)).toContain('left stick');
    expect(g.prompt(false, false)).toContain('mouse');
    run(g, 1, 0); run(g, 1, 1);
    expect(g.prompt(true, false)).toContain('step into your stance');
    expect(g.prompt(false, true)).toContain('press A');
    expect(g.prompt(false, false)).toContain('Enter');
  });

  it('runs headless end to end for gamepad, mouse and VR gaze', async () => {
    const THREE = await import('three');
    const { world, fp } = mountain(1337);
    const w = new Float64Array(2);
    world.toWorldXZ(SPAWN_S, SPAWN_L, w);
    for (const mode of ['pad', 'mouse', 'vr'] as const) {
      const sd = new SummitDecision(world, 1337, { update: () => {}, hide: () => {} });
      sd.begin(4, SPAWN_S, SPAWN_L, fp.bandCenter(fp.bandOf(SPAWN_L)), w[0]!, w[1]!);
      const cam = new THREE.PerspectiveCamera(90, 1, 0.05, 100);
      cam.position.set(w[0]!, 0, w[1]!);
      const n = sd.lines.length;
      const p = { mouse: null as { x: number; y: number } | null, stickX: 0, pad: mode === 'pad', vr: mode === 'vr', commit: false, held: false };
      const aim = (i: number): void => {
        if (mode === 'pad') {
          // Push the stick toward the line until it is under the pointer, then let go.
          for (let k = 0; k < 200 && sd.guide!.hover !== i; k++) {
            p.stickX = sd.lineBearings[i]! < sd.lineBearings[sd.guide!.hover ?? 0]! || sd.guide!.hover === null ? 0.8 : -0.8;
            if (sd.guide!.hover === null) p.stickX = sd.lineBearings[i]! < 0 ? 0.8 : -0.8;
            sd.frame(0.02, cam, p);
          }
          p.stickX = 0;
          return;
        }
        const yaw = sd.lineBearings[i]!;
        // Gaze and mouse both resolve to a look direction; aim the camera there (mouse at screen centre).
        cam.lookAt(cam.position.x - Math.sin(yaw), cam.position.y - 0.3, cam.position.z - Math.cos(yaw));
        cam.updateMatrixWorld();
        if (mode === 'mouse') p.mouse = { x: 0, y: 0 };
      };
      for (let t = 0; t < 4; t += 0.05) sd.frame(0.05, cam, p);
      for (let i = 0; i < n; i++) { aim(i); for (let t = 0; t < 1; t += 0.05) sd.frame(0.05, cam, p); }
      expect(sd.guide!.step, mode).toBe('decide');
      const best = sd.lines.findIndex((l) => l.hazard.go);
      aim(best);
      sd.frame(0.05, cam, p);
      // Commit: VR steps into stance (a drop-in attempt held back by the gate); desktop click, pad A.
      let line;
      if (mode === 'vr') {
        const input = createInput();
        input.pop = 1;
        sd.gateInput(input);
        expect(input.pop).toBe(0);
        line = sd.frame(0.05, cam, p);
      } else if (mode === 'pad') { p.held = true; line = sd.frame(0.05, cam, p); } else { p.commit = true; line = sd.frame(0.05, cam, p); }
      expect(line, mode).toBe(sd.lines[best]);
      expect(sd.active).toBe(false);
      expect(sd.last?.call).toBe('right');
      expect(sd.debriefText()).toContain('Lesson');
    }
  });

  it('never commits on a press carried over from the heli launch, nor a VR step taken before the boards showed', async () => {
    const THREE = await import('three');
    const { world, fp } = mountain(1337);
    const w = new Float64Array(2);
    world.toWorldXZ(SPAWN_S, SPAWN_L, w);
    const sd = new SummitDecision(world, 1337, { update: () => {}, hide: () => {} });
    // A step into stance before any board is drawn is dropped.
    const input = createInput();
    sd.begin(4, SPAWN_S, SPAWN_L, fp.bandCenter(fp.bandOf(SPAWN_L)), w[0]!, w[1]!);
    input.pop = 1;
    sd.gateInput(input);
    const cam = new THREE.PerspectiveCamera(90, 1, 0.05, 100);
    cam.position.set(w[0]!, 0, w[1]!);
    const p = { mouse: null, stickX: 0, pad: true, vr: false, commit: false, held: true };
    // Enter / A still held from the launch through the whole guide: never a commit.
    for (let t = 0; t < 4; t += 0.05) sd.frame(0.05, cam, p);
    for (let i = 0; i < sd.lines.length; i++) {
      for (let k = 0; k < 200 && sd.guide!.hover !== i; k++) {
        // (Between two lines that lie far apart: on the way it was going.)
        const on = sd.guide!.hover;
        if (on !== null) p.stickX = sd.lineBearings[i]! > sd.lineBearings[on]! ? -0.8 : 0.8;
        else if (!p.stickX) p.stickX = 0.8;
        if (sd.frame(0.02, cam, p)) throw new Error('held button committed');
      }
      p.stickX = 0;
      for (let t = 0; t < 1; t += 0.05) expect(sd.frame(0.05, cam, p)).toBe(null);
    }
    expect(sd.guide!.step).toBe('decide');
    expect(sd.frame(0.05, cam, p)).toBe(null);
    // Released, then pressed anew: that commits.
    p.held = false;
    expect(sd.frame(0.05, cam, p)).toBe(null);
    p.held = true;
    expect(sd.frame(0.05, cam, p)).not.toBe(null);
  });

  it('does not auto-restart the VR result while the heli peak pick is up', () => {
    expect(resultRestarts(30, 0, true)).toBe(false);
    expect(resultRestarts(30, 2, true)).toBe(false);
    expect(resultRestarts(6, 0, false)).toBe(true);
    expect(resultRestarts(2, 0, false)).toBe(false);
  });
});
