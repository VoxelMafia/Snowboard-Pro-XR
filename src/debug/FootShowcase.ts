import * as THREE from 'three';
import { FootMotion } from '../foot/FootMotion';
import { Walker, type WalkWorld } from '../foot/Walker';
import { bootsOf, makeBoardModel } from '../render/BoardModel';
import { stableShadows } from '../render/StableShadows';
import { BODY, RiderModel, type RiderPose } from '../render/RiderModel';
import { CrewCut, Puppet, bakeCrew, blendPoses, crewSitter, crewUniforms, drawOutfits, poseIndex, POSE_COUNT } from '../render/CrewModel';
import { FirstPersonRig } from '../render/FirstPersonRig';
import { snowballGeometry, snowballMaterial } from '../foot/SnowballMesh';
import { WalkBody } from '../render/WalkBody';
import type { GroundSample } from '../terrain/Ground';

/**
 * Dev page foot.html: the rider on foot, frozen at any moment of any movement and seen from any side,
 * as contact sheets (`__foot.sheet`): as the player's own body, as friends see it (`as` crew or far), or from the rider's own eyes. The walk, the steps and the throw are the game's own.
 */
stableShadows();
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xc4cfdf);
const camera = new THREE.PerspectiveCamera(30, 1, 0.02, 200);
const sun = new THREE.DirectionalLight(0xfff1dc, 3.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -2, right: 2, top: 2.4, bottom: -2, near: 0.5, far: 16 });
sun.shadow.normalBias = 0.01;
scene.add(sun, sun.target, new THREE.HemisphereLight(0xdfe9fb, 0xb9c4d6, 2.6));

let slope = 0;
const snow = new THREE.Group();
const plane = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xe6ebf4, roughness: 0.9 }));
plane.receiveShadow = true;
snow.add(plane, new THREE.GridHelper(60, 120, 0x7f93b8, 0xb4c0d6).translateY(0.003));
scene.add(snow);
const world: WalkWorld = {
  ground: { sample: (_x: number, z: number, out: GroundSample) => { out.height = -z * slope; out.normal ??= new THREE.Vector3(); out.normal.set(0, 1, slope).normalize(); return out; } },
  obstacleAt: () => null,
};
const under = { height: 0, nx: 0, ny: 1, nz: 0, sink: 0 };
const footing = { sample: (_x: number, z: number) => { const n = Math.hypot(1, slope); under.height = -z * slope; under.ny = 1 / n; under.nz = slope / n; return under; } };

const rider = new RiderModel(), body = new THREE.Group(), board = makeBoardModel();
body.add(rider.root);
const ball = new THREE.Mesh(snowballGeometry(0.055), snowballMaterial());
ball.castShadow = true;
body.add(ball);
scene.add(body, board);
const pose: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, speed: 0, wobble: 0 };
const walker = new Walker(), motion = new FootMotion(), walk = new WalkBody(BODY);

