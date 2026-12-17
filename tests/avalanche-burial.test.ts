import { describe, expect, it } from 'vitest';
import { RunFlow, type FlowSignals } from '../src/flow/RunFlow';
import { avalancheModes, slideEndsRun } from '../src/avalanche/ZoneRisk';

const DT = 1 / 60;

/** The game's run flow, fed as main.ts feeds it: fatal = slideEndsRun(slide phase). */
function ride(phaseAfterFall: string) {
  const calls: string[] = [];
  const sig: FlowSignals = { crashed: false, settled: false, crashTime: 0, holding: false };
  const flow = new RunFlow({
    startDream: () => calls.push('dream'),
    startSummit: () => { calls.push('summit'); sig.holding = false; },
    getUp: () => { calls.push('up'); sig.crashed = sig.settled = false; sig.crashTime = 0; },
    showResult: () => calls.push('result'),
  });
  flow.begin(false);
  for (let i = 0; i < 120; i++) flow.update(DT, sig);
  sig.crashed = true;
  for (let i = 0; i < 60 * 15 && !calls.includes('up') && !calls.includes('result'); i++) {
    sig.crashTime += DT;
    sig.settled = sig.crashTime > 1.5;
    sig.lying = sig.settled;
    sig.fatal = slideEndsRun(phaseAfterFall);
    flow.update(DT, sig);
  }
  return { flow, calls };
}

describe('only an avalanche burial ends the run', () => {
  for (const q of ['', 'brief=1']) {
    const mode = q ? 'guided (?brief=1)' : 'freeride (default)';
    it(`${mode}: buried ends the run at the result card`, () => {
      expect(avalancheModes(new URLSearchParams(q)).briefing).toBe(q !== '');
      const { flow, calls } = ride('buried');
      expect(calls).toContain('result');
      expect(calls).not.toContain('up');
      expect(flow.state).toBe('result');
    });
    it(`${mode}: caught but swum to the top rides on`, () => {
      const { calls } = ride('surfaced');
      expect(calls).toContain('up');
      expect(calls).not.toContain('result');
    });
    it(`${mode}: an ordinary crash gets up and rides on`, () => {
      for (const phase of ['none', 'armed', 'escaped']) {
        const { calls } = ride(phase);
        expect(calls).toContain('up');
        expect(calls).not.toContain('result');
      }
    });
  }
});
