// node tools/loop/startpicture.mjs <dist> [frame] [out]   -> public/start.webp
// The picture index.html shows until the mountain is there: one of the first turns of the ride behind
// the menu, so it fades into the live game as if it had always run. Make it again when the summit or its light changes. 21:9, fitted by
// height like the camera's lens, so it matches on every narrower screen.
import fs from 'node:fs'; import { launch, serve } from './browser.mjs';
const at = +(process.argv[3] ?? 120), out = process.argv[4] ?? 'public/start.webp';
const srv = serve(process.argv[2]), b = await launch();
const p = await b.newPage({ viewport: { width: 2520, height: 1080 } });
await p.addInitScript((at) => {
  let draws = 0; const P = WebGL2RenderingContext.prototype;
  for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) { const f = P[k]; P[k] = function (...a) { draws++; return f.apply(this, a); }; }
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (t, o) { return get.call(this, t, t === 'webgl2' ? { ...o, preserveDrawingBuffer: true } : o); };
  const raf = requestAnimationFrame.bind(window); let shown = 0;
  // (a few frames in, everything is on the snow; then the world stops for the picture)
  window.requestAnimationFrame = (f) => raf((t) => { if (draws > 60 && ++shown > at) { window.__still = true; return; } f(t); });
  // (every frame a sixtieth of a second, however long the picture takes to draw)
  let clock = 0; const now = performance.now.bind(performance), loop = window.requestAnimationFrame;
  window.requestAnimationFrame = (f) => loop((t) => { if (draws > 60) { clock ||= t; clock += 1000 / 60; f(clock); } else f(t); });
  performance.now = () => clock || now();
}, at);
await p.goto(`http://localhost:${srv.address().port}/`);
await p.waitForFunction(() => window.__still, null, { timeout: 60000, polling: 100 });
const url = await p.evaluate(() => [...document.querySelectorAll('canvas')].sort((x, y) => y.width - x.width)[0].toDataURL('image/webp', 0.82));
fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
console.log(out, fs.statSync(out).size, 'bytes');
await b.close(); srv.close();
