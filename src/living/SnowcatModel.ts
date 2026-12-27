import * as THREE from 'three';
import { GlowLamps, glowGeometry, type Lamp } from '../render/GlowLamps';
import { pick, type Detail } from '../render/Shapes';
import { layTrack, Loop, paneMaterial, SidePicture, word, Works, worksMaterial, type Corner, type Drive, type Surf } from '../render/Works';

/**
 * The snowcat, in the size of today's groomers (sources in knowledge-snowcat-car.md): 4.2 m over the
 * tracks, 9 m from blade to comb, 3.1 m to the lamps. The cab sits in front with glass down to the
 * driver's feet, the engine behind it; the blade with its two wings is carried in front, the tiller
 * and its comb behind. The tracks run and the wheels turn as far as it drives.
 *
 * `root` stands on the snow between the tracks; metres, +y up, +z ahead, +x the driver's left.
 */

const RED = 0xc9211a, INK = 0x15181c, GRAPHITE = 0x3a414a, STEEL = 0x9aa2ab, CHROME = 0xd6dce2, RUBBER = 0x1b1c1f, SNOW = 0xf1f5fa, AMBER = 0xff9a14, GLASS = 0x0b1117, LENS = 0xfff4dc;
const CORE = new THREE.Vector3(0, 1.8, 0.6);
/** Half the cab's width at height y. */
const wide = (y: number): number => 0.99 - Math.max(0, y - 1.75) * 0.12;
/** The way of the track: round the idler in front, the driven wheel behind, flat on the snow between. */
const ROUND: readonly Corner[] = [[2.0, 0.09, 0.6], [2.66, 0.36, 0.4], [2.6, 1.0, 0.45], [-2.62, 1.03, 0.45], [-2.76, 0.42, 0.45], [-2.05, 0.09, 0.6]];
const TRACK_X = 1.5, TRACK_WIDE = 1.2;
const pictures = new SidePicture(-1.9, 4.4, 1.15, 1.2);

/** Lamps, by their place, the way they shine, and how big: the roof's front row, the corners, the row behind. */
const WORK: readonly (readonly [number, number, number, 1 | -1, number])[] = [
  ...[-0.78, -0.47, -0.16, 0.16, 0.47, 0.78].map((x) => [x, 3.02, 1.86, 1, 0.085] as const),
  [0.78, 1.42, 2.3, 1, 0.08], [-0.78, 1.42, 2.3, 1, 0.08],
  ...[-0.62, -0.22, 0.22, 0.62].map((x) => [x, 2.62, -0.22, -1, 0.075] as const),
];
const BEACON: readonly [number, number, number] = [-0.62, 3.06, 0.8];

