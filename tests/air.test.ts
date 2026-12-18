import { describe, expect, it } from 'vitest';
import { EventBus, type LandingEvent } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { makeRail, StaticRails } from '../src/physics/Rails';
import { ARCADE_PHYSICS, DEFAULT_PHYSICS, SnowboardPhysics, type PhysicsConfig } from '../src/physics/SnowboardPhysics';
import { FeaturePlacer, type Feature } from '../src/terrain/FeaturePlacer';
import type { Ground } from '../src/terrain/Ground';
import { InclinedPlane, ProfileGround, run, v3 } from './helpers';

const DT = 1 / 120;
const DEG = Math.PI / 180;

function tabletop(height: number, at: number): Feature {
  return {
    kind: 'tabletop', id: 1, s: at, lateral: 0, width: 14, height,
    inRun: height * 4.2, deck: 8 + height * 2.5, landing: height * 6, length: 0,
    knuckleHeight: 0, count: 0, side: 1, topStart: 0, topEnd: 0,
  } as Feature & { length: number };
}

function kickerWorld(height = 2.5, at = 20) {
  const f = tabletop(height, at);
  f.length = f.inRun + f.deck + f.landing;
  const placer = new FeaturePlacer(1, 260, 90, true);
  const ground = new ProfileGround(10, (d) => (d > f.s && d < f.s + f.length ? placer.jumpProfile(f, d - f.s) : 0));
  return { f, placer, ground };
}

function rider(ground: Ground, speed: number, cfg: PhysicsConfig = DEFAULT_PHYSICS) {
  const bus = new EventBus();
  const lands: LandingEvent[] = [];
  const takeoffs: boolean[] = [];
  const bails: string[] = [];
  bus.on('land', (e) => lands.push({ ...e }));
  bus.on('takeoff', (e) => takeoffs.push(e.fromLip));
  bus.on('bail', (e) => bails.push(e.reason));
  const p = new SnowboardPhysics(ground, cfg, bus);
  p.reset(0, 0, 0, -1, speed);
  return { p, bus, lands, takeoffs, bails, input: createInput() };
}

describe('jumps: lip take-off and landing anatomy', () => {
  it('knee-deep powder absorbs a slightly crossed-up high-jump landing that hardpack rejects', () => {
    const lands = (surface: 'powder' | 'groomer') => {
      const base = new InclinedPlane(0);
      const ground = {
        sample(x: number, z: number, out: Parameters<typeof base.sample>[2]) {
          base.sample(x, z, out);
          out.surface = surface;
          out.depth = surface === 'powder' ? 0.65 : 0.04;
          return out;
        },
      };
      const r = rider(ground, 10);
      const angle = 56 * DEG;
      r.p.state.grounded = false;
      r.p.state.airTime = 0.9;
      r.p.state.position.y = 0.01;
      r.p.state.velocity.set(0, -6, -10);
      r.p.state.forward.set(Math.sin(angle), 0, -Math.cos(angle));
      run(r.p, r.input, 2);
      return r.lands[0]?.grade ?? 'no landing';
    };
    expect(lands('groomer')).toBe('bail');
    expect(lands('powder')).toBe('sketchy');
  });

  it('rolling off a tabletop lip launches the rider, who lands cleanly past the knuckle', () => {
    const { f, placer, ground } = kickerWorld();
    const r = rider(ground, 13);
    let maxClear = 0;
    run(r.p, r.input, 120 * 6, () => {
      const s = r.p.state;
      maxClear = Math.max(maxClear, s.position.y - ground.height(-s.position.z));
    }, () => r.lands.length > 0);
    expect(r.takeoffs[0]).toBe(true); // a short hop off the deck edge may follow
    expect(r.lands).toHaveLength(1);
    const land = r.lands[0]!;
    expect(land.airTime).toBeGreaterThan(0.5);
    expect(land.grade).not.toBe('bail');
    expect(maxClear).toBeGreaterThan(0.5);
    expect(['sweet', 'knuckle']).toContain(placer.landingZone(f, -land.z));
  });

  it('too slow cases the deck; fast enough reaches the sweet spot', () => {
    const zones: (string | null)[] = [];
    for (const speed of [8, 14]) {
      const { f, placer, ground } = kickerWorld();
      const r = rider(ground, speed);
      run(r.p, r.input, 120 * 6, undefined, () => r.lands.length > 0);
      zones.push(placer.landingZone(f, -r.lands[0]!.z));
    }
    expect(zones).toEqual(['knuckle', 'sweet']);
  });

  it('120 ms coyote time: a late pop still boosts, a pop after the window does nothing', () => {
    const apex = (popDelay: number | null): number => {
      const { ground } = kickerWorld();
      const r = rider(ground, 13);
      let air = -1, top = -Infinity;
      run(r.p, r.input, 120 * 6, (i) => {
        if (!r.p.state.grounded && air < 0) air = i;
        r.input.pop = popDelay !== null && air >= 0 && i - air === Math.round(popDelay * 120) ? 1 : 0;
        top = Math.max(top, r.p.state.position.y - ground.height(-r.p.state.position.z));
      }, () => r.lands.length > 0);
      return top;
    };
    const none = apex(null), late = apex(0.1), tooLate = apex(0.2);
    expect(late).toBeGreaterThan(none + 0.3);
    expect(tooLate).toBeCloseTo(none, 6);
  });
});

