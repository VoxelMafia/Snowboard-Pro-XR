// The snowmobile in the headset with bare hands: node tools/sled/bare.mjs <http address> <pictures dir>
import { launch } from '../loop/browser.mjs';
const [where, dir = '.'] = process.argv.slice(2);
const b = await launch(), p = await (await b.newContext({ viewport: { width: 1000, height: 640 } })).newPage();
setTimeout(() => { console.log('bare TIMED OUT'); b.close().then(() => process.exit(1)); }, 120000);
p.on('pageerror', (e) => console.log('bare ERR', e.message, e.stack?.split('\n')[1]));
await p.goto(`${where}/?dream=0&screensaver=0&view=first&quality=quest&emulate=1&seated=1&vrride=full`);
await p.waitForFunction(() => window.__game && window.__game.terrainView.covered.y > 0, null, { timeout: 90000 }); await p.waitForTimeout(3000);
await p.getByRole('button', { name: 'VR, left foot forward' }).click();
await p.waitForFunction(() => window.__game.flow.state === 'hold', null, { timeout: 30000 }); await p.waitForTimeout(11000);
/** Look: yaw to the left, pitch up (rad); hands: low at the boots or at rest. */
const pose = (yaw, pitch, low) => p.evaluate(([y, x, low]) => {
  const d = window.__xrdevice, sy = Math.sin(y / 2), cy = Math.cos(y / 2), sx = Math.sin(x / 2), cx = Math.cos(x / 2);
  d.primaryInputMode = 'hand'; d.quaternion.set(cy * sx, sy * cx, -sy * sx, cy * cx);
  for (const k of ['left', 'right']) { const h = d.hands[k]; h.connected = true; h.position.set(d.position.x + (k === 'left' ? -0.2 : 0.2), d.position.y - (low ? 0.8 : 0.35), d.position.z - 0.25); }
}, [yaw, pitch, low]);
const state = () => p.evaluate(() => { const g = window.__game, r = g.sledRide, d = r.drive; return JSON.stringify({ on: r.active, device: r.input.device, v: +d.speed.toFixed(1), yaw: +d.yaw.toFixed(2), hands: r.input.hands, flow: g.flow.state, foot: g.foot.active }); });
const shot = (n) => p.screenshot({ path: `${dir}/bare-${n}.jpg`, type: 'jpeg', quality: 88 });
await pose(0.96, 0, false);
await p.evaluate(() => { const g = window.__game, o = g.sledPark.all[9], c = Math.cos(o.yaw), s = Math.sin(o.yaw), t = g.physics.state.time; g.physics.resetEdgeHold(o.at.x + c * 2, o.at.z - s * 2, 0, -1, o.at.y); g.physics.state.time = t; });
await p.waitForTimeout(400); await shot('0-beside'); console.log('bare beside:', await state());
await pose(0.96, -0.9, true); await p.waitForTimeout(1400); console.log('bare reached:', await state()); await shot('1-on');
await pose(0.96, 0, false); await p.waitForTimeout(2500); console.log('bare ahead:', await state()); await shot('2-drive');
await pose(1.6, 0, false); await p.waitForTimeout(1500); console.log('bare looks left:', await state());
await pose(0.96, -0.5, false); await p.waitForTimeout(800); await shot('3-bar');
await pose(0.96, -0.8, false); await p.waitForTimeout(4500); console.log('bare looks down:', await state());
await pose(0.96, -0.9, true); await p.waitForTimeout(1500); console.log('bare reaches again:', await state()); await shot('4-off');
await b.close(); process.exit(0);
