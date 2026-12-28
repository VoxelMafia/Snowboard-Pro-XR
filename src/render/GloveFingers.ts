import { isModelDetail } from './Models';
import { OUTFIT } from './OutfitColors';
import type { Jacket } from '../progress/Ladder';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Soft-shell back, leather palm, a bone-coloured knuckle stripe, a red pull tab and the jacket's own red cuff. */
const SHELL = 0x23262c, SHELL_HI = 0x2f333b, LEATHER = 0x8f7354, LEATHER_DARK = 0x5f4a34, BONE = 0xd8d2c4, SLEEVE_IN = 0x2a0a08;
const STITCH = 0x8f949c, STRAP = 0x14161a, BUCKLE = 0x9aa0a8, RED = OUTFIT.jacket, RED_DARK = OUTFIT.jacketDark; // sleeve end and cuff tab

function paint(g: THREE.BufferGeometry, color: (x: number, y: number, z: number) => number, m?: THREE.Matrix4): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const a = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    c.set(color(pos.getX(i), pos.getY(i), pos.getZ(i)));
    a.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (m) g.applyMatrix4(m);
  return g;
}

function tint(g: THREE.BufferGeometry, color: number, m?: THREE.Matrix4): THREE.BufferGeometry {
  return paint(g, () => color, m);
}

function trs(px: number, py: number, pz: number, rx: number, ry: number, rz: number, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}

/** A smooth padded shape: a sphere pulled toward a box (e = 1 is an ellipsoid, smaller is squarer). */
function pad(rx: number, ry: number, rz: number, e: number, color: number): THREE.BufferGeometry {
  const g = isModelDetail() ? new THREE.SphereGeometry(1, 20, 12) : new THREE.SphereGeometry(1, 14, 8);
  const pos = g.getAttribute('position');
  const v = new THREE.Vector3();
  const f = (a: number) => Math.sign(a) * Math.pow(Math.abs(a), e);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    pos.setXYZ(i, f(v.x) * rx, f(v.y) * ry, f(v.z) * rz);
  }
  g.computeVertexNormals();
  return tint(g, color);
}

/**
 * The hand frame every glove here is built in (the same as the WebXR hand joints use): origin at
 * the middle of the palm, fingers along -z, palm facing -y, back of the hand +y, wrist at +z. The
 * thumb is on +x for a left hand (side -1) and on -x for a right hand (side +1).
 */

/** Half-sizes of the palm, metres. */
const PW = 0.044, PT = 0.0195, PL = 0.058;
/** Joints per hand in WebXR order: wrist, then thumb (4), index, middle, ring, little finger (5 each). */
export const HAND_JOINTS = 25;
/** First joint of each drawn chain (three bones each): thumb metacarpal, then the four knuckles. */
const CHAIN = [1, 6, 11, 16, 21] as const;
/** Padded finger radius, metres: thumb, index, middle, ring, little finger. */
const RADIUS = [0.0135, 0.0118, 0.0118, 0.0113, 0.0103] as const;
/** Each bone is a little slimmer than the one before, the way a glove's fingers taper. */
const TAPER = 0.07;
/**
 * Knuckle position across the palm (toward the thumb = +) and along it, the three bone lengths,
 * metres, and how far the finger fans out from straight ahead in the open hand the glove is
 * modelled in, rad (so the fingers are separate there, joined only by the web at their roots).
 */
const FINGER = [
  { across: 0.033, fwd: -0.046, fan: 0.24, len: [0.042, 0.025, 0.022] },
  { across: 0.011, fwd: -0.05, fan: 0.07, len: [0.046, 0.029, 0.023] },
  { across: -0.011, fwd: -0.047, fan: -0.1, len: [0.042, 0.027, 0.022] },
  { across: -0.032, fwd: -0.04, fan: -0.28, len: [0.033, 0.02, 0.02] },
] as const;
const THUMB = [0.036, 0.032, 0.027] as const;
/** Bones: the palm, then three for each of the five chains. */
const BONES = 16;

/**
 * The 20 chain points (5 chains x 4 points, xyz) of a hand in the glove's own frame. curl < 0 is
 * the open, fanned hand the glove is modelled in; 0 = flat with the fingers together, 1 = closed
 * round a grip. t: direction of the thumb across the palm (+1 left hand, -1 right hand).
 */
