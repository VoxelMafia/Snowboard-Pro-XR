import { css, type Board } from '../progress/Ladder';
import { OUTFIT, BOARD_DECKS } from './OutfitColors';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { fabric } from './Fabric';
import { ellipse, Loft, profile } from './Loft';
import { MeshBatch } from './MeshBatch';
import { SNOWED_GLSL, snowedUniforms } from './SnowedOn';

const hasDOM = typeof document !== 'undefined';

/** Bataleon Tornado 164W measured planform dimensions, in metres. */
export const BOARD_LENGTH = 1.64;
export const BOARD_WAIST = 0.272;
export const BOARD_TIP_WIDTH = 0.32;
export const BOARD_EFFECTIVE_EDGE = 1.2455;
const WAIST = BOARD_WAIST;
const TIP_WIDTH = BOARD_TIP_WIDTH;
const THICK = 0.016;
/** Contact points of the effective edge from the centre, m. */
const CONTACT = BOARD_EFFECTIVE_EDGE / 2;
/** Binding stance: half-width and duck angles (front, back) in radians. */
export const STANCE_HALF = 0.295;
const ANGLE_FRONT = (15 * Math.PI) / 180;
const ANGLE_BACK = (-6 * Math.PI) / 180;

/** Measured planform interpolation for the Tornado 164W, in board-space metres. */
function boardWidthAt(x: number): number {
  const ax = Math.abs(x), half = BOARD_LENGTH / 2;
  if (ax <= CONTACT) {
    const u = ax / CONTACT;
    const radius = 7.3 + 2 * u * u;
    return WAIST + 2 * (radius - Math.sqrt(radius * radius - ax * ax));
  }
  const widest = half - 0.1;
  if (ax <= widest) {
    const t = (ax - CONTACT) / (widest - CONTACT);
    const smooth = t * t * (3 - 2 * t);
    const edgeWidth = WAIST + 2 * (9.3 - Math.sqrt(9.3 * 9.3 - CONTACT * CONTACT));
    return edgeWidth + (TIP_WIDTH - edgeWidth) * smooth;
  }
  const u = (ax - widest) / (half - widest);
  return TIP_WIDTH * Math.sqrt(Math.max(0, 1 - u * u));
}

/**
 * Topsheet: clean high-gloss deck in the colour OUTFIT.board picks (black by default, or white), a thin
 * neon pinstripe inset from the outline that echoes the glowing sidewall, and the stance marks. Real
 * decks are a lacquered (clear-coated) sheet with the graphic printed under it; the shine comes from
 * the material's clearcoat, the painted soft sheen band only helps it read without an env map.
 */
