import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, as the tools run without a build
import { choose, ranked, report, take } from '../tools/proof/memory.mjs';

const fresh = (): any => ({ round: 0, places: {}, findings: {} });
const watchers = [{ name: 'a', places: () => ['1', '2', '3'].map((id) => ({ id })) }, { name: 'b', places: () => [{ id: 'x' }] }];
const look = (m: any, place: string, at: number, keys: string[] = [], weight = 0.5): void => take(m, { watcher: 'a', place, at, ms: 1, build: 'v', findings: keys.map((key) => ({ key, title: key, weight, where: '' })) });

describe('what the loop remembers', () => {
  it('goes where nobody looked, then where it is longest ago, and the watchers take turns', () => {
    const m = fresh();
    look(m, '1', 10); look(m, '2', 5);
    const ids = choose(m, watchers, 4, 1).map((p: any) => `${p.watcher}/${p.place.id}`);
    expect(ids).toEqual(['a/3', 'b/x', 'a/2', 'a/1']);
  });

  it('looks again where a fault was, and calls it gone only after two looks without it', () => {
    const m = fresh();
    look(m, '1', 100, ['a/hole']); look(m, '2', 1);
    expect(choose(m, watchers, 3, 1)[0].place.id).toBe('1');
    look(m, '1', 101); expect(ranked(m)).toHaveLength(1);
    look(m, '1', 102); expect(ranked(m)).toHaveLength(0);
    look(m, '1', 103, ['a/hole']); expect(ranked(m)[0].back).toBe(1);
  });

  it('ranks by how bad and how sure, and leaves out what was accepted', () => {
    const m = fresh();
    look(m, '1', 1, ['a/small'], 0.2); look(m, '2', 1, ['a/big'], 0.9); look(m, '3', 1, ['a/fine'], 1);
    expect(ranked(m, { 'a/fine': 'on purpose' }).map((f: any) => f.key)).toEqual(['a/big', 'a/small']);
  });

  it('keeps what a place showed when a look there breaks off', () => {
    const m = fresh();
    look(m, '1', 1, ['a/hole']); take(m, { watcher: 'a', place: '1', at: 2, ms: 1, build: 'v', findings: [], error: 'took too long' });
    expect(ranked(m)).toHaveLength(1); expect(m.places['a/1'].looks).toBe(1);
  });

  it('says on top of the list which watcher no longer sees', () => {
    const m: any = { round: 1, places: {}, findings: {}, blind: [] };
    expect(report(m)).not.toContain('Blind');
    m.blind = [{ watcher: 'states', name: 'trick words stay hidden', seen: false, instead: [] }];
    expect(report(m)).toContain('- states: trick words stay hidden (instead: nothing)');
  });
});