function chainPoints(t: number, curl: number, p: Float32Array): Float32Array {
  const open = curl < 0;
  const c = Math.max(0, Math.min(1, curl));
  // Thumb: from the heel of the hand out to the side and forward; closing, it folds in over the fingers.
  let x = t * 0.03, y = -0.012, z = 0.02;
  p[0] = x; p[1] = y; p[2] = z;
  for (let j = 0; j < 3; j++) {
    const w = open ? 0 : Math.min(1, c * (0.45 + 0.3 * j) + 0.12 * j);
    const dx = t * (open ? 0.86 : 0.78 - 0.98 * w), dy = open ? -0.1 : -0.12 - 0.42 * w, dz = open ? -0.5 : -0.6 - 0.2 * w;
    const n = THUMB[j]! / Math.hypot(dx, dy, dz);
    x += dx * n; y += dy * n; z += dz * n;
    const o = (j + 1) * 3;
    p[o] = x; p[o + 1] = y; p[o + 2] = z;
  }
  // Fingers: each joint bends toward the palm; the little finger curls a little more.
  for (let f = 0; f < 4; f++) {
    const def = FINGER[f]!;
    x = t * def.across; y = -0.002; z = def.fwd;
    let o = (f + 1) * 4 * 3;
    p[o] = x; p[o + 1] = y; p[o + 2] = z;
    let ang = 0;
    const bend = open ? 0 : (0.12 + 1.35 * c) * (1 + f * 0.05);
    const fan = open ? t * def.fan : 0, sf = Math.sin(fan), cf = Math.cos(fan);
    for (let j = 0; j < 3; j++) {
      ang += bend * (j === 0 ? 0.9 : j === 1 ? 1.05 : 0.7);
      const l = def.len[j]!, along = Math.cos(ang) * l;
      x += sf * along; y -= Math.sin(ang) * l; z -= cf * along;
      o += 3;
      p[o] = x; p[o + 1] = y; p[o + 2] = z;
    }
  }
  return p;
}

function capsule(px: number, py: number, pz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): number {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const h = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / (dx * dx + dy * dy + dz * dz)));
  const x = px - ax - dx * h, y = py - ay - dy * h, z = pz - az - dz * h;
  return Math.sqrt(x * x + y * y + z * z) - r; // (asked half a million times as the game starts: Math.hypot takes several times as long)
}

