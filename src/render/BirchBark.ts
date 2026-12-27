import * as THREE from 'three';

/**
 * The bark of the mountain birches (Models.birchGeometry), drawn per pixel: painted on the stems' few corners it was a grey
 * smudge here and there, and a tree close by looked like a bare plank. Cream to white skin in thin peeling sheets, short dark
 * lenticels lying across it, a scar where each lost limb was, dark and cracked at the foot, and snow blown against that.
 * `aBark`: the way round the stem 0..1, metres up it, and its radius there (0: no stem but a limb or a twig).
 * What is smaller than a pixel melts into its mean. Goes over whatever the material does already.
 */
export function birchBark<T extends THREE.MeshStandardMaterial>(mat: T): T {
  const before = mat.onBeforeCompile.bind(mat), key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => `${key()}-bark-1`;
  mat.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aBark;\nvarying vec3 vBark;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBark = aBark;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vBark;
        float barkLight = 1.0;
        float barkHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        // (x repeats after 'round' cells: no seam up the stem)
        float barkNoise(vec2 p, float round) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          float a = mod(i.x, round), b = mod(i.x + 1.0, round);
          return mix(mix(barkHash(vec2(a, i.y)), barkHash(vec2(b, i.y)), f.x), mix(barkHash(vec2(a, i.y + 1.0)), barkHash(vec2(b, i.y + 1.0)), f.x), f.y);
        }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        float barkPx = fwidth(vBark.y);
        if (vBark.z > 0.0) {
          float u = vBark.x, y = vBark.y;
          float fine = 1.0 - smoothstep(0.004, 0.016, barkPx), broad = 1.0 - smoothstep(0.03, 0.10, barkPx);
          float sheet = barkNoise(vec2(u * 3.0, y * 2.3), 3.0), peel = barkNoise(vec2(u * 5.0 + 7.0, y * 13.0), 5.0);
          vec3 skin = mix(vec3(0.86, 0.80, 0.71), vec3(0.88, 0.86, 0.81), smoothstep(0.3, 0.7, sheet));
          // A sheet that came off leaves a pinkish place with a torn edge above it.
          float torn = mix(0.3, smoothstep(0.56, 0.66, sheet * 0.55 + peel * 0.45), broad);
          skin = mix(skin, vec3(0.74, 0.58, 0.47), torn * 0.55);
          // Lenticels: a hand's width at most, each row on its own.
          float row = floor(y * 26.0), at = u * 4.0 + barkHash(vec2(row, 3.0)) * 4.0, own = barkHash(vec2(mod(floor(at), 4.0), row));
          float wide = 0.12 + 0.36 * fract(own * 7.3);
          float line = step(0.52, own) * (1.0 - smoothstep(wide - 0.08, wide, abs(fract(at) - 0.5))) * (1.0 - smoothstep(0.14, 0.26, abs(fract(y * 26.0) - 0.5)));
          float dark = mix(0.09, line * 0.8, fine);
          // Scars of lost limbs: an eye with a dark brow running down from it on both sides.
          vec2 cell = vec2(u * 2.0, y * 0.9), e = vec2(fract(cell.x) - 0.3 - 0.4 * barkHash(floor(vec2(mod(cell.x, 2.0), cell.y)) + 11.0), fract(cell.y) - 0.5) * vec2(6.28 * vBark.z / 2.0, 1.0 / 0.9);
          float scar = step(0.45, barkHash(floor(vec2(mod(cell.x, 2.0), cell.y)) + 5.0)) * (1.0 - smoothstep(0.7, 1.1, length(vec2(e.x / (0.45 * vBark.z + 0.4 * max(0.0, -e.y)), (e.y + abs(e.x) * 0.7) / 0.05))));
          dark = max(dark, scar * 0.85 * broad);
          // The old bark at the foot, cracked along the stem.
          float old = smoothstep(1.5, 0.2, y + sheet * 0.7), crack = barkNoise(vec2(u * 11.0, y * 4.0 + peel), 11.0);
          dark = max(dark, old * mix(0.45, 0.25 + 0.55 * smoothstep(0.40, 0.62, crack), broad));
          diffuseColor.rgb *= mix(skin, vec3(0.13, 0.105, 0.09), dark);
          // Snow blown against the foot.
          float blown = 1.0 - smoothstep(0.12, 0.22, y - 0.35 * sheet - 0.12 * peel);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 1.0), blown);
          barkLight = mix(1.0 - 0.8 * dark, 1.0, blown);
        }`)
      // (At the outline the round light of a stem with few sides turns past the edge, and a low sun behind it lit a dotted line there.)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        { vec3 eye = normalize(vViewPosition); normal = normalize(normal + eye * max(0.0, 0.4 - dot(normal, eye))); }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= barkLight;');
  };
  return mat;
}
