import * as THREE from 'three';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import { OUTFIT } from '../render/OutfitColors';
import anton from './fonts/anton-typeface.json';
import { CAP, GAP, type Poster } from './WordLayout';

/** A letter's depth, and the dark rim round its white face (how far out, how far back), em. */
const DEPTH = 0.34, RIM = 0.075, RIM_BACK = 0.045, TRACKING = 0.09;
/** Letters a word can hold. */
const MAX_LETTERS = 56;
/** Seconds: one letter coming up, all of them started; one blown away, all of them gone. */
export const IN = 0.42, IN_ALL = 0.3, OUT = 0.5, OUT_ALL = 0.22;

/** One letter, cut from the font once at load: only what can be seen from the front. `part`: 0 face, 2 to 2.4 rim (outside to inside), 3 side. */
interface Glyph { pos: Float32Array; nrm: Int8Array; part: Float32Array; index: Uint16Array; advance: number }

let glyphs: Map<string, Glyph> | null = null;
function cut(): Map<string, Glyph> {
  if (glyphs) return glyphs;
  glyphs = new Map();
  const font = new FontLoader().parse(anton as never);
  for (const ch of Object.keys(anton.glyphs)) {
    const geo = new THREE.ExtrudeGeometry(font.generateShapes(ch, 1), { depth: DEPTH, curveSegments: 4, bevelEnabled: true, bevelThickness: RIM_BACK, bevelSize: RIM, bevelSegments: 1 });
    const p = geo.getAttribute('position'), n = geo.getAttribute('normal'), lids = geo.groups[0]?.count ?? 0;
    const at = new Map<string, number>(), pos: number[] = [], nrm: number[] = [], part: number[] = [], index: number[] = [];
    for (let t = 0; t < p.count; t += 3) {
      const nz = n.getZ(t);
      if (nz < -0.3) continue; // (the back: nobody is there to see it)
      const kind = t < lids ? 0 : nz > 0.3 ? 2 : 3;
      for (let v = t; v < t + 3; v++) {
        const key = `${kind},${p.getX(v).toFixed(4)},${p.getY(v).toFixed(4)},${p.getZ(v).toFixed(4)},${n.getX(v).toFixed(2)},${n.getY(v).toFixed(2)}`;
        let i = at.get(key);
        if (i === undefined) {
          at.set(key, i = part.length);
          pos.push(p.getX(v), p.getY(v), p.getZ(v) - DEPTH / 2);
          nrm.push(Math.round(n.getX(v) * 127), Math.round(n.getY(v) * 127), Math.round(n.getZ(v) * 127));
          part.push(kind === 2 ? 2 + 0.4 * Math.max(0, Math.min(1, (p.getZ(v) - DEPTH) / RIM_BACK)) : kind);
        }
        index.push(i);
      }
    }
    glyphs.set(ch, { pos: new Float32Array(pos), nrm: new Int8Array(nrm), part: new Float32Array(part), index: new Uint16Array(index), advance: anton.glyphs[ch as keyof typeof anton.glyphs].ha / anton.resolution + TRACKING });
    geo.dispose();
  }
  return glyphs;
}

/** Width of a line, em. */
export function measure(text: string): number {
  const g = cut();
  let w = 0;
  for (let i = 0; i < text.length; i++) w += (g.get(text[i]!) ?? g.get(' ')!).advance;
  return Math.max(0, w - TRACKING);
}

/** Every letter moves by itself, on the graphics chip: up out of the snow one after the other, and off in the rider's slipstream. */
const MOVE = /* glsl */ `
  attribute vec4 aLetter; // its middle (m), its turn to come up (0..1), its part
  uniform vec4 uMove; // seconds since it came up, seconds since it leaves (under 0: it stays), the side the rider passes on (0: under it), half its width
  mat3 letterTurn(out float size, out vec3 shift) {
    float a = clamp((uMove.x - aLetter.z * ${IN_ALL.toFixed(3)}) / ${IN.toFixed(3)}, 0.0, 1.0);
    float gate = 1.0 - abs(uMove.z);
    float turn = mix(0.5 - 0.5 * uMove.z * aLetter.x / uMove.w, abs(aLetter.x) / uMove.w, gate); // (the letters nearest the rider first)
    float b = clamp((uMove.y - clamp(turn, 0.0, 1.0) * ${OUT_ALL.toFixed(3)}) / ${OUT.toFixed(3)}, 0.0, 1.0);
    float k = a - 1.0, up = 1.0 + 2.6 * k * k * k + 1.6 * k * k; // (a little too far, and back)
    size = max(0.0, up) * (1.0 - b * b);
    float rx = -1.5 * (1.0 - up), ry = uMove.z * 3.4 * b * b, rz = 0.5 * b * b * sin(aLetter.x * 7.0);
    shift = vec3(uMove.z * 1.4 * b, -1.5 * (1.0 - min(1.0, up)) + (1.7 + 4.0 * gate) * b * b, -7.0 * b * b);
    float cx = cos(rx), sx = sin(rx), cy = cos(ry), sy = sin(ry), cz = cos(rz), sz = sin(rz);
    return mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy) * mat3(1.0, 0.0, 0.0, 0.0, cx, sx, 0.0, -sx, cx) * mat3(cz, sz, 0.0, -sz, cz, 0.0, 0.0, 0.0, 1.0);
  }`;
