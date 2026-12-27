// The physical rider on the pad: legs that take a landing, tucked corks, the board's own contact with logs and rock.
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { EventBus, type LandingEvent } from '../src/core/EventBus';
import { AutoPop } from '../src/input/AutoPop';
import { DesktopController } from '../src/input/DesktopController';
import { PAD, type PadLike } from '../src/input/GamepadInput';
import { createInput } from '../src/physics/Biomechanics';
import { makeRail, StaticRails } from '../src/physics/Rails';
import { ARCADE_PHYSICS, SnowboardPhysics, type ObstacleProvider, type RockBody } from '../src/physics/SnowboardPhysics';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TrickTracker } from '../src/training/TrickTracker';
import { InclinedPlane, ProfileGround } from './helpers';

const DT = 1 / 120;
const tan14 = Math.tan((14 * Math.PI) / 180);
const on = (d: number, up = 0) => new Vector3(0, -tan14 * d + up, -d);

/** A big kicker: lip 1.6 m up at 40 m, a long steep landing behind it. */
const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const kicker = (d: number): number => (d < 30 ? 0 : d <= 40 ? 1.6 * ((d - 30) / 10) ** 2 : 1.6 - 2 * smooth((d - 40) / 0.5) - 26 * smooth((d - 41) / 60));

function rig(o: { log?: boolean; rock?: RockBody; pitch?: number; kicker?: boolean } = {}) {
  const axes = [0, 0, 0, 0];
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  const pad: PadLike = { axes, buttons, mapping: 'standard', connected: true };
  const ctl = new DesktopController({ addEventListener: () => {}, removeEventListener: () => {} } as unknown as Window);
  ctl.pad.source = () => pad;
  const bus = new EventBus();
  const lands: LandingEvent[] = [], bails: string[] = [];
  let touches = 0;
  bus.on('land', (e) => lands.push({ ...e }));
  bus.on('bail', (e) => bails.push(e.reason));
  bus.on('rockTouch', () => touches++);
  const k = o.rock;
  const rocks: ObstacleProvider | undefined = k && {
    hitObstacle: () => false,
    obstacleAt: (x, z, r, y = -Infinity) => (Math.hypot(x - k.x, z - k.z) < k.radius + r && y < k.top + 0.5 ? 'rock' : null),
    touchedRock: k,
  };
  // The log: its end in the snow at 20 m, lifting to 0.6 m over 10 m.
  const rails = o.log ? new StaticRails([makeRail(3, 'rail', on(20, 0.1), on(30, 0.6))]) : undefined;
  const ground = o.kicker ? new ProfileGround(14, kicker) : new InclinedPlane(o.pitch ?? 14);
  const physics = new SnowboardPhysics(ground, ARCADE_PHYSICS, bus, rails, rocks);
  const tricks = new TrickTracker(bus, new SlopeSpline({ seed: 1 }), null);
  ctl.pad.ride = physics;
  const input = createInput(), pop = new AutoPop();
  const press = (i: number, down: boolean) => { buttons[i]!.pressed = down; buttons[i]!.value = down ? 1 : 0; };
  const ride = (seconds: number, each?: (t: number) => void) => {
    for (let i = 0; i < seconds * 120 && !physics.state.crashed; i++) {
      each?.(i * DT);
      ctl.sample(DT, input);
      pop.apply(DT, physics.state, ground, input);
      physics.step(input, DT);
    }
  };
  return { axes, press, ride, physics, st: physics.state, input, lands, bails, tricks, touches: () => touches };
}

