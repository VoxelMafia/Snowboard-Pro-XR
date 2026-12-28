// node tools/loop/start.mjs <runs> <name=dist> [<name=dist?query> ...] [--query=...] [--size=1920x1080] [--ready] [--later | --again]
// Where the time of a first visit goes: each build started <runs> times, in turn, in a fresh profile with every shader new.
// --later: of a later visit instead, each in a profile of its own that was there twice before (compiled code and shaders are
// kept by then). A new profile a round, because what the browser keeps differs from one to the next. Tells what is in its store of
// shaders (it holds 6 MB), how often the browser looked there in vain, and which big shaders were made anew.
// --again: of the second visit in a browser that stayed open (it has every shader then).
// The middle of the runs, ms from opening the page: code run, shaders, snow and hits ready, live, and the last freeze after it.
// A name with "+hidden" at its end keeps the loading screen from being drawn, one with "+store" gives that store 200 MB,
// one with "+idle" has the browser open at an empty page of the same address for 5 s first. --ready lists the slowest shaders of each build's last run, and those ready last.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { launch, serve, visit } from './browser.mjs';
const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), [runs, ...builds] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (k, d) => flags.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d, [width, height] = flag('size', '1920x1080').split('x').map(Number);
const all = builds.map((b) => ({ name: b.slice(0, b.indexOf('=')), srv: serve(b.slice(b.indexOf('=') + 1).split('?')[0]), query: b.split('?')[1] ?? flag('query', ''), runs: [], slow: [], dirs: [] }));
const later = flags.includes('--later'), roomy = (one) => (one.name.endsWith('+store') ? ['--gpu-disk-cache-size-kb=204800', '--gpu-program-cache-size-kb=204800'] : []);
/** What is in the profile's store of shaders, from the head of its index (net/disk_cache/blockfile/disk_format.h). The files themselves are made larger than what they hold. */
function stored(dir) {
  const at = path.join(dir, 'Default/GPUCache'), head = fs.readFileSync(path.join(at, 'index')), own = fs.readdirSync(at).filter((f) => f.startsWith('f_')).map((f) => fs.statSync(path.join(at, f)).size);
  return { 'kept, kB': Math.round(Number(head.readBigInt64LE(48)) / 1024), 'kept pieces': head.readInt32LE(8), 'largest piece, kB': Math.round(Math.max(0, ...own) / 1024) };
}
/** How often this browser found a shader in its store and how often not, by its own count. */
async function looked(b) {
  const p = await b.newPage(); await p.goto('chrome://histograms/#Gpu.PassthroughProgramCacheLoadHitInCache');
  await p.locator('input[type=checkbox]').first().check(); // (the graphics process counts, not the browser's own)
  for (let n = 0; n < 2; n++) { await p.locator('#refresh').click(); await p.waitForTimeout(700); }
  const text = await p.evaluate(() => document.body.innerText), count = (n) => +(text.match(new RegExp(`^${n} .*?\\((\\d+) = `, 'm'))?.[1] ?? 0);
  return { found: count(1), 'not found': count(0) };
}
/** A profile that was there twice before. */
async function known(one) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'start-'));
  for (let n = 0; n < 2; n++) {
    const c = await visit(dir, { width, height }, roomy(one)), p = await c.newPage();
    await p.goto(`http://localhost:${one.srv.address().port}/?${one.query}`);
    await p.waitForFunction(() => performance.getEntriesByName('start: live').length, null, { timeout: 90000, polling: 100 });
    await p.waitForTimeout(12000); // (the shaders of the headset and of things further on come after the start)
    await c.close();
  }
  return dir;
}
if (later) for (let n = 0; n < +runs; n++) await Promise.all(all.map(async (one) => { one.dirs.push(await known(one)); }));
for (let n = 0; n < +runs; n++) for (const one of n % 2 ? [...all].reverse() : all) {
  const b = later ? await visit(one.dirs[n], { width, height }, roomy(one)) : await launch(roomy(one)), p = await b.newPage(later ? {} : { viewport: { width, height } });
  p.on('pageerror', (e) => console.log(one.name, 'page error:', e.message));
  await p.addInitScript(({ mark, hidden, later }) => {
    // (the graphics driver keeps compiled shaders of its own on disk: a number of this run's in every shader makes them all new)
    const P = WebGL2RenderingContext.prototype, src = P.shaderSource, link = P.linkProgram, S = window.__s = { gaps: [], progs: [], live: 0 }, pend = [];
    if (!later) P.shaderSource = function (sh, text) {
      const end = text.lastIndexOf('}'), vert = this.getShaderParameter(sh, this.SHADER_TYPE) === this.VERTEX_SHADER;
      src.call(this, sh, text.slice(0, end) + (vert ? `\nif (gl_Position.x == ${mark}) gl_Position.y += 1.0;\n` : `\nif (gl_FragCoord.x == -${mark}) discard;\n`) + text.slice(end));
    };
    P.linkProgram = function (pr) { link.call(this, pr); pend.push([this, pr, performance.now()]); };
    setInterval(() => { for (let i = pend.length; i--;) { const [gl, pr, t] = pend[i]; if (!gl.getProgramParameter(pr, 0x91B1)) continue; pend.splice(i, 1); const f = gl.getAttachedShaders(pr)?.[1], s = f ? gl.getShaderSource(f) : ''; S.progs.push([Math.round(t), Math.round(performance.now()), (s.match(/#define SHADER_(TYPE|NAME) \S*/g) ?? []).map((x) => x.slice(15)).join(' '), s.length]); } }, 20);
    if (hidden) addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '#start { display: none !important }' })));
    let last = 0; const tick = () => { const t = performance.now(); if (last && t - last > 50) S.gaps.push([Math.round(last), Math.round(t - last)]); last = t;
      if (!S.live && [...document.querySelectorAll('canvas')].some((c) => c.style.opacity === '1')) S.live = Math.round(t); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  }, { mark: (1e4 + Math.random() * 1e6).toFixed(3), hidden: one.name.endsWith('+hidden'), later });
  if (flags.includes('--again')) {
    await p.goto(`http://localhost:${one.srv.address().port}/?${one.query}`);
    await p.waitForFunction(() => window.__s.live, null, { timeout: 90000, polling: 100 });
    await p.waitForTimeout(8000);
  }
  if (one.name.endsWith('+idle')) { await p.route('**/none', (r) => r.fulfill({ contentType: 'text/html', body: '<p>nothing' })); await p.goto(`http://localhost:${one.srv.address().port}/none`); await p.waitForTimeout(5000); }
  await p.goto(`http://localhost:${one.srv.address().port}/?${one.query}`);
  await p.waitForFunction(() => window.__s.live, null, { timeout: 60000, polling: 100 });
  await p.waitForTimeout(+flag('after', '7000'));
  const r = await p.evaluate(() => { const s = window.__s, g = s.gaps.filter((x) => x[0] + x[1] > s.live + 50), done = s.progs.map((x) => x[1]).sort((x, y) => x - y);
    return { ...Object.fromEntries(performance.getEntriesByType('mark').filter((m) => m.name.startsWith('start: ')).map((m) => [m.name.slice(7), Math.round(m.startTime)])), live: s.live, 'last freeze ends': g.length ? g.at(-1)[0] + g.at(-1)[1] : 0, 'freezes after live, ms': g.reduce((a, x) => a + x[1], 0), shaders: done.length, 'shaders ready at live': done.filter((t) => t <= s.live).length, progs: s.progs, gaps: s.gaps }; });
  one.slow = r.progs; delete r.progs; const gaps = r.gaps; delete r.gaps;
  const anew = later ? one.slow.filter((x) => x[1] - x[0] > 1000) : [];
  if (later) Object.assign(r, stored(one.dirs[n]), await looked(b), { 'made anew': anew.length });
  one.runs.push(r);
  console.log(one.name, JSON.stringify(r), 'freezes', gaps.map((g) => g.join('+')).join(' '), anew.length ? `made anew ${anew.map((x) => `${x[2]} (${x[3]} long, asked ${x[0]}, ready ${x[1]})`).join(', ')}` : '');
  await b.close();
}
const mid = (a) => a.sort((x, y) => x - y)[a.length >> 1];
console.log('\nThe middle of', runs);
for (const one of all) {
  console.log(one.name.padEnd(16), Object.keys(one.runs.at(-1)).map((k) => `${k} ${mid(one.runs.map((r) => r[k] ?? 0))}`).join(' | '));
  const told = (l) => l.map((x) => `   ${x[1] - x[0]} ms, asked ${x[0]}, ready ${x[1]}, ${x[2] || '?'}, ${x[3]} long`).join('\n');
  if (flags.includes('--ready')) console.log(`${told([...one.slow].sort((x, y) => y[1] - y[0] - x[1] + x[0]).slice(0, 25))}\n  ready last:\n${told([...one.slow].sort((x, y) => y[1] - x[1]).slice(0, 25))}`);
  one.srv.close();
  for (const dir of one.dirs) fs.rmSync(dir, { recursive: true, force: true });
}
