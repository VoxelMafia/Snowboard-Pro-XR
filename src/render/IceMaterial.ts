import * as THREE from 'three';
import { PALETTE, SKY_LOOK, SUN_DIR } from './Environment';
import { snowCells, snowGrain } from './SnowGrain';

/**
 * Clear glacier ice for opaque meshes, without a second pass: what the light does inside is worked out
 * from how far it has to travel, which the mesh carries at each corner (IceWallView):
 *
 *   aIce  = way out level toward the sun, way up to the top, way straight through (25.5 m = 1), edge
 *   aIceB = down in a crack, snow, the block's own number, height over the foot (25.5 m = 1)
 *   aIceU = metres round the block, for the pattern on its sides (far below zero: a top, where it lies flat);
 *           does the sun reach the block's top
 *
 * Water swallows red first, then green: a metre or two of ice is turquoise, ten are blue. That one
 * law (ICE_ABSORB_GLSL) makes the bright edges and the dark feet by itself.
 */

/**
 * Loss per metre. Pure ice is (0.24, 0.046, 0.004); light in a glacier bounces about and travels
 * some 2.5 times the straight way, and a trace of dust takes a little of the blue.
 */
export const ICE_ABSORB_GLSL = /* glsl */ `
  const vec3 ICE_LOSS = vec3(0.60, 0.115, 0.030);
  // What is left of white light after m metres of glacier ice.
  vec3 iceThrough(float m) { return exp(-ICE_LOSS * max(m, 0.0)); }
  // Thick ice seen by the light its bubbles throw back: clear 0 .. white with bubbles 1.
  vec3 iceBody(float bubbles) {
    return bubbles < 0.5 ? mix(vec3(0.09, 0.33, 0.45), vec3(0.32, 0.60, 0.72), bubbles * 2.0) : mix(vec3(0.32, 0.60, 0.72), vec3(0.78, 0.90, 0.95), bubbles * 2.0 - 1.0);
  }`;

/**
 * The years in the ice: thin clear layers in white ones. p in metres, px = size of a pixel in metres
 * (each wave fades out before it is finer than the screen). Needs ICE_NOISE(vec2), a value noise 0..1.
 */
export const ICE_LAYERS_GLSL = /* glsl */ `
  float iceLayers(vec3 p, float turn, float px) {
    float along = dot(p.xz, vec2(0.8, 0.6));
    float y = p.y + along * 0.11 + p.x * 0.05 + (turn - 0.5) * 9.0;
    y += (ICE_NOISE(vec2(along * 0.11, y * 0.19)) - 0.5) * 1.5;
    float wide = ICE_NOISE(vec2(y * 0.85, along * 0.045 + 3.7));
    #ifdef ICE_LITE
    return mix(0.5, wide, 1.0 - smoothstep(0.5, 1.1, px * 0.85));
    #else
    float fine = ICE_NOISE(vec2(y * 4.1, along * 0.10 + 9.1));
    return 0.5 + (wide - 0.5) * (1.0 - smoothstep(0.5, 1.1, px * 0.85)) + (fine - 0.5) * 0.5 * (1.0 - smoothstep(0.4, 1.0, px * 4.1));
    #endif
  }`;

/**
 * Shallow cups that wind and melting hollow out of ice, close together with sharp rims between them
 * (scallops). One read for each: a texel holds the numbers of four neighbouring cells. q in cups;
 * returns which way the surface tilts (xy, for a cup one metre wide and deep) and how near the rim (z, 0..1).
 * Needs ICE_CELL(ivec2), four random numbers 0..1 a cell (SnowGrain's snowCells).
 */
export const ICE_CUPS_GLSL = /* glsl */ `
  vec3 iceCups(vec2 q) {
    vec2 i = floor(q), f = q - i;
    vec4 a = ICE_CELL(ivec2(i)), x = vec4(f.x, f.x - 1.0, f.x, f.x - 1.0) - (a - 0.5) * 0.46, y = vec4(f.y, f.y, f.y - 1.0, f.y - 1.0) - (fract(a * 37.3) - 0.5) * 0.46, d = x * x + y * y;
    vec3 p = d.x < d.y ? vec3(x.x, y.x, d.x) : vec3(x.y, y.y, d.y), r = d.z < d.w ? vec3(x.z, y.z, d.z) : vec3(x.w, y.w, d.w);
    vec3 n = p.z < r.z ? p : r;
    float next = min(p.z < r.z ? r.z : p.z, p.z < r.z ? max(d.x, d.y) : max(d.z, d.w));
    float rim = 1.0 - smoothstep(0.0, 0.34, next - n.z);
    return vec3(n.xy * 2.0 * (1.0 - rim * rim), rim);
  }`;

