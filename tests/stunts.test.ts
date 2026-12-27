import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { EventBus, type GameEvents, type LandingEvent } from '../src/core/EventBus';
import { DesktopController } from '../src/input/DesktopController';
import { PAD, type PadLike } from '../src/input/GamepadInput';
import { createInput } from '../src/physics/Biomechanics';
import { makeRail, StaticRails } from '../src/physics/Rails';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { SLAM_AT, Stunt, STUNTS, type StuntKind, stuntTime } from '../src/physics/Stunts';
import { FirstPersonRig } from '../src/render/FirstPersonRig';
import { stuntPoints } from '../src/score/Scoring';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TrickTracker } from '../src/training/TrickTracker';
import { InclinedPlane } from './helpers';

const DT = 1 / 120;

/** A pad and the keys on a slope with one long rail down it (`length` m), the rider coming onto it at 11 m/s. */
function rig(length = 70, way = 1, pitch = 10) {
  const axes = [0, 0, 0, 0], buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  const pad: PadLike = { axes, buttons, mapping: 'standard', connected: true };
  const h: Record<string, (e: unknown) => void> = {};
  const ctl = new DesktopController({ addEventListener: (t: string, f: never) => { h[t] = f; }, removeEventListener: () => {} } as unknown as Window);
  const keys = { used: false };
  ctl.pad.source = () => (keys.used ? null : pad);
  const bus = new EventBus<GameEvents>(), lands: LandingEvent[] = [], bails: string[] = [], said: string[] = [], slams: string[] = [];
  bus.on('land', (e) => lands.push({ ...e }));
  bus.on('bail', (e) => bails.push(e.reason));
  bus.on('railTrick', (e) => said.push(e.trick));
  bus.on('strapIn', (e) => slams.push(e.from));
  const drop = Math.tan(pitch * Math.PI / 180), at = (d: number) => new THREE.Vector3(0, -drop * d + 0.35 + Math.max(0, d - 6) / length * 0.9, -d); // (its far end stands a little higher: a real hop down)
  const physics = new SnowboardPhysics(new InclinedPlane(pitch, 'powder'), ARCADE_PHYSICS, bus, new StaticRails([makeRail(3, 'rail', at(6), at(6 + length))]));
  const tricks = new TrickTracker(bus as EventBus, new SlopeSpline({ seed: 1 }), null);
  ctl.pad.ride = physics;
  physics.reset(0, 0, 0, -way, 11 * way);
  physics.state.position.copy(at(5)); physics.state.position.y += 0.35;
  physics.state.velocity.set(0, 0, -11);
  physics.state.grounded = false;
  const input = createInput();
  const press = (i: number, on: boolean) => { buttons[i]!.pressed = on; buttons[i]!.value = on ? 1 : 0; };
  const stick = (x: number, y: number) => { axes[2] = x; axes[3] = y; };
  const down = (...codes: string[]) => { keys.used = true; for (const code of codes) h.keydown!({ code, preventDefault() {} }); };
  const up = (...codes: string[]) => { for (const code of codes) h.keyup!({ code }); };
  const go = (seconds: number, until?: () => boolean, each?: () => void) => {
    for (let i = 0; i < seconds * 120 && !physics.state.crashed && !until?.(); i++) { ctl.sample(DT, input); physics.step(input, DT); each?.(); }
  };
  go(2, () => !!physics.state.rail);
  expect(physics.state.rail).toBeTruthy();
  return { physics, input, press, stick, down, up, go, lands, bails, said, slams, tricks, ctl, st: physics.bindings.stunt };
}
type Rig = ReturnType<typeof rig>;
const feet = (r: Rig, on: boolean) => { r.press(PAD.LB, on); r.press(PAD.RB, on); };

