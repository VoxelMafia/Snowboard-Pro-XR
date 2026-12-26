import * as THREE from 'three';
import { heightOn, type MapProfile, sunOf, turned, type SideMap } from './MapShape';
import type { MapOrder } from './MapWorker';

/** A place on the mountain: the game's own address. */
export interface Place { readonly s: number; readonly l: number }
/** A line drawn on the snow, from one place down to another: a track. `hue` in degrees; `dim`: not open yet. */
export interface Route { readonly id: string; readonly side: number; readonly from: Place; readonly to: Place; readonly hue: number; dim: boolean }
/** Part of the picture that has to hold every place: left, top, right, bottom, 0..1 of the screen. */
export type Room = readonly [number, number, number, number];

/** The lens: long, as from a mountain far across the valley; and how far it looks down, radians. */
const FOV = 26, DOWN = 0.045;
/** Seconds the picture takes to turn from one side to the next, and to fly in on a place. */
const TURN = 1.1, FLY = 0.75;
/** Half the width of a track's line, metres on the map. */
const LINE = 22;
/** A side that has just been laid out comes up out of the clouds from this far below, metres. */
const RISE = 3600;

const smooth = (t: number): number => { const x = Math.min(1, Math.max(0, t)); return x * x * x * (x * (6 * x - 15) + 10); };
const angle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Shared by the snow and the sky: noise, the air's colours and the sea of clouds round the mountain's foot. */
const AIR = /* glsl */ `
  uniform float uTime;
  float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < OCTAVES; i++) { s += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return s; }
  const vec3 HAZE = vec3(0.94, 0.78, 0.68);
  // The clouds from above, at a point of their sea.
  vec3 clouds(vec2 p, vec2 sun) {
    vec2 q = p / 2300.0 + vec2(uTime * 0.006, 0.0);
    float a = fbm(q + 0.6 * vec2(fbm(q * 0.7), 0.3)), b = fbm(q + sun * 0.09 + 0.6 * vec2(fbm(q * 0.7), 0.3));
    float lit = clamp(0.55 + (a - b) * 5.0 + (a - 0.45) * 0.8, 0.0, 1.0);
    return mix(vec3(0.50, 0.52, 0.72), vec3(1.0, 0.89, 0.78), lit);
  }
  // The same as they are seen from t metres away.
  vec3 cloudsFrom(float t, vec2 p, vec2 sun) { return mix(clouds(p, sun), vec3(0.97, 0.80, 0.70), 1.0 - exp(-t / 42000.0)); }
`;

