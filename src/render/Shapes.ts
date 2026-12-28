import * as THREE from 'three';
import { NIGHT_GLOW } from './BoardModel';

/**
 * How the game's machines are built (the helicopter, the ropeways): shapes gathered into one bag of
 * triangles per material, laid finer or coarser for each distance they are seen from, and paint and
 * glass that mirror sky and snow without an environment map.
 */

/** A white spot in every machine's picture, for all that has a plain colour. */
export const PLAIN = new THREE.Vector2(0.004, 0.996);

const p0 = new THREE.Vector3(), p1 = new THREE.Vector3();

/** The desktop's build, the headset's and the phones', and what the latter show from FAR_OFF on. */
export type Detail = 'fine' | 'light' | 'far';
export const pick = (how: Detail, fine: number, light: number, far: number): number => (how === 'fine' ? fine : how === 'light' ? light : far);

/** Triangles being gathered: place, normal, colour, and spot in the paint job. */
export class Bag {
  /** `how`: how finely its shapes are laid. Far off, what is thinner than a finger's length is left out. */
  constructor(readonly how: Detail = 'fine') {}
  readonly pos: number[] = []; readonly nor: number[] = []; readonly col: number[] = []; readonly uv: number[] = [];
  private readonly c = new THREE.Color();

  vert(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, u: number, v: number): void {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.col.push(c.r, c.g, c.b); this.uv.push(u, v);
  }

  /** A finished shape in one colour. */
  add(g: THREE.BufferGeometry, hex: number, dim?: (p: THREE.Vector3) => number): this {
    const f = g.index ? g.toNonIndexed() : g, p = f.getAttribute('position'), n = f.getAttribute('normal');
    this.c.set(hex); // (once: turning it into linear light for every corner was most of the work)
    const { r, g: green, b } = this.c;
    for (let i = 0; i < p.count; i++) {
      p0.fromBufferAttribute(p, i); p1.fromBufferAttribute(n, i);
      if (dim) this.c.setRGB(r, green, b).multiplyScalar(dim(p0));
      this.vert(p0, p1, this.c, PLAIN.x, PLAIN.y);
    }
    return this;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, turn?: THREE.Euler): this {
    const thin = Math.min(w, h, d);
    // (of the thin strips far off only the bright straps on the seats still tell)
    if (this.how === 'far' && (thin < 0.01 || Math.max(w, h, d) * thin < (thin < 0.015 ? 0.006 : 0.013))) return this;
    let g: THREE.BufferGeometry = new THREE.BoxGeometry(w, h, d);
    // A flat strip as thin as paint: only its two broad faces.
    if (this.how !== 'fine' && thin < 0.015 && w + h + d - thin - Math.max(w, h, d) > 2 * thin) {
      const side = thin === w ? 0 : thin === h ? 2 : 4;
      g = g.toNonIndexed();
      for (const name of ['position', 'normal', 'uv']) { const a = g.getAttribute(name), n = a.itemSize * 6; g.setAttribute(name, new THREE.BufferAttribute((a.array as Float32Array).slice(side * n, (side + 2) * n), a.itemSize)); }
    }
    if (turn) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(turn));
    return this.add(g.translate(x, y, z), hex);
  }

  /** A round part of (across, up) pieces on the desktop, fewer elsewhere. `size`: how big it is (m). */
  ball(size: number, across: number, up: number, ...part: number[]): THREE.SphereGeometry {
    const k = pick(this.how, 1, 0.7, 0.45);
    return new THREE.SphereGeometry(size, Math.max(5, Math.round(across * k)), Math.max(3, Math.round(up * k)), ...part);
  }

  /** As many sides for something round. */
  sides(n: number): number { return Math.max(this.how === 'far' ? 4 : 5, Math.round(n * pick(this.how, 1, 0.65, 0.4))); }

  rod(points: readonly (readonly [number, number, number])[], r: number, hex: number, steps = 10, sides = 8): this {
    if (this.how === 'far' && r < 0.02) return this;
    if (this.how !== 'fine') {
      // (what is as thin as a finger shows no edges; its ends sit in something, or are too small to see into)
      sides = this.how === 'far' ? 3 : r < 0.02 ? 3 : Math.max(5, sides - 2);
      steps = Math.max(points.length > 2 ? points.length - 1 : 1, Math.round(steps * pick(this.how, 1, 0.6, 0.3)));
    }
    const path = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
    this.add(new THREE.TubeGeometry(path, steps, r, sides), hex);
    if (this.how === 'fine' || (this.how === 'light' && r > 0.045)) for (const at of [0, 1]) this.add(new THREE.SphereGeometry(r, sides, pick(this.how, 5, 4, 3)).translate(...points[at ? points.length - 1 : 0]!), hex);
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}

/** Sorted, with no two closer than `gap`; the values of `keep` always stay. */
export function lines(keep: readonly number[], fill: readonly number[], gap: number): number[] {
  const out = [...keep];
  for (const f of fill) if (out.every((o) => Math.abs(o - f) > gap)) out.push(f);
  return out.sort((a, b) => a - b);
}

/** Sky and snow mirrored in paint and glass, from the light that is there: no environment map to load. */
export function mirror(m: THREE.MeshStandardMaterial, low: number, high: number, glow = false): void {
  m.onBeforeCompile = (sh) => {
    if (glow) sh.uniforms.uGlow = NIGHT_GLOW;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${glow ? 'uniform float uGlow;' : ''}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_HEMI_LIGHTS > 0
        {
          vec3 r = reflect(-geometryViewDir, normal), up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float h = dot(r, up), face = clamp(dot(geometryViewDir, normal), 0.0, 1.0), f = mix(${low.toFixed(2)}, ${high.toFixed(2)}, pow(1.0 - face, 4.0));
          vec3 sky = mix(hemisphereLights[0].groundColor * 0.55, hemisphereLights[0].skyColor * mix(1.25, 0.6, smoothstep(0.0, 0.8, h)), smoothstep(-0.06, 0.05, h));
          reflectedLight.indirectSpecular += sky * f;
          ${m.transparent ? 'diffuseColor.a = min(1.0, diffuseColor.a + f * 0.8);' : ''}
        }
        #endif`)
      // The green in the paint glows at night like the edge of the board.
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${glow ? 'totalEmissiveRadiance += diffuseColor.rgb * uGlow * smoothstep(0.25, 0.6, diffuseColor.g - diffuseColor.r) * 1.6;' : ''}`);
  };
  m.customProgramCacheKey = () => `heli ${low} ${high} ${glow}`;
}
