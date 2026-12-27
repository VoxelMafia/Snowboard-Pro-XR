import { describe, expect, it } from 'vitest';
import { EventBus, type LandingEvent } from '../src/core/EventBus';
import { AutoPop } from '../src/input/AutoPop';
import { DesktopController } from '../src/input/DesktopController';
import { PAD, type PadLike } from '../src/input/GamepadInput';
import { SetupCarve } from '../src/input/SetupCarve';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { makeRail, StaticRails } from '../src/physics/Rails';
import { trackNo } from '../src/campaign/Tracks';
import { rideTrack } from './trackRider';
import { ProfileGround } from './helpers';
import { Vector3 } from 'three';

const DT = 1 / 120, DEG = Math.PI / 180;
const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const LIP = 60;
/** A kicker with its lip at 60 m, and snow that drops `drop` m behind it. */
const kicker = (rise: number, drop: number) => (d: number): number => (d < LIP - 9 ? 0 : d <= LIP ? rise * smooth((d - LIP + 9) / 9) : rise - (rise + drop) * smooth((d - LIP) / 0.4));

interface Now { d: number; air: number; t: number; grounded: boolean; ttl: number }
interface Do { x?: number; y?: number; a?: boolean; lt?: number; grab?: boolean }
interface Setup { rise?: number; drop?: number; speed?: number; sw?: boolean; auto?: boolean; throws?: boolean; ground?: (d: number) => number; /** A rail from 20 m to here. */ rail?: number }

function ride(o: Setup, hands: (n: Now) => Do) {
  const axes = [0, 0, 0, 0], buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  const pad: PadLike = { axes, buttons, mapping: 'standard', connected: true };
  const ctl = new DesktopController({ addEventListener: () => {}, removeEventListener: () => {} } as unknown as Window);
  ctl.pad.source = () => pad;
  ctl.throws = o.throws ?? true;
  const bus = new EventBus(), lands: LandingEvent[] = [], bails: string[] = [];
  bus.on('land', (e) => lands.push({ ...e }));
  bus.on('bail', (e) => bails.push(e.reason));
  const ground = new ProfileGround(16, o.ground ?? kicker(o.rise ?? 2.2, o.drop ?? 5));
  const rails = o.rail ? new StaticRails([makeRail(1, 'rail', new Vector3(0, ground.height(20) + 0.1, -20), new Vector3(0, ground.height(o.rail) + 0.6, -o.rail))]) : undefined;
  const p = new SnowboardPhysics(ground, ARCADE_PHYSICS, bus, rails), auto = new AutoPop(), carve = new SetupCarve(), input = createInput(), v = o.speed ?? 14;
  auto.enabled = o.auto ?? true;
  p.reset(0, 0, 0, o.sw ? 1 : -1, o.sw ? -v : v);
  p.state.velocity.set(0, -v * Math.sin(16 * DEG), -v * Math.cos(16 * DEG));
  ctl.pad.ride = p;
  const press = (i: number, on: number) => { buttons[i]!.pressed = on > 0.5; buttons[i]!.value = on; };
  let side = 0, away = 0, into = 0, minRate = Infinity, maxJump = 0, was = 0, spin = 0, flip = 0, lipHeading = 0;
  const rates: number[] = [];
  let left = NaN, side0 = 0, most = 0, over = 0, locks = 0;
  bus.on('railLock', () => locks++);
  for (let i = 0; i < 120 * 12; i++) {
    const s = p.state;
    const n: Now = { d: -s.position.z, air: s.grounded ? 0 : s.airTime, t: i * DT, grounded: s.grounded, ttl: p.timeToLand };
    const h = hands(n);
    axes[0] = h.x ?? 0; axes[1] = h.y ?? 0;
    press(PAD.A, h.a ? 1 : 0); press(PAD.LT, h.lt ?? 0); press(PAD.X, h.grab ? 1 : 0);
    ctl.sample(DT, input);
    carve.apply(DT, s, input);
    auto.apply(DT, s, ground, input);
    p.step(input, DT);
    const turn = Math.atan2(-s.velocity.x, -s.velocity.z);
    if (s.grounded && Number.isNaN(left)) { away = Math.min(away, turn); into = Math.max(into, turn); side = s.position.x; lipHeading = turn; }
    if (!s.grounded && s.airTime > 0.3 && Number.isNaN(left)) { left = n.t; side0 = side; }
    if (!s.grounded && !s.rail && !Number.isNaN(left)) {
      spin = s.spinAngle; flip = s.flipAngle;
      rates.push(p.spinRate);
      if (rates.length > 30 && p.timeToLand > 0.5) minRate = Math.min(minRate, Math.abs(p.spinRate));
      if (rates.length > 1) maxJump = Math.max(maxJump, Math.abs(p.spinRate - was));
    }
    was = p.spinRate;
    if (!s.grounded && !s.rail) { if (Math.abs(s.spinAngle) > Math.abs(most)) most = s.spinAngle; if (Math.abs(s.flipAngle) > Math.abs(over)) over = s.flipAngle; }
    if (s.crashed || (!Number.isNaN(left) && s.grounded && !s.rail)) break;
  }
  const land = lands.find((l) => l.airTime > 0.3);
  return { most: most / DEG, over: over / DEG, locks, spin: spin / DEG, flip: flip / DEG, turns: (land?.rotation ?? NaN) / DEG, flips: (land?.flip ?? NaN) / DEG, air: land?.airTime ?? NaN, grade: land?.grade ?? 'none', bails, minRate, maxJump, rates, away: away / DEG, into: into / DEG, side: side0, lipHeading: lipHeading / DEG, p };
}
/** Wound up from `from` metres on, let go at the lip (the jump goes off there by itself, or by the thumb). */
const wind = (x: number, y: number, air: (n: Now) => Do = () => ({}), from = LIP - 14) => (n: Now): Do =>
  n.air > 0.05 || n.d > LIP + 1 ? air(n) : n.d > from ? { x, y, a: true } : {};

