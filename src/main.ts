import * as THREE from 'three';
import { EventBus } from './core/EventBus';
import { GameLoop } from './core/GameLoop';
import { Telemetry } from './debug/Telemetry';
import { Autopilot } from './input/Autopilot';
import { DesktopController } from './input/DesktopController';
import type { InputSource } from './input/InputSource';
import { createInput } from './physics/Biomechanics';
import { SnowboardPhysics } from './physics/SnowboardPhysics';
import { Environment } from './render/Environment';
import { FirstPersonRig } from './render/FirstPersonRig';
import { RailRenderer } from './render/RailRenderer';
import { TerrainRenderer } from './render/TerrainRenderer';
import { TrickTracker } from './training/TrickTracker';
import { ChunkGenerator } from './terrain/ChunkGenerator';
import { FeaturePlacer } from './terrain/FeaturePlacer';
import type { GroundSample } from './terrain/Ground';
import { SlopeSpline } from './terrain/SlopeSpline';
import { SnowRibbon } from './terrain/SnowRibbon';

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') ?? 1337) >>> 0;
const autopilotMode = params.has('autopilot');
/** Debug: start this many metres down the run (e.g. ?start=600 to begin near a kicker). */
const startS = Number(params.get('start') ?? 5);

// --- Simulation -----------------------------------------------------------------------------
const spline = new SlopeSpline({ seed });
const features = new FeaturePlacer(seed);
const terrain = new ChunkGenerator(spline, { seed, decorate: features.decorate, surfaceAt: (s, l) => features.surfaceAt(s, l) });
const bus = new EventBus();
const physics = new SnowboardPhysics(terrain, undefined, bus, features, features);
const input = createInput();
const desktop = new DesktopController();
const source: InputSource = autopilotMode ? new Autopilot(physics, spline, features) : desktop;
const tricks = new TrickTracker(bus, spline, features);

// --- Renderer ---------------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.info.autoReset = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(78, innerWidth / innerHeight, 0.05, 6000);
const env = new Environment(scene, seed);
const terrainView = new TerrainRenderer(terrain, features, { seed });
scene.add(terrainView.group);
const railView = new RailRenderer(features);
scene.add(railView.group);
const rig = new FirstPersonRig(camera);
rig.lookPitch = Number(params.get('pitch') ?? rig.lookPitch);
rig.lookYaw = Number(params.get('yaw') ?? rig.lookYaw);
scene.add(rig.root);
const trailToe = new SnowRibbon();
const trailHeel = new SnowRibbon();
scene.add(trailToe.mesh, trailHeel.mesh);
const telemetry = new Telemetry(renderer);

// --- Floating origin: render space = world - origin, re-centred every 1 km. ---------------
const origin = new THREE.Vector3();
const ORIGIN_RADIUS = 1000;

// --- Run state ----------------------------------------------------------------------------
const loc = new Float64Array(2);
let riderS = 0;
let riderL = 0;
let runOver = false;
let runOverAt = 0;
const prevPos = new THREE.Vector3();
const gs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };

const banner = document.createElement('div');
Object.assign(banner.style, {
  position: 'fixed', inset: '0', display: 'none', alignItems: 'center', justifyContent: 'center',
  font: '600 28px system-ui, sans-serif', color: '#fff', textShadow: '0 0 12px #3ff4ff', pointerEvents: 'none',
});
document.body.appendChild(banner);

function startRun(): void {
  const w = new Float64Array(2);
  spline.toWorldXZ(startS, 0, w);
  const h = spline.heading(startS);
  physics.reset(w[0]!, w[1]!, Math.sin(h), -Math.cos(h), 6);
  prevPos.copy(physics.state.position);
  origin.set(Math.round(w[0]!), Math.round(physics.state.position.y), Math.round(w[1]!));
  terrainView.setOrigin(origin);
  railView.setOrigin(origin);
  trailToe.break();
  trailHeel.break();
  tricks.reset();
  runOver = false;
  banner.style.display = 'none';
  loop.restart();
}

// One life: any bail (caught edge, hard or sideways landing, falling off a rail) ends the run.
bus.on('bail', () => loop.endRun('bail'));
bus.on('takeoff', () => { trailToe.break(); trailHeel.break(); });

const loop = new GameLoop({
  step: (dt) => {
    prevPos.copy(physics.state.position);
    source.sample(dt, input);
    physics.step(input, dt);
    telemetry.step();
    tricks.update(dt, physics.lastCarving);
  },
  render: (a) => renderFrame(a),
  onRunEnd: () => {
    runOver = true;
    runOverAt = performance.now();
    banner.textContent = `${tricks.bailText ?? 'Bail'}. Run over at ${Math.round(riderS)} m, score ${tricks.score}. Press R to drop in again.`;
    banner.style.display = 'flex';
    trailToe.break();
    trailHeel.break();
  },
});

