import * as THREE from 'three';

/** Rows and columns of the table; a tile lies at its own row and column modulo these (the faces of the mountain do not meet in it). */
const ROWS = 64, COLS = 64;

/**
 * Which tiles a ring of the terrain draws right now, for the coarser rings: they leave out exactly the ground
 * under them. (It was one rectangle of whole rows, known once all of a ring stood. In flight something is always
 * missing at the edge, and tiles behind stay up until their place is needed: up to a fifth of the ground was drawn
 * twice, the coarse snow showing through the fine in patches.)
 */
export class DrawnTiles {
  /** At each place the row and column of the tile drawn there; -1: none. */
  readonly table: THREE.DataTexture;
  /** Goes up with every change (the trees of a coarser ring are then picked anew). */
  version = 0;
  private readonly data = new Float32Array(ROWS * COLS * 2).fill(-1);

  constructor(readonly tileLength: number, readonly tileWidth: number) {
    this.table = new THREE.DataTexture(this.data, COLS, ROWS, THREE.RGFormat, THREE.FloatType);
    this.table.needsUpdate = true;
  }

  clear(): void { this.data.fill(-1); this.version++; }
  add(row: number, col: number): void {
    const k = place(row, col);
    this.data[k] = row; this.data[k + 1] = col;
    this.table.needsUpdate = true;
  }
  /** Is there a tile over the slope point (s, l)? */
  at(s: number, l: number): boolean {
    const row = Math.floor(s / this.tileLength), col = Math.floor(l / this.tileWidth), k = place(row, col);
    return this.data[k] === row && this.data[k + 1] === col;
  }
}

const mod = (a: number, n: number): number => ((a % n) + n) % n;
const place = (row: number, col: number): number => (mod(row, ROWS) * COLS + mod(col, COLS)) * 2;

/** The most rings one may lie under. */
const RINGS = 2;

/** GLSL: `bool underFiner(vec2 lateralAndS, uDrawnVertex or uDrawnPixel)`: is there finer snow there and an inset all round? One text for every ring. */
export const DRAWN_GLSL = /* glsl */ `
uniform highp sampler2D uDrawn0, uDrawn1;
uniform vec2 uDrawnTile[${RINGS}]; // how long and wide the tiles of each finer ring are, m
uniform vec3 uDrawnVertex[${RINGS}], uDrawnPixel[${RINGS}]; // inset, m, and how many points to look at down the slope and across (0: no such ring)
bool drawnAll(highp sampler2D table, vec2 size, vec3 look, vec2 p) {
  int ns = int(look.y), nl = int(look.z);
  for (int k = 0; k < ns * nl; k++) {
    vec2 q = p + look.x * (2.0 * vec2(k % nl, k / nl) / vec2(nl - 1, ns - 1) - 1.0), tile = floor(q.yx / size);
    if (texelFetch(table, ivec2(tile.y - ${COLS}.0 * floor(tile.y / ${COLS}.0), tile.x - ${ROWS}.0 * floor(tile.x / ${ROWS}.0)), 0).xy != tile) return false;
  }
  return ns > 0;
}
bool underFiner(vec2 p, vec3 look[${RINGS}]) { return drawnAll(uDrawn0, uDrawnTile[0], look[0], p) || drawnAll(uDrawn1, uDrawnTile[1], look[1], p); }
`;

/** Its uniforms, for a ring lying under `rings`: `vertex` and `pixel` metres of finer snow all round. */
export function drawnUniforms(rings: readonly DrawnTiles[], vertex: number, pixel: number): Record<string, THREE.IUniform> {
  if (rings.length > RINGS) throw new Error(`a ring under ${rings.length} others`);
  const all = Array.from({ length: RINGS }, (_, q) => rings[q]);
  // (no further apart than a tile is long: none in between is passed over)
  const look = (inset: number): THREE.Vector3[] => all.map((r) => (r ? new THREE.Vector3(inset, Math.ceil((2 * inset) / r.tileLength) + 1, Math.ceil((2 * inset) / r.tileWidth) + 1) : new THREE.Vector3()));
  return {
    uDrawn0: { value: all[0]?.table ?? null }, uDrawn1: { value: all[1]?.table ?? null },
    uDrawnTile: { value: all.map((r) => new THREE.Vector2(r?.tileLength ?? 1, r?.tileWidth ?? 1)) }, uDrawnVertex: { value: look(vertex) }, uDrawnPixel: { value: look(pixel) },
  };
}
