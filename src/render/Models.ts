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
 * What a mesh wears until its real shape is built: nothing to see, but with the attributes that shape
 * will have. Three makes another shader for a mesh without them, which then compiles in mid-ride.
 */
export function standIn(attributes: Readonly<Record<string, number>> = { color: 3 }): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const [name, size] of Object.entries({ position: 3, normal: 3, ...attributes })) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(size * 3), size));
  return g;
}

/**
 * Snow-laden subalpine spruce, ~8 m, grown bough by bough: each bough leaves the trunk a golden angle
 * from the last, rises near the top, hangs under its load lower down, and is a small ridged roof
 * widest past its middle and pointed at the tip. SpruceMaterial cuts the needle twigs into its edges
 * and lays the snow on its back (`aBough`: metres along, metres across, half width, snow load).
 * Around the trunk stands a dark core, so no light shows through the crown.
 * `far`: 90 triangles; `speck`: 44, fewer and broader boughs with more snow, for trees a finger's width tall on a headset.
 * (Its numbers, seed 1063 among them, were searched for the smallest difference to `far` in colour, outline and contrast at 80 to 220 m, as sharp
 * as a headset shows them, the sun in front, beside and behind: 4 %. With `far`'s own numbers and fewer boughs it was 15 %: darker, bare at the tip
 * and the foot. The missing boughs' snow lies on the dark core: a grey core did as well on average, but showed as grey once the picture was sharp.)
 * `dot`: 20, for trees further off still: eight broad snowy boughs round a four-sided core that reaches down to the snow, no trunk. (Of four
 * shapes with 16 to 29 triangles this one was closest to `speck` in colour and contrast where a far forest is in view, 0.5 to 1.3 % and 1 to 3 %;
 * tools/budget/dotlook.mjs. Six boughs showed as tiers, twelve gained nothing.)
 */
