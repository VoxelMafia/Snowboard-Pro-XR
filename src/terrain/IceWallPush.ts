import type { Vector3 } from 'three';
import { BAND, type FeaturePlacer } from './FeaturePlacer';
import { inBlocks, pushFromIce } from './IceWalls';
import type { SlopeSpline } from './SlopeSpline';
import type { HeightFn } from './Tunnels';

/** Of the speed a slanting hit takes, this much is kept, turned along the wall: a glance steers, only a hit nearly head on stops. */
const GLANCE = 0.75;
/** The rider's half width at an ice wall, m. */
const BODY = 0.45;
/** Seconds of a physics step. */
const STEP = 1 / 120;
/** How fast one who is deep in a wall is let out of it, m/s: whoever comes from the air over its low part and meets a higher one is carried aside, not set down metres away. */
const OUT = 12;
/** Where a rider's head is over the snow, how much room it wants, how far a block may lean out over the foot of its wall, m, and how fast the rider gives way to one, m/s. */
const HEAD = 1.55, ROOM = 0.15, LEANS = 4, DUCK = 4;
const at = new Float64Array(2), out = new Float64Array(2);

/**
 * The walls of the glacier keep the rider out: pushes a body that has got into one back out of it, level, and
 * takes away the speed it had into the ice, most of it turned along the wall: whoever grazes one slides on along it. True where it did.
 */
export function iceWallPush(features: FeaturePlacer, spline: SlopeSpline, height: HeightFn, st: { position: Vector3; velocity: Vector3 }, hintS: number): boolean {
  spline.project(st.position.x, st.position.z, hintS, at);
  let s = at[0]!, l = at[1]!, hit = false;
  // (the canyon's rock is no ice: RockWalls)
  if (!features.walled(l)) return false;
  const k = Math.floor(s / features.sectionLength), b = Math.round(l / BAND);
  // (a wall ends inside its own section, but may stand on the seam to the next face)
  for (let c = b - 1; c <= b + 1; c++) {
    if (!features.sectionReady(k, c) || features.sandy(c * BAND)) continue;
    const walls = features.iceWalls(k, c);
    let deep = pushFromIce(walls, s, l, st.position.y, BODY, height, out), most = OUT;
    // (clear of the foot of the wall or just touching it, but a block leans out over it at the height of the head: aside from under it, no harder than a lean)
    if (deep < DUCK * STEP && inBlocks(walls, s, l, st.position.y + HEAD, ROOM, height)) { deep = pushFromIce(walls, s, l, st.position.y, LEANS, height, out); most = DUCK; }
    if (deep <= 0) continue;
    const hd = spline.heading(s, l), ns = out[0]!, nl = out[1]!, nx = Math.sin(hd) * ns + Math.cos(hd) * nl, nz = -Math.cos(hd) * ns + Math.sin(hd) * nl;
    // (what this step brought into the wall is taken back whole: nobody gets into one from the side)
    const vn = st.velocity.x * nx + st.velocity.z * nz, d = Math.min(deep, (most + Math.max(0, -vn)) * STEP);
    st.position.x += nx * d; st.position.z += nz * d;
    s += ns * d; l += nl * d;
    if (vn < 0) {
      const v = st.velocity, was = Math.hypot(v.x, v.z);
      v.x -= nx * vn; v.z -= nz * vn;
      const now = Math.hypot(v.x, v.z), along = now / was;
      if (along > 0.3) { const k = 1 + (was / now - 1) * GLANCE * Math.min(1, (along - 0.3) / 0.3); v.x *= k; v.z *= k; }
    }
    hit = true;
  }
  return hit;
}