describe('stunts on a rail', () => {
  for (const [kind, x, y] of [['Skyscraper', 0, 0], ['Lighthouse', 0, -1], ['Headliner', 0, 1], ['Whirlybird', 1, 0]] as const) {
    it(`pad: both bumpers${x || y ? ' and the right stick' : ''} = ${kind}, held to the end of the rail, back on the board by itself, landed and paid`, () => {
      const r = rig(45);
      feet(r, true); r.stick(x, y);
      r.go(2, () => r.st.to === kind && r.st.u === 1);
      expect(r.st.to).toBe(kind);
      r.go(8, () => r.lands.length > 0);
      expect(r.bails).toEqual([]);
      expect(r.slams).toEqual([kind]);
      expect(r.said).toContain(kind);
      expect(r.lands[0]!.grade).not.toBe('bail');
      expect(r.tricks.last!.trick).toContain(kind);
      expect(r.tricks.last!.points).toBeGreaterThan(stuntPoints(kind, 0.3, false) * 0.5);
    });
  }

  it('one bumper is a squat on the other leg; let go, both feet are back in', () => {
    for (const [b, foot] of [[PAD.LB, 0], [PAD.RB, 1]] as const) {
      const r = rig();
      r.press(b, true); r.go(0.8);
      expect([r.st.to, r.st.foot]).toEqual(['Flamingo', foot]);
      expect([r.physics.bindings.front, r.physics.bindings.back]).toEqual(foot === 0 ? [1, 0] : [0, 1]);
      r.press(b, false); r.go(1);
      expect(r.st.active).toBe(false);
      expect(r.physics.bindings.strapped).toBe(true);
      expect(r.physics.state.rail).toBeTruthy();
    }
  });

  it('keys: F is the handstand, then W, S and D pick the others and nothing else moves', () => {
    const r = rig(90);
    r.down('KeyF'); r.go(0.9);
    expect(r.st.to).toBe('Skyscraper');
    r.down('KeyW'); r.go(1); expect(r.st.to).toBe('Lighthouse');
    r.up('KeyW'); r.go(1); expect(r.st.to).toBe('Skyscraper');
    r.down('KeyS'); r.go(1); expect(r.st.to).toBe('Headliner');
    r.up('KeyS'); r.up('KeyF'); r.go(1.2);
    expect(r.st.active).toBe(false);
    expect(r.bails).toEqual([]);
  });

  it('touch: either foot key takes both feet out, and the left stick picks too', () => {
    const r = rig();
    r.ctl.pad.eitherFoot = true;
    r.press(PAD.LB, true); r.go(1);
    expect(r.st.to).toBe('Skyscraper');
    const held = r.ctl.pad.source()!.axes as number[];
    held[1] = -1; r.go(1);
    expect(r.st.to).toBe('Lighthouse');
  });

  it('riding switch the same stick gives the same stunt, mirrored', () => {
    const r = rig(70, -1);
    feet(r, true); r.stick(0, 1); r.go(1.5);
    expect(r.st.to).toBe('Headliner');
    expect(r.st.tail).toBe(true);
  });

  it('a jump off the rail in the middle of a handstand still comes down on the board', () => {
    const r = rig(18);
    feet(r, true);
    r.go(6, () => r.lands.length > 0);
    expect(r.bails).toEqual([]);
  });

  it('a rail too short for a handstand and back is ridden as before', () => {
    const r = rig(7);
    feet(r, true);
    let big = false;
    r.go(3, () => r.lands.length > 0, () => { big ||= r.st.big; });
    expect(big).toBe(false);
    expect(r.bails).toEqual([]);
  });
});

describe('the board guitar in the air', () => {
  for (const way of [1, -1]) it(`both feet and the right stick down${way < 0 ? ', riding switch' : ''}: played, slammed on, landed and paid`, () => {
    const r = rig(20, way, 24), s = r.physics.state;
    r.press(PAD.LB, true); r.go(0.1); r.press(PAD.LB, false); // (the pad is in hand)
    r.go(4, () => s.grounded);
    r.lands.length = r.slams.length = 0;
    s.position.y += 14; s.grounded = false;
    r.go(0.1);
    feet(r, true); r.stick(0, 1);
    r.go(5, () => r.lands.length > 0);
    expect(r.bails).toEqual([]);
    expect(r.slams).toEqual(['Headliner']);
    expect(r.lands[0]!.superKind).toBe('Headliner');
  });

  it('held into the snow it is over in time by itself; let go early it is over sooner', () => {
    const st = new Stunt();
    let slam = NaN;
    for (let t = 0; t < 2.2; t += DT) { st.step('Headliner', 2.2 - t, DT); if (st.slam) slam = t; }
    expect(slam).toBeGreaterThan(1);
    expect(slam).toBeLessThan(2.2);
    expect(st.active).toBe(false);
  });
});

