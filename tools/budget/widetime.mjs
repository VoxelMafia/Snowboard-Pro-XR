// node tools/budget/widetime.mjs <dist> "<query>" [WxH] [rounds]
// What the wide fine snow costs a whole frame: standing still with no frame limit, the game as it is and with ?wide=1 in turn.
import { serve, launch } from '../loop/browser.mjs';
const [dist, q = 'mountain=1&start=2200&lat=14', size = '1920x1080', rounds = '3'] = process.argv.slice(2), [w, h] = size.split('x').map(Number);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, 900000);
const srv = serve(dist), b = await launch(['--disable-gpu-vsync', '--disable-frame-rate-limit']);
const res = { 0: [], 1: [] }, tri = {};
for (let r = 0; r < +rounds; r++) for (const v of [0, 1]) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  p.on('pageerror', (e) => console.log('PAGEERR ' + e.message.slice(0, 200)));
  await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&living=0&view=third&${q}&wide=${v}`);
  await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
  await p.waitForFunction(() => { const g = window.__game; return [g.terrainView, g.farView, g.wholeView].every((x) => !x || x.wanted.size === 0); }, null, { timeout: 120000, polling: 250 }).catch(() => console.log('rings not complete'));
  await p.waitForTimeout(8000);
  const m = await p.evaluate(() => new Promise((done) => { const t = []; let last = performance.now(); const t0 = last; const f = () => { const n = performance.now(); t.push(n - last); last = n; if (n - t0 > 5000) { t.sort((a, c) => a - c); const i = window.__game.renderer.info.render; done({ med: t[t.length >> 1], p95: t[Math.floor(t.length * 0.95)], n: t.length, tri: i.triangles, calls: i.calls }); } else requestAnimationFrame(f); }; requestAnimationFrame(f); }));
  res[v].push(m.med); tri[v] = `${Math.round(m.tri / 1000)}k triangles, ${m.calls} calls`;
  console.log(`round ${r + 1} wide=${v}: median ${m.med.toFixed(2)} ms, 95th ${m.p95.toFixed(2)} ms, ${m.n} frames, ${tri[v]}`);
  await p.close();
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
console.log(`${size} ${q}: as it is ${mean(res[0]).toFixed(2)} ms (${tri[0]}), wide ${mean(res[1]).toFixed(2)} ms (${tri[1]}), difference ${(mean(res[1]) - mean(res[0])).toFixed(2)} ms`);
await b.close(); srv.close(); process.exit(0);
