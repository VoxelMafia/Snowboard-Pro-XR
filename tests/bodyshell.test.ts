import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BodyShell } from '../src/render/BodyShell';
import { PovBody, type PovHand } from '../src/render/PovBody';
import { XRRig } from '../src/vr/XRRig';

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** A rider standing on a board that points along -z, toes toward +x, posed through the first-person body. */
function rider(): { shell: BodyShell; body: PovBody; pose: (left: PovHand | null, right: PovHand | null, regular?: boolean, headY?: number) => void } {
  const shell = new BodyShell(), body = new PovBody();
  shell.cpu = true; // (the drawn shell is posed on the graphics card: pose the arrays too, to read them here)
  body.useSkin(shell);
  body.elbowOut = 1;
  const pose = (left: PovHand | null, right: PovHand | null, regular = true, headY = 1.72): void => {
    const nose = v(0, 0, regular ? -1 : 1);
    body.update(v(0.05, headY, 0), v(0, 1, 0), nose, v(1, 0, 0), v(-1, 0, 0), v(0, 0.05, nose.z * 0.26), v(0, 0.05, -nose.z * 0.26), left, right, regular);
  };
  return { shell, body, pose };
}

/** Pieces a run of triangles falls into, and how many of its edges are the rim of a hole. */
function shape(g: THREE.BufferGeometry, from: number, count: number): { pieces: number; rim: number[] } {
  const index = g.index!, n = g.getAttribute('position').count;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  const edges = new Map<number, number>();
  for (let i = from; i < from + count; i += 3) for (let e = 0; e < 3; e++) {
    const a = index.getX(i + e), b = index.getX(i + ((e + 1) % 3));
    parent[find(a)] = find(b);
    const key = Math.min(a, b) * 100000 + Math.max(a, b);
    edges.set(key, (edges.get(key) ?? 0) + 1);
  }
  const pieces = new Set<number>();
  for (let i = from; i < from + count; i++) pieces.add(find(index.getX(i)));
  const rim: number[] = [];
  for (const [key, c] of edges) if (c === 1) rim.push(Math.floor(key / 100000));
  return { pieces: pieces.size, rim };
}

