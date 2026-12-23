import { OUTFIT } from './OutfitColors';
import * as THREE from 'three';
import { fabric } from './Fabric';
import { SNOWED_GLSL, snowedUniforms } from './SnowedOn';
import { skinOf, smin } from './GloveFingers';
import { castSimply } from './ShadowShape';
import { shadeByRider } from './RiderShadow';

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
export const LONG_CUT = 0.1;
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
let STEP = 1;
export function tailorStep(step: number): void { STEP = step; }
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
const BONES = 22, PELVIS = 10;
/** The long jacket's skirt bones: the seat, then the thigh under the jacket's +z and -z side (set in commit()). */
const SKP = 19;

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

export interface Built { position: number[]; normal: number[]; index: number[]; color: number[]; bone: number[]; weight: number[] }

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
  weigh: (x: number, y: number, z: number, out: Float32Array) => void, colour: (x: number, y: number, z: number, out: THREE.Color) => void, open = false): void {
  const s = skinOf(solid, min, max, h, true);
  const base = b.position.length / 3, share = new Float32Array(BONES), c = new THREE.Color();
  for (let i = 0; i < s.position.length; i += 3) {
    const x = s.position[i]!, y = s.position[i + 1]!, z = s.position[i + 2]!;
    b.position.push(x, y, z);
    b.normal.push(s.normal[i]!, s.normal[i + 1]!, s.normal[i + 2]!);
    colour(x, y, z, c);
    b.color.push(c.r, c.g, c.b);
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
  const empty = (): Built => ({ position: [], normal: [], index: [], color: [], bone: [], weight: [] });
  const chest = empty(), legs = empty(), armEnd = UPPER + FORE + 0.1, legEnd = THIGH + SHIN + 0.15;
  const none = (): void => {};
  add(chest, (x, y, z) => smin(Math.max(torso(x, y, z) + 0.03, 0.03 - y), sleeve(x, y, Math.abs(z), 1) + 0.03, 0.05),
    [-0.2, -0.11, -(SH + ARM[2] * armEnd)], [Math.max(0.2, ARM[0] * armEnd), 0.78, SH + ARM[2] * armEnd], 0.016, weighJacket, none);
  add(legs, (x, y, z) => pantsSolid(x, y, z) + 0.042, [-0.17, LEG[1] * legEnd, -(HIP + LEG[2] * legEnd)], [LEG[0] * legEnd + 0.1, 0.15, HIP + LEG[2] * legEnd], 0.018, weighPants, none);
  SKIRT = 0; PROFILE = SHORT; BAGGY = 1; EASE = 1;
  return { chest, legs };
}

/** The storm flap down the chest: a dark band lying on the jacket's own surface, bound like the cloth under it. */
function flap(b: Built): void {
  const base = b.position.length / 3, share = new Float32Array(BONES), c = new THREE.Color(FLAP);
  const rows = 22, e = 0.002;
  for (let j = 0; j <= rows; j++) for (let i = 0; i < 2; i++) {
    const y = 0.04 - SKIRT + ((0.615 + SKIRT) * j) / rows, z = (i === 0 ? -1 : 1) * (0.016 - 0.004 * (j / rows));
    let lo = 0, hi = 0.4;
    for (let k = 0; k < 22; k++) { const m = (lo + hi) / 2; if (jacketSolid(m, y, z) < 0) lo = m; else hi = m; }
    const x = lo;
    const g = norm(jacketSolid(x + e, y, z) - jacketSolid(x - e, y, z), jacketSolid(x, y + e, z) - jacketSolid(x, y - e, z), jacketSolid(x, y, z + e) - jacketSolid(x, y, z - e));
    b.position.push(x + g[0] * 0.004, y + g[1] * 0.004, z + g[2] * 0.004);
    b.normal.push(g[0], g[1], g[2]);
    b.color.push(c.r, c.g, c.b);
    weighJacket(x, y, z, share);
    bind(share, b);
    if (j > 0 && i === 1) { const a = base + j * 2; b.index.push(a - 2, a - 1, a + 1, a - 2, a + 1, a); }
  }
}

/** Bone matrix b as 3 vec4: rows of the 3x3 (row major) then the translation (BodyShell.bone). */
const SKIN_GLSL = /* glsl */ `
uniform vec4 uBone[${BONES * 3}];
attribute vec4 aBone;
attribute vec4 aWeight;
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

/** How many times finer the folds are along a limb than round it, and round it (1/m). */
const FOLD_ALONG = 6.5, FOLD_ROUND = 1.9;
const vec = (d: readonly number[]): string => `vec3(${d.map((v) => v.toFixed(4)).join(', ')})`;

/**
 * Folds in the cloth: rings that run round the sleeves and pant legs, broken up as cloth breaks them,
 * deepest where a limb bends and where the pants stack up on the boots. They lie in the rest shape and
 * turn with the bones. Read from the block of noise the snow in the air is torn with (SnowAir): the
 * shell has no seams to hide and needs no texture coordinates.
 */
function folds(mat: THREE.MeshPhysicalMaterial): void {
  const before = mat.onBeforeCompile.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    before(sh, r);
    Object.assign(sh.uniforms, snowedUniforms());
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFold; varying mat3 vFoldTurn; varying float vCrease; varying vec4 vShin;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  bool pants = aBone.x >= ${PELVIS}.0 && aBone.x < ${SKP}.0;
  float side = position.z < 0.0 ? -1.0 : 1.0;
  vec3 dir = pants ? ${vec(LEG)} : ${vec(ARM)};
  vec3 p = vec3(position.xy, abs(position.z));
  // Rest place -> fold place: stretched along the limb. The same matrix, turned over, brings a slope back.
  mat3 F = mat3(${FOLD_ROUND.toFixed(2)}) + ${(FOLD_ALONG - FOLD_ROUND).toFixed(2)} * outerProduct(dir, dir);
  vFold = F * p + (pants ? 0.37 : 0.0) + 0.21 * side;
  vFoldTurn = normalMatrix * shM * mat3(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, side) * F;
  float bend = 0.0;
  for (int k = 0; k < 4; k++) {
    float b = aBone[k];
    if (b == 4.0 || b == 8.0 || b == ${PELVIS + 3}.0 || b == ${PELVIS + 7}.0) bend += aWeight[k];
    else if (b == 2.0 || b == 6.0 || b == ${PELVIS + 1}.0 || b == ${PELVIS + 5}.0) bend += 0.6 * aWeight[k];
  }
  float stack = pants ? smoothstep(0.62, 0.86, dot(p, dir)) : smoothstep(0.42, 0.5, dot(p - vec3(0.0, ${(L0 - DROP).toFixed(3)}, ${SH.toFixed(3)}), dir));
  vShin = vec4(p + side, pants ? smoothstep(0.55, 0.9, dot(p, dir)) : 0.0);
  vCrease = 0.4 + 0.6 * min(1.0, bend + stack);
}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform highp sampler3D uLumps;\nvarying vec3 vFold; varying mat3 vFoldTurn; varying float vCrease; varying vec4 vShin;\nfloat foldDeep = 0.0, snowLies = 0.0;' + SNOWED_GLSL)
      .replace('#include <color_fragment>', `#include <color_fragment>
// Thrown snow sticks to the shins, thickest over the boots.
if (vShin.w > 0.0) { snowLies = snowed(vShin.xyz, 0.85 * vShin.w); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.83, 0.88), 0.85 * snowLies); }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  // (far off a fold is finer than a pixel: smooth cloth)
  float near = 1.0 - smoothstep(0.03, 0.12, length(fwidth(vFold)));
  if (near > 0.0) {
    vec4 a = texture(uLumps, vFold) - 0.5, b = texture(uLumps, vFold.yzx * 2.3 + 0.4) - 0.5;
    // A fold is a rounded roll with a sharp valley beside it.
    float roll = a.w * 2.0 / sqrt(a.w * a.w * 4.0 + 0.012);
    vec3 slope = a.xyz * roll * 0.34 + b.zxy * 0.05;
    normal = normalize(normal + vFoldTurn * slope * vCrease * near * faceDirection);
    foldDeep = near * vCrease * (1.0 - smoothstep(0.0, 0.16, abs(a.w)));
  }
}`)
      .replace('#include <opaque_fragment>', `// Black dye takes little of the light's colour: a low sun must not turn the cloth brown. (Dyed in a colour it keeps it.)
