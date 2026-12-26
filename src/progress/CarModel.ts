import * as THREE from 'three';
import { NIGHT_GLOW } from '../render/BoardModel';
import { GlowLamps, glowGeometry } from '../render/GlowLamps';
import { pick, type Detail } from '../render/Shapes';
import { arc, paneMaterial, SidePicture, word, Works, worksMaterial, type Corner, type Drive, type Surf } from '../render/Works';

/**
 * The rider's car: an old square 4x4 estate of no make, 4.6 m long, in forest green with three warm
 * stripes, boards and a box on its roof and the night's snow on top (sizes in knowledge-snowcat-car.md).
 * Every panel is its own piece of sheet metal with a gap round it, the windows are glass, and behind
 * them are seats, a wheel and a dashboard.
 *
 * `root` stands on the ground between the wheels; metres, +y up, +z the nose, +x the driver's left.
 */

const GREEN = 0x2f4a35, INK = 0x15171a, RUBBER = 0x191a1c, STEEL = 0x8d969c, CHROME = 0xcfd6dc, CREAM = 0xe9dfc6, SNOW = 0xf1f5fa, TAN = 0x7c5b3e, GLASS = 0x0b1117, AMBER = 0xff8a10, RED = 0xc3170f, LENS = 0xfff1d0;
const CORE = new THREE.Vector3(0, 1.1, -0.3);
const AXLES = [1.42, -1.42] as const, WHEEL = 0.39, ARCH = 0.48;
/** The four indicators, which flash until the rider is there: where the far beacons stand. */
export const HAZARDS: readonly THREE.Vector3[] = [1, -1].flatMap((s) => [new THREE.Vector3(s * 0.8, 0.95, 2.3), new THREE.Vector3(s * 0.82, 0.92, -2.36)]);
const picture = new SidePicture(-2.35, 4.7, 0.4, 0.85);

/** Half its width at (z, y): tucked in below, straight in the middle, the windows leaning in, nose and tail drawn in a little. */
function half(z: number, y: number): number {
  const x = y > 1.17 ? 0.885 - (y - 1.17) * 0.17 : 0.9 - Math.max(0, 0.74 - y) * 0.14 - Math.max(0, y - 0.98) * 0.08;
  return x - Math.max(0, z - 1.5) ** 2 * 0.08 - Math.max(0, -1.6 - z) ** 2 * 0.07;
}
const bonnet = (x: number, z: number): number => 1.165 - 0.05 * x * x - (z - 1) * 0.045 + 0.018 * Math.max(0, 1 - (x / 0.42) ** 4);
const roof = (x: number, z: number): number => 1.925 - 0.07 * x * x - 0.012 * (z + 0.8) ** 2;

