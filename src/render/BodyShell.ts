import type { Jacket } from '../progress/Ladder';
import { OUTFIT } from './OutfitColors';
import * as THREE from 'three';
import { fabric } from './Fabric';
import { SNOWED_GLSL, snowedUniforms } from './SnowedOn';
import { skinOf, smin } from './GloveFingers';
import { boneNumbers } from './BoneNumbers';
import { castSimply } from './ShadowShape';
import { shadeByRider } from './RiderShadow';
import { swing } from './ClothSwing';
import { foldedCut, foldUniforms, type Cut } from './Clothes';

const RED = OUTFIT.jacket, RED_DARK = OUTFIT.jacketDark, PANTS = OUTFIT.pants, FLAP = OUTFIT.yoke;

/**
 * Rest build, metres, of a 1.8 m rider (the bones stretch to whatever lengths the body is posed
 * at). Jacket frame: hem centre at the origin, +y up the spine, +x out of the chest, z along the
 * shoulder line. Pants frame: the middle of the hips at the origin, same axes.
 */
const L0 = 0.7; // hem to the base of the neck
const DROP = 0.12; // shoulder joint below the base of the neck
const SH = 0.19; // shoulder joint out from the spine
const UPPER = 0.31, FORE = 0.215; // shoulder to elbow, elbow to the sleeve's end inside the glove cuff
const THIGH = 0.45, SHIN = 0.44, HIP = 0.1;
/** Chest depth against shoulder width. */
const FLAT = 0.68;
/** How far the long jacket runs on below the hips: just past the seat. */
export const LONG_CUT = 0.15;
/** Rest directions of an arm and a leg on the +z side: a relaxed riding pose, so the skin turns least in the poses seen most. */
const ARM = norm(0.3, -0.53, 0.8), LEG = norm(0.3, -0.85, 0.4);

function norm(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** Half width of the jacket along the shoulder line at each height: wide hem, chest, shoulders sloping to the neck. */
const SHORT: [number, number][] = [
  [0.262, -0.06], [0.262, 0.03], [0.255, 0.21], [0.234, 0.385], [0.22, 0.5], [0.212, 0.58], [0.2, 0.625],
  [0.176, 0.657], [0.142, 0.676], [0.105, 0.688], [0.06, 0.696], [0, 0.7],
];

/**
 * Third person wears the long cut: the jacket runs on SKIRT metres below the hips and flares a
 * little, an A-line the thighs carry (see weighJacket). Set while a shell is built; 0 = the short VR cut.
 */
let SKIRT = 0;
let PROFILE = SHORT;
function profileFor(skirt: number): [number, number][] {
  if (skirt <= 0) return SHORT;
  return [[0.3, -skirt - 0.06], [0.298, -skirt], [0.284, -skirt * 0.55], [0.268, -skirt * 0.15], ...SHORT.slice(1)];
}

/** Jacket body without sleeves: a flattened solid of revolution. Roughly a distance, never more than one. */
function torso(x: number, y: number, z: number): number {
  const q = Math.sqrt((x * x) / (FLAT * FLAT) + z * z);
  // Distance in the (q, y) plane to the outline: the profile, closed along the hem and the axis.
  let best = Infinity, inside = y > PROFILE[0]![1] && y < L0;
  let ar = 0, ay = PROFILE[0]![1];
  for (let i = 0; i <= PROFILE.length; i++) {
    const br = i < PROFILE.length ? PROFILE[i]![0] : 0, by = i < PROFILE.length ? PROFILE[i]![1] : PROFILE[0]![1];
    if (i > 0) {
      const dr = br - ar, dy = by - ay;
      const l2 = dr * dr + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((q - ar) * dr + (y - ay) * dy) / l2)) : 0;
      const er = q - ar - dr * t, ey = y - ay - dy * t, d = er * er + ey * ey;
      if (d < best) best = d;
      if (i > 0 && i < PROFILE.length && dy > 0 && y >= ay && y < by && q > ar + (dr * (y - ay)) / dy) inside = false;
    }
    ar = br; ay = by;
  }
  best = Math.sqrt(best);
  return (inside ? -best : best) * FLAT;
}

/** A short stand-up collar that closes over the top, so a look straight down never sees into the jacket. */
function collar(x: number, y: number, z: number): number {
  // (the long cut's stands higher and wider, round the gaiter)
  const long = SKIRT > 0, q = Math.hypot(x / 0.92, z) - (long ? 0.088 : 0.068), v = Math.abs(y - (long ? 0.708 : 0.7)) - (long ? 0.042 : 0.03);
  return (Math.min(Math.max(q, v), 0) + Math.hypot(Math.max(q, 0), Math.max(v, 0)) - 0.02) * 0.9;
}

/** Along-the-limb distance of the last tube() call's nearest point, metres from its root. */
let along = 0;

/** A limb as a round tube from (ax, ay, az) along unit (dx, dy, dz): radius r0 at the root, r1 at `mid`, r2 at `len`. */
function tube(x: number, y: number, z: number, ax: number, ay: number, az: number, dx: number, dy: number, dz: number, mid: number, len: number, r0: number, r1: number, r2: number): number {
  const t = (x - ax) * dx + (y - ay) * dy + (z - az) * dz;
  along = t;
  const c = Math.max(0, Math.min(len, t));
  const r = c < mid ? r0 + ((r1 - r0) * c) / mid : r1 + ((r2 - r1) * (c - mid)) / (len - mid);
  const ex = x - ax - dx * c, ey = y - ay - dy * c, ez = z - az - dz * c;
  return Math.sqrt(ex * ex + ey * ey + ez * ez) - r;
}

const sleeve = (x: number, y: number, z: number, s: number): number =>
  tube(x, y, z, 0, L0 - DROP, s * SH, ARM[0], ARM[1], s * ARM[2], UPPER, UPPER + FORE, 0.073 * EASE, 0.064 * EASE, 0.05 * (1 + (EASE - 1) * 0.5));

/** Jacket, shoulders and both sleeves as one solid: the sleeves grow out of the shoulders, nothing is set on. */
/** The hood lying down on the upper back behind the collar (third person's cut only). */
function hood(x: number, y: number, z: number): number {
  // A sack that hangs between the shoulder blades, its rim rolled round the back of the collar, open at the top.
  const ball = (cx: number, cy: number, rx: number, ry: number, rz: number): number => {
    const a = (x - cx) / rx, b = (y - cy) / ry, c = z / rz, k0 = Math.sqrt(a * a + b * b + c * c), k1 = Math.sqrt((a / rx) ** 2 + (b / ry) ** 2 + (c / rz) ** 2);
    return k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
  };
  const sack = ball(-0.1, L0 - 0.055, 0.085, 0.125, 0.15);
  const ring = Math.hypot(x + 0.03, z * 0.9) - 0.122, lift = y - (L0 + 0.012 - 0.22 * (x + 0.03));
  const rim = Math.hypot(ring, lift) - 0.036 * smooth((0.1 - x) / 0.12);
  return -smin(-smin(sack, rim, 0.03), ball(-0.085, L0 + 0.045, 0.05, 0.06, 0.085), 0.015);
}

function jacketSolid(x: number, y: number, z: number): number {
  let body = smin(torso(x, y, z), collar(x, y, z), 0.025);
  if (SKIRT > 0) body = smin(body, hood(x, y, z), 0.03);
  return smin(body, sleeve(x, y, Math.abs(z), 1), 0.06);
}

