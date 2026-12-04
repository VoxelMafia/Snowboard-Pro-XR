import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Environment } from '../render/Environment';
import {
  boulderGeometry, chairGeometry, fenceGeometry, hutGeometry, liftTowerGeometry, pisteMarkerGeometry, setModelDetail, spruceGeometry,
} from '../render/Models';

/**
 * Dev page (models.html): every environment model on a snow plane under the game's lighting, for
 * close-up review. ?quest shows the Quest builds; ?focus=tree|rock|tower|chair|hut|marker|fence
 * frames one model.
 */
const params = new URLSearchParams(location.search);
setModelDetail(!params.has('quest'));
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 6000);
const env = new Environment(scene, 1337, 2048, 25);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf2f5fa, roughness: 0.8 }));
ground.receiveShadow = true;
scene.add(ground);
const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
const models: Record<string, [THREE.BufferGeometry, THREE.Vector3, number]> = {
  tree: [spruceGeometry(), new THREE.Vector3(-8, 0, 0), 9],
  rock: [boulderGeometry(), new THREE.Vector3(-3, 0, 3), 3],
  tower: [liftTowerGeometry(), new THREE.Vector3(2, 0, -3), 13],
  chair: [chairGeometry(), new THREE.Vector3(6, 4, 2), 4],
  hut: [hutGeometry(), new THREE.Vector3(12, 0, -2), 10],
  marker: [pisteMarkerGeometry(), new THREE.Vector3(-1, 0, 6), 2.5],
  fence: [fenceGeometry(), new THREE.Vector3(4, 0, 7), 4],
};
let tris = 0;
for (const [g, p] of Object.values(models)) {
  const m = new THREE.Mesh(g, mat);
  m.position.copy(p);
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  tris += g.getAttribute('position').count / 3;
}
const controls = new OrbitControls(camera, renderer.domElement);
const focus = models[params.get('focus') ?? ''];
const yaw = Number(params.get('yaw') ?? 0.6);
if (focus) {
  const [, p, size] = focus;
  controls.target.set(p.x, p.y + size * 0.45, p.z);
  camera.position.set(p.x + Math.sin(yaw) * size * 1.4, p.y + size * 0.6, p.z + Math.cos(yaw) * size * 1.4);
} else {
  controls.target.set(2, 3, 0);
  camera.position.set(2 + Math.sin(yaw) * 26, 9, Math.cos(yaw) * 26);
}
controls.update();
const info = document.createElement('div');
info.style.cssText = 'position:fixed;left:8px;top:8px;color:#fff;font:12px monospace;text-shadow:0 0 3px #000';
info.textContent = Object.entries(models).map(([k, [g]]) => `${k} ${g.getAttribute('position').count / 3} tris`).join(' | ') + ` | total ${tris}`;
document.body.appendChild(info);
renderer.setAnimationLoop(() => {
  env.update(camera.position, controls.target);
  renderer.render(scene, camera);
});
