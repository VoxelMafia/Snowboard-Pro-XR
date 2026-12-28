import { describe, expect, it } from 'vitest';
import { EventBus, type LandingEvent } from '../src/core/EventBus';
import { DesktopController } from '../src/input/DesktopController';
import { PAD, type PadLike } from '../src/input/GamepadInput';
import { HINTS, HintPlan, onPad, ORDER, type HintRide } from '../src/input/RideHints';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { InclinedPlane } from './helpers';

const DT = 1 / 120, DEG = Math.PI / 180;

/** Keys and mouse buttons on a plain slope. */
function rig(sw = false, pitch = 14) {
  const h: Record<string, (e: unknown) => void> = {};
  const ctl = new DesktopController({ addEventListener: (t: string, f: never) => { h[t] = f; }, removeEventListener: () => {} } as unknown as Window);
  const bus = new EventBus(), lands: LandingEvent[] = [], bails: string[] = [];
  bus.on('land', (e) => lands.push({ ...e }));
  bus.on('bail', (e) => bails.push(e.reason));
  const physics = new SnowboardPhysics(new InclinedPlane(pitch), ARCADE_PHYSICS, bus);
  ctl.pad.ride = physics;
  ctl.pad.source = () => null;
  physics.reset(0, 0, 0, sw ? 1 : -1, sw ? -12 : 12);
  const input = createInput(), kinds = new Set<string>(), supers = new Set<string>();
  const down = (...codes: string[]) => { for (const code of codes) h.keydown!({ code, preventDefault() {} }); };
  const up = (...codes: string[]) => { for (const code of codes) h.keyup!({ code }); };
  const mouse = (button: number, on: boolean) => h[on ? 'mousedown' : 'mouseup']!({ button, target: { tagName: 'CANVAS' } });
  const step = (seconds: number) => {
    for (let i = 0; i < seconds * 120; i++) {
      if (!physics.state.crashed) ctl.sample(DT, input);
      physics.step(input, DT);
      if (physics.state.grabKind) kinds.add(physics.state.grabKind);
      const k = (physics as unknown as { bindings: { kind: string } }).bindings.kind;
      if (k) supers.add(k);
    }
  };
  /** Up in a long air. */
  const fly = (up = 8) => { physics.state.velocity.y += 9; physics.state.position.y += up; step(0.2); };
  const land = () => { for (let i = 0; i < 800 && !physics.state.grounded && !physics.state.crashed; i++) step(DT); };
  return { h, ctl, physics, input, down, up, mouse, step, fly, land, lands, bails, kinds, supers };
}
type Rig = ReturnType<typeof rig>;
const line = (r: Rig) => Math.atan2(-r.physics.state.velocity.x, -r.physics.state.velocity.z) / DEG;
const spin = (r: Rig) => r.physics.state.spinAngle / DEG, flip = (r: Rig) => r.physics.state.flipAngle / DEG * (r.physics.state.switchStance ? -1 : 1);

