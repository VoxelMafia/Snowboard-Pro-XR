// The snowmobile in odd moments: restart in mid-drive, the menu, in the dark. node tools/sled/odd.mjs <http address> <pictures dir>
import { launch } from '../loop/browser.mjs';
const [where, dir = '.'] = process.argv.slice(2);
const b = await launch();
setTimeout(() => { console.log('odd TIMED OUT'); b.close().then(() => process.exit(1)); }, 150000);
const p = await (await b.newContext({ viewport: { width: 1000, height: 640 } })).newPage();
p.on('pageerror', (e) => console.log('odd ERR', e.message, e.stack?.split('\n')[1]));
await p.goto(`${where}/?dream=0&screensaver=0&menu=0&view=third&heli=0&vehicledemo=1&time=0.75`);
await p.waitForFunction(() => window.__game && window.__game.terrainView.covered.y > 0 && window.__game.flow.state === 'hold', null, { timeout: 90000 });
const there = () => p.waitForFunction(() => window.__game.sledPark.all[9].here, null, { timeout: 25000 });
const state = () => p.evaluate(() => { const g = window.__game, r = g.sledRide; return JSON.stringify({ on: r.active, rolling: r.rolling, v: +r.drive.speed.toFixed(1), flow: g.flow.state, first: g.sledPark.all[9].here, left: g.sledPark.all.slice(10).filter((o) => o.here).length, y: +g.physics.state.position.y.toFixed(1), grounded: g.physics.state.grounded }); });
const shot = (n) => p.screenshot({ path: `${dir}/odd-${n}.jpg`, type: 'jpeg', quality: 88 });
const take = async () => { await there(); await p.evaluate(() => window.__game.takeSled(window.__game.sledPark.all[9])); await p.waitForTimeout(1200); };
await take(); await p.keyboard.down('KeyW'); await p.waitForTimeout(2500); await shot('0-night'); console.log('odd night drive:', await state());
await p.keyboard.press('KeyR', { delay: 150 }); await p.waitForTimeout(1500); await p.keyboard.up('KeyW'); console.log('odd restarted:', await state()); await shot('1-restarted');
await take(); await p.keyboard.down('KeyW'); await p.waitForTimeout(1200);
await p.evaluate(() => window.__game.menu.show()); await p.waitForTimeout(500); const a = await state(); await p.waitForTimeout(1500); console.log('odd menu:', a, 'later', await state()); await shot('2-menu');
await p.keyboard.up('KeyW'); await p.evaluate(() => window.__game.menu.hide()); await p.waitForTimeout(1200); console.log('odd back:', await state()); await shot('3-back');
// The working ones, from close by.
const n = await p.evaluate(() => { const g = window.__game, f = g.sledRide, seen = window.__seen = []; const t = f.traffic ?? f.o?.traffic; window.__tr = t; if (!t) return Object.keys(f).join(' '); const put = t.put.bind(t); t.put = (i, x, y, z, ...r) => { seen[i] = [x, y, z, r[4]]; put(i, x, y, z, ...r); }; return 'ok'; });
await p.waitForTimeout(600); console.log('odd working:', n, await p.evaluate(() => JSON.stringify(window.__seen.map((o) => o && o.map((v) => (typeof v === 'number' ? Math.round(v) : v))))));
await p.evaluate(() => { const g = window.__game; g.sledRide.follow = (c) => { const s = window.__seen.find((o) => o && o[3]) ?? window.__seen[0]; if (!s) return; const v = c.position.set(s[0] + 4, s[1] + 2, s[2] + 3.5).sub(g.origin.value ?? g.origin); c.fov = 45; c.updateProjectionMatrix(); c.up.set(0, 1, 0); c.lookAt(v.x - 4, v.y - 1.2, v.z - 3.5); }; });
await p.waitForTimeout(700); await shot('4-working'); await p.waitForTimeout(500); await shot('5-working');
await b.close(); process.exit(0);
