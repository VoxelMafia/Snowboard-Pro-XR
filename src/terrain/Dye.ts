/**
 * The blue a crew sprays along a kicker's edges, as the snow's own mesh carries it: where each vertex lies from
 * the lip and from the edge of the side walls (FeaturePlacer.kickerEdge), and how high the wedge stands there, four bytes in the place of one float of
 * a baked tile. The snow shader draws the line from that at every pixel, so it is as sharp and as straight as the edge
 * itself, whatever the size of the triangles. 0 everywhere: no dye (what a mesh without the attribute reads too).
 */
export const DYE_SCALE = 2;
/** The highest wedge the fourth byte tells, m. */
export const DYE_RISE = 8;

/** Writes `edge` (0..DYE_SCALE twice, 0..1, 0..DYE_RISE) as vertex v's four bytes. */
export function packDye(out: Uint8Array, v: number, edge: Float32Array): void {
  out[v * 4] = Math.round((edge[0]! / DYE_SCALE) * 255);
  out[v * 4 + 1] = Math.round((edge[1]! / DYE_SCALE) * 255);
  out[v * 4 + 2] = Math.round(edge[2]! * 255);
  out[v * 4 + 3] = Math.round(Math.min(1, edge[3]! / DYE_RISE) * 255);
}
