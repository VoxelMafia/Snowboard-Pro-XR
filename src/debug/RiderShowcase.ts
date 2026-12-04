import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Environment } from '../render/Environment';
import { makeBoardModel } from '../render/BoardModel';
import { RiderModel, type RiderPose } from '../render/RiderModel';

/**
 * Dev page (rider.html): the third-person rider and board on snow under the game's lighting.
 * ?pose=stand|toe|heel|crouch|grab|air|windup|wobble|cycle  &grab=Indy|Method|...  &switch  &sink=0..1  ?yaw=rad  ?dist=m  ?board (board only, close)
 */
const params = new URLSearchParams(location.search);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.02, 6000);
const env = new Environment(scene, 1337, 2048, 8);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf2f5fa, roughness: 0.8 }));
ground.receiveShadow = true;
scene.add(ground);

const board = makeBoardModel();
board.position.y = 0.002;
const rider = new RiderModel();
if (!params.has('board')) board.add(rider.root);
scene.add(board);
let tris = 0;
board.traverse((o) => { if (o instanceof THREE.Mesh) { const g = o.geometry as THREE.BufferGeometry; tris += (g.index ? g.index.count : g.getAttribute('position').count) / 3; } });

const POSES: Record<string, Partial<RiderPose>> = {
  stand: {}, toe: { edge: 1 }, heel: { edge: -1 }, crouch: { compression: 1 }, grab: { grab: 1, compression: 0.6, air: true },
  air: { air: true, compression: 0.3 }, windup: { windup: 1, compression: 0.3 }, wobble: { wobble: 1, edge: 0.3 },
};
const pose: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, speed: 12, wobble: 0 };
const which = params.get('pose') ?? 'stand';

const controls = new OrbitControls(camera, renderer.domElement);
const yaw = Number(params.get('yaw') ?? 0.9);
const dist = Number(params.get('dist') ?? (params.has('board') ? 2 : 3.4));
const ty = params.has('board') ? 0.1 : 0.85;
controls.target.set(0, ty, 0);
camera.position.set(Math.sin(yaw) * dist, ty + dist * 0.25, Math.cos(yaw) * dist);
controls.update();
const info = document.createElement('div');
info.style.cssText = 'position:fixed;left:8px;top:8px;color:#fff;font:12px monospace;text-shadow:0 0 3px #000';
document.body.appendChild(info);
let last = performance.now(), t = 0;
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now; t += dt;
  Object.assign(pose, { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, wobble: 0 });
  if (which === 'cycle') { pose.edge = Math.sin(t * 1.3); pose.compression = 0.3 + 0.3 * Math.sin(t * 2.1); }
  else Object.assign(pose, POSES[which] ?? {});
  pose.grabKind = params.get('grab') ?? '';
  pose.switchStance = params.has('switch');
  pose.sink = Number(params.get('sink') ?? 0);
  rider.update(dt, pose);
  env.update(camera.position, controls.target);
  renderer.render(scene, camera);
  info.textContent = `pose ${which} | rider+board ${Math.round(tris)} tris | calls ${renderer.info.render.calls}`;
});
(window as unknown as { __rider: unknown }).__rider = { rider, board, camera, controls };
