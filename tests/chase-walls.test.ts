import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { ChaseCamera, CLOSE_CHASE } from '../src/render/ChaseCamera';
import { inBlocks } from '../src/terrain/IceWalls';

/** A wall 15 m high and 4 m thick from z = 0 to z = -20, its middle at x = 0. */
const deep = (p: THREE.Vector3, radius: number, out: THREE.Vector3): number => {
  if (p.y > 15) return 0;
  const x = 2 + radius - Math.abs(p.x), z = 10 + radius - Math.abs(p.z + 10);
  if (x <= 0 || z <= 0) return 0;
  if (x < z) out.set(Math.sign(p.x) || 1, 0, 0); else out.set(0, 0, Math.sign(p.z + 10) || 1);
  return Math.min(x, z);
};

function ride(walls: boolean): { inside: number; high: number; near: number } {
  const chase = new ChaseCamera(CLOSE_CHASE), cam = new THREE.PerspectiveCamera(), out = new THREE.Vector3();
  if (walls) chase.walls = { on: (p) => deep(p, 0.1, out) > 0, off: deep };
  const rider = new THREE.Vector3(5, 0, -30), travel = new THREE.Vector3();
  let inside = 0, high = 0, near = Infinity;
  // Up beside the wall on one side, round its end in a tight turn half a metre off, and back along the other.
  for (let f = 0; f < 300; f++) {
    const s = f * 0.2;
    if (s < 30) { rider.set(2.6, 0, -30 + s); travel.set(0, 0, 1); }
    else if (s < 30 + 2.6 * Math.PI) { const a = (s - 30) / 2.6; rider.set(Math.cos(a) * 2.6, 0, Math.sin(a) * 2.6); travel.set(-Math.sin(a), 0, Math.cos(a)); }
    else { rider.set(-2.6, 0, -(s - 30 - 2.6 * Math.PI)); travel.set(0, 0, -1); }
    chase.update(1 / 60, cam, rider, travel, 12, () => 0, false, 0, walls ? undefined : (x, y, z) => deep(out.set(x, y, z), 0.7, new THREE.Vector3()) > 0);
    if (f < 20) continue;
    if (deep(cam.position, 0, out) > 0) inside++;
    high = Math.max(high, cam.position.y);
    near = Math.min(near, cam.position.distanceTo(rider));
  }
  return { inside, high, near };
}

describe('chase camera and walls of ice and rock', () => {
  it('climbed up beside a wall it could not see over (the fault)', () => {
    expect(ride(false).high).toBeGreaterThan(5);
  });

  it('stays behind the rider, clear of the wall, round its end and along it', () => {
    const r = ride(true);
    expect(r.inside).toBe(0);
    expect(r.high).toBeLessThan(4);
    expect(r.near).toBeGreaterThan(1.2);
  });

  it('moved aside from a wall on a steep slope, it stays over the snow', () => {
    const chase = new ChaseCamera(CLOSE_CHASE), cam = new THREE.PerspectiveCamera(), out = new THREE.Vector3(), rider = new THREE.Vector3(), travel = new THREE.Vector3(0, 0, 1);
    // The snow climbs at 60 degrees from the wall's foot, and the outline runs in front of the stone there.
    const ground = (x: number): number => Math.max(0, x - 2.4) * 1.7;
    chase.walls = { on: (p) => deep(p, 0.1, out) > 0, off: (p, r, o) => deep(p, r + 1.5, o) };
    let least = Infinity;
    for (let f = 0; f < 150; f++) {
      chase.update(1 / 60, cam, rider.set(2.5, 0.2, -13 + f * 0.06), travel, 3.6, ground);
      if (f > 5) least = Math.min(least, cam.position.y - ground(cam.position.x));
    }
    expect(least).toBeGreaterThan(0.25);
  });

  it('finds its way out of the blocks as they are drawn, on the glacier and in the canyon', () => {
    const { spline, features, shape } = campaignWorld(1337, true), at = new Float64Array(2), out = new THREE.Vector3();
    const snow = (s: number, l: number): number => features.surfaceHeight(s, l);
    for (const face of [1, 2]) {
      const b = features.bandOf(shape!.faces[face]!.centre);
      let tried = 0, was = 0, left = 0;
      for (let k = 8; k < 13; k++) for (const w of features.iceWalls(k, b)) for (let i = 0; i < w.blocks.length; i += 2) for (let a = 0; a < 6; a++) {
        const p = w.blocks[i]!, s = p.s + Math.cos(a) * p.r * 0.8, l = p.l + Math.sin(a) * p.r * 0.8, y = snow(s, l) + 3;
        spline.toWorldXZ(s, l, at);
        const x = at[0]!, z = at[1]!, d = features.wallPush(x, z, 1.1, y, out);
        tried++;
        if (inBlocks([w], s, l, y, 0, snow)) was++;
        spline.project(x + out.x * d, z + out.z * d, s, at);
        if (d > 0 && d < 4 && inBlocks([w], at[0]!, at[1]!, y, 0, snow)) left++;
      }
      expect(was).toBeGreaterThan(50);
      expect(left / tried).toBeLessThan(0.02);
    }
  });
});