function layCab(b: Works, glass: Works): void {
  const far = b.how === 'far', look = { core: CORE };
  const pane = (o: readonly Corner[], s: Surf): void => {
    (far ? b.as(1) : glass).panel(o, s, { hex: GLASS, core: CORE, edge: 0, u: [-0.6, -0.2, 0.2, 0.6] });
    b.as(0).band(o, s, 0.028, INK, CORE);
  };
  // The front: a pane from the driver's knees to the roof, bent round, and a red apron below with a window for the blade.
  const front: Surf = (x, t, out) => { const y = 1.8 + t * 1.02; return out.set(x * (wide(y) / 0.97), y, 2.42 - t * 0.44 - 0.13 * x * x); };
  const apron: Surf = (x, t, out) => out.set(x, 1.2 + t * 0.58, 2.14 + t * 0.28 - 0.13 * x * x);
  pane([[-0.95, 0, 0.05], [0.95, 0, 0.05], [0.95, 1, 0.08], [-0.95, 1, 0.08]], front);
  b.as(1).panel([[-0.97, 0, 0.1], [0.97, 0, 0.1], [0.97, 0.97, 0.05], [-0.97, 0.97, 0.05]], apron, { ...look, hex: RED, u: [-0.6, -0.2, 0.2, 0.6] });
  if (!far) b.panel([[-0.56, 0.28, 0.1], [0.56, 0.28, 0.1], [0.62, 0.84, 0.1], [-0.62, 0.84, 0.1]], (x, t, out) => { apron(x, t, out); out.z += 0.008; return out; }, { ...look, hex: GLASS, u: [-0.2, 0.2], deep: 0 });
  for (const s of [1, -1]) {
    const side: Surf = (z, y, out) => out.set(s * wide(y), y, z), picture = pictures.spot(s > 0);
    // Door below, its window, and the frame round both.
    b.as(1).panel([[0.62, 1.22, 0.05], [1.96, 1.22, 0.1], [2.24, 1.74, 0.04], [0.62, 1.74, 0.04]], side, { ...look, hex: 0xffffff, rim: RED, picture });
    b.panel([[0.36, 1.22], [0.6, 1.22], [0.6, 1.76], [0.72, 2.7], [0.5, 2.86, 0.05], [0.36, 2.4]], side, { ...look, hex: RED, v: [1.75] });
    b.panel([[0.62, 2.74], [1.94, 2.74], [1.96, 2.86, 0.04], [0.52, 2.88, 0.04]], side, { ...look, hex: RED });
    b.panel([[2.18, 1.76], [2.3, 1.76], [1.93, 2.84], [1.86, 2.74]], side, { ...look, hex: INK });
    pane([[0.63, 1.78, 0.06], [2.16, 1.78, 0.06], [1.84, 2.72, 0.08], [0.74, 2.72, 0.08]], side);
    if (!far) {
      b.as(0.4).rod([[s * 1.03, 1.66, 0.74], [s * 1.05, 1.66, 0.78], [s * 1.05, 1.66, 0.9], [s * 1.03, 1.66, 0.94]], 0.013, CHROME, 6, 5);
      // The mirror on its arm, the rail to climb in by, the step.
      b.rod([[s * 0.95, 2.5, 2.02], [s * 1.3, 2.52, 2.2], [s * 1.36, 2.4, 2.2]], 0.016, INK, 6, 5);
      b.soft(0.2, 0.36, 0.07, 0.03, s * 1.37, 2.2, 2.2, INK);
      b.as(1).box(0.17, 0.31, 0.008, s * 1.37, 2.2, 2.162, 0x8aa0b4);
      b.as(0.4).rod([[s * 1.02, 1.3, 0.5], [s * 1.08, 1.36, 0.5], [s * 1.0, 2.5, 0.52], [s * 0.93, 2.56, 0.52]], 0.016, AMBER, 8, 5);
    }
  }
  // Roof, visor, back wall.
  b.as(1).panel([[-0.86, 0.42, 0.12], [0.86, 0.42, 0.12], [0.86, 2.02, 0.16], [-0.86, 2.02, 0.16]], (x, z, out) => out.set(x, 2.93 - 0.05 * x * x - 0.03 * (z - 1.2) ** 2, z), { ...look, hex: SNOW, u: [-0.4, 0, 0.4], v: [0.8, 1.2, 1.6], edge: 0.05, deep: 0.08 });
  b.as(0).soft(1.62, 0.05, 0.3, 0.02, 0, 2.86, 2.08, INK, new THREE.Euler(0.22, 0, 0));
  b.as(1).panel([[-0.97, 1.22], [0.97, 1.22], [0.88, 2.84, 0.08], [-0.88, 2.84, 0.08]], (x, y, out) => out.set(x, y, 0.36), { ...look, hex: RED });
  if (far) return;
  b.as(0).rod([[0.1, 1.86, 2.42], [0.5, 2.36, 2.2]], 0.011, INK, 3, 4).rod([[-0.1, 1.86, 2.42], [-0.5, 2.36, 2.2]], 0.011, INK, 3, 4);
  b.rod([[0.7, 2.92, 0.6], [0.72, 3.5, 0.4]], 0.007, INK, 2, 4);
}