/** Pant leg girth: 1 for the first-person pants, more for third person's baggy cut. */
let BAGGY = 1;
/** Girth of the sleeves: 1 for the short cut, roomier in the long one. */
let EASE = 1;
/** Grid step of the skin against the usual one; tools/clothes meshes a finer one to fold. */
let STEP = 1, STEP_PANTS = 1;
export function tailorStep(jacket: number, pants = jacket): void { STEP = jacket; STEP_PANTS = pants; }
const trouser = (x: number, y: number, z: number, s: number): number =>
  tube(x, y, z, 0, 0, s * HIP, LEG[0], LEG[1], s * LEG[2], THIGH, THIGH + SHIN, 0.115 * BAGGY, 0.098 * BAGGY * BAGGY, 0.105 * BAGGY * BAGGY);

/** Baggy pants as one solid: the seat and both legs. */
function pantsSolid(x: number, y: number, z: number): number {
  const k0 = Math.hypot(x / 0.13, (y + 0.01) / 0.12, z / 0.185), k1 = Math.hypot(x / 0.0169, (y + 0.01) / 0.0144, z / 0.034225);
  const seat = k1 > 0 ? (k0 * (k0 - 1)) / k1 : -0.12;
  return smin(seat, trouser(x, y, Math.abs(z), 1), 0.06);
}

/**
 * Bones. Jacket: 0 hem (takes the squash of a crouch), 1 chest and shoulders, then for each arm
 * (the +z one first) shoulder, upper arm, elbow, forearm. Pants: 10 seat, then for each leg hip,
 * thigh, knee, shin. The shoulder, elbow, hip and knee bones turn half way between their
 * neighbours, so a bent sleeve or pant leg keeps its girth instead of pinching.
 */
const BONES = 24, PELVIS = 10;
/**
 * The long jacket's skirt bones: the seat, then the thigh under the jacket's +z and -z side, for the front of the
 * coat and once more for its back (set in commit()). Strapped in, front and back go with the thigh. On foot the
 * legs part fore and aft: the front hangs over the leg that goes ahead, the back over the one that stays behind.
 */
const SKP = 19;
/**
 * On foot: how far a thigh swings inside the coat before it takes the cloth along (radians; ahead, behind), how much further than
 * the thigh the panel then turns (the back is bound half to the seat), and the share of it that pulls along the panel beside it.
 */
const SLACK = [0.42, 0] as const, DRIVE = [1.2, 2.6] as const, PULL = 0.4;
const ACROSS = new THREE.Vector3(0, 0, 1), AHEAD = new THREE.Vector3(1, 0, 0), FACES = [1, -1] as const;
const softMax = (a: number, b: number, k = 0.12): number => { const h = Math.max(0, k - Math.abs(a - b)) / k; return Math.max(a, b) + h * h * k * 0.25; };

/** Share of each bone at a point, across a joint: a -> mid -> b as p runs 0 -> 1. */
function across(out: Float32Array, a: number, mid: number, b: number, p: number, share: number): void {
  if (p < 0.5) { out[a] = out[a]! + share * (1 - 2 * p); out[mid] = out[mid]! + share * 2 * p; }
  else { out[mid] = out[mid]! + share * (2 - 2 * p); out[b] = out[b]! + share * (2 * p - 1); }
}

function weighJacket(x: number, y: number, z: number, out: Float32Array): void {
  out.fill(0);
  const s = z >= 0 ? 1 : -1, first = z >= 0 ? 2 : 6;
  const body = torso(x, y, z);
  const arm = sleeve(x, y, z, s), t = along;
  // How much of this point is sleeve: past the shoulder joint, and nearer the sleeve than the jacket body.
  const p = smooth((t + 0.06) / 0.2) * smooth((body - arm + 0.05) / 0.1);
  const chest = smooth((y - 0.2) / 0.28);
  // Jacket body and sleeve hand over through the shoulder bone.
  const sleeveShare = p > 0.5 ? 2 * p - 1 : 0, shoulder = p < 0.5 ? 2 * p : 2 - 2 * p, rest = p < 0.5 ? 1 - 2 * p : 0;
  out[0] = rest * (1 - chest);
  out[1] = rest * chest;
  out[first] = shoulder;
  if (sleeveShare > 0) across(out, first + 1, first + 2, first + 3, smooth((t - (UPPER - 0.065)) / 0.13), sleeveShare);
  if (SKIRT > 0 && y < 0.08 && rest > 0) {
    // Below the hips the long jacket rides on the thighs, the front most (it is where a knee drives
    // into it), split down a narrow centre line: a crouch carries the panels instead of poking through.
    const f = Math.max(0, Math.min(1, -y / SKIRT)), front = smooth(x / 0.18);
    const T = Math.pow(Math.min(1, f / (0.6 - 0.45 * front)), 0.6) * (0.55 + 0.45 * front);
    const L = smooth((z + 0.14) / 0.28), b = smooth((0.08 - y) / 0.1) * rest;
    const keep = 1 - b;
    for (let i = 0; i < out.length; i++) out[i] = out[i]! * keep;
    out[SKP] = out[SKP]! + b * (1 - T);
    out[SKP + 1] = out[SKP + 1]! + b * T * L;
    out[SKP + 2] = out[SKP + 2]! + b * T * (1 - L);
  }
}

function weighPants(x: number, y: number, z: number, out: Float32Array): void {
  out.fill(0);
  // Both legs have a say between them, so the inseam does not tear when the legs part.
  for (let s = 1; s >= -1; s -= 2) {
    const first = PELVIS + (s > 0 ? 1 : 5);
    const other = trouser(x, y, z, -s), mine = trouser(x, y, z, s), t = along;
    const share = smooth((other - mine + 0.03) / 0.06), p = smooth(t / 0.17);
    if (share <= 0) continue;
    out[PELVIS] = out[PELVIS]! + share * (p < 0.5 ? 1 - 2 * p : 0);
    out[first] = out[first]! + share * (p < 0.5 ? 2 * p : 2 - 2 * p);
    if (p > 0.5) across(out, first + 1, first + 2, first + 3, smooth((t - (THIGH - 0.075)) / 0.15), share * (2 * p - 1));
  }
}

/** tint: 0 = the garment's own colour .. 1 = its darker trim. */
export interface Built { position: number[]; normal: number[]; index: number[]; tint: number[]; bone: number[]; weight: number[] }

/** Bone shares of a point as its four strongest, summing to one. */
function bind(share: Float32Array, b: Built): void {
  const pick: number[] = [];
  for (let k = 0; k < 4; k++) {
    let best = -1;
    for (let i = 0; i < share.length; i++) if (share[i]! > 0.004 && !pick.includes(i) && (best < 0 || share[i]! > share[best]!)) best = i;
    if (best < 0) break;
    pick.push(best);
  }
  let total = 0;
  for (const i of pick) total += share[i]!;
  for (let k = 0; k < 4; k++) { b.bone.push(pick[k] ?? 0); b.weight.push(k < pick.length ? share[pick[k]!]! / total : 0); }
}

/** One garment's skin added to the build: meshed from its solid, coloured and bound to its bones. */
function add(b: Built, solid: (x: number, y: number, z: number) => number, min: [number, number, number], max: [number, number, number], h: number,
  weigh: (x: number, y: number, z: number, out: Float32Array) => void, tint: (x: number, y: number, z: number) => number, open = false): void {
  const s = skinOf(solid, min, max, h, true);
  const base = b.position.length / 3, share = new Float32Array(BONES);
  for (let i = 0; i < s.position.length; i += 3) {
    const x = s.position[i]!, y = s.position[i + 1]!, z = s.position[i + 2]!;
    b.position.push(x, y, z);
    b.normal.push(s.normal[i]!, s.normal[i + 1]!, s.normal[i + 2]!);
    b.tint.push(tint(x, y, z));
    weigh(x, y, z, share);
    bind(share, b);
  }
  for (let i = 0; i < s.index.length; i += 3) {
    const t = [s.index[i]!, s.index[i + 1]!, s.index[i + 2]!];
    // A jacket is open at the hem: the solid runs on below it, and is cut off there in a clean line.
    if (open && t.some((v) => s.position[v * 3 + 1]! < -SKIRT - h)) continue;
    b.index.push(base + t[0]!, base + t[1]!, base + t[2]!);
  }
  for (let i = base * 3 + 1; open && i < b.position.length; i += 3) if (b.position[i]! < -SKIRT && b.position[i]! >= -SKIRT - h) b.position[i] = -SKIRT;
}