/** Smooth union: the two shapes run into each other over about k metres instead of meeting in a crease. */
export function smin(a: number, b: number, k: number): number {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/**
 * The glove as one solid, in the open hand: distance from a point to its surface, metres (inside
 * is negative). Palm, ball of the thumb, thumb and four fingers flow into each other; nothing is
 * a separate piece. rest: the chain points of that open hand.
 */
function gloveSolid(px: number, py: number, pz: number, t: number, rest: Float32Array): number {
  // Palm: a rounded slab, narrower toward the wrist and thinner toward the knuckles.
  const zc = pz - 0.004;
  const wx = px / (1 - 0.16 * Math.max(0, pz / PL));
  const wy = py / (1 - 0.34 * Math.max(0, Math.min(1, -pz / PL)));
  const rr = 0.0185;
  const qx = Math.abs(wx) - (PW - rr), qy = Math.abs(wy) - (PT - rr), qz = Math.abs(zc) - (0.054 - rr);
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
  let palm = Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - rr;
  // Ball of the thumb.
  palm = smin(palm, capsule(px, py, pz, t * 0.021, -0.005, 0.034, t * 0.03, -0.009, 0.006, 0.0165), 0.012);
  let d = palm;
  for (let c = 0; c < 5; c++) {
    let f = Infinity;
    for (let j = 0; j < 3; j++) {
      const o = (c * 4 + j) * 3;
      const s = capsule(px, py, pz, rest[o]!, rest[o + 1]!, rest[o + 2]!, rest[o + 3]!, rest[o + 4]!, rest[o + 5]!, RADIUS[c]! * (1 - TAPER * j));
      f = j === 0 ? s : smin(f, s, 0.003);
    }
    // Each finger grows out of the palm through a web; fingers only ever touch, they do not merge.
    d = Math.min(d, smin(palm, f, c === 0 ? 0.012 : 0.01));
  }
  return d;
}

/** Up to four bones move each vertex of the glove. */
interface Skin { index: Uint8Array; weight: Float32Array }

/**
 * Which bones a point of the open-hand glove belongs to, and how much: the palm (bone 0) behind
 * the knuckles, a finger's three bones along it, and a soft hand-over wherever two meet, so that
 * a bent finger pulls the glove round its joints and the web at its root follows without a seam.
 */
function weigh(px: number, py: number, pz: number, rest: Float32Array, out: number[]): void {
  for (let i = 0; i < BONES; i++) out[i] = 0;
  let claims = 0;
  for (let c = 0; c < 5; c++) {
    const R = RADIUS[c]!;
    // Nearest point on the chain, and how far along it that is (negative: behind the knuckle).
    let best = Infinity, sBest = 0, s0 = 0;
    for (let j = 0; j < 3; j++) {
      const o = (c * 4 + j) * 3;
      const ax = rest[o]!, ay = rest[o + 1]!, az = rest[o + 2]!;
      const dx = rest[o + 3]! - ax, dy = rest[o + 4]! - ay, dz = rest[o + 5]! - az;
      const len = Math.hypot(dx, dy, dz);
      let h = ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / (len * len);
      // Behind the knuckle the first bone's own line carries on, in front of the tip the last one's.
      h = Math.max(j === 0 ? -1.5 : 0, Math.min(j === 2 ? 1.5 : 1, h));
      const dist = Math.hypot(px - ax - dx * h, py - ay - dy * h, pz - az - dz * h);
      if (dist < best) { best = dist; sBest = s0 + h * len; }
      s0 += len;
    }
    // Close to this finger, and in front of its root.
    const near = 1 - smooth((best / R - 1.15) / 0.85);
    const root = c === 0 ? smooth((sBest + 0.9 * R) / (1.7 * R)) : smooth((sBest + 1.3 * R) / (1.9 * R));
    const share = near * root;
    if (share <= 1e-4) continue;
    // Where two fingers both reach (the web between them), the nearer one has the say.
    const claim = Math.exp(-Math.max(0, best - R) / 0.0015);
    claims += claim;
    // Along the finger: each joint hands over from one bone to the next across its own width.
    const o = c * 4 * 3;
    const l0 = Math.hypot(rest[o + 3]! - rest[o]!, rest[o + 4]! - rest[o + 1]!, rest[o + 5]! - rest[o + 2]!);
    const l1 = Math.hypot(rest[o + 6]! - rest[o + 3]!, rest[o + 7]! - rest[o + 4]!, rest[o + 8]! - rest[o + 5]!);
    const b = 0.75 * R;
    const t1 = smooth((sBest - l0 + b) / (2 * b)), t2 = smooth((sBest - l0 - l1 + b) / (2 * b));
    out[1 + c * 3] = share * claim * (1 - t1);
    out[2 + c * 3] = share * claim * t1 * (1 - t2);
    out[3 + c * 3] = share * claim * t1 * t2;
  }
  let total = 0;
  for (let i = 1; i < BONES; i++) { out[i] = claims > 0 ? out[i]! / claims : 0; total += out[i]!; }
  // What no finger claims is the palm's.
  out[0] = Math.max(0, 1 - total);
}

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/**
 * The surface of a solid as one closed, evenly meshed skin (surface nets): a vertex in every grid
 * cell the surface passes through, pulled onto the surface, and a quad across every grid edge
 * that crosses it. No piece of it is separate from any other.
 * `steep`: no two points of the solid differ by more than this for each metre between them; then only the grid near the
 * surface is worked out, with the same outcome.
 */
export function skinOf(solid: (x: number, y: number, z: number) => number, min: [number, number, number], max: [number, number, number], h: number, newton = false, steep = Infinity): { position: number[]; normal: number[]; index: number[] } {
  const n = [0, 1, 2].map((i) => Math.ceil((max[i]! - min[i]!) / h) + 1) as [number, number, number];
  const val = new Float32Array(n[0] * n[1] * n[2]);
  // In blocks of 4: one whose middle is further from the surface than its corners can make up for lies wholly on one side.
  const B = 4, reach = steep * h * Math.sqrt(3) * (B - 1) / 2;
  for (let k0 = 0; k0 < n[2]; k0 += B) for (let j0 = 0; j0 < n[1]; j0 += B) for (let i0 = 0; i0 < n[0]; i0 += B) {
    const mid = steep < Infinity ? solid(min[0] + (i0 + (B - 1) / 2) * h, min[1] + (j0 + (B - 1) / 2) * h, min[2] + (k0 + (B - 1) / 2) * h) : 0, far = Math.abs(mid) > reach;
    for (let k = k0; k < Math.min(k0 + B, n[2]); k++) for (let j = j0; j < Math.min(j0 + B, n[1]); j++) for (let i = i0; i < Math.min(i0 + B, n[0]); i++) {
      val[i + n[0] * (j + n[1] * k)] = far ? mid : solid(min[0] + i * h, min[1] + j * h, min[2] + k * h);
    }
  }
  const stride = [1, n[0], n[0] * n[1]] as const;
  const cell = new Int32Array(val.length).fill(-1);
  const position: number[] = [], normal: number[] = [], index: number[] = [];
  const e = h * 0.2;
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
    const m = i + j * stride[1] + k * stride[2];
    let mask = 0;
    for (let g = 0; g < 8; g++) if (val[m + (g & 1) + ((g >> 1) & 1) * stride[1] + ((g >> 2) & 1) * stride[2]]! < 0) mask |= 1 << g;
    if (mask === 0 || mask === 255) continue;
    // The middle of where the surface cuts this cell's edges.
    let sx = 0, sy = 0, sz = 0, count = 0;
    for (let a = 0; a < 8; a++) for (let axis = 0; axis < 3; axis++) {
      const b = a | (1 << axis);
      if (a === b) continue;
      const va = val[m + (a & 1) + ((a >> 1) & 1) * stride[1] + ((a >> 2) & 1) * stride[2]]!;
      const vb = val[m + (b & 1) + ((b >> 1) & 1) * stride[1] + ((b >> 2) & 1) * stride[2]]!;
      if ((va < 0) === (vb < 0)) continue;
      const u = va / (va - vb);
      sx += (a & 1) + (axis === 0 ? u : 0); sy += ((a >> 1) & 1) + (axis === 1 ? u : 0); sz += ((a >> 2) & 1) + (axis === 2 ? u : 0);
      count++;
    }
    let x = min[0] + (i + sx / count) * h, y = min[1] + (j + sy / count) * h, z = min[2] + (k + sz / count) * h;
    // Onto the surface itself, and its true normal there: smooth however the grid happens to lie.
    let gx = 0, gy = 0, gz = 0;
    for (let pass = 0; pass < 2; pass++) {
      gx = solid(x + e, y, z) - solid(x - e, y, z); gy = solid(x, y + e, z) - solid(x, y - e, z); gz = solid(x, y, z + e) - solid(x, y, z - e);
      const gl = Math.hypot(gx, gy, gz) || 1;
      gx /= gl; gy /= gl; gz /= gl;
      // newton: the solid is only roughly a distance, so the step is scaled by its real slope.
      if (pass === 0) { const d = Math.max(-h, Math.min(h, solid(x, y, z) * (newton ? (2 * e) / gl : 1))); x -= gx * d; y -= gy * d; z -= gz * d; }
    }
    cell[m] = position.length / 3;
    position.push(x, y, z);
    normal.push(gx, gy, gz);
    // A quad across each of the three grid edges leaving this cell's first corner, if the surface cuts it.
    const at = [i, j, k];
    for (let axis = 0; axis < 3; axis++) {
      if ((mask & 1) === ((mask >> (1 << axis)) & 1)) continue;
      const u = (axis + 1) % 3, v = (axis + 2) % 3;
      if (at[u] === 0 || at[v] === 0) continue;
      const a = cell[m]!, b = cell[m - stride[u]!]!, c = cell[m - stride[u]! - stride[v]!]!, d = cell[m - stride[v]!]!;
      if (b < 0 || c < 0 || d < 0) continue;
      if (mask & 1) index.push(a, b, c, a, c, d);
      else index.push(a, d, c, a, c, b);
    }
  }
  return { position, normal, index };
}