describe('pumping', () => {
  it('extending in troughs / absorbing on crests gains speed; wrong timing loses it', () => {
    const lambda = 12;
    const ground = new ProfileGround(0, (d) => 0.5 * Math.sin((Math.PI * d) / lambda) ** 2);
    // Compare mechanical energy (v^2/2 + g*y), not raw speed: speed alone depends on where on a bump we stop.
    const energyAfter = (mode: 1 | 0 | -1): number => {
      const r = rider(ground, 7);
      run(r.p, r.input, 120 * 5, () => {
        const d = -r.p.state.position.z;
        // Extend (compression falling) through troughs at d = n*lambda; absorb over crests.
        r.input.compression = 0.5 - 0.5 * mode * Math.sin((2 * Math.PI * d) / lambda);
      });
      expect(r.p.state.crashed).toBe(false);
      return 0.5 * r.p.speed ** 2 + 9.81 * r.p.state.position.y;
    };
    const good = energyAfter(1), passive = energyAfter(0), bad = energyAfter(-1);
    expect(good).toBeGreaterThan(passive + 1);
    expect(bad).toBeLessThan(passive - 1);
  });
});

describe('carve wash-out', () => {
  it('a hard edge at speed exceeds grip and washes out into a speed-scrubbing skid', () => {
    const glide = rider(new InclinedPlane(0), 20);
    run(glide.p, glide.input, 120);
    const r = rider(new InclinedPlane(0), 20);
    r.p.state.edgeAngle = 30 * DEG;
    r.input.edge = 0.5;
    let washed = false;
    run(r.p, r.input, 120, () => { if (!r.p.lastCarving) washed = true; });
    expect(washed).toBe(true);
    expect(r.p.speed).toBeLessThan(glide.p.speed - 0.5);
  });
});

describe('spins', () => {
  const spin = (tuck: number): number => {
    // (No help near the snow here: the bare rotation is measured.)
    const r = rider(new InclinedPlane(0), 5, { ...DEFAULT_PHYSICS, landingAssistWindow: 0 });
    r.input.windup = 1;
    r.input.pop = 1;
    r.p.step(r.input, DT);
    r.input.pop = 0;
    r.input.windup = 0;
    r.input.compression = tuck;
    run(r.p, r.input, 240, undefined, () => r.p.state.grounded);
    return Math.abs(r.lands[0]?.rotation ?? r.p.state.spinAngle);
  };

  it('wind-up released at take-off becomes rotation; tucking spins faster', () => {
    const open = spin(0), tucked = spin(1);
    const air = (2 * Math.sqrt(2 * 9.81 * DEFAULT_PHYSICS.ollieHeight)) / 9.81;
    // The board takes the turn up over a third of a second: about a tenth of a second's worth is not turned.
    expect(open).toBeCloseTo(DEFAULT_PHYSICS.maxSpinRate * (air - 0.11), 0);
    // Nearly the whole gain: pulling the knees up takes a moment.
    const full = 1 / (1 - DEFAULT_PHYSICS.tuckInertiaDrop);
    expect(tucked / open).toBeGreaterThan(1 + (full - 1) * 0.5);
    expect(tucked / open).toBeLessThan(full);
  });
});

