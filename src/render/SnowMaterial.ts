import * as THREE from 'three';
import { Rng } from '../core/Rng';
import { PALETTE, SKY_LOOK, SUN_DIR } from './Environment';
import { TRAIL_Y0, type TrailMap } from './TrailMap';
import type { BestTrack } from './BestTrack';
import { ICE_SKY, TERRAIN_ICE } from './IceMaterial';
import { SANDY, STRATA_GLSL, STRATA_LEVEL } from './StoneMaterial';
import { snowCells, snowGrain, snowRipples } from './SnowGrain';
import { CONTACT_GLSL, contactUniforms } from './ContactShade';
import { DRAWN_GLSL, drawnUniforms, type DrawnTiles } from './DrawnTiles';
import { DYE_RISE, DYE_SCALE } from '../terrain/Dye';
import { FACE_STRIP } from '../terrain/MountainShape';
import { SEA_GLSL, seaDefines, seaUniforms } from './CloudSea';

/** Corduroy groomer bump texture: fine ridges across the lateral axis plus micro-grain. Generated once. */
function corduroyTexture(seed: number): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const rng = new Rng(seed);
  const ridges = 32; // per texture tile across u
  for (let y = 0; y < size; y++) {
    // Subtle groomer pass seam every 16 ridges (cat track pass edge).
    const passSeam = y % 128 === 0 ? 0.08 : 0;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * ridges;
      const comb = Math.pow(0.5 + 0.5 * Math.cos(u * Math.PI * 2), 2.6);
      const trackSeam = Math.exp(-Math.pow(((x % 128) - 64) / 3.0, 2)) * 0.14;
      const grain = rng.next() * 0.30;
      const v = Math.min(255, Math.round((comb * 0.72 + trackSeam + passSeam + grain) * 255));
      const k = (y * size + x) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = v;
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** Desktop gets per-pixel multi-scale snow & 3D rock relief normals; Quest keeps sparkle + tint + albedo strata. */
let snowDetail = true;
/** Board-track height map shared by every snow material; bind before terrain is built. */
let trail: TrailMap['uniforms'] | null = null;
export function bindTrailMap(map: TrailMap): void {
  trail = map.uniforms;
}

/** The best run's old track (BestTrack); bind before terrain is built. */
let best: BestTrack['uniforms'] | null = null;
export function bindBestTrack(track: BestTrack): void {
  best = track.uniforms;
}

/** The one big mountain stands in a sea of clouds (CloudSea): its foot goes into them. */
let sea = false;
/** Call before terrain is built. */
export function standInClouds(): void {
  sea = true;
}

export function setSnowDetail(on: boolean): void {
  snowDetail = on;
}

/**
 * The board track, read through one round kernel: nine reads over 3 x 3 points `d` apart give the
 * height (z) and how it slopes (xy, per metre). Mesh and pixels read it the same way, with `d` the
 * spacing of the mesh: a cut far deeper than the mesh is fine stood on single triangles before (a
 * row of teeth, like a ribbed hose), and the light fell on walls the mesh did not have.
 */
const TRAIL_KERNEL_GLSL = /* glsl */ `
  vec3 trailSoft(vec2 w, float d) {
    vec3 a = vec3(0.0);
    for (int k = 0; k < 9; k++) {
      vec2 o = vec2(k % 3 - 1, k / 3 - 1);
      float q = dot(o, o), h = trailH(w + o * d) * (q > 1.5 ? 0.368 : q > 0.5 ? 0.607 : 1.0);
      a += vec3(o * h, h);
    }
    return vec3(a.xy, a.z / 4.9 * 2.686 * d) / (2.686 * d);
  }`;
/** The same for the light profile's pixels, in five reads. */
const TRAIL_KERNEL_LIGHT_GLSL = /* glsl */ `
  vec3 trailSoft(vec2 w, float d) {
    float n = trailH(w + vec2(0.0, d)), s = trailH(w - vec2(0.0, d)), e = trailH(w + vec2(d, 0.0)), o = trailH(w - vec2(d, 0.0));
    return vec3((e - o) / (2.0 * d), (n - s) / (2.0 * d), (trailH(w) + 0.607 * (n + s + e + o)) / 3.428);
  }`;

/** Cyan-blue dye: the line builders spray along a take-off's edges so it reads in flat light; and how wide it is, m. */
export const KICKER_DYE = 0x22b4f0, DYE_WIDTH = 0.18;
const dyeRgb = (): string => { const c = new THREE.Color(KICKER_DYE); return [c.r, c.g, c.b].map((x) => x.toFixed(4)).join(', '); };

const NOISE_GLSL = /* glsl */ `
  #define DYE_WIDE ${DYE_WIDTH.toFixed(3)}
  // (groomed 0..1, packed and smoothed by hand 0..-1: no corduroy, and on the way to powder none either)
  varying float vPack;
  #define vPiste abs(vPack)
  #define vSmooth smoothstep(0.0, 0.12, -vPack)
  // Where on a kicker (terrain/Dye, FeaturePlacer.kickerEdge): the way to its lip, to its side walls, and how much there is to mark.
  varying vec4 vDye;
  varying float vRock;
  varying vec2 vRelief; // x = concavity (+gully / -crest), y = wind/ridge exposure [0..1]
  varying vec3 vSnowWorld;
  #ifdef SNOW_SEA
  ${SEA_GLSL}
  #endif
  varying vec3 vWorldGeoN;
  varying vec2 vSnowSL;
  varying vec2 vSnowNear; // the same, small: the way from pixel to pixel is read from this one
  uniform vec3 uSnowSun;
  #ifdef SNOW_HOLE
  uniform vec4 uSnowHole;
  #endif
  #ifdef SNOW_HOLES
  uniform vec4 uSnowHoles[SNOW_HOLES];
  #endif
  #ifdef SNOW_TRAILS
  uniform sampler2D uTrailMap;
  uniform vec2 uTrailCenter;
  uniform float uTrailSize;
  uniform vec4 uTrailPatch;
  uniform float uTrailLevel;
  // x = height (berm - groove), y = sluff (rough thrown snow).
  vec2 trailT(vec2 w) {
    vec2 uv = (w - uTrailCenter) / uTrailSize + 0.5;
    vec3 t = textureLod(uTrailMap, uv, 0.0).rgb;
    float inside = step(0.0, uv.x) * step(0.0, uv.y) * step(uv.x, 1.0) * step(uv.y, 1.0);
    return vec2(t.g - t.r, t.b) * inside;
  }
  float trailH(vec2 w) { return trailT(w).x; }
  #ifdef SNOW_DETAIL
  ${TRAIL_KERNEL_GLSL}
  #else
  ${TRAIL_KERNEL_LIGHT_GLSL}
  #endif
  #endif
  uniform sampler2D uGrain;
  uniform sampler2D uRipples;
  uniform float uWindTime;
  // The way the wind blows, in slope coordinates: up the slope and a little across. The ripples lie to it, the drifting snow runs with it.
  const vec2 WIND = vec2(0.42, -0.907);
  // How a tile of ripples lying in the wind's direction (cos, sin) tilts the snow at w.
  vec2 rippleTilt(vec2 w, vec2 wind, float size) {
    vec2 r = texture2D(uRipples, vec2(dot(w, wind), wind.x * w.y - wind.y * w.x) / size).xy - 0.502;
    return r.x * wind + r.y * vec2(-wind.y, wind.x);
  }
  #ifdef SNOW_BEST
  uniform highp sampler2D uBestLine;
  uniform vec3 uBestWin;
  // The best run's line at slope position sl: x = signed metres across from its middle, y = how far
  // the line runs sideways per metre down, z = 1 where it lies in the snow (0 in its jumps), w = 1 where there is a line at all.
  vec4 bestLine(vec2 sl) {
    float f = (sl.y - uBestWin.x) * uBestWin.y;
    if (f < 0.0 || f >= uBestWin.z - 1.0) return vec4(0.0);
    int i = int(f);
    vec2 a = texelFetch(uBestLine, ivec2(i, 0), 0).xy, b = texelFetch(uBestLine, ivec2(i + 1, 0), 0).xy;
    float m = (b.x - a.x) * uBestWin.y;
    return vec4((sl.x - mix(a.x, b.x, fract(f))) / sqrt(1.0 + m * m), m, mix(a.y, b.y, fract(f)), 1.0);
  }
  // Cross-section of a half-filled board track: a round trough with low, slumped rims. x in half widths.
  float bestProfile(float x) {
    x = abs(x);
    return 0.28 * smoothstep(0.75, 1.15, x) * (1.0 - smoothstep(1.2, 1.9, x)) - (1.0 - smoothstep(0.35, 1.0, x));
  }
  #endif
  float snowHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  vec3 snowHash3(vec3 p) { return vec3(snowHash(p), snowHash(p + 19.19), snowHash(p + 47.47)); }
  // (The corners of a cell come from a table: worked out here, forty times over, they were most of the
  // shader, and the driver took seconds to compile it on a first visit.)
  uniform highp sampler2D uCells;
  float snowNoise(vec2 x) {
    vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    vec4 n = texelFetch(uCells, ivec2(i) & 255, 0);
    return mix(mix(n.x, n.y, f.x), mix(n.z, n.w, f.x), f.y);
  }
  // Rock in layers, p = across the beds, along them, height: its beds, the ledges in them, the joints that cut them.
  // (blocks: from afar each course of ledges is split into blocks, set off against the next, or it is drawn-out streaks)
  vec3 rockBeds(vec3 p, bool blocks) {
    float bed = snowNoise(vec2(p.x * 1.05, p.y * 0.16)), ledge = snowNoise(vec2(p.x * 3.4 + bed * 1.8, p.y * 0.45));
    if (blocks) {
      float course = floor(p.x * 0.9 + bed * 2.6), split = snowNoise(vec2(p.y * 0.7 + course * 7.3, course * 3.0));
      ledge = (ledge * 0.55 + split * 0.45) * (0.55 + 0.45 * smoothstep(0.02, 0.10, abs(split - 0.5)));
    }
    return vec3(bed, ledge, 1.0 - abs(snowNoise(vec2(p.y * 0.85 + bed * 0.9, p.z * 0.38)) * 2.0 - 1.0));
  }
  // A crystal somewhere in the cell of size s that holds p, one pixel large (dx, dy: how p moves from
  // pixel to pixel). It flashes when its own facet happens to mirror the sun: h turns as the eye moves.
  float crystal(vec2 p, vec2 dx, vec2 dy, float s, vec3 h) {
    vec2 c = floor(p / s);
    vec3 r = snowHash3(vec3(c, 3.0));
    vec2 d = p - (c + 0.15 + 0.7 * r.xy) * s;
    float det = dx.x * dy.y - dx.y * dy.x;
    if (abs(det) < 1e-12) return 0.0;
    vec2 px = vec2(d.x * dy.y - d.y * dy.x, dx.x * d.y - dx.y * d.x) / det;
    float turn = 0.5 + 0.5 * sin(dot(normalize(r - 0.5), h) * 70.0 + r.z * 40.0);
    return (1.0 - smoothstep(0.4, 1.1, length(px))) * smoothstep(0.74, 0.98, turn);
  }
  // Soft snow drifts at two scales, rotated against each other (avoids grid-axis artifacts).
  float snowDriftField(vec2 p) {
    vec2 q = mat2(0.92, 0.39, -0.39, 0.92) * p;
    float d1 = snowNoise(q * vec2(0.16, 0.085));
    vec2 q2 = mat2(0.80, -0.60, 0.60, 0.80) * q;
    return d1 + 0.35 * snowNoise(q2 * vec2(0.38, 0.27) + 3.7);
  }
  // Macro snow pillows, wind-ribs & avalanche sluff flutes visible across mid/far mountain faces.
  float snowMacroField(vec2 p) {
    vec2 q = mat2(0.88, 0.47, -0.47, 0.88) * p;
    float a = snowNoise(q * vec2(0.055, 0.018));
    float b = 1.0 - abs(snowNoise(q * vec2(0.12, 0.036) + 5.2) * 2.0 - 1.0);
    return a * 0.65 + b * b * 0.35;
  }
  // Lived-in glacier groomer tracks: overlapping ski & snowboard carve arcs sweeping down the fall line + scraped snow clods (Reels 04, 07, 08).
  float pisteTrackField(vec2 sl, vec2 w) {
    // sl.x = lateral, sl.y = downhill s (scaled by uv * 4.0 in vertex shader).
    float waveA = sin(sl.y * 0.28 + 2.1) * 1.6;
    float waveB = cos(sl.y * 0.19 - 1.4) * 2.3;
    float g1 = 1.0 - smoothstep(0.0, 0.22, abs(fract((sl.x + waveA) * 0.85) - 0.5));
    float g2 = 1.0 - smoothstep(0.0, 0.18, abs(fract((sl.x * 1.18 - waveB) * 0.72 + 0.37) - 0.5));
    float g3 = 1.0 - smoothstep(0.0, 0.15, abs(fract((sl.x * 0.62 + sin(sl.y * 0.41) * 0.9) * 1.35) - 0.5));
    float clods = snowNoise(w * 5.8) * 0.55 + snowNoise(w * 14.5) * 0.45;
    float grooves = max(g1, max(g2 * 0.85, g3 * 0.7));
    return -grooves * 0.55 + grooves * smoothstep(0.58, 0.88, clods) * 0.38 + (clods - 0.5) * 0.16;
  }
  // Old tracks: lines other riders left before the last snowfall, almost filled in. One wandering
  // line per lane of the slope, present on about a quarter of the lanes, starting and ending softly.
  // sl = (lateral, downhill) in metres. Returns 0..1 inside the trough.
  float oldTrack(vec2 sl, float lane, float wave, float key) {
    float i = floor(sl.x / lane);
    float along = sl.y / 190.0 + snowHash(vec3(i, key, 3.0));
    float pick = snowHash(vec3(i, floor(along), key));
    float amp = lane * 0.34;
    float ph = sl.y * wave + pick * 40.0;
    float d = abs(sl.x - (i + 0.5) * lane - amp * sin(ph)) / sqrt(1.0 + (amp * wave * cos(ph)) * (amp * wave * cos(ph)));
    float f = fract(along);
    return (1.0 - smoothstep(0.0, 0.55, d)) * smoothstep(0.0, 0.1, f) * (1.0 - smoothstep(0.9, 1.0, f)) * step(pick, 0.25);
  }
  // Deep powder: the surface height in metres, in slope coordinates so it never moves under the rider.
  // Only round shapes: wide pillows with smaller billows on them. No plates, scarps or chunks, which
  // read as wind crust. The old tracks are nearly snowed in: wide, soft dips.
  // fine (0..1) adds the billows, only worth their cost closer to the eye; close (0..1) the shorter old tracks.
  // oldAmt (0..1) lets the old tracks go near the best run's own line, so that one is never mistaken.
  // dip = how deep in one of the old tracks (0..1): long turns, one line in 80 m, and close by shorter,
  // fainter ones, which stream past and give the eye its speed.
  float powderField(vec2 sl, float fine, float close, float oldAmt, out float dip) {
    vec2 q = mat2(0.80, 0.60, -0.60, 0.80) * sl;
    float h = snowNoise(q * vec2(0.23, 0.31)) * 0.95;
    dip = oldTrack(sl, 21.0, 0.15, 1.0);
    if (fine > 0.0) h += snowNoise(q.yx * vec2(0.83, 0.71) + 7.3) * 0.17 * fine;
    if (close > 0.0) dip = max(dip, oldTrack(sl + vec2(4.0, 0.0), 8.5, 0.21, 5.0) * 0.8 * close);
    dip *= oldAmt;
    return h - dip * 0.09;
  }
  uniform float uStrata;
  ${STRATA_GLSL}
  // How much a face looks east, up and south. The grain of the stone is laid on from those three sides and mixed:
  // laid on from one side only, it is smeared over every face that lies along that side.
  vec3 rockSides(vec3 n) { n *= n; n *= n; return n / (n.x + n.y + n.z); }
  float rockGrain(vec3 p, vec3 side) { return snowNoise(p.zy) * side.x + snowNoise(p.xz) * side.y + snowNoise(p.xy) * side.z; }
  float rockGrit(vec3 p, vec3 side) { return texture2D(uGrain, p.zy).b * side.x + texture2D(uGrain, p.xz).b * side.y + texture2D(uGrain, p.xy).b * side.z - 0.5; }
  vec3 rockTilt(vec3 p, vec3 side) {
    vec2 e = texture2D(uGrain, p.zy).xy - 0.502, u = texture2D(uGrain, p.xz).xy - 0.502, z = texture2D(uGrain, p.xy).xy - 0.502;
    return vec3(0.0, e.y, e.x) * side.x + vec3(u.x, 0.0, u.y) * side.y + vec3(z, 0.0) * side.z;
  }
  // True 3D stratified alpine rock relief (no vertical cliff stretching).
  float rockRelief3D(vec3 rp) {
    float dip = dot(rp.xz, vec2(0.62, 0.78)) * 0.34 + rp.y;
    float strike = dot(rp.xz, vec2(-0.78, 0.62));
    float strata = snowNoise(vec2(dip * 1.05, strike * 0.16));
    float ledges = snowNoise(vec2(dip * 3.4 + strata * 1.8, strike * 0.45));
    float joints = 1.0 - abs(snowNoise(vec2(strike * 0.85 + strata * 0.9, rp.y * 0.38)) * 2.0 - 1.0);
    return strata * 0.38 + ledges * 0.28 + joints * joints * 0.42;
  }
`;

/**
 * Alpine snow & stratified rock material:
 * - corduroy bump masked per vertex (aPiste = 1 groomed, 0 off-piste),
 * - true 3D stratified granite/gneiss cliffs with fracture dihedrals, snow-filled ledges & scree aprons,
 * - deep powder: soft pillows, drifts & macro avalanche fluting from metres to 1.5 km,
 * - blue glacier ice vs warm subsurface scatter in powder,
 * - dual-tier crystal sun glints.
 */
/** How deep a full cut of the trail map is in bottomless powder, metres (GLSL float). Darius, 2026-12-18: three times the old 0.3. */
const TRENCH_POWDER = '0.9';

/** Vertex-stage copy of the trail lookup: the powder patch sinks its vertices into the cut track. */
const TRAIL_VERTEX_GLSL = /* glsl */ `
  uniform sampler2D uTrailMap;
  uniform vec2 uTrailCenter;
  uniform float uTrailSize;
  uniform vec4 uTrailPatch;
  float trailH(vec2 w) {
    vec2 uv = (w - uTrailCenter) / uTrailSize + 0.5;
    vec2 t = textureLod(uTrailMap, uv, 0.0).rg;
    float inside = step(0.0, uv.x) * step(0.0, uv.y) * step(uv.x, 1.0) * step(uv.y, 1.0);
    return (t.g - t.r) * inside;
  }
  ${TRAIL_KERNEL_GLSL}`;

/** So far down a coarse ring is sunk under a finer one, m: under the floor of the deepest ice hall too (75 m under the snow; at 60 the coarse ground cut through its ways). */
const SUNK = 160;
/**
 * The hall the eye is in, in slope coordinates (sMin, sMax, lMin, lMax; none: empty). A coarser ring is taken away over all
 * of it, not only under the finer ones: where it comes up to the snow at their edge it stood across the hall like a curtain.
 */
export const HALL_OPEN = new THREE.Vector4(1, 0, 1, 0);
const HALL_GLSL = /* glsl */ `uniform vec4 uHallOpen;\nbool inHall(vec2 p, float rim) { return p.y > uHallOpen.x - rim && p.y < uHallOpen.y + rim && p.x > uHallOpen.z - rim && p.x < uHallOpen.w + rim; }\n`;
/**
 * The finer rings a coarser one lies under, the size of its own cells, and how to keep it out of the picture where they
 * draw: `deep`, by its vertices, one cell in from the edge so that no sunk triangle reaches past the finer snow (a tunnel's
 * mouth there then opens onto the tunnel, never onto this ring's closed hump; a tile GPU keeps its early depth test), or
 * else pixel by pixel, a cell's width in from the edge, where it dips under the finer snow and closes the gap below it.
 */
export interface UnderRings { rings: readonly DrawnTiles[]; cell: number; deep: boolean }

/** What PowderPatch gives its material: the terrain vertices under the patch, and how finely to split their cells. */
/** Boxes a patch can leave out at a time. */
export const PATCH_CUTS = 3;
const NO_CUTS = Array.from({ length: PATCH_CUTS }, () => new THREE.Vector4());
export interface PatchTable {
  table: THREE.DataTexture; cells: number; sub: number; /** Metres between two fine vertices. */ step: number;
  /** Boxes of it that are not drawn: first and last row, first and last column of fine cells. */
  cuts?: readonly THREE.Vector4[];
}

/**
 * The patch has no vertices of its own: each one is worked out here from the terrain triangle it
 * lies on, (a, b, d) or (b, e, d) of a cell, straight from the table. The names the rest of the
 * shader reads as attributes then mean these values. The near terrain runs the same code with its own
 * attributes (uPatch 0): one shader for both, as every one of them takes the driver seconds on a first visit.
 */
const PATCH_VERTEX_GLSL = /* glsl */ `
  uniform highp sampler2D uPatchTable;
  uniform ivec2 uPatch; // cells across the patch, and fine cells in each; 0: this is the terrain
  uniform vec4 uPatchCut[${PATCH_CUTS}];
  bool patchCut = false; // in a terrain cell that is left out
  vec3 pPosition, pNormal, pColor;
  vec2 pUv, pRelief;
  float pPiste, pRock;
  vec4 patchMix(int k, ivec2 cell, vec2 f) {
    ivec2 at = ivec2(cell.x * 4 + k, cell.y);
    vec4 B = texelFetch(uPatchTable, at + ivec2(4, 0), 0), D = texelFetch(uPatchTable, at + ivec2(0, 1), 0);
    bool first = f.x + f.y <= 1.0;
    vec4 C = texelFetch(uPatchTable, first ? at : at + ivec2(4, 1), 0);
    return first ? C + (D - C) * f.y + (B - C) * f.x : C + (B - C) * (1.0 - f.y) + (D - C) * (1.0 - f.x);
  }
  void patchVertex() {
    if (uPatch.x == 0) {
      pPosition = position; pPiste = aPiste; pNormal = normal; pRock = aRock; pColor = color; pUv = uv; pRelief = aRelief;
      return;
    }
    // (every terrain cell has its own vertices, so that a cell can be left out whole: no triangle hangs between two)
    int row = uPatch.y + 1, own = gl_VertexID / (row * row), at = gl_VertexID % (row * row);
    ivec2 owner = ivec2(own % uPatch.x, own / uPatch.x), g = owner * uPatch.y + ivec2(at % row, at / row);
    ivec2 cell = min(g / uPatch.y, ivec2(uPatch.x - 1));
    vec2 f = vec2(g - cell * uPatch.y) / float(uPatch.y);
    for (int q = 0; q < ${PATCH_CUTS}; q++) {
      vec4 cut = uPatchCut[q];
      vec2 o = vec2(owner) + 0.5;
      if (o.y > cut.x && o.y < cut.y && o.x > cut.z && o.x < cut.w) patchCut = true;
    }
    vec4 p = patchMix(0, cell, f), n = patchMix(1, cell, f), c = patchMix(2, cell, f), r = patchMix(3, cell, f);
    pPosition = p.xyz; pPiste = p.w;
    pNormal = n.xyz; pRock = n.w;
    pColor = c.xyz;
    pUv = r.xy; pRelief = r.zw;
  }
  #define position pPosition
  #define normal pNormal
  #define color pColor
  #define uv pUv
  #define aPiste pPiste
  #define aRock pRock
  #define aRelief pRelief
`;

/**
 * What is read at several points in a row stands in a loop, not written out: the driver takes in every call as a copy of
 * its own, and seconds over it on a first visit (tools/loop/compile.mjs measures them).
 * `patch`: the dense mesh PowderPatch lays over the terrain around the rider. It shades exactly
 * like the terrain but its vertices really sink into the board's track.
 * `holes` (sMin, sMax, lMin, lMax in slope coordinates): pixels inside are not drawn. `under`: see UnderRings.
 */
export function createSnowMaterial(seed: number, holes?: readonly THREE.Vector4[], patch?: PatchTable, under?: UnderRings): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0,
    bumpMap: corduroyTexture(seed),
    bumpScale: 0.65,
    vertexColors: true,
    // (Both sides throw shadows. With its back alone, three's default, a thin wall's shadow began at the far side of
    // it, and the sun shone through under its foot.)
    shadowSide: THREE.DoubleSide,
  });
  const detail = snowDetail;
  const trails = trail !== null;
  const old = best;
  mat.customProgramCacheKey = () => `snow-v37-${detail ? 1 : 0}-${trails ? 1 : 0}-${old ? 1 : 0}${sea ? '-sea' : ''}${holes ? `-m${holes.length}` : ''}${under ? `-under${under.deep ? '-deep' : ''}` : ''}`;
  /** How far apart the track is read, m: never less than the patch's mesh can follow. */
  const trailStep = Math.max(0.12, patch?.step ?? 0);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowSun = { value: SUN_DIR };
    if (holes) {
      shader.uniforms.uSnowHoles = { value: holes };
      shader.defines = { ...(shader.defines ?? {}), SNOW_HOLES: holes.length };
    }
    if (under) Object.assign(shader.uniforms, drawnUniforms(under.rings, under.deep ? under.cell : 0.5, under.cell), { uSinkUnder: { value: under.deep ? SUNK : 0.35 * under.cell }, uHallOpen: { value: HALL_OPEN }, uHallRim: { value: 1.5 * under.cell } });
    const tr = trail;
    if (tr) {
      Object.assign(shader.uniforms, tr);
      shader.defines = { ...(shader.defines ?? {}), SNOW_TRAILS: '' };
    }
    if (old) {
      Object.assign(shader.uniforms, old);
      shader.defines = { ...(shader.defines ?? {}), SNOW_BEST: '' };
    }
    if (sea) {
      Object.assign(shader.uniforms, seaUniforms);
      shader.defines = { ...(shader.defines ?? {}), SNOW_SEA: '', ...seaDefines('vSnowWorld') };
    }
    if (detail) shader.defines = { ...(shader.defines ?? {}), SNOW_DETAIL: '' };
    Object.assign(shader.uniforms, contactUniforms);
    shader.uniforms.uGrain = { value: snowGrain() };
    shader.uniforms.uRipples = { value: snowRipples() };
    shader.uniforms.uWindTime = SKY_LOOK.time;
    shader.uniforms.uCells = { value: snowCells() };
    Object.assign(shader.uniforms, ICE_SKY); // (glacier ice)
    shader.uniforms.uStrata = STRATA_LEVEL;
    const sink = !under && tr !== null;
    if (!under) Object.assign(shader.uniforms, { uPatchTable: { value: patch?.table ?? null }, uPatch: { value: new THREE.Vector2(patch?.cells ?? 0, patch?.sub ?? 0) }, uPatchCut: { value: patch?.cuts ?? NO_CUTS } });
    shader.uniforms.uTrailStep = { value: trailStep };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        'attribute float aPiste;\nattribute float aRock;\nattribute vec2 aRelief;\nattribute vec4 aDye;\n' + (under ? '' : PATCH_VERTEX_GLSL) + '#include <common>\nuniform float uTrailStep;\nvarying float vPack;\nvarying vec4 vDye;\nvarying float vRock;\nvarying vec2 vRelief;\nvarying vec3 vSnowWorld;\nvarying vec3 vWorldGeoN;\nvarying vec2 vSnowSL;\nvarying vec2 vSnowNear;' + (sink ? TRAIL_VERTEX_GLSL : '') +
          (under ? '\nuniform float uSinkUnder;\n' + DRAWN_GLSL + (under.deep ? 'uniform float uHallRim;\n' + HALL_GLSL : '') : ''),
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvPack = aPiste;\nvDye = aDye;\nvRock = aRock;\nvRelief = aRelief;\nvSnowSL = uv * 4.0;\n' +
          // (A side of the mountain lies tens of kilometres across, where a float knows only steps of 8 mm: about a pixel close by,
          // and its slope from pixel to pixel came out as blocky speckle on the snow.)
          `vSnowNear = vec2(vSnowSL.x - ${FACE_STRIP}.0 * floor(vSnowSL.x / ${FACE_STRIP}.0 + 0.5), vSnowSL.y);\n` +
          (under ? `if (underFiner(vSnowSL, uDrawnVertex)${under.deep ? ' || inHall(vSnowSL, uHallRim)' : ''}) transformed.y -= uSinkUnder;\n` : '') +
          (sink
            ? // The trench is real here: full depth around the rider, fading out before the patch ends.
              'float sinkY = 0.0;\nif (uPatch.x > 0) {\nvec2 sinkXZ = (modelMatrix * vec4(transformed, 1.0)).xz;\nsinkY = trailSoft(sinkXZ, uTrailStep).z * mix(' + TRENCH_POWDER + ', 0.05, abs(aPiste)) * (1.0 - clamp(abs(aRock) * 2.5, 0.0, 1.0)) * (1.0 - smoothstep(1.25, 1.75, -aRock)) * (1.0 - smoothstep(uTrailPatch.z, uTrailPatch.w, length(sinkXZ - uTrailPatch.xy)));\ntransformed.y += sinkY;\n}\n'
            : '') +
          'vSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWorldGeoN = normalize(mat3(modelMatrix) * objectNormal);',
      );
    if (!under) shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', 'patchVertex();\n#include <uv_vertex>');
    // The terrain above casts into the sun's shadow map, so a floor sunk below it would read as
    // fully shadowed. Shadows are looked up at the old surface; the trench shades itself (trailShade).
    if (sink) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\n#ifdef USE_SHADOWMAP\nworldPosition.y -= sinkY;\n#endif',
      );
    }
    // (all of the cell's vertices in one point behind the picture's far end: nothing of them is drawn)
    if (!under) shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nif (patchCut) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + NOISE_GLSL + CONTACT_GLSL + TERRAIN_ICE.pars + 'uniform float uTrailStep;\n' + (under && !under.deep ? DRAWN_GLSL + HALL_GLSL : ''))
      .replace(
        '#include <bumpmap_pars_fragment>',
        THREE.ShaderChunk.bumpmap_pars_fragment.replace(/bumpScale \* texture2D/g, 'bumpScale * vPiste * (1.0 - vSmooth) * texture2D'),
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        #ifdef SNOW_HOLES
        for (int hi = 0; hi < SNOW_HOLES; hi++) {
          vec4 ho = uSnowHoles[hi];
          if (vSnowSL.y > ho.x && vSnowSL.y < ho.y && vSnowSL.x > ho.z && vSnowSL.x < ho.w) discard;
        }
        #endif
        ${under && !under.deep ? 'if (underFiner(vSnowSL, uDrawnPixel) || inHall(vSnowSL, 0.0)) discard;' : ''}
        float snowRelief = 0.0; // fine surface height in metres, lit in the normal stage
        float rockAmt = 0.0, rockShare = 0.0; // (rockShare: how much of the light that comes off this pixel comes off its rock. Black rock gives little: half rock, half snow is nearly all snow)
        float rockCrag = 0.5;
        float rockStrata = 0.5;
        float rockCrevice = 0.0;
        float screeAmt = 0.0;
        // The open snow surface, not a tunnel's walls, vault or deep floor (those come dimmed in the
        // vertex colour and turn away from the sky): only the open surface carries board tracks.
        float snowTop = smoothstep(0.55, 0.8, vColor.b) * smoothstep(0.15, 0.45, vWorldGeoN.y);
        // (A hall's floor is too bright for that to tell. What lies or blows on the snow over a roof, boot prints, old ski tracks
        // and the wind's wisps, stays out from under it.)
        float underSky = 1.0 - smoothstep(1.2, 2.0, vRelief.x);
        float iceGlaze = smoothstep(0.78, 0.98, vRelief.y) * (1.0 - vPiste) * clamp(-vRelief.x * 0.45 + 0.45, 0.0, 1.0) * 0.2; // a hint only: it snowed on the ridges too
        #ifndef SNOW_DETAIL
        {
          // The headset has no per-pixel snow relief, and a slope of one flat colour gives the eye
          // nothing to read speed or steepness from. So broad soft drifts are painted into the colour;
          // the powder pillows below give the shapes that stream past close by.
          float dq = length(cameraPosition - vSnowWorld);
          float drift = snowNoise(vSnowWorld.xz * 0.12 + 4.3) - 0.5;
          float shadeQ = drift * 0.10 * (1.0 - smoothstep(140.0, 420.0, dq));
          shadeQ *= 1.0 - vPiste;
          diffuseColor.rgb *= 0.9 + shadeQ * 5.0;
          diffuseColor.b += max(-shadeQ, 0.0) * 0.2; // the hollows lean toward sky blue
        }
        #endif
        // Powder pillows and old tracks, lit by the low sun: the surface is read once here and once a
        // short step toward the sun. Where the snow rises toward the sun this pixel turns away
        // from it and falls into shade (blue); where it drops away, this pixel faces the sun (warm).
        // The change is slow and never reaches full shadow: loose snow lets light through every edge.
        // Same code on desktop and headset, so both show the same snow.
        float softShade = 0.0;
        #ifdef SNOW_BEST
        vec4 bl = bestLine(vSnowSL);
        #endif
        float softLit = 0.0;
        float softDip = 0.0;
        {
          float dc = length(cameraPosition - vSnowWorld);
          // Screen derivatives are read here, outside the branch below: inside it they are undefined
          // at its edge (neighbouring pixels take the other way) and gave a NaN pixel now and then,
          // which the bloom spread into a black frame.
          vec2 wx = dFdx(vSnowWorld.xz), wy = dFdy(vSnowWorld.xz);
          vec2 slx = dFdx(vSnowNear), sly = dFdy(vSnowNear);
          float fadeC = (1.0 - vPiste) * (1.0 - clamp(abs(vRock) * 3.0, 0.0, 1.0)) * (1.0 - smoothstep(60.0, 190.0, dc)) * snowTop * underSky;
          if (fadeC > 0.01) {
            // The step grows with distance so the shadow never gets thinner than a pixel.
            float stepM = 0.35 + dc * 0.006;
            vec2 dW = normalize(uSnowSun.xz) * stepM;
            // The same step in slope coordinates, from how both coordinates change across the screen.
            float det = wx.x * wy.y - wx.y * wy.x;
            vec2 dS = dW;
            if (abs(det) > 1e-12) {
              vec2 ab = vec2(dW.x * wy.y - dW.y * wy.x, wx.x * dW.y - wx.y * dW.x) / det;
              dS = ab.x * slx + ab.y * sly;
              dS *= stepM / max(length(dS), 1e-5);
            }
            float fine = 1.0 - smoothstep(16.0, 42.0, dc), close = 1.0 - smoothstep(35.0, 90.0, dc);
            float oldAmt = 1.0;
            #ifdef SNOW_BEST
            if (bl.w > 0.5) oldAmt = smoothstep(12.0, 30.0, abs(bl.x));
            #endif
            float h0 = 0.0, h1 = 0.0;
            for (int k = 0; k < 2; k++) {
              float dipK, hK = powderField(k == 0 ? vSnowSL : vSnowSL + dS, fine, close, oldAmt, dipK);
              if (k == 0) { h0 = hK; softDip = dipK; } else h1 = hK;
            }
            // How far the sun's ray climbs over one step, on this slope (capped close by, so the pillows still read on a face turned to the sun; further off they were dark spots on a bright slope).
            float ndl = clamp(dot(normalize(vWorldGeoN), uSnowSun), 0.16, mix(0.3, 0.8, smoothstep(12.0, 55.0, dc)));
            float rise = stepM * ndl / sqrt(1.0 - ndl * ndl);
            // Sunlight on the tilted surface relative to the smooth slope: 0 in the lee, 1 unchanged, above 1 facing the sun.
            float rel = 1.0 - (h1 - h0) / rise;
            softShade = smoothstep(0.0, 1.2, 1.0 - rel) * 0.9 * fadeC;
            softLit = smoothstep(0.0, 1.2, rel - 1.0) * fadeC;
            softDip *= fadeC;
          }
        }

        float bestCut = 0.0;
        #ifdef SNOW_BEST
        {
          // The best run's track, lit the same way but readable much further down the hill: past
          // the distance where it would be thinner than a pixel or two it is drawn wider, softly.
          float db = length(cameraPosition - vSnowWorld);
          float hw = max(0.2, db * 0.0032);
          float fadeB = bl.z * (1.0 - clamp(abs(vRock) * 3.0, 0.0, 1.0)) * (1.0 - smoothstep(220.0, 420.0, db)) * snowTop;
          if (fadeB > 0.01 && abs(bl.x) < hw * 3.0) {
            // Blown-in snow fills it unevenly.
            fadeB *= 0.8 + 0.2 * smoothstep(0.25, 0.6, snowNoise(vec2(vSnowSL.y * 0.3, 7.0)));
            float stepB = hw * 0.7;
            // The fall line runs straight down -z with lateral +x, so this is the way across the track.
            float toward = dot(normalize(vec2(1.0, bl.y)), normalize(uSnowSun.xz));
            float x0 = bl.x / hw, x1 = x0 + toward * 0.7;
            float ndl = clamp(dot(normalize(vWorldGeoN), uSnowSun), 0.13, 0.9);
            float rise = stepB * ndl / sqrt(1.0 - ndl * ndl);
            float relB = 1.0 - (bestProfile(x1) - bestProfile(x0)) * hw * mix(0.8, 0.45, vPiste) / rise;
            softShade = max(softShade, smoothstep(0.0, 0.6, 1.0 - relB) * fadeB);
            bestCut = max(-bestProfile(x0), 0.0) * fadeB;
            // Only the rims catch the sun: the packed floor has to stay darker than the snow from every side.
            softLit = max(softLit, clamp((relB - 1.0) * 2.0, 0.0, 1.0) * fadeB) * (1.0 - bestCut);
          }
        }
        #endif

        float sandAmt = 0.0, rockPx = max(length(dFdx(vSnowWorld)), length(dFdy(vSnowWorld)));
        // Frost-shattered scree / talus grit below cliffs and along wind-stripped rocky ribs.
        if (vRock > 0.001 || vRelief.y > 0.72) {
          vec3 rp = vSnowWorld, side = rockSides(vWorldGeoN);
          float dip = dot(rp.xz, vec2(0.62, 0.78)) * 0.34 + rp.y;
          float strike = dot(rp.xz, vec2(-0.78, 0.62));
          // (what runs along the face, whichever way that looks: a face that runs across the strike showed bare streaks)
          float along = abs(dot(vWorldGeoN.xz, vec2(0.62, 0.78))) > abs(dot(vWorldGeoN.xz, vec2(-0.78, 0.62))) ? strike : dot(rp.xz, vec2(0.62, 0.78));
          // (Further off the beds grow with the distance, always a few pixels thick: finer they were hatching, and frayed the snow's edge.)
          float coarse = max(0.0, log2(length(vViewPosition) / 90.0)), octave = exp2(-floor(coarse));
          vec3 beds = rockBeds(vec3(dip, coarse < 1.0 ? strike : along, rp.y) * octave, coarse >= 1.0);
          if (coarse > 0.0) beds = mix(beds, rockBeds(vec3(dip, along, rp.y) * octave * 0.5, true), fract(coarse));
          rockStrata = beds.x;
          float ledges = beds.y, joints = beds.z;
          float micro = 0.5, microFar = smoothstep(90.0, 300.0, length(vViewPosition));
          if (microFar < 1.0) micro = mix(rockGrain(rp * 6.3, side), 0.5, microFar);
          #ifdef SNOW_SEA
          // (from the air the fine ledges are far smaller than a pixel: they give way to beds tens of metres thick)
          float rockFar = smoothstep(500.0, 1800.0, length(cameraPosition - vSnowWorld));
          ledges = mix(ledges, snowNoise(vec2(dip * 0.075, strike * 0.012)), rockFar);
          joints = mix(joints, snowNoise(vec2(strike * 0.03, rp.y * 0.02)), rockFar);
          micro = mix(micro, 0.5, rockFar);
          rockStrata = mix(rockStrata, snowNoise(vec2(dip * 0.02, strike * 0.006)), rockFar);
          #endif
          rockCrag = ledges * 0.42 + joints * joints * 0.36 + micro * 0.22;
          rockCrevice = smoothstep(0.55, 0.92, 1.0 - joints);

          // Snow clings in concave chutes (vRelief.x > 0) and on horizontal strata micro-ledges,
          // while convex rock ribs and steep faces shed down to bare stratified stone.
          float ledgeSnow = smoothstep(0.66, 0.88, ledges) * 0.26 * smoothstep(0.25, 0.68, vWorldGeoN.y);
          float rockSignal = vRock + (rockCrag - 0.48) * 0.62 - ledgeSnow - clamp(vRelief.x, -0.35, 0.45) * 0.24;
          rockAmt = smoothstep(0.34, 0.58, rockSignal);

          // Loose dark scree stones scattered along the snow-rock apron and wind-scoured crests.
          float apron = smoothstep(0.08, 0.48, vRock) * (1.0 - rockAmt) + smoothstep(0.90, 0.995, vRelief.y) * 0.18 * (1.0 - vPiste);
          if (apron > 0.0) screeAmt = smoothstep(0.76, 0.91, snowNoise(rp.xz * 4.2 + rp.y * 1.3) * 0.65 + micro * 0.35) * min(apron, 1.0);

          // (Most of the ground that comes this far is snow after all: what its stone looks like is worked out only where some shows.)
          if (max(rockAmt, screeAmt) > 0.0) {
            // Stratified alpine rock palette: dark wet gneiss in fissures, cold blue-slate, warm iron-stained feldspar & quartz flecks.
            vec3 darkSlate = vec3(0.036, 0.039, 0.047);
            vec3 coldGranite = vec3(0.145, 0.152, 0.168);
            vec3 warmOchre = vec3(0.235, 0.192, 0.156);
            vec3 granite = mix(darkSlate, coldGranite, smoothstep(0.18, 0.78, rockCrag));
            granite = mix(granite, warmOchre, smoothstep(0.48, 0.86, rockStrata) * 0.62);
            granite *= (0.52 + 0.78 * ledges) * (1.0 - 0.38 * rockCrevice);
            granite += vec3(0.06, 0.062, 0.065) * smoothstep(0.78, 0.95, micro) * (1.0 - rockCrevice); // quartz mineral flecks

            // The canyon side's is black volcanic rock: level beds, the same as in its walls (StoneMaterial).
            if (vSnowSL.x > ${SANDY[0].toFixed(1)} && vSnowSL.x < ${SANDY[1].toFixed(1)}) {
              sandAmt = rockAmt;
              float level = rp.y + uStrata + (snowNoise(rp.xz * 0.05) - 0.5) * 1.6;
              vec4 bed = strata(level, rockPx);
              float fineBeds = 0.0;
              if (rockPx < 0.25) fineBeds = (snowNoise(vec2(level * 3.1, strike * 0.05)) * 0.6 + snowNoise(vec2(level * 9.0, strike * 0.11)) * 0.4 - 0.5) * (1.0 - smoothstep(0.06, 0.25, rockPx));
              // (close by the grain of the stone and hollows a hand wide)
              float grit = rockGrit(rp * 0.19, side) * 1.1 + rockGrit(rp * 0.83, side) * 0.8;
              granite = bed.rgb * (1.0 + fineBeds) * (1.0 + grit) * (0.70 + 0.42 * ledges) * (0.86 + 0.3 * micro) * (1.0 - 0.45 * rockCrevice) * (0.82 + 0.22 * bed.a);
              granite = mix(granite, granite * vec3(0.48, 0.48, 0.52), smoothstep(0.60, 0.85, snowNoise(vec2(strike * 0.5, rp.y * 0.05))) * 0.6);
            }
            diffuseColor.rgb = mix(diffuseColor.rgb, granite * 0.92, screeAmt * 0.82);
            diffuseColor.rgb = mix(diffuseColor.rgb, granite, rockAmt);
            rockShare = min(1.0, rockAmt * dot(granite, vec3(0.299, 0.587, 0.114)) / max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 1e-4));
          }
        }
        // Glacier ice (aRock -1..0): serac faces and crevasse walls, the clear ice of render/IceMaterial.
        // Open water (aRock -2..-1, and below -2 how deep it is, 0..1 more): a tarn mirroring the sky,
        // rimmed with ice, turquoise over its shallow shelf and dark blue where it is deep.
        // (the shore wanders a little between the mesh's vertices, so a small tarn is not a polygon;
        // up a tunnel's walls the same wander would run down in streaks)
        float shoreWob = vRock < -0.001 && vRelief.x < 1.2 ? (snowNoise(vSnowWorld.xz * 0.55) * 0.6 + snowNoise(vSnowWorld.xz * 1.9 + 7.3) * 0.4 - 0.5) * 0.7 : 0.0;
        float waterAmt = smoothstep(1.25, 1.75, -vRock + shoreWob);
        // Tunnel ice (ice with aRelief.x 2..3): the ice of a tunnel's walls; the further past 2 the
        // thinner the roof, and the more daylight comes through it.
        float tunnelIce = smoothstep(0.1, 0.55, -vRock) * smoothstep(1.2, 2.0, vRelief.x) * (1.0 - waterAmt);
        float tunnelGlow = clamp(vRelief.x - 2.0, 0.0, 1.0) * tunnelIce;
        iceFrame();
        if (vRock < -0.001) {
          float iceAmt = smoothstep(0.1, 0.55, -vRock + shoreWob) * (1.0 - waterAmt);
          vec3 ip = vSnowWorld;
          // Lying flat it is the ice round a tarn, banded and wind-blown; standing, a glacier's.
          float iceFlat = smoothstep(0.80, 0.92, vWorldGeoN.y) * (1.0 - tunnelIce);
          iceAll = iceAmt * (1.0 - iceFlat);
          if (iceAll > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, terrainIce(tunnelIce, tunnelGlow, vColor.b), iceAll);
          if (iceAmt * iceFlat > 0.0) {
            float bands = snowNoise(vec2(ip.y * 1.4 + snowNoise(ip.xz * 0.12) * 2.2, dot(ip.xz, vec2(0.6, 0.8)) * 0.07));
            vec3 iceCol = mix(vec3(0.20, 0.50, 0.66), vec3(0.58, 0.84, 0.94), bands) * clamp(vColor.b * 1.08, 0.0, 1.0);
            diffuseColor.rgb = mix(diffuseColor.rgb, iceCol, iceAmt * iceFlat);
          }
          float ripple = snowNoise(ip.xz * 0.9 + vec2(ip.x * 0.13, 0.0)) * 0.5 + snowNoise(ip.xz * 2.7) * 0.5;
          float deep = smoothstep(0.0, 1.0, clamp(-vRock - 2.0, 0.0, 1.0));
          vec3 shallowCol = mix(vec3(0.10, 0.38, 0.42), vec3(0.17, 0.52, 0.54), ripple);
          vec3 deepCol = mix(vec3(0.015, 0.06, 0.10), vec3(0.05, 0.15, 0.21), ripple);
          vec3 waterCol = mix(shallowCol, deepCol, deep);
          diffuseColor.rgb = mix(diffuseColor.rgb, waterCol, waterAmt);
          iceGlaze = max(iceGlaze, max(iceAmt, waterAmt));
        }
        // Blue ice tint.
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.89, 0.95, 1.03), iceGlaze * (1.0 - rockAmt) * (1.0 - iceAll) * 0.55);
        // The blue a crew sprays along a kicker's lip and side edges, in the snow itself: colour in the packed grains, a little
        // uneven and soft toward the ramp, sharp where the edge is. It has no light of its own.
        vec2 dyeTo = vDye.xy * ${DYE_SCALE.toFixed(1)} - 1.0; // metres in from the lip and from the sides
        float dyeAt = min(dyeTo.x, dyeTo.y), dyed = 0.0, dyePx = fwidth(dyeAt);
        // (A pixel cut by the edge is worked out at its middle, which can lie past it, in the air: there the ramp was taken for its
        // wall and the wall for the ramp, and the edge was a row of dashes. Which of the two it is, the lie of its triangle tells.)
        vec3 dyeFace = cross(dFdx(vSnowWorld), dFdy(vSnowWorld));
        float dyeEdge = dyeAt + (abs(dyeFace.y) > 0.5 * length(dyeFace) ? dyePx : -dyePx - max(dyeAt, 0.0));
        if (vDye.z > 0.0) {
          float grit = snowNoise(vSnowSL * 9.0);
          dyed = vDye.z * clamp(dyeEdge / max(dyePx, 1e-4) + 0.5, 0.0, 1.0) * (1.0 - smoothstep(DYE_WIDE - 0.05, DYE_WIDE + max(0.03, dyePx), dyeAt + (grit - 0.5) * 0.05));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${dyeRgb()}), dyed * (0.84 + 0.14 * grit));
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        {
          // Physical roughness: velvety powder (0.86), packed corduroy (0.68), wind-glazed ice (0.34), crystalline rock facets (0.56..0.92).
          float snowRough = mix(0.94, 0.68, vPiste);
          snowRough = mix(snowRough, 0.34, iceGlaze);
          float rockRough = mix(0.58, 0.93, rockCrevice * 0.65 + (1.0 - rockCrag) * 0.35);
          roughnessFactor = mix(snowRough, rockRough, max(rockAmt, screeAmt * 0.6));
          roughnessFactor = mix(roughnessFactor, 0.08, waterAmt); // still water: a mirror
          roughnessFactor = mix(roughnessFactor, mix(0.20, 0.7, iceFrost), iceAll); // ice: it mirrors the headlamp where it is clear
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
          // A kicker's side walls and cut face are lit as the flat cuts they are: smoothed over their corners, they looked melted.
          // (worked out from how high the wedge stands: where a wall runs out low, its two triangles to a step lie at different
          // slants, and lit each by its own the wall's end was a row of teeth)
          vec2 wallX = dFdx(vSnowWorld.xz), wallY = dFdy(vSnowWorld.xz);
          vec4 inXY = vec4(dFdx(dyeTo), dFdy(dyeTo)); // (each by itself: at the corner of face and wall the smaller one changes over)
          vec2 inX = dyeTo.x < dyeTo.y ? inXY.xz : inXY.yw;
          vec3 wallFlat = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
          if (dyeEdge < 0.0 && dyeAt > -0.5) {
            float wallDet = wallX.x * wallY.y - wallX.y * wallY.x;
            normal = wallFlat;
            if (abs(wallDet) > 1e-12) {
              vec2 rise = vec2(inX.x * wallY.y - inX.y * wallX.y, inX.y * wallX.x - inX.x * wallY.x) / wallDet * (vDye.w * ${(2 * DYE_RISE).toFixed(1)});
              vec3 ground = normalize(vWorldGeoN);
              normal = normalize((viewMatrix * vec4(ground.xz / max(ground.y, 0.2) - rise, 1.0, 0.0).xzyw).xyz);
            }
            nonPerturbedNormal = normal; // (what the sun is measured by below)
          }
        float trailCut = 0.0;
        float trailShade = 0.0;
        float trailRim = 0.0;
        #ifdef SNOW_TRAILS
        {
          // Which surface carries the track: where the map knows the height of the snow it was cut in
          // (A), only the upward-facing snow at that height (a tube's floor, or the spur's top over it,
          // never both); else, as before, only the open snow surface.
          // (Read at one point of the map, never between a known height and an unknown one.)
          ivec2 trailN = textureSize(uTrailMap, 0);
          float trailA = texelFetch(uTrailMap, clamp(ivec2(((vSnowWorld.xz - uTrailCenter) / uTrailSize + 0.5) * vec2(trailN)), ivec2(0), trailN - 1), 0).a;
          float snowTopT = trailA > 0.5
            ? (1.0 - smoothstep(2.0, 3.5, abs(vSnowWorld.y - uTrailLevel + ${TRAIL_Y0}.0 - trailA))) * smoothstep(0.15, 0.45, vWorldGeoN.y)
            : snowTop * underSky;
          // Board tracks: a trough up to ~90 cm deep in powder, a few cm on corduroy; none in rock or water, nor on walls and ceilings.
          float dry = (1.0 - rockAmt) * (1.0 - waterAmt) * (1.0 - iceAll); // (no trench in hard ice)
          float depthM = mix(${TRENCH_POWDER}, 0.05, vPiste) * dry * snowTopT;
          // (Read a few centimetres beside itself, this way and that as the grain of the snow goes: the
          // map is far too coarse for the ragged edge a board breaks into powder. Gone in the distance, as the grain is.)
          // (On a steep wall a step across the map is several down the wall: all that is read over the ground counts less by as much.)
          float level = clamp(vWorldGeoN.y, 0.0, 1.0);
          vec2 trailAt = vSnowWorld.xz + (texture2D(uGrain, vSnowWorld.xz / 1.3).xy - 0.502) * 0.22 * level;
          vec2 t0 = trailT(trailAt);
          vec3 soft = trailSoft(trailAt, uTrailStep);
          float h0 = soft.z;
          normal = normalize(normal - (viewMatrix * vec4(soft.x, 0.0, soft.y, 0.0)).xyz * depthM * level);
          trailCut = max(-h0, 0.0) * mix(1.0, 0.4, vPiste) * dry * snowTopT;
          // The low sun cannot reach the trench floor behind its sunward wall: two reads toward the
          // sun tell how far the snow there stands above the ray.
          vec2 sunXZ = uSnowSun.xz / max(length(uSnowSun.xz), 1e-3);
          float sunRise = uSnowSun.y / max(length(uSnowSun.xz), 1e-3);
          // (and a wall that faces the sun falls away under its ray)
          sunRise += max(0.0, dot(vWorldGeoN.xz, sunXZ)) / max(level, 0.1) * (1.0 - smoothstep(0.5, 0.8, level));
          float wall = max((trailH(vSnowWorld.xz + sunXZ * 0.2) - h0) * depthM - sunRise * 0.2, (trailH(vSnowWorld.xz + sunXZ * 0.4) - h0) * depthM - sunRise * 0.4);
          trailShade = smoothstep(-0.04, 0.28, wall) * dry * snowTopT;
          // What a turn throws out lies beside the track in crumbs, thick at the rim and ever fewer away
          // from it; the rim itself is heaped of them. The planed floor of the track is smooth.
          float rimT = smoothstep(0.02, 0.22, h0), lies = max(t0.y, rimT * 0.8);
          if (lies > 0.01) {
            // Each size of crumb goes flat before it is smaller than a pixel (seen from low that is a few
            // metres away): its slope, taken from pixel to pixel, would turn into a flicker of dots.
            float px = max(length(dFdx(vSnowWorld.xz)), length(dFdy(vSnowWorld.xz)));
            float nearT = 1.0 - smoothstep(0.03, 0.075, px), fineT = 1.0 - smoothstep(0.012, 0.03, px);
            float clump = snowNoise(vSnowWorld.xz * 8.0) * 0.55 + mix(0.5, snowNoise(vSnowWorld.xz * 19.0 + 3.7), fineT) * 0.45;
            float open = snowTopT * dry * (1.0 - vSmooth);
            float heap = max(0.0, clump - 0.72 + 0.5 * lies), crumb = min(1.0, heap * 3.5); // (round on top, not a plate)
            snowRelief += heap * 0.3 * open * nearT;
            // (Broken snow is loose and full of edges: brighter than the skin of the slope, dark in the gaps between.)
            trailRim = max(rimT, t0.y * mix(0.55, crumb, nearT)) * open;
            diffuseColor.rgb *= 1.0 - 0.2 * lies * (1.0 - crumb) * open * nearT;
          }
          snowRelief *= 1.0 - min(1.0, trailCut * 3.0);
          // The base leaves fine streaks lengthwise on the floor it planes. They follow lines of even
          // depth, which run along the track wherever it turns, so no direction has to be kept anywhere.
          if (h0 < -0.03) {
            float even = 1.0 - smoothstep(5.0, 14.0, length(soft.xy) / -h0);
            float px = max(length(dFdx(vSnowWorld.xz)), length(dFdy(vSnowWorld.xz)));
            float lane = log(-h0) * 14.0 + snowNoise(vSnowWorld.xz * 0.9) * 2.0;
            snowRelief += snowNoise(vec2(lane, 3.5)) * 0.012 * even * dry * snowTopT * (1.0 - smoothstep(0.008, 0.025, px));
          }
        }
        #endif
        #ifdef USE_BUMPMAP
        normal = perturbNormalArb(-vViewPosition, normal, vec2(dFdx(snowRelief), dFdy(snowRelief)), faceDirection);
        #endif
        // Wind ripples: in patches, on ridges and open snow more than in hollows, with smooth snow
        // between them; never in a track, where the board has planed them off, nor under what it threw out.
        // The wind comes aslant up the slope on every side of the mountain, so the crests lie across
        // the way down: laid out in slope coordinates, and their tilt turned into the world's.
        vec2 windTilt = vec2(0.0);
        {
          float rd = length(cameraPosition - vSnowWorld);
          vec2 rwx = dFdx(vSnowWorld.xz), rwy = dFdy(vSnowWorld.xz), rsx = dFdx(vSnowNear), rsy = dFdy(vSnowNear);
          float rdet = rwx.x * rwy.y - rwx.y * rwy.x;
          float bare = (1.0 - vPiste) * (1.0 - vSmooth) * (1.0 - rockAmt) * (1.0 - waterAmt) * (1.0 - min(1.0, trailCut * 5.0)) * (1.0 - trailRim) * (1.0 - smoothstep(70.0, 220.0, rd));
          if (bare > 0.01 && abs(rdet) > 1e-12) {
            float reach = snowNoise(vSnowSL * vec2(0.07, 0.045) + 11.0) * 0.75 + snowNoise(vSnowSL.yx * 0.21 + 2.0) * 0.25 - clamp(vRelief.x, -1.0, 1.0) * 0.12;
            vec2 at = vSnowSL;
            #ifdef SNOW_DETAIL
            // The snow gave way here and there: crests bend, draw together and spread, so no tile shows its repeat.
            vec3 gave = vec3(snowNoise(vSnowSL * 0.31 + 5.0), snowNoise(vSnowSL * 0.37 + 29.0), snowNoise(vSnowSL * vec2(0.42, 0.6) + 53.0));
            at += gave.xy * 0.75;
            #endif
            vec2 r = rippleTilt(at, WIND, 5.4) * 0.36;
            #ifdef SNOW_DETAIL
            // The small ones lie in groups, and not right before the eye, where they would be all one sees.
            r *= 0.35 + 0.65 * smoothstep(0.2, 0.65, gave.z);
            r += rippleTilt(at, vec2(0.21, -0.978), 2.1) * 0.34 * smoothstep(0.35, 0.8, gave.z) * smoothstep(2.0, 7.0, rd) * (1.0 - smoothstep(10.0, 30.0, rd));
            #endif
            float a = dot(r, rsx), b = dot(r, rsy);
            windTilt = vec2(a * rwy.y - b * rwx.y, b * rwx.x - a * rwy.x) / rdet * smoothstep(0.47, 0.72, reach) * bare;
            windTilt /= 1.0 + length(windTilt) * 3.0; // (never steeper than snow lies)
          }
        }
        #ifndef SNOW_DETAIL
        {
          // The light profile's share of the grain below, in two reads: the small one only close by, as
          // further off its repeats stood in rows, like cloth; there the wide one, turned against it.
          float dg = length(cameraPosition - vSnowWorld);
          vec2 g = (texture2D(uGrain, vSnowWorld.xz / 2.3).xy - 0.502) * (1.0 - smoothstep(12.0, 50.0, dg));
          vec2 g3 = texture2D(uGrain, mat2(0.94, -0.34, 0.34, 0.94) * vSnowWorld.xz / 23.0).xy - 0.502;
          g += vec2(0.94 * g3.x - 0.34 * g3.y, 0.34 * g3.x + 0.94 * g3.y) * 0.66 * (1.0 - smoothstep(300.0, 900.0, dg));
          float loose = (1.0 - 0.65 * vPiste) * (1.0 - vSmooth) * (1.0 - rockAmt) * (1.0 - waterAmt) * (1.0 - 0.6 * trailCut);
          g = g * 0.3 * loose + windTilt;
          vec3 gw = vec3(g.x, 0.0, g.y);
          if (rockAmt > 0.01 && dg < 120.0) gw += rockTilt(vSnowWorld / 3.1, rockSides(vWorldGeoN)) * 1.2 * rockAmt * (1.0 - smoothstep(50.0, 120.0, dg));
          normal = normalize(normal - (viewMatrix * vec4(gw, 0.0)).xyz);
        }
        #endif
        #ifdef SNOW_DETAIL
        {
          vec2 w = vSnowWorld.xz;
          float camD = length(cameraPosition - vSnowWorld);
          float snowMask = 1.0 - rockAmt;

          // 1. Loose powder grain at three sizes, even in every direction: crumbs of snow at the feet, soft unevenness across the slope. The two larger ones
          // are turned against each other so the repeats never line up.
          float loose = (1.0 - vPiste) * (1.0 - vSmooth) * snowMask;
          vec3 gw = vec3(windTilt.x, 0.0, windTilt.y);
          {
            vec2 wa = mat2(0.80, 0.60, -0.60, 0.80) * w, wb = mat2(0.94, -0.34, 0.34, 0.94) * w;
            vec2 g1 = texture2D(uGrain, w / 0.7).xy - 0.502, g2 = texture2D(uGrain, wa / 3.7).xy - 0.502, g3 = texture2D(uGrain, wb / 23.0).xy - 0.502;
            g2 = vec2(0.80 * g2.x + 0.60 * g2.y, -0.60 * g2.x + 0.80 * g2.y); // (back into world axes)
            g3 = vec2(0.94 * g3.x - 0.34 * g3.y, 0.34 * g3.x + 0.94 * g3.y);
            vec2 g = g1 * 0.21 * (1.0 - smoothstep(6.0, 22.0, camD)) + g2 * 0.15 + g3 * 0.20 * (1.0 - smoothstep(300.0, 900.0, camD));
            gw += vec3(g.x, 0.0, g.y) * (loose + 0.35 * vPiste * snowMask) * (1.0 - 0.6 * trailCut);
          }

          // 1b. Crisscrossing ski/board carve grooves & crumbly snow clods on groomed pistes (0..52 m).
          float fadePiste = vPiste * (1.0 - vSmooth) * snowMask * (1.0 - smoothstep(14.0, 52.0, camD));
          if (fadePiste > 0.01) {
            float ep = 0.06;
            vec2 g = vec2(0.0);
            for (int k = 0; k < 3; k++) { vec2 o = vec2(k == 1, k == 2); g += pisteTrackField(vSnowSL + o * ep * 0.25, w + o * ep) * (k == 0 ? vec2(-1.0) : o); }
            gw += vec3(g.x, 0.0, g.y) / ep * 0.075 * fadePiste;
          }

          // 2. Mid-scale soft snow dunes (0..480 m).
          float fadeMid = snowMask * (1.0 - smoothstep(160.0, 480.0, camD));
          if (fadeMid > 0.005) {
            float e2 = 0.42;
            vec2 g = vec2(0.0);
            for (int k = 0; k < 3; k++) { vec2 o = vec2(k == 1, k == 2); g += snowDriftField(w + o * e2) * (k == 0 ? vec2(-1.0) : o); }
            float strength = mix(0.2, 0.06, vPiste);
            gw += vec3(g.x, 0.0, g.y) / e2 * strength * fadeMid;
          }

          // 3. Macro snow pillows & avalanche sluff fluting on mid/far mountain faces (25..1700 m).
          float fadeFar = snowMask * (1.0 - vPiste) * smoothstep(18.0, 95.0, camD) * (1.0 - smoothstep(900.0, 1800.0, camD));
          if (fadeFar > 0.005) {
            float e3 = 2.4;
            vec2 g = vec2(0.0);
            for (int k = 0; k < 3; k++) { vec2 o = vec2(k == 1, k == 2); g += snowMacroField(w + o * e3) * (k == 0 ? vec2(-1.0) : o); }
            gw += vec3(g.x, 0.0, g.y) / e3 * 0.75 * fadeFar;
          }

          // 4. True 3D chiseled rock relief on cliffs & outcrops (never stretches vertically, visible near & mid-far).
          float rockFade = max(rockAmt, screeAmt * 0.5) * (1.0 - smoothstep(180.0, 650.0, camD));
          if (rockFade > 0.005) {
            float er = mix(0.14, 0.65, smoothstep(20.0, 260.0, camD));
            vec3 rp = vSnowWorld, side = rockSides(vWorldGeoN);
            vec3 rg = vec3(0.0);
            for (int k = 0; k < 4; k++) { vec3 o = vec3(k == 1, k == 2, k == 3); rg += rockRelief3D(rp + o * er) * (k == 0 ? vec3(-1.0) : o); }
            rg = rg / er + rockTilt(rp / 1.3, side) * 1.1 + rockTilt(rp / 5.9, side) * 1.3;
            // Project gradient onto the surface tangent plane so steep rock faces get crisp 3D ledges & dihedrals.
            rg -= vWorldGeoN * dot(rg, vWorldGeoN);
            gw += rg * 0.85 * rockFade;
          }

          normal = normalize(normal - (viewMatrix * vec4(gw, 0.0)).xyz);
        }
        #endif
        if (iceAll > 0.001) normal = normalize(mix(normal, nonPerturbedNormal - (viewMatrix * vec4(iceTilt, 0.0)).xyz * 0.22, iceAll)); // (ice has its own cups, not the snow's grain)`,
      )
      .replace(
        // No sunlight inside a tunnel. The sun's shadow map cannot be trusted there: it holds the
        // tunnel's own roof (the terrain's back faces) at the ceiling's very depth, so patches of
        // the ceiling came out sunlit (white shards, like holes in the wall), and on a headset the
        // ground casts no shadow at all. The sky's soft light and the headlamp still reach in. (Cut
        // by how far in from the mouths a point is, aRelief.y < 0: not by the ice, which reaches out
        // over the rounded rims, open to the sky, where cutting the sun left dark jagged patches.)
        '#include <lights_fragment_begin>',
        THREE.ShaderChunk.lights_fragment_begin.replace(
          'getDirectionalLightInfo( directionalLight, directLight );',
          'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= 1.0 - smoothstep(0.1, 0.6, -vRelief.y);\n' +
          // (Nor down in a track on a slope turned away from the sun: its wall may face the sun, the snow round it is in the way.)
          '\t\tfloat sunOn = dot(nonPerturbedNormal, directLight.direction);\n' +
          '\t\tdirectLight.color *= 1.0 - min(1.0, trailCut * 4.0) * (1.0 - smoothstep(0.0, 0.14, sunOn));\n' +
          // (Nor on the small shapes of such a slope, grain and ripples: each stands in the shade of the next. Lit all the
          // same they were harsh speckles on the dark snow, and the shadow map's own steps showed on them as fine lines.)
          '\t\tdirectLight.color *= smoothstep(-0.02, 0.2, sunOn);',
        ),
      )
      // (The sky's light only: the sun's shadow is the shadow map's.)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= contactSky(vSnowWorld, normalize(vWorldGeoN));')
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          vec3 V = normalize(cameraPosition - vSnowWorld);
          vec3 Nw = inverseTransformDirection(normal, viewMatrix);
          // Clamped at 1 too: looking straight along the normal the dot comes out a hair above 1, and
          // pow(1.0 - ndv, 3.2) of that tiny negative number is NaN (one pixel, then a black frame).
          float ndv = dot(Nw, V);
          // (A track's rim is tilted by its map, not by the mesh: its light can face away from an eye that still sees it.
          // All of that counted as seen edge-on and shone as one flat grey plate, so it keeps to half of what the mesh shows.)
          float seen = 0.5 * dot(normalize(vWorldGeoN), V), bent = ndv - seen;
          ndv = clamp(mix(ndv, 0.5 * (ndv + seen + sqrt(bent * bent + 0.02)), max(trailRim, min(1.0, trailCut * 4.0))), 0.0, 1.0);
          vec2 gwx = dFdx(vSnowWorld.xz), gwy = dFdy(vSnowWorld.xz);
          // How much direct sun reaches this pixel (falls to 0 in cast shadows).
          float sunlit = smoothstep(0.01, 0.12, dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114)));
          // Powder pillows and old tracks: the side away from the sun goes softly blue (and loses
          // the sun's glow and glitter below); faces turned to the sun get a warm lift.
          float softS = softShade * (1.0 - min(1.0, trailCut * 3.0)) * (1.0 - rockAmt);
          outgoingLight *= mix(vec3(1.0), vec3(0.62, 0.68, 0.80), softS * sunlit * 0.85);
          outgoingLight *= 1.0 + vec3(0.30, 0.24, 0.15) * softLit * sunlit * (1.0 - rockAmt);
          // (An old track running toward the sun has no shaded side: its floor alone tells it, a touch cooler.)
          outgoingLight *= mix(vec3(1.0), vec3(0.70, 0.78, 0.92), softDip * (1.0 - min(1.0, trailCut * 3.0)));
          sunlit *= 1.0 - softS;
          // Shade: cool the ambient-only snow toward crisp alpine sky blue, lift grazing edges (subsurface).
          outgoingLight *= mix(vec3(0.94, 0.97, 1.04), vec3(1.0), sunlit);
          // Snow is white: in shade the blue sky would dye it saturated blue. Pull shade toward its own
          // brightness with only a faint cool tint (sunlit snow keeps the warm low sun).
          float shadeLum = dot(outgoingLight, vec3(0.299, 0.587, 0.114));
          outgoingLight = mix(outgoingLight, shadeLum * vec3(0.95, 0.99, 1.06), (1.0 - sunlit) * 0.78 * (1.0 - dyed) * (1.0 - rockShare) * (1.0 - waterAmt));
          // Black rock in the shade is lit by the snow round it. (Only the rock's own light, and by the sun on the rock alone: taken
          // from the two mixed, the edge of the snow had a bright blue fringe in the shade and a dark outline in the sun.)
          if (sandAmt > 0.0) outgoingLight *= mix(vec3(1.0), vec3(2.9, 2.75, 2.6), rockShare * (1.0 - smoothstep(0.01, 0.12, dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114)) * rockShare / sandAmt)));
          float fres = pow(1.0 - ndv, 4.0);
          outgoingLight += vec3(0.07, 0.085, 0.11) * fres * (1.0 - 0.5 * sunlit) * (1.0 - rockAmt * 0.7);
          // Glacier ice: lit through and mirroring, in place of the snow's light.${TERRAIN_ICE.light}
          // Daylight that falls on it from an opening near by (a hall's mouths): what the mesh's colour has over white.
          #if NUM_HEMI_LIGHTS > 0
          outgoingLight += max(vColor.rgb - 1.0, vec3(0.0)) * hemisphereLights[0].skyColor;
          #endif
          // Open water mirrors the sky, more so the flatter you look across it (Fresnel).
          outgoingLight = mix(outgoingLight, vec3(0.46, 0.62, 0.78), waterAmt * (0.1 + 0.65 * pow(1.0 - ndv, 3.0)));
          // Fluffy powder: light scatters inside the top layer, glowing warm gold toward the low sun
          // with a soft velvet rim at grazing angles (corduroy and bare rock stay crisp).
          float fluff = (1.0 - vPiste) * (1.0 - rockAmt) * (1.0 - iceGlaze * 0.65);
          outgoingLight *= mix(vec3(1.0), vec3(0.97, 1.0, 1.08), fluff); // fresh snow is white, not cream
          float toSun = pow(max(dot(-V, uSnowSun), 0.0), 3.0);
          outgoingLight += vec3(1.0, 0.74, 0.42) * toSun * sunlit * (0.09 + 0.23 * fluff) * (0.35 + 0.65 * (1.0 - ndv));
          outgoingLight += vec3(0.09, 0.105, 0.13) * fluff * pow(1.0 - ndv, 2.0) * sunlit;
          // The floor of the best run's old track: packed, a little bluer, so it also reads in shade.
          outgoingLight *= mix(vec3(1.0), vec3(0.20, 0.35, 0.74), bestCut * (1.0 - rockAmt));
          outgoingLight *= 1.0 + 0.16 * trailRim;
          // Inside a board track groove: compacted, sky-occluded cool snow.
          outgoingLight *= mix(vec3(1.0), vec3(0.80, 0.86, 0.96), trailCut);
          outgoingLight *= mix(vec3(1.0), vec3(0.74, 0.81, 0.95), trailShade * sunlit);
          // ...but a snow trench is never dark: the sunlit wall opposite throws warm light back into the shade.
          outgoingLight += reflectedLight.indirectDiffuse * vec3(1.0, 0.76, 0.5) * trailCut * (1.0 - sunlit * (1.0 - trailShade));
          // Glacier ice catches a crisp specular rim. Snow does not: a hard rim is what crust looks like.
          float windward = iceGlaze * (1.0 - rockAmt) * (1.0 - iceAll);
          outgoingLight *= mix(vec3(1.0), vec3(0.93, 0.97, 1.04), windward * 0.85);
          outgoingLight += vec3(0.12, 0.145, 0.18) * windward * pow(1.0 - ndv, 3.2) * sunlit;

          // Snow wind: in gusts, fine snow runs over the ground in long, winding wisps. It lies as a pale
          // veil over the snow's own shapes, takes the light of the place it passes, and is thickest seen flat.
          float driftD = length(cameraPosition - vSnowWorld);
          float driftOn = (1.0 - rockAmt) * (1.0 - waterAmt) * snowTop * underSky * (1.0 - smoothstep(60.0, 190.0, driftD));
          if (driftOn > 0.01) {
            vec2 wp = vec2(dot(vSnowSL, WIND), WIND.x * vSnowSL.y - WIND.y * vSnowSL.x);
            float gust = smoothstep(0.38, 0.66, snowNoise(vec2((wp.x - uWindTime * 6.0) / 38.0, wp.y / 21.0)));
            if (gust > 0.01) {
              wp.y += 0.45 * sin(wp.x * 0.31 - uWindTime * 1.1) + 0.2 * sin(wp.x * 0.83 - uWindTime * 2.3 + wp.y * 0.4);
              float wisp = texture2D(uGrain, vec2((wp.x - uWindTime * 9.0) / 13.0, wp.y / 3.4)).z * 0.55 + texture2D(uGrain, vec2((wp.x - uWindTime * 12.0) / 8.0, wp.y / 2.1 + 0.37)).z * 0.45;
              float veil = smoothstep(0.48, 0.64, wisp) * gust * driftOn * mix(0.22, 0.5, pow(1.0 - ndv, 2.0)) * (1.0 - 0.8 * dyed); // (thin over a lip's blue: seen flat it broke the line into pieces)
              // (In the shade as white as the snow it runs over: the sky's own light made it blue patches.)
              vec3 airy = reflectedLight.indirectDiffuse * 1.75;
              airy = mix(airy, dot(airy, vec3(0.299, 0.587, 0.114)) * vec3(0.95, 0.99, 1.06), 0.78);
              #if NUM_DIR_LIGHTS > 0
              airy += mix(directLight.color, vec3(dot(directLight.color, vec3(0.299, 0.587, 0.114))), 0.4) * (0.32 + 0.45 * toSun); // (against the light it glows; the sun with its shadows, as it reached this pixel)
              #endif
              outgoingLight = mix(outgoingLight, airy, veil);
            }
          }

          // Snow crystals catching the sun: points a pixel wide that flash as the eye moves past.
          float glow = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
          float lookOn = (1.0 - rockAmt) * (1.0 - waterAmt) * (1.0 - 0.7 * trailCut) * (1.0 - trailShade) * (1.0 - softS);
          if (glow * lookOn > 0.01) {
            vec3 H = normalize(uSnowSun + V);
            // One crystal per cell; the cells double in size with distance, so as many show on every metre of screen.
            float wide = log2(max(length(gwx), 1e-4) * 26.0 + 0.03), level = floor(wide), into = wide - level;
            float g = 0.0;
            for (int k = 0; k < 2; k++) g += crystal(vSnowWorld.xz, gwx, gwy, exp2(level + float(k)), H) * (k == 0 ? 1.0 - into : 1.0);
            float lobe = 0.12 + pow(max(dot(Nw, H), 0.0), 5.0);
            outgoingLight += vec3(1.0, 0.95, 0.88) * min(g, 1.0) * lobe * lookOn * min(glow * 9.0, 5.0) * (1.0 - smoothstep(60.0, 140.0, length(cameraPosition - vSnowWorld)));
          }
        }
        #ifdef SNOW_SEA
        // The mountain's foot goes soft into the clouds lying round it.
        vec2 seaP = vSnowWorld.xz + uSeaFrom;
        float seaRag = snowNoise(seaP * 0.0021) * 220.0 + snowNoise(seaP * 0.0083) * 80.0;
        outgoingLight = mix(uSeaHaze * 1.02, outgoingLight, smoothstep(-10.0, 200.0, vSnowWorld.y - uSeaY + 0.375 * seaRag - 55.0));
        #endif
        #include <opaque_fragment>`,
      );
  };
  return mat;
}
