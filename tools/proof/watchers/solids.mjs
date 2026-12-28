// Is everything you can see near the ride solid too, and is nothing solid that you can't see?
//
// It knows no building by name. It takes the triangles as they are drawn round a place, looks from above and from
// all sides where a body would meet something hard, and throws the rider at it: first with the bare physics (a
// throw costs a millisecond, so there are hundreds), then, for each thing they went through, once more in the running
// game. Only what the rider goes through there is a finding, so it is a fact and no guess.
import fs from 'node:fs';
import path from 'node:path';

/** Things never solid, by the name of what holds them in the game (window.__game and its parts), each with the reason. */
const SOFT = {
  'the rider, friends and ghosts: bodies have rules of their own (touchFriends), a ghost is air': /^(rig|riderModel|friends|ghosts|foot|bestTrack|bodyShell|povBody)\b/,
  'shown to the eye only: writing, camera, hands, menu boards': /^(camera|xr|trickWords|heliBoard|menu|saver|avy|comfort)\b/,
  'snow in the air and on the ground, light': /^(spray|living|farView|wholeView|aurora|moments)\b/,
  'the posts at a track\'s start and finish and other unlit paint: beams of light, not matter (TrackMarks); see kind()': /^$/,
  'cabins and chairs: they come by and are there to be got on': /\bcarriers\b/,
};
/** The body: rays through it, this far to each side of its middle and up and down from it, m. */
const SIDE = 0.2, UP = 0.35, MIDDLE = 0.85;
/** So many of the nine rays have to go through one thing. Ropes, bamboo, a fence's bars, a sign's post, a mast of 20 cm are met by three at most and give way; a trunk by six. */
const WIDE = 5;
/** ... and to come out this far behind where it went in, m. (Pressed against a wall it may sink in a little: 0.3 at a foundation.) */
const DEEP = 0.6;
/** Higher over the snow than this nobody lands (m), and lower a thing is stepped onto. */
const HIGH = 8, LOW = 1.1;
/** Of eight throws and more at one thing two have to go through: a single one was the corner of a trunk or a rock, whose solid body is round. */
/** How far round a spot is looked, m, and how many throws a thing gets from above and from the sides. */
const ROUND = 22, THROWS = 14;
/** Speed at a wall and down onto a roof, m/s. */
const RUN = 11, FALL = 5;
/** Something the physics stops a rider at has to have a drawn part this near, m (clean game: 0.62 at most, a trunk on a steep slope). */
const NEAR = 0.9;
/** ... and it has to be at least so many places half a metre apart (a wall: a metre). Clean game: 3, the end of a station's wall a metre past its corner. */
const FEW = 4;
/** The threads get this long to lay out a spot, ms, and forty looks (one laid out late says nothing about what is solid and unseen). */
const WAIT = 40000;
/** Pictures cost seconds: so many a place. */
const PICTURES = 4;

