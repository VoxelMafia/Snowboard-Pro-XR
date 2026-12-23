// A track in the emulated headset, with a friend in the room: countdown, corner words, finish card, next round.
// node tools/campaign/headset.mjs <outDir> <dist> <trackId> [calm|full]
import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const [out, dist, track] = process.argv.slice(2), srv = serve(dist), U = `http://localhost:${srv.address().port}/`;
const b = await launch(['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']);
const open = async (q) => { const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage(); p.on('pageerror', (e) => console.log('PAGEERR', e.stack)); await p.goto(U + q); await p.waitForFunction(() => window.__game, null, { timeout: 90000 }); return p; };
const st = (p) => p.evaluate(() => { const g = window.__game, c = g.campaign, r = g.renderer?.info?.render; return { vr: g.xr.active, phase: g.xr.phase, flow: g.flow.state, count: +c.party.count.toFixed(1), round: c.party.round, run: c.run?.phase, time: +(c.run?.time ?? 0).toFixed(2), clock: c.pointsText, list: c.listName.slice(0, c.listCount).map((n, i) => `${n} ${c.listPoints[i]}`), v: +g.physics.speed.toFixed(1) }; });
const shot = (p, n) => p.screenshot({ path: path.join(out, `vr-${n}.jpg`), type: 'jpeg', quality: 85 });
const V = await open(`?dream=0&quality=quest&emulate=1&seated=1&vrride=${process.argv[5] ?? "full"}&track=${track}`);
await V.getByRole('button', { name: /Enter VR, left/ }).click();
await V.waitForTimeout(11000); console.log('in VR', JSON.stringify(await st(V))); await shot(V, '0-start');
for (let i = 0; i < 4 && (await V.evaluate(() => window.__game.room.state)) !== 'in'; i++) { await V.evaluate(() => { void window.__game.room.create(); }); await V.waitForTimeout(6000); console.log('room', await V.evaluate(() => [window.__game.room.state, window.__game.room.problem])); }
const code = await V.evaluate(() => window.__game.room.code);
const F = await open(`?dream=0&view=third&room=${code}&track=${track}`);
await V.waitForFunction(() => window.__game.campaign.party.count > 0 && window.__game.campaign.party.count < 3.6, null, { timeout: 60000 });
console.log('count', JSON.stringify(await st(V))); await shot(V, '1-count');
await V.waitForTimeout(6500); console.log('ride', JSON.stringify(await st(V))); await shot(V, '2-ride');
await V.evaluate(() => { const g = window.__game, t = g.campaign.track, s = t.finish - 9, at = new Float64Array(2); g.spline.toWorldXZ(s, g.campaign.run.middle(s), at); g.physics.reset(at[0], at[1], 0, -1, 18); });
for (let i = 0; i < 4 && !(await V.evaluate(() => window.__game.campaign.done)); i++) { await V.waitForTimeout(2000); console.log('  on the way', JSON.stringify(await V.evaluate(() => { const g = window.__game, q = g.physics.state; return [Math.round(g.campaign.lastS - g.campaign.track.finish), +g.physics.speed.toFixed(1), q.crashed, g.campaign.run.phase, g.xr.paused, g.flow.state]; }))); } await V.waitForTimeout(900);
console.log('in', JSON.stringify(await st(V))); await shot(V, '3-card');
await V.waitForTimeout(7000); console.log('waits', JSON.stringify(await st(V)), 'ready', await V.evaluate(() => window.__game.campaign.party.waiting)); await shot(V, '4-waiting');
await b.close(); srv.close();
