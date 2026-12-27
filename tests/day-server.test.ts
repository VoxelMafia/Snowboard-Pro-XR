import { beforeAll, describe, expect, it } from 'vitest';
import { answer, sweep, type Env, type Statement } from '../server/day';
import { judge, most, type TrackFacts } from '../server/judge';
import { facts } from '../server/tables';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { trackPrint, writeDare } from '../src/campaign/Dare';
import { DAY, dayOf, lineOn, LINES } from '../src/campaign/DayPlan';
import { LineOfDay } from '../src/campaign/LineOfDay';
import { trackIndex, trackNo } from '../src/campaign/Tracks';
import { nth, WorldList } from '../src/campaign/WorldList';
import { NAMES, worldName } from '../src/campaign/WorldName';
import { BestRun, type RunLine } from '../src/progress/BestRun';
import { rideTrack } from './trackRider';

interface Sqlite { exec(q: string): void; prepare(q: string): { get(...of: unknown[]): unknown; all(...of: unknown[]): unknown[]; run(...of: unknown[]): unknown } }
const { DatabaseSync } = (await import('node:sqlite' as string)) as { DatabaseSync: new (path: string) => Sqlite };

/** Cloudflare's database, as far as the service uses it, on Node's own SQLite. */
function env(): Env & { sql: Sqlite } {
  const sql = new DatabaseSync(':memory:');
  const st = (q: string, of: unknown[] = []): Statement => ({ bind: (...v) => st(q, v), first: async <T>() => (sql.prepare(q).get(...of) ?? null) as T | null, all: async <T>() => ({ results: sql.prepare(q).all(...of) as T[] }), run: async () => sql.prepare(q).run(...of) });
  return { sql, DB: { prepare: (q) => st(q), batch: async (l) => { for (const s of l) await s.run(); } } };
}
const { spline, features } = campaignWorld(1337, true);
const ground = { y: (s: number) => spline.y(s), over: features.over.bind(features) };
let table: TrackFacts[];
beforeAll(() => { table = facts(); });

/** A made-up run down a track: a spin every 200 m, `secs` long. */
function made(id: string, value: number, secs: number, wave = 4): RunLine {
  const t = trackNo(trackIndex(id))!, runs = new BestRun({ get: () => null, set: () => undefined }), long = t.finish - t.start;
  runs.begin('x');
  let yaw = 0;
  for (let s = t.start; s < t.finish + 4; s += 0.5) {
    const air = (s - t.start) % 200 > 150;
    if (air) yaw += 0.07;
    const l = t.centre + t.mid[Math.round(s - t.from)]! + wave * Math.sin(s / 17);
    runs.record({ s, l, down: !air, time: ((s - t.start) / long) * secs, y: ground.over(t, s, l), yaw, flip: 0, edge: 0, rail: 0, grab: 0, crashed: false });
  }
  return runs.now(table.find((f) => f.id === id)!.timed ? 1e6 - value : value)!;
}
const pack = (id: string, run: RunLine, name = ''): string => writeDare(trackNo(trackIndex(id))!, run, name, ground).slice('#beat='.length);
const fact = (id: string): TrackFacts => table.find((f) => f.id === id)!;

