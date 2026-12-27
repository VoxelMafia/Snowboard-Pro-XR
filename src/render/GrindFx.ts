import * as THREE from 'three';
import type { RailSurface } from '../physics/Rails';

/**
 * What a board throws off a rail or bare rock while it slides over it.
 *
 * Off steel, real grinding sparks: tiny chips of the board's own edge heated white-hot by the friction,
 * cooling as they fly, white-yellow to orange to a dull red that dies. They leave the edge with part of the
 * board's speed, so to whoever rides along they always stream back, in a low rooster tail that opens to both
 * sides. The eye sees each one as a streak (its path over about 1/40 s, past an eye that moves with the
 * rider), so every spark is drawn as a capsule stretched along that way, with a white core and a warm glow.
 * A few fat ones fly longer and burst into a fork of small ones, the way carbon in the steel makes grinder
 * sparks branch. A hot glow sits on the contact itself, a soft light round it.
 *
 * Off stone, the same steel (it is the edge that burns, not the rock): not a steady stream but strikes, one
 * for every hump the edge catches on, with chips of the stone among them.
 *
 * Off wood or bark, no sparks: flakes of snow and brown bark chips that tumble and drift down.
 *
 * Speed and load (a boardslide or press grinds harder than a light 50-50) set how many, how big
 * and how far. One instanced mesh, one draw call, premultiplied blending so the same pass adds
 * light for sparks (and covers a little of what is behind them: light alone is lost on sunlit snow) and
 * covers for chips (alpha 1); every array allocated up front, nothing allocated while riding. The shader
 * only uses the camera matrices, so each VR eye gets its own correct streak.
 */

/** What the board slides on, as far as sparks go. */
export type GrindSurface = RailSurface | 'stone';

const SHUTTER = 0.026; // s of path a spark streak shows (eye persistence / motion blur)
const CHIP_SHUTTER = 0.003; // (a chip is seen as what it is, not as a streak)
/** How much of the rider's own way the eye goes along with (all of it: a spark flying beside the board would be a dot). */
const FOLLOW = 0.9;
/** Half the width a spark is never drawn under, per metre away: about a pixel. */
const FINEST = 0.0011;
/** Of a spark's light, how far the soft one round the contact is drawn in front of it, m: the rail and the snow must not cut it in half. */
const HALO_FRONT = 0.45;
/** On stone the edge catches once every so many metres. */
const HUMP = 1.3;

const VERT = /* glsl */ `
attribute vec2 corner;
attribute vec3 iPos;
attribute vec3 iVel;
attribute vec4 iCol;
attribute vec2 iShape;
uniform vec3 uCarry; // the way of the eye, m/s
varying vec4 vCol;
varying vec2 vQ;
varying float vLen;
void main() {
  vec4 h = modelViewMatrix * vec4(iPos, 1.0);
  vec3 vv = (modelViewMatrix * vec4(iVel - uCarry, 0.0)).xyz * iShape.y;
  float len = length(vv);
  vec3 dir = len > 1e-5 ? vv / len : vec3(0.0, 1.0, 0.0);
  vec3 sd = cross(dir, normalize(h.xyz));
  float sl = length(sd);
  sd = sl > 1e-4 ? sd / sl : vec3(1.0, 0.0, 0.0);
  float w = iShape.x > 0.0 ? max(iShape.x, -h.z * ${FINEST}) : 1e-5;
  float along = mix(-len - w, w, corner.y); // from behind the tail to just past the head
  vec3 p = h.xyz + dir * along + sd * (w * corner.x);
  vCol = iCol;
  vQ = vec2(along + len, w * corner.x) / w; // in widths, 0 at the tail end of the segment
  vLen = len / w;
  gl_Position = projectionMatrix * vec4(p, 1.0);
  if (iCol.a < 0.0) { // the soft light: in its place, but nearer in depth
    vec4 near = projectionMatrix * vec4(p * max(0.1, 1.0 - ${HALO_FRONT} / max(length(p), 1e-3)), 1.0);
    gl_Position.z = near.z / near.w * gl_Position.w;
  }
}`;

