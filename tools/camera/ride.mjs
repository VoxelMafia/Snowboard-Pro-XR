// Rides the same line with two chase cameras and measures what each shows: how large the rider is and where, whether
// the landing is in the picture while they fly, how fast the view turns, whether a tree or the snow swallows the lens.
// <dist> is a build with relative paths (npx vite build --base ./ --outDir <dist>).
// --keys holds keys for so many frames each, in turn; --pad rides a track's middle line with a pad: a flip off one jump, a spin with a grab off the next.
// node tools/camera/ride.mjs <outDir> <dist> <name> --query="track=sunset-triple" [--for=40] [--cams=classic,close] [--keys="d:90,a:90"] [--pad=1] [--shots=600,660] [--film=600-900] [--size=640x360]
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs'; import { measure } from './measure.mjs';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return [a.slice(2, i), a.slice(i + 1)]; }));
const [out, dist, name] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const [w, h] = (flags.size ?? '640x360').split('x').map(Number), frames = Number(flags.for ?? 40) * 60, cams = (flags.cams ?? 'classic,close').split(',');
const film = (flags.film ?? '').split('-').map(Number), shots = (flags.shots ?? '').split(',').filter(Boolean).map(Number);
const step = Number(flags.step ?? 2);
const keys = (flags.keys ?? '').split(',').filter(Boolean).map((k) => { const [key, n] = k.split(':'); return [key, Number(n)]; });
fs.mkdirSync(out, { recursive: true });
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, Number(flags.limit ?? 280) * 1000).unref();
const srv = serve(dist);

async function ride(cam) {
  // (a browser each: two pages of one browser hold up each other's frames)
  const b = await launch(), p = await b.newPage({ viewport: { width: w, height: h } });
  p.on('pageerror', (e) => console.log(cam, 'PAGEERR', e.message));
  // Every frame is 1/60 s and chance is seeded, so both cameras see the very same ride.
  await p.addInitScript(([keys, padded]) => {
    const axes = [0, 0, 0, 0], buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), pad = { id: 'test', index: 0, connected: true, mapping: 'standard', axes, buttons, timestamp: 0, vibrationActuator: null };
    let jump = 0, flying = false;
    if (padded) navigator.getGamepads = () => [pad, null, null, null];
    const steer = () => {
      const g = window.__game, s = g.physics.state, run = g.campaign.run, v = s.velocity, at = new Float64Array(2), a = 0.55 * g.physics.speed + 5;
      pad.timestamp = now; axes.fill(0);
      if (s.holding) { axes[1] = -1; return; }
      if (!run || s.crashed) return;
      if (s.grounded || s.rail) {
        if (flying) { flying = false; jump++; }
        const S = g.campaign.lastS; g.spline.toWorldXZ(S + a, run.middle(S + a), at);
        const dx = at[0] - s.position.x, dz = at[1] - s.position.z;
        axes[0] = Math.max(-1, Math.min(1, 3.2 * Math.atan2(v.x * dz - v.z * dx, v.x * dx + v.z * dz)));
      } else if (g.physics.timeToLand + s.airTime > 1) {
        flying = true;
        if (jump % 2 === 0) { if (Math.abs(s.flipAngle ?? 0) < 4.2 && g.physics.timeToLand > 0.4) axes[1] = jump % 4 ? -1 : 1; }
        else if (g.physics.timeToLand > 0.45) { if (Math.abs(s.spinAngle ?? 0) < 4.6) axes[0] = 1; axes[2] = 0.8; axes[3] = 0.5; }
      }
    };
    const raf = window.requestAnimationFrame.bind(window), real = performance.now.bind(performance);
    let now = 0, last = -1, seed = 7, k = 0, left = 0, down = '';
    window.__n = 0; window.__stop = 1; window.__log = [];
    performance.now = () => now || real();
    Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const key = (type, c) => window.dispatchEvent(new KeyboardEvent(type, { code: 'Key' + c.toUpperCase(), key: c, bubbles: true }));
    window.requestAnimationFrame = (cb) => raf((t) => {
      if (window.__game && window.__n >= window.__stop) { window.requestAnimationFrame(cb); return; }
      const first = t !== last;
      if (first) {
        last = t; now = (now || real()) + 1000 / 60;
        if (window.__game) {
          window.__n++;
          if (padded) steer();
          if (keys.length && window.__n > 120 && left-- <= 0) { if (down) key('keyup', down); [down, left] = keys[k++ % keys.length]; if (down === '-') down = ''; if (down) key('keydown', down); }
        }
      }
      cb(now);
      if (!first || !window.__game) return;
      const g = window.__game, s = g.physics.state, o = g.origin, c = g.camera, q = c.quaternion, r = g.riderModel.root.parent.position;
      const x = c.position.x + o.x, y = c.position.y + o.y, z = c.position.z + o.z, l = new Float64Array(2);
      g.spline.project(x, z, Math.max(0, -s.position.z), l);
      window.__log.push([x, y, z, q.x, q.y, q.z, q.w, c.fov, r.x + o.x, r.y + o.y, r.z + o.z, g.physics.pace, s.grounded || s.rail ? 0 : 1, s.crashed ? 1 : 0, s.rail ? 1 : 0, s.grabKind ? 1 : 0, s.flipAngle ?? 0, s.spinAngle ?? 0,
        g.terrain.heightLocal(l[0], l[1]), g.chase.crowns?.(c.position.x, c.position.y, c.position.z) ? 1 : 0, g.chase.airView ?? 0]);
    });
  }, [keys, !!flags.pad]);
  await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&unlock&view=third&camera=${cam}&${flags.query ?? 'autopilot&start=2200&lat=14'}`);
  const t0 = Date.now(), to = async (n) => { await p.evaluate((n) => { window.__stop = n; }, n); await p.waitForFunction((n) => window.__game && window.__n >= n, n, { timeout: 270000, polling: 30 }); };
  for (let n = 0; n < frames;) {
    // on to the next frame a picture is wanted of
    let next = frames;
    for (const s of shots) if (s > n) next = Math.min(next, s);
    if (film[1] && n < film[1]) next = Math.min(next, n < film[0] ? film[0] : n + step);
    await to(n = next); if (flags.talk) console.log(cam, n, ((Date.now() - t0) / 1000).toFixed(1), 's');
    if (shots.includes(n)) await p.screenshot({ path: path.join(out, `${name}-${n}-${cam}.jpg`), type: 'jpeg', quality: 90 });
    if (film[1] && n >= film[0] && n <= film[1]) { fs.mkdirSync(path.join(out, `${name}-${cam}`), { recursive: true }); await p.screenshot({ path: path.join(out, `${name}-${cam}`, `${String(Math.round((n - film[0]) / step)).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 90 }); }
  }
  const log = await p.evaluate(() => window.__log);
  fs.writeFileSync(path.join(out, `${name}-${cam}.json`), JSON.stringify(log));
  await b.close();
  return log;
}

const logs = await Promise.all(cams.map(ride));
let text = `${name}: ${flags.query ?? ''}\n`;
cams.forEach((c, i) => { text += `${c}: ${measure(logs[i], w / h)}\n`; });
const e = logs.map((l) => l.at(-1));
if (e[1]) text += `same ride: ${Math.hypot(e[0][8] - e[1][8], e[0][9] - e[1][9], e[0][10] - e[1][10]) < 0.01}\n`;
console.log(text); fs.writeFileSync(path.join(out, `${name}.txt`), text);
srv.close(); process.exit(0);
