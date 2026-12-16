import * as THREE from 'three';

const W = 512, H = 64;

/** Names floating over riders' heads, all in one draw. They face the view, and never get smaller than can be read. */
export class NameTags {
  readonly mesh: THREE.Mesh;
  n = 0;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly tex: THREE.Texture;
  private readonly at: THREE.InstancedBufferAttribute;
  /** Row of the sheet, and how visible. */
  private readonly row: THREE.InstancedBufferAttribute;
  private readonly geo = new THREE.InstancedBufferGeometry();

  constructor(private readonly max: number) {
    const c = typeof document === 'undefined' ? null : document.createElement('canvas');
    if (c) { c.width = W; c.height = H * max; }
    this.ctx = c?.getContext('2d') ?? null;
    this.tex = c ? new THREE.CanvasTexture(c) : new THREE.Texture();
    this.tex.flipY = false;
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.row = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage);
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geo.setAttribute('position', quad.getAttribute('position')).setAttribute('uv', quad.getAttribute('uv')).setIndex(quad.index);
    this.geo.setAttribute('aAt', this.at).setAttribute('aRow', this.row);
    this.geo.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      uniforms: { uNames: { value: this.tex }, uRows: { value: max } },
      transparent: true, depthTest: false, depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 aAt;
        attribute vec2 aRow;
        uniform float uRows;
        varying vec2 vUv;
        varying float vSeen;
        void main() {
          vec4 c = modelViewMatrix * vec4(aAt, 1.0);
          float d = length(c.xyz), h = max(0.2, d * 0.03);
          c.xy += vec2(position.x * ${(W / H).toFixed(1)}, position.y + 0.5) * h;
          vUv = vec2(uv.x, (aRow.x + 1.0 - uv.y) / uRows);
          vSeen = aRow.y * smoothstep(1.5, 3.0, d);
          gl_Position = projectionMatrix * c;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNames;
        varying vec2 vUv;
        varying float vSeen;
        void main() {
          vec4 t = texture2D(uNames, vUv);
          gl_FragColor = vec4(t.rgb / max(t.a, 0.001), t.a * vSeen);
          #include <colorspace_fragment>
        }`,
    }));
    this.tex.premultiplyAlpha = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 40;
  }

  write(row: number, name: string): void {
    const g = this.ctx;
    if (!g) return;
    const y = row * H;
    g.clearRect(0, y, W, H);
    g.font = '600 38px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const w = Math.min(W - 4, g.measureText(name).width + 44);
    g.fillStyle = 'rgba(12,26,46,0.72)';
    g.beginPath();
    g.roundRect((W - w) / 2, y + 3, w, H - 6, 16);
    g.fill();
    g.fillStyle = '#fff';
    g.fillText(name, W / 2, y + H / 2 + 2, W - 48);
    this.tex.needsUpdate = true;
  }

  add(row: number, x: number, y: number, z: number, seen: number): void {
    if (this.n >= this.max) return;
    this.at.setXYZ(this.n, x, y, z);
    this.row.setXY(this.n++, row, seen);
  }

  flush(): void {
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n > 0) this.at.needsUpdate = this.row.needsUpdate = true;
  }
}
