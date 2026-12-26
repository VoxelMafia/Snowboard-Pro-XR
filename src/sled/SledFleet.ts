import * as THREE from 'three';
import { NIGHT_GLOW } from '../render/BoardModel';
import type { Detail } from '../render/Shapes';
import { BAR, HEADLIGHT, LIVERY, PITCH, SKI_X, SPINDLE_Z, TAILLIGHT, sledGeometry } from './SledShape';

/** Colours a sled can wear in place of the paint's green; the first is that green, the player's. */
export const TINTS: readonly number[] = [0x4fe62f, 0xff2a6d, 0x14c8ff, 0xffb01a, 0xa64dff, 0xff5a1f];

/** How a sled is drawn this frame. */
export interface SledLook {
  /** The bar and the skis turned, rad, + to its left. */
  steer: number;
  /** The body down on its springs, m. */
  squash: number;
  /** How far it has driven, m (turns the track). */
  roll: number;
  /** Its lamps, 0 off .. 1 on, and the brake light. */
  lamps: number;
  brake: number;
  /** Which of TINTS. */
  tint: number;
}
export const sledLook = (tint = 0): SledLook => ({ steer: 0, squash: 0, roll: 0, lamps: 0, brake: 0, tint });

/** Up to this far (m) with every rivet, and up to this far with the plain build; beyond only its big shapes. */
const REACH = { desktop: [20, 75], light: [0, 16] } as const;

const f = (x: number): string => x.toFixed(4);
const BAR_AXIS = new THREE.Vector3(0, 0.11, -0.08).normalize();
/** The moving parts, in the vertex shader: skis about their spindles, bar about its post, springs, track. */
const MOVES = /* glsl */ `
  attribute vec2 aHow, aWay;
  attribute vec4 iDrive;
  attribute vec3 iTint;
  varying float vGloss;
  varying vec3 vTint;
  vec3 about(vec3 v, vec3 axis, float a) { float c = cos(a), s = sin(a); return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c); }
  vec3 sledPart(vec3 v, float place) {
    float kind = aHow.x;
    if (kind > 3.5) return v + place * vec3(0.0, aWay * iDrive.z);
    if (kind > 2.5) { vec3 o = place * vec3(0.0, ${f(BAR.y)}, ${f(BAR.z)}); v = o + about(v - o, vec3(0.0, ${f(BAR_AXIS.y)}, ${f(BAR_AXIS.z)}), iDrive.x); }
    else if (kind > 0.5) { vec3 o = place * vec3(kind < 1.5 ? ${f(SKI_X)} : -${f(SKI_X)}, 0.0, ${f(SPINDLE_Z)}); v = o + about(v - o, vec3(0.0, 1.0, 0.0), iDrive.x); }
    v.y -= place * iDrive.y * aWay.x;
    return v;
  }`;

/** One material for the whole machine: rubber to polished paint by the vertex, sky and snow mirrored in what shines. */
function material(map: THREE.Texture | null): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map, roughness: 0.5, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = NIGHT_GLOW;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${MOVES}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = sledPart(normal, 0.0);\nif (aHow.x > 3.5) objectNormal = normal;')
      .replace('#include <begin_vertex>', 'vec3 transformed = sledPart(position, 1.0);\nvGloss = aHow.y; vTint = iTint;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlow;\nvarying float vGloss;\nvarying vec3 vTint;\nfloat accent;')
      // The green of the paint is whatever colour this sled wears.
      .replace('#include <color_fragment>', `#include <color_fragment>
        accent = smoothstep(0.06, 0.3, diffuseColor.g - max(diffuseColor.r, diffuseColor.b));
        diffuseColor.rgb = mix(diffuseColor.rgb, vTint * min(1.2, diffuseColor.g * 1.28), accent);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.95, 0.2, vGloss);')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_HEMI_LIGHTS > 0
        {
          vec3 r = reflect(-geometryViewDir, normal), up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float h = dot(r, up), face = clamp(dot(geometryViewDir, normal), 0.0, 1.0), f = mix(0.10, 0.75, pow(1.0 - face, 4.0)) * vGloss * vGloss;
          vec3 sky = mix(hemisphereLights[0].groundColor * 0.55, hemisphereLights[0].skyColor * mix(1.25, 0.6, smoothstep(0.0, 0.8, h)), smoothstep(-0.06, 0.05, h));
          reflectedLight.indirectSpecular += sky * f;
        }
        #endif`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * uGlow * accent * 1.5;');
  };
  m.customProgramCacheKey = () => 'sled';
  return m;
}

