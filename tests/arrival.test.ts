import { describe, expect, it } from 'vitest';
import { Arrival } from '../src/app/Arrival';

describe('going somewhere far away', () => {
  const trip = (): { a: Arrival; log: string[]; at: { ready: boolean; now: number } } => {
    const at = { ready: false, now: 0 };
    return { a: new Arrival(() => at.ready, () => at.now), log: [], at };
  };
  it('goes at once when the place is laid out', () => {
    const { a, log, at } = trip();
    at.ready = true;
    a.then(() => log.push('there'));
    expect([log, a.waiting]).toEqual([['there'], false]);
  });
  it('waits for the place, then does everything in order', () => {
    const { a, log, at } = trip();
    a.then(() => log.push('start')); a.then(() => log.push('ride'));
    a.frame();
    expect([log, a.waiting]).toEqual([[], true]);
    at.ready = true;
    a.frame();
    a.frame();
    expect([log, a.waiting]).toEqual([['start', 'ride'], false]);
  });
  it('does not wait for ever, nor when it must go now', () => {
    const { a, log, at } = trip();
    a.then(() => log.push('late'));
    at.now = 5001;
    a.frame();
    a.then(() => log.push('now'));
    a.frame(true);
    expect(log).toEqual(['late', 'now']);
  });
});