function laySides(b: Works, glass: Works): void {
  const far = b.how === 'far', around = pick(b.how, 14, 8, 4), tip = Math.asin((0.5 - 0.42) / ARCH);
  const bend = [-1.9, -1.6, 1.5, 1.8, 2.0], up = [0.74, 0.98];
  const over = (z: number): Corner[] => arc(z, 0.42, ARCH, Math.PI - tip, tip, around);
  for (const s of [1, -1]) {
    const side: Surf = (z, y, out) => out.set(s * half(z, y), y, z), spot = picture.spot(s > 0), skin = { core: CORE, hex: 0xffffff, rim: GREEN, u: bend, v: up, picture: spot };
    b.as(1);
    b.panel([[0.875, 0.5], ...over(AXLES[0]).filter(([z]) => z > 0.88), [2.14, 0.5], [2.19, 0.8], [2.18, 1.1, 0.05], [0.875, 1.155, 0.02]], side, skin);
    b.panel([[-0.03, 0.5, 0.03], [0.86, 0.5, 0.03], [0.86, 1.155, 0.02], [-0.03, 1.155, 0.02]], side, skin);
    b.panel([[-0.86, 0.5, 0.03], [-0.045, 0.5, 0.03], [-0.045, 1.155, 0.02], [-0.86, 1.155, 0.02]], side, skin);
    b.panel([[-2.2, 0.5], ...over(AXLES[1]), [-0.875, 0.5], [-0.875, 1.155, 0.02], [-2.23, 1.155, 0.04]], side, skin);
    // Posts, the rail over the doors, and a bright line under the windows.
    const post = { core: CORE, hex: GREEN };
    b.panel([[0.86, 1.18], [0.99, 1.18], [0.5, 1.8], [0.4, 1.8]], side, post);
    b.panel([[-0.075, 1.18], [0.015, 1.18], [0.015, 1.79], [-0.075, 1.79]], side, { core: CORE, hex: INK });
    b.panel([[-1.0, 1.18], [-0.88, 1.18], [-0.88, 1.79], [-1.0, 1.79]], side, post);
    b.panel([[-2.22, 1.18], [-2.0, 1.18], [-1.97, 1.79], [-2.12, 1.79]], side, post);
    b.panel([[-2.13, 1.79], [0.51, 1.79], [0.45, 1.875], [-2.1, 1.875]], side, post);
    const panes: Corner[][] = [[[0.02, 1.185, 0.03], [0.85, 1.185, 0.03], [0.4, 1.785, 0.05], [0.02, 1.785, 0.04]], [[-0.875, 1.185, 0.04], [-0.08, 1.185, 0.04], [-0.08, 1.785, 0.04], [-0.875, 1.785, 0.05]], [[-1.995, 1.185, 0.05], [-1.005, 1.185, 0.05], [-1.005, 1.785, 0.05], [-1.965, 1.785, 0.07]]];
    for (const p of panes) { (far ? b.as(1) : glass).panel(p, side, { core: CORE, hex: GLASS, edge: 0 }); b.as(0).band(p, side, 0.022, INK, CORE); }
    const strip = (y: number, z0: number, z1: number, out: number, n: number): [number, number, number][] => Array.from({ length: n + 1 }, (_, k) => { const z = z0 + ((z1 - z0) * k) / n; return [s * (half(z, y) + out), y, z]; });
    b.as(0.8).rod(strip(1.17, -2.2, 0.98, 0.004, 6), 0.012, CHROME, 10, 5);
    b.as(0).rod(strip(1.88, -2.1, 0.44, 0.012, 4), 0.018, INK, 8, 5);
    // The sill, and black plastic round the wheel arches.
    b.soft(0.1, 0.13, 1.72, 0.03, s * 0.83, 0.445, 0, INK);
    for (const z of AXLES) {
      const line = arc(z, 0.42, ARCH, Math.PI - tip, tip, pick(b.how, 12, 7, 4));
      b.as(0.15).sheet(line.map((_, k) => k), far ? [0, 1] : [0, 0.4, 1], (k, t, out) => {
        const i = Math.min(line.length - 2, Math.max(0, Math.floor(k))), f = k - i, zz = line[i]![0] + (line[i + 1]![0] - line[i]![0]) * f, yy = line[i]![1] + (line[i + 1]![1] - line[i]![1]) * f, r = 1 + t * 0.13;
        const oz = z + (zz - z) * r, oy = 0.42 + (yy - 0.42) * r;
        return out.set(s * (half(oz, oy) + 0.045 * (1 - t * t) + 0.003), oy, oz);
      }, INK, new THREE.Vector3(0, 0.4, z));
      // The well over the wheel.
      b.as(0).sheet(line.map((_, k) => k), [0.45, 0.93], (k, x, out) => { const a = Math.PI - tip - (k / (line.length - 1)) * (Math.PI - 2 * tip); return out.set(s * x, 0.42 + Math.sin(a) * ARCH, z + Math.cos(a) * ARCH); }, 0x0c0d0e, new THREE.Vector3(s * 0.7, 3, z));
      b.panel(arc(z, 0.42, ARCH + 0.01, Math.PI, 0, far ? 4 : 8), (zz, y, out) => out.set(s * 0.46, y, zz), { core: CORE, hex: 0x0c0d0e, edge: 0 });
      if (!far) b.box(0.24, 0.24, 0.012, s * 0.78, 0.34, z - 0.5, RUBBER);
    }
    if (far) continue;
    for (const z of [0.16, -0.72]) {
      b.as(0).soft(0.012, 0.055, 0.19, 0.005, s * (half(z, 1.06) + 0.003), 1.06, z, INK);
      b.as(0.9).soft(0.03, 0.026, 0.16, 0.012, s * (half(z, 1.06) + 0.026), 1.066, z, CHROME);
    }
    // Mirror.
    b.as(0).rod([[s * 0.87, 1.2, 0.76], [s * 0.98, 1.24, 0.78]], 0.022, INK, 2, 6).soft(0.2, 0.15, 0.08, 0.03, s * 1.05, 1.28, 0.79, INK);
    b.as(1).box(0.17, 0.115, 0.006, s * 1.05, 1.28, 0.747, 0x8aa0b4);
    if (s > 0) b.as(0).rod([[0.86, 1.17, 1.08], [0.9, 1.95, 0.8]], 0.005, INK, 1, 4);
  }
}