function topsheetTexture(): THREE.Texture | null {
  if (!hasDOM) return null;
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 192;
  paintTopsheet(c, { edge: OUTFIT.boardEdge, deck: BOARD_DECKS[OUTFIT.board] });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function paintTopsheet(c: HTMLCanvasElement, { edge, deck }: Board): void {
  const W = c.width, H = c.height, g = c.getContext('2d')!;
  g.fillStyle = deck.top;
  g.fillRect(0, 0, W, H);
  // A soft diagonal sheen band, as a gloss sheet catches the sky.
  const sheen = g.createLinearGradient(0, 0, W, H);
  sheen.addColorStop(0, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.46, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.52, deck.sheen);
  sheen.addColorStop(0.58, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = sheen;
  g.fillRect(0, 0, W, H);
  // Neon pinstripe 1.5 cm in from the outline, all the way round.
  const inset = 0.015;
  const across = (u: number, side: number): number => {
    const z = (0.5 - u) * BOARD_LENGTH;
    const half = Math.max(0, boardWidthAt(z) / 2 - inset);
    return (0.5 + side * half / TIP_WIDTH) * H;
  };
  const u0 = inset / BOARD_LENGTH + 0.004, u1 = 1 - u0;
  g.strokeStyle = css(edge);
  g.lineWidth = 2.5;
  g.shadowColor = css(edge);
  g.shadowBlur = 6;
  g.beginPath();
  for (let i = 0; i <= 200; i++) { const u = u0 + (u1 - u0) * i / 200; const y = across(u, -1); if (i === 0) g.moveTo(u * W, y); else g.lineTo(u * W, y); }
  for (let i = 200; i >= 0; i--) { const u = u0 + (u1 - u0) * i / 200; g.lineTo(u * W, across(u, 1)); }
  g.closePath();
  g.stroke();
  g.shadowBlur = 0;
  // Stance reference marks.
  g.fillStyle = deck.marks;
  for (const u of [0.5 - STANCE_HALF / BOARD_LENGTH, 0.5 + STANCE_HALF / BOARD_LENGTH]) {
    for (let d = -3; d <= 3; d++) g.fillRect(W * u + d * 9 - 1, H - 22, 2, d === 0 ? 12 : 6);
  }
}

/**
 * Neon sidewall, one material for every board in the world. By day it is plain neon-green paint; it
 * glows only in the dark, building up through sundown and fading again at sunrise (setBoardGlow).
 */
const SIDEWALL = new THREE.MeshStandardMaterial({ color: OUTFIT.boardEdge, emissive: OUTFIT.boardEdge, emissiveIntensity: 0, metalness: 0.2, roughness: 0.35 });

/**
 * The night glow itself: a neon tube round the whole outline at the sidewall, unlit and not tone
 * mapped, so it reads as pure neon from the chase camera and in the headset alike (no bloom there),
 * fading in with the dark. A 1 cm sidewall alone is a hairline from a few metres away.
 */
const GLOW = new THREE.MeshBasicMaterial({ color: OUTFIT.boardEdge, toneMapped: false, transparent: true, opacity: 0, depthWrite: false });
const BRIGHT = 2.2; // over 1: bloom picks it up on desktop
/** The player's board's own colour, before its glow. */
const NEON = GLOW.color.clone();
GLOW.color.multiplyScalar(BRIGHT);

function glowRim(deckHeight: (x: number, z: number) => number): THREE.Mesh {
  const half = BOARD_LENGTH / 2, pts: THREE.Vector3[] = [], N = 72;
  const out = 0.004, y = THICK * 0.5;
  for (let i = 0; i < N; i++) { const z = -half + 0.004 + (i / N) * (BOARD_LENGTH - 0.008); const x = -(boardWidthAt(z) / 2 + out); pts.push(new THREE.Vector3(x, y + deckHeight(x, z), z)); }
  for (let i = N; i > 0; i--) { const z = -half + 0.004 + (i / N) * (BOARD_LENGTH - 0.008); const x = boardWidthAt(z) / 2 + out; pts.push(new THREE.Vector3(x, y + deckHeight(x, z), z)); }
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 288, 0.0075, 6, true);
  const m = new THREE.Mesh(tube, GLOW);
  m.visible = false;
  m.renderOrder = 2;
  GLOW_MESHES.push(m);
  return m;
}
/** The night glow, 0..1, read by every board drawn elsewhere (the crew's shader). */
export const NIGHT_GLOW = { value: 0 };
/** The rider's own board: the night glow, and the flow on top of it. */
const OWN_GLOW = { value: 0 };
const GLOW_MESHES: THREE.Mesh[] = [];

/** Neon underglow: a tight bright haze hugging the base, travelling with the board in the air too. */
const UNDER = new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color(OUTFIT.boardEdge) }, uGlow: OWN_GLOW },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform vec3 uColor; uniform float uGlow; varying vec2 vUv;
    void main() { vec2 d = (vUv - 0.5) * 2.0; float a = pow(max(0.0, 1.0 - length(d * vec2(1.0, 0.92))), 1.6) * uGlow * 1.3; gl_FragColor = vec4(uColor * a, 1.0); }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
});
export function underGlowGeometry(): THREE.PlaneGeometry {
  const g = new THREE.PlaneGeometry(0.62, BOARD_LENGTH + 0.35);
  g.rotateX(-Math.PI / 2);
  return g;
}
function underGlow(): THREE.Mesh {
  const m = new THREE.Mesh(underGlowGeometry(), UNDER);
  m.position.y = -0.025;
  m.renderOrder = 1;
  m.visible = false;
  m.userData['noBake'] = true; // the crew draws its own, instanced, in each rider's colour
  GLOW_MESHES.push(m);
  return m;
}

