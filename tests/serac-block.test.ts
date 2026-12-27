// Tumbled ice blocks are solid as they are drawn: to their corners, and nowhere past them.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { EventBus, type GameEvents } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics, type ObstacleProvider, type RockBody } from '../src/physics/SnowboardPhysics';
import { seracBlockGeometry } from '../src/render/Models';
import { bedded, type BlockFaces, blockFaces, type BlockMeeting, meetBlock, rockHash, tipX, tipZ } from '../src/terrain/SeracBlock';
import { InclinedPlane } from './helpers';

const SEED = 5, PITCH = 20, FALL = Math.tan((PITCH * Math.PI) / 180), DT = 1 / 120;
const height = (_x: number, z: number): number => z * FALL;
/** (s runs down the slope, toward -z, and l across it) */
const block = (s: number, l: number, scale: number, wide: number, tall: number, yaw: number) => ({ s, l, scale, sx: scale * wide, sy: scale * tall, yaw, ice: true });
const BLOCKS = [block(10, 3, 0.6, 1, 1, 0.4), block(41.2, -8, 1.2, 1.3, 0.8, 2.1), block(77.7, 20, 2.2, 0.9, 1.3, 4.4), block(120.3, 4.4, 3.6, 1.35, 1.1, 5.7)];
type Block = (typeof BLOCKS)[number];

/** Its triangles as TileBaker puts them, and its faces. */
function lay(r: Block): { faces: BlockFaces; drawn: THREE.Mesh; points: THREE.Vector3[] } {
  const h = rockHash(SEED, r), x = r.l, z = -r.s, y = height(x, z) - bedded(r, (s, l) => height(l, -s));
  const drawn = new THREE.Mesh(seracBlockGeometry(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  drawn.matrixAutoUpdate = false;
  drawn.matrix.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(tipX(h, true), r.yaw, tipZ(h, true))), new THREE.Vector3(r.sx, r.sy, r.scale));
  drawn.updateMatrixWorld(true);
  const p = drawn.geometry.getAttribute('position'), points = Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(drawn.matrixWorld));
  return { faces: blockFaces(r, SEED, x, y, z), drawn, points };
}

function rider(faces: BlockFaces) {
  const bus = new EventBus<GameEvents>(), met: BlockMeeting = { y: 0, top: 0, nx: 0, ny: 0, nz: 0, out: 0, deep: 0 }, touchedRock: RockBody = { x: 0, z: 0, radius: 0, top: 0, ice: true, block: faces };
  const ice: ObstacleProvider = { touchedRock, hitObstacle: () => false, obstacleAt: (x, z, r, y = -Infinity) => (meetBlock(faces, x, y, z, r, 0.3, met) ? 'rock' : null) };
  let falls = 0;
  bus.on('bail', () => { falls++; });
  const physics = new SnowboardPhysics(new InclinedPlane(PITCH, 'powder'), ARCADE_PHYSICS, bus, undefined, ice);
  return { physics, input: createInput(), get falls() { return falls; } };
}

describe('tumbled ice blocks', () => {
  it('are solid where they are drawn and nowhere else', () => {
    for (const r of BLOCKS) {
      const { faces, points } = lay(r);
      for (let i = 0; i < faces.length; i += 4) {
        // (the drawing roughens the sides by a tenth of the cube; its cuts are clean)
        const past = Math.max(...points.map((p) => p.x * faces[i]! + p.y * faces[i + 1]! + p.z * faces[i + 2]!)) - faces[i + 3]!;
        expect(past, `${r.scale} m, face ${i / 4}`).toBeGreaterThan(-0.01);
        expect(past, `${r.scale} m, face ${i / 4}`).toBeLessThan(0.02 + 0.13 * r.scale);
      }
    }
  });

  it('hold whoever falls onto them, corners too', () => {
    const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
    let throws = 0;
    for (const r of BLOCKS) {
      const { faces, drawn } = lay(r), R = 1.05 * Math.hypot(r.sx, r.scale);
      const topAt = (x: number, z: number): number => {
        ray.set(new THREE.Vector3(x, height(x, z) + 20, z), down);
        return ray.intersectObject(drawn)[0]?.point.y ?? -Infinity;
      };
      for (let u = -R; u <= R; u += R / 6) for (let v = -R; v <= R; v += R / 6) {
        const x = r.l + u, z = -r.s + v, top = topAt(x, z);
        if (top < height(x, z) + 0.8) continue;
        const g = rider(faces), s = g.physics.state;
        g.physics.dropFrom(new THREE.Vector3(x, top + 0.7, z), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -5, -1.5));
        let deep = 0;
        for (let t = 0; t < 0.6; t += DT) {
          g.physics.step(g.input, DT);
          deep = Math.max(deep, topAt(s.position.x, s.position.z) - s.position.y);
        }
        throws++;
        expect(deep, `${r.scale} m block at ${u.toFixed(1)}, ${v.toFixed(1)}`).toBeLessThan(0.6);
        expect(g.falls).toBe(0);
      }
    }
    expect(throws).toBeGreaterThan(50);
  });

  it('stop or turn whoever rides at them: nobody comes through, nobody is thrown about, a small one is ridden over', () => {
    const ray = new THREE.Raycaster(), askew = new THREE.Vector3(0.01, 1, 0.013).normalize();
    for (const r of BLOCKS) for (const speed of [4, 9, 15, 25]) {
      const { faces, drawn } = lay(r), R = 1.05 * Math.hypot(r.sx, r.scale), was = new THREE.Vector3();
      let falls = 0;
      for (let k = 0; k < 16; k++) for (const off of [-0.9, -0.5, 0, 0.5, 0.9]) {
        const a = (k * Math.PI) / 8, dx = Math.sin(a), dz = Math.cos(a), x = r.l - dx * (R + 1.5) - dz * off * R, z = -r.s - dz * (R + 1.5) + dx * off * R;
        const g = rider(faces), s = g.physics.state, at = `${r.scale} m block, ${speed} m/s, way ${k}, ${off}`;
        g.physics.reset(x, z, dx, dz, speed, false, height(x, z));
        let inside = 0, leap = 0;
        for (let t = 0; t < 1.5 && !s.crashed; t += DT) {
          was.copy(s.position);
          g.physics.step(g.input, DT);
          leap = Math.max(leap, s.position.distanceTo(was) - s.velocity.length() * DT);
          // (the middle of the body is in the ice when an odd number of its faces lie over it)
          ray.set(new THREE.Vector3(s.position.x, s.position.y + 0.85, s.position.z), askew);
          if (ray.intersectObject(drawn).length % 2) inside += DT * s.velocity.length();
        }
        expect(inside, at).toBeLessThan(0.3);
        expect(leap, at).toBeLessThan(0.3);
        if (g.falls) falls++;
      }
      if (speed <= 9 && r.scale < 2) expect(falls, `${r.scale} m block at ${speed} m/s`).toBe(0);
    }
  });
});