export function spruceGeometry(seed = 7, lod: 'near' | 'far' | 'speck' | 'dot' = 'near'): THREE.BufferGeometry {
  const rng = new Rng(seed);
  const dot = lod === 'dot', speck = lod === 'speck' || dot, far = lod === 'far' || speck;
  const boughs = dot ? 8 : speck ? 18 : far ? 38 : modelDetail ? 150 : 104;
  const rows = far ? [0.12, 1] : modelDetail ? [0, 0.34, 0.7, 1] : [0, 0.5, 1];
  const height = 8.2, foot = 0.75, wide = dot ? 3.4 : speck ? 2.21 : far ? 1.75 : modelDetail ? 1 : 1.15;
  let pos: number[] = [], col: number[] = [], nrm: number[] = [], bough: number[] = [];
  // (every third bough first: with what stands before them they are the tree's plain shape, all its shadow needs)
  const kept = [0, 1, 2].map(() => ({ pos: [] as number[], col: [] as number[], nrm: [] as number[], bough: [] as number[] }));
  const base = new THREE.Color(0x12261a), tip = new THREE.Color(0x365c3f), c = new THREE.Color();
  // One bough: per row the ridge and both hanging edges; every corner with its own smooth normal.
  const point = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < boughs; i++) {
    ({ pos, col, nrm, bough } = kept[i % 3]!);
    const f = Math.pow((i + rng.next() * 0.6) / boughs, speck ? 0.93 : 0.86); // 0 = skirt, 1 = leader (denser low, where boughs are long)
    const y0 = foot + f * (height - foot - 0.35);
    const az = i * 2.39996 + (rng.next() - 0.5) * 0.7;
    const L = ((1 - f) ** 1.05 * 2.35 + 0.26) * (0.74 + rng.next() * 0.34);
    const W = (0.2 + L * 0.2) * wide * (0.85 + rng.next() * 0.3);
    const load = dot ? 0.55 + 0.2 * f + rng.next() * 0.2 : speck ? 0.52 + 0.23 * f + rng.next() * 0.28 : 0.3 + rng.next() * 0.55;
    // Up at the top, level in the middle, hanging at the skirt; more snow bends it further.
    const up = 0.75 * f + 0.12, bend = 0.62 + load * 0.35 - f * 0.25;
    const cs = Math.cos(az), sn = Math.sin(az), ring: number[][][] = [];
    for (const t of rows) {
      const r = L * t * (1 - 0.1 * t), y = y0 + L * (up * t - bend * t * t) + (far && t < 1 ? 0.3 : 0);
      const half = t === 1 ? 0.03 : far ? W : W * (0.32 + 1.25 * t - 0.75 * t * t);
      const slope = up - 2 * bend * t, len = Math.hypot(1, slope);
      const corner = (side: number): number[] => {
        const a = side * half;
        point.set(cs * r - sn * a, y - Math.abs(a) * 0.62, sn * r + cs * a);
        n.set((-slope / len) * cs - sn * side * 0.6 + cs * 0.25, 1 / len, (-slope / len) * sn + cs * side * 0.6 + sn * 0.25).normalize();
        c.copy(base).lerp(tip, Math.min(1, 0.25 + t * 0.75));
        return [...point.toArray(), ...n.toArray(), c.r, c.g, c.b, L * t, a, half, load];
      };
      ring.push([corner(-1), corner(0), corner(1)]);
    }
    const put = (v: number[]) => { pos.push(v[0]!, v[1]!, v[2]!); nrm.push(v[3]!, v[4]!, v[5]!); col.push(v[6]!, v[7]!, v[8]!); bough.push(v[9]!, v[10]!, v[11]!, v[12]!); };
    for (let k = 0; k + 1 < ring.length; k++) for (let s = 0; s < 2; s++) {
      const a = ring[k]![s]!, b = ring[k]![s + 1]!, d = ring[k + 1]![s]!, e = ring[k + 1]![s + 1]!;
      const last = k + 2 === ring.length;
      put(a); put(b); put(last ? ring[k + 1]![1]! : e);
      if (!last) { put(a); put(e); put(d); }
    }
  }
  const g = new THREE.BufferGeometry(), all = (of: 'pos' | 'col' | 'nrm' | 'bough'): number[] => kept.flatMap((k) => k[of]);
  g.setAttribute('position', new THREE.Float32BufferAttribute(all('pos'), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(all('nrm'), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(all('col'), 3));
  g.setAttribute('aBough', new THREE.Float32BufferAttribute(all('bough'), 4));
  const solid = (part: THREE.BufferGeometry, hex: number): THREE.BufferGeometry => {
    const out = paint(part, hex);
    out.computeVertexNormals();
    return out.setAttribute('aBough', new THREE.Float32BufferAttribute(new Float32Array(out.getAttribute('position').count * 4).fill(-1), 4));
  };
  // (the lightest tree has no trunk: its core reaches down to the snow)
  const low = dot ? 0.25 : 0.9, tall = height - 0.3 - low;
  const inside = new THREE.ConeGeometry(dot ? 1.25 : speck ? 1.07 : far ? 0.95 : 0.75, tall, dot ? 4 : speck ? 5 : far ? 6 : 8, 1, true).translate(0, low + tall / 2, 0).toNonIndexed();
  const round = inside.getAttribute('uv'), crown = solid(inside, 0x14261a);
  for (let i = 0; i < round.count; i++) crown.getAttribute('aBough').setXYZW(i, round.getX(i), round.getY(i), dot ? 0.12 : speck ? 0.07 : 0, -2);
  const parts = [crown];
  if (!dot) parts.push(solid((speck ? new THREE.ConeGeometry(0.3, 2, 3, 1, true) : new THREE.CylinderGeometry(far ? 0.1 : 0.16, 0.25, 2, far ? 4 : 7, 1, true)).translate(0, 1, 0), 0x36261c));
  if (!far) parts.push(solid(new THREE.ConeGeometry(0.07, 1, 5, 1, true).translate(0, height - 0.5, 0), 0x1b3324));
  const tree = mergeGeometries([...parts, g])!;
  tree.userData['plain'] = tree.getAttribute('position').count - g.getAttribute('position').count + kept[0]!.pos.length / 3;
  return tree;
}

/**
 * A Hokkaido mountain birch (dake-kanba), ~9 m, bare in winter: two or three chalk-white stems
 * from one root, leaning apart and kinked where they grew round the snow load, banded with
 * dark lenticels and scars; grey limbs climb steeply into a fine purple-brown twig crown (the snow
 * cap shader lays snow along their tops). Base at y = 0, like the spruce. Far LOD: one stem and
 * a few twiggy limbs (it reads as a white trunk across the valley, which is what a birch wood is).
 */
export function birchGeometry(seed = 5, lod: 'near' | 'far' = 'near'): THREE.BufferGeometry {
  const rng = new Rng(seed);
  const far = lod === 'far';
  const stems = far ? 1 : modelDetail ? 3 : 2;
  const sides = far ? 4 : modelDetail ? 7 : 5;
  const limbsPerStem = far ? 4 : modelDetail ? 7 : 5;
  const twigsPerLimb = far ? 1 : modelDetail ? 4 : 2;
  const white = new THREE.Color(0xeeebe3), cream = new THREE.Color(0xd9d2c4), mark = new THREE.Color(0x2c2622);
  const limbGrey = new THREE.Color(0x8c8178), twig = new THREE.Color(0x5a3f38);
  const parts: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), q = new THREE.Quaternion(), m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1);
  /** A tapered rod from a to b, coloured by `shade(t along 0..1, angle round it)`. */
  const rod = (a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, n: number, segs: number, shade: (t: number, ang: number, c: THREE.Color) => void) => {
    const len = a.distanceTo(b);
    const g = new THREE.CylinderGeometry(r1, r0, len, n, segs, true).toNonIndexed();
    const p = g.getAttribute('position');
    const col = new Float32Array(p.count * 3), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      shade(p.getY(i) / len + 0.5, Math.atan2(p.getZ(i), p.getX(i)), c);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    g.translate(0, len / 2, 0);
    q.setFromUnitVectors(up, dir.subVectors(b, a).normalize());
    g.applyMatrix4(m.compose(a, q, one));
    parts.push(g);
  };
  const lean0 = rng.next() * Math.PI * 2;
  for (let si = 0; si < stems; si++) {
    // Stems fan out from one root; each kinks once, part way up.
    const az = lean0 + (si / stems) * Math.PI * 2 + (rng.next() - 0.5) * 0.8;
    const lean = (far ? 0.05 : 0.08 + rng.next() * 0.16) * (si === 0 ? 0.6 : 1);
    const h = (si === 0 ? 9 : 6.8 + rng.next() * 1.8);
    const r0 = (si === 0 ? 0.17 : 0.12) * (0.9 + rng.next() * 0.2);
    const base = new THREE.Vector3(Math.cos(az) * 0.12 * (si > 0 ? 1 : 0), 0, Math.sin(az) * 0.12 * (si > 0 ? 1 : 0));
    const kinkAt = 0.35 + rng.next() * 0.2;
    const kink = base.clone().add(new THREE.Vector3(Math.cos(az) * lean * h * kinkAt * 1.3, h * kinkAt, Math.sin(az) * lean * h * kinkAt * 1.3));
    const top = kink.clone().add(new THREE.Vector3(Math.cos(az + 0.6) * lean * h * 0.5, h * (1 - kinkAt), Math.sin(az + 0.6) * lean * h * 0.5));
    // Chalk-white bark, creamier low down, with dark horizontal lenticel bands and branch scars.
    const bandSeed = rng.next() * 1000;
    const bark = (y0: number, y1: number) => (t: number, ang: number, c: THREE.Color) => {
      const y = y0 + (y1 - y0) * t;
      c.copy(cream).lerp(white, Math.min(1, y / 3));
      const band = Math.sin(y * 9.3 + bandSeed) * Math.sin(y * 3.1 + bandSeed * 0.7);
      const patch = Math.sin(ang * 2 + y * 1.7 + bandSeed);
      if (band > 0.55 && patch > -0.2) c.lerp(mark, 0.75);
      else if (y < 0.6) c.lerp(mark, 0.35 * (1 - y / 0.6)); // (the old rough bark at the foot)
    };
    const segs = far ? 2 : modelDetail ? 10 : 6;
    const rk = r0 * (1 - kinkAt * 0.7);
    rod(base, kink, r0, rk, sides, Math.max(1, Math.round(segs * kinkAt)), bark(0, kink.y));
    rod(kink, top, rk, 0.03, sides, Math.max(1, Math.round(segs * (1 - kinkAt))), bark(kink.y, top.y));
    // Limbs climb steeply out of the upper two thirds, longest in the middle of the crown.
    const ls = new THREE.Vector3(), le = new THREE.Vector3(), tw = new THREE.Vector3(), mid = new THREE.Vector3();
    for (let li = 0; li < limbsPerStem; li++) {
      const f = 0.35 + (li / Math.max(1, limbsPerStem - 1)) * 0.58;
      const onUpper = f > kinkAt;
      if (onUpper) ls.lerpVectors(kink, top, (f - kinkAt) / (1 - kinkAt));
      else ls.lerpVectors(base, kink, f / kinkAt);
      const la = az + li * 2.4 + rng.next() * 0.8;
      const rise = 0.55 + rng.next() * 0.45; // 30-55 degrees above the horizontal
      const reach = (1.1 + 1.9 * Math.sin(Math.PI * Math.min(1, f + 0.1))) * (0.8 + rng.next() * 0.4);
      le.set(ls.x + Math.cos(la) * reach, ls.y + reach * rise, ls.z + Math.sin(la) * reach);
      const lr = r0 * (0.32 - f * 0.12);
      rod(ls, le, lr, lr * 0.3, far ? 3 : 4, 1, (t, _a, c) => c.copy(limbGrey).lerp(twig, t));
      // A fan of fine twigs from the limb's tip and from half way along it: the crown's haze.
      for (let ti = 0; ti < twigsPerLimb; ti++) {
        const from = ti < 2 ? le : mid.lerpVectors(ls, le, 0.55);
        const ta = la + (ti % 2 === 0 ? 0.7 : -0.7) + (rng.next() - 0.5) * 0.5;
        const tl = (ti < 2 ? 0.9 : 0.7) + rng.next() * 0.8;
        tw.set(from.x + Math.cos(ta) * tl, from.y + tl * (0.5 + rng.next() * 0.6), from.z + Math.sin(ta) * tl);
        rod(from, tw, lr * (ti < 2 ? 0.3 : 0.45), 0.006, 3, 1, (_t, _a, c) => c.copy(twig));
      }
    }
  }
  return merge(parts);
}