const SNOW_VERTEX = /* glsl */ `
  attribute vec4 look;
  uniform float uSunk;
  varying vec3 vAt, vN; varying vec4 vLook;
  void main() { vAt = position - vec3(0.0, uSunk, 0.0); vN = normal; vLook = look; gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.0); }
`;
const SNOW = /* glsl */ `
  uniform vec3 uSun, uSky, uEye, uRock, uRock2; uniform vec2 uDown; uniform float uCloud, uIce, uBands;
  varying vec3 vAt, vN; varying vec4 vLook;
  ${AIR}
  void main() {
    if (vAt.y < uCloud) discard;
    // Every rise and hollow stands out more than it is, as in a painting. (uDown: down this side)
    vec3 level = vec3(uDown.x * 0.55, 0.835, uDown.y * 0.55), n = normalize(vN);
    n = normalize(level + (n - level) * 1.75);
    float far = distance(uEye, vAt), down = dot(vAt.xz, uDown), across = dot(vAt.xz, vec2(-uDown.y, uDown.x));
    // The wind's and the sluffs' work, finer than the points of the map can tell: runnels down the slope.
    vec2 p = vec2(across / 46.0 + 1.5 * noise(vAt.xz / 300.0), down / 330.0);
    float c = fbm(p), fine = fbm(vAt.xz / 40.0), slip = fbm(p + vec2(0.4, 0.0)) - c;
    n = normalize(n + 0.34 * slip * vec3(-uDown.y, 0.0, uDown.x) + 0.10 * (fine - 0.5));
    float hollow = (vLook.y - 0.5) * 2.0, sun = max(0.0, dot(n, uSun)) * vLook.z, up = 0.5 + 0.5 * n.y;
    vec3 shade = mix(vec3(0.20, 0.27, 0.52), vec3(0.42, 0.51, 0.78), up * up) * (1.0 - 0.28 * max(0.0, hollow)) + 0.05 * (c - 0.5);
    float lit = smoothstep(0.16, 0.86, sun + 0.06 * (c - 0.5) - 0.07 * hollow);
    vec3 snow = mix(shade, mix(vec3(0.95, 0.68, 0.53), vec3(1.0, 0.94, 0.87), smoothstep(0.10, 0.80, lit)), smoothstep(0.0, 0.55, lit));
    // Blue ice where a glacier breaks: cracks across the way it flows, in packs where the ground bends over.
    if (uIce > 0.0) {
    float pack = smoothstep(0.54, 0.72, fbm(vAt.xz / 620.0 + 7.0) + 0.5 * max(0.0, -hollow) + 0.55 * (0.80 - normalize(vN).y));
    float crack = smoothstep(0.58, 0.70, noise(vec2(vAt.y / 15.0 + 2.2 * noise(vAt.xz / 170.0), across / 150.0)));
    snow = mix(snow, mix(vec3(0.10, 0.34, 0.56), vec3(0.36, 0.74, 0.86), 0.25 + 0.75 * lit), uIce * pack * (0.22 + 0.68 * crack));
    }
    // Rock: ribs down the slope, ragged at the edge, with snow on the ledges.
    float ragged = vLook.x + (c - 0.5) * 0.85 + (fine - 0.5) * 0.5;
    vec3 stone = mix(uRock, uRock2, uBands * smoothstep(0.42, 0.58, fract(vAt.y / 130.0 + 0.25 * c)) + (1.0 - uBands) * fine);
    stone *= 0.42 + 1.25 * lit + 0.5 * (c - 0.5);
    float ledge = smoothstep(0.55, 0.78, noise(vec2(across / 55.0, vAt.y / 21.0 + 1.5 * c)) * 0.7 + fine * 0.35);
    vec3 col = mix(snow, stone, smoothstep(0.40, 0.52, ragged) * (1.0 - 0.7 * ledge));
    // The air between, and the clouds it stands in.
    col = mix(col, HAZE, 0.42 * (1.0 - exp(-max(0.0, far - 9000.0) / 14000.0)));
    float sea = uCloud + (fbm(vAt.xz / 900.0 + uTime * 0.01) - 0.5) * 700.0;
    float out_ = smoothstep(0.0, 1.0, min((vAt.y - sea + 160.0) / 580.0, (vAt.y - uCloud) / 260.0));
    if (out_ < 1.0) col = mix(cloudsFrom(far, vAt.xz, uSky.xz), col, out_);
    gl_FragColor = vec4(col, 1.0);
  }
`;
const SKY = /* glsl */ `
  uniform vec3 uSun, uEye; uniform mat4 uBack; uniform float uCloud;
  varying vec2 vUv;
  ${AIR}
  // A ridge line: sharp tops, and smaller ones on their shoulders.
  float crest(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++) { s += a * (1.0 - abs(2.0 * noise(p) - 1.0)); p = p * 2.1 + 5.0; a *= 0.48; } return s; }
  void main() {
    vec4 q = uBack * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 d = normalize(q.xyz / q.w - uEye);
    vec2 way = normalize(d.xz); // (round the compass without a seam)
    float h = d.y, glow = max(0.0, dot(normalize(vec3(d.x, 0.12, d.z)), normalize(vec3(uSun.x, 0.12, uSun.z))));
    vec3 sky = mix(vec3(0.98, 0.76, 0.58), vec3(0.56, 0.60, 0.80), smoothstep(0.0, 0.10, h));
    sky = mix(sky, vec3(0.20, 0.34, 0.66), smoothstep(0.06, 0.34, h));
    sky += vec3(0.42, 0.22, 0.06) * pow(glow, 5.0) * (1.0 - smoothstep(0.0, 0.3, h));
    sky = mix(sky, vec3(1.0, 0.86, 0.76), 0.5 * smoothstep(0.5, 0.75, fbm(way * 3.0 + vec2(0.0, h * 26.0))) * smoothstep(0.02, 0.08, h));
    vec3 col = sky;
    // Ranges behind ranges, each nearer and darker than the last.
    if (h < 0.09) for (int i = 0; i < 4; i++) {
      float k = float(i), top = 0.024 - 0.0085 * k + (0.105 - 0.012 * k) * (crest(way * (3.4 + 1.7 * k) + 31.0 * k) - 0.60);
      float under = top - h, rib = noise(way * (150.0 + 40.0 * k) + vec2(under * 170.0, k)), snow = noise(way * 90.0 + vec2(k, under * 210.0));
      vec3 peak = mix(vec3(0.30, 0.34, 0.56), vec3(1.0, 0.80, 0.68), smoothstep(0.42, 0.62, rib) * (0.45 + 0.55 * smoothstep(0.3, 0.6, snow)));
      col = mix(col, mix(peak, vec3(0.95, 0.79, 0.72), 0.80 - 0.17 * k + 6.0 * max(0.0, 0.012 - h)), smoothstep(-0.0006, 0.0010, under));
    }
    if (h < -0.002) {
      float t = (uCloud - uEye.y) / h;
      col = mix(col, cloudsFrom(t, (uEye + d * t).xz, uSun.xz), 1.0 - smoothstep(-0.022, -0.002, h));
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;
const LINE_VERTEX = /* glsl */ `
  attribute vec2 along; varying vec2 vAlong;
  void main() { vAlong = along; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); gl_Position.z -= 0.004 * gl_Position.w; }
