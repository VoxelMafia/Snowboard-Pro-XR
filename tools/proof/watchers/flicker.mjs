// Flicker is no motion: a pixel that gets much brighter from one picture to the next and much darker with the one after
// (or the other way round), again and again, while the camera glides by less than a pixel in all. Whatever really moves
// changes one way for a while first. So three pictures in a row are compared, never two.
//   fine    rider and camera held, the camera glides 1/14 pixel a picture: depth fighting, detail finer than a pixel
//   slow    camera quite still, pictures 0.1 to 0.45 s apart: light that jumps with the weather or the hour
//   riding  the same between pictures 1/60 s apart, seen from high over a rider under way, always the same way
// The last two look at the mean of 16 x 16 pixels: a sparkle disappears in it, a sheet of cloud does not. Falling snow and the
// night's glow-worms are left out of all three: before a black sky each one flying by the eye lit up its square (10% of the sky).
import fs from 'node:fs';
import path from 'node:path';

/** A jump in brightness, 0 to 255: `base + part * brightness of the spot` at least, there and back, `need` times in a row of pictures. */
const FINE = { size: 1, base: 8, part: 0.11, cell: 16, need: 2 };
// (Over the snow close by wisps of drifting snow run at 9 to 12 m/s and change a square by up to 22: there a square has to
// jump by a quarter, or the whole of it as little as anywhere else.)
const SHEET = { size: 16, base: 2, part: 0.02, cell: 4, need: 3, drift: { base: 8, part: 0.25 } };
/**
 * From which share of a zone on, or from which share of the worst spot on (16 x 16 pixels, or 4 x 4 squares), it is a finding.
 * The game as it was on 2026-12-27, 28 places, the most seen anywhere (share, spot), beside the faults put in:
 *   fine   range 0.1% 2%, in first person 0.2% 1%. This is the real one: the version before PR 93 (96939bd), whose far
 *          mountains flickered for a player, has 0.6 to 0.7% 6% and in first person 1.3 to 2.2% 14%
 *          slope 1.3% 23%, near 0.0% 5%, rider 0.3% 7%, clouds 0.8% 10%, sky 0.3% 7%; a thing that blinks: spot 72%
 *          trees 5.9% 35%: twigs of far trees finer than a pixel of these small pictures (fewer at 1280 x 720)
 *   sheet  0% everywhere; clouds before their fix 62 to 94%, spot 100%
 */
const LIMITS = {
  fine: { range: [0.003, 0.4], rangeFirst: [0.006, 0.4], near: [0.03, 0.4], slope: [0.03, 0.4], rider: [0.03, 0.4], trees: [0.15, 0.6], other: [0.01, 0.4] },
  sheet: { other: [0.05, 0.5] },
};
/** Fewer pixels (or squares) than this are nobody's flicker. */
const LEAST = { fine: 60, sheet: 4 };
/** Waits between the pictures of the slow look, in pictures of 1/60 s: uneven, so that no beat of the game hides between them. */
const WAITS = [6, 9, 14, 20, 11, 26, 8, 17, 7, 23, 12, 10];

