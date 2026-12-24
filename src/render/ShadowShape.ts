import type * as THREE from 'three';
import { BufferAttribute } from 'three';

/**
 * Lets `mesh` cast its shadow with far fewer triangles. A pixel of the sun's shadow map is about 5 cm
 * wide, so points nearer to each other than `cell` metres become one of them: the outline stays, arms,
 * board and all. Only the list of triangles is another one, put in place while the shadow map is drawn;
 * the points, and whatever moves them, are the mesh's own, so nothing is drawn or posed twice.
 * `rest`: the points at rest, where the mesh is posed by rewriting them. `part`: a number a point; only those of
 * one part become one, where each part is modelled in a space of its own (or what gives them, asked when they are first needed).
 */
export function castSimply(mesh: THREE.Mesh, cell = 0.03, rest?: ArrayLike<number>, part?: ArrayLike<number> | (() => ArrayLike<number>)): void {
  shapes.set(mesh, { rest, part, made: new Map() });
  let own: THREE.BufferAttribute | null = null;
  mesh.onBeforeShadow = (_r, _o, _c, _s, geometry): void => { own = drawSimply(mesh, geometry, cell); };
  mesh.onAfterShadow = (_r, _o, _c, _s, geometry): void => { if (own) geometry.setIndex(own); };
}

/** What castSimply was told of a mesh, and the lists made of it, one for each `cell` asked for. */
const shapes = new WeakMap<THREE.Mesh, { rest?: ArrayLike<number> | undefined; part?: ArrayLike<number> | (() => ArrayLike<number>) | undefined; made: Map<number, THREE.BufferAttribute> }>();

/**
 * Put the simpler list of `mesh`'s triangles in place for one draw of `geometry` (the mesh's, or one that shares its
 * points): another shadow map, another `cell`. Returns the list that was there, to be put back after the draw; null,
 * and nothing done, while there is none. A mesh castSimply was not told of is taken by its points as they are now.
 */
export function drawSimply(mesh: THREE.Mesh, geometry: THREE.BufferGeometry, cell: number): THREE.BufferAttribute | null {
  const own = geometry.index;
  if (!own) return null;
  let shape = shapes.get(mesh);
  if (!shape) shapes.set(mesh, shape = { made: new Map() });
  let simple = shape.made.get(cell);
  // (made when first needed: a batch has no points before that)
  if (!simple) {
    const { rest, part } = shape;
    shape.made.set(cell, simple = new BufferAttribute(simplified(own.array, rest ?? geometry.getAttribute('position').array, cell, typeof part === 'function' ? part() : part), 1));
  }
  geometry.setIndex(simple);
  return own;
}

/** The triangles of `index` left when all points in one cube of side `cell` (and of one `part`) are one of them. */
export function simplified(index: ArrayLike<number>, at: ArrayLike<number>, cell: number, part?: ArrayLike<number>): Uint32Array {
  const n = at.length / 3, cube = new Map<string, number>(), of = new Uint32Array(n), sum: number[] = [], best: number[] = [], near: number[] = [];
  for (let v = 0; v < n; v++) {
    const key = `${Math.floor(at[v * 3]! / cell)},${Math.floor(at[v * 3 + 1]! / cell)},${Math.floor(at[v * 3 + 2]! / cell)},${part ? part[v]! : 0}`;
    let c = cube.get(key);
    if (c === undefined) { cube.set(key, c = best.length); best.push(v); near.push(Infinity); sum.push(0, 0, 0, 0); }
    of[v] = c;
    for (let a = 0; a < 3; a++) sum[c * 4 + a]! += at[v * 3 + a]!;
    sum[c * 4 + 3]!++;
  }
  // Each cube's point nearest to the middle of its points stands for them.
  for (let v = 0; v < n; v++) {
    const c = of[v]!, k = sum[c * 4 + 3]!, d = Math.hypot(at[v * 3]! - sum[c * 4]! / k, at[v * 3 + 1]! - sum[c * 4 + 1]! / k, at[v * 3 + 2]! - sum[c * 4 + 2]! / k);
    if (d < near[c]!) { near[c] = d; best[c] = v; }
  }
  const out: number[] = [], had = new Set<number>(), m = best.length;
  for (let i = 0; i + 2 < index.length; i += 3) {
    const a = of[index[i]!]!, b = of[index[i + 1]!]!, c = of[index[i + 2]!]!;
    if (a === b || b === c || c === a) continue;
    // (the same three, the same way round, once: turned so that the smallest comes first)
    const [p, q, r] = a < b && a < c ? [a, b, c] : b < c ? [b, c, a] : [c, a, b], key = (p * m + q) * m + r;
    if (had.has(key)) continue;
    had.add(key);
    out.push(best[a]!, best[b]!, best[c]!);
  }
  return Uint32Array.from(out);
}
