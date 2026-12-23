import * as THREE from 'three';
import type { RiderTracks } from './RiderTracks';

/**
 * What a board sweeping from a to b (its long axis along dir) does to the snow at p:
 * x = groove, y = berm, z = sluff.
 */
export const BOARD_CUT_GLSL = /* glsl */ `
// Lumps of thrown snow, 0..1, always the same at the same place: a bank cut anew every frame keeps its shape.
float cutHash(vec2 c) { vec3 q = fract(vec3(c.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float cutLumps(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cutHash(i), cutHash(i + vec2(1.0, 0.0)), f.x), mix(cutHash(i + vec2(0.0, 1.0)), cutHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 boardCut(vec2 p, vec2 a, vec2 b, vec2 dir, float halfW, float halfL, float depth, float bank, float thrown) {
  // The board as an ellipse (halfW across, halfL along), swept from a to b. Measured in the space where
  // that ellipse is a circle of radius 1, the way of the sweep is a straight band of even width however far
  // the board is turned across it: a box swept frame by frame left a row of teeth along a skidded track.
  vec2 side = vec2(-dir.y, dir.x);
  vec2 P = vec2(dot(p - a, side) / halfW, dot(p - a, dir) / halfL), AB = vec2(dot(b - a, side) / halfW, dot(b - a, dir) / halfL);
  float way = dot(P, AB) / max(dot(AB, AB), 1e-6);
  vec2 D = P - AB * clamp(way, 0.0, 1.0);
  float across = length(D);
  // Which side of the board this texel lies on, seen from the turn: +1 outside, -1 inside.
  float outer = across * sign(D.x) * sign(bank);
  float lean = abs(bank);
  // Before the front and behind the back of this frame's sweep lie its round ends: there the track is
  // still being cut. Rim and tilt belong to its length only, or every frame leaves a mark of its own.
  float len = length(AB), texel = fwidth(p.x), slack = texel / max(length(b - a), 1e-4);
  float body = step(-slack, way) * step(way, 1.0 + slack) * step(1e-3, len);
  float tilt = min(across, abs(P.x * AB.y - P.y * AB.x) / max(len, 1e-3)) * sign(outer);
  // A board planes a smooth, almost flat floor with rounded shoulders. In a turn the floor
  // tilts: the edge that carries the rider digs deeper on the outside of the arc.
  // (Every edge is at least as soft as the map is coarse: narrower ones fell between its points and
  // came out as a string of beads along the track.)
  float soft = texel / halfW, e = max(0.2, 0.77 * soft);
  float groove = (1.0 - smoothstep(1.0 - e, 1.0 + e, across)) * (1.0 + 0.3 * lean * clamp(tilt, -1.0, 1.0)) / 1.3 * depth;
  // Displaced snow piles into a rim beside the cut: a low lip inside the turn, a banked
  // wall outside it, where the board pushes the snow. None before the nose or behind the tail.
  float beside = smoothstep(0.35, 0.8, abs(D.x) / max(across, 1e-3));
  float rim = mix(0.2, 0.03 + 0.72 * max(sign(outer), 0.0), lean) * beside * body;
  // (The bank is snow thrown down in lumps the size of a fist to a head, not a rolled edge.)
  rim *= 1.0 + lean * (0.9 * (cutLumps(p * 3.1) - 0.5) + 0.7 * (cutLumps(p * 6.7 + 5.0) - 0.5));
  float w = 0.2 + 0.4 * lean * max(sign(outer), 0.0), wide = max(w, 1.1 * soft), off = (across - 1.05 - wide) / wide;
  float berm = exp(-off * off) * w / wide * depth * rim;
  // Sluff: the sheet of snow a turn throws lands as a rough, clumpy fan outside the track.
  float fan = (0.9 + 2.3 * thrown) / halfW;
  float sluff = smoothstep(1.2, 2.2, outer) * (1.0 - smoothstep(fan * 0.15, fan, outer)) * thrown * beside;
  // And however lightly it is ridden, its two edges break the snow: a thin line of crumbs along either side.
  float fringe = max(0.35, 1.3 * soft);
  sluff = max(sluff, 0.6 * smoothstep(0.85, 1.05, across) * (1.0 - smoothstep(1.05 + 0.4 * fringe, 1.05 + 1.6 * fringe, across)) * beside * body * min(1.0, depth * 6.0));
  return vec3(groove, berm, sluff);
}`;