/** Lives in the page as window.__solids: collects what is drawn, and throws the rider. Stands on its own. */
function install(g, cfg) {
  const T = (window.__solids = {}), P = window.__proof, physics = g.physics, st = physics.state, V = g.camera.position.constructor;
  const soft = cfg.soft.map((r) => new RegExp(r));

  // --- Names: what in the game holds this mesh ("gondola/terminals/solid") ---
  const named = new Map(), HANDLES = { ...g, chairlift: window.__lifts, gondola: window.__gondola, vehicles: window.__vehicles, living: window.__living };
  const PLAIN = /^(\d+|group|mesh|root|way|view|slots)$/;
  /** Whatever has a skeleton in it is somebody: the rider, a friend, the crew. */
  const bodies = new Set();
  T.learn = () => {
    named.clear(); bodies.clear();
    g.scene.traverse((o) => { if (o.isSkinnedMesh) for (let p = o; p; p = p.parent) if (p.parent === g.scene) bodies.add(p); });
    const seen = new Set([window, document, g.renderer, g.features, g.terrain, g.physics, g.spline, g.world]);
    let row = Object.entries(HANDLES).filter(([k]) => k !== 'scene').map(([k, v]) => [v, [k]]);
    for (let deep = 0; deep < 7 && row.length; deep++) {
      const next = [];
      for (const [v, way] of row) {
        if (!v || typeof v !== 'object' || seen.has(v) || ArrayBuffer.isView(v) || v instanceof Node || v.isMaterial || v.isBufferGeometry || v.isTexture || v === g.scene) continue;
        seen.add(v);
        if (v.isObject3D) { named.set(v, way.join('/')); continue; }
        const keys = Object.keys(v);
        if (keys.length > 400) continue; // (long lists of data; the biggest thing with a name of its own, the rider, has 144)
        for (const k of keys) { let c; try { c = v[k]; } catch { continue; } if (c && typeof c === 'object') next.push([c, PLAIN.test(k) ? way : [...way, k]]); }
      }
      row = next;
    }
  };
  /** A thing nothing in window.__game leads to is called by the size it was built in. */
  const size = (o) => { const G = o.geometry; if (!G.boundingBox) G.computeBoundingBox(); const b = G.boundingBox; return ['x', 'y', 'z'].map((k) => (b.max[k] - b.min[k]).toFixed(1)).join('x'); };
  const nameOf = (o) => {
    for (let p = o; p && p !== g.scene; p = p.parent) if (named.has(p)) return o.isInstancedMesh && p !== o ? `${named.get(p)}/${o.name || size(o)}` : named.get(p);
    return `thing-${o.name || `${o.geometry.type.replace(/(Buffer)?Geometry/, '').toLowerCase() || 'mesh'}-${o.isInstancedMesh ? size(o) : o.material.type}`}`;
  };

  // --- What is drawn ---
  const M = g.scene.matrixWorld.constructor, m = new M(), mi = new M();
  /** Can a mesh be hard at all? The snow itself carries aPiste; shader paint is sky, water, ropes and light, unlit paint a beam of light; what writes no depth is a glow or a track. */
  const kind = (o) => {
    const mat = Array.isArray(o.material) ? o.material[0] : o.material, a = o.geometry?.attributes;
    if (!o.isMesh || !a?.position || a.aPiste || !mat || mat.isShaderMaterial || mat.isMeshBasicMaterial || !mat.visible || mat.depthWrite === false || (mat.transparent && mat.opacity < 0.2)) return null;
    const name = nameOf(o);
    return soft.some((r) => r.test(name)) ? null : name;
  };
  /** The lifts' corners are moved on the graphics card (LiftKit, liftMove): foundations and masts stretched, riders in their seats. */
  const lifted = (p, mv, i, open) => {
    const k = Math.floor(mv.getW(i) / 100);
    if (k === 5) return false;
    if (k === 6) p[1] = mv.getY(i) + p[1] * open; else if (k === 7 || k === 8) p[1] += open; else if (k === 9) p[1] *= 1 + open / mv.getY(i);
    return true;
  };
  /** Triangles of mesh o (instance n) within r of (x, z), world: into out, nine numbers each. */
  const cut = (o, n, x, z, r, out) => {
    const G = o.geometry, pos = G.attributes.position, mv = G.attributes.aMove, live = G.attributes.aLive, bough = G.attributes.aBough, ix = G.index;
    m.copy(o.matrixWorld);
    if (o.isInstancedMesh) { mi.fromArray(o.instanceMatrix.array, n * 16); m.multiply(mi); }
    const e = m.elements, ox = g.origin.x, oy = g.origin.y, oz = g.origin.z, open = live ? live.getX(n) : 0, total = ix ? ix.count : pos.count;
    const from = G.drawRange.start, to = Math.min(total, from + G.drawRange.count), p = [0, 0, 0], t = new Float64Array(9);
    for (let i = from; i + 2 < to; i += 3) {
      let keep = true;
      for (let c = 0; c < 3 && keep; c++) {
        const v = ix ? ix.getX(i + c) : i + c;
        // (a spruce: only its stem is wood, boughs give way)
        if (bough && bough.getW(v) !== -1) { keep = false; break; }
        p[0] = pos.getX(v); p[1] = pos.getY(v); p[2] = pos.getZ(v);
        if (mv && !lifted(p, mv, v, open)) { keep = false; break; }
        t[c * 3] = e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12] + ox;
        t[c * 3 + 1] = e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13] + oy;
        t[c * 3 + 2] = e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14] + oz;
      }
      if (!keep || Math.min(t[0], t[3], t[6]) > x + r || Math.max(t[0], t[3], t[6]) < x - r || Math.min(t[2], t[5], t[8]) > z + r || Math.max(t[2], t[5], t[8]) < z - r) continue;
      for (let k = 0; k < 9; k++) out.push(t[k]);
    }
  };
  /** Where instance n of o stands, and how far it reaches (a generous guess; foundations hang down). */
  const near = (o, n, x, z, r) => {
    const G = o.geometry;
    if (!G.boundingSphere || o.frustumCulled === false && !o.isInstancedMesh) G.computeBoundingSphere();
    if (!o.isInstancedMesh) return true;
    mi.fromArray(o.instanceMatrix.array, n * 16); m.multiplyMatrices(o.matrixWorld, mi);
    const c = G.boundingSphere.center, e = m.elements, big = Math.hypot(e[0], e[1], e[2]);
    return Math.hypot(e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12] + g.origin.x - x, e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14] + g.origin.z - z) < r + G.boundingSphere.radius * big;
  };

  /** Triangles in cells of a metre, to be asked with short rays. */
  class Cells {
    constructor() { this.tris = []; this.of = []; this.map = new Map(); }
    add(list, thing) {
      for (let i = 0; i < list.length; i += 9) {
        const id = this.of.length; this.of.push(thing);
        for (let k = 0; k < 9; k++) this.tris.push(list[i + k]);
        const x0 = Math.floor(Math.min(list[i], list[i + 3], list[i + 6])), x1 = Math.floor(Math.max(list[i], list[i + 3], list[i + 6]));
        const z0 = Math.floor(Math.min(list[i + 2], list[i + 5], list[i + 8])), z1 = Math.floor(Math.max(list[i + 2], list[i + 5], list[i + 8]));
        if ((x1 - x0) * (z1 - z0) > 4000) continue;
        for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const k = x * 100003 + z; let c = this.map.get(k); if (!c) this.map.set(k, (c = [])); c.push(id); }
      }
    }
    /** Calls hit(thing, t) for each triangle the ray from a to b goes through (t 0..1). */
    ray(ax, ay, az, bx, by, bz, hit) {
      const dx = bx - ax, dy = by - ay, dz = bz - az, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.4)), done = new Set(), T = this.tris;
      for (let q = 0; q <= n; q++) {
        const key = Math.floor(ax + (dx * q) / n) * 100003 + Math.floor(az + (dz * q) / n);
        if (done.has(key)) continue;
        done.add(key);
        const c = this.map.get(key);
        if (!c) continue;
        for (const id of c) {
          if (done.has(-1 - id)) continue;
          done.add(-1 - id);
          const i = id * 9, e1x = T[i + 3] - T[i], e1y = T[i + 4] - T[i + 1], e1z = T[i + 5] - T[i + 2], e2x = T[i + 6] - T[i], e2y = T[i + 7] - T[i + 1], e2z = T[i + 8] - T[i + 2];
          const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x, det = e1x * hx + e1y * hy + e1z * hz;
          if (Math.abs(det) < 1e-12) continue;
          const sx = ax - T[i], sy = ay - T[i + 1], sz = az - T[i + 2], u = (sx * hx + sy * hy + sz * hz) / det;
          if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (dx * qx + dy * qy + dz * qz) / det;
          if (v < 0 || u + v > 1) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) / det;
          if (t >= 0 && t <= 1) hit(this.of[id], t);
        }
      }
    }
  }
  /** All that is drawn within r of (x, z): the hard things, each with its name. */
  T.gather = (x, z, r) => {
    T.learn();
    g.scene.updateMatrixWorld();
    const hard = new Cells(), things = [];
    for (const top of g.scene.children) if (!bodies.has(top)) top.traverseVisible((o) => {
      const name = o.isMesh && kind(o);
      if (!name) return;
      for (let n = 0; n < (o.isInstancedMesh ? o.count : 1); n++) {
        if (!near(o, n, x, z, r)) continue;
        const list = [];
        cut(o, n, x, z, r, list);
        if (list.length) { const thing = { name, o, n }; things.push(thing); hard.add(list, thing); }
      }
    });
    return (T.now = { x, z, r, hard, things });
  };

  // --- Throwing ---
  const gs = { height: 0, normal: new V(0, 1, 0), surface: 'groomer', heightOnly: true };
  const ground = (x, z, y) => { gs.probeY = y; return physics.ground.sample(x, z, gs).height; };
  /** The bare snow, without what lies or stands on it. */
  const snow = (x, z) => { gs.probeY = undefined; return g.terrain.sample(x, z, gs).height; };
  const still = { edge: 0, foreAft: 0, compression: 0, pop: 0, windup: 0, grab: 0 }, out = new V(), at = new V(), dir = new V(), vel = new V();
  /** Stands the rider at the start of throw w, moving. */
  T.start = (w) => {
    dir.set(w.dx, 0, w.dz);
    if (w.above) physics.dropFrom(at.set(w.x, w.y, w.z), dir, vel.set(w.dx * 1.5, -w.speed, w.dz * 1.5));
    else physics.reset(w.x, w.z, w.dx, w.dz, w.speed, true, w.y);
  };
  const sl = new Float64Array(2);
  /** What main.ts does to the rider after each step. (What of it can't be reached from here shows in the running game.) */
  const after = () => {
    if (st.crashed || st.rail) return;
    HANDLES.vehicles?.pushRider?.(st.position, st.velocity); g.sledRide?.pushRider?.(st.position, st.velocity); g.heli?.push?.(st.position, st.velocity);
    // (the canyon's rock is solid as it is drawn, everything else at its outline)
    if (g.rockWalls) {
      g.spline.project(st.position.x, st.position.z, T.s ?? Number(new URLSearchParams(location.search).get('start') ?? 0), sl);
      if (g.features.sandy(sl[1])) { g.rockWalls.hold(physics, sl[0]); return; }
    }
    const d = g.features.wallPush?.(st.position.x, st.position.z, 0.45, st.position.y, out) ?? 0;
    if (d > 0) { st.position.addScaledVector(out, d); const vn = st.velocity.dot(out); if (vn < 0) st.velocity.addScaledVector(out, -vn); }
  };
  /** The nine rays through the body, square to the way it is thrown, from p to q: which of them went through which thing. */
  const rays = (cells, w, p, q, met) => {
    for (let i = 0; i < 9; i++) {
      const a = ((i % 3) - 1) * cfg.side, b = Math.floor(i / 3) - 1;
      const x = w.above ? a : -w.dz * a, z = w.above ? b * cfg.side : w.dx * a, y = cfg.middle + (w.above ? 0 : b * cfg.up);
      cells.ray(p.x + x, p.y + y, p.z + z, q.x + x, q.y + y, q.z + z, (thing) => met.set(thing, (met.get(thing) ?? 0) | (1 << i)));
    }
  };
  const bits = (n) => { let c = 0; for (; n; n &= n - 1) c++; return c; };
  /** How far the body has come along throw w. */
  const along = (w, p) => (w.above ? w.y - p.y : (p.x - w.x) * w.dx + (p.z - w.z) * w.dz);
  /**
   * Keeps in `went` where each thing was gone into, and how deep the body got behind that. Whoever climbs a rock in the
   * way and has it under the board, off the snow, is over it, not in it (cutting its corner on the way up is no fault: a rock's solid
   * body is a dome); but not whoever goes into a wall and is lifted onto its floor at one stroke.
   */
  const follow = (cells, w, met, went, was) => {
    const p = st.position, d = along(w, p);
    for (const [thing, n] of met) {
      const o = went.get(thing);
      if (!o) { if (bits(n) >= cfg.wide) went.set(thing, { in: d, deep: 0, rays: bits(n), over: false, lifted: p.y - was.y > 0.6 }); continue; }
      o.rays = bits(n);
      if (p.y - was.y > 0.6) o.lifted = true;
      if (!w.above && !o.lifted && o.deep < cfg.deep && p.y - snow(p.x, p.z) > 0.15) cells.ray(p.x, p.y + cfg.middle, p.z, p.x, p.y - 0.4, p.z, (t) => { if (t === thing) o.over = true; });
      if (!o.over) o.deep = Math.max(o.deep, d - o.in);
    }
  };
  /** One throw with the bare physics: what the body went into, and how deep. */
  T.throw = (w, cells = T.now.hard) => {
    const met = new Map(), went = new Map(), was = new V(), bus = physics.bus;
    physics.bus = undefined; // (the game must not hear of falls that are only tried)
    try {
      T.start(w);
      for (let t = 0; t < w.time && !st.crashed; t += 1 / 120) {
        was.copy(st.position); physics.step(still, 1 / 120); after();
        rays(cells, w, was, st.position, met); follow(cells, w, met, went, was);
      }
      return went;
    } finally { physics.bus = bus; }
  };
  /** World (x, z) as start and lat. (The spline looks near a hint only.) */
  T.where = (x, z) => {
    const a = new Float64Array(2), b = new Float64Array(2);
    let best = Infinity, s = 0, l = 0;
    for (const hint of [T.s ?? Number(new URLSearchParams(location.search).get('start') ?? 0), ...Array.from({ length: 50 }, (_, k) => k * 500)]) {
      g.spline.project(x, z, hint, a); g.spline.toWorldXZ(a[0], a[1], b);
      const d = Math.hypot(b[0] - x, b[1] - z) + Math.abs(a[1]) * 1e-6;
      if (d < best - 0.01) { best = d; s = a[0]; l = a[1]; }
      if (best < 0.05) break;
    }
    return [s, l];
  };
  /** The rider stands at world (x, z) and waits. */
  T.rest = (x, z) => { const [s, l] = T.where(x, z), h = g.spline.heading(s, l); physics.resetEdgeHold(x, z, Math.sin(h), -Math.cos(h)); T.s = s; };

  /** Is (x, y, z) in the middle of a wall of rock? Nobody comes to stand there, so nobody is thrown from there: a high wall is hollow, and its far side would look like something in the way. */
  const inRock = (x, y, z) => (g.rockWalls?.meet(x, y, z, 0.05) ?? 0) > 0;
  /** And in a wall of ice, which carries whoever gets into it aside, from its top too: that is no way through (IceWallPush; the canyon's rock has tops to stand on). */
  const inIce = (x, y, z) => !g.features.sandy?.(T.where(x, z)[1]) && (g.features.wallPush?.(x, z, 0.05, y, out) ?? 0) > 0;

  /** Where a body would meet something hard round the place: throws at it from above and from the sides. */
  T.targets = () => {
    const { x: cx, z: cz, r, hard } = T.now, list = [], first = (ax, ay, az, bx, by, bz) => { let t = 2, thing = null; hard.ray(ax, ay, az, bx, by, bz, (h, u) => { if (u < t) { t = u; thing = h; } }); return thing && { thing, t }; };
    for (let i = -r; i <= r; i += 0.8) for (let j = -r; j <= r; j += 0.8) {
      if (i * i + j * j > r * r) continue;
      const x = cx + i, z = cz + j, y = ground(x, z, undefined), hi = y + cfg.high;
      // From above: the topmost broad thing.
      const top = first(x, hi, z, x, y + cfg.low, z);
      if (top) {
        const h = hi - top.t * (cfg.high - cfg.low);
        let broad = true;
        for (const [a, b] of [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) { const e = first(x + a, h + 0.5, z + b, x + a, h - 0.5, z + b); broad = broad && e?.thing === top.thing; }
        if (broad && !inRock(x, h + 0.7, z) && ![0.5, 1.5, 2.5].some((d) => inIce(x, h - d, z))) list.push({ thing: top.thing, above: true, x, y: h + 0.7, z, dx: 0, dz: -1, speed: cfg.fall, time: 0.55, tall: h - y });
      }
    }
    for (let i = -r + 2; i <= r - 2; i += 1) for (let j = -r + 2; j <= r - 2; j += 1) {
      if (i * i + j * j > (r - 2) ** 2) continue;
      const x = cx + i, z = cz + j, y = ground(x, z, undefined);
      if (inRock(x, y, z) || inIce(x, y, z)) continue;
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4 + ((i * 7 + j * 13) % 5) * 0.15, dx = Math.sin(a), dz = Math.cos(a), L = 2.2;
        const mid = first(x, y + cfg.middle, z, x + dx * L, y + cfg.middle, z + dz * L);
        if (!mid || mid.t * L < 0.9) continue;
        // (as high over the snow there as here: the board goes along the snow, not along the ray)
        const hx = x + dx * mid.t * L, hz = z + dz * mid.t * L, up = ground(hx, hz, y + 1) - y;
        if (Math.abs(up) > mid.t * L) continue;
        let n = 0;
        for (let q = 0; q < 9; q++) {
          const s = ((q % 3) - 1) * cfg.side, h = cfg.middle + (Math.floor(q / 3) - 1) * cfg.up, e = first(x - dz * s, y + h, z + dx * s, x - dz * s + dx * L, y + h + (up * L) / (mid.t * L), z + dx * s + dz * L);
          if (e?.thing === mid.thing) n++;
        }
        if (n >= cfg.wide) list.push({ thing: mid.thing, above: false, x, y, z, dx, dz, speed: cfg.run, time: (mid.t * L + 1.6) / cfg.run, tall: 0 });
      }
    }
    // (nobody comes to stand inside a block, so nobody is thrown from in there: it would only push them out of its far side)
    return list.filter((w) => w.above || !g.features.obstacleAt(w.x, w.z, 0.3, w.y));
  };
  /** Throws spread over each thing; the ones they went through, best proof first. */
  T.sweep = () => {
    const by = new Map(), all = T.targets();
    for (const w of all) { const key = `${w.thing.name}/${w.above ? 'from-above' : 'from-the-side'}`; if (!by.has(key)) by.set(key, []); by.get(key).push(w); }
    const found = [], tried = {};
    for (const [key, list] of by) {
      const took = [];
      // The farthest from those already taken, again and again: spread over all of it.
      const far = list.map(() => Infinity);
      for (let n = 0; n < cfg.throws && n < list.length; n++) {
        let k = 0;
        for (let i = 1; i < list.length; i++) if (far[i] > far[k]) k = i;
        if (far[k] < 0.5) break;
        took.push(list[k]);
        for (let i = 0; i < list.length; i++) far[i] = Math.min(far[i], Math.hypot(list[i].x - list[k].x, list[i].z - list[k].z, list[i].y - list[k].y) + (list[i].thing !== list[k].thing ? 1 : 0));
      }
      const holes = [];
      for (const w of took) { for (const [thing, o] of T.throw(w)) if (thing.name === w.thing.name && o.deep >= cfg.deep) { holes.push({ ...w, rays: o.rays, thing }); break; } }
      tried[key] = [took.length, holes.length, list.length];
      if (holes.length >= (took.length < 8 ? 1 : 2)) { holes.sort((a, b) => b.rays - a.rays); found.push({ key, holes, tries: took.length }); }
    }
    T.found = found;
    return { tried, found: found.map((f, i) => ({ i, key: f.key, tries: f.tries, holes: f.holes.length, tall: [...new Set(f.holes.map((h) => Math.round(h.tall * 2) / 2))].sort((a, b) => a - b), at: T.where(f.holes[0].x, f.holes[0].z) })) };
  };

  // --- The same throw in the running game ---
  let live = null;
  P.before.push(() => { if (live && !live.on) { T.start(live.w); live.on = true; live.was.copy(st.position); } });
  P.after.push(() => {
    if (!live?.on || live.over) return;
    if (st.crashed) { live.over = true; return; }
    // As it is drawn now: it may move, and a wood's trees change places in their list.
    const { w } = live, cells = new Cells(), list = [], { x, z } = st.position;
    for (const o of new Set(T.now.things.filter((t) => t.name === w.thing.name).map((t) => t.o))) {
      o.updateWorldMatrix(true, false);
      for (let n = 0; n < (o.isInstancedMesh ? o.count : 1); n++) if (near(o, n, x, z, 3)) cut(o, n, x, z, 3, list);
    }
    cells.add(list, w.thing);
    rays(cells, w, live.was, st.position, live.met);
    follow(cells, w, live.met, live.went, live.was);
    live.was.copy(st.position); live.frames++;
    if (!live.at && live.went.has(w.thing)) live.at = live.frames;
  });
  T.aim = (i, k) => { const w = T.found[i].holes[k]; live = { w, on: false, over: false, was: new V(), met: new Map(), went: new Map(), frames: 0, at: 0 }; return w.time; };
  T.result = () => { const o = live.went.get(live.w.thing), r = { through: o && o.deep >= cfg.deep ? live.at : 0, rays: o?.rays ?? 0, deep: +(o?.deep ?? 0).toFixed(2) }; live = null; return r; };

  // --- Solid, but nothing to be seen ---
  /** Where a throw at (x, z) ends that the obstacles and rails are left out of, or not. */
  const ends = (w, bare) => {
    const o = physics.obstacles, r = physics.rails;
    if (bare) physics.obstacles = physics.rails = null;
    try { T.throw(w); return st.position.clone(); } finally { physics.obstacles = o; physics.rails = r; }
  };
  T.unseen = () => {
    const { x: cx, z: cz, r: R, hard } = T.now, r = R - 3, found = {};
    const seen = (x, y, z) => {
      let hit = false; const yes = () => { hit = true; };
      hard.ray(x, y + 12, z, x, y - 3, z, yes);
      // (so many that no trunk stands between two of them)
      for (let k = 0; k < 24 && !hit; k++) for (const h of [0.15, 0.6, 1.2]) { const a = (k * Math.PI) / 12; hard.ray(x, y + h, z, x + Math.sin(a) * cfg.near, y + h, z + Math.cos(a) * cfg.near, yes); }
      return hit;
    };
    const put = (key, x, y, z) => { if (!seen(x, y, z)) (found[key] ??= []).push([x, y, z]); };
    for (let i = -r; i <= r; i += 0.5) for (let j = -r; j <= r; j += 0.5) {
      if (i * i + j * j > r * r) continue;
      const x = cx + i, z = cz + j, y = ground(x, z, undefined), what = g.features.obstacleAt(x, z, 0.1, y + 0.3);
      if (what) put(what, x, y, z);
      if (y - snow(x, z) > 0.6) put('floor', x, y, z);
    }
    for (const q of physics.rails.near(cx, cz)) if (q.solid) for (let d = 0.5; d < q.length; d += 1) {
      const x = q.a.x + q.dir.x * d, z = q.a.z + q.dir.z * d;
      if (Math.hypot(x - cx, z - cz) < r) put('wall', x, q.a.y + q.dir.y * d - 1, z);
    }
    const out = [];
    for (const [key, l] of Object.entries(found)) {
      // Proof: thrown there the rider ends up elsewhere than they would without it.
      let felt = key === 'floor' ? l[0] : null;
      for (let n = 0; n < l.length && !felt && n < 40; n += Math.ceil(l.length / 10)) for (let k = 0; k < 4 && !felt; k++) {
        const [x, , z] = l[n], dx = Math.sin((k * Math.PI) / 2), dz = Math.cos((k * Math.PI) / 2), w = { above: false, x: x - dx * 2, z: z - dz * 2, y: ground(x - dx * 2, z - dz * 2, undefined), dx, dz, speed: cfg.run, time: 0.5 };
        if (ends(w, false).distanceTo(ends(w, true)) > 0.7) felt = l[n];
      }
      if (felt && l.length >= cfg.few) out.push({ key, n: l.length, sl: T.where(felt[0], felt[2]) });
    }
    return out;
  };

  /** What stands within reach is drawn: the near snow is there and nothing more comes or goes. */
  T.settled = (x, z) => {
    const [s, l] = T.where(x, z), v = g.terrainView, h = g.heli, lot = g.carSave.active && g.carSave.run.current?.lot, car = g.carSave.view.carWorld;
    let n = 0;
    for (const w of [g.railView, g.iceView, g.kickerView]) w?.group?.traverseVisible((o) => { if (o.isMesh) n += o.isInstancedMesh && o.count < 1e6 ? o.count : 1; });
    const same = n === T.count; T.count = n;
    if (!(Math.abs(g.railView.atS - s) < 4)) return false;
    // (the car and the helicopter are put down once the snow under them is made)
    if ((lot && Math.abs(lot.carS - s) < 30 && !car.x && !car.z) || (h?.state === 'wait' && h.hover.y !== h.hover.y)) return false;
    // (`there` has it made before everything else)
    return [[0, 0], [20, 0], [-20, 0], [0, 20], [0, -20]].every(([a, b]) => s + a < 0 || v.drawnAt(s + a, l + b) || (v.there(s + a, l + b, 10), false)) && same;
  };

  // --- Where to look ---
  const xz = new Float64Array(2), slope = (s, l) => { g.spline.toWorldXZ(s, l, xz); return [xz[0], xz[1]]; };
  /** What lifts and rails stand on comes from threads and may take a minute here: they are laid out at once, by their own rules. */
  T.atOnce = () => { g.railView.laidOut = null; for (const w of [window.__lifts?.way, window.__gondola?.way]) if (w) { w.ready = w.lineReady = () => true; if (w.woods) w.woods.ready = () => true; } };
  /** The nearest feature of the course that `is` one, from here down the hill. */
  const nearest = (list, is, deep = 8) => {
    const f = g.features, k0 = Math.floor((T.s ?? 0) / f.sectionLength), b0 = f.bandOf(T.l ?? 0);
    for (let k = k0; k < k0 + deep; k++) for (const b of [b0, b0 - 1, b0 + 1]) for (const p of list(f, k, b)) if (is(p)) return p;
    return null;
  };
  /** World places [x, z] for the names a place carries. None: that thing is not there (now). */
  T.spots = (what) => {
    const [kind, a, b] = what.split(':'), machine = (v) => v && Math.abs(v.x) < 1e6 && (v.x || v.z) ? [[v.x, v.z]] : [];
    if (T.s0 === undefined) { [T.s, T.l] = T.where(st.position.x, st.position.z); T.s0 = T.s; }
    if (kind === 'lift') { const w = window[a].way; return w.np > 2 ? b === 'tower' ? [[w.towerX[0], w.towerZ[0]]] : [[w.st[b].x, w.st[b].z]] : []; }
    if (kind === 'sled') {
      // (the park waits for the woods to be planted before it puts one down; this is the one by the start)
      const S = g.sledPark;
      if (!S.all.some((p) => p.here)) S.stand(S.all.at(-9), T.s + 14, T.l + 12, 0.9, 0);
      return S.all.filter((p) => p.here).slice(0, 1).map((p) => [p.at.x, p.at.z]);
    }
    if (kind === 'cat') return machine(window.__vehicles?.catState);
    if (kind === 'working-sled') return machine(window.__vehicles?.sledState[0]);
    if (kind === 'heli') {
      // Out of the menu, and to a pull-out ahead: main.ts sends it there.
      if (!g.heli) return [];
      if (g.menu.open) { g.menu.hide(); g.menu.onPlay?.(); }
      const R = g.carSave.roads, stop = g.heliStop;
      if (!stop.lot) { stop.lot = R.lotNear(R.nearestRoad(T.s + 1200), T.l); stop.update = () => false; g.heli.clear(); }
      return g.heli.state === 'wait' ? machine(g.heli.hover) : [];
    }
    if (kind === 'car') {
      // The first waits 2 km down the ride. (Its pull-out is picked once the rider is within sight of it.)
      const { lot } = g.carSave.run.current;
      if (!lot) T.rest(...slope(T.s + 1200, T.l));
      return lot ? [slope(lot.carS, lot.l + 4)] : [];
    }
    if (kind === 'track') { const t = g.campaign.track; return t ? [slope(t[a], t.centre + t.mid[Math.round(t[a] - t.from)])] : []; }
    if (kind === 'down') return [slope(T.s0 + Number(a), T.l)];
    if (kind === 'tunnel') { const t = nearest((f, k, n) => f.tunnels.zoned(k, n), (q) => a !== 'exit' || q.sb); return t ? [slope(a === 'exit' ? t.sb : t.sa, t.l)] : []; }
    // What stands in the way of this ride itself: its nearest tree, rock, wall of ice.
    if (kind === 'near') {
      const F = g.features, row = g.terrain.chunkLength, per = Math.round(F.sectionLength / row);
      const p = nearest(a === 'tree' ? (f, k, n) => f.trees(k, n) : a === 'wall' ? (f, k, n) => f.iceWalls?.(k, n) ?? [] : (f, k, n) => Array.from({ length: per }, (_, i) => f.rocks(k * per + i, n)).flat(), (q) => (q.s ?? q.s0) > T.s0 + 30);
      return p ? [a === 'wall' ? slope(p.s0 + 10, (p.l0 + p.l1) / 2) : slope(p.s, p.l)] : [];
    }
    const f = nearest((F, k, n) => F.section(k, n), (q) => (a === 'kind' ? q.kind === b : !!q[a]));
    return f ? [slope(f.s + f.length / 2, f.lateral)] : [];
  };

  // --- Pictures: from outside, whatever the game's own camera does ---
  const draw = g.renderer.render.bind(g.renderer);
  g.renderer.render = (s, c) => {
    if (!T.eye || !P.draw || s !== g.scene || !c.isPerspectiveCamera) return draw(s, c);
    const e = T.eye, o = g.origin, p = c.position.clone(), q = c.quaternion.clone();
    c.position.set(e.x - o.x, e.y - o.y, e.z - o.z); c.lookAt(e.ax - o.x, e.ay - o.y, e.az - o.z); c.updateMatrixWorld(true);
    draw(s, c);
    c.position.copy(p); c.quaternion.copy(q); c.updateMatrixWorld(true);
  };
  /** Looks at the rider from where nothing is in the way, best square to throw w. */
  T.look = (w) => {
    const p = st.position;
    let best = null, most = -1;
    for (const far of [6, 9]) for (const up of [1.2, 3, 5]) for (let k = 0; k < 16; k++) {
      const a = (k * Math.PI) / 8, dx = Math.sin(a), dz = Math.cos(a), x = p.x + dx * far, z = p.z + dz * far, y = Math.max(p.y + up, ground(x, z, undefined) + 0.8);
      let free = 1;
      T.now.hard.ray(p.x + dx * 0.9, p.y + 1.2 + (y - p.y - 1.2) * 0.9 / far, p.z + dz * 0.9, x, y, z, (_, t) => { free = Math.min(free, t); });
      for (let t = 0.2; t < 1; t += 0.2) if (ground(p.x + (x - p.x) * t, p.z + (z - p.z) * t, undefined) > p.y + 1 + (y - p.y - 1) * t) free = Math.min(free, t);
      const good = free - 0.25 * Math.abs(w.above ? 0 : dx * w.dx + dz * w.dz + 0.3) - (up > 4 ? 0.1 : 0);
      // (nor from inside a tree)
      if (T.now.things.some((t) => t.o.geometry.attributes.aBough && near(t.o, t.n, x, z, -1.5))) continue;
      if (good > most) { most = good; best = { x, y, z }; }
    }
    T.eye = { ...best, ax: p.x, ay: p.y + 0.8, az: p.z };
  };
}

