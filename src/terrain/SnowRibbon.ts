import {
  NormalBlending,
  DoubleSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  Mesh,
  ShaderMaterial,
  type Vector3,
} from 'three';

/**
 * Glowing carve trail as a fixed ring buffer of independent quads. Writing a new segment
 * overwrites the oldest slot; nothing is allocated after construction. Fades by age in the shader.
 */
export class SnowRibbon {
  readonly mesh: Mesh;
  private readonly pos: Float32Array;
  private readonly birth: Float32Array;
  private readonly glow: Float32Array;
  private readonly posAttr: BufferAttribute;
  private readonly birthAttr: BufferAttribute;
  private readonly glowAttr: BufferAttribute;
  private readonly mat: ShaderMaterial;
  private head = 0;
  private hasLast = false;
  private readonly last = new Float32Array(7); // lx,ly,lz, rx,ry,rz, glow
  private lastBirth = 0;

  constructor(
    readonly segments = 600,
    readonly halfWidth = 0.12,
    life = 6,
    color = new Color(0x19d9ff),
  ) {
    const v = segments * 4;
    this.pos = new Float32Array(v * 3);
    this.birth = new Float32Array(v).fill(-1e6);
    this.glow = new Float32Array(v);
    const idx = new Uint32Array(segments * 6);
    for (let i = 0; i < segments; i++) {
      const b = i * 4;
      idx.set([b, b + 2, b + 1, b + 1, b + 2, b + 3], i * 6);
    }
    const g = new BufferGeometry();
    this.posAttr = new BufferAttribute(this.pos, 3);
    this.birthAttr = new BufferAttribute(this.birth, 1);
    this.glowAttr = new BufferAttribute(this.glow, 1);
    g.setAttribute('position', this.posAttr);
    g.setAttribute('aBirth', this.birthAttr);
    g.setAttribute('aGlow', this.glowAttr);
    const sideAttr = new Float32Array(v);
    for (let i = 0; i < v; i++) sideAttr[i] = i & 1;
    g.setAttribute('aSide', new BufferAttribute(sideAttr, 1));
    g.setIndex(new BufferAttribute(idx, 1));
    this.mat = new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uLife: { value: life }, uColor: { value: color } },
      vertexShader: /* glsl */ `
        attribute float aBirth; attribute float aGlow; attribute float aSide;
        varying float vSide;
        uniform float uTime; uniform float uLife;
        varying float vA;
        void main() {
          float age = clamp((uTime - aBirth) / uLife, 0.0, 1.0);
          vA = aGlow * (1.0 - age) * (1.0 - age);
          vSide = aSide;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying float vA; varying float vSide;
        void main() {
          float e = 1.0 - abs(vSide * 2.0 - 1.0); // 0 at edges, 1 in the middle
          vec3 col = mix(uColor, vec3(0.92, 1.0, 1.0), pow(e, 3.0) * 0.85 * vA);
          gl_FragColor = vec4(col * (0.8 + 0.6 * vA), min(1.0, vA * 1.4) * smoothstep(0.0, 0.7, e));
        }`,
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** Add a trail point: centre p (render space), unit lateral direction side, glow 0..1. */
  push(p: Vector3, side: Vector3, glow: number, time: number): void {
    const w = this.halfWidth;
    const lx = p.x - side.x * w, ly = p.y - side.y * w, lz = p.z - side.z * w;
    const rx = p.x + side.x * w, ry = p.y + side.y * w, rz = p.z + side.z * w;
    if (this.hasLast) {
      const b = this.head * 4;
      const P = this.pos, L = this.last;
      P[b * 3] = L[0]!; P[b * 3 + 1] = L[1]!; P[b * 3 + 2] = L[2]!;
      P[b * 3 + 3] = L[3]!; P[b * 3 + 4] = L[4]!; P[b * 3 + 5] = L[5]!;
      P[b * 3 + 6] = lx; P[b * 3 + 7] = ly; P[b * 3 + 8] = lz;
      P[b * 3 + 9] = rx; P[b * 3 + 10] = ry; P[b * 3 + 11] = rz;
      this.birth[b] = this.lastBirth; this.birth[b + 1] = this.lastBirth;
      this.birth[b + 2] = time; this.birth[b + 3] = time;
      this.glow[b] = L[6]!; this.glow[b + 1] = L[6]!; this.glow[b + 2] = glow; this.glow[b + 3] = glow;
      this.markDirty(this.head);
      this.head = (this.head + 1) % this.segments;
    }
    const L = this.last;
    L[0] = lx; L[1] = ly; L[2] = lz; L[3] = rx; L[4] = ry; L[5] = rz; L[6] = glow;
    this.lastBirth = time;
    this.hasLast = true;
  }

  private dirtyMin = Infinity;
  private dirtyMax = -1;
  private markDirty(seg: number): void {
    if (seg < this.dirtyMin) this.dirtyMin = seg;
    if (seg > this.dirtyMax) this.dirtyMax = seg;
  }

  /** Lift the pen (airtime, crash): next push starts a new strip. */
  break(): void {
    this.hasLast = false;
  }

  /** Floating-origin shift. */
  shift(dx: number, dy: number, dz: number): void {
    const P = this.pos;
    for (let i = 0; i < P.length; i += 3) { P[i]! -= dx; P[i + 1]! -= dy; P[i + 2]! -= dz; }
    this.last[0]! -= dx; this.last[1]! -= dy; this.last[2]! -= dz;
    this.last[3]! -= dx; this.last[4]! -= dy; this.last[5]! -= dz;
    this.dirtyMin = 0; this.dirtyMax = this.segments - 1;
  }

  /** Call once per rendered frame. */
  update(time: number): void {
    this.mat.uniforms['uTime']!.value = time;
    if (this.dirtyMax < 0) return;
    const start = this.dirtyMin * 4, count = (this.dirtyMax - this.dirtyMin + 1) * 4;
    this.posAttr.clearUpdateRanges(); this.posAttr.addUpdateRange(start * 3, count * 3); this.posAttr.needsUpdate = true;
    this.birthAttr.clearUpdateRanges(); this.birthAttr.addUpdateRange(start, count); this.birthAttr.needsUpdate = true;
    this.glowAttr.clearUpdateRanges(); this.glowAttr.addUpdateRange(start, count); this.glowAttr.needsUpdate = true;
    this.dirtyMin = Infinity; this.dirtyMax = -1;
  }

  /** Index of the next slot to be written (tests). */
  get cursor(): number { return this.head; }
}
