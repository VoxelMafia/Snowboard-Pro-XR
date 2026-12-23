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
const SKY = {
  uIceSun: { value: SUN_DIR },
  uIceZenith: { value: PALETTE.zenith },
  uIceCool: { value: SKY_LOOK.cool },
  uIceHorizon: { value: PALETTE.horizon },
};

/** Another sun and sky than the game's own (which are bound already). Give the live objects, not copies. */
export function setIceSky(sky: { sunDir?: THREE.Vector3; zenith?: THREE.Color; cool?: THREE.Color; horizon?: THREE.Color }): void {
  if (sky.sunDir) SKY.uIceSun.value = sky.sunDir;
  if (sky.zenith) SKY.uIceZenith.value = sky.zenith;
  if (sky.cool) SKY.uIceCool.value = sky.cool;
  if (sky.horizon) SKY.uIceHorizon.value = sky.horizon;
}

const VARYINGS = /* glsl */ `
  varying vec4 vIce;
  varying vec4 vIceB;
  varying vec3 vIceP; // metres from the piece's own fixed point: the pattern stays when the world's origin moves
  varying vec3 vIceV; // to the eye (each eye its own)
  varying vec3 vIceN;
  varying vec2 vIceU;`;

/** The ice walls' material. `desktop`: two layers inside, fine years, glints; else (headset) the same look with fewer reads. */
export function makeIceMaterial(opts: { desktop: boolean }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2, metalness: 0 });
  mat.name = 'glacier ice';
  mat.customProgramCacheKey = () => `glacier-ice-v1-${opts.desktop ? 1 : 0}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, SKY, { uCells: { value: snowCells() }, uGrain: { value: snowGrain() } });
    if (!opts.desktop) shader.defines = { ...(shader.defines ?? {}), ICE_LITE: '' };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aIce;\nattribute vec4 aIceB;\nattribute vec2 aIceU;${VARYINGS}`)
      .replace('#include <project_vertex>', /* glsl */ `#include <project_vertex>
        vIce = aIce; vIceB = aIceB; vIceU = aIceU;
        vIceP = transformed;
        vIceN = mat3(modelMatrix) * objectNormal;
        vIceV = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;`);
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
        ${ICE_LAYERS_GLSL}
        ${ICE_SKY_GLSL}`)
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
        float iceUp = smoothstep(0.50, 0.72, iceN0.y + iceT1.z * 0.25);
        iceSnow = max(iceSnow, iceUp * smoothstep(0.30, 0.55, iceOld + 0.25));
        float iceBlown = smoothstep(1.9, 0.2, iceFoot + (iceNoise(iceUv * 0.7 + 5.0) - 0.4) * 2.4);
        iceFrost = max(iceFrost, iceBlown * 0.9);
        // Years: clear and white layers.
        float iceBand = iceLayers(vIceP, iceKey, icePx);
        float iceBub = clamp(0.46 + (iceBand - 0.5) * 0.95 + (iceOld - 0.5) * 0.5 - 0.30 * iceGap, 0.0, 1.0);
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
        // Down in the cracks only blue is left.
        iceCol *= mix(vec3(1.0), vec3(0.10, 0.24, 0.40), iceGap);
        iceCol = mix(iceCol, vec3(0.94, 0.96, 1.0), iceSnow);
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
          t *= mix(1.0, 0.34, iceSnow);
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
          // Snow on it as the slope's own is (SnowMaterial): white in the shade too, warm and soft toward the low sun.
          vec3 white = outgoingLight * vec3(0.97, 1.0, 1.08);
          float shade = dot(white, vec3(0.299, 0.587, 0.114));
          white = mix(white, shade * vec3(0.87, 0.97, 1.17), (1.0 - sunlit) * 0.85) * mix(1.34, 1.0, sunlit);
          white += vec3(0.07, 0.085, 0.11) * pow(1.0 - ndv, 4.0) * (1.0 - 0.5 * sunlit) + vec3(0.09, 0.105, 0.13) * pow(1.0 - ndv, 2.0) * sunlit;
          white += vec3(1.0, 0.74, 0.42) * pow(max(dot(-iceV, uIceSun), 0.0), 3.0) * sunlit * 0.32 * (0.35 + 0.65 * (1.0 - ndv));
          outgoingLight = mix(outgoingLight, white, iceSnow);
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
