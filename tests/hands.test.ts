import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createInput } from '../src/physics/Biomechanics';
import { BodyInput } from '../src/vr/BodyInput';
import { emptyBody, HAND_JOINTS, type TrackedBody, type TrackedHand } from '../src/vr/PoseMapper';
import { QUEST } from '../src/vr/QualityProfile';
import { defaultStance } from '../src/vr/Stance';
import { XRRig, gripToHand } from '../src/vr/XRRig';
import { XRSessionManager } from '../src/vr/XRSessionManager';

const DEG = Math.PI / 180;

/** A controller held upright in front of the body, thumb on top, palm turned in: the usual way. */
function upright(side: 'left' | 'right', x: number): TrackedHand {
  // WebXR grip space: -Z along the handle toward the thumb (up), +X out of the back of a right hand
  // and into the back of a left one (to the rider's right either way), +Y back along the arm.
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0)));
  void side;
  return { x, y: 0.9, z: -0.35, orientation: { x: q.x, y: q.y, z: q.z, w: q.w }, kind: 'controller', joints: null };
}

/** All 25 joints of a flat hand, palm down, fingers toward -Z, wrist at `at`. curl bends the fingers down. */
function flatHand(side: 'left' | 'right', at: THREE.Vector3, curl = 0): Float32Array {
  const j = new Float32Array(HAND_JOINTS * 3);
  const t = side === 'left' ? 1 : -1; // the thumb is on the right of a left hand
  const set = (i: number, x: number, y: number, z: number) => { j[i * 3] = at.x + x; j[i * 3 + 1] = at.y + y; j[i * 3 + 2] = at.z + z; };
  set(0, 0, 0, 0);
  set(1, t * 0.02, -0.005, -0.02); set(2, t * 0.045, -0.008, -0.045); set(3, t * 0.06, -0.01, -0.07); set(4, t * 0.07, -0.012, -0.09);
  const across = [0.025, 0.005, -0.015, -0.032];
  for (let f = 0; f < 4; f++) {
    const base = 5 + f * 5;
    set(base, t * across[f]! * 0.6, 0, -0.03);
    let y = 0, z = -0.095 + f * 0.004 * (f - 1), a = 0;
    set(base + 1, t * across[f]!, y, z);
    for (const [k, len] of [0.04, 0.025, 0.02].entries()) {
      a += curl * 1.2;
      y -= Math.sin(a) * len; z -= Math.cos(a) * len;
      set(base + 2 + k, t * across[f]!, y, z);
    }
  }
  return j;
}

function rider(): { rig: XRRig; body: TrackedBody; frame: (travelYaw?: number, dt?: number, n?: number) => void } {
  const rig = new XRRig();
  rig.reachScale = 1; // these tests pin each glove to the tracked joints; the game draws it a little nearer the shoulder
  rig.thirdPerson = false;
  const body = emptyBody();
  const stance = { ...defaultStance(), toeYaw: -Math.PI / 2, headHeight: 1.2 }; // seated, chest to +X, nose -Z
  body.head.y = 1.2; body.head.fx = 1; body.head.fz = 0;
  const board = new THREE.Vector3(0, 0, 0);
  // (A hand that has just been found glides in from its rest pose over a few frames.)
  return { rig, body, frame: (travelYaw = 0, dt = 1 / 72, n = 12) => { for (let i = 0; i < n; i++) rig.update(board, travelYaw, stance, body, dt); } };
}

const fingersOf = (glove: THREE.Object3D) => new THREE.Vector3(0, 0, -1).applyQuaternion(glove.quaternion);
const palmOf = (glove: THREE.Object3D) => new THREE.Vector3(0, -1, 0).applyQuaternion(glove.quaternion);