/** By moonlight colours fade: the ice is a dark grey-blue, its edges pale. */
export const ICE_NIGHT_GLSL = /* glsl */ `
  uniform float uIceNight;
  vec3 iceNight(vec3 c) {
    return mix(c, dot(c, vec3(0.30, 0.45, 0.25)) * vec3(0.56, 0.77, 1.12), uIceNight * 0.76);
  }`;

/** The game's sky as a mirror shows it (no environment map to load), and the snow below the horizon. */
export const ICE_SKY_GLSL = /* glsl */ `
  uniform vec3 uIceZenith, uIceCool, uIceHorizon, uIceSun;
  vec3 iceSky(vec3 r, vec3 snowLight) {
    float toward = pow(max(dot(normalize(r.xz + 1e-5), normalize(uIceSun.xz + 1e-5)), 0.0), 4.0);
    vec3 low = mix(uIceCool, uIceHorizon, toward * 0.8);
    vec3 sky = mix(low, uIceZenith * vec3(0.6, 0.7, 0.92), sqrt(clamp(r.y, 0.0, 1.0)));
    return mix(snowLight, sky, smoothstep(-0.12, 0.10, r.y));
  }`;

/** Where the material reads the light from: by reference, so the time of day moves it (living/DayCycle writes these objects). */
export const ICE_SKY = {
  uIceSun: { value: SUN_DIR },
  uIceZenith: { value: PALETTE.zenith },
  uIceCool: { value: SKY_LOOK.cool },
  uIceHorizon: { value: PALETTE.horizon },
  uIceNight: SKY_LOOK.night,
};

/** Another sun and sky than the game's own (which are bound already). Give the live objects, not copies. */
export function setIceSky(sky: { sunDir?: THREE.Vector3; zenith?: THREE.Color; cool?: THREE.Color; horizon?: THREE.Color }): void {
  if (sky.sunDir) ICE_SKY.uIceSun.value = sky.sunDir;
  if (sky.zenith) ICE_SKY.uIceZenith.value = sky.zenith;
  if (sky.cool) ICE_SKY.uIceCool.value = sky.cool;
  if (sky.horizon) ICE_SKY.uIceHorizon.value = sky.horizon;
}

/**
 * The same ice in the terrain itself (SnowMaterial): serac faces, crevasse walls, and the walls and
 * vaults of tunnels. That mesh says only where there is ice, how thin a tunnel's roof is and how far
 * in one is, so the light's way is taken from those. Four pieces for SnowMaterial's four stages; they
 * read vSnowWorld, vSnowSL (in a tunnel: metres round it and along it), vRelief.
 */
