import { describe, expect, it } from 'vitest';
import { SaveDesk, told, type Offer } from '../src/app/SaveDesk';
import { KEEP, LocalBook } from '../src/campaign/ScoreBook';
import { TRACKS, trackIndex } from '../src/campaign/Tracks';
import { BestRun, KEY, TOP, decode, encode } from '../src/progress/BestRun';
import { runsFile } from '../src/progress/ExportRuns';
import { Wardrobe } from '../src/progress/Ladder';
import { Progress } from '../src/progress/Progress';
import { joined, keptIn, readCode, writeCode, type Save } from '../src/progress/SaveCode';
import { readFile, writeFile, type SaveFile } from '../src/progress/SaveFile';
import { Competition, joinBest } from '../src/score/Competition';
import type { TrickTracker } from '../src/training/TrickTracker';

/** A browser's storage; `limit.room` characters of it. */
function storage(limit = { room: Infinity }) {
  const m = new Map<string, string>();
  const get = (k: string): string | null => m.get(k) ?? null;
  return {
    m, get, getItem: get, key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; },
    set: (k: string, v: string) => { let n = v.length; for (const [o, w] of m) if (o !== k) n += w.length; if (n <= limit.room) m.set(k, v); },
  };
}
type Store = ReturnType<typeof storage>;
const A = TRACKS[0]!, RACE = TRACKS.find((t) => t.scoring === 'race')!;
const START = '7m2.500.-200';

/** A device somebody has ridden on: `k` tells how well. */
function device(k: number, name = 'Zoë', limit = { room: Infinity }) {
  const store = storage(limit), book = new LocalBook(store), car = new Progress(store, []), runs = new BestRun(store);
  if (k > 0) {
    book.add(A, { name, value: 1000 * k, me: true });
    book.add(RACE, { name, value: 90_000 - 1000 * k, me: true });
    book.award(A.id, k > 2 ? 3 : 1, k > 1);
    book.award(RACE.id, 0, false);
    book.earn(5000 * k);
    car.save(k > 2 ? 2 : 0, 2000.7 * k);
    joinBest(store, { score: 100 * k, best: 50 * k, trick: `Trick ${k}`, combo: 70 * k });
    ride(runs, START, 300 * k);
  }
  const scores = new Competition({} as TrickTracker, store);
  const desk = new SaveDesk(store, store as unknown as Storage, { book, car, scores, runs, looks: new Wardrobe(store, () => ({ level: 1, points: 0 })), name: () => name, keep: () => undefined });
  return { store, book, car, runs, scores, desk };
}
function ride(runs: BestRun, key: string, score: number): void {
  runs.begin(key);
  for (let s = 20; s < 200; s += 0.5) runs.record({ s, l: 8 * Math.sin(s / 12), down: true, time: s / 10, y: 1, yaw: 0.1, flip: 0, edge: 0.3, rail: 0, grab: 0, crashed: false });
  runs.keep(score);
}
const offer = (o: ReturnType<SaveDesk['look']>): Offer => { if (typeof o === 'string') throw new Error(o); return o; };
const save = (s: ReturnType<typeof readCode>): Save => { if (typeof s === 'string') throw new Error(s); return s; };
const file = (f: ReturnType<typeof readFile>): SaveFile => { if (typeof f === 'string') throw new Error(f); return f; };