function layNoseAndTail(b: Works, glass: Works): void {
  const far = b.how === 'far', look = { core: CORE, hex: GREEN };
  // Bonnet, the scuttle with the wipers, windscreen.
  b.as(1).panel([[-0.85, 1.0], [0.85, 1.0], [0.8, 2.17, 0.06], [-0.8, 2.17, 0.06]], (x, z, out) => out.set(x, bonnet(x, z) - Math.max(0, z - 2.02) ** 2 * 1.6, z), { ...look, u: [-0.6, -0.42, -0.3, 0, 0.3, 0.42, 0.6], v: [1.6, 2.02, 2.1], edge: 0.02 });
  const screen: Surf = (x, t, out) => out.set(x * (1 - 0.12 * t), 1.185 + 0.63 * t, 0.985 - 0.5 * t - 0.05 * x * x);
  const pane: Corner[] = [[-0.83, 0, 0.05], [0.83, 0, 0.05], [0.83, 0.96, 0.06], [-0.83, 0.96, 0.06]];
  (far ? b : glass).panel(pane, screen, { core: CORE, hex: GLASS, edge: 0, u: [-0.5, -0.2, 0.2, 0.5] });
  b.as(0).band(pane, screen, 0.028, INK, CORE);
  b.box(1.66, 0.03, 0.12, 0, 1.17, 1.0, INK);
  if (!far) for (const x of [0.12, -0.5]) b.rod([[x, 1.19, 1.0], [x + 0.06, 1.225, 0.97], [x + 0.46, 1.27, 0.925]], 0.009, INK, 4, 4);
  // The face: a black grille between two round lamps, an amber one beside each.
  const nose = (z: number): Surf => (x, y, out) => out.set(x, y, z - 0.07 * x * x - Math.max(0, y - 1.02) * 0.15);
  b.as(1).panel([[-0.84, 0.62, 0.04], [0.84, 0.62, 0.04], [0.83, 1.11, 0.04], [-0.83, 1.11, 0.04]], nose(2.2), { ...look, u: [-0.5, 0, 0.5], v: [1.02] });
  b.as(0).panel([[-0.72, 0.8, 0.13], [0.72, 0.8, 0.13], [0.72, 1.05, 0.13], [-0.72, 1.05, 0.13]], nose(2.212), { core: CORE, hex: 0x0b0c0d, u: [-0.4, 0, 0.4], edge: 0.008 });
  if (!far) for (let k = 0; k < 6; k++) b.as(0.5).box(0.84, 0.014, 0.025, 0, 0.83 + k * 0.038, 2.215, STEEL);
  if (b.how === 'fine') for (const x of [-0.28, 0, 0.28]) b.box(0.014, 0.21, 0.02, x, 0.925, 2.21, STEEL);
  const way = (p: readonly (readonly [number, number])[], x: number, y: number, z: number, hex: number): void => { b.turned(p, 'z', x, y, z, hex, 20); };
  for (const s of [1, -1]) {
    b.as(0.9); if (!far) way([[0.105, -0.03], [0.125, -0.01], [0.128, 0.02], [0.112, 0.032], [0.104, 0.02]], s * 0.57, 0.925, 2.19, CHROME);
    b.as(1, 1); way(far ? [[0.11, 0.01], [0, 0.03]] : [[0.106, 0.012], [0.07, 0.032], [0, 0.04]], s * 0.57, 0.925, 2.19, LENS);
    b.as(1, 2).soft(0.14, 0.13, 0.06, 0.02, s * 0.8, 0.95, 2.155, AMBER);
    if (!far) { b.as(1, 2).soft(0.02, 0.05, 0.09, 0.008, s * 0.892, 1.0, 1.98, AMBER); b.as(1, 1); way([[0.07, 0.012], [0.04, 0.026], [0, 0.03]], s * 0.42, 0.7, 2.4, 0xffe9b0); b.as(0); way([[0, -0.06], [0.06, -0.05], [0.08, 0], [0.078, 0.02], [0.068, 0.02]], s * 0.42, 0.7, 2.4, INK); }
  }
  // Bumpers, plates, the hook to pull somebody out of the snow.
  for (const s of [1, -1]) {
    b.as(0.1).soft(1.8, 0.2, 0.2, 0.05, 0, 0.54, s * 2.3, INK);
    b.as(0.7).soft(1.84, 0.035, 0.12, 0.012, 0, 0.655, s * 2.3, STEEL);
    b.as(0.2).box(0.46, 0.11, 0.012, 0, 0.54, s * 2.407, SNOW);
    if (!far) { b.as(0.3).rod([[-0.7, 0.42, s * 2.36], [-0.7, 0.36, s * 2.44], [-0.7, 0.42, s * 2.48], [-0.7, 0.48, s * 2.42]], 0.018, RED, 8, 6); }
  }
  // The tailgate: door, window, lamps, the spare wheel on its carrier.
  const tail: Surf = (x, y, out) => out.set(x * (y > 1.17 ? 1 - (y - 1.17) * 0.17 : 1), y, -2.235 + Math.max(0, y - 1.17) * 0.2 + 0.05 * x * x);
  b.as(1).panel([[-0.68, 0.56, 0.04], [0.68, 0.56, 0.04], [0.68, 1.2, 0.02], [-0.68, 1.2, 0.02]], tail, { ...look, u: [-0.3, 0.3], v: [1.17] });
  for (const s of [1, -1]) {
    b.panel([[s * 0.695, 0.56], [s * 0.86, 0.56], [s * 0.87, 1.17], [s * 0.86, 1.86], [s * 0.76, 1.86], [s * 0.695, 1.2]], tail, { ...look, v: [1.17] });
    b.as(1, 3).soft(0.13, 0.13, 0.05, 0.02, s * 0.785, 1.06, -2.225, RED);
    b.as(1, 2).soft(0.13, 0.11, 0.05, 0.02, s * 0.785, 0.93, -2.225, AMBER);
    b.as(1).soft(0.13, 0.08, 0.05, 0.02, s * 0.785, 0.825, -2.225, 0xdfe6ea);
  }
  b.as(1).panel([[-0.86, 1.8], [0.86, 1.8], [0.86, 1.88], [-0.86, 1.88]], tail, look);
  const back: Corner[] = [[-0.7, 1.215, 0.05], [0.7, 1.215, 0.05], [0.76, 1.795, 0.07], [-0.76, 1.795, 0.07]];
  (far ? b : glass).panel(back, tail, { core: CORE, hex: GLASS, edge: 0 });
  b.as(0).band(back, tail, 0.024, INK, CORE);
  if (!far) b.as(0.2).rod([[0.62, 0.7, -2.27], [0.3, 0.95, -2.3], [0, 1.02, -2.3]], 0.025, INK, 4, 6).rod([[-0.78, 0.36, -1.95], [-0.78, 0.34, -2.3]], 0.03, STEEL, 1, 9);
  layWheel(b, 0.02, 1.02, -2.4, '-z');
}

