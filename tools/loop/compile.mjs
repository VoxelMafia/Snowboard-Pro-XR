// node tools/loop/compile.mjs <name=dist> [<name=dist> ...] [--rounds=2] [--longer=100000] [--edits=file.mjs]
// How long the graphics driver takes over a build's big shaders, all new, each linked alone and all at once (ms, the quickest of the rounds: a busy computer only ever adds): what a first
// visit waits for (tools/loop/start.mjs) without all else that runs then. The sources are those the game itself hands over at its start.
// --edits: a module whose default export is { name: (fragment, vertex) => [fragment, vertex] }: each is tried on the first big shader,
// to see what a part of it costs.
import path from 'node:path'; import { pathToFileURL } from 'node:url';
import { launch, serve } from './browser.mjs';
const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), builds = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (k, d) => flags.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d, rounds = +flag('rounds', '2'), longer = +flag('longer', '100000');
const edits = flag('edits', '') ? (await import(pathToFileURL(path.resolve(flag('edits', ''))).href)).default : {};
const b = await launch(), jobs = [];
for (const one of builds) {
  const srv = serve(one.slice(one.indexOf('=') + 1)), name = one.slice(0, one.indexOf('=')), p = await b.newPage({ viewport: { width: 640, height: 360 } });
  await p.addInitScript((longer) => {
    const P = WebGL2RenderingContext.prototype, link = P.linkProgram, all = window.__big = [];
    P.linkProgram = function (pr) { link.call(this, pr); const [v, f] = this.getAttachedShaders(pr).map((s) => this.getShaderSource(s)); if (f.length > longer) all.push([f, v]); };
  }, longer);
  await p.goto(`http://localhost:${srv.address().port}/`);
  await p.waitForFunction(() => performance.getEntriesByName('start: code').length && window.__big.length, null, { timeout: 90000, polling: 200 });
  await p.waitForTimeout(1500);
  const big = await p.evaluate(() => window.__big);
  await p.close(); srv.close();
  const seen = new Set();
  for (const [f, v] of big) if (!seen.has(f + v)) { seen.add(f + v); jobs.push({ of: name, name: `${name} ${seen.size}`, f, v }); }
}
for (const [name, edit] of Object.entries(edits)) { const [f, v] = edit(jobs[0].f, jobs[0].v); if (f === jobs[0].f && v === jobs[0].v) console.log(name, 'changes nothing'); jobs.push({ name, f, v }); }
const p = await b.newPage();
/** Links these together, as the game does: ms until the last is ready, and what went wrong. */
const link = (some) => p.evaluate(async (some) => {
  const gl = document.createElement('canvas').getContext('webgl2'), later = gl.getExtension('KHR_parallel_shader_compile');
  for (const e of ['EXT_color_buffer_float', 'OES_texture_float_linear']) gl.getExtension(e);
  const add = (text, line) => { const end = text.lastIndexOf('}'); return text.slice(0, end) + line + text.slice(end); }, t = performance.now();
  const all = some.map(({ f, v }) => {
    const pr = gl.createProgram(), mark = (1e4 + Math.random() * 1e6).toFixed(3); // (a number of its own in every shader makes it new to the driver)
    for (const [type, text] of [[gl.VERTEX_SHADER, add(v, `\nif (gl_Position.x == ${mark}) gl_Position.y += 1.0;\n`)], [gl.FRAGMENT_SHADER, add(f, `\nif (gl_FragCoord.x == -${mark}) discard;\n`)]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(pr, s); }
    gl.linkProgram(pr);
    return pr;
  });
  for (const pr of all) while (later && !gl.getProgramParameter(pr, later.COMPLETION_STATUS_KHR)) await new Promise((r) => setTimeout(r, 4));
  const log = all.map((pr) => (gl.getProgramParameter(pr, gl.LINK_STATUS) ? '' : gl.getProgramInfoLog(pr) + gl.getAttachedShaders(pr).map((s) => gl.getShaderInfoLog(s)).join(''))).join(''), ms = Math.round(performance.now() - t);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return { ms, log };
}, some.map(({ f, v }) => ({ f, v })));
const runs = [...jobs.map((j) => ({ name: j.name, some: [j] })), ...builds.map((one) => { const name = one.slice(0, one.indexOf('=')), some = jobs.filter((j) => j.of === name); return { name: `${name}, all ${some.length} at once`, some }; })];
for (const j of runs) j.ms = [];
for (let n = 0; n < rounds; n++) for (const j of n % 2 ? [...runs].reverse() : runs) { const r = await link(j.some); j.ms.push(r.ms); if (r.log) j.log = r.log.slice(0, 300); }
for (const j of runs) console.log(`${String(Math.min(...j.ms)).padStart(6)}  ${j.name.padEnd(24)} (${j.ms.join(', ')})${j.log ? '  FAILED ' + j.log : ''}`);
await b.close();
