import * as THREE from 'three';
import { valueNoise2 } from '../core/Rng';
import { SEA_GLSL } from './CloudSea';
import { crestSnow, crests } from './CrestSnow';
import { farDepth, inFarDepths } from './FarDepth';
import { GULLY_GLSL, gully } from './Gullies';
import { buildCrags } from './RockCrags';
import { drawInView } from './RoundView';

/** Inner / outer radius of the backdrop annulus around the viewer, metres. */
const R0 = 1500;
const R1 = 5800;
/** Valley floor relative to the viewer's eye, metres. */
const FLOOR = -900;

const smooth = (t: number): number => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/**
 * Rotated ridged multifractal in [0, 1]: each octave rotates by ~37 degrees so lattice axes never
 * align into square pyramids, and crests stay razor-sharp while glacial valleys sweep smooth.
 */
function ridgedMF(seed: number, x: number, z: number, octaves: number, sharpness = 1.65): number {
  let sum = 0, amp = 1, weight = 1, norm = 0;
  let px = x, pz = z;
  for (let o = 0; o < octaves; o++) {
    let n = 1 - Math.abs(valueNoise2(seed + o * 101, px, pz));
    n = Math.pow(Math.max(0, n), sharpness) * weight;
    weight = Math.min(1, n * 1.75);
    sum += n * amp;
    norm += amp;
    // Irrational 2D rotation + lacunarity ~2.11 per octave.
    const nx = (0.7986 * px - 0.6018 * pz) * 2.11 + 13.7;
    const nz = (0.6018 * px + 0.7986 * pz) * 2.11 - 9.3;
    px = nx;
    pz = nz;
    amp *= 0.5;
  }
  return sum / norm;
}

/** Rotated fractal Brownian motion in [-1, 1] for cirques, moraines and foothills. */
function rotatedFbm(seed: number, x: number, z: number, octaves: number): number {
  let sum = 0, amp = 0.5, norm = 0;
  let px = x, pz = z;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise2(seed + o * 67, px, pz) * amp;
    norm += amp;
    const nx = (0.8 * px + 0.6 * pz) * 2.04 + 5.3;
    const nz = (-0.6 * px + 0.8 * pz) * 2.04 + 11.1;
    px = nx;
    pz = nz;
    amp *= 0.5;
  }
  return sum / norm;
}

/**
 * Height of the far alpine massif relative to the viewer: moraine foothills and U-shaped glacial
 * valleys climbing into serrated arêtes, cirque headwalls and horn peaks.
 */
function massifHeight(seed: number, x: number, z: number): number {
  const r = Math.hypot(x, z);
  // Two-stage tectonic domain warp so ridge chains bend and branch organically.
  const wx = x + 380 * rotatedFbm(seed + 11, x / 1350, z / 1350, 2);
  const wz = z + 380 * rotatedFbm(seed + 17, x / 1350, z / 1350, 2);
  const rise = smooth((r - R0) / 1650);
  const far = 0.82 + 0.56 * ((r - R0) / (R1 - R0));

  // Primary massif chains + secondary horn needles + fine crest serration.
  const big = ridgedMF(seed, wx / 3200, wz / 3200, 5, 1.55);
  const massif = Math.pow(big, 1.55);
  const arete = ridgedMF(seed + 50, wx / 680, wz / 680, 4, 1.8);
  const crags = ridgedMF(seed + 95, wx / 240, wz / 240, 3, 1.9);

  // Glacial cirques: broad U-shaped basins scooped out of the mid-flanks between major spurs.
  const cirqueRaw = Math.max(0, rotatedFbm(seed + 31, wx / 950, wz / 950, 3));
  const cirque = Math.pow(cirqueRaw, 1.6) * (1 - massif * 0.65) * 240;

  // Talus / moraine aprons and valley-floor foothills so the valley never looks like a flat sheet.
  const foothills = rotatedFbm(seed + 21, x / 520, z / 520, 3) * 85
    + ridgedMF(seed + 29, x / 380, z / 380, 3, 1.3) * 55 * (1 - rise * 0.5);

  const alpine = 210 + 1380 * massif + 540 * arete * (0.14 + massif) + 115 * crags * massif * arete - cirque;
  return FLOOR + foothills * (0.45 + 0.65 * rise) + rise * far * Math.max(0, alpine);
}