describe('the save code', () => {
  it('brings medals, level and results to a new device, and only once', () => {
    const old = device(3), fresh = device(0, ''), o = offer(fresh.desk.look(old.desk.code()));
    expect(o.file.save!.name).toBe('Zoë');
    expect(fresh.book.points).toBe(0); // (looking changes nothing)
    expect(fresh.desk.load(o)).toBe(true);
    expect([fresh.book.medal(A.id), fresh.book.landed(A.id), fresh.book.finished(RACE.id), fresh.book.points]).toEqual([3, true, true, 15000]);
    expect(fresh.book.top(RACE)).toEqual(old.book.top(RACE));
    expect([fresh.car.level, fresh.car.data.saves, fresh.car.data.bestSaved]).toEqual([3, 1, 6002]);
    expect(fresh.scores.personal).toEqual(old.scores.personal);
    expect(offer(fresh.desk.look(old.desk.code())).changes.size).toBe(0);
    expect(told(fresh.desk.mine)).toBe(told(old.desk.mine));
  });

  it('never takes a better result away, from either side', () => {
    const good = device(4), bad = device(1), before = JSON.stringify(keptIn(good.store, ''));
    good.desk.load(offer(good.desk.look(bad.desk.code())));
    expect([good.book.medal(A.id), good.book.points, good.car.level, good.scores.personal.trick]).toEqual([3, 20000, 3, 'Trick 4']);
    expect(good.book.top(A).map((e) => e.value)).toEqual([4000, 1000]);
    expect(good.book.top(RACE).map((e) => e.value)).toEqual([86_000, 89_000]);
    good.desk.takeBack();
    expect(JSON.stringify(keptIn(good.store, ''))).toBe(before);
    expect(good.book.top(A).map((e) => e.value)).toEqual([4000]);
  });

  it('says there is nothing new on the device it was made on, on an empty one too', () => {
    for (const k of [0, 3]) { const d = device(k); expect([...offer(d.desk.look(d.desk.code())).changes]).toEqual([]); }
  });

  it('can be taken back only until something is ridden on top', () => {
    const d = device(1);
    d.desk.load(offer(d.desk.look(device(4).desk.code())));
    expect(d.desk.canUndo).toBe(true);
    d.book.earn(10);
    expect(d.desk.canUndo).toBe(false);
    d.desk.takeBack();
    expect(d.book.points).toBe(20010);
  });

  it('survives a chat: words round it, broken lines', () => {
    const d = device(3), code = d.desk.code(), sent = `Here: ${code.replace(/(.{40})/g, '$1\n')} see you`;
    expect(save(readCode(sent))).toEqual(save(readCode(code)));
    expect(code).toMatch(/^SPXR1\.[A-Za-z0-9+/]+\.$/);
  });

  it('is refused when it is cut, changed, newer or something else', () => {
    const code = device(3).desk.code();
    expect(readCode('hello')).toBe('none');
    expect(readCode('')).toBe('none');
    expect(readCode(code.slice(0, 60))).toBe('cut');
    expect(readCode(code.replace('SPXR1', 'SPXR2'))).toBe('newer');
    for (let i = 6; i < code.length - 1; i++) expect(typeof readCode(code.slice(0, i) + (code[i] === 'A' ? 'B' : 'A') + code.slice(i + 1))).toBe('string');
  });

  it('believes no number out of bounds, whoever made it', () => {
    const good = keptIn(device(3).store, 'A'), t = good.tracks[0]!, one = t.top[0]!;
    const bad: Partial<Save>[] = [
      { car: { ...good.car, level: 8 } }, { tracks: [t, t] }, { tracks: [{ ...t, medal: 16 as 3 }] },
      { tracks: [{ ...t, top: [{ ...one, value: 0 }] }] }, { tracks: [{ ...t, top: Array(KEEP + 1).fill(one) }] }, { tracks: [{ ...t, id: 'x'.repeat(300) }] },
    ];
    for (const b of bad) expect(readCode(writeCode({ ...good, ...b }))).toBe('broken');
    const strange = save(readCode(writeCode({ ...good, name: '\u202eevil\n<b>name that is far too long', tracks: [{ ...t, id: '__proto__' }, { ...t, top: [{ ...one, name: '\u0000\u0000' }] }] })));
    expect(strange.name).toBe('evil <b>name tha');
    expect(strange.tracks.map((x) => x.id)).toEqual([A.id]);
    expect(strange.tracks[0]!.top[0]!.name).toBe('Rider');
  });

  it('stays short enough to send with every list full', () => {
    const d = device(0);
    for (const t of TRACKS) { d.book.award(t.id, 3, true); for (let i = 0; i < KEEP; i++) d.book.add(t, { name: `Friend ${i}`, value: 50_000 + 7 * i, me: i % 2 === 0 }); }
    const code = d.desk.code();
    expect(code.length).toBeLessThan(2000); // (one Discord message)
    expect(joined(d.store, save(readCode(code))).size).toBe(0);
  });
});