describe('gloves on the hands', () => {
  it('a controller held upright gives a hand that reaches forward, palm in: not fingers pointing at the sky', () => {
    const { rig, body, frame } = rider();
    rig.gloveTilt = 0;
    body.left = upright('left', -0.2);
    body.right = upright('right', 0.2);
    frame();
    for (const [glove, inward] of [[rig.leftGlove, 1], [rig.rightGlove, -1]] as const) {
      const f = fingersOf(glove), p = palmOf(glove);
      expect(f.z).toBeLessThan(-0.99); // forward, level
      expect(Math.abs(f.y)).toBeLessThan(0.02);
      expect(p.x * inward).toBeGreaterThan(0.99); // palms face each other
    }
    // The default tilt lifts the fingers a little toward the thumb: a relaxed wrist on a slanted handle.
    rig.gloveTilt = 20 * DEG;
    frame();
    for (const glove of [rig.leftGlove, rig.rightGlove]) {
      const f = fingersOf(glove);
      expect(f.y).toBeCloseTo(Math.sin(20 * DEG), 2);
      expect(f.z).toBeLessThan(-0.9);
      expect(Math.abs(palmOf(glove).y)).toBeLessThan(0.02); // still palm in
    }
    // Thumbs on top, fingers closed round the grip (tips back near the palm, below the knuckles).
    const tip = new THREE.Vector3();
    for (const i of [0, 1] as const) {
      const glove = rig.body.gloves[i];
      expect(rig.fingers.tip(i, 0, tip).y).toBeGreaterThan(glove.position.y);
      expect(rig.fingers.tip(i, 2, tip).distanceTo(glove.position)).toBeLessThan(0.08);
    }
  });

  it('the grip-to-hand rotation is a pure rotation that puts the thumb along the handle for both hands', () => {
    const q = new THREE.Quaternion();
    for (const side of [1, -1] as const) {
      gripToHand(side, q);
      expect(q.length()).toBeCloseTo(1, 6);
      // Hand frame: thumb toward -x on a right hand, +x on a left hand. Grip frame: thumb = -Z.
      const thumb = new THREE.Vector3(-side, 0, 0).applyQuaternion(q);
      expect(thumb.z).toBeCloseTo(-1, 6);
      // Back of the hand (+y): +X on the right hand, -X on the left. Fingers (-z): away from the arm, -Y.
      expect(new THREE.Vector3(0, 1, 0).applyQuaternion(q).x).toBeCloseTo(side, 6);
      expect(new THREE.Vector3(0, 0, -1).applyQuaternion(q).y).toBeCloseTo(-1, 6);
    }
  });

  it('the gloves stay on the hands when the room turns with the line of travel', () => {
    const { rig, body, frame } = rider();
    body.left = upright('left', -0.2);
    body.right = upright('right', 0.2);
    frame(0);
    const before = rig.rightGlove.quaternion.clone();
    frame(70 * DEG);
    // Hands are tracked in the room, and the gloves live in it: turning the room must not twist them.
    expect(rig.rightGlove.quaternion.angleTo(before)).toBeLessThan(1e-6);
    expect(rig.rightGlove.position.x).toBeCloseTo(0.2, 1);
  });

  it('bare hands: the glove takes the palm from the joints and every finger follows its own joints', () => {
    const { rig, body, frame } = rider();
    const at = new THREE.Vector3(0.25, 0.85, -0.3);
    const joints = flatHand('left', at, 0);
    body.left = { x: at.x, y: at.y, z: at.z, orientation: { x: 0, y: 0, z: 0, w: 1 }, kind: 'hand', joints };
    frame();
    expect(fingersOf(rig.leftGlove).z).toBeLessThan(-0.99);
    expect(palmOf(rig.leftGlove).y).toBeLessThan(-0.99); // palm down
    expect(rig.leftGlove.position.z).toBeLessThan(at.z - 0.03); // on the palm, ahead of the wrist
    const tip = new THREE.Vector3();
    for (const [finger, joint] of [[0, 4], [1, 9], [2, 14], [3, 19], [4, 24]] as const) {
      rig.fingers.tip(0, finger, tip);
      expect(tip.x).toBeCloseTo(joints[joint * 3]!, 4);
      expect(tip.y).toBeCloseTo(joints[joint * 3 + 1]!, 4);
      expect(tip.z).toBeCloseTo(joints[joint * 3 + 2]!, 4);
    }
    // Curl the real fingers: the glove's fingertips come down with them.
    body.left.joints = flatHand('left', at, 0.8);
    frame();
    expect(rig.fingers.tip(0, 1, tip).y).toBeLessThan(at.y - 0.04);
    // A right hand mirrors: its palm is still down, not flipped.
    body.right = { x: 0.3, y: 0.85, z: 0.2, kind: 'hand', joints: flatHand('right', new THREE.Vector3(0.3, 0.85, 0.2)) };
    frame();
    expect(palmOf(rig.rightGlove).y).toBeLessThan(-0.99);
  });

  it('a hand that leaves the cameras eases into a relaxed riding pose and comes straight back when it is seen again', () => {
    const { rig, body, frame } = rider();
    // Nothing tracked yet: both gloves are there, resting low by the rider's side, palms down.
    frame();
    for (const glove of [rig.leftGlove, rig.rightGlove]) {
      expect(glove.visible).toBe(true);
      expect(glove.position.y).toBeLessThan(0.85);
      expect(glove.position.y).toBeGreaterThan(0.5);
      expect(palmOf(glove).y).toBeLessThan(-0.9);
    }
    const rest = rig.leftGlove.position.clone();
    // Lead (left) hand toward the nose (-Z), rear hand toward the tail.
    expect(rig.leftGlove.position.z).toBeLessThan(rig.rightGlove.position.z - 0.4);
    const up = new THREE.Vector3(0.1, 1.5, -0.4);
    body.left = { x: up.x, y: up.y, z: up.z, kind: 'hand', joints: flatHand('left', up) };
    frame(); // a sixth of a second
    expect(rig.leftGlove.position.distanceTo(up)).toBeLessThan(0.08);
    body.left = null; // out of sight
    frame(0, 1 / 72, 1);
    const first = rig.leftGlove.position.distanceTo(rest);
    expect(first).toBeGreaterThan(0.5); // no jump
    let prev = first, steps = 0;
    for (let i = 0; i < 40; i++) { // 0.55 s
      frame(0, 1 / 72, 1);
      const d = rig.leftGlove.position.distanceTo(rest);
      expect(d).toBeLessThanOrEqual(prev + 1e-9);
      if (prev - d > 0.12) steps++;
      prev = d;
    }
    expect(steps).toBe(0); // a glide, never a jump
    expect(prev).toBeLessThan(0.01);
    expect(rig.leftGlove.visible).toBe(true);
  });
});

