import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Environment } from '../render/Environment';
import { cabinShape, chairShape, type Shape } from '../lifts/Carriers';
import { LiftMesh, turnWheels } from '../lifts/LiftKit';
import { chairBottom, chairTop, gondolaStation } from '../lifts/Stations';
import { towerShape } from '../lifts/Towers';
import type { Detail } from '../render/Shapes';

/**
 * Dev page (lifts.html): the gondola and the chairlift close up under the game's light. ?how=fine|light|far,
 * ?night=1, ?eye=x,y,z&at=x,y,z; `window.__look(eye, at)` moves the camera. The gondola's valley station
 * stands at x = 0 (mirrored: x = 45), the chairlift's bottom at x = 90 and top at x = 130, towers at z = 30.
 */
const q = new URLSearchParams(location.search), how = (q.get('how') ?? 'fine') as Detail, night = Number(q.get('night') ?? 0);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.05, 6000);
const env = new Environment(scene, 1337, 2048, 40);
const snow = new THREE.Mesh(new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2).translate(0, -0.6, 0), new THREE.MeshStandardMaterial({ color: 0xf2f5fa, roughness: 0.8 }));
snow.receiveShadow = true;
scene.add(snow);
if (night) scene.traverse((o) => { if ((o as THREE.Light).isLight) (o as THREE.Light).intensity *= 0.06; });

const put = (s: Shape, x: number, y: number, z: number, yaw: number, open: number, load: number, hex: number, number = 4, hall = 0): void => {
  for (const g of [s.solid, s.glass]) {
    if (!g) continue;
    const m = new LiftMesh(g, 1, g === s.glass, true);
    m.put(0, new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z), open, load, number, hall);
    new THREE.Color(hex).toArray(m.tint.array as Float32Array); m.show(1);
    scene.add(m.mesh);
  }
};
const G = { top: false, grip: 4.4, half: 2.2, wheelZ: -6.5, mouthZ: 4, fast: 6, slow: 1.1 }, C = { top: false, grip: 3.3, half: 2.6, wheelZ: -4.5, mouthZ: 5.4, fast: 5, slow: 0.9 };
put(gondolaStation(G, how, false), 0, 0, 0, 0, 1.5, 0, 0xffffff, 0, 1);
put(gondolaStation({ ...G, top: true }, how, true), 45, 0, 0, 0, 1.5, 0, 0xffffff, 0, 1);
put(chairBottom(C, how), 90, 0, 0, 0, 1.5, 0, 0xffffff, 0, 1);
put(chairTop({ ...C, top: true }, how), 130, 0, 0, 0, 1.5, 0, 0xffffff, 0, 1);
const cabin = cabinShape(how), chair = chairShape(how);
put(cabin, -2.2, 4.4, -1.5, Math.PI, 1, 0.31, 0xff3b6b, 6); put(cabin, 2.2, 4.4, 1.2, 0, 0.4, 0.77, 0x19c3ff, 11);
put(cabin, 2.2, 14.3, 22, 0, 0, 0.52, 0xffb000, 2);
put(chair, 92.6, 3.3, 0.6, 0, 1, 0.43, 0xffb000, 7); put(chair, 87.4, 3.3, 0.6, Math.PI, 1, 0, 0x2fe07a, 8);
put(chair, 92.6, 10.2, 22, 0, 0, 0.64, 0x19c3ff, 9); put(chair, 127.4, 3.3, 2, Math.PI, 0.9, 0.2, 0xff3b6b, 3);
put({ solid: towerShape({ rope: 14.3, half: 2.2, wheels: 8, speed: 6 }, how), glass: null }, 0, -0.6, 30, 0, 0, 0, 0xffffff, 2);
put({ solid: towerShape({ rope: 10.2, half: 2.6, wheels: 6, speed: 5 }, how), glass: null }, 90, -0.6, 30, 0, 4, 0, 0xffffff, 5);

const controls = new OrbitControls(camera, renderer.domElement), three = (k: string, d: string): [number, number, number] => (q.get(k) ?? d).split(',').map(Number) as [number, number, number];
const look = (eye: [number, number, number], at: [number, number, number]): void => { camera.position.set(...eye); controls.target.set(...at); controls.update(); };
look(three('eye', '-22,6,18'), three('at', '0,3,0'));
Object.assign(window, { __look: look });
renderer.setAnimationLoop(() => {
  turnWheels(1 / 60, night);
  env.update(camera.position, controls.target);
  renderer.render(scene, camera);
  Object.assign(window, { __drawn: renderer.info.render });
});
