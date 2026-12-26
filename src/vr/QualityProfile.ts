/**
 * Render budgets. "quest" targets standalone Quest 3 at 90 Hz (72 Hz floor): terrain LOD (fine
 * near ring + coarse far ring), smaller shadow map and frustum, fewer trees, lower-res backdrop.
 */
export interface QualityProfile {
  name: 'desktop' | 'quest';
  pixelRatioCap: number;
  shadowMapSize: number;
  /** Half-size of the sun's shadow frustum, metres. */
  shadowExtent: number;
  /** The rider's own shadow map: what throws it is drawn with points closer than this as one (metres; 0 = every triangle). */
  riderShadowCell: number;
  /** Near terrain ring: chunks ahead, grid cell (m), rendered width (m), trees per chunk. */
  nearAhead: number;
  nearCell: number;
  nearWidth: number;
  nearTrees: number;
  /** Metres from which a spruce is drawn with its lightest model. */
  distantTrees: number;
  /** Near-ring tiling: width split (2 -> 3 columns, 1 -> 2 wider columns) and chunks per tile row.
   * Fewer, bigger tiles = fewer draw calls (each tile is one, plus one more if it casts shadows). */
  nearTileSplit: number;
  nearRowsPerTile: number;
  /** Far ring (0 chunks = disabled): starts after the near ring. */
  farAhead: number;
  farCell: number;
  farWidth: number;
  /** Mountain backdrop segments around the ring. */
  rangeSegments: number;
  /** Budgets checked by telemetry (per eye in XR). */
  maxTriangles: number;
  maxDrawCalls: number;
  /** XR: preferred refresh rates in order, foveation level, framebuffer scale. */
  frameRates: number[];
  foveation: number;
  framebufferScale: number;
}

export const DESKTOP: QualityProfile = {
  name: 'desktop', pixelRatioCap: 1.5, shadowMapSize: 2048, shadowExtent: 56, riderShadowCell: 0,
  // Finer 1.6 m near mesh + 8 m far ring spanning ~1.7 km wide & ~1.6 km down-valley inside the 1M triangle budget.
  nearAhead: 22, nearCell: 1.6, nearWidth: 384, nearTrees: 130, distantTrees: Infinity, nearTileSplit: 2, nearRowsPerTile: 1,
  farAhead: 26, farCell: 8, farWidth: 1664, rangeSegments: 576,
  maxTriangles: 1_000_000, maxDrawCalls: 300, frameRates: [120, 90], foveation: 0, framebufferScale: 1,
};

export const QUEST: QualityProfile = {
  name: 'quest', pixelRatioCap: 1, shadowMapSize: 1024, shadowExtent: 25,
  riderShadowCell: 0.03,
  nearAhead: 6, nearCell: 2, nearWidth: 220, nearTrees: 60, distantTrees: 80, nearTileSplit: 1, nearRowsPerTile: 2,
  farAhead: 14, farCell: 8, farWidth: 380, rangeSegments: 192,
  maxTriangles: 200_000, maxDrawCalls: 90, frameRates: [90, 72], foveation: 1, framebufferScale: 1,
};

/** Phones and tablets: the light profile; FramePace lowers the resolution further where the frames run slow. */
export const PHONE: QualityProfile = { ...QUEST };

export function pickQuality(param: string | null, isXR: boolean): QualityProfile {
  if (param === 'quest') return QUEST;
  if (param === 'desktop') return DESKTOP;
  // Standalone headsets report themselves as mobile Android browsers.
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  // A console's browser runs beside the system with a reduced graphics budget and little memory:
  // it gets the light profile too (no HDR bloom chain, smaller shadow map, fewer trees).
  if (/Xbox|PlayStation/i.test(ua)) return QUEST;
  if (isXR && /OculusBrowser|Quest/i.test(ua)) return QUEST;
  const touch = typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 1;
  if (/Android|iPhone|iPad|iPod/i.test(ua) || (touch && /Macintosh/i.test(ua))) return PHONE;
  return DESKTOP;
}

/** Triangles one terrain ring draws (terrain only, one pass). */
export function ringTriangles(chunks: number, chunkLength: number, cell: number, width: number): number {
  const ns = Math.round(chunkLength / cell) + 1;
  const nl = Math.round(width / cell) + 1;
  return chunks * (ns - 1) * (nl - 1) * 2;
}
