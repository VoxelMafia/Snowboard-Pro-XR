import { describe, expect, it } from 'vitest';
import { read } from '../src/terrain/halls/Cave';
import { HallMesher, hallPieces } from '../src/terrain/halls/HallMesher';
import { HEART as c } from '../src/terrain/halls/Heart';
import { roofLight } from '../src/terrain/halls/RoofLight';
import { hallWorld } from './hallRider';

const over = (a: { f: Float64Array; ht: Float64Array }, u: number, part: number): number => read(a.f, u) + part * read(a.ht, u);

describe('daylight through the roof of the Heart', () => {
  it('is brightest under the domes, weaker down the walls, none in the open cuts or on the mouths of the ways', () => {
    for (const [a, u] of [[c.room.lane, 180], [c.gallery!.hall.lane, 370]] as const) {
      const x = read(a.c, u), w = read(a.w, u);
      expect(roofLight(c, u, x, over(a, u, 1))).toBeGreaterThan(0.95);
      expect(roofLight(c, u, x + w * 0.95, over(a, u, 0.25))).toBeLessThan(0.4);
    }
    const calm = c.ways[0]!.lane;
    expect(roofLight(c, 40, read(calm.c, 40), over(calm, 40, 1))).toBe(0);
    for (const { lane } of c.ways) expect(roofLight(c, c.room.lane.to + 15, read(lane.c, c.room.lane.to + 15), over(lane, c.room.lane.to + 15, 1))).toBeLessThan(0.15);
  });

  it('lies on the ice alone, and changes nowhere by a step a rider would see', () => {
    const { spline, features } = hallWorld(), mesher = new HallMesher((s) => features.runY(s), (s, l, out) => { spline.toWorldXZ(s, l, out); });
    let most = 0;
    for (let k = 0; k < hallPieces(c, 2); k++) {
      const p = mesher.piece(c, k, 2), y = p.relief;
      for (let v = 0; v < p.verts; v++) {
        most = Math.max(most, -y[v * 2 + 1]! - 1);
        if (p.rock[v]! > -0.02) expect(y[v * 2 + 1]!).toBeGreaterThan(-1.03);
      }
    }
    expect(most).toBeGreaterThan(0.9);
    for (const { a } of c.airs) for (let u = Math.max(a.from, 40) + 1; u < a.to - 1; u++) {
      const at = (q: number): number => roofLight(c, q, read(a.c, q), over(a, q, 1));
      expect(Math.abs(at(u + 1) - at(u)), `u ${u}`).toBeLessThan(0.15);
    }
  });
});
