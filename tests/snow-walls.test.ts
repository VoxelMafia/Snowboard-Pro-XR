import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { TubeCamera } from '../src/render/TubeCamera';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import type { Feature } from '../src/terrain/FeaturePlacer';
import type { Tunnel } from '../src/terrain/Tunnels';

/** Snow that stood across the way and stopped riders dead (2026-12-23), on the slope everybody rides. */
const world = campaignWorld(1337, false), { spline, features } = world, tunnels = features.tunnels;
const terrain = new ChunkGenerator(spline, { seed: 1337, seam: world.shape, decorate: (c, g) => { features.decorate(c, g); world.finish(c, g); }, depthAt: (s, l) => features.snowDepth(s, l) });
features.attach(terrain);
const height = (s: number, l: number): number => terrain.heightLocal(s, l);

const spurs: Tunnel[] = [], couloirs: Feature[] = [], kickers: Feature[] = [];
for (let k = 1; k < 26; k++) for (let b = -2; b <= 1; b++) {
  for (const t of tunnels.tunnels(k, b)) if (t.hump > 0 && !t.bore && !spurs.includes(t)) spurs.push(t);
  for (const f of features.section(k, b)) if (f.kind === 'couloir' && !(f.deck > 0)) couloirs.push(f);
  for (const f of features.kickers(k, b)) if (f.kind === 'stepDown' && f.runIn !== undefined && !f.sculpt) kickers.push(f);
}

describe('no wall of snow across the way', () => {
  it('a tunnel banks into its curves over metres: no ledge across its floor', () => {
    expect(spurs.length).toBeGreaterThan(12);
    for (const t of spurs) {
      let was = NaN;
      for (let u = 1; u < t.sb - t.sa; u += 0.5) {
        const p = tunnels.at(t, t.routes[0]!, t.sa + u), side = p.bank * p.w * 0.6;
        // (it was 1.1 m from one half metre to the next)
        if (was === was) expect(Math.abs(side - was), `tunnel at ${t.sa}, ${u} m in`).toBeLessThan(0.35);
        was = side;
      }
    }
  });

  it("a couloir's walls never rise against the fall line at their top end", () => {
    expect(couloirs.length).toBeGreaterThan(15);
    let read = 0;
    for (const f of couloirs) {
      if (tunnels.within(f.s, f.s + 44, f.lateral - f.width / 2 - 28, f.lateral + f.width / 2 + 28, []).length) continue;
      for (const side of [-1, 1]) { read++; const l = f.lateral + side * (f.width / 2 + 9); expect(height(f.s + 14, l) - height(f.s + 1, l), `couloir at ${f.s}`).toBeLessThan(2.5); }
    }
    expect(read).toBeGreaterThan(20);
  }, 60_000);

  it('nothing stands over the lip in the flight off a backcountry kicker', () => {
    expect(kickers.length).toBeGreaterThan(40);
    for (const f of kickers) {
      const lip = f.s + f.inRun, y = height(lip - 0.5, f.lateral);
      for (let x = 2; x <= 14; x += 2) for (let dl = -4; dl <= 4; dl++) expect(height(lip + f.deck + x, f.lateral + dl) - (y - 0.2 * x), `kicker at ${f.s}, ${x} m out, ${dl} m aside`).toBeLessThan(0.5);
    }
  }, 60_000);
});

it("the camera of a rider up on a tunnel's roof stands on the roof, not on the floor under it", () => {
  const t = spurs.find((q) => q.end === undefined && q.sb - q.sa === 140)!, cam = new TubeCamera(tunnels, spline, terrain, new Vector3()), xz = new Float64Array(2);
  const floor = tunnels.floorAt(t, t.sa + 2, height);
  cam.at(t.sa + 2, t.l, floor, true); // touched the mouth...
  const s = t.sa + 70, top = height(s, t.l);
  cam.at(s, t.l, top, false); // ...and rode over the top
  spline.toWorldXZ(s, t.l, xz);
  expect(cam.ground(xz[0]!, xz[1]!, top)).toBe(top);
});