`;
const LINE_COLOUR = /* glsl */ `
  uniform vec3 uColour; uniform float uOn, uDim, uTime; varying vec2 vAlong;
  void main() {
    float edge = 1.0 - smoothstep(0.35 + 0.25 * uOn, 1.0, abs(vAlong.x));
    // (not open yet: a row of dots; picked: light runs down it)
    float dots = mix(1.0, smoothstep(0.42, 0.5, abs(fract(vAlong.y / 90.0) - 0.5) + 0.12), uDim);
    float run = uOn * smoothstep(0.75, 1.0, fract(vAlong.y / 700.0 - uTime * 0.6));
    gl_FragColor = vec4(mix(uColour, vec3(1.0), 0.25 * uOn + 0.6 * run), edge * dots * mix(0.85, 0.5, uDim) + 0.2 * uOn * edge);
  }
`;

/** How a side's rock and ice are painted, by what kind of side it is (FaceCharacter). One that is not listed is granite and snow. */
const LOOKS: Readonly<Record<string, { rock: number; rock2: number; ice: number; bands: number }>> = {
  plain: { rock: 0x4a4550, rock2: 0x6d6066, ice: 0, bands: 0 },
  glacier: { rock: 0x3f4a5c, rock2: 0x5f6d80, ice: 1, bands: 0 },
  canyon: { rock: 0x2d3036, rock2: 0x484b54, ice: 0, bands: 1 },
};

/** Where the camera stands and which way: `turn` the heading it looks at the mountain from, the rest along its own right, up and back; `tall`: heights drawn so much bigger than widths. */
interface View { turn: number; x: number; y: number; z: number; tall: number }

/**
 * The picture of the whole mountain behind the menu's "Where to?" page, painted like a trail map from the ground the
 * game rides on (MapShape), with a low sun, far ranges and a sea of clouds. Laid out on a thread of its own the first
 * time it is looked at. It turns to the side asked for and stands so that all of that side's places are in the room
 * the page leaves free, on every screen.
 */
export class MountainPicture {
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 200, 90000);
  /** A side has arrived, or the picture has moved: the names over it have to be put in their places again. */
  onMove: (() => void) | null = null;
  /** The side looked at. */
  side = 0;
  /** Turned this much further by a hand on it, radians. */
  dragged = 0;

  private readonly scene = new THREE.Scene();
  private readonly sides: (SideMap | null)[];
  private readonly lines = new Map<string, { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; route: Route }>();
  private readonly time = { value: 0 };
  private readonly cloud = { value: -4500 };
  private readonly eye = { value: new THREE.Vector3() };
  /** Toward the sun that the sky shows. */
  private readonly sunny = { value: new THREE.Vector3() };
  /** How deep each side still lies under the clouds it comes up out of, metres. */
  private readonly sunk: ({ value: number } | undefined)[] = [];
  private readonly sky: THREE.ShaderMaterial;
  private worker: Worker | null = null;
  private places: readonly (readonly Place[])[] = [];
  private room: Room = [0.1, 0.1, 0.9, 0.9];
  private now: View | null = null;
  private from: View | null = null;
  private to: View = { turn: 0, x: 0, y: 0, z: 1, tall: 1 };
  private moved = 0;
  private long = TURN;
  private target: Place | null = null;
  private stale = true;
  private idle = 0;
  private turned = false;
  private readonly was = new THREE.Matrix4();
  private readonly seen = new THREE.Matrix4();
  private readonly tmp: number[] = [0, 0];
  private readonly q = { x: 0, z: 0 };

  constructor(private readonly profile: MapProfile, private readonly headings: readonly number[], private readonly characters: readonly (string | null)[], private readonly calm: boolean, private readonly lite: boolean) {
    this.sides = headings.map(() => null);
    this.sky = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }', defines: { OCTAVES: this.lite ? 3 : 5 }, fragmentShader: SKY, depthTest: false, depthWrite: false,
      uniforms: { uSun: this.sunny, uEye: this.eye, uBack: { value: new THREE.Matrix4() }, uCloud: this.cloud, uTime: this.time },
    });
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.sky);
    sky.frustumCulled = false;
    sky.renderOrder = -1;
    this.scene.add(sky);
  }

  /** Lay the mountain out, the side looked at first. Only the first call does anything. */
  prepare(seed: number, rows: number, cols: number): void {
    if (this.worker) return;
    const n = this.headings.length, sides = [0, 1, n - 1, 2].map((by) => (this.side + by) % n);
    this.worker = new Worker(new URL('./MapWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }: MessageEvent<SideMap>) => {
      this.add(data);
      sides.splice(sides.indexOf(data.side), 1);
      if (sides.length === 0) this.worker!.terminate();
    };
    this.worker.postMessage({ seed, sides, rows, cols } satisfies MapOrder);
  }

  ready(side: number): boolean { return this.sides[side] !== null; }

  private add(m: SideMap): void {
    this.sides[m.side] = m;
    const g = new THREE.BufferGeometry(), index = new Uint32Array((m.rows - 1) * (m.cols - 1) * 6);
    g.setAttribute('position', new THREE.BufferAttribute(m.at, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
    g.setAttribute('look', new THREE.BufferAttribute(m.look, 4, true));
    for (let i = 0, k = 0; i < m.rows - 1; i++) for (let j = 0; j < m.cols - 1; j++) {
      const a = i * m.cols + j, b = a + m.cols;
      index[k++] = a; index[k++] = a + 1; index[k++] = b; index[k++] = a + 1; index[k++] = b + 1; index[k++] = b;
    }
    g.setIndex(new THREE.BufferAttribute(index, 1));
    const look = LOOKS[this.characters[m.side] ?? 'plain'] ?? LOOKS.plain!, colour = (hex: number): THREE.Color => new THREE.Color().setHex(hex, THREE.LinearSRGBColorSpace);
    const sunk = { value: this.calm ? 0 : RISE };
    this.sunk[m.side] = sunk;
    const snow = new THREE.ShaderMaterial({
      defines: { OCTAVES: this.lite ? 3 : 5 }, vertexShader: SNOW_VERTEX, fragmentShader: SNOW, side: THREE.DoubleSide,
      uniforms: { uSun: { value: new THREE.Vector3(...sunOf(this.headings[m.side]!)) }, uDown: { value: new THREE.Vector2(Math.sin(this.headings[m.side]!), -Math.cos(this.headings[m.side]!)) }, uSky: this.sunny, uSunk: sunk, uEye: this.eye, uCloud: this.cloud, uTime: this.time, uRock: { value: colour(look.rock) }, uRock2: { value: colour(look.rock2) }, uIce: { value: look.ice }, uBands: { value: look.bands } },
    });
    this.scene.add(new THREE.Mesh(g, snow));
    this.plant(m, sunk);
    for (const l of this.lines.values()) if (l.route.side === m.side) this.lay(l.route);
    this.stale = true;
    if (m.side === this.side) { this.from = this.now ? { ...this.now } : null; this.moved = 0; }
  }

  private plant(m: SideMap, sunk: { value: number }): void {
    const n = m.trees.length / 4;
    if (n === 0) return;
    const cone = new THREE.ConeGeometry(9, 40, 5, 1, true).translate(0, 20, 0), sun = sunOf(this.headings[m.side]!);
    const trees = new THREE.InstancedMesh(cone, new THREE.ShaderMaterial({
      vertexShader: 'varying vec3 vN, vAt; varying float vUp; uniform float uSunk; void main() { vN = normal; vUp = uv.y; vec4 p = instanceMatrix * vec4(position, 1.0); p.y -= uSunk; vAt = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: `uniform vec3 uSun, uEye; uniform float uCloud; varying vec3 vN, vAt; varying float vUp;
        void main() {
          float sun = max(0.0, dot(normalize(vN), uSun)), sea = smoothstep(150.0, 500.0, vAt.y - uCloud);
          vec3 c = mix(vec3(0.09, 0.15, 0.20), vec3(0.42, 0.40, 0.30), sun) + vec3(0.42, 0.44, 0.50) * smoothstep(0.55, 1.0, vUp);
          c = mix(c, vec3(0.94, 0.78, 0.68), 0.30 * (1.0 - exp(-max(0.0, distance(uEye, vAt) - 9000.0) / 14000.0)));
          if (sea < 0.5) discard;
          gl_FragColor = vec4(c, 1.0);
        }`,
      uniforms: { uSun: { value: new THREE.Vector3(...sun) }, uEye: this.eye, uCloud: this.cloud, uSunk: sunk },
    }), n);
    const at = new THREE.Matrix4();
    for (let i = 0; i < n; i++) { const k = m.trees[i * 4 + 3]!; trees.setMatrixAt(i, at.makeScale(k, k, k).setPosition(m.trees[i * 4]!, m.trees[i * 4 + 1]!, m.trees[i * 4 + 2]!)); }
    trees.frustumCulled = false;
    this.scene.add(trees);
  }

  // --- What is on it -----------------------------------------------------------------------------

  /** The places of every side: the picture stands so that all of the side looked at are in `room`. */
  hold(places: readonly (readonly Place[])[], room: Room): void {
    this.places = places;
    this.room = room;
    this.stale = true;
  }

  route(r: Route): void {
    const had = this.lines.get(r.id), colour = new THREE.Color().setHSL(r.hue / 360, r.dim ? 0.25 : 0.95, r.dim ? 0.24 : 0.5, THREE.LinearSRGBColorSpace);
    if (had) { had.route = r; had.mesh.material.uniforms.uDim!.value = r.dim ? 1 : 0; (had.mesh.material.uniforms.uColour!.value as THREE.Color).copy(colour); return; }
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ vertexShader: LINE_VERTEX, fragmentShader: LINE_COLOUR, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uColour: { value: colour }, uOn: { value: 0 }, uDim: { value: r.dim ? 1 : 0 }, uTime: this.time } }));
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    mesh.visible = false;
    this.scene.add(mesh);
    this.lines.set(r.id, { mesh, route: r });
    if (this.sides[r.side]) this.lay(r);
  }

  private lay(r: Route): void {
    const { mesh } = this.lines.get(r.id)!, m = this.sides[r.side]!, n = 48, at = new Float32Array(n * 6), along = new Float32Array(n * 4), index: number[] = [];
    let run = 0, last = NaN;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      this.profile.place(r.from.s + (r.to.s - r.from.s) * t, r.from.l + (r.to.l - r.from.l) * t, this.tmp);
      const x = this.tmp[0]!, y = this.tmp[1]!;
      run += Number.isNaN(last) ? 0 : y - last; last = y;
      for (let e = 0; e < 2; e++) {
        const k = i * 2 + e, ex = x + (e ? LINE : -LINE);
        turned(this.headings[r.side]!, ex, y, this.q);
        at[k * 3] = this.q.x; at[k * 3 + 1] = heightOn(m, ex, y) + 6; at[k * 3 + 2] = this.q.z;
        along[k * 2] = e ? 1 : -1; along[k * 2 + 1] = run;
      }
      if (i > 0) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2);
    }
    mesh.geometry.setAttribute('position', new THREE.BufferAttribute(at, 3));
    mesh.geometry.setAttribute('along', new THREE.BufferAttribute(along, 2));
    mesh.geometry.setIndex(index);
    mesh.visible = true;
  }

  /** The track being looked at shines. */
  mark(id: string | null): void { for (const [k, l] of this.lines) l.mesh.material.uniforms.uOn!.value = k === id ? 1 : 0; }

  /** Where (s, l) stands on the map. */
  private at(p: Place, side: number, out: THREE.Vector3): THREE.Vector3 {
    this.profile.place(p.s, p.l, this.tmp);
    const x = this.tmp[0]!, y = this.tmp[1]!, m = this.sides[side];
    turned(this.headings[side]!, x, y, this.q);
    return out.set(this.q.x, m ? heightOn(m, x, y) : -0.55 * y, this.q.z);
  }
  private readonly v = new THREE.Vector3();
  /** Where a place is on the screen, 0..1 from the top left. */
  screen(p: Place, side: number, out: { x: number; y: number }): void {
    this.at(p, side, this.v).project(this.camera);
    out.x = this.v.x / 2 + 0.5; out.y = 0.5 - this.v.y / 2;
  }

  // --- The camera --------------------------------------------------------------------------------

  /** On the way from one side to another: names over it would only fly about. */
  get turning(): boolean { return !this.calm && this.long === TURN && this.moved < TURN * 0.8 && this.from !== null; }

  /** Look at a side. */
  look(side: number): void {
    if (side === this.side && !this.target && this.dragged === 0) return;
    this.side = side;
    this.target = null;
    if (this.now) this.now.turn += this.dragged;
    this.dragged = 0;
    this.stale = true;
    this.from = this.now ? { ...this.now } : null;
    this.moved = 0;
    this.long = TURN;
  }

  /** The hand has let go: back to the side looked at. */
  release(): void {
    if (this.dragged === 0 || !this.now) return;
    this.now.turn += this.dragged;
    this.dragged = 0;
    this.from = { ...this.now };
    this.moved = 0;
    this.long = TURN * 0.6;
  }

  /** Fly in on a place (what comes after shows it from the rider's own eyes). Returns the seconds it takes. */
  fly(p: Place): number {
    if (this.calm || !this.now) return 0;
    this.target = p;
    this.stale = true;
    this.from = { ...this.now };
    this.moved = 0;
    this.long = FLY;
    return FLY;
  }

  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly back = new THREE.Vector3();
  private axes(turn: number): void {
    this.back.set(Math.sin(turn) * Math.cos(DOWN), Math.sin(DOWN), -Math.cos(turn) * Math.cos(DOWN));
    this.right.set(-Math.cos(turn), 0, -Math.sin(turn));
    this.up.crossVectors(this.back, this.right);
  }

  /** The nearest place to stand from which every point is seen inside the room. */
  private stand(): void {
    const { to, room } = this, tall = Math.tan((FOV * Math.PI) / 360), wide = tall * this.camera.aspect;
    this.axes((to.turn = this.headings[this.side]!));
    if (this.target) {
      const p = this.at(this.target, this.side, this.v);
      to.x = p.dot(this.right); to.y = p.dot(this.up) + 60; to.z = p.dot(this.back) + 900;
      return;
    }
    // (the summit is always in the picture)
    const points = [new THREE.Vector3(0, 330, 0), ...(this.places[this.side] ?? []).map((p) => this.at(p, this.side, new THREE.Vector3()))].map((p) => [p.dot(this.right), p.dot(this.up), p.dot(this.back)] as const);
    const x0 = (room[0] * 2 - 1) * wide, x1 = (room[2] * 2 - 1) * wide, y0 = (1 - room[3] * 2) * tall, y1 = (1 - room[1] * 2) * tall;
    const span = (z: number, k: 0 | 1, a: number, b: number): [number, number] => {
      let lo = -Infinity, hi = Infinity;
      for (const p of points) { const d = z - p[2]; lo = Math.max(lo, p[k] - b * d); hi = Math.min(hi, p[k] - a * d); }
      return [lo, hi];
    };
    let near = Math.max(...points.map((p) => p[2])) + 400, far = near + 60000;
    for (let i = 0; i < 40; i++) {
      const z = (near + far) / 2, x = span(z, 0, x0, x1), y = span(z, 1, y0, y1);
      if (x[0] <= x[1] && y[0] <= y[1]) far = z; else near = z;
    }
    // Where there is height to spare the mountain is drawn steeper, as the painters do: on a phone held upright a good deal.
    const most = this.camera.aspect < 1 ? 1.9 : 1.15;
    for (to.tall = most; to.tall > 1; to.tall -= 0.05) { const y = span(far, 1, y0 / to.tall, y1 / to.tall); if (y[0] <= y[1]) break; }
    to.tall = Math.max(1, to.tall);
    const x = span(far, 0, x0, x1), y = span(far, 1, y0 / to.tall, y1 / to.tall);
    to.z = far; to.x = (x[0] + x[1]) / 2; to.y = (y[0] + y[1]) / 2;
  }

  /** Once a frame while it is looked at. `slow`: nobody has gone into the page yet, the mountain turns by itself. */
  update(dt: number, aspect: number, slow: boolean): void {
    this.time.value += dt;
    if (aspect !== this.camera.aspect) { this.camera.aspect = aspect; this.stale = true; }
    if (this.stale) { this.stand(); this.stale = false; }
    this.moved = Math.min(this.long, this.moved + dt);
    for (const s of this.sunk) if (s) s.value = s.value < 1 ? 0 : s.value * Math.exp(-Math.min(dt, 0.05) * 3.2);
    for (const { mesh, route } of this.lines.values()) mesh.visible = route.side === this.side && (this.sunk[route.side]?.value ?? RISE) < 5;
    // (slowly round while the page is only looked at from outside, and back when somebody comes in)
    this.idle += ((slow && !this.calm ? 0.35 * Math.sin(this.time.value * 0.12) : 0) - this.idle) * (1 - Math.exp(-dt * 2.5));
    if (Math.abs(this.idle) < 1e-4 && !slow) this.idle = 0;
    const now = (this.now ??= { ...this.to, z: this.to.z * 1.12 }), from = (this.from ??= { ...now }), to = this.to, t = this.calm ? 1 : smooth(this.moved / this.long);
    now.turn = from.turn + angle(to.turn - from.turn) * t;
    now.x = from.x + (to.x - from.x) * t; now.y = from.y + (to.y - from.y) * t; now.z = from.z + (to.z - from.z) * t; now.tall = from.tall + (to.tall - from.tall) * t;
    this.axes(now.turn + this.dragged + this.idle);
    const { camera } = this;
    camera.position.set(0, 0, 0).addScaledVector(this.right, now.x).addScaledVector(this.up, now.y).addScaledVector(this.back, now.z);
    camera.matrix.makeBasis(this.right, this.up, this.back);
    camera.quaternion.setFromRotationMatrix(camera.matrix);
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[5]! *= now.tall;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld();
    this.eye.value.copy(camera.position);
    // The clouds lie under the lowest place of the side looked at.
    let low = 0;
    for (const p of this.places[this.side] ?? []) low = Math.min(low, this.at(p, this.side, this.v).y);
    this.cloud.value += (Math.min(-2600, low - 520) - this.cloud.value) * (1 - Math.exp(-dt * 3));
    (this.sky.uniforms.uBack!.value as THREE.Matrix4).multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    this.sunny.value.set(...sunOf(now.turn + this.dragged + this.idle));
    this.seen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!this.was.equals(this.seen) || this.turning !== this.turned) {
      this.turned = this.turning; this.was.copy(this.seen); this.onMove?.(); }
  }

  render(renderer: THREE.WebGLRenderer): void {
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
  }
}
