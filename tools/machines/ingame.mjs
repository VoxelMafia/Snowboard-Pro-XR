// The snowcat or the car as they stand in the game, looked at from beside them. The dev server of this folder must be running, or give a built folder.
// node tools/machines/ingame.mjs <out.jpg> <address or dist> cat|car "<query>" [x,y,z of the eye from the machine] ...   (PW_CORE and CHROME as in tools/loop)
import path from 'node:path'; import fs from 'node:fs';
import { launch, serve } from '../loop/browser.mjs';
const [out, where, kind, query, ...eyes] = process.argv.slice(2);
const end = setTimeout(() => { console.log('took too long'); process.exit(1); }, 110000);
const srv = fs.existsSync(where) ? serve(where) : null, U = srv ? `http://localhost:${srv.address().port}` : where;
const b = await launch(), p = await b.newPage({ viewport: { width: 1200, height: 700 } });
p.on('pageerror', (e) => console.log('PAGEERR', e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) console.log(m.text().slice(0, 500)); });
const open = async (q) => { await p.goto(`${U}/?dream=0&menu=0&score=0&debug&vehicledemo=1&${query}${q}`); await p.waitForFunction(() => window.__game, null, { timeout: 60000 }); await p.waitForTimeout(4000); };
await open('');
if (kind === 'car') {
  // The pull-out the game itself has picked, and the rider just above it.
  await p.waitForFunction(() => window.__game.carSave.run.current?.lot, null, { timeout: 20000 });
  const lot = await p.evaluate(() => ({ ...window.__game.carSave.run.current.lot }));
  await open(`&start=${Math.round(lot.carS - 14)}&lat=${Math.round(lot.l + 24)}`);
  await p.evaluate((lot) => { const c = window.__game.carSave; Object.defineProperty(c.run, 'current', { get: () => ({ lot, road: lot.road, markKm: 1 }) }); c.active = true; }, lot);
}
// Hold the rider 25 m from it, so the snow, the shadows and the detail are those of a rider who arrives.
console.log(await p.evaluate(async (kind) => {
  const g = window.__game, at = [0, 0], cat = window.__vehicles?.catState;
  if (kind === 'cat') {
    // (grooming beside the rider, not on its way under a jump)
    const v = window.__vehicles; v.nextJump = null; v.catGap.passS = -1; cat.s = -1e9; cat.x = 1e9;
    for (let i = 0; i < 150 && cat.x === 1e9; i++) await new Promise((r) => setTimeout(r, 100));
    if (cat.x === 1e9) return 'no cat';
    at[0] = cat.x + 16; at[1] = cat.z + 18;
  } else { const s = g.physics.state.position; at[0] = s.x; at[1] = s.z; }
  if (kind === 'car') for (let i = 0; i < 250 && g.carSave.view.carWorld.lengthSq() === 0; i++) await new Promise((r) => setTimeout(r, 100));
  setInterval(() => g.physics.reset(at[0], at[1], 0, -1, 0), 100);
  return 'there';
}, kind));
await p.waitForTimeout(7000);
await p.evaluate((kind) => {
  const g = window.__game, c = g.camera, old = g.scene.onBeforeRender, V = c.position.clone().constructor;
  window.__eye = [6, 3, 6];
  g.scene.onBeforeRender = function (r, sc, camera, target) {
    old.call(this, r, sc, camera, target);
    if (camera !== c) return;
    const o = g.origin, cat = window.__vehicles?.catState, w = kind === 'cat' ? new V(cat.x, cat.y, cat.z) : g.carSave.view.carWorld, at = new V(w.x - o.x, w.y - o.y + 1.2, w.z - o.z), e = window.__eye, eye = at.clone().add(new V(...e));
    c.matrixWorld.lookAt(eye, at, new V(0, 1, 0)); c.matrixWorld.setPosition(eye); c.matrixWorldInverse.copy(c.matrixWorld).invert();
  };
}, kind);
await p.keyboard.press('F3'); // (the numbers panel away)
const shots = [];
for (const e of eyes.length ? eyes : ['6,3,6', '-6,2,-5']) {
  await p.evaluate((e) => { window.__eye = e; }, e.split(',').map(Number));
  await p.waitForTimeout(700);
  shots.push(await p.screenshot({ type: 'jpeg', quality: 90 }));
}
console.log(await p.evaluate((kind) => { const g = window.__game, s = g.physics.state.position, w = kind === 'cat' ? window.__vehicles.catState : g.carSave.view.carWorld; return `rider ${Math.hypot(s.x - w.x, s.z - w.z).toFixed(0)} m away, car ${g.carSave.describe(0, 0)}`; }, kind));
await p.setViewportSize({ width: 1200, height: 700 }); await p.goto('about:blank');
await p.setContent(`<style>body{margin:0}img{display:block}</style>${shots.map((s) => `<img src="data:image/jpeg;base64,${s.toString('base64')}">`).join('')}`);
await p.screenshot({ path: path.resolve(out), type: 'jpeg', quality: 86, fullPage: true });
await b.close(); srv?.close(); clearTimeout(end);