/** A winter tyre with its blocks on a pressed steel rim, `way` its outside. */
function layWheel(b: Works, x: number, y: number, z: number, way: 'x' | '-x' | '-z'): void {
  const r = WHEEL, far = b.how === 'far';
  b.as(0).turned(far ? [[r, -0.12], [r, 0.11], [0, 0.1]] : b.how === 'light' ? [[r - 0.02, -0.13], [r, -0.09], [r, 0.1], [r - 0.04, 0.135], [0.235, 0.115], [0.225, 0.07]] : [[0.22, -0.13], [r - 0.03, -0.13], [r - 0.006, -0.1], [r - 0.006, 0.1], [r - 0.03, 0.13], [r - 0.1, 0.138], [0.235, 0.115], [0.225, 0.08]], way, x, y, z, RUBBER, 26);
  if (far) { b.as(0.4).turned([[0.22, 0.115], [0, 0.115]], way, x, y, z, CREAM, 14); return; }
  b.as(0.6).turned(b.how === 'light' ? [[0.238, 0.118], [0.205, 0.06], [0.15, 0.05], [0.1, 0.09], [0, 0.095]] : [[0.23, 0.1], [0.238, 0.118], [0.225, 0.118], [0.205, 0.06], [0.15, 0.05], [0.11, 0.085], [0.075, 0.09]], way, x, y, z, CREAM, 22);
  if (b.how === 'fine') b.as(0.2).turned([[0.075, 0.09], [0.07, 0.125], [0.03, 0.135], [0, 0.135]], way, x, y, z, 0x5b6066, 14);
  const spin = new THREE.Matrix4(), put = (g: THREE.BufferGeometry, hex: number): void => { b.add(g.applyMatrix4(spin).translate(x, y, z), hex); };
  const turn = (a: number): void => { spin.makeRotationZ(-a); spin.premultiply(way === '-z' ? new THREE.Matrix4().makeRotationY(Math.PI) : new THREE.Matrix4().makeRotationY(way === 'x' ? Math.PI / 2 : -Math.PI / 2)); };
  const holes = b.how === 'fine' ? 8 : 5;
  for (let k = 0; k < holes; k++) { turn((k / holes) * Math.PI * 2); b.as(0); put(new THREE.CircleGeometry(0.027, b.sides(10)).translate(0, 0.178, 0.0585), 0x0a0b0c); }
  if (b.how !== 'fine') return;
  for (let k = 0; k < 5; k++) { turn((k / 5 + 0.1) * Math.PI * 2); b.as(0.8); put(new THREE.CylinderGeometry(0.012, 0.012, 0.03, 6).rotateX(Math.PI / 2).translate(0, 0.095, 0.092), CHROME); }
  b.as(0);
  for (let k = 0; k < 26; k++) for (const [at, w, shift] of [[-0.088, 0.075, 0], [0, 0.07, 0.5], [0.088, 0.075, 0]] as const) { turn(((k + shift) / 26) * Math.PI * 2); put(new THREE.BoxGeometry(0.066, 0.024, w).translate(0, r - 0.004, at), 0x202224); }
}

