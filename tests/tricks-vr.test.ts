import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { AutoPop } from '../src/input/AutoPop';
import { createInput } from '../src/physics/Biomechanics';
import { EventBus } from '../src/core/EventBus';
import { makeRail, StaticRails } from '../src/physics/Rails';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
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
interface Now { /** Seconds on a log (0 off it). */ log: number; d: number; air: number; t: number; /** Seconds since the first take-off (0 before it). */ since: number }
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
  /** The rear hand's (the same default). */
  rear?: (n: Now) => number;
  /** Duck of the head, metres. */
  duck?: (n: Now) => number;
  /**
   * The rider turns round for real (standing in the room), rad, + = left: shoulders, arms and
   * head go with it. `headTurn`, when given, is what the head does instead (it leads, or stops
   * early to spot the landing); back on the snow the rider looks down the line again.
   */
  turn?: (n: Now) => number;
  headTurn?: (n: Now) => number;
}

/** A seated rider in the headset rides a jump: regular, calibrated, room following the line. */
function jump(o: { rise?: number; drop?: number; speed?: number; auto?: boolean; goofy?: boolean; standing?: boolean; /** Thrown rotation. */ throws?: boolean; tune?: Record<string, number>; /** A fallen tree instead of the kicker. */ log?: boolean; /** Its length, m. */ long?: number } & Moves) {
  const ground = new ProfileGround(14, o.log ? () => 0 : booter(o.rise ?? 1.2, o.drop ?? 2));
  const bus = new EventBus(), slides: string[] = [];
  bus.on('railLock', (e) => slides.push(e.trick ?? e.style));
  bus.on('railTrick', (e) => slides.push(e.trick));
  let superKind = '', grade = '';
  bus.on('land', (e) => { if (!superKind) { superKind = e.superKind ?? ''; grade = e.grade; } });
  const trunk = (d: number, up: number) => new Vector3(0, ground.height(d) + up, -d);
  const physics = o.log ? new SnowboardPhysics(ground, ARCADE_PHYSICS, bus, new StaticRails([makeRail(1, 'rail', trunk(30, 0.1), trunk(30 + (o.long ?? 12), 0.6))])) : new SnowboardPhysics(ground, undefined, bus);
  const speed = o.speed ?? 13;
  physics.reset(0, 0, 0, -1, speed);
  physics.state.velocity.set(0, -speed * Math.sin(14 * DEG), -speed * Math.cos(14 * DEG));
  const body = new BodyInput();
  body.tune.reset();
  for (const [k, v] of Object.entries(o.tune ?? {})) body.tune.set(k as never, v);
  const g = o.goofy ? -1 : 1; // goofy: the mirror image, toes -X, looking over the right shoulder
  body.stance = { ...defaultStance(), side: o.goofy ? 'goofy' : 'regular', toeYaw: -g * Math.PI / 2, headHeight: 1.2, hipHeight: 1.2 * 0.53 };
  body.seated = !o.standing;
  body.throws = o.throws ?? false;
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
  let tookAt = NaN, landAt = NaN, landTravel = 0, drift = 0;
  let maxAirEdge = 0, landedSwitch = false, logTime = 0;
  let air = 0, spin = 0, flip = 0, grab = 0, maxSpot = 0, landYaw = NaN, landed = false, took = false, offLine = 0, kind = '';
  for (let i = 0; i < 120 * 9 && !physics.state.crashed; i++) {
    const s = physics.state;
    if (!s.grounded && Number.isNaN(tookAt)) tookAt = i * dt;
    if (s.rail) logTime += dt;
    const now: Now = { log: s.rail ? logTime : 0, d: -s.position.z, air: s.grounded ? 0 : s.airTime, t: i * dt, since: Number.isNaN(tookAt) ? 0 : i * dt - tookAt };
    const fs = s.velocity.dot(s.forward) < 0 ? -1 : 1;
    const dir = physics.speed > 0.5 ? s.velocity : s.forward;
    const travel = yawOf(dir.x, dir.z);
    comfort.update(dt, travel, physics.speed);
    const room = comfort.yaw - body.viewYaw; // the line of travel is drawn where the rider looks when riding straight
    physics.toeDirection(toe);
    if (i % 4 !== 3) {
      const h = body.body.head;
      const turn = o.turn?.(now) ?? 0;
      // In the air the head goes round with the body (or as headTurn says); on the snow the
      // rider looks down the line, wherever that now lies for them.
      const yaw = (s.grounded ? body.lineYaw : -35 * DEG * g + (o.headTurn?.(now) ?? turn)) + (o.head?.(now) ?? 0);
      const p = o.pitch?.(now) ?? 0;
      h.fx = -Math.sin(yaw); h.fz = -Math.cos(yaw); h.fy = Math.sin(p);
      // The chest faces the toe side, or the other way once the rider has turned round.
      h.x = 0.09 * (h.fx - g * Math.cos(turn));
      h.z = 0.09 * (h.fz + g * Math.sin(turn)) - (o.nose?.(now) ?? 0);
      h.y = 1.2 - (o.duck?.(now) ?? 0);
      const tw = o.twist?.(now);
      if (tw === undefined && !o.reach) body.body.left = body.body.right = null;
      else {
        const a = (tw ?? 0) + turn;
        const dx = -Math.sin(a) * 0.3, dz = -Math.cos(a) * 0.3;
        const lead = { x: dx, y: o.reach?.(now) ?? 0.9, z: dz }, rear = { x: -dx, y: o.rear?.(now) ?? 0.9, z: -dz };
        body.body.left = o.goofy ? rear : lead;
        body.body.right = o.goofy ? lead : rear;
      }
      body.onFrame(1 / 90, travel - room, fs, s.grounded ? physics.lastSlip : 0, s.velocity.dot(toe), yawOf(s.forward.x * fs, s.forward.z * fs) - room, physics.speed, room, s.grounded && !s.rail);
    }
    body.onRail = !!s.rail;
    body.sample(dt, input);
    pop.apply(dt, s, ground, input);
    const wasAir = !s.grounded;
    physics.step(input, dt);
    const st = physics.state;
    if (!st.grounded) {
      took = true;
      air += dt;
      if (!landed) spin = st.spinAngle;
      flip = Math.max(flip, Math.abs(st.flipAngle));
      if (st.grabTime > grab) { grab = st.grabTime; kind = st.grabKind || kind; }
      maxSpot = Math.max(maxSpot, input.spot ?? 0);
      if (st.airTime > 0.3) maxAirEdge = Math.max(maxAirEdge, Math.abs(input.edge));
    } else if (!took) {
      offLine = Math.max(offLine, Math.abs(st.position.x));
    } else if (wasAir && !landed) {
      landed = true;
      // How far the board points off its line of travel at touchdown (0 = clean, either end first).
      let a = Math.abs(wrapAngle(yawOf(st.forward.x, st.forward.z) - yawOf(st.velocity.x, st.velocity.z)));
      if (a > Math.PI / 2) a = Math.PI - a;
      landYaw = a / DEG;
      landAt = i * dt;
      landTravel = yawOf(st.velocity.x, st.velocity.z);
      landedSwitch = st.velocity.dot(st.forward) < 0;
    }
    // How far the line wanders in the two seconds after the landing.
    if (landed && i * dt - landAt > 0.3 && i * dt - landAt < 2.3) drift = Math.max(drift, Math.abs(wrapAngle(yawOf(st.velocity.x, st.velocity.z) - landTravel)) / DEG);
  }
  const s = physics.state;
  return { superKind, grade, slides, logTime, drift, maxAirEdge, air, spin: spin / DEG, flip: flip / DEG, grab, kind, maxSpot, landYaw, offLine, landedSwitch, switch: s.velocity.dot(s.forward) < 0, crashed: s.crashReason, pops: pop.count, body };
}

