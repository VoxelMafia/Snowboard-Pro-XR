// node tools/loop/kept.mjs <dist> [--visits=4] [--stay=8000] [--size=640x360] [--query=...]
// Which shaders a browser keeps: one profile visits the build again and again. For each visit: how often the browser found a
// shader in its store and how often not (its own count), which pieces came to the store and which left it, whether the page asked
// for the same shaders as last time, and what took longer than half a second to be ready.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { createHash } from 'node:crypto';
import { serve, visit } from './browser.mjs';
const [dist, ...flags] = process.argv.slice(2), flag = (k, d) => flags.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d, [width, height] = flag('size', '640x360').split('x').map(Number);
const srv = serve(dist), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kept-'));
/** Name and size of each piece in the store (net/disk_cache/blockfile/disk_format.h: entries of 256 bytes, the name at byte 96, running on into the next). */
function pieces() {
  const b = fs.readFileSync(path.join(dir, 'Default/GPUCache/data_1')), all = new Map();
  for (let at = 8192; at + 256 <= b.length; at += 256) { const n = b.readInt32LE(at + 32), name = n > 20 && n < 900 ? b.toString('latin1', at + 96, at + 96 + n).split(':').at(-1) : ''; if (/^[A-Za-z0-9+/]+=*$/.test(name)) all.set(name, b.readInt32LE(at + 40) + b.readInt32LE(at + 44)); }
  return all;
}
let before = new Map(), asked = new Set();
for (let n = 1; n <= +flag('visits', 4); n++) {
  const c = await visit(dir, { width, height }), p = await c.newPage();
  await p.addInitScript(() => {
    const P = WebGL2RenderingContext.prototype, link = P.linkProgram, S = window.__p = [], pend = [];
    const use = P.useProgram, drawn = new Set(); let used = null;
    P.useProgram = function (pr) { used = pr; use.call(this, pr); };
    for (const f of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) { const own = P[f]; P[f] = function (...a) { drawn.add(used); own.apply(this, a); }; }
    window.__drawn = () => window.__p.map((x) => [x[0], x[1], x[2], drawn.has(x[3])]);
    P.linkProgram = function (pr) { const text = this.getAttachedShaders(pr).map((s) => this.getShaderSource(s)).join('\n#####\n'); link.call(this, pr); pend.push([this, pr, performance.now(), text]); };
    setInterval(() => { for (let i = pend.length; i--;) { const [gl, pr, t, text] = pend[i]; if (gl.getProgramParameter(pr, 0x91B1) === false) continue; pend.splice(i, 1); S.push([Math.round(t), Math.round(performance.now() - t), text, pr]); } }, 10);
  });
  await p.goto(`http://localhost:${srv.address().port}/?${flag('query', '')}`);
  await p.waitForFunction(() => performance.getEntriesByName('start: live').length, null, { timeout: 90000, polling: 100 });
  await p.waitForTimeout(+flag('stay', 8000));
  const progs = await p.evaluate(() => window.__drawn()), live = await p.evaluate(() => Math.round(performance.getEntriesByName('start: live')[0].startTime));
  const h = await c.newPage(); await h.goto('chrome://histograms/#ProgramCache'); await h.locator('input[type=checkbox]').first().check(); // (the graphics process counts, not the browser's own)
  for (let i = 0; i < 2; i++) { await h.locator('#refresh').click(); await h.waitForTimeout(700); }
  const text = await h.evaluate(() => document.body.innerText), hits = text.slice(text.indexOf('Gpu.PassthroughProgramCacheLoadHitInCache')), count = (k) => +(hits.match(new RegExp(`^${k} .*?\\((\\d+) = `, 'm'))?.[1] ?? 0);
  await c.close();
  const now = pieces(), names = new Set(progs.map((x) => createHash('sha1').update(x[2]).digest('hex')));
  console.log(`visit ${n}: live ${live}; ${progs.length} shaders asked, ${progs.filter((x) => x[3]).length} of them drawn with, ${[...names].filter((x) => !asked.has(x)).length} not asked last time; looked up: found ${count(1)}, not found ${count(0)}; store: ${now.size} pieces, ${[...now.values()].reduce((a, x) => a + x, 0) >> 10} kB, came ${[...now.keys()].filter((x) => !before.has(x)).length}, left ${[...before.keys()].filter((x) => !now.has(x)).length}`);
  for (const [t, d, s, used] of progs.filter((x) => x[1] > 500).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`    ${String(d).padStart(5)} ms, asked ${t}, ${s.match(/#define SHADER_(?:TYPE|NAME) (\S*)/)?.[1] ?? '?'}, ${s.length} long${used ? '' : ', never drawn with'}`);
  for (const l of text.split('\n').filter((x) => /Histogram: .*(ProgramCache|ShaderDiskCache|GpuDiskCache)/.test(x))) console.log(`    ${l.replace(/^.*Histogram: /, '').slice(0, 130)}`);
  before = now; asked = names;
}
srv.close(); fs.rmSync(dir, { recursive: true, force: true });