describe('the save file', () => {
  it('brings the ghosts along, the best of both devices', () => {
    const old = device(3), d = device(1);
    const o = offer(d.desk.look(old.desk.file(), true));
    expect(o.ghosts).toBe(1);
    expect(d.desk.load(o)).toBe(true);
    expect(d.runs.begin(START).map((r) => r.score)).toEqual([900, 300]);
    expect(offer(d.desk.look(old.desk.file(), true)).changes.size).toBe(0);
  });

  it('goes on with the run being ridden', () => {
    const d = device(1);
    d.desk.load(offer(d.desk.look(device(3).desk.file(), true)));
    d.runs.keep(1200);
    expect(decode(d.store.get(KEY + START)).map((r) => r.score)).toEqual([1200, 900]);
  });

  it('reads an old ghost export, and a code saved as a text', () => {
    const old = device(3);
    const f = file(readFile(runsFile(old.store as unknown as Storage).text));
    expect([f.save, f.runs.get(KEY + START)!.length]).toEqual([null, 1]);
    expect(file(readFile(old.desk.code())).save!.points).toBe(15000);
  });

  it('takes no run nobody could have ridden, and nothing else a file might hold', () => {
    const old = device(3), raw = old.store.get(KEY + START)!, run = decode(raw)[0]!, made = keptIn(old.store, 'A');
    const wrong = (change: (r: typeof run) => void): string => { const r = decode(raw)[0]!; change(r); return encode([r]); };
    const runs: Record<string, unknown> = {
      [`${KEY}1.1.1`]: wrong((r) => { r.l.fill(9e6); }), [`${KEY}1.1.2`]: wrong((r) => { r.t.fill(5); r.t[3] = 0; }), [`${KEY}1.1.3`]: wrong((r) => { r.grab.fill(90); }),
      [`${KEY}1.1.4`]: wrong((r) => { r.s0 = 1.5; }), [`${KEY}1.1.5`]: raw.replace(/"l":"./, '"l":"\u7fff'), [`${KEY}1.1.6`]: 'not json', [`${KEY}1.1.7`]: 7,
      [`${KEY}track.nowhere`]: raw, [`${KEY}../x`]: raw, 'sbx.settings': '{}', 'sbx.best.v1.1.1.1': raw, [`${KEY}track.${A.id}`]: raw,
    };
    const f = file(readFile(JSON.stringify({ file: 'sbx-save', version: 1, save: writeCode(made), runs })));
    expect([...f.runs.keys()]).toEqual([`${KEY}track.${A.id}`]);
    for (const t of ['{', '{}', '[]', 'null', '{"file":"sbx-save"}', '{"file":"sbx-save","version":1,"save":"SPXR1.AAAA.","runs":{}}', '{"file":"sbx-save","version":9}']) expect(typeof readFile(t)).toBe('string');
  });

  it('keeps no more runs than a start holds, and changes nothing when the storage is full', () => {
    const old = device(3), many = device(0);
    for (let i = 1; i <= TOP; i++) ride(many.runs, START, i * 10);
    many.desk.load(offer(many.desk.look(old.desk.file(), true)));
    expect(many.runs.begin(START).map((r) => r.score).slice(0, 2)).toEqual([900, 240]);
    expect(many.runs.begin(START).length).toBe(TOP);
    const limit = { room: Infinity }, small = device(1, 'Bo', limit), before = [...small.store.m];
    limit.room = before.reduce((n, [, v]) => n + v.length, 0) + 200;
    expect(small.desk.load(offer(small.desk.look(old.desk.file(), true)))).toBe(false);
    expect([...small.store.m].filter(([, v]) => v !== '')).toEqual(before);
    expect([small.book.points, small.car.level]).toEqual([5000, 1]);
  });

  it('is written from every start kept', () => {
    const d = device(2);
    ride(d.runs, `track.${A.id}`, 50);
    expect([...file(readFile(writeFile(d.desk.mine, d.store as unknown as Storage))).runs.keys()].sort()).toEqual([KEY + START, `${KEY}track.${A.id}`].sort());
    expect(trackIndex(A.id)).toBe(0);
  });
});
