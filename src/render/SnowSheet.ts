import * as THREE from 'three';
import { SUN_DIR } from './Environment';
import { AIR_GLSL, airUniforms } from './SnowAir';
import { snowGrain } from './SnowGrain';

/** Numbers per column: start xyz + time, throw x and z (flat, m/s) with the slope's share of the sun (0..1) between them + its angle up, carry xyz (m/s) + strength (below zero: a new sheet starts here). */
const STRIDE = 12;
/** How long a column is seen, s: a wall for the first half second, thin mist to the end. */
const LIFE = 1.25;

/**
 * The wall of snow a turn throws: one connected sheet that starts on the board's working edge and
 * trails back from it, as on film. (Loose round puffs alone hang behind the rider like balloons.)
 *
 * The edge throws a column of snow every few hundredths of a second, fastest at the top. Each flies on
 * its own, worked out on the graphics card, and the sheet is stretched from one to the next: low at the
 * board, where the snow has just left, and up to over the head a quarter of a second behind it. A few
 * such sheets, thrown flatter and steeper, stand inside each other and give it a body. The air's lumps
 * (SnowAir) tear all of them from the top down, into streaks and billows, then into mist.
 * Mist and hard crumbs round it are SnowSpray's, whose lens and rider rules (`shared`) hold here too.
 */
export class SnowSheet {
  readonly mesh: THREE.Mesh;
  private readonly data: Float32Array;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly every: number;
  /** The column still on the edge: it moves with the board until the next one starts. */
  private head = 0;
  private headAge = 0;
  private live = false;
  /** How much of the sun the slope under the board gets, 0..1: the snow thrown now keeps it. */
  sunny = 1;
  private fed = false;
  private zig = 0;
  private lump = 0;
  private quiet = 1e3;
  /** Columns since the edge took hold: the sheet grows out of nothing, and does not begin as a wall. */
  private run = 0;