/** The sticks and the button at a moment: ahead, to the right, sprint, turning (rad/s), the wind-up 0..1 (none: not held), let go now. */
interface Input { fwd?: number; side?: number; run?: boolean; turn?: number; charge?: number; hit?: [number, number]; slope?: number; carry?: boolean; pitch?: number }
const hold = (from: number, till: number, t: number): { charge?: number } => (t >= from && t < till ? { charge: Math.min(1, (t - from) / 0.7) } : {});
const SCENES: Record<string, (t: number) => Input> = {
  stand: () => ({}), walk: () => ({ fwd: 1 }), slow: () => ({ fwd: 0.4 }), run: () => ({ fwd: 1, run: true }),
  back: () => ({ fwd: -1 }), strafe: () => ({ side: 1 }), strafeleft: () => ({ side: -1 }), diagonal: () => ({ fwd: 0.7, side: 0.7 }),
  turn: () => ({ turn: 2.4 }), curve: () => ({ fwd: 1, turn: 1.5 }),
  start: (t) => ({ fwd: t > 0.2 && t < 1.4 ? 1 : 0 }),
  uphill: () => ({ fwd: 1, slope: 0.45 }), downhill: () => ({ fwd: 1, slope: -0.45 }), across: () => ({ slope: 0.45, fwd: 1, turn: 0 }),
  throw: (t) => hold(0.2, 0.9, t), tap: (t) => hold(0.2, 0.26, t), high: (t) => ({ ...hold(0.2, 0.9, t), pitch: 0.5 }),
  walkthrow: (t) => ({ fwd: 1, ...hold(0.2, 0.9, t) }), runthrow: (t) => ({ fwd: 1, run: true, ...hold(0.2, 0.9, t) }),
  throwup: (t) => ({ slope: 0.9, ...hold(0.2, 0.9, t) }), throwdown: (t) => ({ slope: -0.9, ...hold(0.2, 0.9, t) }), // a face as steep as the summit's
  scoop: () => ({}), hitfront: (t) => (t > 0.1 && t < 0.117 ? { hit: [-1, 0] } : {}), hitback: (t) => (t > 0.1 && t < 0.117 ? { hit: [1, 0] } : {}), hitside: (t) => (t > 0.1 && t < 0.117 ? { hit: [0, 1] } : {}),
};
let yaw = 0, charge = -1, pitch = 0;
function step(dt: number, i: Input): void {
  yaw += (i.turn ?? 0) * dt;
  walker.step(dt, i.fwd ?? 0, i.side ?? 0, yaw, world, i.run);
  if (i.charge === undefined && charge >= 0) motion.release(charge);
  charge = i.charge ?? -1;
  if (i.hit) motion.struck(walker.fx * i.hit[0] - walker.fz * i.hit[1], walker.fz * i.hit[0] + walker.fx * i.hit[1], walker);
  motion.update(dt, walker, charge, i.pitch ?? 0, footing);
  pitch = i.pitch ?? 0;
  walk.update(dt, motion.pose);
  body.position.set(walker.x, walker.y, walker.z);
  body.quaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(-walker.fz, walker.fx));
  ball.visible = walk.ballSize > 0.02;
  ball.position.copy(walk.ball); ball.scale.setScalar(Math.max(0.01, walk.ballSize));
  pose.walk = walk;
  rider.update(dt, pose);
  body.updateMatrixWorld(true);
  rig.walkPov(dt, walk, body, yaw, pitch);
  board.position.set(walker.x, walker.y - 40, walker.z); // out of the picture; its boots are on the feet
  rider.walkBoots(board, bootsOf(board), walk);
}
/** The body friends are drawn with, from near and from further off. */
type As = 'own' | 'crew' | 'far' | 'eyes';
const cuts: Partial<Record<As, CrewCut>> = {};
let puppet: Puppet | null = null;
async function crew(): Promise<void> {
  const sitter = await crewSitter(1), outfit = crewUniforms(1), t = performance.now();
  drawOutfits(outfit, () => 0.31);
  for (const [as, weld, cloth] of [['crew', 0.02, 0.025], ['far', 0.09, 0.1]] as const) {
    const cut = cuts[as] = new CrewCut(1, true);
    cut.look.uLens.value.set(0.15, 0.45);
    cut.wear(await bakeCrew(cut.look, sitter, weld, cloth));
    cut.add(new THREE.Matrix4(), 1, outfit.uPalette.value, true);
    const want = new Float32Array(POSE_COUNT); want[poseIndex('stand')] = 1;
    blendPoses(new Float32Array(POSE_COUNT), 0, want, 1, cut.pose, cut.weight);
    cut.flush();
    cut.mesh.visible = false;
    scene.add(cut.mesh);
  }
  puppet = new Puppet(sitter);
  console.log('crew baked in', Math.round(performance.now() - t), 'ms');
}
const eyes = new THREE.PerspectiveCamera(72, 1, 0.05, 200), rig = new FirstPersonRig(eyes);
rig.board.visible = rig.hud.mesh.visible = false;
scene.add(rig.root);
function show(as: As): void {
  rider.root.visible = as === 'own';
  rig.pov.setVisible(as === 'eyes');
  if (as === 'eyes') ball.position.copy(body.worldToLocal(ball.position.copy(rig.ballAt)));
  else ball.position.copy(walk.ball);
  for (const k of ['crew', 'far'] as const) {
    const cut = cuts[k];
    if (!cut) continue;
    cut.mesh.visible = as === k;
    if (as !== k) continue;
    puppet!.take(walk);
    cut.walkAs(0, puppet!);
    cut.mesh.setMatrixAt(0, body.matrixWorld);
    cut.flush();
  }
  board.visible = as === 'own' || as === 'eyes';
}
/** Starts a scene: long enough in it (without the throw) to have come to its own stride. */
function begin(name: string): void {
  const f = SCENES[name]!, still = f(0);
  slope = still.slope ?? 0;
  snow.rotation.x = Math.atan(slope);
  yaw = 0; charge = -1;
  walker.begin(0, 0, 0, world);
  motion.place(walker); walk.reset();
  if (name === 'scoop') { step(1 / 60, {}); return; }
  for (let i = 0; i < 160; i++) step(1 / 60, still);
}
/** Times down, views across (rad round the rider: 0 = from ahead, pi / 2 = from their left, pi = from behind). */
function sheet(name: string, times: number[], yaws: number[], w: number, h: number, dist = 5.4, ty = 0.95, as: As = 'own'): void {
  renderer.setSize(w * yaws.length, h * times.length);
  renderer.setScissorTest(true);
  for (const c of [camera, eyes]) { c.aspect = w / h; c.updateProjectionMatrix(); }
  begin(name);
  let t = 0;
  times.forEach((T, r) => {
    while (t < T - 1e-6) { t += 1 / 60; step(1 / 60, SCENES[name]!(t)); }
    show(as);
    const x = walker.x, y0 = walker.y, z = walker.z, face = name === 'turn' || name === 'curve' ? 0 : walker.yaw;
    yaws.forEach((a, c) => {
      const b = face + a;
      camera.position.set(x - Math.sin(b) * dist, y0 + ty + 0.5, z - Math.cos(b) * dist);
      camera.lookAt(x, y0 + ty, z);
      sun.position.set(x + 3, y0 + 7, z + 2.5); sun.target.position.set(x, y0 + 0.6, z);
      scene.updateMatrixWorld();
      const y = h * (times.length - 1 - r);
      renderer.setViewport(w * c, y, w, h); renderer.setScissor(w * c, y, w, h);
      renderer.render(scene, as === 'eyes' ? eyes : camera);
    });
  });
}
(window as unknown as { __foot: unknown }).__foot = { ready: rider.ready, crew, rider, sheet, begin, step, walk, motion, walker, scenes: SCENES };
