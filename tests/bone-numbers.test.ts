import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BodyShell } from '../src/render/BodyShell';
import { boneNumbers } from '../src/render/BoneNumbers';
import { MeshBatch } from '../src/render/MeshBatch';

/** The inputs a browser on Direct3D would make a shader a second time for: whole numbers that are not a share of one. */
const whole = (g: THREE.BufferGeometry): string[] => Object.entries(g.attributes).filter(([, a]) => !a.normalized && !(a.array instanceof Float32Array) && !(a instanceof THREE.Float16BufferAttribute)).map(([name]) => name);

describe('bone numbers', () => {
  it('come out as they went in', () => {
    const n = Array.from({ length: 256 }, (_, i) => i), a = boneNumbers(n);
    expect(a.count).toBe(64);
    const v = new THREE.Vector4();
    expect(n.map((i) => v.fromBufferAttribute(a, i >> 2).getComponent(i & 3))).toEqual(n);
  });

  it('reach the graphics card as floats, in the hard kit and in the clothes', () => {
    const root = new THREE.Group(), mat = new THREE.MeshStandardMaterial(), parts = [0, 1, 2].map(() => new THREE.Mesh(new THREE.BoxGeometry(), mat));
    root.add(...parts);
    const kit = new MeshBatch(root, parts, mat, true).mesh.geometry;
    expect(Object.keys(kit.attributes)).toContain('skinIndex');
    expect([0, 24, 48].map((v) => kit.getAttribute('skinIndex').getX(v))).toEqual([0, 1, 2]);
    expect(whole(kit)).toEqual([]);
    const cloth = new BodyShell().geometry;
    expect(Object.keys(cloth.attributes)).toContain('aBone');
    expect(whole(cloth)).toEqual([]);
  });
});
