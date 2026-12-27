import { expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { BAND } from '../src/terrain/FeaturePlacer';
import { FACES } from '../src/terrain/MountainShape';
import { QUEST } from '../src/vr/QualityProfile';

type Inst = { count: number; geometry: { getAttribute(n: string): { count: number }; index: { count: number } | null } };
const MESHES = ['trees', 'treesFar', 'treesSpeck', 'treesDot', 'birches', 'birchesFar'] as const;

it('the forests of the tracks stay inside the headset budget, and no tree goes missing for it', async () => {
  const ctx: unknown = new Proxy({}, { get: () => () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }), set: () => true });
  (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  const { TerrainRenderer } = await import('../src/render/TerrainRenderer');
  const { setModelDetail } = await import('../src/render/Models');
  setModelDetail(false);
  const seed = 1337, { spline, features: fp, shape, finish } = campaignWorld(seed, true);
  const terrain = new ChunkGenerator(spline, { seed, seam: shape, decorate: (c, g) => { fp.decorate(c, g); finish(c, g); }, surfaceAt: (s, l) => fp.surfaceAt(s, l), depthAt: (s, l) => fp.snowDepth(s, l), lipAt: (s, l) => fp.lipAt(s, l) });
  fp.attach(terrain);
  const tris = (m: Inst) => m.count * ((m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3);
  // (the three with the most trees, and Skylight; all 21 take four minutes: 101,000 triangles at most with the two lighter trees, 268,000 without)
  for (const id of ['the-long-one', 'timber-line', 'pillow-drop', 'skylight']) {
    const n = TRACKS.findIndex((d) => d.id === id);
    const t = trackNo(n)!, b = Math.round(t.centre / BAND), most = [0, 0];
    const views = [false, true].map((light) => { const view = new TerrainRenderer(terrain, fp, {
      seed, ahead: QUEST.nearAhead, cell: QUEST.nearCell, visualWidth: QUEST.nearWidth, treesPerChunk: QUEST.nearTrees,
      tileSplit: QUEST.nearTileSplit, rowsPerTile: QUEST.nearRowsPerTile, groundShadows: false, spread: true, faces: FACES,
    }); if (!light) (view as unknown as { speckFrom: number }).speckFrom = Infinity; return view; });
    for (let s = t.start; s < t.finish; s += 400) {
      const l = fp.corridorCenter(s, b);
      const [plain, light] = views.map((view, i) => {
        view.update(s, l);
        for (let k = 0; k < 400 && (view as unknown as { wanted: Set<number> }).wanted.size > 0; k++) view.update(s, l);
        expect((view as unknown as { wanted: Set<number> }).wanted.size, `${t.def.id} at ${s | 0}: ring complete`).toBe(0);
        const all = MESHES.map((m) => (view as unknown as Record<string, Inst | null>)[m]).filter((m) => m !== null) as Inst[];
        most[i] = Math.max(most[i]!, all.reduce((sum, m) => sum + tris(m), 0));
        return all.reduce((sum, m) => sum + m.count, 0);
      });
      expect(light, `${t.def.id} at ${s | 0}`).toBe(plain);
    }
    expect(most[1], id).toBeLessThan(QUEST.maxTriangles * 0.55);
    expect(most[1], id).toBeLessThan(most[0]! * 0.42);
  }
  setModelDetail(true);
}, 600_000);