describe('the first-person body in the headset is one skin', () => {
  it('jacket, shoulders and both sleeves are a single continuous surface, and so are the pants; the whole body is one draw', () => {
    const rig = new XRRig();
    const meshes: THREE.Mesh[] = [];
    rig.body.group.traverse((o) => { if ((o as THREE.Mesh).isMesh && ((o as THREE.Mesh).material as THREE.Material).colorWrite) meshes.push(o as THREE.Mesh); });
    // Two gloves and the clothes: nothing else is drawn of the rider (the helmet is only a shadow).
    expect(meshes.length).toBe(3);

    const shell = new BodyShell(), g = shell.geometry, pos = g.getAttribute('position');
    const jacket = shape(g, 0, shell.jacketIndices), pants = shape(g, shell.jacketIndices, shell.pantsIndices);
    expect(jacket.pieces).toBe(1);
    expect(pants.pieces).toBe(1);
    // The jacket is open only along its hem; the sleeves are closed into it and at the wrists. The pants are closed all round.
    expect(jacket.rim.length).toBeGreaterThan(40);
    for (const i of jacket.rim) expect(Math.abs(pos.getY(i))).toBeLessThan(1e-6);
    expect(pants.rim.length).toBe(0);
    expect(g.index!.count / 3).toBeLessThan(14000);
  }, 20000);

  it('the shoulders sit well below the collar and slope down into the sleeves', () => {
    const { shell, pose } = rider();
    pose({ x: 0.3, y: 1.2, z: -0.4 }, { x: 0.3, y: 1.2, z: 0.4 });
    // Base of the neck as the body places it, and the shoulder joints of the skin.
    const neckY = 1.72 - 0.24, a = shell.shoulder(1, v(0, 0, 0)), b = shell.shoulder(-1, v(0, 0, 0));
    expect(neckY - a.y).toBeGreaterThan(0.1); // the separate sleeves hung 7 cm under the neck, their caps reaching up to it
    expect(neckY - b.y).toBeGreaterThan(0.1);
    expect(a.distanceTo(b)).toBeGreaterThan(0.36);
    // Nothing of the skin out over a shoulder reaches up to the base of the neck any more.
    const pos = shell.geometry.getAttribute('position');
    let top = -Infinity;
    for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getZ(i)) > 0.17 && Math.abs(pos.getZ(i)) < 0.3 && pos.getY(i) > 1.2) top = Math.max(top, pos.getY(i));
    expect(top).toBeLessThan(neckY - 0.02);
    expect(top).toBeGreaterThan(neckY - 0.1);
  });

  it('it follows the arms and legs through every pose without tearing, and each sleeve ends inside its glove cuff', () => {
    const poses: [PovHand | null, PovHand | null][] = [
      [{ x: 0.2, y: 1.23, z: -0.5 }, { x: 0.33, y: 1.37, z: 0.1 }],
      [{ x: 0.15, y: 1.95, z: -0.35 }, { x: 0.15, y: 1.9, z: 0.35 }], // both hands up
      [{ x: 0.05, y: 1.3, z: -0.75 }, { x: 0.05, y: 1.3, z: 0.75 }], // arms out wide
      [{ x: 0.6, y: 1.35, z: -0.2 }, { x: 0.25, y: 1.0, z: 0.3 }], // reaching ahead
      [{ x: 0.3, y: 0.35, z: -0.45 }, { x: 0.3, y: 0.9, z: 0.3 }], // grabbing the board
      [null, null], // hands not tracked: the sleeves hang
    ];
    const a = v(0, 0, 0), b = v(0, 0, 0), c = v(0, 0, 0);
    // One body taken through all of them (building the skin is the slow part).
    const { shell, body, pose } = rider();
    for (const regular of [true, false]) for (const headY of [1.72, 1.2]) for (const [l, r] of poses) {
      // Crouched, the hands come down with the head.
      const low = (h: PovHand | null): PovHand | null => h && { ...h, y: Math.max(0.2, h.y + headY - 1.72) };
      const left = low(l), right = low(r);
      pose(left, right, regular, headY);
      const g = shell.geometry, pos = g.getAttribute('position'), index = g.index!;
      let longest = 0;
      let finite = true;
      for (let i = 0; i < pos.count * 3; i++) if (!Number.isFinite((pos.array as Float32Array)[i]!)) finite = false;
      expect(finite).toBe(true);
      for (let i = 0; i < shell.jacketIndices + shell.pantsIndices; i += 3) {
        a.fromBufferAttribute(pos, index.getX(i)); b.fromBufferAttribute(pos, index.getX(i + 1)); c.fromBufferAttribute(pos, index.getX(i + 2));
        longest = Math.max(longest, a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      }
      // The skin is meshed 2-3 cm fine. Bent to any of these it never tears: the most it stretches
      // is under an arm thrown straight up, or in the upper sleeve of a hand a metre from its shoulder
      // (the forearm keeps its length, so the upper arm takes the reach).
      expect(longest, `${regular} ${headY} ${JSON.stringify(left)}`).toBeLessThan(0.18);
      if (!left || !right) continue;
      for (const glove of body.gloves) {
        const cuff = v(0, 0, 0.085).applyQuaternion(glove.quaternion).add(glove.position);
        let near = Infinity;
        for (let i = 0; i < pos.count; i++) near = Math.min(near, a.fromBufferAttribute(pos, i).distanceTo(cuff));
        expect(near, `${regular} ${headY} ${JSON.stringify(left)}`).toBeLessThan(0.065);
      }
    }
  }, 20000);

  it('the chest flap is on the chest, whichever foot leads', () => {
    for (const regular of [true, false]) {
      const { shell, pose } = rider();
      pose({ x: 0.3, y: 1.2, z: -0.4 }, { x: 0.3, y: 1.2, z: 0.4 }, regular);
      const g = shell.geometry, pos = g.getAttribute('position'), index = g.index!;
      // The flap is the last run of triangles; the toes (and the chest) face +x here.
      let x = 0, n = 0;
      for (let i = shell.jacketIndices + shell.pantsIndices; i < index.count; i++) { x += pos.getX(index.getX(i)); n++; }
      expect(n).toBeGreaterThan(0);
      // The body sits back from the eyes, so the flap is measured against the jacket it is sewn on.
      let jx = 0;
      for (let i = 0; i < shell.jacketIndices; i++) jx += pos.getX(index.getX(i));
      expect(x / n - jx / shell.jacketIndices).toBeGreaterThan(0.05);
    }
  }, 20000);
});

