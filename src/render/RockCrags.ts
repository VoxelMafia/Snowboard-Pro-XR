import { Rng } from '../core/Rng';

/**
 * Real rock for the far massif. A heightfield cannot hold a vertical wall: its triangles stretch
 * down every steep face and the granite painted on them smears. These are closed, faceted volumes
 * (aiguilles on the skyline crests, buttress ribs down the steep flanks) with truly vertical faces,
 * stepped ledges that hold snow and sharp dihedral edges.
 *
 * Built once at load into plain arrays that the backdrop appends to its own geometry: no extra
 * draw call, no extra material, nothing touched per frame.
 */
export interface CragField {
  /** Massif height at a point (viewer-relative metres). */
  height(x: number, z: number): number;
  /** Baked sun visibility of the massif at a point, 0..1. */
  vis(x: number, z: number): number;
  r0: number;
  r1: number;
  floor: number;
}

export interface CragMesh {
  /** Three vertices per triangle, unshared, so every face is flat. */
  pos: Float32Array;
  nrm: Float32Array;
  /** Same layout as the backdrop's aShade: sun visibility, sky occlusion, curvature. */
  shade: Float32Array;
  verts: number;
  crags: number;
}

const TAU = Math.PI * 2;
/** Viewer height used for the "is it on screen" test: the range rises up to 700 m as the rider descends. */
const EYE_Y = -300;

/**
 * How much wider than high the range is drawn on the one big mountain (Environment.lowerRange), and the eye's height over
 * its middle there: what a ledge's thickness is measured from. A pixel is about 0.0015 rad.
 */
const FLAT = 0.5, LEDGE_EYE_Y = 200, THIN = 0.0007, THICK = 0.003;

/** The narrowest a triangle looks from the middle, radians. */
export function thickness(p: ArrayLike<number>, k: number): number {
  const u = (q: number): number => Math.atan2(p[k + q * 3 + 2]!, p[k + q * 3]!), w = (q: number): number => (p[k + q * 3 + 1]! - LEDGE_EYE_Y) * FLAT / Math.hypot(p[k + q * 3]!, p[k + q * 3 + 2]!);
  const round = (d: number): number => d - TAU * Math.round(d / TAU);
  const bu = round(u(1) - u(0)), bw = w(1) - w(0), cu = round(u(2) - u(0)), cw = w(2) - w(0);
  return Math.abs(bu * cw - bw * cu) / Math.max(1e-9, Math.hypot(bu, bw), Math.hypot(cu, cw), Math.hypot(cu - bu, cw - bw));
}

interface Site { x: number; z: number; score: number; crest: boolean; gx: number; gz: number; }

