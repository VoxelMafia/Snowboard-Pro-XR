// Two real browsers: what the host's lobby says before a friend arrives is what happens then.
// node tools/campaign/lobby.mjs <outDir> <dist> <track|free|fly>   (what the host does before the friend comes; track: nothing)
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';

const [out, dist, how] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, 150000).unref();
const srv = serve(dist), U = `http://localhost:${srv.address().port}/?dream=0&view=third`;
const b = await launch(['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']);
const open = async (name, q) => {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript((n) => localStorage.setItem('sbx.name', n), name);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log(name, 'PAGEERR', e.message));
  await p.goto(U + q); await p.waitForFunction(() => window.__game?.renderer.domElement.style.opacity === '1', null, { timeout: 90000 });
  return p;
};
const say = async (t) => { for (const [n, p] of [['A', A], ['B', B]]) if (p) console.log(` ${t} ${n}`, JSON.stringify(await p.evaluate(() => { const g = window.__game, c = g.campaign; return { friends: g.room.count, host: g.room.host, track: c.current, next: c.next, round: c.party.round, flow: g.flow.state, flying: g.heliRide.active, menu: g.menu.open }; }))); };
let B = null;
const A = await open('Alba', '');
await A.getByRole('button', { name: /^Friends/ }).click();
await A.getByRole('button', { name: 'Host a room' }).click();
await A.waitForFunction(() => window.__game.room.state === 'in', null, { timeout: 30000 });
console.log(`== ${how}`);
if (how === 'free') await A.getByRole('button', { name: 'Free ride or fly' }).click();
await A.waitForTimeout(500);
console.log(' lobby:', (await A.locator('.together').innerText()).replace(/\n/g, ' | '), '| marked:', await A.locator('.plan[aria-pressed=true]').innerText());
await A.screenshot({ path: path.join(out, `lobby-${how}.jpg`), type: 'jpeg', quality: 88 });
if (how === 'fly') { await A.evaluate(() => { window.__game.menu.hide(); window.__game.menu.onFly(); }); await A.waitForTimeout(1500); }
await say('before');
B = await open('Mia', `&room=${await A.evaluate(() => window.__game.room.code)}`);
await B.waitForFunction(() => window.__game.room.state === 'in' && window.__game.room.count > 0, null, { timeout: 60000 });
await A.waitForTimeout(9000);
await say('friend here 9 s');
await A.screenshot({ path: path.join(out, `lobby-${how}-after-a.jpg`), type: 'jpeg', quality: 88 }); await B.screenshot({ path: path.join(out, `lobby-${how}-after-b.jpg`), type: 'jpeg', quality: 88 });
await b.close(); srv.close(); process.exit(0);
