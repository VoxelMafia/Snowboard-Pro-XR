import * as THREE from 'three';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import anton from './fonts/anton-typeface.json';

/** Glyph depth and bevel, in em. */
const DEPTH = 0.25, BEVEL = 0.035;
/** Longest text a block can hold. */
const MAX_CHARS = 40;

/** One glyph, extruded once at load: its front/back caps and its sides as flat vertex lists. */
interface Glyph { caps: Float32Array; capsN: Float32Array; sides: Float32Array; sidesN: Float32Array; advance: number }

function slice(g: THREE.BufferGeometry, name: string, group: THREE.GeometryGroup | undefined): Float32Array {
  const a = g.getAttribute(name).array as Float32Array;
  return group ? a.slice(group.start * 3, (group.start + group.count) * 3) : new Float32Array(0);
}

function buildGlyphs(): Map<string, Glyph> {
  const font = new FontLoader().parse(anton as never);
  const map = new Map<string, Glyph>();
  const res = anton.resolution;
  for (const ch of Object.keys(anton.glyphs)) {
    const data = anton.glyphs[ch as keyof typeof anton.glyphs];
    const shapes = font.generateShapes(ch, 1);
    const geo = new THREE.ExtrudeGeometry(shapes, {
      depth: DEPTH, curveSegments: 3, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: BEVEL * 0.6, bevelSegments: 2,
    });
    geo.computeVertexNormals();
    const [capsG, sidesG] = geo.groups;
    map.set(ch, {
      caps: slice(geo, 'position', capsG), capsN: slice(geo, 'normal', capsG),
      sides: slice(geo, 'position', sidesG), sidesN: slice(geo, 'normal', sidesG),
      advance: data.ha / res,
    });
    geo.dispose();
  }
  return map;
}

/** A line of extruded text in one material pair: two meshes over buffers sized once; a new text only copies vertices. */
class Block {
  readonly group = new THREE.Group();
  width = 0;
  private readonly caps: THREE.BufferGeometry;
  private readonly sides: THREE.BufferGeometry;

  constructor(private readonly glyphs: Map<string, Glyph>, face: THREE.Material, side: THREE.Material) {
    let capMax = 0, sideMax = 0;
    for (const g of glyphs.values()) { capMax = Math.max(capMax, g.caps.length); sideMax = Math.max(sideMax, g.sides.length); }
    const make = (n: number): THREE.BufferGeometry => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * MAX_CHARS), 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * MAX_CHARS), 3).setUsage(THREE.DynamicDrawUsage));
      geo.setDrawRange(0, 0);
      // (else three measures the whole buffer, letters or not, in the frame the first trick is shown)
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
      return geo;
    };
    this.caps = make(capMax);
    this.sides = make(sideMax);
    const sideMesh = new THREE.Mesh(this.sides, side), capMesh = new THREE.Mesh(this.caps, face);
    sideMesh.frustumCulled = capMesh.frustumCulled = false;
    sideMesh.renderOrder = 48; capMesh.renderOrder = 49;
    this.group.add(sideMesh, capMesh);
  }

  /** Lays the text out from x = 0, baseline y = 0; called only when the words change. */
  set(text: string): void {
    let x = 0, nc = 0, ns = 0;
    const cp = this.caps.getAttribute('position') as THREE.BufferAttribute, cn = this.caps.getAttribute('normal') as THREE.BufferAttribute;
    const sp = this.sides.getAttribute('position') as THREE.BufferAttribute, sn = this.sides.getAttribute('normal') as THREE.BufferAttribute;
    const cpa = cp.array as Float32Array, cna = cn.array as Float32Array, spa = sp.array as Float32Array, sna = sn.array as Float32Array;
    const n = Math.min(text.length, MAX_CHARS);
    for (let i = 0; i < n; i++) {
      const g = this.glyphs.get(text[i]!) ?? this.glyphs.get(' ')!;
      nc = copy(cpa, cna, nc, g.caps, g.capsN, x);
      ns = copy(spa, sna, ns, g.sides, g.sidesN, x);
      x += g.advance;
    }
    this.width = x;
    this.caps.setDrawRange(0, nc / 3);
    this.sides.setDrawRange(0, ns / 3);
    for (const a of [cp, cn, sp, sn]) { a.clearUpdateRanges(); a.addUpdateRange(0, a === cp || a === cn ? nc : ns); a.needsUpdate = true; }
  }
}

