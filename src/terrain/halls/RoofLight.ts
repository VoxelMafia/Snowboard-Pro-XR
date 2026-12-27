import { smooth01 } from '../SurfaceNets';
import { type Cave, type Lane, read, wide } from './Cave';
import { fromCuts } from './HallCuts';

/**
 * Daylight through a hall's roof. In a real ice cave the ceiling itself is the lamp: where the ice over
 * it is a few metres thin it glows turquoise, toward the walls, where it thickens, it goes to deep blue.
 * This says where it is thin; the light and its colours are the material's (render/IceMaterial).
 *
 * How much of it a hall's dome, a way's vault and the gallery's (which has a light of its own) let through.
 */
const DOME = 1, VAULT = 0.7, HIGH_UP = 0.3;

/** How far (u, x, over) is from the middle of a volume: 1 on its walls, about. */
export function offMiddle(c: Cave, a: Lane, u: number, x: number, over: number): number {
  const ht = read(a.ht, u);
  return Math.hypot((x - read(a.c, u)) / wide(c, a, u), (over - read(a.f, u) - ht * 0.4) / (ht * 0.6));
}

/** How much daylight comes through the roof at (u, x), `over` metres over the run: 0 (low on the walls, or out in the open cuts, which have the sky itself) .. 1. */
export function roofLight(c: Cave, u: number, x: number, over: number): number {
  const deep = smooth01(fromCuts(c, u) / 24);
  if (deep === 0) return 0;
  // (round the mouths of the ways each has its own colour, which tells them apart: no daylight over it there)
  const end = c.room.lane.to, tube = VAULT * (1 - 0.9 * smooth01((u - end + 40) / 30) * smooth01((end + 110 - u) / 50));
  let thin = 0;
  for (let i = 0; i < c.airs.length; i++) {
    const { a, room, window } = c.airs[i]!;
    if (window || u < a.from || u > a.to) continue;
    const up = smooth01(((over - read(a.f, u)) / read(a.ht, u) - 0.15) / 0.75), near = smooth01((1.6 - offMiddle(c, a, u, x, over)) / 0.4);
    // (a room begins and ends without an edge in the light)
    const ends = room ? smooth01((u - a.from) / 30) * smooth01((a.to - u) / 30) : 1;
    thin = Math.max(thin, (room ? DOME : a === c.gallery?.lane ? HIGH_UP : tube) * up * near * ends);
  }
  return thin * deep;
}

/** Lays it on vertex v, whose ice is there already: aRelief.y goes on below -1, which is deep inside. The floor has none. */
export function lightRoof(relief: Float32Array, rock: Float32Array, v: number, light: number): void { relief[v * 2 + 1] = relief[v * 2 + 1]! + rock[v]! * light; }
