// node tools/budget/spin.mjs <dist> "<query>" [secs] [WxH] [degrees a second] [waitSecs]
// Standing still (or in the air with orbit=), no frame limit: whole-frame times first with the view at rest, then with the
// camera turning. What a ring drawn as one mesh pays when the view turns shows as the difference; so does the worst frame.
// Also: the order the rings are drawn in, how often their joined index was sent, how often the scene is drawn per frame.
import { serve, launch } from '../loop/browser.mjs';
const [dist, q = '', secs = '12', size = '1920x1080', rate = '120', wait = '8'] = process.argv.slice(2), [w, h] = size.split('x').map(Number);
const srv = serve(dist), b = await launch(['--disable-gpu-vsync', '--disable-frame-rate-limit']), p = await b.newPage({ viewport: { width: w, height: h } });
const bad = []; p.on('pageerror', (e) => bad.push('PAGEERR ' + e.message));
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&living=0&view=third&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
await p.waitForFunction(() => { const g = window.__game; return [g.terrainView, g.farView, g.wholeView].every((v) => !v || v.wanted.size === 0); }, null, { timeout: 120000, polling: 250 }).catch(() => bad.push('rings not complete'));
await p.waitForTimeout(+wait * 1000);
const setup = await p.evaluate(() => {
  const g = window.__game, R = g.renderer, draw = R.render.bind(R), V = g.camera.position.constructor, up = new V(0, 1, 0);
  const S = window.__spin = { rate: 0, yaw: 0, last: performance.now(), scenes: 0 };
  R.render = (scene, cam) => {
    if (scene === g.scene) { S.scenes++; if (cam === g.camera && S.rate) { const t = performance.now(); S.yaw += S.rate * (t - S.last) / 1000; S.last = t; cam.rotateOnWorldAxis(up, S.yaw); cam.updateMatrixWorld(true); } }
    return draw(scene, cam);
  };
  const rings = [['near', g.terrainView], ['middle', g.farView], ['whole', g.wholeView]].filter((x) => x[1]);
  let bytes = 0; const info = rings.map(([n, v]) => { const j = v.joined; let mb = 0; if (j) { const G = j.mesh.geometry; for (const k in G.attributes) mb += G.attributes[k].array.byteLength; mb += G.index.array.byteLength; bytes += mb; }
    return `${n}: material ${v.material.id}${j ? `, joined, buffers ${(mb / 1e6).toFixed(1)} MB, index room ${j.mesh.geometry.index.count}` : `, ${v.slots.length} slots`}`; });
  return { info, heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6) };
});
const run = (rate) => p.evaluate(async ({ secs, rate }) => {
  const g = window.__game, S = window.__spin, ft = []; S.rate = rate * Math.PI / 180; S.last = performance.now(); S.scenes = 0;
  const J = [g.farView, g.wholeView].map((v) => v && v.joined ? v.joined.mesh.geometry.index : null), v0 = J.map((x) => (x ? x.version : 0));
  let last = performance.now(), t0 = last, calls = 0, tri = 0, n = 0, sent = 0;
  await new Promise((done) => { const f = () => { const t = performance.now(); ft.push(t - last); last = t; const i = g.renderer.info.render; calls += i.calls; tri += i.triangles; n++;
    if (t - t0 > secs * 1000) done(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  S.rate = 0;
  const s = ft.slice(1).sort((a, c) => a - c), at = (x) => +s[Math.min(s.length - 1, (s.length * x) | 0)].toFixed(2);
  return { fps: +(n / secs).toFixed(1), median: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), over20: s.filter((d) => d > 20).length, calls: Math.round(calls / n), tris: Math.round(tri / n), scenesAFrame: +(S.scenes / n).toFixed(2),
    indexSent: J.map((x, k) => (x ? x.version - v0[k] : '-')).join('/') + ` of ${n} frames (middle/whole)` };
}, { secs: +secs, rate });
console.log(`${dist} ${q} ${size}`, bad.join(' | ')); console.log('  ' + setup.info.join('; ') + `; heap ${setup.heapMB} MB`);
console.log('  at rest ', JSON.stringify(await run(0)));
console.log(`  turn ${rate}`, JSON.stringify(await run(+rate)));
console.log('  turn 360', JSON.stringify(await run(360)));
console.log('  at rest ', JSON.stringify(await run(0)));
await b.close(); srv.close(); process.exit(0);
