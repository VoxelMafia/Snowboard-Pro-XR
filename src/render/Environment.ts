import * as THREE from 'three';
import { Lensflare, LensflareElement } from 'three/addons/objects/Lensflare.js';
import { valueNoise2 } from '../core/Rng';

/** Golden-hour palette pulled from the concept art. */
export const PALETTE = {
  zenith: new THREE.Color(0x2a68c8),
  horizon: new THREE.Color(0xf7e3c8),
  sun: new THREE.Color(0xffd7a3),
  haze: new THREE.Color(0xc9d6e6),
  shadow: new THREE.Color(0x6f8fc4),
  rock: new THREE.Color(0x2d3340),
  snow: new THREE.Color(0xf2f5fa),
};

/** Sun direction (toward the sun): low, ahead and to the right of the fall line. */
export const SUN_DIR = new THREE.Vector3(0.55, 0.16, -0.82).normalize();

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
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww; // always at the far plane
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith, uHorizon, uHaze, uSunDir, uSun;
      varying vec3 vDir;
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 x) {
        vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int o = 0; o < 5; o++) { s += vn(p) * a; p = p * 2.07 + 3.1; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.2, 1.0);
        // Warm horizon only toward the sun; elsewhere a cool pale-blue band.
        vec2 dh = normalize(d.xz + 1e-5), sh = normalize(uSunDir.xz);
        float towardSun = pow(max(dot(dh, sh), 0.0), 3.0);
        vec3 horizon = mix(vec3(0.80, 0.87, 0.95), uHorizon, towardSun);
        vec3 col = mix(horizon, uZenith, pow(max(h, 0.0), 0.45));
        col = mix(col, uHaze, smoothstep(0.08, -0.12, h));
        float sd = max(dot(d, uSunDir), 0.0);
        // High cirrus / alto streaks projected on a dome: wind-stretched, lit gold toward the sun.
        if (d.y > 0.01) {
          vec2 cp = d.xz / (d.y + 0.12) * vec2(0.9, 2.6);
          float c = smoothstep(0.52, 0.82, fbm(cp * 1.3 + vec2(7.0, 2.0)));
          c *= smoothstep(0.01, 0.12, d.y) * (1.0 - smoothstep(0.5, 0.95, d.y) * 0.6);
          vec3 cloudCol = mix(vec3(0.86, 0.9, 1.0), vec3(1.25, 1.0, 0.78), pow(max(dot(d, uSunDir), 0.0), 3.0));
          col = mix(col, cloudCol, c * 0.75);
        }
        col += uSun * (pow(sd, 900.0) * 6.0 + pow(sd, 24.0) * 0.45 + pow(sd, 4.0) * 0.12);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