const cfg = { soft: Object.values(SOFT).map((r) => r.source), side: SIDE, up: UP, middle: MIDDLE, wide: WIDE, deep: DEEP, high: HIGH, low: LOW, throws: THROWS, run: RUN, fall: FALL, near: NEAR, few: FEW };

/** The ids of the campaign's tracks, from its own files. */
const tracks = () => {
  const dir = path.resolve(import.meta.dirname, '../../../src/campaign/tracks');
  return fs.readdirSync(dir).flatMap((f) => [...fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/^\s+id: '([^']+)'/gm)].map((m) => m[1]));
};
const dice = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const BASE = 'view=third&debug=1&';
const at = (id, query, ...spots) => ({ id, query: BASE + query, spots });
const places = (round = 0) => {
  const t = tracks(), out = [
    at('gondola-top', 'start=600&lat=0', 'lift:__gondola:0', 'lift:__gondola:tower'),
    at('gondola-bottom', 'start=600&lat=0', 'lift:__gondola:1'),
    at('chairlift-top', 'start=600&lat=0', 'lift:__lifts:0', 'lift:__lifts:tower'),
    at('chairlift-bottom', 'start=600&lat=0', 'lift:__lifts:1'),
    at('machines', 'start=600&lat=0&vehicledemo=1', 'sled', 'cat', 'working-sled'),
    at('car', 'start=1200&lat=0&car=1', 'car'),
    // (with a start in the address there is no menu, and no helicopter)
    { ...at('helicopter', 'menu=1', 'heli'), menu: true },
    at('wood', 'start=600&lat=-400', 'feature:snag', 'feature:prop', 'feature:stump', 'feature:line'),
    at('tunnels', 'start=600&lat=-400', 'tunnel:mouth', 'tunnel:exit'),
    ...t.filter((_, i) => i % 6 === round % 6).map((id) => at(`track-${id}`, `track=${id}`, 'track:start', 'track:finish')),
  ];
  for (let face = 0; face < 4; face++) {
    const s = Math.round(300 + 19700 * dice(round * 4 + face));
    out.push(at(`ride-${round}-${face}`, `start=${s}&lat=${face * 40000 - 186}`, 'down:0', 'near:tree', 'near:rock', 'near:wall', 'feature:kind:rail'));
  }
  return out;
};

