import * as THREE from 'three';
import { expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { BAND } from '../src/terrain/FeaturePlacer';
import { FACES } from '../src/terrain/MountainShape';
import { QUEST } from '../src/vr/QualityProfile';

type Slot = { index: number; treeN: number; treeMats: Float32Array };
type View = { look(world: THREE.Matrix4, projection: THREE.Matrix4): void; update(s: number, l: number): void; wanted: Set<number>; slots: Slot[] } & Record<string, THREE.InstancedMesh>;
const MESHES = ['trees', 'treesFar', 'treesSpeck', 'treesDot', 'birches', 'birchesFar'] as const;

it('headset: trees out of the picture are not drawn, and none in it is missing while the head turns and moves', async () => {
  const ctx: unknown = new Proxy({}, { get: () => () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }), set: () => true });
  (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  const { TerrainRenderer } = await import('../src/render/TerrainRenderer');
  const { setModelDetail } = await import('../src/render/Models');
  setModelDetail(false);
  const seed = 1337, { spline, features: fp, shape, finish } = campaignWorld(seed, true);
  const terrain = new ChunkGenerator(spline, { seed, seam: shape, decorate: (c, g) => { fp.decorate(c, g); finish(c, g); }, surfaceAt: (s, l) => fp.surfaceAt(s, l), depthAt: (s, l) => fp.snowDepth(s, l), lipAt: (s, l) => fp.lipAt(s, l) });
  fp.attach(terrain);
  const t = trackNo(TRACKS.findIndex((d) => d.id === 'timber-line'))!, b = Math.round(t.centre / BAND);
  const view = new TerrainRenderer(terrain, fp, {
    seed, ahead: QUEST.nearAhead, cell: QUEST.nearCell, visualWidth: QUEST.nearWidth, treesPerChunk: QUEST.nearTrees,
    tileSplit: QUEST.nearTileSplit, rowsPerTile: QUEST.nearRowsPerTile, groundShadows: false, spread: true, faces: FACES,
  }) as unknown as View;
  const s = t.start + 1200, l = fp.corridorCenter(s, b);
  view.update(s, l);
  for (let k = 0; k < 400 && view.wanted.size > 0; k++) view.update(s, l);
  expect(view.wanted.size).toBe(0);
  const drawn = (): { n: number; has: Set<string> } => {
    const has = new Set<string>(), m = new THREE.Matrix4(); let n = 0;
    for (const name of MESHES) { const mesh = view[name]!; n += mesh.count; for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, m); has.add(`${m.elements[12]!.toFixed(2)} ${m.elements[14]!.toFixed(2)}`); } }
    return { n, has };
  };
  const all = drawn();
  expect(all.n).toBeGreaterThan(1500);
  // The rider's eye: over the snow where the nearest tree stands.
  const w = new Float64Array(2); spline.toWorldXZ(s, l, w);
  let foot = 0, best = Infinity;
  for (const slot of view.slots) for (let i = 0; slot.index >= 0 && i < slot.treeN; i++) {
    const d = Math.hypot(slot.treeMats[i * 16 + 12]! - w[0]!, slot.treeMats[i * 16 + 14]! - w[1]!);
    if (d < best) { best = d; foot = slot.treeMats[i * 16 + 13]!; }
  }
  // (a headset's picture: 110 by 96 degrees)
  const cam = new THREE.PerspectiveCamera(96, Math.tan(55 * Math.PI / 180) / Math.tan(48 * Math.PI / 180), 0.1, 9000), seen = new THREE.Frustum(), pm = new THREE.Matrix4();
  const eye = new THREE.Vector3(w[0]!, foot + 1.7, w[1]!), p = new THREE.Vector3(), m = new THREE.Matrix4();
  let inAll = 0;
  /** Every tree with its foot, middle or top in the camera's picture is among the drawn ones. */
  const none = (what: string): number => {
    cam.updateMatrixWorld(true);
    seen.setFromProjectionMatrix(pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const { n, has } = drawn(); let inPicture = 0;
    for (const slot of view.slots) for (let i = 0; slot.index >= 0 && i < slot.treeN; i++) {
      m.fromArray(slot.treeMats, i * 16);
      let inside = false;
      for (const y of [0, 4, 8.2]) for (const x of [-2.5, 0, 2.5]) inside ||= seen.containsPoint(p.set(x, y, 0).applyMatrix4(m)) || seen.containsPoint(p.set(0, y, x).applyMatrix4(m));
      if (!inside) continue;
      inPicture++;
      expect(has.has(`${m.elements[12]!.toFixed(2)} ${m.elements[14]!.toFixed(2)}`), `${what}: a tree ${Math.hypot(m.elements[12]! - eye.x, m.elements[14]! - eye.z) | 0} m off`).toBe(true);
    }
    inAll += inPicture;
    return n;
  };
  let most = 0, sum = 0, looks = 0;
  for (let yaw = 0; yaw < 360; yaw += 40) for (const pitch of [-50, -15, 0, 25]) {
    cam.position.copy(eye);
    cam.rotation.set(pitch * Math.PI / 180, yaw * Math.PI / 180, 0, 'YXZ');
    cam.updateMatrixWorld(true);
    view.look(cam.matrixWorld, cam.projectionMatrix);
    const n = none(`looking ${yaw} ${pitch}`);
    most = Math.max(most, n); sum += n; looks++;
    // The head turns and moves on, by less than the trees were packed for, and they are not packed again.
    for (const [dy, dp, roll, mx, my, mz] of [[14, 0, 0, 0, 0, 0], [-14, 0, 0, 0, 0, 0], [0, 14, 0, 0, 0, 0], [0, -14, 0, 0, 0, 0], [10, 10, 25, 0, 0, 0], [0, 0, 0, 7.9, 0, 0], [0, 0, 0, 0, 3, -7], [10, -9, -20, -5, 2, 5], [14, 14, 30, 4.6, 4.6, 4.6]] as const) {
      cam.position.set(eye.x + mx, eye.y + my, eye.z + mz);
      cam.rotation.set((pitch + dp) * Math.PI / 180, (yaw + dy) * Math.PI / 180, roll * Math.PI / 180, 'YXZ');
      expect(none(`looking ${yaw} ${pitch}, then turned ${dy} ${dp} ${roll} and moved ${mx} ${my} ${mz}`)).toBe(n);
    }
  }
  expect(inAll).toBeGreaterThan(20_000); // (trees were in the pictures)
  // Half of the forest round the rider is left out on average (measured: 50%, and 22% when looking where most of it stands).
  expect(most).toBeLessThan(all.n * 0.85);
  expect(sum / looks).toBeLessThan(all.n * 0.58);
  // Turned further than that, they are packed again for the new picture.
  cam.position.copy(eye); cam.rotation.set(0, 0, 0, 'YXZ'); cam.updateMatrixWorld(true); view.look(cam.matrixWorld, cam.projectionMatrix);
  const before = drawn();
  cam.rotation.set(0, Math.PI, 0, 'YXZ'); cam.updateMatrixWorld(true); view.look(cam.matrixWorld, cam.projectionMatrix);
  const after = drawn(); let shared = 0;
  for (const k of after.has) if (before.has.has(k)) shared++;
  expect(shared).toBeLessThan(after.has.size * 0.5);
  setModelDetail(true);
}, 600_000);