/** For tools/clothes only: the wearer under the long cut, moved by the same bones: what the cloth falls on. */
export function wearer(): { chest: Built; legs: Built } {
  SKIRT = LONG_CUT; PROFILE = profileFor(SKIRT); BAGGY = 1.1; EASE = 1.12;
  const empty = (): Built => ({ position: [], normal: [], index: [], tint: [], bone: [], weight: [] });
  const chest = empty(), legs = empty(), armEnd = UPPER + FORE + 0.1, legEnd = THIGH + SHIN + 0.15;
  const none = (): number => 0;
  add(chest, (x, y, z) => smin(Math.max(torso(x, y, z) + 0.03, 0.03 - y), sleeve(x, y, Math.abs(z), 1) + 0.03, 0.05),
    [-0.2, -0.11, -(SH + ARM[2] * armEnd)], [Math.max(0.2, ARM[0] * armEnd), 0.78, SH + ARM[2] * armEnd], 0.016, weighJacket, none);
  add(legs, (x, y, z) => pantsSolid(x, y, z) + 0.042, [-0.17, LEG[1] * legEnd, -(HIP + LEG[2] * legEnd)], [LEG[0] * legEnd + 0.1, 0.15, HIP + LEG[2] * legEnd], 0.018, weighPants, none);
  SKIRT = 0; PROFILE = SHORT; BAGGY = 1; EASE = 1;
  return { chest, legs };
}

/** The storm flap down the chest: a dark band lying on the jacket's own surface, bound like the cloth under it. */
function flap(b: Built): void {
  const base = b.position.length / 3, share = new Float32Array(BONES);
  const rows = 22, e = 0.002;
  for (let j = 0; j <= rows; j++) for (let i = 0; i < 2; i++) {
    const y = 0.04 - SKIRT + ((0.615 + SKIRT) * j) / rows, z = (i === 0 ? -1 : 1) * (0.016 - 0.004 * (j / rows));
    let lo = 0, hi = 0.4;
    for (let k = 0; k < 22; k++) { const m = (lo + hi) / 2; if (jacketSolid(m, y, z) < 0) lo = m; else hi = m; }
    const x = lo;
    const g = norm(jacketSolid(x + e, y, z) - jacketSolid(x - e, y, z), jacketSolid(x, y + e, z) - jacketSolid(x, y - e, z), jacketSolid(x, y, z + e) - jacketSolid(x, y, z - e));
    b.position.push(x + g[0] * 0.004, y + g[1] * 0.004, z + g[2] * 0.004);
    b.normal.push(g[0], g[1], g[2]);
    b.tint.push(0);
    weighJacket(x, y, z, share);
    bind(share, b);
    if (j > 0 && i === 1) { const a = base + j * 2; b.index.push(a - 2, a - 1, a + 1, a - 2, a + 1, a); }
  }
}

/** Jacket, pants and storm flap meshed from their solids, without folds yet. */
export function sew(skirt: number): Cut {
  SKIRT = skirt; PROFILE = profileFor(skirt); BAGGY = skirt > 0 ? 1.1 : 1; EASE = skirt > 0 ? 1.12 : 1;
  const b: Built = { position: [], normal: [], index: [], tint: [], bone: [], weight: [] };
  // Each box holds its limbs whole, rounded ends and all, or an end would be cut open.
  const armEnd = UPPER + FORE, pad = 0.05 + (skirt > 0 ? 0.045 : 0.035);
  add(b, jacketSolid, [-0.2 - (skirt > 0 ? 0.08 : 0), -0.11 - skirt, -(SH + ARM[2] * armEnd + pad)], [Math.max(0.2, ARM[0] * armEnd + pad), 0.78, SH + ARM[2] * armEnd + pad], 0.022 * STEP, weighJacket,
    (x, y, z) => {
      // Turned hem band and collar a shade darker.
      const band = Math.max(1 - smooth((y + skirt - 0.03) / 0.014), Math.hypot(x / 0.9, z) < 0.115 ? smooth((y - (L0 - 0.012)) / 0.012) : 0);
      let seam = 0;
      if (skirt > 0) {
        // Long cut's details: cuffs, a chest pocket, hand pocket flaps, the hood's rim and a back yoke.
        sleeve(x, y, Math.abs(z), 1);
        const cuff = smooth((along - (UPPER + FORE - 0.05)) / 0.01);
        const line = (d: number, w = 0.006): number => 1 - smooth(Math.abs(d) / w);
        const pocket = x > 0.05 && Math.abs(z) > 0.04 && Math.abs(z) < 0.14 && y > 0.42 && y < 0.52 ? Math.max(line(y - 0.52), line(Math.abs(z) - 0.14), line(Math.abs(z) - 0.04)) : 0;
        const flap = x > 0.08 && Math.abs(z) > 0.06 && Math.abs(z) < 0.2 ? line(y - (0.2 + 0.25 * (Math.abs(z) - 0.06)) + skirt * 0, 0.008) : 0;
        const rim = x < -0.02 && y > L0 - 0.02 ? 1 - smooth(Math.abs(Math.hypot(x + 0.03, z * 0.9) - 0.122) / 0.03) : 0;
        const yoke = x < -0.05 ? line(y - 0.5) : 0;
        seam = Math.min(1, 1.4 * Math.max(cuff, pocket, flap, rim * 0.8, yoke * 0.7));
      }
      return Math.max(band, seam);
    }, true);
  const jacket = b.index.length;
  const jacketEnd = b.position.length / 3;
  const legEnd = THIGH + SHIN, cuff = 0.105 + 0.04;
  add(b, pantsSolid, [-0.17, LEG[1] * legEnd - cuff, -(HIP + LEG[2] * legEnd + cuff)], [LEG[0] * legEnd + cuff, 0.15, HIP + LEG[2] * legEnd + cuff], 0.03 * STEP_PANTS, weighPants, () => 0);
  const trousers = b.index.length - jacket;
  // Under the long jacket the pants are cut slim: a thigh driven up in a crouch must not come through it.
  for (let i = jacketEnd * 3; skirt > 0 && i < b.position.length; i += 3) {
    const slim = 0.035 * (1 - smooth((b.position[i]! * LEG[0] + b.position[i + 1]! * LEG[1] + Math.abs(b.position[i + 2]!) * LEG[2] - 0.04 - skirt) / 0.16));
    for (let a = 0; a < 3; a++) b.position[i + a] = b.position[i + a]! - slim * b.normal[i + a]!;
  }
  flap(b);
  SKIRT = 0; PROFILE = SHORT; BAGGY = 1; EASE = 1;
  return {
    position: Float32Array.from(b.position), normal: Float32Array.from(b.normal), index: Uint32Array.from(b.index), tint: Float32Array.from(b.tint),
    bone: Uint8Array.from(b.bone), weight: Float32Array.from(b.weight), jacket, pants: trousers,
  };
}

/**
 * The long cut as it is worn: under the jacket the pants lie close to the body, so that a seat turned against the
 * chest never comes through the coat, and their closed ends are tucked up inside the hems, where the boots go in.
 */
