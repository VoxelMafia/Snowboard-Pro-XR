import { type FeaturePlacer, type Feature, SPAWN_L, SPAWN_S } from './FeaturePlacer';
import type { IceWall } from './IceWalls';
import type { Tunnel } from './Tunnels';

/**
 * The sections round the start, laid out once when the game is built (tools/loading/start.ts) and not on every visit:
 * that was five seconds of work on a fast computer, on the page's own thread and on every mountain thread again.
 * They are what section() makes from the same seed, to the last digit (tests/start-sections.test.ts); any other
 * mountain is laid out as before.
 */
export const START_SEED = 1337;
/** How far the kicker view and the rails look down the slope and to the sides at the start, m (the desktop's; a headset sees less). */
const AHEAD = 1536, SIDE = 800;

export interface StartSection { k: number; b: number; list: Feature[]; tunnels: Tunnel[]; walls: IceWall[] }

/** The sections from just behind (s, l) to `ahead` metres down the slope and `side` metres to either side. */
export function sectionsRound(fp: FeaturePlacer, s: number, l: number, ahead: number, side: number): { k0: number; k1: number; b0: number; b1: number } {
  const L = fp.sectionLength;
  return { k0: Math.max(1, Math.floor((s - 80) / L)), k1: Math.floor((s + ahead) / L), b0: fp.bandOf(l - side), b1: fp.bandOf(l + side) };
}

/** Lays the start out and packs it into one string. */
export function packStart(fp: FeaturePlacer): string {
  const { k0, k1, b0, b1 } = sectionsRound(fp, SPAWN_S, SPAWN_L, AHEAD, SIDE), all: StartSection[] = [];
  for (let k = k0; k <= k1; k++) for (let b = b0; b <= b1; b++) {
    all.push({ k, b, list: fp.section(k, b) as Feature[], tunnels: fp.tunnels.tunnels(k, b) as Tunnel[], walls: fp.iceWalls(k, b) as IceWall[] });
  }
  return JSON.stringify(all, pack);
}

/** Gives a placer what packStart made. (After attach, which lays out afresh.) */
export function adoptStart(fp: FeaturePlacer, packed: string): void {
  for (const m of unpackStart(packed)) fp.adoptSection(m.k, m.b, m.list, m.tunnels, m.walls);
}

export function unpackStart(packed: string): StartSection[] {
  return unpack(JSON.parse(packed)) as StartSection[];
}

// JSON knows neither typed arrays nor NaN, infinities and -0: each goes as an object of one key, `$` and what it is.
const ODD: Record<string, number> = { nan: NaN, inf: Infinity, '-inf': -Infinity, '-0': -0 };

function pack(_key: string, v: unknown): unknown {
  if (typeof v === 'number') return Number.isNaN(v) ? { $: 'nan' } : v === Infinity ? { $: 'inf' } : v === -Infinity ? { $: '-inf' } : Object.is(v, -0) ? { $: '-0' } : v;
  if (v instanceof Float32Array) return { $f32: text(v) };
  if (v instanceof Float64Array) return { $f64: text(v) };
  if (ArrayBuffer.isView(v) || v instanceof Map || v instanceof Set || typeof v === 'function') throw new Error(`start sections: no way to pack ${Object.prototype.toString.call(v)}`);
  return v;
}

function unpack(v: unknown): unknown {
  if (typeof v !== 'object' || v === null) return v;
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) if (typeof v[i] === 'object') v[i] = unpack(v[i]); return v; }
  const o = v as Record<string, unknown>;
  if (typeof o.$ === 'string') return ODD[o.$];
  if (typeof o.$f32 === 'string') return new Float32Array(bytes(o.$f32));
  if (typeof o.$f64 === 'string') return new Float64Array(bytes(o.$f64));
  for (const k in o) if (typeof o[k] === 'object') o[k] = unpack(o[k]);
  return o;
}

function text(v: Float32Array | Float64Array): string {
  let s = '';
  for (const x of new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) s += String.fromCharCode(x);
  return btoa(s);
}

function bytes(t: string): ArrayBuffer {
  const s = atob(t), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}