function copy(pos: Float32Array, nrm: Float32Array, at: number, src: Float32Array, srcN: Float32Array, dx: number): number {
  for (let i = 0; i < src.length; i += 3) {
    pos[at + i] = src[i]! + dx; pos[at + i + 1] = src[i + 1]!; pos[at + i + 2] = src[i + 2]!;
    nrm[at + i] = srcN[i]!; nrm[at + i + 1] = srcN[i + 1]!; nrm[at + i + 2] = srcN[i + 2]!;
  }
  return at + src.length;
}

/**
 * The trick name as real extruded type: Anton, white glowing face, dark navy sides, points in gold.
 * Four draw calls while it shows, none once faded. Put `group` on the camera.
 */
export class TrickText3D {
  readonly group = new THREE.Group();
  private readonly name: Block;
  private readonly plus: Block;
  private readonly mats: THREE.MeshStandardMaterial[];
  private readonly pivot = new THREE.Group();
  /** Em size in metres and the widest the line may get. */
  constructor(private readonly em = 0.115, private readonly maxWidth = 1.1) {
    const glyphs = buildGlyphs();
    const common = { transparent: true, fog: false, depthWrite: true } as const;
    const face = new THREE.MeshStandardMaterial({ ...common, color: 0xffffff, emissive: 0xdbe9ff, emissiveIntensity: 0.75, roughness: 0.35, metalness: 0 });
    const gold = new THREE.MeshStandardMaterial({ ...common, color: 0xffe08a, emissive: 0xffc94a, emissiveIntensity: 0.6, roughness: 0.3, metalness: 0.2 });
    const side = new THREE.MeshStandardMaterial({ ...common, color: 0x1a3458, emissive: 0x0b1a2e, emissiveIntensity: 0.4, roughness: 0.6, metalness: 0 });
    this.mats = [face, gold, side];
    this.name = new Block(glyphs, face, side);
    this.plus = new Block(glyphs, gold, side);
    this.plus.group.scale.setScalar(0.72);
    this.pivot.add(this.name.group, this.plus.group);
    // Turned a little so the extruded sides show: a slab of type, not a sticker.
    this.group.rotation.set(-0.16, -0.14, 0);
    this.group.add(this.pivot);
    this.group.visible = false;
  }

  /** New words: called only when the trick changes. */
  set(name: string, plus: string): void {
    this.name.set(name.toUpperCase());
    this.plus.set(plus);
    const gap = plus ? 0.3 : 0;
    const w = this.name.width + gap + this.plus.width * 0.72;
    this.plus.group.visible = plus.length > 0;
    this.plus.group.position.x = this.name.width + gap;
    // Centre the line and sit it on its middle so the pop grows from the centre.
    const s = Math.min(this.em, this.maxWidth / Math.max(w, 1e-3));
    this.pivot.scale.setScalar(s);
    this.pivot.position.set((-w / 2) * s, -0.36 * s, (-DEPTH / 2) * s);
  }

  /** Per frame: `age` seconds since the trick landed; `show`/`fade` as the page text. */
  /** Extra size on top of the pop (the flat screen shows it larger than the headset needs). */
  size = 1;

  update(age: number, show: number, fade: number): void {
    const o = age < show ? 1 : Math.max(0, 1 - (age - show) / fade);
    this.group.visible = o > 0;
    if (o <= 0) return;
    for (let i = 0; i < this.mats.length; i++) this.mats[i]!.opacity = o;
    // 125 % down to 100 % in a quarter second, with a small overshoot.
    const t = Math.min(1, age / 0.28), back = 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
    this.group.scale.setScalar(this.size * (1.25 - 0.25 * back));
  }
}
