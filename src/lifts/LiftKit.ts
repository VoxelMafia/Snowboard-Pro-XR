import * as THREE from 'three';
import { Bag, PLAIN, type Detail } from '../render/Shapes';
import { snowGrain, snowRipples } from '../render/SnowGrain';
import { DECALS, NUMBER_COLS, NUMBER_H, NUMBER_W, liftPicture, type Decal } from './LiftPicture';

/**
 * What the gondola and the chairlift are built with. Everything that moves in them moves on the
 * graphics card: wheels turn, doors slide, safety bars and bubbles swing and riders sit down by a few
 * numbers written into each corner (`Move`) and four per carrier (aLive), so a whole lift is a handful
 * of draws and nothing is computed per wheel.
 */

/** What a surface is. */
export const enum Skin {
  /** Rubber, concrete, wood. */ Dull,
  /** Galvanised or painted steel. */ Satin,
  /** Lacquer that mirrors sky and snow. */ Gloss,
  /** The same in the carrier's own colour. */ Own,
  /** A lamp: dull by day, bright at night. */ Lamp,
  /** A lit panel or screen: always a little bright. */ Lit,
  /** Showing the carrier's number out of the picture. */ Number,
  Snow,
  /** Clothes: a colour of each rider's own. */ Clothes,
}

/** How a corner moves. The four numbers are the pivot (or the way) and an amount. */
export const enum Move {
  Still,
  /** Turns about the axle (x) or the shaft (y) at the pivot, `amount` radians a second. */ SpinX, SpinY,
  /** Swings about x at the pivot, `amount` radians when the carrier is fully open. */ Hinge,
  /** Slides out (x) and then along (z) as the doors open. */ Slide,
  /** Belongs to the rider in seat `amount`: not there when the seat is empty. */ Rider,
  /** A foundation: from the pivot's y, y from 0 to -1 is stretched down to the ground. */ Deep,
  /** Rides up with a taller tower. */ Lift,
  /** SpinX, and up with a taller tower. */ LiftSpinX,
  /** A mast: stretched from its foot; the pivot's y is its height as built. */ Mast,
}

/** Moves and amounts share one number in the corner: move * 100 + 50 + amount. */
const pack = (move: Move, amount: number): number => move * 100 + 50 + amount;
/** The clock starts over after this many seconds, when every wheel (rates in tenths) is back where it began. */
const ROUND = Math.PI * 20;
const tenth = (rate: number): number => Math.round(rate * 10) / 10;

const n0 = new THREE.Vector3(), v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const c0 = new THREE.Color();

export class LiftBag extends Bag {
  private readonly skins: number[] = [];
  private readonly moves: number[] = [];
  private skin: Skin = Skin.Dull;
  private readonly mv: [number, number, number, number] = [0, 0, 0, pack(Move.Still, 0)];

  /** `mirrored`: everything is laid the other way round in x (pictures still read the right way). */
  constructor(how: Detail, readonly mirrored = false) { super(how); }

  /** The surface of what is laid next. */
  is(skin: Skin): this { this.skin = skin; return this; }

  /** Everything laid inside `lay` moves like this. */
  moving(move: Move, x: number, y: number, z: number, amount: number, lay: () => void): this {
    const was = [...this.mv];
    const spin = move === Move.SpinX || move === Move.SpinY || move === Move.LiftSpinX;
    this.mv[0] = this.mirrored ? -x : x; this.mv[1] = y; this.mv[2] = z;
    this.mv[3] = pack(move, spin ? tenth(this.mirrored && move === Move.SpinY ? -amount : amount) : amount);
    lay();
    this.mv.splice(0, 4, ...(was as [number, number, number, number]));
    return this;
  }

  override vert(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, u: number, v: number): void {
    const s = this.mirrored ? -1 : 1;
    this.pos.push(p.x * s, p.y, p.z); this.nor.push(n.x * s, n.y, n.z); this.col.push(c.r, c.g, c.b); this.uv.push(u, v);
    this.skins.push(this.skin); this.moves.push(this.mv[0], this.mv[1], this.mv[2], this.mv[3]);
  }

  tube(r0: number, r1: number, h: number, x: number, y: number, z: number, hex: number, sides: number, open = false): this {
    return this.add(new THREE.CylinderGeometry(r1, r0, h, this.sides(sides), 1, open).translate(x, y + h / 2, z), hex);
  }

