import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { Vector3 } from 'three';
import { floorUnderRoof, getUpSpot } from '../src/flow/GetUp';
import { arrival, besideFriend } from '../src/net/Crew';
import { still } from '../src/net/Motion';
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

  const world = {
    toWorldXZ: (s: number, l: number, o: Float64Array) => spline.toWorldXZ(s, l, o), ground: terrain,
    obstacleAt: (x: number, z: number, r: number, at?: number) => features.solidAt(x, z, r, at),
    heading: (s: number, l: number) => spline.heading(s, l), project: (x: number, z: number, hint: number, o: Float64Array) => spline.project(x, z, hint, o),
  };
  const sample = { height: 0, normal: new Vector3(), surface: 'groomer' as const };
  const list = features.tunnels.within(3400, 5400, -800, 700, []);

  it('nobody is flung about by the wall they lie in', () => {
    const input = createInput(), xz = new Float64Array(2), at = new Float64Array(2);
    let falls = 0;
    for (const t of list) for (let k = 0; k < 20; k++) {
      const s0 = t.sa + 12 + ((k * 7) % 24), l0 = t.l + (k % 5 - 2) * 2, h = height(s0, l0), v = 12 + (k % 6) * 3.4;
      const floor = features.tunnels.floorUnder(s0, l0, h - 8, h, height);
      if (!(floor < h - 5)) continue;
      spline.toWorldXZ(s0, l0, xz);
      const hd = spline.heading(s0, l0) + (k % 8 - 3.5) * 0.34, ph = new SnowboardPhysics(terrain, ARCADE_PHYSICS, undefined, features, features);
      ph.reset(xz[0]!, xz[1]!, Math.sin(hd), -Math.cos(hd), v, true, floor);
      expect(ph.state.position.y).toBeLessThan(h - 4);
      ph.state.position.y += 1;
      ph.step(input, DT);
      if (!ph.state.crashed) ph.knockDown('impact');
      falls++;
      for (let i = 0, s = s0; i < 400 && s < t.sb - 12; i++) {
        ph.step(input, DT);
        tunnelWalls(features.tunnels, spline, height, ph.solid, s);
        s = spline.project(ph.solid.position.x, ph.solid.position.z, s, at)[0]!;
        expect(ph.solid.velocity.length(), `${t.sa.toFixed(0)} ${k} step ${i}`).toBeLessThan(v + 20);
      }
    }
    expect(falls).toBeGreaterThan(60);
  });

  it('gets up in the tunnel, and a friend who jumps there arrives in it, whatever stands on the roof', () => {
    const at = new Float64Array(3), xz = new Float64Array(2), friend = still(), there = arrival();
    const ph = new SnowboardPhysics(terrain, ARCADE_PHYSICS, undefined, features, features);
    let n = 0;
    for (const t of list) for (let s = t.sa + 12; s < Math.min(t.sb, t.sa + (t.end ?? 1e9)) - 14; s += 2) for (let l = t.l - 6; l <= t.l + 6; l += 2) {
      const y = floorUnderRoof(world, s, l, height(s, l) - 7, sample);
      if (!(y < height(s, l) - 4)) continue;
      n++;
      getUpSpot(world, s, l, 0.3, sample, at, y);
      spline.toWorldXZ(at[0]!, at[1]!, xz);
      ph.getUp(xz[0]!, xz[1]!, 0, -1, 8, 1, y);
      expect(Math.abs(ph.state.position.y - y), `up ${s.toFixed(0)} ${l.toFixed(0)}`).toBeLessThan(6);
      spline.toWorldXZ(s, l, xz);
      const hd = spline.heading(s, l);
      friend.x = xz[0]!; friend.y = y; friend.z = xz[1]!; friend.vx = Math.sin(hd) * 15; friend.vz = -Math.cos(hd) * 15;
      besideFriend(world, friend, [], s, sample, there);
      ph.getUp(there.x, there.z, there.dirX, there.dirZ, there.speed, 1, there.y);
      expect(Math.abs(ph.state.position.y - y), `friend ${s.toFixed(0)} ${l.toFixed(0)}`).toBeLessThan(7);
    }
    expect(n).toBeGreaterThan(300);
  });
});
