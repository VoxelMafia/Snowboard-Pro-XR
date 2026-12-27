import { STATIONS, isStation } from '../audio/Radio';
import type { FlagStore } from '../flow/DreamPolicy';

const KEY = 'sbx.settings';
/** What earlier visits leave on a device, also when no setting was ever changed there. */
const TRACES = ['sbx.keyHints', 'sbx.scoreBest', 'sbx.progress.v1', 'sbx.name', 'sbx.pace2', 'sbx.dreamSeen', 'sbx.vrRunDone'];

/** The player's own choices, remembered on this device. An address like ?view= or ?quality= still wins over them. */
export interface Choices {
  view: 'first' | 'third';
  /** 0 .. 1. */
  sound: number;
  /** Mouse speed, 1 = as built. */
  mouse: number;
  /** First-person field of view, degrees. */
  fov: number;
  autoJump: boolean;
  /** Pad rumble, 0 .. 1. */
  rumble: number;
  /** Read once, when the page opens. */
  graphics: 'auto' | 'desktop' | 'quest';
  /** Open a visit with the dream run. */
  dream: boolean;
  /** The synthwave radio: on or off, which station (an id from STATIONS), and how loud (0 .. 1). */
  radio: boolean;
  station: string;
  music: number;
  /** Points and the leaderboard on screen while riding. */
  scores: boolean;
  /** The names of tricks standing on the mountain. */
  words: boolean;
  /** First-person view turning with spins and flips (full), spins only, or not at all. */
  trickCam: 'full' | 'spins' | 'off';
}
export const DEFAULTS: Readonly<Choices> = { view: 'third', sound: 1, mouse: 1, fov: 100, autoJump: true, rumble: 1, graphics: 'auto', dream: false, radio: false, station: STATIONS[0]!.id, music: 0.6, scores: true, words: true, trickCam: 'full' };
export const LIMITS = { sound: [0, 1], mouse: [0.4, 2.4], fov: [80, 115], rumble: [0, 1], music: [0, 1] } as const;
const WORDS: { readonly [K in 'view' | 'graphics' | 'trickCam']: readonly Choices[K][] } = { view: ['first', 'third'], graphics: ['auto', 'desktop', 'quest'], trickCam: ['full', 'spins', 'off'] };

export class Settings {
  readonly now: Choices = { ...DEFAULTS };
  onChange: ((what: keyof Choices) => void) | null = null;

  constructor(private readonly store: FlagStore) {
    let saved: Partial<Record<keyof Choices, unknown>> = {};
    const kept = store.get(KEY);
    try { saved = (JSON.parse(kept ?? '{}') ?? {}) as typeof saved; } catch { /* damaged: the defaults */ }
    for (const k of Object.keys(DEFAULTS) as (keyof Choices)[]) if (valid(k, saved[k])) (this.now as unknown as Record<string, unknown>)[k] = saved[k];
    if (kept === null) {
      // The first visit starts behind the rider. Whoever rode here before that was so keeps their own eyes.
      if (TRACES.some((k) => store.get(k) !== null)) this.now.view = 'first';
      store.set(KEY, JSON.stringify({ view: this.now.view }));
    }
  }

  set<K extends keyof Choices>(what: K, value: Choices[K]): void {
    if (!valid(what, value) || this.now[what] === value) return;
    this.now[what] = value;
    this.store.set(KEY, JSON.stringify(this.now));
    this.onChange?.(what);
  }
}

function valid(what: keyof Choices, v: unknown): boolean {
  if (what === 'view' || what === 'graphics' || what === 'trickCam') return (WORDS[what] as readonly unknown[]).includes(v);
  if (what === 'autoJump' || what === 'dream' || what === 'radio' || what === 'scores' || what === 'words') return typeof v === 'boolean';
  if (what === 'station') return isStation(v);
  return typeof v === 'number' && v >= LIMITS[what][0] && v <= LIMITS[what][1];
}
