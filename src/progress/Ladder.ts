import type { FlagStore } from '../flow/DreamPolicy';
import { heliPeaks } from './Progress';

/** Colours of a jacket: the shell, its trim (hem, cuffs, seams) and the storm flap. */
export interface Jacket { readonly main: number; readonly trim: number; readonly flap: number }
/** A board: the colour that glows round its edge, and the deck in between (the lacquer, the sky's sheen on it, the stance marks). */
export interface Board { readonly edge: number; readonly deck: { readonly top: string; readonly sheen: string; readonly marks: string } }
/** Snow off the board: two colours its crystals flash in; null = snow. 'board' = the colour the board glows in. */
export type Trail = readonly [number, number] | 'board' | null;

/** One look: from `level` on it can be worn. */
interface Worn<T> { readonly id: string; readonly name: string; readonly level: number; readonly look: T }
export interface Looks { readonly jacket: Jacket; readonly board: Board; readonly trail: Trail }
export type Kind = keyof Looks;

const BLACK = { top: '#0a0b0d', sheen: 'rgba(200,215,235,0.16)' };
const board = (id: string, name: string, level: number, edge: number, deck: { top: string; sheen: string } = BLACK, marks = `${css(edge)}b3`): Worn<Board> => ({ id, name, level, look: { edge, deck: { ...deck, marks } } });
export function css(c: number): string { return `#${c.toString(16).padStart(6, '0')}`; }

/**
 * What the levels bring: looks, nothing that rides better. The first of each kind is what every rider starts with; the
 * others are there to be chosen and never put on by themselves.
 */
export const LOOKS: { readonly [K in Kind]: readonly Worn<Looks[K]>[] } = {
  jacket: [
    { id: 'black', name: 'Classic black', level: 1, look: { main: 0x1c1d20, trim: 0x111214, flap: 0x2a2c30 } },
    { id: 'red', name: 'First red', level: 3, look: { main: 0xc0141c, trim: 0x5e0a0f, flap: 0x8c0f16 } },
    { id: 'ice', name: 'Ice blue', level: 6, look: { main: 0x4fa3cf, trim: 0x1c4a68, flap: 0x2f7299 } },
    { id: 'moss', name: 'Moss green', level: 9, look: { main: 0x4a5c2c, trim: 0x232d15, flap: 0x36441f } },
    { id: 'bone', name: 'Bone white', level: 12, look: { main: 0xcfc8b8, trim: 0x6d675a, flap: 0xa39c8b } },
    { id: 'sundown', name: 'Sundown', level: 15, look: { main: 0xe0641c, trim: 0x6b1f3a, flap: 0xa83a2c } },
  ],
  board: [
    board('neon', 'Neon green', 1, 0x39ff14),
    board('ice', 'Ice', 2, 0x00e5ff),
    board('magma', 'Magma', 5, 0xff5a00),
    board('violet', 'Ultraviolet', 8, 0xa64dff),
    board('white', 'Whiteout', 10, 0xff2bd6, { top: '#eef0f2', sheen: 'rgba(255,255,255,0.55)' }, 'rgba(20,22,26,0.55)'),
    board('gold', 'Gold', 14, 0xffc400, { top: '#5a3f0a', sheen: 'rgba(255,226,150,0.5)' }),
  ],
  trail: [
    { id: 'snow', name: 'Fresh snow', level: 1, look: null },
    { id: 'gold', name: 'Gold dust', level: 4, look: [0xffb21a, 0xffe08a] },
    { id: 'aurora', name: 'Northern light', level: 7, look: [0x2bff9a, 0x8f5bff] },
    { id: 'embers', name: 'Embers', level: 11, look: [0xff3a0a, 0xffa02e] },
    { id: 'glow', name: 'Board glow', level: 13, look: 'board' },
  ],
};
export const KINDS: readonly Kind[] = ['jacket', 'board', 'trail'];
/** How a kind is spoken of behind a look's name; the snow says it itself. */
const SAID: Record<Kind, string> = { jacket: ' jacket', board: ' board', trail: ' snow trail' };

