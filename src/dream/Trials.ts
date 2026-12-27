/**
 * What is on this mountain only when the address asks for it, until it rides well enough for everybody:
 * ?lines=1 the dream lines, ice halls and all; ?halls=1 only the halls;
 * ?winds=1 the mountain winds down in bends (terrain/Winding) instead of straight. Read here once and handed on to every
 * thread that lays the mountain out, so all of them lay the same one.
 */
export interface Trials { lines?: boolean; halls?: boolean; winds?: boolean }

export function trialsFrom(params: URLSearchParams): Trials {
  const lines = params.get('lines') === '1';
  return { lines, halls: lines ? params.get('halls') !== '0' : params.get('halls') === '1',
    // (a campaign track is cut to the metre for the straight mountain, and a room's friends are on it)
    winds: params.get('winds') === '1' && !params.has('track') && !params.has('room') };
}
/** A name for the snow that is ridden with these on: runs kept on other snow are other runs. */
export const trialName = (t: Trials): string => (t.lines ? 'lines' : '') + (t.halls ? 'halls' : '') + (t.winds ? 'winds' : '');
