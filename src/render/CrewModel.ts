import * as THREE from 'three';
import { boneNumbers } from './BoneNumbers';
import { bootsOf, makeBoardModel, NIGHT_GLOW, groundGlowGeometry, underGlowGeometry } from './BoardModel';
import { fabric } from './Fabric';
import type { BodyShell } from './BodyShell';
import { MeshBatch } from './MeshBatch';
import { RiderModel, type RiderPose } from './RiderModel';
import type { WalkBody } from './WalkBody';
import { standIn } from './Models';
import type { GrabKind } from '../core/EventBus';
import type { Bindings } from '../physics/Bindings';
import { Stunt, type StuntKind } from '../physics/Stunts';

/**
 * The crew's body: the main rider himself (same clothes, head kit, boots, bindings and board),
 * photographed once at load in a handful of poses. Each pose is a row of vertices in one texture;
 * the graphics card blends up to four of them per rider. So any number of riders is one draw, with
 * nothing to pose or upload per frame beyond a few numbers each.
 */
/** A moment out of a stunt, to sit for: `u` of the move from one shape to the next. */
const moment = (from: StuntKind, to: StuntKind, u = 1): Partial<RiderPose> => {
  const stunt = new Stunt();
  stunt.from = from; stunt.to = to; stunt.u = u;
  return { speed: 10, rail: 'fiftyFifty', stunt };
};
const POSES = {
  stand: { holding: true },
  /** Standing too, looking the other way. */
  look: { holding: true },
  /** Down at the bindings, a hand on the board. */
  strap: { holding: true, compression: 1, grab: 1, grabKind: 'Indy' },
  crouch: { compression: 1, speed: 8 },
  ride: { speed: 12 },
  toe: { speed: 15, edge: 0.8, edgeAngle: 0.75, compression: 0.3 },
  heel: { speed: 15, edge: -0.8, edgeAngle: -0.75, compression: 0.3 },
  air: { speed: 12, air: true, compression: 0.3 },
  method: { speed: 12, air: true, compression: 0.6, grab: 1, grabKind: 'Method' },
  indy: { speed: 12, air: true, compression: 0.6, grab: 1, grabKind: 'Indy' },
  nose: { speed: 12, air: true, compression: 0.6, grab: 1, grabKind: 'Nose grab' },
  mute: { speed: 12, air: true, compression: 0.6, grab: 1, grabKind: 'Mute' },
  melon: { speed: 12, air: true, compression: 0.6, grab: 1, grabKind: 'Melon' },
  stalefish: { speed: 12, air: true, compression: 0.6, grab: 1, grabKind: 'Stalefish' },
  japan: { speed: 12, air: true, compression: 0.6, grab: 1, grabKind: 'Japan' },
  crail: { speed: 12, air: true, compression: 0.6, grab: 1, grabKind: 'Crail' },
  roastBeef: { speed: 12, air: true, compression: 0.6, grab: 1, grabKind: 'Roast beef' },
  tail: { speed: 12, air: true, compression: 0.6, grab: 1, grabKind: 'Tail grab' },
  /** Spinning, pulled in tight: arms wrapped to the body, knees up, the twist running up from the hips. One for each way round. */
  spinLeft: { speed: 12, air: true, compression: 0.3, spinRate: 8 },
  spinRight: { speed: 12, air: true, compression: 0.3, spinRate: -8 },
  /** On a rail: board along it (50-50), and across it (boardslide), as the main rider stands on one. */
  fifty: { speed: 8, compression: 0.25, rail: 'fiftyFifty' },
  slide: { speed: 8, compression: 0.25, rail: 'boardslide', railDir: 1 },
  /** The feet out of the bindings (FREE_POSES): the stunts with the moments a body passes through on the way, and the air's super moves. */
  squat: moment('', 'Flamingo'),
  handsDown: moment('', 'Skyscraper', 0.3),
  handstand: moment('', 'Skyscraper'),
  oneArm: moment('Skyscraper', 'Lighthouse'),
  overA: moment('Skyscraper', '', 0.4),
  overB: moment('Skyscraper', '', 0.6),
  guitar: moment('', 'Headliner'),
  guitarUp: moment('Headliner', '', 0.5),
  superman: { speed: 12, air: true, grab: 1, grabKind: 'Nose grab', feetOut: [1, 1], superLook: 'Superman' },
  split: { speed: 12, air: true, grab: 1, grabKind: 'Indy', feetOut: [1, 1], superLook: 'No-foot' },
  boardUp: { speed: 12, air: true, feetOut: [1, 1], boardOff: 1, superLook: 'Board-off' },
  /** At the bar of a snowmobile: straight on, and laid into a turn either way (the board folded away). */
  drive: { speed: 8, drive: { steer: 0, lean: 0, push: 0.4 } },
  driveLeft: { speed: 8, drive: { steer: 1, lean: 0.45, push: 0.2 } },
  driveRight: { speed: 8, drive: { steer: -1, lean: -0.45, push: 0.2 } },
} satisfies Record<string, Partial<RiderPose>>;
export type CrewPose = keyof typeof POSES;
const POSE_NAMES = Object.keys(POSES) as CrewPose[];
export const POSE_COUNT = POSE_NAMES.length;
export const poseIndex = (p: CrewPose): number => POSE_NAMES.indexOf(p);
/** Every grab the rider can do, in the order a kept run stores it (1 = the first, 0 = no grab). */
export const GRAB_KINDS = ['Indy', 'Mute', 'Method', 'Melon', 'Stalefish', 'Japan', 'Crail', 'Roast beef', 'Nose grab', 'Tail grab'] as const satisfies readonly GrabKind[];
/** The crew's pose for each of them, same order. */
export const GRAB_POSES: readonly number[] = GRAB_KINDS.map((g) => POSE_NAMES.findIndex((n) => (POSES[n] as { grabKind?: string }).grabKind === g));