const FACE = (k) => k * 40000 - 186;
const q = (at, more = '') => `view=third&${at}${more ? `&${more}` : ''}`;
// yaw: the way to look, degrees to the left of the game's own camera, from 3 m over the rider; none: the game's own camera.
const FIXED = [
  { id: 'start', query: 'view=third' },
  { id: 'start-first', query: 'view=first' },
  { id: 'powder-ahead', query: q('start=2200&lat=14'), yaw: 0 },
  // (not 0.8: in a heavy storm falling snow veils the clouds since PR 180, and hides what their light does)
  { id: 'shower-riding', query: q('start=2200&lat=14', 'autopilot=1&storm=0.5'), yaw: 0, riding: true },
  { id: 'powder-left', query: q('start=2200&lat=14', 'time=0.16'), yaw: 90 },
  { id: 'powder-right', query: q('start=2200&lat=14', 'time=0.16'), yaw: -90 },
  { id: 'powder-back', query: q('start=2200&lat=14', 'time=0.16'), yaw: 180 },
  { id: 'shower-still', query: q('start=2200&lat=14', 'storm=0.6&time=0.2'), yaw: 0 },
  { id: 'dusk', query: q('start=1300&lat=-80', 'time=0.55'), yaw: 0 },
  { id: 'night', query: q('start=2200&lat=14', 'time=0.7'), yaw: 0 },
  { id: 'first', query: 'view=first&start=2200&lat=14', yaw: 0 },
  { id: 'forest', query: q('start=9000&lat=0', 'time=0.3') },
  { id: 'forest-first', query: 'view=first&start=9000&lat=0&time=0.3' },
  { id: 'quest', query: q('start=2200&lat=14', 'quality=quest'), yaw: 0 },
  { id: 'quest-first', query: 'view=first&start=2200&lat=14&quality=quest', yaw: 90 },
  { id: 'clear-riding', query: q('start=5000&lat=40', 'autopilot=1'), yaw: 0, riding: true },
  { id: 'side-1', query: q(`start=2200&lat=${FACE(1)}`), yaw: 0 },
  { id: 'side-2', query: q(`start=2200&lat=${FACE(2)}`), yaw: 0 },
  { id: 'side-3', query: q(`start=2200&lat=${FACE(3)}`), yaw: 0 },
];
/** New places every round: any side, any height, any hour, any way. */
function anywhere(round) {
  let dice = (round * 48271 + 11) % 2147483647;
  const roll = (n) => { dice = (dice * 16807) % 2147483647; return dice % n; };
  for (let k = 0; k < 5; k++) roll(2);
  return ['a', 'b', 'c'].map((c, k) => {
    const riding = k === 2, at = `start=${800 + roll(8000)}&lat=${FACE(roll(4)) + roll(300) - 150}`;
    const more = riding ? `autopilot=1&storm=${(0.3 + roll(7) / 10).toFixed(1)}` : `time=${(roll(100) / 100).toFixed(2)}&storm=${roll(3) ? 0 : 0.5}`;
    return { id: `new-${round}${c}`, query: `view=${roll(3) ? 'third' : 'first'}&${at}&${more}`, yaw: [0, 90, 180, -90][roll(4)], riding };
  });
}

