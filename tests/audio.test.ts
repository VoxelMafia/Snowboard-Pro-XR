import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { EventBus } from '../src/core/EventBus';
import { computeSoundMix, SoundSystem, type RideAudioState } from '../src/audio/SoundSystem';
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