/** The paint job: graphite, a white sweep, the blaze, the game's name along the tunnel. */
function livery(wide: number): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const W = wide, H = (wide * 3) / 4, band = H / 3, canvas = document.createElement('canvas'), { z0, zSpan, y0, ySpan, xSpan } = LIVERY;
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d')!, tex = new THREE.CanvasTexture(canvas), px = W / 2048;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const shape = (X: (a: number) => number, Y: (b: number) => number) => (colour: string, first: readonly [number, number], ...rest: (readonly number[])[]): void => {
    g.beginPath(); g.moveTo(X(first[0]), Y(first[1]));
    for (const r of rest) r.length === 2 ? g.lineTo(X(r[0]!), Y(r[1]!)) : g.bezierCurveTo(X(r[0]!), Y(r[1]!), X(r[2]!), Y(r[3]!), X(r[4]!), Y(r[5]!));
    g.closePath(); g.fillStyle = colour; g.fill();
  };
  const draw = (): void => {
    for (const left of [true, false]) {
      const top = left ? 0 : band, X = (z: number): number => (left ? 1 - (z - z0) / zSpan : (z - z0) / zSpan) * W, Y = (y: number): number => top + band - ((y - y0) / ySpan) * band, fill = shape(X, Y);
      g.save(); g.beginPath(); g.rect(0, top, W, band); g.clip();
      const base = g.createLinearGradient(0, Y(1), 0, Y(0.3));
      base.addColorStop(0, '#39414b'); base.addColorStop(0.5, '#20262d'); base.addColorStop(1, '#101318');
      g.fillStyle = base; g.fillRect(0, top, W, band);
      // Over the flank: white from the nose, broken by the blaze.
      fill('#eef3f7', [1.45, 0.62], [0.95, 0.7, 0.7, 0.74, 0.42, 0.98], [0.28, 0.98], [0.42, 0.76, 0.7, 0.6, 1.45, 0.52]);
      fill('#4fe62f', [1.45, 0.5], [0.86, 0.58, 0.6, 0.62, 0.3, 0.86], [0.1, 0.86], [0.3, 0.62, 0.5, 0.52, 0.9, 0.46], [1.1, 0.42, 1.2, 0.42, 1.45, 0.42]);
      fill('#b9ff9f', [1.2, 0.555], [0.8, 0.6, 0.62, 0.64, 0.38, 0.84], [0.35, 0.84], [0.56, 0.65, 0.76, 0.59, 1.2, 0.54]);
      // The tunnel: brushed, with the blaze running out along it.
      const metal = g.createLinearGradient(0, Y(0.51), 0, Y(0.3));
      metal.addColorStop(0, '#59626c'); metal.addColorStop(1, '#2a3037');
      g.fillStyle = metal; g.fillRect(Math.min(X(0.33), X(-1.7)), Y(0.51), Math.abs(X(0.33) - X(-1.7)), Y(0.28) - Y(0.51));
      g.strokeStyle = 'rgba(255,255,255,.035)'; g.lineWidth = 1;
      for (let y = 0.29; y < 0.51; y += 0.0035) { g.beginPath(); g.moveTo(X(0.33), Y(y)); g.lineTo(X(-1.7), Y(y)); g.stroke(); }
      fill('#4fe62f', [0.33, 0.36], [-0.3, 0.38, -0.9, 0.4, -1.7, 0.485], [-1.7, 0.45], [-0.9, 0.375, -0.3, 0.355, 0.33, 0.335]);
      g.fillStyle = 'rgba(210,218,226,.75)';
      for (let z = -1.6; z < 0.3; z += 0.09) { g.beginPath(); g.arc(X(z), Y(0.493), 3.2 * px, 0, 7); g.fill(); }
      const word = (text: string, z: number, y: number, high: number, colour: string, lean: number): void => {
        const mx = W / zSpan, my = band / ySpan;
        g.save(); g.translate(X(z), Y(y)); g.rotate(lean * (left ? 1 : -1)); g.scale(mx / my, 1); g.transform(1, 0, left ? 0.18 : -0.18, 1, 0, 0);
        g.font = `${high * my}px Anton, Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = colour; g.fillText(text, 0, 0); g.restore();
      };
      word('SNOWBOARD PRO XR', -1.16, 0.41, 0.075, '#ffffff', 0.05);
      word('PRO XR', 0.7, 0.595, 0.085, '#14181d', 0.14);
      word('165', 0.7, 0.45, 0.075, '#dfe7ee', 0);
      g.restore();
    }
    // The hood from above: a dark spine between two bright edges.
    const X = (z: number): number => ((z - z0) / zSpan) * W, Y = (x: number): number => H - (0.5 + x / xSpan) * band;
    g.save(); g.beginPath(); g.rect(0, 2 * band, W, band); g.clip();
    g.fillStyle = '#eef3f7'; g.fillRect(0, 2 * band, W, band);
    for (const s of [1, -1]) {
      const fill = shape(X, (x) => Y(s * x));
      fill('#4fe62f', [1.4, 0.05], [1.0, 0.1, 0.8, 0.12, 0.3, 0.2], [0.3, 0.115], [0.8, 0.07, 1.0, 0.055, 1.4, 0.02]);
      fill('#171b20', [1.4, 0], [1.4, 0.03], [1.0, 0.045, 0.8, 0.06, 0.3, 0.1], [0.3, 0]);
    }
    g.save(); g.translate(X(0.72), Y(0)); g.rotate(Math.PI / 2); g.scale((band / xSpan) / (W / zSpan), 1);
    g.font = `${0.075 * (W / zSpan)}px Anton, Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText('XR', 0, 0); g.restore();
    g.restore();
    g.fillStyle = '#fff'; g.fillRect(0, 0, 22 * px, 14 * px);
    tex.needsUpdate = true;
  };
  draw();
  void document.fonts?.load('40px Anton').then((l) => { if (l.length) draw(); }, () => undefined);
  return tex;
}

/** The lamps' glow: round lights that face the eye, seen from the side they shine to. */
const LAMPS: readonly { at: THREE.Vector3; size: number; hex: number; back: boolean }[] = [
  { at: new THREE.Vector3(0.17, HEADLIGHT.y, HEADLIGHT.z), size: 0.5, hex: 0xeaf4ff, back: false },
  { at: new THREE.Vector3(-0.17, HEADLIGHT.y, HEADLIGHT.z), size: 0.5, hex: 0xeaf4ff, back: false },
  { at: TAILLIGHT, size: 0.4, hex: 0xff2418, back: true },
];
function lampGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), at: number[] = [], corner: number[] = [], col: number[] = [], back: number[] = [], c = new THREE.Color();
  for (const l of LAMPS) for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
    c.set(l.hex);
    at.push(l.at.x, l.at.y, l.at.z); corner.push(u, v, l.size); col.push(c.r, c.g, c.b); back.push(l.back ? 1 : 0);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 3));
  g.setAttribute('aColour', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aBack', new THREE.Float32BufferAttribute(back, 1));
  return g;
}
function lampMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: `attribute vec3 aCorner, aColour; attribute float aBack; attribute vec2 iLamp; varying vec2 vC; varying vec3 vCol;
      void main() {
        vC = aCorner.xy;
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vec3 way = normalize((modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, aBack > 0.5 ? -1.0 : 1.0, 0.0)).xyz), eye = normalize(-mv.xyz);
        float faces = smoothstep(-0.05, 0.5, dot(way, eye)), on = aBack > 0.5 ? max(iLamp.x * 0.45, iLamp.y) : iLamp.x;
        vCol = aColour * on * faces;
        mv.xyz += eye * 0.12;
        mv.xy += aCorner.xy * aCorner.z * (0.4 + 0.6 * on) * (0.6 + 0.4 * faces);
        gl_Position = on * faces > 0.01 ? projectionMatrix * mv : vec4(0.0, 0.0, 2.0, 1.0);
      }`,
    fragmentShader: 'varying vec2 vC; varying vec3 vCol; void main() { float r = length(vC); if (r > 1.0) discard; float a = pow(1.0 - r, 3.0) + 1.6 * smoothstep(0.2, 0.07, r); gl_FragColor = vec4(vCol * a, 1.0); }',
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
}