  /** A wheel on an axle along x, w wide. */
  wheel(r: number, w: number, x: number, y: number, z: number, hex: number, sides: number): this {
    return this.add(new THREE.CylinderGeometry(r, r, w, this.sides(sides)).rotateZ(Math.PI / 2).translate(x, y, z), hex);
  }

  /** A curved skin: `at` gives its place for (u, v), `what` its colour (null: a hole). Faces look away from `core`. */
  sheet(us: readonly number[], vs: readonly number[], at: (u: number, v: number, out: THREE.Vector3) => THREE.Vector3, core: (p: THREE.Vector3, out: THREE.Vector3) => THREE.Vector3, what: (u: number, v: number) => number | null): this {
    const normal = (u: number, v: number, out: THREE.Vector3): THREE.Vector3 => {
      const e = 1e-3;
      at(u + e, v, v3); at(u - e, v, v4); v3.sub(v4);
      at(u, v + e, v1); at(u, v - e, v2); v1.sub(v2);
      out.crossVectors(v3, v1);
      if (out.lengthSq() < 1e-16) out.set(0, 1, 0);
      at(u, v, v4); core(v4, v2); v4.sub(v2);
      if (out.dot(v4) < 0) out.negate();
      return out.normalize();
    };
    const p = [0, 1, 2, 3].map(() => new THREE.Vector3()), n = [0, 1, 2, 3].map(() => new THREE.Vector3());
    for (let i = 0; i + 1 < us.length; i++) for (let j = 0; j + 1 < vs.length; j++) {
      const hex = what((us[i]! + us[i + 1]!) / 2, (vs[j]! + vs[j + 1]!) / 2);
      if (hex === null) continue;
      c0.set(hex);
      ([[us[i]!, vs[j]!], [us[i]!, vs[j + 1]!], [us[i + 1]!, vs[j + 1]!], [us[i + 1]!, vs[j]!]] as const).forEach(([u, v], k) => { at(u, v, p[k]!); normal(u, v, n[k]!); });
      n0.crossVectors(v1.subVectors(p[1]!, p[0]!), v2.subVectors(p[2]!, p[0]!));
      if (n0.lengthSq() < 1e-14) n0.crossVectors(v1.subVectors(p[2]!, p[0]!), v2.subVectors(p[3]!, p[0]!));
      for (const k of n0.dot(n[0]!) + n0.dot(n[2]!) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) this.vert(p[k]!, n[k]!, c0, PLAIN.x, PLAIN.y);
    }
    return this;
  }

  /** A picture w by h at (x, y, z), looking along `yaw` (0 = +z, a quarter turn = +x), tipped back by `tip`. */
  decal(what: Decal, w: number, h: number, x: number, y: number, z: number, yaw = 0, tip = 0): this {
    if (this.how === 'far' && w * h < 0.6) return this;
    const [u0, vv0, u1, vv1] = DECALS[what];
    const turn = new THREE.Euler(-tip, yaw, 0, 'YXZ');
    n0.set(0, 0, 1).applyEuler(turn); c0.set(0xffffff);
    const corner = (a: number, b: number): void => {
      v0.set((a - 0.5) * w, (b - 0.5) * h, 0).applyEuler(turn); v0.x += x; v0.y += y; v0.z += z;
      const across = this.mirrored ? 1 - a : a;
      this.vert(v0, n0, c0, u0 + (u1 - u0) * across, vv0 + (vv1 - vv0) * b);
    };
    corner(0, 0); corner(1, 0); corner(1, 1); corner(0, 0); corner(1, 1); corner(0, 1);
    return this;
  }

  /** Corners as the lifts' shader reads them: 40 bytes each. */
  override build(): THREE.BufferGeometry {
    const n = this.skins.length, g = new THREE.BufferGeometry();
    const nor = new Int8Array(n * 4), col = new Uint8Array(n * 4), uv = new Uint16Array(n * 2), order = this.order(n);
    const pos = new Float32Array(n * 3), mv = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const k = order(i);
      for (let a = 0; a < 3; a++) {
        pos[i * 3 + a] = this.pos[k * 3 + a]!;
        nor[i * 4 + a] = Math.round(this.nor[k * 3 + a]! * 127);
        col[i * 4 + a] = Math.round(Math.sqrt(Math.min(1, Math.max(0, this.col[k * 3 + a]!))) * 255); // (squared again in the shader: dark colours keep their steps)
      }
      col[i * 4 + 3] = this.skins[k]!;
      uv[i * 2] = Math.round(this.uv[k * 2]! * 65535); uv[i * 2 + 1] = Math.round(this.uv[k * 2 + 1]! * 65535);
      for (let a = 0; a < 4; a++) mv[i * 4 + a] = this.moves[k * 4 + a]!;
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true));
    g.setAttribute('aCol', new THREE.BufferAttribute(col, 4, true));
    g.setAttribute('aMove', new THREE.BufferAttribute(mv, 4));
    return g;
  }
  /** Laid the other way round, a triangle's corners go round the other way too. */
  private order(_n: number): (i: number) => number {
    return this.mirrored ? (i) => (i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1) : (i) => i;
  }
}

