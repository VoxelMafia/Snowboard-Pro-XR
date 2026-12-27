import type { Cave, WayName } from './Cave';
import { HEART } from './Heart';
import { WINDERS } from './Winders';

/** The halls were cut to fit the snow of the game's own mountain: any other seed has none. */
const SEED = 1337;
const NONE: readonly Cave[] = [];
const ALL: readonly Cave[] = [HEART];

const WINDING: readonly Cave[] = [...ALL, ...WINDERS];
/** `winds`: the winding tunnels of the other sides too. */
export function hallsOn(seed: number, winds = false): readonly Cave[] { return seed !== SEED ? NONE : winds ? WINDING : ALL; }

/** Where a hall takes riders in and gives them back (s down the hill, l across), for the lines that lead through it. */
export interface HallMouths { in: { s: number; l: number }; outs: readonly { way: WayName; s: number; l: number }[] }
export const HALLS: readonly HallMouths[] = ALL.map((c) => ({
  in: { s: c.sa, l: c.l + c.ways[0]!.lane.c[0]! },
  outs: c.ways.map(({ name, lane }) => ({ way: name, s: c.sa + lane.to, l: c.l + lane.c[lane.to]! })),
}));