/**
 * A cut stump in an old burn, capped with a mushroom of snow: a charred, weathered trunk 1 unit
 * tall (base buried to -0.3) under a rounded snow cap that overhangs it, top at 1. Scaled by the
 * stump's height in y, its girth in x/z. The cap's top is a rail (FeaturePlacer: `stump`).
 */
export function stumpGeometry(lod: 'near' | 'far' = 'near'): THREE.BufferGeometry {
  const far = lod === 'far';
  const n = far ? 5 : modelDetail ? 9 : 7;
  const trunk = new THREE.CylinderGeometry(0.3, 0.36, 1.15, n, far ? 1 : 3, true).translate(0, 0.27, 0).toNonIndexed();
  const tp = trunk.getAttribute('position'), tc = new Float32Array(tp.count * 3);
  const wood = new THREE.Color(0x6b5442), char = new THREE.Color(0x231c17), c = new THREE.Color();
  for (let i = 0; i < tp.count; i++) {
    // Burnt black low down and in streaks, silvered wood above.
    const y = tp.getY(i), ang = Math.atan2(tp.getZ(i), tp.getX(i));
    c.copy(wood).lerp(char, Math.min(1, Math.max(0, 0.7 - y * 0.6 + 0.35 * Math.sin(ang * 3 + y * 4))));
    tc.set([c.r, c.g, c.b], i * 3);
  }
  trunk.setAttribute('color', new THREE.BufferAttribute(tc, 3));
  trunk.deleteAttribute('uv');
  trunk.deleteAttribute('normal');
  // The cap: a dome of snow wider than the trunk, its underside sagging round the cut.
  const cap = new THREE.SphereGeometry(1, far ? 6 : modelDetail ? 12 : 9, far ? 3 : 5);
  const cp = cap.getAttribute('position');
  for (let i = 0; i < cp.count; i++) {
    const y = cp.getY(i);
    const r = Math.hypot(cp.getX(i), cp.getZ(i));
    // (a puffy marshmallow, the top two fifths of the stump's height, rounded over the cut)
    cp.setXYZ(i, cp.getX(i) * 0.8, y > 0 ? 0.7 + y * 0.3 : 0.7 + y * 0.12 - (1 - r) * 0.02, cp.getZ(i) * 0.8);
  }
  // White on top, the blue of shaded snow under the rim where it overhangs the cut.
  const snowCap = paint(cap, SNOW);
  const sp = snowCap.getAttribute('position'), sc = snowCap.getAttribute('color');
  for (let i = 0; i < sp.count; i++) if (sp.getY(i) < 0.7) sc.setXYZ(i, SNOW_SHADE.r, SNOW_SHADE.g, SNOW_SHADE.b);
  return merge([trunk, snowCap]);
}

