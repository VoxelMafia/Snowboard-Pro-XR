import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { SledDrive, TOP, TOP_BACK, TOP_DEEP, type SledWorld } from '../src/sled/SledDrive';
import { STAND, sledGeometry } from '../src/sled/SledShape';

const DT = 1 / 120;
const world = (height: (x: number, z: number) => number, more: Partial<SledWorld> = {}): SledWorld => ({ height, solid: () => false, loose: () => 0, walls: () => undefined, ...more });
const run = (d: SledDrive, seconds: number, gas: number, brake = 0, steer = 0, each?: () => void): void => {
  const h = { gas, brake, steer };
  for (let i = 0; i < seconds / DT; i++) { d.step(DT, h); each?.(); }
};
/** Uphill ahead (toward -z) by `deg`. */
const hill = (deg: number) => (_x: number, z: number): number => -z * Math.tan((deg * Math.PI) / 180);

describe('the snowmobile over the snow', () => {
  it('runs up to its top speed, slower in deep snow, and stops when the gas is let go', () => {
    const d = new SledDrive(world(() => 0));
    d.place(0, 0, 0, 0);
    run(d, 3, 1);
    expect(d.speed).toBeGreaterThan(17);
    run(d, 20, 1);
    expect(d.speed).toBeGreaterThan(TOP * 0.85);
    expect(d.speed).toBeLessThan(TOP);
    expect(d.position.z).toBeLessThan(-100);
    run(d, 12, 0);
    expect(d.speed).toBe(0);
    const deep = new SledDrive(world(() => 0, { loose: () => 1 }));
    deep.place(0, 0, 0, 0);
    run(deep, 20, 1);
    expect(deep.speed).toBeLessThan(TOP_DEEP);
    expect(deep.speed).toBeGreaterThan(15);
  });

  it('brakes hard, and held on the brake backs up slowly', () => {
    const d = new SledDrive(world(() => 0));
    d.place(0, 0, 0, 0);
    run(d, 4, 1);
    const z = d.position.z, v = d.speed;
    let stopped = NaN;
    run(d, 4, 0, 1, 0, () => { if (Number.isNaN(stopped) && d.speed <= 0) stopped = d.position.z; });
    expect(Math.abs(stopped - z)).toBeLessThan((v * v) / 12);
    expect(d.speed).toBeLessThan(-2);
    expect(d.speed).toBeGreaterThan(-TOP_BACK - 0.01);
  });

  it('climbs 35° from a standstill, not 50°, and stays where it is left on a slope', () => {
    for (const [deg, up] of [[35, true], [50, false]] as const) {
      const d = new SledDrive(world(hill(deg)));
      d.place(0, 0, 0, 0);
      run(d, 5, 1);
      expect(d.position.y > 8, `${deg}°`).toBe(up);
    }
    for (const yaw of [0, 1.2, Math.PI]) {
      const d = new SledDrive(world(hill(30)));
      d.place(0, 0, 0, yaw);
      run(d, 10, 0);
      expect(Math.hypot(d.position.x, d.position.z)).toBeLessThan(0.3);
    }
  });

  it('left by its driver it rolls to a stop on a slope, stays there and never backs up', () => {
    for (const yaw of [Math.PI, 0]) {
      const d = new SledDrive(world(hill(25)));
      d.place(0, 0, 0, yaw);
      run(d, 2, 1);
      const h = { gas: 0, brake: 0.6, steer: 0, halt: true };
      for (let i = 0; i < 12 / DT; i++) d.step(DT, h);
      expect(Math.abs(d.speed)).toBeLessThan(0.05);
      const { x, z } = d.position;
      for (let i = 0; i < 5 / DT; i++) d.step(DT, h);
      expect(Math.hypot(d.position.x - x, d.position.z - z)).toBeLessThan(0.05);
    }
  });

  it('brakes to a stop within a few seconds going down a steep face, in deep snow too', () => {
    for (const loose of [0, 1]) for (const deg of [20, 38]) {
      const d = new SledDrive(world(hill(deg), { loose: () => loose }));
      d.place(0, 0, 0, Math.PI);
      run(d, 5, 1);
      expect(d.speed).toBeGreaterThan(18);
      const h = { gas: 0, brake: 1, steer: 0, halt: true };
      const v = d.speed;
      let t = 0;
      for (; t < 10 && Math.abs(d.speed) >= 1; t += DT) d.step(DT, h);
      expect(v / t).toBeGreaterThan(6); // m/s², as hard as on the flat or nearly
    }
  });

  it('steers to the left with + and backs round the other way', () => {
    const d = new SledDrive(world(() => 0));
    d.place(0, 0, 0, 0);
    run(d, 2, 0.5, 0, 1);
    // (pointing to -z, its left is -x)
    expect(d.position.x).toBeLessThan(-1);
    expect(d.yaw).toBeGreaterThan(0.5);
    const b = new SledDrive(world(() => 0));
    b.place(0, 0, 0, 0);
    run(b, 3, 0, 1, 1);
    expect(b.yaw).toBeLessThan(-0.3);
  });

  it('stands on the slope it is on: nose up it, or leaning across it', () => {
    const d = new SledDrive(world(hill(30))), v = new Vector3();
    d.place(0, 0, 0, 0);
    expect(v.set(0, 0, 1).applyQuaternion(d.q).y).toBeCloseTo(0.5, 2);
    d.place(0, 0, 0, Math.PI / 2);
    // (pointing to -x, the hill rises to its right)
    expect(v.set(1, 0, 0).applyQuaternion(d.q).y).toBeCloseTo(-0.5, 2);
    expect(v.set(0, 0, 1).applyQuaternion(d.q).y).toBeCloseTo(0, 2);
  });

  it('flies off a kicker and lands on its springs, still driving', () => {
    // Up a ramp of 25° to a lip 3 m high, then level ground.
    const lip = 3, len = lip / Math.tan((25 * Math.PI) / 180);
    const d = new SledDrive(world((_x, z) => (z < -60 && z > -60 - len ? (-60 - z) * Math.tan((25 * Math.PI) / 180) : 0)));
    d.place(0, 0, 0, 0);
    let high = 0, air = 0, hit = 0, sunk = 0;
    run(d, 8, 1, 0, 0, () => { high = Math.max(high, d.position.y); air = Math.max(air, d.airTime); hit = Math.max(hit, d.landed); sunk = Math.max(sunk, d.squash); });
    expect(high).toBeGreaterThan(5);
    expect(air).toBeGreaterThan(1);
    expect(hit).toBeGreaterThan(5);
    expect(sunk).toBeGreaterThan(0.05);
    expect(d.air).toBe(false);
    expect(d.speed).toBeGreaterThan(15);
  });

  it('stays on rolling snow: small bumps do not throw it', () => {
    const d = new SledDrive(world((_x, z) => 0.12 * Math.sin(z / 1.5)));
    d.place(0, 0, 0, 0);
    let off = 0, n = 0;
    run(d, 6, 0.3, 0, 0, () => { n++; if (d.air) off++; });
    expect(off / n).toBeLessThan(0.25);
  });

  it('never ends up inside a tree, and gets away from it again', () => {
    for (const side of [0, 0.2, -0.35, 0.6]) {
      const tree = (x: number, z: number, r: number): boolean => Math.hypot(x - side, z + 30) < 0.3 + r;
      const d = new SledDrive(world(() => 0, { solid: tree }));
      d.place(0, 0, 0, 0);
      let hit = 0;
      run(d, 6, 1, 0, 0, () => { hit = Math.max(hit, d.bumped); });
      expect(hit, `side ${side}`).toBeGreaterThan(1);
      // Gas and a little steering are enough to come round it.
      run(d, 5, 0, 1); run(d, 6, 0.8, 0, 0.6);
      const { x, z } = d.position;
      expect(tree(x, z, 0.2)).toBe(false);
      expect(Math.hypot(x - side, z + 30)).toBeGreaterThan(3);
    }
  });

  it('keeps its numbers whole where the snow is not known yet', () => {
    const d = new SledDrive(world((_x, z) => (z < -20 ? NaN : 0)));
    d.place(0, 0, 0, 0);
    run(d, 6, 1, 0, 0.1);
    for (const n of [...d.position.toArray(), ...d.velocity.toArray(), ...d.q.toArray(), d.yaw, d.squash]) expect(Number.isFinite(n)).toBe(true);
    expect(Math.abs(d.position.y)).toBeLessThan(0.5);
  });

  it('does not tremble at rest', () => {
    const d = new SledDrive(world(hill(20)));
    d.place(0, 0, 0, 0.7);
    run(d, 1, 0);
    const q = d.q.clone(), p = d.position.clone();
    let most = 0;
    run(d, 2, 0, 0, 0, () => { most = Math.max(most, d.q.angleTo(q), d.position.distanceTo(p)); });
    expect(most).toBeLessThan(1e-3);
  });
});

describe('its shape', () => {
  it('is whole at every distance, and cheap far off', () => {
    const tris = (['fine', 'light', 'far'] as const).map((how) => {
      const g = sledGeometry(how), a = g.getAttribute('position');
      for (const name of ['position', 'normal', 'color', 'uv', 'aHow', 'aWay']) for (const x of g.getAttribute(name).array) if (!Number.isFinite(x)) throw new Error(`${how} ${name}`);
      g.computeBoundingBox();
      const b = g.boundingBox!;
      // About a real mountain sled: 3.3 m long, 1.2 wide, as high as the hip; on the snow, not under it.
      expect(b.max.z - b.min.z).toBeGreaterThan(3); expect(b.max.z - b.min.z).toBeLessThan(3.8);
      expect(b.max.x).toBeGreaterThan(0.45); expect(b.max.x).toBeLessThan(0.7);
      expect(b.max.y).toBeGreaterThan(1); expect(b.max.y).toBeLessThan(1.4);
      return a.count / 3;
    });
    expect(tris[0]).toBeLessThan(26000);
    expect(tris[1]).toBeLessThan(7000);
    expect(tris[2]).toBeLessThan(1500);
    expect(STAND.x).toBeGreaterThan(0.3);
  });
});
