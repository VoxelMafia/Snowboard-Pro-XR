import * as THREE from 'three';
import type { RailSurface } from '../physics/Rails';

/**
 * What a board throws off a rail while it slides.
 *
 * Off steel, real grinding sparks: tiny chips of metal heated white-hot by the friction, thrown
 * off the contact with part of the board's speed, arcing down under gravity and cooling as they
 * fly, white-yellow to orange to a dull red that dies. The eye sees each one as a streak (its path
 * over about 1/30 s), so every spark is drawn as a velocity-stretched capsule with a white core and
 * a warm glow. A few fat ones fly longer and burst into a fork of small ones, the way carbon in the
 * steel makes grinder sparks branch. A hot glow sits on the contact itself.
 *
 * Off wood or bark, no sparks: flakes of snow and brown bark chips that tumble and drift down.
 *
 * Speed and load (a boardslide or press grinds harder than a light 50-50) set how many, how big
 * and how far. One instanced mesh, one draw call, premultiplied blending so the same pass adds
 * light for sparks (with a faint dark rim for contrast on snow) and covers for chips (alpha 1); every array allocated up front,
 * nothing allocated while riding. The shader only uses the camera matrices, so each VR eye gets
 * its own correct streak.
 */

const SHUTTER = 0.035; // s of path a spark streak shows (eye persistence / motion blur)

const VERT = /* glsl */ `
attribute vec2 corner;
attribute vec3 iPos;
attribute vec3 iVel;
attribute vec4 iCol;
attribute vec2 iShape;
varying vec4 vCol;
varying vec2 vQ;
varying float vLen;
void main() {
  vec4 h = modelViewMatrix * vec4(iPos, 1.0);
  vec3 vv = (modelViewMatrix * vec4(iVel, 0.0)).xyz * iShape.y;
  float len = length(vv);
  vec3 dir = len > 1e-5 ? vv / len : vec3(0.0, 1.0, 0.0);
  vec3 sd = cross(dir, normalize(h.xyz));
  float sl = length(sd);
  sd = sl > 1e-4 ? sd / sl : vec3(1.0, 0.0, 0.0);
  float w = max(iShape.x, 1e-5);
  float along = mix(-len - w, w, corner.y); // from behind the tail to just past the head
  vec3 p = h.xyz + dir * along + sd * (iShape.x * corner.x);
  vCol = iCol;
  vQ = vec2(along + len, w * corner.x) / w; // in widths, 0 at the tail end of the segment
  vLen = len / w;
  gl_Position = projectionMatrix * vec4(p, 1.0);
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
  float head = 0.35 + 0.65 * clamp(vQ.x / max(vLen, 1e-3), 0.0, 1.0); // brightest at the head
  float spread = 1.0 / (1.0 + vLen * 0.12); // a long streak spreads the same light thinner
  float glow = exp(-d * d * 5.0);
  float core = smoothstep(0.42, 0.0, d);
  float hot = clamp(max(vCol.r, max(vCol.g, vCol.b)) - 1.0, 0.0, 1.0); // white-hot core while it is hot
  vec3 c = vCol.rgb * glow * 0.8 + mix(vCol.rgb, vec3(1.0, 0.97, 0.9) * 2.2, hot) * core;
  // a faint darker rim lets the streak read against bright snow in daylight; at night it is lost in the dark
  gl_FragColor = vec4(c * head * spread, 0.45 * glow * head * clamp(max(vCol.r, vCol.g) * 0.8, 0.0, 1.0));
}`;

// Cooling: white-yellow (fresh) to orange to dull red to nothing (t = life left, 1..0).
function heat(t: number, out: Float32Array, k: number): void {
  let r, g, b;
  if (t > 0.65) { const u = (t - 0.65) / 0.35; r = 2.4 + 0.8 * u; g = 1.35 + 1.25 * u; b = 0.35 + 1.15 * u; }
  else if (t > 0.3) { const u = (t - 0.3) / 0.35; r = 1.2 + 1.2 * u; g = 0.32 + 1.03 * u; b = 0.04 + 0.31 * u; }
  else { const u = t / 0.3; r = 1.2 * u; g = 0.32 * u * u; b = 0.04 * u * u; }
  out[k] = r; out[k + 1] = g; out[k + 2] = b; out[k + 3] = 0;
}