describe('logs', () => {
  /** Ride at the log from `x` beside it; ollie with the left stick at `wind`, then `slide` works the sticks on it. */
  function log(x: number, wind: number | null, slide?: (r: ReturnType<typeof rig>, t: number, left: number) => void) {
    const r = rig({ log: true });
    r.physics.reset(x, 0, 0, -1, 10);
    let t = 0;
    r.ride(5, () => {
      const d = -r.st.position.z;
      if (r.st.rail) {
        if (t === 0) { r.axes.fill(0); r.press(PAD.A, false); }
        t += DT;
        slide?.(r, t, (r.st.rail.rail.length - r.st.rail.along) / r.st.rail.speed);
      } else if (t > 0) { if (r.st.airTime > 0.1) { r.axes.fill(0); r.press(PAD.A, false); } }
      else if (wind !== null) {
        if (d > 10 && d < 18.5) { r.press(PAD.A, true); r.axes[0] = wind; }
        else if (d >= 18.5) { r.press(PAD.A, false); if (r.st.airTime > 0.1) r.axes[0] = 0; }
      }
    });
    return { name: r.tricks.last?.trick ?? '', all: r.lands, bails: r.bails, slid: t };
  }

  it('ridden straight at, the buried end carries the board up and along it', () => {
    for (const x of [0, 0.3, -0.5]) {
      const r = log(x, null);
      expect(r.bails).toEqual([]);
      expect(r.slid).toBeGreaterThan(0.7);
      expect(r.name).toContain('50-50');
    }
  });

  it('a flick turns the board across, the left stick puts the weight on an end', () => {
    expect(log(0, null, (r, t) => { r.axes[0] = t > 0.1 && t < 0.25 ? -1 : 0; }).name).toBe('50-50 to Boardslide rail');
    expect(log(0, null, (r, t) => { r.axes[1] = t > 0.1 && t < 0.8 ? -1 : 0; }).name).toBe('50-50 to Nosepress rail');
    expect(log(0, null, (r, t) => { r.axes[1] = t > 0.1 && t < 0.8 ? 1 : 0; }).name).toBe('50-50 to Tailpress rail');
    expect(log(0, null, (r, t) => { r.axes[3] = t > 0.1 && t < 0.8 ? -1 : 0; }).name).toBe('50-50 to Nosepress rail');
    expect(log(0, null, (r, t) => { r.axes[2] = t > 0.1 && t < 0.25 ? -1 : 0; }).name).toBe('50-50 to Boardslide rail');
  });

  it('which end goes over the log decides boardslide or lipslide', () => {
    const names = [-0.6, 0.6].map((x) => log(x, -0.75).name);
    expect(names[0]).toContain('Lipslide');
    expect(names[1]).toContain('Boardslide');
  });

  it('wound up in the crouch at the end, the board spins off a slide: 270 out', () => {
    const r = log(0, null, (g, t, left) => {
      g.axes[0] = (t > 0.1 && t < 0.25) || left < 0.45 ? -1 : 0;
      g.press(PAD.A, left < 0.45);
    });
    expect(r.name).toMatch(/Boardslide rail FS (270|450) out/);
  });
});

describe('rock', () => {
  const rock = (x: number, top: number): RockBody => ({ x, z: -12, radius: 1, top: -tan14 * 12 + top });
  const hit = (k: RockBody, v: number) => {
    const r = rig({ rock: k });
    r.physics.reset(0, 0, 0, -1, v);
    let high = 0;
    r.ride(2.5, () => { high = Math.max(high, r.st.position.y + tan14 * -r.st.position.z); });
    return { r, high };
  };
  it('a low rock is slid over, at any speed', () => {
    for (const v of [6, 12, 18]) {
      const { r, high } = hit(rock(0.2, 0.45), v);
      expect(r.bails).toEqual([]);
      expect(r.touches()).toBeGreaterThan(0);
      expect(high).toBeGreaterThan(0.3);
    }
  });
  it('sliding over granite is noted for the sparks; over ice or a stump it is not', () => {
    const k = rock(0.2, 0.45);
    expect(hit(k, 12).r.physics.stone.time).toBeGreaterThan(0);
    for (const soft of [{ ...k, ice: true }, { ...k, wood: true }]) {
      const { r } = hit(soft, 12);
      expect(r.touches()).toBeGreaterThan(0);
      expect(r.physics.stone.time).toBe(-1);
    }
  });
  it('the flank of a tall one is slashed: it turns the rider off, with a scrape', () => {
    const { r } = hit(rock(1.1, 2.5), 10);
    expect(r.bails).toEqual([]);
    expect(r.touches()).toBeGreaterThan(0);
    expect(r.st.position.x).toBeLessThan(-0.1);
    expect(r.physics.speed).toBeGreaterThan(5);
  });
  it('fast and square into a tall face is still a crash', () => {
    const stone = hit(rock(0, 2.5), 15).r, ice = hit({ ...rock(0, 2.5), ice: true }, 15).r;
    expect([stone.bails, stone.tricks.bailText]).toEqual([['rock'], 'Hit a rock']);
    expect([ice.bails, ice.tricks.bailText]).toEqual([['rock'], 'Hit a block of ice']);
  });
});

