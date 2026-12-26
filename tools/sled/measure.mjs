// What the snowmobiles cost: draw calls, triangles and the longest frames, standing by the start, driving and riding, with them and without.
// node tools/sled/measure.mjs <dist> desktop|quest [more of the address]
import { serve, launch } from '../loop/browser.mjs';
const [dist, how = 'desktop', more = ''] = process.argv.slice(2);
const srv = serve(dist), b = await launch();
setTimeout(() => { console.log('TIMED OUT'); b.close().then(() => process.exit(1)); }, 170000);
for (const sled of process.env.SWAP ? [0, 1] : [1, 0]) {
  const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  p.on('pageerror', (e) => console.log('ERR', e.message, e.stack?.split('\n')[1]));
  await p.goto(`http://localhost:${srv.address().port}/?dream=0&screensaver=0&menu=0&view=third${how === 'quest' ? '&quality=quest' : ''}${sled ? '' : '&sled=0&vehicles=0'}${more}`);
  await p.waitForFunction(() => window.__game && window.__game.terrainView.covered.y > 0 && window.__game.flow.state === 'hold', null, { timeout: 60000 });
  await p.evaluate(() => { const o = window.__m = { ms: [], calls: [], tris: [] }; let last = performance.now(); const f = () => { const n = performance.now(), i = window.__game.renderer.info.render; o.ms.push(n - last); o.calls.push(i.calls); o.tris.push(i.triangles); last = n; requestAnimationFrame(f); }; f(); });
  const say = async (what, ms) => { await p.evaluate(() => { const o = window.__m; o.ms.length = o.calls.length = o.tris.length = 0; }); await p.waitForTimeout(ms);
    console.log(how, sled ? 'with' : 'without', what, await p.evaluate(() => { const o = window.__m, s = [...o.ms].sort((a, b) => a - b), mean = (a) => a.reduce((x, y) => x + y, 0) / a.length; return JSON.stringify({ frames: s.length, median: +s[s.length >> 1].toFixed(1), p99: +s[Math.floor(s.length * 0.99)].toFixed(1), worst: +s.at(-1).toFixed(1), calls: Math.round(mean(o.calls)), most: Math.max(...o.calls), kTris: Math.round(mean(o.tris) / 1000), mostK: Math.round(Math.max(...o.tris) / 1000) }); })); };
  await say('first seconds', 5000);
  await say('standing', 3000);
  if (sled) {
    await p.evaluate(() => { const g = window.__game; g.takeSled(g.sledPark.all[9]); });
    await say('getting on', 1500);
    await p.keyboard.down('KeyW'); await p.keyboard.down('KeyD'); await p.waitForTimeout(500); await p.keyboard.up('KeyD');
    await say('driving', 12000);
    await p.keyboard.up('KeyW');
  } else { await p.keyboard.press('Space', { delay: 200 }); await say('riding', 12000); }
  await p.close();
}
await b.close(); srv.close(); process.exit(0);
