import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { makeBackdrop } from '../src/render/Backdrop';
import { afterSolids, OWN_DEPTH_GLSL } from '../src/render/FarDepth';

const white = (): THREE.Color => new THREE.Color(1, 1, 1);
const range = (): THREE.Mesh => makeBackdrop(1337, 64, { sunDir: new THREE.Vector3(0.6, 0.25, -0.76).normalize(), sun: white(), sky: white(), haze: white(), hazeWarm: white() });
const F32 = Math.fround;
/** A shader's `gl_Position.z = <line>` as the graphics chip works it out, to a 24-bit depth. */
const stored = (z: number, w: number): number => Math.round((F32(F32(z) / F32(w)) * 0.5 + 0.5) * (2 ** 24 - 1));

describe('the far range sorts itself', () => {
  const [, a, b] = OWN_DEPTH_GLSL.match(/\* ([\d.]+) - ([\d.]+);/)!.map(Number) as [number, number, number];
  const own = (d: number): number => stored(F32(F32(d * a) - b), d);

  it('tells ridges a few metres apart, all the way out', () => {
    for (let d = 1500; d < 15000; d += 137) expect(own(d + 3)).toBeGreaterThan(own(d));
    // (the scene's own depths, which begin 5 cm before the eye, do not tell 60 m there)
    const f = 40000, n = 0.05, scene = (d: number): number => stored(F32(((f + n) / (f - n)) * d - (2 * f * n) / (f - n)), d);
    expect(scene(12060)).toBe(scene(12000));
  });

  it('is laid back right after it is drawn: before the sky, behind the snow', () => {
    const m = range(), back = m.getObjectByName('range-back') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    expect(back.renderOrder).toBeGreaterThan(m.renderOrder);
    expect(back.renderOrder).toBeLessThan(-4);
    expect(back.geometry).toBe(m.geometry);
    expect(back.material.depthFunc).toBe(THREE.AlwaysDepth);
    expect(back.material.colorWrite).toBe(false);
    const c = Number(back.material.vertexShader.match(/gl_Position\.w \* ([\d.]+);/)![1]);
    for (let w = 100; w < 15000; w += 77) {
      const d = stored(F32(w * F32(c)), w);
      expect(d).toBeLessThan(2 ** 24 - 1);
      expect(d).toBeGreaterThan(2 ** 24 - 12);
    }
  });

  it('on phones is drawn only where nothing solid hides it, and takes its mark away again', () => {
    const m = range();
    afterSolids(m, 20);
    const part = (n: string): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> => m.getObjectByName(n) as never;
    const mark = part('range-mark'), back = part('range-back'), own = m.material as THREE.ShaderMaterial;
    expect(mark.renderOrder).toBeLessThan(m.renderOrder);
    expect(back.renderOrder).toBeGreaterThan(m.renderOrder);
    expect(back.renderOrder).toBeLessThan(21); // (the sky)
    expect(mark.material.depthFunc).toBe(THREE.LessEqualDepth);
    expect(mark.material.stencilZPass).toBe(THREE.ReplaceStencilOp);
    expect(own.stencilFunc).toBe(THREE.EqualStencilFunc);
    expect(back.material.stencilZPass).toBe(THREE.ZeroStencilOp);
    // (bit 1 is the powder patch's)
    for (const x of [mark.material, own, back.material]) expect(x.stencilWriteMask & 1).toBe(0);
    expect(mark.onBeforeRender).toBe(m.onBeforeRender);
  });
});
