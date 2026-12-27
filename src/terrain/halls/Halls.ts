import type { Cave, WayName } from './Cave';
import { HEART } from './Heart';

/** The halls were cut to fit the snow of the game's own mountain: any other seed has none. */
const SEED = 1337;
const NONE: readonly Cave[] = [];
const ALL: readonly Cave[] = [HEART];

export function hallsOn(seed: number): readonly Cave[] { return seed === SEED ? ALL : NONE; }

/** Where a hall takes riders in and gives them back (s down the hill, l across), for the lines that lead through it. */
export interface HallMouths { in: { s: number; l: number }; outs: readonly { way: WayName; s: number; l: number }[] }
export const HALLS: readonly HallMouths[] = ALL.map((c) => ({
  in: { s: c.sa, l: c.l + c.ways[0]!.lane.c[0]! },
  outs: c.ways.map(({ name, lane }) => ({ way: name, s: c.sa + lane.to, l: c.l + lane.c[lane.to]! })),
}));