/** Where the wrist bends, m behind the middle of the palm, and how far the sleeve's end goes with the forearm there, rad. */
export const WRIST = 0.05;
const WRIST_MOST = 1.1;
/** The cuff lies over the sleeve: this much wider than modelled on an arm of girth 1, or the two show through each other. */
const CUFF_OVER = 1.12;
const BEHIND = new THREE.Vector3(0, 0, 1), NOT_BENT = new THREE.Quaternion();

/** The open hand the glove is modelled in (see chainPoints). */
const OPEN = -1;

/** Which points of a glove are painted in the jacket's two colours. */
function cuffOf(g: THREE.BufferGeometry): [number[], number[]] {
  const colour = g.getAttribute('color'), found: [number[], number[]] = [[], []], c = new THREE.Color();
  [RED, RED_DARK].forEach((hex, k) => {
    const [r, green, b] = Float32Array.from(c.set(hex).toArray());
    for (let v = 0; v < colour.count; v++) if (colour.getX(v) === r && colour.getY(v) === green && colour.getZ(v) === b) found[k]!.push(v);
  });
  return found;
}

/**
 * One first-person snowboard glove as a single skinned mesh: palm, thumb and fingers are one
 * continuous padded surface (soft-shell back, leather palm and finger pads), with a flush
 * contrast stripe over the knuckles, fine seams, a low wrist strap with a pull tab, a short
 * stretch cuff that disappears under the jacket sleeve and that sleeve's own red cuff. No logos.
 * Sixteen bones bend it: the palm and three for each finger. With hand tracking each bone runs
 * between the real tracked joints; otherwise the fingers take a posed curl. The skin is moved on
 * the CPU into the glove's own frame, so the glove stays one ordinary mesh and one draw.
 */
export class GloveSkin {
  readonly geometry: THREE.BufferGeometry;
  /** The points that are the jacket's: its sleeve end [0] and the trim there [1]. */
  readonly cuff: readonly [number[], number[]];
  /** The first this-many indices of the geometry are the continuous skin (palm, thumb and fingers); trim follows. */
  readonly skinIndices: number;
  /** From this point on it is the sleeve's end: hem, tab and the dark inside, which lie along the forearm. */
  private readonly sleeveFrom: number;
  private readonly bent = new THREE.Quaternion();
  private wide = 0;
  /** Direction of the thumb across the palm: +1 left hand, -1 right hand. */
  private readonly t: number;
  private readonly rest = new Float32Array(60);
  readonly restPos: Float32Array;
  private readonly restNrm: Float32Array;
  private readonly skin: Skin;
  /** Vertices any finger moves (the rest never leave the palm). */
  private readonly moving: Uint32Array;
  /** Rest frame of each finger bone: origin, its three axes and its length. */
  private readonly frame = new Float32Array(15 * 13);
  /** Bone matrices, palm-local: 3x3 (row major) and translation, 12 numbers a bone. */
  private readonly bone = new Float32Array(BONES * 12);
  /** Chain points as last posed, in the parent's space (for tip()). */
  private readonly placed = new Float32Array(60);
  private readonly local = new Float32Array(60);
  private readonly v = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();