outgoingLight = mix(outgoingLight, dot(outgoingLight, vec3(0.299, 0.587, 0.114)) * vec3(0.96, 0.98, 1.08), 0.7 * (1.0 - snowLies) * (1.0 - smoothstep(0.03, 0.12, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b))))) * (1.0 - 0.45 * foldDeep);
#include <opaque_fragment>`);
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => key() + '-folds';
}

/**
 * Skin a BodyShell material on the graphics card: rest vertices through the weighted bones, the
 * normal through the same matrices (as the CPU path does, then normalised). One program for all shells.
 */
function shellSkin<M extends THREE.Material>(mat: M, bones: { value: Float32Array }, normals = true): M {
  const before = mat.onBeforeCompile.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    before(sh, r);
    sh.uniforms.uBone = bones;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + SKIN_GLSL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifndef SHELL_SKINNED\nmat3 shM; vec3 shT; shellSkin(shM, shT);\n#endif\ntransformed = shM * transformed + shT;');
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
  /** The first this-many indices are the jacket with its sleeves; the pants follow, then the chest flap. */
  readonly jacketIndices: number;
  readonly pantsIndices: number;
  /** Metres the jacket runs on below its hem point (see the constructor). */
  readonly skirt: number;
  private readonly restPos: Float32Array;
  private readonly restNrm: Float32Array;
  private readonly boneOf: Uint8Array;
  private readonly weight: Float32Array;
  /** Bone matrices: 3x3 (row major) and translation, 12 numbers a bone. */
  readonly bone = new Float32Array(BONES * 12);
  private readonly boneUniform = { value: this.bone };
  /**
   * Pose the vertex arrays here on the CPU as well (the crew bake reads the posed shape back). Drawn
   * meshes leave this off: the graphics card poses them, and nothing is sent but 22 bones a frame.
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
      this.geometry = like.geometry; this.jacketIndices = like.jacketIndices; this.pantsIndices = like.pantsIndices;
      this.restPos = like.restPos; this.restNrm = like.restNrm; this.boneOf = like.boneOf; this.weight = like.weight;
      this.mesh = this.wear();
      return;
    }
    this.geometry = new THREE.BufferGeometry();
    SKIRT = skirt; PROFILE = profileFor(skirt); BAGGY = skirt > 0 ? 1.1 : 1; EASE = skirt > 0 ? 1.12 : 1;
    const b: Built = { position: [], normal: [], index: [], color: [], bone: [], weight: [] };
    const red = new THREE.Color(RED), dark = new THREE.Color(RED_DARK), pants = new THREE.Color(pantsColour);
    // Each box holds its limbs whole, rounded ends and all, or an end would be cut open.
    const armEnd = UPPER + FORE, pad = 0.05 + 0.045;
    add(b, jacketSolid, [-0.2 - (skirt > 0 ? 0.08 : 0), -0.11 - skirt, -(SH + ARM[2] * armEnd + pad)], [Math.max(0.2, ARM[0] * armEnd + pad), 0.78, SH + ARM[2] * armEnd + pad], 0.022 * STEP, weighJacket,
      (x, y, z, c) => {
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
          const rim = Math.abs(Math.hypot((x + 0.085) / 0.085, (y - (L0 - 0.02)) / 0.095, z / 0.125) - 1) < 0.08 && x < -0.05 ? 1 : 0;
          const yoke = x < -0.05 ? line(y - 0.5) : 0;
          seam = Math.min(1, 1.4 * Math.max(cuff, pocket, flap, rim * 0.8, yoke * 0.7));
        }
        c.copy(red).lerp(dark, Math.max(band, seam));
      }, true);
    this.jacketIndices = b.index.length;
    const jacketEnd = b.position.length / 3;
    const legEnd = THIGH + SHIN, cuff = 0.105 + 0.04;
    add(b, pantsSolid, [-0.17, LEG[1] * legEnd - cuff, -(HIP + LEG[2] * legEnd + cuff)], [LEG[0] * legEnd + cuff, 0.15, HIP + LEG[2] * legEnd + cuff], 0.03 * STEP, weighPants, (_x, _y, _z, c) => { c.copy(pants); });
    this.pantsIndices = b.index.length - this.jacketIndices;
    // Under the long jacket the pants are cut slim: a thigh driven up in a crouch must not come through it.
    for (let i = jacketEnd * 3; skirt > 0 && i < b.position.length; i += 3) {
      const slim = 0.035 * (1 - smooth((b.position[i]! * LEG[0] + b.position[i + 1]! * LEG[1] + Math.abs(b.position[i + 2]!) * LEG[2] - 0.14) / 0.16));
      for (let a = 0; a < 3; a++) b.position[i + a] = b.position[i + a]! - slim * b.normal[i + a]!;
    }
    flap(b);
    SKIRT = 0; PROFILE = SHORT; BAGGY = 1; EASE = 1;
    this.restPos = Float32Array.from(b.position);
    this.restNrm = Float32Array.from(b.normal);
    this.boneOf = Uint8Array.from(b.bone);
    this.weight = Float32Array.from(b.weight);
    // The rest shape, posed on the graphics card from the bone matrices (shellSkin below).
    this.geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(b.position), 3));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(b.normal), 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(Float32Array.from(b.color), 3));
    this.geometry.setAttribute('aBone', new THREE.BufferAttribute(this.boneOf, 4));
    this.geometry.setAttribute('aWeight', new THREE.BufferAttribute(this.weight, 4));
    this.geometry.setIndex(b.index);
    this.mesh = this.wear();
  }

  /** The mesh that is drawn: the cloth's geometry, moved by this shell's own bones. */
  private wear(): THREE.Mesh {
    // Smooth shell cloth with a soft sheen. No snow specks: on a surface this close to the eyes
    // they read as facets, and the point of the one skin is that it has none.
    const mat = fabric({ color: 0xffffff, vertexColors: true, sheen: 0.22, sheenColor: OUTFIT.sheen, snow: 0, side: THREE.DoubleSide });
    mat.emissive.set(0x171615); // snow bounce: seen against the low sun, the body must not go to silhouette
    mat.normalMap = null; // (it needs texture coordinates; the folds do not)
    folds(mat);
    shellSkin(mat, this.boneUniform);
    shadeByRider(mat);
    const mesh = new THREE.Mesh(this.geometry, mat);
    mesh.frustumCulled = false; // posed every frame right at the camera
    mesh.receiveShadow = true;
    // Its sun shadow is posed the same way (the depth pass would otherwise draw the rest shape).
    mesh.customDepthMaterial = shellSkin(new THREE.MeshDepthMaterial(), this.boneUniform, false);
    // (jacket and pants are modelled each in a frame of its own: a point's strongest bone tells them apart)
    const bone = new Uint8Array(this.boneOf.length / 4);
    for (let v = 0; v < bone.length; v++) for (let k = 0, most = 0; k < 4; k++) if (this.weight[v * 4 + k]! > most) { most = this.weight[v * 4 + k]!; bone[v] = this.boneOf[v * 4 + k]!; }
    castSimply(mesh, 0.05, undefined, bone);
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
   * two feet (nose side first).
   */
  torso(hem: THREE.Vector3, neck: THREE.Vector3, axis: THREE.Vector3, chest: THREE.Vector3, scale: number, hip: THREE.Vector3, footA: THREE.Vector3, footB: THREE.Vector3, hipFront?: THREE.Vector3): void {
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
    // The hips stand with the board, the chest opens toward the line of travel.
    this.r1.subVectors(footA, footB);
    this.legFlip = this.frame(this.qp, this.d, hipFront ?? chest, this.r1);
    this.set(PELVIS, this.qp, k, k, up, this.r0.set(0, 0, 0), hip);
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
  }

  /** Move the skin to the bones set since the last call. */
  commit(visible = true): void {
    this.mesh.visible = visible;
    if (!visible) return;
    // Skirt bones: the seat and each thigh, mirrored when the jacket's +z and the pants' +z lie on
    // opposite sides (the rest builds share their origin and up axis: hem placed at the hips).
    const s = this.flip * this.legFlip, B0 = this.bone;
    for (let k = 0; k < 3; k++) {
      const src = k === 0 ? PELVIS : PELVIS + ((k === 1) === (s > 0) ? 2 : 6), o = src * 12, d = (SKP + k) * 12;
      for (let i = 0; i < 12; i++) B0[d + i] = B0[o + i]!;
      for (let i = 0; i < 3; i++) B0[d + i * 3 + 2] = B0[d + i * 3 + 2]! * s;
    }
    if (!this.cpu) return;
    const pos = this.geometry.getAttribute('position') as THREE.BufferAttribute, nrm = this.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const P = pos.array as Float32Array, N = nrm.array as Float32Array, P0 = this.restPos, N0 = this.restNrm, I = this.boneOf, W = this.weight, B = this.bone;
    for (let i = 0, n = P0.length / 3; i < n; i++) {
      const i3 = i * 3, i4 = i * 4;
      const x = P0[i3]!, y = P0[i3 + 1]!, z = P0[i3 + 2]!, nx = N0[i3]!, ny = N0[i3 + 1]!, nz = N0[i3 + 2]!;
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
