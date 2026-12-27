import * as THREE from 'three';

/**
 * Boughs of a winter spruce (Models.spruceGeometry): needle twigs hang from the edge of every bough,
 * settled snow lies along its back and breaks off in clumps, and the underside is dark. `aBough` is
 * metres along the bough, metres across it, its half width there, and how much snow it carries
 * (-1: bark, no needles; -2: the inside of the crown: turns round it, up it, more snow than usual). Twigs too small for the pixel melt into their mean colour.
 */
export function spruceMaterial(far = false): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, alphaToCoverage: true });
  mat.customProgramCacheKey = () => `spruce-2-${far}`;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aBough;\nvarying vec4 vBough;\nvarying vec2 vTree;')
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        vBough = aBough;
        #ifdef USE_INSTANCING
        vTree = vec2(fract(instanceMatrix[0].x * 91.7 + instanceMatrix[0].z * 37.3), 0.0);
        #else
        vTree = vec2(0.5, 0.0);
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec4 vBough;
        varying vec2 vTree;
        float twigHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.0); }
        float clumps(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(twigHash(i), twigHash(i + vec2(1, 0)), f.x), mix(twigHash(i + vec2(0, 1)), twigHash(i + vec2(1, 1)), f.x), f.y);
        }
        float boughSnow = 0.0;`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        if (vBough.w >= 0.0) {
          float along = vBough.x, across = abs(vBough.y), half_ = max(vBough.z, 0.02), side = sign(vBough.y);
          vec2 at = vec2(along, vBough.y) + vBough.w * 57.0 + vTree.x * 19.0;
          float px = max(length(fwidth(vBough.xy)), 1e-4);
          // Twigs lean toward the tip: 11 cm apart, each its own length.
          float q = (along - across * 0.8) * 9.0 + side * 0.25 + (clumps(vec2(along * 5.0, side * 3.0 + vBough.w * 77.0)) - 0.5) * 2.2;
          float saw = 1.0 - abs(fract(q) - 0.5) * 2.0;
          float own = twigHash(vec2(floor(q), side + vBough.w * 91.0));
          float fine = 1.0 - smoothstep(0.02, 0.07, px);
          float reach = half_ * mix(${far ? '1.0' : '0.84'}, 0.52 + 0.34 * own + 0.26 * saw, fine);
          // (the cut runs through the pixel: as much of it as the twig covers is drawn, so its edge is no staircase)
          diffuseColor.a = clamp((reach - across) / max(fwidth(across), 1e-5) + 0.5, 0.0, 1.0);
          if (diffuseColor.a <= 0.0) discard;
          float needle = 1.0 - abs(fract(q * 5.0 + across * 30.0) - 0.5) * 2.0;
          needle = mix(0.5, needle, 1.0 - smoothstep(0.004, 0.014, px));
          diffuseColor.rgb *= 0.62 + 0.42 * saw * fine + 0.3 * needle + 0.25 * across / half_;
          if (gl_FrontFacing) {
            float n = clumps(at * 3.1) * 0.6 + clumps(at * 8.3) * 0.4;
            // Snow on the back of the bough: broad where the load is heavy, clumps toward the edge.
            float lie = vBough.w * 1.15 - 0.12 + (n - 0.5) * 1.1 - across / half_ * 0.95 + smoothstep(0.0, 0.5, along) * 0.2;
            float soft = clamp(px * 5.0, 0.05, 0.4);
            boughSnow = smoothstep(-soft, soft, lie);
            // (needles just past the snow's lip lie in its shade)
            diffuseColor.rgb *= 1.0 - 0.35 * smoothstep(-0.3, 0.0, lie) * (1.0 - boughSnow);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.90, 0.93, 0.98) * (0.86 + 0.14 * smoothstep(0.0, 0.45, lie)), boughSnow);
          } else diffuseColor.rgb *= 0.42;
        } else if (vBough.w < -1.5) {
          // The crown behind the boughs: more boughs, drawn as overlapping scales, snow above and shade below each.
          float row = vBough.y * 15.0, tier = floor(row), low = fract(row);
          float turn = vBough.x * 9.0 + twigHash(vec2(tier, 3.0)) * 5.0, off = abs(fract(turn) - 0.5) * 2.0;
          float load = twigHash(vec2(floor(turn), tier) + vTree.x * 7.0);
          float lie = low - 0.3 - off * off * 0.45 + (load - 0.5) * 0.5 + vBough.z;
          float soft = clamp(fwidth(row) * 0.8, 0.06, 0.6);
          float snow = smoothstep(-soft, soft, lie) * (0.6 + vBough.z);
          diffuseColor.rgb = mix(diffuseColor.rgb * (0.7 + 1.1 * low), vec3(0.84, 0.88, 0.95), snow);
        }`);
  };
  return mat;
}