const BEGIN = /* glsl */ `
  float letterSize; vec3 letterShift; mat3 letterRot = letterTurn(letterSize, letterShift);
  vec3 letterMid = vec3(aLetter.xy, 0.0);
  vec3 transformed = letterRot * ((position - letterMid) * letterSize) + letterMid + letterShift;`;

const rgb = (hex: number): string => { const c = new THREE.Color(hex); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };

interface Look { uMove: { value: THREE.Vector4 }; uNight: { value: number } }

function letterMaterial(u: Look): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ emissive: 0xffffff });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${MOVE}\nvarying vec4 vLetter;`)
      .replace('#include <beginnormal_vertex>', `${BEGIN}\nvec3 objectNormal = letterRot * normal;\nvLetter = vec4(position.xy, aLetter.w, 0.0);`)
      .replace('#include <begin_vertex>', '');
    // By day: a white face that glows a little over the snow, in a deep blue rim that cuts it out of the white.
    // In the dark a line of the board's own neon runs round it, the blue still between it and the white.
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vLetter;\nuniform vec4 uMove;\nuniform float uNight;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float face = 1.0 - step(1.5, vLetter.z), gold = step(0.5, vLetter.z) * face, side = step(2.5, vLetter.z);
        diffuseColor.rgb = mix(mix(${rgb(0x0a1c38)}, ${rgb(0x1c3f70)}, side), mix(vec3(0.9), ${rgb(0xffbe32)}, gold), face);`)
      .replace('#include <emissivemap_fragment>', `
        vec3 neon = ${rgb(OUTFIT.boardEdge)};
        vec3 lit = mix(vec3(0.95, 1.0, 1.08), ${rgb(0xffb020)} * 0.75, gold) * (1.0 - 0.3 * uNight); // (never into the bloom: a whole word of it would white out the night)
        // One bright band runs over the name once it stands.
        float band = vLetter.x + vLetter.y * 0.35 + uMove.w * 1.5 - (uMove.x - 0.55) * uMove.w * 7.0;
        lit += vec3(0.6, 0.65, 0.7) * exp(-band * band * 2.2) * step(0.3, uMove.x);
        totalEmissiveRadiance = mix(neon * uNight * mix(2.2 * (1.0 - smoothstep(0.1, 0.24, vLetter.z - 2.0)), 0.3, side), lit, face);`);
  };
  m.customProgramCacheKey = () => 'trick-word';
  return m;
}

