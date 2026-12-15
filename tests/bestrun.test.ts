import { describe, expect, it } from 'vitest';
import { BestRun, decode, encode, lineAt } from '../src/progress/BestRun';

function memory() {
  const m = new Map<string, string>();
  return { m, get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } };
}
/** Ride from s to e on a weaving line, in the air between a and b. */
function ride(r: BestRun, s: number, e: number, off = 0, a = -1, b = -1): void {
  for (; s <= e; s += 0.4) r.record(s, off + 8 * Math.sin(s / 12), !(s > a && s < b));
}
const at = new Float32Array(2);

describe('best run line', () => {
  it('follows the ridden line and breaks over a jump', () => {
    const store = memory(), r = new BestRun(store);
    expect(r.begin('a')).toBeNull();
    ride(r, 20, 400, 0, 100, 130);
    expect(r.keep(500)).toBe(true);
    const line = r.begin('a')!;
    expect(line.score).toBe(500);
    for (let s = 30; s < 390; s += 0.7) {
      lineAt(line, s, at);
      expect(Math.abs(at[0]! - 8 * Math.sin(s / 12))).toBeLessThan(0.08);
      if (s > 104 && s < 128) expect(at[1]).toBe(0);
      if (s < 96 || s > 134) expect(at[1]).toBe(1);
    }
    lineAt(line, 500, at);
    expect(at[1]).toBe(0);
  });

  it('only a higher score replaces it, per start, and a run can outgrow itself', () => {
    const store = memory(), r = new BestRun(store);
    r.begin('a'); ride(r, 0, 100); r.keep(300);
    r.begin('a'); ride(r, 0, 100, 5);
    expect(r.keep(300)).toBe(false);
    expect(r.keep(301)).toBe(true);
    ride(r, 100.4, 200, 5);
    expect(r.keep(301)).toBe(true);
    expect(r.begin('a')!.l.length).toBeGreaterThan(95);
    expect(r.begin('b')).toBeNull();
    ride(r, 0, 50);
    expect(r.keep(0)).toBe(false);
  });

  it('does not bridge being put back elsewhere, and ignores riding back up', () => {
    const store = memory(), r = new BestRun(store);
    r.begin('a');
    for (let s = 0; s <= 50; s += 0.5) r.record(s, 0, true);
    for (let s = 50; s >= 45; s -= 0.5) r.record(s, 3, true);
    for (let s = 45; s <= 100; s += 0.5) r.record(s, 12, true);
    r.keep(1);
    const line = r.begin('a')!;
    expect(line.down.filter((d) => !d).length).toBeLessThan(3);
    lineAt(line, 51, at);
    expect(at[1]).toBe(0);
  });

  it('stays small and survives damaged storage', () => {
    const store = memory(), r = new BestRun(store);
    r.begin('a'); ride(r, 0, 10000); r.keep(9);
    const raw = [...store.m.values()][0]!;
    expect(raw.length).toBeLessThan(25000);
    expect(encode(decode(raw)!)).toBe(raw);
    expect(decode('{"score":1}')).toBeNull();
    expect(decode('nope')).toBeNull();
  });
});
