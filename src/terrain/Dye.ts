/**
 * The blue a crew sprays along a kicker's edges, as the snow's own mesh carries it: where each vertex lies from
 * the lip and from the edge of the side walls (FeaturePlacer.kickerEdge), four bytes in the place of one float of
 * a baked tile. The snow shader draws the line from that at every pixel, so it is as sharp and as straight as the edge
 * itself, whatever the size of the triangles. 0 everywhere: no dye (what a mesh without the attribute reads too).
 */
export const DYE_SCALE = 2;

/** Writes `edge` (0..DYE_SCALE twice, 0..1) as vertex v's four bytes. */
export function packDye(out: Uint8Array, v: number, edge: Float32Array): void {
  out[v * 4] = Math.round((edge[0]! / DYE_SCALE) * 255);
  out[v * 4 + 1] = Math.round((edge[1]! / DYE_SCALE) * 255);
  out[v * 4 + 2] = Math.round(edge[2]! * 255);
}
