import * as THREE from 'three';
import { SUN_DIR } from './Environment';
import { PUFFS, puffAtlas } from './PuffAtlas';
import { AIR_GLSL, airUniforms } from './SnowAir';
import { SnowSheet } from './SnowSheet';

/**
 * Snow thrown off the board: a fixed pool of soft sprites in one Points draw call. A sprite is sent
 * to the graphics card once, when it is thrown; where it has drifted to since is worked out there. Carves throw a sheet off the edge; landings puff a ring.
 *
 * The end of the pool is kept for clouds: a few large, thin puffs that hang for three seconds and
 * drift on the wind behind a powder turn or over a landing. They have a ring of their own, so the
 * fast spray never overwrites a cloud that is still in the air. (Size below zero marks a cloud.)
 *
 * The body of a turn's spray is one connected wall of its own (SnowSheet); this is what flies round it.
 * Three layers, as on film: heavy chunks that fly out fast in an arc and drop back into the snow
 * (size of 10 and more marks one: small, crisp, drawn out along its flight as film does, glittering against the sun), the bright fan thrown
 * off the edge (short-lived, so it stays a sheet and not a haze), and the fine dust of the clouds,
 * which nearly stands still. Fast chunks in front of standing dust give the speed and the depth.
 *
 * All of it is lit by the scene's own lights (sun or moon, sky, headlamp) and stands in the
 * mountain's shadow like everything else, so thrown snow always has the colour of the snow it came from.
 */
export class SnowSpray {
  readonly points: THREE.Points;
  private readonly sheet: SnowSheet;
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
  private readonly chunkGrain: number;
  private readonly near = new THREE.Vector2(0.3, 1.0);
  private readonly subject = new THREE.Vector3();
  private readonly ride = new THREE.Vector3();
  /** Pixels a puff one metre wide covers one metre away, for a square view (see onBeforeRender). */
  private readonly px = { value: 300 };
  private readonly viewport = new THREE.Vector4();
  /**
   * How much of the sun the slope under the rider gets, 0 (turned away from it) .. 8, times 100: the snow
   * thrown now carries it along in its size, as the rider is soon on another slope.
   */
  private sunny = 800;
  /** The colours the snow is seen in, and how much of them (0: it is snow). */
  private readonly hue = { uHueA: { value: new THREE.Color(1, 1, 1) }, uHueB: { value: new THREE.Color(1, 1, 1) }, uHue: { value: 0 } };

