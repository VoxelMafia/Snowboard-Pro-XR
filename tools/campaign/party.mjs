// Two real browsers, one room: does a level start by itself, does everybody get the same start, the places, the results and the rematch?
// node tools/campaign/party.mjs <outDir> <dist> [trackId the host picks; none: whatever the game picks]
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';

const [out, dist, pick] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const srv = serve(dist), U = `http://localhost:${srv.address().port}/`;
const b = await launch(['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']);
const open = async (name, q) => {
  const ctx = await b.newContext({ viewport: { width: 960, height: 540 } });
  await ctx.addInitScript((n) => { if (!localStorage.getItem('sbx.name')) localStorage.setItem('sbx.name', n); }, name);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log(name, 'PAGEERR', e.message));
  await p.goto(U + q); await p.waitForFunction(() => window.__game, null, { timeout: 90000 });
  return p;
};
const st = (p) => p.evaluate(() => { const g = window.__game, c = g.campaign, q = g.physics.state; return { room: g.room.state, n: g.room.count, host: g.room.host, track: c.current, round: c.party.round, count: +c.party.count.toFixed(1), flow: g.flow.state, hold: q.holding, menu: g.menu.open, x: +q.position.x.toFixed(1), v: +g.physics.speed.toFixed(1), run: c.run?.phase, time: +(c.run?.time ?? 0).toFixed(2), clock: c.pointsText, sub: c.bestText, ready: c.party.waiting, list: c.listName.slice(0, c.listCount).map((n, i) => `${n} ${c.listPoints[i]}`), url: location.search }; });
const both = async (t) => { console.log(t); for (const [n, p] of [['  A', A], ['  B', B]]) console.log(n, JSON.stringify(await st(p))); };
const shot = (p, n) => p.screenshot({ path: path.join(out, `party-${n}.jpg`), type: 'jpeg', quality: 85 });
/** Puts the rider `before` metres above the finish, rolling. */
const near = (p, before, v) => p.evaluate(([d, v]) => { const g = window.__game, t = g.campaign.track, s = t.finish - d, at = new Float64Array(2); g.spline.toWorldXZ(s, g.campaign.run.middle(s), at); const time = g.physics.state.time; g.physics.reset(at[0], at[1], 0, -1, v); g.physics.state.time = time; }, [before, v]);

const A = await open('Alba', '?dream=0&view=third' + (pick ? `&track=${pick}` : ''));
await A.evaluate(() => window.__game.room.create());
await A.waitForFunction(() => window.__game.room.state === 'in', null, { timeout: 30000 });
const code = await A.evaluate(() => window.__game.room.code), link = await A.evaluate((c) => window.__game.campaign.address(`${location.origin}/?dream=0&view=third&room=${c}`), code);
console.log('invite', link);
const B = await open('Mia', link.slice(U.length));
await B.waitForFunction(() => window.__game.room.state === 'in' && window.__game.room.count > 0, null, { timeout: 60000 });
await both('met');
await A.waitForFunction(() => window.__game.campaign.party.count > 0 && window.__game.campaign.party.count < 3, null, { timeout: 15000 });
await both('counting'); await shot(A, '1-count-a'); await shot(B, '1-count-b');
await A.waitForTimeout(4500);
await both('riding'); await shot(A, '2-ride-a'); await shot(B, '2-ride-b');
await near(A, 60, 20); await near(B, 260, 20);
await A.waitForTimeout(1500); await both('A close'); await shot(B, '3-b');
await A.waitForFunction(() => window.__game.campaign.done, null, { timeout: 20000 });
await A.waitForTimeout(700); await shot(A, '4-a-in');
await near(B, 40, 20);
await B.waitForFunction(() => window.__game.campaign.done, null, { timeout: 40000 });
await B.waitForTimeout(1200); await both('both in'); await shot(A, '5-result-a'); await shot(B, '5-result-b');
await A.keyboard.press('KeyR', { delay: 250 }); await A.waitForTimeout(400); await both('A ready'); await B.keyboard.press('KeyR', { delay: 250 });
await A.waitForTimeout(1500); await both('rematch'); await shot(B, '6-rematch-b');
console.log('book A', JSON.stringify(await A.evaluate(() => { const c = window.__game.campaign; return [c.list(), c.top(c.current), c.rider]; })));
await A.waitForTimeout(6000); await both('second round');
await B.context().close(); await A.waitForTimeout(3000); console.log('  A alone', JSON.stringify(await st(A)));
await b.close(); srv.close();