const FRAG = /* glsl */ `
varying vec4 vCol;
varying vec2 vQ;
varying float vLen;
void main() {
  float dx = max(0.0, max(-vQ.x, vQ.x - vLen));
  float d = length(vec2(dx, vQ.y));
  if (d > 1.0) discard;
  if (vCol.a > 0.5) { // a chip: a soft-edged solid flake
    float a = smoothstep(1.0, 0.55, d);
    gl_FragColor = vec4(vCol.rgb * a, a);
    return;
  }
  if (vCol.a < 0.0) { // the light round the contact
    float soft = 1.0 - d * d;
    gl_FragColor = vec4(vCol.rgb * soft * soft * soft, 0.0);
    return;
  }
  float head = 0.35 + 0.65 * clamp(vQ.x / max(vLen, 1e-3), 0.0, 1.0); // brightest at the head
  float spread = 1.0 / (1.0 + vLen * 0.03); // a long streak spreads the same light thinner
  float glow = exp(-d * d * 4.0);
  float core = smoothstep(0.5, 0.0, d);
  float hot = clamp(max(vCol.r, max(vCol.g, vCol.b)) - 1.0, 0.0, 1.0); // white-hot core while it is hot
  vec3 c = vCol.rgb * glow * 0.8 + mix(vCol.rgb, vec3(1.0, 0.97, 0.9) * 2.2, hot) * core;
  // It covers what is behind it as well: orange light added to sunlit snow is only more white. At night that is lost in the dark.
  float cover = 0.8 * glow * clamp(max(vCol.r, vCol.g) * 0.8, 0.0, 1.0);
  gl_FragColor = vec4(c * head * spread, cover * head);
}`;

// Cooling: white-yellow (fresh) to orange to dull red to nothing (t = life left, 1..0).
function heat(t: number, out: Float32Array, k: number): void {
  let r, g, b;
  if (t > 0.65) { const u = (t - 0.65) / 0.35; r = 2.4 + 0.8 * u; g = 1.35 + 1.25 * u; b = 0.35 + 1.15 * u; }
  else if (t > 0.3) { const u = (t - 0.3) / 0.35; r = 1.2 + 1.2 * u; g = 0.32 + 1.03 * u; b = 0.04 + 0.31 * u; }
  else { const u = t / 0.3; r = 1.2 * u; g = 0.32 * u * u; b = 0.04 * u * u; }
  out[k] = r; out[k + 1] = g; out[k + 2] = b; out[k + 3] = 0;
}

const KIND_SPARK = 1, KIND_FAT = 2, KIND_SNOW = 3, KIND_BARK = 4, KIND_GLOW = 5, KIND_GRIT = 6, KIND_HALO = 7;
/** The first slots: the hot contact, and the light round it. */
const GLOW = 0, HALO = 1, FIRST = 2;

export class GrindFx {
  readonly points: THREE.Mesh;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly col: Float32Array;
  private readonly shape: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly baseW: Float32Array;
  private readonly kind: Uint8Array;
  private readonly attrs: THREE.InstancedBufferAttribute[];
  /** The picture is taken from the rider's own eyes. */
  ownEyes = false;
  private next = FIRST;
  private owed = 0;
  private seed = 1;
  private glowHeat = 0;
  /** Metres of stone still to go to the next hump, and how hard the last one struck, 0..1. */
  private hump = 0;
  private struck = 0;
  private readonly carry = new THREE.Vector3();
  private live = false;