function layInside(b: Works): void {
  b.as(0).box(1.6, 0.05, 3.1, 0, 0.6, -0.55, 0x24272a);
  // Dashboard, dials, wheel, lever.
  b.soft(1.56, 0.26, 0.34, 0.07, 0, 1.06, 0.72, 0x1d2023);
  b.as(0.5).box(0.34, 0.1, 0.01, 0.38, 1.14, 0.545, 0x35524f, new THREE.Euler(-0.2, 0, 0)).box(0.24, 0.12, 0.01, 0, 1.08, 0.545, 0x30343a);
  b.as(0).add(new THREE.TorusGeometry(0.185, 0.016, b.sides(8), b.sides(24)).rotateX(-0.45).translate(0.38, 1.14, 0.4), INK).rod([[0.38, 1.14, 0.4], [0.38, 1.04, 0.62]], 0.025, INK, 1, 6);
  for (const a of [0.4, 2.74, 4.71]) b.rod([[0.38, 1.14, 0.4], [0.38 + Math.cos(a) * 0.18, 1.14 + Math.sin(a) * 0.16, 0.4 + Math.sin(a) * 0.08]], 0.012, INK, 1, 4);
  b.rod([[0, 0.62, 0.34], [0.01, 0.92, 0.26]], 0.012, INK, 1, 5).add(b.ball(0.03, 8, 6).translate(0.01, 0.94, 0.255), INK);
  // Seats in worn leather, the bench behind, a blanket over it, bags in the back.
  const seat = (x: number, z: number, w: number): void => {
    b.as(0.15).soft(w, 0.16, 0.5, 0.06, x, 0.8, z, TAN).soft(w, 0.62, 0.14, 0.06, x, 1.12, z - 0.27, TAN, new THREE.Euler(-0.2, 0, 0));
    for (const s of w > 1 ? [-0.4, 0.4] : [0]) b.soft(0.26, 0.15, 0.09, 0.035, x + s, 1.51, z - 0.36, TAN, new THREE.Euler(-0.12, 0, 0));
  };
  seat(0.38, -0.02, 0.5); seat(-0.38, -0.02, 0.5); seat(0, -0.95, 1.34);
  b.as(0).soft(0.5, 0.03, 0.5, 0.012, -0.32, 0.9, -0.95, 0xa8402c).box(1.62, 0.04, 0.95, 0, 0.93, -1.72, 0x24272a).soft(0.7, 0.34, 0.4, 0.12, 0.25, 1.12, -1.72, 0x27506b).soft(0.45, 0.3, 0.36, 0.11, -0.42, 1.1, -1.75, 0xd08a24);
  b.box(0.2, 0.05, 0.01, 0, 1.72, 0.5, INK);
}

