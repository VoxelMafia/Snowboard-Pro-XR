import * as THREE from 'three';
import { Rng } from '../core/Rng';
import { SUN_DIR } from './Environment';
import type { TrailMap } from './TrailMap';
import type { BestTrack } from './BestTrack';

/** Corduroy groomer bump texture: fine ridges across the lateral axis plus micro-grain. Generated once. */
function corduroyTexture(seed: number): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const rng = new Rng(seed);
  const ridges = 32; // per texture tile across u
  for (let y = 0; y < size; y++) {
    // Subtle groomer pass seam every 16 ridges (cat track pass edge).
    const passSeam = y % 128 === 0 ? 0.08 : 0;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * ridges;
      const comb = Math.pow(0.5 + 0.5 * Math.cos(u * Math.PI * 2), 2.6);
      const trackSeam = Math.exp(-Math.pow(((x % 128) - 64) / 3.0, 2)) * 0.14;
      const grain = rng.next() * 0.30;
      const v = Math.min(255, Math.round((comb * 0.72 + trackSeam + passSeam + grain) * 255));
      const k = (y * size + x) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = v;
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** Desktop gets per-pixel multi-scale snow & 3D rock relief normals; Quest keeps sparkle + tint + albedo strata. */
let snowDetail = true;
/** Board-track height map shared by every snow material; bind before terrain is built. */
let trail: TrailMap['uniforms'] | null = null;
export function bindTrailMap(map: TrailMap): void {
  trail = map.uniforms;
}

/** The best run's old track (BestTrack); bind before terrain is built. */
let best: BestTrack['uniforms'] | null = null;
export function bindBestTrack(track: BestTrack): void {
  best = track.uniforms;
}

export function setSnowDetail(on: boolean): void {
  snowDetail = on;
}

const NOISE_GLSL = /* glsl */ `
  varying float vPiste;
  varying float vRock;
  varying vec2 vRelief; // x = concavity (+gully / -crest), y = wind/ridge exposure [0..1]
  varying vec3 vSnowWorld;
  varying vec3 vWorldGeoN;
  varying vec2 vSnowSL;
  uniform vec3 uSnowSun;
  #ifdef SNOW_HOLE
  uniform vec4 uSnowHole;
  #endif
  #ifdef SNOW_TRAILS
  uniform sampler2D uTrailMap;
  uniform vec2 uTrailCenter;
  uniform float uTrailSize;
  uniform vec4 uTrailPatch;
  // x = height (berm - groove), y = sluff (rough thrown snow).
  vec2 trailT(vec2 w) {
    vec2 uv = (w - uTrailCenter) / uTrailSize + 0.5;
    vec3 t = texture2D(uTrailMap, uv).rgb;
    float inside = step(0.0, uv.x) * step(0.0, uv.y) * step(uv.x, 1.0) * step(uv.y, 1.0);
    return vec2(t.g - t.r, t.b) * inside;
  }
  float trailH(vec2 w) { return trailT(w).x; }
  #endif
  #ifdef SNOW_BEST
  uniform highp sampler2D uBestLine;
  uniform vec3 uBestWin;
  // The best run's line at slope position sl: x = signed metres across from its middle, y = how far
  // the line runs sideways per metre down, z = 1 where it lies in the snow (0 in its jumps), w = 1 where there is a line at all.
  vec4 bestLine(vec2 sl) {
    float f = (sl.y - uBestWin.x) * uBestWin.y;
    if (f < 0.0 || f >= uBestWin.z - 1.0) return vec4(0.0);
    int i = int(f);
    vec2 a = texelFetch(uBestLine, ivec2(i, 0), 0).xy, b = texelFetch(uBestLine, ivec2(i + 1, 0), 0).xy;
    float m = (b.x - a.x) * uBestWin.y;
    return vec4((sl.x - mix(a.x, b.x, fract(f))) / sqrt(1.0 + m * m), m, mix(a.y, b.y, fract(f)), 1.0);
  }
  // Cross-section of a half-filled board track: a round trough with low, slumped rims. x in half widths.
  float bestProfile(float x) {
    x = abs(x);
    return 0.28 * smoothstep(0.75, 1.15, x) * (1.0 - smoothstep(1.2, 1.9, x)) - (1.0 - smoothstep(0.35, 1.0, x));
  }
  #endif
  float snowHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  vec3 snowHash3(vec3 p) { return vec3(snowHash(p), snowHash(p + 19.19), snowHash(p + 47.47)); }
  float snowNoise(vec2 x) {
    vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    float a = snowHash(vec3(i, 0.0)), b = snowHash(vec3(i + vec2(1, 0), 0.0));
    float c = snowHash(vec3(i + vec2(0, 1), 0.0)), d = snowHash(vec3(i + vec2(1, 1), 0.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  // Rotated multi-scale wind-drift & sastrugi heightfield (avoids grid-axis artifacts).
  float snowDriftField(vec2 p) {
    vec2 q = mat2(0.92, 0.39, -0.39, 0.92) * p;
    float d1 = snowNoise(q * vec2(0.22, 0.085));
    vec2 q2 = mat2(0.80, -0.60, 0.60, 0.80) * q;
    float d2 = 1.0 - abs(snowNoise(q2 * vec2(0.58, 0.21) + 3.7) * 2.0 - 1.0);
    float d3 = snowNoise(p * 1.45 + 9.1);
    return d1 + 0.48 * d2 * d2 + 0.20 * d3;
  }
  // Macro snow pillows, wind-ribs & avalanche sluff flutes visible across mid/far mountain faces.
  float snowMacroField(vec2 p) {
    vec2 q = mat2(0.88, 0.47, -0.47, 0.88) * p;
    float a = snowNoise(q * vec2(0.055, 0.018));
    float b = 1.0 - abs(snowNoise(q * vec2(0.12, 0.036) + 5.2) * 2.0 - 1.0);
    return a * 0.65 + b * b * 0.35;
  }
  // Lived-in glacier groomer tracks: overlapping ski & snowboard carve arcs sweeping down the fall line + scraped snow clods (Reels 04, 07, 08).
  float pisteTrackField(vec2 sl, vec2 w) {
    // sl.x = lateral, sl.y = downhill s (scaled by uv * 4.0 in vertex shader).
    float waveA = sin(sl.y * 0.28 + 2.1) * 1.6;
    float waveB = cos(sl.y * 0.19 - 1.4) * 2.3;
    float g1 = 1.0 - smoothstep(0.0, 0.22, abs(fract((sl.x + waveA) * 0.85) - 0.5));
    float g2 = 1.0 - smoothstep(0.0, 0.18, abs(fract((sl.x * 1.18 - waveB) * 0.72 + 0.37) - 0.5));
    float g3 = 1.0 - smoothstep(0.0, 0.15, abs(fract((sl.x * 0.62 + sin(sl.y * 0.41) * 0.9) * 1.35) - 0.5));
    float clods = snowNoise(w * 5.8) * 0.55 + snowNoise(w * 14.5) * 0.45;
    float grooves = max(g1, max(g2 * 0.85, g3 * 0.7));
    return -grooves * 0.55 + grooves * smoothstep(0.58, 0.88, clods) * 0.38 + (clods - 0.5) * 0.16;
  }
  // Old tracks: lines other riders left before the last snowfall, half filled in. One wandering
  // line per lane of the slope, present on about half of the lanes, starting and ending softly.
  // sl = (lateral, downhill) in metres. Returns 0..1 inside the trough.
  float oldTrack(vec2 sl, float lane, float wave, float key) {
    float i = floor(sl.x / lane);
    float along = sl.y / 190.0 + snowHash(vec3(i, key, 3.0));
    float pick = snowHash(vec3(i, floor(along), key));
    float amp = lane * 0.34;
    float ph = sl.y * wave + pick * 40.0;
    float d = abs(sl.x - (i + 0.5) * lane - amp * sin(ph)) / sqrt(1.0 + pow(amp * wave * cos(ph), 2.0));
    float f = fract(along);
    return (1.0 - smoothstep(0.05, 0.21, d)) * smoothstep(0.0, 0.1, f) * (1.0 - smoothstep(0.9, 1.0, f)) * step(pick, 0.5);
  }
  // Wind crust: the surface height in metres, in slope coordinates so it never moves under the rider.
  // Wind-packed plates with a crisp downwind scarp, broken chunks between them, and the old tracks.
  // fine (0..1) adds the fist-sized chunks, only worth their cost close to the eye.
  // oldAmt (0..1) lets the old tracks go near the best run's own line, so that one is never mistaken.
  float crustField(vec2 sl, float fine, float oldAmt) {
    vec2 q = mat2(0.94, 0.34, -0.34, 0.94) * sl;
    float n = snowNoise(q * vec2(0.85, 1.75));
    float h = smoothstep(0.45, 0.53, n) * 0.075 + n * 0.008;
    if (fine > 0.0) h += (snowNoise(q * vec2(3.1, 5.3) + 7.3) - 0.5) * 0.09 * fine * smoothstep(0.3, 0.55, n);
    float t = max(oldTrack(sl, 15.0, 0.21, 1.0), oldTrack(sl + vec2(6.3, 0.0), 23.0, 0.13, 2.0)) * oldAmt;
    return h * (1.0 - t) - t * 0.085;
  }
  // True 3D stratified alpine rock relief (no vertical cliff stretching).
  float rockRelief3D(vec3 rp) {
    float dip = dot(rp.xz, vec2(0.62, 0.78)) * 0.34 + rp.y;
    float strike = dot(rp.xz, vec2(-0.78, 0.62));
    float strata = snowNoise(vec2(dip * 1.05, strike * 0.16));
    float ledges = snowNoise(vec2(dip * 3.4 + strata * 1.8, strike * 0.45));
    float joints = 1.0 - abs(snowNoise(vec2(strike * 0.85 + strata * 0.9, rp.y * 0.38)) * 2.0 - 1.0);
    float crags = snowNoise(vec2(strike * 2.4 + rp.x * 1.3, rp.y * 1.9 + rp.z * 0.9));
    return strata * 0.38 + ledges * 0.28 + joints * joints * 0.42 + crags * 0.22;
  }
`;

/**
 * Alpine snow & stratified rock material:
 * - corduroy bump masked per vertex (aPiste = 1 groomed, 0 off-piste),
 * - true 3D stratified granite/gneiss cliffs with fracture dihedrals, snow-filled ledges & scree aprons,
 * - multi-scale sastrugi, wind-drifts & macro avalanche fluting from 5 cm to 1.5 km,
 * - wind-glazed alpine ice sheen on exposed crests vs warm subsurface scatter on sheltered powder,
 * - dual-tier crystal sun glints.
 */
/** `hole` (sMin, sMax, lMin, lMax in slope coordinates): pixels inside are not drawn. A coarse far ring uses it to cut out the patch the fine near ring covers. */
/** Vertex-stage copy of the trail lookup: the powder patch sinks its vertices into the cut track. */
const TRAIL_VERTEX_GLSL = /* glsl */ `
  uniform sampler2D uTrailMap;
  uniform vec2 uTrailCenter;
  uniform float uTrailSize;
  uniform vec4 uTrailPatch;
  float trailHV(vec2 w) {
    vec2 uv = (w - uTrailCenter) / uTrailSize + 0.5;
    vec2 t = texture2D(uTrailMap, uv).rg;
    float inside = step(0.0, uv.x) * step(0.0, uv.y) * step(uv.x, 1.0) * step(uv.y, 1.0);
    return (t.g - t.r) * inside;
  }`;

/**
 * `patch`: the dense mesh PowderPatch lays over the terrain around the rider. It shades exactly
 * like the terrain but its vertices really sink into the board's track.
 */
export function createSnowMaterial(seed: number, hole?: THREE.Vector4, patch = false): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0,
    bumpMap: corduroyTexture(seed),
    bumpScale: 0.65,
    vertexColors: true,
  });
  const detail = snowDetail;
  const trails = trail !== null;
  const old = best;
  mat.customProgramCacheKey = () => `snow-v4-${detail ? 1 : 0}-${trails ? 1 : 0}-${hole ? 1 : 0}-${patch ? 1 : 0}-${old ? 1 : 0}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowSun = { value: SUN_DIR };
    if (hole) {
      shader.uniforms.uSnowHole = { value: hole };
      shader.defines = { ...(shader.defines ?? {}), SNOW_HOLE: '' };
    }
    const tr = trail;
    if (tr) {
      Object.assign(shader.uniforms, tr);
      shader.defines = { ...(shader.defines ?? {}), SNOW_TRAILS: '' };
    }
    if (old) {
      Object.assign(shader.uniforms, old);
      shader.defines = { ...(shader.defines ?? {}), SNOW_BEST: '' };
    }
    if (detail) shader.defines = { ...(shader.defines ?? {}), SNOW_DETAIL: '' };
    const sink = patch && tr !== null;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aPiste;\nattribute float aRock;\nattribute vec2 aRelief;\nvarying float vPiste;\nvarying float vRock;\nvarying vec2 vRelief;\nvarying vec3 vSnowWorld;\nvarying vec3 vWorldGeoN;\nvarying vec2 vSnowSL;' + (sink ? TRAIL_VERTEX_GLSL : ''),
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvPiste = aPiste;\nvRock = aRock;\nvRelief = aRelief;\nvSnowSL = uv * 4.0;\n' +
          (sink
            ? // The trench is real here: full depth around the rider, fading out before the patch ends.
              'vec2 sinkXZ = (modelMatrix * vec4(transformed, 1.0)).xz;\nfloat sinkY = trailHV(sinkXZ) * mix(0.3, 0.05, aPiste) * (1.0 - clamp(aRock * 2.5, 0.0, 1.0)) * (1.0 - smoothstep(uTrailPatch.z, uTrailPatch.w, length(sinkXZ - uTrailPatch.xy)));\ntransformed.y += sinkY;\n'
            : '') +
          'vSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWorldGeoN = normalize(mat3(modelMatrix) * objectNormal);',
      );
    // The terrain above casts into the sun's shadow map, so a floor sunk below it would read as
    // fully shadowed. Shadows are looked up at the old surface; the trench shades itself (trailShade).
    if (sink) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\n#ifdef USE_SHADOWMAP\nworldPosition.y -= sinkY;\n#endif',
      );
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + NOISE_GLSL)
      .replace(
        '#include <bumpmap_pars_fragment>',
        THREE.ShaderChunk.bumpmap_pars_fragment.replace(/bumpScale \* texture2D/g, 'bumpScale * vPiste * texture2D'),
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        #ifdef SNOW_HOLE
        if (vSnowSL.y > uSnowHole.x && vSnowSL.y < uSnowHole.y && vSnowSL.x > uSnowHole.z && vSnowSL.x < uSnowHole.w) discard;
        #endif
        float snowRelief = 0.0; // fine surface height in metres, lit in the normal stage
        float rockAmt = 0.0;
        float rockCrag = 0.5;
        float rockStrata = 0.5;
        float rockCrevice = 0.0;
        float screeAmt = 0.0;
        float iceGlaze = smoothstep(0.78, 0.98, vRelief.y) * (1.0 - vPiste) * clamp(-vRelief.x * 0.45 + 0.45, 0.0, 1.0);
        #ifndef SNOW_DETAIL
        {
          // The headset has no per-pixel snow relief, and a slope of one flat colour gives the eye
          // nothing to read speed or steepness from. So the wind's work is painted into the colour:
          // metre-wide ripples that stream past close by, and broad drifts that shape the face ahead.
          float dq = length(cameraPosition - vSnowWorld);
          vec2 wq = mat2(0.94, 0.34, -0.34, 0.94) * vSnowWorld.xz;
          float ripple = snowNoise(wq * vec2(0.5, 1.8)) - 0.5;
          float drift = snowNoise(vSnowWorld.xz * 0.12 + 4.3) - 0.5;
          float shadeQ = ripple * 0.06 * (1.0 - smoothstep(22.0, 65.0, dq)) + drift * 0.10 * (1.0 - smoothstep(140.0, 420.0, dq));
          shadeQ *= 1.0 - vPiste;
          diffuseColor.rgb *= 0.9 + shadeQ * 5.0;
          diffuseColor.b += max(-shadeQ, 0.0) * 0.5; // the hollows lean toward sky blue
        }
        #endif
        // Wind crust and old tracks, lit by the low sun: the surface is read once here and once a
        // hand's width toward the sun. Where the snow rises toward the sun this pixel turns away
        // from it and falls into shade (blue); where it drops away, this pixel faces the sun (warm).
        // A sun this low makes a few centimetres of relief read from across the slope.
        // Same code on desktop and headset, so both show the same snow.
        float crustShade = 0.0;
        #ifdef SNOW_BEST
        vec4 bl = bestLine(vSnowSL);
        #endif
        float crustLit = 0.0;
        {
          float dc = length(cameraPosition - vSnowWorld);
          float fadeC = (1.0 - vPiste) * (1.0 - clamp(abs(vRock) * 3.0, 0.0, 1.0)) * (1.0 - smoothstep(28.0, 75.0, dc));
          if (fadeC > 0.01) {
            // The step grows with distance so the shadow never gets thinner than a pixel.
            float stepM = 0.16 + dc * 0.006;
            vec2 dW = normalize(uSnowSun.xz) * stepM;
            // The same step in slope coordinates, from how both coordinates change across the screen.
            vec2 wx = dFdx(vSnowWorld.xz), wy = dFdy(vSnowWorld.xz);
            float det = wx.x * wy.y - wx.y * wy.x;
            vec2 dS = dW;
            if (abs(det) > 1e-12) {
              vec2 ab = vec2(dW.x * wy.y - dW.y * wy.x, wx.x * dW.y - wx.y * dW.x) / det;
              dS = ab.x * dFdx(vSnowSL) + ab.y * dFdy(vSnowSL);
              dS *= stepM / max(length(dS), 1e-5);
            }
            float fine = 1.0 - smoothstep(14.0, 30.0, dc);
            float oldAmt = 1.0;
            #ifdef SNOW_BEST
            if (bl.w > 0.5) oldAmt = smoothstep(12.0, 30.0, abs(bl.x));
            #endif
            float h0 = crustField(vSnowSL, fine, oldAmt);
            float h1 = crustField(vSnowSL + dS, fine, oldAmt);
            // How far the sun's ray climbs over one step, on this slope (a face turned to the sun has short shadows).
            float ndl = clamp(dot(normalize(vWorldGeoN), uSnowSun), 0.13, 0.9);
            float rise = stepM * ndl / sqrt(1.0 - ndl * ndl);
            // Sunlight on the tilted surface relative to the smooth slope: 0 in the lee, 1 unchanged, above 1 facing the sun.
            float rel = 1.0 - (h1 - h0) / rise;
            crustShade = smoothstep(0.0, 0.6, 1.0 - rel) * fadeC;
            crustLit = clamp((rel - 1.0) * 2.0, 0.0, 1.0) * fadeC;
          }
        }

        float bestCut = 0.0;
        #ifdef SNOW_BEST
        {
          // The best run's track, lit the same way but readable much further down the hill: past
          // the distance where it would be thinner than a pixel or two it is drawn wider, softly.
          float db = length(cameraPosition - vSnowWorld);
          float hw = max(0.28, db * 0.0032);
          float fadeB = bl.z * (1.0 - clamp(abs(vRock) * 3.0, 0.0, 1.0)) * (1.0 - smoothstep(220.0, 420.0, db));
          if (fadeB > 0.01 && abs(bl.x) < hw * 3.0) {
            // Blown-in snow fills it unevenly.
            fadeB *= 0.8 + 0.2 * smoothstep(0.25, 0.6, snowNoise(vec2(vSnowSL.y * 0.3, 7.0)));
            float stepB = hw * 0.7;
            // The fall line runs straight down -z with lateral +x, so this is the way across the track.
            float toward = dot(normalize(vec2(1.0, bl.y)), normalize(uSnowSun.xz));
            float x0 = bl.x / hw, x1 = x0 + toward * 0.7;
            float ndl = clamp(dot(normalize(vWorldGeoN), uSnowSun), 0.13, 0.9);
            float rise = stepB * ndl / sqrt(1.0 - ndl * ndl);
            float relB = 1.0 - (bestProfile(x1) - bestProfile(x0)) * hw * mix(0.8, 0.45, vPiste) / rise;
            crustShade = max(crustShade, smoothstep(0.0, 0.6, 1.0 - relB) * fadeB);
            bestCut = max(-bestProfile(x0), 0.0) * fadeB;
            // Only the rims catch the sun: the packed floor has to stay darker than the snow from every side.
            crustLit = max(crustLit, clamp((relB - 1.0) * 2.0, 0.0, 1.0) * fadeB) * (1.0 - bestCut);
          }
        }
        #endif

        // Frost-shattered scree / talus grit below cliffs and along wind-stripped rocky ribs.
        if (vRock > 0.001 || vRelief.y > 0.72) {
          vec3 rp = vSnowWorld;
          float dip = dot(rp.xz, vec2(0.62, 0.78)) * 0.34 + rp.y;
          float strike = dot(rp.xz, vec2(-0.78, 0.62));
          rockStrata = snowNoise(vec2(dip * 1.05, strike * 0.16));
          float ledges = snowNoise(vec2(dip * 3.4 + rockStrata * 1.8, strike * 0.45));
          float joints = 1.0 - abs(snowNoise(vec2(strike * 0.85 + rockStrata * 0.9, rp.y * 0.38)) * 2.0 - 1.0);
          float micro = snowNoise(vec2(strike * 6.5 + rp.x * 3.1, rp.y * 5.8 + rp.z * 2.7));
          rockCrag = ledges * 0.42 + joints * joints * 0.36 + micro * 0.22;
          rockCrevice = smoothstep(0.55, 0.92, 1.0 - joints);

          // Snow clings in concave chutes (vRelief.x > 0) and on horizontal strata micro-ledges,
          // while convex rock ribs and steep faces shed down to bare stratified stone.
          float ledgeSnow = smoothstep(0.66, 0.88, ledges) * 0.26 * smoothstep(0.25, 0.68, vWorldGeoN.y);
          float rockSignal = vRock + (rockCrag - 0.48) * 0.62 - ledgeSnow - clamp(vRelief.x, -0.35, 0.45) * 0.24;
          rockAmt = smoothstep(0.34, 0.58, rockSignal);

          // Loose dark scree stones scattered along the snow-rock apron and wind-scoured crests.
          float pebble = snowNoise(rp.xz * 4.2 + rp.y * 1.3) * 0.65 + micro * 0.35;
          float apron = smoothstep(0.08, 0.48, vRock) * (1.0 - rockAmt) + smoothstep(0.90, 0.995, vRelief.y) * 0.18 * (1.0 - vPiste);
          screeAmt = smoothstep(0.76, 0.91, pebble) * clamp(apron, 0.0, 1.0);

          // Stratified alpine rock palette: dark wet gneiss in fissures, cold blue-slate, warm iron-stained feldspar & quartz flecks.
          vec3 darkSlate = vec3(0.036, 0.039, 0.047);
          vec3 coldGranite = vec3(0.145, 0.152, 0.168);
          vec3 warmOchre = vec3(0.235, 0.192, 0.156);
          vec3 granite = mix(darkSlate, coldGranite, smoothstep(0.18, 0.78, rockCrag));
          granite = mix(granite, warmOchre, smoothstep(0.48, 0.86, rockStrata) * 0.62);
          granite *= (0.52 + 0.78 * ledges) * (1.0 - 0.38 * rockCrevice);
          granite += vec3(0.06, 0.062, 0.065) * smoothstep(0.78, 0.95, micro) * (1.0 - rockCrevice); // quartz mineral flecks

          diffuseColor.rgb = mix(diffuseColor.rgb, granite * 0.92, screeAmt * 0.82);
          diffuseColor.rgb = mix(diffuseColor.rgb, granite, rockAmt);
        }
        // Glacier ice (aRock -1..0): serac faces and crevasse walls, banded blue ice, glossy.
        // Open water (aRock -2..-1): a dark mountain pond mirroring the sky, rimmed with ice.
        float waterAmt = smoothstep(1.25, 1.75, -vRock);
        if (vRock < -0.001) {
          float iceAmt = smoothstep(0.1, 0.55, -vRock) * (1.0 - waterAmt);
          vec3 ip = vSnowWorld;
          float bands = snowNoise(vec2(ip.y * 1.4 + snowNoise(ip.xz * 0.12) * 2.2, dot(ip.xz, vec2(0.6, 0.8)) * 0.07));
          vec3 iceCol = mix(vec3(0.20, 0.50, 0.66), vec3(0.58, 0.84, 0.94), bands);
          diffuseColor.rgb = mix(diffuseColor.rgb, iceCol, iceAmt);
          float ripple = snowNoise(ip.xz * 0.9 + vec2(ip.x * 0.13, 0.0)) * 0.5 + snowNoise(ip.xz * 2.7) * 0.5;
          vec3 waterCol = mix(vec3(0.03, 0.10, 0.13), vec3(0.08, 0.22, 0.27), ripple);
          diffuseColor.rgb = mix(diffuseColor.rgb, waterCol, waterAmt);
          iceGlaze = max(iceGlaze, max(iceAmt, waterAmt));
        }
        // Wind-glazed alpine crust / blue ice tint on exposed ridges.
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.89, 0.95, 1.03), iceGlaze * (1.0 - rockAmt) * 0.55);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        {
          // Physical roughness: velvety powder (0.86), packed corduroy (0.68), wind-glazed ice (0.34), crystalline rock facets (0.56..0.92).
          float snowRough = mix(0.94, 0.68, vPiste);
          snowRough = mix(snowRough, 0.34, iceGlaze);
          float rockRough = mix(0.58, 0.93, rockCrevice * 0.65 + (1.0 - rockCrag) * 0.35);
          roughnessFactor = mix(snowRough, rockRough, max(rockAmt, screeAmt * 0.6));
          roughnessFactor = mix(roughnessFactor, 0.08, waterAmt); // still water: a mirror
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        float trailCut = 0.0;
        float trailShade = 0.0;
        #ifdef SNOW_TRAILS
        {
          // Board tracks: a soft trough up to ~30 cm deep in powder, a few cm on corduroy.
          float depthM = mix(0.3, 0.05, vPiste) * (1.0 - rockAmt);
          float e = uTrailSize / 512.0;
          vec2 t0 = trailT(vSnowWorld.xz);
          float h0 = t0.x;
          float hx = trailH(vSnowWorld.xz + vec2(e, 0.0));
          float hz = trailH(vSnowWorld.xz + vec2(0.0, e));
          vec3 gw = vec3(hx - h0, 0.0, hz - h0) / e * depthM;
          normal = normalize(normal - (viewMatrix * vec4(gw, 0.0)).xyz);
          trailCut = max(-h0, 0.0) * mix(1.0, 0.4, vPiste) * (1.0 - rockAmt);
          // The low sun cannot reach the trench floor behind its sunward wall: one more read toward
          // the sun tells whether the snow there stands above the ray.
          vec2 sunXZ = uSnowSun.xz / max(length(uSnowSun.xz), 1e-3);
          float sunRise = uSnowSun.y / max(length(uSnowSun.xz), 1e-3) * 0.3;
          float hs = trailH(vSnowWorld.xz + sunXZ * 0.3);
          trailShade = smoothstep(-0.02, 0.14, (hs - h0) * depthM - sunRise);
          // Sluff lies in fist-sized clumps; the planed floor of the track is smooth.
          float clump = snowNoise(vSnowWorld.xz * 6.0) * 0.6 + snowNoise(vSnowWorld.xz * 15.0 + 3.7) * 0.4;
          float nearT = 1.0 - smoothstep(25.0, 60.0, length(cameraPosition - vSnowWorld));
          snowRelief = snowRelief * (1.0 - min(1.0, trailCut * 3.0)) + smoothstep(0.35, 0.7, clump) * 0.11 * t0.y * nearT * (1.0 - rockAmt);
          diffuseColor.rgb *= 1.0 - 0.10 * t0.y * (1.0 - smoothstep(0.3, 0.6, clump)) * nearT;
        }
        #endif
        #ifdef USE_BUMPMAP
        normal = perturbNormalArb(-vViewPosition, normal, vec2(dFdx(snowRelief), dFdy(snowRelief)), faceDirection);
        #endif
        #ifdef SNOW_DETAIL
        {
          vec2 w = vSnowWorld.xz;
          float camD = length(cameraPosition - vSnowWorld);
          float snowMask = 1.0 - rockAmt;

          // 1. Fine powder grain & wind ripples (0..65 m).
          float fadeNear = (1.0 - vPiste) * snowMask * (1.0 - smoothstep(16.0, 68.0, camD));
          vec3 gw = vec3(0.0);
          if (fadeNear > 0.005) {
            float e = 0.05;
            vec2 wr = mat2(0.94, 0.34, -0.34, 0.94) * w;
            float r0 = snowNoise(wr * vec2(0.95, 3.3)) + 0.38 * snowNoise(w * 9.5);
            float rx = snowNoise((wr + vec2(0.94 * e, -0.34 * e)) * vec2(0.95, 3.3)) + 0.38 * snowNoise((w + vec2(e, 0.0)) * 9.5);
            float rz = snowNoise((wr + vec2(0.34 * e, 0.94 * e)) * vec2(0.95, 3.3)) + 0.38 * snowNoise((w + vec2(0.0, e)) * 9.5);
            gw += vec3(rx - r0, 0.0, rz - r0) / e * 0.035 * fadeNear;
          }

          // 1b. Crisscrossing ski/board carve grooves & crumbly snow clods on groomed pistes (0..52 m).
          float fadePiste = vPiste * snowMask * (1.0 - smoothstep(14.0, 52.0, camD));
          if (fadePiste > 0.01) {
            float ep = 0.06;
            float p0 = pisteTrackField(vSnowSL, w);
            float px = pisteTrackField(vSnowSL + vec2(ep * 0.25, 0.0), w + vec2(ep, 0.0));
            float pz = pisteTrackField(vSnowSL + vec2(0.0, ep * 0.25), w + vec2(0.0, ep));
            gw += vec3(px - p0, 0.0, pz - p0) / ep * 0.075 * fadePiste;
          }

          // 2. Mid-scale wind-sculpted sastrugi & snow dunes (0..480 m), sharper on wind-scoured ridges.
          float fadeMid = snowMask * (1.0 - smoothstep(160.0, 480.0, camD));
          if (fadeMid > 0.005) {
            float e2 = 0.42;
            float d0 = snowDriftField(w);
            float dx = snowDriftField(w + vec2(e2, 0.0));
            float dz = snowDriftField(w + vec2(0.0, e2));
            float strength = mix(0.16 + 0.06 * vRelief.y, 0.06, vPiste);
            gw += vec3(dx - d0, 0.0, dz - d0) / e2 * strength * fadeMid;
          }

          // 3. Macro snow pillows & avalanche sluff fluting on mid/far mountain faces (25..1700 m).
          float fadeFar = snowMask * (1.0 - vPiste) * smoothstep(18.0, 95.0, camD) * (1.0 - smoothstep(900.0, 1800.0, camD));
          if (fadeFar > 0.005) {
            float e3 = 2.4;
            float m0 = snowMacroField(w);
            float mx = snowMacroField(w + vec2(e3, 0.0));
            float mz = snowMacroField(w + vec2(0.0, e3));
            gw += vec3(mx - m0, 0.0, mz - m0) / e3 * 0.75 * fadeFar;
          }

          // 4. True 3D chiseled rock relief on cliffs & outcrops (never stretches vertically, visible near & mid-far).
          float rockFade = max(rockAmt, screeAmt * 0.5) * (1.0 - smoothstep(180.0, 650.0, camD));
          if (rockFade > 0.005) {
            float er = mix(0.14, 0.65, smoothstep(20.0, 260.0, camD));
            vec3 rp = vSnowWorld;
            float h0 = rockRelief3D(rp);
            vec3 rg = vec3(
              rockRelief3D(rp + vec3(er, 0.0, 0.0)) - h0,
              rockRelief3D(rp + vec3(0.0, er, 0.0)) - h0,
              rockRelief3D(rp + vec3(0.0, 0.0, er)) - h0
            ) / er;
            // Project gradient onto the surface tangent plane so steep rock faces get crisp 3D ledges & dihedrals.
            rg -= vWorldGeoN * dot(rg, vWorldGeoN);
            gw += rg * 0.85 * rockFade;
          }

          normal = normalize(normal - (viewMatrix * vec4(gw, 0.0)).xyz);
          // Extra crisp micro-facet bevels on nearby rock crags.
          normal = normalize(normal - vec3(dFdx(rockCrag), dFdy(rockCrag), 0.0) * rockAmt * 2.8 * (1.0 - smoothstep(35.0, 120.0, camD)));
        }
        #endif`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          vec3 V = normalize(cameraPosition - vSnowWorld);
          vec3 Nw = inverseTransformDirection(normal, viewMatrix);
          float ndv = max(dot(Nw, V), 0.0);
          // How much direct sun reaches this pixel (falls to 0 in cast shadows).
          float sunlit = smoothstep(0.01, 0.12, dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114)));
          // Wind crust and old tracks: the lee of every scarp is a small cast shadow (blue, and none
          // of the sun's glow or glitter below reaches it); faces turned to the sun get a warm lift.
          float crustS = crustShade * (1.0 - min(1.0, trailCut * 3.0)) * (1.0 - rockAmt);
          outgoingLight *= mix(vec3(1.0), vec3(0.40, 0.53, 0.90), crustS * sunlit * 0.85);
          outgoingLight *= 1.0 + vec3(0.30, 0.24, 0.15) * crustLit * sunlit * (1.0 - rockAmt);
          sunlit *= 1.0 - crustS;
          // Shade: cool the ambient-only snow toward crisp alpine sky blue, lift grazing edges (subsurface).
          outgoingLight *= mix(vec3(0.94, 0.97, 1.04), vec3(1.0), sunlit);
          float fres = pow(1.0 - ndv, 4.0);
          outgoingLight += vec3(0.045, 0.085, 0.145) * fres * (1.0 - 0.5 * sunlit) * (1.0 - rockAmt * 0.7);
          // Open water mirrors the sky, more so the flatter you look across it (Fresnel).
          outgoingLight = mix(outgoingLight, vec3(0.46, 0.62, 0.78), waterAmt * (0.1 + 0.65 * pow(1.0 - ndv, 3.0)));
          // Fluffy powder: light scatters inside the top layer, glowing warm gold toward the low sun
          // with a soft velvet rim at grazing angles (corduroy and bare rock stay crisp).
          float fluff = (1.0 - vPiste) * (1.0 - rockAmt) * (1.0 - iceGlaze * 0.65);
          float toSun = pow(max(dot(-V, uSnowSun), 0.0), 3.0);
          outgoingLight += vec3(1.0, 0.74, 0.42) * toSun * sunlit * (0.09 + 0.23 * fluff) * (0.35 + 0.65 * (1.0 - ndv));
          outgoingLight += vec3(0.09, 0.105, 0.13) * fluff * pow(1.0 - ndv, 2.0) * sunlit;
          // The floor of the best run's old track: packed, a little bluer, so it also reads in shade.
          outgoingLight *= mix(vec3(1.0), vec3(0.20, 0.35, 0.74), bestCut * (1.0 - rockAmt));
          // Inside a board track groove: compacted, sky-occluded cool snow.
          outgoingLight *= mix(vec3(1.0), vec3(0.80, 0.86, 0.96), trailCut);
          outgoingLight *= mix(vec3(1.0), vec3(0.74, 0.81, 0.95), trailShade * sunlit);
          // ...but a snow trench is never dark: the sunlit wall opposite throws warm light back into the shade.
          outgoingLight += reflectedLight.indirectDiffuse * vec3(1.0, 0.76, 0.5) * trailCut * (1.0 - sunlit * (1.0 - trailShade));
          // Prevailing wind & exposed crests: hard wind-glazed snow / alpine ice catches a crisp specular rim.
          float windward = max(iceGlaze, smoothstep(0.05, 0.35, dot(Nw.xz, vec2(1.0, 0.15))) * (1.0 - vPiste)) * (1.0 - rockAmt);
          outgoingLight *= mix(vec3(1.0), vec3(0.93, 0.97, 1.04), windward * 0.85);
          outgoingLight += vec3(0.12, 0.145, 0.18) * windward * pow(1.0 - ndv, 3.2) * sunlit;

          // Dual-tier snow crystal glints: razor-sharp diamond facets up close + soft sun-crust shimmer at mid-range.
          float dist = length(cameraPosition - vSnowWorld);
          vec3 H = normalize(uSnowSun + V);
          vec3 cell = floor(vSnowWorld * 30.0);
          vec3 h = snowHash3(cell);
          float density = mix(0.98, 0.955, 1.0 - vPiste);
          vec3 facet = normalize(Nw + (h - 0.5) * 0.9);
          float gNear = pow(max(dot(facet, H), 0.0), 320.0) * step(density, snowHash(cell + 7.7));
          gNear *= sunlit * (1.0 - smoothstep(14.0, 58.0, dist)) * (1.0 - rockAmt) * (1.0 - 0.7 * trailCut) * (1.0 - trailShade);

          vec3 coarseCell = floor(vSnowWorld * 3.5);
          vec3 hc = snowHash3(coarseCell);
          vec3 coarseFacet = normalize(Nw + (hc - 0.5) * 0.45);
          float gMid = pow(max(dot(coarseFacet, H), 0.0), 220.0) * step(0.93, snowHash(coarseCell + 3.1));
          gMid *= sunlit * smoothstep(10.0, 28.0, dist) * (1.0 - smoothstep(55.0, 145.0, dist)) * (1.0 - rockAmt);

          outgoingLight += vec3(1.0, 0.97, 0.92) * (gNear * 2.4 + gMid * 1.5);
        }
        #include <opaque_fragment>`,
      );
  };
  return mat;
}