describe('landings: stomp vs bail (one life)', () => {
  it('clean ollie stomps', () => {
    const r = rider(new InclinedPlane(0), 6);
    r.input.pop = 1;
    r.p.step(r.input, DT);
    r.input.pop = 0;
    run(r.p, r.input, 240, undefined, () => r.lands.length > 0);
    expect(r.lands[0]!.grade).toBe('stomp');
    expect(r.p.state.crashed).toBe(false);
  });

  it('landing 90 degrees sideways bails and ends the run', () => {
    const r = rider(new InclinedPlane(0), 6);
    r.input.pop = 1;
    r.p.step(r.input, DT);
    r.input.pop = 0;
    r.p.state.forward.set(1, 0, 0); // board across the direction of travel
    run(r.p, r.input, 240);
    expect(r.bails).toEqual(['underRotated']);
    expect(r.p.state.crashed).toBe(true);
    expect(r.lands[0]!.grade).toBe('bail');
  });

  it('still holding the grab at touchdown bails; letting go in time stomps and scores the grab', () => {
    for (const release of [false, true]) {
      const r = rider(new InclinedPlane(0), 6);
      r.input.pop = 1;
      r.p.step(r.input, DT);
      r.input.pop = 0;
      r.input.grab = 1;
      run(r.p, r.input, 240, (i) => { if (release && i === 40) r.input.grab = 0; }, () => r.lands.length > 0);
      expect(r.lands[0]!.grade).toBe(release ? 'stomp' : 'bail');
      if (release) expect(r.lands[0]!.grabTime).toBeGreaterThan(0.25);
      else expect(r.bails).toEqual(['grabbing']);
    }
  });

  it('a big flat drop bails on impact', () => {
    const r = rider(new InclinedPlane(0), 5);
    r.p.state.grounded = false;
    r.p.state.position.y = 6;
    run(r.p, r.input, 240);
    expect(r.bails).toEqual(['impact']);
    expect(r.lands[0]!.impactSpeed).toBeGreaterThan(DEFAULT_PHYSICS.bailImpact);
  });

  it('switch landing after a 180 is clean', () => {
    const r = rider(new InclinedPlane(0), 6);
    r.input.pop = 1;
    r.p.step(r.input, DT);
    r.input.pop = 0;
    r.p.state.forward.applyAxisAngle(v3(0, 1, 0), Math.PI);
    run(r.p, r.input, 240, undefined, () => r.lands.length > 0);
    expect(r.lands[0]!.grade).toBe('stomp');
    expect(r.lands[0]!.switchLanding).toBe(true);
  });
});

describe('rails and boxes: snap-lock and balance', () => {
  const setup = (offsetX: number) => {
    const box = makeRail(7, 'box', v3(0, 0.3, -2), v3(0, 0.3, -12));
    const bus = new EventBus();
    const ev: string[] = [];
    bus.on('railLock', (e) => ev.push(`lock:${e.style}`));
    bus.on('railExit', (e) => ev.push(`exit:${e.distance.toFixed(0)}`));
    bus.on('bail', (e) => ev.push(`bail:${e.reason}`));
    const p = new SnowboardPhysics(new InclinedPlane(0), DEFAULT_PHYSICS, bus, new StaticRails([box]));
    p.reset(offsetX, 0, 0, -1, 6);
    return { p, ev, input: createInput() };
  };

  it('rides onto a box, locks into a 50-50 and holds balance to the end with active correction', () => {
    const { p, ev, input } = setup(0.15);
    run(p, input, 120 * 4, () => {
      const rc = p.state.rail;
      // Rider PD-balances with hip tilt.
      input.edge = rc ? Math.max(-1, Math.min(1, (rc.lean * 1.6 + rc.leanRate * 0.5))) : 0;
    }, () => ev.some((e) => e.startsWith('exit')) && p.state.grounded);
    expect(ev[0]).toBe('lock:fiftyFifty');
    expect(ev.some((e) => e.startsWith('exit'))).toBe(true);
    expect(p.state.crashed).toBe(false);
  });

  it('without correction an off-centre entry tips over and bails', () => {
    const { p, ev, input } = setup(0.3);
    run(p, input, 120 * 4);
    expect(ev).toContain('lock:fiftyFifty');
    expect(ev).toContain('bail:railBalance');
    expect(p.state.crashed).toBe(true);
  });

  it('approaching sideways (board across the rail) locks a boardslide', () => {
    const { p, ev, input } = setup(0.1);
    // Ollied in with the board pre-turned across the box, still travelling along -Z.
    p.state.forward.set(1, 0, 0);
    p.state.grounded = false;
    p.state.position.set(0.1, 0.5, -2.1);
    run(p, input, 30, () => { const rc = p.state.rail; input.edge = rc ? rc.lean * 1.6 + rc.leanRate * 0.5 : 0; });
    expect(ev[0]).toBe('lock:boardslide');
  });

  it('missing the capture radius rides past', () => {
    const { p, ev, input } = setup(1.2);
    run(p, input, 240);
    expect(ev).toEqual([]);
  });
});

