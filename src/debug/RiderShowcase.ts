import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Environment, SUN_DIR } from '../render/Environment';
import { swingCloth } from '../render/ClothSwing';
import { RiderShadow } from '../render/RiderShadow';
import { stableShadows } from '../render/StableShadows';
import { bootsOf, makeBoardModel, setBoardGlow } from '../render/BoardModel';
import { RiderModel, type RiderPose } from '../render/RiderModel';
import { Stunt, type StuntKind } from '../physics/Stunts';

/**
 * Dev page (rider.html): the third-person rider and board on snow under the game's lighting.
 * &feet=front|back|both (super moves: feet out of the bindings) &look=One-foot|Can-can|No-foot|Superman  &boardoff (the board up in the hands)
 * &stunt=Skyscraper,Whirlybird,Lighthouse,Headliner (one after the other, then back on; &air, &switch)
 * &shade=512&cell=0.02: the rider's own shadow as the headset draws it (texels across, and how coarse what throws it)
 * ?pose=stand|toe|heel|crouch|grab|air|windup|wobble|cycle|hold|idle|carve|heelcarve|nosepress|tailpress|spin|tuck|layout|cork|rail|boardslide|blindslide|poke|bone|shifty|land  &grab=Indy|Method|... &take (reach, hold, let go in a loop)  &switch  &sink=0..1  ?yaw=rad  ?dist=m  ?board (board only, close)
 */
const params = new URLSearchParams(location.search);
stableShadows();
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
const ownShade = params.has('noshade') ? null : new RiderShadow(Number(params.get('shade') ?? 1024), Number(params.get('cell') ?? 0)), hips = new THREE.Vector3();
setBoardGlow(Number(params.get('night') ?? 0)); // ?night=1 shows the edge glowing
board.position.y = 0.002;
const rider = new RiderModel();
if (!params.has('board')) board.add(rider.root);
scene.add(board);
if (ownShade) void rider.ready.then(() => rider.castInto(ownShade));
let tris = 0;
board.traverse((o) => { if (o instanceof THREE.Mesh) { const g = o.geometry as THREE.BufferGeometry; tris += (g.index ? g.index.count : g.getAttribute('position').count) / 3; } });

const POSES: Record<string, Partial<RiderPose>> = {
  stand: {}, toe: { edge: 1 }, heel: { edge: -1 }, crouch: { compression: 1 }, grab: { grab: 1, compression: 0.6, air: true },
  air: { air: true, compression: 0.3 }, windup: { windup: 1, compression: 0.3 }, wobble: { wobble: 1, edge: 0.3 },
  hold: { holding: true, speed: 0 }, idle: { speed: 0 }, carve: { edge: 1, edgeAngle: 1, compression: 0.5 },
  heelcarve: { edge: -1, edgeAngle: -1, compression: 0.5 }, nosepress: { foreAft: 1 }, tailpress: { foreAft: -1 },
  spin: { air: true, spinRate: 7, compression: 0.3 }, tuck: { air: true, compression: 0.9 }, layout: { air: true, compression: 0 },
  cork: { air: true, compression: 0.5, spinRate: 6 }, rail: { rail: 'fiftyFifty', railLean: 0.15 },
  boardslide: { rail: 'boardslide', railDir: 1, railLean: 0.1 }, blindslide: { rail: 'boardslide', railDir: -1, railLean: -0.1 },
  poke: { grab: 1, compression: 0.6, air: true, foreAft: 1 }, bone: { grab: 1, compression: 0.6, air: true, edge: 1 },
  shifty: { air: true, windup: 1, compression: 0.3 }, land: {}, spin360: {},
  longspin: { air: true, spinRate: 7, airStyle: -1 }, tightspin: { air: true, spinRate: 7, airStyle: 1 }, longair: { air: true, airStyle: -1 }, tightair: { air: true, airStyle: 1 },
  crashtoe: { speed: 3, crash: { time: 2, strength: 1, throwToe: 1, throwNose: 0.3, tumble: 0, settled: true } },
  crashheel: { speed: 3, crash: { time: 2, strength: 1, throwToe: -1, throwNose: 0, tumble: 0, settled: true } },
  tumble: { speed: 8, crash: { time: 0.3, strength: 1, throwToe: -1, throwNose: 0.5, tumble: 1.2, settled: false } },
};
const showFeet: [number, number] = [0, 0];
const pose: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, speed: 12, wobble: 0 };
const which = params.get('pose') ?? 'stand';