/** Runs in the page, once: moves the camera, keeps the brightness of every drawn picture, and tells what stands where. */
function look(g, { yaw, high }) {
  const P = window.__proof, r = g.renderer, gl = r.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, cam = g.camera;
  const F = window.__flicker = { W, H, pictures: [], glide: 0, keep: false, zonesNow: false, zones: [] };
  const M4 = cam.matrixWorld.constructor, V3 = cam.position.constructor;
  let own = null, way = null;
  // The game clears its count of draw calls when everything stands in its place and the picture comes next: the last moment to move the camera.
  const reset = r.info.reset.bind(r.info);
  r.info.reset = () => {
    reset();
    if (!F.keep || !P.draw || own) return;
    own = [cam.position.clone(), cam.quaternion.clone()];
    g.scene.traverse((o) => { if (o.isPoints) o.layers.mask = 0; });
    cam.updateWorldMatrix(true, false);
    const at = cam.matrixWorld.clone();
    if (yaw !== null) {
      const s = g.physics.state.position, v = cam.getWorldDirection(new V3());
      way ??= Math.atan2(v.x, v.z) + yaw * Math.PI / 180;
      const eye = new V3(s.x - g.origin.x, s.y - g.origin.y + high, s.z - g.origin.z);
      at.lookAt(eye, eye.clone().add(new V3(Math.sin(way), -0.05, Math.cos(way))), new V3(0, 1, 0)).setPosition(eye);
    }
    const k = F.glide ? F.pictures.length * F.glide : 0, px = 2 / (cam.projectionMatrix.elements[5] * H);
    at.multiply(new M4().makeTranslation(0.002 * k, 0.001 * k, -0.002 * k)).multiply(new M4().makeRotationY(px * k)).multiply(new M4().makeRotationX(px * k * 0.6));
    if (cam.parent) at.premultiply(cam.parent.matrixWorld.clone().invert());
    at.decompose(cam.position, cam.quaternion, new V3());
    cam.updateWorldMatrix(true, false);
  };
  // A picture that takes a second to draw must still be 1/60 s of the game: else a rider jumps on by metres from picture to picture.
  const now = performance.now.bind(performance); let held = 0;
  P.before.push(() => { held = now(); });
  performance.now = () => (F.keep && P.draw ? held += 0.01 : now());
  const aim = r.setRenderTarget.bind(r);
  r.setRenderTarget = (t, ...more) => { if (t) F.Target ??= t.constructor; return aim(t, ...more); };
  P.after.push(() => {
    if (F.keep && P.draw) {
      const px = F.px = new Uint8Array(W * H * 4), lum = new Uint8Array(W * H);
      aim(null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      for (let i = 0; i < lum.length; i++) lum[i] = (px[i * 4] * 54 + px[i * 4 + 1] * 183 + px[i * 4 + 2] * 19) >> 8;
      F.pictures.push(lum);
      if (F.zonesNow) { F.zonesNow = false; F.zones.push(zones()); }
    }
    if (own) { cam.position.copy(own[0]); cam.quaternion.copy(own[1]); own = null; }
  });

  /** The scene once more in a paint that writes down whose every pixel is, how far off and how high. */
  function zones() {
    const rider = new Set(), range = new Set(), back = [], names = [];
    let Paint, sky, sea = -1e9;
    g.riderModel.root.traverse((o) => rider.add(o));
    g.scene.traverse((o) => {
      const u = o.material?.uniforms;
      if (!u) return;
      Paint ??= o.material.constructor;
      if (u.uZenith) sky = o;
      if (u.uHazeWarm && u.uSunCol) o.traverse((c) => range.add(c));
      if (u.uSeaY) sea = u.uSeaY.value;
    });
    const owner = (o) => { for (let p = o; p && p !== g.scene; p = p.parent) for (const [k, v] of Object.entries(g)) if (v && typeof v === 'object' && (v === p || v.group === p || v.mesh === p || v.root === p)) return k; return o.name || o.parent?.name || o.type; };
    const paint = (id, side) => new Paint({ side, fog: false, uniforms: { uId: { value: id } },
      vertexShader: `#include <common>
        #include <batching_pars_vertex>
        #include <skinning_pars_vertex>
        varying vec3 vAt;
        void main() {
          #include <batching_vertex>
          #include <skinbase_vertex>
          #include <begin_vertex>
          #include <skinning_vertex>
          #include <project_vertex>
          vec4 at = vec4(transformed, 1.0);
          #ifdef USE_BATCHING
            at = batchingMatrix * at;
          #endif
          #ifdef USE_INSTANCING
            at = instanceMatrix * at;
          #endif
          vAt = (modelMatrix * at).xyz;
        }`,
      fragmentShader: 'uniform float uId; varying vec3 vAt; void main() { gl_FragColor = vec4(uId, distance(vAt, cameraPosition), vAt.y, 1.0); }' });
    g.scene.traverse((o) => {
      if (!o.material) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!o.isMesh || o === sky || (m.transparent && !range.has(o))) { back.push([o, o.layers.mask]); o.layers.mask = 0; return; }
      names.push(rider.has(o) ? 'rider' : range.has(o) ? 'range' : o.isInstancedMesh && /View$/.test(owner(o)) ? 'trees' : owner(o));
      back.push([o, o.layers.mask, o.material]);
      o.material = paint(names.length, m.side);
    });
    const target = new F.Target(W, H, { type: 1015, minFilter: 1003, magFilter: 1003 }), out = new Float32Array(W * H * 4);
    const was = [g.scene.background, r.shadowMap.autoUpdate, r.toneMapping];
    g.scene.background = null; r.shadowMap.autoUpdate = false; r.toneMapping = 0;
    aim(target); r.setClearColor(0, 0); r.clear(); r.render(g.scene, cam); r.readRenderTargetPixels(target, 0, 0, W, H, out); aim(null);
    [g.scene.background, r.shadowMap.autoUpdate, r.toneMapping] = was;
    target.dispose();
    for (const [o, layers, m] of back) { o.layers.mask = layers; if (m) { o.material.dispose(); o.material = m; } }
    const zone = new Array(W * H), e = cam.matrixWorld.elements, p = cam.projectionMatrix.elements, box = [W, H, 0, 0];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, name = names[Math.round(out[i * 4]) - 1], d = out[i * 4 + 1], h = out[i * 4 + 2] - sea;
      const up = ((x + 0.5) / W * 2 - 1) / p[0] * e[1] + ((y + 0.5) / H * 2 - 1) / p[5] * e[5] - e[9];
      if (name === 'rider') { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
      zone[i] = !name ? (up < 0 ? 'clouds' : 'sky') : h < (name === 'range' ? 110 : 300) ? 'clouds' : name === 'range' ? 'range' : d > 1500 ? 'far' : d > 60 ? 'slope' : 'near';
    }
    // (a treetop is thinner than this paint's one sample a pixel: what lies within two pixels of a tree is tree)
    const tree = zone.map((_, i) => names[Math.round(out[i * 4]) - 1] === 'trees');
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) if (tree[y * W + x]) for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) zone[(y + v) * W + x + u] = 'trees';
    // (the rider's clothes and board are shaped by shaders of their own and miss in this paint: all of the box round what does not is the rider)
    const wide = (box[2] - box[0]) * 0.3;
    for (let y = Math.max(0, Math.floor(box[1] - wide)); y < Math.min(H, box[3] + wide); y++) for (let x = Math.max(0, Math.floor(box[0] - wide)); x < Math.min(W, box[2] + wide); x++) zone[y * W + x] = 'rider';
    return { zone, name: (i) => names[Math.round(out[i * 4]) - 1] ?? 'air' };
  }
}

