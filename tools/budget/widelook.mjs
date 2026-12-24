// node tools/budget/widelook.mjs <dist> <out dir> [--only=a,b] [--size=1600x900]
// The wide fine snow (?wide=1) against the game as it is, the same frame of the same ride (every frame 1/60 s, chance seeded).
// Standing scenes (`same`) are also compared pixel by pixel, with a difference picture: only old tracks may differ.
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const [dist, out] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const [w, h] = (flags.size ?? '1600x900').split('x').map(Number);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, 900000);
// air: the camera's place from the rider (x, up, z), looking at the rider
const SCENES = [
  // standing: the rider has cut nothing yet
  { name: 'stand-2200', query: 'mountain=1&view=third&start=2200&lat=14', wait: 16, air: [0, 14, 10], same: true },
  { name: 'stand-2700', query: 'mountain=1&view=third&start=2700', wait: 16, air: [0, 16, 12], same: true },
  { name: 'stand-2700-chase', query: 'mountain=1&view=third&start=2700', wait: 16, same: true },
  { name: 'stand-2700-far', query: 'mountain=1&view=third&start=2700', wait: 16, air: [10, 40, 40], same: true },
  { name: 'stand-600', query: 'mountain=1&view=third&start=600', wait: 16, air: [0, 16, 12], same: true },
  { name: 'stand-slope', query: 'mountain=0&view=third&start=1300&lat=-80', wait: 16, air: [0, 16, 12], same: true },
  { name: 'kicker-top', query: 'mountain=1&view=third&autopilot&start=600', wait: 14, air: [0, 30, 20] },
  { name: 'kicker', query: 'mountain=1&view=third&autopilot&start=600', wait: 14, air: [6, 6, 18] },
  { name: 'first', query: 'mountain=1&view=first&autopilot&start=2200&lat=14', wait: 12 },
  { name: 'chase', query: 'mountain=1&view=third&autopilot&start=2200&lat=14', wait: 12 },
  { name: 'ride-front', query: 'mountain=1&view=third&autopilot&start=2200&lat=14', wait: 12, air: [0, 3, -8] },
  { name: 'ride-front-far', query: 'mountain=1&view=third&autopilot&start=2200&lat=14', wait: 12, air: [0, 2.2, -14] },
  { name: 'ride-back-high', query: 'mountain=1&view=third&autopilot&start=2200&lat=14', wait: 12, air: [0, 14, 10] },
  { name: 'ride-2400', query: 'mountain=1&view=third&autopilot&start=2400', wait: 14, air: [0, 14, 10] },
  { name: 'ride-slope-front', query: 'mountain=0&view=third&autopilot&start=1300&lat=-80', wait: 12, air: [0, 3, -8] },
].filter((s) => !flags.only || flags.only.split(',').includes(s.name));
fs.mkdirSync(out, { recursive: true });
const b = await launch(), rows = [], srv = serve(dist);
for (const s of SCENES) {
  const row = [];
  for (const v of ['wide=0', 'wide=1']) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    p.on('pageerror', (e) => console.log(s.name, 'PAGEERR', e.message.slice(0, 300)));
    p.on('console', (m) => { if (/ERROR|error:|not compile|INVALID/.test(m.text())) console.log(s.name, v, m.text().slice(0, 400)); });
    await p.addInitScript(([stop, air]) => {
      const raf = window.requestAnimationFrame.bind(window), real = performance.now.bind(performance);
      let now = 0, last = -1, seed = 7, up = 0; window.__still = false;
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
          // (offsets in the rider's own frame: x to their right, z behind them)
          const eye = at.clone().add(new V(-f.z * air[0] - f.x * air[2], air[1], f.x * air[0] - f.z * air[2]));
          c.matrixWorld.lookAt(eye, at, new V(0, 1, 0)); c.matrixWorld.setPosition(eye); c.matrixWorldInverse.copy(c.matrixWorld).invert();
        };
      };
      window.requestAnimationFrame = (cb) => raf((t) => {
        if (window.__still) { window.requestAnimationFrame(cb); return; }
        if (t !== last) { last = t; if (air && window.__game) fly(); now = (now || real()) + 1000 / 60; if (window.__game && ++up >= stop * 60) window.__still = true; }
        cb(now);
      });
    }, [s.wait, s.air ?? null]);
    await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&${s.query}&${v}`);
    await p.waitForFunction(() => window.__game, null, { timeout: 90000 }).catch(() => {});
    await p.waitForFunction(() => window.__still, null, { timeout: 240000 }).catch(() => console.log(s.name, 'never stood still'));
    await p.waitForTimeout(400);
    const info = await p.evaluate(() => { const g = window.__game, i = g.renderer.info.render, st = g.physics.state; return `${Math.round(i.triangles / 1000)}k triangles, ${i.calls} calls, speed ${st.velocity ? Math.round(Math.hypot(st.velocity.x, st.velocity.y, st.velocity.z)) : '?'} m/s`; }).catch((e) => 'no info ' + e.message.slice(0, 80));
    const f = path.join(out, `${s.name}-${v.replace('=', '')}.${s.same ? 'png' : 'jpg'}`);
    await p.screenshot(s.same ? { path: f } : { path: f, type: 'jpeg', quality: 93 });
    console.log(s.name, v, info);
    row.push(f); await p.close();
  }
  if (s.same) {
    const c = await b.newPage({ viewport: { width: w, height: h } });
    await c.setContent('<body style="margin:0;background:#000"><canvas id=c></canvas>');
    const d = await c.evaluate(async ([A, C]) => {
      const load = async (x) => { const im = new Image(); im.src = 'data:image/png;base64,' + x; await im.decode(); return im; };
      const x = await load(A), y = await load(C), k = document.getElementById('c'); k.width = x.width; k.height = x.height; const g = k.getContext('2d');
      g.drawImage(x, 0, 0); const dx = g.getImageData(0, 0, x.width, x.height).data; g.drawImage(y, 0, 0); const dy = g.getImageData(0, 0, x.width, x.height).data, o = g.createImageData(x.width, x.height);
      let any = 0, big = 0, most = 0; for (let i = 0; i < dx.length; i += 4) { const e = Math.max(Math.abs(dx[i] - dy[i]), Math.abs(dx[i + 1] - dy[i + 1]), Math.abs(dx[i + 2] - dy[i + 2])); if (e > 2) any++; if (e > 12) big++; if (e > most) most = e; const v = Math.min(255, 10 * e); o.data[i] = o.data[i + 1] = o.data[i + 2] = v; o.data[i + 3] = 255; }
      g.putImageData(o, 0, 0); return { any, big, most };
    }, row.map((f) => fs.readFileSync(f).toString('base64')));
    await (await c.$('#c')).screenshot({ path: path.join(out, `${s.name}-diff.jpg`), type: 'jpeg', quality: 85 });
    console.log(`${s.name}: ${d.any} pixels differ by more than 2 of 255, ${d.big} by more than 12, most ${d.most}`);
    await c.close();
  }
  rows.push([s, row]);
}
const img = (f) => `<img src="data:image/${f.endsWith('png') ? 'png' : 'jpeg'};base64,${fs.readFileSync(f).toString('base64')}">`;
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
await p.setContent(`<style>body{margin:0;background:#111;color:#eee;font:16px sans-serif;display:grid;grid-template-columns:repeat(2,1fr);gap:4px}figure{margin:0;position:relative}img{width:100%;display:block}figcaption{position:absolute;left:6px;top:4px;text-shadow:0 0 4px #000}</style>${rows.map(([s, r]) => r.map((f, i) => `<figure>${img(f)}<figcaption>${s.name}${i ? ', wide fine snow' : ', as it is'}</figcaption></figure>`).join('')).join('')}`);
await p.screenshot({ path: path.join(out, 'sheet.jpg'), type: 'jpeg', quality: 88, fullPage: true });
await b.close(); srv.close(); process.exit(0);