  constructor(side: 1 | -1) {
    const t = this.t = -side;
    const rest = chainPoints(t, OPEN, this.rest);
    const solid = (x: number, y: number, z: number): number => gloveSolid(x, y, z, t, rest);
    const lo: [number, number, number] = [t > 0 ? -0.062 : -0.112, -0.05, -0.16], hi: [number, number, number] = [t > 0 ? 0.112 : 0.062, 0.034, 0.066];
    // The box the skin is meshed in must hold every fingertip whole, or a tip is cut open.
    for (let i = 0; i < 60; i++) { lo[i % 3] = Math.min(lo[i % 3]!, rest[i]! - 0.024); hi[i % 3] = Math.max(hi[i % 3]!, rest[i]! + 0.024); }
    const s = skinOf(solid, lo, hi, isModelDetail() ? 0.0048 : 0.0066, false, 2); // (its normals are the solid's own: round on the headset's wider mesh too)
    const hand = new THREE.BufferGeometry();
    hand.setAttribute('position', new THREE.Float32BufferAttribute(s.position, 3));
    hand.setAttribute('normal', new THREE.Float32BufferAttribute(s.normal, 3));
    hand.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((s.position.length / 3) * 2), 2));
    hand.setIndex(s.index);
    this.skinIndices = s.index.length;
    // Leather where the glove faces the palm side (palm and finger pads), a darker seam round it, soft-shell above.
    const col = new Float32Array(s.position.length), c = new THREE.Color();
    for (let i = 0; i < s.position.length / 3; i++) {
      const ny = s.normal[i * 3 + 1]!;
      c.set(ny < -0.38 ? LEATHER : ny < -0.2 ? LEATHER_DARK : SHELL);
      col.set([c.r, c.g, c.b], i * 3);
    }
    hand.setAttribute('color', new THREE.BufferAttribute(col, 3));

    // Height of the back of the hand at (x, z).
    const back = (x: number, z: number): number => {
      let a = 0, b = 0.05;
      if (solid(x, a, z) > 0) return 0;
      for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (solid(x, m, z) < 0) a = m; else b = m; }
      return a;
    };
    const parts: THREE.BufferGeometry[] = [hand];
    // Reinforced heel of the palm.
    parts.push(pad(0.026, 0.0035, 0.016, 0.8, LEATHER_DARK).applyMatrix4(trs(-t * 0.004, -PT + 0.001, 0.03, 0, 0, 0)));
    // Contrast stripe across the back of the hand just behind the knuckles, lying on the shell.
    const stripe = new THREE.BufferGeometry();
    {
      const nx = 22, z0 = -0.028, z1 = -0.013, w = 0.031;
      const pos: number[] = [], uv: number[] = [], idx: number[] = [];
      for (let i = 0; i <= nx; i++) {
        const x = -w + (2 * w * i) / nx;
        for (const [j, z] of [z0, (z0 + z1) / 2, z1].entries()) { pos.push(x, back(x, z) + 0.0009, z); uv.push(i / nx, j / 2); }
      }
      for (let i = 0; i < nx; i++) for (let j = 0; j < 2; j++) {
        const a = i * 3 + j, b = a + 3;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
      stripe.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      stripe.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      stripe.setIndex(idx);
      stripe.computeVertexNormals();
    }
    parts.push(tint(stripe, BONE));
    // Seams: fine stitches along both edges of the stripe and two lines down the back of the hand.
    const stitch = (x: number, z: number, along: 'x' | 'z'): void => {
      parts.push(tint(new THREE.BoxGeometry(along === 'x' ? 0.0034 : 0.0008, 0.0006, along === 'x' ? 0.0008 : 0.0034), STITCH, trs(x, back(x, z) + 0.001, z, 0, 0, 0)));
    };
    for (let i = -5; i <= 5; i++) { stitch(i * 0.0054, -0.0292, 'x'); stitch(i * 0.0054, -0.0118, 'x'); }
    for (let i = 0; i <= 6; i++) { stitch(0.014, -0.005 + i * 0.0056, 'z'); stitch(-0.014, -0.005 + i * 0.0056, 'z'); }
    // Low wrist strap round the back of the wrist, a small buckle and a red pull tab.
    parts.push(pad(0.0385, 0.0192, 0.0075, 0.8, STRAP).applyMatrix4(trs(0, 0.0004, 0.04, 0, 0, 0)));
    parts.push(tint(new THREE.BoxGeometry(0.011, 0.0026, 0.0105), BUCKLE, trs(t * 0.006, 0.0194, 0.04, 0, 0, 0)));
    parts.push(tint(new THREE.BoxGeometry(0.014, 0.0016, 0.008), RED, trs(-t * 0.012, 0.0192, 0.04, 0, 0, t * 0.12)));
    // Short stretch cuff, slim on the wrist: it runs up under the jacket.
    parts.push(paint(new THREE.CylinderGeometry(0.031, 0.034, 0.07, 24, 1, true), () => SHELL_HI, trs(0, 0, 0.078, Math.PI / 2, 0, 0, 1, 1, 0.82)));
    // The jacket's own cuff, over the glove: a rolled hem and a storm tab.
    const sleeve = parts.length;
    const hem = new THREE.LatheGeometry([[0.038, 0.002], [0.042, 0], [0.047, 0.0015], [0.0495, 0.006], [0.0505, 0.014], [0.051, 0.05]].map(([r, y]) => new THREE.Vector2(r, y)), 28);
    parts.push(paint(hem, (x, y, z) => (Math.hypot(x, z) < 0.045 ? SLEEVE_IN : y < 0.008 ? RED_DARK : RED), trs(0, 0, 0.062, Math.PI / 2, 0, 0)));
    parts.push(tint(new THREE.BoxGeometry(0.02, 0.002, 0.016), RED_DARK, trs(0, 0.051, 0.082, 0, 0, 0)));
    // The dark inside of the sleeve round the wrist.
    parts.push(tint(new THREE.RingGeometry(0.027, 0.044, 28), SLEEVE_IN, trs(0, 0, 0.066, 0, Math.PI, 0)));
    for (const p of parts) if (p.index === null) p.setIndex([...Array(p.getAttribute('position').count).keys()]);
    const g = this.geometry = mergeGeometries(parts.map((p) => { const k = new THREE.BufferGeometry(); for (const n of ['position', 'normal', 'uv', 'color']) k.setAttribute(n, p.getAttribute(n)); k.setIndex(p.index); return k; }), false)!;
    const pos = g.getAttribute('position') as THREE.BufferAttribute, nrm = g.getAttribute('normal') as THREE.BufferAttribute;
    pos.setUsage(THREE.DynamicDrawUsage);
    nrm.setUsage(THREE.DynamicDrawUsage);
    // The fingers reach well outside the hand as modelled; never let the glove be culled by it.
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -0.03), 0.26);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(-0.2, -0.2, -0.23), new THREE.Vector3(0.2, 0.2, 0.17));
    this.cuff = cuffOf(g);
    this.sleeveFrom = parts.slice(0, sleeve).reduce((n, p) => n + p.getAttribute('position').count, 0);
    this.restPos = new Float32Array(pos.array as Float32Array);
    this.restNrm = new Float32Array(nrm.array as Float32Array);

    // Every vertex (the stripe and its seams too, so they ride on the knuckles) gets its bones.
    const count = pos.count, w: number[] = [];
    this.skin = { index: new Uint8Array(count * 4), weight: new Float32Array(count * 4) };
    const moving: number[] = [];
    for (let i = 0; i < count; i++) {
      weigh(this.restPos[i * 3]!, this.restPos[i * 3 + 1]!, this.restPos[i * 3 + 2]!, rest, w);
      // Keep the four strongest.
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        let best = 0;
        for (let b = 1; b < BONES; b++) if (w[b]! > w[best]!) best = b;
        this.skin.index[i * 4 + k] = best;
        this.skin.weight[i * 4 + k] = w[best]!;
        sum += w[best]!;
        w[best] = -1;
      }
      for (let k = 0; k < 4; k++) this.skin.weight[i * 4 + k] = sum > 0 ? this.skin.weight[i * 4 + k]! / sum : k === 0 ? 1 : 0;
      if (i < this.sleeveFrom && !(this.skin.index[i * 4] === 0 && this.skin.weight[i * 4]! > 0.9999)) moving.push(i);
    }
    this.moving = Uint32Array.from(moving);
    for (let b = 0; b < 15; b++) this.axes(rest, b, this.frame, b * 13);
    this.pose(0.3);
  }

  /**
   * A bone's frame from its chain points: origin, x (the line of the knuckles, about which a
   * finger bends), y (along the bone), z, and the bone's length. The thumb keeps its back toward
   * the back of the hand instead.
   */
  private axes(p: Float32Array, b: number, out: Float32Array, o: number): boolean {
    const c = Math.floor(b / 3), i = (c * 4 + (b % 3)) * 3;
    const ax = p[i]!, ay = p[i + 1]!, az = p[i + 2]!;
    let yx = p[i + 3]! - ax, yy = p[i + 4]! - ay, yz = p[i + 5]! - az;
    const len = Math.hypot(yx, yy, yz);
    if (!(len > 1e-5) || !Number.isFinite(len)) return false;
    yx /= len; yy /= len; yz /= len;
    let xx: number, xy: number, xz: number, zx: number, zy: number, zz: number;
    if (c === 0) {
      // z = the back of the hand (+y), square to the bone; x = y cross z.
      zx = -yy * yx; zy = 1 - yy * yy; zz = -yy * yz;
      let l = Math.hypot(zx, zy, zz);
      if (l < 1e-3) { zx = 1 - yx * yx; zy = -yx * yy; zz = -yx * yz; l = Math.hypot(zx, zy, zz); }
      zx /= l; zy /= l; zz /= l;
      xx = yy * zz - yz * zy; xy = yz * zx - yx * zz; xz = yx * zy - yy * zx;
    } else {
      // x = the palm's own x, square to the bone; z = x cross y.
      xx = 1 - yx * yx; xy = -yx * yy; xz = -yx * yz;
      let l = Math.hypot(xx, xy, xz);
      if (l < 1e-3) { xx = -yy * yx; xy = 1 - yy * yy; xz = -yy * yz; l = Math.hypot(xx, xy, xz); }
      xx /= l; xy /= l; xz /= l;
      zx = xy * yz - xz * yy; zy = xz * yx - xx * yz; zz = xx * yy - xy * yx;
    }
    out[o] = ax; out[o + 1] = ay; out[o + 2] = az;
    out[o + 3] = xx; out[o + 4] = xy; out[o + 5] = xz;
    out[o + 6] = yx; out[o + 7] = yy; out[o + 8] = yz;
    out[o + 9] = zx; out[o + 10] = zy; out[o + 11] = zz;
    out[o + 12] = len;
    return true;
  }

  private readonly now = new Float32Array(13);

  private readonly applied = new Float32Array(60).fill(NaN);

  /** Move the skin to chain points given in the glove's own frame. */
  private apply(p: Float32Array): void {
    // Fingers that have not moved (a hand closed on a controller) cost nothing.
    let same = true;
    for (let i = 0; i < 60; i++) if (!(Math.abs(p[i]! - this.applied[i]!) < 2e-4)) { same = false; break; }
    if (same) return;
    this.applied.set(p);
    const B = this.bone, F = this.frame, n = this.now;
    B.fill(0);
    B[0] = B[4] = B[8] = 1;
    for (let b = 0; b < 15; b++) {
      const o = (b + 1) * 12, f = b * 13;
      if (!this.axes(p, b, n, 0)) { B.copyWithin(o, 0, 12); continue; }
      // rest -> posed: turn the bone's rest frame into its posed one, stretched to the posed length.
      const k = n[12]! / F[f + 12]!;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) B[o + r * 3 + c] = n[3 + r]! * F[f + 3 + c]! + k * n[6 + r]! * F[f + 6 + c]! + n[9 + r]! * F[f + 9 + c]!;
      for (let r = 0; r < 3; r++) B[o + 9 + r] = n[r]! - (B[o + r * 3]! * F[f]! + B[o + r * 3 + 1]! * F[f + 1]! + B[o + r * 3 + 2]! * F[f + 2]!);
    }
    const pos = this.geometry.getAttribute('position') as THREE.BufferAttribute, nrm = this.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const P = pos.array as Float32Array, N = nrm.array as Float32Array, P0 = this.restPos, N0 = this.restNrm, I = this.skin.index, W = this.skin.weight;
    for (let m = 0; m < this.moving.length; m++) {
      const i = this.moving[m]!, i3 = i * 3, i4 = i * 4;
      const x = P0[i3]!, y = P0[i3 + 1]!, z = P0[i3 + 2]!, nx = N0[i3]!, ny = N0[i3 + 1]!, nz = N0[i3 + 2]!;
      let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0;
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
      const l = Math.hypot(qx, qy, qz) || 1;
      P[i3] = px; P[i3 + 1] = py; P[i3 + 2] = pz;
      N[i3] = qx / l; N[i3 + 1] = qy / l; N[i3 + 2] = qz / l;
    }
    pos.needsUpdate = true;
    nrm.needsUpdate = true;
  }

  /**
   * Fingers from tracked joints: `joints` holds HAND_JOINTS positions (xyz) in the parent's space,
   * `glove` is where the palm is and how it is turned there; `shift` moves the joints all
   * together (when the glove itself was nudged, e.g. out of the jacket).
   */
  track(joints: Float32Array, glove: { position: THREE.Vector3; quaternion: THREE.Quaternion }, shift?: THREE.Vector3): void {
    const p = this.local, w = this.placed;
    const sx = shift?.x ?? 0, sy = shift?.y ?? 0, sz = shift?.z ?? 0;
    this.q.copy(glove.quaternion).invert();
    for (let c = 0; c < 5; c++) for (let j = 0; j < 4; j++) {
      const src = (CHAIN[c]! + j) * 3, dst = (c * 4 + j) * 3;
      this.v.set(joints[src]! + sx, joints[src + 1]! + sy, joints[src + 2]! + sz);
      w[dst] = this.v.x; w[dst + 1] = this.v.y; w[dst + 2] = this.v.z;
      this.v.sub(glove.position).applyQuaternion(this.q);
      p[dst] = this.v.x; p[dst + 1] = this.v.y; p[dst + 2] = this.v.z;
    }
    this.apply(p);
  }

  /**
   * Fingers posed in the glove's own frame: curl 0 = flat hand, 1 = closed round a grip. `glove`
   * (where the palm is in the parent's space) is only needed for tip().
   */
  pose(curl: number, glove?: { position: THREE.Vector3; quaternion: THREE.Quaternion }): void {
    const p = chainPoints(this.t, Math.max(0, curl), this.local);
    for (let i = 0; i < 20; i++) {
      this.v.set(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
      if (glove) this.v.applyQuaternion(glove.quaternion).add(glove.position);
      this.placed[i * 3] = this.v.x; this.placed[i * 3 + 1] = this.v.y; this.placed[i * 3 + 2] = this.v.z;
    }
    this.apply(p);
  }

  /**
   * Bend the wrist: the sleeve's end lies along the forearm, whichever way the hand is turned. `forearm` runs from the
   * wrist toward the elbow in the glove's own frame (unit); it comes back as the way the sleeve's end really lies.
   * `girth` is the sleeve's (BodyShell.arm).
   */
  bend(forearm: THREE.Vector3, girth: number): void {
    const angle = Math.acos(Math.max(-1, Math.min(1, forearm.z)));
    this.q.setFromUnitVectors(BEHIND, forearm);
    if (angle > WRIST_MOST) { this.q.slerp(NOT_BENT, 1 - WRIST_MOST / angle); forearm.copy(BEHIND).applyQuaternion(this.q); }
    const wide = girth * CUFF_OVER;
    if (this.q.angleTo(this.bent) < 2e-3 && Math.abs(wide - this.wide) < 2e-3) return;
    this.bent.copy(this.q); this.wide = wide;
    const pos = this.geometry.getAttribute('position') as THREE.BufferAttribute, nrm = this.geometry.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = this.sleeveFrom; i < pos.count; i++) {
      this.v.fromArray(this.restPos, i * 3); this.v.x *= wide; this.v.y *= wide; this.v.z -= WRIST;
      this.v.applyQuaternion(this.bent); this.v.z += WRIST;
      pos.setXYZ(i, this.v.x, this.v.y, this.v.z);
      this.v.fromArray(this.restNrm, i * 3).applyQuaternion(this.bent);
      nrm.setXYZ(i, this.v.x, this.v.y, this.v.z);
    }
    pos.needsUpdate = nrm.needsUpdate = true;
  }

  /** Tip of a finger as last posed (0 thumb .. 4 little finger), in the parent's space. */
  tip(finger: number, out: THREE.Vector3): THREE.Vector3 {
    const o = (finger * 4 + 3) * 3;
    return out.set(this.placed[o]!, this.placed[o + 1]!, this.placed[o + 2]!);
  }
}

