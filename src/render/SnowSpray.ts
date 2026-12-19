import * as THREE from 'three';
import { SUN_DIR } from './Environment';

/**
 * Snow thrown off the board: a fixed pool of soft sprites in one Points draw call. A sprite is sent
 * to the graphics card once, when it is thrown; where it has drifted to since is worked out there. Carves throw a sheet off the edge; landings puff a ring.
 *
 * The end of the pool is kept for clouds: a few large, thin puffs that hang for three seconds and
 * drift on the wind behind a powder turn or over a landing. They have a ring of their own, so the
 * fast spray never overwrites a cloud that is still in the air. (Size below zero marks a cloud.)
 */
export class SnowSpray {
  readonly points: THREE.Points;
  /** Per sprite: where it started (xyz) and when (s on `clock`). */
  private readonly start: Float32Array;
  /** Per sprite: how it was thrown (m/s) and its size. */
  private readonly thrown: Float32Array;
  private readonly startAttr: THREE.BufferAttribute;
  private readonly thrownAttr: THREE.BufferAttribute;
  private readonly clock = { value: 0 };
  /** Sprites thrown since the last update (they follow each other in the ring). */
  private fresh = 0;
  private readonly ranges = [0, 1, 2, 3, 4, 5, 6, 7].map(() => ({ start: 0, count: 0 }));
  /** Sprites of the fast spray (the first `ring` of the pool) and of the hanging clouds (the rest). */
  private readonly ring: number;
  private readonly clouds: number;
  private cloudNext = 0;
  private cloudFresh = 0;
  private cloudCarry = 0;
  private next = 0;
  private carry = 0;
  private plowCarry = 0;
  private bowCarry = 0;
  /** A small pool (Quest) throws fewer, larger puffs so the wall keeps its size without running out of sprites. */
  private readonly rate: number;
  private readonly grain: number;
  private readonly near = new THREE.Vector2(0.3, 1.0);
  private readonly subject = new THREE.Vector3();
  /** Pixels a puff one metre wide covers one metre away, for a square view (see onBeforeRender). */
  private readonly px = { value: 300 };
  private readonly viewport = new THREE.Vector4();

