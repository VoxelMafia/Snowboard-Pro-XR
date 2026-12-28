import { SUN_DIR, SUN_FAR, SUN_HOME, SUN_NEAR, turnSun } from './Sun';
import * as THREE from 'three';
import { Lensflare, LensflareElement } from 'three/addons/objects/Lensflare.js';
import { planBackdrop } from './Backdrop';
import { inFarDepths, keepFarDepths } from './FarDepth';
import { seaDefines, seaUniforms } from './CloudSea';
import { PALETTE } from './Palette';
import { snowCells } from './SnowGrain';

/** Golden-hour palette pulled from the concept art. */
export { PALETTE };

/**
 * Sun direction (toward the sun): about 14 degrees up, ahead and to the right of the fall line,
 * so from the summit it hangs just clear of the far massif, as in the north-star photo.
 */
export { SUN_DIR };

/** Sky values the time of day drives (living/DayCycle writes them; the defaults are golden hour). */
export const SKY_LOOK = {
  cool: new THREE.Color(0.46, 0.66, 1.0),
  glow: new THREE.Color(1.0, 0.62, 0.30),
  dim: seaUniforms.uSeaDim,
  night: { value: 0 },
  /** Weather (living/Weather): cloud cover 0..1, falling-snow veil 0..1, seconds for drifting clouds. */
  cloud: { value: 0 },
  veil: seaUniforms.uSeaVeil,
  time: { value: 0 },
};

function makeSky(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenith: { value: PALETTE.zenith },
      uHorizon: { value: PALETTE.horizon },
      uHaze: { value: PALETTE.haze },
      uSunDir: { value: SUN_DIR },
      uSun: { value: PALETTE.sun },
      // Time of day (living/DayCycle): the horizon away from the sun, the glow around it, cloud brightness, stars.
      uCool: { value: SKY_LOOK.cool },
      uGlow: { value: SKY_LOOK.glow },
      uDim: SKY_LOOK.dim,
      uNight: SKY_LOOK.night,
      uCloud: SKY_LOOK.cloud,
      uVeil: SKY_LOOK.veil,
      uTime: SKY_LOOK.time,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww; // always at the far plane
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith, uHorizon, uHaze, uSunDir, uSun, uCool, uGlow;
      uniform float uDim, uNight, uCloud, uVeil, uTime;
      varying vec3 vDir;
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      #ifdef CELLS
      uniform highp sampler2D uCells;
      #endif
      float vn(vec2 x) {
        vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        #ifdef CELLS
        vec4 n = texelFetch(uCells, ivec2(i) & 255, 0);
        return mix(mix(n.x, n.y, f.x), mix(n.z, n.w, f.x), f.y);
        #endif
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int o = 0; o < 5; o++) { s += vn(p) * a; p = p * 2.07 + 3.1; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.2, 1.0);
        // Pale blue dome that warms to cream around the low sun (golden hour, not sunset).
        float sd = max(dot(d, uSunDir), 0.0);
        vec2 dh = normalize(d.xz + 1e-5), sh = normalize(uSunDir.xz);
        float towardSun = pow(max(dot(dh, sh), 0.0), 4.0);
        vec3 horizon = mix(uCool, uHorizon, towardSun * 0.8);
        // Bluebird: with no cloud the top of the sky goes a deep, dark, saturated blue (thin dry air).
        vec3 zen = mix(uZenith * vec3(0.42, 0.55, 0.88), uZenith, uCloud);
        vec3 col = mix(horizon, zen, pow(max(h, 0.0), 0.5));
        col = mix(col, uHorizon * 1.15, pow(sd, 7.0) * 0.7);
        // Golden glow: the low sun turns the air around it amber, strongest down near the horizon.
        col += uGlow * (1.0 + 0.35 * (1.0 - uCloud)) * (pow(sd, 12.0) * 0.32 + pow(sd, 3.0) * 0.10 * (1.0 - smoothstep(0.0, 0.5, h)));
        col = mix(col, uHaze, smoothstep(0.06, -0.10, h));
        // Night: a field of small sharp stars, thinning toward the horizon and around the moon.
        if (uNight > 0.01 && d.y > 0.0) {
          vec2 sp = d.xz / (d.y + 0.35) * 150.0;
          vec2 cell = floor(sp), f = fract(sp) - 0.5;
          float rnd = h21(cell);
          vec2 off = (vec2(h21(cell + 7.3), h21(cell + 3.1)) - 0.5) * 0.6;
          float star = step(0.93, rnd) * smoothstep(0.16, 0.0, length(f - off)) * (0.4 + 6.0 * fract(rnd * 57.0) * fract(rnd * 57.0));
          col += vec3(0.8, 0.9, 1.0) * star * uNight * smoothstep(0.02, 0.3, d.y) * (1.0 - pow(sd, 6.0));
        }
        // Clouds on a dome, drifting on the wind. Weather thickens them from thin cirrus streaks into
        // soft piled cloud (lower threshold, rounder shapes); they stay lit cream toward the sun.
        float cv = uCloud;
        if (d.y > 0.01) {
          vec2 wind = vec2(uTime * 0.004, uTime * 0.0015);
          vec2 cp = d.xz / (d.y + 0.12);
          float streak = fbm(cp * vec2(0.9, 2.6) * 1.3 + vec2(7.0, 2.0) + wind);
          float puff = fbm(cp * 0.8 + vec2(1.7, 9.2) + wind * 1.6);
          float n = mix(streak, puff * 1.08, cv);
          float c = smoothstep(0.50 - 0.26 * cv, 0.85 - 0.12 * cv, n);
          c *= smoothstep(0.01, 0.12, d.y) * (1.0 - smoothstep(0.5, 0.95, d.y) * 0.6 * (1.0 - cv));
          // Thick cloud keeps a bright rim toward the light and goes soft lavender-grey inside, never dirty.
          vec3 lit = mix(vec3(0.80, 0.86, 0.98), vec3(1.5, 1.25, 0.95), pow(sd, 2.5));
          vec3 body = mix(lit, mix(uCool, uZenith, 0.35) * 1.25 + uGlow * pow(sd, 3.0) * 0.6, smoothstep(0.6, 1.0, n) * cv * 0.7);
          col = mix(col, body * uDim, c * (0.6 + 0.3 * cv));
        }
        // Falling snow fills the air: the sky goes soft and pale, most of all down at the horizon.
        col = mix(col, mix(uHaze, vec3(0.97, 0.98, 1.0), 0.45) * (0.5 + 0.55 * uDim), uVeil * (0.35 + 0.45 * (1.0 - smoothstep(0.0, 0.6, h))));
        // HDR sun: a small hard disc (feeds the bloom) inside wide soft scatter.
        col += uSun * (1.0 - 0.7 * uVeil) * (smoothstep(0.99955, 0.99985, sd) * 30.0 + pow(sd, 350.0) * 2.5 + pow(sd, 40.0) * 0.55 + pow(sd, 7.0) * 0.22);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return inFarDepths(m);
}

