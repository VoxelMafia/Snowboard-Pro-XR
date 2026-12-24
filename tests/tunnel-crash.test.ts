import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { tunnelWalls } from '../src/terrain/TunnelWalls';

const DT = 1 / 120;

describe('a fall in a tunnel', () => {
  const { spline, features, finish } = campaignWorld(1337, true);
  const terrain = new ChunkGenerator(spline, {
    seed: 1337, decorate: (c, g) => { features.decorate(c, g); finish(c, g); }, surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l),
    floorUnder: (s, l, y, h) => features.tunnels.floorUnder(s, l, y, h, height),
  });
  const height = (s: number, l: number): number => terrain.heightLocal(s, l);

  it('stays in it: nobody is thrown out through the roof', () => {
    const input = createInput(), xz = new Float64Array(2), at = new Float64Array(2);
    let falls = 0;
    for (const t of features.tunnels.within(1300, 4000, -800, 400, [])) for (const turn of [-0.45, -0.3, 0.3, 0.45]) {
      const s0 = (t.sa + t.sb) / 2, ph = new SnowboardPhysics(terrain, ARCADE_PHYSICS, undefined, features, features);
      // (the deepest floor under the snow across the middle of the tunnel)
      let l0 = NaN, deep = 5;
      for (let l = t.l - 30; l <= t.l + 30; l += 2) for (let down = 4; down < 20; down += 2) {
        const h = height(s0, l), under = h - features.tunnels.floorUnder(s0, l, h - down, h, height);
        if (under > deep) { deep = under; l0 = l; }
      }
      if (Number.isNaN(l0)) continue;
      spline.toWorldXZ(s0, l0, xz);
      const hd = spline.heading(s0, l0) + turn;
      ph.reset(xz[0]!, xz[1]!, Math.sin(hd), -Math.cos(hd), 28);
      ph.state.position.y = height(s0, l0) - deep;
      for (let i = 0; i < 20; i++) { ph.step(input, DT); tunnelWalls(features.tunnels, spline, height, ph.solid, s0); }
      if (ph.state.crashed || ph.state.position.y > height(s0, l0) - 3) continue;
      falls++;
      const speed = ph.speed;
      let s = s0;
      ph.knockDown('edgeCatch');
      for (let i = 0; i < 12 * 120 && !ph.crash.settled; i++) {
        ph.step(input, DT);
        tunnelWalls(features.tunnels, spline, height, ph.solid, s);
        const p = ph.solid.position;
        s = spline.project(p.x, p.z, s, at)[0]!;
        expect(ph.crash.slideSpeed, `${t.sa.toFixed(0)} ${turn}`).toBeLessThan(speed + 15);
        if (s < t.sb - 30) expect(p.y, `${t.sa.toFixed(0)} ${turn}`).toBeLessThan(height(s, at[1]!) + 2);
      }
      expect(ph.crash.settled).toBe(true);
    }
    expect(falls).toBeGreaterThan(20);
  });
});