/** One rung of the ladder: what a level opens, in words. */
export interface Reward { readonly level: number; readonly kind: Kind | 'peak'; readonly id: string; readonly text: string }
export const REWARDS: readonly Reward[] = [
  ...KINDS.flatMap((kind) => LOOKS[kind].filter((l) => l.level > 1).map((l) => ({ level: l.level, kind, id: l.id, text: l.name + SAID[kind] }))),
  ...heliPeaks(0, 0).filter((p) => p.level > 0).map((p) => ({ level: p.level + 1, kind: 'peak' as const, id: p.id, text: `${p.name} by helicopter` })),
].sort((a, b) => a.level - b.level);

/** What came with the levels after `from` up to `to`. */
export const between = (from: number, to: number): readonly Reward[] => REWARDS.filter((r) => r.level > from && r.level <= to);
/** The next rung above `level`; none at the top. */
export const above = (level: number): readonly Reward[] => { const next = REWARDS.find((r) => r.level > level)?.level; return next === undefined ? [] : REWARDS.filter((r) => r.level === next); };
/** "New: Magma board, Cornice Ridge by helicopter"; '' when there is nothing. */
export const news = (from: number, to: number): string => { const r = between(from, to); return r.length ? `New: ${r.map((x) => x.text).join(', ')}` : ''; };
/** "Level 5 brings: Magma board"; '' at the top. */
export const ahead = (level: number): string => { const r = above(level); return r.length ? `Level ${r[0]!.level} brings: ${r.map((x) => x.text).join(', ')}` : ''; };

const KEY = 'sbx.look';
export type Choice = Record<Kind, string>;

/** What this rider wears, out of what the level has opened. Kept on the device; never changed but by choosing. */
export class Wardrobe {
  /** Every look open (?unlock). */
  allOpen = false;
  /** Something else is worn now (or the same again: a save was loaded). */
  onChange: (() => void) | null = null;
  private chosen: Partial<Choice> = {};
  /** The level the player has last looked at the rewards with. */
  private seen = 1;

  constructor(private readonly store: FlagStore, private readonly rank: () => { readonly level: number; readonly points: number }) { this.load(); }

  /** Read what is stored (again: a save code was loaded). */
  load(): void {
    const o = lookIn(this.store);
    this.chosen = o.chosen; this.seen = o.seen;
    this.onChange?.();
  }

  get level(): number { return this.rank().level; }
  get points(): number { return this.rank().points; }
  open(level: number): boolean { return this.allOpen || level <= this.level; }

  /** The look worn; what is not open here (or not known to this version) stays in the cupboard. */
  worn<K extends Kind>(kind: K): Worn<Looks[K]> {
    const all = LOOKS[kind], own = all.find((l) => l.id === this.chosen[kind]);
    return own && this.open(own.level) ? own : all[0]!;
  }

  wear(kind: Kind, id: string): boolean {
    const l = LOOKS[kind].find((x) => x.id === id);
    if (!l || !this.open(l.level)) return false;
    this.chosen[kind] = id;
    this.keep();
    this.onChange?.();
    return true;
  }

  /** Looks opened since the player last had a look. */
  get fresh(): readonly Reward[] { return between(this.seen, this.level).filter((r) => r.kind !== 'peak'); }
  look(): void { if (this.level > this.seen) { this.seen = this.level; this.keep(); } }

  private keep(): void { this.store.set(KEY, JSON.stringify({ ...this.chosen, seen: this.seen })); }
}

/** The looks chosen on this device, by name of their kind (nothing chosen: not there). */
export function lookIn(store: FlagStore): { chosen: Partial<Choice>; seen: number } {
  const chosen: Partial<Choice> = {};
  let seen = 1;
  try {
    const o = JSON.parse(store.get(KEY) || '{}') as Partial<Record<Kind | 'seen', unknown>>;
    for (const k of KINDS) if (LOOKS[k].some((l) => l.id === o[k])) chosen[k] = o[k] as string;
    if (typeof o.seen === 'number' && o.seen >= 1) seen = Math.floor(o.seen);
  } catch { /* damaged: as if nothing was chosen */ }
  return { chosen, seen };
}

/** Take over looks from another device, for the kinds this one has chosen nothing for. */
export function joinLook(store: FlagStore, from: Partial<Choice>): void {
  const { chosen, seen } = lookIn(store);
  const more = KINDS.filter((k) => !chosen[k] && LOOKS[k].some((l) => l.id === from[k]));
  if (more.length === 0) return;
  for (const k of more) chosen[k] = from[k]!;
  store.set(KEY, JSON.stringify({ ...chosen, seen }));
}
