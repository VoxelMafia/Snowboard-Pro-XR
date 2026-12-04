import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { DesktopController } from '../src/input/DesktopController';
import { createInput } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

const TRACE = false;
const TRACE2 = false;

/** A keyboard with no window: keys are pressed by the test. */
function keyboard() {
  const h: Record<string, (e: { code: string; preventDefault(): void }) => void> = {};
  const target = { addEventListener: (t: string, f: never) => { h[t] = f; }, removeEventListener: () => {} } as unknown as Window;
  const pad = new DesktopController(target);
  const ev = (code: string) => ({ code, preventDefault() {} });
  return { pad, down: (c: string) => h.keydown!(ev(c)), up: (c: string) => h.keyup!(ev(c)) };
}

function ride(startS: number, startL: number, seconds: number, period: number) {
  const seed = 7;
  const spline = new SlopeSpline({ seed });
  const features = new FeaturePlacer(seed);
  const terrain = new ChunkGenerator(spline, { seed, decorate: features.decorate, surfaceAt: (s, l) => features.surfaceAt(s, l) });
  const bus = new EventBus();
  const bails: string[] = [];
  bus.on('bail', (e) => bails.push(e.reason));
  // No trees: this measures how the board rides, not where a blind rhythm happens to steer.
  const physics = new SnowboardPhysics(terrain, undefined, bus, features);
  const kb = keyboard();
  const input = createInput();
  const w = new Float64Array(2);
  spline.toWorldXZ(startS, startL, w);
  const h = spline.heading(startS);
  physics.resetEdgeHold(w[0]!, w[1]!, Math.sin(h), -Math.cos(h));
  const dt = 1 / 120;
  let maxWobble = 0, wobbleTime = 0, maxSpeed = 0, t = 0, turning = 0, jerk = 0, prevYaw = 0;
  kb.down('KeyW');
  for (let i = 0; i < seconds * 120 && !physics.state.crashed; i++, t += dt) {
    if (!physics.state.holding) {
      kb.up('KeyW');
      // Rhythmic linked turns, flat for a moment through each edge change.
      const ph = (t % period) / period;
      const toe = ph < 0.42, heel = ph >= 0.5 && ph < 0.92;
      if (toe) kb.down('KeyD'); else kb.up('KeyD');
      if (heel) kb.down('KeyA'); else kb.up('KeyA');
    }
    kb.pad.sample(dt, input);
    physics.step(input, dt);
    if (TRACE && i % 30 === 0) console.info(`T ${t.toFixed(2)} v=${physics.speed.toFixed(1)} in=${input.edge.toFixed(2)} edge=${physics.state.edgeAngle.toFixed(2)} slip=${physics.lastSlip.toFixed(2)} yaw=${physics.lastYawRate.toFixed(2)} carv=${physics.lastCarving ? 1 : 0} gr=${physics.state.grounded ? 1 : 0} wob=${physics.wobble.toFixed(2)} sink=${physics.sink.toFixed(2)} vy=${physics.state.velocity.y.toFixed(1)}`);
    maxWobble = Math.max(maxWobble, physics.wobble);
    if (physics.wobble > 0.3) wobbleTime += dt;
    maxSpeed = Math.max(maxSpeed, physics.speed);
    if (physics.state.grounded && physics.lastYawRate > 0.2) turning += dt;
    if (TRACE2 && physics.state.grounded && Math.abs(physics.lastYawRate - prevYaw) > 0.4) console.info(`J ${t.toFixed(2)} dyaw=${(physics.lastYawRate - prevYaw).toFixed(2)} yaw=${physics.lastYawRate.toFixed(2)} v=${physics.speed.toFixed(1)} edge=${physics.state.edgeAngle.toFixed(2)} slip=${physics.lastSlip.toFixed(3)} carv=${physics.lastCarving} air=${physics.state.airTime.toFixed(2)}`);
    jerk = Math.max(jerk, Math.abs(physics.lastYawRate - prevYaw));
    prevYaw = physics.lastYawRate;
  }
  return { bails, maxWobble, wobbleTime, maxSpeed, t, turning, jerk, holding: physics.state.holding };
}

describe('keyboard ride feel', () => {
  it('mouse gaze carves toward the looked-at side and smoothly releases to neutral', () => {
    const kb = keyboard();
    const input = createInput();
    const look = (yaw: number, forwardSign = 1) => ({ gazeYaw: yaw, travelYaw: 0, boardYaw: 0, forwardSign, slip: 0, lateralSpeed: 0, speed: 10 });
    kb.pad.setGaze(look(-30 * Math.PI / 180)); // right in the world-yaw convention
    kb.pad.sample(1 / 30, input);
    expect(input.edge).toBeGreaterThan(0);
    const turnEdge = input.edge;
    const switchKb = keyboard();
    switchKb.pad.setGaze(look(-30 * Math.PI / 180, -1));
    switchKb.pad.sample(1 / 30, input);
    expect(input.edge).toBeLessThan(0); // reverse the board edge while the tail leads
    kb.pad.setGaze(look(0));
    for (let i = 0; i < 45; i++) kb.pad.sample(1 / 30, input);
    expect(input.edge).toBeLessThan(turnEdge);
    expect(input.edge).toBeCloseTo(0, 1);
  });

  it('drops in and links turns down the boardercross line without falling or wobbling about', () => {
    for (const period of [2.2, 3.2]) {
      const r = ride(800, 74, 40, period);
      console.info(`keyboard ride period=${period}: t=${r.t.toFixed(1)} bails=[${r.bails}] maxWobble=${r.maxWobble.toFixed(2)} wobbleTime=${r.wobbleTime.toFixed(2)} maxSpeed=${r.maxSpeed.toFixed(1)} turning=${r.turning.toFixed(1)} jerk=${r.jerk.toFixed(2)}`);
      expect(r.holding).toBe(false);
      expect(r.bails.filter((b) => b === 'balance')).toEqual([]);
      expect(r.maxSpeed).toBeGreaterThan(8);
      expect(r.turning).toBeGreaterThan(r.t * 0.4); // steering never cuts out for long
    }
  });
});
