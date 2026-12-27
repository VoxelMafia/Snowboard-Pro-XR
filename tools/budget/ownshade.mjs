// node tools/budget/ownshade.mjs <dist> <out dir> [cells, comma separated]
// The rider's own shadow as the headset draws it (512 texels), whole against simpler throwers: pictures of a grab and of a flip
// from two sides, triangles a frame, and how far the pictures differ (two pictures of the same setting give the noise).
import fs from 'node:fs'; import { serve, launch } from '../loop/browser.mjs';
const [dist, out, cellsArg = '0,0.016'] = process.argv.slice(2), cells = cellsArg.split(',');
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, 400000);
fs.mkdirSync(out, { recursive: true });
const srv = serve(dist), b = await launch(), W = 900, H = 900;
const ONLY = process.argv[5]; const VIEWS = [['grab-indy', 'pose=grab&grab=Indy&yaw=0.9&dist=2.6'], ['grab-indy-sunside', 'pose=grab&grab=Indy&yaw=3.6&dist=2.6'], ['grab-method', 'pose=grab&grab=Method&yaw=2.2&dist=2.6'],
  ['flip-tuck', 'pose=tuck&at=2.4&yaw=0.9&dist=2.8'], ['flip-cork', 'pose=cork&at=4.2&yaw=2.6&dist=2.8'], ['carve', 'pose=carve&yaw=1.4&dist=2.6'], ['stand-back', 'pose=stand&yaw=-2.2&dist=2.4']];
const shot = async (name, q, cell, tag) => {
  const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await p.addInitScript(() => { const P = WebGL2RenderingContext.prototype, d = P.drawElements; window.__tri = 0; P.drawElements = function (m, n, t, o) { window.__tri += n / 3; return d.call(this, m, n, t, o); }; });
  // every frame 1/60 s, and the page stands still after 240 of them: the same pose in every picture
  await p.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); let now = 0, n = 0; window.__still = false; performance.now = () => now;
    window.requestAnimationFrame = (cb) => raf(() => { if (n >= 240) { window.__still = true; window.__last = cb; return; } n++; now += 1000 / 60; cb(now); }); });
  await p.goto(`http://localhost:${srv.address().port}/rider.html?${q}&still&shade=512&cell=${String(cell).replace('b', '&ownback')}`);
  await p.waitForFunction(() => window.__still, null, { timeout: 120000, polling: 200 });
  const tri = await p.evaluate(() => { window.__tri = 0; window.__last(performance.now()); return Math.round(window.__tri); });
  await p.waitForTimeout(300);
  const file = `${out}/${name}-${tag}.png`;
  await p.screenshot({ path: file }); await p.close();
  return { file, tri };
};
const cmp = await b.newPage({ viewport: { width: W, height: H } });
const differ = (a, c) => cmp.evaluate(async ([A, C]) => {
  const load = async (d) => { const i = new Image(); i.src = 'data:image/png;base64,' + d; await i.decode(); const k = document.createElement('canvas'); k.width = i.width; k.height = i.height; const x = k.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, i.width, i.height).data; };
  const x = await load(A), y = await load(C); let sum = 0, big = 0, most = 0;
  for (let i = 0; i < x.length; i += 4) { const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])); sum += d; if (d > 12) big++; if (d > most) most = d; }
  return { mean: sum / (x.length / 4), big, most };
}, [fs.readFileSync(a).toString('base64'), fs.readFileSync(c).toString('base64')]);
for (const [name, q] of VIEWS) { if (ONLY && !ONLY.split(',').includes(name)) continue;
  const base = await shot(name, q, cells[0], 'c' + cells[0]), again = await shot(name, q, cells[0], 'again');
  const noise = await differ(base.file, again.file);
  let line = `${name}: ${base.tri} triangles a frame whole; same setting twice: mean ${noise.mean.toFixed(3)}, ${noise.big} pixels over 12, most ${noise.most}`;
  for (const c of cells.slice(1)) { const s = await shot(name, q, c, 'c' + c), d = await differ(base.file, s.file); line += ` | cell ${c}: ${s.tri} triangles, mean ${d.mean.toFixed(3)}, ${d.big} pixels over 12, most ${d.most}`; }
  console.log(line);
}
await b.close(); srv.close(); process.exit(0);