function shadowMaterial(u: Look): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial();
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${MOVE}`).replace('#include <begin_vertex>', BEGIN);
  };
  m.customProgramCacheKey = () => 'trick-word-shadow';
  return m;
}

const POOL_VERT = 'varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const POOL_FRAG = 'uniform vec3 uColor; uniform float uLight; varying vec2 vUv; void main() { float r = max(0.0, 1.0 - length(vUv)); gl_FragColor = vec4(uColor * r * r * uLight, 1.0); }';

/**
 * One word standing in the world: all its letters, faces, rims and sides in one mesh over buffers
 * sized once, one draw call (one more for the light it lays on the snow in the dark, one for its shadow
 * where there are shadows). Solid, so nothing is sorted or blended.
 */
export class WordMesh {
  readonly group = new THREE.Group();
  /** Metres of the block as it stands. */
  width = 0;
  height = 0;
  private readonly u: Look = { uMove: { value: new THREE.Vector4(0, -1, 1, 1) }, uNight: { value: 0 } };
  private readonly geo = new THREE.BufferGeometry();
  private readonly mesh: THREE.Mesh;
  private readonly pool: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly pos: THREE.BufferAttribute;
  private readonly nrm: THREE.BufferAttribute;
  private readonly letter: THREE.BufferAttribute;
  private readonly index: THREE.BufferAttribute;

  constructor(shadow: boolean) {
    let v = 0, t = 0;
    for (const g of cut().values()) { v += g.part.length; t += g.index.length; }
    // (room for average letters; a word of nothing but the heaviest ones is cut off at the end)
    const n = Math.min(65535, Math.ceil((v / cut().size) * 1.25) * MAX_LETTERS), m = Math.ceil((t / cut().size) * 1.25) * MAX_LETTERS;
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.nrm = new THREE.BufferAttribute(new Int8Array(n * 4), 4, true).setUsage(THREE.DynamicDrawUsage);
    this.letter = new THREE.BufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.index = new THREE.BufferAttribute(new Uint16Array(m), 1).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.pos);
    this.geo.setAttribute('normal', this.nrm);
    this.geo.setAttribute('aLetter', this.letter);
    this.geo.setIndex(this.index);
    this.geo.setDrawRange(0, 0);
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    this.mesh = new THREE.Mesh(this.geo, letterMaterial(this.u));
    this.mesh.castShadow = shadow;
    if (shadow) this.mesh.customDepthMaterial = shadowMaterial(this.u);
    const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.pool = new THREE.Mesh(flat, new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(OUTFIT.boardEdge) }, uLight: { value: 0 } }, vertexShader: POOL_VERT, fragmentShader: POOL_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    }));
    this.pool.visible = false;
    this.group.add(this.mesh, this.pool);
    this.group.visible = false;
  }

  /** Sets the words, `em` metres to the em, the block's foot at y = 0 and its middle at x = 0. Once per trick. */
  set(p: Poster, em: number): void {
    const g = cut(), pos = this.pos.array as Float32Array, nrm = this.nrm.array as Int8Array, let4 = this.letter.array as Float32Array, idx = this.index.array as Uint16Array;
    let v = 0, t = 0, y = p.height, letters = 0, seen = 0;
    for (const l of p.lines) letters += l.text.length;
    for (const l of p.lines) {
      const k = l.size * em, gold = l.kind === 'gold' ? 1 : 0;
      y -= l.size * CAP;
      let x = (-l.width / 2) * k;
      for (let i = 0; i < l.text.length; i++, seen++) {
        const c = g.get(l.text[i]!) ?? g.get(' ')!, n = c.part.length;
        if ((v + n) * 3 > pos.length || t + c.index.length > idx.length) break;
        const mx = x + ((c.advance - TRACKING) / 2) * k, my = (y + (l.size * CAP) / 2) * em, turn = letters > 1 ? seen / (letters - 1) : 0;
        for (let j = 0; j < c.index.length; j++) idx[t++] = v + c.index[j]!;
        for (let j = 0; j < n; j++, v++) {
          pos[v * 3] = x + c.pos[j * 3]! * k; pos[v * 3 + 1] = y * em + c.pos[j * 3 + 1]! * k; pos[v * 3 + 2] = c.pos[j * 3 + 2]! * k;
          nrm[v * 4] = c.nrm[j * 3]!; nrm[v * 4 + 1] = c.nrm[j * 3 + 1]!; nrm[v * 4 + 2] = c.nrm[j * 3 + 2]!;
          let4[v * 4] = mx; let4[v * 4 + 1] = my; let4[v * 4 + 2] = turn; let4[v * 4 + 3] = c.part[j]! === 0 ? gold : c.part[j]!;
        }
        x += c.advance * k;
      }
      y -= GAP;
    }
    this.width = p.width * em;
    this.height = p.height * em;
    this.geo.setDrawRange(0, t);
    this.geo.boundingSphere!.center.set(0, this.height / 2, 0);
    this.geo.boundingSphere!.radius = Math.hypot(this.width, this.height) / 2 + 3; // (letters flying off)
    for (const a of [this.pos, this.nrm, this.letter]) { a.clearUpdateRanges(); a.addUpdateRange(0, v * a.itemSize); a.needsUpdate = true; }
    this.index.clearUpdateRanges(); this.index.addUpdateRange(0, t); this.index.needsUpdate = true;
  }

  /** Triangles it draws now. */
  get triangles(): number { return this.geo.drawRange.count / 3; }

  /** The light on the snow: how far under the block's foot the snow lies and how it falls (its normal, in the word's own space). */
  lay(drop: number, normal: THREE.Vector3 | null): void {
    this.pool.userData['on'] = normal !== null;
    if (!normal) return;
    this.pool.position.set(0, 0.12 - drop, 0.8);
    this.pool.quaternion.setFromUnitVectors(UP, normal);
    this.pool.scale.set(this.width * 1.9 + 3, 1, this.height * 1.6 + 5);
  }

  /** Per frame: seconds since it came, seconds since it began to leave (under 0: it stays), the side it is passed on (0: under it), how dark it is (0..1). */
  move(age: number, leaving: number, side: number, night: number): void {
    this.u.uMove.value.set(age, leaving, side, Math.max(0.5, this.width / 2));
    night = night * night * (3 - 2 * night); // (as the board's glow builds up)
    this.u.uNight.value = night * night;
    const light = night * Math.min(1, age / 0.5) * (leaving > 0 ? Math.max(0, 1 - leaving / 0.4) : 1);
    this.pool.visible = light > 0.02 && this.pool.userData['on'] === true;
    this.pool.material.uniforms['uLight']!.value = light * 0.5;
  }
}
const UP = new THREE.Vector3(0, 1, 0);
