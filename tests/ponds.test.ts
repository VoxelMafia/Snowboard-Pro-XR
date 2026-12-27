import { describe, expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, POND_SINK } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

/**
 * Mountain water the way alpine tarns look: the water lies down in a basin below its snowy shore,
 * the shore is lobed and its own for every pond (never a rounded square), it is darkest out in the
 * deep middle, and little tarns lie on the gentle benches of the forest and bowl worlds.
 */
describe('tarns and ponds', () => {
  const seed = 1337;
  const spline = new SlopeSpline({ seed });
  const fp = new FeaturePlacer(seed);
  const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate });
  terrain.getChunk(0);
  const ponds: ReturnType<FeaturePlacer['section']>[number][] = [];
  let tarns = 0;
  for (let k = 1; k <= 40; k++) for (let b = -2; b <= 2; b++) {
    for (const f of fp.section(k, b)) {
      if (f.kind !== 'pond' || !fp.pondFits(f, terrain)) continue;
      ponds.push(f);
      if (f.wild) tarns++;
    }
  }

  it('little tarns lie on the benches: a few dozen over the mountain, each holding open water', () => {
    expect(tarns).toBeGreaterThanOrEqual(12);
    for (const f of ponds) {
      if (!f.wild) continue;
      const sc = f.s + f.inRun + f.deck / 2;
      expect(fp.surfaceAt(sc, f.lateral), `tarn at ${f.s}`).toBe('water');
    }
  }, 60000);

  it('the water lies in a basin, about POND_SINK below the snow round it', () => {
    for (const f of ponds) {
      const sc = f.s + f.inRun + f.deck / 2;
      const water = terrain.heightLocal(sc, f.lateral);
      // The shore's top in every direction, within 8 m of the water's edge: where the ground leans the rim is narrow and falls away behind.
      const rims: number[] = [];
      for (let i = 0; i < 24; i++) {
        const ds = Math.cos((i / 12) * Math.PI), dl = Math.sin((i / 12) * Math.PI);
        let r = 0, top = -Infinity;
        while (r < 60 && fp.waterAt(sc + ds * r, f.lateral + dl * r) > 0.02) r += 0.25;
        for (let x = 0; x <= 8; x += 0.5) top = Math.max(top, terrain.heightLocal(sc + ds * (r + x), f.lateral + dl * (r + x)));
        rims.push(top - water);
      }
      const at = `pond at ${f.s.toFixed(0)}/${f.lateral.toFixed(0)}`;
      expect(Math.min(...rims), at).toBeGreaterThan(0); // (nowhere does the water stand over its shore; it is lowest downhill, where a skimmer rides out)
      expect(Math.max(...rims), at).toBeGreaterThan(POND_SINK * 0.6);
    }
  }, 120000);

  it('no pond lies at the foot of a wall: the bank above the water can be ridden and landed on', () => {
    // (54 degrees at the worst until 2026-12-27, and most riders who came off its edge crashed onto the flat)
    for (const f of ponds) {
      let steepest = 0;
      for (let u = 0; u <= f.inRun; u++) {
        steepest = Math.max(steepest, (terrain.heightLocal(f.s + u, f.lateral) - terrain.heightLocal(f.s + u + 6, f.lateral)) / 6);
      }
      expect(Math.atan(steepest) * 180 / Math.PI, `bank above the pond at ${f.s.toFixed(0)}/${f.lateral.toFixed(0)}`).toBeLessThan(48);
    }
  }, 60000);

  it('every shore is lobed and its own, and the middle is the deep part', () => {
    const shapes = new Set<string>();
    for (const f of ponds) {
      const sc = f.s + f.inRun + f.deck / 2;
      // Reach of the water from the middle in 12 directions, in its own half sizes.
      const reach: number[] = [];
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        let r = 0;
        while (r < 1.2 && fp.waterAt(sc + Math.cos(a) * r * f.deck / 2, f.lateral + Math.sin(a) * r * f.width / 2) > 0.5) r += 0.02;
        reach.push(r);
      }
      // A rounded square reaches ~1.2x as far on the diagonals as on the axes; a tarn does not keep to that.
      const axes = (reach[0]! + reach[3]! + reach[6]! + reach[9]!) / 4;
      const diag = (reach[1]! + reach[2]! + reach[4]! + reach[5]! + reach[7]! + reach[8]! + reach[10]! + reach[11]!) / 8;
      expect(diag / axes, `pond at ${f.s.toFixed(0)}`).toBeLessThan(1.12);
      shapes.add(reach.map((r) => Math.round(r * 10)).join(','));
      expect(fp.waterDepthAt(sc, f.lateral)).toBeGreaterThan(0.5);
      expect(Math.max(...reach)).toBeLessThan(1);
    }
    expect(shapes.size).toBeGreaterThan(ponds.length * 0.6);
  }, 60000);
});
