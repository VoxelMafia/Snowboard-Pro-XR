// The game as Discord shows it, in a real browser: in a frame of discord.com, every file through Discord's address, under its rules.
//   node tools/discord/check.mjs <finished build for the web address (vite build)> [--shots=folder]
// Discord itself is played here: the two mappings of docs/discord.md, and the rules it sent with an Activity of its own on
// 2026-12-28 (880218394199220334.discordsays.com). What its frame allows is not known, so it allows as little as it can.
// Exits 1 when something is wrong.
import fs from 'node:fs'; import path from 'node:path';
import { launch } from '../loop/browser.mjs';

const [dist, ...flags] = process.argv.slice(2), shots = flags.find((f) => f.startsWith('--shots='))?.slice(8);
const ME = 'https://1234567890.discordsays.com', TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const RULES = `default-src 'self'; script-src 'self' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline' blob:; img-src 'self' blob: data:; font-src 'self' data:; connect-src ${ME}/ ${ME.replace('https', 'wss')}/ https://discord.com data: blob:; media-src 'self' blob: data:; child-src ${ME}/ blob:; worker-src ${ME}/ blob:;`;
const HOLDER = `<body style="margin:0"><iframe style="border:0;width:100vw;height:100vh" allow="gamepad 'none'; clipboard-write 'none'; xr-spatial-tracking 'none'" sandbox="allow-scripts allow-same-origin" src="${ME}/?instance_id=i-1&frame_id=f-1&platform=desktop"></iframe>
<script>window.heard = []; addEventListener('message', (e) => { heard.push(e.data); if (e.data[0] === 0) e.source.postMessage([1, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1 }, nonce: null }], e.origin); });</script>`;
/** What the two mappings make of an address, longest first. */
const mapped = (at) => (at.startsWith('/Snowboard-Pro-XR/') ? at.slice(18) : `discord${at}`);

let bad = 0;
const say = (what, ok, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok ' : 'BAD'}  ${what}${more ? ` (${more})` : ''}`); };
const browser = await launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }), missing = [], outside = [], errors = [];
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://discord.com') return route.fulfill({ contentType: 'text/html', body: HOLDER });
    if (url.origin !== ME) { outside.push(url.href); return route.abort(); }
    let file = path.join(dist, mapped(decodeURIComponent(url.pathname)));
    if (file.endsWith(path.sep) || file.endsWith('/')) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { missing.push(url.pathname); return route.fulfill({ status: 404, body: '' }); }
    return route.fulfill({ contentType: TYPES[path.extname(file)] ?? 'application/octet-stream', headers: { 'content-security-policy': RULES }, body: fs.readFileSync(file) });
  });
  const page = await ctx.newPage(), threads = [];
  page.on('worker', (w) => threads.push(w));
  page.on('console', (m) => { if (m.type() === 'error' || /Content Security|Permissions policy/i.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.stack ?? e.message));
  await page.goto('https://discord.com/channels/1/2');
  const game = page.frames().find((f) => f !== page.mainFrame());
  await game.waitForFunction(() => !document.getElementById('start') && window.__game, null, { timeout: 400000 });
  say('the game stands', true);
  const heard = () => page.evaluate(() => window.heard);
  say('Discord hears its hello, with the number out of the address', (await heard()).some((m) => m[0] === 0 && m[1].client_id === '1234567890' && m[1].frame_id === 'f-1'));
  say('graphics acceleration is asked for', (await heard()).some((m) => m[1].cmd === 'ENCOURAGE_HW_ACCELERATION'));
  const words = await game.evaluate(() => [...document.querySelectorAll('.menu button, .menu a')].filter((e) => e.offsetParent !== null).map((e) => e.textContent));
  say('no rooms and no radio in the menu', words.some((w) => w.startsWith('Ride')) && !words.some((w) => /^(Friends|Radio)/.test(w)), words.join(', '));
  if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'menu.png'), timeout: 200000 }).catch((e) => console.log(e.message)); }
  await game.evaluate(() => [...document.querySelectorAll('.menu a[target=_blank]')].find((a) => a.offsetParent !== null).click());
  await page.waitForTimeout(500);
  say('a link goes out through Discord', (await heard()).some((m) => m[1].cmd === 'OPEN_EXTERNAL_LINK' && m[1].args.url.startsWith('https://')));
  // --- Off down the mountain, by the keys
  const at = () => game.evaluate(() => { const p = window.__game.physics.state.position; return [p.x, p.y, p.z]; });
  await game.evaluate(() => [...document.querySelectorAll('.menu button')].find((b) => /^Ride/.test(b.textContent)).click());
  await page.waitForTimeout(1000);
  const from = await at();
  await page.mouse.click(640, 360);
  await page.keyboard.down('KeyW');
  let went = 0;
  for (let i = 0; i < 60 && went < 15; i++) { await page.waitForTimeout(1000); const p = await at(); went = Math.hypot(...p.map((v, k) => v - from[k])); }
  say('it rides', went >= 15, `${went.toFixed(0)} m`);
  if (shots) await page.screenshot({ path: path.join(shots, 'ride.png'), timeout: 200000 }).catch((e) => console.log(e.message));
  // (a thread whose file did not come is there as well, but runs nothing)
  const alive = (await Promise.all(threads.map((w) => Promise.race([w.evaluate(() => typeof onmessage === 'function' || performance.now() > 0), new Promise((r) => setTimeout(r, 10000, false))]).catch(() => false)))).filter(Boolean).length;
  say('the mountain\'s threads run', threads.length > 0 && alive === threads.length, `${alive} of ${threads.length}`);
  say('every file is there', missing.length === 0, missing.join(', '));
  say('nothing is asked for outside Discord', outside.length === 0, outside.join(', '));
  // (the frame here allows neither headset nor mouse capture, and the browser says so)
  const wrong = [...new Set(errors)].filter((e) => !/xr-spatial-tracking|allow-pointer-lock/.test(e));
  say('no error', wrong.length === 0, wrong.join('\n     '));
} finally { await browser.close(); }
process.exit(bad ? 1 : 0);