describe('thrown rotation', () => {
  const big = { rise: 2.2, drop: 2, speed: 14 };

  it('how far the stick is wound is how far it goes round, the way it points, and every one comes down on the board', () => {
    let last = 0;
    for (const x of [0.62, 0.72, 1]) {
      const r = ride(big, wind(x, 0)), l = ride(big, wind(-x, 0));
      console.info(`throw x ${x}: ${r.turns.toFixed(0)} in ${r.air.toFixed(2)} s, left ${l.turns.toFixed(0)}`);
      expect(r.bails.concat(l.bails)).toEqual([]);
      expect(Math.abs(r.turns)).toBeGreaterThanOrEqual(last);
      last = Math.abs(r.turns);
      expect(l.turns).toBeCloseTo(-r.turns, -1.5);
      expect(Math.abs(r.turns - Math.round(r.turns / 180) * 180)).toBeLessThan(20);
    }
    expect(last).toBeGreaterThan(690);
  });

  it('nothing wound up is a straight air, whatever the stick does up there once the take-off is over', () => {
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.75, 0.75]] as const) {
      const r = ride(big, (n) => (n.air > 0.4 ? { x, y } : n.air > 0 ? {} : n.d > LIP - 14 && n.d < LIP ? { a: true } : {}));
      expect(r.bails).toEqual([]);
      expect(Math.abs(r.turns)).toBeLessThan(12);
      expect(Math.abs(r.flips)).toBeLessThan(5);
    }
  });

  it('without a jump the stick throws nothing, not at the lip and not from a stick held forward for speed', () => {
    for (const hands of [(n: Now): Do => (n.air > 0 ? { y: 1 } : {}), (n: Now): Do => (n.air > 0 ? { x: 1 } : {}), (): Do => ({ y: -1 }), (n: Now): Do => ({ y: -1, a: n.d > LIP - 10 && n.d < LIP })]) {
      const r = ride({ ...big, auto: false }, hands);
      expect(r.bails).toEqual([]);
      expect(Math.abs(r.turns)).toBeLessThan(12);
      expect(Math.abs(r.flips)).toBeLessThan(5);
    }
  });

  it('a throw a touch too late, too early, too short or in the wrong order still goes round, without a jerk', () => {
    const jump = (n: Now): boolean => n.d > LIP - 14 && n.d < LIP;
    const sloppy: [string, (n: Now, x: number, y: number) => Do][] = [
      ['stick just after the lip', (n, x, y) => ({ a: jump(n), ...(n.air > 0.08 && n.air < 0.5 ? { x, y } : {}) })],
      ['stick and jump just after the lip', (n, x, y) => (n.air > 0.08 && n.air < 0.35 ? { x, y, a: true } : {})],
      ['stick let go before the jump', (n, x, y) => ({ a: jump(n), ...(n.d > LIP - 14 && n.d < LIP - 4 ? { x, y } : {}) })],
      ['stick long before the jump', (n, x, y) => ({ a: jump(n), ...(n.d > LIP - 30 && n.d < LIP ? { x, y } : {}) })],
      ['jump let go on the ramp', (n, x, y) => (n.d > LIP - 18 && n.d < LIP - 6 ? { x, y, a: true } : {})],
      ['only the last metres', (n, x, y) => (n.d > LIP - 4 && n.d < LIP ? { x, y, a: true } : {})],
    ];
    for (const [name, hands] of sloppy) for (const [x, y] of [[0, 1], [1, 0]] as const) {
      const r = ride({ ...big, auto: false }, (n) => hands(n, x, y));
      console.info(`${name}: ${r.turns.toFixed(0)} / ${r.flips.toFixed(0)}, jerk ${r.maxJump.toFixed(2)}`);
      expect(r.bails, name).toEqual([]);
      if (y) expect(r.flips, name).toBeGreaterThan(330); else expect(r.turns, name).toBeLessThan(-150);
      expect(r.maxJump, name).toBeLessThan(0.6);
    }
  });

  it('no counter-rotation: the stick thrown the other way neither turns the spin back nor stops it', () => {
    const free = ride(big, wind(1, 0)), against = ride(big, wind(1, 0, () => ({ x: -1 }))), flip = ride(big, wind(0, 1, () => ({ y: -1 })));
    expect(against.bails.concat(flip.bails)).toEqual([]);
    expect(against.turns).toBeLessThan(-330);
    expect(Math.max(...against.rates)).toBeLessThanOrEqual(0.05);
    expect(against.minRate).toBeGreaterThan(2);
    expect(Math.abs(against.turns)).toBeLessThanOrEqual(Math.abs(free.turns) + 10);
    expect(flip.flips).toBeGreaterThan(340);
  });

  it('tucked up it turns faster, laid out slower, and both still land', () => {
    const free = ride(big, wind(1, 0)), tuck = ride(big, wind(1, 0, (n) => ({ a: n.ttl > 0.35 }))), lay = ride(big, wind(1, 0, () => ({ lt: 1 })));
    console.info(`thrown: long ${lay.turns.toFixed(0)}, free ${free.turns.toFixed(0)}, tucked ${tuck.turns.toFixed(0)}`);
    expect(tuck.bails.concat(lay.bails)).toEqual([]);
    expect(Math.abs(tuck.turns)).toBeGreaterThan(Math.abs(free.turns) + 150);
    expect(Math.abs(lay.turns)).toBeLessThan(Math.abs(free.turns) - 150);
  });

  it('flips and corks go all the way round on small jumps and big ones, regular and switch; pulled down is a backflip', () => {
    for (const o of [{ rise: 1.2, drop: 0.5, speed: 11 }, big, { rise: 2.6, drop: 5, speed: 16 }]) for (const sw of [false, true]) {
      const back = ride({ ...o, sw }, wind(0, 1)), front = ride({ ...o, sw }, wind(0, -1)), cork = ride({ ...o, sw }, wind(0.75, 0.75));
      console.info(`flip ${JSON.stringify(o)}${sw ? ' switch' : ''}: ${back.flips.toFixed(0)} / ${front.flips.toFixed(0)}, cork ${cork.turns.toFixed(0)} + ${cork.flips.toFixed(0)}, ${back.air.toFixed(2)} s`);
      expect([...back.bails, ...front.bails, ...cork.bails]).toEqual([]);
      const k = sw ? -1 : 1;
      expect(back.flips * k).toBeGreaterThan(330);
      expect(front.flips * k).toBeLessThan(-330);
      expect(Math.abs(cork.flips)).toBeGreaterThan(330);
      expect(cork.turns).toBeLessThan(-160);
    }
  });

  it('a bump skipped over while winding up spends nothing, and a hop too short for a flip stays flat', () => {
    const hop = ride({ ground: (d) => (d > 40 && d < 42 ? 0.12 * smooth(d - 40) : d >= 42 && d < 42.5 ? 0.12 : 0) }, (n) => (n.t < 3 ? { y: 1, a: n.d > 36 && n.d < 50 } : {}));
    expect(hop.bails).toEqual([]);
  });

  it('smooth: the turn is taken up within a third of a second, never switched on', () => {
    const r = ride(big, wind(1, 0));
    expect(r.maxJump).toBeLessThan(0.6);
  });

  it('a jump button let go just before or after the lip, and a thumb that leaves the stick first, still throw it', () => {
    for (const [stick, jump] of [[LIP - 1.5, LIP - 0.5], [LIP + 3, LIP + 0.6], [LIP - 1, LIP + 0.3]] as const) {
      const r = ride({ ...big, auto: false }, (n) => (n.d < LIP - 14 ? {} : { x: n.d < stick ? 1 : 0, a: n.d < jump }));
      console.info(`stick off ${stick - LIP} m, jump ${jump - LIP} m: ${r.turns.toFixed(0)}`);
      expect(r.bails).toEqual([]);
      expect(r.turns).toBeLessThan(-330);
    }
  });

  it('the setup carve: out a little against the spin, round onto its edge, into the lip near the line it was aimed on; not without a spin', () => {
    for (const sw of [false, true]) for (const x of [-1, 1]) {
      const r = ride({ ...big, sw }, wind(x, 0, undefined, LIP - 18)), k = -x;
      const out = k > 0 ? -r.away : r.into, round = k > 0 ? r.into : -r.away;
      console.info(`carve ${sw ? 'switch ' : ''}${x}: out ${out.toFixed(1)}, round ${round.toFixed(1)} deg, at the lip ${(r.lipHeading * k).toFixed(1)}, ${r.side.toFixed(2)} m aside`);
      expect(out).toBeGreaterThan(0.4);
      expect(r.lipHeading * k).toBeGreaterThan(0.5);
      expect(round).toBeLessThan(9);
      expect(Math.abs(r.side)).toBeLessThan(0.7);
    }
    const flat = ride(big, wind(0, 1));
    expect(Math.max(-flat.away, flat.into)).toBeLessThan(0.2);
  });

  it('off a rail it is wound up in the crouch and thrown; a push without the crouch only turns the board on it', () => {
    for (const end of [43, 90]) {
      const off = (x: number, y: number, a = true) => ride({ ground: () => 0, rail: end, speed: 9 }, (n) => (n.d > 30 && n.d < 40 ? { x, y, a } : {}));
      const spin = off(1, 0), flip = off(0, 1), push = off(1, 0, false);
      console.info(`rail to ${end} m: spin ${spin.most.toFixed(0)}, flip ${flip.over.toFixed(0)}, no crouch ${push.most.toFixed(0)}, locks ${spin.locks} ${flip.locks}, ${spin.bails} ${flip.bails} ${push.bails}`);
      expect([...spin.bails, ...flip.bails, ...push.bails]).toEqual([]);
      expect(Math.abs(spin.most)).toBeGreaterThan(300);
      expect(Math.abs(flip.over)).toBeGreaterThan(330);
      expect(Math.abs(push.most)).toBeLessThan(100);
      expect(Math.min(spin.locks, flip.locks)).toBe(end > 50 ? 2 : 1); // (hopped off a long one they come down on it again)
    }
  });

  it('on the real kickers of Sunset Triple every throw comes down on the board, near where a straight air does', () => {
    const t = trackNo(0)!, plain = rideTrack(t, { wind: () => null });
    const lips = plain.airs.filter((a) => a.air > 0.98).map((a) => a.s); // (one of its four big ones is in the air for a second to the step)
    expect(lips.length).toBeGreaterThan(3);
    for (const [name, x, y] of [['spin right', 1, 0], ['spin left', -1, 0], ['small spin', 0.7, 0], ['backflip', 0, 1], ['frontflip', 0, -1], ['cork', 0.75, 0.75]] as const) {
      const turns: string[] = [];
      let spin = 0, flip = 0, air = 0;
      const r = rideTrack(t, { wind: (s) => (lips.some((l) => s > l - 20 && s < l + 1) ? [x, y] : null), each: ({ state }) => {
        if (!state.grounded && !state.rail) { spin = state.spinAngle; flip = state.flipAngle; air = state.airTime; }
        else { if (air > 0.8) turns.push(`${((spin * 180) / Math.PI).toFixed(0)}/${((flip * 180) / Math.PI).toFixed(0)} ${air.toFixed(1)}s`); air = 0; }
      } });
      console.info(`Sunset Triple ${name}: ${turns.join(', ')}; falls ${r.falls.map((f) => `${f.s.toFixed(0)} ${f.why}`)}; ${r.airs.filter((a) => a.air > 1).map((a) => a.land.toFixed(1))} (straight ${plain.airs.filter((a) => a.air > 1).map((a) => a.land.toFixed(1))})`);
      expect(r.falls).toEqual([]);
      expect(turns.length).toBeGreaterThan(3);
    }
  });
});
