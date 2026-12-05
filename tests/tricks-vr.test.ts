import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { AutoPop } from '../src/input/AutoPop';
import { createInput } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { BodyInput } from '../src/vr/BodyInput';
import { Comfort } from '../src/vr/Comfort';
import { defaultStance, wrapAngle, yawOf } from '../src/vr/Stance';
import { ProfileGround } from './helpers';

const DEG = Math.PI / 180;
const toe = new Vector3();
const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** A kicker with its lip at 40 m and a drop behind it: `rise` m of ramp, landing `drop` m lower. */
const booter = (rise: number, drop: number) => (d: number): number =>
  d < 32 ? 0 : d <= 40 ? rise * smooth((d - 32) / 8) : rise - (rise + drop) * smooth((d - 40) / 0.3);

/** What the rider's body does, by moment: d = metres down the hill, air = seconds since take-off (0 on the snow). */
interface Now { d: number; air: number; t: number }
interface Moves {
  /** Shoulder line (hands), rad from the nose, + = twisted left. Undefined = hands not tracked. */
  twist?: (n: Now) => number | undefined;
  /** Head turned away from "down the line", rad, + = left. */
  head?: (n: Now) => number;
  /** Head pitch, rad, + = looking up. */
  pitch?: (n: Now) => number;
  /** Lean along the board, metres toward the nose. */
  nose?: (n: Now) => number;
  /** Height of the lead hand above the floor, metres (default 0.9, in front of the chest). */
  reach?: (n: Now) => number;
  /** Duck of the head, metres. */
  duck?: (n: Now) => number;
}

/** A seated rider in the headset rides a jump: regular, calibrated, room following the line. */
function jump(o: { rise?: number; drop?: number; speed?: number; auto?: boolean; goofy?: boolean; tune?: Record<string, number> } & Moves) {
  const ground = new ProfileGround(14, booter(o.rise ?? 1.2, o.drop ?? 2));
  const physics = new SnowboardPhysics(ground);
  const speed = o.speed ?? 13;
  physics.reset(0, 0, 0, -1, speed);
  physics.state.velocity.set(0, -speed * Math.sin(14 * DEG), -speed * Math.cos(14 * DEG));
  const body = new BodyInput();
  body.tune.reset();
  for (const [k, v] of Object.entries(o.tune ?? {})) body.tune.set(k as never, v);
  const g = o.goofy ? -1 : 1; // goofy: the mirror image, toes -X, looking over the right shoulder
  body.stance = { ...defaultStance(), side: o.goofy ? 'goofy' : 'regular', toeYaw: -g * Math.PI / 2, headHeight: 1.2, hipHeight: 1.2 * 0.53 };
  body.seated = true;
  body.body.head.y = 1.2;
  body.body.head.fx = -Math.sin(-35 * DEG * g);
  body.body.head.fz = -Math.cos(-35 * DEG * g);
  body.calibrateSteering(0);
  const comfort = new Comfort();
  comfort.reset(0);
  const pop = new AutoPop();
  pop.enabled = o.auto ?? true;
  const input = createInput();
  const dt = 1 / 120;
  let air = 0, spin = 0, flip = 0, grab = 0, maxSpot = 0, landYaw = NaN, landed = false, took = false, offLine = 0, kind = '';
  for (let i = 0; i < 120 * 9 && !physics.state.crashed; i++) {
    const s = physics.state;
    const now: Now = { d: -s.position.z, air: s.grounded ? 0 : s.airTime, t: i * dt };
    const fs = s.velocity.dot(s.forward) < 0 ? -1 : 1;
    const dir = physics.speed > 0.5 ? s.velocity : s.forward;
    const travel = yawOf(dir.x, dir.z);
    comfort.update(dt, travel, physics.speed);
    const room = comfort.yaw;
    physics.toeDirection(toe);
    if (i % 4 !== 3) {
      const h = body.body.head;
      const yaw = -35 * DEG * g + (o.head?.(now) ?? 0);
      const p = o.pitch?.(now) ?? 0;
      h.fx = -Math.sin(yaw); h.fz = -Math.cos(yaw); h.fy = Math.sin(p);
      h.x = 0.09 * (h.fx - g);
      h.z = 0.09 * h.fz - (o.nose?.(now) ?? 0);
      h.y = 1.2 - (o.duck?.(now) ?? 0);
      const tw = o.twist?.(now);
      if (tw === undefined && !o.reach) body.body.left = body.body.right = null;
      else {
        const a = tw ?? 0;
        const dx = -Math.sin(a) * 0.3, dz = -Math.cos(a) * 0.3;
        const lead = { x: dx, y: o.reach?.(now) ?? 0.9, z: dz }, rear = { x: -dx, y: 0.9, z: -dz };
        body.body.left = o.goofy ? rear : lead;
        body.body.right = o.goofy ? lead : rear;
      }
      body.onFrame(1 / 90, travel - room, fs, s.grounded ? physics.lastSlip : 0, s.velocity.dot(toe), yawOf(s.forward.x * fs, s.forward.z * fs) - room, physics.speed, room, s.grounded && !s.rail);
    }
    body.sample(dt, input);
    pop.apply(dt, s, ground, input);
    const wasAir = !s.grounded;
    physics.step(input, dt);
    const st = physics.state;
    if (!st.grounded) {
      took = true;
      air += dt;
      spin = st.spinAngle;
      flip = Math.max(flip, Math.abs(st.flipAngle));
      if (st.grabTime > grab) { grab = st.grabTime; kind = st.grabKind || kind; }
      maxSpot = Math.max(maxSpot, input.spot ?? 0);
    } else if (!took) {
      offLine = Math.max(offLine, Math.abs(st.position.x));
    } else if (wasAir && !landed) {
      landed = true;
      // How far the board points off its line of travel at touchdown (0 = clean, either end first).
      let a = Math.abs(wrapAngle(yawOf(st.forward.x, st.forward.z) - yawOf(st.velocity.x, st.velocity.z)));
      if (a > Math.PI / 2) a = Math.PI - a;
      landYaw = a / DEG;
    }
  }
  const s = physics.state;
  return { air, spin: spin / DEG, flip: flip / DEG, grab, kind, maxSpot, landYaw, offLine, switch: s.velocity.dot(s.forward) < 0, crashed: s.crashReason, pops: pop.count, body };
}

