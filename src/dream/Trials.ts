/**
 * The ice halls are on every mountain (?halls=0 leaves them out). What is there only when the address asks for it, until it
 * rides well enough for everybody: ?lines=1 the dream lines;
 * ?winds=1 the mountain winds down in bends (terrain/Winding) instead of straight. Read here once and handed on to every
 * thread that lays the mountain out, so all of them lay the same one.
 */
export interface Trials { lines?: boolean; halls?: boolean; winds?: boolean }

export function trialsFrom(params: URLSearchParams): Trials {
  return { lines: params.get('lines') === '1', halls: params.get('halls') !== '0',
    // (a campaign track is cut to the metre for the straight mountain, and a room's friends are on it)
    winds: params.get('winds') === '1' && !params.has('track') && !params.has('room') && !params.has('host') };
}

/**
 * Where a page that was opened with ?winds=1 has to go before track `id` is ridden (null: before the free mountain is):
 * its new query, or null to stay. A track's times and ghosts are those of the straight mountain, so it is never ridden on the bent one.
 */
export function trackAddress(now: string, id: string | null): string | null {
  const q = new URLSearchParams(now);
  if (q.get('winds') !== '1' || q.has('room') || q.has('host') || q.has('track') === (id !== null)) return null;
  if (id === null) q.delete('track'); else q.set('track', id);
  return `?${q}`;
}
/** The same for a room: into `code`, or to open one ('', ?host=1). Friends are on the straight mountain. */
export function meetAddress(now: string, code: string): string | null {
  const q = new URLSearchParams(now);
  if (!trialsFrom(q).winds) return null;
  if (code) q.set('room', code); else q.set('host', '1');
  return `?${q}`;
}
/**
 * A name for the snow that is ridden with these on: runs kept on other snow are other runs. The game's own mountain has none, as
 * before the halls were part of it: they lie under the snow, so its runs still fit but at their mouths (GhostRiders.open).
 */
export const trialName = (t: Trials): string => (t.lines ? (t.halls ? 'lineshalls' : 'lines') : t.halls || t.winds ? '' : 'nohalls') + (t.winds ? 'winds' : '');
