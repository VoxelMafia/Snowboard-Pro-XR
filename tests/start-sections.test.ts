import { describe, expect, it } from 'vitest';
import { SPAWN_L, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { adoptStart, packStart, unpackStart } from '../src/terrain/StartSections';
import { startMountain } from '../tools/loading/startMountain';

describe('the sections round the start, laid out by the build', () => {
  const made = startMountain(), packed = packStart(made.features);

  it('come back to the last digit', () => {
    const back = unpackStart(packed);
    expect(back.length).toBeGreaterThan(40);
    for (const m of back) expect(m).toEqual({ k: m.k, b: m.b, list: made.features.section(m.k, m.b), tunnels: made.features.tunnels.tunnels(m.k, m.b), walls: made.features.iceWalls(m.k, m.b) });
  });

  it('are the same mountain: its ground, its next sections, all laid out at once', () => {
    const given = startMountain();
    adoptStart(given.features, packed);
    for (const m of unpackStart(packed)) expect(given.features.sectionReady(m.k, m.b), `${m.k} ${m.b}`).toBe(true);
    const last = Math.max(...unpackStart(packed).map((m) => m.k)), at = made.features.bandOf(SPAWN_L);
    for (let b = at - 1; b <= at + 1; b++) expect(given.features.section(last + 1, b)).toEqual(made.features.section(last + 1, b));
    for (let s = SPAWN_S - 40; s < SPAWN_S + 1500; s += 23) for (let l = SPAWN_L - 300; l <= SPAWN_L + 300; l += 37) {
      expect(given.features.snowDepth(s, l)).toBe(made.features.snowDepth(s, l));
      expect(given.features.surfaceAt(s, l)).toBe(made.features.surfaceAt(s, l));
    }
    const a = given.ground, b = made.ground;
    for (let i = Math.floor(SPAWN_S / 32); i < SPAWN_S / 32 + 24; i += 3) for (const li of [-3, -2, -1, 0]) expect(a.getChunk(i, li).heights).toEqual(b.getChunk(i, li).heights);
  });
});
