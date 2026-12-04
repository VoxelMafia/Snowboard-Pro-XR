import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng } from '../core/Rng';

/**
 * Procedural, vertex-coloured models for the mountain (trees, rocks) and the resort (lift, huts,
 * markers, fences). Everything is built once and drawn instanced. `detail` picks the desktop
 * build; Quest gets a lighter build of the same silhouette.
 */
let modelDetail = true;
export function setModelDetail(on: boolean): void {
  modelDetail = on;
}
export function isModelDetail(): boolean {
  return modelDetail;
}

const SNOW = new THREE.Color(0xf4f7fb);
const SNOW_SHADE = new THREE.Color(0xc6d4e6);

/** Paint every vertex of `g` with one colour (toNonIndexed so merged parts keep hard edges). */
export function paint(g: THREE.BufferGeometry, hex: number | THREE.Color): THREE.BufferGeometry {
  const c = hex instanceof THREE.Color ? hex : new THREE.Color(hex);
  const out = g.index ? g.toNonIndexed() : g;
  const n = out.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.deleteAttribute('uv');
  out.deleteAttribute('normal');
  return out;
}

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts)!;
  g.computeVertexNormals();
  return g;
}

/**
 * Snow-laden Norway spruce, ~8 m: a tapered trunk and stacked drooping branch whorls with ragged
 * tips. Each whorl is a skirt with an upper (snow-loaded) face and a dark underside, so it reads as
 * layered branches with snow sitting on top, the way spruce look after a storm.
 */
export function spruceGeometry(seed = 7, lod: 'near' | 'far' = 'near'): THREE.BufferGeometry {
  const rng = new Rng(seed);
  const far = lod === 'far';
  // Far LOD: fewer, coarser whorls with no underside (drawn double-sided); ~50 triangles.
  const tiers = far ? 4 : modelDetail ? 14 : 7;
  const spokes = far ? 5 : modelDetail ? 16 : 9;
  const height = 8;
  const pos: number[] = [];
  const col: number[] = [];
  const needle = new THREE.Color(0x24402c), needleDark = new THREE.Color(0x0e1c13), c = new THREE.Color();
  const tri = (a: number[], b: number[], d: number[], ca: THREE.Color, cb: THREE.Color, cd: THREE.Color) => {
    pos.push(...a, ...b, ...d);
    col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cd.r, cd.g, cd.b);
  };
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1); // 0 = bottom whorl, 1 = top
    const y = 1.1 + f * (height - 1.9);
    const r = (1 - f) ** 1.05 * 2.5 + 0.3 + Math.sin(t * 2.3) * 0.12;
    const droop = 0.35 + (1 - f) * 0.45;
    const rise = 0.45 + (1 - f) * 0.25;
    const rot = rng.next() * Math.PI * 2;
    const snowAmt = 0.3 + f * 0.25 + rng.next() * 0.15;
    const apex = [0, y + rise, 0];
    // Ragged rim: long branch tips alternate with short notches, each tip drooping under snow.
    const rim: number[][] = [];
    const under: number[][] = [];
    for (let i = 0; i < spokes * 2; i++) {
      const a = rot + (i / (spokes * 2)) * Math.PI * 2;
      const tip = i % 2 === 0;
      const rr = r * (tip ? 1 + (rng.next() - 0.5) * 0.3 : 0.8);
      const yy = y - (tip ? droop : droop * 0.45);
      rim.push([Math.cos(a) * rr, yy, Math.sin(a) * rr]);
      under.push([Math.cos(a) * rr * 0.35, yy + 0.35, Math.sin(a) * rr * 0.35]);
    }
    for (let i = 0; i < rim.length; i++) {
      const a = rim[i]!, b = rim[(i + 1) % rim.length]!;
      const ua = under[i]!, ub = under[(i + 1) % rim.length]!;
      const tipA = i % 2 === 0;
      // Upper face: snow lies on the inner part of each branch; green shows at the ragged tips.
      const sIn = needleDark.clone().lerp(needle, 0.4);
      const ca = tipA ? needle.clone().lerp(needleDark, 0.2) : needle.clone().lerp(SNOW, snowAmt);
      const cb = !tipA ? needle.clone().lerp(needleDark, 0.2) : needle.clone().lerp(SNOW, snowAmt);
      tri(apex, b, a, sIn, cb, ca);
      if (far) continue;
      // Underside: dark needles, closing the skirt back towards the trunk.
      tri(a, b, ub, needle, needle, needleDark);
      tri(a, ub, ua, needle, needleDark, needleDark);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (far) {
    const stem = paint(new THREE.CylinderGeometry(0.08, 0.22, 2.2, 4, 1, true).translate(0, 1.1, 0), 0x3b2a1f);
    return merge([g, stem]);
  }
  const trunk = paint(new THREE.CylinderGeometry(0.06, 0.22, height * 0.85, modelDetail ? 7 : 5).translate(0, height * 0.425, 0), 0x3b2a1f);
  // Snow cap on the leader so the crown reads crisp against the sky.
  const cap = paint(new THREE.ConeGeometry(0.12, 0.6, 5).translate(0, height - 0.2, 0), 0x1d3327);
  return merge([g, trunk, cap]);
}