/** All sleds of one level of detail, drawn at once. */
class Batch {
  readonly mesh: THREE.InstancedMesh;
  readonly drive: THREE.InstancedBufferAttribute;
  readonly tint: THREE.InstancedBufferAttribute;
  constructor(detail: Detail, max: number, m: THREE.Material, shadows: boolean) {
    const from = sledGeometry(detail), g = new THREE.BufferGeometry(), dyn = (size: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(max * size), size).setUsage(THREE.DynamicDrawUsage);
    for (const [name, a] of Object.entries(from.attributes)) g.setAttribute(name, a);
    g.setAttribute('iDrive', this.drive = dyn(4));
    g.setAttribute('iTint', this.tint = dyn(3));
    this.mesh = new THREE.InstancedMesh(g, m, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = shadows;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }
  flush(): void {
    this.mesh.visible = this.mesh.count > 0;
    if (!this.mesh.visible) return;
    this.mesh.instanceMatrix.needsUpdate = this.drive.needsUpdate = this.tint.needsUpdate = true;
  }
}

/**
 * Every snowmobile in the world: yours, your friends', the parked ones and those that work the far
 * slopes. Each frame whoever has one puts it here; they are drawn together, one draw for each level of
 * detail in use and one for all lamps, and none when there is nothing to see. Nothing is allocated.
 */
export class SledFleet {
  readonly group = new THREE.Group();
  private readonly batches: readonly (Batch | null)[];
  private readonly lamps: THREE.InstancedMesh;
  private readonly lit: THREE.InstancedBufferAttribute;
  private readonly tints = TINTS.map((t) => new THREE.Color(t));
  private readonly reach: readonly [number, number];
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3(0, 0, -1);
  private readonly m = new THREE.Matrix4();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private night = 0;

