/** What a line of a word is made of: the trick's name (white) or what it earned (gold). */
export type LineKind = 'name' | 'gold';
export interface Line { text: string; kind: LineKind; /** Size against the smallest name line. */ size: number; width: number }
export interface Poster { lines: Line[]; /** Width and height of the block, em. */ width: number; height: number }

/** Height of a capital letter, and the snow between two lines, em. */
export const CAP = 0.86, GAP = 0.2;
/** More letters than this nobody reads at speed. */
const MAX_CHARS = 44;
/** A line grows at most this much to fill the block. */
const STRETCH = 1.5;

/**
 * A trick's name set like a poster: up to four short lines, each as wide as the block, and what it earned in
 * gold under it. A long name in one line would be twenty metres wide and past before it is read;
 * a compact block is taken in at a glance.
 */
export function poster(name: string, gold: string, measure: (text: string) => number): Poster {
  const words: string[] = []; // ("Switch BS 540 (switch)": taken off and landed switch, "to switch" on a sign without brackets)
  let chars = 0;
  for (const w of name.toUpperCase().replace('(SWITCH)', 'TO SWITCH').replace(/[()]/g, '').split(/\s+/)) {
    if (!w || (chars > 0 && (chars += w.length + 1) > MAX_CHARS)) continue;
    if (chars === 0) chars = w.length;
    words.push(w.slice(0, 18));
  }
  // "FS 360" and "LANDS ON" stay together: two letters alone on a line are lost.
  const whole = measure(words.join(' '));
  const rows = Math.min(words.length, whole <= 4.6 ? 1 : whole <= 9 ? 2 : whole <= 15 ? 3 : 4);
  const texts = rows > 0 ? split(words, rows, measure) : [];
  const lines: Line[] = texts.map((text) => ({ text, kind: 'name', size: 1, width: measure(text) }));
  let width = lines.reduce((w, l) => Math.max(w, l.width), 0);
  if (gold) { const w = measure(gold); width = Math.max(width, w * 0.7); lines.push({ text: gold, kind: 'gold', size: 1, width: w }); }
  let height = -GAP;
  for (const l of lines) {
    l.size = l.kind === 'gold' ? Math.max(0.6, Math.min(0.95, width / l.width)) : Math.max(1, Math.min(STRETCH, width / l.width));
    height += l.size * CAP + GAP;
  }
  return { lines, width, height: Math.max(0, height) };
}

/** The words over `rows` lines so that the longest line is as short as can be; "CORK 1080" stays together where that costs little. */
function split(words: readonly string[], rows: number, measure: (text: string) => number): string[] {
  let best: string[] = [], least = Infinity;
  const torn = (at: number): number => (at > 0 && /^\d/.test(words[at]!) && !/^\d/.test(words[at - 1]!) && words[at - 1] !== 'TO' ? 1 : at > 0 && words[at - 1] === 'TO' ? 4 : 0);
  const go = (from: number, left: number, out: string[], widest: number): void => {
    if (widest >= least) return;
    if (left === 1) {
      const last = words.slice(from).join(' '), w = Math.max(widest, measure(last) + torn(from));
      if (w < least) { least = w; best = [...out, last]; }
      return;
    }
    for (let to = from + 1; to <= words.length - left + 1; to++) {
      const text = words.slice(from, to).join(' ');
      go(to, left - 1, [...out, text], Math.max(widest, measure(text) + torn(from)));
    }
  };
  go(0, rows, [], 0);
  return best;
}