/** The poses with the feet out, in the order they are sent (Motion.free, 1 = the first). */
const FREE: readonly CrewPose[] = ['squat', 'handsDown', 'handstand', 'oneArm', 'overA', 'overB', 'guitar', 'guitarUp', 'superman', 'split', 'boardUp'];
export const FREE_POSES: readonly number[] = FREE.map(poseIndex);
const free = (p: CrewPose): number => FREE.indexOf(p) + 1;
/** Which of them a rider is nearest to now; 0 = strapped in, or close to it. */
export function freeShape(b: Pick<Bindings, 'front' | 'back' | 'board' | 'look' | 'stunt'>): number {
  const { from, to, u, active } = b.stunt;
  if (!active) return b.board > 0.5 ? free('boardUp') : Math.min(b.front, b.back) < 0.5 ? 0 : free(b.look === 'Superman' ? 'superman' : 'split');
  const held = (k: StuntKind): number => k === '' ? 0 : free(k === 'Flamingo' ? 'squat' : k === 'Lighthouse' ? 'oneArm' : k === 'Headliner' ? 'guitar' : 'handstand');
  if (to === '' && from === 'Headliner') return u < 0.2 ? free('guitar') : u < 0.62 ? free('guitarUp') : 0;
  if (to === '' && from !== 'Flamingo') return u < 0.27 ? held(from) : u < 0.5 ? free('overA') : u < 0.66 ? free('overB') : 0;
  if (from === '' && to === 'Skyscraper') return u < 0.1 ? 0 : u < 0.42 ? free('handsDown') : free('handstand');
  return u < 0.4 ? held(from) : held(to);
}
/** Out of the guitar the rider goes once round, board and all: how far round they are, rad. */
export function freeTurn(st: Stunt): number {
  if (st.to !== '' || st.from !== 'Headliner') return 0;
  const x = Math.max(0, Math.min(1, (st.u - 0.1) / 0.58));
  return x * x * (3 - 2 * x) * 2 * Math.PI * (st.tail ? -1 : 1);
}

const SPIN_LEFT = poseIndex('spinLeft'), SPIN_RIGHT = poseIndex('spinRight');
/**
 * Pull a rider in for a spin: of the poses wanted in `want`, as much goes to the spin pose as the
 * main rider wraps up at this rate (rad/s, + counter-clockwise from above, as physics has it).
 */
export function wrapForSpin(want: Float32Array, rate: number): void {
  const x = Math.min(1, Math.max(0, (Math.abs(rate) - 2) / 4)), f = x * x * (3 - 2 * x);
  if (f <= 0) return;
  for (let p = 0; p < POSE_COUNT; p++) want[p]! *= 1 - f;
  want[rate > 0 ? SPIN_LEFT : SPIN_RIGHT]! += f;
}

/** Parts of the outfit that change colour from rider to rider. */
const SLOTS = ['shell', 'yoke', 'trim', 'shade', 'rib', 'pants', 'helmet', 'gaiter', 'lens', 'glove', 'deck', 'edge'] as const;
type Slot = (typeof SLOTS)[number];
/** Painted in its own colour (skin, soles, buckles). */
const OWN = SLOTS.length;
/** The clothes' panels in the order RiderSkin paints them. */
const PANEL_SLOTS: readonly Slot[] = ['shell', 'yoke', 'trim', 'shade', 'rib', 'pants'];
/** Parts of the head kit, hood, mitts and boots by the name of their material. */
const PART_SLOTS: Readonly<Record<string, Slot>> = { helmet: 'helmet', gaiter: 'gaiter', lens: 'lens', glove: 'glove', hood: 'yoke', cord: 'trim', lace: 'deck' };

interface Look { shell: number; yoke: number; trim: number; pants: readonly number[]; kit: readonly number[]; gaiter: number; lens: number; deck: number }
/**
 * Outfits put together by hand: one strong shell colour, a quiet yoke, pants that sit well with
 * both, and a small accent repeated in gaiter, lens and board. None is the main rider's red.
 */
const LOOKS: readonly Look[] = [
  { shell: 0xd99a1c, yoke: 0x5b3a22, trim: 0xf2e6c8, pants: [0x2a2c30, 0x5a4a34, 0xcdbf9f], kit: [0x1d1e21, 0xe9e2d0], gaiter: 0x1f5a57, lens: 0x2fb5a6, deck: 0xf0b323 }, // mustard
  { shell: 0x14665f, yoke: 0xe6d8b8, trim: 0xe0703c, pants: [0xc9b184, 0x23282c, 0x6b5137], kit: [0xe8dfca, 0x17191c], gaiter: 0xe0703c, lens: 0xff8a3a, deck: 0xff7a3c }, // deep teal
  { shell: 0x5f7a4c, yoke: 0xd8b25a, trim: 0x2a3324, pants: [0x23241f, 0xb79a68, 0x3d3128], kit: [0x2a2c26, 0xd8c9a2], gaiter: 0xd9a12c, lens: 0xffb43a, deck: 0xe7c23a }, // moss
  { shell: 0x6c4fa3, yoke: 0x33255c, trim: 0xd9f06a, pants: [0x1f2026, 0xb9b4c6, 0x33304a], kit: [0x1b1b22, 0xece8f2], gaiter: 0x9fc43a, lens: 0xb7e04a, deck: 0xc3f04a }, // violet and lime
  { shell: 0xe8e1d2, yoke: 0x9c7b52, trim: 0x2c2a28, pants: [0x6d5238, 0x2a2c30, 0x44523f], kit: [0x2b2723, 0xa98a5f], gaiter: 0xa3482c, lens: 0xe0873c, deck: 0xc9632f }, // bone and camel
  { shell: 0x1f4fa8, yoke: 0xf0e8d6, trim: 0xf2b21f, pants: [0xe4ddcb, 0x1d2430, 0x8a8f98], kit: [0xf0ece2, 0x14181f], gaiter: 0xf2b21f, lens: 0xffc83a, deck: 0xffcf2e }, // cobalt
  { shell: 0xe27d9c, yoke: 0x7a2f4e, trim: 0xfff1e6, pants: [0x24262c, 0x6b2f45, 0xcfc6bd], kit: [0x1e1f24, 0xf3e9e6], gaiter: 0x2f6f86, lens: 0x4fc4d8, deck: 0x53cfe0 }, // dusty pink
  { shell: 0x23262b, yoke: 0x4a525c, trim: 0x39e0c0, pants: [0x3a3f46, 0x8f969e, 0x1a1c20], kit: [0x101215, 0x2d3036], gaiter: 0x1ea58e, lens: 0x35e0c8, deck: 0x2fe6c6 }, // black and mint
  { shell: 0xd8612a, yoke: 0x24446a, trim: 0xf5e3c4, pants: [0x24344a, 0x2a2826, 0xbba77e], kit: [0x22242a, 0xe9dfc8], gaiter: 0x24466b, lens: 0x4a9be0, deck: 0x58a8f0 }, // burnt orange
  { shell: 0x8fb7cf, yoke: 0x2f5f86, trim: 0xfdfaf2, pants: [0x22303f, 0xd9cfba, 0x55463a], kit: [0xf1ede4, 0x1f2a36], gaiter: 0xc4472f, lens: 0xff6a3a, deck: 0xff5f3a }, // ice blue
];