/** Shoulders wound `deg` round over the last metres before the lip, and held. */
const wind = (deg: number) => ({ d }: Now) => (d > 35 ? deg * DEG * Math.min(1, (d - 35) / 2) : 0);
const show = (name: string, r: ReturnType<typeof jump>) => console.info(`${name}: air ${r.air.toFixed(2)} s, spin ${r.spin.toFixed(0)}, flip ${r.flip.toFixed(0)}, grab ${r.grab.toFixed(2)} ${r.kind}, land ${r.landYaw.toFixed(1)} off, ${r.switch ? 'switch' : 'forward'}, ${r.crashed ?? 'ok'}`);

describe('tricks from the body (seated, headset and hands)', () => {
  // A pro's throw: down into the crouch with the shoulders coiled against the spin, then up and swinging through at the lip.
  const crouched = ({ d }: Now) => (d > 30 && d < 39.2 ? 0.28 * Math.min(1, (d - 30) / 2) : 0);
  const swing = (coil: number, through: number) => ({ d, since }: Now) => (since > 0 ? through * DEG : d < 31 ? 0 : d < 38 ? -coil * DEG * Math.min(1, (d - 31) / 3) : (-coil + (coil + through) * Math.min(1, (d - 38) / 2)) * DEG);

  it('thrown, standing: shoulders coiled in the crouch and swung through at the lip are the whole spin, whatever they do in the air', () => {
    for (const goofy of [false, true]) for (const dir of [1, -1]) {
      const r = jump({ standing: true, throws: true, goofy, duck: crouched, twist: swing(45 * dir, 35 * dir) });
      const back = jump({ standing: true, throws: true, goofy, duck: crouched, twist: (n) => (n.air > 0.4 ? -60 * dir * DEG : swing(45 * dir, 35 * dir)(n)) });
      show(`thrown ${goofy ? 'goofy ' : ''}${dir}`, r);
      expect(r.crashed).toBeNull();
      expect(back.crashed).toBeNull();
      expect(r.spin * dir).toBeGreaterThan(300);
      expect(back.spin).toBeCloseTo(r.spin, -1);
    }
    const small = jump({ standing: true, throws: true, duck: crouched, twist: swing(15, 20) });
    show('thrown small', small);
    expect(small.spin).toBeGreaterThan(150);
    expect(small.spin).toBeLessThan(400);
  });

  it('thrown: looking about, steering and straight airs throw nothing; the head back at the lip is one whole backflip', () => {
    for (const o of [{}, { duck: crouched }, { duck: crouched, twist: () => 0, head: ({ air }: Now) => (air > 0.4 ? 60 * DEG : 0) }, { twist: () => 0, head: ({ d }: Now) => (d > 33 && d < 40 ? 25 * DEG : 0) }]) {
      const r = jump({ standing: true, throws: true, ...o });
      show('thrown nothing', r);
      expect(r.crashed).toBeNull();
      expect(Math.abs(r.spin)).toBeLessThan(20);
      expect(r.flip).toBeLessThan(5);
    }
    const flip = jump({ standing: true, throws: true, duck: crouched, twist: () => 0, pitch: ({ since }) => (since > 0 && since < 0.5 ? 40 * DEG : 0) });
    show('thrown flip', flip);
    expect(flip.crashed).toBeNull();
    expect(flip.flip).toBeGreaterThan(330);
    const late = jump({ standing: true, throws: true, duck: crouched, twist: () => 0, pitch: ({ since }) => (since > 0.25 && since < 0.7 ? 40 * DEG : 0) });
    show('thrown flip, late', late);
    expect(late.crashed).toBeNull();
    expect(late.flip).toBeGreaterThan(330);
  });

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
    expect(Math.abs(held.spin)).toBeLessThan(13);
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

  it('super moves by hand: grab the board, pull that hand back up and the foot comes out; lands strapped in', () => {
    // The lead hand grabs, then comes up to the chest and stays there: the feet strap in by themselves for the snow.
    const one = jump({ twist: () => 0, reach: ({ air }) => (air > 0.15 && air < 0.4 ? 0.3 : air >= 0.4 ? 1.05 : 0.9) });
    expect(one.crashed).toBeNull();
    expect(one.superKind).toBe('One-foot');
    expect(one.grade).not.toBe('bail');
    // A hand that never had the board, up at the chest, is nothing.
    const none = jump({ twist: () => 0, reach: () => 1.05 });
    expect(none.superKind).toBe('');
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

/** A turn of `deg` made in `secs`, begun `early` s before... at take-off (since = 0). */
const spinning = (deg: number, secs = 0.6, from = 0) => ({ since }: Now) => deg * DEG * smooth((since - from) / secs);

describe('tricks from the body (standing in the room): the air spin is the rider\'s own turn', () => {
  it('turn 180 in the air and the board turns 180: landed switch, clean, and it rides on straight', () => {
    for (const deg of [180, -180]) for (const goofy of [false, true]) {
      const r = jump({ standing: true, goofy, twist: () => 0, turn: spinning(deg) });
      show(`own ${deg}${goofy ? ' goofy' : ''}`, r);
      expect(r.crashed).toBeNull();
      expect(Math.sign(r.spin)).toBe(Math.sign(deg)); // turn left, the board turns left
      expect(Math.abs(Math.abs(r.spin) - 180)).toBeLessThan(8);
      expect(r.landYaw).toBeLessThan(3);
      expect(r.switch).toBe(true);
      expect(r.body.reversed).toBe(true); // the rider now stands the other way round in the room
      expect(r.drift).toBeLessThan(12); // looking down the line over the other shoulder: straight on
    }
  });

  it('a jump turn that comes up short, the way a real one does, is still a 180', () => {
    // As recorded on a real ride: the head got to 140 degrees, the hands to 95.
    const r = jump({ standing: true, twist: () => 0, turn: spinning(-95, 0.9), headTurn: spinning(-140, 0.8) });
    show('short 180', r);
    expect(r.crashed).toBeNull();
    expect(Math.abs(r.spin + 180)).toBeLessThan(10);
    expect(r.landYaw).toBeLessThan(3);
    // The head stops early to spot the landing while the body goes all the way round.
    const spotted = jump({ standing: true, twist: () => 0, turn: spinning(180, 0.7), headTurn: spinning(70, 0.3) });
    show('spotted 180', spotted);
    expect(spotted.crashed).toBeNull();
    expect(Math.abs(spotted.spin - 180)).toBeLessThan(10);
  });

  it('on a log: ride straight at it and slide it, lean to press an end, twist or turn to lie across it', () => {
    const ease = (t: number) => smooth((t - 0.1) / 0.25);
    const straight = jump({ log: true, twist: () => 0 });
    expect(straight.crashed).toBeNull();
    expect(straight.logTime).toBeGreaterThan(0.6);
    expect(straight.slides).toEqual(['50-50']);
    const press = jump({ log: true, twist: () => 0, nose: ({ log }) => 0.25 * ease(log) });
    expect(press.crashed).toBeNull();
    expect(press.slides).toEqual(['50-50', 'Nosepress']);
    const twisted = jump({ log: true, twist: ({ log }) => 75 * DEG * ease(log) });
    expect(twisted.crashed).toBeNull();
    expect(twisted.slides).toEqual(['50-50', 'Boardslide']);
    const turned = jump({ log: true, standing: true, twist: () => 0, turn: ({ log }) => 90 * DEG * ease(log) });
    expect(turned.crashed).toBeNull();
    expect(turned.slides).toEqual(['50-50', 'Boardslide']);
    // Still standing across at the end: the board comes round to ride away straight.
    const late = jump({ log: true, standing: true, twist: () => 0, turn: ({ log, since }) => 90 * DEG * (log > 0 ? ease(log) : since > 0 ? 1 - smooth((since - 1.6) / 0.5) : 0) });
    expect(late.crashed).toBeNull();
    expect(late.slides).toEqual(['50-50', 'Boardslide']);
  });

  it('on a log both hands down at the board is a handstand; one pulled up, both up, and slammed down: the others and back on', () => {
    // (seconds on the log: down, the lead hand up, the rear one too, then hard down to the board and back to riding)
    const at = (t: number, ...keys: [number, number][]) => { let y = 0.9; for (const [from, to] of keys) if (t >= from) y = to; return y; };
    const r = jump({ log: true, long: 110, twist: () => 0, reach: ({ log }) => at(log, [0.2, 0.3], [1.5, 1.1], [4.2, 0.3], [4.5, 0.9]), rear: ({ log }) => at(log, [0.2, 0.3], [2.9, 1.0], [4.2, 0.3], [4.5, 0.9]) });
    expect(r.crashed).toBeNull();
    expect(r.slides).toEqual(['50-50', 'Skyscraper', 'Lighthouse', 'Headliner']);
    const plain = jump({ log: true, long: 110, twist: () => 0, reach: () => 1.05, rear: () => 1.1 }); // arms up for balance
    expect(plain.slides).toEqual(['50-50']);
  });

  it('in the air the board pulled up with both hands is held overhead, and played when one hand hangs lower', () => {
    const up = (lead: number, rear: number) => jump({ drop: 3.2, twist: () => 0, reach: ({ air }) => (air > 0.08 && air < 0.22 ? 0.3 : air >= 0.22 ? lead : 0.9), rear: ({ air }) => (air > 0.08 && air < 0.22 ? 0.3 : air >= 0.22 ? rear : 0.9) });
    const level = up(1.05, 1.05), slanted = up(1.3, 0.95);
    expect([level.superKind, slanted.superKind]).toEqual(['Board-off', 'Headliner']);
    for (const r of [level, slanted]) expect(r.crashed).not.toBe('boardOff'); // (this air ends hard with any trick)
  });

  it('turn all the way round and it is a 360, landed forward; no hands seen, the head alone turns the board', () => {
    const full = jump({ standing: true, twist: () => 0, turn: spinning(360, 0.9) });
    show('own 360', full);
    expect(full.crashed).toBeNull();
    expect(Math.abs(full.spin - 360)).toBeLessThan(10);
    expect(full.switch).toBe(false);
    expect(full.body.reversed).toBe(false);
    // Pulled up small, the same turn spins the board faster: whole turns more, landed the way the rider stands.
    const tucked = jump({ standing: true, twist: () => 0, turn: spinning(360, 0.9), duck: ({ since }) => (since > 0.1 && since < 0.75 ? 0.45 : 0) });
    show('360 tucked', tucked);
    expect(tucked.crashed).toBeNull();
    expect(Math.round(tucked.spin / 360)).toBeGreaterThanOrEqual(2);
    expect(Math.abs(tucked.spin - Math.round(tucked.spin / 360) * 360)).toBeLessThan(30);
    const head = jump({ standing: true, turn: spinning(180) });
    show('own 180, head only', head);
    expect(head.crashed).toBeNull();
    expect(Math.abs(head.spin - 180)).toBeLessThan(10);
    expect(head.switch).toBe(true);
    expect(head.body.reversed).toBe(true);
    expect(head.drift).toBeLessThan(15); // the calmer look steering (2026-12-06) lets the line settle a touch later
  });

  it('no turn, no spin: arms and head moving about in the air leave the board flat and straight', () => {
    for (const [name, moves] of [
      ['still', { twist: () => 0 }],
      ['arms swinging 25 deg', { twist: ({ t }: Now) => 25 * DEG * Math.sin(t * 9) }],
      ['looking around 30 deg', { twist: () => 0, head: ({ air }: Now) => (air > 0 ? 30 * DEG * Math.sin(air * 6) : 0) }],
      ['shoulders wound up 70 deg into the lip and held', { twist: wind(70) }],
      ['weight thrown about along the board', { twist: () => 0, nose: ({ air }: Now) => (air > 0 ? 0.08 * Math.sin(air * 8) : 0) }],
    ] as const) {
      const r = jump({ standing: true, ...(moves as Moves) });
      show(name, r);
      expect(r.crashed, name).toBeNull();
      expect(Math.abs(r.spin), name).toBeLessThan(8);
      expect(r.flip, name).toBeLessThan(12);
      expect(r.landYaw, name).toBeLessThan(3);
      expect(r.maxAirEdge, name).toBeLessThan(0.05); // the board lies flat in the air
      expect(r.switch, name).toBe(false);
    }
  });

  it('degree for degree when asked for (spinSnap 0): a quarter turn held to the landing is a board landed sideways', () => {
    const r = jump({ standing: true, twist: () => 0, turn: spinning(90, 0.5), tune: { spinSnap: 0 } });
    show('own 90, 1:1', r);
    expect(Math.abs(r.spin)).toBeGreaterThan(75);
    expect(Math.abs(r.spin)).toBeLessThan(105);
    // A shifty: a quarter turn out and back again lands as it took off.
    const shifty = jump({ standing: true, twist: () => 0, turn: ({ since }) => 60 * DEG * Math.sin(Math.PI * Math.min(1, since / 0.8)) });
    show('shifty', shifty);
    expect(shifty.crashed).toBeNull();
    expect(Math.abs(shifty.spin)).toBeLessThan(8);
    expect(shifty.landedSwitch).toBe(false);
  });
});