describe('stunts in own eyes', () => {
  const AHEAD = new THREE.Vector3(0, 0, -1), UP = new THREE.Vector3(0, 1, 0);
  /** Into `kind` from riding, held, and back; every frame handed to `each` with what the eyes have. */
  function play(kind: StuntKind, each: (o: { st: Stunt; rig: FirstPersonRig; eyeUp: number; t: number }) => void) {
    const rig = new FirstPersonRig(new THREE.PerspectiveCamera(75)), st = new Stunt(), pos = new THREE.Vector3(3, 40, -7), dt = 1 / 60;
    const off = { front: 0, back: 0, board: 0, look: '' as const, stunt: st };
    for (let i = 0; i < 260; i++) {
      const t = i * dt;
      if (i > 40) st.step(t < 2.4 ? kind : '', 99, dt);
      if (st.slam) rig.thump();
      rig.update(dt, pos, AHEAD, UP, AHEAD, 0, 0, 0, false, 12);
      rig.updatePov(dt, AHEAD, false, 0, '', off);
      rig.root.updateMatrixWorld(true);
      each({ st, rig, eyeUp: rig.camera.getWorldPosition(new THREE.Vector3()).y - pos.y, t });
    }
  }
  const eye = (rig: FirstPersonRig, o: THREE.Object3D) => rig.camera.worldToLocal(o.getWorldPosition(new THREE.Vector3()));

  it('a handstand sinks the eyes to the board, level, with both gloves planted on it in the picture', () => {
    let seen = false;
    play('Skyscraper', ({ st, rig, eyeUp }) => {
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rig.camera.getWorldQuaternion(new THREE.Quaternion()));
      expect(up.y).toBeGreaterThan(0.6); // (never upside down)
      if (st.to !== 'Skyscraper' || st.held < 0.4) return;
      seen = true;
      expect(eyeUp).toBeLessThan(0.5);
      for (const g of rig.pov.gloves) {
        const e = eye(rig, g);
        expect(e.z).toBeLessThan(-0.15);
        expect(Math.abs(e.x / e.z)).toBeLessThan(1);
        expect(g.getWorldPosition(new THREE.Vector3()).y - 40).toBeLessThan(0.22);
      }
    });
    expect(seen).toBe(true);
  });

  it('the guitar hangs in front of the chest with both hands on it', () => {
    let seen = false;
    play('Headliner', ({ st, rig }) => {
      if (st.to !== 'Headliner' || st.held < 0.3) return;
      seen = true;
      const b = eye(rig, rig.board);
      expect(b.z).toBeLessThan(-0.3);
      expect(b.y).toBeGreaterThan(-0.6);
      for (const g of rig.pov.gloves) expect(eye(rig, g).distanceTo(b)).toBeLessThan(0.7);
    });
    expect(seen).toBe(true);
  });

  for (const kind of STUNTS.filter(Boolean)) it(`${kind}: nothing jumps from one frame to the next, and it all ends as it began`, () => {
    let last: THREE.Vector3[] | null = null, start: THREE.Vector3[] = [], worst = 0, what = '';
    play(kind, ({ rig, st, t }) => {
      const now = [rig.board.getWorldPosition(new THREE.Vector3()), rig.camera.getWorldPosition(new THREE.Vector3()), ...rig.pov.gloves.map((g) => g.getWorldPosition(new THREE.Vector3()))];
      if (last && t > 0.5) now.forEach((p, i) => { const d = p.distanceTo(last![i]!); if (d > worst) { worst = d; what = `${['board', 'eyes', 'hand 0', 'hand 1'][i]} ${st.from}>${st.to} ${st.u.toFixed(2)}`; } });
      last = now;
      if (Math.abs(t - 0.6) < 0.009) start = now;
    });
    expect(worst, what).toBeLessThan(0.34); // (the slam itself is 20 m/s)
    expect(last![0]!.distanceTo(start[0]!)).toBeLessThan(0.02);
    expect(last![1]!.distanceTo(start[1]!)).toBeLessThan(0.03);
  });
});

it('the slam comes before the end of the move, and every way back is quick', () => {
  for (const k of STUNTS) if (k) expect(stuntTime(k, '') * SLAM_AT).toBeLessThan(0.75);
});
