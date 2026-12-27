// "Beat my run" links in the browser: Alba sends her best run from the menu, Bo opens the link on a desktop, a phone and in the emulated headset.
// node tools/campaign/dare.mjs <outDir> <dist> <runs.json> [track] [part,part...]   (runs.json: localStorage entries with a kept run on the track; parts: menu, ride, card, phone, odd, vr)
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const [out, dist, kept, track = 'canyon-race', parts = 'menu,ride,phone,odd,vr'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, 170000).unref();
const srv = serve(dist), U = `http://localhost:${srv.address().port}/`, b = await launch(['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']);
const open = async (what, url, o = {}, store = null) => {
  const c = await b.newContext({ viewport: { width: 1280, height: 720 }, ...o });
  if (!o.hasTouch) await c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: U.slice(0, -1) });
  if (store) await c.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, store);
  const p = await c.newPage();
  p.on('pageerror', (e) => console.log(what, 'PAGEERR', e.message));
  await p.goto(U + url);
  await p.waitForFunction(() => window.__game, null, { timeout: 90000 });
  return p;
};
/** The menu is up and the loading screen gone. */
const menuUp = async (p) => { await p.waitForFunction(() => window.__game?.menu.open && !document.getElementById('start'), null, { timeout: 60000 }); await p.waitForTimeout(1200); };
const shot = (p, n) => p.screenshot({ path: path.join(out, `dare-${n}.jpg`), type: 'jpeg', quality: 85 });
const now = (p) => p.evaluate(() => { const g = window.__game, c = g.campaign; return { track: c.current, rival: c.dared?.name, corner: c.bestText, run: c.run?.phase, time: +(c.run?.time ?? 0).toFixed(1), me: Math.round(c.lastS ?? 0), ghost: Math.round(g.ghosts.at(0)), seen: +g.ghosts.shown(0).toFixed(2), menu: g.menu.open, notice: document.querySelector('.notice:not([hidden])')?.textContent ?? '' }; });
let hash = '';
{ // Alba, at the menu
  const p = await open('alba', `?track=${track}`, {}, { ...JSON.parse(fs.readFileSync(kept, 'utf8')), 'sbx.name': 'Alba' });
  await p.waitForFunction(() => window.__game.menu.open);
  await p.getByRole('button', { name: /^Tracks/ }).first().click();
  await p.waitForTimeout(1200);
  await p.getByRole('button', { name: 'Challenge a friend' }).click();
  await p.waitForTimeout(400);
  await shot(p, 'sender-tracks');
  const url = await p.evaluate(() => navigator.clipboard.readText());
  hash = url.slice(url.indexOf('#'));
  console.log('link:', url.length, 'characters', url.slice(0, 90));
  await p.context().close();
}
const jobs = {
  async menu() {
    const p = await open('menu', hash);
    await menuUp(p);
    console.log('menu', JSON.stringify(await now(p))); await shot(p, 'menu');
    // Dropping in as a player does, then the same window gets another link.
    await p.getByRole('button', { name: /^Ride/ }).first().click(); await p.waitForTimeout(1500); await shot(p, 'start');
    await p.evaluate((h) => { location.hash = h; }, `${hash.slice(0, 200)}`);
    await p.waitForTimeout(500); await p.waitForFunction(() => window.__game?.menu.open, null, { timeout: 60000 });
    console.log('other link in the same window', JSON.stringify(await now(p)));
    await p.context().close();
  },
  async ride() {
    const p = await open('ride', `?autopilot&count&view=third${hash}`);
    for (let i = 0; i < 3; i++) { await p.waitForTimeout(6000); console.log('ride', JSON.stringify(await now(p))); await shot(p, `ride-${i}`); }
    await p.evaluate(() => { const g = window.__game, t = g.campaign.track, s = t.finish - 40, l = g.campaign.run.middle(s), at = new Float64Array(2), h = g.spline.heading(s, l), time = g.physics.state.time; g.spline.toWorldXZ(s, l, at); g.physics.reset(at[0], at[1], Math.sin(h), -Math.cos(h), 18); g.physics.state.time = time; });
    await p.waitForFunction(() => window.__game.campaign.done, null, { timeout: 15000 }); await p.waitForTimeout(700); await shot(p, 'finish');
    console.log('finish', JSON.stringify(await now(p)), await p.evaluate(() => document.querySelector('.result')?.innerText.replace(/\n+/g, ' | ')));
    await p.context().close();
  },
  async card() {
    // The ghost seen from behind it, then the finish of a rider who has a run to send: on a desktop and on a phone.
    for (const [n, o] of [['desk', {}], ['touch', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }]]) {
      const p = await open(n, n === 'desk' ? `?autopilot&count&view=third${hash}` : `?view=third${hash}`, o, { ...JSON.parse(fs.readFileSync(kept, 'utf8')), 'sbx.name': 'Bo' });
      const put = (at, v) => p.evaluate(([at, v]) => { const g = window.__game, t = g.campaign.track, s = at === 'end' ? t.finish - 30 : g.ghosts.at(0) - 14, l = g.campaign.run.middle(s) + (at === 'end' ? 0 : 2), xz = new Float64Array(2), h = g.spline.heading(s, l), time = g.physics.state.time; g.spline.toWorldXZ(s, l, xz); g.physics.reset(xz[0], xz[1], Math.sin(h), -Math.cos(h), v); g.physics.state.time = time; }, [at, v]);
      if (n === 'touch') { await p.waitForFunction(() => window.__game.menu.open); await p.getByRole('button', { name: /^Ride/ }).first().tap(); } // (as a player: the test rider has no touch controls)
      await p.waitForFunction(() => window.__game.campaign.run?.time > 5, null, { timeout: 40000 });
      await put('ghost', 17); await p.waitForTimeout(900); await shot(p, `ghost-${n}`); console.log(n, JSON.stringify(await now(p)));
      await put('end', 17); await p.waitForFunction(() => window.__game.campaign.done, null, { timeout: 15000 }); await p.waitForTimeout(900); await shot(p, `card-${n}`);
      console.log(n, await p.evaluate(() => `${document.querySelector('.result')?.innerText.replace(/\n+/g, ' | ')} / ${document.querySelector('.result-dare')?.textContent}`));
      if (n === 'desk') { await p.keyboard.press('l'); await p.waitForTimeout(400); console.log('sent', (await p.evaluate(() => navigator.clipboard.readText())).length, 'characters'); }
      else { const at = await p.locator('.result-dare').boundingBox(); console.log('button', JSON.stringify(at)); }
      await p.context().close();
    }
  },
  async phone() {
    for (const [n, width, height] of [['flat', 844, 390], ['tall', 390, 844]]) {
      const p = await open(n, hash, { viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36' });
      await menuUp(p); await shot(p, `phone-${n}`);
      console.log(n, JSON.stringify(await now(p)));
      await p.context().close();
    }
  },
  async odd() {
    // A track that has changed since: the print in the bytes is another one (and the sum over them fits).
    const old = await (async () => { const raw = Uint8Array.from(atob(hash.slice(6).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)); raw[11] ^= 85; let h = 0x811c9dc5; for (let i = 3; i < raw.length; i++) for (let k = 0; k < 4; k++) h = Math.imul(h ^ (k ? 0 : raw[i]), 0x01000193) >>> 0; h = (h ^ (h >>> 24)) & 0xffffff; raw[0] = h >>> 16; raw[1] = (h >>> 8) & 255; raw[2] = h & 255; return '#beat=' + Buffer.from(raw).toString('base64url'); })();
    for (const [n, h] of [['old', old], ['half', hash.slice(0, 300)]]) {
      const p = await open(n, h); await menuUp(p); await shot(p, n);
      console.log(n, JSON.stringify(await now(p))); await p.context().close();
    }
  },
  async vr() {
    const p = await open('vr', `?dream=0&quality=quest&emulate=1&seated=1&vrride=full${hash}`);
    await p.evaluate(() => { const g = window.__game, d = window.__xrdevice, look = (a) => d.quaternion.set(0, Math.sin(a / 2), 0, Math.cos(a / 2)); d.position.set(0, 1.2, 0); look(0); setInterval(() => look(g.xr.riding || g.xr.phase === 'countdown' ? Math.PI / 2 : 0), 11); });
    await p.getByRole('button', { name: /VR, left/ }).click();
    await p.waitForTimeout(12000); await shot(p, 'vr'); console.log('vr', JSON.stringify(await now(p)));
    await p.context().close();
  },
};
await Promise.all(parts.split(',').map((n) => jobs[n]().catch((e) => console.log(n, 'FAILED', e.message.split('\n')[0]))));
await b.close(); srv.close(); process.exit(0);