  constructor(scene: THREE.Scene, private readonly count = 320) {
    const n = count;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.col = new Float32Array(n * 4);
    this.shape = new Float32Array(n * 2);
    this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n);
    this.baseW = new Float32Array(n);
    this.kind = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.pos[i * 3 + 1] = -1e5;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('corner', new THREE.BufferAttribute(new Float32Array([-1, 0, 1, 0, -1, 1, 1, 1]), 2));
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3)); // unused, keeps three happy
    g.setIndex([0, 1, 2, 2, 1, 3]);
    const mk = (a: Float32Array, s: number, name: string) => {
      const at = new THREE.InstancedBufferAttribute(a, s).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, at);
      return at;
    };
    this.attrs = [mk(this.pos, 3, 'iPos'), mk(this.vel, 3, 'iVel'), mk(this.col, 4, 'iCol'), mk(this.shape, 2, 'iShape')];
    g.instanceCount = n;
    const m = new THREE.ShaderMaterial({
      uniforms: { uCarry: { value: this.carry } }, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.points = new THREE.Mesh(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  private slot(): number {
    const i = this.next;
    this.next = this.next + 1 >= this.count ? FIRST : this.next + 1;
    return i;
  }

  private spawn(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, w: number): void {
    const i = this.slot(), k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.life[i] = this.maxLife[i] = life;
    this.baseW[i] = w;
    this.kind[i] = kind;
    const c = this.col, q = i * 4;
    if (kind === KIND_SNOW) { const v = 0.85 + this.rnd() * 0.15; c[q] = v; c[q + 1] = v; c[q + 2] = v * 1.03; c[q + 3] = 1; this.shape[i * 2 + 1] = CHIP_SHUTTER; }
    else if (kind === KIND_BARK) { const v = 0.6 + this.rnd() * 0.5; c[q] = 0.34 * v; c[q + 1] = 0.22 * v; c[q + 2] = 0.12 * v; c[q + 3] = 1; this.shape[i * 2 + 1] = CHIP_SHUTTER; }
    else if (kind === KIND_GRIT) { const v = 0.05 + this.rnd() * 0.12; c[q] = v; c[q + 1] = v; c[q + 2] = v * 1.08; c[q + 3] = 1; this.shape[i * 2 + 1] = CHIP_SHUTTER; }
    else { heat(1, c, q); this.shape[i * 2 + 1] = SHUTTER; }
    this.shape[i * 2] = w;
    this.live = true;
  }

  /**
   * The board slides at `at` (render space) along `dir` at `speed` m/s on `surface`. `load` 0..1:
   * a boardslide or a press grinds harder than a light 50-50. `half`: how far fore and aft of `at`
   * the board touches, m (a 50-50 lies on the rail with all its length, a boardslide only in the middle).
   */
  grind(at: THREE.Vector3, dir: THREE.Vector3, speed: number, surface: RailSurface, load: number, dt: number, half = 0.15): void {
    const metal = surface === 'metal';
    const v = Math.abs(speed), fwd = speed >= 0 ? 1 : -1, sp = Math.min(1, v / 14);
    const drive = sp * Math.sqrt(sp) * (0.5 + 0.5 * load); // faster and harder: far more
    this.owed += dt * drive * (metal ? this.count * 1.5 : 110);
    const sx = -dir.z, sz = dir.x; // across the rail, level
    if (metal) this.shine(at, 0.35 + 0.65 * drive);
    while (this.owed >= 1) {
      this.owed -= 1;
      // (anywhere the board has been since the last frame, or they leave in clumps)
      const ox = (this.rnd() * 2 - 1) * half - fwd * v * dt * this.rnd(), side = this.rnd() - 0.5;
      const x = at.x + dir.x * ox + sx * side * 0.12, y = at.y + dir.y * ox + 0.01, z = at.z + dir.z * ox + sz * side * 0.12;
      if (metal) this.spark(x, y, z, dir.x * fwd, dir.y * fwd, dir.z * fwd, v, 0, 1, 0, drive, load);
      else {
        const bark = this.rnd() < 0.3;
        const carry = v * (0.1 + this.rnd() * 0.2) * fwd;
        const out = (side < 0 ? -1 : 1) * (0.3 + this.rnd() * 1.2);
        this.spawn(bark ? KIND_BARK : KIND_SNOW, x, y, z,
          dir.x * carry + sx * out, 0.6 + this.rnd() * 1.1, dir.z * carry + sz * out,
          0.6 + this.rnd() * 0.6, bark ? 0.012 + this.rnd() * 0.012 : 0.016 + this.rnd() * 0.02);
      }
    }
  }

  /**
   * One spark off an edge that goes along (dx, dy, dz) at `v` m/s, off a surface facing (nx, ny, nz): some are thrown back
   * off the contact, some torn along with the edge for a way, all of them slower than the board. So they stream back
   * from it, most of them low and close to its line, a few out to the sides. One in five flies out beside the board at
   * about its speed. In the rider's own eyes the tail is behind their back: there more of them do, off the nose and a little ahead. `last`: how long they glow (struck off stone they are smaller, and out sooner).
   */
  private spark(x: number, y: number, z: number, dx: number, dy: number, dz: number, v: number, nx: number, ny: number, nz: number, drive: number, load: number, last = 1): void {
    const own = this.ownEyes, beside = this.rnd() < (own ? 0.4 : 0.2), u = this.rnd() * 2 - 1;
    const along = v * (beside ? (own ? 0.95 + this.rnd() * 0.4 : 0.75 + this.rnd() * 0.3) : this.rnd() * 0.95 - 0.25);
    const out = beside ? Math.sign(u) * (1.2 + Math.abs(u) * (1 + 2.4 * drive)) : u * Math.abs(u) * (1.6 + 2.6 * drive);
    const up = 0.3 + this.rnd() * this.rnd() * (1.8 + 2 * drive);
    if (beside) { const fore = own ? 0.3 + this.rnd() * 0.5 : this.rnd() * 0.5; x += dx * fore; y += dy * fore; z += dz * fore; }
    // (across: the way crossed with the surface)
    const cx = dy * nz - dz * ny, cy = dz * nx - dx * nz, cz = dx * ny - dy * nx;
    const fat = this.rnd() < 0.1;
    this.spawn(fat ? KIND_FAT : KIND_SPARK, x, y, z,
      dx * along + cx * out + nx * up, dy * along + cy * out + ny * up, dz * along + cz * out + nz * up,
      last * (fat ? 0.45 + this.rnd() * 0.35 : 0.16 + this.rnd() * 0.32 * (0.6 + drive)),
      (fat ? 0.026 : 0.014 + this.rnd() * 0.01) * (0.8 + 0.4 * load));
  }

  /** The contact is hot: 0..1. */
  private shine(at: THREE.Vector3, heat: number): void {
    this.glowHeat = Math.max(this.glowHeat, heat);
    const p = this.pos;
    for (let i = GLOW; i <= HALO; i++) { p[i * 3] = at.x; p[i * 3 + 1] = at.y + 0.015; p[i * 3 + 2] = at.z; this.life[i] = 0.06; }
    this.kind[GLOW] = KIND_GLOW; this.kind[HALO] = KIND_HALO;
    this.live = true;
  }

  /**
   * The edge drags over bare stone at `at` (render space), which faces `normal`: `way` is the board's velocity, `bare` 0..1
   * how much stone shows there, `load` 0..1 how hard it is pressed on. A strike at every hump, little in between.
   */
  stone(at: THREE.Vector3, way: THREE.Vector3, normal: THREE.Vector3, bare: number, load: number, dt: number): void {
    const v = way.length();
    if (v < 1.5 || bare <= 0) { this.struck = 0; return; }
    const sp = Math.min(1, v / 14), drive = sp * Math.sqrt(sp) * (0.5 + 0.5 * load);
    this.hump -= v * dt;
    if (this.hump <= 0) {
      this.hump = HUMP * (0.5 + 1.2 * this.rnd());
      this.struck = this.rnd() < bare ? 0.35 + 0.65 * this.rnd() : 0;
    }
    if (this.struck <= 0.02) return;
    this.owed += dt * drive * this.struck * this.count * 2.2;
    this.shine(at, (0.3 + 0.7 * drive) * this.struck);
    const dx = way.x / v, dy = way.y / v, dz = way.z / v;
    while (this.owed >= 1) {
      this.owed -= 1;
      const back = v * dt * this.rnd(), x = at.x - dx * back, y = at.y - dy * back + 0.01, z = at.z - dz * back;
      if (this.rnd() < 0.14) {
        const carry = v * (0.1 + this.rnd() * 0.4), a = this.rnd() * Math.PI * 2, out = 0.3 + this.rnd() * 1.6, up = 0.8 + this.rnd() * 2.2;
        this.spawn(KIND_GRIT, x, y, z, dx * carry + Math.cos(a) * out + normal.x * up, dy * carry + normal.y * up, dz * carry + Math.sin(a) * out + normal.z * up,
          0.4 + this.rnd() * 0.5, 0.008 + this.rnd() * 0.012);
      } else this.spark(x, y, z, dx, dy, dz, v, normal.x, normal.y, normal.z, drive, load, 0.7);
    }
    this.struck *= Math.exp(-13 * dt);
  }

  /** The board hammered onto something at `at`: a ring of `n` sparks off steel, bark and snow off wood, sparks and chips off stone. */
  burst(at: THREE.Vector3, dir: THREE.Vector3, speed: number, surface: GrindSurface, n = 70): void {
    const wood = surface === 'wood', stone = surface === 'stone';
    for (let i = 0; i < n; i++) {
      const a = this.rnd() * Math.PI * 2, out = (wood ? 1.5 : 3) + this.rnd() * (wood ? 2.5 : 4.5), up = (wood ? 1 : 1.2) + this.rnd() * 3.2;
      const kind = wood ? (this.rnd() < 0.4 ? KIND_BARK : KIND_SNOW) : stone && this.rnd() < 0.2 ? KIND_GRIT : this.rnd() < 0.3 ? KIND_FAT : KIND_SPARK;
      const carry = speed * 0.6;
      this.spawn(kind, at.x + Math.cos(a) * 0.15, at.y + 0.03, at.z + Math.sin(a) * 0.15,
        dir.x * carry + Math.cos(a) * out, dir.y * carry + up, dir.z * carry + Math.sin(a) * out,
        wood ? 0.6 + this.rnd() * 0.6 : 0.25 + this.rnd() * 0.45, wood ? 0.016 + this.rnd() * 0.022 : 0.014 + this.rnd() * 0.014);
    }
    if (!wood) this.shine(at, 1);
  }

  shift(dx: number, dy: number, dz: number): void {
    const p = this.pos;
    for (let k = 0; k < p.length; k += 3) { p[k] = p[k]! - dx; p[k + 1] = p[k + 1]! - dy; p[k + 2] = p[k + 2]! - dz; }
  }

  /** `way`: the rider's velocity, which the eye goes along with. */
  update(dt: number, way?: THREE.Vector3): void {
    if (!this.live) return;
    if (way) this.carry.copy(way).multiplyScalar(FOLLOW);
    let any = false;
    const p = this.pos, v = this.vel, c = this.col, s = this.shape;
    for (let i = 0; i < this.count; i++) {
      const k = i * 3, q = i * 4, h = i * 2;
      if (this.life[i]! <= 0) {
        if (p[k + 1]! > -1e4) { p[k + 1] = -1e5; s[h] = 0; c[q] = c[q + 1] = c[q + 2] = c[q + 3] = 0; }
        continue;
      }
      any = true;
      const kind = this.kind[i]!;
      if (kind === KIND_GLOW || kind === KIND_HALO) {
        // the contact itself glows: hot white-orange, a little flicker; round it a soft light
        this.life[i] = this.life[i]! - dt;
        const halo = kind === KIND_HALO, g = this.glowHeat * (0.8 + 0.4 * this.rnd()) * (halo ? 0.2 : 1);
        c[q] = 1.9 * g; c[q + 1] = (halo ? 0.8 : 0.95) * g; c[q + 2] = (halo ? 0.2 : 0.3) * g; c[q + 3] = halo ? -1 : 0;
        s[h] = halo ? 0.28 : 0.05 + 0.07 * g; s[h + 1] = 0;
        v[k] = v[k + 1] = v[k + 2] = 0;
        if (halo) this.glowHeat *= Math.exp(-12 * dt);
        continue;
      }
      const prev = this.life[i]!;
      this.life[i] = prev - dt;
      const t = Math.max(0, this.life[i]!) / this.maxLife[i]!;
      const chip = kind === KIND_SNOW || kind === KIND_BARK || kind === KIND_GRIT;
      const drag = Math.exp(-(chip ? 3.5 : 0.8) * dt);
      v[k] = v[k]! * drag; v[k + 1] = v[k + 1]! * (chip ? drag : 1) - (chip ? 3 : 9.8) * dt; v[k + 2] = v[k + 2]! * drag;
      p[k] = p[k]! + v[k]! * dt; p[k + 1] = p[k + 1]! + v[k + 1]! * dt; p[k + 2] = p[k + 2]! + v[k + 2]! * dt;
      if (chip) { s[h] = this.baseW[i]! * Math.min(1, t * 3); continue; }
      heat(t, c, q);
      s[h] = this.baseW[i]! * (0.55 + 0.45 * t); // shrinks as it cools
      // a fat spark bursts into a little fork halfway through its life
      if (kind === KIND_FAT && prev / this.maxLife[i]! > 0.5 && t <= 0.5) {
        const n = 2 + Math.floor(this.rnd() * 3);
        const bx = p[k]!, by = p[k + 1]!, bz = p[k + 2]!, bvx = v[k]!, bvy = v[k + 1]!, bvz = v[k + 2]!;
        this.life[i] = 0; // it is spent in the burst
        for (let j = 0; j < n; j++) {
          this.spawn(KIND_SPARK, bx, by, bz,
            bvx * 0.6 + (this.rnd() - 0.5) * 3, bvy * 0.6 + this.rnd() * 1.5, bvz * 0.6 + (this.rnd() - 0.5) * 3,
            0.1 + this.rnd() * 0.15, 0.011);
        }
      }
    }
    for (const a of this.attrs) a.needsUpdate = true;
    this.live = any;
  }

  clear(): void {
    this.life.fill(0);
    this.glowHeat = this.struck = 0;
    this.live = true; // one more update hides them all
  }
}
