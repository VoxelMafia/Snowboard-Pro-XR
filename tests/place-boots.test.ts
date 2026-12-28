import { expect, it } from 'vitest';
import * as THREE from 'three';
import { bootsOf, makeBoardModel } from '../src/render/BoardModel';
import { RiderModel } from '../src/render/RiderModel';

/**
 * A rider on a board in a scene, as main.ts builds them, moved and posed for `frames` frames. Gives every part's
 * place as left by placeBoots (`early`: what the rider's own shadow reads, drawn before the picture) and after the
 * picture's own walk (`late`), and where the boots sit.
 */
function ride(twice: boolean, frames: number) {
  const scene = new THREE.Scene(), carrier = new THREE.Group(), board = makeBoardModel(), rider = new RiderModel();
  scene.add(carrier); carrier.add(board); board.add(rider.root);
  const boots = bootsOf(board), inBoot = (o: THREE.Object3D): boolean => boots.some((b) => { let p: THREE.Object3D | null = o; while (p && p !== b) p = p.parent; return !!p; });
  const turn = new THREE.Quaternion(), lift = new THREE.Euler();
  const pose = { edge: 0.6, foreAft: -0.3, compression: 0.4, windup: 0.5, grab: 1, air: true, speed: 14, grabKind: 'Method', feetOut: [1, 0] as [number, number], landIn: 3 };
  const early: number[] = [], late: number[] = [], sit: number[] = [];
  for (let f = 0; f < frames; f++) {
    // (the board and what carries it move every frame, so last frame's places are all stale)
    carrier.position.set(f * 0.4, 2 + Math.sin(f) * 0.3, -f * 0.7);
    board.position.set(0.02 * f, 0.1, 0); board.quaternion.setFromEuler(lift.set(0.2 * Math.sin(f * 0.3), f * 0.11, 0.4 * Math.cos(f * 0.2)));
    rider.update(1 / 60, pose);
    // (a stunt moves the drawn board after the body is posed: RiderModel.stuntBoard)
    board.position.y += 0.2 + 0.1 * Math.sin(f * 0.7); board.quaternion.multiply(turn.setFromEuler(lift.set(0.3, 0.1 * f, -0.2)));
    // (as it was: the body placed part by part before the boots are, and then board and body once more)
    if (twice) rider.root.updateMatrixWorld(true);
    rider.placeBoots(board, boots);
    if (f < frames - 1) { scene.updateMatrixWorld(); continue; }
    board.traverse((o) => { if (!inBoot(o)) early.push(...o.matrixWorld.elements); });
    scene.updateMatrixWorld(); // (the picture's own walk before it draws)
    board.traverse((o) => { if (!inBoot(o)) late.push(...o.matrixWorld.elements); });
    for (const b of boots) sit.push(...b.position.toArray(), ...b.quaternion.toArray(), ...b.matrixWorld.elements);
  }
  // (a foot is out of its binding, so its boot's place comes from the body's and the board's places)
  expect(boots.some((b) => b.position.distanceTo(b.userData.rest as THREE.Vector3) > 0.05)).toBe(true);
  expect(early.length).toBeGreaterThan(500);
  expect(early.some((v) => v !== v)).toBe(false);
  return { early, late, sit };
}

it('placing the boots leaves every part of body and board where the picture will draw it', () => {
  // The rider's own shadow is drawn before the picture's walk over the scene and reads the parts as they are then.
  const { early, late } = ride(false, 60);
  expect(early).toEqual(late);
});

it('boots and parts end up exactly where placing the body a second time first put them', () => {
  const once = ride(false, 60), twice = ride(true, 60);
  expect(once.sit).toEqual(twice.sit);
  expect(once.late).toEqual(twice.late);
  expect(once.early).toEqual(twice.early);
});