/** Inside: floor, seat, screens, and the driver with a hand on the stick that works blade and tiller. */
function layInside(b: Works): void {
  b.as(0).box(1.86, 0.04, 1.75, 0, 1.24, 1.24, 0x4a5058);
  b.soft(0.56, 0.12, 0.52, 0.05, 0, 1.66, 1.0, 0x3a4048).soft(0.54, 0.74, 0.13, 0.06, 0, 2.02, 0.74, 0x3a4048, new THREE.Euler(-0.12, 0, 0)).box(0.3, 0.36, 0.34, 0, 1.42, 1.0, INK);
  b.soft(0.3, 0.2, 0.1, 0.04, 0, 2.48, 0.69, 0x3a4048);
  for (const s of [1, -1]) b.soft(0.12, 0.1, 0.5, 0.04, s * 0.4, 1.86, 1.12, INK);
  b.as(0.6).box(0.34, 0.22, 0.02, 0.62, 2.05, 1.62, 0x2f6c86, new THREE.Euler(-0.25, -0.5, 0)).as(0).box(0.38, 0.26, 0.03, 0.625, 2.05, 1.64, INK, new THREE.Euler(-0.25, -0.5, 0));
  b.rod([[0.62, 1.26, 1.72], [0.62, 1.95, 1.66]], 0.02, INK, 1, 5).rod([[-0.42, 1.9, 1.32], [-0.42, 2.06, 1.36]], 0.022, INK, 1, 5);
  b.soft(1.5, 0.1, 0.24, 0.04, 0, 1.72, 2.12, 0x24292f);
  // The driver.
  const coat = 0xe07b18, z = 0.98;
  b.add(new THREE.CapsuleGeometry(0.18, 0.34, pick(b.how, 5, 3, 1), b.sides(12)).scale(1.15, 1, 0.82).translate(0, 2.0, z - 0.06), coat);
  b.add(b.ball(0.125, 14, 10).scale(0.92, 1.1, 1).translate(0, 2.46, z), 0xc99a78);
  b.add(b.ball(0.137, 14, 6, 0, Math.PI * 2, 0, 1.45).translate(0, 2.485, z - 0.012), 0x20242a);
  b.box(0.2, 0.045, 0.03, 0, 2.485, z + 0.12, 0x0a0c10);
  for (const s of [1, -1]) {
    b.rod([[s * 0.2, 2.18, z - 0.04], [s * 0.32, 1.96, z + 0.06], [s * 0.4, 1.96, z + 0.32]], 0.058, coat, 7, 7);
    b.add(b.ball(0.052, 8, 6).translate(s * 0.41, 1.97, z + 0.36), 0x15171a);
    b.rod([[s * 0.1, 1.78, z], [s * 0.13, 1.8, z + 0.42], [s * 0.15, 1.36, z + 0.6]], 0.085, 0x23272c, 8, 7);
    b.box(0.11, 0.1, 0.28, s * 0.15, 1.31, z + 0.68, INK);
  }
}

