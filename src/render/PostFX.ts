import * as THREE from 'three';
import { warmScene, type Warming } from './WarmShaders';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/** Final grade in display space: sun veil, split toning, gentle contrast and a soft vignette. */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSunUV: { value: new THREE.Vector3(0.5, 0.5, 0) }, // xy = screen uv, z = 1 when the sun is in front
    uAspect: { value: 1 },
    uDream: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec3 uSunUV;
    uniform float uAspect, uDream;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      // Sun veil: a wide warm glow around the sun, as strong as the sun is visible (read from the image itself).
      vec2 sv = clamp(uSunUV.xy, 0.0, 1.0);
      float edge = 1.0 - smoothstep(0.0, 0.35, length(uSunUV.xy - sv));
      float vis = smoothstep(0.75, 0.98, dot(texture2D(tDiffuse, sv).rgb, vec3(0.333))) * uSunUV.z * edge;
      vec2 d = (vUv - uSunUV.xy) * vec2(uAspect, 1.0);
      float r = length(d);
      // Action-cam sun veil + crisp vertical optical sun streak (seen in Reels 05 & 13_into_the_trees).
      float streak = exp(-abs(d.x) * 46.0) * exp(-abs(d.y) * 2.8) * 0.15;
      float veil = exp(-r * 3.4) * 0.20 + exp(-r * 11.0) * 0.28 + streak;
      c += vec3(1.0, 0.87, 0.68) * veil * vis * (1.0 - c * 0.6);
      // Split tone: cool shadows, warm highlights.
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c *= mix(vec3(0.95, 0.99, 1.07), vec3(1.035, 1.0, 0.955), smoothstep(0.15, 0.85, l));
      // Gentle S-curve and a touch of saturation.
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.28);
      l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 1.08);
      // Vignette.
      vec2 q = vUv - 0.5;
      c *= 1.0 - dot(q, q) * 0.42 * (1.0 - uDream);
      // Dream: lifted, milky blacks, a warm wash, and the frame melting to cream at the edges.
      if (uDream > 0.0) {
        float dl = dot(c, vec3(0.2126, 0.7152, 0.0722));
        vec3 dc = mix(c, vec3(dl) * vec3(1.06, 1.0, 0.90), 0.3);
        dc += (1.0 - dc) * 0.07;
        dc = mix(dc, vec3(1.0, 0.96, 0.88), smoothstep(0.10, 0.60, dot(q, q)) * 0.5);
        c = mix(c, dc, uDream);
      }
      gl_FragColor = vec4(c, 1.0);
    }`,
};

/** The brightest a pixel may be for the bloom: above the sun's own disc, far below a broken pixel's thousands. */
const BRIGHTEST = 200;

/**
 * Desktop post chain: HDR scene (MSAA) -> bloom on the brightest highlights (sun, snow glints) ->
 * tone mapping -> grade -> smooth edges. Not used in XR or on the Quest profile, which render straight to the display.
 */
export class PostFX {
  private readonly composer: EffectComposer;
  private readonly grade: ShaderPass;
  private readonly bloom: UnrealBloomPass;
  /** 0 = the normal grade, 1 = the dream look (soft, glowing, warm); eased in render(). */
  dream = 0;
  private dreamNow = 0;
  private readonly sunWorld = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, private readonly sunDir: THREE.Vector3) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    // Only the colour leaves this target. Resolving the multisampled stencil too is done on the CPU by
    // Chrome on Windows (the GPU waits for a read-back): it cost 30 ms a frame, so it is switched off.
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType, samples: 4, stencilBuffer: true, resolveDepthBuffer: false, resolveStencilBuffer: false,
    });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.32, 0.85, 1.7);
    // One NaN or infinite pixel in the HDR scene (a half-float highlight that overflows, a 0/0 in some
    // shader) would be smeared by the blur chain over the whole screen and the frame would go black.
    // The bloom reads its input through this gate: such a pixel adds no glow instead. One that is only
    // absurdly bright (a broken sample evened out with its three good neighbours) counts as the sun at
    // most: uncapped, that single pixel turned the whole picture white for a frame.
    const hp = this.bloom.materialHighPassFilter;
    hp.fragmentShader = hp.fragmentShader.replace(
      'vec4 texel = texture2D( tDiffuse, vUv );',
      'vec4 texel = texture2D( tDiffuse, vUv );\n\t\t\tif ( !( all( greaterThanEqual( texel.rgb, vec3( 0.0 ) ) ) && all( lessThan( texel.rgb, vec3( 60000.0 ) ) ) ) ) texel = vec4( 0.0 );\n\t\t\ttexel.rgb = min( texel.rgb, vec3( BRIGHTEST ) );'.replace('BRIGHTEST', BRIGHTEST.toFixed(1)),
    );
    hp.needsUpdate = true;
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    // The four samples of a pixel are averaged before the tone mapping: next to sunlit snow (far brighter than the screen can show)
    // a dark edge comes out as snow or as dark, with nothing between, a staircase. This evens out what is left of it in the finished picture.
    // Only strong edges: the grain of the snow stays sharp, and a glint (one pixel brighter than all round it) is left as it is.
    const edges = new FXAAPass(), swap = (from: string, to: string): void => { edges.material.fragmentShader = edges.material.fragmentShader.replace(from, to); };
    swap('_ContrastThreshold = 0.0312', '_ContrastThreshold = 0.08');
    swap('_RelativeThreshold = 0.063', '_RelativeThreshold = 0.125');
    swap('_SubpixelBlending = 1.0', '_SubpixelBlending = 0.6');
    swap('return l.contrast < threshold;', 'return l.contrast < threshold || l.m > 0.02 + max( max( max( l.n, l.e ), max( l.s, l.w ) ), max( max( l.ne, l.nw ), max( l.se, l.sw ) ) );');
    this.composer.addPass(edges);
  }

  /**
   * Compile every material in the scene for this chain's target (a shader differs per output), hidden ones
   * included, and the chain's own full-screen materials (bloom's blurs, the grade): else these link one
   * after the other in the first frame. `all` false: just `first`, which has joined the scene since.
   */
  async warm(first: readonly THREE.Object3D[], all = true, on: Warming = {}): Promise<void> {
    const r = this.renderer, passes = this.composer.passes;
    let snow = (): void => undefined;
    const snowReady = new Promise<void>((done) => { snow = done; }), ready: Promise<unknown>[] = [warmScene(r, this.scene, this.camera, this.composer.readBuffer, first, all, { ...on, first: snow })];
    if (!all) return void (await ready[0]);
    // (a quad like the passes' own: position and uv only, as normals would make another shader)
    const quad = new THREE.PlaneGeometry(2, 2).deleteAttribute('normal'), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    for (let i = 0; i < passes.length; i++) {
      const pass = passes[i]!;
      if (pass instanceof RenderPass) continue;
      // (the output pass sets its shader's defines from the renderer as it draws: let it, without drawing)
      if (pass instanceof OutputPass) {
        const render = r.render;
        r.render = () => undefined;
        try { pass.render(r, this.composer.writeBuffer, this.composer.readBuffer, 0, false); } finally { r.render = render; }
      }
      const mats = new THREE.Scene();
      for (const v of Object.values(pass) as unknown[]) {
        for (const m of Array.isArray(v) ? (v as unknown[]) : [v]) {
          if ((m as THREE.Material | null)?.isMaterial) mats.add(new THREE.Mesh(quad, m as THREE.Material));
        }
      }
      // (the last pass draws to the screen, whose output differs from an offscreen buffer's)
      r.setRenderTarget(i === passes.length - 1 ? null : this.composer.readBuffer);
      ready.push(r.compileAsync(mats, cam));
    }
    r.setRenderTarget(null);
    // (the chain's own are in every picture, so in the first)
    void Promise.all([snowReady, ...ready.slice(1)]).finally(() => on.first?.());
    await Promise.all(ready);
    quad.dispose();
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  render(dt: number): void {
    const u = this.grade.uniforms as typeof GradeShader.uniforms;
    this.camera.getWorldPosition(this.sunWorld).addScaledVector(this.sunDir, 1000).project(this.camera);
    u.uSunUV.value.set(this.sunWorld.x * 0.5 + 0.5, this.sunWorld.y * 0.5 + 0.5, this.camera.getWorldDirection(this.fwd).dot(this.sunDir) > 0.05 ? 1 : 0);
    u.uAspect.value = this.camera.aspect;
    this.dreamNow += (this.dream - this.dreamNow) * Math.min(1, dt * 3);
    u.uDream.value = this.dreamNow < 0.002 ? 0 : this.dreamNow;
    this.bloom.strength = 0.32 + 0.28 * this.dreamNow;
    this.bloom.threshold = 1.7 - 0.5 * this.dreamNow;
    this.composer.render(dt);
  }
}