async function watch(ctx, place) {
  const game = await ctx.open(place.query, { menu: !!place.menu }), found = new Map();
  await game.eval(install, cfg);
  await game.ride(1 / 60);
  await game.eval(() => __solids.atOnce());
  // (a wall open all along is worse than a corner; more people ride into a thing than land on it)
  const weigh = (h) => +((h.key.endsWith('from-above') ? 0.8 : 0.9) * (0.4 + (0.6 * h.holes) / h.tries)).toFixed(2);
  let pictures = 0;
  const words = (key) => key.replace(/\/from-above$/, ' (falling onto it)').replace(/\/from-the-side$/, ' (riding into it)').replace(/\/(solid|group)\b/, '');
  for (const spot of place.spots) {
    // (what is not there yet comes while the ride waits: the car, a sled)
    let xz = [];
    for (let n = 0; n < 12 && !xz.length; n++) { await game.ride(0.2); xz = await game.eval((g, s) => __solids.spots(s), spot); }
    if (!xz.length) { ctx.log(`solids: no ${spot} at ${place.id}`); continue; }
    for (const [x, z] of xz) {
      await game.eval((g, [a, b]) => __solids.rest(a, b), [x, z]);
      // (threads make the snow and what stands on it; on a busy machine they take their time)
      let ready = false;
      for (let n = 0, same = 0, t = Date.now(); !ready && (n < 40 || Date.now() - t < WAIT); n++) {
        await game.ride(0.05); await game.page.waitForTimeout(n < 4 ? 20 : 200);
        same = await game.eval((g, [a, b]) => __solids.settled(a, b), [x, z]) ? same + 1 : 0; ready = same >= 3;
      }
      if (!ready) ctx.log(`solids: ${spot} at ${place.id} is not all there yet`);
      const { tried, found: holes, unseen, tris } = await game.eval((g, [a, b, r, s]) => {
        // (a machine has gone on meanwhile)
        const T = __solids, now = T.spots(s)[0] ?? [a, b], n = T.gather(Math.hypot(now[0] - a, now[1] - b) < 12 ? now[0] : a, Math.hypot(now[0] - a, now[1] - b) < 12 ? now[1] : b, r);
        const o = { ...T.sweep(), unseen: T.unseen(), tris: n.hard.of.length };
        T.rest(a, b);
        return o;
      }, [x, z, ROUND, spot]);
      ctx.log(`${place.id} ${spot}: ${tris} triangles; thrown, went through, chances: ${JSON.stringify(tried)}${unseen.length ? ` unseen ${JSON.stringify(unseen)}` : ''}`);
      for (const h of holes) {
        const key = `solids/${h.key}`, old = found.get(key);
        let hit = null, last = null;
        for (let k = 0; k < Math.min(3, h.holes) && !hit; k++) {
          const time = await game.eval((g, [i, n]) => __solids.aim(i, n), [h.i, k]);
          await game.ride(time);
          const r = (last = await game.eval(() => __solids.result()));
          if (r.through) hit = { k, ...r };
        }
        if (!hit) { ctx.log(`  ${h.key}: the running game stops them ${JSON.stringify(last)}`); continue; }
        if (old) { old.facts.through += h.holes; old.facts.throws += h.tries; old.facts.spots += `, ${spot}`; continue; }
        const f = { key, title: `The rider goes through ${words(h.key)}`, weight: weigh(h), where: `start=${Math.round(h.at[0])}&lat=${Math.round(h.at[1])}`,
          facts: { through: h.holes, throws: h.tries, deep: hit.deep, spots: spot, seen: place.query } };
        if (h.tall.at(-1)) f.facts.heights = h.tall.join(' ');
        if (pictures < PICTURES) {
          pictures++;
          await game.eval((g, [i, n]) => __solids.aim(i, n), [h.i, hit.k]);
          await game.ride(Math.max(1, hit.through - 2) / 60);
          await game.eval((g, i) => { const T = __solids; T.look(T.found[i[0]].holes[i[1]]); T.result(); for (const e of document.body.children) if (e.tagName !== 'CANVAS') e.style.visibility = 'hidden'; }, [h.i, hit.k]);
          f.picture = `solids-${place.id}-${h.key.replace(/[^\w.]+/g, '-')}.jpg`;
          fs.writeFileSync(path.join(ctx.out, f.picture), await game.picture());
          await game.eval(() => { __solids.eye = null; });
        }
        found.set(key, f);
      }
      // (what is only late in coming is there a moment later)
      let still = [];
      if (ready && unseen.length) { await game.ride(2); await game.page.waitForTimeout(1500); await game.ride(0.5); still = await game.eval((g, [a, b, r]) => { __solids.gather(a, b, r); const u = __solids.unseen(); __solids.rest(a, b); return u; }, [x, z, ROUND]); }
      for (const u of still) {
        const key = `solids/unseen/${u.key}`;
        if (found.has(key)) continue;
        // (the rider stands in the middle of it)
        await game.eval((g, [s, l]) => { const T = __solids, a = new Float64Array(2); g.spline.toWorldXZ(s, l, a); T.rest(a[0], a[1]); T.look({ above: true }); for (const e of document.body.children) if (e.tagName !== 'CANVAS') e.style.visibility = 'hidden'; }, u.sl);
        const picture = `solids-${place.id}-unseen-${u.key}.jpg`;
        fs.writeFileSync(path.join(ctx.out, picture), await game.picture());
        await game.eval(() => { __solids.eye = null; });
        found.set(key, { key, picture, title: `Something solid (${u.key}) stands where nothing is drawn`, weight: +Math.min(0.7, 0.2 + u.n / 100).toFixed(2), where: `start=${Math.round(u.sl[0])}&lat=${Math.round(u.sl[1])}`, facts: { points: u.n, spots: spot, seen: place.query } });
      }
    }
  }
  return [...found.values()];
}