/**
 * A tumbled serac block of glacier ice: ice breaks along the glacier's layering into rough
 * cuboids, so the shape is a box sliced flat on every side with a corner or two snapped off,
 * not a rounded boulder. Same footprint and height as boulderGeometry (it shares its sizing and
 * collision), unit radius, standing from about -0.3 to 0.96.
 */
export function seracBlockGeometry(seed = 11, lod: 'near' | 'far' = 'near'): THREE.BufferGeometry {
  const rng = new Rng(seed);
  const n = lod === 'far' ? 1 : modelDetail ? 3 : 2;
  const g = new THREE.BoxGeometry(2, 2, 2, n, n, n).toNonIndexed();
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  // A slanted top and three snapped-off corners, each a clean fracture plane.
  const planes: { nx: number; ny: number; nz: number; d: number }[] = [
    { nx: (rng.next() - 0.5) * 0.5, ny: 1, nz: (rng.next() - 0.5) * 0.5, d: 0.82 },
  ];
  for (let i = 0; i < 3; i++) {
    const sx = rng.next() < 0.5 ? -1 : 1, sz = rng.next() < 0.5 ? -1 : 1, sy = i === 2 ? -1 : 1;
    planes.push({ nx: sx * (0.7 + rng.next() * 0.6), ny: sy * (0.6 + rng.next() * 0.6), nz: sz * (0.7 + rng.next() * 0.6), d: 1.25 + rng.next() * 0.25 });
  }
  for (const pl of planes) {
    const len = Math.hypot(pl.nx, pl.ny, pl.nz);
    pl.nx /= len; pl.ny /= len; pl.nz /= len;
  }
  const cache = new Map<string, [number, number, number]>();
  const edge = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // (the light block has corners only: half as worn, or it would be white all over)
    edge[i] = [v.x, v.y, v.z].filter((c) => Math.abs(c) > 0.999).length > 1 ? (lod === 'far' ? 0.45 : 1) : 0;
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    let out = cache.get(key);
    if (!out) {
      // Rough breaks: the faces are not quite flat.
      const j = lod === 'far' ? 0.08 : 0.2;
      v.x += (rng.next() - 0.5) * j; v.y += (rng.next() - 0.5) * j; v.z += (rng.next() - 0.5) * j;
      for (const pl of planes) {
        const dot = v.x * pl.nx + v.y * pl.ny + v.z * pl.nz;
        if (dot > pl.d) { v.x -= pl.nx * (dot - pl.d); v.y -= pl.ny * (dot - pl.d); v.z -= pl.nz * (dot - pl.d); }
      }
      out = [v.x * 0.95, v.y * 0.62 + 0.34, v.z * 0.8];
      cache.set(key, out);
    }
    p.setXYZ(i, out[0], out[1], out[2]);
  }
  g.computeVertexNormals();
  // What the ice material reads at each corner (IceMaterial), in metres for a block of size 1: the ways the light
  // takes through it, how near a broken edge it is, its height over the snow, and the pattern's way round it.
  const n0 = g.getAttribute('normal'), ice = new Float32Array(p.count * 4), iceB = new Float32Array(p.count * 4), iceU = new Float32Array(p.count * 2);
  const whole = 25.5;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), up = n0.getY(i) > 0.75, alongX = Math.abs(n0.getZ(i)) > Math.abs(n0.getX(i));
    ice.set([1 / whole, Math.max(0, 0.96 - y) / whole, 1.6 / whole, edge[i]!], i * 4);
    iceB.set([0, 0, 0, Math.max(0, y) / whole], i * 4);
    iceU.set([up ? -1000 : alongX ? x : z + 3, 0.9], i * 2);
  }
  g.setAttribute('aIce', new THREE.BufferAttribute(ice, 4));
  g.setAttribute('aIceB', new THREE.BufferAttribute(iceB, 4));
  g.setAttribute('aIceU', new THREE.BufferAttribute(iceU, 2));
  g.deleteAttribute('uv');
  return g;
}

