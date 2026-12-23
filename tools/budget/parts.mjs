// node tools/budget/parts.mjs <dist built with `post` in __game> "<query>" [WxH] [secs per state] [rounds]
// Where a whole frame goes, standing still with no frame limit: the median time between frames with one part switched off,
// against everything on (measured again before each part, so drift does not count as a part's cost).
// A part's cost here is all of it: its draw calls, its points and its pixels.
import { serve, launch } from '../loop/browser.mjs';
const [dist, q = '', size = '1920x1080', secs = '3', rounds = '2'] = process.argv.slice(2), [w, h] = size.split('x').map(Number);
const srv = serve(dist), b = await launch(['--disable-gpu-vsync', '--disable-frame-rate-limit']), p = await b.newPage({ viewport: { width: w, height: h } });
const bad = []; p.on('pageerror', (e) => bad.push('PAGEERR ' + e.message));
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&living=0&view=third&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
await p.waitForFunction(() => { const g = window.__game; return [g.terrainView, g.farView, g.wholeView].every((v) => !v || v.wanted.size === 0); }, null, { timeout: 120000, polling: 250 }).catch(() => bad.push('rings not complete'));
await p.waitForTimeout(8000);
const names = await p.evaluate(() => {
  const g = window.__game, patch = g.scene.children.find((o) => o.isMesh && o.renderOrder === -10 && o.geometry.index && o.geometry.index.count > 300000);
  let off = false; if (patch) { let v = patch.visible; Object.defineProperty(patch, 'visible', { get: () => !off && v, set: (x) => { v = x; } }); }
  const rings = [g.terrainView, g.farView, g.wholeView].map((v) => (v ? v.group : null)), post = g.post, composer = post && post.composer, bloom = post && post.bloom, draw = post && post.render.bind(post);
  const show = (o, on) => { if (o) o.visible = on; };
  const others = () => g.scene.children.filter((o) => !rings.includes(o) && o !== patch && !o.isLight);
  let hid = [];
  const ratio = g.renderer.getPixelRatio(), scale = (r) => { g.renderer.setPixelRatio(r); dispatchEvent(new Event('resize')); };
  const P = window.__parts = {
    'near ring (snow to 700 m, its trees and rocks)': [() => show(rings[0], false), () => show(rings[0], true)],
    'middle ring': [() => show(rings[1], false), () => show(rings[1], true)],
    'whole-mountain ring': [() => show(rings[2], false), () => show(rings[2], true)],
    'powder patch under the board': [() => { off = true; }, () => { off = false; }],
    'all three rings and the patch': [() => { rings.forEach((r) => show(r, false)); off = true; }, () => { rings.forEach((r) => show(r, true)); off = false; }],
    'everything but the rings and the patch (rider, sky, clouds, far peaks, signs)': [() => { hid = others().filter((o) => o.visible); hid.forEach((o) => { o.visible = false; }); }, () => { hid.forEach((o) => { o.visible = true; }); }],
    'bloom': [() => { if (bloom) bloom.enabled = false; }, () => { if (bloom) bloom.enabled = true; }],
    'the whole post chain (HDR buffer, bloom, grade)': [() => { if (post) post.render = () => { g.renderer.setRenderTarget(null); g.renderer.render(g.scene, g.camera); }; }, () => { if (post) post.render = draw; }],
    'half the pixels each way': [() => scale(ratio / 2), () => scale(ratio)],
    'shadows': [() => { g.renderer.shadowMap.autoUpdate = false; }, () => { g.renderer.shadowMap.autoUpdate = true; }],
  };
  return { names: Object.keys(P), patch: !!patch, post: !!post, ratio, calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles, buffer: [g.renderer.domElement.width, g.renderer.domElement.height] };
});
const time = (name, on) => p.evaluate(async ({ name, on, secs }) => {
  const g = window.__game; if (name) window.__parts[name][on ? 0 : 1]();
  await new Promise((r) => setTimeout(r, name && /post chain|pixels/.test(name) ? 4000 : 700));
  const ft = []; let last = performance.now(), t0 = last, calls = 0, tris = 0;
  await new Promise((done) => { const f = () => { const t = performance.now(); ft.push(t - last); last = t; calls = g.renderer.info.render.calls; tris = g.renderer.info.render.triangles; if (t - t0 > secs * 1000) done(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  ft.sort((a, c) => a - c); const med = ft[ft.length >> 1], ok = ft.filter((d) => d < 3 * med); return { ms: ok.reduce((x, y) => x + y, 0) / ok.length, calls, tris };
}, { name, on, secs: +secs });
console.log(`${dist} ${q} ${size}`, JSON.stringify({ ...names, names: undefined }), bad.join(' | '));
const sum = new Map(names.names.map((n) => [n, { d: 0, calls: 0, tris: 0, all: [] }])); let base = [];
for (let r = 0; r < +rounds; r++) for (const n of names.names) {
  const a = await time(null, false), x = await time(n, true); await time(n, false);
  const s = sum.get(n); s.d += a.ms - x.ms; s.calls = a.calls - x.calls; s.tris = a.tris - x.tris; s.all.push((a.ms - x.ms).toFixed(2)); base.push(a.ms);
}
base.sort((a, c) => a - c);
console.log(`  everything on: ${base[base.length >> 1].toFixed(2)} ms a frame (between ${base[0].toFixed(2)} and ${base[base.length - 1].toFixed(2)} over ${base.length} measurements)`);
for (const [n, s] of sum) console.log(`  without ${n.padEnd(78)} ${(s.d / +rounds).toFixed(2).padStart(6)} ms saved  (${s.all.join(', ')})  ${String(s.calls).padStart(4)} calls  ${String(Math.round(s.tris / 1000)).padStart(5)}k triangles`);
await b.close(); srv.close(); process.exit(0);
