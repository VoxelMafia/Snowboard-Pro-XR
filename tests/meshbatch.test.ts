import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MeshBatch } from '../src/render/MeshBatch';

function rig() {
  const root = new THREE.Group(), head = new THREE.Group(), mat = new THREE.MeshStandardMaterial();
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 4), mat), strap = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 0.1), mat);
  strap.position.set(0, 0.05, 0.02); strap.scale.set(1, 2, 0.5); strap.rotation.x = 0.3;
  head.add(helmet, strap);
  const mitt = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), mat);
  mitt.scale.setScalar(0.82);
  root.add(head, mitt);
  const pose = (t: number) => {
    root.position.set(40 * t, -3, 7); root.rotation.set(t, 0.4, 0);
    head.position.set(0, 1.4 + t, 0); head.rotation.set(0.2, t * 2, 0.1);
    mitt.position.set(0.3, 0.9, t); mitt.rotation.z = t;
  };
  return { root, parts: [helmet, strap, mitt], pose, mat };
}

describe('mesh batch', () => {
  it('moves rigid parts exactly as rebuilding them does, without touching the vertices again', () => {
    const a = rig(), b = rig();
    a.pose(0.1); b.pose(0.1);
    const rebuilt = new MeshBatch(a.root, a.parts, a.mat), rigid = new MeshBatch(b.root, b.parts, b.mat, true);
    const p = new THREE.Vector3(), q = new THREE.Vector3();
    const version = (rigid.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).version;
    for (const t of [0.1, 0.7, -1.3]) {
      a.pose(t); b.pose(t);
      rebuilt.update(); rigid.update();
      b.root.updateMatrixWorld(true);
      const n = rebuilt.mesh.geometry.getAttribute('position').count;
      for (let v = 0; v < n; v++) {
        p.fromBufferAttribute(rebuilt.mesh.geometry.getAttribute('position'), v);
        q.fromBufferAttribute(rigid.mesh.geometry.getAttribute('position'), v);
        (rigid.mesh as THREE.SkinnedMesh).applyBoneTransform(v, q);
        expect(p.distanceTo(q)).toBeLessThan(1e-4);
      }
    }
    expect((rigid.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).version).toBe(version);
  });
});
