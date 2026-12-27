// node tools/budget/viewxr.mjs <dist> ["<query>"] [seconds]
// Headset session (the emulated Quest 3, ?emulate=1): the trees drawn only where the head looks, checked in the pictures
// the two eyes really get. The head swings round fast while the game rides; after every picture each tree with its foot,
// middle or top in either eye's picture must be among the drawn ones. Says how many pictures were checked, how many
// trees were missing (must be none), what share of the trees was drawn and how often they were packed.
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
  const x = window.__viewxr = { pictures: 0, inSession: 0, missing: 0, worst: '', inPicture: 0, drawn: 0, all: 0, packs: 0, tris: 0, turned: 0 };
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
  };
});
await p.waitForTimeout(+secs * 1000);
const r = await p.evaluate(() => ({ ...window.__viewxr, vr: window.__game.xr.active, v: window.__game.physics.speed }));
console.log(`${dist} ${query}: ${r.inSession} pictures in the session checked (${r.pictures} drawn), ${r.inPicture} trees in them, ${r.missing} missing${r.worst ? ' (' + r.worst + ')' : ''}; ${(100 * r.drawn / (r.all || 1)).toFixed(0)}% of ${Math.round(r.all / (r.inSession || 1))} trees drawn, packed ${r.packs} times (${(r.packs / +secs).toFixed(1)} a second), ${Math.round(r.tris / (r.inSession || 1) / 1000)}k triangles a picture, riding at ${r.v.toFixed(0)} m/s`);
await b.close(); srv.close(); process.exit(0);
