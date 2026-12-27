import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { TRIES, TRIES_AT_ROCK, wayOut, Wedged } from '../src/flow/Wedged';
import type { GetUpWorld } from '../src/flow/GetUp';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import type { Ground, GroundSample } from '../src/terrain/Ground';

/** Deep snow over a height function of (x, z). */
const snow = (h: (x: number, z: number) => number): Ground => ({
  sample(x: number, z: number, out: GroundSample) {
    out.height = h(x, z);
    out.normal.set(h(x - 0.25, z) - h(x + 0.25, z), 0.5, h(x, z - 0.25) - h(x, z + 0.25)).normalize();
    out.surface = 'powder';
    out.depth = 1.2;
    return out;
  },
});
/** A dip half a metre deep and some twelve metres across, on the level. */
const dip = snow((x, z) => -0.5 * Math.exp(-(x * x + z * z) / 20));

function stand(edge: number, foreAft: number, seconds: number): SnowboardPhysics {
  const ph = new SnowboardPhysics(dip, ARCADE_PHYSICS), input = createInput();
  ph.reset(0, 0, 0, -1, 0);
  for (let i = 0; i < seconds * 120; i++) { input.edge = edge; input.foreAft = foreAft; ph.step(input, 1 / 120); }
  return ph;
}

describe('stopped at the bottom of a dip in deep snow', () => {
  it('leaning ahead shoves the board out over the rim', () => {
    const p = stand(0, 0.3, 8).state.position;
    expect(Math.hypot(p.x, p.z)).toBeGreaterThan(9);
  });
  it('steering turns the board where it stands, to the side the rider steers to', () => {
    const left = stand(-0.5, 0.1, 2.5).state.forward, right = stand(0.5, 0.1, 2.5).state.forward;
    expect(left.x).toBeLessThan(-0.3);
    expect(right.x).toBeGreaterThan(0.3);
  });
  it('whoever stops on their edge on purpose is not trying to get away', () => {
    const ph = new SnowboardPhysics(snow((_x, z) => 0.5 * z), ARCADE_PHYSICS), input = createInput();
    ph.resetEdgeHold(0, 0, 0, -1);
    input.edge = -0.8;
    for (let i = 0; i < 10 * 120; i++) { ph.step(input, 1 / 120); if (ph.shoving) throw new Error(`shoving after ${i / 120} s`); }
    expect(Math.hypot(ph.state.position.x, ph.state.position.z)).toBeLessThan(1);
  });
  it('whoever does nothing stays where they are', () => {
    const ph = stand(0, 0, 8), p = ph.state.position;
    expect(ph.shoving).toBe(false);
    expect(Math.hypot(p.x, p.z)).toBeLessThan(0.5);
  });
});

describe('wedged in for good', () => {
  it('counts only while the rider tries, and starts anew once they get further', () => {
    const w = new Wedged(), go = (s: number, trying: boolean, secs: number): number => { let n = 0; for (let i = 0; i < secs * 60; i++) if (w.step(1 / 60, s, 0, trying)) n++; return n; };
    expect(go(100, false, 60)).toBe(0);
    expect(go(100, true, TRIES - 0.5)).toBe(0);
    expect(go(110, true, TRIES - 0.5)).toBe(0);
    expect(go(110, true, 1)).toBe(1);
  });
  it('helps whoever stands against rock a little sooner', () => {
    const w = new Wedged();
    let secs = 0;
    while (!w.step(1 / 60, 100, 0, true, true) && secs < 10) secs += 1 / 60;
    expect(secs).toBeGreaterThan(TRIES_AT_ROCK - 0.1);
    expect(secs).toBeLessThan(TRIES);
  });
  it('lets the rider out onto open snow just below the wall that holds them, never up the hill', () => {
    // A slope of 35 degrees with a wall of ice across it, 3 m thick, from 40 m left to 40 m right.
    const w: GetUpWorld = {
      toWorldXZ: (s, l, out) => { out[0] = l; out[1] = -s; },
      obstacleAt: (x, z, r) => -z > 102 - r && -z < 105 + r && Math.abs(x) < 40 + r,
      ground: snow((_x, z) => 0.7 * z),
    };
    const g: GroundSample = { height: 0, normal: new Vector3(), surface: 'groomer' }, out = new Float64Array(3);
    expect(wayOut(w, 100, 0, g, out)).toBe(true);
    expect(out[0]).toBeGreaterThan(106);
    expect(out[0]).toBeLessThan(115);
    // Nothing lower anywhere near: nobody is moved.
    expect(wayOut({ ...w, ground: dip }, 0, 0, g, out)).toBe(false);
  });
});
