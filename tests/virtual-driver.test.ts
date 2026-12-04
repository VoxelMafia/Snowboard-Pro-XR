import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { EventBus } from '../src/core/EventBus';
import { VirtualTestDriver } from '../src/input/VirtualTestDriver';
import { createInput } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

describe('virtual pro rider', () => {
  it('completes one measured head-steered run attempt without scripted flat spins', () => {
    const seed = 1337;
    const spline = new SlopeSpline({ seed });
    const features = new FeaturePlacer(seed);
    const terrain = new ChunkGenerator(spline, {
      seed,
      decorate: features.decorate,
      surfaceAt: (s, l) => features.surfaceAt(s, l),
      depthAt: (s, l) => features.snowDepth(s, l),
    });
    const bus = new EventBus();
    const physics = new SnowboardPhysics(terrain, undefined, bus, features, features);
    const driver = new VirtualTestDriver(physics, spline, features, bus, terrain);
    const input = createInput();
    const w = spline.toWorldXZ(SPAWN_S, 0, new Float64Array(2));
    const h = spline.heading(SPAWN_S);
    physics.reset(w[0]!, w[1]!, Math.sin(h), -Math.cos(h), 6);
    const lands: { t: number; s: number; l: number; grade: string; rotation: number; airTime: number; grab: string }[] = [];
    let bail = '', bailSpeed = 0, bailVertical = 0;
    let bailAt: { s: number; l: number; y: number; edgeDeg?: number; lateralSpeed?: number;
      inputEdge?: number; planEdge?: number; headSteer?: number; pivot?: number; targetLane?: number; mode?: string } = { s: 0, l: 0, y: 0 };
    let featureFrames = 0, grabFrames = 0;
    const trace: Record<string, number | string>[] = [];
    let maxSpeed = 0, maxEdge = 0, maxSlip = 0, maxInputEdge = 0, maxPlanEdge = 0, carveSteps = 0, edgedSteps = 0, endS = SPAWN_S;
    const loc = new Float64Array(2);
    bus.on('land', (e) => {
      const where = new Float64Array(2);
      spline.project(e.x, e.z, 0, where);
      lands.push({ t: +physics.state.time.toFixed(2), s: +where[0]!.toFixed(1), l: +where[1]!.toFixed(1),
        grade: e.grade, rotation: e.rotation, airTime: e.airTime, grab: e.grabKind });
    });
    bus.on('bail', (e) => {
      bail = e.reason; bailSpeed = physics.speed; bailVertical = physics.state.velocity.y;
      spline.project(physics.state.position.x, physics.state.position.z, endS, loc);
      const toe = physics.toeDirection(new Vector3());
      bailAt = { s: +loc[0]!.toFixed(1), l: +loc[1]!.toFixed(1), y: +physics.state.position.y.toFixed(1),
        edgeDeg: +(physics.state.edgeAngle * 180 / Math.PI).toFixed(1), lateralSpeed: +physics.state.velocity.dot(toe).toFixed(2),
        inputEdge: +input.edge.toFixed(2), planEdge: +driver.plan.edge.toFixed(2), headSteer: +driver.controls.headSteerAmount.toFixed(2),
        pivot: +(input.pivot ?? 0).toFixed(2), targetLane: +driver.laneTargetNow.toFixed(1), mode: driver.steeringMode };
    });
    const dt = 1 / 120;
    for (let i = 0; i < 120 * 180 && !physics.state.crashed; i++) {
      driver.sample(dt, input);
      if (driver.trickFeatureKind) featureFrames++;
      if (input.grab > 0) grabFrames++;
      physics.step(input, dt);
      maxSpeed = Math.max(maxSpeed, physics.speed);
      maxEdge = Math.max(maxEdge, Math.abs(physics.state.edgeAngle));
      maxSlip = Math.max(maxSlip, physics.lastSlip);
      maxInputEdge = Math.max(maxInputEdge, Math.abs(input.edge));
      maxPlanEdge = Math.max(maxPlanEdge, Math.abs(driver.plan.edge));
      if (Math.abs(input.edge) > 0.2) edgedSteps++;
      if (physics.lastCarving) carveSteps++;
      if (i % 480 === 0 || (i * dt >= 20 && i * dt <= 26 && i % 60 === 0)) {
        const n = new Vector3();
        terrain.sample(physics.state.position.x, physics.state.position.z, { height: 0, normal: n, surface: 'groomer' });
        const downhill = new Vector3(0, -1, 0).addScaledVector(n, n.y).normalize();
        const horizontal = new Vector3(physics.state.velocity.x, 0, physics.state.velocity.z).normalize();
        const surface = { height: 0, normal: new Vector3(), surface: 'groomer' as const };
        terrain.sample(physics.state.position.x, physics.state.position.z, surface);
        trace.push({ t: +(i * dt).toFixed(1), s: +endS.toFixed(1), l: +loc[1]!.toFixed(1), speed: +physics.speed.toFixed(1),
          fallLine: +horizontal.dot(downhill).toFixed(2), grounded: +Number(physics.state.grounded), y: +physics.state.position.y.toFixed(1),
          groundY: +surface.height.toFixed(1), vy: +physics.state.velocity.y.toFixed(1), airTime: +physics.state.airTime.toFixed(1),
          edge: +input.edge.toFixed(2), plan: +driver.plan.edge.toFixed(2), gaze: +driver.gazeErrorDeg.toFixed(1), mode: driver.steeringMode,
          pivot: +(input.pivot ?? 0).toFixed(2), feature: driver.trickFeatureKind, lane: +driver.laneTargetNow.toFixed(1) });
      }
      spline.project(physics.state.position.x, physics.state.position.z, endS, loc);
      endS = loc[0]!;
      if (!Number.isFinite(endS + physics.speed)) throw new Error('non-finite rider state');
    }
    const nearby = features.resort(Math.floor(bailAt.s / features.sectionLength), features.bandOf(bailAt.l))
      .filter((p) => Math.abs(p.s - bailAt.s) < 12 && Math.abs(p.l - bailAt.l) < 15)
      .map((p) => `${p.kind}@${p.s.toFixed(0)},${p.l.toFixed(0)} r${p.r.toFixed(1)}`);
    const nearRocks: string[] = [];
    const bailS = Number(bailAt.s ?? 0), bailL = Number(bailAt.l ?? 0);
    const c0 = Math.max(0, Math.floor((bailS - 24) / 32)), c1 = Math.floor((bailS + 24) / 32);
    const b0 = features.bandOf(bailL - 24), b1 = features.bandOf(bailL + 24);
    for (let c = c0; c <= c1; c++) for (let b = b0; b <= b1; b++) {
      for (const rock of features.rocks(c, b)) if (Math.abs(rock.s - bailS) < 24 && Math.abs(rock.l - bailL) < 24)
        nearRocks.push(`rock@${rock.s.toFixed(1)},${rock.l.toFixed(1)} r${rock.r.toFixed(1)}`);
    }
    console.info(JSON.stringify({ seed, seconds: (physics.state.time).toFixed(1), distance: Math.round(endS - SPAWN_S), bail: bail || 'none', bailAt, nearby, nearRocks,
      maxSpeed: +maxSpeed.toFixed(1), bailSpeed: +bailSpeed.toFixed(1), bailVertical: +bailVertical.toFixed(1), maxEdgeDeg: +(maxEdge * 180 / Math.PI).toFixed(1), maxSlipDeg: +(maxSlip * 180 / Math.PI).toFixed(1), trace,
      maxInputEdge: +maxInputEdge.toFixed(2), maxPlanEdge: +maxPlanEdge.toFixed(2), edgedPercent: +(edgedSteps / Math.max(1, physics.state.time / dt) * 100).toFixed(1),
      carvePercent: +(carveSteps / Math.max(1, physics.state.time / dt) * 100).toFixed(1), featureFrames, grabFrames, landingCount: lands.length,
      meanAirTime: +(lands.reduce((sum, e) => sum + e.airTime, 0) / Math.max(1, lands.length)).toFixed(2), lastLands: lands.slice(-4) }));
    expect(endS).toBeGreaterThan(SPAWN_S + 10);
    expect(maxSpeed).toBeLessThan(45);
    expect(maxEdge).toBeLessThan(Math.PI / 2);
    expect(lands.every((e) => Math.abs(e.rotation) < Math.PI * 1.5)).toBe(true);
  }, 30000);
});
