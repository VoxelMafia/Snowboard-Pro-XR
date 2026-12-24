// Jumps off the helicopter from high up with a double press, and says how the fall and the landing went.
// node tools/heli/anyheight.mjs <dist> pad|keys|vr|single|touch <pictures dir> [seconds climbed] [seconds flown forward]
import { serve, launch } from '../loop/browser.mjs';
const [dist, who = 'pad', dir = '.', up = '16', ahead = '0'] = process.argv.slice(2);
const vr = who === 'vr', touch = who === 'touch', srv = serve(dist), b = await launch();
const ctx = await b.newContext(touch ? { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } }), p = await ctx.newPage();
const end = async (code) => { await b.close(); srv.close(); process.exit(code); };
setTimeout(() => { console.log(who, 'TIMED OUT'); end(1); }, 110000);
p.on('pageerror', (e) => console.log(who, 'ERR', e.message, e.stack?.split('\n')[1]));
await p.addInitScript(() => { window.__pad = { id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: 1, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), vibrationActuator: null }; });
if (who === 'pad' || who === 'single') await p.addInitScript(() => { navigator.getGamepads = () => [window.__pad, null, null, null]; });
await p.goto(`http://localhost:${srv.address().port}/?debug&dream=0&screensaver=0` + (vr ? '&view=first&quality=quest&emulate=1&seated=1&vrride=full' : '&menu=0&view=third') + (touch ? '&touch=1&quality=quest' : ''));
await p.waitForFunction((v) => window.__game && window.__game.terrainView.covered.y > 0 && (v || window.__game.flow.state === 'hold'), vr, { timeout: 60000 });
await p.waitForTimeout(4000);
const btn = async (h, id, ms = 90) => { await p.evaluate(([h, i]) => window.__xrdevice.controllers[h].updateButtonValue(i, 1), [h, id]); await p.waitForTimeout(ms); await p.evaluate(([h, i]) => window.__xrdevice.controllers[h].updateButtonValue(i, 0), [h, id]); };
const pad = async (i, ms = 90) => { await p.evaluate((i) => { const k = window.__pad.buttons[i]; k.pressed = true; k.value = 1; }, i); await p.waitForTimeout(ms); await p.evaluate((i) => { const k = window.__pad.buttons[i]; k.pressed = false; k.value = 0; }, i); };
const cdp = touch ? await ctx.newCDPSession(p) : null;
const tap = async (sel) => { const r = await p.evaluate((s) => { const e = document.querySelector(s).getBoundingClientRect(); return { x: e.x + e.width / 2, y: e.y + e.height / 2, id: 5 }; }, sel); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [r] }); await p.waitForTimeout(90); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
const jump = () => vr ? btn('right', 'b-button') : who === 'keys' ? p.keyboard.press('Space', { delay: 80 }) : touch ? tap('.touchpad .jump') : pad(0);
if (vr) {
  await p.getByRole('button', { name: 'VR, left foot forward' }).click();
  await p.waitForFunction(() => window.__game.flow.state === 'hold', null, { timeout: 30000 }); await p.waitForTimeout(6000);
  // (the headset starts looking off to the side: down the hill, or the board follows the eyes uphill)
  await p.evaluate(() => { window.__xrdevice.quaternion.set(0, Math.sin(0.48), 0, Math.cos(0.48)); });
}
for (let i = 0; i < 6 && !(await p.evaluate(() => window.__game.heliRide.active)); i++) {
  await (vr ? btn('left', 'thumbstick', 150) : touch ? tap('.touchpad .grab') : who === 'keys' ? p.keyboard.press('KeyH', { delay: 120 }) : pad(2, 120));
  await p.waitForTimeout(600);
}
await p.waitForFunction(() => window.__game.heliRide.flight.phase === 'fly', null, { timeout: 25000 });
await p.screenshot({ path: `${dir}/${who}-hint.jpg`, type: 'jpeg', quality: 85 });
const stick = (move, lift) => vr ? p.evaluate(([m, l]) => { window.__xrdevice.controllers.left.updateAxes('thumbstick', 0, -m); window.__xrdevice.controllers.right.updateAxes('thumbstick', 0, -l); }, [move, lift])
  : who === 'keys' ? (async () => { for (const [k, on] of [['KeyW', move], ['ArrowUp', lift]]) await (on ? p.keyboard.down(k) : p.keyboard.up(k)); })()
  : touch ? p.evaluate((l) => { window.__game.heliRide.flight.model.hold = l ? 165 : window.__game.heliRide.flight.model.hold; }, lift) : p.evaluate(([m, l]) => { window.__pad.axes = [0, -m, 0, -l]; }, [move, lift]);