/**
 * A frost-shattered granite boulder with snow settled on its top: a jittered icosphere squashed
 * and faceted, coloured by normal (snow above ~35 degrees from vertical).
 */
export function boulderGeometry(seed = 3, lod: 'near' | 'far' = 'near'): THREE.BufferGeometry {
  const rng = new Rng(seed);
  const g = new THREE.IcosahedronGeometry(1, lod === 'far' ? 0 : modelDetail ? 2 : 1).toNonIndexed();
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  // Jitter shared corners identically (hash by rounded position) so faces stay closed.
  const jit = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    let k = jit.get(key);
    if (k === undefined) jit.set(key, (k = 0.75 + rng.next() * 0.45));
    v.multiplyScalar(k);
    v.y = v.y * 0.8 + 0.45;
    if (v.y > 0.95) v.y = 0.95 + (v.y - 0.95) * 0.5; // flattened, weathered top
    p.setXYZ(i, v.x * 1.25, v.y, v.z);
  }
  g.computeVertexNormals();
  const n = g.getAttribute('normal');
  const col = new Float32Array(p.count * 3);
  const rock = new THREE.Color(0x4a4d55), rockLight = new THREE.Color(0x6b6a68), c = new THREE.Color();
  for (let i = 0; i < p.count; i += 3) {
    // Per-face colour: flat, crystalline facets.
    const ny = (n.getY(i) + n.getY(i + 1) + n.getY(i + 2)) / 3;
    c.copy(rock).lerp(rockLight, rng.next() * 0.6);
    if (ny > 0.55) c.copy(SNOW).lerp(SNOW_SHADE, rng.next() * 0.3);
    for (let j = 0; j < 3; j++) col.set([c.r, c.g, c.b], (i + j) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('uv');
  return g;
}

// --- Resort ------------------------------------------------------------------------------------

function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number | THREE.Color, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.rotateX(rx).rotateY(ry).rotateZ(rz);
  return paint(g.translate(x, y, z), hex);
}

function tube(r0: number, r1: number, h: number, x: number, y: number, z: number, hex: number, seg = 8, rx = 0, rz = 0): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg).translate(0, h / 2, 0);
  g.rotateX(rx).rotateZ(rz);
  return paint(g.translate(x, y, z), hex);
}

function wheel(r: number, x: number, y: number, z: number, hex: number): THREE.BufferGeometry {
  return paint(new THREE.CylinderGeometry(r, r, 0.08, modelDetail ? 12 : 8).rotateX(Math.PI / 2).translate(x, y, z), hex);
}

const STEEL = 0x9aa3ad, STEEL_DARK = 0x3b4048, YELLOW = 0xe2b21c, CONCRETE = 0x9c9c98;

/**
 * Modern fixed-grip chairlift pylon, ~11 m: tapered tubular mast on a concrete footing, access
 * ladder with a cage, a crossarm with walkway, and an 4-wheel sheave train on each side.
 */