/** Jagged peak ring with snow on gentle faces, rock on steep ones, and baked aerial perspective. */
/** Ridged fBm on a 2D (angle, height) domain: sharp crests, gullies running down the faces. */
function ridged(seed: number, x: number, y: number): number {
  let sum = 0, amp = 0.55, freq = 1;
  for (let o = 0; o < 6; o++) {
    const n = 1 - Math.abs(valueNoise2(seed + o * 101, x * freq, y * freq));
    sum += n * n * amp;
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

/**
 * A ring of massive peaks shaded at build time: lit by the low sun, snow on gentle faces,
 * dark rock on steep ones, and baked aerial perspective (haze thickens low and far).
 */
function makeRange(seed: number, radius: number, height: number, haze: number, segs: number): THREE.Mesh {
  const rows = 28;
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array((rows + 1) * (segs + 1) * 3);
  const crest = new Float32Array(segs + 1);
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * 24; // 24 noise units around the ring -> ~10 major massifs
    const big = ridged(seed, a * 0.35, 0.5) * 0.8 + ridged(seed + 50, a * 2.6, 0.5) * 0.3;
    crest[i] = height * (0.3 + 1.0 * big ** 1.4);
  }
  for (let j = 0; j <= rows; j++) {
    const t = j / rows; // 0 = foot, 1 = crest
    for (let i = 0; i <= segs; i++) {
      const ang = (i / segs) * Math.PI * 2;
      const a = (i / segs) * 24;
      const gully = ridged(seed + 7, a * 2.2, t * 3.5) - 0.5;
      const y = crest[i]! * Math.pow(t, 0.8) + gully * height * 0.12 * t * (1 - t) * 4 - height * 0.35;
      const rr = radius * (1 + (1 - t) * 0.22) - gully * radius * 0.03;
      const k = (j * (segs + 1) + i) * 3;
      pos[k] = Math.cos(ang) * rr;
      pos[k + 1] = y;
      pos[k + 2] = Math.sin(ang) * rr;
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * (segs + 1) + i, b = a + 1, d = a + segs + 1, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const nrm = g.getAttribute('normal');
  const col = new Float32Array(pos.length);
  const c = new THREE.Color();
  const n = new THREE.Vector3();
  const radial = new THREE.Vector3();
  const sunLit = PALETTE.sun.clone().multiplyScalar(1.15);
  const shade = PALETTE.shadow.clone();
  for (let v = 0; v < pos.length / 3; v++) {
    n.set(nrm.getX(v), nrm.getY(v), nrm.getZ(v));
    // Normals point inward (we view the ring from inside); flip so "outward" faces the viewer.
    radial.set(pos[v * 3]!, 0, pos[v * 3 + 2]!).normalize();
    if (n.dot(radial) > 0) n.negate();
    const t = (pos[v * 3 + 1]! + height * 0.35) / (height * 1.4);
    const slope = 1 - Math.abs(n.y);
    const snowy = n.y > 0.3 + 0.3 * valueNoise2(seed + 3, (v % (segs + 1)) * 0.21, t * 7) && t > 0.18;
    c.copy(snowy ? PALETTE.snow : PALETTE.rock);
    if (!snowy && slope < 0.55) c.lerp(PALETTE.snow, 0.35);
    // Low-sun lighting baked in: warm on sun-facing faces, cool blue in shade.
    const lambert = Math.max(0, n.dot(SUN_DIR));
    const light = c.clone().multiply(shade).multiplyScalar(0.9);
    light.lerp(c.clone().multiply(sunLit), Math.min(1, lambert * 1.6));
    c.copy(light);
    // Aerial perspective: valley haze collects low; overall haze by distance.
    c.lerp(PALETTE.haze, Math.min(1, haze + (1 - Math.min(1, t * 2.2)) * 0.4));
    col.set([c.r, c.g, c.b], v * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('normal');
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }));
  m.frustumCulled = false;
  m.renderOrder = -5;
  return m;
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
  private readonly flareAnchor: THREE.PointLight;

  constructor(scene: THREE.Scene, seed: number, shadowMapSize = 2048, private readonly shadowExtent = 45, rangeSegments = 512) {
    // Exponential haze reads as aerial perspective: near terrain stays crisp, mid-distance softens.
    scene.fog = new THREE.FogExp2(PALETTE.haze, 0.0011);
    scene.background = PALETTE.haze;

    this.sky = makeSky();
    scene.add(this.sky);

    // Desktop: a colossal far massif behind everything for scale, deep in haze.
    if (rangeSegments >= 512) this.ranges.add(makeRange(seed + 3, 5400, 2800, 0.5, rangeSegments / 2));
    this.ranges.add(makeRange(seed + 1, 3800, 1500, 0.22, rangeSegments));
    this.ranges.add(makeRange(seed + 2, 1900, 750, 0.0, rangeSegments));
    scene.add(this.ranges);

    // Cool sky fill from above, warm bounce from the snow: gives long blue shadows.
    scene.add(new THREE.HemisphereLight(0x9dbcf0, 0xd9d2c8, 1.0));

    this.sun = new THREE.DirectionalLight(PALETTE.sun, 2.8);
    this.sun.castShadow = true;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -shadowExtent;
    cam.right = cam.top = shadowExtent;
    cam.near = 1;
    cam.far = 400;
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    scene.add(this.sun, this.sun.target);

    // Lens flare anchored far along the sun direction.
    this.flareAnchor = new THREE.PointLight(0xffffff, 0, 0);
    const flare = new Lensflare();
    flare.addElement(new LensflareElement(flareTexture('rgba(255,240,215,1)', 'rgba(255,200,140,0)'), 420, 0, PALETTE.sun));
    const ring = flareTexture('rgba(120,255,240,0.35)', 'rgba(120,200,255,0)', 64);
    flare.addElement(new LensflareElement(ring, 50, 0.45, new THREE.Color(0.35, 0.6, 0.6)));
    flare.addElement(new LensflareElement(ring, 70, 0.7, new THREE.Color(0.5, 0.35, 0.6)));
    flare.addElement(new LensflareElement(ring, 30, 0.95, new THREE.Color(0.35, 0.6, 0.6)));
    this.flareAnchor.add(flare);
    scene.add(this.flareAnchor);
  }

  /** Keep infinite things around the viewer and the shadow frustum on the rider. */
  update(viewer: THREE.Vector3, focus: THREE.Vector3): void {
    this.sky.position.copy(viewer);
    this.ranges.position.set(viewer.x, viewer.y - 380, viewer.z);
    this.flareAnchor.position.copy(viewer).addScaledVector(SUN_DIR, 3000);
    // Shadow camera centred slightly ahead of the rider; texel-snapped to stop shimmering.
    const texel = (2 * this.shadowExtent) / this.sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel;
    const fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, focus.y, fz);
    this.sun.position.set(fx, focus.y, fz).addScaledVector(SUN_DIR, 200);
  }
}