/**
 * Whether p is at that board's cut or less than half a metre beside it. The snow shader looks that far
 * across for the walls that shade and light a spot, so the snow there has to know which surface the
 * track is in as well: else a tunnel's track threw its walls' shade onto the snow over the tunnel.
 */
export const BOARD_NEAR_GLSL = /* glsl */ `
bool boardNear(vec2 p, vec2 a, vec2 b, vec2 dir, float halfW, float halfL) {
  vec2 ab = b - a;
  vec2 d = p - (a + ab * clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0));
  return abs(dot(d, vec2(-dir.y, dir.x))) < halfW * 1.7 + 0.5 && abs(dot(d, dir)) < halfL + 0.5;
}`;

const smooth = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How a board cuts: see TrailMap.update. */
export interface BoardCut { depth: number; halfWidth: number; bank: number; sluff: number }

/**
 * The cut of a board on `edge` (radians), sliding sideways by `slip` (0..1 of its speed, m/s), in
 * snow `deep` (0 packed .. 1 powder). Only a little wider than the board itself (27 to 32 cm), on edge
 * narrower and deeper. What a board held across its way sweeps comes on top (skidSweep). It leans to the outside of the turn, where the spray goes, and a hard turn leaves sluff there.
 */
export function boardCut(out: BoardCut, edge: number, slip: number, speed: number, deep: number, crashed: boolean): BoardCut {
  const tilt = Math.abs(edge), onEdge = Math.min(1, tilt / 0.6) * (1 - slip);
  // (Darius, 2026-12-23: shallow straight on, deep in turns. Flat between two turns the board floats on the powder and
  // leaves a light track, a little narrower; a slow one sinks in.)
  const works = Math.max(onEdge, Math.min(1, slip * 2)), floats = deep * (1 - smooth(0.12, 0.5, works)) * Math.min(1, Math.max(0, (speed - 1) / 6));
  out.depth = Math.min(1, 0.35 + 0.65 * deep + 0.15 * onEdge * deep) * (1 - 0.84 * floats);
  out.halfWidth = crashed ? 0.42 : (0.152 + deep * 0.01) * (1 - 0.1 * onEdge) * (1 - 0.12 * deep * (1 - works));
  out.bank = crashed ? 0 : -Math.sign(edge) * Math.min(1, tilt / 0.5);
  out.sluff = crashed ? 0 : Math.min(1, Math.max(Math.max(0, tilt - 0.14) * 1.6, slip * 1.15)) * Math.min(1, speed / 11) * deep;
  return out;
}

/**
 * Half the width a board of half length `halfLength` sweeps by being held across its way (`slip`
 * 0..1 = sine of the angle). The small angles of a normal turn stay a narrow line, a full slide is
 * as wide as the board is long.
 */
export function skidSweep(slip: number, halfLength: number): number {
  return slip * slip * halfLength;
}

/**
 * Stored track heights are counted from a level that follows the rider (TrailMap.level), plus this. Never
 * from the origin: that is re-centred every kilometre only, and 256 m below it the heights ran out of
 * room, read as not known, and the track in a tunnel was drawn on the snow over it. (Half floats: precise to
 * 0.25 m, for the steepest ground in the window.)
 */
export const TRAIL_Y0 = 256;

/** The square of snow the map covers (scene XZ, metres) and how far it just moved, in its own sizes. */
export interface TrailWindow { readonly center: THREE.Vector2; readonly step: THREE.Vector2; readonly size: number; readonly level: number }
/** The level follows a rider further above or below it than this, metres. */
const LEVEL_REACH = 40;
/** Map centre ahead of the rider, down the fall line (-z), metres: the others mostly ride in front. */
const AHEAD = 10;

/**
 * Board tracks cut into the snow. A top-down height map (R = groove depth 0..1, G = berm height 0..1,
 * B = sluff: rough thrown snow lying beside the track, A = height of the snow it lies on) covering a square
 * around the rider, in scene (floating-origin) coordinates. Each frame one full-screen pass copies
 * the previous map (shifted when the window re-centres) and stamps the board's path since the
 * last frame as a capsule. The snow shader reads it to carve grooves with raised berms.
 */
