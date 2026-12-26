// Takes the snowmobile by the start, drives it, gets off and rides on, and says how that went.
// node tools/sled/play.mjs <dist or http address> keys|pad|touch|vr|bare <pictures dir> [more of the address]
import { serve, launch } from '../loop/browser.mjs';
const [where, who = 'keys', dir = '.', more = ''] = process.argv.slice(2);
const vr = who === 'vr' || who === 'bare', touch = who === 'touch', srv = where.startsWith('http') ? null : serve(where), b = await launch();
const ctx = await b.newContext(touch ? { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } }), p = await ctx.newPage();
const end = async (code) => { await b.close(); srv?.close(); process.exit(code); };
setTimeout(() => { console.log(who, 'TIMED OUT'); end(1); }, 150000);
p.on('pageerror', (e) => console.log(who, 'ERR', e.message, e.stack?.split('\n')[1]));
p.on('console', (m) => { if (m.type() === 'error') console.log(who, 'console:', m.text().slice(0, 300)); });
await p.addInitScript(() => { window.__pad = { id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: 1, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })) }; });
if (who === 'pad') await p.addInitScript(() => { navigator.getGamepads = () => [window.__pad, null, null, null]; });
await p.goto(`${srv ? `http://localhost:${srv.address().port}` : where}/?debug&dream=0&screensaver=0` + (vr ? '&view=first&quality=quest&emulate=1&seated=1&vrride=full' : '&menu=0&view=third') + (touch ? '&touch=1&quality=phone' : '') + more);
await p.waitForFunction((v) => window.__game && window.__game.terrainView.covered.y > 0 && (v || window.__game.flow.state === 'hold'), vr, { timeout: 90000 });
await p.waitForTimeout(3000);
const shot = (name) => p.screenshot({ path: `${dir}/${who}-${name}.jpg`, type: 'jpeg', quality: 88 });
const btn = async (h, id, ms = 120) => { await p.evaluate(([h, i]) => window.__xrdevice.controllers[h].updateButtonValue(i, 1), [h, id]); await p.waitForTimeout(ms); await p.evaluate(([h, i]) => window.__xrdevice.controllers[h].updateButtonValue(i, 0), [h, id]); };
const padDown = (i, v) => p.evaluate(([i, v]) => { const k = window.__pad.buttons[i]; k.pressed = v > 0; k.value = v; }, [i, v]);
const fingers = new Map();
// (pointer events with ids of their own: the debugger's touches lift the wrong finger when one of two goes up)
const point = (type, f) => p.evaluate(([type, f]) => document.querySelector('.touchpad').dispatchEvent(new PointerEvent(type, { pointerId: f.id + 50, pointerType: 'touch', clientX: f.x, clientY: f.y, bubbles: true, cancelable: true })), [type, f]);
const finger = async (id, sel) => {
  if (sel) { const r = await p.evaluate((s) => { const e = document.querySelector(s).getBoundingClientRect(); return { x: e.x + e.width / 2, y: e.y + e.height / 2 }; }, sel); fingers.set(id, { ...r, id }); await point('pointerdown', fingers.get(id)); }
  else if (fingers.has(id)) { const f = fingers.get(id); fingers.delete(id); await point('pointerup', f); }
};
if (vr) {
  await p.getByRole('button', { name: 'VR, left foot forward' }).click();
  await p.waitForFunction(() => window.__game.flow.state === 'hold', null, { timeout: 30000 }); await p.waitForTimeout(11000);
  // (down the hill: the headset starts looking off to the side)
  await p.evaluate(() => { window.__xrdevice.quaternion.set(0, Math.sin(0.48), 0, Math.cos(0.48)); });
}
const key = who === 'keys' ? async (k, on) => (on ? p.keyboard.down(k) : p.keyboard.up(k)) : null;
/** The hands: take or leave it, gas 0..1, brake, steer (+ left). */
const swap = () => vr ? btn('left', 'thumbstick', 150) : touch ? (async () => { await finger(9, '.touchpad .grab'); await p.waitForTimeout(150); await finger(9, null); })() : who === 'keys' ? p.keyboard.press('KeyH', { delay: 130 }) : (async () => { await padDown(2, 1); await p.waitForTimeout(130); await padDown(2, 0); })();
const gas = async (v) => vr ? p.evaluate((v) => window.__xrdevice.controllers.right.updateButtonValue('trigger', v), v) : touch ? finger(1, v ? '.touchpad .jump' : null) : who === 'keys' ? key('KeyW', v) : padDown(7, v);
const brake = async (v) => vr ? p.evaluate((v) => window.__xrdevice.controllers.left.updateButtonValue('trigger', v), v) : touch ? finger(2, v ? '.touchpad .brake' : null) : who === 'keys' ? key('KeyS', v) : padDown(6, v);
const steer = async (v) => {
  if (vr) return p.evaluate((v) => window.__xrdevice.controllers.left.updateAxes('thumbstick', -v, 0), v);
  if (who === 'keys') { await key('KeyA', v > 0); return key('KeyD', v < 0); }
  if (who === 'pad') return p.evaluate((v) => { window.__pad.axes[0] = -v; }, v);
  if (!v) return fingers.has(3) ? finger(3, null) : undefined;
  if (!fingers.has(3)) { fingers.set(3, { x: 180, y: 250, id: 3 }); await point('pointerdown', fingers.get(3)); }
  fingers.set(3, { x: 180 - v * 70, y: 250, id: 3 }); await point('pointermove', fingers.get(3));
};
const state = () => p.evaluate(() => { const g = window.__game, d = g.sledRide.drive, s = g.physics.state; return JSON.stringify({ on: g.sledRide.active, flow: g.flow.state, v: +d.speed.toFixed(1), steer: +d.steer.toFixed(2), air: d.air, loose: +d.loose.toFixed(1), slip: +d.slip.toFixed(2), rolls: g.sledRide.rolling, yaw: +d.yaw.toFixed(2), hold: s.holding, grounded: s.grounded, y: +(s.position.y - g.terrain.sample(s.position.x, s.position.z, { height: 0, normal: { set() { return this; }, copy() { return this; }, x: 0, y: 1, z: 0 }, surface: '', heightOnly: true }).height).toFixed(2) }); });
const parked = () => p.evaluate(() => JSON.stringify(window.__game.sledPark.all.map((o, i) => o.here ? [i, Math.round(o.at.x - window.__game.physics.state.position.x), Math.round(o.at.z - window.__game.physics.state.position.z), o.by] : null).filter(Boolean)));
const w0 = Date.now(); await p.waitForFunction(() => window.__game.sledPark.all[9].here, null, { timeout: 25000 }).catch(() => undefined); console.log(who, 'the one by the start stood there after', Date.now() - w0, 'ms more');
console.log(who, 'parked (number, metres off, by):', await parked());
await shot('0-start');
// Beside the one by the start.
const ok = await p.evaluate(() => { const g = window.__game, o = g.sledPark.all[9]; if (!o.here) return false; const c = Math.cos(o.yaw), s = Math.sin(o.yaw), t = g.physics.state.time; g.physics.resetEdgeHold(o.at.x + c * 2, o.at.z - s * 2, -Math.sin(0), -1, o.at.y); g.physics.state.time = t; return true; });
if (!ok) { console.log(who, 'NO SLED BY THE START'); await end(1); }
await p.waitForTimeout(1500); await shot('1-beside');
await p.evaluate(() => { const o = window.__t = { ms: [], jump: 0, sink: 0, n: 0 }; let last = performance.now(), was = null; const g = window.__game, f = () => { const n = performance.now(), s = g.physics.state.position; o.ms.push(n - last); last = n; if (was) o.jump = Math.max(o.jump, Math.hypot(s.x - was[0], s.y - was[1], s.z - was[2])); was = [s.x, s.y, s.z]; o.n++; requestAnimationFrame(f); }; f(); });
await swap(); await p.waitForTimeout(350); await shot('2-hop'); await p.waitForTimeout(900); await shot('3-on');
console.log(who, 'on:', await state());
await gas(1); await p.waitForTimeout(2500); await shot('4-drive'); console.log(who, 'gas 2.5 s:', await state());
await steer(-1); await p.waitForTimeout(700); await steer(1); await p.waitForTimeout(700); await shot('5-left'); console.log(who, 'left:', await state());
await steer(-1); await p.waitForTimeout(700); await shot('6-right'); console.log(who, 'right:', await state());
await steer(0); await p.waitForTimeout(3000); await shot('7-fast'); console.log(who, 'fast:', await state());
await gas(0); await brake(1); await p.waitForTimeout(1500); await shot('8-brake'); console.log(who, 'brake:', await state()); await brake(0);
if (!vr && !touch) { await p.keyboard.press('KeyC', { delay: 100 }); await p.waitForTimeout(700); await gas(1); await steer(0.6); await p.waitForTimeout(900); await shot('9-own-eyes'); await gas(0); await steer(0); await p.keyboard.press('KeyC', { delay: 100 }); await p.waitForTimeout(300); }
await swap(); await p.waitForFunction(() => !window.__game.sledRide.active, null, { timeout: 15000 }).catch(() => console.log(who, 'NEVER GOT OFF'));
await p.waitForTimeout(250); await shot('a-off'); await p.waitForTimeout(1300); await shot('b-beside'); console.log(who, 'off:', await state(), await parked());
await (vr ? Promise.resolve() : touch ? (async () => { await finger(1, '.touchpad .jump'); await p.waitForTimeout(200); await finger(1, null); })() : who === 'keys' ? p.keyboard.press('Space', { delay: 200 }) : (async () => { await padDown(0, 1); await p.waitForTimeout(200); await padDown(0, 0); })());
await p.waitForTimeout(2500); await shot('c-ride'); console.log(who, 'riding on:', await state(), await p.evaluate(() => window.__game.physics.speed.toFixed(1)));
console.log(who, await p.evaluate(() => { const o = window.__t, m = o.ms.slice(2).sort((a, b) => a - b); return JSON.stringify({ frames: o.n, median: +m[m.length >> 1].toFixed(1), p99: +m[Math.floor(m.length * 0.99)].toFixed(1), worst: +m.at(-1).toFixed(1), farthestInAFrame: +o.jump.toFixed(2) }); }));
await end(0);
