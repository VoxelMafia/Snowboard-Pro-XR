// node tools/loop/first.mjs <outDir> <name=dist?query> [...] [--at=0,1000,3000] [--size=1280x720]
// What a first visitor sees: pictures so many ms after the mountain shows, every shader new, and how much of each ring stands then. One sheet, a row a build.
import fs from 'node:fs'; import path from 'node:path'; import { launch, serve } from './browser.mjs';
const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), [out, ...builds] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (k, d) => flags.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d, at = flag('at', '0,1000,3000').split(',').map(Number), [width, height] = flag('size', '1280x720').split('x').map(Number);
fs.mkdirSync(out, { recursive: true });
const all = [];
for (const one of builds) {
  const name = one.slice(0, one.indexOf('=')), [dist, query = ''] = one.slice(one.indexOf('=') + 1).split('?'), srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width, height } });
  await p.addInitScript((mark) => {
    const P = WebGL2RenderingContext.prototype, src = P.shaderSource;
    P.shaderSource = function (sh, text) {
      const end = text.lastIndexOf('}'), vert = this.getShaderParameter(sh, this.SHADER_TYPE) === this.VERTEX_SHADER;
      src.call(this, sh, text.slice(0, end) + (vert ? `\nif (gl_Position.x == ${mark}) gl_Position.y += 1.0;\n` : `\nif (gl_FragCoord.x == -${mark}) discard;\n`) + text.slice(end));
    };
  }, (1e4 + Math.random() * 1e6).toFixed(3));
  await p.goto(`http://localhost:${srv.address().port}/?${query}`);
  const live = await p.waitForFunction(() => performance.getEntriesByName('start: live')[0]?.startTime, null, { timeout: 90000, polling: 16 }).then((h) => h.jsonValue());
  for (const ms of at) {
    const stands = await p.evaluate(async (t) => { await new Promise((r) => setTimeout(r, Math.max(0, t - performance.now()))); const g = window.__game; return { at: Math.round(performance.now()), near: g.terrainView.built, far: g.farView?.built, whole: g.wholeView?.built }; }, live + ms);
    const f = path.join(out, `${name}-${ms}.jpg`); await p.screenshot({ path: f, type: 'jpeg', quality: 90 });
    all.push(f); console.log(name, `live ${Math.round(live)}, +${ms}:`, JSON.stringify(stands));
  }
  await b.close(); srv.close();
}
const b = await launch(), p = await b.newPage({ viewport: { width: 1800, height: 400 } });
await p.setContent(`<style>body{margin:0;background:#111;color:#eee;font:16px sans-serif;display:grid;grid-template-columns:repeat(${at.length},1fr);gap:4px}figure{margin:0;position:relative}img{width:100%;display:block}figcaption{position:absolute;left:6px;top:4px;text-shadow:0 0 4px #000}</style>${all.map((f) => `<figure><img src="data:image/jpeg;base64,${fs.readFileSync(f).toString('base64')}"><figcaption>${path.basename(f, '.jpg')}</figcaption></figure>`).join('')}`);
await p.screenshot({ path: path.join(out, 'sheet.jpg'), type: 'jpeg', quality: 80, fullPage: true }); await b.close();
