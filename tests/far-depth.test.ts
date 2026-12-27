import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import renderer from '../node_modules/three/src/renderers/WebGLRenderer.js?raw';
import { farDepth, inFarDepths, keepFarDepths } from '../src/render/FarDepth';
import { thickness } from '../src/render/RockCrags';

/** A renderer that only notes which stretch of the depths is open, going through a picture as three.js does. */
function draw(scene: THREE.Scene, things: Record<string, THREE.Object3D>): Record<string, number[]> {
  let open = [0, 1];
  const seen: Record<string, number[]> = {};
  const gl = { depthRange: (a: number, b: number) => { open = [a, b]; } };
  const r = { getContext: () => gl, shadowMap: { render: () => { seen.shadows = open; } } };
  const call = (o: THREE.Object3D, hook: 'onBeforeRender' | 'onAfterRender'): void => (o[hook] as unknown as (...a: unknown[]) => void)(r, scene);
  for (let picture = 0; picture < 2; picture++) {
    call(scene, 'onBeforeRender');
    (r.shadowMap.render as (...a: unknown[]) => void)([], scene, null);
    for (const [name, o] of Object.entries(things)) { call(o, 'onBeforeRender'); seen[name] = open; call(o, 'onAfterRender'); }
    call(scene, 'onAfterRender');
  }
  seen.after = open;
  return seen;
}

describe('the far range has depths of its own', () => {
  const ground = new THREE.Object3D(), more = new THREE.Object3D();

  it('all ground lies before it, whichever is drawn first, and shadow maps keep all depths', () => {
    // (phones draw the range last, everything else draws it first)
    for (const last of [false, true]) {
      const scene = new THREE.Scene(), range = inFarDepths(new THREE.Object3D());
      keepFarDepths(scene);
      const s = draw(scene, last ? { ground, more, range } : { range, ground, more });
      expect(s.ground![1]).toBeLessThanOrEqual(s.range![0]!);
      expect(s.more).toEqual(s.ground);
      expect(s.range![1]).toBe(1);
      expect(s.shadows).toEqual([0, 1]);
      expect(s.after).toEqual([0, 1]);
    }
  });

  it('is open for what draws in its own onBeforeRender: the glare of the sun, hidden by ground and range alike', () => {
    const flare = new THREE.Object3D();
    let open: number[] = [], drawnIn: number[] = [];
    flare.onBeforeRender = (): void => { drawnIn = open; };
    inFarDepths(flare);
    const r = { getContext: () => ({ depthRange: (a: number, b: number) => { open = [a, b]; } }) };
    (flare.onBeforeRender as unknown as (...a: unknown[]) => void)(r);
    expect(drawnIn[0]).toBeGreaterThan(0.9);
    expect(drawnIn[1]).toBe(1);
    // (the sun 3 km out, seen by the camera that begins furthest off, against the range's furthest ridge)
    const sun = 1 - (2 * 0.25) / 3000, ridge = 1 - (1500 * 0.3 * 2.6) / 15100;
    expect(sun).toBeGreaterThan(ridge);
  });

  it('three.js still draws the shadow maps after the scene is announced and before its first object', () => {
    const at = ['scene.onBeforeRender( _this', 'shadowMap.render( shadowsArray, scene, camera )', 'renderScene( currentRenderList, scene, camera )', 'scene.onAfterRender( _this'].map((t) => renderer.indexOf(t));
    expect(at[0]).toBeGreaterThan(0);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('tells ridges some metres apart at any distance of the range, 81 degrees off the middle of the view too', () => {
    const near = Number(/- ([\d.]+) \*/.exec(farDepth(1500))![1]) * 2.6, steps = 2 ** 24 / 256; // (Environment.lowerRange: 2.6 times as wide)
    const step = (w: number): number => { const depth = (d: number): number => (1 - near / d) * 0.5 + 0.5; return 1 / ((depth(w + 1) - depth(w)) * steps); };
    expect(step(4000)).toBeLessThan(1);
    expect(step(8000)).toBeLessThan(2);
    expect(step(15000)).toBeLessThan(7);
    expect(3900 * Math.cos((81 * Math.PI) / 180)).toBeGreaterThan(near / 2);
  });
});

describe('ledges on the far towers', () => {
  it('are measured as they look from the middle: across the seam too, and thinner when further off', () => {
    const ledge = (r: number, a: number): number => {
      const p = [0, 0.02, 0.01].flatMap((d, i) => [Math.cos(a + d) * r, 200 + (i === 2 ? 10 : 0), Math.sin(a + d) * r]);
      return thickness(p, 0);
    };
    expect(ledge(2000, 1)).toBeCloseTo(0.0025, 4);
    expect(ledge(4000, 1)).toBeCloseTo(0.00125, 4);
    expect(ledge(2000, Math.PI - 0.01)).toBeCloseTo(ledge(2000, 1), 5);
  });
});