const KIND_SPARK = 1, KIND_FAT = 2, KIND_SNOW = 3, KIND_BARK = 4, KIND_GLOW = 5;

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
  private next = 1; // slot 0 is the contact glow
  private owed = 0;
  private seed = 1;
  private glowHeat = 0;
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
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide,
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
    this.next = this.next + 1 >= this.count ? 1 : this.next + 1;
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
    if (kind === KIND_SNOW) { const v = 0.85 + this.rnd() * 0.15; c[q] = v; c[q + 1] = v; c[q + 2] = v * 1.03; c[q + 3] = 1; this.shape[i * 2 + 1] = 0.01; }
    else if (kind === KIND_BARK) { const v = 0.6 + this.rnd() * 0.5; c[q] = 0.34 * v; c[q + 1] = 0.22 * v; c[q + 2] = 0.12 * v; c[q + 3] = 1; this.shape[i * 2 + 1] = 0.01; }
    else { heat(1, c, q); this.shape[i * 2 + 1] = SHUTTER; }
    this.shape[i * 2] = w;
    this.live = true;
  }

  /**
   * The board slides at `at` (render space) along `dir` at `speed` m/s on `surface`. `load` 0..1:
   * a boardslide or a press grinds harder than a light 50-50.
   */
  grind(at: THREE.Vector3, dir: THREE.Vector3, speed: number, surface: RailSurface, load: number, dt: number): void {
    const metal = surface === 'metal';
    const sp = Math.min(1, Math.abs(speed) / 14);
    const drive = sp * Math.sqrt(sp) * (0.5 + 0.5 * load); // faster and harder: far more
    this.owed += dt * drive * (metal ? 520 : 110);
    const fwd = speed >= 0 ? 1 : -1;
    const v = Math.abs(speed);
    const sx = -dir.z, sz = dir.x; // across the rail, level
    if (metal) this.glowHeat = Math.max(this.glowHeat, 0.35 + 0.65 * drive);
    while (this.owed >= 1) {
      this.owed -= 1;
      const ox = (this.rnd() - 0.5) * 0.3, side = this.rnd() - 0.5;
      const x = at.x + dir.x * ox + sx * side * 0.12, y = at.y + 0.01, z = at.z + dir.z * ox + sz * side * 0.12;
      if (metal) {
        // Sprayed backwards along the rail, against the direction of travel (along the rail's own
        // tangent, so a sloped or curved piece sprays down its own line), low and flat in a tight
        // fan from the contact; gravity bends them down. Switch and boardslides: the same, since
        // only the travel direction along the rail counts.
        const back = -fwd * (2.5 + this.rnd() * (2 + 3 * drive)) * (0.7 + 0.3 * load);
        const fan = (this.rnd() - 0.5) * 0.5 * Math.abs(back); // about ±14°
        const up = 0.1 + this.rnd() * 0.6;
        const fat = this.rnd() < 0.1;
        const life = fat ? 0.45 + this.rnd() * 0.35 : 0.14 + this.rnd() * 0.3 * (0.6 + drive);
        const w = (fat ? 0.026 : 0.013 + this.rnd() * 0.01) * (0.8 + 0.5 * load);
        this.spawn(fat ? KIND_FAT : KIND_SPARK, at.x + dir.x * ox * 0.2, y, at.z + dir.z * ox * 0.2,
          dir.x * back + sx * fan, dir.y * back + up, dir.z * back + sz * fan, life, w);
      } else {
        const bark = this.rnd() < 0.3;
        const carry = v * (0.1 + this.rnd() * 0.2) * fwd;
        const out = (side < 0 ? -1 : 1) * (0.3 + this.rnd() * 1.2);
        this.spawn(bark ? KIND_BARK : KIND_SNOW, x, y, z,
          dir.x * carry + sx * out, 0.6 + this.rnd() * 1.1, dir.z * carry + sz * out,
          0.6 + this.rnd() * 0.6, bark ? 0.012 + this.rnd() * 0.012 : 0.016 + this.rnd() * 0.02);
      }
    }
    if (metal) {
      this.pos[0] = at.x; this.pos[1] = at.y + 0.015; this.pos[2] = at.z;
      this.kind[0] = KIND_GLOW;
      this.life[0] = 0.06;
      this.live = true;
    }
  }

  /** The board hammered back onto the rail at `at`: a ring of sparks off steel, bark and snow off wood. */
  burst(at: THREE.Vector3, dir: THREE.Vector3, speed: number, surface: RailSurface): void {
    const metal = surface === 'metal';
    for (let i = 0; i < 70; i++) {
      const a = this.rnd() * Math.PI * 2, out = (metal ? 3 : 1.5) + this.rnd() * (metal ? 4.5 : 2.5), up = (metal ? 1.2 : 1) + this.rnd() * 3.2;
      const kind = metal ? (this.rnd() < 0.3 ? KIND_FAT : KIND_SPARK) : this.rnd() < 0.4 ? KIND_BARK : KIND_SNOW;
      const carry = speed * 0.6;
      this.spawn(kind, at.x + Math.cos(a) * 0.15, at.y + 0.03, at.z + Math.sin(a) * 0.15,
        dir.x * carry + Math.cos(a) * out, dir.y * carry + up, dir.z * carry + Math.sin(a) * out,
        metal ? 0.25 + this.rnd() * 0.45 : 0.6 + this.rnd() * 0.6, metal ? 0.014 + this.rnd() * 0.014 : 0.016 + this.rnd() * 0.022);
    }
  }

  shift(dx: number, dy: number, dz: number): void {
    const p = this.pos;
    for (let k = 0; k < p.length; k += 3) { p[k] = p[k]! - dx; p[k + 1] = p[k + 1]! - dy; p[k + 2] = p[k + 2]! - dz; }
  }

  update(dt: number): void {
    if (!this.live) return;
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
      if (kind === KIND_GLOW) {
        // the contact itself glows: hot white-orange, a little flicker
        this.life[i] = this.life[i]! - dt;
        const g = this.glowHeat * (0.85 + 0.3 * this.rnd());
        c[q] = 1.9 * g; c[q + 1] = 0.95 * g; c[q + 2] = 0.3 * g; c[q + 3] = 0;
        s[h] = 0.05 + 0.07 * g; s[h + 1] = 0;
        v[k] = v[k + 1] = v[k + 2] = 0;
        this.glowHeat *= Math.exp(-12 * dt);
        continue;
      }
      const prev = this.life[i]!;
      this.life[i] = prev - dt;
      const t = Math.max(0, this.life[i]!) / this.maxLife[i]!;
      const chip = kind === KIND_SNOW || kind === KIND_BARK;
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
    this.glowHeat = 0;
    this.live = true; // one more update hides them all
  }
}