/**
 * Angular, frost-riven alpine granite boulder / outcrop: cleaved along geological fracture planes
 * with stepped strata ledges, crystalline mineral facets, and settled snow on upper shelves.
 */
export function boulderGeometry(seed = 3, lod: 'near' | 'far' = 'near'): THREE.BufferGeometry {
  const rng = new Rng(seed);
  const g = new THREE.IcosahedronGeometry(1, lod === 'far' ? 1 : modelDetail ? 2 : 1).toNonIndexed();
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();

  // Generate 7 geological cleavage planes so the rock fractures into sharp angular blocks, not a crumpled ball.
  const planes: { nx: number; ny: number; nz: number; d: number }[] = [];
  for (let i = 0; i < 7; i++) {
    const th = rng.next() * Math.PI * 2;
    const ny = rng.next() * 1.3 - 0.45;
    const r = Math.sqrt(Math.max(0.05, 1 - ny * ny));
    const len = Math.hypot(Math.cos(th) * r, ny, Math.sin(th) * r);
    planes.push({
      nx: (Math.cos(th) * r) / len,
      ny: ny / len,
      nz: (Math.sin(th) * r) / len,
      d: 0.62 + rng.next() * 0.28,
    });
  }

  // Transform shared corners identically (hash by rounded position) so every face stays watertight.
  const cache = new Map<string, [number, number, number]>();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    let out = cache.get(key);
    if (!out) {
      const jit = 0.86 + rng.next() * 0.30;
      v.multiplyScalar(jit);
      // Slice against fracture planes (soft bevel so blocks have chiseled crag edges).
      for (const pl of planes) {
        const dot = v.x * pl.nx + v.y * pl.ny + v.z * pl.nz;
        if (dot > pl.d) {
          const excess = (dot - pl.d) * 0.82;
          v.x -= pl.nx * excess;
          v.y -= pl.ny * excess;
          v.z -= pl.nz * excess;
        }
      }
      // Subtle tilted bedding steps across height.
      const strata = Math.sin((v.y * 5.5 + v.x * 1.4) * Math.PI) * 0.045;
      v.x = v.x * 1.26 + strata;
      v.z = v.z * 1.04 - strata * 0.6;
      v.y = v.y * 0.78 + 0.44;
      if (v.y > 0.96) v.y = 0.96 + (v.y - 0.96) * 0.45;
      out = [v.x, v.y, v.z];
      cache.set(key, out);
    }
    p.setXYZ(i, out[0], out[1], out[2]);
  }
  g.computeVertexNormals();
  const n = g.getAttribute('normal');
  const col = new Float32Array(p.count * 3);
  const darkGneiss = new THREE.Color(0x2f333c);
  const coldGranite = new THREE.Color(0x565b66);
  const warmFeldspar = new THREE.Color(0x73695f);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i += 3) {
    const ny = (n.getY(i) + n.getY(i + 1) + n.getY(i + 2)) / 3;
    const ym = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    const tone = rng.next();
    // Darker damp stone near the base & overhangs, warmer feldspar/lichen on side facets.
    c.copy(darkGneiss).lerp(coldGranite, 0.35 + 0.65 * Math.max(0, ny + 0.3));
    if (tone > 0.55) c.lerp(warmFeldspar, (tone - 0.55) * 1.2);
    c.multiplyScalar(0.82 + 0.24 * Math.min(1, Math.max(0, ym)));
    if (ny > 0.60) c.copy(SNOW).lerp(SNOW_SHADE, rng.next() * 0.28);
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
