// node tools/budget/viewxr.mjs <dist> ["<query>"] [seconds]
// Headset session (the emulated Quest 3, ?emulate=1): the trees drawn only where the head looks, checked in the pictures
// the two eyes really get. The head swings round fast while the game rides; after every picture each tree with its foot,
// middle or top in either eye's picture must be among the drawn ones. Says how many pictures were checked, how many
// trees were missing (must be none), what share of the trees was drawn and how often they were packed. The same for the
// track's fine snow (PowderPatch.look): every 2 m square of it with a point in either eye's picture, lying or sunk as a
// trench, must have all its triangles in the stretch drawn.
import { serve, launch } from '../loop/browser.mjs';
const [dist, query = 'track=timber-line', secs = '30'] = process.argv.slice(2), srv = serve(dist);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, 400000);
const b = await launch(['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']);
const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
p.on('pageerror', (e) => console.log('PAGEERR', e.message.slice(0, 300)));
await p.goto(`http://localhost:${srv.address().port}/?dream=0&quality=quest&emulate=1&seated=1&vrride=full&unlock&autopilot&${query}`);
await p.waitForFunction(() => window.__game, null, { timeout: 180000 });
await p.getByRole('button', { name: /VR, left/ }).click();
await p.waitForTimeout(14000);
await p.evaluate(() => {
  const g = window.__game, d = window.__xrdevice, tv = g.terrainView, R = g.renderer, t0 = performance.now();
  const names = ['trees', 'treesFar', 'treesSpeck', 'treesDot', 'birches', 'birchesFar'];
  const F = R.xr.getCamera().cameras, V = g.camera.position.constructor, M = g.camera.matrixWorld.constructor;
  const m = new M(), pm = new M(), pt = new V(), planes = [];
  const x = window.__viewxr = { pictures: 0, inSession: 0, missing: 0, worst: '', inPicture: 0, drawn: 0, all: 0, packs: 0, tris: 0, turned: 0, snowPictures: 0, snowIn: 0, snowMissing: 0, snowDrawn: 0, snowAll: 0 };
  // The fine snow: which squares each triangle of each list touches, and how many triangles touch a square.
  const pp = g.powderPatch, L = pp?.lists, cells = pp?.cells ?? 0, touch = [], total = new Uint16Array(cells * cells), got = new Uint16Array(cells * cells);
  if (L) { const sub = (L.n - 1) / cells; for (let q = 0; q < 4; q++) { const of = new Int8Array(L.count / 3 * 4).fill(-1); touch.push(of);
    for (let t = 0; t < L.count / 3; t++) { let m = 0; for (let c = 0; c < 3; c++) { const v = L.index[q * L.count + t * 3 + c], i = Math.floor(v / L.n), j = v % L.n;
      for (const a of [Math.floor(i / sub), Math.floor((i - 1) / sub)]) for (const b2 of [Math.floor(j / sub), Math.floor((j - 1) / sub)]) { if (a < 0 || b2 < 0 || a >= cells || b2 >= cells) continue; const id = a * cells + b2; let known = false; for (let u = 0; u < m; u++) known ||= of[t * 4 + u] === id; if (!known && m < 4) of[t * 4 + m++] = id; } }
      if (q === 0) for (let u = 0; u < 4; u++) if (of[t * 4 + u] >= 0) total[of[t * 4 + u]]++; } } }
  const pack = tv.packTrees.bind(tv); tv.packTrees = () => { x.packs++; pack(); };
  // The head: round and round at up to 250 degrees a second, nodding and rolling.
  d.position.set(0, 1.2, 0);
  setInterval(() => { const t = (performance.now() - t0) / 1000, yaw = 2.2 * t + 1.5 * Math.sin(1.9 * t), pitch = 0.6 * Math.sin(1.3 * t), roll = 0.35 * Math.sin(2.3 * t);
    const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2), cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
    d.quaternion.set(cy * sp * cr + sy * cp * sr, sy * cp * cr - cy * sp * sr, cy * cp * sr - sy * sp * cr, cy * cp * cr + sy * sp * sr); }, 5);
  const inside = (e, q) => { // clip space of one eye
    const w = e[3] * q.x + e[7] * q.y + e[11] * q.z + e[15]; if (w <= 0) return false;
    const cx = e[0] * q.x + e[4] * q.y + e[8] * q.z + e[12], cy2 = e[1] * q.x + e[5] * q.y + e[9] * q.z + e[13];
    return Math.abs(cx) <= w && Math.abs(cy2) <= w;
  };
  const old = g.scene.onAfterRender;
  g.scene.onAfterRender = function (r2, sc, cam) {
    old?.call(this, r2, sc, cam);
    x.pictures++;
    if (!R.xr.isPresenting) return;
    const eyes = R.xr.getCamera().cameras; if (eyes.length < 2) return;
    x.inSession++;
    x.tris += R.info.render.triangles;
    const has = new Set(); let n = 0;
    for (const k of names) { const mesh = tv[k]; n += mesh.count; const a = mesh.instanceMatrix.array; for (let i = 0; i < mesh.count; i++) has.add(a[i * 16 + 12].toFixed(2) + ' ' + a[i * 16 + 14].toFixed(2)); }
    const vp = eyes.map((c) => pm.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).elements.slice());
    let all = 0;
    for (const s of tv.slots) { if (s.index < 0) continue; all += s.treeN; for (let i = 0; i < s.treeN; i++) {
      m.fromArray(s.treeMats, i * 16); let seen = false;
      for (const y of [0, 4, 8.2]) { pt.set(0, y, 0).applyMatrix4(m); if (inside(vp[0], pt) || inside(vp[1], pt)) { seen = true; break; } }
      if (!seen) continue;
      x.inPicture++;
      if (!has.has(s.treeMats[i * 16 + 12].toFixed(2) + ' ' + s.treeMats[i * 16 + 14].toFixed(2))) { x.missing++; x.worst = `picture ${x.inSession}: a tree ${Math.round(Math.hypot(s.treeMats[i * 16 + 12] - eyes[0].matrixWorld.elements[12], s.treeMats[i * 16 + 14] - eyes[0].matrixWorld.elements[14]))} m off`; }
    } }
    x.drawn += n; x.all += all;
    if (L && pp.mesh.visible) {
      const r = pp.mesh.geometry.drawRange, q = Math.min(3, Math.floor(r.start / L.count)), from = (r.start - q * L.count) / 3, D = pp.data, row = (cells + 1) * 16;
      x.snowPictures++; x.snowDrawn += r.count / 3; x.snowAll += L.count / 3;
      got.fill(0);
      for (let t = from; t < from + r.count / 3; t++) for (let u = 0; u < 4; u++) { const id = touch[q][t * 4 + u]; if (id >= 0) got[id]++; }
      for (let a = 0; a < cells; a++) for (let c = 0; c < cells; c++) {
        const at = (a * (cells + 1) + c) * 16; let seen = false;
        for (let fa = 0; fa <= 4 && !seen; fa++) for (let fc = 0; fc <= 4 && !seen; fc++) for (const sunk of [0, 0.9]) {
          const u = fa / 4, w = fc / 4, k00 = (1 - u) * (1 - w), k10 = u * (1 - w), k01 = (1 - u) * w, k11 = u * w;
          pt.set(D[at] * k00 + D[at + row] * k10 + D[at + 16] * k01 + D[at + row + 16] * k11, D[at + 1] * k00 + D[at + row + 1] * k10 + D[at + 17] * k01 + D[at + row + 17] * k11 - sunk, D[at + 2] * k00 + D[at + row + 2] * k10 + D[at + 18] * k01 + D[at + row + 18] * k11);
          if (inside(vp[0], pt) || inside(vp[1], pt)) { seen = true; break; }
        }
        if (!seen) continue;
        x.snowIn++;
        if (got[a * cells + c] !== total[a * cells + c]) x.snowMissing++;
      }
    }
  };
});
await p.waitForTimeout(+secs * 1000);
const r = await p.evaluate(() => ({ ...window.__viewxr, vr: window.__game.xr.active, v: window.__game.physics.speed }));
console.log(`fine snow: ${r.snowPictures} pictures with it, ${r.snowIn} squares in them, ${r.snowMissing} with a triangle missing; ${(100 * r.snowDrawn / (r.snowAll || 1)).toFixed(0)}% of its ${Math.round(r.snowAll / (r.snowPictures || 1))} triangles drawn`);
console.log(`${dist} ${query}: ${r.inSession} pictures in the session checked (${r.pictures} drawn), ${r.inPicture} trees in them, ${r.missing} missing${r.worst ? ' (' + r.worst + ')' : ''}; ${(100 * r.drawn / (r.all || 1)).toFixed(0)}% of ${Math.round(r.all / (r.inSession || 1))} trees drawn, packed ${r.packs} times (${(r.packs / +secs).toFixed(1)} a second), ${Math.round(r.tris / (r.inSession || 1) / 1000)}k triangles a picture, riding at ${r.v.toFixed(0)} m/s`);
await b.close(); srv.close(); process.exit(0);