function layUnder(b: Works): void {
  b.as(0).box(1.3, 0.3, 4.2, 0, 0.55, 0, 0x101113);
  for (const z of AXLES) {
    for (const s of [1, -1]) layWheel(b, s * 0.765, WHEEL, z, s > 0 ? 'x' : '-x');
    if (b.how !== 'far') b.as(0).rod([[-0.7, WHEEL, z], [0.7, WHEEL, z]], 0.045, INK, 1, 7).add(b.ball(0.13, 10, 8).translate(0.15, WHEEL, z), INK);
  }
}

function layRoof(b: Works): void {
  const far = b.how === 'far';
  b.as(1).panel([[-0.77, -2.13, 0.1], [0.77, -2.13, 0.1], [0.755, 0.47, 0.1], [-0.755, 0.47, 0.1]], (x, z, out) => out.set(x, roof(x, z), z), { core: CORE, hex: CREAM, u: [-0.5, 0, 0.5], v: [-1.5, -0.8, 0], edge: 0.045, deep: 0.06 });
  // Rack: two rails, bars across.
  for (const s of [1, -1]) b.as(0.4).rod([[s * 0.71, 1.9, 0.22], [s * 0.71, 1.99, 0.14], [s * 0.71, 1.99, -1.85], [s * 0.71, 1.9, -1.94]], 0.017, STEEL, 12, 6);
  if (!far) for (const z of [-0.1, -0.85, -1.6]) b.rod([[-0.71, 1.99, z], [0.71, 1.99, z]], 0.014, STEEL, 1, 5);
  // The box, pointed in front, its two halves; beside it two boards.
  const bx = 0.27, slim = (t: number): number => (1 - Math.max(0, t) ** 3 * 0.6) * Math.sqrt(Math.max(0, 1 - Math.abs(t) ** 12));
  const box = (t: number, a: number, out: THREE.Vector3, low: number, high: number): THREE.Vector3 => {
    const taper = slim(t), c = Math.cos(a), s = Math.sin(a), e = 0.55;
    return out.set(bx + 0.36 * taper * Math.sign(c) * Math.abs(c) ** e, 2.15 + (s > 0 ? high : low) * taper * Math.sign(s) * Math.abs(s) ** e, -0.75 + t * 1.02);
  };
  const lid = (x: number, z: number): number => { const k = Math.max(0.05, slim((z + 0.75) / 1.02)); return 2.15 + 0.2 * k * Math.max(0, 1 - Math.min(1, Math.abs(x - bx) / (0.36 * k)) ** 3.64) ** 0.275; };
  const along = pick(b.how, 14, 8, 3), ts = Array.from({ length: along + 1 }, (_, k) => Math.sin((k / along - 0.5) * Math.PI) * 0.9995), as = Array.from({ length: pick(b.how, 24, 14, 6) + 1 }, (_, k, all = pick(b.how, 24, 14, 6)) => 0.001 + (k / all) * Math.PI * 2);
  b.as(0.8).sheet(ts, as, (t, a, out) => box(t, a, out, 0.13, 0.2), 0x23272b, new THREE.Vector3(bx, 2.15, -0.75));
  if (!far) for (const z of [-0.45, -1.4]) b.as(0.7).box(0.02, 0.05, 0.06, bx + 0.358, 2.15, z, STEEL);
  for (const [k, [hex, x]] of ([[0xff4b1f, -0.3], [0x1fb6ff, -0.56]] as const).entries()) {
    const board = new THREE.Shape(), l = 0.78, w = 0.125;
    board.absarc(-l + w, 0, w, Math.PI / 2, -Math.PI / 2, false); board.absarc(l - w, 0, w, -Math.PI / 2, Math.PI / 2, false);
    b.as(0.7).add(new THREE.ExtrudeGeometry(board, { depth: 0.014, bevelEnabled: false, curveSegments: pick(b.how, 8, 4, 2) }).rotateX(-Math.PI / 2).rotateY(Math.PI / 2).translate(x, 2.012, -0.8 + k * 0.08), hex);
  }
  // The night's snow: on the box, on the boards, on the bare roof, on the bonnet and in the corner under the screen.
  b.drift(bx - 0.3, bx + 0.3, -1.7, -0.02, 0.12, (x, z) => lid(x, z) - 0.01);
  b.drift(-0.7, -0.17, -1.52, -0.02, 0.075, () => 2.02);
  b.drift(-0.7, 0.7, 0.0, 0.42, 0.075, roof); b.drift(-0.72, 0.72, -2.08, -1.6, 0.09, roof);
  b.drift(-0.79, 0.79, 1.06, 2.06, 0.085, bonnet);
  if (!far) b.drift(-0.8, 0.8, 0.9, 1.12, 0.07, () => 1.17).drift(-0.8, 0.8, 2.22, 2.4, 0.045, () => 0.665).drift(-0.8, 0.8, -2.4, -2.24, 0.05, () => 0.665).drift(-0.2, 0.24, -2.54, -2.27, 0.06, (x) => 1.025 + Math.sqrt(WHEEL * WHEEL - (x - 0.02) ** 2));
}

