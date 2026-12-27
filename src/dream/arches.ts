import type { Tunnel } from '../terrain/Tunnels';
import { BAND } from '../terrain/FeaturePlacer';
import type { LineDef } from './Line';

/**
 * A snow arch across a gorge: a short slim spur with one straight tube through it, so one way runs on over it from
 * rim to rim while another rides the floor beneath. `s` is where the floor goes in, `off` metres right of the side's
 * middle, `long` how far it is through and `hump` how high its back stands over the floor, m.
 */
export interface ArchDef { s: number; off: number; long: number; hump: number }

/** Arches are numbered far above the mountain's own tunnels (those stay under 2 ** 46). */
const FIRST = 2 ** 47;

/** A line's arches as tunnels, by the section and band that keep them. `centre`: the lateral of its middle, `length`: of a section, m. */
export function archesOf(def: LineDef, centre: number, length: number, k: number, b: number): Tunnel[] {
  const out: Tunnel[] = [];
  def.arches?.forEach((a, i) => {
    const l = centre + a.off;
    if (Math.floor(a.s / length) !== k || Math.round(l / BAND) !== b) return;
    out.push({
      id: FIRST + def.face * 64 + i, sa: a.s, sb: a.s + a.long, l, amp: 0, waves: 0, hump: a.hump, dig: 0,
      routes: [{ side: -1, lifted: false, kick: NaN, from: 0, to: a.long }], prof: null, slim: true, dream: true,
    });
  });
  return out;
}