function fitted(cut: Cut): Cut {
  const position = cut.position.slice(), tint = cut.tint.slice(), end = THIGH + SHIN, seen = new Uint8Array(position.length / 3);
  for (let i = cut.jacket; i < cut.jacket + cut.pants; i++) {
    const v = cut.index[i]!, o = v * 3;
    if (seen[v]) continue;
    seen[v] = 1;
    const x = position[o]!, y = position[o + 1]!, z = position[o + 2]!, s = z >= 0 ? 1 : -1;
    const t = x * LEG[0] + y * LEG[1] + (z * s - HIP) * LEG[2];
    // Under the coat: drawn in toward the leg's middle line, all of it at the seat, none from the hem of the coat on.
    const slim = 0.42 * (1 - smooth((t - 0.16) / 0.22));
    const cx = LEG[0] * Math.max(0, t), cy = LEG[1] * Math.max(0, t), cz = s * (HIP * smooth(t / 0.1 + 0.3) + LEG[2] * Math.max(0, t));
    if (slim > 0) { position[o] = x + (cx - x) * slim; position[o + 1] = y + (cy - y) * slim * 0.5; position[o + 2] = z + (cz - z) * slim; }
    if (t > end) {
      const up = -1.8 * (t - end), k = 0.12;
      position[o] = x + LEG[0] * up + (cx - x) * k; position[o + 1] = y + LEG[1] * up + (cy - y) * k; position[o + 2] = z + s * LEG[2] * up + (cz - z) * k;
      tint[v] = smooth((t - end - 0.01) / 0.03);
    }
  }
  // The skirt's back half goes to the back's own bones, the strongest bone first as before.
  const bone = cut.bone.slice(), weight = cut.weight.slice(), split: [number, number][] = [];
  for (let v = 0; v < seen.length; v++) {
    const front = smooth((position[v * 3]! + 0.05) / 0.1);
    if (front >= 1) continue;
    split.length = 0;
    for (let k = v * 4; k < v * 4 + 4; k++) {
      const b = bone[k]!, w = weight[k]!, panel = b === SKP + 1 || b === SKP + 2;
      if (w <= 0) continue;
      if (!panel) { split.push([b, w]); continue; }
      if (front > 0) split.push([b, w * front]);
      split.push([b + 2, w * (1 - front)]);
    }
    if (!split.some(([b]) => b > SKP + 2)) continue;
    split.sort((a, b) => b[1] - a[1]);
    split.length = Math.min(4, split.length);
    const total = split.reduce((a, [, w]) => a + w, 0);
    for (let k = 0; k < 4; k++) { bone[v * 4 + k] = split[k]?.[0] ?? 0; weight[v * 4 + k] = (split[k]?.[1] ?? 0) / total; }
  }
  return { ...cut, position, tint, bone, weight };
}

/**
 * How far each joint is bent, from the bone matrices: both elbows, both knees (radians between the two halves of
 * the limb), both hips (how far the thigh points up the body, -1..1). The rest build's +z limb first.
 */
export function bendsOf(B: Float32Array, out: Float32Array): Float32Array {
  const dot = (a: number, da: readonly number[], b: number, db: readonly number[], side: number): number => {
    let uu = 0, vv = 0, uv = 0;
    for (let r = 0; r < 3; r++) {
      const i = a * 12 + r * 3, k = b * 12 + r * 3;
      const u = B[i]! * da[0]! + B[i + 1]! * da[1]! + B[i + 2]! * da[2]! * side, v = B[k]! * db[0]! + B[k + 1]! * db[1]! + B[k + 2]! * db[2]! * side;
      uu += u * u; vv += v * v; uv += u * v;
    }
    return Math.max(-1, Math.min(1, uv / Math.sqrt(uu * vv || 1)));
  };
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1, arm = 2 + i * 4, leg = PELVIS + 1 + i * 4;
    out[i] = Math.acos(dot(arm + 1, ARM, arm + 3, ARM, side));
    out[2 + i] = Math.acos(dot(leg + 1, LEG, leg + 3, LEG, side));
    out[4 + i] = dot(PELVIS, UP, leg + 1, LEG, side);
  }
  return out;
}
const UP = [0, 1, 0] as const;

const vec = (d: readonly number[]): string => `vec3(${d.map((v) => v.toFixed(4)).join(', ')})`;
/** Bone matrix b as 3 vec4: rows of the 3x3 (row major) then the translation (BodyShell.bone). */
const SKIN_GLSL = /* glsl */ `
uniform vec4 uBone[${BONES * 3}];
uniform float uFold[${BONES}];
uniform vec3 uHem, uHood;
uniform vec2 uGust;
attribute vec4 aBone;
attribute vec4 aWeight;
attribute vec3 aFoldA, aFoldB;
bool ofPants() { return aBone.x >= ${PELVIS}.0 && aBone.x < ${SKP}.0; }
/** 0..1: hanging as the cloth does riding tall .. folded deep. */
float foldMix() {
  float f = 0.0;
  for (int k = 0; k < 4; k++) f += aWeight[k] * uFold[int(aBone[k] + 0.5)];
  return f;
}
/** The loose ends in the wind (ClothSwing), in the cut's own pose. */
vec3 loose(vec3 p) {
  vec3 o = normalize(vec3(p.x + 1e-4, 0.0, p.z * ${FLAT}));
  if (ofPants()) {
    float t = dot(vec3(p.xy, abs(p.z)), ${vec(LEG)});
    return o * uGust.x * 0.5 * smoothstep(0.3, 0.6, t) * (1.0 - smoothstep(0.76, 0.86, t)) * sin(uGust.y * 1.3 - t * 26.0 + p.z * 3.0);
  }
  // Away from the body the hem hangs free; the side the wind presses on lies against it.
  float h = clamp((0.14 - p.y) / ${(0.14 + LONG_CUT).toFixed(3)}, 0.0, 1.0), lee = dot(uHem, o), away = smoothstep(-0.03, 0.03, lee);
  h *= h;
  vec3 s = h * (uHem * mix(0.2, 1.0, away) + vec3(0.0, 0.5 * max(lee, 0.0), 0.0) + o * uGust.x * (0.35 + away) * sin(uGust.y - p.z * 17.0 + p.y * 11.0));
  return s + uHood * smoothstep(-0.05, -0.16, p.x) * smoothstep(0.5, 0.64, p.y);
}
void shellSkin(out mat3 m, out vec3 t) {
  m = mat3(0.0); t = vec3(0.0);
  for (int k = 0; k < 4; k++) {
    float w = aWeight[k];
    if (w == 0.0) break;
    int o = int(aBone[k] + 0.5) * 3;
    vec4 a = uBone[o], b = uBone[o + 1], c = uBone[o + 2];
    m += w * mat3(a.x, a.w, b.z, a.y, b.x, b.w, a.z, b.y, c.x);
    t += w * c.yzw;
  }
}`;

/** Where the sleeve runs, for the seams. */
const SHOULDER = vec([0, L0 - DROP, SH]);

/**
 * The cloth close up: folds from the pictures of a simulated jacket and pants (Clothes), one for riding tall and
 * one for deep, mixed as the joints bend; how open each fold lies to the sky; and the seams, drawn where the
 * cut has them. They lie in the cut's own pose and turn with the bones.
 */
