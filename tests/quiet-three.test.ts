import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { QuietThree } from '../src/render/QuietThree';

describe('three made quiet', () => {
  it('leaves a shader still compiling in the background alone (asking it would stop the picture), and takes it once it is done', () => {
    const shader = (done: boolean) => {
      const uniform = { type: 0x1406, cache: [] as unknown, setValue: () => undefined };
      return { done, asked: 0, uniform, isReady() { return this.done; }, getUniforms() { this.asked++; return { seq: [uniform] }; } };
    };
    const old = shader(true), fresh = shader(false), programs = [old, fresh];
    const quiet = new QuietThree({ setOpaqueSort: () => undefined, setTransparentSort: () => undefined, info: { programs } } as unknown as THREE.WebGLRenderer);
    quiet.update();
    quiet.update();
    expect(old.uniform.cache).toBeInstanceOf(Float32Array);
    expect(fresh.asked).toBe(0);
    fresh.done = true;
    quiet.update();
    expect(fresh.uniform.cache).toBeInstanceOf(Float32Array);
    // From then on nothing is asked until another shader turns up.
    const asked = fresh.asked;
    quiet.update();
    expect(fresh.asked).toBe(asked);
  });
});