  constructor(desktop: boolean, private readonly max = 20) {
    this.reach = desktop ? REACH.desktop : REACH.light;
    const map = livery(desktop ? 2048 : 1024), make = (d: Detail, shadows: boolean): Batch => new Batch(d, max, material(map), shadows);
    this.batches = [desktop ? make('fine', true) : null, make('light', desktop), make('far', false)];
    const g = lampGeometry();
    g.setAttribute('iLamp', this.lit = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage));
    this.lamps = new THREE.InstancedMesh(g, lampMaterial(), max);
    this.lamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.lamps.frustumCulled = false;
    this.lamps.renderOrder = 6;
    this.lamps.count = 0;
    this.lamps.visible = false;
    for (const b of this.batches) if (b) this.group.add(b.mesh);
    this.group.add(this.lamps);
  }

  /** 0 day .. 1 night. */
  setNight(k: number): void { this.night = k; }

  /** A new frame, seen from `eye` (render space) looking along `look`. */
  begin(eye: THREE.Vector3, look: THREE.Vector3): void {
    this.eye.copy(eye); this.look.copy(look);
    for (const b of this.batches) if (b) b.mesh.count = 0;
    this.lamps.count = 0;
  }

  /** One sled standing at `at` (render space), turned by `q`. */
  put(at: THREE.Vector3, q: THREE.Quaternion, s: SledLook): void {
    const dx = at.x - this.eye.x, dy = at.y - this.eye.y, dz = at.z - this.eye.z, off = Math.hypot(dx, dy, dz);
    // Well behind the back it need not be drawn (near by it may still throw its shadow into the picture).
    if (off > 9 && dx * this.look.x + dy * this.look.y + dz * this.look.z < -0.1 * off) return;
    const b = (off < this.reach[0] ? this.batches[0] : null) ?? (off < this.reach[1] ? this.batches[1]! : this.batches[2]!), i = b.mesh.count;
    if (i >= this.max) return;
    b.mesh.count = i + 1;
    this.m.compose(at, q, this.one);
    b.mesh.setMatrixAt(i, this.m);
    const d = b.drive.array, c = this.tints[s.tint % this.tints.length]!;
    d[i * 4] = s.steer; d[i * 4 + 1] = s.squash; d[i * 4 + 2] = s.roll - Math.floor(s.roll / PITCH) * PITCH;
    c.toArray(b.tint.array, i * 3);
    if (s.lamps * (0.25 + this.night) <= 0.01 && s.brake <= 0.01) return;
    const l = this.lamps.count;
    if (l >= this.max) return;
    this.lamps.count = l + 1;
    // (the lamps sit on the body, which rides on the springs)
    this.m.elements[13]! -= s.squash;
    this.lamps.setMatrixAt(l, this.m);
    this.lit.array[l * 2] = s.lamps * (0.22 + 0.78 * this.night); this.lit.array[l * 2 + 1] = s.brake;
  }

  end(): void {
    for (const b of this.batches) b?.flush();
    this.lamps.visible = this.lamps.count > 0;
    if (this.lamps.visible) this.lamps.instanceMatrix.needsUpdate = this.lit.needsUpdate = true;
  }

  /** One of each drawn once out of sight, so that its shaders are made before the ride: returns how to put things back. */
  rehearse(): () => void {
    const all = [...this.batches.flatMap((b) => (b ? [b.mesh] : [])), this.lamps], was = all.map((o) => [o.visible, o.count] as const);
    for (const o of all) { o.visible = true; o.count = Math.max(1, o.count); }
    return () => all.forEach((o, i) => { [o.visible, o.count] = was[i]!; });
  }
}
