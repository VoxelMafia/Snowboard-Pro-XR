// node tools/budget/same.mjs <dist> <outDir> name=query ... [--size=1920x1080]
// The same page, the same moment: the far ground thinned as the build does it, then every tile put back to full.
// Two pictures of the thinned state first (what differs between them moves by itself: the noise floor), then the full one.
// Prints triangles and calls of each state and how many pixels differ; writes <name>-thin.png, -full.png, -diff.png and sheet-<name>.jpg.
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const args = process.argv.slice(2), opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const [dist, out, ...shots] = args.filter((a) => !a.startsWith('--')), [w, h] = (opt.size ?? '1920x1080').split('x').map(Number);
fs.mkdirSync(out, { recursive: true });
const srv = serve(dist), b = await launch();
for (const shot of shots) {
  const i = shot.indexOf('='), name = shot.slice(0, i), q = shot.slice(i + 1), p = await b.newPage({ viewport: { width: w, height: h } });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&living=0&${q}`);
  await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
  await p.waitForFunction(() => { const g = window.__game; return [g.terrainView, g.farView, g.wholeView].every((v) => !v || v.wanted.size === 0); }, null, { timeout: 90000, polling: 250 }).catch(() => console.log(name, 'rings not complete'));
  await p.waitForTimeout(6000);
  const info = () => p.evaluate(() => { const g = window.__game, i = g.renderer.info.render; let coarse = 0, tiles = 0; for (const m of g.terrainView.group.children) if (m.isMesh && !m.isInstancedMesh && m.visible) { tiles++; if (m.geometry.index !== g.terrainView.sharedIndex && !g.terrainView.slots.some((s) => s.ownIndex === m.geometry.index)) coarse++; } return { tris: i.triangles, calls: i.calls, tiles, coarse }; });
  const a1 = await p.screenshot({ type: 'png' }), ia = await info();
  await p.waitForTimeout(1000);
  const a2 = await p.screenshot({ type: 'png' });
  // every tile back to its own index, and nothing thins them again
  await p.evaluate(() => {
    const g = window.__game;
    const high = g.heliRide.high;
    if (high) { for (const [G, c] of high.coarse) { if (G.index === c.index[0] || G.index === c.index[1]) { G.setIndex(c.own); G.setDrawRange(0, c.drawn); } } high.update = () => {}; }
    for (const v of [g.farView, g.wholeView]) { if (!v || !v.thin.length) continue; v.thinOut = () => {}; for (const s of v.slots) { if (s.index < 0) continue; const G = s.mesh.geometry; if (G.index !== v.sharedIndex) { G.setIndex(v.sharedIndex); G.setDrawRange(0, v.gridIndices); } } }
  });
  await p.waitForTimeout(600);
  const f = await p.screenshot({ type: 'png' }), ib = await info();
  fs.writeFileSync(path.join(out, `${name}-thin.png`), a1); fs.writeFileSync(path.join(out, `${name}-full.png`), f);
  const c = await b.newPage({ viewport: { width: 1600, height: 452 } });
  const r = await c.evaluate(async ([A1, A2, F]) => {
    const load = async (s) => { const im = new Image(); im.src = 'data:image/png;base64,' + s; await im.decode(); const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height; const x = cv.getContext('2d'); x.drawImage(im, 0, 0); return x.getImageData(0, 0, im.width, im.height); };
    const [a, a2, f] = await Promise.all([A1, A2, F].map(load)), n = a.width * a.height;
    const cmp = (x, y, paint) => { let d8 = 0, d24 = 0, max = 0, sum = 0; for (let k = 0; k < n * 4; k += 4) { const d = Math.max(Math.abs(x.data[k] - y.data[k]), Math.abs(x.data[k + 1] - y.data[k + 1]), Math.abs(x.data[k + 2] - y.data[k + 2])); if (d > 8) d8++; if (d > 24) d24++; if (d > max) max = d; sum += d; if (paint) { const v = Math.min(255, d * 6); paint.data[k] = v; paint.data[k + 1] = v; paint.data[k + 2] = v; paint.data[k + 3] = 255; } } return { over8: (100 * d8 / n).toFixed(3) + '%', over24: (100 * d24 / n).toFixed(3) + '%', max, mean: (sum / n).toFixed(3) }; };
    const diff = new ImageData(a.width, a.height), nd = new ImageData(a.width, a.height), noise = cmp(a, a2, nd), change = cmp(a, f, diff);
    const cv = document.createElement('canvas'); cv.width = a.width; cv.height = a.height; cv.getContext('2d').putImageData(diff, 0, 0);
    const d1 = cv.toDataURL('image/png').split(',')[1]; cv.getContext('2d').putImageData(nd, 0, 0); return { noise, change, diff: d1, nd: cv.toDataURL('image/png').split(',')[1] };
  }, [a1.toString('base64'), a2.toString('base64'), f.toString('base64')]);
  fs.writeFileSync(path.join(out, `${name}-diff.png`), Buffer.from(r.diff, 'base64')); fs.writeFileSync(path.join(out, `${name}-noise.png`), Buffer.from(r.nd, 'base64'));
  await c.setContent(`<style>body{margin:0;background:#111;color:#eee;font:20px sans-serif;display:grid;grid-template-columns:1fr 1fr;gap:4px}figure{margin:0;position:relative}img{width:100%;display:block}figcaption{position:absolute;left:8px;top:6px;text-shadow:0 0 5px #000,0 0 5px #000}</style><figure><img src="data:image/png;base64,${f.toString('base64')}"><figcaption>before: ${(ib.tris / 1000).toFixed(0)}k triangles</figcaption></figure><figure><img src="data:image/png;base64,${a1.toString('base64')}"><figcaption>after: ${(ia.tris / 1000).toFixed(0)}k triangles</figcaption></figure>`);
  await c.screenshot({ path: path.join(out, `sheet-${name}.jpg`), type: 'jpeg', quality: 90, fullPage: true });
  await c.close();
  console.log(name.padEnd(14), 'thinned', JSON.stringify(ia), 'full', JSON.stringify(ib), '| moves by itself', JSON.stringify(r.noise), '| thinned against full', JSON.stringify(r.change));
  await p.close();
}
await b.close(); srv.close(); process.exit(0);
