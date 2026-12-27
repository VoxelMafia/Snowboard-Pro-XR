// node tools/loop/sharepicture.mjs <dist> [seconds] [query] [out]   -> public/share.jpg
// The picture a shared link shows (index.html: og:image): a carve into the last light, from the game itself. Make it again when
// the look of the mountain or the rider changes. 1200 x 630 and under 300 KB, or WhatsApp may leave it out.
// The ride runs in a small window up to the moment, then a few frames are drawn at twice the size and scaled down.
// (Without a graphics card: CHROME_ARGS="--use-angle=swiftshader --enable-unsafe-swiftshader", about a minute.)
import fs from 'node:fs'; import { launch, serve } from './browser.mjs';
const at = +(process.argv[3] ?? 1.8), query = process.argv[4] ?? 'view=third&autopilot&start=1500&lat=-200&time=0.5', out = process.argv[5] ?? 'public/share.jpg';
const FPS = 20, LAST = 3, size = { width: 1200, height: 630 };
const srv = serve(process.argv[2]), b = await launch(process.env.CHROME_ARGS?.split(' ') ?? []);
const p = await b.newPage({ viewport: { width: 320, height: 168 }, deviceScaleFactor: 2 });
await p.addInitScript((step) => {
  const raf = requestAnimationFrame.bind(window), real = performance.now.bind(performance);
  let now = 0, since = 0, last = -1, seed = 7;
  window.__frames = window.__until = 0;
  // (the clock runs on inside a frame, or work that is given a millisecond would never end)
  performance.now = () => (now ? now + real() - since : real());
  Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  window.requestAnimationFrame = (f) => raf((t) => {
    if (window.__game && window.__frames >= window.__until) { window.requestAnimationFrame(f); return; }
    if (t !== last) { last = t; now = (now || real()) + step; since = real(); if (window.__game) window.__frames++; }
    f(now);
  });
}, 1000 / FPS);
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&${query}`);
const to = async (frame) => { await p.evaluate((n) => { window.__until = n; }, frame); await p.waitForFunction(() => window.__game && window.__frames >= window.__until, null, { timeout: 120000, polling: 100 }); };
await to(Math.round(at * FPS) - LAST);
await p.setViewportSize(size);
await to(Math.round(at * FPS));
const big = (await p.screenshot({ type: 'png' })).toString('base64');
const page = await b.newPage();
const jpg = await page.evaluate(async ([src, w, h]) => {
  const img = new Image(); img.src = `data:image/png;base64,${src}`; await img.decode();
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = c.getContext('2d');
  g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/jpeg', 0.88).split(',')[1];
}, [big, size.width, size.height]);
fs.writeFileSync(out, Buffer.from(jpg, 'base64'));
console.log(out, fs.statSync(out).size, 'bytes');
await b.close(); srv.close();
