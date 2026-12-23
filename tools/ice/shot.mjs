// Pictures of the ice wall preview, one browser, one after the other.
// node tools/ice/shot.mjs <outDir> <name> [view[:extra=query&...]]... [--size=1280x720] [--limit=240]   (no views: the usual eight)
import fs from 'node:fs'; import path from 'node:path'; import { createServer } from 'vite'; import { launch } from '../loop/browser.mjs';

const args = process.argv.slice(2), flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return [a.slice(2, i), a.slice(i + 1)]; }));
const [out, name, ...asked] = args.filter((a) => !a.startsWith('--')), [w, h] = (flags.size ?? '1280x720').split('x').map(Number);
const shots = asked.length ? asked : ['back10', 'back40', 'back200', 'front10', 'front40', 'front200', 'ride', 'rideR'];
fs.mkdirSync(out, { recursive: true });
// (the limit lives here: `timeout` round this command would kill the browser first)
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, Number(flags.limit ?? 240) * 1000).unref();
const root = path.resolve(import.meta.dirname, '../..');
const srv = await createServer({ root, configFile: false, logLevel: 'error', cacheDir: path.join(root, '.tmp/vite-ice'), server: { port: 5391, strictPort: false, hmr: false, fs: { strict: false } }, optimizeDeps: { entries: ['tools/ice/preview.html'] } });
await srv.listen();
const port = srv.httpServer.address().port, b = await launch(), files = [];
try {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  p.on('console', (m) => { if (m.type() === 'error' || /THREE|WebGL/.test(m.text())) console.log('LOG', m.text().slice(0, 900)); });
  for (const shot of shots) {
    const [v, extra = ''] = shot.split(':');
    await p.goto(`http://localhost:${port}/tools/ice/preview.html?view=${v}&${extra}`);
    await p.waitForFunction(() => window.__ready, null, { timeout: 90000, polling: 100 });
    const f = path.join(out, `${name}-${v}${extra ? '-' + extra.replace(/[^\w.]+/g, '_') : ''}.jpg`);
    await p.screenshot({ path: f, type: 'jpeg', quality: 90 });
    files.push([f, shot]);
    console.log(shot, JSON.stringify(await p.evaluate(() => window.__info)));
    if (extra.includes('prof')) console.log(JSON.stringify(await p.evaluate(() => window.__slow)));
  }
  if (files.length > 1) {
    const img = (f) => `data:image/jpeg;base64,${fs.readFileSync(f).toString('base64')}`, two = await b.newPage({ viewport: { width: 1920, height: 900 } });
    await two.setContent(`<style>body{margin:0;background:#111;color:#fff;font:15px sans-serif;display:grid;grid-template-columns:repeat(2,1fr);gap:3px}figure{margin:0;position:relative}img{width:100%;display:block}figcaption{position:absolute;left:6px;bottom:4px;text-shadow:0 0 4px #000}</style>${files.map(([f, c]) => `<figure><img src="${img(f)}"><figcaption>${c}</figcaption></figure>`).join('')}`);
    await two.screenshot({ path: path.join(out, `${name}-sheet.jpg`), type: 'jpeg', quality: 86, fullPage: true });
  }
} finally { await b.close(); await srv.close(); }
process.exit(0);
