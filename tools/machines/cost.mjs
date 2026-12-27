// What a machine costs: frame times with it in the picture and without, by turns in the same ride, no frame limit. Run it alone on the PC.
// node tools/machines/cost.mjs <dist> cat|car desktop|quest
import { launch, serve } from '../loop/browser.mjs';
const [dist, kind, quality] = process.argv.slice(2);
setTimeout(() => { console.log('took too long'); process.exit(1); }, 100000).unref();
const srv = serve(dist), U = `http://localhost:${srv.address().port}`, b = await launch(['--disable-frame-rate-limit', '--disable-gpu-vsync']), p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on('pageerror', (e) => console.log('PAGEERR', e.message));
const open = async (q) => { await p.goto(`${U}/?dream=0&menu=0&score=0&debug&vehicledemo=1&view=third&quality=${quality}${q}`); await p.waitForFunction(() => window.__game, null, { timeout: 60000 }); await p.waitForTimeout(3000); };
await open('');
if (kind === 'car') {
  await p.waitForFunction(() => window.__game.carSave.run.current?.lot, null, { timeout: 20000 });
  const lot = await p.evaluate(() => ({ ...window.__game.carSave.run.current.lot }));
  await open(`&start=${Math.round(lot.carS - 14)}&lat=${Math.round(lot.l + 12)}`);
  await p.evaluate((lot) => { const c = window.__game.carSave; Object.defineProperty(c.run, 'current', { get: () => ({ lot, road: lot.road, markKm: 1 }) }); c.active = true; }, lot);
}
console.log(kind, quality, await p.evaluate(async (kind) => {
  const g = window.__game, v = window.__vehicles, cat = v.catState, wait = (ms) => new Promise((r) => setTimeout(r, ms)), view = g.carSave.view;
  if (kind === 'cat') { v.nextJump = null; v.catGap.passS = -1; cat.s = -1e9; cat.x = 1e9; }
  for (let i = 0; i < 250 && (kind === 'cat' ? cat.x === 1e9 : view.carWorld.lengthSq() === 0); i++) await wait(100);
  if (kind === 'cat' ? cat.x === 1e9 : view.carWorld.lengthSq() === 0) return 'not there';
  const s = g.physics.state.position, x = kind === 'cat' ? cat.x + 9 : s.x, z = kind === 'cat' ? cat.z + 9 : s.z;
  setInterval(() => g.physics.reset(x, z, 0, -1, 0), 100);
  // The eye stands 9 m off and looks at it, whatever the rider's camera does.
  const c = g.camera, old = g.scene.onBeforeRender, V = c.position.clone().constructor;
  g.scene.onBeforeRender = function (r, sc, camera, target) {
    old.call(this, r, sc, camera, target);
    if (camera !== c) return;
    const w = kind === 'cat' ? cat : view.carWorld, o = g.origin, at = new V(w.x - o.x, w.y - o.y + 1.2, w.z - o.z), eye = at.clone().add(new V(6, 3, 6));
    c.matrixWorld.lookAt(eye, at, new V(0, 1, 0)); c.matrixWorld.setPosition(eye); c.matrixWorldInverse.copy(c.matrixWorld).invert();
  };
  await wait(6000);
  const root = kind === 'cat' ? v.cat.root : view.model.root, show = (on) => root.traverse((m) => m.layers.set(on ? 0 : 31));
  const frames = async (ms) => { const t = []; let last = performance.now(); const end = last + ms; while (last < end) { await new Promise(requestAnimationFrame); const n = performance.now(); t.push(n - last); last = n; } return t; };
  const sets = { with: [], without: [] };
  for (let i = 0; i < 6; i++) for (const on of i & 1 ? [true, false] : [false, true]) { show(on); await wait(400); sets[on ? 'with' : 'without'].push(...await frames(1800)); }
  const say = (t) => { const s = [...t].sort((a, b) => a - b); return `average ${(t.reduce((a, b) => a + b, 0) / t.length).toFixed(2)} ms, middle ${s[s.length >> 1].toFixed(2)}, one in a hundred over ${s[Math.floor(s.length * 0.99)].toFixed(1)}`; };
  return `with it: ${say(sets.with)}; without: ${say(sets.without)}`;
}, kind));
await b.close(); srv.close(); process.exit(0);
