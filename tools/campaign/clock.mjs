// Does a player's run count? Picks every track in the menu as a visitor does, drops in with the space bar (no autopilot), sees the clock run,
// is put 60 m above the finish and rides over it: time, card and high score have to be there. The first track is clicked through the real menu.
// node tools/campaign/clock.mjs <dist|https address> [track,track...|all] [--shots=<dir>] [--query=...] [--link]   (--link: a page of its own per track, opened by link)
import path from 'node:path'; import fs from 'node:fs'; import { serve, launch } from '../loop/browser.mjs';
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.slice(2), '1'] : [a.slice(2, i), a.slice(i + 1)]; }));
const [dist, which = 'all'] = process.argv.slice(2).filter((a) => !a.startsWith('--')), web = /^https?:/.test(dist);
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, 900000).unref();
const srv = web ? null : serve(dist), b = await launch(), U = web ? dist : `http://localhost:${srv.address().port}/`;
const open = async (q) => {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  const t = Date.now();
  await p.goto(`${U}?dream=0&unlock&view=third&${flags.query ?? ''}${q}`);
  await p.waitForFunction(() => window.__game, null, { timeout: 200000 });
  await p.waitForTimeout(6000);
  console.log(`page ${q || '(menu)'} there after ${((Date.now() - t) / 1000).toFixed(0)} s`);
  return p;
};
const now = (p) => p.evaluate(() => { const g = window.__game, c = g.campaign; return { track: c.current, run: c.run?.phase, time: +(c.run?.time ?? 0).toFixed(2), points: c.run?.points ?? 0, race: c.track?.def.scoring === 'race', menu: g.menu.open, flow: g.flow.state, top: c.current ? c.top(c.current).length : 0 }; });
let bad = 0;
async function ride(p, id) {
  for (let i = 0; i < 12 && (await now(p)).run !== 'ride'; i++) { await p.keyboard.press('Space', { delay: 120 }); await p.waitForTimeout(900); }
  await p.waitForTimeout(2500);
  const a = await now(p);
  if (flags.shots) { fs.mkdirSync(flags.shots, { recursive: true }); await p.screenshot({ path: path.join(flags.shots, `clock-${id}-1.jpg`), type: 'jpeg', quality: 80 }); }
  await p.evaluate(() => { const g = window.__game, t = g.campaign.track, s = t.finish - 60, l = g.campaign.run.middle(s), at = new Float64Array(2), h = g.spline.heading(s, l); g.spline.toWorldXZ(s, l, at); const time = g.physics.state.time; g.physics.reset(at[0], at[1], Math.sin(h), -Math.cos(h), 20); g.physics.state.time = time; });
  await p.waitForFunction(() => window.__game.campaign.done, null, { timeout: 15000 }).catch(() => undefined);
  await p.waitForTimeout(1200);
  const z = await now(p);
  if (flags.shots) await p.screenshot({ path: path.join(flags.shots, `clock-${id}-2.jpg`), type: 'jpeg', quality: 80 });
  const ok = a.track === id && a.run === 'ride' && a.time > 1 && z.run === 'done' && z.time > a.time && (z.top > 0 || !z.race && !z.points); // (no points, no entry in a list of points)
  if (!ok) bad++;
  console.log(`${ok ? 'ok ' : 'BAD'} ${id}: after the drop ${a.run} ${a.time} s, at the line ${z.run} ${z.time} s, ${z.points} points, high scores ${z.top}${ok ? '' : ' ' + JSON.stringify([a, z])}`);
}
let p = flags.link ? null : await open('');
const all = flags.link ? [] : await p.evaluate(() => window.__game.campaign.list().flat().map((t) => t.id)), ids = which === 'all' ? all : which.split(',');
for (const [i, id] of ids.entries()) {
  if (flags.link) { p = await open(`&track=${id}`); await ride(p, id); await p.close(); continue; }
  if (i === 0) {
    const name = await p.evaluate((t) => window.__game.campaign.list().flat().find((x) => x.id === t).name, id);
    await p.getByRole('button', { name: /^Tracks/ }).click(); await p.waitForTimeout(800);
    const card = p.getByRole('button', { name: new RegExp(name) }).first();
    if (await card.isVisible().catch(() => false)) { await card.click(); console.log(`clicked ${name} in the menu`); } else { console.log(`${name} has no card in sight, picked by its id`); await p.evaluate((t) => window.__game.campaign.pick(t), id); }
  } else await p.evaluate((t) => window.__game.campaign.pick(t), id);
  await p.waitForTimeout(3000);
  await ride(p, id);
}
console.log(bad ? `${bad} of ${ids.length} BAD` : `all ${ids.length} count`);
await b.close(); srv?.close(); process.exit(bad ? 1 : 0);
