import * as THREE from 'three';

/**
 * The jacket and pants as BodyShell wears them: points in the pose they are cut in, bound to its bones.
 * `foldA`, `foldB`: where a point really hangs once the cloth has fallen, riding tall and folded deep; between
 * them the joints decide (BodyShell.commit). `uv` leads into the pictures of the fine folds.
 */
export interface Cut {
  position: Float32Array; normal: Float32Array; index: Uint16Array | Uint32Array;
  /** 0 = the garment's own colour .. 1 = its trim. */
  tint: Float32Array;
  bone: Uint8Array; weight: Float32Array;
  /** Indices of the jacket, then of the pants; the chest flap follows. */
  jacket: number; pants: number;
  folds?: { a: Float32Array; b: Float32Array; uv: Float32Array; bends: [number[], number[]]; open: Float32Array };
}

/** The pictures of the folds (one set for everybody who wears the cut); `uFolded` is each shell's own. */
export const foldUniforms = {
  uFoldA: { value: null as THREE.Texture | null },
  uFoldB: { value: null as THREE.Texture | null },
  uFoldOpen: { value: null as THREE.Texture | null },
};

let asked: Promise<Cut> | null = null;

/**
 * The cut whose folds were made in Blender (tools/clothes: a cloth simulation on the rider's own body), loaded
 * once. Null where there is no page to load it: tests wear the plain cut.
 */
export function foldedCut(): Promise<Cut> | null {
  if (typeof document === 'undefined') return null;
  return asked ??= load(`${import.meta.env.BASE_URL}models/clothes/`);
}

async function load(from: string): Promise<Cut> {
  const picture = async (name: string): Promise<THREE.Texture> => {
    const t = await new THREE.TextureLoader().loadAsync(from + name);
    t.flipY = true;
    t.anisotropy = 4;
    return t;
  };
  const [bin, a, b, open] = await Promise.all([
    fetch(from + 'clothes.bin').then((r) => { if (!r.ok) throw new Error(`clothes.bin: ${r.status}`); return r.arrayBuffer(); }),
    picture('ride.jpg'), picture('deep.jpg'), picture('open.jpg'),
  ]);
  foldUniforms.uFoldA.value = a; foldUniforms.uFoldB.value = b; foldUniforms.uFoldOpen.value = open;
  return unpack(bin);
}

const TYPES = { i1: Int8Array, u1: Uint8Array, i2: Int16Array, u2: Uint16Array };
interface Head { points: number; indices: number; jacket: number; pants: number; span: number; fold: number; bends: [number[], number[]]; blocks: [string, keyof typeof TYPES, number][] }

/** clothes.bin: the length of a JSON head, the head, then its blocks one after the other, each filled up to four bytes. */
export function unpack(bin: ArrayBuffer): Cut {
  const n = new DataView(bin).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(bin, 4, n))) as Head;
  const raw: Record<string, ArrayLike<number>> = {};
  let at = 4 + n;
  for (const [name, type, wide] of head.blocks) {
    const T = TYPES[type], count = name === 'index' ? head.indices : head.points * wide;
    raw[name] = new T(bin, at, count);
    at += Math.ceil((count * T.BYTES_PER_ELEMENT) / 4) * 4;
  }
  const real = (name: string, scale: number): Float32Array => Float32Array.from(raw[name]!, (v) => v * scale);
  const weight = real('weight', 1 / 255);
  for (let i = 0; i < weight.length; i += 4) {
    const sum = weight[i]! + weight[i + 1]! + weight[i + 2]! + weight[i + 3]!;
    for (let k = 0; k < 4; k++) weight[i + k] = weight[i + k]! / sum;
  }
  const open = real('open', 1 / 255);
  return {
    position: real('position', head.span / 32767), normal: real('normal', 1 / 127), index: raw['index'] as Uint16Array, tint: real('tint', 1 / 255),
    bone: raw['bone'] as Uint8Array, weight, jacket: head.jacket, pants: head.pants,
    folds: { a: real('foldA', head.fold / 32767), b: real('foldB', head.fold / 32767), uv: real('uv', 1 / 65535), bends: head.bends, open },
  };
}