describe('the headset body belongs to the rider, not to the board', () => {
  const stance = { side: 'regular' as const, cx: 0, cz: 0, toeYaw: 0, headHeight: 1.72, hipHeight: 0.95, stanceWidth: 0.55 };
  const hand = (x: number, y: number, z: number) => ({ x, y, z, kind: 'controller' as const, orientation: null });
  /** A rider whose chest faces `yaw` (atan2(x, z)) in the room, hands held out ahead at chest height. */
  function tracked(yaw: number, headYaw = yaw) {
    const f = v(Math.sin(yaw), 0, Math.cos(yaw)), left = v(f.z, 0, -f.x);
    const at = (side: number) => hand(f.x * 0.35 + left.x * 0.28 * side, 1.25, f.z * 0.35 + left.z * 0.28 * side);
    return { head: { x: 0, y: 1.72, z: 0, fx: Math.sin(headYaw), fz: Math.cos(headYaw) }, hips: null, chest: null, left: at(1), right: at(-1) };
  }
  it('the forearms keep their length and the chest turns with the hands through a real 180', () => {
    const rig = new XRRig();
    rig.thirdPerson = false;
    const shell = (rig.body as unknown as { skin: { mesh: THREE.Mesh; cpu: boolean } }).skin;
    shell.cpu = true;
    const spans: number[] = [];
    rig.update(v(0, 0, 0), 0, stance, tracked(0) as never, 1 / 72);
    for (const yaw of [0, 0.8, 1.6, 2.4, Math.PI, -2.2]) {
      const body = tracked(yaw);
      // The board turns with the rider (a real 180 spins it too): nose to the left of a regular rider's chest.
      rig.dolly.updateMatrixWorld(true);
      const feet = [1, -1].map((s) => rig.dolly.localToWorld(v(Math.cos(yaw) * 0.28 * s, 0.16, -Math.sin(yaw) * 0.28 * s)));
      for (let i = 0; i < 60; i++) rig.update(v(0, 0, 0), 0, stance, body as never, 1 / 72, feet);
      const chest = (rig as unknown as { chestV: THREE.Vector3 }).chestV;
      expect(chest.x * Math.sin(yaw) + chest.z * Math.cos(yaw), `chest at ${yaw}`).toBeGreaterThan(0.97);
      // Both gloves stay where the hands are: the turned jacket never has to push one out of itself.
      // (drawn a little nearer the shoulder than the real hand: reachScale)
      expect(rig.leftGlove.position.distanceTo(v(body.left.x, body.left.y, body.left.z))).toBeLessThan(0.12);
      // Sleeve length along the skin: no vertex of it further from the glove than a bent arm allows.
      const pos = shell.mesh.geometry.getAttribute('position');
      let far = 0;
      for (let i = 0; i < pos.count; i++) {
        const p = v(pos.getX(i), pos.getY(i), pos.getZ(i));
        if (p.y > 1.0) far = Math.max(far, Math.min(p.distanceTo(rig.leftGlove.position), p.distanceTo(rig.rightGlove.position)));
      }
      spans.push(far);
    }
    // The body looks the same from the rider's eyes whichever way they have turned in the room.
    expect(Math.max(...spans) - Math.min(...spans)).toBeLessThan(0.05);
  }, 20000);
});