export function buildCrags(seed: number, f: CragField, maxTris: number, detail: boolean): CragMesh {
  const rng = new Rng(seed ^ 0x51c7a9);
  const pos = new Float32Array(maxTris * 9);
  const nrm = new Float32Array(maxTris * 9);
  const shade = new Float32Array(maxTris * 9);
  let v = 0; // vertices written

  // ---- 1. Where rock belongs: skyline crests and steep faces the viewer can actually see. ----
  const NA = 420, NJ = 44;
  const rIn = f.r0 * 1.04, rOut = f.r1 * 0.9;
  const sites: Site[] = [];
  const col = new Float32Array(NJ);
  for (let i = 0; i < NA; i++) {
    const a = (i / NA) * TAU, ca = Math.cos(a), sa = Math.sin(a);
    for (let j = 0; j < NJ; j++) {
      const r = rIn * Math.pow(rOut / rIn, j / (NJ - 1));
      col[j] = f.height(ca * r, sa * r);
    }
    let horizon = -Infinity;
    for (let j = 1; j < NJ - 1; j++) {
      const r = rIn * Math.pow(rOut / rIn, j / (NJ - 1));
      const h = col[j]!;
      const elev = (h - EYE_Y) / r;
      const seen = elev >= horizon - 0.035;
      if (elev > horizon) horizon = elev;
      if (!seen || h < f.floor + 420) continue;
      const x = ca * r, z = sa * r;
      const e = 45;
      const gx = (f.height(x + e, z) - f.height(x - e, z)) / (2 * e);
      const gz = (f.height(x, z + e) - f.height(x, z - e)) / (2 * e);
      const slope = Math.hypot(gx, gz);
      const crest = h > col[j - 1]! && h >= col[j + 1]!;
      const near = 1.3 - 0.55 * ((r - rIn) / (rOut - rIn));
      const high = Math.min(1, (h - f.floor - 420) / 900);
      let score = (crest ? 0.75 + 0.5 * high : 0) + Math.min(1, slope / 1.15) * 0.7;
      score *= near * (0.55 + 0.9 * rng.next());
      if (score > 0.5) sites.push({ x, z, score, crest, gx, gz });
    }
  }
  sites.sort((p, q) => q.score - p.score);

  // ---- 2. Greedy pick with spacing, until the triangle budget is spent. ----
  const sides = detail ? 7 : 5;
  const levels = detail ? 5 : 3;
  const ringX = new Float32Array(16 * sides), ringY = new Float32Array(16 * sides), ringZ = new Float32Array(16 * sides);
  const sideJit = new Float32Array(sides), sideAng = new Float32Array(sides);
  const taken: number[] = []; // x, z, radius triples
  let crags = 0;

  const tri = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number,
    ox: number, oz: number, vis: number, ao: number): void => {
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-6) return;
    nx /= l; ny /= l; nz /= l;
    // Outward: away from the tower's axis (a ledge or cap simply faces up).
    const mx = (ax + bx + cx) / 3 - ox, mz = (az + bz + cz) / 3 - oz;
    if (nx * mx + nz * mz + ny * 40 < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const k = v * 3;
    pos[k] = ax; pos[k + 1] = ay; pos[k + 2] = az;
    pos[k + 3] = bx; pos[k + 4] = by; pos[k + 5] = bz;
    pos[k + 6] = cx; pos[k + 7] = cy; pos[k + 8] = cz;
    // A ledge thinner than a pixel cannot be drawn as a white line: it came and went in dashes with every turn of the
    // head. The thinner it looks, the more it is wall like the faces round it: rock with a dust of snow.
    if (ny > 0.35) {
      const t = Math.min(1, Math.max(0, (thickness(pos, k) - THIN) / (THICK - THIN))), wall = 1 - t * t * (3 - 2 * t), m = Math.hypot(mx, mz) || 1;
      nx += (mx / m - nx) * wall; ny += (0.15 - ny) * wall; nz += (mz / m - nz) * wall;
      const n = Math.hypot(nx, ny, nz);
      nx /= n; ny /= n; nz /= n;
    }
    for (let q = 0; q < 3; q++) {
      nrm[k + q * 3] = nx; nrm[k + q * 3 + 1] = ny; nrm[k + q * 3 + 2] = nz;
      shade[k + q * 3] = vis; shade[k + q * 3 + 1] = ao; shade[k + q * 3 + 2] = -0.45;
    }
    v += 3;
  };

  /** One granite tower: stacked irregular polygons that taper in steps to a leaning point. */
  const tower = (cx: number, cz: number, dx: number, dz: number, a: number, b: number, H: number, leanX: number, leanZ: number): void => {
    const ground = f.height(cx, cz);
    const vis = f.vis(cx, cz);
    const twist = rng.next() * TAU;
    for (let s = 0; s < sides; s++) {
      sideAng[s] = twist + ((s + (rng.next() - 0.5) * 0.7) / sides) * TAU;
      sideJit[s] = 0.78 + 0.44 * rng.next();
    }
    let n = 0; // rings written
    let shrink = 1, ox = cx, oz = cz;
    // Each ring lies in its own tilted plane: slanted strata and uneven faces, never stacked discs.
    let tiltU = 0, tiltW = 0;
    const ring = (y: number, rs: number, followGround: boolean): void => {
      for (let s = 0; s < sides; s++) {
        const rr = rs * sideJit[s]! * (0.93 + 0.14 * rng.next());
        const u = Math.cos(sideAng[s]!) * a * rr, w = Math.sin(sideAng[s]!) * b * rr;
        const x = ox + u * dx - w * dz, z = oz + u * dz + w * dx;
        ringX[n * sides + s] = x;
        ringZ[n * sides + s] = z;
        ringY[n * sides + s] = followGround ? Math.min(y, f.height(x, z) - 0.12 * H) : y + (u * tiltU + w * tiltW) * rs;
      }
      n++;
    };
    ring(ground - 0.2 * H, 1.3, true);
    for (let k = 1; k <= levels; k++) {
      const t = k / (levels + 0.6);
      const y = ground + H * t * (0.92 + 0.12 * rng.next());
      const rs = (0.16 + 0.84 * Math.pow(1 - t, 0.5)) * shrink;
      tiltU = (rng.next() - 0.5) * 0.9;
      tiltW = (rng.next() - 0.5) * 0.9;
      ring(y, rs, false);
      // Now and then a step back: the sloping shelf between the two rings holds snow.
      if (k < levels && rng.next() < 0.22) {
        shrink *= 0.7 + 0.14 * rng.next();
        ring(y + H * 0.05, (0.16 + 0.84 * Math.pow(1 - t, 0.5)) * shrink, false);
      }
      ox += (rng.next() - 0.5) * 0.2 * a + leanX;
      oz += (rng.next() - 0.5) * 0.2 * a + leanZ;
    }
    const topY = ground + H;
    // The point sits off-centre: one side falls sheer, the other is a slanting ridge.
    const tx = ox + (rng.next() - 0.5) * 0.5 * a * shrink + leanX, tz = oz + (rng.next() - 0.5) * 0.5 * a * shrink + leanZ;
    for (let r = 0; r < n; r++) {
      const ao0 = 0.5 + 0.5 * (r / n), ao1 = 0.5 + 0.5 * ((r + 1) / n);
      const lit = Math.min(1, vis + 0.35 * (r / n)); // the tops stand in the sun first
      for (let s = 0; s < sides; s++) {
        const s1 = (s + 1) % sides, p = r * sides + s, q = r * sides + s1;
        if (r === n - 1) {
          tri(ringX[p]!, ringY[p]!, ringZ[p]!, ringX[q]!, ringY[q]!, ringZ[q]!, tx, topY, tz, cx, cz, lit, 1);
        } else {
          const p2 = p + sides, q2 = q + sides;
          tri(ringX[p]!, ringY[p]!, ringZ[p]!, ringX[q]!, ringY[q]!, ringZ[q]!, ringX[q2]!, ringY[q2]!, ringZ[q2]!, cx, cz, lit, (ao0 + ao1) / 2);
          tri(ringX[p]!, ringY[p]!, ringZ[p]!, ringX[q2]!, ringY[q2]!, ringZ[q2]!, ringX[p2]!, ringY[p2]!, ringZ[p2]!, cx, cz, lit, (ao0 + ao1) / 2);
        }
      }
    }
  };

  // Worst case one tower can write (every level steps back).
  const towerTris = sides * 2 * (levels * 2 - 1) + sides;

  for (let si = 0; si < sites.length; si++) {
    const s = sites[si]!;
    const relief = Math.min(1, (f.height(s.x, s.z) - f.floor) / 1500);
    const H = (110 + 210 * Math.pow(rng.next(), 1.4)) * (0.75 + 0.6 * relief) * (s.crest ? 1 : 0.8);
    const count = (detail ? 3 : 2) + ((rng.next() * (s.crest ? 4 : 3)) | 0);
    const a = H * (s.crest ? 0.26 + 0.14 * rng.next() : 0.4 + 0.2 * rng.next());
    const spacing = a * 0.95;
    const reach = spacing * count * 0.5 + a;
    let free = true;
    for (let t = 0; t < taken.length; t += 3) {
      const ddx = taken[t]! - s.x, ddz = taken[t + 1]! - s.z, lim = (taken[t + 2]! + reach) * 0.8;
      if (ddx * ddx + ddz * ddz < lim * lim) { free = false; break; }
    }
    if (!free) continue;
    if ((v / 3) + towerTris * count > maxTris) break;
    taken.push(s.x, s.z, reach);
    crags++;

    // Crest: a row of needles along the ridge. Flank: a buttress rib down the fall line.
    const gl = Math.hypot(s.gx, s.gz);
    const rl = Math.hypot(s.x, s.z);
    let dx: number, dz: number;
    if (s.crest || gl < 0.05) { dx = -s.z / rl; dz = s.x / rl; } else { dx = s.gx / gl; dz = s.gz / gl; }
    const turn = (rng.next() - 0.5) * 0.7, ct = Math.cos(turn), st = Math.sin(turn);
    const ex = dx * ct - dz * st, ez = dx * st + dz * ct;
    const peak = rng.next() * (count - 1);
    for (let i = 0; i < count; i++) {
      const along = (i - (count - 1) / 2) * spacing, side = (rng.next() - 0.5) * a * 0.5;
      const env = 1 - 0.55 * Math.min(1, Math.abs(i - peak) / count * 1.6);
      const h = H * env * (0.7 + 0.45 * rng.next());
      // A flank buttress leans back into the slope (gradient points uphill), so it reads as a wall
      // standing out of the face and not as a spike planted on it.
      const lean = s.crest || gl < 0.05 ? 0 : (0.3 * h) / levels / Math.max(0.6, gl);
      tower(s.x + ex * along - ez * side, s.z + ez * along + ex * side, ex, ez, a * (0.8 + 0.4 * rng.next()), a * (0.5 + 0.3 * rng.next()), h,
        gl > 0 ? (s.gx / gl) * lean : 0, gl > 0 ? (s.gz / gl) * lean : 0);
    }
  }

  return { pos, nrm, shade, verts: v, crags };
}