/** Runs in the page: how much of every zone flickers. size: side of the squares looked at; base, part: a jump is `base + part * brightness`. */
function measure(g, { size, base, part, cell, need, drift }) {
  const F = window.__flicker, { W, H, zones } = F, pics = F.pictures, w = Math.floor(W / size), h = Math.floor(H / size), first = zones[0], last = zones.at(-1);
  const small = size === 1 ? pics : pics.map((p) => { const o = new Float32Array(w * h); for (let y = 0; y < h * size; y++) for (let x = 0; x < w * size; x++) o[((y / size) | 0) * w + ((x / size) | 0)] += p[y * W + x] / (size * size); return o; });
  const hit = new Uint8Array(w * h), of = new Array(w * h), out = {}, mid = (v) => Math.floor((v + 0.5) * size);
  const ground = (z) => drift && (z === 'near' || z === 'slope' || z === 'trees' || z === 'rider'), whole = {};
  /**
   * How often a row of brightnesses jumps, and how far at most. Pixels: there and back within three pictures. Squares: every
   * swing up or down by the limit since the last one (with waits between the pictures a jump can stay for two of them).
   */
  const jumping = (of, base, part) => {
    let mean = 0, jumps = 0, most = 0;
    for (let k = 0; k < small.length; k++) mean += of(k) / small.length;
    for (let k = 2; k < small.length; k++) {
      const a = of(k - 1) - of(k - 2), b = of(k) - of(k - 1), there = a * b < 0 ? Math.min(Math.abs(a), Math.abs(b)) : 0;
      if (!drift && there >= base + part * mean) jumps++;
      most = Math.max(most, there);
    }
    if (drift) for (let k = 1, low = of(0), high = low, way = 0; k < small.length; k++) {
      const v = of(k); low = Math.min(low, v); high = Math.max(high, v);
      if (way <= 0 && v - low >= base + part * mean) { jumps++; way = 1; high = v; } else if (way >= 0 && high - v >= base + part * mean) { jumps++; way = -1; low = v; }
    }
    return [jumps, most];
  };
  if (drift) {
    const sum = {};
    for (let i = 0; i < w * h; i++) { const z = first.zone[mid(Math.floor(i / w)) * W + mid(i % w)]; if (ground(z)) (sum[z] ??= []).push(i); }
    for (const z in sum) if (sum[z].length >= 12) { const of = small.map((p) => sum[z].reduce((n, i) => n + p[i], 0) / sum[z].length); whole[z] = jumping((k) => of[k], base, part); }
  }
  for (let i = 0; i < w * h; i++) {
    const at = mid(Math.floor(i / w)) * W + mid(i % w), z = first.zone[at], ruled = ground(z) ? drift : { base, part };
    if (z !== last.zone[at]) continue;
    let [jumps, most] = jumping((k) => small[k][i], ruled.base, ruled.part);
    if (whole[z]?.[0] >= need) [jumps, most] = whole[z];
    of[i] = z;
    const o = out[z] ??= { all: 0, hits: 0, share: 0, dense: 0, at: null, jump: 0, who: {} };
    o.all++;
    if (jumps < need) continue;
    hit[i] = 1; o.hits++; o.jump = Math.max(o.jump, most);
    const name = z === 'clouds' ? 'clouds' : last.name(at); o.who[name] = (o.who[name] ?? 0) + 1;
  }
  // The densest spot of every zone: a small thing that blinks as a whole counts for nothing in the share of a wide zone.
  for (let y = 0; y + cell <= h; y += cell / 2) for (let x = 0; x + cell <= w; x += cell / 2) {
    const n = {};
    for (let v = y; v < y + cell; v++) for (let u = x; u < x + cell; u++) if (hit[v * w + u]) n[of[v * w + u]] = (n[of[v * w + u]] ?? 0) + 1 / (cell * cell);
    for (const z in n) if (n[z] > out[z].dense) { out[z].dense = n[z]; out[z].at = [(x + cell / 2) * size, H - (y + cell / 2) * size]; }
  }
  for (const o of Object.values(out)) { o.share = o.hits / o.all; o.at ??= [W / 2, H / 2]; o.who = Object.entries(o.who).sort((a, b) => b[1] - a[1])[0]?.[0]; }
  F.heat = { hit, size, w, h };
  return out;
}

