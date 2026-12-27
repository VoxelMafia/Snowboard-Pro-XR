// node tools/budget/dotlook.mjs <dist> <out dir> ["<query>"] [from, m]
// The headset's lightest tree (TerrainRenderer.treesDot, from TREE_DOT on) against the light one it stands in for: the
// same standing game, the far trees drawn one way and then the other, as sharp as a headset shows them (25 pixels a
// degree). Says how far the two are apart where the far trees are in the picture: in outline (pixels only one of them
// covers), in colour and in contrast, and what a frame costs each way. `from`: where the lightest tree begins (the
// game's own TREE_DOT if left out). Views: the rider's own, and toward the far trees on either side.
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const [dist, out, query = 'quality=quest&view=first&mountain=1&start=4000&lat=79814', from = ''] = process.argv.slice(2);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, 900000);
fs.mkdirSync(out, { recursive: true });
const b = await launch(), W = 1600, H = 1200, srv = serve(dist);
for (const no of [0]) {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  p.on('pageerror', (e) => console.log('PAGEERR', e.message.slice(0, 300)));
  // (the game runs by its own clock until it stands; then no frame is drawn but the ones asked for here)
  await p.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => raf((t) => { if (window.__still) window.requestAnimationFrame(cb); else cb(t); }); });
  await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&avy=1&car=1&${query}`);
  await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 240000, polling: 200 });
  await p.waitForTimeout(16000);
  await p.evaluate(() => { window.__still = true; });
  await p.waitForTimeout(500);
  const r = await p.evaluate(async (asked) => {
    const g = window.__game, tv = g.terrainView, from = asked || tv.dotFrom, R = g.renderer, c = g.camera, V = c.position.constructor, M = new c.matrixWorld.constructor();
    const old = g.scene.onBeforeRender; let cam = null;
    g.scene.onBeforeRender = function (r2, sc, camera, target) { old.call(this, r2, sc, camera, target); if (camera !== c || !cam) return; c.matrixWorld.lookAt(cam.eye, cam.at, new V(0, 1, 0)); c.matrixWorld.setPosition(cam.eye); c.matrixWorldInverse.copy(c.matrixWorld).invert(); };
    R.info.autoReset = false; R.setPixelRatio(R.getPixelRatio() * Math.max(1, 25 / (R.domElement.height / R.getPixelRatio() / c.fov)));
    const draw = () => { R.info.reset(); R.render(g.scene, c); return R.info.render.triangles; };
    const data = async () => { const i = new Image(); await new Promise((ok) => { i.onload = ok; i.src = R.domElement.toDataURL('image/png'); }); const cv = document.createElement('canvas'); cv.width = i.width; cv.height = i.height; const x = cv.getContext('2d'); x.drawImage(i, 0, 0); return { px: x.getImageData(0, 0, cv.width, cv.height).data, url: i.src, w: i.width, h: i.height }; };
    tv.look = () => {}; tv.lookCone = Math.PI; // (trees all round, also where the game's own camera does not look)
    // where the far trees stand, left and right of the way the rider looks
    tv.dotFrom = from; tv.packTrees();
    const eye = c.getWorldPosition(new V()), fwd = c.getWorldDirection(new V()), side = new V(-fwd.z, 0, fwd.x), mid = [new V(), new V()], n = [0, 0], t = new V();
    for (let i = 0; i < tv.treesDot.count; i++) { tv.treesDot.getMatrixAt(i, M); t.setFromMatrixPosition(M); const q = t.clone().sub(eye).dot(side) < 0 ? 0 : 1; mid[q].add(t); n[q]++; }
    const views = [['ride', null]]; for (const q of [0, 1]) if (n[q] > 20) views.push([q ? 'right' : 'left', { eye: eye.clone().add(new V(0, 1.5, 0)), at: mid[q].multiplyScalar(1 / n[q]).add(new V(0, 4, 0)) }]);
    const res = [];
    for (const [name, v] of views) {
      cam = v;
      tv.dotFrom = from; tv.packTrees(); const dotN = tv.treesDot.count; const triD = draw(), D = await data();
      tv.treesDot.visible = false; draw(); const bare = await data(); tv.treesDot.visible = tv.treesDot.count > 0;
      tv.dotFrom = Infinity; tv.packTrees(); const triS = draw(), S = await data();
      let both = 0, onlyS = 0, onlyD = 0, differ = 0; const sum = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]];
      for (let i = 0; i < S.px.length; i += 4) {
        const off = (a) => Math.max(Math.abs(a.px[i] - bare.px[i]), Math.abs(a.px[i + 1] - bare.px[i + 1]), Math.abs(a.px[i + 2] - bare.px[i + 2])) > 6, s = off(S), d = off(D);
        if (Math.max(Math.abs(S.px[i] - D.px[i]), Math.abs(S.px[i + 1] - D.px[i + 1]), Math.abs(S.px[i + 2] - D.px[i + 2])) > 12) differ++;
        if (s && d) both++; else if (s) onlyS++; else if (d) onlyD++;
        if (s || d) for (const [k, a] of [[0, S], [1, D]]) { const lum = 0.299 * a.px[i] + 0.587 * a.px[i + 1] + 0.114 * a.px[i + 2], m = sum[k]; m[0] += a.px[i]; m[1] += a.px[i + 1]; m[2] += a.px[i + 2]; m[3] += lum; m[4] += lum * lum; }
      }
      const area = both + onlyS + onlyD || 1, mean = sum.map((m) => m.map((x) => x / area)), dev = mean.map((m) => Math.sqrt(Math.max(0, m[4] - m[3] * m[3])));
      res.push({ name, from, dotN, triS, triD, pixels: S.w * S.h, area, differ, outline: (onlyS + onlyD) / (both + onlyS || 1), grow: (onlyD - onlyS) / (both + onlyS || 1), colour: Math.max(Math.abs(mean[0][0] - mean[1][0]), Math.abs(mean[0][1] - mean[1][1]), Math.abs(mean[0][2] - mean[1][2])) / 255, contrast: Math.abs(dev[0] - dev[1]) / (dev[0] || 1), S: S.url, D: D.url });
    }
    return res;
  }, +from);
  for (const v of r) {
    console.log(`  ${v.name}: ${v.dotN} trees past ${v.from} m; a frame ${v.triS} triangles with the light tree, ${v.triD} with the lightest; far trees cover ${(100 * v.area / v.pixels).toFixed(2)}% of the picture; outline ${(100 * v.outline).toFixed(1)}% apart (${v.grow > 0 ? '+' : ''}${(100 * v.grow).toFixed(1)}% area), colour ${(100 * v.colour).toFixed(1)}%, contrast ${(100 * v.contrast).toFixed(1)}%; ${v.differ} pixels differ by more than 12 of 255`);
    for (const k of ['S', 'D']) fs.writeFileSync(path.join(out, `${no}-${v.name}-${k === 'S' ? 'light' : 'lightest'}.png`), Buffer.from(v[k].split(',')[1], 'base64'));
  }
  await p.close();
}
await b.close(); srv.close(); process.exit(0);