describe('FeaturePlacer layout', () => {
  it('is deterministic, places every feature kind, and escalates with distance', () => {
    const a = new FeaturePlacer(5, 260, 90, true), b = new FeaturePlacer(5, 260, 90, true);
    expect(a.section(12)).toEqual(b.section(12));
    const kinds = new Set<string>();
    const early: number[] = [], late: number[] = [];
    for (let k = 1; k <= 80; k++) {
      for (const f of a.section(k)) {
        kinds.add(f.kind);
        if (f.kind === 'tabletop') (k < 10 ? early : late).push(f.height);
      }
    }
    expect([...kinds].sort()).toEqual([
      'bank', 'berm', 'box', 'catTrack', 'cliff', 'couloir', 'glade', 'halfpipe', 'hip', 'pillows', 'quarter', 'rail', 'rockBand',
      'roller', 'sideHit', 'spine', 'stepDown', 'stepUp', 'tabletop', 'whoops', 'windLip',
    ]);
    const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(avg(late)).toBeGreaterThan(avg(early) * 1.35);
    // Early sections never contain step-downs or rails.
    for (let k = 1; k < 3; k++) for (const f of a.section(k)) expect(['stepDown', 'rail']).not.toContain(f.kind);
  });

  it('jump anatomy: in-run, deck, knuckle, landing; step-down gap', () => {
    const p = new FeaturePlacer(1, 260, 90, true);
    const t = tabletop(3, 0);
    t.length = t.inRun + t.deck + t.landing;
    expect(p.jumpProfile(t, t.inRun * 0.5)).toBeCloseTo(0.75, 6);
    expect(p.jumpProfile(t, t.inRun + 1)).toBe(3);
    expect(p.jumpProfile(t, t.length - 0.01)).toBeLessThan(0.01);
    const sd: Feature = { ...t, kind: 'stepDown', deck: 8, knuckleHeight: 1.6, landing: 15 };
    expect(p.jumpProfile(sd, sd.inRun + 4)).toBe(0); // gap
    expect(p.jumpProfile(sd, sd.inRun + 8 + 2)).toBeCloseTo(1.6, 6); // knuckle
    expect(p.landingZone(sd, sd.inRun + 4)).toBe('gap');
    expect(p.landingZone(sd, sd.inRun + 8 + 2 + 6)).toBe('sweet');
  });
});

describe('pace', () => {
  it('a cruising board covers more ground than the forces say, and a jump stays the jump it was', () => {
    const ride = (rush: number) => {
      const r = rider(new InclinedPlane(0), 14, { ...ARCADE_PHYSICS, rush });
      run(r.p, r.input, 120);
      const z = r.p.state.position.z, v = r.p.speed;
      run(r.p, r.input, 60);
      const ground = z - r.p.state.position.z;
      r.input.pop = 1; r.p.step(r.input, DT); r.input.pop = 0;
      const from = r.p.state.position.z; let top = 0;
      run(r.p, r.input, 240, () => { top = Math.max(top, r.p.state.position.y); }, () => r.p.state.grounded);
      return { v, ground, top, jump: from - r.p.state.position.z };
    };
    const plain = ride(0), quick = ride(0.35);
    expect(quick.v).toBeCloseTo(plain.v, 1);
    expect(quick.ground / plain.ground).toBeGreaterThan(1.25);
    expect(quick.top).toBeCloseTo(plain.top, 2);
    expect(quick.jump / plain.jump).toBeLessThan(1.1);
  });
});

