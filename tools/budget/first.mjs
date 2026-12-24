// node tools/budget/first.mjs <dist> "<query>" [WxH]
// From page open until every ring is complete: how long, the longest frames on the way (after the game shows), heap at the end.
import { serve, launch } from '../loop/browser.mjs';
const [dist, q = '', size = '1920x1080'] = process.argv.slice(2), [w, h] = size.split('x').map(Number);
const srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width: w, height: h } });
const bad = []; p.on('pageerror', (e) => bad.push('PAGEERR ' + e.message));
await p.addInitScript(() => { const F = window.__frames = []; let last = performance.now(); const f = () => { const t = performance.now(); F.push([t, t - last]); last = t; requestAnimationFrame(f); }; requestAnimationFrame(f); });
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&living=0&view=third&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
const shown = await p.evaluate(() => performance.now());
await p.waitForFunction(() => { const g = window.__game; return [g.terrainView, g.farView, g.wholeView].every((v) => !v || v.wanted.size === 0); }, null, { timeout: 180000, polling: 100 }).catch(() => bad.push('rings not complete'));
const r = await p.evaluate((shown) => { const g = window.__game, done = performance.now(), F = window.__frames.filter(([t]) => t > shown + 300 && t <= done), d = F.map((x) => x[1]).sort((a, c) => c - a);
  return { shownS: +(shown / 1000).toFixed(1), completeS: +(done / 1000).toFixed(1), frames: F.length, longest: d.slice(0, 6).map((x) => Math.round(x)), over50: d.filter((x) => x > 50).length, over100: d.filter((x) => x > 100).length, heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6), syncBuilt: g.terrain.syncBuilt }; }, shown);
console.log(`${dist} ${q} ${size}`, JSON.stringify(r), bad.join(' | '));
await b.close(); srv.close(); process.exit(0);
