import * as THREE from 'three';
import { SUN_DIR } from './Environment';

/**
 * Snow thrown off the board: a fixed pool of soft sprites in one Points draw call. A sprite is sent
 * to the graphics card once, when it is thrown; where it has drifted to since is worked out there. Carves throw a sheet off the edge; landings puff a ring.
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
  private readonly ranges = [{ start: 0, count: 0 }, { start: 0, count: 0 }, { start: 0, count: 0 }, { start: 0, count: 0 }];
  private next = 0;
  private carry = 0;
  private plowCarry = 0;
  private bowCarry = 0;
  /** A small pool (Quest) throws fewer, larger puffs so the wall keeps its size without running out of sprites. */
  private readonly rate: number;
  private readonly grain: number;
  private readonly near = new THREE.Vector2(0.3, 1.0);
  private readonly subject = new THREE.Vector3();

  constructor(scene: THREE.Scene, private readonly cap: number) {
    this.rate = cap < 1000 ? 0.4 : 1;
    this.grain = cap < 1000 ? 1.5 : 1;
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
      depthWrite: false,
      uniforms: { uClock: this.clock, uSunDir: { value: SUN_DIR }, uMaxPx: { value: cap < 1000 ? 84 : 200 }, uNear: { value: this.near }, uRider: { value: this.subject }, uCover: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute vec4 aStart, aThrown;
        uniform float uClock;
        uniform vec3 uSunDir;
        uniform float uMaxPx;
        uniform vec2 uNear;
        uniform vec3 uRider;
        uniform float uCover;
        varying float vA;
        varying vec3 vTint;
        void main() {
          // Thrown, then slowed by the air (drag 2.8 /s) while it sinks (4 m/s2); clouds hang for about a second.
          float age = max(uClock - aStart.w, 0.0), aSize = aThrown.w;
          float aLife = max(0.0, 1.0 - age * 0.95);
          float glide = (1.0 - exp(-2.8 * age)) / 2.8;
          vec3 at = aStart.xyz + aThrown.xyz * glide;
          at.y -= 4.0 / 2.8 * (age - glide);
          vec4 mv = modelViewMatrix * vec4(at, 1.0);
          gl_Position = projectionMatrix * mv;
          float grow = 1.0 + (1.0 - aLife) * 3.4;
          gl_PointSize = aLife > 0.0 ? clamp(aSize * grow * projectionMatrix[1][1] * 300.0 / max(-mv.z, 0.1), 1.0, uMaxPx) : 0.0;
          // Dense and bright when thrown, thinning out as the cloud hangs and drifts.
          // Snow hanging right in front of the lens thins to nothing, so the view never whites out.
          vA = aLife * (0.35 + 0.65 * aLife) * smoothstep(uNear.x, uNear.y, -mv.z);
          // Seen from behind, snow thrown up between the lens and the rider would veil them: it thins out
          // over the rider's silhouette and stays whole beside, under and beyond them.
          vec4 rv = viewMatrix * vec4(uRider, 1.0);
          vec2 off = (mv.xy * (rv.z / min(mv.z, -0.1)) - rv.xy);
          off.y *= off.y < 0.0 ? 1.1 : 0.7; // the sheet coming off the board keeps its root
          vA *= 1.0 - uCover * (1.0 - smoothstep(0.6, 1.6, length(off))) * smoothstep(-0.7, 0.0, mv.z - rv.z);
          float back = pow(max(dot(normalize(at - cameraPosition), uSunDir), 0.0), 4.0);
          // Sunlit powder is brilliant white; looking into the sun the cloud glows gold (and feeds the bloom).
          vTint = mix(vec3(1.0), vec3(2.3, 1.75, 1.15), back);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        varying vec3 vTint;
        void main() {
          vec2 q = gl_PointCoord - 0.5;
          float r = length(q);
          // A soft puff with no edge: fades out from the middle, gone well inside the sprite. A firm
          // disc with a dark underside reads as a ball (soap bubbles in the headset, where the
          // puffs are few and large), so the shade underneath is only a breath of blue.
          float a = exp(-r * r * 14.0) * smoothstep(0.5, 0.36, r) * vA * 0.6;
          if (a < 0.01) discard;
          vec3 shade = mix(vec3(0.88, 0.92, 0.98), vec3(1.0), smoothstep(0.3, -0.25, q.y));
          gl_FragColor = vec4(vTint * shade, a);
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    scene.add(this.points);
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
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
      const vy = (1.1 + skid * 0.9) + Math.random() * (2.2 + skid * 1.4) * strength + (big ? 2.5 + Math.random() * 6.5 + speed * 0.1 : 0);
      const carryFwd = speed * (0.35 - skid * 0.15);
      this.spawn(
        at.x + fwd.x * along, at.y + 0.05, at.z + fwd.z * along,
        out.x * s + fwd.x * carryFwd, vy, out.z * s + fwd.z * carryFwd,
        (0.055 + Math.random() * (0.085 + powder * 0.2 + skid * 0.06) + (big ? 0.12 + Math.random() * 0.3 : 0)) * this.grain,
      );
    }
  }

  /**
   * Deep-powder wake: snow the board ploughs up and throws behind it even when riding flat. A
   * low, billowing cloud beside the nose and tail plus a rooster tail lifted off the tail, scaled
   * by speed and how deep the snow is (powder 0..1).
   */
  plow(at: THREE.Vector3, fwd: THREE.Vector3, side: THREE.Vector3, speed: number, powder: number, dt: number): void {
    this.plowCarry += powder * Math.min(1, speed / 10) * 520 * dt;
    while (this.plowCarry >= 1) {
      this.plowCarry -= 1;
      const rooster = Math.random() < 0.45;
      const along = rooster ? -0.7 - Math.random() * 0.3 : (Math.random() - 0.3) * 1.4;
      const sd = (Math.random() - 0.5) * 0.7;
      const out = (Math.random() - 0.5) * 2.2;
      const vy = rooster ? 1.5 + Math.random() * 2.5 * powder + speed * 0.12 : 0.4 + Math.random() * 1.2;
      const back = rooster ? speed * (0.5 + Math.random() * 0.25) : speed * (0.75 + Math.random() * 0.2);
      this.spawn(
        at.x + fwd.x * along + side.x * sd, at.y + 0.1, at.z + fwd.z * along + side.z * sd,
        fwd.x * back + side.x * out, vy, fwd.z * back + side.z * out,
        0.12 + Math.random() * 0.22,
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
    this.bowCarry += powder * Math.min(1, speed / 9) * (this.cap < 1000 ? 70 : 260) * dt;
    while (this.bowCarry >= 1) {
      this.bowCarry -= 1;
      const sgn = Math.random() < 0.5 ? -1 : 1;
      const out = sgn * (0.9 + Math.random() * 1.6 + speed * 0.06);
      const along = Math.random() * 0.25;
      const carry = speed * (0.72 + Math.random() * 0.2);
      this.spawn(
        at.x + fwd.x * along + side.x * sgn * 0.12, at.y + Math.random() * 0.06, at.z + fwd.z * along + side.z * sgn * 0.12,
        fwd.x * carry + side.x * out, 0.7 + Math.random() * 1.5 + speed * 0.04, fwd.z * carry + side.z * out,
        0.06 + Math.random() * 0.12,
      );
    }
  }

  /** Landing puff: a ring of snow kicked out from under the board, bigger on harder impacts. */
  land(at: THREE.Vector3, impact: number): void {
    const n = Math.min(80, 20 + impact * 8);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const s = 1 + Math.random() * (1.5 + impact * 0.4);
      this.spawn(at.x, at.y + 0.05, at.z, Math.cos(a) * s, 0.8 + Math.random() * 1.5, Math.sin(a) * s, 0.08 + Math.random() * 0.1);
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
    this.fresh = this.cap; // all of them moved
  }

  update(dt: number): void {
    this.clock.value += dt;
    const n = Math.min(this.fresh, this.cap);
    this.fresh = 0;
    if (n === 0) return;
    // The new ones end just before `next`; when they run over the end of the ring they are two pieces.
    const from = (this.next - n + this.cap) % this.cap, head = Math.min(n, this.cap - from);
    this.send(this.startAttr, 0, from, head, n - head);
    this.send(this.thrownAttr, 2, from, head, n - head);
  }

  private send(a: THREE.BufferAttribute, r: number, from: number, head: number, wrapped: number): void {
    const one = this.ranges[r]!, two = this.ranges[r + 1]!;
    a.clearUpdateRanges();
    one.start = from * 4; one.count = head * 4;
    a.updateRanges.push(one);
    if (wrapped > 0) { two.start = 0; two.count = wrapped * 4; a.updateRanges.push(two); }
    a.needsUpdate = true;
  }
}
