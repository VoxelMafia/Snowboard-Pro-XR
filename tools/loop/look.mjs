// The picture test of the loop: the same places every round, old build and new build, on one sheet.
// node tools/loop/look.mjs <outDir> <dist> [<dist2>] [--only=a,b] [--size=1600x900] [--giant=1] [--live=12]
// --live: the picture is the first one so many real seconds after the game shows, instead of `wait` seconds of play (without a
// graphics card a picture takes seconds, and the game never gets that far).
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from './browser.mjs';
import { GIANT, SCENES } from './scenes.mjs';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const [out, ...dists] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const [w, h] = (flags.size ?? '1600x900').split('x').map(Number);
const scenes = (flags.giant ? GIANT : SCENES).filter((s) => !flags.only || flags.only.split(',').includes(s.name));
fs.mkdirSync(out, { recursive: true });
const b = await launch();
const rows = [];
for (const s of scenes) {
  const row = [];
  for (const [i, dist] of dists.entries()) {
    const srv = serve(dist), p = await b.newPage({ viewport: { width: s.w ?? w, height: s.h ?? h } });
    p.on('pageerror', (e) => console.log(s.name, 'PAGEERR', e.message));
    // The same ride in both builds: every frame is 1/60 s whatever the machine does, and chance is seeded.
    // The picture is the frame `wait` seconds after the game is up; there the game stands still.
    await p.addInitScript(([stop, air, live]) => {
      const raf = window.requestAnimationFrame.bind(window), real = performance.now.bind(performance);
      let now = 0, last = -1, seed = 7, up = 0; window.__still = false;
      performance.now = () => now || real();
      Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      // From the air: the game rides on, only the picture is taken from up there.
      const fly = () => {
        const g = window.__game, c = g.camera, old = g.scene.onBeforeRender;
        if (g.scene.__air) return;
        g.scene.__air = true; c.far = Math.max(c.far, 30000); c.updateProjectionMatrix();
        g.scene.onBeforeRender = function (r, sc, camera, target) {
          old.call(this, r, sc, camera, target);
          if (camera !== c) return;
          const s = g.physics.state.position, o = g.origin, V = c.position.clone().constructor, at = new V(s.x - o.x, s.y - o.y, s.z - o.z), eye = at.clone().add(new V(...air));
          c.matrixWorld.lookAt(eye, at, new V(0, 1, 0)); c.matrixWorld.setPosition(eye); c.matrixWorldInverse.copy(c.matrixWorld).invert();
        };
      };
      window.requestAnimationFrame = (cb) => raf((t) => {
        if (window.__still) { window.requestAnimationFrame(cb); return; }
        if (t !== last) { last = t; if (air && window.__game) fly(); now = (now || real()) + 1000 / 60; if (live ? performance.getEntriesByName('start: live').length && (window.__since ??= real()) + live * 1000 < real() : window.__game && ++up >= stop * 60) if (!window.__run) window.__still = true; }
        cb(now);
      });
    }, [s.wait, s.air ?? null, Number(flags.live ?? 0)]);
    await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&${s.query}`);
    await p.waitForFunction(() => window.__game, null, { timeout: 60000 }).catch(() => {});
    await p.waitForFunction(() => window.__still, null, { timeout: 240000 }).catch(() => console.log(s.name, 'never stood still'));
    await p.waitForTimeout(300);
    const f = path.join(out, `${s.name}-${i}.jpg`);
    await p.screenshot({ path: f, type: 'jpeg', quality: 92 });
    row.push(f); await p.close(); srv.close();
  }
  rows.push([s, row]); console.log(s.name, 'done');
}
// contact sheet
const img = (f) => `<img src="data:image/jpeg;base64,${fs.readFileSync(f).toString('base64')}">`;
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
const cols = dists.length > 1 ? dists.length : 3;
await p.setContent(`<style>body{margin:0;background:#111;color:#eee;font:16px sans-serif;display:grid;grid-template-columns:repeat(${cols},1fr);gap:4px}figure{margin:0;position:relative}img{width:100%;display:block}figcaption{position:absolute;left:6px;top:4px;text-shadow:0 0 4px #000}</style>${rows.map(([s, r]) => r.map((f, i) => `<figure>${img(f)}<figcaption>${s.name}${r.length > 1 ? (i ? ' new' : ' old') : ''}</figcaption></figure>`).join('')).join('')}`);
await p.screenshot({ path: path.join(out, 'sheet.jpg'), type: 'jpeg', quality: 88, fullPage: true });
await b.close();
