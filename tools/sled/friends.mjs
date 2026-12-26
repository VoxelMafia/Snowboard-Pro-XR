// Two riders in a room: one drives the snowmobile past the other, who has to see it. node tools/sled/friends.mjs <http address> <pictures dir>
import { launch } from '../loop/browser.mjs';
const [where, dir = '.'] = process.argv.slice(2);
const b = await launch(['--disable-features=WebRtcHideLocalIpsWithMdns', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']);
setTimeout(() => { console.log('TIMED OUT'); b.close().then(() => process.exit(1)); }, 170000);
const open = async (name, q) => {
  const ctx = await b.newContext({ viewport: { width: 1000, height: 640 } });
  await ctx.addInitScript((n) => { localStorage.setItem('sbx.name', n); }, name);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log(name, 'ERR', e.message, e.stack?.split('\n')[1]));
  await p.goto(`${where}/?dream=0&view=third&screensaver=0&menu=0${q}`);
  await p.waitForFunction(() => window.__game && window.__game.terrainView.covered.y > 0, null, { timeout: 90000 }); await p.waitForTimeout(2500);
  return p;
};
const click = (p, name) => p.getByRole('button', { name }).evaluate((e) => e.click());
const A = await open('Rider A', '');
await A.evaluate(() => window.__game.room.create());
await A.waitForFunction(() => window.__game.room.state === 'in', null, { timeout: 40000 });
const code = await A.evaluate(() => window.__game.room.code), B = await open('Rider B', '');
await B.evaluate((c) => window.__game.room.join(c), code);
await B.waitForFunction(() => window.__game.room.state === 'in', null, { timeout: 40000 });
// (the room opens on a track: the host takes everybody to the open mountain)
await A.waitForTimeout(1500); await A.evaluate(() => window.__game.campaign.pick(null)); await A.waitForTimeout(1500);
for (const p of [A, B]) { await p.bringToFront(); await p.keyboard.press('KeyR', { delay: 200 }); }
await B.waitForTimeout(3500);
for (const p of [A, B]) { await p.bringToFront(); await p.waitForFunction(() => window.__game.sledPark.all[9].here, null, { timeout: 15000 }).catch(async () => console.log('none by the start:', await p.evaluate(() => { const g = window.__game, k = g.sledPark; return JSON.stringify({ startS: k.startS, startL: k.startL, tries: k.startTry, flow: g.flow.state, track: !!g.campaign.track, menu: g.menu.open }); }))); }
await A.bringToFront();
const put = (p, side) => p.evaluate((side) => { const g = window.__game, o = g.sledPark.all[9], c = Math.cos(o.yaw), s = Math.sin(o.yaw), t = g.physics.state.time; g.physics.resetEdgeHold(o.at.x + c * side, o.at.z - s * side, 0, -1, o.at.y); g.physics.state.time = t; return o.here; }, side);
console.log('sled there for both:', await put(A, 2), await put(B, -4));
await B.waitForTimeout(800);
const sees = () => B.evaluate(() => { const g = window.__game, k = g.room.friends.findIndex((f) => f), f = g.friends.at[k], s = g.physics.state.position; return JSON.stringify({ doing: f.doing, away: Math.round(Math.hypot(f.x - s.x, f.z - s.z)), v: +Math.hypot(f.vx, f.vz).toFixed(1), edge: +f.edge.toFixed(2), tint: f.grab, parked: g.sledPark.all.map((o, i) => (o.here ? [i, o.by] : null)).filter(Boolean) }); });
const shot = (n) => B.screenshot({ path: `${dir}/friend-${n}.jpg`, type: 'jpeg', quality: 88 });
console.log('B sees before:', await sees()); await shot('0-before');
await A.bringToFront(); await A.keyboard.press('KeyH', { delay: 130 }); await A.waitForTimeout(1200); await shot('1-on'); console.log('B sees on:', await sees());
await A.keyboard.down('KeyW'); await A.keyboard.down('KeyD'); await A.waitForTimeout(700); await A.keyboard.up('KeyD'); await shot('2-away'); console.log('B sees driving:', await sees());
await A.waitForTimeout(800); await A.keyboard.up('KeyW'); await A.keyboard.press('KeyH', { delay: 130 });
await A.waitForFunction(() => !window.__game.sledRide.active, null, { timeout: 15000 }); await A.waitForTimeout(2500);
console.log('B sees off:', await sees()); await shot('3-off');
console.log('A has', await A.evaluate(() => JSON.stringify(window.__game.sledPark.all.map((o, i) => (o.here ? [i, o.by, Math.round(o.at.x), Math.round(o.at.z)] : null)).filter(Boolean))), 'B has', await B.evaluate(() => JSON.stringify(window.__game.sledPark.all.map((o, i) => (o.here ? [i, o.by, Math.round(o.at.x), Math.round(o.at.z)] : null)).filter(Boolean))));
await b.close(); process.exit(0);