  constructor(scene: THREE.Scene, private readonly cap: number) {
    this.rate = cap < 1000 ? 0.4 : 1.5;
    this.clouds = cap < 1000 ? 64 : 360;
    this.ring = cap - this.clouds;
    this.grain = cap < 1000 ? 1.5 : 1;
    const light = cap < 1000;
    this.start = new Float32Array(cap * 4);
    for (let i = 0; i < cap; i++) this.start[i * 4 + 3] = -1e3; // melted long ago
    this.thrown = new Float32Array(cap * 4);
    const g = new THREE.BufferGeometry();
    this.startAttr = new THREE.BufferAttribute(this.start, 4).setUsage(THREE.DynamicDrawUsage);
    this.thrownAttr = new THREE.BufferAttribute(this.thrown, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aStart', this.startAttr);
    g.setAttribute('aThrown', this.thrownAttr);
    g.setDrawRange(0, cap);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      uniforms: { uClock: this.clock, uSunDir: { value: SUN_DIR }, uGold: { value: cap < 1000 ? new THREE.Vector3(1.0, 0.93, 0.74) : new THREE.Vector3(2.7, 1.95, 1.15) }, uMaxPx: { value: light ? 130 : 200 }, uPx: this.px, uNear: { value: this.near }, uRider: { value: this.subject }, uCover: { value: 0 },
        // Without bloom (headset, phone) white snow in front of white snow shows only by its shaded underside.
        uShade: { value: light ? new THREE.Vector3(0.75, 0.83, 0.97) : new THREE.Vector3(0.88, 0.92, 0.98) },
        // There each puff is lit from the sun's side, glows at its rim against the sun and adds a little light of
        // its own, so a cloud has a body in front of the slope and shines in front of sky and rock.
        uLit: { value: light ? 1 : 0 }, uGlow: { value: light ? new THREE.Vector3(0.95, 0.66, 0.32) : new THREE.Vector3(0, 0, 0) }, uDense: { value: light ? 0.8 : 0.6 } },
      vertexShader: /* glsl */ `
        attribute vec4 aStart, aThrown;
        uniform float uClock;
        uniform vec3 uSunDir, uGold;
        uniform float uMaxPx, uPx;
        uniform vec2 uNear;
        uniform vec3 uRider;
        uniform float uCover;
        varying float vA, vBack, vSeed;
        varying vec3 vTint;
        varying vec2 vSun;
        void main() {
          // Thrown, then slowed by the air (drag 2.8 /s) while it sinks (4 m/s2); clouds hang for about a second.
          // A cloud (size below zero) is so fine it hardly sinks: it hangs for three seconds and drifts on the wind.
          float age = max(uClock - aStart.w, 0.0), aSize = abs(aThrown.w), cloud = aThrown.w < 0.0 ? 1.0 : 0.0;
          float aLife = max(0.0, 1.0 - age * mix(0.95, 0.34, cloud));
          float glide = (1.0 - exp(-2.8 * age)) / 2.8;
          vec3 at = aStart.xyz + aThrown.xyz * glide;
          at.y -= mix(4.0, 0.6, cloud) / 2.8 * (age - glide);
          at += vec3(0.6, 0.3, 0.25) * (age * cloud);
          vec4 mv = modelViewMatrix * vec4(at, 1.0);
          gl_Position = projectionMatrix * mv;
          float grow = 1.0 + (1.0 - aLife) * mix(3.4, 6.0, cloud);
          gl_PointSize = aLife > 0.0 ? clamp(aSize * grow * projectionMatrix[1][1] * uPx / max(-mv.z, 0.1), 1.0, uMaxPx * (1.0 + 1.2 * cloud)) : 0.0;
          // Dense and bright when thrown, thinning out as the cloud hangs and drifts.
          // Snow hanging right in front of the lens thins to nothing, so the view never whites out.
          vA = mix(aLife * (0.35 + 0.65 * aLife), 0.6 * aLife * smoothstep(0.0, 0.07, 1.0 - aLife), cloud) * smoothstep(uNear.x, uNear.y, -mv.z);
          // Seen from behind, snow thrown up between the lens and the rider would veil them: it thins out
          // over the rider's silhouette and stays whole beside, under and beyond them.
          vec4 rv = viewMatrix * vec4(uRider, 1.0);
          vec2 off = (mv.xy * (rv.z / min(mv.z, -0.1)) - rv.xy);
          off.y *= off.y < 0.0 ? 1.1 : 0.7; // the sheet coming off the board keeps its root
          vA *= 1.0 - uCover * (1.0 - smoothstep(0.6, 1.6, length(off))) * smoothstep(-0.7, 0.0, mv.z - rv.z);
          float toSun = max(dot(normalize(at - cameraPosition), uSunDir), 0.0), s2 = toSun * toSun;
          // Sunlit powder is brilliant white; towards the low sun the whole cloud warms, and looking
          // into it the snow glows gold (and feeds the bloom where there is one).
          vTint = mix(vec3(1.0), uGold, min(1.0, 0.25 * s2 + 0.85 * s2 * s2 * s2));
          vBack = s2 * s2;
          vSeed = fract(aStart.w * 7.31 + aStart.x * 3.7) * 6.2832;
          vec2 sunS = (viewMatrix * vec4(uSunDir, 0.0)).xy;
          vSun = sunS / max(length(sunS), 1e-3);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA, vBack, vSeed;
        varying vec3 vTint;
        varying vec2 vSun;
        uniform vec3 uShade, uGlow;
        uniform float uLit, uDense;
        void main() {
          vec2 q = gl_PointCoord - 0.5;
          // (There the puffs are few and large: an uneven outline keeps them from reading as balls.)
          float r = length(q) * (1.0 + uLit * 0.24 * sin(q.x * 11.0 + vSeed) * sin(q.y * 9.0 + vSeed * 1.7));
          // A soft puff with no edge: fades out from the middle, gone well inside the sprite. A firm
          // disc with a dark underside reads as a ball (soap bubbles in the headset, where the
          // puffs are few and large), so the shade underneath is only a breath of blue.
          float a = exp(-r * r * 14.0) * smoothstep(0.5, 0.36, r) * vA * uDense;
          if (a < 0.01) discard;
          float lit = dot(vec2(q.x, -q.y), vSun) * 2.0;
          vec3 shade = mix(uShade, vec3(1.0), mix(smoothstep(0.3, -0.25, q.y), smoothstep(-0.45, 0.3, lit), uLit));
          vec3 glow = uGlow * vBack * (0.35 + 0.9 * smoothstep(0.1, 0.3, r));
          gl_FragColor = vec4((vTint * shade + glow) * a, a);
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    // Sizes were tuned on a screen some 600 pixels high. A headset eye is three times that, where
    // the same puffs were a third as large to look at: there they follow the height of the view.
    if (light) {
      this.points.onBeforeRender = (renderer) => {
        renderer.getCurrentViewport(this.viewport);
        this.px.value = Math.max(300, Math.min(660, this.viewport.w * 0.5));
        mat.uniformsNeedUpdate = true;
      };
    }
    scene.add(this.points);
  }

  /** A puff that hangs and drifts (see the class comment). */
  private spawnCloud(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void {
    const k = (this.ring + this.cloudNext) * 4;
    this.cloudNext = (this.cloudNext + 1) % this.clouds;
    this.cloudFresh++;
    this.start[k] = x; this.start[k + 1] = y; this.start[k + 2] = z; this.start[k + 3] = this.clock.value;
    this.thrown[k] = vx; this.thrown[k + 1] = vy; this.thrown[k + 2] = vz; this.thrown[k + 3] = -size * this.grain;
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.ring;
    this.fresh++;
    const k = i * 4;
    this.start[k] = x; this.start[k + 1] = y; this.start[k + 2] = z; this.start[k + 3] = this.clock.value;
    this.thrown[k] = vx; this.thrown[k + 1] = vy; this.thrown[k + 2] = vz; this.thrown[k + 3] = size;
  }

  /**
   * Carve & skid-check spray. `out` points away from the turn (the side the snow is thrown to), `fwd` along
   * board nose; strength 0..1 scales with edge load/skid and speed.
   * - Clean rail carves (`slip` near 0) jet a focused crystalline rooster-tail off the rear effective edge.
   * - Sideways speed checks (`slip` -> 1, as in 01_drop_in & 05_chopped_still_sending) throw a wide curtain across the downhill edge.
   */
  carve(at: THREE.Vector3, out: THREE.Vector3, fwd: THREE.Vector3, speed: number, strength: number, dt: number, powder = 0, slip = 0): void {
    const skid = Math.min(1, Math.max(0, slip));
    // Deep snow: the edge does not cut a thin sheet, it throws a wall. The whole buried edge lifts
    // a tall, wide curtain of powder that hangs in the air behind the turn.
    const wall = Math.max(0, (powder - 0.3) / 0.7) * strength;
    this.carry += strength * (340 + powder * 620 + skid * 280 + wall * 900) * this.rate * dt;
    while (this.carry >= 1) {
      this.carry -= 1;
      // Rail carve concentrates behind center (-0.75..-0.15); a brake skid or a powder wall spans the full effective edge.
      const along = skid > 0.35 || Math.random() < wall ? (Math.random() - 0.5) * 1.4 : -0.76 + Math.random() * 0.65;
      const big = Math.random() < wall * 0.75;
      const s = 1.6 + Math.random() * (2.6 + powder * 2.1 + skid * 1.8) + speed * (0.13 + skid * 0.08) + (big ? 1.5 + Math.random() * 3.5 : 0);
      const vy = (1.1 + skid * 0.9) + Math.random() * (2.2 + skid * 1.4) * strength + (big ? 3.5 + Math.random() * 8.5 + speed * 0.1 : 0);
      // Part of a powder wall curls forward and runs along with the rider, who sees it beside and ahead.
      const carryFwd = speed * (big && Math.random() < 0.4 ? 0.85 + Math.random() * 0.2 : 0.35 - skid * 0.15);
      this.spawn(
        at.x + fwd.x * along, at.y + 0.05, at.z + fwd.z * along,
        out.x * s + fwd.x * carryFwd, vy, out.z * s + fwd.z * carryFwd,
        (0.055 + Math.random() * (0.085 + powder * 0.2 + skid * 0.06) + (big ? 0.16 + Math.random() * 0.4 : 0)) * this.grain,
      );
    }
    // The finest snow of the wall stays in the air: a cloud left hanging over the turn.
    this.cloudCarry += wall * Math.min(1, speed / 9) * this.clouds * 0.2 * dt;
    while (this.cloudCarry >= 1) {
      this.cloudCarry -= 1;
      const along = (Math.random() - 0.6) * 1.6, s = 1.5 + Math.random() * 3.5;
      this.spawnCloud(
        at.x + fwd.x * along + out.x * 0.3, at.y + 0.3 + Math.random() * 0.5, at.z + fwd.z * along + out.z * 0.3,
        out.x * s + fwd.x * speed * 0.3, 2.5 + Math.random() * 4.5, out.z * s + fwd.z * speed * 0.3,
        0.45 + Math.random() * 0.5,
      );
    }
  }

  /**
   * Deep-powder wake: snow the board ploughs up and throws behind it even when riding flat. A
   * low, billowing cloud beside the nose and tail plus a rooster tail lifted off the tail, scaled
   * by speed and how deep the snow is (powder 0..1).
   */
  plow(at: THREE.Vector3, fwd: THREE.Vector3, side: THREE.Vector3, speed: number, powder: number, dt: number): void {
    this.plowCarry += powder * Math.min(1, speed / 10) * (this.cap < 1000 ? 520 : 700) * dt;
    while (this.plowCarry >= 1) {
      this.plowCarry -= 1;
      const rooster = Math.random() < 0.45;
      const along = rooster ? -0.7 - Math.random() * 0.3 : (Math.random() - 0.3) * 1.4;
      const sd = (Math.random() - 0.5) * 0.7;
      // Beside the board the wake opens into a V, clear of the rider seen from behind.
      const out = rooster ? (Math.random() - 0.5) * 2.2 : (Math.random() < 0.5 ? -1 : 1) * (1 + Math.random() * 3.4);
      const vy = rooster ? 2.2 + Math.random() * 3.8 * powder + speed * 0.14 : 0.6 + Math.random() * 2.4;
      const back = rooster ? speed * (0.5 + Math.random() * 0.25) : speed * (0.75 + Math.random() * 0.2);
      this.spawn(
        at.x + fwd.x * along + side.x * sd, at.y + 0.1, at.z + fwd.z * along + side.z * sd,
        fwd.x * back + side.x * out, vy, fwd.z * back + side.z * out,
        (0.16 + Math.random() * 0.3) * (this.cap < 1000 ? 1.4 : 1),
      );
    }
    // The wake's dust hangs over the track.
    this.cloudCarry += powder * Math.min(1, speed / 10) * this.clouds * 0.09 * dt;
    while (this.cloudCarry >= 1) {
      this.cloudCarry -= 1;
      const out = (Math.random() - 0.5) * 2.4;
      this.spawnCloud(
        at.x - fwd.x * 0.8, at.y + 0.3, at.z - fwd.z * 0.8,
        fwd.x * speed * 0.35 + side.x * out, 1.8 + Math.random() * 2.5, fwd.z * speed * 0.35 + side.z * out,
        0.4 + Math.random() * 0.4,
      );
    }
  }

  /**
   * Bow wave off a nose planing over powder: two curling sheets peeled out to the sides and a
   * light plume over the tip, carried along with the board. `at` is the nose at the snow surface.
   */
  bow(at: THREE.Vector3, fwd: THREE.Vector3, side: THREE.Vector3, speed: number, powder: number, dt: number): void {
    if (powder <= 0.01) return;
    // A small pool (Quest) keeps most of its sprites for the wake and the carve sheets.
    this.bowCarry += powder * Math.min(1, speed / 9) * (this.cap < 1000 ? 150 : 400) * dt;
    while (this.bowCarry >= 1) {
      this.bowCarry -= 1;
      const sgn = Math.random() < 0.5 ? -1 : 1;
      const out = sgn * (0.9 + Math.random() * 1.6 + speed * 0.06);
      const along = Math.random() * 0.25;
      // One in three is thrown up over the tip and flies along ahead of the rider: snow in the face.
      const plume = Math.random() < 0.33;
      const carry = speed * (plume ? 0.95 + Math.random() * 0.12 : 0.72 + Math.random() * 0.2);
      this.spawn(
        at.x + fwd.x * along + side.x * sgn * 0.12, at.y + Math.random() * 0.06, at.z + fwd.z * along + side.z * sgn * 0.12,
        fwd.x * carry + side.x * out * (plume ? 0.4 : 1), (plume ? 2.6 + Math.random() * 3.2 : 1.0 + Math.random() * 2.1) + speed * 0.05, fwd.z * carry + side.z * out * (plume ? 0.4 : 1),
        (0.08 + Math.random() * 0.16 + (plume ? 0.08 : 0)) * this.grain,
      );
    }
  }

  /**
   * Face shot: a slash in deep snow throws a burst forward and up, faster than the rider. It stands
   * a metre or two ahead at head height for half a second, until the air has slowed it and the rider
   * goes through it. `vel` is the rider's velocity, `out` the side the snow is thrown to, `amount`
   * 0..1. Right at the lens it thins to nothing (uNear), so the view is never blind.
   */
  faceShot(at: THREE.Vector3, vel: THREE.Vector3, out: THREE.Vector3, amount: number): void {
    const speed = Math.hypot(vel.x, vel.z), fx = speed > 0.1 ? vel.x / speed : 0, fz = speed > 0.1 ? vel.z / speed : 0;
    const n = (this.cap < 1000 ? 60 : 140) * amount;
    for (let k = 0; k < n; k++) {
      const ahead = 0.3 + Math.random() * 0.7, wide = (Math.random() - 0.35) * 1.1, carry = 1.6 + Math.random() * 0.8;
      this.spawn(
        at.x + fx * ahead + out.x * wide, at.y + 0.1 + Math.random() * 0.3, at.z + fz * ahead + out.z * wide,
        vel.x * carry - out.x * wide * 1.2, vel.y * carry + 3 + Math.random() * 3.5, vel.z * carry - out.z * wide * 1.2, // (down the slope with the rider, and up from it)
        (0.18 + Math.random() * 0.28) * this.grain,
      );
    }
    // What stays hanging where it happened: seen from behind, and by whoever rides after.
    const puffs = (this.cap < 1000 ? 3 : 10) * amount;
    for (let k = 0; k < puffs; k++) {
      this.spawnCloud(at.x + fx * 0.8, at.y + 0.5, at.z + fz * 0.8, vel.x * 0.4 + out.x * (Math.random() * 3 - 1), vel.y * 0.4 + 3 + Math.random() * 3, vel.z * 0.4 + out.z * (Math.random() * 3 - 1), 0.5 + Math.random() * 0.5);
    }
  }

  /**
   * Landing puff: a ring of snow kicked out from under the board, bigger on harder impacts. In loose
   * snow (`powder` 0..1) the landing explodes: a crown thrown high and wide, and a cloud left standing over the hole.
   */
  land(at: THREE.Vector3, impact: number, powder = 0): void {
    const hit = Math.min(1, impact / 8);
    const n = Math.min(80 + powder * (this.cap < 1000 ? 140 : 260), (20 + impact * 8) * (1 + 2 * powder));
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const s = (1 + Math.random() * (1.5 + impact * 0.4)) * (1 + powder);
      const up = 0.8 + Math.random() * 1.5 + powder * Math.random() * (3 + 7 * hit);
      this.spawn(at.x, at.y + 0.05, at.z, Math.cos(a) * s, up, Math.sin(a) * s, (0.08 + Math.random() * 0.1) * (1 + powder * (0.6 + Math.random())) * (powder > 0 ? this.grain : 1));
    }
    const puffs = Math.min(this.clouds * 0.35, (6 + impact * 3) * powder);
    for (let k = 0; k < puffs; k++) {
      const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * (2 + 3 * hit);
      this.spawnCloud(at.x, at.y + 0.3, at.z, Math.cos(a) * s, 1.5 + Math.random() * (2.5 + 4 * hit), Math.sin(a) * s, 0.5 + Math.random() * 0.6);
    }
  }

  /**
   * Following view: pass the rider's board position (render space) each frame, or null for the
   * rider's own eyes. A camera that follows the rider flies through the cloud the board has just
   * thrown and looks at the rider through it, so the spray fades in further from the lens and
   * thins out over the rider.
   */
  setChaseView(rider: THREE.Vector3 | null): void {
    const u = (this.points.material as THREE.ShaderMaterial).uniforms;
    if (rider) {
      this.near.set(1.6, 4.6);
      this.subject.set(rider.x, rider.y + 0.9, rider.z);
      u.uCover!.value = 0.92;
    } else {
      this.near.set(0.3, 1.0);
      u.uCover!.value = 0;
    }
  }

  /** Floating-origin re-centre. */
  shift(dx: number, dy: number, dz: number): void {
    const p = this.start;
    for (let k = 0; k < p.length; k += 4) { p[k] = p[k]! - dx; p[k + 1] = p[k + 1]! - dy; p[k + 2] = p[k + 2]! - dz; }
    this.fresh = this.ring; this.cloudFresh = this.clouds; // all of them moved
  }

  update(dt: number): void {
    this.clock.value += dt;
    const n = Math.min(this.fresh, this.ring), m = Math.min(this.cloudFresh, this.clouds);
    this.fresh = 0;
    this.cloudFresh = 0;
    if (n === 0 && m === 0) return;
    this.send(this.startAttr, 0, n, m);
    this.send(this.thrownAttr, 4, n, m);
  }

  /** Send the `n` newest sprites of the spray and the `m` newest clouds. */
  private send(a: THREE.BufferAttribute, r: number, n: number, m: number): void {
    a.clearUpdateRanges();
    if (n > 0) this.mark(a, r, 0, this.ring, this.next, n);
    if (m > 0) this.mark(a, r + 2, this.ring, this.clouds, this.cloudNext, m);
    a.needsUpdate = true;
  }

  /** The new ones of a ring end just before its `next`; when they run over its end they are two pieces. */
  private mark(a: THREE.BufferAttribute, r: number, base: number, size: number, next: number, n: number): void {
    const from = (next - n + size) % size, head = Math.min(n, size - from);
    const one = this.ranges[r]!, two = this.ranges[r + 1]!;
    one.start = (base + from) * 4; one.count = head * 4;
    a.updateRanges.push(one);
    if (n > head) { two.start = base * 4; two.count = (n - head) * 4; a.updateRanges.push(two); }
  }
}
