// Pictures of the driver on the snowmobile in the game from close by: node tools/sled/looks.mjs <http address> <pictures dir> [more of the address]
import { launch } from '../loop/browser.mjs';
const [where, dir = '.', more = ''] = process.argv.slice(2);
const b = await launch(), p = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
setTimeout(() => { console.log('TIMED OUT'); b.close().then(() => process.exit(1)); }, 120000);
p.on('pageerror', (e) => console.log('ERR', e.message, e.stack?.split('\n')[1]));
await p.goto(`${where}/?dream=0&screensaver=0&menu=0&view=third${more}`);
await p.waitForFunction(() => window.__game && window.__game.terrainView.covered.y > 0 && window.__game.flow.state === 'hold', null, { timeout: 90000 });
await p.waitForFunction(() => window.__game.sledPark.all[9].here, null, { timeout: 20000 });
await p.evaluate(() => {
  const g = window.__game, o = g.sledPark.all[9], r = g.sledRide;
  window.__cam = [2.6, 1.3, -2.2]; window.__hands = { gas: 0, brake: 0, steer: 0 };
  r.follow = (c) => { const v = c.position.set(...window.__cam).applyQuaternion(r.q).add(r.at); c.fov = 45; c.updateProjectionMatrix(); c.up.set(0, 1, 0); const t = v.clone().set(0, 0.85, 0).applyQuaternion(r.q).add(r.at); c.lookAt(t); };
  r.input.flat = () => { Object.assign(r.input.hands, window.__hands); };
  g.takeSled(o);
});
await p.waitForTimeout(1500);
const shot = async (n, cam, hands, ms) => { await p.evaluate(([c, h]) => { window.__cam = c; window.__hands = h; }, [cam, hands]); await p.waitForTimeout(ms); await p.screenshot({ path: `${dir}/look-${n}.jpg`, type: 'jpeg', quality: 90 }); };
const still = { gas: 0, brake: 0, steer: 0 };
await shot('1-side', [3.4, 1.2, 0.2], still, 900);
await shot('2-front', [1.6, 1.5, 3.2], still, 300);
await shot('3-back', [-1.6, 1.8, -3.2], still, 300);
await shot('4-over', [0.6, 3.6, -0.6], still, 300);
await shot('5-left', [1.8, 1.4, 3.4], { gas: 0.6, brake: 0, steer: 1 }, 1100);
await shot('6-left-back', [-1.2, 1.5, -3.4], { gas: 0.6, brake: 0, steer: 1 }, 500);
await shot('7-right', [-2, 1.3, 3.2], { gas: 0.6, brake: 0, steer: -1 }, 1200);
await shot('8-speed', [3.6, 1.2, -1.4], { gas: 1, brake: 0, steer: 0 }, 1500);
await b.close(); process.exit(0);
