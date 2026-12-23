import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import type { Track } from '../src/campaign/TrackBuilder';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { ChaseCamera, CLOSE_CHASE, DEFAULT_CHASE } from '../src/render/ChaseCamera';
import { TubeCamera } from '../src/render/TubeCamera';
import { rideTrack } from './trackRider';

/** The chase camera through the campaign's tunnels and a few of the free ride's, looked at 60 times a second. */
const spurs: [string, number | Track][] = [];
{
  const { features } = campaignWorld(1337, false), seen = new Set<number>();
  for (let k = 0; k < 40; k++) for (let b = -2; b <= 2; b++) for (const t of features.tunnels.tunnels(k, b)) {
    if (seen.has(t.id) || t.bore || t.gorge) continue; seen.add(t.id);
    const r = t.routes[0]!, from = t.sa - 45, count = Math.ceil(t.sb - t.sa + 90), mid = Array.from({ length: count }, (_, i) => features.tunnels.at(t, r, Math.min(t.sb, Math.max(t.sa, from + i))).c - t.l);
    if (!t.dig && spurs.length < 5) spurs.push([`spur ${t.id}`, { start: t.sa - 40, finish: t.sb + 35, centre: t.l, from, count, mid, pipe: [], left: new Float64Array(count), right: new Float64Array(count), half: new Float64Array(count).fill(20), tunnels: [t] } as unknown as Track]);
  }
}
describe.each(TRACKS.flatMap((d, n) => (trackNo(n)!.tunnels.length ? [[d.id, n] as [string, number | Track]] : [])).concat(spurs))('camera in the tunnels: %s', (name, n) => {
  it('keeps the rider in the picture, stays in the air, and never hops, the classic and the close camera', () => {
    const t = typeof n === 'number' ? trackNo(n)! : n, p = new Vector3(), travel = new Vector3(), at = new Float64Array(2);
    const cams = [DEFAULT_CHASE, CLOSE_CHASE].map((cfg) => ({ chase: new ChaseCamera(cfg), cam: new PerspectiveCamera(66, 16 / 9, 0.05, 6000), tube: null as TubeCamera | null, rel: new Vector3(), last: new Vector3(), was: false, seen: 0, out: 0, close: 0, buried: 0, hop: 0, near: Infinity }));
    let step = 0;
    rideTrack(t, { style: true, mountain: typeof n === 'number', each: (w) => {
      if (step++ % 2) return;
      const r = w.state.position, on = w.inside || w.features.tunnels.overTube(w.s, w.l, 10);
      if (w.state.velocity.lengthSq() > 0.25) travel.copy(w.state.velocity).normalize();
      const height = (x: number, z: number): number => { w.spline.project(x, z, w.s, at); return w.terrain.heightLocal(at[0]!, at[1]!); };
      for (const c of cams) {
        const { chase, cam } = c, tube = c.tube ??= new TubeCamera(w.features.tunnels, w.spline, w.terrain, new Vector3());
        tube.at(w.s, w.l, r.y, w.inside);
        chase.noAirView = w.inside;
        chase.update(1 / 60, cam, r, travel, w.state.velocity.length(), (x, z) => tube.ground(x, z, height(x, z)), !w.state.grounded && !w.state.rail);
        if (on) tube.keep(cam, r, 1 / 60);
        cam.updateMatrixWorld();
        if (on) {
          c.seen++;
          p.set(r.x, r.y + 1, r.z).project(cam);
          if (Math.abs(p.x) > 0.8 || Math.abs(p.y) > 1 || p.z > 1) c.out++;
          const d = cam.position.distanceTo(p.set(r.x, r.y + 1.1, r.z)); c.near = Math.min(c.near, d); if (d < 2) c.close++;
          const h = height(cam.position.x, cam.position.z), loc = w.spline.project(cam.position.x, cam.position.z, w.s, new Float64Array(2));
          if (w.features.tunnels.solid(loc[0]!, loc[1]!, cam.position.y - h, h, w.features.tunnels.around(loc[0]!, loc[1]!, [], 4)) > -0.1) c.buried++;
          c.rel.subVectors(cam.position, r);
          if (c.was) c.hop = Math.max(c.hop, c.rel.distanceTo(c.last));
          c.last.copy(c.rel);
        }
        c.was = on;
      }
    } });
    for (const [i, { seen, out, close, buried, near, hop }] of cams.entries()) {
      expect(seen).toBeGreaterThan(60);
      expect({ out, close, buried }, i ? 'close' : 'classic').toEqual({ out: 0, close: 0, buried: 0 });
      expect(near).toBeGreaterThan(i ? 2.3 : 3);
      // (it was up to 13 m in one frame)
      expect(hop).toBeLessThan(0.9);
    }
  }, 60_000);
});
