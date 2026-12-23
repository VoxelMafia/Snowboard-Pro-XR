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

const f = (x: number): string => x.toFixed(4);

/** GLSL: the tables of `rings`, and `bool <name>(vec2 lateralAndS)`: is there finer snow there and `inset` metres all round? */
export function drawnGlsl(rings: readonly DrawnTiles[], name: string, inset: number): string {
  const all = rings.map((r, q) => {
    // (no further apart than a tile is long: none in between is passed over)
    const ns = Math.ceil((2 * inset) / r.tileLength) + 1, nl = Math.ceil((2 * inset) / r.tileWidth) + 1, one: string[] = [];
    for (let i = 0; i < ns; i++) for (let j = 0; j < nl; j++) {
      one.push(`drawnTile${q}(p + vec2(${f(-inset + (2 * inset * j) / (nl - 1))}, ${f(-inset + (2 * inset * i) / (ns - 1))}))`);
    }
    return `(${one.join(' && ')})`;
  });
  return `bool ${name}(vec2 p) { return ${all.join(' || ')}; }\n`;
}

export function drawnParsGlsl(rings: readonly DrawnTiles[]): string {
  return rings.map((r, q) => /* glsl */ `
uniform highp sampler2D uDrawn${q};
bool drawnTile${q}(vec2 p) {
  vec2 tile = floor(vec2(p.y / ${f(r.tileLength)}, p.x / ${f(r.tileWidth)}));
  return texelFetch(uDrawn${q}, ivec2(tile.y - ${COLS}.0 * floor(tile.y / ${COLS}.0), tile.x - ${ROWS}.0 * floor(tile.x / ${ROWS}.0)), 0).xy == tile;
}
`).join('');
}
