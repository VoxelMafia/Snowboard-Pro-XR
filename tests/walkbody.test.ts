import { describe, expect, it } from 'vitest';
import { Line3, Quaternion, Vector3 } from 'three';
import { FootMotion } from '../src/foot/FootMotion';
import { Walker, type WalkWorld } from '../src/foot/Walker';
import { BODY } from '../src/render/RiderModel';
import { RELEASE, releaseSide, WalkBody } from '../src/render/WalkBody';
import type { GroundSample } from '../src/terrain/Ground';

interface Input { fwd?: number; side?: number; run?: boolean; turn?: number; hold?: boolean; hit?: boolean }
interface Rig { w: Walker; m: FootMotion; b: WalkBody; launched: boolean }

/** Plays the sticks and the button at 60 frames a second, as OnFoot does, and shows every frame to `each`. */
function play(seconds: number, input: (t: number) => Input, each: (r: Rig, t: number, dt: number) => void, slope = 0, dt = 1 / 60): Rig {
  const world: WalkWorld = { ground: { sample: (_x: number, z: number, out: GroundSample) => { out.height = -z * slope; out.normal ??= new Vector3(0, 1, 0); return out; } }, obstacleAt: () => null };
  const n = Math.hypot(1, slope), snow = { sample: (_x: number, z: number) => ({ height: -z * slope, nx: 0, ny: 1 / n, nz: slope / n, sink: 0 }) };
  const r: Rig = { w: new Walker(), m: new FootMotion(), b: new WalkBody(BODY), launched: false };
  let yaw = 0.3, charge = -1, fuse = -1;
  r.w.begin(5, -3, yaw, world);
  r.m.place(r.w);
  for (let t = 0; t < seconds; t += dt) {
    const i = input(t);
    yaw += (i.turn ?? 0) * dt;
    r.w.step(dt, i.fwd ?? 0, i.side ?? 0, yaw, world, i.run);
    if (i.hold) charge = charge < 0 ? 0 : Math.min(1, charge + dt / 0.7);
    else if (charge >= 0) { fuse = r.m.launchIn; r.m.release(charge); charge = -1; }
    r.launched = false;
    if (fuse >= 0 && (fuse -= dt) <= 0) { fuse = -1; r.launched = true; }
    if (i.hit) r.m.struck(3, 8, r.w);
    r.m.update(dt, r.w, charge, 0, snow);
    r.b.update(dt, r.m.pose);
    each(r, t, dt);
  }
  return r;
}
const thrown = (more: Input) => (t: number): Input => ({ ...more, hold: t > 2 && t < 2.8 });
const MOVES: Record<string, (t: number) => Input> = {
  standing: () => ({}), walking: () => ({ fwd: 1 }), slowly: () => ({ fwd: 0.35 }), running: () => ({ fwd: 1, run: true }), back: () => ({ fwd: -1 }),
  sideways: () => ({ side: 1 }), turning: () => ({ turn: 2.4 }), 'round a bend': () => ({ fwd: 1, turn: 1.2 }), 'off and on': (t) => ({ fwd: t % 1.4 < 0.7 ? 1 : 0 }),
  'throwing standing': thrown({}), 'throwing walking': thrown({ fwd: 1 }), 'throwing running': thrown({ fwd: 1, run: true }), 'one after another': (t) => ({ hold: t % 0.6 < 0.12 }),
  'hit while standing': (t) => ({ hit: Math.abs(t - 2) < 0.009 }),
};