await stick(0, 1); await p.waitForTimeout(+up * 1000); await stick(+ahead ? 1 : 0, 0); await p.waitForTimeout(+ahead * 1000 + 300);
await p.screenshot({ path: `${dir}/${who}-top.jpg`, type: 'jpeg', quality: 85 });
// Every frame from here: height, speed, the longest frame, and what the landing was.
await p.evaluate(() => {
  const g = window.__game, o = window.__fall = { frames: [], off: null, down: null }, t0 = performance.now(); let last = t0;
  const over = () => { const s = g.physics.state.position; return s.y - g.heliRide.flight.world.height(s.x, s.z); };
  const f = () => { const n = performance.now(), s = g.physics.state, ph = g.heliRide.flight.phase;
    o.frames.push([Math.round(n - t0), Math.round(n - last), ph]); last = n;
    if (!o.off && ph === 'off') o.off = { at: Math.round(n - t0), high: +over().toFixed(1), v: +s.velocity.length().toFixed(1) };
    if (o.off && !o.down && s.grounded) o.down = { at: Math.round(n - t0), v: +s.velocity.length().toFixed(1), crashed: s.crashed, why: s.crashReason, tilt: +(Math.acos(s.velocity.length() ? Math.min(1, Math.hypot(s.velocity.x, s.velocity.z) / s.velocity.length()) : 1) * 57.3).toFixed(0) };
    if (o.down && s.crashed && !o.fell) o.fell = { after: Math.round(n - t0 - o.down.at), why: s.crashReason };
    requestAnimationFrame(f); }; f();
});
await jump();
if (who !== 'single') { await p.waitForTimeout(110); await jump(); }
if (who === 'single') { await p.waitForTimeout(700); console.log('single, 0.7 s later:', await p.evaluate(() => [window.__game.heliRide.flight.phase, window.__game.heliRide.flight.model.clear.toFixed(1)].join(' '))); await p.screenshot({ path: `${dir}/single-down.jpg`, type: 'jpeg', quality: 85 }); }
await p.waitForFunction(() => window.__fall.off, null, { timeout: 20000 });
for (let i = 0; i < 5; i++) { await p.waitForTimeout(i ? 1200 : 700); if (await p.evaluate(() => !!window.__fall.down)) break; await p.screenshot({ path: `${dir}/${who}-fall${i}.jpg`, type: 'jpeg', quality: 85 }); }
await p.waitForFunction(() => window.__fall.down, null, { timeout: 20000 });
await p.screenshot({ path: `${dir}/${who}-landed.jpg`, type: 'jpeg', quality: 85 });
await p.waitForTimeout(2500); await p.screenshot({ path: `${dir}/${who}-ride.jpg`, type: 'jpeg', quality: 85 });
console.log(who, await p.evaluate(() => { const o = window.__fall, s = window.__game.physics.state, fall = o.frames.filter((f) => f[0] > o.off.at && f[0] < o.down.at + 1500); return JSON.stringify({ off: o.off, down: o.down, fell: o.fell ?? null, now: { v: +s.velocity.length().toFixed(1), crashed: s.crashed }, longest: fall.map((f) => f[1]).sort((a, b) => b - a).slice(0, 4), frames: fall.length }); }));
await end(0);