describe('reading hands from the headset', () => {
  function manager() {
    const ref = {};
    const renderer = { xr: { getReferenceSpace: () => ref } } as unknown as THREE.WebGLRenderer;
    return new XRSessionManager(renderer, QUEST, () => undefined, () => undefined);
  }
  const pose = (x: number, y: number, z: number) => ({ transform: { position: { x, y, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } } });

  it('bare hands give 25 joints each in one call; a hand with a joint missing is still a hand, without joints', () => {
    const m = manager();
    const names = Array.from({ length: HAND_JOINTS }, (_, i) => (i === 0 ? 'wrist' : `j${i}`));
    const hand = (offset: number) => new Map(names.map((n, i) => [n, { i, offset }]));
    let hole = false;
    const frame = {
      session: { inputSources: [{ handedness: 'left', hand: hand(0) }, { handedness: 'right', hand: hand(1) }] },
      getViewerPose: () => pose(0, 1.2, 0),
      getJointPose: (s: { i: number; offset: number }) => pose(s.offset, 0.9, -0.3),
      fillPoses: (spaces: { i: number; offset: number }[], _base: unknown, out: Float32Array) => {
        spaces.forEach((s, k) => {
          out.fill(0, k * 16, k * 16 + 16);
          out[k * 16 + 12] = s.offset + s.i * 0.01; out[k * 16 + 13] = 0.9; out[k * 16 + 14] = -0.3;
          if (hole && s.offset === 1 && s.i === 7) out.fill(NaN, k * 16, k * 16 + 16);
        });
        return !(hole && spaces[0]!.offset === 1);
      },
    } as unknown as XRFrame;
    const body = emptyBody();
    expect(m.readBody(frame, defaultStance(), body)).toBe(true);
    expect(m.status.inputKind).toBe('hands');
    expect(body.left!.kind).toBe('hand');
    expect(body.left!.joints!.length).toBe(HAND_JOINTS * 3);
    expect(body.left!.joints![9 * 3]).toBeCloseTo(0.09, 6);
    expect(body.right!.joints![9 * 3]).toBeCloseTo(1.09, 6);
    hole = true;
    m.readBody(frame, defaultStance(), body);
    expect(body.left!.joints).not.toBeNull();
    expect(body.right).not.toBeNull();
    expect(body.right!.joints).toBeNull();
  });

  it('controllers are told apart from hands, and a browser without fillPoses still tracks the wrists', () => {
    const m = manager();
    const frame = {
      session: { inputSources: [{ handedness: 'left', gripSpace: {}, gamepad: { axes: [0, 0, 0, 0], buttons: [{ value: 0 }] } }, { handedness: 'right', hand: new Map([['wrist', {}]]) }] },
      getViewerPose: () => pose(0, 1.2, 0),
      getPose: () => pose(-0.2, 0.9, -0.3),
      getJointPose: () => pose(0.2, 0.9, -0.3),
    } as unknown as XRFrame;
    const body = emptyBody();
    m.readBody(frame, defaultStance(), body);
    expect(body.left!.kind).toBe('controller');
    expect(body.left!.joints).toBeNull();
    expect(body.right!.kind).toBe('hand');
    expect(body.right!.joints).toBeNull();
  });
});

