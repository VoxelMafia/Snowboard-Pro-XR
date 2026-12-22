import type { Vector3 } from 'three';
import type { SlopeSpline } from './SlopeSpline';
import type { HeightFn, Tunnels } from './Tunnels';

/** The head keeps this far off a tunnel's wall, m: an eye in the wall looks out through it. */
const HEAD_CLEAR = 0.45;
const at = new Float64Array(2), out = new Float64Array(3);

/**
 * A tunnel's walls and vault hold the rider in: pushes a body that has got into their snow back out of
 * it and takes away the speed it had into them. True where the rider is down in a tunnel.
 */
export function tunnelWalls(tunnels: Tunnels, spline: SlopeSpline, height: HeightFn, st: { position: Vector3; velocity: Vector3 }, hintS: number): boolean {
  spline.project(st.position.x, st.position.z, hintS, at);
  const s = at[0]!, l = at[1]!, h = height(s, l), inside = st.position.y < h - 1;
  if (st.position.y > h - 0.25) return inside;
  const hd = spline.heading(s, l), dx = Math.sin(hd), dz = -Math.cos(hd), rx = Math.cos(hd), rz = Math.sin(hd);
  for (let up = 0.5; up < 2; up += 1.2) {
    const d = tunnels.wallPush(s, l, st.position.y + up, h, height, out, up > 1 ? HEAD_CLEAR : undefined);
    if (d <= 0) continue;
    const nx = out[0]! * dx + out[1]! * rx, ny = out[2]!, nz = out[0]! * dz + out[1]! * rz;
    st.position.x += nx * d; st.position.y += Math.min(0, ny * d); st.position.z += nz * d;
    const vn = st.velocity.x * nx + st.velocity.y * ny + st.velocity.z * nz;
    if (vn < 0) { st.velocity.x -= nx * vn; st.velocity.y -= ny * vn; st.velocity.z -= nz * vn; }
  }
  return inside;
}