/** Neon colours for the crew's glowing board edges; never the player's green. */
const NEONS = [0xff2bd6, 0x00e5ff, 0xff7a00, 0xa64dff, 0xfff200, 0xff1f4b, 0x2b6bff, 0xff5ec4];

/** Everything the shader reads, shared by the drawn and the shadow material. */
export interface CrewUniforms {
  uPoses: { value: THREE.DataTexture };
  /** Texels per row of uPoses, and vertices per pose. */
  uPoseSize: { value: THREE.Vector2 };
  /** Friends on foot: the bones of each one's body, a row a rider, four texels a bone: its matrix, and how deep the cloth folds there (Puppet). */
  uBones: { value: THREE.DataTexture };
  uPalette: { value: THREE.Color[] };
  uDeck: { value: THREE.Texture | null };
  /** Night glow of the board edges, shared with the main board (setBoardGlow). */
  uGlow: { value: number };
  /** From how near (m) a body melts away before the eye, and from where on it is solid. */
  uLens: { value: THREE.Vector2 };
}

/** Room for this many bones a rider: the clothes', the head, the gloves, the boots, and the last for what is left behind. */
const BONE_ROOM = 32;
const boneTexture = (riders: number): THREE.DataTexture => new THREE.DataTexture(new Float32Array(BONE_ROOM * 4 * riders * 4), BONE_ROOM * 4, riders, THREE.RGBAFormat, THREE.FloatType);
const NO_BONES = boneTexture(1);

export function crewUniforms(riders: number): CrewUniforms {
  return {
    uPoses: { value: new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType) },
    uPoseSize: { value: new THREE.Vector2(1, 0) },
    uBones: { value: NO_BONES },
    uPalette: { value: Array.from({ length: riders * SLOTS.length }, () => new THREE.Color(0x888888)) },
    uDeck: { value: null },
    uGlow: NIGHT_GLOW,
    uLens: { value: new THREE.Vector2(1.2, 2.8) },
  };
}

/** Dress every rider in a different look, drawn at random. */
export function drawOutfits(u: CrewUniforms, random: () => number = Math.random): void {
  const riders = u.uPalette.value.length / SLOTS.length;
  const pick = (list: readonly number[]): number => list[Math.floor(random() * list.length)]!;
  // A random start and a stride that never lands on the same look twice.
  const first = Math.floor(random() * LOOKS.length), stride = random() < 0.5 ? 3 : 7;
  for (let k = 0; k < riders; k++) {
    const o = LOOKS[(first + k * stride) % LOOKS.length]!, kit = pick(o.kit);
    const set = (slot: Slot, hex: number): THREE.Color => u.uPalette.value[k * SLOTS.length + SLOTS.indexOf(slot)]!.set(hex);
    set('shell', o.shell);
    set('yoke', o.yoke);
    set('trim', o.trim);
    set('shade', o.shell).multiplyScalar(0.55);
    set('rib', o.yoke).multiplyScalar(0.6);
    set('pants', pick(o.pants));
    set('helmet', kit);
    set('gaiter', o.gaiter);
    set('lens', o.lens);
    set('glove', o.yoke).multiplyScalar(0.8);
    set('deck', o.deck);
    // A neon board edge in a colour of its own (the main rider's is green).
    set('edge', NEONS[Math.floor(random() * NEONS.length)]!);
  }
}

/** Bronze, silver and gold: the whole suit, its darker parts, and the edge that glows at night. */
const METALS = [[0xa85a24, 0x6b3412, 0xff8a3c], [0xe2dbd0, 0x8f8a82, 0xf4f1ec], [0xffc21a, 0xb87800, 0xffd84a]] as const;

/** Rider k all in one metal (1 bronze, 2 silver, 3 gold), head to board: nobody else looks like that. */
export function dressInMetal(u: CrewUniforms, k: number, metal: 1 | 2 | 3): void {
  const [suit, dark, glow] = METALS[metal - 1]!;
  SLOTS.forEach((slot, i) => u.uPalette.value[k * SLOTS.length + i]!.set(slot === 'edge' ? glow : slot === 'yoke' || slot === 'shade' || slot === 'rib' || slot === 'glove' || slot === 'gaiter' ? dark : suit));
  u.uPalette.value[k * SLOTS.length + SLOTS.indexOf('lens')]!.set(0x15181d);
}

