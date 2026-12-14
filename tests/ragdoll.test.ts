import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { InclinedPlane } from './helpers';

const DT = 1 / 120;

/** Ride straight, then get thrown sideways onto the wrong edge. */
function fall(pitch: number, surface: 'groomer' | 'powder', speed: number): SnowboardPhysics {
  const p = new SnowboardPhysics(new InclinedPlane(pitch, surface), ARCADE_PHYSICS);
  p.reset(0, 0, 0, -1, speed);
  const input = createInput();
  for (let i = 0; i < 30; i++) p.step(input, DT);
  p.knockDown('edgeCatch');
  return p;
}

function play(p: SnowboardPhysics, seconds: number): { travelled: number; time: number } {
  const input = createInput();
  const at = p.state.position.clone();
  let i = 0;
  for (; i < seconds * 120 && !p.crash.settled; i++) {
    p.step(input, DT);
    const r = p.ragdoll;
    expect(Number.isFinite(r.com.x + r.com.y + r.com.z + r.hip.x + r.hip.y + r.hip.z + r.boardQ.w + r.chestQ.w + r.pelvisQ.w)).toBe(true);
  }
  return { travelled: p.state.position.distanceTo(at), time: i / 120 };
}

describe('ragdoll falls', () => {
  it('a fall in powder ploughs to a stop within a few metres more than a body length, and stays in one piece', () => {
    const p = fall(25, 'powder', 16);
    const out = play(p, 10);
    console.info(`powder 25deg 16 m/s: ${out.travelled.toFixed(1)} m in ${out.time.toFixed(2)} s, tumble ${p.crash.tumble.toFixed(1)} rad`);
    expect(p.crash.settled).toBe(true);
    expect(out.time).toBeLessThan(6);
    expect(out.travelled).toBeGreaterThan(3);
    expect(out.travelled).toBeLessThan(40);
    const r = p.ragdoll;
    // Strapped in: the hips stay within a leg of the board, the hands within an arm of the body.
    expect(r.hip.length()).toBeLessThan(1.1);
    expect(r.hip.length()).toBeGreaterThan(0.25);
    for (const h of r.hands) expect(h.distanceTo(r.hip)).toBeLessThan(1.2);
    // Resting on the snow, not under the hill and not hovering.
    const y = 0 + Math.tan((25 * Math.PI) / 180) * r.com.z;
    expect(r.com.y - y).toBeGreaterThan(-0.5);
    expect(r.com.y - y).toBeLessThan(0.6);
  });

  it('the same fall on hardpack slides and tumbles further than in powder, and still ends', () => {
    const soft = play(fall(20, 'powder', 16), 10);
    const hardP = fall(20, 'groomer', 16);
    const hard = play(hardP, 10);
    console.info(`20deg 16 m/s: powder ${soft.travelled.toFixed(1)} m, hardpack ${hard.travelled.toFixed(1)} m in ${hard.time.toFixed(2)} s, tumble ${hardP.crash.tumble.toFixed(1)}`);
    expect(hardP.crash.settled).toBe(true);
    expect(hard.travelled).toBeGreaterThan(soft.travelled);
  });

  it('hitting something throws the body on over the stopped board', () => {
    const p = new SnowboardPhysics(new InclinedPlane(15, 'powder'), ARCADE_PHYSICS);
    p.reset(0, 0, 0, -1, 14);
    p.knockDown('tree');
    const input = createInput();
    const v = new Vector3();
    for (let i = 0; i < 24; i++) p.step(input, DT);
    // The body has pitched toward the nose (board frame z is the tail).
    expect(p.ragdoll.hip.z).toBeLessThan(-0.1);
    expect(v.copy(p.state.velocity).length()).toBeLessThan(14);
    expect(p.crash.tumble).toBeGreaterThan(0.3);
  });

  it('is deterministic', () => {
    const a = fall(25, 'powder', 16), b = fall(25, 'powder', 16);
    play(a, 3); play(b, 3);
    expect(a.ragdoll.com.equals(b.ragdoll.com)).toBe(true);
  });
});
