import { PerspectiveCamera, Vector3 } from 'three';
import { expect } from 'vitest';
import { ChaseCamera, CLOSE_CHASE, DEFAULT_CHASE } from '../src/render/ChaseCamera';
import { TubeCamera } from '../src/render/TubeCamera';
import type { Cave } from '../src/terrain/halls/Cave';
import { type hallWorld, rideHall } from './hallRider';

/** Rides hall `c` at `v` m/s along `line` and watches both chase cameras: always in the air, the rider in the picture, no hop and no jerk. `turn`: the most it may turn in a sixtieth of a second, rad. Returns the way ridden out. */
export function watchCamera(w: ReturnType<typeof hallWorld>, c: Cave, v: number, line: (u: number) => number, turn = 0.06): string {
  const at = new Float64Array(2), p = new Vector3(), travel = new Vector3(0, 0, -1), q = new Vector3();
  const height = (x: number, z: number, s: number): number => { w.spline.project(x, z, s, at); return w.height(at[0]!, at[1]!); };
  const cams = [DEFAULT_CHASE, CLOSE_CHASE].map((cfg) => ({ chase: new ChaseCamera(cfg), cam: new PerspectiveCamera(66, 16 / 9, 0.05, 6000), tube: new TubeCamera(w.features.tunnels, w.spline, w.terrain, new Vector3()), rel: new Vector3(), last: new Vector3(), pos: new Vector3(), step: new Vector3(), was: false, buried: 0, out: 0, near: Infinity, hop: 0, turn: 0, note: [] as string[], face: new Vector3() }));
  const walls = { on: (c: Vector3) => w.features.inWall(c.x, c.z, 0.1, c.y), off: (c: Vector3, r: number, o: Vector3) => w.features.wallPush(c.x, c.z, r, c.y, o) };
  let step = 0;
  const ride = rideHall(w, c, { v, line, beyond: 45, each: ({ state: st, s, l, inside }) => {
    if (step++ % 2) return;
    const u = s - c.sa;
    if (u < 20) return; // (the drop in from the sky)
    const r = st.position, speed = st.velocity.length(), on = inside || w.features.tunnels.overTube(s, l, 10);
    if (speed > 0.5) travel.copy(st.velocity).normalize();
    for (const m of cams) {
      const { chase, cam, tube } = m;
      chase.walls = walls;
      tube.at(s, l, r.y, inside);
      chase.noAirView = inside;
      chase.update(1 / 60, cam, r, travel, speed, (x, z) => tube.ground(x, z, height(x, z, s)), !st.grounded);
      if (on) tube.keep(cam, r, 1 / 60);
      cam.updateMatrixWorld();
      const h = height(cam.position.x, cam.position.z, s), cs = at[0]!, cl = at[1]!;
      const solid = w.features.tunnels.solid(cs, cl, cam.position.y - h, h, w.features.tunnels.around(cs, cl, [], 4));
      if (solid > -0.1) { m.buried++; m.note.push(`buried ${solid.toFixed(1)} u${u.toFixed(0)}`); }
      p.set(r.x, r.y + 1, r.z).project(cam);
      if (Math.abs(p.x) > 0.85 || Math.abs(p.y) > 1 || p.z > 1) { m.out++; m.note.push(`out u${u.toFixed(0)}`); }
      m.near = Math.min(m.near, cam.position.distanceTo(p.set(r.x, r.y + 1.1, r.z)));
      m.rel.subVectors(cam.position, r); cam.getWorldDirection(q);
      if (m.was) {
        // (against the rider, unless it is they who drop, over a window's sill, and the camera moves on as before)
        p.subVectors(cam.position, m.pos);
        const hop = Math.min(m.rel.distanceTo(m.last), p.distanceTo(m.step)), turn = q.angleTo(m.face);
        if (hop > m.hop) { m.hop = hop; if (hop > 0.4) m.note.push(`hop ${hop.toFixed(2)} u${u.toFixed(0)}`); }
        if (turn > m.turn) { m.turn = turn; if (turn > 0.07) m.note.push(`turn ${turn.toFixed(2)} u${u.toFixed(0)}`); }
      }
      m.step.subVectors(cam.position, m.pos); m.pos.copy(cam.position);
      m.last.copy(m.rel); m.face.copy(q); m.was = true;
    }
  } });
  for (const [i, m] of cams.entries()) {
    const name = `${i ? 'close' : 'classic'}: ${m.note.join(', ')}`;
    expect(m.buried, name).toBe(0);
    expect(m.out, name).toBe(0);
    expect(m.near, name).toBeGreaterThan(2);
    expect(m.hop, name).toBeLessThan(0.5);
    expect(m.turn, name).toBeLessThan(turn);
  }
  return ride.way;
}
