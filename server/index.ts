import { answer, sweep, type Env } from './day';
import type { TrackFacts } from './judge';
import tracks from './.made/tracks.json';

/** The Cloudflare Worker (wrangler.jsonc). All it does stands in day.ts, which the tests run without Cloudflare. */
export default {
  fetch: (q: Request, env: Env): Promise<Response> => answer(q, env, tracks as TrackFacts[]),
  scheduled: (_: unknown, env: Env): Promise<void> => sweep(env),
};
