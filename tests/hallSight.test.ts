import { MeshBasicMaterial, PerspectiveCamera, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ChaseCamera, DEFAULT_CHASE } from '../src/render/ChaseCamera';
import { HallMesh } from '../src/render/HallMesh';
import { TubeCamera } from '../src/render/TubeCamera';
import { caveField, read } from '../src/terrain/halls/Cave';
import { deepRows } from '../src/terrain/halls/HallCuts';
import { hallPieces } from '../src/terrain/halls/HallMesher';
import { HEART } from '../src/terrain/halls/Heart';
import { hallWorld, rideHall } from './hallRider';

/**
 * Is every part of the hall that can be seen drawn? Riders go through it with the chase camera and with
 * their own eyes. From each eye one looks for the air of every piece that is not drawn: where the sight to
 * it is free, its walls are missing and the sky shows in their place.
 */
const w = hallWorld(), c = HEART, HIGH = 1e4;
/** A look once in so many steps of the ride (120 a second). */
const EVERY = 8;

/** Does one see from p to q, through the open air and the hall's? */
function free(p: Vector3, q: Vector3, s0: number, at: Float64Array): boolean {
  const far = p.distanceTo(q);
  let s = s0;
  for (let t = 0.3; t < far;) {
    const g = t / far, y = p.y + (q.y - p.y) * g;
    w.spline.project(p.x + (q.x - p.x) * g, p.z + (q.z - p.z) * g, s, at);
    s = at[0]!;
    const u = s - c.sa, run = w.features.runY(s), f = caveField(c, s, at[1]!, y, u > c.roofed[0] && u < c.roofed[1] ? run + HIGH : w.height(s, at[1]!), run);
    if (f > 0) return false;
    t += Math.max(0.4, Math.min(4, -f * 0.7));
  }
  return true;
}

/** Points in the hall's deep air, every few metres down each of its volumes: low, high and to both sides. */
const airs: { u: number; p: Vector3 }[] = [];
for (const { a } of c.airs) for (let u = Math.max(a.from, c.roofed[0]) + 5; u < Math.min(a.to, c.roofed[1]) - 5; u += 12) for (const [x, y] of [[0, 0.2], [0, 0.8], [-0.7, 0.4], [0.7, 0.4]] as const) {
  const s = c.sa + u, out = new Float64Array(2);
  w.spline.toWorldXZ(s, c.l + read(a.c, u) + x * read(a.w, u), out);
  airs.push({ u, p: new Vector3(out[0]!, w.features.runY(s) + read(a.f, u) + y * read(a.ht, u), out[1]!) });
}

describe.each([{ name: 'desktop', cell: 1.6 }, { name: 'quest', cell: 2 }])('the Heart with $name settings', ({ cell }) => {
  it.each([[33, 0], [18, 2]] as const)('at %i m/s by way %i: no sky through a wall that is not drawn', (v, way) => {
    const scene = new Scene(), origin = new Vector3(), at = new Float64Array(2), travel = new Vector3(0, 0, -1), eye = new Vector3(), d = new Vector3();
    const mesh = new HallMesh({ scene, halls: [c], runY: (s) => w.features.runY(s), spline: w.spline, material: new MeshBasicMaterial(), cell, thread: null, outside: [] });
    const [first, last] = deepRows(c, cell), n = hallPieces(c, cell), ends = Array.from({ length: n }, (_, k) => (first + Math.round(((last - first) * (k + 1)) / n)) * cell - c.sa);
    const chase = new ChaseCamera(DEFAULT_CHASE), own = new PerspectiveCamera(90, 1, 0.05, 6000), cam = new PerspectiveCamera(66, 16 / 9, 0.05, 6000), tube = new TubeCamera(w.features.tunnels, w.spline, w.terrain, origin);
    const height = (x: number, z: number, s: number): number => { w.spline.project(x, z, s, at); return w.height(at[0]!, at[1]!); };
    // (all its pieces are made long before a rider comes this near)
    w.spline.toWorldXZ(c.sa - 100, c.l, at);
    eye.set(at[0]!, w.height(c.sa - 100, c.l) + 3, at[1]!);
    for (let k = 0; k <= n; k++) mesh.frame(c.sa - 100, c.l, eye.y, eye, origin);
    const pieces = mesh.group.children.slice(-n), missing = new Map<string, number>();
    let step = 0, looks = 0;
    const line = (u: number): number => read(c.ways[u < 100 ? 0 : way]!.lane.c, u);
    rideHall(w, c, { v, line, beyond: 30, above: 60, each: ({ state: st, s, l, inside }) => {
      if (step % 2 === 0) {
        const r = st.position, speed = st.velocity.length();
        if (speed > 0.5) travel.copy(st.velocity).normalize();
        tube.at(s, l, r.y, inside);
        chase.noAirView = inside;
        chase.update(1 / 60, cam, r, travel, speed, (x, z) => tube.ground(x, z, height(x, z, s)), !st.grounded);
        if (inside || w.features.tunnels.overTube(s, l, 10)) tube.keep(cam, r, 1 / 60);
      }
      if (step++ % EVERY) return;
      // (their own eyes lie a little ahead of the board)
      own.position.copy(st.position).addScaledVector(travel, 0.3); own.position.y = st.position.y + 1.6;
      own.lookAt(eye.copy(own.position).add(travel));
      for (const [who, view] of [['chase', cam], ['own eyes', own]] as const) {
        view.updateMatrixWorld();
        mesh.frame(s, l, st.position.y, view.getWorldPosition(eye), origin);
        for (const { u, p } of airs) {
          const k = ends.findIndex((e) => u <= e);
          if (pieces[k]!.visible) continue;
          d.copy(p).project(view);
          if (d.z > 1 || Math.abs(d.x) > 1 || Math.abs(d.y) > 1) continue;
          looks++;
          if (free(eye, p, s, at)) { const where = `${who} at u ${Math.round((s - c.sa) / 5) * 5}: piece ${k}`; missing.set(where, (missing.get(where) ?? 0) + 1); }
        }
      }
    } });
    expect(looks).toBeGreaterThan(300); // (it does leave pieces out, and they were looked for)
    expect([...missing].map(([where, m]) => `${where}, seen ${m} times`)).toEqual([]);
  }, 60_000);
});