export const TERRAIN_ICE = {
  pars: /* glsl */ `
  #ifndef SNOW_DETAIL
  #define ICE_LITE
  #endif
  #define ICE_NOISE(p) snowNoise(p)
  #define ICE_CELL(i) texelFetch(uCells, (i) & 255, 0)
  ${ICE_ABSORB_GLSL}
  ${ICE_LAYERS_GLSL}
  ${ICE_CUPS_GLSL}
  ${ICE_NIGHT_GLSL}
  ${ICE_SKY_GLSL}
  float iceAll = 0.0, iceFrost = 0.0, iceWay = 5.0, iceCup = 0.0, iceBand = 0.5, iceOpen = 0.0, iceFar = 0.0, iceRim = 0.0, iceThin = 0.0; // (iceOpen: a face out in the open, not a tunnel's; iceFar: seen from afar; iceRim: on the rim of a cup; iceThin: a hall's roof with daylight behind it)
  vec3 iceTilt = vec3(0.0), iceRound, iceAlong;
  float icePx;
  // Screen derivatives, read before any branch (inside one they are undefined at its edge): a pixel in
  // metres, and the way round a tunnel and along it, as the mesh lays them.
  void iceFrame() {
    vec3 px = dFdx(vSnowWorld), py = dFdy(vSnowWorld); vec2 ax = dFdx(vSnowNear), ay = dFdy(vSnowNear);
    float turn = ax.x * ay.y - ay.x * ax.y < 0.0 ? -1.0 : 1.0;
    icePx = max(length(px), length(py));
    iceRound = (px * ay.y - py * ax.y) * turn; iceAlong = (py * ax.x - px * ay.x) * turn;
    iceRound /= max(length(iceRound), 1e-9); iceAlong /= max(length(iceAlong), 1e-9);
  }
  // One layer of cups on a face; ux, uy: which way the pattern runs in the world.
  void iceCupsOn(vec2 q, vec3 ux, vec3 uy, vec2 size, float k) {
    vec3 c = iceCups(mat2(0.87, 0.5, -0.5, 0.87) * (q / size));
    c.xy = vec2(0.87 * c.x + 0.5 * c.y, -0.5 * c.x + 0.87 * c.y);
    iceTilt += (ux * c.x + uy * c.y) * k;
    iceRim += c.z * k;
    iceCup += (c.y * 0.42 + c.z * 0.22 - 0.10) * k; // (one side of a cup faces the light that comes along it, and the rims stand in it)
  }
  // How ice looks at this place: its colour, and the globals above. tube 0..1: a tunnel's; dim: how light the mesh says it is.
  vec3 terrainIce(float tube, float glow, float dim) {
    vec3 p = vSnowWorld, n = normalize(vWorldGeoN);
    float px = icePx;
    iceOpen = 1.0 - tube;
    // A whole valley side of ice is not one clear block: most of it is weathered pale, with bluer places where it
    // broke not long ago (fresh), tens of metres wide. Its years are folded, and from afar they melt into one another.
    iceFar = smoothstep(0.025, 0.10, px) * iceOpen;
    float big = snowNoise(vec2(dot(p, vec3(0.041, 0.020, 0.012)), dot(p, vec3(-0.010, 0.034, 0.040)) + 31.0));
    float mid = snowNoise(vec2(dot(p, vec3(0.150, 0.050, 0.060)), dot(p, vec3(-0.050, 0.110, 0.140)) + 17.0));
    float fresh = mix(0.7, smoothstep(0.40, 0.75, big * 0.6 + mid * 0.4), 0.35 + 0.65 * iceFar);
    iceBand = iceLayers(p + vec3(0.0, ((big - 0.5) * 16.0 + (mid - 0.5) * 5.0) * iceOpen, 0.0), 0.5, px);
    iceBand = mix(iceBand, 0.5, iceOpen * mix(0.25, 0.80, iceFar));
    // Cups: in a tunnel a forearm long, along the wind that blows through it; on a face in the open broader and half worn away.
    // (Gone before a cup is five pixels wide: smaller, a far face looked laid with little tiles.)
    float seen = 1.0 - smoothstep(0.03, 0.11, px), way = abs(n.x) / max(abs(n.x) + abs(n.z), 1e-4), side = smoothstep(0.35, 0.65, way);
    vec2 q = tube > 0.5 ? vSnowSL : side > 0.5 ? p.zy : p.xy;
    vec3 grain = textureLod(uGrain, q * 0.21, log2(max(px * 54.0, 1.0))).rgb - 0.5;
    float old = snowNoise(vec2(dot(p, vec3(0.52, 0.31, 0.44)), dot(p, vec3(-0.30, 0.47, 0.22))));
    if (seen > 0.01) {
      vec2 bend = vec2(old - iceBand * 0.3, iceBand * 0.4 - old * 0.7) * 1.1 + grain.xy * 0.12;
      if (tube > 0.01) iceCupsOn(vSnowSL + bend, iceRound, iceAlong, vec2(0.30, 0.42), seen * tube);
      if (tube < 0.99) {
        float k = seen * (1.0 - tube) * 0.8 * smoothstep(0.25, 0.65, old);
        if (side > 0.01) iceCupsOn(p.zy + bend, vec3(0.0, 0.0, 1.0), vec3(0.0, 1.0, 0.0), vec2(0.55, 0.75), k * side);
        if (side < 0.99) iceCupsOn(p.xy + bend, vec3(1.0, 0.0, 0.0), vec3(0.0, 1.0, 0.0), vec2(0.55, 0.75), k * (1.0 - side));
      }
    }
    // White and rough where it is weathered: much of a face in the open, hardly anything in a tunnel.
    iceFrost = smoothstep(0.50, 0.85, old * 0.72 + iceBand * 0.30 + grain.z * 0.5 - tube * 0.20 + (0.55 - fresh) * 0.5 * iceOpen + 0.12 * iceFar) * 0.8;
    // How much ice the light has come through: little at the mouths and under a thin roof, a lot deep in.
    float inside = clamp(-vRelief.y, 0.0, 1.0);
    iceWay = mix(3.2 + 2.6 * clamp(vRelief.x, -0.8, 1.0), mix(1.2 + 7.0 * inside, 0.7, glow), tube) * (1.25 - 0.5 * iceBand);
    // A hall's roof lets the day through: a few metres of ice in some places, more in others, tens of metres wide, folded with the years.
    iceThin = clamp(-vRelief.y - 1.0, 0.0, 1.0) * tube;
    float thick = smoothstep(0.32, 0.68, big * 0.6 + mid * 0.4);
    iceWay = mix(iceWay, (2.9 + 6.0 * thick) * (1.3 - 0.6 * iceBand), iceThin);
    iceFrost *= 1.0 - 0.8 * iceThin;
    vec3 c = iceBody(clamp(0.44 + (0.95 - fresh) * 0.35 * iceOpen + (iceBand - 0.5) * 0.75 + (old - 0.5) * 0.45 + grain.z * 0.35, 0.0, 1.0)) * mix(vec3(1.0), iceThrough(iceWay * 0.30), 0.7);
    c = mix(c, vec3(0.74, 0.87, 0.95), iceFrost);
    iceCup = 1.0 + iceCup + grain.z * 0.8;
    c *= iceCup;
    return c * mix(1.0, clamp(dim * 1.15 + 0.12, 0.0, 1.0), tube);
  }`,
  /** Its light, in place of the snow's. */
  light: /* glsl */ `
          if (iceAll > 0.001) {
            #if NUM_HEMI_LIGHTS > 0
            vec3 skyI = hemisphereLights[0].skyColor, gndI = hemisphereLights[0].groundColor;
            #else
            vec3 skyI = vec3(0.0), gndI = vec3(0.0);
            #endif
            #if NUM_DIR_LIGHTS > 0
            vec3 sunI = directionalLights[0].color;
            #else
            vec3 sunI = vec3(0.0);
            #endif
            float inI = clamp(-vRelief.y, 0.0, 1.0);
            vec3 ice = reflectedLight.directDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular
              + reflectedLight.indirectDiffuse * mix(mix(vec3(1.45, 1.30, 0.80), mix(vec3(1.25, 1.12, 0.86), vec3(1.25, 1.03, 0.90), iceFar), iceOpen), vec3(1.0, 1.04, 0.86), iceFrost);
            // Daylight that has come through the ice: turquoise at the mouths and under a thin roof, deep blue far in.
            // (Through a hall's thin roof a lot of it: each cup is a window, thinnest in its middle, its rims stand dark before the light.)
            ice += iceThrough(iceWay) * exp(-0.09 * iceWay) * (1.0 + iceThin * 4.0 * (1.2 - min(iceRim, 1.0))) * (skyI * mix(mix(0.42, 0.30, iceOpen) - 0.20 * iceFar, 0.28, inI) + sunI * 0.075 * (1.0 - 0.6 * inI)) * (0.72 + 0.56 * iceBand) * iceCup * (1.0 - 0.6 * iceFrost);
            ice += skyI * vec3(0.045, 0.05, 0.045) * inI * iceCup; // (and what the bubbles have scattered on the way, nearly white)
            // The sky mirrored; in a tunnel what is mirrored is more blue ice.
            vec3 back = mix(iceSky(reflect(-V, Nw), gndI * 0.32), iceThrough(3.0 + 3.0 * inI) * skyI * mix(0.9, 0.30, inI), smoothstep(0.0, 0.2, tunnelIce));
            ice += back * (0.02 + 0.98 * pow(1.0 - ndv, 5.0)) * (1.0 - 0.8 * iceFrost);
            ice = mix(ice, vec3(dot(ice, vec3(0.299, 0.587, 0.114))), 0.16 + 0.06 * iceOpen + 0.28 * iceFar - 0.08 * iceThin); // (never the blue of a neon tube)
            outgoingLight = mix(outgoingLight, iceNight(ice), iceAll);
          }`,
} as const;

