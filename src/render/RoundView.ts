import * as THREE from 'three';

/** Compass sectors a ring of mountains is sorted into. */
const SECTORS = 36, TURN = Math.PI * 2;

/**
 * For a ring that stands all round the viewer: sorts its triangles by compass direction and draws only
 * those in view, still in one call (the list stands there twice, so a view across the seam is one stretch too).
 * `farFirst`: in every direction the furthest are drawn first, so of all drawn over a pixel the nearest is the last.
 */
export function drawInView(mesh: THREE.Mesh, farFirst = false): void {
  const g = mesh.geometry, at = g.getAttribute('position'), src = farFirst ? byDistance(g) : g.index!.array, n = src.length / 3;
  const of = new Uint8Array(n), start = new Uint32Array(SECTORS * 2 + 1);
  for (let t = 0; t < n; t++) {
    let x = 0, z = 0;
    for (let k = 0; k < 3; k++) { x += at.getX(src[t * 3 + k]!); z += at.getZ(src[t * 3 + k]!); }
    start[(of[t] = sectorOf(Math.atan2(z, x))) + 1]!++;
  }
  for (let s = 0; s < SECTORS; s++) start[s + 1]! += start[s]!;
  for (let s = 1; s <= SECTORS; s++) start[SECTORS + s] = n + start[s]!;
  const next = start.slice(0, SECTORS), out = new Uint32Array(n * 6);
  for (let t = 0; t < n; t++) { const k = next[of[t]!]!++; for (let q = 0; q < 3; q++) out[k * 3 + q] = out[(n + k) * 3 + q] = src[t * 3 + q]!; }
  g.setIndex(new THREE.BufferAttribute(out, 1));
  g.setDrawRange(0, n * 3);
  const way = new THREE.Vector3(), back = new THREE.Matrix4();
  mesh.onBeforeRender = (_r, _s, camera): void => {
    // The view as a round cone that holds all four corners of the picture (in a headset: of both eyes').
    const p = camera.projectionMatrix.elements, wide = Math.atan(Math.hypot((1 + Math.abs(p[8]!)) / p[0]!, (1 + Math.abs(p[9]!)) / p[5]!));
    way.setFromMatrixColumn(camera.matrixWorld, 2).negate().normalize();
    const level = Math.hypot(way.x, way.z);
    // (looking far up or down, the cone holds the pole: then it is all round)
    if (Math.sin(wide) >= level || wide >= Math.PI / 2) { g.setDrawRange(0, n * 3); return; }
    const half = Math.asin(Math.sin(wide) / level);
    way.transformDirection(back.copy(mesh.matrixWorld).invert());
    const mid = Math.atan2(way.z, way.x), first = sectorOf(mid - half) - 1, count = Math.ceil((half * 2) / TURN * SECTORS) + 3; // (a sector more on either side: triangles reach over)
    if (count >= SECTORS) { g.setDrawRange(0, n * 3); return; }
    const a = (first + SECTORS) % SECTORS;
    g.setDrawRange(start[a]! * 3, (start[a + count]! - start[a]!) * 3);
  };
}

/** The triangles of a ring, the furthest from its middle first. */
function byDistance(g: THREE.BufferGeometry): Uint32Array {
  const at = g.getAttribute('position'), src = g.index!.array, n = src.length / 3, key = new Float64Array(n), out = new Uint32Array(n * 3);
  // (distance in tenths of a metre and the triangle's number in one figure: sorted as plain numbers, ten times as fast)
  const N = 2 ** 24;
  for (let t = 0; t < n; t++) { let far = 0; for (let k = 0; k < 3; k++) far += Math.hypot(at.getX(src[t * 3 + k]!), at.getZ(src[t * 3 + k]!)) / 3; key[t] = -Math.round(far * 10) * N - t; }
  key.sort();
  for (let q = 0; q < n; q++) { const t = -key[q]! % N; for (let k = 0; k < 3; k++) out[q * 3 + k] = src[t * 3 + k]!; }
  return out;
}

function sectorOf(angle: number): number {
  const a = angle / TURN;
  return Math.min(SECTORS - 1, Math.floor((a - Math.floor(a)) * SECTORS));
}
