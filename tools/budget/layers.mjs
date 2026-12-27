// node tools/budget/layers.mjs <dist> <out dir> ["<query>"]
// Which snow layer shows where: the first fine patch blue, the wide one green, the terrain's rings red, yellow and pink,
// seen from above the standing rider. Two layers in one place flicker through each other as a speckle of two colours.
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const [dist, out, query = 'mountain=1&view=third&start=2700&wide=1'] = process.argv.slice(2);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, 400000);
fs.mkdirSync(out, { recursive: true });
const b = await launch(), srv = serve(dist), w = 1600, h = 900, air = [0, 16, 12], stop = 16;
const p = await b.newPage({ viewport: { width: w, height: h } });
p.on('pageerror', (e) => console.log('PAGEERR', e.message.slice(0, 300)));
await p.addInitScript(([stop, air]) => {
  const raf = window.requestAnimationFrame.bind(window), real = performance.now.bind(performance);
  let now = 0, last = -1, seed = 7, up = 0; window.__still = false; window.__more = 0;
  performance.now = () => now || real();
  Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const fly = () => {
    const g = window.__game, c = g.camera, old = g.scene.onBeforeRender;
    if (g.scene.__air) return;
    g.scene.__air = true;
    g.scene.onBeforeRender = function (r, sc, camera, target) {
      old.call(this, r, sc, camera, target);
      if (camera !== c) return;
      const s = g.physics.state.position, o = g.origin, V = c.position.clone().constructor, at = new V(s.x - o.x, s.y - o.y, s.z - o.z), f = g.physics.state.forward;
      const eye = at.clone().add(new V(-f.z * air[0] - f.x * air[2], air[1], f.x * air[0] - f.z * air[2]));
      c.matrixWorld.lookAt(eye, at, new V(0, 1, 0)); c.matrixWorld.setPosition(eye); c.matrixWorldInverse.copy(c.matrixWorld).invert();
    };
  };
  window.requestAnimationFrame = (cb) => raf((t) => {
    if (window.__still && window.__more <= 0) { window.requestAnimationFrame(cb); return; }
    if (t !== last) { last = t; if (window.__game) fly(); if (!window.__still) now = (now || real()) + 1000 / 60; else window.__more--; if (window.__game && ++up >= stop * 60) window.__still = true; }
    cb(now);
  });
}, [stop, air]);
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&${query}`);
await p.waitForFunction(() => window.__game, null, { timeout: 90000, polling: 200 });
await p.waitForFunction(() => window.__still, null, { timeout: 240000, polling: 200 });
const shot = async (name, change) => {
  const said = await p.evaluate(change);
  await p.evaluate(() => { window.__more = 3; });
  await p.waitForTimeout(700);
  await p.screenshot({ path: path.join(out, name + '.png') });
  console.log(name, said ?? '');
};
await shot('a-as-it-is', () => { const g = window.__game; const m = []; g.scene.traverse((o) => { if (o.isMesh && (o.renderOrder === -9 || o.renderOrder === -10)) m.push(`${o.renderOrder}: visible ${o.visible}, ${o.geometry.index.count / 3} triangles`); }); return m.join(' | '); });
await shot('b-layers', () => { const g = window.__game; const seen = new Set(); g.scene.traverse((o) => { if (!o.isMesh) return; if (o.renderOrder === -9) o.material.color?.set(0x30ff30); else if (o.renderOrder === -10) o.material.color?.set(0x4040ff); else if (o.geometry.getAttribute('aPiste') && !seen.has(o.material)) { seen.add(o.material); o.material.color?.set(seen.size === 1 ? 0xff3030 : seen.size === 2 ? 0xffff30 : 0xff30ff); } }); return seen.size + ' terrain materials'; });
await b.close(); srv.close(); process.exit(0);
