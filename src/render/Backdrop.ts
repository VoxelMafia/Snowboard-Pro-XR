import * as THREE from 'three';
import { valueNoise2 } from '../core/Rng';
import { buildCrags } from './RockCrags';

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

const VERT = /* glsl */ `
  attribute vec3 aShade; // x = ray-marched sun visibility, y = sky AO, z = topographic curvature (+gully / -arete)
  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vShade;
  void main() {
    vP = position;
    vN = normal;
    vShade = aShade;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const FRAG = /* glsl */ `
  uniform vec3 uSunDir, uSunCol, uSkyCol, uHaze, uHazeWarm;
  uniform float uVeil;
  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vShade;

  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 x) {
    vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float s = 0.0, a = 0.5, n = 0.0;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int o = 0; o < OCTAVES; o++) {
      s += vn(p) * a;
      n += a;
      p = rot * p * 2.07 + vec2(7.1, 3.7);
      a *= 0.5;
    }
    return s / n;
  }
  float ridged(vec2 p) {
    float s = 0.0, a = 0.5, w = 1.0, n = 0.0;
    mat2 rot = mat2(0.78, 0.62, -0.62, 0.78);
    for (int o = 0; o < OCTAVES; o++) {
      float v = 1.0 - abs(vn(p) * 2.0 - 1.0);
      v = v * v * w;
      w = clamp(v * 1.7, 0.0, 1.0);
      s += v * a;
      n += a;
      p = rot * p * 2.13 + vec2(4.3, 9.2);
      a *= 0.5;
    }
    return s / n;
  }

  void main() {
    vec3 Ng = normalize(vN);
    float d = length(vP);
    vec3 V = vP / d;
    float sunVis = vShade.x;
    float skyAO = vShade.y;
    float curv = vShade.z; // > 0 in concave couloirs/cirques, < 0 on convex aretes/ribs

    // Singularity-free cliff coordinates (never normalizes near-zero horizontal normals on flat aprons).
    float steep = clamp((0.88 - Ng.y) * 2.2, 0.0, 1.0);
    float across = mix(dot(vP.xz, vec2(-0.77, 0.64)), vP.x * Ng.z - vP.z * Ng.x, steep);
    float dip = dot(vP.xz, vec2(0.64, 0.77)) * 0.28 + vP.y;

    // Geological relief: tilted gneiss/granite strata, sharp fracture dihedrals, and avalanche fluting.
    float strata = fbm(vec2(dip * 0.016, dot(vP.xz, vec2(-0.77, 0.64)) * 0.0045));
    float strataFine = vn(vec2(dip * 0.075 + strata * 2.2, across * 0.016));
    float crag = ridged(vP.xz * 0.0052 + strata * 0.35);
    float dihedral = ridged(vec2(across * 0.016 + crag * 0.4, vP.y * 0.0045));
    float flute = ridged(vec2(across * 0.024, vP.y * 0.0032));
    float sastrugi = fbm(vP.xz * 0.011);

    float rockRelief = crag * 0.9 + strata * 0.45 + strataFine * 0.22 + dihedral * 0.65 + flute * 0.45;
    float snowRelief = sastrugi * 0.35 + flute * 0.22;

    // Snow physics:
    // - Gentle & moderate slopes (Ng.y > 0.78) ALWAYS hold deep winter snow (zero floating dark patches on mounds).
    // - Concave gullies & couloirs (curv > 0) trap bright snow ribbons right down steep cliff walls.
    // - Convex aretes & steep granite headwalls (Ng.y < 0.72) shed snow to bare stratified rock.
    float gentle = smoothstep(0.73, 0.83, Ng.y) * 0.26;
    float couloir = clamp(curv * 0.90 + (1.0 - flute) * 0.25 - 0.06, -0.35, 0.68) * (1.0 - smoothstep(0.75, 0.85, Ng.y));
    float ledge = (strataFine - 0.5) * 0.13 * (1.0 - Ng.y);
    float lowApron = 1.0 - smoothstep(-760.0, -320.0, vP.y);
    float hold = Ng.y + gentle + couloir * 0.36 + ledge + (crag - 0.5) * 0.12 * (1.0 - lowApron) + lowApron * 0.10;
    // Break the rock/snow line into ribs, ledges and gullies at the pixel level: a mesh-smooth
    // threshold reads as a soft smear of paint from far away instead of broken stone.
    float edge = ridged(vec2(across * 0.06, vP.y * 0.05) + crag * 1.3) - 0.5;
    hold += edge * 0.16 * (1.0 - smoothstep(0.86, 0.95, Ng.y));
    float snow = smoothstep(0.635, 0.665, hold);

    // Bump normal from blended rock/snow relief (faded slightly at extreme distance to prevent aliasing).
    float relief = mix(rockRelief, snowRelief, snow * 0.84);
    vec3 dpx = dFdx(vP), dpy = dFdy(vP);
    vec3 r1 = cross(dpy, Ng), r2 = cross(Ng, dpx);
    float det = dot(dpx, r1);
    float bumpFade = 1.0 - smoothstep(3200.0, 5800.0, d) * 0.45;
    vec3 grad = sign(det) * (dFdx(relief) * r1 + dFdy(relief) * r2);
    vec3 N = normalize(abs(det) * Ng - grad * (BUMP * mix(1.15, 0.38, snow) * bumpFade));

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
}

/**
 * The far massif: a real alpine heightfield on an annulus around the viewer with glacial cirques,
 * serrated arêtes, ray-marched cast mountain shadows, couloir snow chutes, valley timberline and
 * layered valley mist. `segments` sets angular resolution; desktop also gets finer rings & octaves.
 */
export function makeBackdrop(seed: number, segments: number, colors: BackdropColors): THREE.Mesh {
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
  const sx = colors.sunDir.x, sy = colors.sunDir.y, sz = colors.sunDir.z;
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

  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.DoubleSide,
    fog: false,
    defines: { OCTAVES: detail ? 5 : 3, BUMP: detail ? '72.0' : '48.0' },
    uniforms: {
      uSunDir: { value: colors.sunDir },
      uSunCol: { value: colors.sun },
      uSkyCol: { value: colors.sky },
      uHaze: { value: colors.haze },
      uHazeWarm: { value: colors.hazeWarm },
      uVeil: colors.veil ?? { value: 0 },
    },
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = -5;
  return m;
}