function layBody(b: Works): void {
  const far = b.how === 'far', look = { core: new THREE.Vector3(0, 1.4, -0.7) };
  b.as(0).box(1.72, 0.72, 4.9, 0, 0.83, -0.05, INK);
  const top = (z: number): number => 2.2 + z * 0.09;
  for (const s of [1, -1]) {
    // The engine's side doors, with the name on them and slots for its air.
    const flank: Surf = (z, y, out) => out.set(s * (0.9 - Math.max(0, y - 1.7) * 0.1), y, z), picture = pictures.spot(s > 0);
    b.as(1).panel([[-0.68, 1.22], [0.34, 1.22], [0.34, top(0.34), 0.03], [-0.68, top(-0.68), 0.03]], flank, { ...look, hex: 0xffffff, rim: RED, picture });
    b.panel([[-1.72, 1.22], [-0.7, 1.22], [-0.7, top(-0.7), 0.03], [-1.6, top(-1.6), 0.1], [-1.74, 1.86, 0.1]], flank, { ...look, hex: 0xffffff, rim: RED, picture });
    if (!far) for (let k = 0; k < 7; k++) b.as(0).box(0.02, 0.03, 0.42, s * 0.885, 1.62 + k * 0.055, -1.3, INK, new THREE.Euler(0, 0, s * 0.4));
    // The deck over the track, rough to stand on; its flap behind.
    b.as(0).box(1.2, 0.045, far ? 4.9 : 2.95, s * 1.5, 1.175, far ? -0.1 : -1.12, GRAPHITE);
    if (!far) {
      b.panel([[0.36, 0], [2.2, 0], [2.68, -0.17, 0.1], [2.72, -0.22], [2.2, -0.05], [0.36, -0.05]], (z, y, out) => out.set(s * 2.1, 1.2 + y, z), { core: CORE, hex: GRAPHITE });
      b.sheet([0.88, 2.1], [0.36, 1.2, 2.2, 2.45, 2.7], (x, z, out) => out.set(s * x, 1.2 - Math.max(0, z - 2.2) * 0.38, z), GRAPHITE, new THREE.Vector3(s * 1.5, 0, 1));
      if (b.how === 'fine') for (let k = 0; k < 13; k++) for (let j = 0; j < 4; j++) b.as(0.5).box(0.13, 0.006, 0.022, s * (1.1 + j * 0.27), 1.2, -2.45 + k * 0.22, STEEL, new THREE.Euler(0, (k + j) % 2 ? 0.7 : -0.7, 0));
      b.as(0).box(1.1, 0.42, 0.015, s * 1.5, 0.98, -2.86, RUBBER, new THREE.Euler(0.12, 0, 0));
      // The rail along the deck.
      b.as(0.4).rod([[s * 2.02, 1.2, -0.1], [s * 2.02, 1.72, -0.16], [s * 2.02, 1.74, -1.2], [s * 2.02, 1.72, -2.3], [s * 2.02, 1.2, -2.36]], 0.02, AMBER, 14, 6);
      b.rod([[s * 2.02, 1.2, -1.2], [s * 2.02, 1.74, -1.2]], 0.017, AMBER, 1, 5);
    }
  }
  b.as(1).panel([[-0.85, -1.58, 0.08], [0.85, -1.58, 0.08], [0.85, 0.34], [-0.85, 0.34]], (x, z, out) => out.set(x, top(z) + 0.02 - 0.04 * x * x, z), { ...look, hex: RED, u: [-0.4, 0, 0.4], edge: 0.03 });
  b.as(0).panel([[-0.86, 1.22], [0.86, 1.22], [0.84, 1.88, 0.05], [-0.84, 1.88, 0.05]], (x, y, out) => out.set(x, y, -1.74), { ...look, hex: INK });
  b.as(1).panel([[-0.84, 0], [0.84, 0], [0.84, 1], [-0.84, 1]], (x, t, out) => out.set(x, 1.88 + t * 0.2, -1.74 + t * 0.14), { ...look, hex: RED });
  // Behind the engine a flat bed with a tool box; the snow lies where nobody walks.
  b.as(0).box(1.74, 0.06, 0.95, 0, 1.2, -2.15, GRAPHITE);
  b.as(0.3).soft(1.2, 0.3, 0.42, 0.04, 0, 1.38, -2.3, STEEL);
  b.drift(-0.8, 0.8, -1.5, -0.35, 0.11, (_x, z) => top(z) + 0.015);
  b.drift(-0.56, 0.56, -2.48, -2.12, 0.07, () => 1.53);
  for (const s of [1, -1]) b.drift(s > 0 ? 1.0 : -2.0, s > 0 ? 2.0 : -1.0, -2.5, -1.45, 0.07, () => 1.195);
  if (far) { b.as(0).rod([[-0.68, 2.1, 0.06], [-0.68, 3.0, 0.06]], 0.09, 0x6d6a66, 1, 5); return; }
  for (let k = 0; k < 8; k++) b.as(0.4).box(1.5, 0.022, 0.03, 0, 1.3 + k * 0.07, -1.775, STEEL);
  // The exhaust in its guard, the air filter's hat.
  b.as(0).turned([[0.0, 0], [0.1, 0], [0.1, 0.62], [0.055, 0.68], [0.055, 0.86]], 'y', -0.66, 2.16, 0.05, 0x77716a, 14).rod([[-0.66, 2.98, 0.05], [-0.66, 3.06, 0.03], [-0.66, 3.12, -0.06]], 0.055, 0x5d5751, 5, 10);
  b.turned([[0, 0], [0.05, 0], [0.05, 0.24], [0.12, 0.26], [0.12, 0.38], [0.02, 0.43], [0, 0.43]], 'y', 0.64, 2.18, 0.04, INK, 14);
  // The hoop that carries the lamps behind.
  b.rod([[0.8, 2.12, -0.2], [0.8, 2.48, -0.2], [0.7, 2.55, -0.2], [-0.7, 2.55, -0.2], [-0.8, 2.48, -0.2], [-0.8, 2.12, -0.2]], 0.026, INK, 22, 7);
}