describe('natural rotation', () => {
  /** Wound up and popped off the flat; `each` sees every step in the air. */
  const thrown = (cfg: PhysicsConfig, set: (i: ReturnType<typeof createInput>) => void, each: (p: SnowboardPhysics, i: ReturnType<typeof createInput>, t: number) => void) => {
    const r = rider(new InclinedPlane(0), 5, cfg);
    set(r.input);
    r.input.pop = 1;
    r.p.step(r.input, DT);
    r.input.pop = 0;
    r.input.windup = 0;
    for (let t = DT; t < 3 && !r.p.state.grounded; t += DT) { each(r.p, r.input, t); r.p.step(r.input, DT); }
    return r;
  };
  const bare = { ...DEFAULT_PHYSICS, landingAssistWindow: 0, ollieHeight: 1.6 };

  it('a spin is taken up over a third of a second, never switched on; laid out it floats, tucked it whips', () => {
    let jolt = 0, prev = 0, early = 0, full = 0, laid = 0, tucked = 0;
    thrown(bare, (i) => { i.windup = 1; }, (p, i, t) => {
      if (t > 2 * DT) jolt = Math.max(jolt, Math.abs(p.spinRate - prev) / DT); // (it leaves the lip already turning)
      prev = p.spinRate;
      if (Math.abs(t - 0.05) < DT / 2) early = p.spinRate;
      if (Math.abs(t - 0.45) < DT / 2) { full = p.spinRate; i.style = -1; }
      if (Math.abs(t - 0.75) < DT / 2) { laid = p.spinRate; i.style = 1; }
      if (Math.abs(t - 1.05) < DT / 2) tucked = p.spinRate;
    });
    expect(full).toBeCloseTo(DEFAULT_PHYSICS.maxSpinRate, 0);
    expect(early).toBeLessThan(full * 0.5);
    expect(jolt).toBeLessThan(100); // rad/s^2: it used to be over 200
    expect(laid / full).toBeLessThan(0.75);
    expect(tucked / laid).toBeGreaterThan(1.3); // (still pulling in after 0.3 s)
  });

  it('a flip builds the same way and runs out on upright without a dead stop', () => {
    let jolt = 0, prev = 0, rate = 0, last = 0;
    const r = thrown({ ...bare, ollieHeight: 3 }, (i) => { i.flip = 1; }, (p, i, t) => {
      rate = (p.state.flipAngle - last) / DT; last = p.state.flipAngle;
      if (t > 2 * DT) jolt = Math.max(jolt, Math.abs(rate - prev) / DT);
      prev = rate;
      i.flip = p.state.flipAngle < 2 * Math.PI - 1.3 ? 1 : 0; // let go a good quarter turn early, as a rider opens up
    });
    expect(jolt).toBeLessThan(100);
    expect(r.bails).toEqual([]);
    expect(Math.round(r.lands[0]!.flip / (2 * Math.PI))).toBe(1);
    expect(Math.abs(r.lands[0]!.flip - 2 * Math.PI)).toBeLessThan(0.15);
  });

  it('held to the snow a spin is brought onto the line still turning, and the board skids the last of it out', () => {
    const r = thrown({ ...ARCADE_PHYSICS, ollieHeight: 1.6 }, (i) => { i.windup = 1; }, () => {});
    expect(r.bails).toEqual([]);
    expect(r.lands[0]!.misalignment).toBeLessThan(0.2);
    let most = 0;
    for (let i = 0; i < 100; i++) { r.p.step(r.input, DT); most = Math.max(most, Math.abs(r.p.skew)); }
    expect(most).toBeGreaterThan(0.01);
    expect(most).toBeLessThan(0.5);
    expect(r.p.skew).toBe(0);
  });
});
