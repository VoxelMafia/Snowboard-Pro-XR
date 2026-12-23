// One turn, on cue: the same keys at the same frames in every build, looked at from the chase camera and from beside the rider.
// node tools/loop/turn.mjs <outDir> <dist> [<dist2>] [--query=start=2200&lat=14] [--keys=KeyW:0-150,KeyD:150-230,KeyA:230-330] [--at=200,215,300] [--cams=chase,side,front,close,back,top,far0..far3] [--size=1280x720] [--bare=1: without the snow in the air, for the tracks]
// Prints speed, edge, slide and slash at every picture. `at` counts frames of 1/60 s from the moment the game is up.
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from './browser.mjs';

const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return [a.slice(2, i), a.slice(i + 1)]; }));
const [out, ...dists] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const [w, h] = (arg.size ?? '1280x720').split('x').map(Number);
const query = arg.query ?? 'view=third&start=2200&lat=14';
const keys = (arg.keys ?? 'KeyW:0-150,KeyD:150-230,KeyA:230-330').split(',').map((k) => { const [code, span] = k.split(':'), [from, to] = span.split('-').map(Number); return { code, from, to }; });
const at = (arg.at ?? '200,215,300').split(',').map(Number), cams = (arg.cams ?? 'chase,side').split(',');
fs.mkdirSync(out, { recursive: true });
const b = await launch(), rows = [];
for (const [i, dist] of dists.entries()) {
  const srv = serve(dist), p = await b.newPage({ viewport: { width: w, height: h } });
  p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  await p.addInitScript(({ keys, at, cams, bare }) => {
    const raf = window.requestAnimationFrame.bind(window), real = performance.now.bind(performance);
    let now = 0, last = -1, seed = 7, up = 0, cam = 0;
    window.__still = false; window.__go = () => { window.__still = false; };
    performance.now = () => now || real();
    Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const look = () => {
      const g = window.__game, c = g.camera, s = g.physics.state;
      if (g.scene.__turn) return;
      g.scene.__turn = true;
      const old = g.scene.onBeforeRender;
      g.scene.onBeforeRender = function (r, sc, camera, t) {
        old.call(this, r, sc, camera, t);
        const kind = window.__cam;
        if (camera !== c || !kind || kind === 'chase') return;
        const v = s.velocity, n = Math.hypot(v.x, v.z) || 1, fx = v.x / n, fz = v.z / n, o = g.origin;
        const x = s.position.x - o.x, y = s.position.y - o.y, z = s.position.z - o.z;
        // (beside: across the way of the ride; front: ahead of it, looking back; close and back: an arm's length from the rider, beside and behind; top: high above, looking down; far0 to far3: the mountains all round, a quarter turn apart)
        const q = kind.startsWith('far') ? Number(kind[3]) * Math.PI / 2 : 0, qx = fx * Math.cos(q) - fz * Math.sin(q), qz = fz * Math.cos(q) + fx * Math.sin(q);
        const from = kind.startsWith('far') ? [0, 60, 0] : { side: [-fz * 7 - fx * 2, 1.6, fx * 7 - fz * 2], other: [fz * 7 - fx * 2, 2.2, -fx * 7 - fz * 2], front: [fx * 6.5 - fz * 2.5, 1.2, fz * 6.5 + fx * 2.5], top: [-fx * 7, 11, -fz * 7], close: [-fz * 2.6 - fx, 1.5, fx * 2.6 - fz], back: [-fx * 3 + fz, 1.6, -fz * 3 - fx], track: [fx * 1.5 + fz * 1.5, 3.2, fz * 1.5 - fx * 1.5] }[kind];
        const aim = kind.startsWith('far') ? [qx * 100, 58, qz * 100] : kind === 'top' ? [-fx * 5, 0, -fz * 5] : kind === 'close' || kind === 'back' ? [0, 0.75, 0] : kind === 'track' ? [-fx * 5, -0.5, -fz * 5] : [-fx * 1.2, 0.9, -fz * 1.2];
        const m = c.matrixWorld.clone(), V = c.position.clone().constructor;
        const eye = new V(x + from[0], y + from[1], z + from[2]), to = new V(x + aim[0], y + aim[1], z + aim[2]);
        m.lookAt(eye, to, new V(0, 1, 0)); m.setPosition(eye);
        c.matrixWorld.copy(m); c.matrixWorldInverse.copy(c.matrixWorld).invert();
      };
    };
    window.requestAnimationFrame = (cb) => raf((t) => {
      if (window.__still) { window.requestAnimationFrame(cb); return; }
      if (t !== last) {
        last = t; now = (now || real()) + 1000 / 60;
        if (window.__game) {
          look();
          if (bare) window.__game.spray.clear();
          // The pictures of one moment are taken on frames that follow each other.
          const k = at.indexOf(up - cam);
          if (k >= 0 && up > 0 && cam < cams.length) { window.__cam = cams[cam]; window.__shot = { k, cam, frame: up }; cam++; window.__stopNext = true; }
          else { cam = 0; window.__cam = null; }
          for (const { code, from, to } of keys) if (up === from || up === to) window.dispatchEvent(new KeyboardEvent(up === from ? 'keydown' : 'keyup', { code }));
          up++;
        }
      }
      cb(now);
      if (window.__stopNext) { window.__stopNext = false; window.__still = true; }
    });
  }, { keys, at, cams, bare: !!arg.bare });
  await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&${query}`);
  for (let k = 0; k < at.length; k++) for (const cam of cams) {
    await p.waitForFunction(() => window.__still, null, { timeout: 120000, polling: 100 });
    const s = await p.evaluate(() => { const g = window.__game, s = g.physics.state; return { speed: s.velocity.length(), edge: s.edgeAngle, slip: g.physics.lastSlip, slash: g.physics.slash, on: s.grounded, crashed: s.crashed }; });
    await p.waitForTimeout(250);
    const f = path.join(out, `${at[k]}-${cam}-${i}.jpg`);
    await p.screenshot({ path: f, type: 'jpeg', quality: 92 });
    rows.push({ f, name: `${at[k]} ${cam} ${i ? 'new' : dists.length > 1 ? 'old' : ''}`, order: k * 100 + cams.indexOf(cam) * 10 + i });
    if (cam === cams[0]) console.log(i, at[k], Object.entries(s).map(([n, v]) => `${n} ${typeof v === 'number' ? v.toFixed(2) : v}`).join('  '));
    await p.evaluate(() => window.__go());
  }
  await p.close(); srv.close();
}
rows.sort((a, c) => a.order - c.order);
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
await p.setContent(`<style>body{margin:0;background:#111;color:#eee;font:16px sans-serif;display:grid;grid-template-columns:repeat(${dists.length > 1 ? dists.length : cams.length},1fr);gap:4px}figure{margin:0;position:relative}img{width:100%;display:block}figcaption{position:absolute;left:6px;top:4px;text-shadow:0 0 4px #000}</style>${rows.map((r) => `<figure><img src="data:image/jpeg;base64,${fs.readFileSync(r.f).toString('base64')}"><figcaption>${r.name}</figcaption></figure>`).join('')}`);
await p.screenshot({ path: path.join(out, 'sheet.jpg'), type: 'jpeg', quality: 88, fullPage: true });
await b.close();
