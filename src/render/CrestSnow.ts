import * as THREE from 'three';
import { farDepth, inFarDepths } from './FarDepth';
import { AIR_GLSL, airUniforms } from './SnowAir';

/** Where snow blows off a mountain: the tops of a heightfield that stand clear of all round them. */
export interface Crest { x: number; y: number; z: number }

/** The tops of a mountain range's outline as seen from its middle, highest first, at least `apart` radians from each other. */
export function crests(pos: ArrayLike<number>, count: number, apart: number): Crest[] {
  const ways = 720, best = new Int32Array(ways).fill(-1), rise = new Float32Array(ways).fill(0.02), step = Math.PI * 2 / ways;
  for (let k = 0; k < pos.length; k += 3) {
    const up = pos[k + 1]! / Math.hypot(pos[k]!, pos[k + 2]!), w = Math.floor((Math.atan2(pos[k + 2]!, pos[k]!) / step + ways) % ways);
    if (up > rise[w]!) { rise[w] = up; best[w] = k; }
  }
  const order = Array.from(best.keys()).filter((w) => best[w]! >= 0).sort((a, b) => rise[b]! - rise[a]!), out: number[] = [];
  for (const w of order) {
    if (out.length >= count) break;
    if (out.every((o) => { const d = Math.abs(o - w); return Math.min(d, ways - d) * step >= apart; })) out.push(w);
  }
  return out.map((w) => { const k = best[w]!; return { x: pos[k]!, y: pos[k + 1]!, z: pos[k + 2]! }; });
}

/**
 * Snow the wind tears off the high crests: from each a banner of it streams away downwind, thick where it
 * leaves the rock, wider and thinner on its way, coming and going with the gusts. One flat strip each,
 * turned to the eye about the wind, all in one draw call; the lumps in it are SnowAir's.
 * `r0`: the range's inner edge (FarDepth: it is hidden by the range's own depths).
 * A banner keeps its own proportions where the range is stretched (Environment.lowerRange): only its crest moves.
 */
export function crestSnow(tops: readonly Crest[], r0: number, light: Record<'uSunDir' | 'uSunCol' | 'uSkyCol' | 'uHaze' | 'uVeil' | 'uTime', THREE.IUniform>): THREE.Mesh {
  const g = new THREE.InstancedBufferGeometry(), strip = new THREE.PlaneGeometry(1, 1, 8, 1);
  g.setAttribute('position', strip.getAttribute('position'));
  g.setIndex(strip.index);
  const at = new Float32Array(tops.length * 4);
  tops.forEach((c, i) => at.set([c.x, c.y, c.z, (i * 0.618) % 1], i * 4));
  g.setAttribute('aTop', new THREE.InstancedBufferAttribute(at, 4));
  g.instanceCount = tops.length;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
    uniforms: { ...airUniforms(), ...light },
    vertexShader: /* glsl */ `
      attribute vec4 aTop;
      varying vec2 vAt;   // metres downwind of the crest, metres over the banner's middle
      varying vec3 vP;
      varying float vSeed;
      varying float vLong;
      void main() {
        float along = position.x + 0.5;
        vSeed = aTop.w;
        vLong = 1100.0 + 900.0 * fract(aTop.w * 7.3);
        vAt = vec2(along * vLong - 12.0, position.y * vLong * 0.5);
        // The wind goes round the viewer to the right (down the slope that is the way the drifting snow
        // on the ground goes too) and a little away, so a banner always streams across the picture and
        // comes out from behind its crest, never at the eye like smoke.
        vec2 out2 = normalize(aTop.xz);
        vec3 wind = normalize(vec3(-out2.y, 0.0, out2.x) + 0.4 * vec3(out2.x, 0.0, out2.y));
        wind = normalize(mat3(modelMatrix) * wind);
        float size = length(modelMatrix[1]);
        vec3 p = (modelMatrix * vec4(aTop.xyz, 1.0)).xyz + (wind * vAt.x + vec3(0.0, vLong * (0.06 * along - 0.09 * along * along), 0.0)) * size;
        vec3 side = normalize(cross(wind, p - cameraPosition));
        p += (side.y < 0.0 ? -side : side) * vAt.y * size;
        vP = p - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        ${farDepth(r0)}
      }`,
    fragmentShader: /* glsl */ `
      ${AIR_GLSL}
      uniform vec3 uSunDir, uSunCol, uSkyCol, uHaze;
      uniform float uVeil, uTime;
      varying vec2 vAt;
      varying vec3 vP;
      varying float vSeed;
      varying float vLong;
      void main() {
        float along = clamp(vAt.x / vLong, 0.0, 1.0), wide = vLong * (0.026 + 0.2 * along);
        // The gusts run down the banner with the wind.
        float run = vAt.x - uTime * 34.0, gust = 0.72 + 0.28 * sin(run * 0.011 + vSeed * 40.0) * sin(run * 0.0043 + vSeed * 91.0);
        // Drawn out along the wind; the fine lumps overtake the large ones.
        vec4 lump = airLump(vec3(run * 0.0024, (vAt.y + 20.0 * along * sin(run * 0.009)) * 0.017, vSeed * 9.0 + uTime * 0.03));
        float off = vAt.y / wide + lump.y * 0.25, body = exp(-off * off * 2.2);
        float a = smoothstep(0.02, 1.0, body * (0.95 + 0.8 * lump.w) - 0.25 * along) * gust * (1.0 - along) * smoothstep(-12.0, 25.0, vAt.x);
        a *= smoothstep(0.5, 0.36, abs(vAt.y / (vLong * 0.5))) * (1.0 - uVeil);
        if (a < 0.004) discard;
        float d = length(vP), toSun = max(dot(vP / d, uSunDir), 0.0);
        // Loose snow lets the light through: brightest with the sun behind it.
        vec3 col = uSkyCol * 0.85 + uSunCol * (0.62 + 0.3 * lump.y + 0.9 * pow(toSun, 6.0));
        col = mix(col, uHaze, 1.0 - exp(-d * 0.00006));
        gl_FragColor = vec4(col, min(0.92, a * 1.3));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = -4;
  return inFarDepths(m);
}