interface Kit { body: THREE.BufferGeometry; glass: THREE.BufferGeometry | null }
const kits = new Map<Detail, Kit>();
function kit(how: Detail): Kit {
  const had = kits.get(how);
  if (had) return had;
  const b = new Works(how), glass = new Works(how);
  layUnder(b); laySides(b, glass); layNoseAndTail(b, glass); layRoof(b);
  if (how !== 'far') layInside(b);
  const made: Kit = { body: b.build(), glass: how === 'far' ? null : glass.build() };
  kits.set(how, made);
  return made;
}

/** The flanks: green, three stripes that climb toward the tail, road salt along the sills. */
function livery(): THREE.Texture | null {
  return picture.paint(1536, 556, (g, X, Y, m) => {
    g.fillStyle = `#${new THREE.Color(GREEN).getHexString()}`; g.fillRect(0, 0, 4096, 4096);
    ['#e9dfc6', '#e39a2c', '#c2491f'].forEach((hex, k) => {
      const y = 0.955 - k * 0.05;
      g.strokeStyle = hex; g.lineWidth = 0.04 * m; g.beginPath();
      g.moveTo(X(2.4), Y(y)); g.lineTo(X(-0.9), Y(y)); g.bezierCurveTo(X(-1.4), Y(y), X(-1.5), Y(y + 0.02), X(-1.75 + k * 0.07), Y(y + 0.3)); g.stroke();
    });
    word(g, 'PRO XR', X(0.41), Y(0.7), 0.13 * m, '#e9dfc6');
    const salt = g.createLinearGradient(0, Y(0.82), 0, Y(0.46));
    salt.addColorStop(0, 'rgba(198,202,204,0)'); salt.addColorStop(1, 'rgba(198,202,204,.62)');
    g.fillStyle = salt; g.fillRect(0, Y(0.82), 4096, 0.5 * m);
    for (let i = 0; i < 420; i++) { const z = -2.3 + ((i * 0.618) % 1) * 4.6, y = 0.46 + ((i * 0.377) % 1) ** 2 * 0.55; g.fillStyle = `rgba(206,209,210,${0.08 + 0.22 * ((i * 0.71) % 1)})`; g.beginPath(); g.ellipse(X(z), Y(y), m * 0.035 * ((i * 0.29) % 1), m * 0.016 * ((i * 0.53) % 1), 0, 0, 7); g.fill(); }
  });
}