/** Night amount from the day cycle (0 day .. 1 night): the edge glow follows it, eased so dusk builds it up. */

/** A soft neon pool of light on the snow under a board: additive, unlit, one draw. */
export function groundGlowGeometry(): THREE.PlaneGeometry {
  const g = new THREE.PlaneGeometry(1.5, 2.6);
  g.rotateX(-Math.PI / 2);
  return g;
}
const POOL_FRAG = /* glsl */ `
  uniform vec3 uColor; uniform float uGlow; uniform float uFade; varying vec2 vUv;
  void main() {
    vec2 d = (vUv - 0.5) * vec2(2.0, 2.0);
    float r = length(d * vec2(1.0, 0.9));
    float core = exp(-dot(d * vec2(4.2, 1.9), d * vec2(4.2, 1.9)) * 1.6); // the snow lit hot right at the board
    float a = (pow(max(0.0, 1.0 - r), 2.2) * 0.9 + core * 1.4 * uFade) * uGlow * uFade;
    gl_FragColor = vec4(uColor * a, 1.0);
  }`;
const POOL = new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color(OUTFIT.boardEdge) }, uGlow: OWN_GLOW, uFade: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: POOL_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
});
/**
 * The player's neon pool, in the world (not on the board): laid on the snow under the board each frame
 * by placeGroundGlow, so it hugs the slope however the board tilts or sinks, and shrinks and dims as
 * the board leaves the snow.
 */
export function makeGroundGlow(): THREE.Mesh {
  const m = new THREE.Mesh(groundGlowGeometry(), POOL);
  m.visible = false;
  m.renderOrder = 1;
  m.frustumCulled = false;
  GLOW_MESHES.push(m);
  return m;
}
const POOL_UP = new THREE.Vector3(0, 1, 0), POOL_F = new THREE.Vector3(), POOL_R = new THREE.Vector3(), POOL_M = new THREE.Matrix4();
/** board: where the board is (world) and its nose direction (world); ground: snow height and normal under it. */
export function placeGroundGlow(m: THREE.Mesh, at: THREE.Vector3, nose: THREE.Vector3, groundY: number, normal: THREE.Vector3): void {
  const h = Math.max(0, at.y - groundY);
  const fade = Math.max(0, 1 - h / 2.5);
  POOL.uniforms.uFade!.value = fade * fade;
  m.position.set(at.x, groundY + 0.03, at.z);
  // Lie on the snow: up = the slope's normal, length along the board's heading.
  POOL_UP.copy(normal);
  POOL_R.crossVectors(nose, POOL_UP).normalize();
  POOL_F.crossVectors(POOL_UP, POOL_R);
  POOL_M.makeBasis(POOL_R, POOL_UP, POOL_F.negate());
  m.quaternion.setFromRotationMatrix(POOL_M);
  m.scale.setScalar(0.6 + 0.4 * fade);
}
function tag(m: THREE.Mesh): THREE.Mesh { m.userData.glowEdge = true; return m; }

export function setBoardGlow(night: number, flow = 0): void {
  const n = Math.max(0, Math.min(1, night)), k = n * n * (3 - 2 * n);
  // The night's glow stays as it is; flow brings it out by day too, and by night drives it past its own full.
  const f = Math.max(0, flow), own = 1 - (1 - k) * (1 - Math.min(1, f));
  SIDEWALL.emissiveIntensity = 4 * own * (1 + 0.6 * f); // extreme neon in full dark
  GLOW.opacity = own;
  GLOW.color.copy(NEON).multiplyScalar(BRIGHT * (1 + 0.8 * f));
  NIGHT_GLOW.value = k;
  OWN_GLOW.value = k + 0.35 * f; // (by day a hint only: it lies over the board's own base)
  for (const m of GLOW_MESHES) m.visible = own > 0.01;
}