/** The gullies cut into the shape itself: cell size (m). Finer ones are the shader's. */
const CUTS = [680, 330, 165];

/**
 * Cut ribs and gullies down the slopes of the finished heightfield (a polar grid, see makeBackdrop): each
 * size follows the slope the sizes before it left, so small ones run into the big ones at an angle.
 */
function carve(pos: Float32Array, rings: number, segments: number, seed: number, cuts: readonly number[]): void {
  const stride = segments + 1, wave = new Float64Array(2), cut = new Float32Array(pos.length / 3);
  for (const [o, cell] of cuts.entries()) {
    for (let j = 0; j <= rings; j++) for (let i = 0, r = pos[j * stride * 3]!; i < segments; i++) {
      const k = j * stride + i, r0 = Math.max(0, j - 1) * stride, r1 = Math.min(rings, j + 1) * stride, a0 = j * stride + (i > 0 ? i - 1 : segments - 1), a1 = k + 1;
      const x = pos[k * 3]!, z = pos[k * 3 + 2]!, ux = x / r, uz = z / r;
      // (slope outward and slope round the ring, turned into x and z)
      const out = (pos[(r1 + i) * 3 + 1]! - pos[(r0 + i) * 3 + 1]!) / (pos[r1 * 3]! - pos[r0 * 3]!);
      const round = (pos[a1 * 3 + 1]! - pos[a0 * 3 + 1]!) / (r * 4 * Math.PI / segments);
      const gx = out * ux - round * uz, gz = out * uz + round * ux, slope = Math.sqrt(gx * gx + gz * gz);
      if (slope < 0.13) { cut[k] = 0; continue; }
      gully(x / cell + seed * 0.37 + o * 17.3, z / cell - o * 9.1, -gx / slope, -gz / slope, wave);
      // Steep faces are cut deep, gentle fields hardly; more is taken from the gullies than put on the ribs.
      cut[k] = (o === 2 ? 0.09 : 0.13) * cell * Math.min(1.3, slope) * smooth((slope - 0.12) / 0.5) * (wave[0]! - 0.35);
    }
    for (let j = 0; j <= rings; j++) for (let i = 0; i <= segments; i++) { const k = j * stride + (i % segments); pos[(j * stride + i) * 3 + 1] = pos[(j * stride + i) * 3 + 1]! + cut[k]!; }
  }
}

const VERT = /* glsl */ `
  attribute vec3 aShade; // x = ray-marched sun visibility, y = sky AO, z = topographic curvature (+gully / -arete)
  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vShade;
  #ifdef SEA_AT
  varying vec3 vAt;
  #endif
  void main() {
    #ifdef SEA_AT
    vAt = (modelMatrix * vec4(position, 1.0)).xyz;
    #endif
    vP = position;
    vN = normal;
    vShade = aShade;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    ${farDepth(R0)}
  }`;