function layRunning(b: Works): void {
  const loop = new Loop(ROUND, pick(b.how, 10, 6, 2));
  for (const s of [1, -1]) {
    b.as(0.35);
    layTrack(b, loop, { x: s * TRACK_X, width: TRACK_WIDE, links: LINKS[b.how], high: 0.085, long: 0.12, belts: [-0.46, -0.16, 0.16, 0.46], belt: 0.17, metal: 0xaab2ba, rubber: RUBBER });
    const out = s > 0 ? 'x' : '-x';
    const wheel = (z: number, y: number, r: number, tyre: number): void => {
      b.axle = [y, z, 1 / r];
      for (const at of b.how === 'fine' ? [0.4, 0, -0.4] : [0.4]) b.as(0).turned(b.how === 'fine' ? [[r * 0.6, -0.09], [r * 0.93, -0.09], [r, -0.05], [r, 0.05], [r * 0.93, 0.09], [r * 0.6, 0.09], [r * 0.6, 0.02]] : [[r * 0.98, -0.09], [r, 0.05], [r * 0.6, 0.09]], out, s * (TRACK_X + at), y, z, tyre, 18);
      b.as(0.5).turned(b.how === 'fine' ? [[r * 0.62, 0.05], [r * 0.55, 0.02], [r * 0.32, 0.0], [r * 0.3, 0.07], [r * 0.12, 0.1], [0, 0.1]] : [[r * 0.62, 0.07], [r * 0.3, 0.01], [0, 0.09]], out, s * (TRACK_X + 0.4), y, z, RED, 14);
      if (b.how === 'fine') for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; b.box(0.03, 0.035, 0.035, s * (TRACK_X + 0.485), y + Math.sin(a) * r * 0.21, z + Math.cos(a) * r * 0.21, CHROME); }
    };
    if (b.how !== 'far') {
      for (const z of [-1.68, -0.84, 0, 0.84, 1.68]) wheel(z, 0.445, 0.35, RUBBER);
      wheel(2.24, 0.62, 0.34, RUBBER);
      // The driven wheel: a drum with teeth that reach between the links.
      wheel(-2.3, 0.66, 0.33, GRAPHITE);
      if (b.how === 'fine') for (let k = 0; k < 11; k++) { const a = (k / 11) * Math.PI * 2; b.as(0.3).box(0.05, 0.1, 0.05, s * (TRACK_X + 0.31), 0.66 + Math.sin(a) * 0.35, -2.3 + Math.cos(a) * 0.35, STEEL, new THREE.Euler(-a + Math.PI / 2, 0, 0)); }
      b.axle = null;
      // The beam the wheels hang on.
      b.as(0).box(0.1, 0.16, 4.3, s * (TRACK_X - 0.55), 0.5, 0, INK);
      for (const z of [-1.68, -0.84, 0, 0.84, 1.68]) b.rod([[s * 0.9, 0.62, z + 0.2], [s * 1.2, 0.47, z]], 0.035, INK, 1, 5);
    }
    b.axle = null;
    if (b.how === 'far') b.as(0).panel(ROUND, (z, y, o) => o.set(s * (TRACK_X + TRACK_WIDE / 2 - 0.02), y, z), { hex: RUBBER, core: CORE });
  }
}