/**
 * The player's board in another look: its deck, and everything about it that glows. (The glow is one for all the boards
 * drawn this way, which is only ever the player's; the crew and the friends have colours of their own.)
 */
export function paintBoard(board: THREE.Object3D, look: Board): void {
  SIDEWALL.color.set(look.edge); SIDEWALL.emissive.set(look.edge);
  NEON.set(look.edge); GLOW.color.copy(NEON).multiplyScalar(BRIGHT);
  UNDER.uniforms.uColor!.value.set(look.edge); POOL.uniforms.uColor!.value.set(look.edge);
  const sheet = board.userData.topsheet as THREE.CanvasTexture | null;
  if (!sheet) return;
  paintTopsheet(sheet.image as HTMLCanvasElement, look);
  sheet.needsUpdate = true;
}

/** Snow that stays lying on the topsheet: round the bindings and up on the nose, blown clean between. */
function snowyDeck(mat: THREE.MeshPhysicalMaterial): void {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, snowedUniforms());
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vDeck;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDeck = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vDeck;\nuniform highp sampler3D uLumps;\nfloat snowLies = 0.0;${SNOWED_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float foot = abs(abs(vDeck.z) - ${STANCE_HALF});
  float gather = max(1.0 - smoothstep(0.09, 0.26, foot), 0.85 * smoothstep(${(BOARD_LENGTH / 2 - 0.3).toFixed(2)}, ${(BOARD_LENGTH / 2 - 0.1).toFixed(2)}, -vDeck.z));
  snowLies = snowed(vDeck, 0.25 + 0.75 * gather);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.88, 0.92), snowLies);
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize(normal + snowLies * 0.8 * mat3(viewMatrix) * (texture(uLumps, vDeck * 6.0).xyz - 0.5));`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
material.roughness = mix(material.roughness, 1.0, snowLies);
material.clearcoat *= 1.0 - snowLies;`);
  };
  mat.customProgramCacheKey = () => 'snowy-deck';
}

/** Outline in (x = along the board, y = across) with a radial sidecut and elliptical tips. */
function boardShape(): THREE.Shape {
  const half = BOARD_LENGTH / 2;
  const s = new THREE.Shape();
  const pts: THREE.Vector2[] = [];
  const N = 48;
  // Tornado 164W: 27.2 cm waist, 32 cm tip/tail, 124.55 cm effective edge and
  // the maker's 9.3 / 7.3 / 9.3 m MultiSync sidecut blended through the running length.
  for (let i = 0; i <= N; i++) { const x = -half + (i / N) * BOARD_LENGTH; pts.push(new THREE.Vector2(x, -boardWidthAt(x) / 2)); }
  for (let i = N; i >= 0; i--) { const x = -half + (i / N) * BOARD_LENGTH; pts.push(new THREE.Vector2(x, boardWidthAt(x) / 2)); }
  s.setFromPoints(pts);
  return s;
}

