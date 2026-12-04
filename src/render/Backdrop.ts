import * as THREE from 'three';
import { valueNoise2 } from '../core/Rng';

/** Inner / outer radius of the backdrop annulus around the viewer, metres. */
const R0 = 1500;
const R1 = 5600;
/** Valley floor relative to the viewer's eye, metres. */
const FLOOR = -900;

/** Ridged multifractal in [0, 1]: sharp crests, each octave weighted by the one before (peaks stay rough, valleys smooth). */
function ridgedMF(seed: number, x: number, z: number, octaves: number): number {
  let sum = 0, amp = 1, freq = 1, weight = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    let n = 1 - Math.abs(valueNoise2(seed + o * 101, x * freq, z * freq));
    n *= n * weight;
    weight = Math.min(1, n * 1.6);
    sum += n * amp;
    norm += amp;
    freq *= 2.13;
    amp *= 0.5;
  }
  return sum / norm;
}

const smooth = (t: number): number => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };

/** Height of the far massif at a point relative to the viewer: a snowy apron climbing out of the valley into granite needles. */
function massifHeight(seed: number, x: number, z: number): number {
  const r = Math.hypot(x, z);
  const wx = x + 340 * valueNoise2(seed + 11, x / 1100, z / 1100);
  const wz = z + 340 * valueNoise2(seed + 12, x / 1100, z / 1100);
  const rise = smooth((r - R0) / 1700);
  const far = 0.85 + 0.5 * ((r - R0) / (R1 - R0));
  const big = ridgedMF(seed, wx / 3100, wz / 3100, 5);
  const massif = Math.pow(big, 1.6);
  const spire = ridgedMF(seed + 50, wx / 560, wz / 560, 4);
  const hills = valueNoise2(seed + 21, x / 420, z / 420) * 60 + valueNoise2(seed + 22, x / 150, z / 150) * 18;
  return FLOOR + hills * (0.4 + rise) + rise * far * (200 + 1320 * massif + 520 * spire * (0.12 + massif));
}

const VERT = /* glsl */ `
  varying vec3 vP;
  varying vec3 vN;
  void main() {
    vP = position;
    vN = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const FRAG = /* glsl */ `
  uniform vec3 uSunDir, uSunCol, uSkyCol, uHaze, uHazeWarm;
  varying vec3 vP;
  varying vec3 vN;
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 x) {
    vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int o = 0; o < OCTAVES; o++) { s += vn(p) * a; p = p * 2.03 + 7.1; a *= 0.5; } return s / (1.0 - a * 2.0); }
  void main() {
    vec3 Ng = normalize(vN);
    // Rock relief: tilted strata crossed by fractured crags, and near-vertical fluting down the faces.
    float strata = fbm(vec2(dot(vP.xz, vec2(0.6, 0.8)) * 0.0035 + vP.y * 0.003, vP.y * 0.011 + dot(vP.xz, vec2(-0.8, 0.6)) * 0.0045));
    float crag = fbm(vP.xz * 0.0055 + strata * 0.45);
    float flute = fbm(vec2(vP.x * 0.011 + vP.z * 0.009, vP.y * 0.002));
    float relief = crag + strata * 0.5 + flute * 0.6;
    // Bump the geometric normal with the relief (screen-space derivatives).
    vec3 dpx = dFdx(vP), dpy = dFdy(vP);
    vec3 r1 = cross(dpy, Ng), r2 = cross(Ng, dpx);
    float det = dot(dpx, r1);
    vec3 grad = sign(det) * (dFdx(relief) * r1 + dFdy(relief) * r2);
    vec3 N = normalize(abs(det) * Ng - grad * BUMP);
    // Snow holds on gentle ground and in gullies; steep faces and wind-stripped ribs show granite.
    float hold = Ng.y * 0.55 + N.y * 0.45 + (flute - 0.5) * 0.34 + (crag - 0.5) * 0.22;
    float low = 1.0 - smoothstep(-800.0, -100.0, vP.y);
    float snow = smoothstep(0.60, 0.70, hold + low * 0.16);
    vec3 rock = mix(vec3(0.045, 0.042, 0.045), vec3(0.24, 0.20, 0.17), crag) * (0.55 + 0.9 * strata);
    vec3 albedo = mix(rock, vec3(0.90, 0.93, 0.98), snow);
    // Low sun: summits catch it, the valley sits in the shade of the ranges around it.
    float reach = smoothstep(-700.0, 100.0, vP.y + (crag - 0.5) * 260.0);
    float ndl = max(dot(N, uSunDir), 0.0);
    float wrap = max(dot(N, uSunDir) * 0.5 + 0.5, 0.0);
    vec3 light = uSunCol * (ndl * 1.9 + wrap * wrap * 0.35 * snow) * reach;
    light += uSkyCol * (0.42 + 0.38 * N.y);
    light += vec3(0.10, 0.11, 0.14) * (1.0 - N.y) * 0.6; // bounce off the snowfields below
    vec3 col = albedo * light;
    // Aerial perspective: thin blue haze with distance, a dense layer pooled in the valley, warm toward the sun.
    float d = length(vP);
    vec3 V = vP / d;
    float pool = exp(-max(vP.y - (${FLOOR.toFixed(1)}), 0.0) / 300.0);
    float fog = 1.0 - exp(-d * (0.000045 + 0.00030 * pool));
    float toSun = max(dot(V, uSunDir), 0.0);
    vec3 fogCol = mix(uHaze, uHazeWarm, pow(toSun, 5.0));
    col = mix(col, fogCol, fog);
    col += uSunCol * pow(toSun, 14.0) * 0.22 * (0.4 + fog); // glare veiling the faces under the sun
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
}

/**
 * The far massif: a real heightfield on an annulus around the viewer (so ridges overlap and shade
 * like mountains, not cut-outs), shaded per pixel with granite relief, snow that holds by slope,
 * low-sun lighting and aerial perspective. It follows the viewer, so it sits "at infinity".
 * `segments` is the angular resolution; desktop also gets more noise octaves.
 */
export function makeBackdrop(seed: number, segments: number, colors: BackdropColors): THREE.Mesh {
  const rings = Math.max(24, Math.round(segments / 7));
  const nv = (rings + 1) * (segments + 1);
  const pos = new Float32Array(nv * 3);
  for (let j = 0; j <= rings; j++) {
    const r = R0 * Math.pow(R1 / R0, j / rings);
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const k = (j * (segments + 1) + i) * 3;
      pos[k] = x;
      pos[k + 1] = massifHeight(seed, x, z);
      pos[k + 2] = z;
    }
  }
  const idx = new Uint32Array(rings * segments * 6);
  let n = 0;
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * (segments + 1) + i, b = a + 1, d = a + segments + 1, e = d + 1;
      idx[n++] = a; idx[n++] = d; idx[n++] = b;
      idx[n++] = b; idx[n++] = d; idx[n++] = e;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  // Make sure normals point up (winding depends on the ring direction).
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  if (nrm.getY(0) < 0) for (let v = 0; v < nv; v++) nrm.setXYZ(v, -nrm.getX(v), -nrm.getY(v), -nrm.getZ(v));
  const detail = segments >= 512;
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.DoubleSide,
    fog: false,
    defines: { OCTAVES: detail ? 4 : 3, BUMP: detail ? '60.0' : '45.0' },
    uniforms: {
      uSunDir: { value: colors.sunDir },
      uSunCol: { value: colors.sun },
      uSkyCol: { value: colors.sky },
      uHaze: { value: colors.haze },
      uHazeWarm: { value: colors.hazeWarm },
    },
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = -5;
  return m;
}