function layTools(b: Works): void {
  const far = b.how === 'far', n = (k: number): number => pick(b.how, k, Math.ceil(k * 0.6), 2), steps = (a: number, c: number, k: number): number[] => Array.from({ length: k + 1 }, (_, i) => a + ((c - a) * i) / k);
  // The blade: hollow toward the snow, its wings folded forward, a worn bright edge and teeth below.
  const reach = (x: number): number => Math.max(0, Math.abs(x) - 1.55), back = new THREE.Vector3(0, 0.6, 2);
  const blade: Surf = (x, t, out) => { const r = reach(x); return out.set(Math.sign(x) * (Math.abs(x) - r * 0.12), 0.06 + t * 1.12 - r * 0.04, 3.52 + 0.26 * (2 * t - 1) ** 2 + r * 0.48); };
  const across = [...(far ? [] : [-2.1]), -1.55, ...steps(-1.55, 1.55, far ? 1 : 3).slice(1, -1), 1.55, ...(far ? [] : [2.1])], us = [-2.66, ...across, 2.66];
  b.as(0.55).sheet(us, steps(0.1, 1, n(8)), blade, RED, back, (_u, t) => 0.72 + 0.28 * t);
  b.as(0.8).sheet(us, [0, 0.1], blade, CHROME, back);
  if (!far) {
    const ts = steps(0.02, 0.98, n(6)), rib: Corner[] = [...ts.map((t) => [t, 0.03] as const), ...[...ts].reverse().map((t) => [t, 0.05 + 0.11 * (2 * t - 1) ** 2] as const)];
    // Its back: ribs, the rim along the top, the joints of the wings, teeth.
    for (const x of [-1.5, -0.9, -0.3, 0.3, 0.9, 1.5]) b.as(0.4).panel(rib, (t, d, out) => { blade(x, t, out); out.z -= d; return out; }, { hex: RED, core: new THREE.Vector3(9 * Math.sign(-x), 0.6, 3.4), u: ts.slice(1, -1), edge: 0.004, deep: 0.02 });
    const line = (t: number, x0: number, x1: number): [number, number, number][] => [x0, (x0 + x1) / 2, x1].map((x) => { blade(x, t, at); return [at.x, at.y, at.z - 0.02]; });
    for (const t of [0.99, 0.5]) for (const [x0, x1] of [[-2.64, -1.6], [-1.5, 1.5], [1.6, 2.64]] as const) b.as(0.4).rod(line(t, x0, x1), t > 0.6 ? 0.032 : 0.026, t > 0.6 ? INK : GRAPHITE, 4, 6);
    for (const s of [1, -1]) { blade(s * 1.55, 0.5, at); b.as(0.3).turned([[0, 0], [0.05, 0], [0.05, 1.04], [0, 1.04]], 'y', at.x, 0.1, at.z - 0.07, STEEL, 10); }
    if (b.how === 'fine') for (let k = 0; k <= 34; k++) { const x = -2.6 + (k / 34) * 5.2; blade(x, 0, at); b.as(0.6).box(0.07, 0.1, 0.02, at.x, at.y - 0.01, at.z + 0.012, STEEL); }
    b.drift(-1.45, 1.45, 3.5, 3.82, 0.1, () => 0.02);
  }
  // Its frame and rams.
  for (const s of [1, -1]) {
    b.as(0.2).rod([[s * 0.62, 0.72, 2.2], [s * 0.62, 0.62, 2.95], [s * 0.62, 0.55, 3.44]], 0.075, GRAPHITE, 6, 8);
    if (!far) { b.as(0.2).rod([[s * 0.34, 1.08, 2.32], [s * 0.34, 1.0, 2.86]], 0.05, INK, 1, 8).as(1).rod([[s * 0.34, 1.0, 2.86], [s * 0.34, 0.9, 3.44]], 0.026, CHROME, 1, 7); b.as(0.2).rod([[s * 0.7, 0.56, 2.9], [s * 1.36, 0.6, 3.42]], 0.04, INK, 1, 7); }
  }
  if (!far) b.as(0.2).rod([[-0.66, 0.62, 2.9], [0.66, 0.62, 2.9]], 0.055, GRAPHITE, 1, 8);
  // The tiller: a drum under a hood, in two halves, and the comb that leaves the ribbed snow.
  for (const s of [1, -1]) {
    b.as(0.2).rod([[s * 0.55, 0.78, -2.45], [s * 0.55, 0.9, -3.0], [s * 0.55, 0.68, -3.5]], 0.065, GRAPHITE, 6, 8);
    if (!far) b.as(0.2).rod([[s * 0.25, 1.12, -2.55], [s * 0.25, 1.0, -3.05]], 0.05, INK, 1, 8).as(1).rod([[s * 0.25, 1.0, -3.05], [s * 0.25, 0.78, -3.5]], 0.025, CHROME, 1, 7);
    const x0 = 0.04, x1 = 2.12, in0 = new THREE.Vector3(s, 0.3, -3.6);
    const hood: Surf = (x, a, out) => out.set(s * x, 0.32 + Math.sin(a) * 0.36, -3.6 - Math.cos(a) * 0.38);
    b.as(0.7).sheet([x0, x1], steps(-0.15, Math.PI * 0.95, n(10)), hood, RED, in0);
    for (const x of [x0, x1]) b.as(0.3).panel(Array.from({ length: 8 }, (_, k) => { const a = -0.2 + (k / 7) * (Math.PI + 0.2); return [-3.6 - Math.cos(a) * 0.37, 0.32 + Math.sin(a) * 0.35] as const; }), (z, y, out) => out.set(s * x, y, z), { hex: GRAPHITE, core: in0, edge: 0.004, deep: 0.01 });
    const ribs = pick(b.how, 46, 16, 1);
    b.as(0).sheet(steps(x0, x1, ribs), [0, 0.3, 0.7, 1], (x, t, out) => out.set(s * x, 0.3 - 0.28 * Math.sqrt(Math.max(0, t)), -3.95 - t * 0.62), 0x34383e, new THREE.Vector3(s, -3, -4), (u) => (Math.round(((u - x0) / (x1 - x0)) * ribs) % 2 ? 1.5 : 0.7));
    if (!far) for (const x of [0.5, 1.2, 1.9]) b.as(0.3).box(0.05, 0.05, 0.62, s * x, 0.66, -3.68, STEEL);
  }
}
const at = new THREE.Vector3();

