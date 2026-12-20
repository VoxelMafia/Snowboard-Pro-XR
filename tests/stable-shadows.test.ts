import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { stableShadows } from '../src/render/StableShadows';

describe('stable soft shadows', () => {
  it("finds three's per-pixel noise PCF and puts the tent filter in its place", () => {
    expect(stableShadows()).toBe(true);
    const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
    expect(chunk).toContain('sum / 144.0');
    expect(chunk).toContain('sum / 16.0');
  });
});
