// node tools/loop/pace.mjs <name=dist> <name=dist> [--rounds=3] [--size=2560x1440] [--quality=desktop]
// Frame times of builds in the same places, by turns and with no frame limit, so that the graphics card sets them. Run it alone on the PC.
import { launch, serve } from './browser.mjs';
const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), builds = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (k, d) => flags.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d, [width, height] = flag('size', '2560x1440').split('x').map(Number);
const PLACES = { summit: '', powder: '&start=2200&lat=14', 'own eyes': '&view=first&start=2200&lat=14', forest: '&start=9000&lat=0', glacier: '&start=2700&lat=39000', canyon: '&start=3000&lat=79000' };
const all = builds.map((b) => ({ name: b.slice(0, b.indexOf('=')), srv: serve(b.slice(b.indexOf('=') + 1)) })), took = {};
const b = await launch(['--disable-frame-rate-limit', '--disable-gpu-vsync']);
for (let n = 0; n < +flag('rounds', '3'); n++) for (const [place, query] of Object.entries(PLACES)) for (const one of n % 2 ? [...all].reverse() : all) {
  const p = await b.newPage({ viewport: { width, height } });
  p.on('pageerror', (e) => console.log(one.name, 'page error:', e.message));
  await p.goto(`http://localhost:${one.srv.address().port}/?dream=0&menu=0&score=0&view=third&quality=${flag('quality', 'desktop')}${query}`);
  await p.waitForFunction(() => performance.getEntriesByName('start: live').length, null, { timeout: 60000, polling: 100 });
  await p.waitForTimeout(3500);
  const t = await p.evaluate(async () => { const t = []; let last = performance.now(); const end = last + 2500; while (last < end) { await new Promise(requestAnimationFrame); const now = performance.now(); t.push(now - last); last = now; } return t; });
  ((took[place] ??= {})[one.name] ??= []).push(t.sort((x, y) => x - y)[t.length >> 1]);
  await p.close();
}
for (const [place, by] of Object.entries(took)) console.log(place.padEnd(9), Object.entries(by).map(([name, t]) => `${name} ${Math.min(...t).toFixed(2)} ms (${t.map((x) => x.toFixed(2)).join(', ')})`).join('   '));
await b.close(); for (const one of all) one.srv.close();