/** Deck lies in board space: length along z (nose = -z), width along x, top at y = THICK. */
/** Topsheet (textured, own draw) plus base and edge meshes (batched with the hardware). */
function makeDeck(): { top: THREE.Mesh; base: THREE.Mesh; edge: THREE.Mesh; glow: THREE.Mesh } {
  const geo = new THREE.ExtrudeGeometry(boardShape(), {
    depth: THICK, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.0025, bevelSegments: 2, curveSegments: 4, steps: 1,
  });
  // Shape x -> board z (nose at -z), shape y -> board x, extrude depth -> y.
  const p = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  const half = BOARD_LENGTH / 2;
  const lift = (z: number): number => {
    const az = Math.abs(z);
    if (az > CONTACT) { const u = (az - CONTACT) / (half - CONTACT); return 0.075 * u * u * (z < 0 ? 1.08 : 0.92); }
    return 0.004 * (1 - (az / CONTACT) * (az / CONTACT)); // camber
  };
  const smoothstep = (v: number): number => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };
  // 3BT: flat center base with rising side bases, increasing toward the tips; SideKick adds
  // extra uplift just past the widest points. The manufacturer doesn't publish mm coordinates,
  // so only these 3D profile amplitudes are model estimates, not claimed production measurements.
  const sideLift = (x: number, z: number): number => {
    const width = Math.max(WAIST, Math.min(TIP_WIDTH, boardWidthAt(z)));
    const side = smoothstep((Math.abs(x) / (width * 0.5) - 0.34) / 0.66);
    const along = smoothstep((Math.abs(z) - 0.22) / (half - 0.22));
    const sideKick = smoothstep((Math.abs(z) - (half - 0.2)) / 0.2);
    return side * (0.002 + 0.012 * along + 0.006 * sideKick);
  };
  const deckHeight = (x: number, z: number): number => lift(z) + sideLift(x, z);
  for (let i = 0; i < p.count; i++) {
    const sx = p.getX(i), sy = p.getY(i), sz = p.getZ(i);
    const z = sx, x = sy;
    p.setXYZ(i, x, sz + deckHeight(x, z), z);
    uv.setXY(i, 0.5 - z / BOARD_LENGTH, 0.5 + x / TIP_WIDTH);
    const nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
    if (Math.abs(nz) > 0.99) {
      // Cap (top or base): tilt with the rocker slope.
      const sign = Math.sign(nz);
      const dx = (deckHeight(x + 0.001, z) - deckHeight(x - 0.001, z)) / 0.002;
      const dz = (deckHeight(x, z + 0.001) - deckHeight(x, z - 0.001)) / 0.002;
      const l = Math.hypot(1, dx, dz);
      nrm.setXYZ(i, -sign * dx / l, sign / l, -sign * dz / l);
    } else {
      nrm.setXYZ(i, ny, nz, nx);
    }
  }
  if (!geo.index) geo.setIndex(Array.from({ length: p.count }, (_, i) => i));
  // Reflective lacquered top: a mirror-smooth clearcoat over the printed sheet.
  const top = new THREE.MeshPhysicalMaterial({ map: topsheetTexture(), roughness: 0.18, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.03 });
  snowyDeck(top);
  // Sidewall glowing neon all round (emissive, so it shines the same in shade, on desktop and in VR).
  const side = SIDEWALL;
  // ExtrudeGeometry groups: 0 = caps (top and base), 1 = sides.
  // Base gets its own material: split the caps by facing.
  const idx = geo.index!;
  const n = geo.getAttribute('normal');
  const g0 = geo.groups[0]!;
  const topIdx: number[] = [], baseIdx: number[] = [];
  for (let i = g0.start; i < g0.start + g0.count; i += 3) {
    const a = idx.getX(i);
    (n.getY(a) > 0 ? topIdx : baseIdx).push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
  }
  const rest: number[] = [];
  for (const g of geo.groups.slice(1)) for (let i = g.start; i < g.start + g.count; i++) rest.push(idx.getX(i));
  const part = (ids: number[], mat: THREE.Material): THREE.Mesh => {
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) g.setAttribute(name, geo.getAttribute(name));
    g.setIndex(ids);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = m.receiveShadow = true;
    return m;
  };
  return {
    top: part(topIdx, top),
    base: part(baseIdx, new THREE.MeshStandardMaterial({ color: 0x14171b })),
    edge: tag(part(rest, side)),
    glow: glowRim(deckHeight),
  };
}

// Boot cross-sections along its centre line: shaft top, ankle, instep, toe box, toe tip.
const BOOT_W = [[0, 0.066], [0.25, 0.062], [0.5, 0.058], [0.75, 0.056], [0.92, 0.045], [1, 0.012]] as const;
const BOOT_H = [[0, 0.07], [0.25, 0.078], [0.5, 0.052], [0.75, 0.04], [0.92, 0.034], [1, 0.01]] as const;