/** Shared by every lift: the wheels' clock, how dark it is, how many of the seats are taken. */
export const LIFT = { uClock: { value: 0 }, uNight: { value: 0 } };
export function turnWheels(dt: number, night: number): void {
  LIFT.uClock.value = (LIFT.uClock.value + dt) % ROUND;
  LIFT.uNight.value = night;
}

const HEAD = `
  attribute vec4 aCol; attribute vec4 aMove; attribute vec4 aLive; attribute vec3 aTint;
  uniform float uClock;
  vec2 liftTurn(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
  void liftMove(inout vec3 p, inout vec3 n) {
    float k = floor(aMove.w / 100.0), a = aMove.w - k * 100.0 - 50.0, open = aLive.x;
    if (k < 0.5) return;
    if (k < 1.5 || (k > 7.5 && k < 8.5)) { p.yz = aMove.yz + liftTurn(p.yz - aMove.yz, a * uClock); n.yz = liftTurn(n.yz, a * uClock); if (k > 7.0) p.y += open + aLive.y * aMove.z; }
    else if (k < 2.5) { p.zx = aMove.zx + liftTurn(p.zx - aMove.zx, a * uClock); n.zx = liftTurn(n.zx, a * uClock); }
    else if (k < 3.5) { p.yz = aMove.yz + liftTurn(p.yz - aMove.yz, a * open); n.yz = liftTurn(n.yz, a * open); }
    else if (k < 4.5) { p.x += aMove.x * smoothstep(0.0, 0.25, open); p.z += aMove.z * smoothstep(0.15, 1.0, open); }
    else if (k < 5.5) { if (aLive.y <= 0.0 || fract(aLive.y * (7.13 + a * 3.77)) > 0.62) p = aMove.xyz; }
    else if (k < 6.5) p.y = aMove.y + p.y * open;
    else if (k < 7.5) p.y += open + aLive.y * p.z;
    else p.y *= 1.0 + open / aMove.y;
  }`;

/**
 * Snow on roofs and decks looks like the snow of the slope beside it (render/SnowMaterial: change both together): its
 * grain and wind ripples out of the same pictures, and its light in the shade. All of it is part of the one shader the
 * lifts have, behind their skin number: a shader of its own would be one more to wait for at the start.
 */
const IS_SNOW = `abs(liftSkin - ${Skin.Snow}.0) < 0.5`;
const SNOW_SHAPE = `vec2 snowDx = dFdx(vHall.xz), snowDy = dFdy(vHall.xz);
        if (${IS_SNOW}) {
          // (each picture turned another way, so that their repeats never line up; the ripples to the wind, in patches, and fainter than on the open slope: a roof is no ridge)
          const mat2 A = mat2(0.80, 0.60, -0.60, 0.80), B = mat2(0.94, -0.34, 0.34, 0.94), W = mat2(0.42, 0.907, -0.907, 0.42);
          float away = length(vViewPosition);
          vec3 wide = snowTile(uGrain, B / 23.0, snowDx, snowDy);
          vec2 g = snowTile(uGrain, mat2(1.0 / 0.7), snowDx, snowDy).xy * 0.21 * (1.0 - smoothstep(6.0, 22.0, away));
          g += snowTile(uGrain, A / 3.7, snowDx, snowDy).xy * A * 0.15 + wide.xy * B * 0.20;
          g += snowTile(uRipples, W / 5.4, snowDx, snowDy).xy * W * 0.17 * smoothstep(-0.02, 0.2, wide.z) * (1.0 - smoothstep(70.0, 220.0, away));
          vec3 side = normalize(vSide), up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          normal = normalize(normal - side * g.x - cross(side, up) * g.y);
        }`;