describe('the body on foot', () => {
  it('a foot on the snow stays where it is', () => {
    for (const [name, input] of Object.entries(MOVES)) for (const slope of [0, 0.4]) {
      const was = [new Vector3(), new Vector3()], down = [false, false];
      let worst = 0;
      play(4, input, (r, t) => {
        r.m.pose.feet.forEach((f, i) => {
          const x = r.w.x + r.w.fx * f.x - r.w.fz * f.z, z = r.w.z + r.w.fz * f.x + r.w.fx * f.z;
          if (t > 0.5 && f.down === 1 && down[i]) worst = Math.max(worst, Math.hypot(x - was[i]!.x, z - was[i]!.z));
          was[i]!.set(x, 0, z); down[i] = f.down === 1;
        });
      }, slope);
      expect(worst, name).toBeLessThan(0.004); // (metres a frame; the body does up to 0.1)
    }
  });

  it('no leg folds up under a throw on a steep slope', () => {
    for (const slope of [-1, -0.7, 0, 0.7, 1]) {
      let least = 9;
      play(3.4, thrown({}), (r, t) => { if (t > 2 && t < 3.1) for (const a of r.b.ankles) least = Math.min(least, a.distanceTo(r.b.hip) / (BODY.thigh + BODY.shin)); }, slope);
      expect(least, `slope ${slope}`).toBeGreaterThan(0.62);
    }
  });

  it('the ball leaves from where the hand is', () => {
    for (const input of [thrown({}), thrown({ fwd: 1 }), thrown({ fwd: 1, run: true }), (t: number) => ({ hold: t > 2 && t < 2.05 })]) {
      const was = new Vector3(), aim = new Vector3(...RELEASE).setZ(releaseSide(input(2.1).hold ? 1 : 0)), at = new Vector3();
      let off = 9;
      play(4, input, (r) => {
        if (r.launched) { new Line3(was, r.b.ball).closestPointToPoint(aim, true, at); off = at.distanceTo(aim); }
        was.copy(r.b.ball);
      }, 0, 1 / 120);
      expect(off).toBeLessThan(0.16);
    }
  });

  it('the right hand throws, coming from behind the head', () => {
    let back = 0, side = 0, fast = 0; const was = new Vector3();
    play(4, thrown({}), (r, _t, dt) => {
      const h = r.b.hands[1]!;
      if (h.y > 1.4) { back = Math.min(back, h.x); side = Math.max(side, h.z); }
      fast = Math.max(fast, h.distanceTo(was) / dt);
      was.copy(h);
    });
    expect(back).toBeLessThan(-0.3);
    expect(side).toBeGreaterThan(0.1);
    expect(fast).toBeGreaterThan(9);
  });

  it('no joint goes further than a real one, no limb stretches, no arm goes through the body', () => {
    const q = new Quaternion(), v = new Vector3(), s = new Vector3(), a = new Vector3(), knee = new Vector3();
    for (const [name, input] of Object.entries(MOVES)) for (const slope of [0, 0.5, -0.5]) {
      play(4, input, (r, t) => {
        const b = r.b, tag = `${name} ${slope} ${t.toFixed(2)}`;
        for (let i = 0; i < 2; i++) {
          const side = i === 0 ? -1 : 1;
          s.set(0, BODY.shoulderY, side * BODY.shoulderZ).applyQuaternion(b.chestQ).add(b.hip);
          expect(Math.abs(s.distanceTo(b.elbows[i]!) - BODY.upper), tag).toBeLessThan(0.002);
          expect(Math.abs(b.elbows[i]!.distanceTo(b.hands[i]!) - BODY.fore), tag).toBeLessThan(0.002);
          knee.set(0, 0, side * 0.1).applyQuaternion(b.pelvisQ).add(b.hip);
          expect(knee.distanceTo(b.ankles[i]!), tag).toBeLessThan(BODY.thigh + BODY.shin + 0.03);
          // The hand against the trunk, seen from the chest: outside its ellipse at any height it has.
          for (const p of [b.hands[i]!, a.copy(b.elbows[i]!)]) {
            v.copy(p).sub(b.hip).applyQuaternion(q.copy(b.chestQ).invert());
            if (v.y > -0.05 && v.y < 0.5) expect(Math.hypot(v.x / 0.14, v.z / 0.2), `${tag} hand ${i} ${v.toArray().map((n) => n.toFixed(2))}`).toBeGreaterThan(1);
          }
        }
        // Shoulders against hips.
        const f = v.set(1, 0, 0).applyQuaternion(b.chestQ), g = a.set(1, 0, 0).applyQuaternion(b.pelvisQ);
        let twist = Math.atan2(-f.z, f.x) - Math.atan2(-g.z, g.x);
        twist -= Math.round(twist / (2 * Math.PI)) * 2 * Math.PI;
        expect(Math.abs(twist), tag).toBeLessThan(1.1);
      }, slope);
    }
  });

  // A change of speed of 5 m/s within one frame is 8 cm out of its way: about where the eye starts to see a jump.
  it('nothing snaps from one frame to the next', () => {
    
    for (const [name, input] of Object.entries(MOVES)) {
      const was = new Map<string, Vector3>(), vel = new Map<string, Vector3>(), worst = new Map<string, number>(), when = new Map<string, number>();
      play(4, input, (r, t, dt) => {
        const b = r.b;
        for (const [k, p] of [['hip', b.hip], ['hand0', b.hands[0]!], ['hand1', b.hands[1]!], ['ankle0', b.ankles[0]!], ['ankle1', b.ankles[1]!], ['look', b.look]] as const) {
          const w = was.get(k), v = w ? p.clone().sub(w).divideScalar(dt) : null, o = vel.get(k);
          if (v && o && t > 0.3) { const d = v.distanceTo(o); if (d > (worst.get(k) ?? 0)) { worst.set(k, d); when.set(k, t); } }
          if (v) vel.set(k, v);
          was.set(k, p.clone());
        }
      });
      const throws = /throw|another/.test(name);
      expect(worst.get('hip')!, `${name} hip`).toBeLessThan(5);
      expect(worst.get('look')!, `${name} look`).toBeLessThan(5);
      for (const k of ['ankle0', 'ankle1']) expect(worst.get(k)!, `${name} ${k}`).toBeLessThan(6);
      for (const k of ['hand0', 'hand1']) expect(worst.get(k)!, `${name} ${k}`).toBeLessThan(throws ? 18 : 6); // (a throwing hand is meant to be quick)
    }
  });
});