const VARYINGS = /* glsl */ `
  varying vec4 vIce;
  varying vec4 vIceB;
  varying vec3 vIceP; // metres from the piece's own fixed point: the pattern stays when the world's origin moves
  varying vec3 vIceV; // to the eye (each eye its own)
  varying vec3 vIceN;
  varying vec2 vIceU;`;

/**
 * Snow lying on a wall, lit as the slope's own is (SnowMaterial): white in the shade too, warm and soft toward the low sun.
 * `c`: as three has lit it; `eye`: the way to the eye. Needs uIceSun.
 */
export const WALL_SNOW_GLSL = /* glsl */ `
  float wallShade(vec3 c) { return dot(c * vec3(0.97, 1.0, 1.08), vec3(0.299, 0.587, 0.114)); }
  vec3 wallSnow(vec3 c, float sunlit, float ndv, vec3 eye) {
    vec3 white = c * vec3(0.97, 1.0, 1.08);
    white = mix(white, wallShade(c) * vec3(0.82, 0.97, 1.24), (1.0 - sunlit) * 0.85) * mix(1.12, 1.0, sunlit);
    white += vec3(0.07, 0.085, 0.11) * pow(1.0 - ndv, 4.0) * (1.0 - 0.5 * sunlit) + vec3(0.09, 0.105, 0.13) * pow(1.0 - ndv, 2.0) * sunlit;
    return white + vec3(1.0, 0.74, 0.42) * pow(max(dot(-eye, uIceSun), 0.0), 3.0) * sunlit * 0.32 * (0.35 + 0.65 * (1.0 - ndv));
  }
  /** What is drifted against a wall's foot runs out into the slope: in the shade it is as the slope is there (SnowMaterial: change both together), not as blue as what lies on a wall. */
  vec3 driftSnow(vec3 c, float sunlit, float ndv, vec3 eye) {
    vec3 own = c * vec3(0.94, 0.97, 1.04);
    own = mix(own, dot(own, vec3(0.299, 0.587, 0.114)) * vec3(0.95, 0.99, 1.06), 0.78) + vec3(0.07, 0.085, 0.11) * pow(1.0 - ndv, 4.0);
    return mix(own * vec3(0.97, 1.0, 1.08), wallSnow(c, sunlit, ndv, eye), sunlit);
  }`;