describe('setting off from the standing start', () => {
  const stand = (): Rig => { const r = rig(); r.physics.resetEdgeHold(0, 0, 0, -1); r.step(0.5); expect(r.physics.state.holding).toBe(true); return r; };
  const off = (r: Rig): boolean => { r.step(1); return !r.physics.state.holding; };

  it('any short tap is enough: W, S, the arrows, Space', () => {
    for (const key of ['KeyW', 'ArrowUp', 'KeyS', 'ArrowDown', 'Space']) for (const seconds of [0, 0.02, 0.12, 0.3]) {
      const r = stand();
      r.down(key); if (seconds) r.step(seconds); r.up(key);
      expect(off(r), `${key} for ${seconds} s`).toBe(true);
      expect(r.physics.state.switchStance).toBe(key === 'KeyS' || key === 'ArrowDown');
      expect(r.physics.speed).toBeGreaterThan(1);
    }
  });

  it('and a flick of the stick, or A', () => {
    for (const [axis, button] of [[-1, 0], [1, 0], [0, 1]] as const) {
      const r = stand(), axes = [0, 0, 0, 0], buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
      r.ctl.pad.source = () => ({ axes, buttons, mapping: 'standard', connected: true });
      r.step(0.1);
      axes[1] = axis; buttons[PAD.A] = { pressed: button > 0, value: button }; r.step(0.05);
      axes[1] = 0; buttons[PAD.A] = { pressed: false, value: 0 };
      expect(off(r)).toBe(true);
      expect(r.physics.state.switchStance).toBe(axis > 0);
    }
  });

  it('nothing else sets off: no key, a steering key, a small push of the stick, a W held on from before, a tap long ago', () => {
    expect(off(stand())).toBe(false);
    const side = stand(); side.down('KeyA'); side.step(0.1); side.up('KeyA'); expect(off(side)).toBe(false);
    const small = stand(); small.ctl.pad.source = () => ({ axes: [0, -0.3, 0, 0], buttons: [], mapping: 'standard', connected: true }); small.step(0.1); small.ctl.pad.source = () => null; expect(off(small)).toBe(false);
    const on = rig(); on.down('KeyW'); on.step(0.5); on.physics.resetEdgeHold(0, 0, 0, -1); on.step(0.1); on.up('KeyW'); expect(off(on)).toBe(false);
    const old = stand(), now = performance.now; old.down('KeyW'); old.up('KeyW'); performance.now = () => now.call(performance) + 1000;
    try { expect(off(old)).toBe(false); } finally { performance.now = now; }
  });

  it('a key tapped between two steps is down for one step only, and never for who asks whether it is held', () => {
    const r = stand();
    r.down('KeyR'); expect(r.ctl.isDown('KeyR')).toBe(true);
    r.up('KeyR'); expect(r.ctl.isDown('KeyR')).toBe(false);
    r.down('KeyR'); expect(r.ctl.isDown('KeyR')).toBe(true); r.step(0.1); expect(r.ctl.isDown('KeyR')).toBe(true); r.up('KeyR'); expect(r.ctl.isDown('KeyR')).toBe(false);
  });
});