// --- Per-frame (render) ----------------------------------------------------------------------
const renderPos = new THREE.Vector3();
const travel = new THREE.Vector3();
const side = new THREE.Vector3();
const trailP = new THREE.Vector3();
const focus = new THREE.Vector3();
let lastTrail = new THREE.Vector3(Infinity, 0, 0);
let lastNow = performance.now();

function renderFrame(alpha: number): void {
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastNow) / 1000);
  lastNow = now;
  const s = physics.state;

  spline.project(s.position.x, s.position.z, riderS, loc);
  riderS = Math.max(0, loc[0]!);
  riderL = loc[1]!;
  terrain.evictBefore(riderS - 64);

  // Floating origin re-centre.
  if (Math.abs(s.position.x - origin.x) > ORIGIN_RADIUS || Math.abs(s.position.z - origin.z) > ORIGIN_RADIUS ||
      Math.abs(s.position.y - origin.y) > ORIGIN_RADIUS) {
    const nx = Math.round(s.position.x), ny = Math.round(s.position.y), nz = Math.round(s.position.z);
    trailToe.shift(nx - origin.x, ny - origin.y, nz - origin.z);
    trailHeel.shift(nx - origin.x, ny - origin.y, nz - origin.z);
    lastTrail.x -= nx - origin.x; lastTrail.y -= ny - origin.y; lastTrail.z -= nz - origin.z;
    origin.set(nx, ny, nz);
    terrainView.setOrigin(origin);
    railView.setOrigin(origin);
  }
  terrainView.update(riderS);
  railView.update(riderS);

  renderPos.lerpVectors(prevPos, s.position, alpha).sub(origin);
  terrain.sample(s.position.x, s.position.z, gs);
  if (s.velocity.lengthSq() > 0.25) travel.copy(s.velocity).normalize();
  else travel.copy(s.forward);

  rig.update(dt, renderPos, s.forward, gs.normal, travel, s.edgeAngle);
  rig.hud.update(dt, {
    edgeDeg: (s.edgeAngle * 180) / Math.PI,
    speedKmh: physics.speed * 3.6,
    flow: tricks.flow,
    carving: physics.lastCarving,
    ...(tricks.last
      ? { trick: tricks.last.trick, verdict: tricks.last.verdict, points: tricks.last.points, calloutAge: s.time - tricks.last.time }
      : {}),
  });

  // Twin carve trails from the two edges, glowing brighter on a clean carve.
  if (s.grounded && !runOver && renderPos.distanceToSquared(lastTrail) > 0.09) {
    side.crossVectors(s.forward, gs.normal).normalize();
    const glow = physics.lastCarving ? 0.6 + Math.min(0.4, Math.abs(s.edgeAngle)) : 0.25;
    trailP.copy(renderPos).addScaledVector(gs.normal, 0.06);
    trailToe.push(trailP.addScaledVector(side, 0.16), side, glow, now / 1000);
    trailP.addScaledVector(side, -0.32);
    trailHeel.push(trailP, side, glow, now / 1000);
    lastTrail.copy(renderPos);
  }
  trailToe.update(now / 1000);
  trailHeel.update(now / 1000);

  focus.copy(renderPos).addScaledVector(travel, 15);
  env.update(camera.getWorldPosition(trailP), focus);

  renderer.render(scene, camera);
  telemetry.frame(dt);

  if (runOver && autopilotMode && now - runOverAt > 1500) startRun();
  if (runOver && desktop.isDown('KeyR')) startRun();
}

telemetry.watch('speedKmh', () => Math.round(physics.speed * 3.6));
telemetry.watch('edgeDeg', () => Math.round((physics.state.edgeAngle * 180) / Math.PI));
telemetry.watch('slipDeg', () => Math.round((physics.lastSlip * 180) / Math.PI));
telemetry.watch('carving', () => physics.lastCarving);
telemetry.watch('pitchDeg', () => Math.round((spline.pitch(riderS) * 180) / Math.PI));
telemetry.watch('s', () => Math.round(riderS));
telemetry.watch('lateral', () => Math.round(riderL * 10) / 10);
telemetry.watch('chunks', () => terrain.cachedChunks);
telemetry.watch('rebuilds', () => terrainView.rebuilds);
telemetry.watch('input', () => source.name);
telemetry.watch('score', () => tricks.score);
telemetry.watch('flow', () => Math.round(tricks.flow * 10) / 10);
telemetry.watch('lastTrick', () => (tricks.last ? `${tricks.last.trick} ${tricks.last.verdict}` : '-'));
telemetry.watch('air', () => (physics.state.rail ? 'rail' : physics.state.grounded ? 'ground' : 'air'));

startRun();
renderer.setAnimationLoop((t) => loop.frame(t / 1000));
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// Debug handle for automated screenshots / soak checks.
(window as unknown as { __game: unknown }).__game = { physics, spline, features, terrain, terrainView, railView, tricks, scene, camera };
