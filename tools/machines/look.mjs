// Pictures of a machine alone from several sides, on one sheet. The dev server of this folder must be running.
// node tools/machines/look.mjs <out.jpg> <address> "<query>" ["<query>" ...]   (PW_CORE and CHROME as in tools/loop)
import path from 'node:path';
import { launch } from '../loop/browser.mjs';
const [out, address, ...queries] = process.argv.slice(2);
const end = setTimeout(() => { console.log('took too long'); process.exit(1); }, 75000);
const b = await launch(), ctx = await b.newContext({ viewport: { width: 1000, height: 640 } });
const shots = await Promise.all(queries.map(async (q) => {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log(q, 'PAGEERR', e.message)); p.on('console', (m) => { if (m.type() === 'error') console.log(q, m.text().slice(0, 600)); });
  await p.goto(`${address}/models.html?${q}`);
  await p.waitForTimeout(3500);
  const pic = await p.screenshot({ type: 'jpeg', quality: 90 });
  await p.close();
  return pic;
}));
const p = await ctx.newPage(), cols = queries.length > 3 ? 2 : 1;
await p.setViewportSize({ width: 1000 * cols, height: 640 });
await p.setContent(`<style>body{margin:0;display:grid;grid-template-columns:repeat(${cols},1000px)}img{display:block}</style>${shots.map((s) => `<img src="data:image/jpeg;base64,${s.toString('base64')}">`).join('')}`);
await p.screenshot({ path: path.resolve(out), type: 'jpeg', quality: 86, fullPage: true });
await b.close(); clearTimeout(end);