/** One binding + boot, built along +x (toe) with the foot centred at the origin, sitting on the deck. */
function makeBinding(mats: { plate: THREE.Material; strap: THREE.Material; buckle: THREE.Material; boot: THREE.Material; sole: THREE.Material; lace: THREE.Material }): { g: THREE.Group; boot: THREE.Group } {
  const g = new THREE.Group();
  // The boot, sole and laces are the rider's: their own group, so a foot can leave the binding with its boot on.
  const bootG = new THREE.Group();
  const y0 = THICK + 0.006;
  // Baseplate: a low foot-shaped plate (rounded heel, wider toe), on a round disc with its four screws.
  const footShape = new THREE.Shape();
  footShape.moveTo(-0.11, -0.058);
  footShape.lineTo(0.1, -0.066);
  footShape.quadraticCurveTo(0.15, -0.066, 0.15, 0);
  footShape.quadraticCurveTo(0.15, 0.066, 0.1, 0.066);
  footShape.lineTo(-0.11, 0.058);
  footShape.absarc(-0.11, 0, 0.058, Math.PI / 2, (3 * Math.PI) / 2, false);
  const plateGeo = new THREE.ExtrudeGeometry(footShape, { depth: 0.01, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.004, bevelSegments: 2, curveSegments: 16 });
  plateGeo.rotateX(Math.PI / 2);
  const plate = new THREE.Mesh(plateGeo, mats.plate);
  plate.position.y = y0 + 0.016;
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.06, 0.006, 32), mats.buckle);
  disc.position.y = y0 + 0.019;
  const screws: THREE.Mesh[] = [];
  for (let k = 0; k < 4; k++) {
    const sc = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.004, 10), mats.strap);
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    sc.position.set(Math.cos(a) * 0.034, y0 + 0.023, Math.sin(a) * 0.034);
    screws.push(sc);
  }
  // Heelcup and sidewalls in one piece: a U of plastic round the heel, its arms running forward
  // along both sides of the foot and dropping toward the toe.
  const uOut = new THREE.Shape(), r0 = 0.07, r1 = 0.061, armX = 0.07;
  uOut.moveTo(armX, -r0);
  uOut.lineTo(-0.075, -r0);
  uOut.absarc(-0.075, 0, r0, -Math.PI / 2, -1.5 * Math.PI, true);
  uOut.lineTo(armX, r0);
  uOut.lineTo(armX, r1);
  uOut.lineTo(-0.075, r1);
  uOut.absarc(-0.075, 0, r1, Math.PI / 2, 1.5 * Math.PI, false);
  uOut.lineTo(armX, -r1);
  uOut.closePath();
  const cupGeo = new THREE.ExtrudeGeometry(uOut, { depth: 0.075, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.002, bevelSegments: 1, curveSegments: 20, steps: 1 });
  cupGeo.rotateX(-Math.PI / 2); // extruded up
  const cp = cupGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let k = 0; k < cp.count; k++) {
    // The walls fall away from full height behind the ankle to a low lip at the toe end.
    const x = cp.getX(k), y = cp.getY(k), f = Math.min(1, Math.max(0, (x + 0.03) / (armX + 0.03)));
    cp.setY(k, y * (1 - 0.7 * f));
  }
  cupGeo.computeVertexNormals();
  const heelcup = new THREE.Mesh(cupGeo, mats.plate);
  heelcup.position.y = y0 + 0.016;
  // Highback: a curved shell rising from the heelcup behind the calf, leaned forward, with a thick rim.
  const hbGeo = new THREE.CylinderGeometry(0.07, 0.068, 0.21, 28, 6, true, 1.5 * Math.PI - (Math.PI - 0.5) / 2, Math.PI - 0.5); // centred behind the heel (-x)
  const hp = hbGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let k = 0; k < hp.count; k++) {
    // Narrower and rounded at the top, like a real highback.
    const y = hp.getY(k), z = hp.getZ(k), t = (y + 0.1) / 0.2;
    hp.setZ(k, z * (1 - 0.22 * t * t));
  }
  hbGeo.computeVertexNormals();
  const hb = new THREE.Mesh(hbGeo, mats.plate);
  hb.position.set(-0.062, y0 + 0.165, 0);
  hb.rotation.z = -0.24;
  const hbIn = new THREE.Mesh(hbGeo, mats.strap); // the padded inside face
  hbIn.position.copy(hb.position).add(new THREE.Vector3(0.006, 0, 0));
  hbIn.rotation.z = hb.rotation.z;
  hbIn.scale.set(0.93, 0.97, 0.93);
  // Straps: wide padded bands lying on the boot, each from a ladder on one sidewall over the top to
  // its ratchet on the outside.
  const band = (pts: [number, number, number][], w: number, th: number): THREE.Mesh => {
    const path = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y0 + y, z)));
    const sec = new THREE.Shape();
    sec.moveTo(-th / 2, -w / 2); sec.lineTo(th / 2, -w / 2); sec.lineTo(th / 2, w / 2); sec.lineTo(-th / 2, w / 2); sec.closePath();
    return new THREE.Mesh(new THREE.ExtrudeGeometry(sec, { steps: 28, bevelEnabled: false, extrudePath: path }), mats.strap);
  };
  const ankle = band([[-0.03, 0.035, -0.075], [-0.012, 0.1, -0.072], [0.012, 0.15, -0.035], [0.02, 0.162, 0], [0.012, 0.15, 0.035], [-0.012, 0.1, 0.072], [-0.03, 0.035, 0.075]], 0.05, 0.014);
  const toe = band([[0.075, 0.025, -0.07], [0.13, 0.06, -0.06], [0.165, 0.085, -0.03], [0.175, 0.092, 0], [0.165, 0.085, 0.03], [0.13, 0.06, 0.06], [0.075, 0.025, 0.07]], 0.03, 0.01);
  const ratchets: THREE.Mesh[] = [];
  for (const [x, y, ry] of [[-0.016, 0.115, 0.5], [0.135, 0.065, -0.4]] as const) {
    const r = new THREE.Mesh(new RoundedBoxGeometry(0.045, 0.012, 0.02, 2, 0.004), mats.buckle);
    r.position.set(x, y0 + y, 0.078);
    r.rotation.set(-0.35, 0, ry);
    ratchets.push(r);
  }
  // Boot: lofted shell along its centre line (shaft -> heel -> instep -> toe), on a rubber sole.
  const boot = new Loft(5, 22, 20, mats.boot, 2);
  boot.points[0]!.set(-0.06, y0 + 0.26, 0);
  boot.points[1]!.set(-0.05, y0 + 0.16, 0);
  boot.points[2]!.set(0.03, y0 + 0.085, 0);
  boot.points[3]!.set(0.12, y0 + 0.065, 0);
  boot.points[4]!.set(0.168, y0 + 0.058, 0);
  boot.update(new THREE.Vector3(0, 0, 1), (t, a) => ellipse(profile(BOOT_W, t), profile(BOOT_H, t), a) * (1 + 0.04 * Math.sin(a * 2) * (t < 0.5 ? 1 : 0)));
  boot.mesh.frustumCulled = true;
  boot.geo.computeBoundingSphere();
  // Outsole: the boot's own footprint, a little inside the baseplate, so strapped in it reads as one
  // boot in one binding (no second plate), and out of the binding it goes with the boot.
  const soleGeo = new THREE.ExtrudeGeometry(footShape, { depth: 0.016, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 16 });
  soleGeo.rotateX(Math.PI / 2);
  soleGeo.scale(0.88, 1, 0.78);
  const sole = new THREE.Mesh(soleGeo, mats.sole);
  sole.position.set(0.012, y0 + 0.045, 0);
  // Laces over the instep.
  for (let i = 0; i < 5; i++) {
    const lace = new THREE.Mesh(new THREE.CapsuleGeometry(0.004, 0.06, 2, 6), mats.lace);
    const x = 0.09 - i * 0.03;
    lace.position.set(x, y0 + 0.1 + i * i * 0.004 + i * 0.008, 0);
    lace.rotation.set(Math.PI / 2, 0, 0);
    lace.castShadow = true;
    bootG.add(lace);
  }
  for (const m of [plate, disc, ...screws, heelcup, hb, hbIn, ankle, toe, ...ratchets]) { m.castShadow = true; g.add(m); }
  // The heel: a rounded counter down to the sole, and the toe box's full height (seen once the boot walks).
  const heel = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), mats.boot);
  heel.scale.set(0.066, 0.072, 0.053);
  heel.position.set(-0.066, y0 + 0.1, 0);
  const vamp = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), mats.boot);
  vamp.scale.set(0.1, 0.045, 0.054);
  vamp.position.set(0.06, y0 + 0.07, 0);
  for (const m of [boot.mesh, heel, vamp, sole]) { m.castShadow = true; bootG.add(m); }
  return { g, boot: bootG };
}