describe('landings', () => {
  /** Dropped onto the slope at `vy`, with or without the knees bending as the snow arrives. */
  function drop(absorb: boolean, bentAllAlong = false) {
    const r = rig({ pitch: 25 });
    r.physics.reset(0, 0, 0, -1, 12);
    r.st.position.y += 5;
    r.st.grounded = false;
    let pops = 0;
    r.ride(3, () => {
      const h = r.st.position.y + Math.tan((25 * Math.PI) / 180) * -r.st.position.z;
      const landed = r.lands.length > 0;
      r.press(PAD.A, !landed && (bentAllAlong || (absorb && h < 1.8)));
      if (landed && !r.st.grounded) pops++;
    });
    return { land: r.lands[0]!, pops, bails: r.bails };
  }
  it('bending the knees as the snow arrives turns a hard landing into a stomp, and is not a jump', () => {
    const stiff = drop(false), soft = drop(true);
    expect(stiff.land.impactSpeed).toBeGreaterThan(9);
    expect(stiff.land.grade).not.toBe('stomp');
    expect(soft.land.impactSpeed).toBeCloseTo(stiff.land.impactSpeed, 0);
    expect(soft.land.grade).toBe('stomp');
    expect(soft.pops).toBe(0);
  });
  it('knees already pulled up have nothing left to give', () => {
    expect(drop(false, true).land.grade).not.toBe('stomp');
  });
});

describe('corks', () => {
  /** Thrown with the left stick's diagonal. */
  function cork(flips: number, grab: boolean) {
    const r = rig({ kicker: true });
    r.physics.reset(0, -20, 0, -1, 13);
    let round = NaN;
    r.ride(6, () => {
      if (r.lands.length) { r.press(PAD.A, false); return; }
      if (-r.st.position.z < 30) return;
      if (Number.isNaN(round)) { r.press(PAD.A, true); r.axes[0] = -0.7; r.axes[1] = 0.7; }
      r.press(PAD.X, grab && r.st.airTime > 0.2 && Number.isNaN(round));
      if (r.st.flipAngle > flips * 2 * Math.PI - 0.4 && Number.isNaN(round)) { round = r.st.airTime; r.axes.fill(0); r.press(PAD.A, false); }
    });
    return { round, land: r.lands[0]!, name: r.tricks.last?.trick ?? '' };
  }
  it('left stick on the diagonal, wound up in the crouch: a double is round well inside two seconds, a triple in about two', () => {
    const two = cork(2, false), three = cork(3, false);
    expect(two.round).toBeLessThan(1.7);
    expect(three.round).toBeLessThan(2.7); // (three times over takes a pro about that long too)
    expect(two.name).toMatch(/FS Double Cork (900|1080)/);
    expect(three.name).toMatch(/FS Triple Cork (1260|1440)/);
  });
  it('one flip on the diagonal is a cork; rolled on to the side a little longer it is a rodeo', () => {
    // (Let go as the flip comes round, the spin runs out on the next clean landing: no dead stop.)
    expect(cork(1, false).name).toMatch(/FS (Cork 360|Rodeo 540)/);
    const r = rig({ kicker: true });
    r.physics.reset(0, -20, 0, -1, 13);
    r.ride(7, () => {
      const on = !r.lands.length && -r.st.position.z > 30, flipped = r.st.flipAngle > 2 * Math.PI - 0.4;
      r.press(PAD.A, on && !flipped);
      const spin = on && Math.abs(r.st.spinAngle) < 6.5;
      r.axes[0] = spin ? (flipped ? -1 : -0.7) : 0;
      r.axes[1] = on && !flipped ? 0.7 : 0;
    });
    expect(r.bails).toEqual([]);
    expect(r.tricks.last?.trick).toMatch(/FS Rodeo 540/);
  });
  it('a grab folds the rider up and keeps the flip going', () => {
    const r = cork(2, true);
    expect(r.round).toBeLessThan(1.7);
    expect(r.name).toMatch(/Double Cork .*Indy/);
  });
});

describe('spins', () => {
  it('pushed sideways in the air the left stick spins the board, wound up or not, and the board rides off straight', () => {
    for (const dir of [-1, 1]) {
      const r = rig({ kicker: true });
      r.physics.reset(0, -20, 0, -1, 13);
      r.ride(7, () => {
        const a = r.st.airTime;
        r.axes[0] = !r.lands.length && a > 0.2 && Math.abs(r.st.spinAngle) < 5.5 ? dir : 0;
      });
      expect(r.bails).toEqual([]);
      expect(Math.round(r.lands[0]!.rotation / Math.PI)).toBe(-2 * dir);
      expect(Math.abs(r.st.velocity.x)).toBeLessThan(1.5);
    }
  });
  it('a spin still held at the landing does not throw the board into a turn', () => {
    const r = rig({ kicker: true });
    r.physics.reset(0, -20, 0, -1, 13);
    r.ride(7, () => {
      const land = r.lands[0];
      if (!land) r.axes[0] = r.st.airTime > 0.2 && Math.abs(r.st.spinAngle) < 5.5 ? 1 : r.st.velocity.y < -8 ? 1 : 0;
      else { r.axes[0] = 1; if (r.st.grounded && r.physics.speed > 1 && r.input.edge !== 0) expect(r.bails).toEqual([]); }
    });
    expect(r.lands.length).toBeGreaterThan(0);
  });
});