const controls = new OrbitControls(camera, renderer.domElement);
const yaw = Number(params.get('yaw') ?? 0.9);
const dist = Number(params.get('dist') ?? (params.has('board') ? 2 : 3.4));
const lifted = !!POSES[which]?.air && !['tuck', 'layout', 'cork'].includes(which);
const ty = params.has('ty') ? Number(params.get('ty')) : params.has('board') ? 0.1 : 0.85 + (lifted ? 0.75 : 0);
controls.target.set(0, ty, 0);
camera.position.set(Math.sin(yaw) * dist, ty + dist * 0.25, Math.cos(yaw) * dist);
controls.update();
const info = document.createElement('div');
info.style.cssText = 'position:fixed;left:8px;top:8px;color:#fff;font:12px monospace;text-shadow:0 0 3px #000';
document.body.appendChild(info);
let last = params.has('manual') ? 0 : performance.now(), t = 0, spun = 0, wasUp = false;
const stunts = (params.get('stunt') ?? '').split(',').filter(Boolean) as StuntKind[], stunt = new Stunt();
let stuntT = 0, stuntAt = 0;
/** One step of the row of stunts: each held for &keep s, back on the board after the last, then over again. */
function playStunt(dt: number): void {
  const hold = Number(params.get('keep') ?? 0.7), i = stunts.indexOf(stunt.to);
  stunt.tail = params.has('switch');
  stuntT += dt;
  let want: StuntKind = stunt.to === '' ? (stunt.closing || stuntT < 0.3 ? '' : stunts[0]!) : stunt.to;
  if (stunt.to !== '' && stunt.held > hold) want = stunts[i + 1] ?? '';
  if (stuntT > 0.3 && !stunt.active && stuntAt > 0) { stuntAt = 0; want = ''; stuntT = -0.8; }
  if (stunt.active) stuntAt = 1;
  stunt.step(want, 99, dt);
}
const Y_AXIS = new THREE.Vector3(0, 1, 0), spinQ = new THREE.Quaternion();
const X_AXIS = new THREE.Vector3(1, 0, 0), Z_AXIS = new THREE.Vector3(0, 0, 1), pivot = new THREE.Vector3(), edgeQ = new THREE.Quaternion();
renderer.setAnimationLoop(() => {
  const now = params.has('manual') ? (window as unknown as { __now?: number }).__now ?? last : performance.now(); // (&manual: a tool sets __now, ms, and every frame is one step)
  if (params.has('manual') && now === last) return;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now; t += dt;
  Object.assign(pose, { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, wobble: 0, speed: 12, holding: false,
    edgeAngle: undefined, spinRate: 0, flipAngle: 0, landIn: 1, landYaw: 0, airStyle: 0, rail: null, railLean: 0, railDir: 0, crash: null });
  if (which === 'cycle') { pose.edge = Math.sin(t * 1.3); pose.compression = 0.3 + 0.3 * Math.sin(t * 2.1); }
  else Object.assign(pose, POSES[which] ?? {});
  if (params.has('take')) pose.grab = t % 2.4 > 0.4 && t % 2.4 < 1.7 ? 1 : 0; // the whole grab over and over: reach, hold, let go
  pose.grabKind = params.get('grab') ?? '';
  const feet = params.get('feet');
  if (feet || params.has('boardoff')) {
    // Out and back in, over and over, so the ease can be judged; &hold keeps it out.
    const k = params.has('hold') ? 1 : Math.min(1, Math.max(0, Math.min((t % 3) / 0.3, (2.6 - (t % 3)) / 0.3)));
    showFeet[0] = feet === 'front' || feet === 'both' || params.has('boardoff') ? k : 0;
    showFeet[1] = feet === 'back' || feet === 'both' || params.has('boardoff') ? k : 0;
    pose.feetOut = showFeet;
    pose.boardOff = params.has('boardoff') ? k : 0;
    pose.superLook = (params.get('look') ?? (params.has('boardoff') ? 'Board-off' : feet === 'both' ? 'No-foot' : 'One-foot')) as RiderPose['superLook'] & string;
  }
  pose.switchStance = params.has('switch');
  pose.sink = Number(params.get('sink') ?? 0);
  // Flips turn the board about the hips (3 rad/s) so the shape and spotting can be judged mid-rotation.
  const flips = which === 'tuck' || which === 'layout' || which === 'cork';
  if (flips) pose.flipAngle = t * 3;
  if (which === 'land' && (t % 1.6) < dt) rider.land(7);
  // A whole 360 over and over: wind up in the crouch, off the lip, round once, open for the landing, ride out.
  let hop = 0;
  if (which === 'spin360') {
    const T = t % 3.6, AIR = 1.2, u = T - 0.9, up = u >= 0 && u < AIR;
    if (T < dt) spun = 0;
    if (T > 0.3 && u < 0) { pose.compression = 0.8; pose.windup = 1; }
    if (up) {
      // The rate a rider's spin has: there by a fifth of a second, running out over the last third.
      pose.air = true;
      pose.spinRate = 6.59 * Math.min(1, u / 0.2) * Math.min(1, 0.12 + (AIR - u) / 0.38);
      spun += pose.spinRate * dt;
      pose.landIn = AIR - u;
      pose.landYaw = -spun;
      pose.compression = 0.3;
      hop = 3.2 * u * (AIR - u);
    }
    if (wasUp && !up) rider.land(5);
    wasUp = up;
  }
  if (stunts.length) {
    playStunt(dt);
    pose.stunt = stunt;
    pose.air = params.has('air');
    pose.rail = pose.air ? null : 'fiftyFifty';
    board.position.set(0, params.has('air') ? 0.75 : 0.002, 0); board.quaternion.identity(); // (the board as it rides, before the stunt moves it)
  }
  swingCloth(dt, 0, 0, params.has('still') ? 0 : -(pose.speed ?? 0)); // (nose first, along -z)
  rider.update(dt, pose);
  if (!stunts.length) rider.placeBoots(board, bootsOf(board));
  if (params.has('noboots')) for (const b of bootsOf(board)) b.visible = false;
  // &at=rad freezes the shown flip rotation (the pose still flips, so the shape stays on).
  board.quaternion.setFromAxisAngle(X_AXIS, flips ? (params.has('at') ? Number(params.get('at')) : pose.flipAngle!) : -rider.press);
  if (pose.edgeAngle) board.quaternion.multiply(edgeQ.setFromAxisAngle(Z_AXIS, -pose.edgeAngle)); // carve: roll onto the edge
  const pz = flips ? 0 : -Math.sign(rider.press) * 0.62, py = flips ? 0.9 : 0;
  pivot.set(0, py, pz);
  board.position.copy(pivot).sub(pivot.clone().applyQuaternion(board.quaternion)).setY(board.position.y + 0.002);
  if (which === 'spin360') { board.quaternion.premultiply(spinQ.setFromAxisAngle(Y_AXIS, spun)); board.position.y += hop; }
  if (lifted || (stunts.length && params.has('air'))) board.position.y += 0.75; // air poses hang above the snow so a tweaked board is clear of it
  rider.tweakBoard(board);
  if (stunts.length) { rider.stuntBoard(board); rider.placeBoots(board, bootsOf(board)); }
  env.update(camera.position, controls.target);
  board.updateMatrixWorld();
  ownShade?.draw(renderer, rider.centre(hips), SUN_DIR);
  renderer.render(scene, camera);
  info.textContent = `pose ${which} | rider+board ${Math.round(tris)} tris | calls ${renderer.info.render.calls}`;
});
(window as unknown as { __rider: unknown }).__rider = { rider, board, camera, controls, stunt, renderer, scene, draw: () => renderer.render(scene, camera), get t() { return t; } };