const SNOW_LIGHT = `if (${IS_SNOW}) {
          vec3 lit = outgoingLight - totalEmissiveRadiance, white = vec3(0.299, 0.587, 0.114);
          float edge = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), sunlit = smoothstep(0.01, 0.12, dot(reflectedLight.directDiffuse, white));
          lit *= mix(vec3(0.94, 0.97, 1.04), vec3(1.0), sunlit);
          lit = mix(lit, dot(lit, white) * vec3(0.95, 0.99, 1.06), (1.0 - sunlit) * 0.78); // (snow is white: the sky alone would dye it blue)
          lit += vec3(0.07, 0.085, 0.11) * pow(edge, 4.0) * (1.0 - 0.5 * sunlit);
          outgoingLight = lit * vec3(0.97, 1.0, 1.08) + vec3(0.09, 0.105, 0.13) * edge * edge * sunlit + totalEmissiveRadiance;
        }`;

function patch(m: THREE.Material, glass: boolean): void {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uClock = LIFT.uClock; sh.uniforms.uNight = LIFT.uNight;
    if (!glass) { sh.uniforms.uGrain = { value: snowGrain() }; sh.uniforms.uRipples = { value: snowRipples() }; }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${HEAD}\nvarying vec4 vLift; varying vec3 vOwn; varying vec4 vHall; varying vec3 vSide;`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vec3 liftAt = position; liftMove(liftAt, objectNormal);
        float liftSkin = floor(aCol.a * 255.0 + 0.5);
        vLift = vec4(aCol.rgb * aCol.rgb, liftSkin);
        float who = aMove.w - floor(aMove.w / 100.0) * 100.0 - 50.0;
        vOwn = liftSkin > ${Skin.Clothes}.0 - 0.5 ? 0.12 + 0.55 * pow(vec3(0.5) + 0.5 * cos(6.2831853 * (fract(aLive.y * 13.7 + who * 0.37) + vec3(0.0, 0.33, 0.67))), vec3(1.6)) : aTint;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = liftAt; vHall = vec4(position, aLive.w); vSide = (modelViewMatrix * vec4(instanceMatrix[0].xyz, 0.0)).xyz;');
    if (!glass) sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
        if (abs(aCol.a * 255.0 - ${Skin.Number}.0) < 0.5) vMapUv += vec2(mod(aLive.z, ${NUMBER_COLS}.0) * ${NUMBER_W.toFixed(6)}, -floor(aLive.z / ${NUMBER_COLS}.0) * ${NUMBER_H.toFixed(6)});`);
    const own = `vec3 liftCol = vLift.rgb; float liftSkin = floor(vLift.a + 0.5);
        if (abs(liftSkin - ${Skin.Own}.0) < 0.5 || abs(liftSkin - ${Skin.Clothes}.0) < 0.5) liftCol *= vOwn;
        diffuseColor.rgb *= liftCol;`;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight; varying vec4 vLift; varying vec3 vOwn; varying vec4 vHall; varying vec3 vSide;\nuniform sampler2D uGrain, uRipples;\nvec3 snowTile(sampler2D t, mat2 m, vec2 dx, vec2 dy) { return textureGrad(t, m * vHall.xz, m * dx, m * dy).xyz - 0.502; }')
      .replace('#include <color_fragment>', `#include <color_fragment>\n${own}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        bool liftShines = liftSkin > ${Skin.Gloss}.0 - 0.5 && liftSkin < ${Skin.Own}.0 + 0.5;
        ${glass ? '' : `roughnessFactor = liftShines ? 0.28 : abs(liftSkin - ${Skin.Satin}.0) < 0.5 ? 0.45 : 0.86;`}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${glass ? '' : `if (vHall.w > 0.0 && !(liftSkin > ${Skin.Snow}.0 - 0.5 && vHall.y > 3.0)) {
          // A lit hall at night: warm light on floor, walls and ceiling, fading out at its open sides.
          vec3 in3 = smoothstep(vec3(7.6, 7.2, 8.8), vec3(4.6, 5.2, 6.2), abs(vHall.xyz - vec3(0.0, 0.6, -3.0))) * step(-0.12, vHall.y);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.76, 0.46) * (0.55 * uNight * vHall.w * in3.x * in3.y * in3.z);
        }
        if (abs(liftSkin - ${Skin.Lamp}.0) < 0.5) totalEmissiveRadiance += diffuseColor.rgb * (0.15 + 3.2 * uNight);
        else if (abs(liftSkin - ${Skin.Lit}.0) < 0.5) totalEmissiveRadiance += diffuseColor.rgb * (0.35 + 1.1 * uNight);`}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_HEMI_LIGHTS > 0
        {
          float face = clamp(dot(geometryViewDir, normal), 0.0, 1.0);
          float f = ${glass ? 'mix(0.09, 0.95, pow(1.0 - face, 4.0))' : `liftShines ? mix(0.07, 0.6, pow(1.0 - face, 4.0)) : abs(liftSkin - ${Skin.Satin}.0) < 0.5 ? 0.05 : 0.0`};
          vec3 r = reflect(-geometryViewDir, normal), up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float h = dot(r, up);
          vec3 sky = mix(hemisphereLights[0].groundColor * 0.55, hemisphereLights[0].skyColor * mix(1.25, 0.6, smoothstep(0.0, 0.8, h)), smoothstep(-0.06, 0.05, h));
          reflectedLight.indirectSpecular += sky * f;
          ${glass ? 'diffuseColor.a = min(1.0, diffuseColor.a + f * 0.8); totalEmissiveRadiance += vec3(1.0, 0.72, 0.38) * 0.16 * uNight;' : ''}
        }
        #endif`);
    if (!glass) sh.fragmentShader = sh.fragmentShader
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${SNOW_SHAPE}`)
      // (On snow turned away from the sun no grain catches it: each stands in the shade of the next.)
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );',
        `getDirectionalLightInfo( directionalLight, directLight );\n\t\tif (${IS_SNOW}) directLight.color *= smoothstep(-0.02, 0.1, dot(nonPerturbedNormal, directLight.direction));`))
      .replace('#include <opaque_fragment>', `${SNOW_LIGHT}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `lift ${glass}`;
}