function folds(mat: THREE.MeshPhysicalMaterial, folded: { value: number }): void {
  const before = mat.onBeforeCompile.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    before(sh, r);
    Object.assign(sh.uniforms, snowedUniforms(), foldUniforms, { uFolded: folded });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFoldUv; varying mat3 vFoldTurn; varying float vFoldMix; varying vec4 vShin; varying vec4 vCut;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  bool pants = ofPants();
  vec3 p = vec3(position.xy, abs(position.z));
  vFoldUv = uv;
  vFoldTurn = normalMatrix * shM;
  vFoldMix = foldMix();
  vShin = vec4(p + (position.z < 0.0 ? -1.0 : 1.0), pants ? smoothstep(0.55, 0.9, dot(p, ${vec(LEG)})) : 0.0);
  vCut = vec4(position, pants ? 0.0 : 1.0);
}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform highp sampler3D uLumps; uniform sampler2D uFoldA, uFoldB, uFoldOpen; uniform float uFolded;
varying vec2 vFoldUv; varying mat3 vFoldTurn; varying float vFoldMix; varying vec4 vShin; varying vec4 vCut;
float clothOpen = 1.0, snowLies = 0.0;
/** A line of width w where d crosses nought, as soft as the pixel is wide. */
float seamAt(float d, float w) { float e = fwidth(d) + 1e-5; return (1.0 - smoothstep(w, w + 1.5 * e, abs(d))) * min(1.0, w / e); }
float seamLit = 0.0;
/** A sewn edge: the groove, and beside it the lip of cloth that catches the light. */
float sewn(float d) { seamLit = max(seamLit, seamAt(d - 0.0045, 0.002)); return seamAt(d, 0.0018); }
${SNOWED_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
if (uFolded > 0.5) {
  vec3 p = vec3(vCut.xy, abs(vCut.z));
  float seam = 0.0;
  if (vCut.w > 0.98) {
    float sleeve = dot(p - ${SHOULDER}, ${vec(ARM)}), out3 = length(p - ${SHOULDER} - ${vec(ARM)} * sleeve);
    bool arm = p.y > 0.2 && sleeve > 0.1 && out3 < 0.12;
    if (arm) seam = max(sewn(sleeve - ${(UPPER + FORE - 0.075).toFixed(3)}), seamAt(sleeve - ${(UPPER + FORE - 0.06).toFixed(3)}, 0.0012));
    else {
      seam = max(sewn(p.y + ${(LONG_CUT - 0.04).toFixed(3)}), seamAt(p.y + ${(LONG_CUT - 0.012).toFixed(3)}, 0.0012)); // hem
      if (p.x < -0.03) seam = max(seam, sewn(p.y - 0.46 + 0.35 * p.z * p.z)); // yoke
      if (p.x > 0.05) {
        float hand = p.y - 0.13 - 0.9 * (p.z - 0.1), chest = max(abs(p.z - 0.095) - 0.05, abs(p.y - 0.47) - 0.045);
        if (p.z > 0.09 && p.z < 0.19) seam = max(seam, max(sewn(hand), seamAt(hand - 0.022, 0.0012)));
        if (vCut.z > 0.0) seam = max(seam, sewn(chest));
      }
    }
  } else if (vCut.w < 0.02) {
    float t = dot(p, ${vec(LEG)});
    if (p.x > 0.35 * t) seam = max(sewn(t - 0.36), sewn(t - 0.56)); // knee panel
    if (p.z > 0.47 * t + 0.02) seam = max(seam, sewn(p.x - 0.353 * t - 0.01)); // side seam
  }
  diffuseColor.rgb *= (1.0 - 0.7 * seam) * (1.0 + 1.6 * seamLit * (1.0 - seam));
}
// Thrown snow sticks to the shins, thickest over the boots.
if (vShin.w > 0.0) { snowLies = snowed(vShin.xyz, 0.85 * vShin.w); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.83, 0.88), 0.85 * snowLies); }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (uFolded > 0.5) {
  // (far off the patterns' pictures run into each other: there the coarse folds do)
  float near = 1.0 - smoothstep(0.004, 0.011, length(fwidth(vFoldUv)));
  if (near > 0.0) {
    vec3 fold = mix(texture2D(uFoldA, vFoldUv).xyz, texture2D(uFoldB, vFoldUv).xyz, vFoldMix) * 2.0 - 1.0;
    normal = normalize(mix(normal, normalize(vFoldTurn * fold) * faceDirection, near));
  }
  vec2 o = texture2D(uFoldOpen, vFoldUv).rg;
  clothOpen = mix(o.x, o.y, vFoldMix);
  if (vCut.w < 0.02) clothOpen = max(clothOpen, 0.6); // (the coat's shade on the pants is no dirt on them where it blows aside)
}`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
reflectedLight.indirectDiffuse *= clothOpen;
reflectedLight.indirectSpecular *= clothOpen;
reflectedLight.directDiffuse *= 0.55 + 0.45 * clothOpen;`)
      .replace('#include <opaque_fragment>', `// Black dye takes little of the light's colour: a low sun must not turn the cloth brown. (Dyed in a colour it keeps it.)
outgoingLight = mix(outgoingLight, dot(outgoingLight, vec3(0.299, 0.587, 0.114)) * vec3(0.96, 0.98, 1.08), 0.7 * (1.0 - snowLies) * (1.0 - smoothstep(0.03, 0.12, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)))));
#if NUM_DIR_LIGHTS > 0
{
  // Smooth nylon against the light: the sun runs along the edge of the body and picks out the backs of the folds.
  vec3 eye = normalize(vViewPosition), sun = directionalLights[0].direction;
  float graze = 1.0 - min(1.0, abs(dot(normal, eye))), behind = 0.25 + 0.75 * smoothstep(-0.2, 0.8, -dot(eye, sun));
  outgoingLight += directionalLights[0].color * (pastRider() * clothOpen * behind * smoothstep(-0.15, 0.55, dot(normal, sun)) * 0.32 * graze * graze * graze) * (1.0 - snowLies)
    * mix(0.1, 1.0, smoothstep(0.8, 2.2, length(vViewPosition))); // (an edge seen from outside: looking down one's own chest, all of it would be one)
}
#endif
#include <opaque_fragment>`);
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => key() + '-folds';
}

/**
 * Skin a BodyShell material on the graphics card: rest vertices through the weighted bones, the
 * normal through the same matrices (as the CPU path does, then normalised). One program for all shells.
 */
function shellSkin<M extends THREE.Material>(mat: M, own: Record<string, THREE.IUniform>, normals = true): M {
  const before = mat.onBeforeCompile.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    before(sh, r);
    Object.assign(sh.uniforms, own);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + SKIN_GLSL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifndef SHELL_SKINNED\nmat3 shM; vec3 shT; shellSkin(shM, shT);\n#endif\ntransformed += mix(aFoldA, aFoldB, foldMix()) + loose(position);\ntransformed = shM * transformed + shT;');
    if (normals) { // (the depth pass has no normals: its <beginnormal_vertex> sits behind a define that is off)
      sh.vertexShader = '#define SHELL_SKINNED\n' + sh.vertexShader.replace('#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\nmat3 shM; vec3 shT; shellSkin(shM, shT);\nobjectNormal = shM * objectNormal;\nobjectNormal *= inversesqrt(max(dot(objectNormal, objectNormal), 1e-12));');
    }
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => key() + (normals ? '-shell-skin' : '-shell-skin-depth');
  return mat;
}

/**
 * The rider's own clothes in first person as one skinned mesh and one draw: a long shell jacket
 * whose shoulders slope down from the collar and run straight on into the sleeves, and baggy
 * pants whose legs grow out of the seat. No part is a separate piece set against another, so
 * there are no balls at the shoulders, elbows or knees. PovBody poses it through its joints
 * (see PovSkin there); the skin is moved on the graphics card, in the body's parent space.
 */