export const watcher = { name: 'solids', sees: 'things that look solid and are ridden through, and solid ones that cannot be seen', browser: true, places, watch };

const open = at('open-snow', 'start=2200&lat=14', 'down:0');
export const plants = [
  {
    name: 'a box as high as a man stands beside the track, and nothing in the physics knows of it', place: open, expect: 'solids/thing-planted-box',
    plant: (g) => {
      let any = null;
      g.scene.traverse((o) => { if (!any && o.isMesh && !o.isSkinnedMesh && !o.isInstancedMesh && o.geometry.type === 'BufferGeometry' && o.geometry.attributes.position?.isBufferAttribute && o.material.isMeshStandardMaterial) any = o; });
      const Geo = any.geometry.constructor, Att = any.geometry.attributes.position.constructor, Mat = any.material.constructor, Mesh = any.constructor;
      const c = [], n = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]].flatMap(([a, b, d, e]) => [a, b, d, a, d, e]);
      for (const k of n) c.push((k & 4 ? 1.2 : -1.2), (k & 2 ? 2 : -1), (k & 1 ? 1.2 : -1.2));
      const geo = new Geo(); geo.setAttribute('position', new Att(new Float32Array(c), 3)); geo.computeVertexNormals();
      const box = new Mesh(geo, new Mat({ color: 0xd04020 })), p = g.physics.state.position, x = p.x + 6, z = p.z - 4, y = g.terrain.sample(x, z, { height: 0, normal: p.clone(), surface: '', heightOnly: true }).height;
      box.name = 'planted-box'; box.frustumCulled = false; g.scene.add(box);
      window.__proof.before.push(() => box.position.set(x - g.origin.x, y - g.origin.y, z - g.origin.z));
    },
  },
  {
    name: 'the trees and rocks are drawn, but the physics no longer hears of them', place: at('planted-wood', 'start=600&lat=-400', 'feature:kind:glade'), expect: 'solids/terrainView/birches',
    plant: (g) => { g.features.obstacleAt = () => null; },
  },
  {
    name: 'the helicopter on its pull-out lets everybody through', place: { ...at('planted-heli', 'menu=1', 'heli'), menu: true }, expect: 'solids/heli',
    plant: (g) => { g.heli.push = () => false; },
  },
  {
    name: 'something solid stands on the open snow and is not drawn', place: open, expect: 'solids/unseen/obstacle',
    plant: (g) => { const p = g.physics.state.position, x = p.x - 7, z = p.z - 3, was = g.features.obstacleAt.bind(g.features); g.features.obstacleAt = (a, b, r, y) => (Math.hypot(a - x, b - z) < 1.2 + r ? 'obstacle' : was(a, b, r, y)); },
  },
];
