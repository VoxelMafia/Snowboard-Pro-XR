import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ChaseCamera, CLOSE_CHASE, DEFAULT_CHASE } from '../src/render/ChaseCamera';
import { TubeCamera } from '../src/render/TubeCamera';
import { read } from '../src/terrain/halls/Cave';
import { HEART } from '../src/terrain/halls/Heart';
import { hallWorld, rideHall } from './hallRider';

/** The chase camera through the Heart, looked at 60 times a second: every way, slow and fast, straight down it and weaving. */
const w = hallWorld(), last = HEART.ways.length - 1;
/** Speed, way in, way out, and metres of weaving about it. The late ones cross over only between the pillars. */
const rides = [...HEART.ways.flatMap((_, k) => [[18, k, k, 4], [33, k, k, 0]] as const), [33, 0, 1, 0], [33, 1, last, 0], [18, last, 1, 0], [18, 1, 0, 0]] as const;

/** Up into the gallery, and out of it where? By a window, or off its end into the second hall. */
const up = HEART.gallery!, leave = [up.windows[0]!.from + 8, up.windows[1]!.from + 6, up.lane.to];
const high = [18, 33].flatMap((v) => leave.map((u) => [v, 0, 0, 0, u] as const));

describe('camera in the Heart', () => {
  it.each([...rides.map((r) => [...r, 0] as const), ...high])('at %i m/s toward way %i, out by %i, weaving %i m, in the gallery to %i: in the air, the rider in the picture, no hop', (v, from, to, weave, off) => {
    const at = new Float64Array(2), p = new Vector3(), travel = new Vector3(0, 0, -1), q = new Vector3();
    const height = (x: number, z: number, s: number): number => { w.spline.project(x, z, s, at); return w.height(at[0]!, at[1]!); };
    const cams = [DEFAULT_CHASE, CLOSE_CHASE].map((cfg) => ({ chase: new ChaseCamera(cfg), cam: new PerspectiveCamera(66, 16 / 9, 0.05, 6000), tube: new TubeCamera(w.features.tunnels, w.spline, w.terrain, new Vector3()), rel: new Vector3(), last: new Vector3(), pos: new Vector3(), step: new Vector3(), was: false, buried: 0, out: 0, near: Infinity, hop: 0, turn: 0, note: [] as string[], face: new Vector3() }));
    const walls = { on: (c: Vector3) => w.features.inWall(c.x, c.z, 0.1, c.y), off: (c: Vector3, r: number, o: Vector3) => w.features.wallPush(c.x, c.z, r, c.y, o) };
    let step = 0;
    const lane = (k: number, u: number): number => read(HEART.ways[k]!.lane.c, u);
    const line = (u: number): number => u > 78 && u < off ? read(up.lane.c, u) : lane(u < 100 ? 0 : u < 200 ? from : to, u) + weave * Math.sin(u / 14);
    const ride = rideHall(w, HEART, { v, line, beyond: 45, each: ({ state: st, s, l, inside }) => {
      if (step++ % 2) return;
      const u = s - HEART.sa;
      if (u < 20) return; // (the drop in from the sky)
      const r = st.position, speed = st.velocity.length(), on = inside || w.features.tunnels.overTube(s, l, 10);
      if (speed > 0.5) travel.copy(st.velocity).normalize();
      for (const c of cams) {
        const { chase, cam, tube } = c;
        chase.walls = walls;
        tube.at(s, l, r.y, inside);
        chase.noAirView = inside;
        chase.update(1 / 60, cam, r, travel, speed, (x, z) => tube.ground(x, z, height(x, z, s)), !st.grounded);
        if (on) tube.keep(cam, r, 1 / 60);
        cam.updateMatrixWorld();
        const h = height(cam.position.x, cam.position.z, s), cs = at[0]!, cl = at[1]!;
        const solid = w.features.tunnels.solid(cs, cl, cam.position.y - h, h, w.features.tunnels.around(cs, cl, [], 4));
        if (solid > -0.1) { c.buried++; c.note.push(`buried ${solid.toFixed(1)} u${u.toFixed(0)}`); }
        p.set(r.x, r.y + 1, r.z).project(cam);
        if (Math.abs(p.x) > 0.85 || Math.abs(p.y) > 1 || p.z > 1) { c.out++; c.note.push(`out u${u.toFixed(0)}`); }
        c.near = Math.min(c.near, cam.position.distanceTo(p.set(r.x, r.y + 1.1, r.z)));
        c.rel.subVectors(cam.position, r); cam.getWorldDirection(q);
        if (c.was) {
          // (against the rider, unless it is they who drop, over a window's sill, and the camera moves on as before)
          p.subVectors(cam.position, c.pos);
          const hop = Math.min(c.rel.distanceTo(c.last), p.distanceTo(c.step)), turn = q.angleTo(c.face);
          if (hop > c.hop) { c.hop = hop; if (hop > 0.4) c.note.push(`hop ${hop.toFixed(2)} u${u.toFixed(0)}`); }
          if (turn > c.turn) { c.turn = turn; if (turn > 0.07) c.note.push(`turn ${turn.toFixed(2)} u${u.toFixed(0)}`); }
        }
        c.step.subVectors(cam.position, c.pos); c.pos.copy(cam.position);
        c.last.copy(c.rel); c.face.copy(q); c.was = true;
      }
    } });
    expect(ride.way).toBe(HEART.ways[to]!.name);
    for (const [i, c] of cams.entries()) {
      const name = `${i ? 'close' : 'classic'}: ${c.note.join(', ')}`;
      expect(c.buried, name).toBe(0);
      expect(c.out, name).toBe(0);
      expect(c.near, name).toBeGreaterThan(2);
      expect(c.hop, name).toBeLessThan(0.5);
      expect(c.turn, name).toBeLessThan(0.06);
    }
  }, 60_000);
});