const VERTEX_PARS = /* glsl */ `
  attribute vec4 aPose, aWeight;
  attribute vec2 aFade;
  attribute float aSlot, aWalk;
  attribute vec4 aSkinB, aSkinW;
  uniform highp sampler2D uPoses, uBones;
  uniform vec2 uPoseSize;
  varying float vFade;
  vec3 crewP, crewN;
  /** The normal, folded onto an octahedron: two 12-bit numbers in one. */
  vec3 crewNormal(float w) {
    vec2 o = vec2(floor(w / 4096.0), mod(w, 4096.0)) / 2047.5 - 1.0;
    vec3 n = vec3(o, 1.0 - abs(o.x) - abs(o.y));
    float f = max(-n.z, 0.0);
    n.x += n.x >= 0.0 ? -f : f;
    n.y += n.y >= 0.0 ? -f : f;
    return normalize(n);
  }
  void crewPose() {
    crewP = vec3(0.0);
    crewN = vec3(0.0);
    int row = int(uPoseSize.x);
    vFade = aFade.x;
    if (aWalk > 1.5) {
      // On foot: a living body, moved by its own bones instead of mixed from pictures.
      int at = ${POSE_COUNT} * int(uPoseSize.y) + gl_VertexID;
      vec4 t = texelFetch(uPoses, ivec2(at % row, at / row), 0), a = vec4(0.0), b = vec4(0.0), c = vec4(0.0);
      at += int(uPoseSize.y);
      vec3 deep = texelFetch(uPoses, ivec2(at % row, at / row), 0).xyz;
      float fold = 0.0;
      for (int i = 0; i < 4; i++) {
        float w = aSkinW[i];
        if (w <= 0.0) continue;
        int o = int(aSkinB[i] + 0.5) * 4;
        a += w * texelFetch(uBones, ivec2(o, gl_InstanceID), 0);
        b += w * texelFetch(uBones, ivec2(o + 1, gl_InstanceID), 0);
        c += w * texelFetch(uBones, ivec2(o + 2, gl_InstanceID), 0);
        fold += w * texelFetch(uBones, ivec2(o + 3, gl_InstanceID), 0).x;
      }
      vec4 p = vec4(mix(t.xyz, deep, fold), 1.0);
      vec3 n = crewNormal(t.w);
      crewP = vec3(dot(a, p), dot(b, p), dot(c, p));
      crewN = normalize(vec3(dot(a.xyz, n), dot(b.xyz, n), dot(c.xyz, n)) + 1e-6);
      return;
    }
    for (int i = 0; i < 4; i++) {
      float w = aWeight[i];
      if (w <= 0.0) continue;
      int at = int(aPose[i]) * int(uPoseSize.y) + gl_VertexID;
      vec4 t = texelFetch(uPoses, ivec2(at % row, at / row), 0);
      crewP += w * t.xyz;
      crewN += w * crewNormal(t.w);
    }
    // Walking (off the board): no board under the feet. The deck, its base and edges fold away to nothing.
    if (aWalk > 0.5 && (aSlot > ${OWN}.5 || crewP.y < 0.05)) crewP = vec3(0.0);
  }`;
/** A crisp dissolve instead of see-through limbs. */
const FADE = /* glsl */ `if (vFade < 0.995 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= vFade) discard;`;

/**
 * Ease rider k's share of every pose (`share`, POSE_COUNT per rider) toward `want` and hand the
 * strongest four to the shader, as instance `at` of the attributes.
 */
export function blendPoses(share: Float32Array, k: number, want: Float32Array, ease: number, pose: THREE.InstancedBufferAttribute, weight: THREE.InstancedBufferAttribute, at = k): void {
  const o = k * POSE_COUNT, i = at * 4, P = pose.array, W = weight.array;
  let total = 0, kept = 0;
  for (let p = 0; p < POSE_COUNT; p++) total += want[p]!;
  for (let p = 0; p < POSE_COUNT; p++) share[o + p]! += (want[p]! / total - share[o + p]!) * ease;
  for (let j = 0; j < 4; j++) {
    let best = 0, w = -1;
    for (let p = 0; p < POSE_COUNT; p++) {
      if (share[o + p]! > w && !(j > 0 && P[i] === p) && !(j > 1 && P[i + 1] === p) && !(j > 2 && P[i + 2] === p)) { best = p; w = share[o + p]!; }
    }
    P[i + j] = best;
    W[i + j] = w = w < 0.004 ? 0 : w;
    kept += w;
  }
  for (let j = 0; j < 4; j++) W[i + j]! /= kept;
}

