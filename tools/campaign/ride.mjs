// Rides a campaign track in the real game with the autopilot and takes a picture every few seconds, on one sheet.
// node tools/campaign/ride.mjs <outDir> <dist> <trackId> [--every=4] [--for=70] [--from=0] [--size=1280x720] [--query=...] [--limit=300]
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return [a.slice(2, i), a.slice(i + 1)]; }));
const [out, dist, track] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const [w, h] = (flags.size ?? '1280x720').split('x').map(Number), every = Number(flags.every ?? 4), until = Number(flags.for ?? 70), from = Number(flags.from ?? 0);
fs.mkdirSync(out, { recursive: true });
// (the limit lives here: `timeout` round this command kills the browser first, which then looks like a crash of the game)
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, Number(flags.limit ?? 300) * 1000).unref();
const b = await launch(), srv = serve(dist), p = await b.newPage({ viewport: { width: w, height: h } });
const cdp = await b.newBrowserCDPSession();
await cdp.send('Target.setDiscoverTargets', { discover: true });
let rode = 0;
cdp.on('Target.targetCrashed', (e) => console.log(`TAB CRASHED at ${rode} s: ${e.status}, code 0x${(e.errorCode >>> 0).toString(16)}`));
p.on('pageerror', (e) => console.log('PAGEERR', e.message));
p.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text().slice(0, 200)); });
// Every frame is 1/60 s whatever the machine does; the game stands still for each picture.
await p.addInitScript(() => {
  const raf = window.requestAnimationFrame.bind(window), real = performance.now.bind(performance);
  let now = 0, last = -1; window.__frames = 0; window.__stop = 120;
  performance.now = () => now || real();
  window.requestAnimationFrame = (cb) => raf((t) => {
    if (window.__game && window.__frames >= window.__stop) { window.requestAnimationFrame(cb); return; }
    if (t !== last) { last = t; now = (now || real()) + 1000 / 60; if (window.__game) window.__frames++; }
    cb(now);
  });
});
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&unlock&view=third&autopilot&count&track=${track}&${flags.query ?? ''}`);
await p.waitForFunction(() => window.__game && window.__frames >= window.__stop, null, { timeout: 240000, polling: 250 });
const shots = [];
for (let t = 0; t <= until; t += every) {
  if (t < from) { t = Math.floor(from / every) * every; await p.evaluate((n) => { window.__stop = 120 + n; }, t * 60); await p.waitForFunction(() => window.__frames >= window.__stop, null, { timeout: 240000, polling: 250 }); }
  rode = t;
  if (t >= from) {
    const f = path.join(out, `${track}-${String(t).padStart(3, '0')}.jpg`);
    await p.screenshot({ path: f, type: 'jpeg', quality: 88 });
    const at = await p.evaluate(() => { const g = window.__game, c = g.campaign, s = g.physics.state; return { s: Math.round(-s.position.z), v: Math.round(g.physics.speed), run: c.run?.phase, time: c.run?.time, air: !s.grounded, crash: s.crashed, flow: g.flow.state, mb: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6) }; });
    shots.push([f, `${t}s ${at.v} m/s ${at.crash ? 'FALLEN' : at.air ? 'air' : ''} ${at.run}`]);
    console.log(JSON.stringify({ t, ...at }));
    if (at.run === 'done' && !flags.for) { if (shots.done) break; shots.done = true; }
  }
  await p.evaluate((n) => { window.__stop += n; }, every * 60);
  await p.waitForFunction(() => window.__frames >= window.__stop, null, { timeout: 240000, polling: 250 });
}
const img = (f) => `<img src="data:image/jpeg;base64,${fs.readFileSync(f).toString('base64')}">`;
const q = await b.newPage({ viewport: { width: 1920, height: 900 } });
await q.setContent(`<style>body{margin:0;background:#111;color:#fff;font:15px sans-serif;display:grid;grid-template-columns:repeat(4,1fr);gap:3px}figure{margin:0;position:relative}img{width:100%;display:block}figcaption{position:absolute;left:6px;bottom:4px;text-shadow:0 0 4px #000}</style>${shots.map(([f, c]) => `<figure>${img(f)}<figcaption>${c}</figcaption></figure>`).join('')}`);
await q.screenshot({ path: path.join(out, `${track}-sheet.jpg`), type: 'jpeg', quality: 85, fullPage: true });
await b.close(); srv.close();
