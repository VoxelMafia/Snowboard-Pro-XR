import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { EventBus } from '../src/core/EventBus';
import { computeSoundMix, SoundSystem, type RideAudioState } from '../src/audio/SoundSystem';
import { landingMix, railMix, type LandingMix, type RailMix } from '../src/audio/Contact';
import { weave } from '../src/audio/weave';
import { FirstPersonRig } from '../src/render/FirstPersonRig';

const baseState: RideAudioState = {
  speed: 14,
  grounded: true,
  holding: false,
  crashed: false,
  crashSlideSpeed: 0,
  runOver: false,
  edgeAngle: 0.05,
  slipAngle: 0.02,
  carving: false,
  surface: 'groomer',
  chatter: 0,
  wobble: 0,
  rail: null,
  veil: 0,
};

describe('SoundSystem acoustic mix', () => {
  it('stays near-silent on snow stems while holding at the summit lip, with a faint summit breeze', () => {
    const mix = computeSoundMix({ ...baseState, speed: 0, holding: true });
    expect(mix.glideGain).toBe(0);
    expect(mix.carveGain).toBe(0);
    expect(mix.powderGain).toBe(0);
    expect(mix.windGain).toBeGreaterThan(0.01);
    expect(mix.windGain).toBeLessThan(0.08);
  });

  it('drives crisp edge bite and directional stereo pan during a locked groomer carve', () => {
    const flat = computeSoundMix(baseState);
    const toeCarve = computeSoundMix({ ...baseState, edgeAngle: 0.72, carving: true, speed: 18 });
    const heelCarve = computeSoundMix({ ...baseState, edgeAngle: -0.72, carving: true, speed: 18 });
    expect(toeCarve.carveGain).toBeGreaterThan(flat.carveGain * 4);
    expect(toeCarve.carvePan).toBeGreaterThan(0.15);
    expect(heelCarve.carvePan).toBeLessThan(-0.15);
  });

  it('shifts acoustic character from hardpack glide to deep surf whoosh in powder', () => {
    const groomer = computeSoundMix({ ...baseState, surface: 'groomer', edgeAngle: 0.5, carving: true });
    const powder = computeSoundMix({ ...baseState, surface: 'powder', edgeAngle: 0.5, carving: true });
    expect(powder.powderGain).toBeGreaterThan(0.35);
    expect(groomer.powderGain).toBe(0);
    expect(groomer.carveCutoff).toBeGreaterThan(powder.carveCutoff);
  });

  it('cuts snow stems cleanly in the air while opening up alpine wind rush', () => {
    const ground = computeSoundMix({ ...baseState, speed: 18 });
    const air = computeSoundMix({ ...baseState, grounded: false, speed: 18 });
    expect(air.glideGain).toBe(0);
    expect(air.carveGain).toBe(0);
    expect(air.powderGain).toBe(0);
    expect(air.crudGain).toBe(0);
    expect(air.windGain).toBeGreaterThan(ground.windGain);
  });

  it('raises crud chatter over chopped snow and instantiates safely in headless Node', () => {
    const smooth = computeSoundMix({ ...baseState, surface: 'groomer', chatter: 0 });
    const chopped = computeSoundMix({ ...baseState, surface: 'crud', chatter: 0.75, wobble: 0.3 });
    expect(chopped.crudGain).toBeGreaterThan(smooth.crudGain + 0.25);

    const bus = new EventBus();
    const sound = new SoundSystem(bus);
    expect(sound.state).toBe('standby');
    sound.update(baseState);
  });

  it('steel sings and scrapes, louder and higher with speed; wood does neither; off the rail it is quiet', () => {
    const mix = (s: Partial<RideAudioState>): RailMix => railMix({ ...baseState, grounded: false, rail: 'rail', railSurface: 'metal', ...s }, {} as RailMix);
    const slow = mix({ railSpeed: 4 }), fast = mix({ railSpeed: 18 }), across = mix({ railSpeed: 18, railAcross: 1 }), wood = mix({ railSpeed: 18, railSurface: 'wood' });
    expect(fast.scrape).toBeGreaterThan(slow.scrape * 1.5);
    expect(fast.rate).toBeGreaterThan(slow.rate);
    expect(across.ring).toBeGreaterThan(fast.ring);
    expect(mix({ railSpeed: -18 }).scrape).toBe(fast.scrape); // (against the way the rail was laid)
    expect([wood.scrape, wood.ring]).toEqual([0, 0]);
    expect(wood.wood).toBeGreaterThan(0.4);
    for (const off of [mix({ rail: null }), mix({ crashed: true }), mix({ runOver: true })]) expect(off.scrape + off.ring + off.wood).toBe(0);
  });

  it('a landing sounds like the snow it is in, and harder the harder it is', () => {
    const land = (surface: RideAudioState['surface'], impact: number, air: number): LandingMix => landingMix(surface, impact, air, false, {} as LandingMix);
    expect(land('powder', 3, 1).firm).toBe(0);
    expect(land('ice', 3, 1).powder).toBe(0);
    expect(land('powder', 8, 1).powder).toBeGreaterThan(land('powder', 1, 0.3).powder);
    expect(land('powder', 0.5, 0.3).big).toBe(0);
    expect(land('powder', 9, 2).big).toBeGreaterThan(0.5);
    // Down a steep slope the snow is hardly hit at all: after a long flight it is heard all the same.
    expect(land('powder', 0.5, 2).powder).toBeGreaterThan(0.7);
  });

  it('weaves a short clip into a long even loop without a seam', () => {
    // Three seconds of noise that swells: loud at its end, quiet at its start.
    const rate = 8000, clip = new Float32Array(3 * rate);
    let dice = 1;
    for (let i = 0; i < clip.length; i++) { dice = (dice * 16807) % 2147483647; clip[i] = (dice / 1073741823.5 - 1) * (0.05 + (0.3 * i) / clip.length); }
    const loop = weave(clip, rate)!, other = weave(clip, rate, 0.29)!;
    expect(loop.length / rate).toBeGreaterThan(6);
    const loud = (from: number): number => { let e = 0; for (let i = 0; i < 2000; i++) e += loop[(from + i) % loop.length]! ** 2; return Math.sqrt(e / 2000); };
    const all = Array.from({ length: loop.length / 400 }, (_, k) => loud(k * 400));
    expect(Math.max(...all) / Math.min(...all)).toBeLessThan(3.5); // (the clip itself: 7)
    expect(loud(loop.length - 1000) / loud(loop.length / 2)).toBeGreaterThan(0.4);
    expect(other).not.toEqual(loop);
    expect(weave(new Float32Array(rate), rate)).toBeNull();
  });

  it('poses the first-person body, its gloves and its shadow without NaNs', () => {
    const cam = new THREE.PerspectiveCamera(78, 16 / 9, 0.05, 6000);
    const rig = new FirstPersonRig(cam);
    const pos = new THREE.Vector3(0, 2, -10);
    const fwd = new THREE.Vector3(0, -0.2, -1).normalize();
    const nrm = new THREE.Vector3(0, 0.98, -0.2).normalize();
    const trv = new THREE.Vector3(0.1, -0.2, -0.97).normalize();
    for (let i = 0; i < 30; i++) {
      rig.update(1 / 60, pos, fwd, nrm, trv, 0.7, 0.65, 0.5, i > 20);
      rig.applyFlip(i > 20 ? 0.4 : 0);
      rig.updatePov(1 / 60, trv, i > 20);
    }
    rig.root.updateMatrixWorld(true);
    rig.root.traverse((o) => {
      expect(Number.isFinite(o.matrixWorld.elements[12]!)).toBe(true);
      expect(Number.isFinite(o.matrixWorld.elements[13]!)).toBe(true);
    });
    // The body casts its own shadow.
    for (const part of rig.pov.group.children) expect(part.castShadow).toBe(true);
    expect(rig.pov.group.children.length).toBe(4); // two gloves, the clothes as one skin, and the helmet (its shadow only)
  });
});