/** Runs in the page: the last picture, and under it the same one dark with all that flickers in red and a frame round the worst spot. */
function heat(g, marks) {
  const { W, H, px, heat: { hit, size, w } } = window.__flicker, c = document.createElement('canvas');
  c.width = W; c.height = H * 2;
  const x = c.getContext('2d'), im = x.createImageData(W, H * 2);
  for (let i = 0; i < W * H; i++) {
    const u = i % W, v = (i / W) | 0, o = ((H - 1 - v) * W + u) * 4, o2 = o + W * H * 4, on = u < w * size && hit[((v / size) | 0) * w + ((u / size) | 0)];
    for (let k = 0; k < 3; k++) { im.data[o + k] = px[i * 4 + k]; im.data[o2 + k] = on ? [255, 40, 40][k] : px[i * 4 + k] * 0.4; }
    im.data[o + 3] = im.data[o2 + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  x.font = 'bold 14px sans-serif'; x.strokeStyle = x.fillStyle = '#ffe040'; x.lineWidth = 2;
  for (const { text, at } of marks) for (const y of [0, H]) { x.strokeRect(at[0] - 20, y + at[1] - 20, 40, 40); x.fillText(text, Math.min(W - 220, Math.max(4, at[0] - 20)), Math.max(y + 14, y + at[1] - 26)); }
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}


const GROUND = ['near', 'slope', 'trees', 'rider'];
const NAMES = { range: 'The far range', clouds: 'The sea of clouds', sky: 'The sky', trees: 'The forest', far: 'The mountain far off', slope: 'The slope', near: 'The snow close by', rider: 'The rider' };
const WAYS = { 0: 'ahead', 90: 'to the left', 180: 'back up', [-90]: 'to the right' };

export const watcher = {
  name: 'flicker',
  sees: 'pixels and whole sheets of light that jump back and forth while the camera hardly moves',
  browser: true,
  places: (round) => [...FIXED, ...anywhere(round)],
  async watch(ctx, place) {
    const riding = !!place.riding, yaw = place.yaw ?? null, found = [];
    const game = await ctx.open(place.query);
    const draw = (n) => game.ride(n / 60, { draw: true });
    const zones = () => game.eval(() => { window.__flicker.zonesNow = true; });
    const judge = async (kind, how, limits, least) => {
      const seen = await game.eval(measure, how), over = [];
      for (const [zone, z] of Object.entries(seen)) {
        const [share, dense] = (/view=first/.test(place.query) && limits[`${zone}First`]) || (limits[zone] ?? limits.other);
        if (z.hits >= least && (z.share >= share || z.dense >= dense)) over.push([zone, z]);
      }
      ctx.log(place.id, kind, Object.entries(seen).map(([zone, z]) => `${zone} ${(z.share * 100).toFixed(1)}% spot ${(z.dense * 100).toFixed(0)}%`).join(', '));
      // (one spot on the border of two zones is one flicker, and so is the light on all the ground)
      over.sort((a, b) => b[1].hits - a[1].hits);
      for (let k = over.length - 1; k > 0; k--) if (over.slice(0, k).some(([zone, z]) => (kind !== 'fine' && GROUND.includes(zone) && GROUND.includes(over[k][0])) || Math.hypot(z.at[0] - over[k][1].at[0], z.at[1] - over[k][1].at[1]) < 24)) over.splice(k, 1);
      if (!over.length) return;
      const picture = `flicker-${place.id}-${kind}.jpg`;
      fs.writeFileSync(path.join(ctx.out, picture), Buffer.from(await game.eval(heat, over.map(([zone, z]) => ({ text: `${NAMES[zone]} (${z.who})`, at: z.at }))), 'base64'));
      const total = Object.values(seen).reduce((n, z) => n + z.all, 0);
      for (const [zone, z] of over) {
        const when = { fine: 'as the camera moves a little', slow: 'while standing still', riding: 'while riding' }[kind];
        found.push({
          key: `flicker/${zone}${kind === 'fine' ? '' : '-light'}`,
          title: `${NAMES[zone]} flickers ${when} (${place.id}${yaw === null ? '' : `, looking ${WAYS[yaw]}`})`,
          weight: Math.min(1, 0.25 + Math.sqrt(z.hits / total) + z.jump / 400),
          where: place.query,
          facts: { look: yaw === null ? 'as the game looks' : `${yaw} degrees to the left of the game's camera`, kind, share: +z.share.toFixed(4), worstSpot: +z.dense.toFixed(2), jump: Math.round(z.jump), thing: z.who, at: z.at },
          picture,
        });
      }
    };
    await game.eval(look, { yaw, high: riding ? 40 : 3 });
    await game.ride(riding ? 5 : 2);
    await zones();
    await game.eval((g, glide) => { window.__flicker.keep = true; window.__flicker.glide = glide; }, riding ? 0 : 1 / 14);
    if (riding) {
      await draw(12); await zones(); await draw(1);
      await judge('riding', SHEET, LIMITS.sheet, LEAST.sheet);
    } else {
      await draw(11);
      await judge('fine', FINE, LIMITS.fine, LEAST.fine);
      await game.eval(() => { window.__flicker.pictures = []; window.__flicker.glide = 0; });
      for (const n of WAITS) { await game.ride((n - 1) / 60); await draw(1); }
      await judge('slow', SHEET, LIMITS.sheet, LEAST.sheet);
    }
    return found;
  },
};

const at = (id) => FIXED.find((p) => p.id === id);
export const plants = [{
  name: 'far ridges fight for depth, as they did before their fix',
  place: at('powder-ahead'),
  plant: (g) => {
    // (src/render/FarDepth.ts taken out again: one stretch of depths for all, from 5 cm before the eye, both sides drawn)
    Object.defineProperty(g.camera, 'near', { get: () => 0.05, set() {} });
    const gl = g.renderer.getContext(); gl.depthRange(0, 1); gl.depthRange = () => {};
    g.scene.traverse((o) => { const m = o.material; if (!m?.vertexShader?.includes('gl_Position.z = gl_Position.w - ')) return;
      m.vertexShader = m.vertexShader.replace(/gl_Position\.z = gl_Position\.w - [^;]*;/g, ''); m.side = 2; m.needsUpdate = true; });
  },
  expect: 'flicker/range',
}, {
  name: 'a thing on the slope drawn in every other picture only',
  place: at('powder-ahead'),
  plant: (g) => {
    let sky; g.scene.traverse((o) => { if (o.material?.uniforms?.uZenith) sky = o; });
    const Paint = sky.material.constructor, v = sky.position.clone();
    const ball = new sky.constructor(sky.geometry, new Paint({ side: 2, vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: 'void main() { gl_FragColor = vec4(0.02, 0.02, 0.03, 1.0); }' }));
    ball.scale.setScalar(4 / 4000);
    g.scene.add(ball);
    window.__proof.before.push((_g, frame) => {
      const s = g.physics.state.position; g.camera.getWorldDirection(v).setY(0).normalize();
      ball.position.set(s.x - g.origin.x + v.x * 70, s.y - g.origin.y, s.z - g.origin.z + v.z * 70); ball.visible = frame % 2 === 0;
    });
  },
  expect: 'flicker/',
}, {
  name: 'clouds jump between dimmed and undimmed while riding through a shower, as they did before their fix',
  place: at('shower-riding'),
  plant: (g) => {
    let sea; g.scene.traverse((o) => { if (o.material?.uniforms?.uSeaLight) sea = o.material.uniforms; });
    const info = g.renderer.info, reset = info.reset.bind(info); let ridden = 0, was = null;
    // (the day set the sun anew every half metre; the clouds read it before the shower had dimmed it to 0.56, living/Weather)
    info.reset = () => {
      reset();
      const p = g.physics.state.position; ridden += was ? Math.hypot(p.x - was.x, p.z - was.z) : 0; was = p.clone();
      if (ridden >= 0.48) { ridden = 0; sea.uSeaLight.value.multiplyScalar(1 / 0.56); }
    };
  },
  expect: 'flicker/clouds-light',
}, {
  name: 'clouds jump between dimmed and undimmed about three times a second while the rider stands in a shower',
  place: at('shower-still'),
  plant: (g) => {
    let sea; g.scene.traverse((o) => { if (o.material?.uniforms?.uSeaLight) sea = o.material.uniforms; });
    const info = g.renderer.info, reset = info.reset.bind(info);
    info.reset = () => { reset(); if (Math.sin(performance.now() / 1000 * 2 * Math.PI * 1.7) > 0) sea.uSeaLight.value.multiplyScalar(1 / 0.48); };
  },
  expect: 'flicker/clouds-light',
}, {
  name: 'snow on the far range with detail finer than a pixel',
  place: at('powder-left'),
  plant: (g) => g.scene.traverse((o) => {
    const m = o.material; if (!m?.uniforms?.uHazeWarm || !m.uniforms.uSunCol) return;
    m.fragmentShader = m.fragmentShader.replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb *= 0.6 + 0.8 * fract(sin(dot(floor(vAt / 3.0), vec3(12.9, 78.2, 37.7))) * 43758.5);\n#include <tonemapping_fragment>');
    m.needsUpdate = true;
  }),
  expect: 'flicker/range',
}, {
  name: 'the light on the snow jumps by a quarter while the rider stands',
  place: at('powder-back'),
  plant: (g) => {
    let sun; g.scene.traverse((o) => { if (o.isDirectionalLight) sun ??= o; });
    const info = g.renderer.info, reset = info.reset.bind(info);
    info.reset = () => { reset(); if (Math.sin(performance.now() / 1000 * 2 * Math.PI * 1.7) > 0) sun.intensity *= 0.75; };
  },
  expect: 'flicker/near-light',
}];