/** The two boots of a board model [leading, trailing], at their bindings; see placeBoots. */
export function bootsOf(board: THREE.Object3D): readonly THREE.Group[] {
  return (board.userData.boots as THREE.Group[] | undefined) ?? [];
}

/**
 * Snowboard with bindings and boots, in board space: nose = -z, toe edge = +x, base at y = 0.
 * Directional camber shape with radial sidecut and tip kick, clearcoated graphic topsheet, steel
 * edges, sintered base; strap bindings at +15 / -6 duck on a 54 cm stance.
 */
export function makeBoardModel(): THREE.Group {
  const board = new THREE.Group();
  const deck = makeDeck();
  board.add(deck.top);
  board.userData.topsheet = (deck.top.material as THREE.MeshPhysicalMaterial).map;
  // Everything except the textured topsheet is baked into one vertex-coloured draw.
  const hardware = new THREE.Group();
  hardware.add(deck.base);
  // Own draw, not in the hardware batch: the batch bakes everything into one cloth material, which
  // dropped the sidewall's emissive (why the edge never glowed).
  board.add(deck.edge);
  board.add(deck.glow); // own draw: unlit, shown only in the dark
  board.add(underGlow());
  const mats = {
    plate: new THREE.MeshStandardMaterial({ color: 0x1a1c20 }),
    strap: new THREE.MeshStandardMaterial({ color: 0x232830 }),
    buckle: new THREE.MeshStandardMaterial({ color: 0xc9cdd2 }),
    boot: new THREE.MeshStandardMaterial({ color: 0x2b2a2c }),
    sole: new THREE.MeshStandardMaterial({ color: 0x24211f }),
    lace: new THREE.MeshStandardMaterial({ color: 0xd9542c }),
  };
  mats.lace.name = 'lace'; // the crew's laces match their boards
  const boots: THREE.Group[] = [];
  for (const [z, ang] of [[-STANCE_HALF, ANGLE_FRONT], [STANCE_HALF, ANGLE_BACK]] as const) {
    const { g: b, boot } = makeBinding(mats);
    b.position.set(0, 0, z);
    b.rotation.y = ang;
    hardware.add(b);
    boot.position.set(0, 0, z);
    boot.rotation.y = ang;
    boot.userData.rest = boot.position.clone();
    boot.userData.restQ = boot.quaternion.clone();
    boots.push(boot);
  }
  board.add(hardware);
  const meshes: THREE.Mesh[] = [];
  hardware.traverse((o) => { if (o instanceof THREE.Mesh) meshes.push(o); });
  const mat = fabric({ color: 0xffffff, vertexColors: true, roughness: 0.6, sheen: 0.25, sheenColor: 0x8a8f96, repeat: [2, 2], normalScale: 0.25, snow: 0.3, side: THREE.DoubleSide });
  new MeshBatch(hardware, meshes, mat).update();
  for (const boot of boots) {
    const bm: THREE.Mesh[] = [];
    boot.traverse((o) => { if (o instanceof THREE.Mesh) bm.push(o); });
    board.add(boot);
    new MeshBatch(boot, bm, mat).update();
  }
  board.userData.boots = boots;
  return board;
}