/** The cloth of the main rider, posed and coloured per instance. */
export function crewMaterial(u: CrewUniforms): THREE.Material {
  const m = fabric({ color: 0xffffff, vertexColors: true, sheen: 0.15, sheenColor: 0xffe8c0, repeat: [4, 5], normalScale: 0.45, snow: 0.15, side: THREE.DoubleSide });
  const cloth = m.onBeforeCompile.bind(m);
  m.onBeforeCompile = (sh, renderer) => {
    cloth(sh, renderer);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}\nuniform vec2 uLens;\nuniform vec3 uPalette[${u.uPalette.value.length}];\nvarying vec4 vDeck;\nvarying float vEdge;`)
      .replace('#include <color_vertex>', `#include <color_vertex>
        int slot = int(aSlot + 0.5), dress = gl_InstanceID * ${SLOTS.length};
        if (slot < ${OWN}) vColor.rgb *= uPalette[dress + slot];
        vEdge = slot == ${SLOTS.indexOf('edge')} ? 1.0 : 0.0;
        // The board's top sheet: its print, with the ribbons in this rider's accent.
        vDeck = aSlot > ${OWN}.5 ? vec4(uPalette[dress + ${SLOTS.indexOf('deck')}], 1.0) : vec4(0.0);
        vDeckUv = uv;`)
      .replace('varying vec4 vDeck;', 'varying vec4 vDeck;\nvarying vec2 vDeckUv;')
      .replace('#include <beginnormal_vertex>', 'crewPose();\nvec3 objectNormal = crewN;')
      .replace('mat3(modelMatrix) * objectNormal', 'mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal')
      .replace('vSnowP = (modelMatrix * vec4(position, 1.0)).xyz', 'vSnowP = crewP') // the snow lies on the cloth, not in the world
      .replace('#include <begin_vertex>', 'vec3 transformed = crewP;')
      // Never in the rider's face: one right in front of the eye melts away. Their shadow stays.
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFade *= aFade.y * smoothstep(uLens.x, uLens.y, length(mvPosition.xyz));');
    sh.fragmentShader = sh.fragmentShader
      // Thinned out, a few slivers of cloth face inwards: they take their light as the cloth around them does.
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'))
      .replace('#include <common>', '#include <common>\nuniform sampler2D uDeck;\nuniform float uGlow;\nvarying vec4 vDeck;\nvarying vec2 vDeckUv;\nvarying float vFade;\nvarying float vEdge;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vColor.rgb * uGlow * 4.0 * vEdge;')
      .replace('#include <color_fragment>', `${FADE}
        #include <color_fragment>
        if (vDeck.a > 0.5) {
          vec3 print = texture2D(uDeck, vDeckUv).rgb;
          float hi = max(print.r, max(print.g, print.b)), lo = min(print.r, min(print.g, print.b));
          diffuseColor.rgb = mix(print, vDeck.rgb * min(1.0, hi * 1.3), smoothstep(0.08, 0.3, hi - lo));
        }`);
  };
  m.customProgramCacheKey = () => `crew ${u.uPalette.value.length}`;
  return m;
}

/** The same body in the sun's shadow map. */
export function crewShadowMaterial(u: CrewUniforms): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', 'crewPose();\nvec3 transformed = crewP;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFade;')
      .replace('void main() {', `void main() {\n${FADE}`);
  };
  m.customProgramCacheKey = () => 'crew-shadow';
  return m;
}

/** Vertices, all in the board's frame, gathered from the model's meshes. */
interface Source { mesh: THREE.Mesh; cloth?: boolean; slot: (v: number) => number; shade: ((v: number, out: THREE.Color) => void); weld: number }

/** Longest stretch of baking in one go, milliseconds: it shares the thread with the ride. */
const SLICE = 5;
let since = 0;
/** Let a frame through if this has gone on for long enough. */
async function breathe(): Promise<void> {
  if (performance.now() - since < SLICE) return;
  await new Promise((r) => setTimeout(r, 0));
  since = performance.now();
}

/** The one who stands for the pictures: a rider of their own, dressed, on a board. */
export interface Sitter { rider: RiderModel; board: THREE.Group; root: THREE.Group; posed: () => void; shells: readonly BodyShell[]; /** The hard kit that goes with the body off the board: head, gloves, boots. */ parts: readonly THREE.Object3D[] }

/** Making one takes a fifth of a second, so every cut is baked from the same. */
export async function crewSitter(detail: number): Promise<Sitter> {
  const rider = new RiderModel(detail);
  await rider.ready;
  // The clothes are read back posed, so pose them on the CPU too, but only when they are read:
  // the springs take dozens of steps to settle, and bending every vertex at each step was most of
  // the bake's cost (a stall on the riding thread while ghosts and friends load).
  const shells: BodyShell[] = [];
  rider.root.traverse((o) => { const shell = o.userData.bodyShell as BodyShell | undefined; if (shell) shells.push(shell); });
  const posed = (): void => {
    for (const sh of shells) { sh.cpu = true; sh.commit(sh.mesh.visible); sh.cpu = false; }
  };
  const board = makeBoardModel();
  board.add(rider.root);
  const parts: THREE.Object3D[] = [...bootsOf(board)];
  rider.root.traverse((o) => {
    if (o.visible && (o as THREE.SkinnedMesh).isSkinnedMesh) for (const b of (o as THREE.SkinnedMesh).skeleton.bones as THREE.Object3D[]) if (!parts.includes(b)) parts.push(b);
  });
  return { rider, board, root: new THREE.Group().add(board), posed, shells, parts };
}

const PUPPET_DT = 1 / 60;
/**
 * The sitter once the pictures are taken: takes up the pose of a friend on foot (WalkBody), for the
 * graphics card to put the friend's own copy of the body into. One does for all, one after the other.
 */
export class Puppet {
  /** The bones as uBones holds them. */
  readonly bones = new Float32Array(BONE_ROOM * 16);
  private readonly pose: RiderPose = { ...REST, walk: null };
  constructor(private readonly sitter: Sitter) {
    sitter.board.position.set(0, 0, 0);
    sitter.board.quaternion.identity();
    settle(sitter.rider, {}, 60);
  }

  take(walk: WalkBody): void {
    const { rider, board, root, shells, parts } = this.sitter, B = this.bones;
    this.pose.walk = walk;
    rider.update(PUPPET_DT, this.pose);
    rider.walkBoots(board, bootsOf(board), walk);
    root.updateMatrixWorld(true);
    let o = 0;
    for (const s of shells) {
      const b = s.bone, folds = s.foldsAt;
      for (let i = 0, k = 0; i < b.length; i += 12, k++) {
        for (let r = 0; r < 3; r++) { B[o++] = b[i + r * 3]!; B[o++] = b[i + r * 3 + 1]!; B[o++] = b[i + r * 3 + 2]!; B[o++] = b[i + 9 + r]!; }
        B[o] = folds[k]!; o += 4;
      }
    }
    for (const p of parts) {
      const e = p.matrixWorld.elements;
      for (let r = 0; r < 3; r++) { B[o++] = e[r]!; B[o++] = e[4 + r]!; B[o++] = e[8 + r]!; B[o++] = e[12 + r]!; }
      o += 4;
    }
  }
}

/**
 * Bake the body and its poses, a small step at a time (it runs while the rider stands at the
 * start). `weld` (metres) thins out the hard parts: studs, laces and buckles nobody sees from afar;
 * `clothWeld` does the same for the clothes.
 */
export async function bakeCrew(u: CrewUniforms, { rider, board, root, posed, shells, parts }: Sitter, weld: number, clothWeld = 0): Promise<THREE.BufferGeometry> {
  since = performance.now();
  /** Take up a pose, for long enough that the springs come to rest. */
  const stand = async (pose: Partial<RiderPose>, steps: number): Promise<void> => {
    board.position.set(0, 0, 0);
    board.quaternion.identity(); // (a stunt reads from it which way is up)
    for (let j = 0; j < steps; j += 4) { settle(rider, pose, 4); await breathe(); }
    board.position.set(0, 0, 0);
    board.quaternion.identity();
    rider.tweakBoard(board);
    rider.stuntBoard(board);
    rider.placeBoots(board, bootsOf(board));
    root.updateMatrixWorld(true);
    posed();
  };
  const own = new THREE.Color();

  const sources: Source[] = [];
  board.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible || mesh.userData['noBake']) return;
    const g = mesh.geometry, mat = mesh.material as THREE.MeshStandardMaterial, batch = mesh.userData['batch'] as MeshBatch | undefined;
    const colour = g.getAttribute('color') as THREE.BufferAttribute | undefined;
    const skin = rider.skinPanels;
    if (!batch && ((mesh as THREE.SkinnedMesh).isSkinnedMesh || mesh.userData.shellSkin) && skin) {
      sources.push({ mesh, cloth: true, weld: clothWeld, slot: (v) => SLOTS.indexOf(PANEL_SLOTS[skin.panel[v]!]!), shade: (v, out) => { out.setScalar(skin.shade[v]!); } });
    } else if (batch) {
      const slotOf = (v: number): number => { const s = PART_SLOTS[batch.materialAt(v).name]; return s ? SLOTS.indexOf(s) : OWN; };
      sources.push({
        mesh, weld, slot: slotOf,
        shade: (v, out) => {
          out.fromBufferAttribute(colour!, v);
          if (slotOf(v) === OWN) return;
          // Only the baked light and dark: the colour itself comes from the outfit.
          const c = (batch.materialAt(v) as THREE.MeshStandardMaterial).color;
          out.setScalar(Math.min(1, out.g / Math.max(1e-4, c.g)));
        },
      });
    } else if (mesh.userData.glowEdge) {
      sources.push({ mesh, weld, slot: () => SLOTS.indexOf('edge'), shade: (_v, out) => { out.setScalar(1); } });
    } else if (mat.map) {
      u.uDeck.value = mat.map;
      sources.push({ mesh, weld: 0, slot: () => OWN + 1, shade: (_v, out) => { out.setScalar(1); } });
    }
  });

  // One vertex list for all: those in use, with near twins in the hard parts made one.
  const from: [Source, number][] = [], index: number[] = [];
  await stand(POSES.ride, 72);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (const s of sources) {
    const g = s.mesh.geometry, pos = g.getAttribute('position'), nor = g.getAttribute('normal'), idx = g.index!;
    const part = s.cloth ? undefined : g.getAttribute('skinIndex'); // hard parts lie each in its own frame: left and right glove never merge
    const seen = new Map<string | number, number>();
    // Where two colours of cloth meet, every vertex stays: the panels keep their crisp edges.
    const edge = new Set<number>();
    if (s.weld > 0 && s.cloth) {
      for (let i = 0; i < idx.count; i += 3) {
        const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
        if (s.slot(a) !== s.slot(b) || s.slot(b) !== s.slot(c)) edge.add(a).add(b).add(c);
      }
    }
    const id = (v: number): number => {
      let key: string | number = v;
      if (s.weld > 0 && !edge.has(v)) {
        p.fromBufferAttribute(pos, v).divideScalar(s.weld).round();
        n.fromBufferAttribute(nor, v).multiplyScalar(1.4).round();
        key = `${p.x},${p.y},${p.z},${n.x},${n.y},${n.z},${s.slot(v)},${part ? part.getX(v) : 0}`;
      }
      let at = seen.get(key);
      if (at === undefined) { at = from.length; seen.set(key, at); from.push([s, v]); }
      return at;
    };
    for (let i = 0; i < idx.count; i += 3) {
      const a = id(idx.getX(i)), b = id(idx.getX(i + 1)), c = id(idx.getX(i + 2));
      if (a !== b && b !== c && a !== c) index.push(a, b, c);
      if (i % 768 === 0) await breathe();
    }
  }

  const count = from.length, W = 2048, H = Math.ceil((count * (POSE_COUNT + 2)) / W);
  const data = new Float32Array(W * H * 4);
  const normalMatrix = new THREE.Matrix3(), q = new THREE.Vector3();
  for (let k = 0; k < POSE_COUNT; k++) {
    const name = POSE_NAMES[k]!;
    await stand(POSES[name], name === 'look' ? 144 : 72);
    for (let v = 0; v < count; v++) {
      const [s, i] = from[v]!, g = s.mesh.geometry;
      p.fromBufferAttribute(g.getAttribute('position'), i);
      n.fromBufferAttribute(g.getAttribute('normal'), i);
      const skinned = s.mesh as THREE.SkinnedMesh;
      if (skinned.isSkinnedMesh) {
        // The normal as the skin carries it: where a point just above the surface ends up.
        q.copy(p).addScaledVector(n, 0.004);
        skinned.applyBoneTransform(i, p);
        skinned.applyBoneTransform(i, q);
        n.subVectors(q, p);
      }
      p.applyMatrix4(s.mesh.matrixWorld);
      n.applyMatrix3(normalMatrix.getNormalMatrix(s.mesh.matrixWorld)).normalize();
      data.set([p.x, p.y, p.z, packNormal(n)], (k * count + v) * 4);
      if (v % 256 === 255) await breathe();
    }
  }

  // The body as no bone has moved it yet, two rows more (its cloth in the folds of the ride and in deep ones), and which bones move what (friends on foot, see Puppet).
  const skinB = new Uint8Array(count * 4), skinW = new Float32Array(count * 4), bone = [0, 0, 0, 0], share = [0, 0, 0, 0];
  const cloths = shells.reduce((a, s) => a + s.bone.length / 12, 0);
  if (cloths + parts.length >= BONE_ROOM) throw new Error('crew: more bones than there is room for');
  for (let v = 0; v < count; v++) {
    const [s, i] = from[v]!, shell = s.mesh.userData.bodyShell as BodyShell | undefined, skinned = s.mesh as THREE.SkinnedMesh;
    bone.fill(BONE_ROOM - 1); share.fill(0); share[0] = 1; // (what does not walk along, the board, shrinks to nothing)
    if (shell) {
      shell.unposed(i, p, q, n, bone, share);
      let first = 0;
      for (const other of shells) { if (other === shell) break; first += other.bone.length / 12; }
      for (let k = 0; k < 4; k++) bone[k] = bone[k]! + first;
    } else {
      p.fromBufferAttribute(s.mesh.geometry.getAttribute('position'), i);
      q.copy(p);
      n.fromBufferAttribute(s.mesh.geometry.getAttribute('normal'), i);
      const at = parts.indexOf(skinned.isSkinnedMesh ? skinned.skeleton.bones[skinned.geometry.getAttribute('skinIndex').getX(i)]! : s.mesh.parent!); // (a boot is a mesh in its own frame)
      if (at >= 0) bone[0] = cloths + at;
    }
    skinB.set(bone, v * 4); skinW.set(share, v * 4);
    data.set([p.x, p.y, p.z, packNormal(n.normalize())], (POSE_COUNT * count + v) * 4);
    data.set([q.x, q.y, q.z, 0], ((POSE_COUNT + 1) * count + v) * 4);
    if (v % 512 === 511) await breathe();
  }

  const geo = new THREE.BufferGeometry();
  const colour = new Float32Array(count * 3), slot = new Float32Array(count), uv = new Float32Array(count * 2);
  for (let v = 0; v < count; v++) {
    const [s, i] = from[v]!;
    s.shade(i, own);
    own.toArray(colour, v * 3);
    slot[v] = s.slot(i);
    const t = s.mesh.geometry.getAttribute('uv');
    if (t) { uv[v * 2] = t.getX(i); uv[v * 2 + 1] = t.getY(i); }
    if (v % 1024 === 1023) await breathe();
  }
  // The shader reads every position and normal from the poses; three only wants to see the attributes.
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  geo.setAttribute('aSlot', new THREE.BufferAttribute(slot, 1));
  geo.setAttribute('aSkinB', boneNumbers(skinB));
  geo.setAttribute('aSkinW', new THREE.BufferAttribute(skinW, 4));
  geo.setIndex(index);
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  u.uPoses.value = tex;
  u.uPoseSize.value.set(W, count);
  return geo;
}

const REST: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, speed: 0, wobble: 0 };
function settle(rider: RiderModel, pose: Partial<RiderPose>, steps: number): void {
  for (let i = 0; i < steps; i++) rider.update(1 / 30, { ...REST, ...pose });
}

function packNormal(n: THREE.Vector3): number {
  const l = Math.abs(n.x) + Math.abs(n.y) + Math.abs(n.z) || 1;
  let x = n.x / l, y = n.y / l;
  if (n.z < 0) { const a = x; x = (1 - Math.abs(y)) * (a >= 0 ? 1 : -1); y = (1 - Math.abs(a)) * (y >= 0 ? 1 : -1); }
  return Math.round((x + 1) * 2047.5) * 4096 + Math.round((y + 1) * 2047.5);
}

/**
 * The neon pool on the snow under every crew board: one instanced, additive draw that shares the crew's
 * instance matrices (so it goes wherever their boards go), each in that rider's edge colour, glowing
 * with the night. Add it as a child of the crew mesh. No lights, so nothing to recompile on Quest.
 */
/** The pool on the snow, or (under) the neon underglow riding along under each board. */
export function crewGroundGlow(u: CrewUniforms, crew: THREE.InstancedMesh, under = false): THREE.InstancedMesh {
  const S = SLOTS.length, E = SLOTS.indexOf('edge');
  const mat = new THREE.ShaderMaterial({
    uniforms: { uPalette: u.uPalette, uGlow: u.uGlow },
    vertexShader: `uniform vec3 uPalette[${u.uPalette.value.length}]; attribute float aFade, aWalk; varying vec2 vUv; varying vec3 vC;
      void main() { vUv = uv; vC = uPalette[gl_InstanceID * ${S} + ${E}] * aFade * (aWalk > 0.5 ? 0.0 : 1.0); // (no board, no glow)
        // Lie flat on the slope, not tipped with the edge: keep the board's heading and pitch, drop its roll,
        // and sit a little low so a carving board's pool sinks into the snow rather than floating over it.
        vec3 f = normalize(mat3(instanceMatrix)[2]);
        vec3 r = normalize(cross(vec3(0.0, 1.0, 0.0), f));
        vec3 up = cross(f, r);
        vec3 p = instanceMatrix[3].xyz - up * 0.03 + r * position.x + up * position.y + f * position.z;
        ${under ? 'p = (instanceMatrix * vec4(position + vec3(0.0, -0.025, 0.0), 1.0)).xyz;' : ''}
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
    fragmentShader: `uniform float uGlow; varying vec2 vUv; varying vec3 vC;
      void main() { vec2 d = (vUv - 0.5) * 2.0; ${under
        ? 'float a = pow(max(0.0, 1.0 - length(d * vec2(1.0, 0.92))), 1.6) * uGlow * 1.3;'
        : 'float a = (pow(max(0.0, 1.0 - length(d * vec2(1.0, 0.9))), 2.2) * 0.9 + exp(-dot(d * vec2(4.2, 1.9), d * vec2(4.2, 1.9)) * 1.6) * 1.4) * uGlow;'} gl_FragColor = vec4(vC * a, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
  });
  // A rider faded out (run over, slot empty) takes its pool with it: share the crew's fade.
  const geo = under ? underGlowGeometry() : groundGlowGeometry();
  const fade = crew.geometry.getAttribute('aFade');
  if (fade) geo.setAttribute('aFade', fade).setAttribute('aWalk', crew.geometry.getAttribute('aWalk'));
  const pool = new THREE.InstancedMesh(geo, mat, crew.count);
  pool.instanceMatrix = crew.instanceMatrix;
  pool.frustumCulled = false;
  pool.renderOrder = 1;
  pool.onBeforeRender = () => { pool.count = u.uGlow.value > 0.01 ? crew.count : 0; };
  return pool;
}

/** Every group of up to this many riders has room for as many outfits: so ghosts, friends and the helicopter's crew share one shader. */
const WARDROBE = 8;

/**
 * One body mesh drawn for up to `max` riders, refilled every frame with those to show: each comes
 * with their own outfit, so a rider keeps their clothes whichever mesh (detail) draws them.
 */
export class CrewCut {
  readonly look: CrewUniforms;
  readonly mesh: THREE.InstancedMesh;
  readonly pose: THREE.InstancedBufferAttribute;
  readonly weight: THREE.InstancedBufferAttribute;
  /** How solid each one is, and how clear of the lens (that part leaves their shadow alone). */
  private readonly fade: THREE.InstancedBufferAttribute;
  /** Off the board: 1 = as pictured, the board folded away, 2 = walking on bones of their own (`bones`). */
  private readonly walk: THREE.InstancedBufferAttribute;
  private readonly bones: THREE.DataTexture;
  private walkers = false;
  dressed = false;
  n = 0;

  constructor(readonly max: number, shadows: boolean) {
    const dyn = (size: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(max * size), size).setUsage(THREE.DynamicDrawUsage);
    this.fade = dyn(2);
    this.walk = dyn(1);
    this.pose = dyn(4);
    this.weight = dyn(4);
    this.look = crewUniforms(Math.max(max, WARDROBE));
    this.look.uBones.value = this.bones = boneTexture(max);
    this.mesh = new THREE.InstancedMesh(this.attach(standIn({ uv: 2, color: 3, aSlot: 1, aSkinB: 4, aSkinW: 4 })), crewMaterial(this.look), max);
    this.mesh.add(crewGroundGlow(this.look, this.mesh)); // neon pool under each board at night
    this.mesh.add(crewGroundGlow(this.look, this.mesh, true)); // and the underglow riding with it
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.castShadow = shadows;
    this.mesh.customDepthMaterial = crewShadowMaterial(this.look);
  }

  /** Wear this body: its baked poses (`poses`, unless baked into this cut's own look) and vertices, with this mesh's riders. */
  wear(body: THREE.BufferGeometry, poses?: CrewUniforms): void {
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv', 'color', 'aSlot', 'aSkinB', 'aSkinW']) g.setAttribute(name, body.getAttribute(name));
    g.setIndex(body.index);
    this.mesh.geometry = this.attach(g);
    if (poses && poses !== this.look) {
      this.look.uPoses.value = poses.uPoses.value;
      this.look.uPoseSize.value.copy(poses.uPoseSize.value);
      this.look.uDeck.value = poses.uDeck.value;
    }
    this.dressed = true;
  }

  private attach(g: THREE.BufferGeometry): THREE.BufferGeometry {
    return g.setAttribute('aFade', this.fade).setAttribute('aWalk', this.walk).setAttribute('aPose', this.pose).setAttribute('aWeight', this.weight);
  }

  /** Add a rider; their poses are written by the caller at the index returned. */
  add(m: THREE.Matrix4, fade: number, outfit: readonly THREE.Color[], walking = false, clear = 1): number {
    const i = this.n++;
    this.walk.setX(i, walking ? 1 : 0);
    this.mesh.setMatrixAt(i, m);
    this.fade.setXY(i, fade, clear);
    for (let c = 0; c < outfit.length; c++) this.look.uPalette.value[i * outfit.length + c]!.copy(outfit[c]!);
    return i;
  }

  /** Rider `i` (as added, `walking`) is on foot, standing as the puppet does now. */
  walkAs(i: number, puppet: Puppet): void {
    this.walk.setX(i, 2);
    (this.bones.image.data as Float32Array).set(puppet.bones, i * puppet.bones.length);
    this.walkers = true;
  }

  flush(): void {
    if (this.walkers) this.bones.needsUpdate = true;
    this.walkers = false;
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n === 0) return;
    this.mesh.instanceMatrix.needsUpdate = this.fade.needsUpdate = this.walk.needsUpdate = this.pose.needsUpdate = this.weight.needsUpdate = true;
  }
}
