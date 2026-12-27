import * as THREE from 'three';
import { pick, type Detail } from '../render/Shapes';
import { LiftBag, Move, Skin } from './LiftKit';

const GALV = 0x8d969e, DARK = 0x2c3137, RUBBER = 0x191a1c, YELLOW = 0xe8b820, CONCRETE = 0x9b9890;

export interface TowerSpec {
  /** Rope height over the foot, m, and half the distance between the ropes. */
  rope: number; half: number;
  /** Wheels under each rope. */
  wheels: number;
  /** Rope speed, m/s. */
  speed: number;
}

/**
 * A line tower as they stand on real mountains: a tapering steel tube on a concrete foot, ladder in its
 * cage, a box girder across, trains of rubber-lined wheels under each rope hung in rocking beams,
 * walkways beside them, and the frame over it all that the wheels are lifted with. The rope runs on
 * top of the wheels; carriers pass on the outside. A taller tower (aLive.x) stretches only its mast.
 */
export function towerShape(t: TowerSpec, how: Detail): THREE.BufferGeometry {
  const b = new LiftBag(how), H = t.rope - 0.95, fine = how === 'fine', far = how === 'far', R = 0.24;
  b.is(Skin.Dull).tube(1.05, 0.95, 1.6, 0, -1.0, 0, CONCRETE, 18);
  b.is(Skin.Satin).moving(Move.Mast, 0, H, 0, 0, () => {
    const rings = pick(how, 5, 2, 1);
    for (let k = 0; k < rings; k++) { const y0 = 0.55 + ((H - 0.55) * k) / rings, y1 = 0.55 + ((H - 0.55) * (k + 1)) / rings, r = (y: number): number => 0.52 - 0.17 * (y / H); b.tube(r(y0), r(y1), y1 - y0, 0, y0, 0, GALV, 22, true); }
    if (far) return;
    // Ladder and its cage on the uphill side.
    if (fine) {
      for (const x of [-0.2, 0.2]) b.box(0.04, H - 1.6, 0.05, x, 1.3 + (H - 1.6) / 2, 0.68, DARK);
      for (let y = 1.5; y < H - 0.4; y += 0.32) b.box(0.4, 0.028, 0.028, 0, y, 0.68, DARK);
      for (let y = 3.2; y < H - 0.6; y += 1.3) b.add(new THREE.TorusGeometry(0.36, 0.018, 4, 12, Math.PI).rotateX(Math.PI / 2).translate(0, y, 0.7), YELLOW);
      for (const a of [0.6, 1.57, 2.5]) b.box(0.035, H - 4, 0.015, Math.cos(a) * 0.36, 3.2 + (H - 4) / 2, 0.7 + Math.sin(a) * 0.36, YELLOW);
    } else b.box(0.42, H - 1.6, 0.03, 0, 1.3 + (H - 1.6) / 2, 0.68, DARK);
  });
  if (!far) {
    b.tube(0.72, 0.72, 0.07, 0, 0.6, 0, DARK, 20);
    if (fine) for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; b.tube(0.035, 0.035, 0.1, Math.cos(a) * 0.63, 0.66, Math.sin(a) * 0.63, GALV, 6); }
  }
  b.moving(Move.Lift, 0, 0, 0, 0, () => {
    const y = H + 0.12, arm = t.half - 0.2;
    // The girder, deeper in the middle.
    const girder = new THREE.Shape([[-arm, 0.14], [arm, 0.14], [arm, -0.12], [0.5, -0.36], [-0.5, -0.36], [-arm, -0.12]].map(([x, h]) => new THREE.Vector2(x, h)));
    b.is(Skin.Satin).add(new THREE.ExtrudeGeometry(girder, { depth: 0.42, bevelEnabled: false }).translate(0, y, -0.21), GALV);
    if (!far) b.tube(0.5, 0.5, 0.08, 0, y - 0.44, 0, DARK, 20);
    const long = t.wheels * 0.54;
    for (const s of [1, -1]) {
      const x = s * t.half;
      if (far) { b.box(0.16, 0.3, long, x, t.rope - 0.4, 0, DARK); continue; }
      // Rocking beams: one for all, two for half of them each, one for every pair.
      b.box(0.22, 0.2, 0.3, s * (arm + 0.05), y, 0, DARK);
      b.box(0.09, 0.17, long * 0.56, x - s * 0.16, t.rope - 0.78, 0, YELLOW);
      for (const h of [1, -1]) b.box(0.07, 0.13, long * 0.3, x - s * 0.15, t.rope - 0.6, h * long * 0.25, YELLOW);
      for (let k = 0; k < t.wheels; k++) {
        const z = -long / 2 + 0.27 + k * 0.54, wy = t.rope - 0.03 - R;
        if (fine && k % 2 === 0) b.box(0.05, 0.1, 0.6, x - s * 0.13, wy - 0.02, z + 0.27, DARK);
        b.moving(Move.LiftSpinX, 0, wy, z, (s * t.speed) / R, () => {
          b.is(Skin.Dull).add(new THREE.CylinderGeometry(R, R, 0.09, pick(how, 18, 9, 4), 1, false).rotateZ(Math.PI / 2).translate(x, wy, z), RUBBER);
          b.is(Skin.Satin);
          if (fine) { b.wheel(R * 0.72, 0.11, x, wy, z, GALV, 16); for (let h = 0; h < 5; h++) { const a = (h / 5) * Math.PI * 2; b.wheel(0.035, 0.125, x, wy + Math.cos(a) * 0.1, z + Math.sin(a) * 0.1, DARK, 7); } }
          else b.box(0.11, R * 1.1, 0.1, x, wy, z, GALV);
        });
      }
      // The walkway beside the wheels, with its rail; the frame to lift them with.
      const wx = x - s * 0.62;
      b.is(Skin.Satin).box(0.5, 0.05, long + 0.4, wx, t.rope - 1.02, 0, DARK);
      if (fine) for (let k = 0; k <= 14; k++) b.box(0.5, 0.012, 0.03, wx, t.rope - 0.99, -long / 2 + (long * k) / 14, GALV);
      for (const ry of [0.55, 1.05]) b.box(0.035, 0.035, long + 0.4, wx - s * 0.25, t.rope - 1.0 + ry, 0, YELLOW);
      for (const z of [-long / 2 - 0.18, 0, long / 2 + 0.18]) b.box(0.035, 1.05, 0.035, wx - s * 0.25, t.rope - 0.48, z, YELLOW);
      b.box(0.1, 1.95, 0.1, s * (arm - 0.55), y + 1.1, 0, GALV);
      b.box(0.08, 0.08, long * 0.6, s * (arm + 0.05), y + 2.05, 0, GALV);
      if (fine) b.rod([[s * (arm - 0.55), y + 1.1, 0], [s * (arm - 1.4), y + 0.1, 0]], 0.03, GALV, 1, 6);
    }
    if (far) return;
    b.box(2 * arm + 0.3, 0.12, 0.12, 0, y + 2.05, 0, GALV);
    b.is(Skin.Snow).box(2 * arm - 1.0, 0.09, 0.4, 0, y + 0.18, 0, 0xf6f9fd).box(2 * arm, 0.05, 0.13, 0, y + 2.13, 0, 0xf6f9fd);
    // Its number, up the hill and down it, on a white board.
    for (const s of [1, -1]) { b.is(Skin.Satin).box(0.8, 0.5, 0.02, 0, y - 0.95, s * 0.45, 0xffffff); b.is(Skin.Number).decal('number', 0.7, 0.42, 0, y - 0.95, s * 0.464, s > 0 ? 0 : Math.PI); }
    // The lamp at night.
    b.is(Skin.Lamp).add(b.ball(0.09, 10, 7).translate(0, y + 2.22, 0), 0xff3a22);
  });
  return b.build();
}