export function liftTowerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(box(1.8, 0.6, 1.8, 0, 0.3, 0, CONCRETE));
  parts.push(box(1.0, 0.12, 1.0, 0, 0.66, 0, STEEL_DARK)); // base flange
  parts.push(tube(0.42, 0.28, 10.2, 0, 0.6, 0, STEEL, modelDetail ? 12 : 8));
  // Ladder up the downhill face with hoops.
  if (modelDetail) {
    for (const x of [-0.18, 0.18]) parts.push(box(0.04, 9.4, 0.04, x, 5.6, 0.42, STEEL_DARK));
    for (let y = 1.2; y < 10.2; y += 0.35) parts.push(box(0.36, 0.03, 0.03, 0, y, 0.42, STEEL_DARK));
    for (let y = 3; y < 10.2; y += 1.2) parts.push(paint(new THREE.TorusGeometry(0.32, 0.02, 4, 10, Math.PI).rotateX(Math.PI / 2).translate(0, y, 0.5), STEEL_DARK));
  }
  // Head: crossarm, walkway grating and rails.
  parts.push(box(6.4, 0.4, 0.4, 0, 10.8, 0, STEEL));
  parts.push(box(6.0, 0.06, 0.9, 0, 10.62, 0.6, STEEL_DARK));
  parts.push(box(6.0, 0.04, 0.04, 0, 11.6, 1.05, YELLOW));
  for (const x of [-2.9, -1, 1, 2.9]) parts.push(box(0.04, 1.0, 0.04, x, 11.1, 1.05, YELLOW));
  // Sheave trains under each arm end: a rocker beam with four rubber-lined wheels.
  for (const x of [-2.6, 2.6]) {
    parts.push(box(0.14, 0.5, 0.14, x, 10.4, 0, STEEL_DARK));
    parts.push(box(0.2, 0.18, 2.0, x, 10.05, 0, YELLOW));
    if (modelDetail) for (const z of [-0.75, -0.25, 0.25, 0.75]) parts.push(wheel(0.2, x, 9.85, z, 0x1a1a1a));
    else parts.push(box(0.1, 0.3, 1.8, x, 9.85, 0, 0x1a1a1a));
  }
  // Snow on the arm and walkway.
  parts.push(box(6.3, 0.08, 0.36, 0, 11.04, 0, SNOW));
  parts.push(box(5.8, 0.06, 0.8, 0, 10.68, 0.6, SNOW_SHADE));
  return merge(parts);
}

/**
 * Two-seat chair as it hangs from the haul rope: grip and hanger arm, padded seat and back,
 * footrest and a raised safety bar. Origin at the rope grip.
 */
export function chairGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const blue = 0x22477a, pad = 0x1b2a3c;
  parts.push(box(0.18, 0.18, 0.3, 0, -0.05, 0, STEEL_DARK)); // grip
  parts.push(tube(0.035, 0.035, 2.2, 0, -2.3, 0, STEEL, modelDetail ? 6 : 4)); // hanger
  if (modelDetail) parts.push(box(1.3, 0.05, 0.05, 0, -2.3, 0, STEEL)); // yoke
  if (modelDetail) for (const x of [-0.63, 0.63]) parts.push(box(0.05, 0.6, 0.05, x, -2.55, 0.05, STEEL));
  parts.push(box(1.3, 0.1, 0.5, 0, -2.85, 0.25, pad)); // seat
  parts.push(box(1.3, 0.55, 0.08, 0, -2.55, -0.02, blue, -0.15)); // back
  if (modelDetail) {
    parts.push(box(1.1, 0.04, 0.3, 0, -3.35, 0.65, STEEL)); // footrest
    parts.push(box(0.04, 0.55, 0.04, 0, -3.1, 0.58, STEEL));
    parts.push(box(1.25, 0.04, 0.04, 0, -1.95, 0.55, STEEL)); // safety bar, raised
  }
  if (modelDetail) parts.push(box(1.28, 0.05, 0.46, 0, -2.78, 0.25, SNOW)); // snow on the empty seat
  return merge(parts);
}

/**
 * Alpine timber hut, 6 x 5 m: stone plinth, log walls with dark chinking, framed windows with
 * shutters and warm light, deep eaves under a heavy snow load, chimney with a snow cap, and a
 * drift banked against the walls.
 */