export class BodyShell {
  readonly mesh: THREE.Mesh;
  readonly geometry: THREE.BufferGeometry;
  /** The cloth is on: at once for a plain cut, once it is loaded for the folded one. */
  readonly ready: Promise<void> = Promise.resolve();
  private readonly like: BodyShell | null = null;
  private cut: Cut | null = null;
  /** The jacket's colours, once they are others than OUTFIT's (dye). */
  private dyed: Jacket | null = null;
  /** Metres the jacket runs on below its hem point (see the constructor). */
  readonly skirt: number;
  /** Bone matrices: 3x3 (row major) and translation, 12 numbers a bone. */
  readonly bone = new Float32Array(BONES * 12);
  private readonly boneUniform = { value: this.bone };
  /** How far from the riding folds (0) to the deep ones (1) the cloth at each bone is. */
  get foldsAt(): Float32Array { return this.foldOf.value; }
  /** On foot: both hip joints, and how far each thigh swings ahead and out from the seat (rest build's +z leg first, radians). */
  private afoot = false;
  private readonly hipAt = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly swung = [0, 0];
  private readonly parted = [0, 0];
  private readonly foldOf = { value: new Float32Array(BONES) };
  private readonly folded = { value: 0 };
  private readonly bend = new Float32Array(6);
  /** The loose ends (ClothSwing), turned into the cut's own pose. */
  private readonly hem = { value: new THREE.Vector3() };
  private readonly hood = { value: new THREE.Vector3() };
  private readonly gust = { value: new THREE.Vector2() };
  /**
   * Pose the vertex arrays here on the CPU as well (the crew bake reads the posed shape back). Drawn
   * meshes leave this off: the graphics card poses them, and nothing is sent but 24 bones a frame.
   */
  cpu = false;
  private readonly qt = new THREE.Quaternion();
  private readonly qp = new THREE.Quaternion();
  private readonly qa = new THREE.Quaternion();
  private readonly qb = new THREE.Quaternion();
  private readonly qc = new THREE.Quaternion();
  private readonly m = new THREE.Matrix4();
  private readonly x = new THREE.Vector3();
  private readonly y = new THREE.Vector3();
  private readonly z = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly u = new THREE.Vector3();
  private readonly r0 = new THREE.Vector3();
  private readonly r1 = new THREE.Vector3();
  private readonly p0 = new THREE.Vector3();
  private readonly p1 = new THREE.Vector3();
  private readonly p2 = new THREE.Vector3();
  private readonly neck = new THREE.Vector3();
  private scale = 1;
  /** +1 when the jacket's +z is the nose-side shoulder, -1 when it is the tail-side one. */
  private flip = 1;
  private legFlip = 1;