describe('what the service believes', () => {
  it('knows every line as the game has it', () => {
    expect(table.map((f) => f.id)).toEqual(LINES);
    for (const f of table) expect([f.print, f.gold > 0]).toEqual([trackPrint(trackNo(trackIndex(f.id))!, ground), true]);
  });
  it('takes a run that was really ridden, with room to spare, on every kind of track', () => {
    for (const id of ['sunset-triple', 'skylight', 'canyon-race', 'glow-pipe']) {
      const t = trackNo(trackIndex(id))!, runs = new BestRun({ get: () => null, set: () => undefined }), loc = new Float64Array(2);
      runs.begin(id);
      const r = rideTrack(t, { style: true, each: ({ state: st, s, l }) => { spline.project(st.position.x, st.position.z, s, loc); runs.record({ s, l, down: st.grounded && !st.rail, time: st.time, y: 0, yaw: Math.atan2(st.forward.x, -st.forward.z), flip: 0, edge: 0, rail: st.rail ? 1 : 0, grab: 0, crashed: st.crashed }); } });
      const f = fact(id), value = f.timed ? Math.round(r.time * 1000) : Math.max(1, Math.round(r.score)), run = runs.now(f.timed ? 1e6 - value : value)!;
      expect(judge(pack(id, run), f), `${id}: ${value}, ${r.falls.length} falls, at most ${most(run, f.gold) | 0}`).toMatchObject({ value });
      if (!f.timed) expect(most(run, f.gold)).toBeGreaterThan(value * 1.5);
    }
  });
  it('and not what cannot be', () => {
    const p = 'sunset-triple', r = 'canyon-race', ok = pack(p, made(p, 9000, 60));
    expect(judge(ok, fact(p))).toMatchObject({ value: 9000 });
    expect(judge(pack(r, made(r, 58000, 58)), fact(r))).toMatchObject({ value: 58000 });
    expect(judge(pack(p, made(p, 90_000_000, 60)), fact(p))).toBe('unlikely');
    expect(judge(pack(p, made(p, 9000, 8)), fact(p))).toBe('unlikely');
    expect(judge(pack(r, made(r, 20000, 20)), fact(r))).toBe('unlikely');
    expect(judge(pack(p, made(p, 9000, 60), 'Alba'), fact(p))).toBe('broken');
    expect(judge(ok, fact(r))).toBe('version');
    expect(judge(ok, { ...fact(p), print: 1 })).toBe('version');
    expect(judge(ok.slice(0, -4), fact(p))).toBe('broken');
    for (const junk of ['', '%%', 'AAAA', 'A'.repeat(4000)]) expect(judge(junk, fact(p))).toBe('broken');
  });
});

