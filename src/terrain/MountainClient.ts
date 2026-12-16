import type { ChunkGenerator, ChunkSource } from './ChunkGenerator';
import type { TileGrid } from './TileBaker';
import { tileLayout } from './TileBaker';

export interface MountainConfig {
  seed: number;
  /** The ring's own ground grid: spacing and chunk width, metres. */
  cell: number;
  width: number;
  /** Deep loose snow lies on this ring's ground (the near ring, which is the ground physics rides). */
  loose: boolean;
  grid: TileGrid;
}

/** A job out, and the same message back with the buffer filled. */
export interface MountainMessage { tile: boolean; index: number; li: number; s: number; l: number; buffer: ArrayBuffer }

/** Where a TerrainRenderer gets finished tiles from. */
export interface TileSource {
  /** Gone: the renderer bakes its own tiles again. */
  readonly failed: boolean;
  /** Ask for a tile. False when it is busy enough already: ask again next frame. */
  want(index: number, li: number): boolean;
  /** The next finished tile (see TILE, tileLayout), or null. Give it back with release(). */
  take(): Float32Array | null;
  release(data: Float32Array): void;
}

/**
 * The riding thread's end of one mountain thread. Buffers go back and forth and are used again, and
 * only a few jobs are out at a time, so what is needed next is always chosen late.
 */
export class MountainClient implements TileSource, ChunkSource {
  failed = false;
  private readonly worker: Worker;
  private readonly tiles: ArrayBuffer[] = [];
  private readonly chunks: ArrayBuffer[] = [];
  private readonly done: Float32Array[] = [];
  private readonly chunksOut = new Set<number>();
  private readonly out: MountainMessage = { tile: true, index: 0, li: 0, s: 0, l: 0, buffer: new ArrayBuffer(0) };
  private readonly transfer: Transferable[] = [];
  /** The ground whose chunks this thread also makes (near ring only). */
  private ground: ChunkGenerator | null = null;

  constructor(config: MountainConfig, tilesOut = 3) {
    const bytes = tileLayout(config.grid).size * 4;
    for (let i = 0; i < tilesOut; i++) this.tiles.push(new ArrayBuffer(bytes));
    this.worker = new Worker(new URL('./MountainWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<MountainMessage>) => this.receive(e.data);
    this.worker.onerror = (e) => {
      console.warn('mountain thread stopped, building on the riding thread', e.message);
      this.failed = true;
      this.worker.terminate();
    };
    this.worker.postMessage(config);
  }

  /** Make this ground's chunks too: `ground` then asks here and only builds what it cannot wait for. */
  serve(ground: ChunkGenerator): void {
    this.ground = ground;
    ground.source = this;
  }

  /** Where the rider is (what lies far behind is dropped over there too). */
  follow(s: number, l: number): void {
    this.out.s = s;
    this.out.l = l;
  }

  want(index: number, li: number): boolean {
    const b = this.tiles.pop();
    if (!b) return false;
    this.send(true, index, li, b);
    return true;
  }

  take(): Float32Array | null {
    return this.done.length > 0 ? this.done.shift()! : null;
  }

  release(data: Float32Array): void {
    this.tiles.push(data.buffer as ArrayBuffer);
  }

  wantChunk(index: number, li: number): void {
    const key = index * 65536 + li + 32768;
    if (!this.ground || this.chunksOut.size >= 3 || this.chunksOut.has(key)) return;
    this.chunksOut.add(key);
    this.send(false, index, li, this.chunks.pop() ?? new ArrayBuffer(this.ground.chunkFloats * 4));
  }

  /** Heights of a dropped chunk: the next one is written over them. */
  recycle(heights: Float32Array): void {
    if (this.chunks.length < 64) this.chunks.push(heights.buffer as ArrayBuffer);
  }

  private send(tile: boolean, index: number, li: number, buffer: ArrayBuffer): void {
    const m = this.out;
    m.tile = tile; m.index = index; m.li = li; m.buffer = buffer;
    this.transfer[0] = buffer;
    this.worker.postMessage(m, this.transfer);
  }

  private receive(m: MountainMessage): void {
    const data = new Float32Array(m.buffer);
    if (m.tile) { this.done.push(data); return; }
    this.chunksOut.delete(m.index * 65536 + m.li + 32768);
    if (!this.ground?.deliver(m.index, m.li, data)) this.recycle(data);
  }
}
