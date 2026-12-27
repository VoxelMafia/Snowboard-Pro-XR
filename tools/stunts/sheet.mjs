// Pictures of the stunts on the pose page, every `step` s, on one sheet:
//   node tools/stunts/sheet.mjs <url of the dev server or build> <out.jpg> <from s> <to s> <step s> "<query>" [columns]
import { launch } from '../loop/browser.mjs';
import fs from 'node:fs';
const [url, out, a, b, step, query, cols = '6'] = process.argv.slice(2);
const kill = setTimeout(() => { console.error('too long'); process.exit(1); }, 100000);
const browser = await launch();
const W = 300, H = 380;
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.error('page:', e.message));
await page.goto(`${url}/rider.html?manual&${query}`);
await page.waitForFunction(() => window.__rider);
await page.evaluate(() => { window.__now = 16; return window.__rider.rider.ready; });
await page.waitForTimeout(1500);
const urls = await page.evaluate(async ([a, b, step]) => {
  const r = [], dt = 1000 / 60, frame = () => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
  let next = a * 1000;
  for (let t = 32; t <= b * 1000 + 1; t += dt) {
    window.__now = t; await new Promise(requestAnimationFrame);
    if (t >= next) {
      const { renderer, scene, stunt } = window.__rider;
      const c = document.createElement('canvas'); c.width = innerWidth; c.height = innerHeight;
      const g = c.getContext('2d');
      // (drawn and copied in the same task: the picture is still there)
      window.__rider.draw(); g.drawImage(renderer.domElement, 0, 0, c.width, c.height);
      g.fillStyle = '#000'; g.font = '14px monospace';
      g.fillText(`${(t / 1000).toFixed(2)} ${stunt.from || '-'}>${stunt.to || '-'} ${stunt.u.toFixed(2)}`, 6, H0());
      r.push(c.toDataURL('image/jpeg', 0.85)); next += step * 1000;
    }
  }
  function H0() { return innerHeight - 8; }
  return r;
}, [Number(a), Number(b), Number(step)]);
const n = Number(cols), rows = Math.ceil(urls.length / n);
const sheet = await browser.newPage({ viewport: { width: n * W, height: rows * H } });
await sheet.setContent(`<body style="margin:0;display:flex;flex-wrap:wrap;background:#fff">${urls.map((u) => `<img src="${u}" width=${W} height=${H}>`).join('')}</body>`);
await sheet.waitForTimeout(200);
fs.writeFileSync(out, await sheet.screenshot({ type: 'jpeg', quality: 85 }));
await browser.close(); clearTimeout(kill);
console.log(`${urls.length} pictures`);