describe('keys', () => {
  it('A turns left and D right, on the letters and the arrows, regular and switch', () => {
    for (const sw of [false, true]) for (const [k, s] of [['KeyA', 1], ['ArrowLeft', 1], ['KeyD', -1], ['ArrowRight', -1]] as const) {
      const r = rig(sw);
      r.down(k); r.step(0.8);
      expect(line(r) * s).toBeGreaterThan(20);
      expect(r.bails).toEqual([]);
    }
  });

  it('a tap is a small correction, and W held all the time does not take the turn away', () => {
    const tap = rig(); tap.down('KeyD'); tap.step(0.12); tap.up('KeyD'); tap.step(0.7);
    const hold = rig(); hold.down('KeyD'); hold.step(0.82);
    const lean = rig(); lean.down('KeyW'); lean.step(0.3); lean.down('KeyD'); lean.step(0.82);
    console.info(`keys turn: tap ${line(tap).toFixed(0)} deg, held 0.8 s ${line(hold).toFixed(0)}, with W ${line(lean).toFixed(0)}`);
    expect(Math.abs(line(tap))).toBeLessThan(Math.abs(line(hold)) * 0.45);
    expect(Math.abs(line(tap))).toBeGreaterThan(1);
    expect(Math.abs(line(lean))).toBeGreaterThan(Math.abs(line(hold)) * 0.75);
  });

  it('in the air A spins left, D right, W flips forward, S back, the same on screen riding switch', () => {
    for (const sw of [false, true]) {
      const go = (k: string) => { const r = rig(sw); r.fly(25); r.down(k); r.step(0.6); return r; };
      expect(spin(go('KeyA'))).toBeGreaterThan(60);
      expect(spin(go('KeyD'))).toBeLessThan(-60);
      expect(flip(go('KeyS'))).toBeGreaterThan(60);
      expect(flip(go('KeyW'))).toBeLessThan(-60);
      const cork = go('KeyS'); cork.down('KeyA'); cork.step(0.5);
      expect(spin(cork)).toBeGreaterThan(30);
      expect(flip(cork)).toBeGreaterThan(60);
    }
  });

  it('W or a turn held over a hop out of habit throws nothing', () => {
    const r = rig();
    r.down('KeyW'); r.step(1); r.down('Space'); r.step(0.4); r.up('Space'); r.step(0.4);
    expect(r.physics.state.grounded).toBe(false);
    expect(Math.abs(flip(r))).toBeLessThan(5);
    r.land();
    expect(r.bails).toEqual([]);
  });

  it('Space held longer jumps higher; a side key held in the crouch spins off the snow, a short press there still steers', () => {
    const jump = (t: number) => { const r = rig(); r.down('Space'); r.step(t); r.up('Space'); let top = 0; for (let i = 0; i < 90; i++) { r.step(DT); top = Math.max(top, r.physics.state.velocity.y); } return top; };
    expect(jump(0.5)).toBeGreaterThan(jump(0.08));
    const r = rig();
    r.down('Space'); r.step(0.1); r.down('KeyD'); r.step(0.6); r.up('Space'); r.step(0.45);
    expect(spin(r)).toBeLessThan(-60);
    const s = rig();
    s.down('Space'); s.step(0.1); s.down('KeyD'); s.step(0.12);
    expect(Math.abs(s.input.windup)).toBeLessThan(0.05);
    expect(Math.abs(s.input.edge)).toBeGreaterThan(0.1);
  });

  it('E and the right mouse button are an Indy, every other grab is a direction away, and none of them turns the rider', () => {
    const all = new Set<string>();
    for (const keys of [[], ['KeyD'], ['KeyA'], ['KeyW'], ['KeyS'], ['KeyW', 'KeyD'], ['KeyW', 'KeyA'], ['KeyS', 'KeyA']]) for (const button of [false, true]) {
      const r = rig(); r.fly();
      if (button) r.mouse(2, true); else r.down('KeyE');
      r.step(0.05); r.down(...keys); r.step(0.5);
      all.add(r.physics.state.grabKind);
      expect(Math.abs(spin(r)) + Math.abs(flip(r))).toBeLessThan(5);
      r.land(); r.step(0.3);
      expect(r.bails).toEqual([]);
    }
    console.info(`keys grabs: ${[...all].join(', ')}`);
    for (const g of ['Indy', 'Mute', 'Method', 'Nose grab', 'Tail grab', 'Japan', 'Crail', 'Stalefish']) expect([...all]).toContain(g);
  });

  it('a spin or flip goes on through a grab and a foot off; the other cluster picks the grab meanwhile', () => {
    const r = rig(); r.fly();
    r.down('KeyD'); r.step(0.3); r.down('KeyE'); r.step(0.2);
    const a = spin(r);
    r.down('ArrowUp'); r.step(0.3);
    expect(r.physics.state.grabKind).toBe('Nose grab');
    expect(spin(r)).toBeLessThan(a - 40);
    expect(Math.abs(flip(r))).toBeLessThan(5);
    const f = rig(); f.fly();
    f.down('KeyS'); f.step(0.3); const b = flip(f);
    f.down('KeyF'); f.step(0.4);
    expect(flip(f)).toBeGreaterThan(b + 40);
    expect(f.supers).toContain('No-foot');
  });

  it('F is a no-footer, and its family is one key further', () => {
    const go = (...keys: string[][]) => { const r = rig(); r.fly(25); for (const k of keys) { r.down(...k); r.step(0.05); } r.step(0.7); return r; };
    const now = (r: Rig) => (r.physics as unknown as { bindings: { kind: string } }).bindings.kind;
    expect(now(go(['KeyF']))).toBe('No-foot');
    expect(now(go(['KeyF'], ['Space']))).toBe('Board-off');
    expect(now(go(['KeyE'], ['KeyW'], ['KeyF']))).toBe('Superman');
    expect(now(go(['KeyF'], ['KeyW']))).toBe('Can-can');
    expect(now(go(['KeyF'], ['KeyS']))).toBe('One-foot');
    // Held right down to the snow: the feet are back in time, and the landing is as good as with nothing held.
    for (const keys of [['KeyF'], ['KeyF', 'Space'], ['KeyE', 'KeyW', 'KeyF']]) for (const height of [4, 8]) {
      const r = rig(); r.fly(height); r.down(...keys); r.land(); r.step(0.5);
      expect(r.bails).toEqual([]);
      if (height === 4) expect(r.lands.at(-1)!.grade).toBe('stomp');
    }
  });

  it('Q brakes: a tap checks the speed, held it stops, with A or the mouse look on as well', () => {
    const v = (f: (r: Rig) => void) => { const r = rig(); f(r); expect(r.bails).toEqual([]); return r.physics.speed; };
    const free = v((r) => r.step(1)), tap = v((r) => { r.down('KeyQ'); r.step(0.25); r.up('KeyQ'); r.step(0.75); });
    expect(tap).toBeLessThan(free * 0.95);
    expect(tap).toBeGreaterThan(4);
    expect(v((r) => { r.down('KeyQ'); r.step(4); })).toBeLessThan(0.5);
    expect(v((r) => { r.down('KeyA'); r.step(0.3); r.down('KeyQ'); r.step(4); })).toBeLessThan(1.5);
    expect(v((r) => { r.ctl.setGaze({ gazeYaw: 40 * DEG, travelYaw: 0, boardYaw: 0, forwardSign: 1, slip: 0, lateralSpeed: 0, speed: 10 }); r.down('KeyQ'); r.step(4); })).toBeLessThan(0.5);
  });

  it('E with a direction butters on the snow, and carving goes on after it', () => {
    const r = rig();
    r.down('KeyE', 'KeyS'); r.step(0.5);
    expect(Math.abs(r.input.foreAft)).toBeGreaterThan(0.8);
    r.up('KeyE'); r.up('KeyS'); r.step(0.5); r.down('KeyD'); r.step(0.8);
    expect(line(r)).toBeLessThan(-10);
    expect(r.bails).toEqual([]);
  });

  it('a steering key has the turn to itself, and keys and pad take over from each other', () => {
    const r = rig();
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes = [0, 0, 0, 0];
    const pad: PadLike = { axes, buttons, mapping: 'standard', connected: true };
    r.ctl.pad.source = () => pad;
    axes[0] = -1; r.step(0.3); axes[0] = 0; r.step(0.5);
    expect(r.ctl.pad.engaged).toBe(true);
    r.down('KeyD'); r.step(0.5);
    expect(r.ctl.pad.engaged).toBe(false);
    r.up('KeyD'); r.fly(); r.down('KeyS'); r.step(0.5);
    expect(flip(r)).toBeGreaterThan(40);
    buttons[PAD.LT]!.value = 1; r.step(0.05);
    expect(r.ctl.pad.engaged).toBe(true);
  });

  it('nothing sticks when the window loses the keyboard', () => {
    const r = rig();
    r.down('KeyD', 'Space'); r.step(0.2); r.h.blur!({}); r.step(0.5);
    expect(r.ctl.isDown('KeyD')).toBe(false);
    expect(r.input.compression).toBe(0);
  });
});

