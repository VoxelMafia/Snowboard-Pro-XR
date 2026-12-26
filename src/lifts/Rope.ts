import * as THREE from 'three';

/**
 * The haul rope, drawn like a wire that never flickers: a strip turned to the eye, as thick as the real
 * rope near by; farther off never thinner than about a pixel, but paler by as much as it is drawn too
 * wide (E. Persson, "Phone-wire AA"). One draw for the whole loop, laid once when the line is set out.
 */
const THICK = 0.026;

export class RopeView {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly pos: Float32Array;
  private readonly way: Float32Array;

  constructor(private readonly most: number) {
    this.pos = new Float32Array(most * 6); this.way = new Float32Array(most * 8);
    const g = new THREE.BufferGeometry(), index: number[] = [];
    for (let i = 0; i + 1 < most; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('aWay', new THREE.BufferAttribute(this.way, 4)); g.setIndex(index);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uPixel: { value: 0.0012 }, uLight: { value: 1 } }]),
      vertexShader: `#include <common>
        #include <fog_pars_vertex>
        attribute vec4 aWay; uniform float uPixel; varying float vCover, vSide;
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          vec3 along = normalize(normalMatrix * aWay.xyz), side = cross(along, normalize(mvPosition.xyz));
          float l = length(side); side = l > 1e-4 ? side / l : vec3(1.0, 0.0, 0.0);
          float least = -mvPosition.z * uPixel, wide = max(${THICK}, least);
          vCover = clamp(${THICK} / wide, 0.42, 1.0); vSide = aWay.w;
          mvPosition.xyz += side * aWay.w * wide;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `#include <common>
        #include <fog_pars_fragment>
        uniform float uLight; varying float vCover, vSide;
        void main() {
          // Round: light from above on the upper half of it.
          gl_FragColor = vec4(mix(vec3(0.035, 0.037, 0.042), vec3(0.16, 0.17, 0.185), sqrt(max(0.0, 1.0 - vSide * vSide)) * 0.7) * uLight, vCover);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
    }));
    this.mesh.renderOrder = 2;
  }

  /** Lay it through n points (world) and back to the first, drawn from `base`; `mid` and `reach` hold all of it. */
  lay(x: Float64Array, y: Float64Array, z: Float64Array, n: number, base: THREE.Vector3, mid: THREE.Vector3, reach: number): void {
    const { pos, way } = this, count = Math.min(this.most, n + 1);
    for (let i = 0; i < count; i++) {
      const k = i % n, a = (k + n - 1) % n, b = (k + 1) % n, dx = x[b]! - x[a]!, dy = y[b]! - y[a]!, dz = z[b]! - z[a]!, d = Math.hypot(dx, dy, dz) || 1;
      for (const s of [0, 1]) {
        const p = (i * 2 + s) * 3, w = (i * 2 + s) * 4;
        pos[p] = x[k]! - base.x; pos[p + 1] = y[k]! - base.y; pos[p + 2] = z[k]! - base.z;
        way[w] = dx / d; way[w + 1] = dy / d; way[w + 2] = dz / d; way[w + 3] = s ? 1 : -1;
      }
    }
    const g = this.mesh.geometry;
    g.boundingSphere!.set(mid, reach);
    g.setDrawRange(0, Math.max(0, count - 1) * 6);
    g.attributes.position!.needsUpdate = g.attributes.aWay!.needsUpdate = true;
  }

  /** Half a pixel's size a metre away, for this picture height and view angle (degrees), and how light it is. */
  see(height: number, fov: number, night: number): void {
    const u = this.mesh.material.uniforms;
    u.uPixel!.value = Math.tan((fov * Math.PI) / 360) / Math.max(200, height);
    u.uLight!.value = 1 - 0.85 * night;
  }
}