/** Shoulders wound `deg` round over the last metres before the lip, and held. */
const wind = (deg: number) => ({ d }: Now) => (d > 35 ? deg * DEG * Math.min(1, (d - 35) / 2) : 0);
const show = (name: string, r: ReturnType<typeof jump>) => console.info(`${name}: air ${r.air.toFixed(2)} s, spin ${r.spin.toFixed(0)}, flip ${r.flip.toFixed(0)}, grab ${r.grab.toFixed(2)} ${r.kind}, land ${r.landYaw.toFixed(1)} off, ${r.switch ? 'switch' : 'forward'}, ${r.crashed ?? 'ok'}`);

describe('tricks from the body (seated, headset and hands)', () => {
  it('no wind-up, no trick: straight airs stay straight, with or without hands, also when steering or braking with the shoulders', () => {
    for (const [name, moves] of [
      ['head only', {}],
      ['hands on the line', { twist: () => 0 }],
      ['steering 30 deg', { twist: wind(30) }],
      ['shoulders opened to brake, held', { twist: () => 60 * DEG }],
      ['looking around', { head: ({ air }: Now) => (air > 0 ? 35 * DEG : 0) }],
      ['looking down at the landing', { pitch: ({ air }: Now) => (air > 0 ? -45 * DEG : 0) }],
      ['a glance up', { pitch: ({ air }: Now) => (air > 0.3 && air < 0.45 ? 35 * DEG : 0) }],
    ] as const) {
      const r = jump(moves as Moves);
      show(name, r);
      expect(r.crashed, name).toBeNull();
      expect(r.pops, name).toBe(1); // the auto jump
      expect(Math.abs(r.spin), name).toBeLessThan(12);
      expect(r.flip, name).toBeLessThan(30);
      expect(r.landYaw, name).toBeLessThan(3);
      expect(r.switch, name).toBe(false);
    }
  });

  it('wind up and pop: the twist becomes the spin; eyes on the line make it a clean 180, landed switch', () => {
    for (const deg of [60, 80, -60, -80]) {
      const r = jump({ twist: wind(deg) });
      show(`wound ${deg}`, r);
      expect(r.crashed).toBeNull();
      expect(Math.sign(r.spin)).toBe(Math.sign(deg)); // twist left, spin left
      expect(Math.abs(r.spin)).toBeGreaterThan(160);
      expect(Math.abs(r.spin)).toBeLessThan(200);
      expect(r.landYaw).toBeLessThan(3);
      expect(r.switch).toBe(true);
    }
    // Goofy: the same, mirrored stance, same directions in the world.
    const goofy = jump({ twist: wind(80), goofy: true });
    expect(goofy.crashed).toBeNull();
    expect(goofy.spin).toBeGreaterThan(160);
    expect(goofy.switch).toBe(true);
  });

  it('the head leads the spin: looking into it keeps it turning, looking back for the landing stops it clean', () => {
    const lead = (hold: number, dir = 1) => jump({ twist: wind(80 * dir), head: ({ air }) => (air > 0 && air < hold ? 40 * DEG * dir : 0) });
    const three = lead(0.55), five = lead(0.9), right = lead(0.55, -1);
    show('360', three); show('540', five); show('360 right', right);
    for (const r of [three, five, right]) { expect(r.crashed).toBeNull(); expect(r.landYaw).toBeLessThan(3); }
    expect(three.spin).toBeGreaterThan(340);
    expect(three.spin).toBeLessThan(380);
    expect(three.switch).toBe(false);
    expect(five.spin).toBeGreaterThan(520);
    expect(five.spin).toBeLessThan(560);
    expect(five.switch).toBe(true);
    expect(right.spin).toBeCloseTo(-three.spin, 0);
    // A head that comes round a little late still catches the rotation.
    const late = jump({ twist: wind(80), head: ({ air }) => (air > 0.3 && air < 0.7 ? 40 * DEG : 0) });
    expect(late.crashed).toBeNull();
    expect(late.spin).toBeGreaterThan(340);
    // Looking the other way is not a lead.
    const away = jump({ twist: wind(80), head: ({ air }) => (air > 0 ? -40 * DEG : 0) });
    expect(away.crashed).toBeNull();
    expect(away.spin).toBeLessThan(200);
  });

  it('a wind-up is a move, not a posture: shoulders left open for seconds have unloaded', () => {
    const held = jump({ twist: ({ t }) => (t > 0.2 ? 70 * DEG : 0) }); // opened right after the start, 2.5 s before the lip
    expect(held.crashed).toBeNull();
    expect(Math.abs(held.spin)).toBeLessThan(12);
    // A half-hearted twist comes back to straight instead of landing sideways.
    for (const deg of [47, 49, 51, 53]) {
      const r = jump({ twist: wind(deg) });
      expect(r.crashed, `${deg}`).toBeNull();
      expect(r.landYaw, `${deg}`).toBeLessThan(3);
    }
  });

  it('head thrown back is a backflip, all the way round; a hard lean along the board flips too', () => {
    const back = jump({ pitch: ({ air }) => (air > 0.05 && air < 0.7 ? 40 * DEG : 0) });
    show('backflip', back);
    expect(back.crashed).toBeNull();
    expect(back.flip).toBeGreaterThan(330);
    expect(Math.abs(back.spin)).toBeLessThan(12);
    // Let go early: the board comes back down instead of going over.
    const bail = jump({ pitch: ({ air }) => (air > 0.05 && air < 0.35 ? 40 * DEG : 0) });
    expect(bail.crashed).toBeNull();
    expect(bail.flip).toBeLessThan(120);
    // Weight on the front foot into the lip is not a flip; throwing it there in the air is.
    const held = jump({ nose: () => 0.1 });
    expect(held.crashed).toBeNull();
    expect(held.flip).toBeLessThan(20);
    const thrown = jump({ nose: ({ air }) => (air > 0.12 && air < 0.62 ? 0.2 : 0) });
    show('front flip by lean', thrown);
    expect(thrown.crashed).toBeNull();
    expect(thrown.flip).toBeGreaterThan(330);
  });

  it('reaching a hand down to the board is a grab, in the air only, and it lets go before the snow', () => {
    const r = jump({ twist: () => 0, reach: ({ air }) => (air > 0.15 ? 0.3 : 0.9) }); // never let go
    show('grab', r);
    expect(r.crashed).toBeNull();
    expect(r.grab).toBeGreaterThan(0.5);
    expect(r.kind).not.toBe('');
    // A hand hanging low on the snow is nothing.
    const low = jump({ twist: () => 0, reach: () => 0.3 });
    expect(low.crashed).toBeNull();
    expect(low.body.trick.grab).toBe(0);
    // Spin and grab together.
    const both = jump({ twist: wind(80), reach: ({ air }) => (air > 0.2 && air < 0.6 ? 0.3 : 0.9), head: ({ air }) => (air > 0 && air < 0.55 ? 40 * DEG : 0) });
    show('360 grab', both);
    expect(both.crashed).toBeNull();
    expect(both.grab).toBeGreaterThan(0.3);
    expect(both.spin).toBeGreaterThan(340);
  });

  it('absorbing the landing: a duck at touchdown rides out a drop that slams a stiff rider, and coming back up is not an ollie', () => {
    const stiff = jump({ drop: 4 });
    const soft = jump({ drop: 4, duck: ({ air, t }) => (air > 0.6 ? 0.14 : t > 4.4 ? 0 : 0.14 * 0) });
    expect(stiff.crashed).toBe('impact');
    expect(soft.crashed).toBeNull();
    expect(soft.air).toBeLessThan(1.7); // one air: standing up again after the landing did not pop
  });
});
