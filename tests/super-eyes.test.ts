import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Bindings } from '../src/physics/Bindings';
import { bootsOf } from '../src/render/BoardModel';
import { FirstPersonRig } from '../src/render/FirstPersonRig';
import { placeBoot, strappedAnkle } from '../src/render/RiderModel';
import { TrickView } from '../src/render/TrickView';

const UP = new THREE.Vector3(0, 1, 0), AHEAD = new THREE.Vector3(0, 0, -1), AXIS = new THREE.Vector3(1, 0, 0);

/** Rides `move` for a second in the air, flipped by `flip`, then straps in again if `back`. All as the eyes see it. */
function own(move: Partial<Bindings>, flip = 0, back = false, nose = AHEAD) {
  const rig = new FirstPersonRig(new THREE.PerspectiveCamera()), view = new TrickView(), pos = new THREE.Vector3(3, 40, -7);
  const off = { front: 0, back: 0, board: 0, look: '' as const, ...move }, none = { front: 0, back: 0, board: 0, look: '' as const };
  for (let i = 0; i < (back ? 120 : 60); i++) {
    rig.update(1 / 60, pos, nose, UP, AHEAD, 0, 0, 0, true, 14); rig.applyFlip(flip, 0.9, AXIS);
    view.update(1 / 60, true, 0, flip, AXIS, false); rig.turnView(view);
    rig.updatePov(1 / 60, AHEAD, true, 0, '', i < 60 ? off : none);
  }
  rig.root.updateMatrixWorld(true);
  const eye = (o: THREE.Object3D, p = new THREE.Vector3()): THREE.Vector3 => rig.camera.worldToLocal(o.localToWorld(p.clone()));
  return { rig, boots: bootsOf(rig.board).map((b) => eye(b, b.userData.rest as THREE.Vector3)), board: eye(rig.board), hands: rig.pov.gloves.map((g) => eye(g)) };
}

describe('super moves in own eyes', () => {
  const still = own({});

  it('a foot out of its binding is kicked out into view, the other one stays on the board', () => {
    for (const [move, out] of [[{ front: 1, look: 'One-foot' }, 0], [{ back: 1, look: 'One-foot' }, 1]] as const) {
      const now = own(move);
      expect(now.boots[out]!.distanceTo(still.boots[out]!)).toBeGreaterThan(0.4);
      expect(now.boots[out]!.y).toBeGreaterThan(still.boots[out]!.y + 0.2);
      expect(now.boots[1 - out]!.distanceTo(still.boots[1 - out]!)).toBeLessThan(0.02);
      expect(now.board.distanceTo(still.board)).toBeLessThan(1e-6);
    }
  });

  it('the board comes up into both hands, and flies under the chest in a Superman', () => {
    const up = own({ front: 1, back: 1, board: 1, look: 'Board-off' }), fly = own({ front: 1, back: 1, look: 'Superman' });
    expect(up.board.y).toBeGreaterThan(-0.5);
    expect(up.board.z).toBeLessThan(-0.4);
    for (const h of up.hands) expect(h.distanceTo(up.board)).toBeLessThan(0.75);
    expect(fly.board.y).toBeGreaterThan(still.board.y + 0.4);
    for (const h of fly.hands) expect(h.z).toBeLessThan(-0.4);
  });

  it('riding switch the hands of a Superman hold the tip that leads too', () => {
    const fly = own({ front: 1, back: 1, look: 'Superman' }, 0, false, new THREE.Vector3(0, 0, 1));
    for (const h of fly.hands) expect(h.z).toBeLessThan(-0.4);
    expect(fly.hands[0]!.x).toBeLessThan(fly.hands[1]!.x); // (and do not cross)
  });

  it('look the same all the way round a flip', () => {
    for (const move of [{ back: 1, look: 'One-foot' }, { front: 1, back: 1, board: 1, look: 'Board-off' }, { front: 1, back: 1, look: 'Superman' }] as const) {
      const level = own(move);
      for (const flip of [1.5, 3.1, -4]) {
        const now = own(move, flip);
        expect(now.board.distanceTo(level.board)).toBeLessThan(0.02);
        for (const i of [0, 1]) { expect(now.boots[i]!.distanceTo(level.boots[i]!)).toBeLessThan(0.02); expect(now.hands[i]!.distanceTo(level.hands[i]!)).toBeLessThan(0.02); }
      }
    }
  });

  it('strap in again just as they were', () => {
    const back = own({ front: 1, back: 1, board: 1, look: 'Board-off' }, 0, true), boots = bootsOf(back.rig.board), fresh = bootsOf(new FirstPersonRig(new THREE.PerspectiveCamera()).board);
    expect(back.rig.board.position.distanceTo(still.rig.board.position)).toBeLessThan(1e-6);
    for (const i of [0, 1]) { expect(boots[i]!.position.distanceTo(fresh[i]!.position)).toBeLessThan(1e-6); expect(boots[i]!.quaternion.angleTo(fresh[i]!.quaternion)).toBeLessThan(1e-3); }
  });

  it('a boot out of its binding turns with the shin, also in the view from behind', () => {
    const boot = bootsOf(new FirstPersonRig(new THREE.PerspectiveCamera()).board)[1]!, was = boot.quaternion.clone(), shin = new THREE.Vector3(1, 1, 0).normalize();
    placeBoot(boot, 1, strappedAnkle(1, new THREE.Vector3()), shin, 1);
    expect(boot.quaternion.angleTo(was)).toBeCloseTo(Math.PI / 4, 3);
    placeBoot(boot, 1, strappedAnkle(1, new THREE.Vector3()), shin, 0);
    expect(boot.quaternion.angleTo(was)).toBeLessThan(1e-3);
  });
});