const FRAG = /* glsl */ `
  #ifdef SEA_AT
  varying vec3 vAt;
  ${SEA_GLSL}
  #endif
  uniform vec3 uSunDir, uSunCol, uSkyCol, uHaze, uHazeWarm;
  uniform float uVeil;
  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vShade;

  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  // Lattice cells wrap every 512 (unchanged within +-256): h21 of a far cell lost its float
  // precision and drew regular stripes and checks across the range.
  float hc(vec2 i) { return h21(mod(i + 256.0, 512.0) - 256.0); }
  #ifdef CELLS
  uniform highp sampler2D uCells;
  #endif
  // Quintic fade (Perlin's improved noise): with the cubic one the slope kinks at every lattice
  // edge, and the bump lighting drew those edges as straight creases across the snowfields.
  float vn(vec2 x) {
    vec2 i = floor(x), f = fract(x); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    #ifdef CELLS
    // (phones: the cell's four corners in one read of a table, not worked out for every pixel; repeats after 256)
    vec4 n = texelFetch(uCells, ivec2(i) & 255, 0);
    return mix(mix(n.x, n.y, f.x), mix(n.z, n.w, f.x), f.y);
    #endif
    return mix(mix(hc(i), hc(i + vec2(1, 0)), f.x), mix(hc(i + vec2(0, 1)), hc(i + vec2(1, 1)), f.x), f.y);
  }
  // Band-limiting (iquilezles.org/articles/bandlimiting): an octave finer than about two pixels is
  // faded to its average. Kilometres off, the fine octaves aliased into a flickering pixel mosaic.
  // fw: lattice cells one pixel covers at the first octave.
  float band(float cellsPerPixel) { return 1.0 - smoothstep(0.3, 0.7, cellsPerPixel); }
  float vnAA(vec2 x, float fw) { return mix(0.5, vn(x), band(fw)); }
  float fbm(vec2 p, float fw) {
    float s = 0.0, a = 0.5, n = 0.0;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int o = 0; o < OCTAVES; o++) {
      s += mix(0.5, vn(p), band(fw)) * a;
      n += a;
      p = rot * p * 2.07 + vec2(7.1, 3.7);
      fw *= 2.07;
      a *= 0.5;
    }
    return s / n;
  }
  float ridged(vec2 p, float fw) {
    float s = 0.0, a = 0.5, w = 1.0, n = 0.0;
    mat2 rot = mat2(0.78, 0.62, -0.62, 0.78);
    for (int o = 0; o < OCTAVES; o++) {
      // (the crest's crease is rounded over about two pixels: a razor kink drew stair-stepped lines in the bump light)
      float c = vn(p) * 2.0 - 1.0, k = min(0.5, 3.0 * fw);
      float v = mix(0.6, 1.0 - sqrt(c * c + k * k) + k, band(fw));
      fw *= 2.13;
      v = v * v * w;
      w = clamp(v * 1.7, 0.0, 1.0);
      s += v * a;
      n += a;
      p = rot * p * 2.13 + vec2(4.3, 9.2);
      a *= 0.5;
    }
    return s / n;
  }

${GULLY_GLSL}

  // The noises that run along a face: strata ledges and dihedrals.
  void faceNoise(float across, float dip, float strata, float crag, float fp, out float strataFine, out float dihedral) {
    strataFine = vnAA(vec2(dip * 0.075 + strata * 2.2, across * 0.016), 0.075 * fp);
    dihedral = ridged(vec2(across * 0.016 + crag * 0.4, vP.y * 0.0045), 0.016 * fp);
  }

  void main() {
    vec3 Ng = normalize(vN);
    float d = length(vP);
    vec3 V = vP / d;
    float sunVis = vShade.x;
    float skyAO = vShade.y;
    float curv = vShade.z; // > 0 in concave couloirs/cirques, < 0 on convex aretes/ribs

    float dip = dot(vP.xz, vec2(0.64, 0.77)) * 0.28 + vP.y;
    // Metres one pixel covers here: how fine a noise octave may still be drawn (band()).
    float fp = length(fwidth(vP));

    // Rock under the sea of clouds is all cloud in the end (intoClouds): nothing of its own is worked out there.
    bool under = false;
    #ifdef SEA_AT
    under = vAt.y < uSeaY;
    #endif

    // Geological relief: tilted gneiss/granite strata, sharp fracture dihedrals, and avalanche fluting.
    float strata = under ? 0.5 : fbm(vec2(dip * 0.016, dot(vP.xz, vec2(-0.77, 0.64)) * 0.0045), 0.021 * fp);
    float crag = under ? 0.5 : ridged(vP.xz * 0.0052 + strata * 0.35, 0.0052 * fp);
    float sastrugi = under ? 0.5 : fbm(vP.xz * 0.011, 0.011 * fp);
    // Along the faces: arc length round the range at 3 km (the faces look in at the viewer). Made
    // from the surface normal, it was kilometres of position times every kink of the normal and
    // drew the triangles' edges as zigzag stripes across the snowfields. The arc's seam (due -x)
    // hides in a narrow wedge where a second arc, seamed due +x, takes over.
    float az = atan(vP.z, vP.x);
    float seam = smoothstep(2.75, 3.05, abs(az));
    float strataFine = 0.5, dihedral = 0.5;
    if (under) {}
    else if (seam <= 0.0) faceNoise(az * 3000.0, dip, strata, crag, fp, strataFine, dihedral);
    else if (seam >= 1.0) faceNoise((az - sign(az) * 3.14159265) * 3000.0, dip, strata, crag, fp, strataFine, dihedral);
    else {
      float sf2, dh2;
      faceNoise(az * 3000.0, dip, strata, crag, fp, strataFine, dihedral);
      faceNoise((az - sign(az) * 3.14159265) * 3000.0, dip, strata, crag, fp, sf2, dh2);
      strataFine = mix(strataFine, sf2, seam); dihedral = mix(dihedral, dh2, seam);
    }

    // Ribs and gullies finer than the shape holds, down the fall line, each size turned by the one before.
    // (Not on the towers' own walls: those are cut in flat facets, each with a fall line of its own.)
    float fall = length(Ng.xz), steep = under ? 0.0 : smoothstep(0.25, 0.6, fall) * smoothstep(0.2, 0.42, Ng.y), rib = 0.0;
    vec2 down = Ng.xz / max(fall, 1e-3), lean = vec2(0.0);
    float cell = 160.0, share = 0.64;
    // (all of it counts only as far as the face is steep: on the open snowfields there is nothing to work out)
    if (steep > 0.0) for (int o = 0; o < GULLIES; o++) {
      vec2 w = gully(vP.xz / cell + float(o) * 7.7, down) * band(1.6 * fp / cell);
      vec2 side = vec2(-down.y, down.x);
      rib += w.x * share;
      lean += side * w.y * share;
      down = normalize(down - side * clamp(w.y * 2.5, -1.0, 1.0) * 0.55);
      cell *= 0.45; share *= 0.5;
    }
    float rockRelief = crag * 0.9 + strata * 0.45 + strataFine * 0.22 + dihedral * 0.65;
    float snowRelief = sastrugi * 0.35;

    // Snow physics:
    // - Gentle & moderate slopes (Ng.y > 0.78) ALWAYS hold deep winter snow (zero floating dark patches on mounds).
    // - Concave gullies & couloirs (curv > 0) trap bright snow ribbons right down steep cliff walls.
    // - Convex aretes & steep granite headwalls (Ng.y < 0.72) shed snow to bare stratified rock.
    float gentle = smoothstep(0.73, 0.83, Ng.y) * 0.26;
    float couloir = clamp(curv * 0.6, -0.35, 0.5) * (1.0 - smoothstep(0.75, 0.85, Ng.y));
    float ledge = (strataFine - 0.5) * 0.13 * (1.0 - Ng.y);
    float lowApron = 1.0 - smoothstep(-760.0, -320.0, vP.y);
    float hold = Ng.y + gentle + couloir * 0.36 + ledge + (crag - 0.5) * 0.10 * (1.0 - lowApron) + lowApron * 0.15;
    // Snow runs down in the gullies and the ribs between them stand bare: white threads down a dark face,
    // widening into its apron.
    hold -= rib * (0.24 - 0.12 * lowApron) * steep;
    vec3 dpx = dFdx(vP), dpy = dFdy(vP);
    #if GULLIES < 3
      // (on the headset's wide grid a peak is a few steep triangles under a normal that points up: how
      // steep they truly are counts too, or it is a white cone)
      hold -= max(0.0, Ng.y - abs(normalize(cross(dpx, dpy)).y) - 0.12) * 1.3;
    #endif
    // Thin snow lies in the rock's own grain, it does not end at a line (height-blended splatting,
    // gamedeveloper.com/programming/advanced-terrain-texture-splatting): gullies, cracks and ledges fill first,
    // the stone between them stands out last. So the edge frays out along the face, and a dust of snow hangs on
    // in the walls above it. (stone: how far the rock stands out here; all of it noises already worked out above.)
    float stone = strataFine - 0.5 + (dihedral - 0.55) * 0.55 + (crag - 0.5) * 0.45 + rib * STREAKS * steep;
    float lie = hold - 0.65 - stone * 0.2;
    // (its soft width grows to a pixel's worth of change: a hard step aliased into jaggies)
    float aw = max(0.035, fwidth(lie));
    float dust = smoothstep(0.08, 0.5, Ng.y + curv * 0.15) * (1.0 - smoothstep(-0.42, -0.02, stone)) * 0.72;
    float snow = max(smoothstep(-aw, aw, lie), dust);

    // Bump normal from blended rock/snow relief (faded slightly at extreme distance to prevent aliasing).
    // (their slopes are blended, not their heights: the step between the two at the snow line drew a dark
    // outline round every patch)
    vec2 relief = mix(vec2(dFdx(rockRelief), dFdy(rockRelief)), vec2(dFdx(snowRelief), dFdy(snowRelief)), snow * 0.84);
    vec3 r1 = cross(dpy, Ng), r2 = cross(Ng, dpx);
    float det = dot(dpx, r1);
    float bumpFade = 1.0 - smoothstep(3200.0, 5800.0, d) * 0.45;
    vec3 grad = sign(det) * (relief.x * r1 + relief.y * r2);
    vec3 N = normalize(normalize(abs(det) * Ng - grad * (BUMP * mix(1.15, 0.38, snow) * bumpFade)) - vec3(lean.x, 0.0, lean.y) * (0.75 * steep));

    // Stratified alpine rock: dark wet gneiss in crevices, cold slate-granite, warm iron-stained feldspar bands.
    vec3 darkGneiss = vec3(0.036, 0.038, 0.046);
    vec3 slateGranite = vec3(0.14, 0.145, 0.16);
    vec3 warmFeldspar = vec3(0.24, 0.195, 0.165);
    vec3 rock = mix(darkGneiss, slateGranite, smoothstep(0.18, 0.78, crag));
    rock = mix(rock, warmFeldspar, smoothstep(0.45, 0.85, strata) * 0.65);
    rock *= 0.58 + 0.72 * strataFine;
    rock *= 0.72 + 0.28 * dihedral; // dark vertical fracture crevices

    // Scree / talus cones immediately below steep cliffs.
    float talusZone = smoothstep(0.56, 0.70, Ng.y) * (1.0 - smoothstep(0.70, 0.78, Ng.y)) * smoothstep(-600.0, -40.0, vP.y);
    float screeSpeck = smoothstep(0.58, 0.82, crag * 0.6 + strataFine * 0.4) * talusZone;
    vec3 snowCol = vec3(0.91, 0.94, 0.99);

    // Glacial blue ice peeking through steep high-altitude cirque headwalls and serac margins.
    float glacier = smoothstep(-240.0, 320.0, vP.y) * smoothstep(0.54, 0.70, Ng.y) * (1.0 - smoothstep(0.70, 0.82, Ng.y)) * clamp(curv * 0.9 + 0.25, 0.0, 1.0);
    snowCol = mix(snowCol, vec3(0.64, 0.80, 0.95), glacier * 0.45 * (0.5 + 0.5 * crag));
    snowCol = mix(snowCol, rock * 1.15, screeSpeck * 0.50);

    vec3 albedo = mix(rock, snowCol, snow);

    // Direct sun with ray-marched mountain self-shadowing + low-sun valley shade.
    float reach = smoothstep(-760.0, -40.0, vP.y + (crag - 0.5) * 180.0) * sunVis;
    float ndl = max(dot(N, uSunDir), 0.0);
    float wrap = max(dot(N, uSunDir) * 0.5 + 0.5, 0.0);
    float snowMask = snow;
    vec3 light = uSunCol * (ndl * 1.95 + wrap * wrap * 0.34 * snowMask) * reach;

    // Cool sky dome irradiance + couloir/cirque ambient occlusion + warm-cool snowfield bounce.
    vec3 skyFill = uSkyCol * (0.36 + 0.44 * N.y) * mix(0.55, 1.0, skyAO);
    // Crisp alpine blue tint in shadowed snow faces.
    skyFill *= mix(vec3(0.92, 0.98, 1.08), vec3(1.0), reach);
    vec3 bounce = vec3(0.11, 0.13, 0.17) * (1.0 - max(N.y, 0.0)) * (0.45 + 0.45 * skyAO);
    light += skyFill + bounce;

    // Grazing sun-rim scatter on snowy arêtes and powder crests.
    float toSun = max(dot(V, uSunDir), 0.0);
    float rim = pow(1.0 - abs(dot(Ng, -V)), 3.0) * snowMask * reach;
    vec3 col = albedo * light + uSunCol * rim * (0.12 + 0.25 * pow(toSun, 3.0));

    // Aerial perspective: layered valley mist pooled in the glacial trough + Rayleigh distance haze.
    float pool = exp(-max(vP.y - (${FLOOR.toFixed(1)}), 0.0) / 290.0);
    float mistBand = exp(-pow((vP.y - (${(FLOOR + 170).toFixed(1)})) / 120.0, 2.0)) * (0.5 + 0.5 * strata);
    float fog = 1.0 - exp(-d * (0.000042 + 0.00028 * pool + 0.00009 * mistBand));
    vec3 fogCol = mix(uHaze, uHazeWarm, pow(toSun, 5.0));
    col = mix(col, fogCol, fog);
    col += uSunCol * pow(toSun, 14.0) * 0.20 * (0.4 + fog); // solar aureole veiling peaks under the sun
    // Snow shower: the range fades into soft white air, the top last (heavy snow: under 500 m visibility).
    col = mix(col, mix(uHaze, vec3(0.93, 0.95, 0.98) * clamp(uSunCol.g * 1.4, 0.12, 1.0), 0.5), uVeil * (0.92 - 0.25 * smoothstep(0.0, 1500.0, vP.y - (${FLOOR.toFixed(1)}))));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export interface BackdropColors {
  sunDir: THREE.Vector3;
  sun: THREE.Color;
  sky: THREE.Color;
  haze: THREE.Color;
  hazeWarm: THREE.Color;
  /** Falling-snow veil 0..1 (living/Weather): a shower swallows the far range. */
  veil?: { value: number };
  /** Seconds, for the snow that blows off the crests. */
  time?: { value: number };
}

/**
 * On the headset's wide grid a needle can be one single point, hundreds of metres over all round it: a
 * smooth cone, whose normal points up, so it is white all over. Such a point comes down to a small tip.
 */
function bluntNeedles(pos: Float32Array, rings: number, segments: number): void {
  const at = (j: number, i: number): number => (j * (segments + 1) + ((i + segments) % segments)) * 3;
  for (let j = 1; j < rings; j++) for (let i = 0; i < segments; i++) {
    const k = at(j, i);
    let top = -Infinity;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (dj || di) top = Math.max(top, pos[at(j + dj, i + di) + 1]!);
    const n = at(j, i + 1), most = top + 0.35 * Math.hypot(pos[n]! - pos[k]!, pos[n + 2]! - pos[k + 2]!);
    if (pos[k + 1]! > most) pos[k + 1] = most;
    if (i === 0) pos[at(j, 0) + segments * 3 + 1] = pos[k + 1]!; // (the seam's second copy)
  }
}

/**
 * The far massif: a real alpine heightfield on an annulus around the viewer with glacial cirques,
 * serrated arêtes, ray-marched cast mountain shadows, couloir snow chutes, valley timberline and
 * layered valley mist. `segments` sets angular resolution; desktop also gets finer rings & octaves.
 */
function rangeOf(seed: number, segments: number, sunDir: THREE.Vector3): THREE.BufferGeometry {
  const detail = segments >= 512;
  const rings = Math.max(28, Math.round(segments / (detail ? 7.2 : 8)));
  const nv = (rings + 1) * (segments + 1);
  const pos = new Float32Array(nv * 3);
  const logRatio = Math.log(R1 / R0);

  for (let j = 0; j <= rings; j++) {
    const r = R0 * Math.pow(R1 / R0, j / rings);
    for (let i = 0; i <= segments; i++) {
      const a = ((i % segments) / segments) * Math.PI * 2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const k = (j * (segments + 1) + i) * 3;
      pos[k] = x;
      pos[k + 1] = massifHeight(seed, x, z);
      pos[k + 2] = z;
    }
  }

  carve(pos, rings, segments, seed % 997, detail ? CUTS : CUTS.slice(0, 2));
  if (!detail) bluntNeedles(pos, rings, segments);

  // Fast O(1) bilinear height lookup directly on the polar height grid for shadow ray-marching.
  const TAU = Math.PI * 2;
  const sampleGrid = (qx: number, qz: number): number => {
    const qr = Math.hypot(qx, qz);
    if (qr <= R0 || qr >= R1) return FLOOR;
    const fj = (Math.log(qr / R0) / logRatio) * rings;
    let fa = (Math.atan2(qz, qx) / TAU) * segments;
    if (fa < 0) fa += segments;
    const j0 = Math.min(rings - 1, Math.max(0, fj | 0));
    const i0 = Math.min(segments - 1, Math.max(0, fa | 0));
    const tj = fj - j0, ti = fa - i0;
    const stride = segments + 1;
    const h00 = pos[(j0 * stride + i0) * 3 + 1]!;
    const h10 = pos[(j0 * stride + i0 + 1) * 3 + 1]!;
    const h01 = pos[((j0 + 1) * stride + i0) * 3 + 1]!;
    const h11 = pos[((j0 + 1) * stride + i0 + 1) * 3 + 1]!;
    return (h00 + (h10 - h00) * ti) * (1 - tj) + (h01 + (h11 - h01) * ti) * tj;
  };

  // Bake per-vertex sun self-shadowing, sky ambient occlusion, and multi-scale couloir/arete curvature.
  const shade = new Float32Array(nv * 3);
  const sx = sunDir.x, sy = sunDir.y, sz = sunDir.z;
  const stride = segments + 1;
  const steps = detail ? 12 : 7;

  for (let j = 0; j <= rings; j++) {
    const jm1 = Math.max(0, j - 1), jp1 = Math.min(rings, j + 1);
    const jm3 = Math.max(0, j - 3), jp3 = Math.min(rings, j + 3);
    for (let i = 0; i <= segments; i++) {
      const ii = i % segments;
      const im1 = (ii - 1 + segments) % segments, ip1 = (ii + 1) % segments;
      const im3 = (ii - 3 + segments) % segments, ip3 = (ii + 3) % segments;
      const idx0 = j * stride + i;
      const x = pos[idx0 * 3]!, y = pos[idx0 * 3 + 1]!, z = pos[idx0 * 3 + 2]!;

      // Multi-scale Laplacian curvature (+ in concave couloirs/cirques, - on sharp convex arêtes).
      const avg1 = 0.25 * (
        pos[(jm1 * stride + ii) * 3 + 1]! + pos[(jp1 * stride + ii) * 3 + 1]! +
        pos[(j * stride + im1) * 3 + 1]! + pos[(j * stride + ip1) * 3 + 1]!
      );
      const avg3 = 0.25 * (
        pos[(jm3 * stride + ii) * 3 + 1]! + pos[(jp3 * stride + ii) * 3 + 1]! +
        pos[(j * stride + im3) * 3 + 1]! + pos[(j * stride + ip3) * 3 + 1]!
      );
      const lap1 = avg1 - y;
      const lap3 = avg3 - y;
      const curv = Math.max(-1.2, Math.min(1.2, lap1 * 0.032 + lap3 * 0.009));
      const ao = Math.max(0.36, Math.min(1, 1 - Math.max(0, lap1 * 0.012 + lap3 * 0.0045)));

      // March toward the low sun to cast crisp macro mountain shadows across valleys and flanks.
      let vis = 1;
      let dist = 85;
      for (let s = 0; s < steps; s++) {
        const qx = x + sx * dist, qz = z + sz * dist;
        const over = sampleGrid(qx, qz) - (y + sy * dist);
        if (over > 0) {
          const v = 1 - over / (22 + dist * 0.055);
          if (v < vis) vis = v;
          if (vis <= 0.04) { vis = 0.04; break; }
        }
        dist *= 1.36;
      }

      shade[idx0 * 3] = Math.max(0, vis);
      shade[idx0 * 3 + 1] = ao;
      shade[idx0 * 3 + 2] = curv;
    }
  }

  const idx = new Uint32Array(rings * segments * 6);
  let n = 0;
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * stride + i, b = a + 1, d = a + stride, e = d + 1;
      idx[n++] = a; idx[n++] = d; idx[n++] = b;
      idx[n++] = b; idx[n++] = d; idx[n++] = e;
    }
  }
  const g0 = new THREE.BufferGeometry();
  g0.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g0.setIndex(new THREE.BufferAttribute(idx, 1));
  g0.computeVertexNormals();
  // Make sure normals point up (winding depends on the ring direction).
  const nrm = g0.getAttribute('normal') as THREE.BufferAttribute;
  if (nrm.getY(0) < 0) for (let v = 0; v < nv; v++) nrm.setXYZ(v, -nrm.getX(v), -nrm.getY(v), -nrm.getZ(v));

  // Real rock: faceted granite towers and buttresses standing on the crests and steep faces. They
  // are appended to this same geometry, so the whole range stays one draw call with one material.
  const sampleVis = (qx: number, qz: number): number => {
    const qr = Math.hypot(qx, qz);
    if (qr <= R0 || qr >= R1) return 1;
    const fj = (Math.log(qr / R0) / logRatio) * rings;
    let fa = (Math.atan2(qz, qx) / TAU) * segments;
    if (fa < 0) fa += segments;
    const j0 = Math.min(rings, Math.max(0, Math.round(fj)));
    const i0 = Math.min(segments, Math.max(0, Math.round(fa)));
    return shade[(j0 * stride + i0) * 3]!;
  };
  const crags = buildCrags(seed + 7, { height: sampleGrid, vis: sampleVis, r0: R0, r1: R1, floor: FLOOR }, detail ? 48000 : 9000, detail);
  const cv = crags.verts;
  const posAll = new Float32Array((nv + cv) * 3), nrmAll = new Float32Array((nv + cv) * 3), shadeAll = new Float32Array((nv + cv) * 3);
  posAll.set(pos);
  posAll.set(crags.pos.subarray(0, cv * 3), nv * 3);
  nrmAll.set(nrm.array as Float32Array);
  nrmAll.set(crags.nrm.subarray(0, cv * 3), nv * 3);
  shadeAll.set(shade);
  shadeAll.set(crags.shade.subarray(0, cv * 3), nv * 3);
  const idxAll = new Uint32Array(idx.length + cv);
  idxAll.set(idx);
  for (let c = 0; c < cv; c++) idxAll[idx.length + c] = nv + c;
  g0.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(posAll, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrmAll, 3));
  g.setAttribute('aShade', new THREE.BufferAttribute(shadeAll, 3));
  g.setIndex(new THREE.BufferAttribute(idxAll, 1));
  return g;
}

/** The range, and later `raise` for its shape: a quarter of a second's work, which nothing else at the start has to wait for. */
export function planBackdrop(seed: number, segments: number, colors: BackdropColors): { mesh: THREE.Mesh; raise(): void } {
  const detail = segments >= 512;
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    // (its triangles are wound to be seen from below; the far sides of the ridges, always hidden from the middle where
    // the viewer stands, only flickered through their own crests)
    side: THREE.BackSide,
    fog: false,
    defines: { OCTAVES: detail ? 5 : 3, GULLIES: detail ? 3 : 2, BUMP: detail ? '72.0' : '48.0', STREAKS: detail ? '0.6' : '0.5' },
    uniforms: {
      uSunDir: { value: colors.sunDir },
      uSunCol: { value: colors.sun },
      uSkyCol: { value: colors.sky },
      uHaze: { value: colors.haze },
      uHazeWarm: { value: colors.hazeWarm },
      uVeil: colors.veil ?? { value: 0 },
    },
  });
  const m = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  m.frustumCulled = false;
  m.renderOrder = -5;
  const { uSunDir, uSunCol, uSkyCol, uHaze, uVeil } = mat.uniforms as Record<string, THREE.IUniform>;
  return {
    mesh: m,
    raise(): void {
      m.geometry = rangeOf(seed, segments, colors.sunDir);
      drawInView(m);
      inFarDepths(m); // (after it: it wraps what drawInView sets)
      m.add(crestSnow(crests(m.geometry.getAttribute('position').array as Float32Array, detail ? 24 : 8, detail ? 0.15 : 0.4), R0, { uSunDir: uSunDir!, uSunCol: uSunCol!, uSkyCol: uSkyCol!, uHaze: uHaze!, uVeil: uVeil!, uTime: colors.time ?? { value: 0 } }));
    },
  };
}

export function makeBackdrop(seed: number, segments: number, colors: BackdropColors): THREE.Mesh {
  const { mesh, raise } = planBackdrop(seed, segments, colors);
  raise();
  return mesh;
}
