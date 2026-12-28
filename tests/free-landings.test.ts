import { describe, expect, it } from 'vitest';
import type { Feature } from '../src/terrain/FeaturePlacer';
import { hitsIn, makeGround, ride } from '../tools/proof/headless/ride';

/** Riders who had landed well and ended in a tree or on hard snow 100 to 170 m below the lip (2026-12-28). */
const LIMITS = { stopFrom: 7, stopShare: 0.5, stopTime: 0.1, jump: 0.5, lift: 0.3, under: 1.5, stuckRound: 8, stuckFor: 12, heldFor: 40, againRound: 45, againFalls: 4, railStill: 3, relock: 4, fling: 12 };

describe('the way on below a jump', () => {
  const g = makeGround({}), { features } = g;
  const kicker = (lip: number, l: number): Feature => hitsIn(g, lip - 60, lip + 3, l, 5).find((x: Feature) => x.runIn !== undefined && Math.abs(x.s + x.inRun - lip) < 1.5 && Math.abs(x.lateral - l) < 1.5)!;

  it.each([[508, 119606], [2951, 119750], [9312, 119958], [9910, 120274]])('at %s / %s no tree stands straight ahead', (lip, l) => {
    const f = kicker(lip, l);
    expect(f, 'the kicker stands where it always stood').toBeDefined();
    const at = f.s + f.inRun, b = features.bandOf(l);
    for (let k = Math.floor(at / features.sectionLength); k <= Math.floor((at + 190) / features.sectionLength); k++) for (const t of features.trees(k, b)) {
      if (t.s > at && t.s < at + 188) expect(Math.abs(t.l - f.lateral), `tree ${(t.s - at).toFixed(0)} m below the lip`).toBeGreaterThan(5);
    }
  });

  it('leaves the wood as dense as it was: its trees step aside', () => {
    const before = makeGround({}).features as unknown as { inWayDown: () => boolean; trees: typeof features.trees };
    before.inWayDown = () => false;
    let now = 0, was = 0, moved = 0;
    for (let k = 1; k <= 6; k++) for (let b = 597; b <= 602; b++) {
      const there = new Set(before.trees(k, b).map((t) => `${t.s} ${t.l}`)), trees = features.trees(k, b);
      was += there.size; now += trees.length;
      for (const t of trees) if (!there.has(`${t.s} ${t.l}`)) moved++;
    }
    expect(moved).toBeGreaterThan(20);
    expect(now / was).toBeGreaterThan(0.997);
  });

  // (the first onto a mountain road cut into the face, the second onto the end of a crevasse's landing that rose against them)
  it.each([[7080, -8], [951, 248]])('at %s / %s whoever rides on straight comes down softly', (lip, l) => {
    const f = kicker(lip, l);
    expect(f, 'the kicker stands where it always stood').toBeDefined();
    for (const v of [12, 16, 20]) {
      const run = ride(g, { limits: LIMITS, who: 'straight', seed: 3, line: f.lateral, from: { s: f.s - 25, l: f.lateral, v, yaw: 0 }, to: f.s + f.inRun + 200, seconds: 22, once: true });
      expect(run.falls.filter((x) => x.why === 'impact'), `in at ${v} m/s`).toEqual([]);
    }
  }, 60_000);

  it('digs a landing less deep only where its end rises against the rider, and leaves the lip as it was', () => {
    const lined = features.lined(4, 1).find((f) => f.kind === 'crevasse' && Math.abs(f.lateral - 248) < 30)!, f = features.section(4, 1).find((x) => x.id === lined.id)!;
    expect(f.dig).toBeLessThan(1);
    const { dig: _, ...rest } = f;
    expect(rest).toEqual(lined);
    for (let u = 0; u <= f.inRun; u++) expect(features.heightAt(f, u, f.lateral)).toBe(features.heightAt(lined, u, f.lateral));
    // (there a run kept before rides on the snow that is there now: RunsKept)
    expect(features.softAt(f.s + f.inRun + 40, f.lateral)).toBe(true);
    expect(features.softAt(f.s + f.inRun - 2, f.lateral)).toBe(false);
    let soft = 0, all = 0;
    for (let k = 1; k <= 20; k++) for (let b = -3; b <= 2; b++) for (const x of features.section(k, b)) if (x.dig !== undefined) { all++; if (x.dig < 1) soft++; }
    expect(soft).toBeGreaterThan(0);
    expect(soft / all).toBeLessThan(0.05);
  });
});