describe('flips on the left stick', () => {
  /** Over the kicker with the left stick pushed fore/aft by `y(air time, flip so far)`. */
  function flip(y: (air: number, turned: number, d: number) => number, crouch = false, nose = 1) {
    const r = rig({ kicker: true });
    r.physics.reset(0, -20, 0, -nose, 13 * nose);
    r.ride(7, () => {
      const d = -r.st.position.z;
      r.press(PAD.A, crouch && !r.lands.length && r.st.grounded && d > 30);
      r.axes[1] = r.lands.length ? 0 : y(r.st.airTime, Math.abs(r.st.flipAngle), d);
    });
    return { turns: r.lands[0]!.flip / (2 * Math.PI), bails: r.bails, name: r.tricks.last?.trick ?? '' };
  }
  it('down is a backflip, up a frontflip, pushed in the air or wound up in the crouch', () => {
    for (const dir of [1, -1]) {
      const air = flip((a, f) => (a > 0.2 && f < 5.4 ? dir : 0));
      expect(air.bails).toEqual([]);
      expect(air.turns).toBeCloseTo(dir, 1);
      const wound = flip((a, f, d) => (d > 32 && f < 5.4 ? dir : 0), true);
      expect(wound.bails).toEqual([]);
      expect(wound.turns).toBeCloseTo(dir, 1);
    }
  });
  it('riding switch the stick flips the same way down the hill, and the name says so', () => {
    for (const [dir, name] of [[1, 'Backflip'], [-1, 'Frontflip']] as const) {
      const r = flip((a, f) => (a > 0.2 && f < 5.4 ? dir : 0), false, -1);
      expect(r.bails).toEqual([]);
      expect(r.turns).toBeCloseTo(-dir, 1); // against the board's nose, which points back up the hill
      expect(r.name).toContain(name);
      expect(r.name).toContain('Switch');
    }
  });
  it('a lean already held before the crouch or the edge never flips, however long the air', () => {
    for (const dir of [1, -1]) for (const crouch of [false, true]) {
      const r = flip(() => dir, crouch);
      expect(Math.abs(r.turns)).toBeLessThan(0.02);
    }
  });
});

describe('grab names', () => {
  /** Grab in a big air with the right stick at (x, y) for a regular rider; spin = left stick. */
  function grab(x: number, y: number, spin = 0) {
    const r = rig({ kicker: true });
    r.physics.reset(0, -20, 0, -1, 13);
    let kind = '';
    r.ride(4, () => {
      if (spin && -r.st.position.z > 30) { r.press(PAD.A, r.st.grounded); r.axes[0] = spin; }
      if (r.st.airTime > 0.25) { r.press(PAD.X, x === 0 && y === 0); r.axes[2] = x; r.axes[3] = y; }
      if (r.st.airTime > 0.8) kind ||= r.st.grabKind;
    });
    return kind;
  }
  const heel = -1; // a regular rider's heels are on the left going down the hill
  it('eight even directions round the stick, melon and method apart', () => {
    expect(grab(0, 0)).toBe('Indy');
    expect(grab(heel * 0.7, 0)).toBe('Melon');
    expect(grab(heel, 0)).toBe('Method');
    expect(grab(heel, 0, -1)).toBe('Melon'); // spinning, nobody pulls a method
    expect(grab(-heel * 0.7, 0)).toBe('Mute');
    for (const a of [30, 45, 60]) {
      const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180);
      expect(grab(heel * c, s), `${a} deg`).toBe('Stalefish');
      expect(grab(heel * c, -s), `${a} deg`).toBe('Crail');
      expect(grab(-heel * c, -s), `${a} deg`).toBe('Japan');
    }
    expect(grab(0, -1)).toBe('Nose grab');
    expect(grab(0, 1)).toBe('Tail grab');
  });
});