/** The ice walls' material. `desktop`: two layers inside, fine years, glints; else (headset) the same look with fewer reads. */
export function makeIceMaterial(opts: { desktop: boolean }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2, metalness: 0 });
  mat.name = 'glacier ice';
  mat.customProgramCacheKey = () => `glacier-ice-v2-${opts.desktop ? 1 : 0}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, ICE_SKY, { uCells: { value: snowCells() }, uGrain: { value: snowGrain() } });
    if (!opts.desktop) shader.defines = { ...(shader.defines ?? {}), ICE_LITE: '' };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aIce;\nattribute vec4 aIceB;\nattribute vec2 aIceU;${VARYINGS}`)
      .replace('#include <project_vertex>', /* glsl */ `#include <project_vertex>
        vIce = aIce; vIceB = aIceB; vIceU = aIceU;
        vIceP = transformed;
        vIceN = mat3(modelMatrix) * objectNormal;
        vIceV = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;
        #ifdef USE_INSTANCING
        // One block for many (seracBlockGeometry, a metre in size): its ways through the ice and its pattern grow
        // with it. The pattern is counted from its own middle, and its number comes from how it lies.
        float iceBig = length(instanceMatrix[0].xyz);
        vIce.xyz *= iceBig; vIceB.w *= iceBig;
        vIceB.z = 0.01 + 0.98 * fract(dot(instanceMatrix[0].xyz, vec3(7.13, 3.71, 5.37)));
        if (vIceU.x > -100.0) vIceU.x *= iceBig;
        vIceP = mat3(instanceMatrix) * transformed;
        vIceN = (vec4(transformedNormal, 0.0) * viewMatrix).xyz;
        vIceV = cameraPosition - (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        ${VARYINGS}
        uniform highp sampler2D uCells;
        uniform sampler2D uGrain;
        float iceNoise(vec2 x) {
          vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          vec4 n = texelFetch(uCells, ivec2(i) & 255, 0);
          return mix(mix(n.x, n.y, f.x), mix(n.z, n.w, f.x), f.y);
        }
        // Healed cracks in the ice: straight pale sheets, each running a little way.
        float iceCracks(vec2 q, float key) {
          float a = q.x * 0.33 + q.y * 0.21 + key * 9.0 + (iceNoise(q * 0.5 + 60.0) - 0.5) * 0.3;
          float d = abs(fract(a) - 0.5) * 2.0, some = iceNoise(vec2(floor(a) * 7.3 + key * 90.0, (q.y - q.x) * 0.35));
          return pow(1.0 - d, 22.0) * smoothstep(0.45, 0.75, some);
        }
        #define ICE_NOISE(p) iceNoise(p)
        ${ICE_ABSORB_GLSL}
        #define ICE_CELL(i) texelFetch(uCells, (i) & 255, 0)
        ${ICE_LAYERS_GLSL}
        ${ICE_CUPS_GLSL}
        ${ICE_NIGHT_GLSL}
        ${ICE_SKY_GLSL}
        ${WALL_SNOW_GLSL}`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        // (Edges are smoothed by reading past a triangle's rim: on a sliver that is far past it, and light
        // that has gone minus ten metres through ice is a pixel as bright as the sun. So all are held in.)
        vec4 ice0 = clamp(vIce, 0.0, 1.0), iceB0 = clamp(vIceB, 0.0, 1.0);
        float iceTopSun = clamp(vIceU.y, 0.0, 1.0);
        vec3 iceN0 = normalize(vIceN), iceV = normalize(vIceV);
        float iceDist = length(vIceV), icePx = max(length(dFdx(vIceP)), length(dFdy(vIceP)));
        float iceSnow = iceB0.y, iceKey = iceB0.z, iceFoot = iceB0.w * 25.5, iceGap = iceB0.x;
        // The pattern goes round each block along its sides and lies flat on its top: nothing is smeared down a wall.
        bool iceFlat = vIceU.x < -100.0;
        vec2 iceUv = iceFlat ? vIceP.xz : vec2(vIceU.x, vIceP.y);
        vec3 iceT = iceFlat ? vec3(1.0, 0.0, 0.0) : normalize(vec3(-iceN0.z, 1e-4, iceN0.x)), iceB = iceFlat ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
        // The face itself: melted into shallow cups, with finer ones in them.
        vec3 iceT1 = texture2D(uGrain, iceUv * 0.21 + iceKey * 7.0).rgb - 0.5;
        #ifdef ICE_LITE
        vec3 iceT2 = vec3(0.0);
        #else
        vec3 iceT2 = texture2D(uGrain, iceUv * 0.93 + iceKey * 3.0).rgb - 0.5;
        #endif
        // Weathered (white, rough) or freshly broken (clear, smooth): by the block, by patches, along the edges.
        float iceOld = iceNoise(iceUv * vec2(0.42, 0.30) + iceKey * 31.0) * 0.62 + iceNoise(iceUv * 1.35 + 11.0) * 0.38;
        iceOld += (fract(iceKey * 7.31) - 0.5) * 0.34 + iceT1.z * 0.35;
        float iceFrost = smoothstep(0.53, 0.78, iceOld) * 0.85;
        iceFrost = max(iceFrost, smoothstep(0.42, 0.95, ice0.w + iceT1.z * 0.7 + iceT2.z * 0.4) * 0.75);
        iceFrost *= 1.0 - 0.75 * iceGap;
        // Snow: what lies on it, what the wind left on ledges, what is blown against the foot.
        // (A slanting side holds less than a top: snow on it stood as a grey plate in the blue.)
        float iceUp = smoothstep(0.50, 0.72, iceN0.y + iceT1.z * 0.25 - (iceFlat ? 0.0 : 0.25));
        iceSnow = max(iceSnow, iceUp * smoothstep(0.30, 0.55, iceOld + 0.25));
        float iceBlown = smoothstep(1.9, 0.2, iceFoot + (iceNoise(iceUv * 0.7 + 5.0) - 0.4) * 2.4);
        iceFrost = max(iceFrost, iceBlown * 0.9);
        // Years: clear and white layers.
        float iceBand = iceLayers(vIceP, iceKey, icePx);
        float iceBub = clamp(0.46 + (iceBand - 0.5) * 0.80 + (iceOld - 0.5) * 0.5 - 0.30 * iceGap, 0.0, 1.0);
        vec3 iceCol = iceBody(iceBub) * mix(1.0, 0.72, smoothstep(2.0, 9.0, ice0.z * 25.5));
        // Seen into: cracks and clouds of bubbles under the surface, shifting as the eye moves.
        vec3 iceR = refract(-iceV, iceN0, 0.763);
        iceR /= max(0.35, -dot(iceR, iceN0));
        vec2 iceIn = vec2(dot(iceR, iceT), dot(iceR, iceB)); // (metres along the face for each metre in)
        float iceSeen = (1.0 - iceFrost) * (1.0 - iceSnow) * (1.0 - smoothstep(0.10, 0.40, icePx));
        float iceVein = 0.0;
        #ifdef ICE_LITE
        if (iceDist < 40.0) iceVein = iceCracks(iceUv + iceIn * 0.5, iceKey) * (1.0 - smoothstep(25.0, 40.0, iceDist));
        #else
        {
          vec2 q = iceUv + iceIn * 1.5;
          float c = iceNoise(q * vec2(0.55, 0.42) + 23.0 + iceKey * 5.0), d = iceNoise(q * 2.3 + 3.0);
          iceVein = max(iceCracks(iceUv + iceIn * 0.35, iceKey), iceCracks(q.yx * vec2(0.8, 1.1) + 40.0, iceKey) * 0.6);
          iceCol = mix(iceCol, vec3(0.50, 0.76, 0.85), smoothstep(0.50, 0.80, c * 0.7 + d * 0.3) * 0.5 * iceSeen);
        }
        #endif
        iceCol = mix(iceCol, vec3(0.80, 0.93, 0.99) * iceThrough(0.9), iceVein * iceSeen);
        iceCol = mix(iceCol, vec3(0.76, 0.87, 0.95), iceFrost);
        // The light that lies in the cups and creases (without it a face in the shade is one smooth wash of colour).
        float iceCup = 1.0 + (iceT1.z * 0.9 + iceT2.z * 0.75) * (1.0 - 0.6 * iceSnow);
        iceCol *= iceCup;
        // Close by, one size finer: cups two hands wide, hair cracks, single bubbles. Gone at 25 m, and then it costs nothing.
        vec2 iceDimple = vec2(0.0);
        #ifdef ICE_LITE
        float iceFine = (1.0 - smoothstep(4.0, 10.0, iceDist)) * (1.0 - iceSnow);
        #else
        float iceFine = (1.0 - smoothstep(9.0, 25.0, iceDist)) * (1.0 - iceSnow);
        #endif
        if (iceFine > 0.01) {
          vec2 bend = vec2(iceOld - iceBand * 0.3, iceBand * 0.4 - iceOld * 0.7) * 1.1 + iceT1.xy * 0.10;
          vec3 cup = iceCups(mat2(0.87, 0.5, -0.5, 0.87) * ((iceUv + bend) * vec2(3.1, 2.3)) + iceKey * 50.0);
          cup *= (smoothstep(0.36, 0.58, iceOld) * 0.85 + 0.15) * iceFine; // (here worn into the face, there hardly begun)
          iceDimple = vec2(0.87 * cup.x + 0.5 * cup.y, -0.5 * cup.x + 0.87 * cup.y);
          iceCol *= 1.0 + iceDimple.y * 0.30 + cup.z * 0.18 - 0.06 * iceFine;
          #ifndef ICE_LITE
          vec2 q = iceUv + iceIn * 0.04;
          float hair = max(iceCracks(q * vec2(3.1, 2.4) + 17.0, iceKey), 0.8 * iceCracks(q.yx * vec2(2.1, -3.7) + 53.0, iceKey));
          iceCol = mix(iceCol, vec3(0.86, 0.95, 0.99), hair * iceFine * 0.38);
          vec2 c = (iceUv + iceIn * 0.09) * 21.0, ci = floor(c);
          vec4 b = ICE_CELL(ivec2(ci));
          float dot0 = length(c - ci - 0.2 - 0.6 * b.xy) - 0.03 - 0.17 * b.z * b.z * b.z;
          iceCol = mix(iceCol, vec3(0.80, 0.93, 0.98), (1.0 - smoothstep(-icePx * 14.0, 0.03 + icePx * 14.0, dot0)) * step(1.02 - 0.55 * smoothstep(0.50, 0.75, iceNoise(iceUv * 1.1 + 33.0)), b.w) * (1.0 - smoothstep(0.012, 0.03, icePx)) * iceFine * (1.0 - iceFrost) * 0.5);
          #endif
        }
        // Down in the cracks only blue is left.
        iceCol *= mix(vec3(1.0), vec3(0.10, 0.24, 0.40), iceGap);
        // (snow keeps the light in its own hollows, as on the slope: in the shade it was one flat plate)
        iceCol = mix(iceCol, vec3(0.94, 0.96, 1.0) * (0.93 + iceT1.z * 0.8 + iceT2.z * 0.4 + (iceOld - 0.5) * 0.45), iceSnow);
        diffuseColor.rgb = iceCol;`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
        #ifdef ICE_LITE
        roughnessFactor = mix(mix(0.32, 0.74, iceFrost), 0.93, iceSnow);
        #else
        roughnessFactor = mix(mix(0.23, 0.70, iceFrost), 0.93, iceSnow);
        #endif
        roughnessFactor = mix(roughnessFactor, 0.9, iceB0.x); // (no sun sparkles down in a crack)`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        vec3 iceN = iceN0;
        {
          #ifdef ICE_LITE
          vec2 t = iceT1.xy * 0.6; // (a rougher face would sparkle differently in each eye)
          #else
          vec2 t = iceT1.xy * 0.9 + iceT2.xy * 0.32;
          #endif
          t *= mix(1.0, 0.85, iceSnow);
          t += iceDimple * 0.24;
          iceN = normalize(iceN0 - iceT * t.x - iceB * t.y);
          normal = normalize((viewMatrix * vec4(iceN, 0.0)).xyz);
        }`)
      .replace('#include <opaque_fragment>', /* glsl */ `{
          #if NUM_DIR_LIGHTS > 0
          vec3 sunC = directionalLights[0].color;
          #else
          vec3 sunC = vec3(0.0);
          #endif
          #if NUM_HEMI_LIGHTS > 0
          vec3 skyC = hemisphereLights[0].skyColor, gndC = hemisphereLights[0].groundColor;
          #else
          vec3 skyC = vec3(0.0), gndC = vec3(0.0);
          #endif
          float sunlit = smoothstep(0.01, 0.12, dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114)));
          // (the shade's light is blue already: on blue ice it would come out like ink)
          // (and it comes from above: what looks up is lit, what hangs over is not)
          outgoingLight *= mix(1.0, 0.86 + 0.85 * iceN.y, (1.0 - sunlit) * (1.0 - iceSnow));
          outgoingLight *= mix(vec3(1.0), mix(vec3(1.5, 1.32, 0.76), vec3(1.0, 1.04, 0.84), iceFrost), (1.0 - sunlit) * (1.0 - iceSnow));
          float clear = (1.0 - iceSnow) * (1.0 - 0.55 * iceFrost);
          float rise = clamp(uIceSun.y, 0.05, 1.0), flatWay = sqrt(max(0.01, 1.0 - rise * rise));
          // Sun through the ice: the shorter of the ways out sideways and out of the top.
          float way = min(ice0.x * 25.5 / flatWay, ice0.y * 25.5 / rise + (1.0 - iceTopSun) * 25.0) + 0.25;
          vec3 bent = normalize(uIceSun + 0.35 * iceN);
          float facing = pow(clamp(dot(iceV, -bent), 0.0, 1.0), 3.0);
          float lit = dot(iceN0, uIceSun);
          float back = 1.0 - smoothstep(-0.05, 0.35, lit);
          vec3 glow = iceThrough(way) * exp(-0.10 * way) * sunC * 0.30 * (0.35 + 0.9 * facing) * back;
          // The sky's light comes in from above whatever the sun does: tops and thin rims stay turquoise.
          glow += iceThrough(ice0.y * 25.5 * 1.3 + 1.2) * exp(-0.22 * ice0.y * 25.5) * (skyC * 0.55 + sunC * 0.05);
          // And round thin corners.
          glow += iceThrough(ice0.z * 25.5 * 1.4 + 0.6) * exp(-0.55 * ice0.z * 25.5) * (skyC * 0.30 + sunC * 0.035);
          glow *= iceCup * clear * (1.0 - 0.7 * iceGap) * (0.75 + 0.5 * iceBand);
          outgoingLight += glow;
          // Sky and snow mirrored: hardly at all head on, strongly at a flat look.
          float ndv = clamp(dot(iceN, iceV), 0.0, 1.0);
          float fres = 0.018 + 0.982 * pow(1.0 - ndv, 5.0);
          vec3 r = reflect(-iceV, iceN);
          outgoingLight += iceSky(r, gndC * 0.32) * fres * (1.0 - iceSnow) * (1.0 - 0.8 * iceFrost) * (1.0 - 0.85 * iceGap);
          vec3 white = iceKey < 0.002 ? driftSnow(outgoingLight, sunlit, ndv, iceV) : wallSnow(outgoingLight, sunlit, ndv, iceV);
          float shade = wallShade(outgoingLight);
          // Lying on the ice it is loose and thin at its lip, and the sky lights it from all round: in the shade a pale blue,
          // with the sun coming through the edge. (What is drifted against the foot has no block's number: that is the slope's own snow.)
          float cap = step(0.002, iceKey) * (1.0 - sunlit), lip = ice0.w * cap;
          white = mix(white, shade * vec3(1.36, 1.78, 2.42), cap * 0.85);
          white += sunC * (vec3(0.050, 0.052, 0.058) * (0.25 + 0.75 * facing) + vec3(0.008, 0.014, 0.026)) * lip;
          outgoingLight = mix(iceNight(outgoingLight), white, iceSnow);
          #ifndef ICE_LITE
          // Glints: single crystals on frosted faces and edges that happen to mirror the sun.
          float near = 1.0 - smoothstep(35.0, 80.0, iceDist);
          if (near * sunlit * iceFrost > 0.02) {
            float size = exp2(floor(log2(max(icePx, 1e-4) * 14.0 + 0.03)));
            vec2 g = iceUv / size, c = floor(g);
            vec4 q = texelFetch(uCells, ivec2(c) & 255, 0);
            float dotR = length(g - c - 0.2 - 0.6 * q.xy) * size / max(icePx, 1e-4);
            float turn = 0.5 + 0.5 * sin(dot(normalize(q.xyz - 0.5), normalize(uIceSun + iceV)) * 70.0 + q.w * 40.0);
            outgoingLight += sunC * 0.2 * near * sunlit * iceFrost * (1.0 - smoothstep(0.4, 1.1, dotR)) * smoothstep(0.86, 0.99, turn);
          }
          #endif
        }
        #include <opaque_fragment>`);
  };
  return mat;
}
