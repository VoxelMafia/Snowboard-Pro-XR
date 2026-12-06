import * as THREE from 'three';

/**
 * Board tracks cut into the snow. A top-down height map (R = groove depth 0..1, G = berm height 0..1,
 * B = sluff: rough thrown snow lying beside the track) covering a square
 * around the rider, in scene (floating-origin) coordinates. Each frame one full-screen pass copies
 * the previous map (shifted when the window re-centres) and stamps the board's path since the
 * last frame as a capsule. The snow shader reads it to carve grooves with raised berms.
 */
export class TrailMap {
  /** Shared with every snow material (see SnowMaterial.bindTrailMap). */
  readonly uniforms = {
    uTrailMap: { value: null as THREE.Texture | null },
    uTrailCenter: { value: new THREE.Vector2() },
    uTrailSize: { value: 64 },
    /** Real trench geometry (PowderPatch): rider x, z, then the radii the displacement fades between. Zero = off. */
    uTrailPatch: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  private readonly craterAt = new THREE.Vector4();
  private targets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mat: THREE.ShaderMaterial;
  private readonly center = new THREE.Vector2();
  private readonly prev = new THREE.Vector2();
  private hasPrev = false;

  constructor(res: number, private readonly size = 64) {
    const opts = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.targets = [new THREE.WebGLRenderTarget(res, res, opts), new THREE.WebGLRenderTarget(res, res, opts)];
    this.uniforms.uTrailSize.value = size;
    this.mat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uPrev: { value: null },
        uShift: { value: new THREE.Vector2() },
        uA: { value: new THREE.Vector2() },
        uB: { value: new THREE.Vector2() },
        uDir: { value: new THREE.Vector2(0, 1) },
        uHalfW: { value: 0.14 },
        uHalfL: { value: 0.75 },
        uDepth: { value: 0 },
        uCenter: { value: this.center },
        uSize: { value: size },
        uTexel: { value: 1 / res },
        uOoze: { value: 0 },
        uCrater: { value: new THREE.Vector4() },
        uBank: { value: 0 },
        uSluff: { value: 0 },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform sampler2D uPrev;
        uniform vec2 uShift, uA, uB, uDir, uCenter;
        uniform float uHalfW, uHalfL, uDepth, uSize, uTexel, uOoze, uBank, uSluff;
        uniform vec4 uCrater;
        varying vec2 vUv;
        void main() {
          vec2 suv = vUv + uShift;
          vec3 old = (suv.x < 0.0 || suv.y < 0.0 || suv.x > 1.0 || suv.y > 1.0) ? vec3(0.0) : texture2D(uPrev, suv).rgb;
          // "Ooze": loose snow slumps, so every frame the map diffuses a little and cut walls
          // round off over the seconds after the board has passed.
          vec3 around = texture2D(uPrev, suv + vec2(uTexel, 0.0)).rgb + texture2D(uPrev, suv - vec2(uTexel, 0.0)).rgb
            + texture2D(uPrev, suv + vec2(0.0, uTexel)).rgb + texture2D(uPrev, suv - vec2(0.0, uTexel)).rgb;
          old = mix(old, around * 0.25, uOoze);
          // Snow settles very slowly so old tracks stay readable down the run.
          old *= 0.9995;
          vec2 p = uCenter + (vUv - 0.5) * uSize;
          // Distance from the board's swept segment, measured in board space (long axis = uDir).
          vec2 ab = uB - uA;
          float t = clamp(dot(p - uA, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
          vec2 d = p - (uA + ab * t);
          vec2 side = vec2(-uDir.y, uDir.x);
          float sAcross = dot(d, side) / uHalfW;
          float across = abs(sAcross);
          // Which side of the board this texel lies on, seen from the turn: +1 outside, -1 inside.
          float outer = sAcross * sign(uBank);
          float lean = abs(uBank);
          float along = abs(dot(d, uDir)) / uHalfL;
          float inLen = 1.0 - smoothstep(0.85, 1.0, along);
          // A board planes a smooth, almost flat floor with rounded shoulders. In a turn the floor
          // tilts: the edge that carries the rider digs deeper on the outside of the arc.
          float a2 = across * across;
          float groove = clamp(1.0 - a2 * a2, 0.0, 1.0) * (1.0 + 0.3 * lean * clamp(outer, -1.0, 1.0)) / 1.3 * inLen * uDepth;
          // Displaced snow piles into a rim beside the cut: a low lip inside the turn, a banked
          // wall outside it, where the board pushes the snow.
          float rim = mix(0.2, 0.08 + 0.42 * max(sign(outer), 0.0), lean);
          float berm = smoothstep(0.9, 1.12, across) * (1.0 - smoothstep(1.15, 1.7 + 0.5 * lean * max(sign(outer), 0.0), across)) * inLen * uDepth * rim;
          // Sluff: the sheet of snow a turn throws lands as a rough, clumpy fan outside the track.
          float fan = 2.6 / uHalfW;
          float sluff = smoothstep(1.2, 2.2, outer) * (1.0 - smoothstep(fan * 0.35, fan, outer)) * inLen * uSluff;
          // A landing or a fall punches a bowl with a thrown-up rim (xy centre, z radius, w depth).
          if (uCrater.w > 0.0) {
            float cr = length(p - uCrater.xy) / uCrater.z;
            groove = max(groove, clamp(1.0 - cr * cr, 0.0, 1.0) * uCrater.w);
            berm = max(berm, smoothstep(0.9, 1.15, cr) * (1.0 - smoothstep(1.2, 1.8, cr)) * uCrater.w * 0.3);
          }
          float g = max(old.r, groove);
          float b = max(old.g, berm) * (1.0 - g);
          gl_FragColor = vec4(g, b, max(old.b, sluff) * (1.0 - g), 1.0);
        }`,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
    this.uniforms.uTrailMap.value = this.targets[0].texture;
  }

  /** Floating-origin re-centre: everything moves by -delta in scene space. */
  shift(dx: number, dz: number): void {
    this.center.x -= dx;
    this.center.y -= dz;
    this.prev.x -= dx;
    this.prev.y -= dz;
    this.craterAt.x -= dx;
    this.craterAt.y -= dz;
    this.uniforms.uTrailCenter.value.copy(this.center);
  }

  /** Break the track (take-off, respawn) so the next stamp doesn't bridge the gap. */
  lift(): void {
    this.hasPrev = false;
  }

  /** Punch a bowl `radius` metres wide at scene (x, z) with the next update; depth 0..1 like a stamp. */
  crater(x: number, z: number, radius: number, depth: number): void {
    if (depth >= this.craterAt.w) this.craterAt.set(x, z, radius, depth);
  }

  /**
   * Stamp the board at `pos` (scene XZ), heading `fwd`. depth 0..1: ~0.25 a thin line on a
   * groomer, ~1 a deep trench in powder; halfWidth grows when the board is skidded sideways.
   * halfLength is the stamp's half extent along `fwd`; dt (s) drives how fast the snow slumps.
   * bank -1..1 leans the cut into a turn (sign = the side of `fwd` x up the snow is pushed to, size =
   * how hard); sluff 0..1 is how much thrown snow lands in a rough fan on that side.
   */
  update(renderer: THREE.WebGLRenderer, x: number, z: number, fwdX: number, fwdZ: number, depth: number, halfWidth: number, halfLength = 0.75, dt = 1 / 72, bank = 0, sluff = 0): void {
    const u = this.mat.uniforms as Record<string, THREE.IUniform>;
    const cur = new THREE.Vector2(x, z);
    // Keep the rider inside the middle half of the window; shift in whole texels to stay sharp.
    const texel = this.size / this.targets[0].width;
    const shift = u['uShift']!.value as THREE.Vector2;
    shift.set(0, 0);
    if (Math.abs(x - this.center.x) > this.size * 0.2 || Math.abs(z - this.center.y) > this.size * 0.2) {
      const nx = Math.round(x / texel) * texel, nz = Math.round(z / texel) * texel;
      shift.set((nx - this.center.x) / this.size, (nz - this.center.y) / this.size);
      this.center.set(nx, nz);
      this.uniforms.uTrailCenter.value.copy(this.center);
    }
    (u['uA']!.value as THREE.Vector2).copy(this.hasPrev ? this.prev : cur);
    (u['uB']!.value as THREE.Vector2).copy(cur);
    (u['uDir']!.value as THREE.Vector2).set(fwdX, fwdZ).normalize();
    u['uHalfW']!.value = halfWidth;
    u['uHalfL']!.value = halfLength;
    u['uBank']!.value = bank;
    u['uSluff']!.value = sluff;
    u['uDepth']!.value = depth;
    // Walls soften by about 8 cm over ten seconds, whatever the map's resolution or the frame rate.
    u['uOoze']!.value = Math.min(0.2, (0.00128 * dt) / (texel * texel));
    (u['uCrater']!.value as THREE.Vector4).copy(this.craterAt);
    this.craterAt.set(0, 0, 0, 0);
    this.prev.copy(cur);
    this.hasPrev = depth > 0;

    const [src, dst] = this.targets;
    u['uPrev']!.value = src.texture;
    const xrOn = renderer.xr.enabled;
    const prevTarget = renderer.getRenderTarget();
    renderer.xr.enabled = false; // an offscreen pass must not be redirected to the headset cameras
    renderer.setRenderTarget(dst);
    renderer.render(this.scene, this.cam);
    renderer.setRenderTarget(prevTarget);
    renderer.xr.enabled = xrOn;
    this.targets = [dst, src];
    this.uniforms.uTrailMap.value = dst.texture;
  }
}
