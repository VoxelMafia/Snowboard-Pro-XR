import { describe, expect, it } from 'vitest';
import { ShaderLib, Vector3, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { HandThrow, BindingReach } from '../src/foot/HandThrow';
import { BallTargets, BALLS, ME, MISS, Snowballs, aimAt, arcTo } from '../src/foot/Snowballs';
import { snowballMaterial } from '../src/foot/SnowballMesh';
import { Walker, type WalkWorld } from '../src/foot/Walker';
import type { GroundSample } from '../src/terrain/Ground';

const flat = (tilt = 0): WalkWorld => ({
  ground: { sample: (x: number, z: number, out: GroundSample) => { out.height = -z * tilt; out.normal = out.normal ?? new Vector3(0, 1, 0); return out; } },
  obstacleAt: () => null,
});

describe('snowballs', () => {
  it('a ball thrown at a friend hits them, not the thrower', () => {
    const b = new Snowballs(), t = new BallTargets(4), ends: number[][] = [];
    t.add(ME, 0, 0, 0, 0, 0, 0);
    t.add(3, 0, 0, -12, 0, 0, 0);
    const v = new Float64Array([0, 0, -18]);
    expect(aimAt(v, 0, 1.6, 0, t, 0.3)).toBe(true);
    b.throw(ME, 0, 1.6, 0, v[0]!, v[1]!, v[2]!);
    for (let i = 0; i < 200 && b.count; i++) b.step(1 / 60, () => 0, t, (o, who) => ends.push([o, who]));
    expect(ends).toEqual([[ME, 3]]);
  });

  it('a ball thrown off to the side lands in the snow', () => {
    const b = new Snowballs(), t = new BallTargets(4), ends: number[] = [];
    t.add(2, 0, 0, -12, 0, 0, 0);
    b.throw(ME, 0, 1.6, 0, 10, 4, 0);
    for (let i = 0; i < 400 && b.count; i++) b.step(1 / 60, () => 0, t, (_o, who) => ends.push(who));
    expect(ends).toEqual([MISS]);
  });

  it('a friend running across is led', () => {
    const t = new BallTargets(2);
    t.add(1, 0, 0, -20, 6, 0, 0);
    const v = new Float64Array([0, 0, -19]);
    aimAt(v, 0, 1.6, 0, t, 0.3);
    expect(v[0]).toBeGreaterThan(1);
    const b = new Snowballs(), ends: number[] = [];
    const at = { x: 0 };
    for (let i = 0; i < 300; i++) {
      if (i === 0) b.throw(ME, 0, 1.6, 0, v[0]!, v[1]!, v[2]!);
      at.x += 6 / 60; t.x[0] = at.x;
      b.step(1 / 60, () => 0, t, (_o, who) => ends.push(who));
      if (!b.count) break;
    }
    expect(ends).toEqual([1]);
  });

  it('the pool never grows: the oldest ball makes room', () => {
    const b = new Snowballs();
    for (let i = 0; i < BALLS + 10; i++) b.throw(ME, 0, 100, 0, 0, 0, 0);
    expect(b.count).toBe(BALLS);
  });

  it('out of reach is out of reach', () => {
    expect(arcTo(10, 200, 0)).toBeNaN();
    expect(arcTo(19, 20, 0)).toBeGreaterThan(0);
  });
});

describe('throwing with the hand', () => {
  const run = (path: (t: number) => [number, number, number]): boolean => {
    const h = new HandThrow();
    let thrown = false;
    for (let i = 0; i <= 60; i++) { const [x, y, z] = path(i / 90); if (h.update(1 / 90, { x, y, z }, 0, -1)) thrown = true; }
    return thrown;
  };
  it('an overarm swing forward throws', () => {
    // Back by the ear, then forward and up past the face, and the arm stops.
    expect(run((t) => { const k = Math.min(1, t / 0.25), e = k * k * (3 - 2 * k); return [0.2, 1.4 + 0.2 * e, 0.3 - 0.9 * e]; })).toBe(true);
  });
  it('drawing the arm back does not', () => {
    expect(run((t) => { const k = Math.min(1, t / 0.25); return [0.2, 1.4, -0.3 + 0.8 * k]; })).toBe(false);
  });
  it('a slow reach does not', () => {
    expect(run((t) => [0.2, 1.3, -0.5 * Math.min(1, t)])).toBe(false);
  });
  it('a hand down at the bindings for a second unstraps once', () => {
    const r = new BindingReach();
    let n = 0;
    for (let i = 0; i < 300; i++) if (r.update(1 / 90, -0.8, 1.2, 0.5, 0.5)) n++;
    expect(n).toBe(1);
  });
});

describe('walking', () => {
  it('walks where it faces, slower uphill', () => {
    const w = new Walker(), down = flat(0.3);
    w.begin(0, 0, 0, down);
    for (let i = 0; i < 60; i++) w.step(1 / 60, 1, 0, 0, down); // yaw 0 faces -z, which is uphill here
    const up = -w.z;
    w.begin(0, 0, Math.PI, down);
    for (let i = 0; i < 60; i++) w.step(1 / 60, 1, 0, Math.PI, down);
    expect(up).toBeGreaterThan(1);
    expect(w.z).toBeGreaterThan(up);
  });
  it('a tree stops it', () => {
    const w = new Walker(), wood: WalkWorld = { ...flat(), obstacleAt: (_x, z) => (z < -2 ? 'tree' : null) };
    w.begin(0, 0, 0, wood);
    for (let i = 0; i < 300; i++) w.step(1 / 60, 1, 0, 0, wood);
    expect(w.z).toBeGreaterThan(-2.01);
  });
});

describe('snowball shooter', () => {
  it('calls a ball at head height a headshot and one at the belly not', async () => {
    const { Snowballs, BallTargets } = await import('../src/foot/Snowballs');
    const flat = () => 0;
    for (const [y, head] of [[1.75, true], [1.0, false]] as const) {
      const b = new Snowballs(), t = new BallTargets(2);
      t.add(0, 10, 0, 0, 0, 0, 0);
      let got: boolean | null = null;
      b.throw(-1, 0, y, 0, 60, 0, 0);
      for (let i = 0; i < 60 && got === null; i++) b.step(1 / 120, flat, t, (_o, who, _x, _y, _z, _a, _b, _c, h) => { if (who === 0) got = h; });
      expect(got).toBe(head);
    }
  });
  it('finds the body a crosshair looks at, and the height on it', async () => {
    const { BallTargets, lookHits } = await import('../src/foot/Snowballs');
    const t = new BallTargets(2), p = new Float64Array(3);
    t.add(3, 20, 0, 0, 0, 0, 0);
    expect(lookHits(0, 1.7, 0, 1, 0, 0, t, 70, p)).toBe(0);
    expect(p[1]).toBeCloseTo(1.7);
    expect(lookHits(0, 1.7, 0, 0, 0, 1, t, 70, p)).toBe(-1);
  });
});

describe('a snowball in the light of the headlamp', () => {
  it('its light is held back after all lamps have been added up, before the picture is made of it', () => {
    const shader = { fragmentShader: ShaderLib.physical.fragmentShader } as WebGLProgramParametersWithUniforms;
    snowballMaterial().onBeforeCompile(shader, null as unknown as WebGLRenderer);
    const f = shader.fragmentShader, lamps = f.indexOf('#include <lights_fragment_end>'), held = f.indexOf('reflectedLight.directDiffuse *= calm'), sum = f.indexOf('vec3 totalDiffuse');
    expect(lamps).toBeGreaterThan(0);
    expect(held).toBeGreaterThan(lamps);
    expect(sum).toBeGreaterThan(held);
  });
});