  constructor(scene: THREE.Scene, private readonly cap: number) {
    this.rate = cap < 1000 ? 0.4 : 4.5;
    this.clouds = cap < 1000 ? 64 : 360;
    this.ring = cap - this.clouds;
    this.grain = cap < 1000 ? 1.5 : 1;
    this.chunkGrain = cap < 1000 ? 1.4 : 1;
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
      lights: true,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights) as typeof THREE.UniformsLib.lights,
        ...airUniforms(), uClock: this.clock, uSunDir: { value: SUN_DIR }, uPuffs: { value: puffAtlas() }, uMaxPx: { value: 0.33 }, uPx: this.px,
        uNear: { value: this.near }, uRider: { value: this.subject }, uCover: { value: 0 },
        /** How thick a puff looks (few and large on the light profile) and how bright a crystal flashes (over 1 it blooms, where there is bloom). */
        ...this.hue, uRide: { value: this.ride }, uDense: { value: 0.6 }, uFlash: { value: light ? 1.5 : 7 },
      },
      vertexShader: /* glsl */ `
        #include <common>
        #include <lights_pars_begin>
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
          uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
          #ifdef SHADOWMAP_TYPE_PCF
            uniform highp sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
          #endif
        #endif
        attribute vec4 aStart, aThrown;
        uniform float uClock;
        uniform vec3 uSunDir;
        uniform float uMaxPx, uPx, uFlash;
        uniform vec2 uNear;
        uniform vec3 uRider;
        uniform float uCover;
        uniform vec3 uRide, uHueA, uHueB;
        uniform float uHue;
        varying vec3 vStreak;
        varying float vA, vChunk, vWear;
        varying vec3 vSunLight, vSkyLight, vSunSide;
        varying vec4 vTurn, vAt;
        void main() {
          // Thrown, then slowed by the air (drag 2.8 /s) while it sinks (4 m/s2); clouds hang for about a second.
          // A cloud (size below zero) is so fine it hardly sinks: it hangs for three seconds and drifts on the wind.
          // A chunk (size from 10) is heavy: the air hardly slows it, it flies its arc and is gone where it lands.
          float age = max(uClock - aStart.w, 0.0), cloud = aThrown.w < 0.0 ? 1.0 : 0.0, sunny = floor(abs(aThrown.w) / 100.0), aSize = abs(aThrown.w) - 100.0 * sunny, chunk = aSize >= 10.0 ? 1.0 : 0.0;
          aSize -= 10.0 * chunk;
          float aLife = max(0.0, 1.0 - age * mix(mix(1.1, 0.34, cloud), 0.6, chunk));
          float drag = mix(2.8, 0.5, chunk);
          float glide = (1.0 - exp(-drag * age)) / drag;
          vec3 at = aStart.xyz + aThrown.xyz * glide;
          at.y -= mix(mix(4.0, 0.6, cloud), 9.8, chunk) / drag * (age - glide);
          if (chunk > 0.5 && at.y < aStart.y - 0.5 - 0.35 * age * length(aThrown.xz)) aLife = 0.0; // (the slope falls away under it)
          at += vec3(0.6, 0.3, 0.25) * (age * cloud);
          vec4 mv = modelViewMatrix * vec4(at, 1.0);
          gl_Position = projectionMatrix * mv;
          float grow = mix(1.0 + (1.0 - aLife) * mix(3.0, 4.5, cloud), 1.0, chunk);
          float rawPx = aSize * grow * projectionMatrix[1][1] * uPx / max(-mv.z, 0.1), capPx = uMaxPx * uPx * (1.0 + 0.6 * cloud);
          vAt = vec4(at, min(rawPx, capPx) / (projectionMatrix[1][1] * uPx) * max(-mv.z, 0.1)); // (centre and width as drawn, m)
          // (its depth is that of its near side: a flat sprite standing in the slope was cut off along a straight line)
          vec4 front = projectionMatrix * vec4(mv.xy, min(mv.z + 0.5 * vAt.w * (1.0 - chunk), -0.1), 1.0);
          gl_Position.z = front.z / front.w * gl_Position.w;
          // A crumb is seen for as long as a film camera's shutter stands open, and the camera rides along:
          // so it is a short streak along the way it flies past the rider. (vStreak: its direction, and how wide it is for its length.)
          float slow = exp(-drag * age);
          vec3 fly = (viewMatrix * vec4(aThrown.xyz * slow - vec3(0.0, 9.8 / drag * (1.0 - slow), 0.0) - uRide, 0.0)).xyz * 0.006;
          vec2 smear = (fly.xy - mv.xy * (fly.z / min(mv.z, -0.1))) * (projectionMatrix[1][1] * uPx / max(-mv.z, 0.1)) * chunk;
          float wide = clamp(rawPx, 1.4, capPx), far = min(length(smear), 0.045 * uPx);
          vStreak = vec3(smear / max(length(smear), 1e-4), wide / (wide + far));
          gl_PointSize = aLife > 0.0 ? wide + far : 0.0;
          // Never a white-out: a puff that would be drawn bigger than the cap is close to the lens.
          // It is drawn at the cap but its snow is spread thin (no more white than a capped puff has),
          // so a cloud ridden through, or blown back over the camera, veils the view and never hides it.
          float thin = min(1.0, capPx / max(rawPx, 1.0)) * min(1.0, 0.35 + 0.65 * rawPx / 1.4); // (a grain finer than a pixel is a faint pixel)
          // Dense and bright when thrown, thinning out as the cloud hangs and drifts.
          // Snow hanging right in front of the lens thins to nothing, so the view never whites out.
          // (A puff on its own is a breath of dust. Any thicker, and a few of them hang behind the rider like cotton wool.)
          vA = mix(mix(0.45 * aLife * (0.35 + 0.65 * aLife), 0.18 * aLife * smoothstep(0.0, 0.16, 1.0 - aLife), cloud), 1.3 * smoothstep(0.0, 0.15, aLife), chunk) * smoothstep(uNear.x, uNear.y, -mv.z) * thin * thin;
          // From the rider's own eyes a puff an arm's length ahead is a thin veil, not a ball of wool.
          vA *= mix(mix(0.3, 1.0, smoothstep(1.6, 6.0, -mv.z)), 1.0, max(uCover * 0.4, chunk));
          // Seen from behind, snow thrown up between the lens and the rider would veil them: it thins out
          // over the rider's silhouette and stays whole beside, under and beyond them.
          vec4 rv = viewMatrix * vec4(uRider, 1.0);
          vec2 off = (mv.xy * (rv.z / min(mv.z, -0.1)) - rv.xy);
          off.y *= off.y < 0.0 ? 1.1 : 0.7; // the sheet coming off the board keeps its root
          // (Measured from the puff's edge, not its centre: a big puff beside the rider still reaches over them.)
          float reach = aSize * grow * (rv.z / min(mv.z, -0.1));
          // (What stays down at the boots hides nobody: it is the snow the board crushes, straight on all there is to see.)
          float tall = smoothstep(0.1, 0.4, at.y - uRider.y + 0.9 + 0.5 * aSize * grow);
          vA *= 1.0 - uCover * tall * (1.0 - smoothstep(0.9, 2.2, length(off) - reach)) * smoothstep(-1.5, -0.3, mv.z - rv.z);
          // The puff wears thin from its edges as it ages; each one is another puff, turned another way.
          vWear = mix(1.0 - aLife, 0.75 * (1.0 - aLife), cloud);
          float seed = fract(aStart.w * 7.31 + aStart.x * 3.7), turn = seed * 6.2832 + (seed - 0.5) * age * 1.2;
          vTurn = vec4(cos(turn), sin(turn), mod(floor(seed * 64.0), ${PUFFS}.0), mod(floor(seed * 128.0), ${PUFFS}.0));
          vChunk = chunk;
          vSunSide = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
          // Snow lights up like the slope it came off: the sun where its light reaches, the sky, the headlamp.
          // (A slope turned away from the sun has no shadow in the map, it is its own: snow low over it lies in it too.)
          float open = mix(sunny / 8.0, 1.0, smoothstep(3.0, 12.0, at.y - aStart.y));
          #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0 && defined( SHADOWMAP_TYPE_PCF )
            vec4 sc = directionalShadowMatrix[ 0 ] * vec4(at, 1.0);
            sc.xyz /= sc.w;
            if (all(greaterThan(sc.xyz, vec3(0.0))) && all(lessThan(sc.xyz, vec3(1.0)))) open *= texture(directionalShadowMap[ 0 ], vec3(sc.xy, sc.z - 0.002));
          #endif
          vSunLight = vec3(0.0);
          #if NUM_DIR_LIGHTS > 0
            // (Light that went from crystal to crystal through a whole cloud comes out paler than the sun.)
            vSunLight = mix(directionalLights[ 0 ].color, vec3(dot(directionalLights[ 0 ].color, vec3(0.299, 0.587, 0.114))), 0.55) * open;
          #endif
          vSkyLight = ambientLightColor;
          #if NUM_HEMI_LIGHTS > 0
            // (Sky from above and the same light off the snow below; as in the snow's own shade, only a hint of the sky's blue.)
            vec3 sky = mix(hemisphereLights[ 0 ].groundColor, hemisphereLights[ 0 ].skyColor, 0.6);
            vSkyLight += mix(vec3(dot(sky, vec3(0.299, 0.587, 0.114))), sky, 0.7);
          #endif
          #if NUM_SPOT_LIGHTS > 0
            IncidentLight lamp;
            getSpotLightInfo(spotLights[ 0 ], mv.xyz, lamp);
            vSkyLight += lamp.color * 0.6;
          #endif
          // Glitter: now and then a crystal catches the sun, most of all against the light.
          float toSun = max(dot(normalize(at - cameraPosition), uSunDir), 0.0);
          float flash = step(0.9, fract(sin(seed * 81.17 + floor(uClock * 22.0) * 4.1414) * 43758.5453));
          vSkyLight += vSunLight * (flash * chunk * uFlash * (0.15 + 0.85 * toSun * toSun));
          // A look of the player's (Ladder): the crumbs in its colours, with a light of their own; the dust a little paler.
          vec3 hue = mix(uHueA, uHueB, fract(seed * 5.13)), tone = mix(vec3(1.0), hue, uHue * mix(0.72, 1.0, chunk));
          vSunLight *= tone;
          vSkyLight = vSkyLight * tone + hue * (uHue * mix(0.12, 0.9 + 2.5 * flash, chunk));
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vStreak;
        varying float vA, vChunk, vWear;
        varying vec3 vSunLight, vSkyLight, vSunSide;
        varying vec4 vTurn, vAt;
        uniform sampler2D uPuffs;
        uniform float uDense;
        uniform vec3 uSunDir;
        ${AIR_GLSL}
        void main() {
          vec2 q = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y) - 0.5;
          float a, sunIn, skyIn;
          if (vChunk > 0.5) {
            float along = dot(q, vStreak.xy), across = dot(q, vec2(-vStreak.y, vStreak.x)), half1 = 0.5 * vStreak.z;
            a = smoothstep(half1, half1 * 0.2, length(vec2(max(abs(along) - 0.5 + half1, 0.0), across))) * (1.0 - 1.6 * along * along * (1.0 - vStreak.z)) * vA * pow(vStreak.z, 0.4);
            // (a crumb lets no light through: against the sun it is a little darker, until one of its crystals flashes)
            sunIn = 1.6 - 0.7 * smoothstep(0.3, 0.9, -vSunSide.z); skyIn = 1.4;
          } else {
            mat2 m = mat2(vTurn.x, -vTurn.y, vTurn.y, vTurn.x);
            vec2 t = m * q;
            if (max(abs(t.x), abs(t.y)) > 0.49) discard;
            vec4 p = texture2D(uPuffs, (t + 0.5 + vTurn.zw) / ${PUFFS}.0);
            // Thinning snow does not fade as a whole: the thin parts go first and leave wisps.
            // Where it tears is not its own affair but that of the air's lumps (SnowAir), so neighbours hang together.
            vec4 lump = airLump(vAt.xyz + (vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * q.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * q.y) * vAt.w);
            float soft = max(0.0, 1.0 - 2.05 * length(q)), snow = mix(p.a * soft * 1.6, soft, smoothstep(0.3, 1.4, vAt.w)) * (0.85 + 1.5 * lump.w) + 0.25 * lump.w * soft;
            a = smoothstep(vWear * 0.35 + 0.02, vWear * 0.35 + 0.75, snow) * uDense * vA * mix(0.45, 1.0, smoothstep(0.2, 0.8, vAt.w)); // (a small one is a wisp of mist: the body is the wall's)
            // Light from the side of the picture the sun stands on; from behind the eye onto the front;
            // from behind the snow through it, brightest where it is thin.
            vec2 side = m * vSunSide.xy;
            float across = length(side);
            float fromSide = p.r + dot(side / max(across, 1e-3), p.gb - 0.5);
            // (thin where the air's lumps leave a gap: lit by its own rim, every puff wore a bright ring)
            float through = exp(-1.5 * clamp(0.75 + lump.w, 0.0, 2.0));
            // (Snow takes almost no light away, it only passes it on: even the far side of a puff is bright.)
            sunIn = 0.3 + across * across * fromSide * 1.1 + (vSunSide.z > 0.0 ? 0.8 : 2.2 * through) * vSunSide.z * vSunSide.z;
            skyIn = 0.95 + 0.7 * p.r;
            // The folds: a lump is bright where it faces the sun, and blue-grey where it turns away or lies deep.
            float faces = dot(lump.xyz, uSunDir);
            sunIn *= clamp(0.8 + 0.6 * faces, 0.25, 1.5);
            skyIn *= clamp(0.9 + 0.3 * lump.y - 0.25 * lump.w, 0.5, 1.4);
          }
          if (a < 0.008) discard;
          gl_FragColor = vec4((vSunLight * sunIn + vSkyLight * skyIn) * 0.42, 1.0); // (white snow is 0.3 = albedo / pi; a little more, so the cloud stands out from the slope)
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor *= min(a, 1.0);
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    this.points.receiveShadow = true;
    // A puff keeps its size in metres whatever the height of the picture. (Capped on the light
    // profile: a headset eye is some 2000 pixels high, and big puffs there are all fill.)
    const most = light ? 660 : 1100;
    this.points.onBeforeRender = (renderer) => {
      renderer.getCurrentViewport(this.viewport);
      this.px.value = Math.max(300, Math.min(most, this.viewport.w * 0.5));
      mat.uniformsNeedUpdate = true;
    };
    scene.add(this.points);
    this.sheet = new SnowSheet(scene, this.clock, { uNear: mat.uniforms.uNear!, uRider: mat.uniforms.uRider!, uCover: mat.uniforms.uCover!, ...this.hue }, light);
  }

  /** A puff that hangs and drifts (see the class comment). */
  private spawnCloud(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void {
    const k = (this.ring + this.cloudNext) * 4;
    this.cloudNext = (this.cloudNext + 1) % this.clouds;
    this.cloudFresh++;
    this.start[k] = x; this.start[k + 1] = y; this.start[k + 2] = z; this.start[k + 3] = this.clock.value;
    this.thrown[k] = vx; this.thrown[k + 1] = vy; this.thrown[k + 2] = vz; this.thrown[k + 3] = -size * this.grain - this.sunny;
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.ring;
    this.fresh++;
    const k = i * 4;
    this.start[k] = x; this.start[k + 1] = y; this.start[k + 2] = z; this.start[k + 3] = this.clock.value;
    this.thrown[k] = vx; this.thrown[k + 1] = vy; this.thrown[k + 2] = vz; this.thrown[k + 3] = size + this.sunny;
  }

  /**
   * Carve & skid-check spray. `out` points away from the turn (the side the snow is thrown to), `fwd` along
   * board nose; strength 0..1 scales with edge load/skid and speed.
   * - Clean rail carves (`slip` near 0) jet a focused crystalline rooster-tail off the rear effective edge.
   * - Sideways speed checks (`slip` -> 1, as in 01_drop_in & 05_chopped_still_sending) throw a wide curtain across the downhill edge.
   */
  carve(at: THREE.Vector3, out: THREE.Vector3, fwd: THREE.Vector3, speed: number, strength: number, dt: number, powder = 0, slip = 0): void {
    const skid = Math.min(1, Math.max(0, slip));
    // Deep snow: the edge does not cut a thin sheet, it throws a wall.
    const wall = Math.max(0, (powder - 0.3) / 0.7) * strength;
    // The spray is a fan off the edge, across the way the board runs: thrown flat and short by a
    // light turn, steep and far by a hard one, to a wall of snow by a slash in deep powder.
    const lift = 0.22 + strength * (0.5 + 0.6 * Math.max(powder, skid));
    const reach = 1.8 + strength * (3 + speed * 0.35) + wall * 4.5;
    if (strength > 0.06) this.sheet.feed(at, out, fwd, speed, (1.8 + strength * (5.4 + 1.6 * skid) + wall * 5.4) * (0.75 + 0.25 * powder), Math.min(1.35, 0.5 + lift * 0.75), Math.min(1, strength * (0.5 + 0.6 * powder)), skid, dt);
    this.carry += strength * (300 + powder * 240 + skid * 180 + wall * 260) * this.rate * dt;
    while (this.carry >= 1) {
      this.carry -= 1;
      // Rail carve concentrates behind center (-0.75..-0.15); a brake skid or a powder wall spans the full effective edge.
      const along = skid > 0.35 || Math.random() < wall ? (Math.random() - 0.5) * 1.4 : -0.76 + Math.random() * 0.65;
      const el = lift * (0.55 + 0.6 * Math.random()), c = Math.cos(el), sn = Math.sin(el);
      // Most (fewer where sprites are few) are crumbs, grains and now and then a hard bit of five centimetres: they leave fastest, ahead of the wall, and drop back in.
      const chunk = Math.random() < (this.cap < 1000 ? 0.6 : 0.9);
      const u = reach * (chunk ? 0.25 + 1.05 * Math.sqrt(Math.random()) : 0.45 + 0.75 * Math.random()) * (chunk ? 0.75 : 1);
      // Part of a powder wall curls forward and runs along with the rider, who sees it beside and ahead.
      const carryFwd = speed * (!chunk && Math.random() < wall * 0.1 ? 0.85 + Math.random() * 0.2 : chunk ? 0.55 : 0.3 - skid * 0.12) + (Math.random() - 0.5) * u * 0.3;
      this.spawn(
        at.x + fwd.x * along, at.y + 0.05, at.z + fwd.z * along,
        out.x * u * c + fwd.x * carryFwd, u * sn + fwd.y * carryFwd, out.z * u * c + fwd.z * carryFwd,
        chunk ? 10 + (0.004 + Math.random() ** 5 * 0.03) * this.chunkGrain
          : (0.07 + Math.random() * (0.1 + powder * 0.18 + skid * 0.06) + wall * Math.random() * 0.1) * this.grain,
      );
    }
    // The finest snow of the wall stays in the air: dust left standing over the turn.
    this.cloudCarry += wall * Math.min(1, speed / 9) * this.clouds * 0.07 * dt;
    while (this.cloudCarry >= 1) {
      this.cloudCarry -= 1;
      const along = (Math.random() - 0.6) * 1.6, far = 0.4 + Math.random() * 1.2, s = 0.4 + Math.random() * 1.4;
      this.spawnCloud(
        at.x + fwd.x * along + out.x * far, at.y + 0.3 + Math.random() * (0.4 + 1.6 * lift), at.z + fwd.z * along + out.z * far,
        out.x * s + fwd.x * speed * 0.1, 0.8 + Math.random() * 1.8 + fwd.y * speed * 0.1, out.z * s + fwd.z * speed * 0.1,
        0.45 + Math.random() * 0.5,
      );
    }
  }

  /**
   * Cruising through powder: a low, white ribbon of crushed snow right behind the board, no higher than
   * the boots. Along both edges crumbs break loose, roll out over the snow and are left behind; between
   * them the fine snow boils up off the tail, slows at once and settles. Scaled by speed and how deep
   * the snow is (powder 0..1). `high` 0..1: a body ploughing through it throws it all over itself instead.
   */
  plow(at: THREE.Vector3, fwd: THREE.Vector3, side: THREE.Vector3, speed: number, powder: number, dt: number, high = 0): void {
    const light = this.cap < 1000, fast = Math.min(1, speed / 10);
    this.plowCarry += powder * fast * (light ? 300 : 1500) * dt;
    while (this.plowCarry >= 1) {
      this.plowCarry -= 1;
      const crumb = Math.random() < (light ? 0.55 : 0.7), sgn = Math.random() < 0.5 ? -1 : 1;
      const along = crumb ? 0.5 - Math.random() * 1.2 : -0.55 - Math.random() * 0.35, sd = crumb ? sgn * (0.12 + Math.random() * 0.06) : (Math.random() - 0.5) * 0.3;
      const out = crumb ? sgn * (0.3 + Math.random() * Math.random() * 2.6) : (Math.random() - 0.5) * 0.9;
      const vy = (1 + 3 * high) * (crumb ? 0.4 + Math.random() * Math.random() * 2.2 : 0.3 + Math.random() * 0.9);
      const carry = speed * (crumb ? 0.25 + Math.random() * 0.4 : 0.35 + Math.random() * 0.3);
      this.spawn(
        at.x + fwd.x * along + side.x * sd, at.y + 0.04 + fwd.y * along, at.z + fwd.z * along + side.z * sd,
        fwd.x * carry + side.x * out, vy + fwd.y * carry, fwd.z * carry + side.z * out,
        crumb ? 10 + (0.005 + Math.random() ** 4 * 0.03) * this.chunkGrain : (0.14 + 0.2 * high + Math.random() * 0.2) * (light ? 1.4 : 1),
      );
    }
  }

  /**
   * Bow wave off a nose planing over powder: a low, thin veil that peels out to both sides, no higher
   * than the knees, so the nose shows through it and the view stays open. `burst` 0..1 (a slash, the nose
   * dug in) throws it up over the tip as well: snow in the face. `at` is the nose at the snow surface.
   */
  bow(at: THREE.Vector3, fwd: THREE.Vector3, side: THREE.Vector3, speed: number, powder: number, dt: number, burst = 0): void {
    if (powder <= 0.01) return;
    // A small pool (Quest) keeps most of its sprites for the wake and the carve sheets.
    this.bowCarry += powder * Math.min(1, speed / 9) * (this.cap < 1000 ? 110 : 300) * (0.6 + 0.4 * burst) * dt;
    while (this.bowCarry >= 1) {
      this.bowCarry -= 1;
      const sgn = Math.random() < 0.5 ? -1 : 1;
      const out = sgn * (0.9 + Math.random() * 1.6 + speed * 0.06);
      const along = Math.random() * 0.25;
      const plume = Math.random() < 0.33 * burst, chunk = !plume && Math.random() < 0.3;
      const carry = speed * (plume ? 0.95 + Math.random() * 0.12 : 0.72 + Math.random() * 0.2);
      this.spawn(
        at.x + fwd.x * along + side.x * sgn * 0.12, at.y + Math.random() * 0.06, at.z + fwd.z * along + side.z * sgn * 0.12,
        fwd.x * carry + side.x * out * (plume ? 0.4 : 1), (plume ? 2.6 + Math.random() * 3.2 + speed * 0.05 : 0.5 + Math.random() * (chunk ? 2.2 : 1.1)) + fwd.y * carry, fwd.z * carry + side.z * out * (plume ? 0.4 : 1),
        chunk ? 10 + (0.008 + Math.random() * Math.random() * 0.035) * this.chunkGrain : (0.06 + Math.random() * 0.1 + (plume ? 0.16 : 0)) * this.grain,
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
      // A third of the crown is chunks: thrown furthest, raining back down around the hole.
      const chunk = Math.random() < 0.33;
      this.spawn(at.x, at.y + 0.05, at.z, Math.cos(a) * s * (chunk ? 0.8 : 1), up * (chunk ? 0.8 : 1) + (chunk ? 1.5 : 0), Math.sin(a) * s * (chunk ? 0.8 : 1),
        chunk ? 10 + (0.014 + Math.random() * Math.random() * 0.07) * this.chunkGrain : (0.08 + Math.random() * 0.1) * (1 + powder * (0.6 + Math.random())) * (powder > 0 ? this.grain : 1));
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
      u.uCover!.value = 1; // (all of it: dozens of thinned layers still add up to a veil)
    } else {
      this.near.set(0.6, 2.4); // (from the eyes, snow within reach of the hands thins: it veils, never blinds)
      u.uCover!.value = 0;
    }
  }

  /** The snow thrown from now on is seen in these two colours; null: as snow. */
  dye(colours: readonly [number, number] | null): void {
    this.hue.uHue.value = colours ? 1 : 0;
    if (colours) { this.hue.uHueA.value.set(colours[0]); this.hue.uHueB.value.set(colours[1]); }
  }

  /** Everything in the air is gone at once (the rider stands: at the start, or up again after a fall). */
  clear(): void {
    const p = this.start;
    for (let k = 3; k < p.length; k += 4) p[k] = -1e3;
    this.sheet.clear();
    this.fresh = this.ring; this.cloudFresh = this.clouds;
    this.carry = this.plowCarry = this.bowCarry = this.cloudCarry = 0;
  }

  /** Floating-origin re-centre. */
  shift(dx: number, dy: number, dz: number): void {
    this.sheet.shift(dx, dy, dz);
    const p = this.start;
    for (let k = 0; k < p.length; k += 4) { p[k] = p[k]! - dx; p[k + 1] = p[k + 1]! - dy; p[k + 2] = p[k + 2]! - dz; }
    this.fresh = this.ring; this.cloudFresh = this.clouds; // all of them moved
  }

  /** ground: the slope's normal under the rider; ride: the rider's velocity; roof: how far in under a roof they are, 0..1: no sun gets in there. */
  update(dt: number, ground?: { x: number; y: number; z: number }, ride?: THREE.Vector3, roof = 0): void {
    if (ride) this.ride.copy(ride);
    this.clock.value += dt;
    if (ground) {
      this.sunny = 100 * Math.round(8 * (1 - roof) * THREE.MathUtils.smoothstep(ground.x * SUN_DIR.x + ground.y * SUN_DIR.y + ground.z * SUN_DIR.z, -0.04, 0.12));
      this.sheet.sunny = this.sunny / 800;
    }
    this.sheet.update(dt);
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
