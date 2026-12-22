import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { Autopilot } from '../src/input/Autopilot';
import { AutoPop } from '../src/input/AutoPop';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, SPAWN_L, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { DreamCamera, Screensaver } from '../src/flow/Screensaver';

describe('dream line', () => {
  it('rides behind the menu at once; left alone the menu fades, and a touch only brings it back', () => {
    const s = new Screensaver(10);
    expect(s.update(0.1, false)).toBe(null); // not at the start: it waits
    expect(s.update(0.1, true)).toBe('start');
    expect(s.on).toBe(true);
    expect(s.film).toBe(false);
    expect(s.input()).toBe(false); // a press on the menu goes to the menu
    expect(s.update(9, true)).toBe(null);
    expect(s.film).toBe(false);
    s.update(2, true, false); // a page is being read
    expect(s.film).toBe(false);
    s.update(0.1, true);
    expect(s.film).toBe(true);
    expect(s.input()).toBe(true);
    expect(s.film).toBe(false);
    expect(s.update(0.016, true)).toBe(null); // and the ride goes on
    expect(s.on).toBe(true);
  });

  it('Play ends it once, and 0 turns it off', () => {
    const s = new Screensaver(10);
    expect(s.end()).toBe(false);
    s.update(0.1, true);
    expect(s.end()).toBe(true);
    expect(s.on).toBe(false);
    expect(s.update(0.016, false)).toBe(null); // no second stop
    expect(new Screensaver(0).update(1e6, true)).toBe(null);
  });

  it('the pad button that ended the film is not a menu press until it is let go', () => {
    const s = new Screensaver(1);
    s.update(0.1, true);
    s.update(2, true);
    s.pad(true);
    expect(s.film).toBe(false);
    expect(s.padQuiet).toBe(true);
    s.pad(true);
    expect(s.padQuiet).toBe(true);
    s.pad(false);
    expect(s.padQuiet).toBe(false);
  });

  it('ends when it may not go on (into the headset, into a room)', () => {
    const s = new Screensaver(1);
    s.update(0.1, true);
    s.update(2, true);
    expect(s.update(0.016, false)).toBe('stop');
    expect(s.film).toBe(false);
  });

  it('the camera flies between shots and goes back to where it was', () => {
    const cam = { cfg: { distance: 3.3, height: 1.6, lookAhead: 13, fov: 66 }, orbitBias: 0, resets: 0, reset() { this.resets++; } };
    const d = new DreamCamera();
    d.begin(cam);
    let moved = false, sides = false;
    for (let i = 0; i < 60 * 70; i++) {
      d.update(1 / 60, cam, false);
      moved ||= cam.cfg.distance > 15;
      sides ||= Math.abs(cam.orbitBias) > 1;
      expect(Number.isFinite(cam.cfg.fov + cam.cfg.height + cam.orbitBias)).toBe(true);
    }
    expect(moved && sides).toBe(true);
    d.end(cam);
    expect(cam.cfg).toEqual({ distance: 3.3, height: 1.6, lookAhead: 13, fov: 66 });
    expect(cam.orbitBias).toBe(0);
    expect(cam.resets).toBe(1);
  });

  it('the scripted rider rides its line from the summit with grabs and spins, and seldom falls', () => {
    const seed = 1337;
    const spline = new SlopeSpline({ seed });
    const features = new FeaturePlacer(seed);
    const terrain = new ChunkGenerator(spline, { seed, decorate: features.decorate, surfaceAt: (s, l) => features.surfaceAt(s, l), lipAt: (s, l) => features.lipAt(s, l), depthAt: (s, l) => features.snowDepth(s, l) });
    const bus = new EventBus();
    const physics = new SnowboardPhysics(terrain, ARCADE_PHYSICS, bus, features, features);
    const input = createInput();
    const pilot = new Autopilot(physics, spline, features);
    pilot.stylish = true;
    pilot.targetSpeed = 16;
    const autoPop = new AutoPop();
    const w = new Float64Array(2), loc = new Float64Array(2);
    spline.toWorldXZ(SPAWN_S, SPAWN_L, w);
    const h = spline.heading(SPAWN_S);
    physics.resetEdgeHold(w[0]!, w[1]!, Math.sin(h), -Math.cos(h));
    const grabs = new Set<string>();
    let bails = 0, spins = 0, down = 0, airs = 0;
    bus.on('land', (e) => { if (e.airTime > 0.5) airs++; if (Math.abs(e.rotation) > 2.6) spins++; if (e.grabKind) grabs.add(e.grabKind); });
    bus.on('bail', () => bails++);
    const dt = 1 / 120;
    for (let i = 0; i < 150 * 120; i++) {
      const st = physics.state;
      if (st.crashed) {
        down += dt;
        if (down > 2.5) {
          down = 0;
          spline.project(st.position.x, st.position.z, SPAWN_S, loc);
          const hh = spline.heading(Math.max(0, loc[0]!));
          physics.getUp(st.position.x, st.position.z, Math.sin(hh), -Math.cos(hh), 6);
        }
      } else {
        pilot.sample(dt, input);
        autoPop.apply(dt, st, terrain, input);
      }
      physics.step(input, dt);
      expect(Number.isFinite(st.position.x + st.position.y + st.position.z)).toBe(true);
    }
    spline.project(physics.state.position.x, physics.state.position.z, SPAWN_S, loc);
    expect(loc[0]! - SPAWN_S).toBeGreaterThan(2000);
    expect(airs).toBeGreaterThan(5);
    expect(spins).toBeGreaterThan(3);
    expect(grabs.size).toBeGreaterThan(2);
    expect(bails).toBeLessThan(4);
  }, 120000);
});