  constructor(scene: THREE.Scene, private readonly clock: { value: number }, shared: Record<string, THREE.IUniform>, light: boolean) {
    this.every = light ? 0.036 : 0.022;
    this.cols = Math.ceil(LIFE / this.every) + 6;
    const rows = light ? 6 : 10, layers = light ? 3 : 6;
    // (one column more than there are pieces: the last is the first again, so a piece always finds its neighbour)
    this.data = new Float32Array((this.cols + 1) * STRIDE);
    for (let i = 0; i <= this.cols; i++) this.data[i * STRIDE + 3] = -1e3;
    const g = new THREE.InstancedBufferGeometry(), at: number[] = [], index: number[] = [];
    for (let l = 0; l < layers; l++) for (let r = 0; r <= rows; r++) {
      const k = at.length / 3, deep = (l + 0.5) / layers * 2 - 1;
      at.push(0, r / rows, deep, 1, r / rows, deep);
      if (r > 0) index.push(k - 2, k - 1, k + 1, k - 2, k + 1, k);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    g.setIndex(index);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    ['aAt0', 'aThrow0', 'aCarry0', 'aAt1', 'aThrow1', 'aCarry1'].forEach((name, i) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    g.instanceCount = this.cols;
    const mat = new THREE.ShaderMaterial({
      transparent: true, premultipliedAlpha: true, depthWrite: false, side: THREE.DoubleSide, lights: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights) as typeof THREE.UniformsLib.lights, ...shared, ...airUniforms(), uClock: clock, uSunDir: { value: SUN_DIR }, uGrain: { value: snowGrain() }, uLayer: { value: 3.4 / layers } },
      vertexShader: /* glsl */ `
        #include <common>
        #include <lights_pars_begin>
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
          uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
          #ifdef SHADOWMAP_TYPE_PCF
            uniform highp sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
          #endif
        #endif
        attribute vec4 aAt0, aThrow0, aCarry0, aAt1, aThrow1, aCarry1;
        uniform float uClock, uCover;
        uniform vec2 uNear;
        uniform vec3 uRider, uHueA, uHueB;
        uniform float uHue;
        varying vec2 vUvS;
        varying float vAge, vRow, vStrong, vA;
        varying vec3 vMv, vAtS, vSunLight, vSkyLight;
        vec3 flown(vec4 at, vec4 thrown, vec4 carry, float row, out float age) {
          age = max(uClock - at.w, 0.0);
          // (position.z: which of the nested sheets, -1 the flattest and slowest .. 1 the steepest)
          float glide = (1.0 - exp(-3.2 * age)) / 3.2, up = thrown.w * (0.55 + 0.45 * row) * (1.0 + 0.3 * position.z), fast = pow(row, 0.8) * (0.92 - 0.16 * position.z * position.z + 0.1 * sin(at.w * 41.0 + position.z * 9.0));
          vec3 p = at.xyz + (vec3(thrown.x * cos(up), length(thrown.xz) * sin(up), thrown.z * cos(up)) + carry.xyz) * (fast * glide);
          p.y -= 6.0 / 3.2 * (age - glide) * (0.25 + 0.75 * row);
          // (the air rolls it up as it slows)
          float roll = age * (0.2 + 0.5 * row);
          return p + vec3(sin(at.w * 31.0 + row * 5.0 + position.z * 4.0), 0.6 * sin(at.w * 23.0 + row * 7.0 - position.z * 5.0), cos(at.w * 27.0 - row * 6.0 + position.z * 3.0)) * roll * 0.35;
        }
        void main() {
          float ageA, ageB;
          vec3 a = flown(aAt0, aThrow0, aCarry0, position.y, ageA), b = flown(aAt1, aThrow1, aCarry1, position.y, ageB);
          vec3 at = mix(a, b, position.x);
          vAge = mix(ageA, ageB, position.x) / ${LIFE.toFixed(2)};
          vStrong = mix(abs(aCarry0.w), abs(aCarry1.w), position.x);
          vRow = position.y;
          vUvS = vec2(mix(aAt0.w, aAt1.w, position.x) * 5.0, position.y * (1.0 + 2.0 * vStrong));
          vec4 mv = modelViewMatrix * vec4(at, 1.0);
          vMv = mv.xyz; vAtS = at;
          gl_Position = projectionMatrix * mv;
          // Not drawn: melted, not joined to the next one, or the seam of the ring.
          if (min(ageA, ageB) > ${LIFE.toFixed(2)} || aCarry1.w <= 0.0 || abs(aAt0.w - aAt1.w) > 0.2) gl_Position = vec4(0.0, 0.0, 2.0, 0.0);
          // The spray's own rules: thin right at the lens, and over the rider seen from behind.
          vec4 rv = viewMatrix * vec4(uRider, 1.0);
          vec2 off = mv.xy * (rv.z / min(mv.z, -0.1)) - rv.xy;
          off.y *= off.y < 0.0 ? 1.1 : 0.7;
          vA = smoothstep(uNear.x, uNear.y, -mv.z) * (1.0 - uCover * 0.85 * (1.0 - smoothstep(0.35, 1.1, length(off))) * smoothstep(-1.0, -0.2, mv.z - rv.z));
          float open = mix(mix(aThrow0.y, aThrow1.y, position.x), 1.0, smoothstep(3.0, 12.0, at.y - mix(aAt0.y, aAt1.y, position.x)));
          #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0 && defined( SHADOWMAP_TYPE_PCF )
            vec4 sc = directionalShadowMatrix[ 0 ] * vec4(at, 1.0);
            sc.xyz /= sc.w;
            if (all(greaterThan(sc.xyz, vec3(0.0))) && all(lessThan(sc.xyz, vec3(1.0)))) open *= texture(directionalShadowMap[ 0 ], vec3(sc.xy, sc.z - 0.002));
          #endif
          vSunLight = vec3(0.0);
          #if NUM_DIR_LIGHTS > 0
            vSunLight = mix(directionalLights[ 0 ].color, vec3(dot(directionalLights[ 0 ].color, vec3(0.299, 0.587, 0.114))), 0.55) * open;
          #endif
          vSkyLight = ambientLightColor;
          #if NUM_HEMI_LIGHTS > 0
            vec3 sky = mix(hemisphereLights[ 0 ].groundColor, hemisphereLights[ 0 ].skyColor, 0.6);
            vSkyLight += mix(vec3(dot(sky, vec3(0.299, 0.587, 0.114))), sky, 0.45);
          #endif
          #if NUM_SPOT_LIGHTS > 0
            IncidentLight lamp;
            getSpotLightInfo(spotLights[ 0 ], mv.xyz, lamp);
            vSkyLight += lamp.color * 0.6;
          #endif
          vec3 hue = mix(uHueA, uHueB, 0.5 + 0.5 * sin(aAt0.w * 3.0 + position.y * 2.5)), tone = mix(vec3(1.0), hue, uHue * (0.62 + 0.33 * position.y)); // (SnowSpray.dye)
          vSunLight *= tone;
          vSkyLight = vSkyLight * tone + hue * (uHue * 0.25 * position.y);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uGrain;
        uniform vec3 uSunDir;
        uniform float uLayer;
        varying vec2 vUvS;
        varying float vAge, vRow, vStrong, vA;
        varying vec3 vMv, vAtS, vSunLight, vSkyLight;
        ${AIR_GLSL}
        void main() {
          // Lumps and streaks drawn out along the flight; they climb a little slower than the snow, so the sheet boils.
          vec3 streak = texture2D(uGrain, vec2(vUvS.x * 0.5, vUvS.y * 0.1 - vAge * 0.06)).xyz, fine = texture2D(uGrain, vec2(vUvS.x * 1.9, vUvS.y * 0.55 + vAge * 0.1)).xyz;
          vec4 lump = airLump(vAtS);
          float n = clamp(0.5 + lump.w * 0.6 + (streak.z - 0.5) * 1.3 + (fine.z - 0.5) * 1.8, 0.0, 1.0);
          // Whole at the edge; torn from the top, more every moment.
          float torn = 0.72 * vRow * vRow * vRow + vAge * (0.6 + 0.2 * (1.0 - vRow)) - 0.18;
          float body = smoothstep(torn, torn + 0.3, n) * (1.0 - smoothstep(0.75, 1.0, vRow));
          // Its foot settles into the snow as soon as the board is past, in lumps: left whole, it stood there as a line drawn with a ruler.
          body *= mix(1.0, smoothstep(0.02, 0.38, vRow * (0.45 + 1.1 * n)), smoothstep(0.0, 0.05, vAge));
          // Solid white where it leaves the edge; a moment later, and toward the top, it has come apart into
          // single grains with air between them. (Averaged away where they are finer than a pixel.)
          float grains = (texture2D(uGrain, vec2(vUvS.x * 3.7, vUvS.y * 1.3 - vAge * 0.3)).z - 0.5) * 9.0 + (texture2D(uGrain, vec2(vUvS.x * 8.3 + 0.4, vUvS.y * 2.9)).z - 0.5) * 6.0;
          body *= mix(1.0, smoothstep(-0.25, 0.85, grains) * 1.3, smoothstep(0.08, 0.5, vAge + 0.45 * vRow));
          float thick = uLayer * body * (1.0 - 0.6 * vRow + 1.6 * (1.0 - vRow) * (1.0 - vRow) * (1.0 - smoothstep(0.0, 0.35, vAge))) * (1.0 - smoothstep(0.15, 0.85, vAge)) * smoothstep(0.0, 0.3, vStrong);
          if (thick < 0.01) discard;
          vec3 V = normalize(-vMv), N = normalize(cross(dFdx(vMv), dFdy(vMv)));
          if (dot(N, V) < 0.0) N = -N;
          // The flatter one looks along the sheet, the more snow there is to look through.
          float deep = thick / max(dot(N, V), 0.25);
          // Higher up a fold seen edge-on dissolves: its outline would stand there like a petal.
          float a = (1.0 - exp(-1.5 * deep)) * vA * mix(1.0, smoothstep(0.08, 0.7, dot(N, V)), smoothstep(0.05, 0.4, vRow));
          vec3 S = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
          float against = max(dot(-V, S), 0.0);
          // Lit from the front nearly white with soft folds; from behind a grey core with a bright, thin rim.
          float front = 0.35 + 0.95 * clamp(0.45 + 0.35 * dot(N, S) + 0.6 * dot(lump.xyz, uSunDir) + (n - 0.5) * 0.7, 0.0, 1.0);
          // (what is thin here is thin all through: the lumps and the torn rim, not this one sheet)
          float through = 2.4 * exp(-2.6 * max(0.0, 1.25 * (n - torn) + 0.1));
          float sunIn = mix(front, 0.35 + through, against * against);
          gl_FragColor = vec4((vSunLight * sunIn + vSkyLight * (0.85 + 0.6 * n)) * 0.42, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor *= a;
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.receiveShadow = true;
    this.mesh.onBeforeRender = () => { mat.uniformsNeedUpdate = true; };
    scene.add(this.mesh);
  }

  private readonly cols: number;

  /**
   * The edge throws snow this frame. `out` is the side it goes to, `throwSpeed` how fast the top of the
   * sheet leaves (m/s), `lift` how steeply (radians), `skid` 0..1 how far the board is held across its way:
   * then all of the edge throws, not only its rear part.
   */
  feed(at: THREE.Vector3, out: THREE.Vector3, fwd: THREE.Vector3, vel: number, throwSpeed: number, lift: number, strength: number, skid: number, dt: number): void {
    this.fed = true;
    this.quiet = 0;
    this.headAge += dt;
    const fresh = !this.live;
    if (fresh) this.run = 0;
    strength *= Math.min(1, this.run * this.every / 0.2);
    if (fresh || this.headAge >= this.every) {
      if (!fresh) this.head = (this.head + 1) % this.cols;
      else { this.head = (this.head + 2) % this.cols; this.put(this.head, at, out, fwd, vel, throwSpeed, lift, strength, skid, true); this.head = (this.head + 1) % this.cols; }
      this.live = true;
      this.headAge = 0;
      this.run++;
      // Snow comes off in lumps, and off a board held across its way from one end to the other and back.
      this.lump += (Math.random() - 0.5 - this.lump) * 0.55;
      this.zig += 1;
    }
    this.put(this.head, at, out, fwd, vel, throwSpeed, lift, strength, skid, false);
  }

  private put(i: number, at: THREE.Vector3, out: THREE.Vector3, fwd: THREE.Vector3, vel: number, throwSpeed: number, lift: number, strength: number, skid: number, first: boolean): void {
    const wave = Math.abs((this.zig % 8) - 4) / 2 - 1, along = -0.42 * (1 - skid) + wave * 0.68 * skid;
    const u = throwSpeed * (1 + 0.5 * this.lump), carry = vel * (0.42 - 0.12 * skid), d = this.data;
    let k = i * STRIDE;
    for (let pass = 0; pass < 2; pass++) {
      d[k] = at.x + fwd.x * along + out.x * 0.12; d[k + 1] = at.y + fwd.y * along - 0.03; d[k + 2] = at.z + fwd.z * along + out.z * 0.12; d[k + 3] = this.clock.value;
      d[k + 4] = out.x * u; d[k + 5] = this.sunny; d[k + 6] = out.z * u; d[k + 7] = lift * (1 + 0.3 * this.lump);
      d[k + 8] = fwd.x * carry; d[k + 9] = fwd.y * carry; d[k + 10] = fwd.z * carry; d[k + 11] = first ? -1e-4 : Math.max(1e-4, strength);
      if (i !== 0) break;
      k = this.cols * STRIDE; // (the ring's first column again at its end)
    }
  }

  /** Once a frame, after feed(): a frame without it ends the sheet. */
  update(dt: number): void {
    // (Let go, it runs out over its last few columns.)
    if (!this.fed && this.live) {
      this.live = false;
      for (let j = 0; j < 6; j++) {
        const i = (this.head - j + this.cols) % this.cols;
        this.data[i * STRIDE + 11]! *= j / 6;
        if (this.data[i * STRIDE + 11] === 0) this.data[i * STRIDE + 11] = 1e-4;
        if (i === 0) this.data[this.cols * STRIDE + 11] = this.data[11]!;
      }
    }
    this.fed = false;
    this.quiet += dt;
    this.mesh.visible = this.quiet < LIFE + 0.1;
    if (this.mesh.visible) this.buffer.needsUpdate = true;
  }

  clear(): void {
    for (let i = 0; i <= this.cols; i++) this.data[i * STRIDE + 3] = -1e3;
    this.live = false;
    this.quiet = 1e3;
  }

  shift(dx: number, dy: number, dz: number): void {
    const d = this.data;
    for (let k = 0; k < d.length; k += STRIDE) { d[k] = d[k]! - dx; d[k + 1] = d[k + 1]! - dy; d[k + 2] = d[k + 2]! - dz; }
  }
}
