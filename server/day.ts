import { DAY, dayOf, lineOn } from '../src/campaign/DayPlan';
import { NAMES } from '../src/campaign/WorldName';
import { judge, type TrackFacts } from './judge';

/**
 * The world's list of the line of the day. Kept of a rider: a made-up name (a number, see WorldName), the day's best run,
 * and a print of the key their game made up. No account, no address, no typed word. All of it is gone after a week, or at
 * once when the rider says so.
 */
export interface Database {
  prepare(sql: string): Statement;
  batch(of: Statement[]): Promise<unknown>;
}
export interface Statement {
  bind(...of: unknown[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface Env {
  readonly DB: Database;
  /** How often one address may send something, a minute (counted by Cloudflare, never stored). */
  readonly GATE?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

/** Days kept after their own, and how long after midnight a run begun before it is still taken. */
const KEPT = 7, LATE = 10 * 60_000;
const TOP = 10, LONGEST = 8000;

const SCHEMA = [
  // rank: the lower the better (a time in ms, or points counted down)
  'CREATE TABLE IF NOT EXISTS runs (day INTEGER NOT NULL, rider TEXT NOT NULL, name INTEGER NOT NULL, rank INTEGER NOT NULL, same TEXT NOT NULL, run TEXT NOT NULL, PRIMARY KEY (day, rider)) WITHOUT ROWID',
  'CREATE INDEX IF NOT EXISTS runs_rank ON runs (day, rank)',
  'CREATE UNIQUE INDEX IF NOT EXISTS runs_same ON runs (day, same)',
];
const laid = new WeakSet<Database>();
async function database(env: Env): Promise<Database> {
  if (!laid.has(env.DB)) { await env.DB.batch(SCHEMA.map((q) => env.DB.prepare(q))); laid.add(env.DB); }
  return env.DB;
}

const HEADERS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'cache-control': 'no-store', 'content-type': 'application/json' };
const say = (o: unknown, status = 200): Response => new Response(JSON.stringify(o), { status, headers: HEADERS });
const no = (error: string, status = 400): Response => say({ error }, status);

const print = async (of: string | Uint8Array): Promise<string> => {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', (typeof of === 'string' ? new TextEncoder().encode(of) : of) as BufferSource));
  return Array.from(b.subarray(0, 16), (x) => x.toString(16).padStart(2, '0')).join('');
};
const isKey = (k: unknown): k is string => typeof k === 'string' && /^[0-9a-f]{32}$/.test(k);

export async function answer(q: Request, env: Env, tracks: readonly TrackFacts[], now = Date.now()): Promise<Response> {
  if (q.method === 'OPTIONS') return new Response(null, { headers: HEADERS });
  const url = new URL(q.url), what = `${q.method} ${url.pathname}`, today = dayOf(now);
  try {
    if (what === 'GET /list') return say(await list(await database(env), today, now, url.searchParams.get('me') ?? ''));
    if (what === 'GET /run') {
      const place = Number(url.searchParams.get('place'));
      if (!Number.isInteger(place) || place < 1 || place > 1e6) return no('place');
      const r = await (await database(env)).prepare('SELECT name, run FROM runs WHERE day = ? ORDER BY rank, rider LIMIT 1 OFFSET ?').bind(today, place - 1).first<{ name: number; run: string }>();
      return r ? say(r) : no('nobody', 404);
    }
    if (what !== 'POST /run' && what !== 'POST /forget') return no('what', 404);
    if (env.GATE && !(await env.GATE.limit({ key: q.headers.get('cf-connecting-ip') ?? '' })).success) return no('busy', 429);
    const text = await q.text();
    if (text.length > LONGEST) return no('broken');
    let o: { key?: unknown; name?: unknown; day?: unknown; run?: unknown } | null;
    try { o = JSON.parse(text) as typeof o; } catch { return no('broken'); }
    if (!o || !isKey(o.key)) return no('broken');
    const rider = await print(o.key), db = await database(env);
    if (what === 'POST /forget') {
      await db.prepare('DELETE FROM runs WHERE rider = ?').bind(rider).run();
      return say({ forgotten: true });
    }
    const { day, name } = o;
    if (day !== today && !(day === today - 1 && now - today * DAY < LATE)) return no('late');
    if (!Number.isInteger(name) || (name as number) < 0 || (name as number) >= NAMES || typeof o.run !== 'string') return no('broken');
    const t = tracks.find((x) => x.id === lineOn(day as number));
    if (!t) return no('version');
    const said = judge(o.run, t);
    if (typeof said === 'string') return no(said);
    const same = await print(said.ride), rank = t.timed ? said.value : -said.value;
    // (the leader's run can be fetched, to ride against it: whoever sends it in again as their own gets no place for it)
    const other = await db.prepare('SELECT rider FROM runs WHERE day = ? AND same = ?').bind(day, same).first<{ rider: string }>();
    if (other && other.rider !== rider) return no('copy');
    await db.prepare('INSERT INTO runs (day, rider, name, rank, same, run) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (day, rider) DO UPDATE SET name = excluded.name, rank = excluded.rank, same = excluded.same, run = excluded.run WHERE excluded.rank < runs.rank')
      .bind(day, rider, name, rank, same, o.run).run();
    return say(await list(db, day as number, now, rider));
  } catch (e) {
    console.error(e);
    return no('down', 503);
  }
}

/** The best ten of a day, how many riders there are, and where `me` (a rider's print) stands. */
async function list(db: Database, day: number, now: number, me: string): Promise<object> {
  const { results } = await db.prepare('SELECT rider, name, rank FROM runs WHERE day = ? ORDER BY rank, rider LIMIT ?').bind(day, TOP).all<{ rider: string; name: number; rank: number }>();
  const riders = results.length < TOP ? results.length : (await db.prepare('SELECT COUNT(*) AS n FROM runs WHERE day = ?').bind(day).first<{ n: number }>())!.n;
  const mine = /^[0-9a-f]{32}$/.test(me) ? await db.prepare('SELECT name, rank, (SELECT COUNT(*) FROM runs b WHERE b.day = a.day AND b.rank < a.rank) + 1 AS place FROM runs a WHERE day = ? AND rider = ?').bind(day, me).first<{ name: number; rank: number; place: number }>() : null;
  // (the same result is the same place)
  let place = 0;
  const top = results.map((r, i) => { if (i === 0 || r.rank !== results[i - 1]!.rank) place = i + 1; return { place, name: r.name, value: Math.abs(r.rank), me: r.rider === me }; });
  return { day, now, riders, top, mine: mine && { place: mine.place, name: mine.name, value: Math.abs(mine.rank) } };
}

/** Once a day: what is older than a week goes. */
export async function sweep(env: Env, now = Date.now()): Promise<void> {
  await (await database(env)).prepare('DELETE FROM runs WHERE day < ?').bind(dayOf(now) - KEPT).run();
}
