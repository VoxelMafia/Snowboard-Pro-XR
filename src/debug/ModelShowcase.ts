import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Environment } from '../render/Environment';
import { makeRail } from '../physics/Rails';
import { RailRenderer } from '../render/RailRenderer';
import type { Feature, FeaturePlacer } from '../terrain/FeaturePlacer';
import {
  boulderGeometry, chairGeometry, fenceGeometry, hutGeometry, liftTowerGeometry, pisteMarkerGeometry, setModelDetail, spruceGeometry,
} from '../render/Models';
import { spruceMaterial } from '../render/SpruceMaterial';
import { signGeometry, signMaterial } from '../render/Signage';
import { SnowcatModel } from '../living/SnowcatModel';
import { NIGHT_GLOW } from '../render/BoardModel';
import { CarModel } from '../progress/CarModel';

/**
 * Dev page (models.html): every environment model on a snow plane under the game's lighting, for
 * close-up review. ?quest shows the Quest builds; ?focus=tree|treeFar|rock|tower|chair|hut|marker|fence
 * frames one model. ?machine=cat shows the snowcat alone, driving on the spot, ?machine=car the car (off = metres away as
 * the detail levels see it, night = 0..1, yaw, up, near = the eye's place).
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
  treeFar: [spruceGeometry(7, 'far'), new THREE.Vector3(-14, 0, 0), 9],
  rock: [boulderGeometry(), new THREE.Vector3(-3, 0, 3), 3],
  tower: [liftTowerGeometry(), new THREE.Vector3(2, 0, -3), 13],
  chair: [chairGeometry(), new THREE.Vector3(6, 4, 2), 4],
  hut: [hutGeometry(), new THREE.Vector3(12, 0, -2), 10],
  marker: [pisteMarkerGeometry(), new THREE.Vector3(-1, 0, 6), 2.5],
  fence: [fenceGeometry(), new THREE.Vector3(4, 0, 7), 4],
};
const signs: Record<string, [THREE.BufferGeometry, THREE.Vector3, number]> = {
  signs: [signGeometry('signBlue'), new THREE.Vector3(-14, 0, 6), 3],
  trailmap: [signGeometry('trailMap'), new THREE.Vector3(-14, 0, -4), 5],
  gate: [signGeometry('freerideGate'), new THREE.Vector3(-22, 0, 2), 8],
};
const sm = signMaterial();
for (const [k, [g, p]] of Object.entries(signs)) {
  const m = new THREE.Mesh(g, sm);
  m.position.copy(p);
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  if (k === 'signs') {
    for (const [i, kind] of (['signRed', 'signBlack'] as const).entries()) {
      const m2 = new THREE.Mesh(signGeometry(kind), sm);
      m2.position.set(p.x + 0.8 * (i + 1), 0, p.z);
      scene.add(m2);
    }
  }
}
let tris = 0;
for (const [g, p] of Object.values(models)) {
  const m = new THREE.Mesh(g, g.hasAttribute('aBough') ? spruceMaterial() : mat);
  m.position.copy(p);
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  tris += g.getAttribute('position').count / 3;
}
// Park: a round-bar rail and a box on flat snow, fed through the real RailRenderer.
const parkFeatures = [
  { kind: 'rail', id: 1, topStart: 0.45, topEnd: 0.7, a: new THREE.Vector3(-6, 0.45, 10), b: new THREE.Vector3(-6, 0.7, 20) },
  { kind: 'box', id: 2, topStart: 0.3, topEnd: 0.3, a: new THREE.Vector3(-2, 0.3, 10), b: new THREE.Vector3(-2, 0.3, 20) },
];
const fakePlacer = {
  featuresIn: () => parkFeatures as unknown as Feature[],
  snowUnder: (_x: number, _z: number, _s: number, up: THREE.Vector3) => { up.set(0, 1, 0); return 0; },
  railFor: (f: Feature) => {
    const p = parkFeatures.find((x) => x.id === f.id)!;
    return makeRail(p.id, p.kind as 'rail' | 'box', p.a, p.b);
  },
} as unknown as FeaturePlacer;
const park = new RailRenderer(fakePlacer, 2, !params.has('quest'));
park.update(0, 0);
scene.add(park.group);
models['park'] = [new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([], 3)), new THREE.Vector3(-4, 0, 15), 7];
Object.assign(models, signs);
/** One of the machines alone, in place of all the rest. */
const machine = ((): ((dt: number) => void) | null => {
  const name = params.get('machine'), num = (key: string, other: number): number => Number(params.get(key) ?? other);
  if (!name) return null;
  for (const o of [...scene.children]) if ((o as THREE.Mesh).isMesh && o !== ground && !(o as THREE.Mesh).geometry.type.includes('Sphere') && o !== env.sun) if (o.position.lengthSq() > 0) o.visible = false;
  park.group.visible = false;
  const fine = !params.has('quest'), off = num('off', 0), night = num('night', 0);
  NIGHT_GLOW.value = night;
  if (night) { env.sun.intensity *= 1 - 0.93 * night; env.fill.intensity *= 1 - 0.85 * night; }
  if (name === 'car') { const car = new CarModel(fine); let t = 0; scene.add(car.root); return (dt) => { t += dt; car.update(t % 0.8 < 0.45 ? 1 : 0.08, true, off); }; }
  const cat = new SnowcatModel(fine);
  cat.setNight(night);
  scene.add(cat.root);
  return (dt) => cat.update(dt, 3 * dt, off);
})();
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
if (machine) {
  const far = Number(params.get('near') ?? 9), up = Number(params.get('up') ?? 0.3);
  controls.target.set(0, Number(params.get('y') ?? 1.3), Number(params.get('z') ?? 0));
  camera.position.set(Math.sin(yaw) * Math.cos(up) * far, controls.target.y + Math.sin(up) * far, controls.target.z + Math.cos(yaw) * Math.cos(up) * far);
}
controls.update();
const info = document.createElement('div');
info.style.cssText = 'position:fixed;left:8px;top:8px;color:#fff;font:12px monospace;text-shadow:0 0 3px #000';
info.textContent = Object.entries(models).map(([k, [g]]) => `${k} ${g.getAttribute('position').count / 3} tris`).join(' | ') + ` | total ${tris}`;
document.body.appendChild(info);
let last = 0;
renderer.setAnimationLoop((now) => {
  machine?.(Math.min(0.05, (now - last) / 1000));
  last = now;
  env.update(camera.position, controls.target);
  renderer.render(scene, camera);
  if (machine) info.textContent = `${renderer.info.render.triangles} triangles, ${renderer.info.render.calls} calls (with the ground, the sky and the shadow)`;
});
