import * as THREE from 'three';
import { OUTFIT } from './OutfitColors';

/** Canvas helpers run only in the browser; tests (node) get plain materials. */
const hasDOM = typeof document !== 'undefined';

/**
 * Tiling fabric normal map: ripstop grid, fine weave noise and soft diagonal crease folds, built from
 * a height field with a Sobel filter. One texture shared by every garment.
 */
let fabricNormal: THREE.Texture | null = null;
function getFabricNormal(): THREE.Texture | null {
  if (!hasDOM) return null;
  if (fabricNormal) return fabricNormal;
  const N = 256;
  const h = new Float32Array(N * N);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const noise = new Float32Array(N * N).map(() => rnd());
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      // Soft, irregular micro-crinkle (the big folds are real geometry): smoothed value noise.
      const f = 0.25 * Math.sin((u * 3 + v * 2) * Math.PI * 2 + Math.sin(v * Math.PI * 4) * 1.5) * Math.sin((u * 2 - v * 3) * Math.PI * 2);
      // Ripstop grid every 16 px.
      const gx = x % 16 === 0 ? 0.05 : 0;
      const gy = y % 16 === 0 ? 0.05 : 0;
      // Weave noise.
      // Broad soft folds: two wandering ridge families (both tile), the way a loose shell creases.
      const P = Math.PI;
      const r1 = 1 - Math.abs(Math.sin(P * (2 * u + 0.3 * Math.sin(2 * P * v) + 0.18 * Math.sin(2 * P * (2 * v + u)))));
      const r2 = 1 - Math.abs(Math.sin(P * (2 * v + u + 0.35 * Math.sin(2 * P * u + 1.7))));
      const folds = Math.max(r1 * r1 * (0.6 + 0.4 * Math.sin(2 * P * v + 1)), r2 * r2 * 0.45) * 1.6;
      h[y * N + x] = f * 0.4 + folds + gx + gy + noise[y * N + x]! * 0.04;
    }
  }
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  const img = g.createImageData(N, N);
  const at = (x: number, y: number) => h[((y + N) % N) * N + ((x + N) % N)]!;
  const strength = 1.4;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      const k = (y * N + x) * 4;
      img.data[k] = ((-dx / l) * 0.5 + 0.5) * 255;
      img.data[k + 1] = ((-dy / l) * 0.5 + 0.5) * 255;
      img.data[k + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  fabricNormal = new THREE.CanvasTexture(c);
  fabricNormal.wrapS = fabricNormal.wrapT = THREE.RepeatWrapping;
  fabricNormal.anisotropy = 4;
  return fabricNormal;
}

export interface FabricOptions {
  /** The rider's own cloth: its edges light up with their flow (FLOW_GLOW). */
  flow?: boolean;
  color: number;
  roughness?: number;
  sheen?: number;
  sheenColor?: number;
  /** Normal map tiling (u around the tube, v along it). */
  repeat?: [number, number];
  normalScale?: number;
  /** 0..1 snow dusting on upward-facing cloth. */
  snow?: number;
  side?: THREE.Side;
  /** How much of the light from snow and sky all round the cloth throws back, against plain matte cloth (1). */
  bounce?: number;
  /** Take the base colour from the geometry's vertex colours (batched meshes). */
  vertexColors?: boolean;
}

/**
 * The headlamp is made to light snow metres ahead. The wearer's own gloves hang half a metre from it and
 * burned out to plain white: up close it now stops getting brighter, as if the eye had adapted to it.
 */
const LAMP_ON_CLOTH = THREE.ShaderChunk.lights_fragment_begin.replace('getSpotLightInfo( spotLight, geometryPosition, directLight );', `$&
		directLight.color *= 5.0 / max(5.0, max(directLight.color.r, max(directLight.color.g, directLight.color.b)));`);

/** The rider's own flow on their jacket, 0..1: its edges light up in the board's neon. */
export const FLOW_GLOW = { value: 0 };
const FLOW_TINT = { value: new THREE.Color(OUTFIT.boardEdge) };

/**
 * Matte nylon / cotton shell: physically based with a soft sheen lobe for the fabric's grazing
 * glow in low sun, a fold normal map, and a snow dusting that settles on upward-facing surfaces.
 */
export function fabric(o: FabricOptions): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    color: o.color,
    roughness: o.roughness ?? 0.82,
    metalness: 0,
    sheen: o.sheen ?? 0.6,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color(o.sheenColor ?? 0xfff1d6),
    side: o.side ?? THREE.FrontSide,
    vertexColors: o.vertexColors ?? false,
  });
  // Open cloth tubes are double-sided; casting shadows from back faces avoids self-shadow acne.
  m.shadowSide = THREE.BackSide;
  const nm = getFabricNormal();
  if (nm) {
    const t = nm.clone();
    t.repeat.set(...(o.repeat ?? [3, 4]));
    t.needsUpdate = true;
    m.normalMap = t;
    m.normalScale.setScalar(o.normalScale ?? 0.35);
  }
  const snow = o.snow ?? 0.35, bounce = o.bounce ?? 1;
  m.onBeforeCompile = (sh) => {
    if (o.flow) {
      sh.uniforms.uFlowGlow = FLOW_GLOW;
      sh.uniforms.uFlowTint = FLOW_TINT;
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uFlowGlow;\nuniform vec3 uFlowTint;');
    }
    if (snow > 0) {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSnowN;\nvarying vec3 vSnowP;')
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvSnowN = normalize(mat3(modelMatrix) * objectNormal);\nvSnowP = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSnowN;\nvarying vec3 vSnowP;')
        .replace('#include <color_fragment>', `#include <color_fragment>
  {
    vec3 sp = vSnowP * 23.0;
    float speck = fract(sin(dot(floor(sp), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    float up = smoothstep(0.35, 0.95, normalize(vSnowN).y);
    float dust = up * ${snow.toFixed(3)} * (0.55 + 0.45 * speck);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.95, 1.0), clamp(dust, 0.0, 0.8));
  }`);
    }
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_begin>', LAMP_ON_CLOTH).replace('#include <opaque_fragment>', `{
    // A rider stands in a bowl of light: bright snow all round, sky above. The cloth's fibres catch it,
    // most where the eye grazes them, so black cloth shows its folds and stands out from its own
    // shadow side. (three gives sheen the direct lights only, and against the sun there are none.)
    vec3 around = reflectedLight.indirectDiffuse / max(diffuseColor.rgb, vec3(1e-3));
    vec3 wn = inverseTransformDirection(normal, viewMatrix);
    #if NUM_DIR_LIGHTS > 0
      vec3 sun = directionalLights[0].color;
      around += mix(sun, vec3(dot(sun, vec3(0.299, 0.587, 0.114))), 0.5) * (0.07 * (0.6 - 0.4 * wn.y)); // the sunlit slope
    #endif
    float graze = 1.0 - min(1.0, abs(dot(normal, normalize(vViewPosition)))); // (a fold turned away is not an edge)
    ${o.flow ? 'outgoingLight += uFlowTint * uFlowGlow * (0.004 + 0.55 * graze * graze * graze);' : ''}
    outgoingLight += around * (${(0.024 * bounce).toFixed(4)} + ${bounce === 1 ? '0.22' : `mix(0.22, ${(0.22 * (0.5 + 0.5 * bounce)).toFixed(4)}, smoothstep(0.8, 2.2, length(vViewPosition)))`} * graze * graze * graze);
  }
  #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `fabric-3-${snow}-${bounce}${o.flow ? '-flow' : ''}`;
  return m;
}
