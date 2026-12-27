// node tools/budget/viewlook.mjs <dist> <out dir> ["<query>"]
// Headset: the trees and the track's fine snow drawn only where the camera looks (TerrainRenderer.look,
// PowderPatch.look) against all of them. The same standing game, the camera turned round in steps of 45 degrees and
// tilted; each picture twice, and once more after the camera has turned 14 degrees and moved 5 m on without the trees
// being packed again. Every pair must be the same picture: says how many pixels differ, the trees packed, the fine
// snow's triangles and the triangles of a frame each way.
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const [dist, out, query = 'quality=quest&view=first&mountain=1&start=4000&lat=79814'] = process.argv.slice(2);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, 900000);
fs.mkdirSync(out, { recursive: true });
const b = await launch(), W = 1280, H = 1280, srv = serve(dist);
const p = await b.newPage({ viewport: { width: W, height: H } });
p.on('pageerror', (e) => console.log('PAGEERR', e.message.slice(0, 300)));
// (the game runs by its own clock until it stands; then no frame is drawn but the ones asked for here)
await p.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => raf((t) => { if (window.__still) window.requestAnimationFrame(cb); else cb(t); }); });
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&avy=1&car=1&${query}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 240000, polling: 200 });
await p.waitForTimeout(16000);
await p.evaluate(() => { window.__still = true; });
await p.waitForTimeout(500);
const r = await p.evaluate(async () => {
  const g = window.__game, tv = g.terrainView, pp = g.powderPatch, R = g.renderer, c = g.camera, look = tv.look.bind(tv);
  const snow = () => (pp?.mesh.visible ? pp.mesh.geometry.drawRange.count / 3 : 0), snowLook = () => pp?.look(cam.matrixWorld, cam.projectionMatrix);
  if (pp) pp.look = pp.look.bind(pp);
  // A camera of its own with a headset's picture (110 by 96 degrees), where the game's stands.
  const cam = c.clone(); cam.fov = 96; cam.aspect = Math.tan(55 * Math.PI / 180) / Math.tan(48 * Math.PI / 180); cam.updateProjectionMatrix();
  c.getWorldPosition(cam.position); const at = cam.position.clone(); cam.rotation.order = 'YXZ';
  const yaw0 = Math.atan2(-c.matrixWorld.elements[8], -c.matrixWorld.elements[10]);
  R.info.autoReset = false; tv.look = () => {};
  const count = () => ['trees', 'treesFar', 'treesSpeck', 'treesDot', 'birches', 'birchesFar'].reduce((n, k) => n + tv[k].count, 0);
  const draw = () => { R.info.reset(); R.render(g.scene, cam); return R.info.render.triangles; };
  const data = async () => { const i = new Image(), url = R.domElement.toDataURL('image/png'); await new Promise((ok) => { i.onload = ok; i.src = url; }); const cv = document.createElement('canvas'); cv.width = i.width; cv.height = i.height; const x = cv.getContext('2d'); x.drawImage(i, 0, 0); return { px: x.getImageData(0, 0, cv.width, cv.height).data, url }; };
  const apart = (a, d) => { let any = 0, clear = 0; for (let i = 0; i < a.px.length; i += 4) { const m = Math.max(Math.abs(a.px[i] - d.px[i]), Math.abs(a.px[i + 1] - d.px[i + 1]), Math.abs(a.px[i + 2] - d.px[i + 2])); if (m > 0) any++; if (m > 12) clear++; } return [any, clear]; };
  // (the whole sheet in the order `look` last drew from: the same triangles in another order already move about one
  // pixel in two thousand by one step of 255, rounding on the way to the screen, and that is not what is asked here)
  const all = () => { tv.lookCone = Math.PI; tv.packTrees(); if (pp?.lists) { const n = pp.lists.count, at = pp.mesh.geometry.drawRange.start; pp.mesh.geometry.setDrawRange(Math.floor(at / n) * n, n); } };
  const res = [];
  for (let k = 0; k < 8; k++) for (const pitch of k % 2 ? [0] : [0, -35, 20, -70]) {
    const yaw = yaw0 + k * Math.PI / 4;
    cam.position.copy(at); cam.rotation.set(pitch * Math.PI / 180, yaw, 0); cam.updateMatrixWorld(true);
    all(); look(cam.matrixWorld, cam.projectionMatrix); snowLook(); const nIn = count(), sIn = snow(), triIn = draw(), A = await data();
    all(); const nAll = count(), sAll = snow(), triAll = draw(), B = await data();
    // the head turns and moves on; the trees stay as they were packed
    cam.position.copy(at); cam.rotation.set(pitch * Math.PI / 180, yaw, 0); cam.updateMatrixWorld(true); all(); look(cam.matrixWorld, cam.projectionMatrix);
    cam.position.set(at.x + 5 * Math.cos(yaw), at.y + 1, at.z - 5 * Math.sin(yaw)); cam.rotation.set((pitch + 9) * Math.PI / 180, yaw + (k % 2 ? 0.24 : -0.24), 0.2); cam.updateMatrixWorld(true);
    snowLook(); draw(); const A2 = await data(); all(); draw(); const B2 = await data();
    res.push({ k: k * 45, pitch, nIn, nAll, sIn, sAll, triIn, triAll, d: apart(A, B), d2: apart(A2, B2), noise: (draw(), apart(B2, await data())), url: k % 2 === 0 && pitch === 0 ? A.url : null });
  }
  return res;
});
let worst = 0;
for (const v of r) {
  worst = Math.max(worst, v.d[0], v.d2[0]);
  console.log(`  turned ${String(v.k).padStart(3)}, tilted ${String(v.pitch).padStart(3)}: ${v.nIn} of ${v.nAll} trees packed, ${v.sIn} of ${v.sAll} triangles of fine snow, a frame ${v.triIn} instead of ${v.triAll} triangles; pixels that differ: ${v.d[0]} (${v.d[1]} clearly); after turning and moving on: ${v.d2[0]} (${v.d2[1]}); the same picture drawn twice: ${v.noise[0]}`);
  if (v.url) fs.writeFileSync(path.join(out, `turned-${v.k}.png`), Buffer.from(v.url.split(',')[1], 'base64'));
}
console.log(worst === 0 ? 'every pair is the same picture' : `PICTURES DIFFER: up to ${worst} pixels`);
await b.close(); srv.close(); process.exit(0);