export class TrailMap implements TrailWindow {
  /** Shared with every snow material (see SnowMaterial.bindTrailMap). */
  readonly uniforms = {
    uTrailMap: { value: null as THREE.Texture | null },
    uTrailCenter: { value: new THREE.Vector2() },
    uTrailSize: { value: 64 },
    /** Real trench geometry (PowderPatch): rider x, z, then the radii the displacement fades between. Zero = off. */
    uTrailPatch: { value: new THREE.Vector4(0, 0, 0, 0) },
    /** The level the stored heights count from (scene y). */
    uTrailLevel: { value: 0 },
  };
  /** The level the stored heights count from (scene y). */
  level = 0;
  private readonly craterAt = new THREE.Vector4();
  private craterY = NaN;
  private targets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mat: THREE.ShaderMaterial;
  readonly center = new THREE.Vector2();
  readonly step = new THREE.Vector2();
  private readonly prev = new THREE.Vector2();
  private readonly cur = new THREE.Vector2();
  private tracks: RiderTracks | null = null;
  private hasPrev = false;
  private wiped = false;

  constructor(res: number, readonly size = 64) {
    const opts = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.targets = [new THREE.WebGLRenderTarget(res, res, opts), new THREE.WebGLRenderTarget(res, res, opts)];
    this.uniforms.uTrailSize.value = size;
    this.mat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uPrev: { value: null },
        uShift: { value: this.step },
        uA: { value: new THREE.Vector2() },
        uB: { value: new THREE.Vector2() },
        uDir: { value: new THREE.Vector2(0, 1) },
        uHalfW: { value: 0.14 },
        uHalfL: { value: 0.75 },
        uDepth: { value: 0 },
        uCenter: { value: this.center },
        uSize: { value: size },
        uTexel: { value: 1 / res },
        uOoze: { value: 0 },
        uCrater: { value: new THREE.Vector4() },
        uBank: { value: 0 },
        uSluff: { value: 0 },
        uY: { value: 0 },
        uGrad: { value: new THREE.Vector2() },
        uDy: { value: 0 },
        uCraterY: { value: 0 },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform sampler2D uPrev;
        uniform vec2 uShift, uA, uB, uDir, uCenter;
        uniform float uHalfW, uHalfL, uDepth, uSize, uTexel, uOoze, uBank, uSluff, uY, uDy, uCraterY;
        uniform vec2 uGrad;
        uniform vec4 uCrater;
        varying vec2 vUv;
        ${BOARD_CUT_GLSL}
        ${BOARD_NEAR_GLSL}
        void main() {
          vec2 suv = vUv + uShift;
          bool outside = suv.x < 0.0 || suv.y < 0.0 || suv.x > 1.0 || suv.y > 1.0;
          vec4 old4 = outside ? vec4(0.0) : texture2D(uPrev, suv);
          vec3 old = old4.rgb;
          // A: the height of the snow the track lies on (over the map's level, + TRAIL_Y0; 0 = not known). Tunnels and
          // caves put snow over snow at one x, z: the snow shader cuts a track only into the surface at
          // its height, so a track on a tube's floor never shows on the spur's top above it, or back.
          float ty = old4.a > 0.5 ? old4.a - uDy : 0.0;
          // "Ooze": loose snow slumps, so every frame the map diffuses a little and cut walls
          // round off over the seconds after the board has passed.
          vec4 n1 = texture2D(uPrev, suv + vec2(uTexel, 0.0)), n2 = texture2D(uPrev, suv - vec2(uTexel, 0.0));
          vec4 n3 = texture2D(uPrev, suv + vec2(0.0, uTexel)), n4 = texture2D(uPrev, suv - vec2(0.0, uTexel));
          old = mix(old, (n1.rgb + n2.rgb + n3.rgb + n4.rgb) * 0.25, uOoze);
          // The snow right beside a track lies at the track's height too: without it the walls, which
          // reach a little past what was cut, belonged to no surface and stayed unshaded in jagged pieces.
          if (ty < 0.5 && !outside) {
            vec4 cutBy = step(0.004, vec4(n1.r + n1.g, n2.r + n2.g, n3.r + n3.g, n4.r + n4.g)) * vec4(n1.a, n2.a, n3.a, n4.a);
            float ny = max(max(cutBy.x, cutBy.y), max(cutBy.z, cutBy.w));
            if (ny > 0.5) ty = ny - uDy;
          }
          // Snow settles very slowly so old tracks stay readable down the run.
          old *= 0.9995;
          vec2 p = uCenter + (vUv - 0.5) * uSize;
          vec3 cut = boardCut(p, uA, uB, uDir, uHalfW, uHalfL, uDepth, uBank, uSluff);
          float groove = cut.r, berm = cut.g, sluff = cut.b;
          float byBoard = max(max(groove - old.r, berm - old.g), sluff - old.b);
          // A landing or a fall punches a bowl with a thrown-up rim (xy centre, z radius, w depth).
          if (uCrater.w > 0.0) {
            float cr = length(p - uCrater.xy) / uCrater.z;
            groove = max(groove, clamp(1.0 - cr * cr, 0.0, 1.0) * uCrater.w);
            berm = max(berm, smoothstep(0.9, 1.15, cr) * (1.0 - smoothstep(1.2, 1.8, cr)) * uCrater.w * 0.3);
          }
          float g = max(old.r, groove);
          float b = max(old.g, berm) * (1.0 - g);
          if (uY > 0.5 && (byBoard > 0.002 || (ty < 0.5 && uDepth > 0.0 && boardNear(p, uA, uB, uDir, uHalfW, uHalfL)))) ty = uY + dot(p - uB, uGrad);
          else if (uCraterY > 0.5 && (max(groove - old.r, berm - old.g) > 0.002 || (ty < 0.5 && length(p - uCrater.xy) < uCrater.z * 1.8 + 0.5))) ty = uCraterY + dot(p - uCrater.xy, uGrad);
          gl_FragColor = vec4(g, b, max(old.b, sluff) * (1.0 - g), ty);
        }`,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
    this.uniforms.uTrailMap.value = this.targets[0].texture;
  }

  /** Compile the map's own shaders (its pass and the tracks it carries) before the first frame needs them. */
  warm(renderer: THREE.WebGLRenderer): Promise<unknown> {
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.targets[0]);
    const ready = renderer.compileAsync(this.scene, this.cam);
    renderer.setRenderTarget(prev);
    return ready;
  }

  /** Everyone else's tracks, cut into this map with every update. */
  carry(tracks: RiderTracks): void {
    this.tracks = tracks;
    this.scene.add(tracks.group);
  }

  /** Floating-origin re-centre: everything moves by -delta in scene space. */
  shift(dx: number, dz: number, dy = 0): void {
    this.uniforms.uTrailLevel.value = this.level -= dy; // (the same snow, so the stored heights stay)
    this.craterY -= dy;
    this.center.x -= dx;
    this.center.y -= dz;
    this.prev.x -= dx;
    this.prev.y -= dz;
    this.craterAt.x -= dx;
    this.craterAt.y -= dz;
    this.uniforms.uTrailCenter.value.copy(this.center);
  }

  /** Fresh snow at a new drop: every track is gone with the next update (marks and riders still out there are laid in again). */
  clear(): void {
    this.wiped = true;
    this.hasPrev = false;
  }

  /** Break the track (take-off, respawn) so the next stamp doesn't bridge the gap. */
  lift(): void {
    this.hasPrev = false;
  }

  /** Punch a bowl `radius` metres wide at scene (x, z), in the snow at height y, with the next update; depth 0..1 like a stamp. */
  crater(x: number, z: number, radius: number, depth: number, y = NaN): void {
    if (depth < this.craterAt.w) return;
    this.craterAt.set(x, z, radius, depth);
    this.craterY = y;
  }

  /**
   * Once per frame, also with nothing to cut (depth 0: the snow settles, the others ride on).
   * Stamp the board at `pos` (scene XZ), heading `fwd`. depth 0..1: ~0.25 a thin line on a
   * groomer, ~1 a deep trench in powder; held across its way the board sweeps wider (skidSweep).
   * halfLength is the stamp's half extent along `fwd`; dt (s) drives how fast the snow slumps.
   * bank -1..1 leans the cut into a turn (sign = the side of `fwd` x up the snow is pushed to, size =
   * how hard); sluff 0..1 is how much thrown snow lands in a rough fan on that side.
   * y = scene height of the snow under the board (pass it in the air too), gradX/Z = how that snow climbs.
   */
  update(renderer: THREE.WebGLRenderer, x: number, z: number, fwdX: number, fwdZ: number, depth: number, halfWidth: number, halfLength = 0.75, dt = 1 / 72, bank = 0, sluff = 0, y = NaN, gradX = 0, gradZ = 0): void {
    const u = this.mat.uniforms as Record<string, THREE.IUniform>;
    const cur = this.cur.set(x, z), midZ = z - AHEAD;
    // Keep the rider near the middle of the window; shift in whole texels to stay sharp.
    const texel = this.size / this.targets[0].width;
    const shift = this.step;
    shift.set(0, 0);
    if (Math.abs(x - this.center.x) > this.size * 0.15 || Math.abs(midZ - this.center.y) > this.size * 0.15) {
      const nx = Math.round(x / texel) * texel, nz = Math.round(midZ / texel) * texel;
      shift.set((nx - this.center.x) / this.size, (nz - this.center.y) / this.size);
      this.center.set(nx, nz);
      this.uniforms.uTrailCenter.value.copy(this.center);
    }
    // Wiped: as if the map had moved onto all new ground.
    if (this.wiped) shift.set(9, 9);
    this.wiped = false;
    (u['uA']!.value as THREE.Vector2).copy(this.hasPrev ? this.prev : cur);
    (u['uB']!.value as THREE.Vector2).copy(cur);
    const dir = (u['uDir']!.value as THREE.Vector2).set(fwdX, fwdZ).normalize();
    // Moving, the stamp is swept along the way, so its length only has to give the width of a skid.
    const mx = cur.x - this.prev.x, mz = cur.y - this.prev.y, moved = this.hasPrev ? Math.hypot(mx, mz) : 0;
    const slip = moved > 0.01 ? Math.min(1, Math.abs(mx * dir.y - mz * dir.x) / moved) : 1;
    u['uHalfW']!.value = halfWidth;
    u['uHalfL']!.value = Math.max(0.15, slip > 0 ? skidSweep(slip, halfLength) / slip : 0);
    u['uBank']!.value = bank;
    u['uSluff']!.value = sluff;
    u['uDepth']!.value = depth;
    // The level stays near the rider; the heights already stored move along when it does.
    const rise = Math.abs(y - this.level) > LEVEL_REACH ? Math.round(y) - this.level : 0; // (NaN: 0)
    this.uniforms.uTrailLevel.value = this.level += rise;
    u['uDy']!.value = rise;
    u['uY']!.value = Number.isFinite(y) ? y - this.level + TRAIL_Y0 : 0;
    u['uCraterY']!.value = Number.isFinite(this.craterY) ? this.craterY - this.level + TRAIL_Y0 : 0;
    (u['uGrad']!.value as THREE.Vector2).set(gradX, gradZ);
    // Walls soften by about 8 cm over ten seconds, whatever the map's resolution or the frame rate.
    u['uOoze']!.value = Math.min(0.2, (0.00128 * dt) / (texel * texel));
    (u['uCrater']!.value as THREE.Vector4).copy(this.craterAt);
    this.craterAt.set(0, 0, 0, 0);
    this.craterY = NaN;
    this.prev.copy(cur);
    this.hasPrev = depth > 0;
    this.tracks?.prepare(this, dt);

    const [src, dst] = this.targets;
    u['uPrev']!.value = src.texture;
    const xrOn = renderer.xr.enabled;
    const prevTarget = renderer.getRenderTarget();
    renderer.xr.enabled = false; // an offscreen pass must not be redirected to the headset cameras
    renderer.setRenderTarget(dst);
    renderer.render(this.scene, this.cam);
    renderer.setRenderTarget(prevTarget);
    renderer.xr.enabled = xrOn;
    this.targets = [dst, src];
    this.uniforms.uTrailMap.value = dst.texture;
  }
}