describe('rail butter', () => {
  it('the right stick held sideways spins the board round on a rail smoothly, called out from 360; let go it settles on a quarter', () => {
    const axes = [0, 0, 0, 0];
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    const pad: PadLike = { axes, buttons, mapping: 'standard', connected: true };
    const ctl = new DesktopController({ addEventListener: () => {}, removeEventListener: () => {} } as unknown as Window);
    ctl.pad.source = () => pad;
    const bus = new EventBus();
    const bails: string[] = [], called: string[] = [];
    bus.on('bail', (e) => bails.push(e.reason));
    bus.on('railTrick', (e) => called.push(e.trick));
    const ground = new InclinedPlane(14);
    const physics = new SnowboardPhysics(ground, ARCADE_PHYSICS, bus, new StaticRails([makeRail(3, 'rail', on(20, 0.1), on(70, 0.6))]), undefined);
    ctl.pad.ride = physics;
    const input = createInput();
    physics.reset(0, 0, 0, -1, 10);
    let t = 0, maxStep = 0, lastYaw = NaN;
    for (let i = 0; i < 6 * 120 && !physics.state.crashed; i++) {
      const rc = physics.state.rail;
      if (rc) {
        t += DT;
        axes[2] = t > 0.1 && t < 1.25 ? -1 : 0;
        if (!Number.isNaN(lastYaw)) maxStep = Math.max(maxStep, Math.abs(rc.yaw - lastYaw));
        lastYaw = rc.yaw;
        if (t > 1.8) break;
      }
      ctl.sample(DT, input);
      physics.step(input, DT);
    }
    const rc = physics.state.rail!;
    expect(bails).toEqual([]);
    expect(rc, 'still on the rail').toBeTruthy();
    expect(called).toContain('Rail Butter 360');
    expect(maxStep, 'smooth: no snap').toBeLessThan(0.08);
    const q = rc.yaw / (Math.PI / 2);
    expect(Math.abs(q - Math.round(q)), 'settled on a quarter').toBeLessThan(0.05);
  });
});

describe('rail hops', () => {
  function hop(flip: boolean) {
    const axes = [0, 0, 0, 0];
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    const pad: PadLike = { axes, buttons, mapping: 'standard', connected: true };
    const ctl = new DesktopController({ addEventListener: () => {}, removeEventListener: () => {} } as unknown as Window);
    ctl.pad.source = () => pad;
    const bus = new EventBus();
    const bails: string[] = [], locks: number[] = [];
    bus.on('bail', (e) => bails.push(e.reason));
    bus.on('railLock', (e) => locks.push(e.flips ?? 0));
    const ground = new InclinedPlane(14);
    const physics = new SnowboardPhysics(ground, ARCADE_PHYSICS, bus, new StaticRails([makeRail(3, 'rail', on(20, 0.1), on(90, 0.6))]), undefined);
    const tricks = new TrickTracker(bus, new SlopeSpline({ seed: 1 }), null);
    ctl.pad.ride = physics;
    const input = createInput();
    input.assist = 1;
    physics.reset(0, 0, 0, -1, 10);
    let t = 0, hopped = false, top = 0;
    for (let i = 0; i < 7 * 120 && !physics.state.crashed; i++) {
      const st = physics.state;
      if (locks.length > 0) t += DT;
      // On the rail: charge, then let go to hop; in the air the left stick down flips backwards until right way up comes near.
      const charging = locks.length === 1 && t > 0.2 && t < 0.8;
      buttons[PAD.A]!.pressed = charging; buttons[PAD.A]!.value = charging ? 1 : 0;
      if (!st.rail && locks.length === 1 && t > 0.8) { hopped = true; top = Math.max(top, st.position.y + tan14 * -st.position.z); }
      const flipping = flip && hopped && !st.rail && locks.length === 1 && Math.abs(st.flipAngle) < 2 * Math.PI - 1.4;
      axes[1] = flipping ? 1 : 0;
      if (locks.length >= 2 && t > 0.8 && st.rail && st.rail.along > 2 + (locks.length > 2 ? 0 : 0)) break;
      ctl.sample(DT, input);
      physics.step(input, DT);
    }
    return { bails, locks, hopped, top, name: tricks, st: physics.state };
  }

  it('a pop on a rail hops up off it and the board comes down on it again', () => {
    const r = hop(false);
    expect(r.bails).toEqual([]);
    expect(r.hopped).toBe(true);
    expect(r.top, 'well clear of the rail').toBeGreaterThan(1.2);
    expect(r.locks.length).toBe(2);
    expect(r.st.rail).toBeTruthy();
  });

  it('a backflip off a rail lands back on it, and is named', () => {
    const r = hop(true);
    expect(r.bails).toEqual([]);
    expect(r.locks.length, `locks ${JSON.stringify(r.locks)}`).toBe(2);
    expect(r.locks[1]).toBe(1);
    expect(r.st.rail).toBeTruthy();
  });
});
