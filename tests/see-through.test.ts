import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ChaseCamera, CLOSE_CHASE } from '../src/render/ChaseCamera';
import { lookThrough, makesWay } from '../src/render/SeeThrough';

/** A dense wood of spruce-like crowns, the rider weaving through: the worst step of the lens against the rider in a frame, m, and frames spent in a crown. */
function weave(flat: boolean): { step: number; inside: number } {
  const line = (z: number): number => 5 * Math.sin(z / 14);
  const wood = (x: number, y: number, z: number): boolean => {
    if (y < 0 || y > 8) return false;
    for (let i = 0; i < 24; i++) if (Math.hypot(x - line(-i * 9) - (i & 1 ? 3 : -3), z + i * 9) < 3 * (1 - y / 8) + 0.3) return true;
    return false;
  };
  const chase = new ChaseCamera(CLOSE_CHASE), cam = new THREE.PerspectiveCamera(), rider = new THREE.Vector3(line(20), 0, 20);
  const travel = new THREE.Vector3(), rel = new THREE.Vector3(), before = new THREE.Vector3();
  chase.crowns = wood; chase.flat = flat;
  let step = 0, inside = 0;
  for (let f = 0; f < 840; f++) {
    const z = rider.z - 15 / 60;
    travel.set(line(z) - rider.x, 0, z - rider.z).normalize();
    rider.set(line(z), 0, z);
    chase.update(1 / 60, cam, rider, travel, 15, () => 0);
    rel.subVectors(cam.position, rider);
    if (f > 60) { step = Math.max(step, rel.distanceTo(before)); if (wood(cam.position.x, cam.position.y, cam.position.z)) inside++; }
    before.copy(rel);
  }
  return { step, inside };
}

describe('trees make way for the close camera', () => {
  it('glides through a dense wood without a single hop', () => {
    const r = weave(false);
    expect(r.step).toBeLessThan(0.15);
    expect(r.inside).toBeGreaterThan(0); // (what the see-through is for)
  });

  it('in a headset nothing makes way, so the lens still stays out of every crown', () => {
    expect(weave(true).inside).toBe(0);
  });

  it('is really in the shader, after what the material did itself, and off without a lens', () => {
    const mat = new THREE.MeshStandardMaterial(), key = mat.customProgramCacheKey();
    mat.onBeforeCompile = (s) => { s.fragmentShader += '// own'; };
    makesWay(mat);
    const std = THREE.ShaderLib.standard, shader = { uniforms: {} as Record<string, { value: THREE.Vector4 }>, vertexShader: std.vertexShader, fragmentShader: std.fragmentShader };
    mat.onBeforeCompile(shader as never, null as never);
    expect(shader.vertexShader).toContain('vStands = (modelMatrix');
    expect(shader.fragmentShader).toContain('discard;\n        }');
    expect(shader.fragmentShader).toContain('// own');
    expect(mat.customProgramCacheKey()).not.toBe(key);
    lookThrough(new THREE.Vector3(1, 2, 3), new THREE.Vector3());
    expect(shader.uniforms['uLens']!.value.toArray()).toEqual([1, 2, 3, 1]);
    lookThrough(null);
    expect(shader.uniforms['uLens']!.value.w).toBe(0);
  });
});
