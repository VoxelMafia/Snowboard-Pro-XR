// The headset rides, calm and full, in an emulated Quest 3: pictures, how much the view moves, draw calls, how fast a stop is.
//   npx vite build --outDir .tmp-dist && node tools/vr/calm-check.mjs [.tmp-dist] [output folder]
import fs from 'node:fs'; import path from 'node:path';
import { launch, serve } from '../loop/browser.mjs';
const [dist = '.tmp-dist', out = '.tmp-calm', only] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const root = path.resolve(dist);
// The build expects its GitHub Pages folder: strip it.
const server = serve(root), inner = server.listeners('request')[0];
server.removeAllListeners('request');
server.on('request', (q, r) => { q.url = q.url.replace('/Snowboard-Pro-XR/', '/'); inner(q, r); });
await new Promise((r) => (server.listening ? r() : server.on('listening', r)));
const base = `http://localhost:${server.address().port}/`, browser = await launch();
for (const ride of only ? [only] : ['calm', 'full']) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 1500)); });
  await page.addInitScript(() => { const e = console.error; console.error = (...a) => e(...a, String(a[0]).includes('NaN') ? `${a.at(-1)?.name}|${a.at(-1)?.type}|${new Error().stack}` : ''); });
  await page.goto(`${base}?emulate=1&quality=quest&vrride=${ride}`);
  await page.waitForFunction(() => window.__game && [...document.querySelectorAll('button')].some((b) => /left foot forward/.test(b.textContent)), null, { timeout: 90000 });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: path.join(out, `${ride}-0-page.jpg`), quality: 85, type: 'jpeg' });
  const shot = (n) => page.screenshot({ path: path.join(out, `${ride}-${n}.jpg`), quality: 85, type: 'jpeg' });
  await page.evaluate((calm) => {
    const d = window.__xrdevice, side = calm ? 0 : Math.PI / 2;
    window.look = (deg, down = 0) => { // + = left of straight ahead
      const y = side + deg * Math.PI / 180, p = -down * Math.PI / 180, a = Math.sin(y / 2), b = Math.cos(y / 2), c = Math.sin(p / 2), e = Math.cos(p / 2);
      d.quaternion.set(b * c, a * e, -a * c, b * e);
    };
    d.position.set(0, 1.2, 0);
    window.look(calm ? 0 : -90); // calibration: calm faces the nose, full faces the toes
    [...document.querySelectorAll('button')].find((b) => /left foot forward/.test(b.textContent)).click();
  }, ride === 'calm');
  await page.waitForTimeout(1200); await shot('1-settle');
  await page.waitForFunction(() => window.__game.xr.phase === 'countdown', null, { timeout: 30000 }); await page.waitForTimeout(1500); await shot('1b-countdown');
  await page.waitForFunction(() => window.__game.xr.phase === 'countdown', null, { timeout: 30000 });
  await page.evaluate(() => window.look(0));
  await page.waitForFunction(() => window.__game.xr.riding, null, { timeout: 60000 });
  await page.waitForTimeout(1500); await shot('2-ready');
  // Lean to the start the way each ride asks for it, then sit back up.
  await page.evaluate((calm) => { window.__xrdevice.position.set(calm ? 0 : -0.25, 1.17, calm ? -0.25 : 0); }, ride === 'calm');
  await page.waitForFunction(() => !window.__game.physics.state.holding, null, { timeout: 20000 }).catch(() => errors.push('did not start by leaning'));
  await page.evaluate(() => window.__xrdevice.position.set(0, 1.2, 0));
  await page.evaluate(() => {
    const g = window.__game, rec = (window.__rec = []), dolly = g.xr.rig.dolly;
    const tick = g.xr.frame.bind(g.xr);
    // The player space is what the game moves; the head in it is the player's own.
    g.xr.frame = (f, dt, ...r) => { rec.push([dt,  dolly.position.x + g.origin.x, dolly.position.y + g.origin.y, dolly.position.z + g.origin.z, dolly.rotation.y, g.physics.speed, g.physics.state.crashed ? 1 : 0]); tick(f, dt, ...r); };
    let t = 0; window.__weave = setInterval(() => { t += 0.03; window.look(30 * Math.sin(t * 0.7)); }, 30);
  });
  for (let i = 3; i < 7; i++) { await page.waitForTimeout(4500); await shot(`${i}-ride`); }
  const res = await page.evaluate(() => {
    clearInterval(window.__weave);
    const r = window.__rec, acc = [], up = [], yaw = [], w = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    // Frame by frame, leaving out the ones round a hitch of this PC (the pictures cause some): there the
    // clock and the picture disagree, and that would read as a jolt of the view.
    for (let i = 3; i < r.length; i++) {
      if (Math.max(r[i - 3][0], r[i - 2][0], r[i - 1][0], r[i][0]) > 0.03 || Math.min(r[i - 2][0], r[i - 1][0]) < 0.012) continue;
      const h1 = r[i - 2][0], h2 = r[i - 1][0], v = (k) => ((r[i][k] - r[i - 1][k]) / h2 - (r[i - 1][k] - r[i - 2][k]) / h1) / ((h1 + h2) / 2);
      acc.push(Math.hypot(v(1), v(2), v(3))); up.push(Math.abs(v(2))); yaw.push(Math.abs(w(r[i][4] - r[i - 1][4])) / h2 * 57.3);
    }
    const t = r.reduce((m, f) => m + f[0], 0);
    const s = (a) => { const q = [...a].sort((x, y) => x - y); return `rms ${Math.sqrt(a.reduce((m, x) => m + x * x, 0) / a.length).toFixed(2)} p99 ${q[Math.floor(q.length * 0.99)].toFixed(2)}`; };
    const v = r.map((f) => f[5]), g = window.__game;
    // How far the headlamp and three's own XR camera are from the player's eyes (that one is in room space: never use it for the world).
    const eye = g.camera.position.clone(), at = eye.clone(), far = (o) => +o.getWorldPosition(at).distanceTo(eye).toFixed(2);
    g.camera.getWorldPosition(eye);
    const lamps = []; g.scene.traverse((o) => { if (o.isSpotLight) lamps.push(far(o)); });
    const eyes = { lamps, xrCamera: far(g.xr.manager.renderer.xr.getCamera()) };
    return { seconds: t.toFixed(1), frames: r.length, speed: `${Math.min(...v).toFixed(1)}..${Math.max(...v).toFixed(1)}`, crashes: r.filter((f, i) => f[6] && !r[i - 1]?.[6]).length, accel: s(acc), upDown: s(up), turning: s(yaw), measured: acc.length, eyes, diag: g.xr.diagInfo?.() };
  });
  // A hand to the headset.
  const stop = await page.evaluate(async () => {
    const g = window.__game, m = g.xr.manager, read = m.readBody.bind(m); let hand = { x: 0.1, y: 1.2, z: -0.08 };
    // (Moves of the emulator's controllers do not reach the page: the hand is put in after the reading.)
    m.readBody = (f, s, o) => { const ok = read(f, s, o); o.right = hand; return ok; };
    window.look(0);
    const t0 = performance.now();
    while (!g.xr.stopped && performance.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 5));
    const at = performance.now() - t0;
    while (g.xr.veil < 0.95 && performance.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 5));
    const dark = performance.now() - t0, p = g.physics.state.position.clone(), q = g.xr.rig.dolly.position.clone();
    hand = { x: 0.25, y: 0.8, z: -0.3 };
    await new Promise((r) => setTimeout(r, 1500));
    return { stoppedMs: Math.round(at), darkMs: Math.round(dark), riderMoved: p.distanceTo(g.physics.state.position), viewMoved: q.distanceTo(g.xr.rig.dolly.position), still: g.xr.stopped };
  });
  await shot('8-stopped');
  // Answer by looking: ride on; then stop again and change to the other ride.
  const answers = await page.evaluate(async () => {
    const g = window.__game, wait = (ms) => new Promise((r) => setTimeout(r, ms));
    window.look(0, 12.1); await wait(4500);
    const on = { stopped: g.xr.stopped, riding: g.xr.riding };
    window.look(0); await wait(4000);
    on.speed = g.physics.speed; on.holding = g.physics.state.holding; on.veil = g.xr.veil;
    g.xr.stop('asked'); await wait(300);
    window.look(0, 17.5); await wait(4500);
    const was = g.xr.calm; window.look(0); await wait(1000);
    return { on, changedTo: was ? 'calm' : 'full', phase: g.xr.phase, stored: localStorage.getItem('sbx.vrRide') };
  });
  await shot('9-other-ride');
  console.log(ride, JSON.stringify({ ...res, stop, answers, errors: [...new Set(errors)].slice(0, 5) }, null, 1));
  await page.close();
}
await browser.close(); server.close();