/** Both first-person gloves (0 = left, 1 = right): one continuous skinned mesh each. */
export class GloveFingers {
  readonly skins: readonly [GloveSkin, GloveSkin] = [new GloveSkin(-1), new GloveSkin(1)];

  /** The mesh geometry of one glove; it is reshaped in place as the fingers move. */
  geometry(hand: 0 | 1): THREE.BufferGeometry { return this.skins[hand].geometry; }

  /** The sleeve ends in the jacket's colours. */
  dye(jacket: Jacket): void {
    const c = new THREE.Color();
    for (const { geometry, cuff } of this.skins) {
      const colour = geometry.getAttribute('color') as THREE.BufferAttribute;
      cuff.forEach((points, k) => { c.set(k === 0 ? jacket.main : jacket.trim); for (const v of points) colour.setXYZ(v, c.r, c.g, c.b); });
      colour.needsUpdate = true;
    }
  }

  track(hand: 0 | 1, joints: Float32Array, glove: { position: THREE.Vector3; quaternion: THREE.Quaternion }, shift?: THREE.Vector3): void {
    this.skins[hand].track(joints, glove, shift);
  }

  /** The sleeve's end along the forearm (GloveSkin.bend). */
  bend(hand: 0 | 1, forearm: THREE.Vector3, girth: number): void { this.skins[hand].bend(forearm, girth); }

  pose(hand: 0 | 1, glove: { position: THREE.Vector3; quaternion: THREE.Quaternion }, curl: number): void {
    this.skins[hand].pose(curl, glove);
  }

  tip(hand: 0 | 1, finger: number, out: THREE.Vector3): THREE.Vector3 { return this.skins[hand].tip(finger, out); }
}