describe('grabs with bare hands', () => {
  it('a grab that is on stays on for a moment when the reaching hand drops out of sight, then lets go', () => {
    const b = new BodyInput();
    b.tune.reset();
    b.stance = { ...defaultStance(), toeYaw: -Math.PI / 2, headHeight: 1.2, hipHeight: 1.2 * 0.53 };
    b.seated = true;
    b.body.head.y = 1.2; b.body.head.fx = Math.sin(35 * DEG); b.body.head.fz = -Math.cos(35 * DEG);
    b.calibrateSteering(0);
    const input = createInput();
    const step = (n: number, grounded: boolean) => { for (let i = 0; i < n; i++) b.onFrame(1 / 90, undefined, 1, 0, 0, undefined, 10, 0, grounded); b.sample(1 / 90, input); };
    b.body.left = { x: 0, y: 0.9, z: -0.3 }; b.body.right = { x: 0, y: 0.9, z: 0.3 };
    step(30, true);
    step(20, false);
    expect(input.grab).toBe(0);
    b.body.left = { x: 0.1, y: 0.3, z: -0.3 }; // reaching down to the board
    step(5, false);
    expect(input.grab).toBe(1);
    b.body.left = null; // the cameras lose it down there
    step(27, false); // 0.3 s
    expect(input.grab).toBe(1);
    step(45, false); // 0.8 s in all
    expect(input.grab).toBe(0);
    // Seen again up by the chest: the grab is off at once.
    b.body.left = { x: 0.1, y: 0.3, z: -0.3 };
    step(3, false);
    b.body.left = { x: 0, y: 0.9, z: -0.3 };
    step(1, false);
    expect(input.grab).toBe(0);
  });

  it('each glove is one mesh: palm, thumb and all four fingers are a single continuous skin that bends with the hand', () => {
    const { rig, body, frame } = rider();
    // No separate finger pieces anywhere: the two glove meshes are all there is.
    let instanced = 0;
    rig.body.group.traverse((o) => { if ((o as THREE.InstancedMesh).isInstancedMesh) instanced++; });
    expect(instanced).toBe(0);
    expect(rig.leftGlove.geometry).toBe(rig.fingers.geometry(0));
    expect(rig.rightGlove.geometry).toBe(rig.fingers.geometry(1));

    const skin = rig.fingers.skins[0], g = skin.geometry, index = g.index!, pos = g.getAttribute('position');
    // One piece: every triangle of the skin hangs together with every other.
    const parent = Array.from({ length: pos.count }, (_, i) => i);
    const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
    for (let i = 0; i < skin.skinIndices; i += 3) { parent[find(index.getX(i))] = find(index.getX(i + 1)); parent[find(index.getX(i + 1))] = find(index.getX(i + 2)); }
    const pieces = new Set<number>();
    for (let i = 0; i < skin.skinIndices; i++) pieces.add(find(index.getX(i)));
    expect(pieces.size).toBe(1);
    // Closed all round, on both hands: no edge of the skin is the rim of a hole, so no fingertip
    // (the thumb reaches furthest out) is cut open.
    for (const hand of rig.fingers.skins) {
      const ix = hand.geometry.index!, edges = new Map<number, number>();
      for (let i = 0; i < hand.skinIndices; i += 3) for (let e = 0; e < 3; e++) {
        const u = ix.getX(i + e), v = ix.getX(i + ((e + 1) % 3)), key = Math.min(u, v) * 100000 + Math.max(u, v);
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
      let open = 0;
      for (const n of edges.values()) if (n === 1) open++;
      expect(open).toBe(0);
    }

    // It bends without tearing: open, closed on a grip, and on real tracked joints, no triangle of
    // the skin is ever pulled long (the mesh is about 5 mm fine).
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const longest = (): number => {
      let m = 0;
      for (let i = 0; i < skin.skinIndices; i += 3) {
        a.fromBufferAttribute(pos, index.getX(i)); b.fromBufferAttribute(pos, index.getX(i + 1)); c.fromBufferAttribute(pos, index.getX(i + 2));
        m = Math.max(m, a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      }
      return m;
    };
    for (const curl of [0, 0.3, 0.72, 1]) { skin.pose(curl); expect(longest(), `curl ${curl}`).toBeLessThan(0.02); }
    const at = new THREE.Vector3(0.25, 0.85, -0.3);
    for (const curl of [0, 0.5, 0.9]) {
      const joints = flatHand('left', at, curl);
      body.left = { x: at.x, y: at.y, z: at.z, kind: 'hand', joints };
      frame();
      expect(longest(), `tracked ${curl}`).toBeLessThan(0.024);
      // The skin itself is on the real fingertips: some of it within a finger's thickness of each tip joint.
      rig.leftGlove.updateMatrix();
      for (const joint of [4, 9, 14, 19, 24]) {
        let near = Infinity;
        for (let i = 0; i < pos.count; i++) {
          a.fromBufferAttribute(pos, i).applyMatrix4(rig.leftGlove.matrix);
          near = Math.min(near, Math.hypot(a.x - joints[joint * 3]!, a.y - joints[joint * 3 + 1]!, a.z - joints[joint * 3 + 2]!));
        }
        expect(near, `tip ${joint} at ${curl}`).toBeLessThan(0.016);
        expect(near, `tip ${joint} at ${curl}`).toBeGreaterThan(0.005); // round the joint, not collapsed onto it
      }
    }
  });

  it('a controller the headset has lost is no hand: the made-up pose at the room origin never reaches the gloves or the arms', () => {
    const { rig, body, frame } = rider();
    body.left = upright('left', -0.2);
    body.right = upright('right', 0.2);
    frame();
    const where = rig.leftGlove.position.clone(), own = 0.65 * rig.body.scale;
    // What a Quest reports for a controller it cannot see: x = z = 0 at head height.
    body.left = { x: 0, y: 1.816, z: 0, orientation: { x: 0, y: 0, z: 0, w: 1 }, kind: 'controller', joints: null };
    for (let i = 0; i < 40; i++) frame();
    expect(rig.leftGlove.position.y).toBeLessThan(1.2); // gone to the rest pose by the rider's side, not up to the head
    expect(rig.leftGlove.position.distanceTo(where)).toBeGreaterThan(0.05);
    expect(rig.body.armReach).toBeLessThan(own * 1.11);
    // And however far away something is reported, the arms stay the length of the body's own.
    body.left = { x: 1.4, y: 0.5, z: -0.9, orientation: { x: 0, y: 0, z: 0, w: 1 }, kind: 'controller', joints: null };
    for (let i = 0; i < 400; i++) frame();
    expect(rig.body.armReach).toBeLessThan(own * 1.11);
    expect(rig.body.armReach).toBeGreaterThan(own * 0.9);
  });
});

