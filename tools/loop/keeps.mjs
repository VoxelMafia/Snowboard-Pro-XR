// node tools/loop/keeps.mjs <way> [<way> ...] [--<switch for the browser> ...]
// Which way of finishing a shader lets the browser keep it for the next visit? A bare page makes 40 small ones, twice in one
// profile, and tells how many the second visit found. A way is any of these words joined by "+", done in this order:
// big (each takes the driver longer), slowly (one every 20 ms), wait (2 s before anything is asked), poll (asked every 10 ms
// whether they are ready), info (error text asked), status, uniforms, draw, again (the same shaders
// made four times more), single (each finished before the next is begun), busy (the page works on for 2 s after linking).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { visit } from './browser.mjs';
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<canvas></canvas>'); }).listen(0);
const words = process.argv.slice(2), switches = words.filter((w) => w.startsWith('--'));
for (const way of words.filter((w) => !w.startsWith('--'))) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keeps-')), told = [];
  for (let n = 0; n < 2; n++) {
    const c = await visit(dir, { width: 200, height: 200 }, switches), p = await c.newPage(), s = await c.browser().newBrowserCDPSession();
    let sent = 0; // (what the graphics process hands to the browser to be kept)
    s.on('Tracing.dataCollected', (d) => { for (const e of d.value) if (e.name === 'GpuHostImpl::StoreBlobToDisk' && e.ph !== 'E') sent++; });
    await s.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['gpu'] } });
    await p.goto(`http://localhost:${srv.address().port}/`);
    await p.evaluate(async (way) => {
      const does = way.split('+'), gl = document.querySelector('canvas').getContext('webgl2'), ready = gl.getExtension('KHR_parallel_shader_compile'), all = [], rest = (ms) => new Promise((r) => setTimeout(r, ms));
      const make = (i) => {
        const program = gl.createProgram(), work = does.includes('big') ? Array.from({ length: 60 }, (_, k) => `o += sin(o.yzxw * ${k}.${i + 1}) * cos(o * u);`).join('\n') : '';
        for (const [type, text] of [[gl.VERTEX_SHADER, `#version 300 es\nin vec4 a; void main() { gl_Position = a * ${i}.5; }`], [gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float; uniform float u; out vec4 o; void main() { o = vec4(${i}.5 * u);\n${work} }`]]) {
          const shader = gl.createShader(type); gl.shaderSource(shader, text); gl.compileShader(shader); gl.attachShader(program, shader);
        }
        gl.linkProgram(program); return program;
      };
      for (let i = 0; i < 40; i++) {
        all.push(make(i));
        if (does.includes('single')) gl.getProgramParameter(all[i], gl.LINK_STATUS);
        if (does.includes('slowly')) await rest(20);
      }
      if (does.includes('busy')) { const until = performance.now() + 2000; while (performance.now() < until); }
      if (does.includes('wait')) { gl.flush(); await rest(2000); }
      if (does.includes('poll') && ready) while (all.some((x) => !gl.getProgramParameter(x, ready.COMPLETION_STATUS_KHR))) await rest(10);
      if (does.includes('info')) for (const x of all) gl.getProgramInfoLog(x);
      if (does.includes('status')) for (const x of all) gl.getProgramParameter(x, gl.LINK_STATUS);
      if (does.includes('uniforms')) for (const x of all) { gl.getActiveUniform(x, 0); gl.getUniformLocation(x, 'u'); }
      if (does.includes('draw')) {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(12), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
        for (const x of all) { gl.useProgram(x); gl.drawArrays(gl.TRIANGLES, 0, 3); }
      }
      if (does.includes('again')) for (let k = 0; k < 4; k++) { const more = all.map((_, i) => make(i)); await rest(500); for (const x of more) gl.getProgramParameter(x, gl.LINK_STATUS); }
      gl.flush(); await rest(2500);
    }, way);
    const all = new Promise((done) => s.once('Tracing.tracingComplete', done)); await s.send('Tracing.end'); await all;
    const h = await c.newPage(); await h.goto('chrome://histograms/#ProgramCache'); await h.locator('input[type=checkbox]').first().check();
    for (let i = 0; i < 2; i++) { await h.locator('#refresh').click(); await h.waitForTimeout(500); }
    const text = await h.evaluate(() => document.body.innerText), count = (k) => +(text.match(new RegExp(`^${k} .*?\\((\\d+) = `, 'm'))?.[1] ?? 0);
    const pieces = () => fs.readFileSync(path.join(dir, 'Default/GPUCache/index')).readInt32LE(8), open = pieces();
    told.push(`found ${count(1)}, not found ${count(0)}, programs taken from it ${text.match(/ProgramCacheHitTimeUS recorded (\d+)/)?.[1] ?? 0}`);
    await c.close();
    told[n] += `, handed over to be kept ${sent}, in the store ${open}, after closing ${pieces()}`;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  const memory = `${(os.freemem() / 2 ** 30).toFixed(1)} of ${(os.totalmem() / 2 ** 30).toFixed(0)} GB free`;
  console.log(`${way} (${memory}): first visit ${told[0]} | second visit ${told[1]}`);
}
srv.close();