describe('the world\'s list', () => {
  const D = dayOf(Date.UTC(2026, 11, 27)), id = lineOn(D), noon = D * DAY + DAY / 2;
  /** The value of a run that is `k` times as good as a plain one. */
  const worth = (k: number): number => (fact(id).timed ? Math.round(70000 / k) : Math.round(8000 * k));
  const run = (k: number): RunLine => made(id, worth(k), fact(id).timed ? 70 / k : 60, 3 + k);
  type Said = { error?: string; riders: number; mine: { place: number; value: number } | null; top: { place: number; name: number; me: boolean }[] };
  const talk = (e: Env, clock: () => number) => async (path: string, body?: object): Promise<Said> => (await answer(new Request(`https://x${path}`, body ? { method: 'POST', body: JSON.stringify(body) } : {}), e, table, clock())).json() as Promise<Said>;
  const key = (n: number): string => n.toString(16).padStart(32, '0');

  it('ranks, keeps each rider\'s best, shares places, and refuses late, copied and strange runs', async () => {
    const e = env(), say = talk(e, () => noon), a = pack(id, run(1)), b = pack(id, run(1.2));
    expect(await say('/list')).toMatchObject({ day: D, riders: 0, top: [], mine: null });
    expect(await say('/run', { key: key(1), name: 5, day: D, run: a })).toMatchObject({ riders: 1, mine: { place: 1 } });
    expect(await say('/run', { key: key(2), name: 6, day: D, run: b })).toMatchObject({ riders: 2, mine: { place: 1, value: worth(1.2) } });
    expect((await say('/run', { key: key(2), name: 6, day: D, run: pack(id, run(0.9)) })).mine).toEqual({ place: 1, name: 6, value: worth(1.2) });
    expect(await say('/run', { key: key(3), name: 7, day: D, run: b })).toEqual({ error: 'copy' });
    expect((await say('/run', { key: key(3), name: 7, day: D, run: pack(id, { ...run(1.2), l: run(1.1).l }) })).top.map((r) => [r.place, r.name, r.me])).toEqual(expect.arrayContaining([[1, 6, false], [1, 7, true], [3, 5, false]]));
    expect(await say('/run?place=3')).toEqual({ name: 5, run: a });
    expect(await say('/run?place=9')).toEqual({ error: 'nobody' });
    expect(await say('/run', { key: key(4), name: 1, day: D - 1, run: a })).toEqual({ error: 'late' });
    expect(await say('/run', { key: key(4), name: NAMES, day: D, run: a })).toEqual({ error: 'broken' });
    expect(await say('/run', { key: 'me', name: 1, day: D, run: a })).toEqual({ error: 'broken' });
    // The key itself is nowhere, and what a rider wants gone is gone.
    expect(JSON.stringify(e.sql.prepare('SELECT * FROM runs').all())).not.toContain(key(1));
    await say('/forget', { key: key(2) });
    expect(await say('/list')).toMatchObject({ riders: 2 });
    await sweep(e, noon + 9 * DAY);
    expect(e.sql.prepare('SELECT COUNT(*) AS n FROM runs').get()).toEqual({ n: 0 });
  });

  it('takes a run begun before midnight for some minutes after it', async () => {
    const say = talk(env(), () => (D + 1) * DAY + 5 * 60_000);
    expect(await say('/run', { key: key(1), name: 5, day: D, run: pack(id, run(1)) })).toMatchObject({ day: D, riders: 1 });
  });

  it('the game: nothing is sent before joining, then the day\'s best at once; offline it waits; leaving deletes', async () => {
    const e = env(), m = new Map<string, string>(), store = { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } };
    let on = true;
    const asked: string[] = [], net = (async (u: string, o?: RequestInit) => { asked.push(`${o?.method ?? 'GET'} ${new URL(u).pathname}`); if (!on) throw new TypeError('offline'); return answer(new Request(u, o), e, table, noon); }) as typeof fetch;
    const line = new LineOfDay(store, () => noon), open = (): WorldList => new WorldList('https://x', store, line, net), t = line.track, placed: string[] = [];
    const w = open(), wait = (): Promise<void> => new Promise((r) => setTimeout(r, 20));
    w.onPlaced = (s) => placed.push(s);
    w.ridden(t, worth(1), 60, () => pack(id, run(1)));
    await wait();
    expect([asked, w.joined, w.rows()]).toEqual([[], false, []]);
    await w.join();
    expect(w.rows()).toEqual([{ place: 1, name: w.myName, text: expect.any(String) as string, me: true }]);
    on = false;
    w.ridden(t, worth(1.3), 60, () => pack(id, run(1.3)));
    await wait();
    expect(placed).toEqual([]);
    on = true;
    const later = open();
    await later.look(true);
    expect((e.sql.prepare('SELECT rank FROM runs').get() as { rank: number }).rank).toBe(fact(id).timed ? worth(1.3) : -worth(1.3));
    expect([later.joined, later.myName, later.rows().length]).toEqual([true, w.myName, 1]);
    expect((await later.leader())!.name).toBe(w.myName);
    later.onPlaced = (s) => placed.push(s);
    later.ridden(t, worth(1.4), 60, () => pack(id, run(1.4)));
    await wait();
    expect(placed).toEqual(['1st of 1 in the world today']);
    on = false;
    await later.leave();
    expect([later.joined, later.note !== '']).toEqual([true, true]);
    on = true;
    await later.leave();
    expect([later.joined, later.rows(), open().joined]).toEqual([false, [], false]);
  });

  it('names nobody typed', () => {
    expect([worldName(0), worldName(NAMES - 1)]).toEqual(['Silent Marmot 0', 'Stormy Seal 99']);
    expect([1, 2, 3, 4, 11, 12, 13, 21, 112].map(nth)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '112th']);
  });
});
