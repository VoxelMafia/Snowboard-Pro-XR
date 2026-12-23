// The menu's Tracks page: as a new rider sees it, and with everything open; on a desktop and on a small window.
// node tools/campaign/menu.mjs <outDir> <dist>
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const [out, dist] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, 240000).unref();
const srv = serve(dist), b = await launch();
for (const [name, q, width, height] of [['new', '', 1280, 720], ['open', '&unlock', 1280, 720], ['small', '&unlock', 844, 390]]) {
  const p = await (await b.newContext({ viewport: { width, height } })).newPage();
  p.on('pageerror', (e) => console.log(name, 'PAGEERR', e.message));
  await p.goto(`http://localhost:${srv.address().port}/?dream=0${q}`);
  await p.waitForFunction(() => window.__game?.menu.open, null, { timeout: 90000 });
  await p.getByRole('button', { name: /^Tracks/ }).first().click();
  await p.waitForTimeout(1500);
  console.log(name, JSON.stringify(await p.evaluate(() => { const l = window.__game.campaign.list(); return { tracks: l.length, locked: l.filter((t) => t.locked).length, levels: [...new Set(l.map((t) => t.chapter))] }; })));
  await p.screenshot({ path: path.join(out, `menu-${name}.jpg`), type: 'jpeg', quality: 88 });
  await p.close();
}
await b.close(); srv.close();