export interface LiftLooks { solid: THREE.MeshStandardMaterial; glass: THREE.MeshStandardMaterial; shade: THREE.MeshDepthMaterial }
let looks: LiftLooks | null = null;
/** The lifts' three materials, shared by all of them. */
export function liftLooks(): LiftLooks {
  if (looks) return looks;
  const solid = new THREE.MeshStandardMaterial({ map: liftPicture(), metalness: 0, roughness: 0.8 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
  patch(solid, false); patch(glass, true);
  const shade = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  shade.onBeforeCompile = (sh) => {
    sh.uniforms.uClock = LIFT.uClock;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${HEAD}`)
      .replace('#include <begin_vertex>', 'vec3 transformed = position, liftN = vec3(0.0); liftMove(transformed, liftN);');
  };
  shade.customProgramCacheKey = () => 'lift shade';
  return (looks = { solid, glass, shade });
}

/** One shape drawn up to `max` times, each with its own place, state (aLive) and colour (aTint). */
export class LiftMesh {
  readonly mesh: THREE.InstancedMesh;
  /** open (or depth, or extra height), who sits in it (0 = nobody; a tower: how steeply the rope runs over its wheels), its number, how brightly it is lit inside at night. */
  readonly live: THREE.InstancedBufferAttribute;
  readonly tint: THREE.InstancedBufferAttribute;

  constructor(shape: THREE.BufferGeometry, max: number, glass = false, shadows = false) {
    this.live = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    const l = liftLooks();
    this.mesh = new THREE.InstancedMesh(this.worn(shape), glass ? l.glass : l.solid, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = shadows && !glass; this.mesh.receiveShadow = shadows && !glass;
    this.mesh.customDepthMaterial = l.shade;
    if (glass) this.mesh.renderOrder = 3;
    // (its reach is set by whoever places it: three would work it out from the shape's corners each time)
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
  }

  /** The shape with this mesh's own numbers beside it. */
  worn(shape: THREE.BufferGeometry): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    for (const k of Object.keys(shape.attributes)) g.setAttribute(k, shape.getAttribute(k));
    g.setAttribute('aLive', this.live); g.setAttribute('aTint', this.tint);
    return g;
  }

  put(i: number, m: THREE.Matrix4, open: number, load: number, number: number, hall = 0): void {
    this.mesh.setMatrixAt(i, m);
    this.live.setXYZW(i, open, load, number, hall);
  }

  /** Its own colour, out of a list of them. */
  paint(i: number, from: Float32Array, at: number): void { this.tint.setXYZ(i, from[at]!, from[at + 1]!, from[at + 2]!); }

  /** Show the first `n`. */
  show(n: number): void {
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    if (n > 0) this.mesh.instanceMatrix.needsUpdate = this.live.needsUpdate = this.tint.needsUpdate = true;
  }
}