/**
 * Distance haze that knows where the sun is: blue away from it, warm and bright toward it. It is
 * mixed in before tone mapping (stock three.js mixes after), so it grades with the rest of the frame
 * and looks the same with or without the post chain. Patches the shared shader chunks once.
 */
let sunFogInstalled = false;
function installSunFog(): void {
  if (sunFogInstalled) return;
  sunFogInstalled = true;
  const C = THREE.ShaderChunk;
  const sun = `vec3(${SUN_DIR.x.toFixed(4)}, ${SUN_DIR.y.toFixed(4)}, ${SUN_DIR.z.toFixed(4)})`;
  C.fog_pars_vertex = C.fog_pars_vertex.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogView;');
  C.fog_vertex = C.fog_vertex.replace('vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvFogView = mvPosition.xyz;');
  C.fog_pars_fragment = C.fog_pars_fragment.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogView;');
  const fog = C.fog_fragment.replace(
    'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    `vec3 fogTo = ${sun};
	#if NUM_DIR_LIGHTS > 0 && (defined(STANDARD) || defined(PHONG) || defined(LAMBERT))
	// (what the sun lights knows where round the sky it stands: SunSide)
	fogTo.xz = normalize((vec4(directionalLights[0].direction, 0.0) * viewMatrix).xz + 1e-6) * ${Math.hypot(SUN_DIR.x, SUN_DIR.z).toFixed(4)};
	#endif
	float fogSun = max(dot(normalize(vFogView), (viewMatrix * vec4(fogTo, 0.0)).xyz), 0.0);
	vec3 fogTint = mix(fogColor, fogColor * vec3(2.5, 1.48, 0.7), pow(fogSun, 4.0) * 0.9);
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTint, fogFactor );`,
  );
  // (and after the haze, ground low enough goes into the sea of clouds, where there is one: CloudSea)
  const sea = '#ifdef SEA_AT\n\tgl_FragColor.rgb = intoClouds(gl_FragColor.rgb, SEA_AT);\n#endif\n';
  C.tonemapping_fragment = fog + '\n' + sea + C.tonemapping_fragment;
  C.fog_fragment = '';
}

function flareTexture(inner: string, outer: string, size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}

/**
 * Sky, sun (with a shadow frustum that follows the rider), fill lights, distance fog, peaks and
 * lens flare. Everything that must stay "at infinity" follows the camera each frame.
 */
export class Environment {
  readonly sun: THREE.DirectionalLight;
  private readonly sky: THREE.Mesh;
  private readonly ranges = new THREE.Group();
  /** Highest point the viewer has been at (the summit): descent is measured from it. */
  topY = -Infinity;
  private readonly flareAnchor: THREE.PointLight;
  private readonly flare: Lensflare | null = null;
  /** The glare's own drawing, hidden by ground alone. */
  private readonly overPeaks: Lensflare['onBeforeRender'];
  private readonly massif: THREE.Mesh;
  /** Gives the far range its shape; to be called once, before anything is drawn, where the constructor was told `later`. */
  readonly raise: () => void;
  /** Sky fill light and the far range's colours: the time of day drives them (living/DayCycle). */
  readonly fill = new THREE.HemisphereLight(0x8fb2f2, 0xc4d4ee, 0.85);
  readonly range = {
    sun: new THREE.Color(1.0, 0.80, 0.58),
    sky: new THREE.Color(0.42, 0.56, 0.86),
    haze: new THREE.Color(0.40, 0.54, 0.80),
    hazeWarm: new THREE.Color(1.0, 0.80, 0.56),
  };

  constructor(scene: THREE.Scene, seed: number, shadowMapSize = 2048, private readonly shadowExtent = 45, rangeSegments = 512, lensFlare = true, later = false) {
    // Exponential haze reads as aerial perspective: near terrain stays crisp, mid-distance softens.
    installSunFog();
    keepFarDepths(scene);
    scene.fog = new THREE.FogExp2(new THREE.Color(0.40, 0.54, 0.80), 0.00085);
    scene.background = PALETTE.haze;

    this.sky = makeSky();
    scene.add(this.sky);

    // The far massif: granite needles above snowfields, lit by the low sun and sunk in valley haze.
    const range = planBackdrop(seed + 1, rangeSegments, { sunDir: SUN_HOME, ...this.range, veil: SKY_LOOK.veil, time: SKY_LOOK.time });
    this.ranges.add(this.massif = range.mesh);
    this.raise = range.raise;
    if (!later) range.raise();
    scene.add(this.ranges);

    // Cool sky fill from above, cool bounce from the snow: long blue shadows against the amber sun.
    scene.add(this.fill);

    this.sun = new THREE.DirectionalLight(0xffe4c8, 3.6);
    this.sun.castShadow = true;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -shadowExtent;
    cam.right = cam.top = shadowExtent;
    cam.near = SUN_NEAR;
    cam.far = SUN_FAR;
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    this.sun.shadow.radius = shadowMapSize >= 2048 ? 3.5 : 1.5; // wider penumbra on desktop
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.12;
    scene.add(this.sun, this.sun.target);

    // Lens flare anchored far along the sun direction.
    this.flareAnchor = new THREE.PointLight(0xffffff, 0, 0);
    const flare = new Lensflare();
    flare.addElement(new LensflareElement(flareTexture('rgba(255,240,215,1)', 'rgba(255,200,140,0)'), 230, 0, new THREE.Color(0.55, 0.46, 0.34)));
    const ring = flareTexture('rgba(120,255,240,0.35)', 'rgba(120,200,255,0)', 64);
    flare.addElement(new LensflareElement(ring, 50, 0.45, new THREE.Color(0.35, 0.6, 0.6)));
    flare.addElement(new LensflareElement(ring, 70, 0.7, new THREE.Color(0.5, 0.35, 0.6)));
    flare.addElement(new LensflareElement(ring, 30, 0.95, new THREE.Color(0.35, 0.6, 0.6)));
    // (the range's peaks hide it, some of which stand nearer than the anchor)
    this.overPeaks = flare.onBeforeRender;
    if (lensFlare) this.flareAnchor.add(this.flare = inFarDepths(flare));
    scene.add(this.flareAnchor);
  }

  /** Sky, range and flare: what is never seen from deep inside a hall. (The flare's own light stays: the number of lights is built into every shader.) */
  get far(): THREE.Object3D[] { return [this.sky, this.ranges, ...this.flareAnchor.children]; }

  /** Where the range's middle height is held, scene metres (null: at the viewer's height, climbing as they come down). */
  rangeY: number | null = null;

  /** For the one big mountain: the rest of the range stands further off and lower than it, its foot in the sea of clouds. */
  lowerRange(): void {
    this.ranges.scale.set(2.6, 1.3, 2.6);
    // (from there on its peaks stand behind the glare's anchor: a sun going down behind them glows over them)
    if (this.flare) this.flare.onBeforeRender = this.overPeaks;
    const m = this.massif.material as THREE.ShaderMaterial;
    m.defines = { ...m.defines, ...seaDefines('vAt') };
    Object.assign(m.uniforms, seaUniforms);
  }

  /**
   * Phones: the far range and the sky are drawn after everything solid, so only where they are seen (drawn
   * first, as usual, the snow then covers most of what was worked out), and their noise comes from a table.
   * Before that the range alone cost the graphics chip as much as all the snow near the rider.
   */
  forPhone(): void {
    this.massif.renderOrder = 20;
    this.sky.renderOrder = 21;
    for (const far of [this.massif, this.sky]) {
      const m = far.material as THREE.ShaderMaterial;
      m.defines = { ...m.defines, CELLS: '' };
      m.uniforms.uCells = { value: snowCells() };
    }
  }

  /** Keep infinite things around the viewer and the shadow frustum on the rider. */
  update(viewer: THREE.Vector3, focus: THREE.Vector3): void {
    this.sky.position.copy(viewer);
    this.ranges.position.copy(viewer);
    // Descent: the far range does not follow the rider down. As altitude is lost the valley
    // floor comes up and the peaks climb the sky (up to 700 m over about 6 km of vertical),
    // and the valley slowly turns, so every kilometre looks out on a different horizon.
    if (viewer.y > this.topY) this.topY = viewer.y;
    const sunk = 1 - Math.exp(-(this.topY - viewer.y) / 2600);
    if (this.rangeY === null) this.ranges.position.y += 700 * sunk; else this.ranges.position.y = this.rangeY;
    this.ranges.rotation.y = 0.32 * sunk - this.turned;
    this.flareAnchor.position.copy(viewer).addScaledVector(SUN_DIR, 3000);
    // Shadow camera centred slightly ahead of the rider, snapped to whole shadow-map texels in the
    // light's own view plane (Microsoft, "Common techniques to improve shadow depth maps"). Snapping
    // world x and z was not that: under a low sun every metre of descent slid the texel grid and the
    // shadow edges crawled the whole ride.
    const texel = (2 * this.shadowExtent) / this.sun.shadow.mapSize.x;
    const r = this.lightRight, u = this.lightUp;
    const dr = Math.round(focus.dot(r) / texel) * texel - focus.dot(r);
    const du = Math.round(focus.dot(u) / texel) * texel - focus.dot(u);
    this.sun.target.position.copy(focus).addScaledVector(r, dr).addScaledVector(u, du);
    this.sun.position.copy(this.sun.target.position).addScaledVector(SUN_DIR, 200);
  }

  /** The sun's shadow camera's right and up axes (as Matrix4.lookAt makes them from SUN_DIR and world up). */
  private readonly lightRight = new THREE.Vector3(0, 1, 0).cross(SUN_DIR).normalize();
  private readonly lightUp = SUN_DIR.clone().cross(this.lightRight).normalize();
  private readonly low = SUN_DIR.clone();
  private turned = 0;

  /** The sun has gone `turn` radians round (sunTurn): the far range, lit from its own fixed side, goes with it, and so do the shadow camera's axes. */
  turnTo(turn: number): void {
    this.turned = turn;
    const d = turnSun(this.low, turn, new THREE.Vector3());
    this.lightRight.set(0, 1, 0).cross(d).normalize();
    this.lightUp.copy(d).cross(this.lightRight).normalize();
  }
}
