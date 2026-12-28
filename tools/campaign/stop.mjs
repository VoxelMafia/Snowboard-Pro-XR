// Stop anywhere and send the ride to a friend: Alba rides the open mountain, stops, sends the link; Bo opens it on a desktop, a phone and in the emulated headset.
// node tools/campaign/stop.mjs <outDir> <dist> [part,part...]   (parts: ride, phone, vr, vrstop; Alba always rides first)
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const [out, dist, parts = 'ride,phone,vr,vrstop'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, 300000).unref();
const srv = serve(dist), U = `http://localhost:${srv.address().port}/`, b = await launch(['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']);
const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36' };
const open = async (what, url, name, o = {}) => {
  const c = await b.newContext({ viewport: { width: 1280, height: 720 }, ...o });
  if (!o.hasTouch) await c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: U.slice(0, -1) });
  await c.addInitScript((n) => { localStorage.setItem('sbx.name', n); }, name);
  const p = await c.newPage();
  p.on('pageerror', (e) => console.log(what, 'PAGEERR', e.message));
  await p.goto(U + url);
  await p.waitForFunction(() => window.__game, null, { timeout: 90000 });
  return p;
};
const menuUp = async (p) => { await p.waitForFunction(() => window.__game?.menu.open && !document.getElementById('start'), null, { timeout: 60000 }); await p.waitForTimeout(1200); };
const shot = (p, n) => p.screenshot({ path: path.join(out, `stop-${n}.jpg`), type: 'jpeg', quality: 85 });
const now = (p) => p.evaluate(() => { const g = window.__game, k = g.lastRun?.kept; return { state: g.flow?.state, s: Math.round(g.ride?.s ?? 0), l: Math.round(g.ride?.l ?? 0), speed: +g.physics.speed.toFixed(1), points: Math.round(g.tricks.score), corner: g.competition.over?.bestText ?? null, ghost: Math.round(g.ghosts.at(0)), ghostSeen: +g.ghosts.shown(0).toFixed(2), notice: document.querySelector('.menu .notice:not([hidden])')?.innerText.replace(/\n+/g, ' | ') ?? null, line: document.querySelector('.stop-line.on')?.textContent ?? null, kept: k && { points: k.run.score, m: k.run.n * 2, start: k.start } }; });
const earn = (p, n) => p.evaluate((n) => { window.__game.tricks.score += n; }, n);
const down = (p, m, limit = 60000) => p.waitForFunction((m) => window.__game.ride.s - window.__game.ride.fromS > m, m, { timeout: limit }).catch(async (e) => { console.log('not so far down', JSON.stringify(await now(p))); throw e; });
/** The mountain below the start: rides straight, brakes with Q. */
const halt = async (p) => { await p.keyboard.down('q'); await p.waitForFunction(() => document.querySelector('.stop-line.on'), null, { timeout: 30000 }).catch(() => console.log('no stop line')); };
let url = '';
{
  const p = await open('alba', '?dream=0', 'Alba');
  await menuUp(p); console.log('first visit', JSON.stringify(await now(p)));
  await p.getByRole('button', { name: /^Ride/ }).first().click();
  await down(p, 120); await earn(p, 1500); await down(p, 260); await earn(p, 900);
  console.log('riding', JSON.stringify(await now(p))); await shot(p, 'riding');
  await halt(p); await p.waitForTimeout(700); await shot(p, 'line'); console.log('stopped', JSON.stringify(await now(p)));
  await p.keyboard.up('q');
  await p.keyboard.press('l'); await p.waitForTimeout(400); await shot(p, 'copied');
  url = await p.evaluate(() => navigator.clipboard.readText());
  console.log('link:', url.length, 'characters', url.slice(0, 80));
  await p.evaluate(() => document.exitPointerLock()); await p.waitForTimeout(500); if (!(await p.evaluate(() => window.__game.menu.open))) await p.keyboard.press('Escape'); // (a real Esc lets the mouse go, a sent one does not)
  await p.waitForTimeout(1500); await shot(p, 'menu'); console.log('menu', JSON.stringify(await now(p)));
  await p.locator('.menu .notice button').click(); await p.waitForTimeout(300); console.log('button says', await p.locator('.menu .notice button').textContent());
  // A new run at once: the ride before is still there to send.
  await p.getByRole('button', { name: 'New run' }).click(); await p.waitForTimeout(2500); console.log('new run', JSON.stringify(await now(p)));
  await p.reload(); await p.waitForFunction(() => window.__game); await menuUp(p); console.log('next visit', JSON.stringify(await now(p)));
  await p.context().close();
}
const hash = url.slice(url.indexOf('#'));
/** Seated in the emulated headset, left foot forward: the stance taken, the countdown over, a lean to start. */
const intoVr = async (p) => {
    // (the eyes stay on the line as the view turns with the board: a head that never moves steers one long turn up the hill to a stop)
  await p.evaluate(() => {
    const g = window.__game, d = window.__xrdevice, side = Math.PI / 2, look = (a) => d.quaternion.set(0, Math.sin(a / 2), 0, Math.cos(a / 2)), w = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    let ready = NaN;
    d.position.set(0, 1.2, 0); look(0);
    setInterval(() => {
      const s = g.physics.state, yaw = g.xr.rig.dolly.rotation.y, v = s.velocity;
      if (!g.xr.riding) { look(g.xr.phase === 'countdown' ? side : 0); return; }
      if (s.holding || g.physics.speed < 1) { look(side); ready = NaN; return; }
      if (Number.isNaN(ready)) ready = w(yaw - Math.atan2(-v.x, -v.z));
      look(side + w(-g.spline.heading(g.ride.s, g.ride.l) - (yaw - ready)));
    }, 11);
  });
  await p.waitForFunction(() => !document.getElementById('start'), null, { timeout: 60000 }); await p.waitForTimeout(3000);
  await p.getByRole('button', { name: /VR, left/ }).click();
  await p.waitForFunction(() => window.__game.xr.riding, null, { timeout: 30000 }).catch(async () => { console.log('not riding', await p.evaluate(() => { const x = window.__game.xr; return JSON.stringify({ phase: x.phase, active: x.active, stopped: x.stopped, menu: window.__game.menu.open, count: x.countdown, seen: document.visibilityState, buttons: [...document.querySelectorAll('.vr-enter button')].map((b) => b.textContent) }); })); await shot(p, 'vr-stuck'); }); await p.waitForTimeout(1000);
  await p.evaluate(() => window.__xrdevice.position.set(-0.25, 1.17, 0));
  await p.waitForFunction(() => !window.__game.physics.state.holding, null, { timeout: 20000 }).catch(() => console.log('did not start by leaning'));
  await p.evaluate(() => window.__xrdevice.position.set(0, 1.2, 0));
};
const jobs = {
  async ride() {
    const p = await open('ride', `?dream=0${hash}`, 'Bo');
    await menuUp(p); await shot(p, 'friend-menu'); console.log('friend', JSON.stringify(await now(p)));
    await p.getByRole('button', { name: /^Ride/ }).first().click();
    await p.waitForTimeout(1200); await shot(p, 'friend-start');
    await down(p, 60); await shot(p, 'friend-ride'); console.log('friend rides', JSON.stringify(await now(p)));
    await down(p, 150); await earn(p, 9000); await p.waitForTimeout(500); console.log('ahead', JSON.stringify(await now(p)));
    await p.waitForFunction(() => document.querySelector('.result.on'), null, { timeout: 60000 }); await p.waitForTimeout(500); await shot(p, 'friend-wins');
    console.log('card', await p.evaluate(() => document.querySelector('.result')?.innerText.replace(/\n+/g, ' | ')));
    await p.keyboard.press('l'); await p.waitForTimeout(400); console.log('sent back', (await p.evaluate(() => navigator.clipboard.readText())).length, 'characters');
    await p.context().close();
  },
  async phone() {
    for (const [n, width, height] of [['flat', 844, 390], ['tall', 390, 844]]) {
      const p = await open(n, `?dream=0${hash}`, 'Bo', { viewport: { width, height }, ...PHONE });
      await menuUp(p); await shot(p, `phone-${n}`); console.log(n, JSON.stringify(await now(p)));
      await p.getByRole('button', { name: /^Ride/ }).first().tap(); await down(p, 130); await earn(p, 700);
      if (n === 'flat') {
        const key = await p.locator('.touchpad .brake').boundingBox(), cdp = await p.context().newCDPSession(p);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: key.x + key.width / 2, y: key.y + key.height / 2 }] });
        await p.waitForFunction(() => document.querySelector('.result-dare.on'), null, { timeout: 20000 }).catch(async () => console.log(n, 'no button', JSON.stringify(await now(p))));
        console.log(n, 'button', await p.locator('.result-dare.on').textContent());
      }
      await p.waitForTimeout(400); await shot(p, `phone-${n}-stopped`);
      await p.context().close();
    }
  },
  async vrstop() {
    const p = await open('vrstop', '?dream=0&screensaver=0&quality=quest&emulate=1&seated=1&vrride=full', 'Bo');
    await intoVr(p);
    await down(p, 150); await earn(p, 1800); await p.waitForTimeout(300);
    await p.evaluate(() => window.__game.xr.stop('asked')); await p.waitForTimeout(1200); await shot(p, 'vr-card');
    await p.evaluate(() => window.__game.xr.onChoice('dare')); await p.waitForTimeout(900); await shot(p, 'vr-copied');
    console.log('vr stop', JSON.stringify(await now(p)), (await p.evaluate(() => navigator.clipboard.readText().catch((e) => e.message))).slice(0, 60));
    await p.evaluate(() => window.__game.xr.onChoice('on')); await p.waitForTimeout(1500); console.log('vr on', JSON.stringify(await now(p)));
    await p.context().close();
  },
  async vr() {
    const p = await open('vr', `?dream=0&screensaver=0&quality=quest&emulate=1&seated=1&vrride=full${hash}`, 'Bo');
    await intoVr(p);
    // (ghosts out of the picture are not drawn: the best it was seen, and a picture from then)
    await p.waitForFunction(() => window.__game.ghosts.shown(0) > 0.8, null, { timeout: 30000, polling: 50 }).then(() => shot(p, 'vr-ghost')).catch(() => console.log('vr: the ghost was never seen'));
    await down(p, 60); await shot(p, 'vr'); console.log('vr', JSON.stringify(await now(p)));
    await p.context().close();
  },
};
for (const n of parts.split(',')) await jobs[n]().catch((e) => console.log(n, 'FAILED', e.message.split('\n')[0]));
await b.close(); srv.close(); process.exit(0);