describe('first-ride hints', () => {
  const still: HintRide = { calm: true, steered: false, jumped: false, turned: false, grabbed: false, braked: false };
  const store = () => { const m = new Map<string, string>(); return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } }; };
  it('one at a time, each gone for good once its key was used, silent in the air', () => {
    const s = store(), p = new HintPlan(s);
    expect(p.step(1, still)).toBe(0);
    expect(p.step(1, { ...still, steered: true })).toBe(1);
    expect(p.step(1, { ...still, calm: false })).toBe(-1);
    expect(p.step(1, { ...still, grabbed: true })).toBe(1); // found out early: its turn never comes
    p.step(1, { ...still, jumped: true });
    expect(new HintPlan(s).step(1, still)).toBe(2); // the next visit goes on from there
    p.step(1, { ...still, turned: true });
    expect(p.step(1, { ...still, braked: true })).toBe(-1);
    expect(new HintPlan(s).done).toBe(true);
  });
  it('who learned to spin in the air is told once more how it is thrown, and nothing else', () => {
    const s = store();
    s.set('sbx.keyHints', '31,0');
    const p = new HintPlan(s);
    expect(p.step(1, still)).toBe(2);
    p.step(1, { ...still, turned: true });
    expect(new HintPlan(s).done).toBe(true);
  });
  it('one nobody follows makes way for the next, and after three visits there are none', () => {
    const s = store();
    for (let visit = 0; visit < 3; visit++) {
      const p = new HintPlan(s), seen = new Set<number>();
      for (let t = 0; t < 120; t++) seen.add(p.step(1, still));
      expect([...seen].filter((i) => i >= 0)).toEqual([0, 1, 2, 3, 4]);
      expect(p.step(1, still)).toBe(-1);
    }
    expect(new HintPlan(s).done).toBe(true);
  });
  it('each hand learns on its own: the pad is still new to someone who knows the keys', () => {
    const s = store();
    new HintPlan(s).step(1, { ...still, steered: true, jumped: true });
    expect(new HintPlan(s).step(1, still)).toBe(2);
    expect(new HintPlan(s, 'sbx.padHints').step(1, still)).toBe(0);
    for (const hand of ['keys', 'pad', 'touch'] as const) for (const d of ORDER) expect(HINTS[hand][d], `${hand} ${d}`).toMatch(/\S/);
  });
  it('a PlayStation pad hears its own names', () => {
    expect(onPad('LT', 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe('L2');
    expect(onPad('LT', 'Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('LT');
    expect(onPad('A')).toBe('A');
  });
});
