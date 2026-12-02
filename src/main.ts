import * as THREE from 'three';
import { EventBus } from './core/EventBus';
import { GameLoop } from './core/GameLoop';
import { createInput } from './physics/Biomechanics';
import { SnowboardPhysics } from './physics/SnowboardPhysics';
import { ChunkGenerator } from './terrain/ChunkGenerator';
import { SlopeSpline } from './terrain/SlopeSpline';

// Phase 1 debug view: terrain heightfield + a board driven by a scripted carve.
// Desktop/Quest input sources and WebXR arrive in later phases.
const seed = 1337;
const spline = new SlopeSpline({ seed });
const terrain = new ChunkGenerator(spline, { seed });
const bus = new EventBus();
const physics = new SnowboardPhysics(terrain, undefined, bus);
const input = createInput();

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9ec9ff);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.2));
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 2000);

function buildChunkMesh(index: number): THREE.Mesh {
  const c = terrain.getChunk(index);
  const pos = new Float32Array(c.ns * c.nl * 3);
  const w = new Float64Array(2);
  for (let i = 0; i < c.ns; i++) {
    for (let j = 0; j < c.nl; j++) {
      const s = c.s0 + i * terrain.cell;
      const l = -terrain.width / 2 + j * terrain.cell;
      spline.toWorldXZ(s, l, w);
      const k = (i * c.nl + j) * 3;
      pos[k] = w[0]!;
      pos[k + 1] = terrain.heightLocal(s, l);
      pos[k + 2] = w[1]!;
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < c.ns - 1; i++) {
    for (let j = 0; j < c.nl - 1; j++) {
      const a = i * c.nl + j, b = a + 1, d = a + c.nl, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xf4f8ff }));
}
for (let i = 0; i < 40; i++) scene.add(buildChunkMesh(i));

const board = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 1.55), new THREE.MeshLambertMaterial({ color: 0xd2402a }));
scene.add(board);

const start = new Float64Array(2);
spline.toWorldXZ(5, 0, start);
physics.reset(start[0]!, start[1]!, 0, -1, 5);
bus.on('edgeCatch', () => console.info('edge caught: run over'));

const look = new THREE.Vector3();
const loop = new GameLoop({
  step: (dt) => {
    input.edge = Math.sin(physics.state.time * 1.2) * 0.45;
    physics.step(input, dt);
    if (physics.state.crashed) loop.endRun('edgeCatch');
  },
  render: () => {
    const s = physics.state;
    board.position.copy(s.position);
    look.copy(s.position).add(s.forward);
    board.lookAt(look);
    camera.position.copy(s.position).addScaledVector(s.forward, -6).add(new THREE.Vector3(0, 3, 0));
    camera.lookAt(s.position);
    renderer.render(scene, camera);
  },
  onRunEnd: (reason) => console.info('run ended:', reason),
});
renderer.setAnimationLoop((t) => loop.frame(t / 1000));
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
