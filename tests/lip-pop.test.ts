import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { makeWorld } from '../src/terrain/MountainWorld';

const DT = 1 / 120;

/** Real kickers of the free ride on which a jump in the last half metre landed on the lip's own edge and lost half to nearly all of its speed. */
describe('a jump in the last half metre of a kicker', () => {
  const { spline, features } = makeWorld(1337, false);
  const terrain = new ChunkGenerator(spline, { seed: 1337, decorate: (c, g) => features.decorate(c, g), surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l), lipAt: (s, l) => features.lipAt(s, l) });
  features.attach(terrain);

  it.each([[2, -218], [12, 169], [13, 43], [13, 198]])('section %i, %i m across: the board keeps its speed', (k, l) => {
    const f = features.kickers(k, Math.round(l / 200)).find((q) => Math.round(q.lateral) === l)!;
    const at = new Float64Array(2), lip = f.s + f.inRun, h = spline.heading(lip, f.lateral), input = createInput();
    const p = new SnowboardPhysics(terrain, ARCADE_PHYSICS, new EventBus(), features, features);
    spline.toWorldXZ(lip - 26, f.lateral, at);
    p.reset(at[0]!, at[1]!, Math.sin(h), -Math.cos(h), 23);
    let s = lip - 26, before = 0, air = 0;
    for (let i = 0; i < 1200; i++) {
      s = spline.project(p.state.position.x, p.state.position.z, s, at)[0]!;
      input.pop = 0;
      if (before === 0 && s > lip - 0.5) { before = p.speed; input.pop = 1; }
      p.step(input, DT);
      if (before > 0) { if (p.state.grounded) break; air += DT; if (air < 0.2) expect(p.speed).toBeGreaterThan(before * 0.9); }
    }
    expect(before).toBeGreaterThan(15);
    expect(air).toBeGreaterThan(1.5);
  });
});
