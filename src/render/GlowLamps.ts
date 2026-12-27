import * as THREE from 'three';

/**
 * The glow round a machine's lamps: soft round spots that always face the eye, all of a machine's in
 * one draw call (as the helicopter's). A lamp that shines one way glows only for eyes in front of it.
 */
export interface Lamp {
  at: readonly [number, number, number];
  /** How big the glow is (m). */
  size: number;
  hex: number;
  /** Which of the four brightnesses it listens to. */
  group: 0 | 1 | 2 | 3;
  /** The way it shines; without, all ways. */
  way?: readonly [number, number, number];
}

export function glowGeometry(lamps: readonly Lamp[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), at: number[] = [], corner: number[] = [], col: number[] = [], way: number[] = [], c = new THREE.Color();
  for (const l of lamps) {
    c.set(l.hex);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
      at.push(...l.at); corner.push(u, v, l.size, l.group); col.push(c.r, c.g, c.b); way.push(...(l.way ?? [0, 0, 0]));
    }
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 4));
  g.setAttribute('aColour', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aWay', new THREE.Float32BufferAttribute(way, 3));
  return g;
}

export class GlowLamps extends THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  /** How bright each group burns, 0..1. */
  readonly on: THREE.Vector4;

  constructor(geometry: THREE.BufferGeometry) {
    const on = new THREE.Vector4();
    super(geometry, new THREE.ShaderMaterial({
      uniforms: { uOn: { value: on } },
      vertexShader: `attribute vec4 aCorner; attribute vec3 aColour, aWay; uniform vec4 uOn; varying vec2 vC; varying vec3 vCol;
        void main() {
          vC = aCorner.xy;
          float on = aCorner.w < 0.5 ? uOn.x : aCorner.w < 1.5 ? uOn.y : aCorner.w < 2.5 ? uOn.z : uOn.w;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec3 eye = normalize(-mv.xyz);
          if (dot(aWay, aWay) > 0.0) on *= smoothstep(-0.05, 0.6, dot(normalize((modelViewMatrix * vec4(aWay, 0.0)).xyz), eye));
          vCol = aColour * on;
          // Toward the eye by its own size, so what it sits on does not cut it.
          mv.xyz += eye * aCorner.z * 0.35;
          mv.xy += aCorner.xy * aCorner.z * (0.55 + 0.45 * on);
          gl_Position = on > 0.01 ? projectionMatrix * mv : vec4(0.0, 0.0, 2.0, 1.0);
        }`,
      fragmentShader: 'varying vec2 vC; varying vec3 vCol; void main() { float r = length(vC); if (r > 1.0) discard; float a = pow(1.0 - r, 3.0) + 1.6 * smoothstep(0.16, 0.06, r); gl_FragColor = vec4(vCol * a, 1.0); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    this.on = on;
    this.renderOrder = 6;
  }

  /** Nothing burns: no draw call. */
  settle(): void { const o = this.on; this.visible = o.x + o.y + o.z + o.w > 0.02; }
}
