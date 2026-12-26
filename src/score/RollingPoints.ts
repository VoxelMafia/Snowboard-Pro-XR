import * as THREE from 'three';

/** Digits it can show, one tile of the strip (px), and the strip's rows: 0-9, 0 again (so 9 rolls on to it), the comma. */
const DIGITS = 9, TILE_W = 64, TILE_H = 112, ROWS = 12;
/** A digit's cell and the comma's, in digit heights. */
const CELL = 0.5, COMMA = 0.24;

/** The digits of a number like "12,345", units first, into `out`; how many, or 0 if the text is no such number (a clock). */
export function digitsOf(text: string, out: Uint8Array): number {
  let n = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    const c = text.charCodeAt(i);
    if (c === 44) continue;
    if (c < 48 || c > 57 || n >= out.length) return 0;
    out[n++] = c - 48;
  }
  return n;
}

/**
 * The points in the headset as a counter whose digits roll: the digits are painted once, on a strip,
 * and every cell slides over it on the graphics chip. No canvas is painted and no picture sent while it
 * rolls. Under it a gold hairline: the time left to link the next trick into the combo. One draw call.
 */
export class RollingPoints {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly tex: THREE.CanvasTexture;
  private readonly g: CanvasRenderingContext2D;
  private readonly roll = new Float32Array(DIGITS);
  private readonly want = new Uint8Array(DIGITS);
  private flash = 0;

  /** `height`: of a digit, m. The number ends at x = 0. */
  constructor(height: number, private readonly paintDigit: (g: CanvasRenderingContext2D, text: string, x: number, y: number) => void) {
    const canvas = document.createElement('canvas');
    canvas.width = TILE_W; canvas.height = TILE_H * ROWS;
    this.g = canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.paint();
    const pos: number[] = [], uv: number[] = [], cell: number[] = [], index: number[] = [];
    const quad = (right: number, w: number, y0: number, y1: number, id: number): void => {
      const v = cell.length;
      for (const [x, y] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) { pos.push((right - w + x * w) * height, (y0 + y * (y1 - y0)) * height, 0); uv.push(x, y); cell.push(id); }
      index.push(v, v + 1, v + 2, v, v + 2, v + 3);
    };
    let x = 0;
    for (let i = 0; i < DIGITS; i++) {
      if (i > 0 && i % 3 === 0) { quad(x + 0.14, CELL + 0.02, -0.27, 1.13, 20 + i); x -= COMMA; }
      quad(x + 0.03, CELL + 0.06, -0.27, 1.13, i);
      x -= CELL;
    }
    quad(0, 2.2, -0.24, -0.2, 40);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aCell', new THREE.Float32BufferAttribute(cell, 1));
    geo.setIndex(index);
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: { uStrip: { value: this.tex }, uRoll: { value: this.roll }, uCount: { value: 1 }, uFlash: { value: 0 }, uBar: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute float aCell; uniform float uRoll[${DIGITS}]; uniform float uCount, uBar;
        varying vec2 vUv; varying float vRow, vBar;
        void main() {
          vUv = uv; vBar = step(39.5, aCell);
          bool comma = aCell > 19.5 && aCell < 39.5;
          vRow = comma ? 11.0 : vBar > 0.5 ? 0.0 : uRoll[int(aCell + 0.5)];
          vec3 p = position;
          if (vBar > 0.5) p.x *= uBar;
          float needs = vBar > 0.5 ? 0.0 : comma ? aCell - 19.5 : aCell + 0.5;
          gl_Position = needs > uCount ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uStrip; uniform float uFlash; varying vec2 vUv; varying float vRow, vBar;
        void main() {
          vec3 gold = vec3(1.0, 0.72, 0.16);
          if (vBar > 0.5) { gl_FragColor = vec4(gold, 0.95); }
          else {
            vec4 t = texture2D(uStrip, vec2(vUv.x, 1.0 - (vRow + 1.0 - vUv.y) / ${ROWS.toFixed(1)}));
            float edge = smoothstep(0.0, 0.1, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
            gl_FragColor = vec4(t.rgb * mix(vec3(1.0), gold, uFlash), t.a * edge);
          }
          #include <colorspace_fragment>
        }`,
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    this.mesh.renderOrder = 48;
    this.mesh.frustumCulled = false;
  }

  /** Paints the strip (again when the font has come). */
  paint(): void {
    const g = this.g;
    g.clearRect(0, 0, TILE_W, TILE_H * ROWS);
    g.textAlign = 'center'; g.fillStyle = '#fff';
    for (let i = 0; i < ROWS; i++) this.paintDigit(g, i === 11 ? ',' : String(i % 10), TILE_W / 2, i * TILE_H + TILE_H * 0.8);
    this.tex.needsUpdate = true;
  }

  /** New points: true if it can show them (a plain number). They roll; more than before also flash gold. */
  set(text: string, won: boolean): boolean {
    const n = digitsOf(text, this.want);
    this.mesh.visible = n > 0;
    if (n === 0) return false;
    this.mesh.material.uniforms['uCount']!.value = n;
    for (let i = n; i < DIGITS; i++) this.want[i] = 0;
    if (won) this.flash = 1;
    return true;
  }

  /** Per frame; `bar`: 0..1 of the combo's time left. */
  update(dt: number, bar: number): void {
    for (let i = 0; i < DIGITS; i++) this.roll[i]! += (this.want[i]! - this.roll[i]!) * Math.min(1, dt * (8 - i * 0.5));
    this.flash = Math.max(0, this.flash - dt * 0.9);
    const u = this.mesh.material.uniforms;
    u['uFlash']!.value = this.flash;
    u['uBar']!.value = bar;
  }
}