function layLamps(b: Works): void {
  if (b.how !== 'far') b.as(0).box(1.86, 0.06, 0.08, 0, 2.95, 1.82, INK);
  for (const [x, y, z, way, r] of WORK) {
    const w = way > 0 ? 'z' : '-z';
    if (b.how === 'far') { b.as(1, 1).box(r * 1.9, r * 1.9, 0.05, x, y, z + way * 0.03, LENS); continue; }
    b.as(0).turned([[0, -0.09], [r * 0.6, -0.08], [r * 1.12, -0.01], [r * 1.15, 0.035], [r, 0.035]], w, x, y, z, INK, 14);
    b.as(1, 1).turned([[r * 1.02, 0.024], [r * 0.7, 0.034], [0, 0.04]], w, x, y, z, LENS, 14);
  }
  b.as(0).turned([[0, 0], [0.085, 0], [0.085, 0.04], [0, 0.04]], 'y', BEACON[0], BEACON[1] - 0.16, BEACON[2], INK, 12);
  b.as(1, 2).turned([[0.07, 0], [0.07, 0.1], [0.045, 0.15], [0, 0.165]], 'y', BEACON[0], BEACON[1] - 0.12, BEACON[2], AMBER, 12);
  for (const s of [1, -1]) b.as(1, 3).box(0.05, 0.12, 0.03, s * 0.8, 1.98, -1.73, 0xff2418);
  b.as(0);
}

const LINKS: Record<Detail, number> = { fine: 58, light: 38, far: 58 };

interface Kit { body: THREE.BufferGeometry; glass: THREE.BufferGeometry | null; step: number }
const kits = new Map<Detail, Kit>();
function kit(how: Detail): Kit {
  const had = kits.get(how);
  if (had) return had;
  const b = new Works(how, true), glass = new Works(how);
  layRunning(b); layBody(b); layCab(b, glass); layTools(b); layLamps(b);
  if (how !== 'far') layInside(b);
  const made: Kit = { body: b.build(), glass: how === 'far' ? null : glass.build(), step: new Loop(ROUND, pick(how, 10, 6, 2)).length / LINKS[how] };
  kits.set(how, made);
  return made;
}