/** Where the desktop takes the light build and both take the far one, and how much nearer they go back (m). */
const LIGHT_FROM = 32, FAR_FROM = { fine: 110, light: 30 } as const, BACK = 4;

export class CarModel {
  readonly root = new THREE.Group();
  private readonly body: THREE.Mesh;
  private readonly glass: THREE.Mesh;
  private readonly glow: GlowLamps;
  private readonly drive: Drive;
  private how: Detail;

  /** `fine`: the desktop's build, which also casts a shadow; the headset and phones get a lighter one. */
  constructor(private readonly fine = true) {
    this.how = fine ? 'fine' : 'light';
    const k = kit(this.how), w = worksMaterial(false, livery());
    // (all made now, not in the ride)
    kit('light'); kit('far');
    this.drive = w.drive;
    this.body = new THREE.Mesh(k.body, w.material);
    this.body.castShadow = this.body.receiveShadow = fine;
    this.glass = new THREE.Mesh(k.glass!, paneMaterial());
    this.glass.renderOrder = 3;
    this.glow = new GlowLamps(glowGeometry([
      ...[1, -1].flatMap((s) => [{ at: [s * 0.57, 0.925, 2.24], size: 0.55, hex: 0xffefcc, group: 0, way: [0, -0.1, 1] } as const, { at: [s * 0.785, 1.06, -2.27], size: 0.3, hex: 0xff2418, group: 0, way: [0, 0, -1] } as const]),
      { at: [0, 1.62, -0.2], size: 0.7, hex: 0xffc98a, group: 1 },
    ]));
    this.root.add(this.body, this.glass, this.glow);
  }

  /** Once a frame. on: the indicators, 0..1; waiting: the rider is not here yet; off: how far it is from whoever looks (m). */
  update(on: number, waiting: boolean, off: number): void {
    const far = FAR_FROM[this.fine ? 'fine' : 'light'] - (this.how === 'far' ? BACK : 0), light = LIGHT_FROM - (this.how === 'fine' ? 0 : BACK);
    const how: Detail = off > far ? 'far' : !this.fine || off > light ? 'light' : 'fine';
    if (how !== this.how) {
      this.how = how;
      const k = kit(how);
      this.body.geometry = k.body;
      this.glass.visible = k.glass !== null;
      if (k.glass) this.glass.geometry = k.glass;
    }
    const night = NIGHT_GLOW.value;
    this.drive.uLamps.value.set(0.15 + 2.6 * night, 0.05 + 2.4 * on, 0.25 + 1.4 * night);
    // After dark the lamps glow, and a light inside says somebody is in.
    this.glow.on.set(night, waiting ? night * 0.45 : night * 0.8, 0, 0);
    this.glow.settle();
  }
}