export function hutGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const logA = 0x6e4a2e, logB = 0x5b3c25, chink = 0x2e2018, stone = 0x6c6a66, shutter = 0x7a2a22;
  parts.push(box(6.4, 0.6, 5.4, 0, 0.3, 0, stone));
  // Log courses (each a slightly proud round-ish beam) with corner overhangs.
  const courses = modelDetail ? 12 : 6;
  for (let i = 0; i < courses; i++) {
    const y = 0.6 + (i + 0.5) * (2.6 / courses);
    const h = (2.6 / courses) * 0.88;
    const c = i % 2 ? logA : logB;
    parts.push(box(6.5, h, 0.22, 0, y, 2.5, c), box(6.5, h, 0.22, 0, y, -2.5, c));
    parts.push(box(0.22, h, 5.5, 3.0, y, 0, c), box(0.22, h, 5.5, -3.0, y, 0, c));
  }
  parts.push(box(5.8, 2.6, 4.8, 0, 1.9, 0, chink)); // core behind the logs
  // Gable ends.
  for (const z of [2.45, -2.45]) {
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-3.1, 3.2, z, 3.1, 3.2, z, 0, 5.0, z, 3.1, 3.2, z, -3.1, 3.2, z, 0, 5.0, z], 3));
    parts.push(paint(tri, logB));
  }
  // Door and windows on the front.
  parts.push(box(1.2, 2.1, 0.1, 0, 1.65, 2.66, 0x3a2416));
  parts.push(box(1.4, 0.12, 0.14, 0, 2.75, 2.68, 0x2a1a10));
  for (const x of [-1.9, 1.9]) {
    parts.push(box(1.0, 0.85, 0.06, x, 2.1, 2.64, 0xffc879)); // lit glass
    parts.push(box(1.12, 0.08, 0.1, x, 2.55, 2.68, 0x2a1a10), box(1.12, 0.08, 0.1, x, 1.66, 2.68, 0x2a1a10));
    parts.push(box(0.06, 0.85, 0.1, x, 2.1, 2.68, 0x2a1a10));
    parts.push(box(0.45, 0.95, 0.05, x - 0.8, 2.1, 2.7, shutter), box(0.45, 0.95, 0.05, x + 0.8, 2.1, 2.7, shutter));
    parts.push(box(1.0, 0.1, 0.25, x, 1.6, 2.78, SNOW)); // snow on the sill
  }
  // Roof: two planes with deep eaves, and a thick snow load that overhangs the edges.
  const pitch = Math.atan2(1.8, 3.1);
  const span = Math.hypot(3.1, 1.8) + 0.9;
  for (const s of [-1, 1]) {
    const cx = s * (span / 2) * Math.cos(pitch) - s * 0.2, cy = 4.1 - (span / 2 - 0.2) * Math.sin(pitch) + 0.9;
    parts.push(box(span, 0.18, 6.6, cx, cy, 0, 0x3d2a1f, 0, 0, -s * pitch));
    parts.push(box(span + 0.15, 0.45, 6.75, cx + s * 0.02, cy + 0.3, 0, SNOW, 0, 0, -s * pitch));
    // Rounded snow lip hanging over the eave.
    parts.push(paint(new THREE.CylinderGeometry(0.24, 0.24, 6.75, 8).rotateX(Math.PI / 2).translate(s * (span * Math.cos(pitch) - 0.25), cy - (span / 2) * Math.sin(pitch) + 0.3, 0), SNOW));
  }
  parts.push(box(0.6, 1.6, 0.6, 1.6, 5.0, -1.2, stone));
  parts.push(box(0.75, 0.2, 0.75, 1.6, 5.85, -1.2, SNOW));
  // Drifts banked against the walls.
  for (const [x, z, w, d] of [[0, -2.9, 6.6, 1.0], [-3.4, 0, 1.0, 5.6], [3.4, 0, 1.0, 5.6]] as const) {
    parts.push(paint(new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(w / 2, 0.7, d / 2).translate(x, 0.2, z), SNOW_SHADE));
  }
  return merge(parts);
}

/** Piste-edge pole: banded orange/black, a reflective collar and a coloured run disc at the top. */
export function pisteMarkerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const seg = modelDetail ? 6 : 4;
  for (let i = 0; i < 6; i++) parts.push(paint(new THREE.CylinderGeometry(0.03, 0.03, 0.3, seg, 1, true).translate(0, i * 0.3 + 0.15, 0), i % 2 ? 0x1b1b1b : 0xf06a1c));
  parts.push(paint(new THREE.CylinderGeometry(0.15, 0.15, 0.02, modelDetail ? 12 : 8).rotateX(Math.PI / 2).translate(0, 1.85, 0.03), 0x1d5fd1));
  if (modelDetail) parts.push(paint(new THREE.SphereGeometry(0.18, 6, 2, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.4, 1), SNOW_SHADE)); // drift at the base
  return merge(parts);
}

/** 4 m of orange safety netting: posts, a top rope and diamond-mesh banding. */
export function fenceGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const x of [-2, 0, 2]) parts.push(tube(0.035, 0.03, 1.5, x, 0, 0, 0x2a2a2a, 6));
  parts.push(box(4.0, 0.025, 0.025, 0, 1.38, 0, 0x1a1a1a));
  // Netting drawn as bands with gaps; reads as mesh at a distance without alpha.
  const bands = modelDetail ? 7 : 4;
  for (let i = 0; i < bands; i++) parts.push(box(4.0, (1.1 / bands) * 0.55, 0.015, 0, 0.3 + (i + 0.5) * (1.1 / bands), 0, 0xf06a1c));
  for (let x = -1.8; x <= 1.8; x += modelDetail ? 0.3 : 0.6) parts.push(box(0.02, 1.1, 0.012, x, 0.85, 0, 0xd85a14));
  parts.push(box(4.0, 0.04, 0.06, 0, 1.41, 0, SNOW));
  parts.push(paint(new THREE.SphereGeometry(1, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(2.1, 0.35, 0.4), SNOW_SHADE));
  return merge(parts);
}
