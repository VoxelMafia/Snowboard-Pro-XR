// Pictures of the snowmobile from the preview page: node tools/sled/shots.mjs <port> <out dir> name=query ...
import { launch } from '../loop/browser.mjs';
const [port, dir, ...shots] = process.argv.slice(2), b = await launch();
setTimeout(() => { console.log('TIMED OUT'); b.close().finally(() => process.exit(1)); }, 60000);
await Promise.all(shots.map(async (s) => {
  const [name, query] = [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)], p = await b.newPage({ viewport: { width: 1200, height: 760 } });
  p.on('pageerror', (e) => console.log(name, 'ERR', e.message)); p.on('console', (m) => { if (m.type() === 'error') console.log(name, m.text().slice(0, 600)); });
  await p.goto(`http://localhost:${port}/tools/sled/preview.html?${query}`); await p.waitForFunction(() => window.done, null, { timeout: 40000 });
  await p.screenshot({ path: `${dir}/${name}.jpg`, type: 'jpeg', quality: 90 }); console.log(name, JSON.stringify(await p.evaluate(() => window.done)));
}));
await b.close(); process.exit(0);