  /**
   * skirt: metres the jacket runs on below the hips (third person's long cut); 0 = the short first-person
   * jacket. pantsColour: their colour. like: a shell of the same cut whose cloth this one wears too
   * (only the bones are its own), instead of being meshed again. Not for shells posed on the CPU.
   */
  constructor(skirt = 0, pantsColour = PANTS, like?: BodyShell) {
    this.skirt = like ? like.skirt : skirt;
    if (like) {
      this.geometry = like.geometry; this.like = like; this.ready = like.ready;
      this.mesh = this.wear();
      return;
    }
    this.geometry = new THREE.BufferGeometry();
    // (empty until it is dressed, but there: warmed without them the cloth would get shaders of its own, made for nothing)
    for (const name of ['position', 'normal']) this.geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(0), 3));
    const cut = skirt > 0 ? foldedCut() : null;
    // (until the folded cut is here the shell has bones, but nothing to draw)
    if (cut) this.ready = cut.catch((e) => { console.warn('Folded clothes not loaded, wearing the plain cut:', e); return sew(skirt); }).then((c) => this.dress(c, pantsColour));
    else this.dress(sew(skirt), pantsColour);
    this.mesh = this.wear();
  }

  /** The first this-many indices are the jacket with its sleeves; the pants follow, then the chest flap. */
  get jacketIndices(): number { return this.worn!.jacket; }
  get pantsIndices(): number { return this.worn!.pants; }
  /** The cut this shell wears; null until it is loaded. */
  get worn(): Cut | null { return this.like ? this.like.worn : this.cut; }

  /** Point v of the cloth before any bone has moved it, in the folds of the ride (`p`) and in deep ones (`deep`), and the bones it hangs from (for the crew's friends on foot). */
  unposed(v: number, p: THREE.Vector3, deep: THREE.Vector3, n: THREE.Vector3, bone: number[], weight: number[]): void {
    const c = this.worn!;
    p.fromArray(c.position, v * 3); n.fromArray(c.normal, v * 3);
    deep.copy(p);
    if (c.folds) { p.add(this.u.fromArray(c.folds.a, v * 3)); deep.add(this.u.fromArray(c.folds.b, v * 3)); }
    for (let k = 0; k < 4; k++) { bone[k] = c.bone[v * 4 + k]!; weight[k] = c.weight[v * 4 + k]!; }
  }

  /** Another jacket in the same cut (Ladder's looks). Also for a cloth that is not loaded yet. */
  dye(jacket: Jacket): void {
    if (this.like) { this.like.dye(jacket); return; }
    this.dyed = jacket;
    const colour = this.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!this.cut || !colour) return;
    this.paint(this.cut, colour.array as Float32Array);
    colour.needsUpdate = true;
  }

  /** Colour of every point: the jacket with its trim, the storm flap, and (only where given) the pants. */
  private paint(cut: Cut, colour: Float32Array, pantsColour?: number): void {
    const own = this.dyed ?? { main: RED, trim: RED_DARK, flap: FLAP }, c = new THREE.Color(), end = cut.jacket + cut.pants;
    const paint = (from: number, to: number, hex: number, other = hex): void => {
      const a = new THREE.Color(hex), b = new THREE.Color(other);
      for (let i = from; i < to; i++) { const v = cut.index[i]!; c.copy(a).lerp(b, cut.tint[v]!).toArray(colour, v * 3); }
    };
    paint(0, cut.jacket, own.main, own.trim);
    if (pantsColour !== undefined) paint(cut.jacket, end, pantsColour, 0x050506);
    paint(end, cut.index.length, own.flap);
  }

  private dress(worn: Cut, pantsColour: number): void {
    const cut = this.skirt > 0 ? fitted(worn) : worn;
    const g = this.geometry, set = (name: string, a: Float32Array, wide: number): void => { g.setAttribute(name, new THREE.BufferAttribute(a, wide)); };
    this.cut = cut;
    const colour = new Float32Array(cut.position.length);
    this.paint(cut, colour, pantsColour);
    // The rest shape, posed on the graphics card from the bone matrices (shellSkin below). (Copies: a shell posed on the CPU writes into them.)
    set('position', cut.position.slice(), 3); set('normal', cut.normal.slice(), 3); set('color', colour, 3);
    g.setAttribute('aBone', boneNumbers(cut.bone)); set('aWeight', cut.weight, 4);
    if (cut.folds) { set('aFoldA', cut.folds.a, 3); set('aFoldB', cut.folds.b, 3); set('uv', cut.folds.uv, 2); }
    g.setIndex(new THREE.BufferAttribute(cut.index, 1));
  }

  /** The mesh that is drawn: the cloth's geometry, moved by this shell's own bones. */
  private wear(): THREE.Mesh {
    // Smooth shell cloth with a soft sheen. No snow specks: on a surface this close to the eyes
    // they read as facets, and the point of the one skin is that it has none.
    const mat = fabric({ color: 0xffffff, vertexColors: true, roughness: 0.66, sheen: 0.22, sheenColor: OUTFIT.sheen, snow: 0, bounce: 3, flow: true, side: THREE.DoubleSide });
    mat.emissive.set(0x171615); // snow bounce: seen against the low sun, the body must not go to silhouette
    mat.normalMap = null; // (it needs texture coordinates; the folds do not)
    folds(mat, this.folded);
    const own = { uBone: this.boneUniform, uFold: this.foldOf, uHem: this.hem, uHood: this.hood, uGust: this.gust };
    shellSkin(mat, own);
    shadeByRider(mat);
    const mesh = new THREE.Mesh(this.geometry, mat);
    mesh.frustumCulled = false; // posed every frame right at the camera
    mesh.receiveShadow = true;
    // Its sun shadow is posed the same way (the depth pass would otherwise draw the rest shape).
    mesh.customDepthMaterial = shellSkin(new THREE.MeshDepthMaterial(), own, false);
    // (jacket and pants are modelled each in a frame of its own: a point's strongest bone tells them apart)
    castSimply(mesh, 0.05, undefined, () => {
      const { bone: B, weight: W } = this.worn!, bone = new Uint8Array(B.length / 4);
      for (let v = 0; v < bone.length; v++) for (let k = 0, most = 0; k < 4; k++) if (W[v * 4 + k]! > most) { most = W[v * 4 + k]!; bone[v] = B[v * 4 + k]!; }
      return bone;
    });
    mesh.userData.bodyShell = this;
    return mesh;
  }

  /** Bone b: turn q, girth g across and stretch s along the rest direction d, taking rest point r to posed point p. */
  private set(b: number, q: THREE.Quaternion, g: number, s: number, d: THREE.Vector3, r: THREE.Vector3, p: THREE.Vector3): void {
    const B = this.bone, o = b * 12, e = this.m.makeRotationFromQuaternion(q).elements;
    const u = this.u.copy(d).applyQuaternion(q);
    for (let i = 0; i < 3; i++) {
      const ri = i === 0 ? u.x : i === 1 ? u.y : u.z, k = (s - g) * ri;
      B[o + i * 3] = g * e[i]! + k * d.x;
      B[o + i * 3 + 1] = g * e[4 + i]! + k * d.y;
      B[o + i * 3 + 2] = g * e[8 + i]! + k * d.z;
      B[o + 9 + i] = p.getComponent(i) - (B[o + i * 3]! * r.x + B[o + i * 3 + 1]! * r.y + B[o + i * 3 + 2]! * r.z);
    }
  }

  /** A frame turned so +y runs along `spine` and +x points as near `front` as that allows. Returns whether +z then runs with `side`. */
  private frame(q: THREE.Quaternion, spine: THREE.Vector3, front: THREE.Vector3, side: THREE.Vector3): number {
    this.x.copy(front).addScaledVector(spine, -front.dot(spine));
    if (this.x.lengthSq() < 1e-6) this.x.set(spine.y, -spine.x, 0);
    this.x.normalize();
    this.z.crossVectors(this.x, spine);
    q.setFromRotationMatrix(this.m.makeBasis(this.x, spine, this.z));
    return this.z.dot(side) >= 0 ? 1 : -1;
  }

  /**
   * Place the jacket body and the seat: hem and base of the neck, the shoulder line (toward the
   * nose-side shoulder), where the chest faces, the body's scale, the middle of the hips and the
   * two feet or hip joints (nose side first); hipUp: the hips' own upright, where it is not the spine's.
   */
  torso(hem: THREE.Vector3, neck: THREE.Vector3, axis: THREE.Vector3, chest: THREE.Vector3, scale: number, hip: THREE.Vector3, footA: THREE.Vector3, footB: THREE.Vector3, hipFront?: THREE.Vector3, hipUp?: THREE.Vector3): void {
    const k = this.scale = scale;
    this.y.subVectors(neck, hem);
    const len = this.y.length() || 1e-3;
    this.y.multiplyScalar(1 / len);
    this.d.copy(this.y); // frame() uses x and z
    this.flip = this.frame(this.qt, this.d, chest, axis);
    this.u.set(0, 1, 0);
    const up = this.p2.copy(this.u);
    this.set(0, this.qt, k, len / L0, up, this.r0.set(0, 0, 0), hem);
    this.set(1, this.qt, k, k, up, this.r0.set(0, L0, 0), neck);
    this.neck.copy(neck);
    this.afoot = !!hipUp;
    // The hips stand with the board, the chest opens toward the line of travel.
    this.r1.subVectors(footA, footB);
    this.legFlip = this.frame(this.qp, hipUp ?? this.d, hipFront ?? chest, this.r1);
    this.set(PELVIS, this.qp, k, k, up, this.r0.set(0, 0, 0), hip);
    // The long coat turns with the chest above and the seat below: its waist lies half way between them.
    if (this.skirt > 0) this.set(0, this.qa.slerpQuaternions(this.qt, this.qp, 0.5), k, len / L0, up, this.r0.set(0, 0, 0), hem);
  }

  /** Where a shoulder joint is once the jacket is placed. side: +1 nose-side shoulder, -1 tail-side. */
  shoulder(side: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(0, -DROP, side * this.flip * SH).multiplyScalar(this.scale).applyQuaternion(this.qt).add(this.neck);
  }

  /**
   * A two-bone limb from its placed root through `mid` to `end`: bones first..first+3 (joint,
   * upper, middle joint, lower), hanging from the frame q. zs: which side of the rest build.
   */
  private limb(first: number, q: THREE.Quaternion, dir: readonly [number, number, number], zs: number, rootRest: THREE.Vector3, upper: number, lower: number,
    root: THREE.Vector3, mid: THREE.Vector3, end: THREE.Vector3, girth: number): void {
    const d = this.d.set(dir[0], dir[1], dir[2] * zs);
    // Upper bone: the rest direction swung onto root -> mid, without any twist.
    this.y.subVectors(mid, root);
    const lu = this.y.length() || 1e-3;
    this.y.multiplyScalar(1 / lu).applyQuaternion(this.qc.copy(q).invert());
    this.qa.setFromUnitVectors(d, this.y);
    this.qb.identity().slerp(this.qa, 0.5).premultiply(q);
    const gj = (this.scale + girth) / 2;
    this.set(first, this.qb, gj, gj, d, rootRest, root);
    this.qa.premultiply(q);
    const su = lu / upper;
    this.set(first + 1, this.qa, girth, su, d, rootRest, root);
    // Lower bone: swung on from the upper one.
    this.z.subVectors(end, mid);
    const ll = this.z.length() || 1e-3;
    this.z.multiplyScalar(1 / ll).applyQuaternion(this.qc.copy(this.qa).invert());
    this.qb.setFromUnitVectors(d, this.z);
    this.qc.identity().slerp(this.qb, 0.5).premultiply(this.qa);
    this.r1.copy(rootRest).addScaledVector(d, upper);
    const sl = ll / lower;
    this.set(first + 2, this.qc, girth, (su + sl) / 2, d, this.r1, mid);
    this.qb.premultiply(this.qa);
    this.set(first + 3, this.qb, girth, sl, d, this.r1, mid);
  }

  /**
   * A sleeve from its shoulder through the elbow to its end inside the glove cuff. Without an
   * elbow (the hand is not tracked) the sleeve hangs at the rider's side.
   */
  arm(side: number, elbow: THREE.Vector3 | null, end: THREE.Vector3 | null, girth: number): void {
    const zs = side * this.flip, k = this.scale;
    this.shoulder(side, this.p0);
    if (!elbow || !end) {
      this.p1.set(0.02, -0.97, 0.24 * zs).normalize().multiplyScalar(UPPER * k).applyQuaternion(this.qt).add(this.p0);
      this.p2.set(0.3, -0.94, 0.16 * zs).normalize().multiplyScalar(FORE * k).applyQuaternion(this.qt).add(this.p1);
      elbow = this.p1; end = this.p2; girth = k;
    }
    this.limb(zs > 0 ? 2 : 6, this.qt, ARM, zs, this.r0.set(0, L0 - DROP, zs * SH), UPPER, FORE, this.p0, elbow, end, girth);
  }

  /** A pant leg from its hip joint through the knee to the ankle. i: 0 = the nose-side leg. */
  leg(i: number, hip: THREE.Vector3, knee: THREE.Vector3, ankle: THREE.Vector3, girth: number): void {
    const zs = (i === 0 ? 1 : -1) * this.legFlip;
    this.limb(PELVIS + (zs > 0 ? 1 : 5), this.qp, LEG, zs, this.r0.set(0, 0, zs * HIP), THIGH, SHIN, hip, knee, ankle, girth);
    if (!this.afoot) return;
    const k = zs > 0 ? 0 : 1, t = this.y.subVectors(knee, hip).applyQuaternion(this.qc.copy(this.qp).invert());
    this.hipAt[k]!.copy(hip);
    this.swung[k] = Math.atan2(t.x, Math.max(-t.y, 0.02));
    this.parted[k] = Math.atan2(t.z * zs, Math.hypot(t.x, t.y));
  }

  /** On foot the skirt hangs: down from the seat, pushed ahead by the thighs in front and out behind by them at the back. */
  private hangSkirt(): void {
    const down = this.y.set(0, -1, 0).applyQuaternion(this.qc.copy(this.qp).invert()), hang = Math.max(-0.4, Math.min(0.4, Math.atan2(down.x, Math.max(-down.y, 0.02))));
    for (let k = 0; k < 2; k++) {
      const zs = k === 0 ? 1 : -1, out = softMax(this.parted[k]! - 0.1, 0.03), mirrored = this.flip * this.legFlip < 0;
      for (const face of FACES) {
        const f = face > 0 ? 0 : 1, free = Math.max(-0.05, face * hang), own = softMax((face * this.swung[k]! - SLACK[f]) * DRIVE[f], free), beside = softMax((face * this.swung[1 - k]! - SLACK[f]) * DRIVE[f], free);
        const q = this.qa.setFromAxisAngle(ACROSS, face * softMax(own, beside * PULL)).multiply(this.qb.setFromAxisAngle(AHEAD, -zs * out)).premultiply(this.qp);
        this.set(SKP + (mirrored ? 2 - k : 1 + k) + (face > 0 ? 0 : 2), q, this.scale, this.scale, this.d.set(0, 1, 0), this.r0.set(0, 0, zs * HIP), this.hipAt[k]!);
      }
    }
  }

  /** Which folds the cloth has now, and where its loose ends are. */
  private hang(): void {
    const folds = this.worn?.folds, f = this.foldOf.value, B = this.bone;
    this.folded.value = folds ? 1 : 0;
    if (folds) {
      const x = bendsOf(B, this.bend), [ride, deep] = folds.bends;
      for (let i = 0; i < 6; i++) x[i] = Math.max(0, Math.min(1, (x[i]! - ride[i]!) / (deep[i]! - ride[i]! || 1)));
      const body = (x[4]! + x[5]!) / 2;
      f.fill(body);
      for (let i = 0; i < 2; i++) {
        f.fill(x[i]!, 2 + i * 4, 6 + i * 4);
        const leg = PELVIS + 1 + i * 4;
        f[leg] = x[4 + i]!; f[leg + 1] = (x[4 + i]! + x[2 + i]!) / 2; f[leg + 2] = f[leg + 3] = x[2 + i]!;
      }
    }
    this.turn(swing.hem, this.hem.value, PELVIS);
    this.turn(swing.hood, this.hood.value, 1);
    this.gust.value.set(swing.gust, swing.phase);
  }

  /** A direction in the world, seen from the cut's own pose at bone b. */
  private turn(from: THREE.Vector3, to: THREE.Vector3, b: number): void {
    const e = this.mesh.matrixWorld.elements, B = this.bone, o = b * 12;
    const x = e[0]! * from.x + e[1]! * from.y + e[2]! * from.z, y = e[4]! * from.x + e[5]! * from.y + e[6]! * from.z, z = e[8]! * from.x + e[9]! * from.y + e[10]! * from.z;
    to.set(B[o]! * x + B[o + 3]! * y + B[o + 6]! * z, B[o + 1]! * x + B[o + 4]! * y + B[o + 7]! * z, B[o + 2]! * x + B[o + 5]! * y + B[o + 8]! * z);
  }

  /** Move the skin to the bones set since the last call. */
  commit(visible = true): void {
    this.mesh.visible = visible;
    if (!visible) return;
    // Skirt bones: the seat and each thigh, mirrored when the jacket's +z and the pants' +z lie on
    // opposite sides (the rest builds share their origin and up axis: hem placed at the hips).
    const s = this.flip * this.legFlip, B0 = this.bone;
    if (this.afoot) this.hangSkirt();
    for (let k = 0; k < 5; k++) {
      const src = k === 0 ? PELVIS : PELVIS + ((k % 2 === 1) === (s > 0) ? 2 : 6), o = src * 12, d = (SKP + k) * 12;
      if (k === 0 || !this.afoot) for (let i = 0; i < 12; i++) B0[d + i] = B0[o + i]!;
      for (let i = 0; i < 3; i++) B0[d + i * 3 + 2] = B0[d + i * 3 + 2]! * s;
    }
    this.hang();
    if (!this.cpu) return;
    const pos = this.geometry.getAttribute('position') as THREE.BufferAttribute, nrm = this.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const P = pos.array as Float32Array, N = nrm.array as Float32Array, { position: P0, normal: N0, bone: I, weight: W, folds } = this.worn!, B = this.bone, F = this.foldOf.value;
    for (let i = 0, n = P0.length / 3; i < n; i++) {
      const i3 = i * 3, i4 = i * 4;
      let x = P0[i3]!, y = P0[i3 + 1]!, z = P0[i3 + 2]!;
      if (folds) {
        let f = 0;
        for (let k = 0; k < 4; k++) f += W[i4 + k]! * F[I[i4 + k]!]!;
        x += folds.a[i3]! * (1 - f) + folds.b[i3]! * f; y += folds.a[i3 + 1]! * (1 - f) + folds.b[i3 + 1]! * f; z += folds.a[i3 + 2]! * (1 - f) + folds.b[i3 + 2]! * f;
      }
      const nx = N0[i3]!, ny = N0[i3 + 1]!, nz = N0[i3 + 2]!;
      let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0;
      if (W[i4]! === 1) {
        // Most of the skin hangs from one bone.
        const o = I[i4]! * 12;
        px = B[o]! * x + B[o + 1]! * y + B[o + 2]! * z + B[o + 9]!;
        py = B[o + 3]! * x + B[o + 4]! * y + B[o + 5]! * z + B[o + 10]!;
        pz = B[o + 6]! * x + B[o + 7]! * y + B[o + 8]! * z + B[o + 11]!;
        qx = B[o]! * nx + B[o + 1]! * ny + B[o + 2]! * nz;
        qy = B[o + 3]! * nx + B[o + 4]! * ny + B[o + 5]! * nz;
        qz = B[o + 6]! * nx + B[o + 7]! * ny + B[o + 8]! * nz;
      } else {
        for (let k = 0; k < 4; k++) {
          const w = W[i4 + k]!;
          if (w === 0) break;
          const o = I[i4 + k]! * 12;
          px += w * (B[o]! * x + B[o + 1]! * y + B[o + 2]! * z + B[o + 9]!);
          py += w * (B[o + 3]! * x + B[o + 4]! * y + B[o + 5]! * z + B[o + 10]!);
          pz += w * (B[o + 6]! * x + B[o + 7]! * y + B[o + 8]! * z + B[o + 11]!);
          qx += w * (B[o]! * nx + B[o + 1]! * ny + B[o + 2]! * nz);
          qy += w * (B[o + 3]! * nx + B[o + 4]! * ny + B[o + 5]! * nz);
          qz += w * (B[o + 6]! * nx + B[o + 7]! * ny + B[o + 8]! * nz);
        }
      }
      const l = 1 / (Math.sqrt(qx * qx + qy * qy + qz * qz) || 1);
      P[i3] = px; P[i3 + 1] = py; P[i3 + 2] = pz;
      N[i3] = qx * l; N[i3 + 1] = qy * l; N[i3 + 2] = qz * l;
    }
    pos.needsUpdate = true;
    nrm.needsUpdate = true;
  }
}
