/**
 * Gullies and ribs that run down the fall line and branch, without simulating any water: waves drawn
 * across the slope, fine ones turned a little by the coarse ones they run into. (The idea is Clay John's
 * and Rune Skovbo Johansen's "erosion filter"; this is our own writing of it.)
 *
 * One wave turned by a slope that changes from place to place would tear, the more the further it is from
 * the point it turns about. So the plane is cut in cells, each with a point of its own, and the waves of
 * the cells round a place are blended there as (cosine, sine) pairs.
 */
const WAVES = 1.15; // ribs per cell
const TURN = Math.PI * 2 * WAVES;

/** 32 random bits for a cell. */
const hash = (x: number, z: number): number => {
  let h = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h = Math.imul(h ^ (h >>> 16), 668265263);
  return h ^ (h >>> 15);
};

/**
 * At (x, z), in cells, on a slope falling along the unit vector (dx, dz): out[0] = 1 on a rib .. -1 in a
 * gully, out[1] = how that rises across the slope (towards (-dz, dx)), per cell, from -1 to 1 times TURN.
 */
export function gully(x: number, z: number, dx: number, dz: number, out: Float64Array): void {
  const ix = Math.floor(x), iz = Math.floor(z);
  let c = 0, s = 0, n = 1e-6;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const h = hash(ix + i, iz + j), vx = x - (ix + i + 0.15 + 0.7 * (h & 0xffff) / 65536), vz = z - (iz + j + 0.15 + 0.7 * (h >>> 16) / 65536);
    const near = 1 - (vx * vx + vz * vz) / 1.3225;
    if (near <= 0) continue;
    const w = near * near * near, turn = (vz * dx - vx * dz) * TURN;
    c += w * Math.cos(turn); s += w * Math.sin(turn); n += w;
  }
  // Where neighbours disagree their waves cancel; stretched back to full height, short of the very middle.
  const len = Math.sqrt(c * c + s * s) / n, k = Math.min(1 / Math.max(len, 1e-6), 2) / n;
  out[0] = c * k; out[1] = -s * k;
}

/** The same in the shader: `gully(p, down)`, p in cells. (Hash without sine: the same on every graphics card.) */
export const GULLY_GLSL = /* glsl */ `
  const float GULLY_TURN = ${TURN.toFixed(5)};
  vec2 cellPoint(vec2 i) { vec3 q = fract(vec3(mod(i.xyx + 512.0, 1024.0)) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return 0.15 + 0.7 * fract((q.xx + q.yz) * q.zy); }
  vec2 gully(vec2 p, vec2 down) {
    vec2 i = floor(p); vec3 sum = vec3(0.0, 0.0, 1e-6);
    for (int k = 0; k < 9; k++) {
      vec2 o = i + vec2(k % 3 - 1, k / 3 - 1), v = p - o - cellPoint(o);
      float w = max(0.0, 1.0 - dot(v, v) / 1.3225), a = dot(v, vec2(-down.y, down.x)) * GULLY_TURN;
      sum += w * w * w * vec3(cos(a), sin(a), 1.0);
    }
    float len = length(sum.xy) / sum.z;
    return vec2(sum.x, -sum.y) * (min(1.0 / max(len, 1e-4), 2.0) / sum.z);
  }`;
