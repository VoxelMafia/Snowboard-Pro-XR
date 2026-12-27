// node tools/loop/remade.mjs <dist> [--query=view=first] [--stay=8000]
// Finds the draws for which a browser on Direct3D has to make a finished shader a second time, at the first draw and on every
// visit: a float input that is handed whole numbers which are not a share of one (ANGLE, ProgramExecutableD3D.cpp). The picture
// stands still for it, 0.04 to 0.17 s each. There should be none. Runs anywhere: nothing is drawn, only the calls are looked at.
import { launch, serve } from './browser.mjs';
const [dist, ...flags] = process.argv.slice(2), flag = (k, d) => flags.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width: 320, height: 180 } });
p.on('pageerror', (e) => console.log('page error:', e.message));
await p.addInitScript(() => {
  const G = WebGL2RenderingContext, P = G.prototype, found = window.__found = new Map(), inputs = new Map(), arrays = new Map();
  let array = null, program = null;
  const at = () => { if (!arrays.has(array)) arrays.set(array, { on: new Set(), kind: new Map() }); return arrays.get(array); };
  const see = (name, look) => { const own = P[name]; P[name] = function (...a) { look(...a); return own.apply(this, a); }; };
  see('bindVertexArray', (v) => { array = v; });
  see('enableVertexAttribArray', (i) => at().on.add(i));
  see('disableVertexAttribArray', (i) => at().on.delete(i));
  see('vertexAttribPointer', (i, n, type, share) => at().kind.set(i, share || type === G.FLOAT || type === G.HALF_FLOAT));
  see('vertexAttribIPointer', (i) => at().kind.set(i, true));
  see('useProgram', (pr) => { program = pr; });
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) P[name] = function () {
    if (!inputs.has(program)) {
      const text = this.getAttachedShaders(program).map((s) => this.getShaderSource(s)).join(''), n = this.getProgramParameter(program, G.ACTIVE_ATTRIBUTES);
      inputs.set(program, { name: `${text.match(/#define SHADER_TYPE (\S*)/)?.[1] ?? '?'}, ${text.length} long`, all: Array.from({ length: n }, (_, i) => this.getActiveAttrib(program, i).name).map((x) => [x, this.getAttribLocation(program, x)]) });
    }
    const { name: shader, all } = inputs.get(program), { on, kind } = at();
    for (const [input, i] of all) if (on.has(i) && kind.get(i) === false) found.set(`${shader}: ${input}`, Math.round(performance.now()));
  };
});
await p.goto(`http://localhost:${srv.address().port}/?${flag('query', '')}`);
await p.waitForFunction(() => performance.getEntriesByName('start: live').length, null, { timeout: 90000, polling: 100 });
await p.waitForTimeout(+flag('stay', 8000));
const found = await p.evaluate(() => [...window.__found]);
console.log(found.length ? `${found.length} shaders are made a second time:` : 'No shader is made a second time.');
for (const [what, t] of found) console.log(`  ${String(t).padStart(6)} ms  ${what}`);
await b.close(); srv.close(); process.exitCode = found.length ? 1 : 0;
