// The glacier's ice walls on a plain snowy slope, in the game's own sky, sun and snow, without the game.
// ?view=<name> or ?eye=s,l,h&at=s,l,h  ?phase=0..1 (time of day; 0 golden hour)  ?q=quest  ?seed=  ?turn=deg (sun's side)  ?free (drag to look round)
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { valueNoise2 } from '../../src/core/Rng';
import { DayCycle } from '../../src/living/DayCycle';
import { Environment, PALETTE, SKY_LOOK, SUN_DIR } from '../../src/render/Environment';
import { IceWallView } from '../../src/render/IceWallView';
import { PostFX } from '../../src/render/PostFX';
import { createSnowMaterial, setSnowDetail } from '../../src/render/SnowMaterial';
import { stableShadows } from '../../src/render/StableShadows';
import { buildIceWall, type IceWall } from '../../src/terrain/IceWalls';
import { SlopeSpline } from '../../src/terrain/SlopeSpline';

const q = new URLSearchParams(location.search), num = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d);
const desktop = q.get('q') !== 'quest', seed = num('seed', 1337);
const turn = (num('turn', 0) * Math.PI) / 180, sx = SUN_DIR.x, sz = SUN_DIR.z;
SUN_DIR.set(sx * Math.cos(turn) - sz * Math.sin(turn), SUN_DIR.y, sx * Math.sin(turn) + sz * Math.cos(turn));

const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
stableShadows();
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(num('fov', 62), innerWidth / innerHeight, 0.05, 6000);
const env = new Environment(scene, seed, desktop ? 2048 : 1024, desktop ? 56 : 25, desktop ? 576 : 192, false);
const day = new DayCycle({ sunDir: SUN_DIR, sun: env.sun, fill: env.fill, fog: (scene.fog as THREE.FogExp2).color, palette: PALETTE, sky: SKY_LOOK, range: env.range });

const spline = new SlopeSpline({ seed });
const heightLocal = (s: number, l: number): number => spline.y(s) + valueNoise2(5, s / 38, l / 31) * 2.2 + valueNoise2(6, s / 11, l / 13) * 0.35;
const terrain = { ask: () => true, heightLocal };

// The slope, drawn in the terrain's snow.
setSnowDetail(desktop);
{
  const cell = 1.6, ns = 360, nl = 300, s0 = 0, l0 = -240, n = (ns + 1) * (nl + 1), pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), idx: number[] = [], w = new Float64Array(2);
  for (let i = 0, k = 0; i <= ns; i++) for (let j = 0; j <= nl; j++, k++) {
    const s = s0 + i * cell, l = l0 + j * cell;
    spline.toWorldXZ(s, l, w);
    pos.set([w[0]!, heightLocal(s, l), w[1]!], k * 3); uv.set([l / 4, s / 4], k * 2);
    if (i < ns && j < nl) idx.push(k, k + 1, k + nl + 1, k + 1, k + nl + 2, k + nl + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aPiste', new THREE.BufferAttribute(new Float32Array(n), 1)); g.setAttribute('aRock', new THREE.BufferAttribute(new Float32Array(n), 1));
  g.setAttribute('aRelief', new THREE.BufferAttribute(new Float32Array(n * 2), 2)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.97), 3));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, createSnowMaterial(seed));
  m.receiveShadow = true;
  scene.add(m);
}

// One wall of 120 m, a little bent, and a short one behind it.
const at = (s: number, l: number, h: number, w: number) => ({ s, l, h, w });
const walls: IceWall[] = [
  ...buildIceWall(seed, { id: 1, path: [at(100, 3, 9, 8), at(114, 0, 14, 11), at(130, -2, 17, 13), at(146, -2, 13, 11), at(162, 1, 16, 12), at(178, 4, 18, 13), at(194, 5, 13, 10), at(208, 4, 14, 9), at(220, 2, 9, 7)] }),
  ...buildIceWall(seed, { id: 2, path: [at(250, 40, 10, 8), at(262, 38, 14, 9), at(276, 40, 11, 8), at(290, 44, 8, 7)] }),
];
const view = new IceWallView({ walls: (k, b) => (k === 0 && b === 0 ? walls : []), ready: () => true }, terrain, spline, { desktop, shadows: true, sectionLength: 1000, band: 200 });
scene.add(view.group);

const VIEWS: Record<string, [number[], number[]]> = {
  // sun behind the wall (from its left side), 10, 40 and 200 m off
  back10: [[138, -19, 2], [160, 0, 6]], back40: [[118, -44, 5], [165, 2, 6]], back200: [[8, -110, 12], [165, 0, 5]],
  // sun on it (from its right side)
  front10: [[172, 22, 2], [150, 0, 6]], front40: [[190, 48, 5], [150, 0, 6]], front200: [[60, 180, 12], [165, 0, 5]],
  // along it, as a rider comes past, on either side
  ride: [[84, -14, 2.6], [135, -7, 4]], rideR: [[84, 17, 2.6], [135, 12, 4]], close: [[128, -13, 1.7], [136, -5, 4]], closeR: [[170, 15, 1.7], [163, 6, 4]],
  up: [[232, -10, 2], [190, 3, 9]], end: [[78, 4, 3], [104, 2, 3]], top: [[120, -30, 34], [160, 2, 6]],
};
const v = VIEWS[q.get('view') ?? 'back40'] ?? VIEWS.back40!, read = (k: string, d: number[]): number[] => (q.has(k) ? q.get(k)!.split(',').map(Number) : d);
const place = (p: number[]): THREE.Vector3 => { const w = spline.toWorldXZ(p[0]!, p[1]!, new Float64Array(2)); return new THREE.Vector3(w[0], heightLocal(p[0]!, p[1]!) + p[2]!, w[1]); };
const eye = read('eye', v[0]), look = read('at', v[1]);
camera.position.copy(place(eye));
camera.lookAt(place(look));
const orbit = q.has('free') ? new OrbitControls(camera, renderer.domElement) : null;
orbit?.target.copy(place(look));
const slider = document.querySelector<HTMLInputElement>('#phase')!, info = document.querySelector('#info')!;
slider.value = String(num('phase', 0));
if (!q.has('free')) document.querySelector<HTMLElement>('#ui')!.style.display = 'none';
const post = desktop ? new PostFX(renderer, scene, camera, SUN_DIR) : null;
let frames = 0, most = 0, sum = 0;
renderer.setAnimationLoop(() => {
  orbit?.update();
  day.set(Number(slider.value));
  const t0 = performance.now();
  view.update(eye[0]!, eye[1]!);
  const ms = performance.now() - t0;
  most = Math.max(most, ms); sum += ms;
  env.update(camera.position, desktop ? camera.position.clone().lerp(place(look), 0.6) : camera.position);
  if (post) post.render(1 / 60); else renderer.render(scene, camera);
  if (view.settled) frames++;
  const drawn = view.group.children.filter((c) => c.visible) as THREE.Mesh[];
  info.textContent = `${drawn.length} meshes, ${drawn.reduce((n, m) => n + m.geometry.drawRange.count / 3, 0)} triangles`;
  Object.assign(window, { __ready: frames > 6, __info: { drawn: drawn.map((m) => m.geometry.drawRange.count / 3), worstMs: +most.toFixed(2), buildMs: +sum.toFixed(1), blocks: walls.map((w) => w.blocks.length) } });
});