/** Red over a white wedge, the name on the engine's doors. */
function livery(): THREE.Texture | null {
  return pictures.paint(1536, 832, (g, X, Y, m) => {
    g.fillStyle = `#${new THREE.Color(RED).getHexString()}`; g.fillRect(0, 0, 4096, 4096);
    const shape = (hex: string, ...pts: [number, number][]): void => { g.fillStyle = hex; g.beginPath(); pts.forEach(([z, y], i) => (i ? g.lineTo(X(z), Y(y)) : g.moveTo(X(z), Y(y)))); g.closePath(); g.fill(); };
    shape('#f1f5fa', [2.5, 1.36], [0.9, 1.4], [-0.2, 1.5], [-1.9, 1.98], [-1.9, 1.42], [-0.3, 1.26], [2.5, 1.26]);
    shape('#15181c', [2.5, 1.22], [-0.3, 1.22], [-1.9, 1.36], [-1.9, 1.1], [2.5, 1.1]);
    word(g, 'PRO XR', X(-0.17), Y(1.88), 0.36 * m, '#ffffff');
    word(g, 'SNOW CREW', X(1.42), Y(1.58), 0.17 * m, '#ffffff');
    word(g, '07', X(-1.2), Y(1.42), 0.26 * m, '#15181c');
    // Dried spray and scratches along the lower edge.
    for (let i = 0; i < 260; i++) { const z = -1.8 + ((i * 0.618) % 1) * 4.2, y = 1.18 + ((i * 0.377) % 1) ** 2 * 0.5; g.fillStyle = `rgba(236,241,247,${0.05 + 0.12 * ((i * 0.71) % 1)})`; g.beginPath(); g.ellipse(X(z), Y(y), m * 0.05 * ((i * 0.29) % 1), m * 0.03 * ((i * 0.53) % 1), 0, 0, 7); g.fill(); }
  });
}

/** Where the desktop takes the light build and both take the far one, and how much nearer they go back (m). */
const LIGHT_FROM = 45, FAR_FROM = { fine: 130, light: 42 } as const, BACK = 6;

export class SnowcatModel {
  readonly root = new THREE.Group();
  private readonly body: THREE.Mesh;
  private readonly glass: THREE.Mesh;
  private readonly glow: GlowLamps;
  private readonly drive: Drive;
  private how: Detail;
  private metres = 0;
  private night = 0;
  private time = 0;

  /** `fine`: the desktop's build, which also casts a shadow; the headset and phones get a lighter one. */
  constructor(private readonly fine = true) {
    this.how = fine ? 'fine' : 'light';
    const k = kit(this.how), w = worksMaterial(true, livery());
    // (all made now, not in the ride)
    kit('light'); kit('far');
    this.drive = w.drive;
    this.body = new THREE.Mesh(k.body, w.material);
    this.body.castShadow = this.body.receiveShadow = fine;
    this.glass = new THREE.Mesh(k.glass!, paneMaterial());
    this.glass.renderOrder = 3;
    const lamps: Lamp[] = WORK.map(([x, y, z, way, r]) => ({ at: [x, y, z + way * 0.05], size: r * 6, hex: 0xfff0cf, group: 0, way: [0, way > 0 ? -0.15 : -0.2, way] }));
    lamps.push({ at: [BEACON[0], BEACON[1] - 0.04, BEACON[2]], size: 0.7, hex: AMBER, group: 1 });
    for (const s of [1, -1]) lamps.push({ at: [s * 0.8, 1.98, -1.77], size: 0.35, hex: 0xff2418, group: 2, way: [0, 0, -1] });
    this.glow = new GlowLamps(glowGeometry(lamps));
    this.root.add(this.body, this.glass, this.glow);
  }

  /** 0 = day, 1 = night. */
  setNight(k: number): void { this.night = k; }

  /** Once a frame. gone: metres it has driven since the last one; off: how far it is from whoever looks (m). */
  update(dt: number, gone: number, off: number): void {
    this.time += dt;
    this.metres += gone;
    const far = FAR_FROM[this.fine ? 'fine' : 'light'] - (this.how === 'far' ? BACK : 0), light = LIGHT_FROM - (this.how === 'fine' ? 0 : BACK);
    const how: Detail = off > far ? 'far' : !this.fine || off > light ? 'light' : 'fine', k = kit(how);
    if (how !== this.how) {
      this.how = how;
      this.body.geometry = k.body;
      this.glass.visible = k.glass !== null;
      if (k.glass) this.glass.geometry = k.glass;
    }
    const links = this.metres / k.step;
    this.drive.uDrive.value.set(links - Math.floor(links), this.metres);
    // The amber lamp on the roof sweeps round while it works.
    const beat = Math.max(0, Math.cos(this.time * 5.2)) ** 6;
    this.drive.uLamps.value.set(0.12 + 3.4 * this.night, 0.3 + 2.6 * beat, 0.2 + 1.8 * this.night);
    this.glow.on.set(this.night, beat * (off < 160 ? 0.25 + 0.75 * this.night : this.night), this.night * 0.8, 0);
    this.glow.settle();
  }
}
