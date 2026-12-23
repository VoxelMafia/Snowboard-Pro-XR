// node tools/loop/load.mjs <dist> [--query=...] [--secs=30] [--profile=out.cpuprofile] [--programs] [--wait] [--shots=dir]
// What a first visit feels like: a fresh browser profile (no shader cache), times from page open to the
// menu's Play, to the first frame of the mountain and to smooth frames, and every freeze on the way.
import fs from 'node:fs'; import { launch, serve } from './browser.mjs';
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const dist = process.argv[2], secs = +arg('secs', '30'), out = arg('profile', '');
const srv = serve(dist), b = await launch();
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on('pageerror', (e) => console.log('page error:', e.message));
// (the graphics driver keeps compiled shaders of its own on disk: a number of this run's in every shader makes them all new)
await p.addInitScript((mark) => {
  const src = WebGL2RenderingContext.prototype.shaderSource;
  WebGL2RenderingContext.prototype.shaderSource = function (sh, text) {
    const end = text.lastIndexOf('}'), vert = this.getShaderParameter(sh, this.SHADER_TYPE) === this.VERTEX_SHADER;
    src.call(this, sh, text.slice(0, end) + (vert ? `\nif (gl_Position.x == ${mark}) gl_Position.y += 1.0;\n` : `\nif (gl_FragCoord.x == -${mark}) discard;\n`) + text.slice(end));
  };
}, (1e4 + Math.random() * 1e6).toFixed(3));
await p.addInitScript(() => {
  const L = window.__load = { long: [], frames: [], draws: 0, links: 0, linkMs: 0, waits: [], play: 0 };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) L.long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true });
  const P = WebGL2RenderingContext.prototype;
  // (calls that make the page wait for the graphics driver)
  for (const k of Object.getOwnPropertyNames(P)) {
    const f = Object.getOwnPropertyDescriptor(P, k).value;
    if (typeof f !== 'function' || k === 'constructor') continue;
    P[k] = function (...a) { const t = performance.now(), r = f.apply(this, a), d = performance.now() - t; if (k === 'linkProgram') L.links++; if (k.startsWith('draw')) L.draws++; if (d > 15) L.waits.push([Math.round(t), k, Math.round(d), d > 200 ? new Error().stack.split('\n').slice(2, 9).map((x) => x.trim().replace(/^at |\(?http.*assets\//g, '')).join(' < ') : '']); return r; };
  }
  // (when each shader program is ready, as the browser compiles them side by side)
  const link = P.linkProgram, pend = []; P.linkProgram = function (pr) { link.call(this, pr); pend.push([this, pr, performance.now()]); };
  L.ready = []; setInterval(() => { for (let i = pend.length; i--;) { const [gl, pr, t] = pend[i]; if (gl.getProgramParameter(pr, 0x91B1)) { pend.splice(i, 1); const src = gl.getAttachedShaders(pr)?.[1]; L.ready.push([Math.round(t), Math.round(performance.now()), (src && gl.getShaderSource(src)?.match(/#define SHADER_(TYPE|NAME) \S*/g)?.map((x) => x.slice(15)).join(' ')) || '?', src ? gl.getShaderSource(src).length : 0]); } } }, 20);
  let last = 0; const tick = (t) => { const now = performance.now(); if (last && now - last > 50) L.frames.push([Math.round(last), Math.round(now - last)]); last = now;
    if (!L.play) { const m = [...document.querySelectorAll('button')].find((x) => /^(play|ride)$/i.test(x.textContent?.trim() ?? '')); if (m && m.offsetParent && getComputedStyle(m).visibility !== 'hidden') L.play = Math.round(now); }
    if (!L.first && L.draws > 60) L.first = Math.round(now); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
});
let cdp; if (out) { cdp = await p.context().newCDPSession(p); await cdp.send('Profiler.enable'); await cdp.send('Profiler.start'); }
await p.goto(`http://localhost:${srv.address().port}/?${arg('query', '')}`);
const t0 = Date.now(), shots = arg('shots', '');
if (shots) { fs.mkdirSync(shots, { recursive: true }); void (async () => { for (let i = 0; i < 14; i++) { const t = await p.evaluate(() => Math.round(performance.now())); await p.screenshot({ path: `${shots}/${String(t).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 70 }).catch(() => 0); await p.waitForTimeout(500); } })(); }
// (presses Play as soon as it can be pressed, as an eager visitor would)
if (!process.argv.includes('--wait')) await p.getByRole('button', { name: /^(play|ride)$/i }).first().click({ timeout: secs * 1000 }).then(async () => console.log('Play pressed at', Math.round(await p.evaluate(() => performance.now())), 'ms'), () => console.log('no Play button to press'));
await p.waitForTimeout(Math.max(0, secs * 1000 - (Date.now() - t0)));
if (cdp) fs.writeFileSync(out, JSON.stringify((await cdp.send('Profiler.stop')).profile));
const L = await p.evaluate(() => window.__load);
const last = L.frames.at(-1);
console.log(`Play shown ${L.play} ms, first mountain frame ${L.first ?? '-'} ms, last freeze ends ${last ? last[0] + last[1] : 0} ms, programs ${L.links}`);
console.log('freezes (start, length):', L.frames.map((f) => f.join('+')).join('  '));
console.log('waits for the driver:', L.waits.map((w) => `${w[0]} ${w[1]} ${w[2]}ms ${w[3]}`).join('\n  '));
if (process.argv.includes('--programs')) console.log('programs (asked, ready, name, length):\n' + L.ready.sort((x, y) => x[1] - y[1]).map((x) => x.join('  ')).join('\n'));
await b.close(); srv.close();
