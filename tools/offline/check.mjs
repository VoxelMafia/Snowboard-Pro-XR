// The game as an app, in a real browser: kept, ridden without a server, brought up to date, never mixed, and given up again.
//   node tools/offline/check.mjs <finished build for the web address (vite build)> [--shots=folder] [--off=<the same built with OFFLINE=no>]
// Serves the build under /Snowboard-Pro-XR/ as GitHub Pages does, and a second version made from it. Exits 1 when something is wrong.
import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path';
import { launch, visit } from '../loop/browser.mjs'; import { writeWorker } from './plugin.mjs';

const [dist, ...flags] = process.argv.slice(2), shots = flags.find((f) => f.startsWith('--shots='))?.slice(8), off = flags.find((f) => f.startsWith('--off='))?.slice(6);
const BASE = '/Snowboard-Pro-XR/', TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp' };
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sbx-offline-')), one = path.join(work, 'one'), two = path.join(work, 'two');
fs.cpSync(dist, one, { recursive: true });
fs.cpSync(dist, two, { recursive: true });
// The second version: another main file and another mountain thread, under other names, and one file with the same name but other bytes.
{
  const files = fs.readdirSync(path.join(two, 'assets')), page = path.join(two, 'index.html');
  const main = /assets\/(index-[\w-]+\.js)/.exec(fs.readFileSync(page, 'utf8'))[1], ground = files.find((f) => /^MountainWorker-.*\.js$/.test(f));
  const names = [[main, 'index-SECOND00.js'], [ground, 'MountainWorker-SECOND00.js']];
  for (const f of files.filter((f) => /\.(js|css)$/.test(f))) { const at = path.join(two, 'assets', f), was = fs.readFileSync(at, 'utf8'), now = names.reduce((t, [a, b]) => t.replaceAll(a, b), was); if (now !== was) fs.writeFileSync(at, now); }
  for (const [a, b] of names) fs.renameSync(path.join(two, 'assets', a), path.join(two, 'assets', b));
  fs.writeFileSync(page, names.reduce((t, [a, b]) => t.replaceAll(a, b), fs.readFileSync(page, 'utf8')).replace(/(name="version" content=")[^"]+/, `$1SECOND00 ${Date.now()}`));
  fs.appendFileSync(path.join(two, 'audio/wind_rush.mp3'), 'x');
  // (what the build left out stays out)
  const listed = JSON.parse(/const FILES = (\{[\s\S]*?\n\});/.exec(fs.readFileSync(path.join(one, 'sw.js'), 'utf8'))[1]);
  const all = fs.readdirSync(path.join(one, 'assets')).map((f) => `assets/${f}`);
  writeWorker(two, new Set(all.filter((f) => !(f in listed))));
}

let live = one, down = false, stale = '', slow = 0;
const asked = [];
const server = http.createServer((q, r) => {
  if (down) { q.socket.destroy(); return; }
  const url = decodeURIComponent(q.url.split('?')[0]);
  if (!url.startsWith(BASE)) { r.writeHead(404); r.end(); return; }
  const name = url.slice(BASE.length) || 'index.html';
  asked.push(name);
  const answer = () => fs.readFile(path.join(name === stale ? one : live, name), (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': TYPES[path.extname(name)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' }); r.end(e ? '' : d); });
  if (slow && /SECOND00/.test(name)) setTimeout(answer, slow); else answer();
}).listen(0);
const home = `http://localhost:${server.address().port}${BASE}?pwa=1&screensaver=0&weather=0`;

let wrong = 0;
let last = 'the start';
const say = (what, ok, more = '') => { last = what; if (!ok) wrong++; console.log(`${ok ? 'ok   ' : 'WRONG'} ${what}${more ? `  (${more})` : ''}`); };
const b = await launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
// A page that never answers would hold everything up for ever (Playwright waits for it without a limit): say where, and stop.
setTimeout(async () => {
  const soon = (ask) => Promise.race([ask.catch((e) => e.message.split('\n')[0]), new Promise((d) => setTimeout(() => d('no answer'), 5000))]);
  say(`stood still after "${last}"`, false, `asked last: ${asked.slice(-6).join(' ')}`);
  for (const p of ctx.pages()) console.log('      a page:', p.url(), JSON.stringify(await soon(p.evaluate(() => ({ state: document.readyState, version: document.querySelector('meta[name=version]')?.content, start: document.getElementById('start')?.innerText, menu: !!window.__game?.menu?.open, worker: navigator.serviceWorker.controller?.scriptURL, its: navigator.serviceWorker.controller?.state })))));
  process.exit(1);
}, 240000).unref();
/** Ask the page until it says yes (waitForFunction takes a promise for a yes). */
const until = async (p, ask, ms = 60000) => { for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 200))) { if (await p.evaluate(ask).catch(() => false)) return; if (Date.now() > end) throw new Error(`never came: ${ask}`); } };
const errors = [];
const open = async (url = home) => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(url); return p; };
const up = (p) => p.waitForFunction(() => window.__game?.menu?.open && !document.getElementById('start'), null, { timeout: 60000 });
const version = (p) => p.evaluate(() => document.querySelector('meta[name=version]').content.split(' ')[0]);
const second = async (p) => (await version(p)) === 'SECOND00';
const waiting = (p) => until(p, async () => !!(await navigator.serviceWorker.getRegistration())?.waiting, 30000);
const picture = async (p, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await p.screenshot({ path: path.join(shots, `${name}.png`) }); } };
const button = (p, text) => p.evaluate((t) => [...document.querySelectorAll('.menu .bar button')].some((e) => e.textContent.startsWith(t) && e.offsetParent !== null), text);
const T0 = Date.now(), took = () => `${Math.round((Date.now() - T0) / 1000)} s`;

try {
  // --- A first visit keeps the game
  let p = await open();
  await up(p);
  await until(p, async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated');
  const cdp = await ctx.newCDPSession(p), { errors: faults } = await cdp.send('Page.getAppManifest'), installabilityErrors = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.filter((e) => e.errorId !== 'in-incognito'); // (every test profile is)
  say('a browser may install it', faults.length === 0 && installabilityErrors.length === 0, [...faults, ...installabilityErrors].map((e) => e.errorId ?? e.message).join(', '));
  const size = await p.evaluate(async () => { let n = 0, files = 0; for (const name of await caches.keys()) for (const r of await (await caches.open(name)).matchAll()) { n += (await r.blob()).size; files++; } return `${files} files, ${(n / 1e6).toFixed(1)} MB`; });
  say('the game is on the device after the first visit', true, `${size}, ${took()}`);

  // --- No server any more
  down = true;
  await ctx.setOffline(true);
  await p.goto(`${home}&room=KRTB`);
  await up(p);
  say('starts without a connection', !(await second(p)), `the browser says ${await p.evaluate(() => (navigator.onLine ? 'online' : 'offline'))}, ${took()}`);
  // (the test browser cuts the line without telling the page; a real one says so)
  const told = (on) => p.evaluate((on) => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => on }); dispatchEvent(new Event(on ? 'online' : 'offline')); }, on);
  await told(false);
  say('rooms say why not, and offer nothing', await p.evaluate(() => /You are offline/.test(document.querySelector('.menu .note').textContent) && [...document.querySelectorAll('.menu .stack button')].filter((e) => /^(Host|Join)/.test(e.textContent)).every((e) => e.disabled)));
  await picture(p, 'offline-friends');
  await p.evaluate(() => window.__game.menu.show('ride', false));
  say('the menu says it is offline', await p.evaluate(() => document.querySelector('.menu .no-net').offsetParent !== null));
  await picture(p, 'offline-menu');
  await p.evaluate(() => window.__game.menu.start());
  await p.keyboard.press('Space');
  await p.keyboard.down('KeyW');
  await p.waitForTimeout(6000);
  await p.keyboard.up('KeyW');
  const rode = await p.evaluate(() => { return { speed: window.__game.physics.state.velocity.length(), sound: window.__game.sound?.state }; });
  say('rides without a connection', rode.speed > 1, `${rode.speed.toFixed(1)} m/s, sound ${rode.sound}`);
  await picture(p, 'offline-ride');

  // --- A new version while somebody is riding
  down = false; live = two;
  await ctx.setOffline(false);
  await told(true);
  asked.length = 0;
  await p.evaluate(async () => { (await navigator.serviceWorker.getRegistration()).update(); });
  await waiting(p);
  const got = asked.filter((f) => f !== 'sw.js');
  say('a new version loads only what changed', got.length > 0 && got.length <= 14 && !got.includes('models/rider.glb'), got.join(' '));
  const wind = () => p.evaluate(async () => (await (await fetch('audio/wind_rush.mp3')).arrayBuffer()).byteLength);
  const old = fs.statSync(path.join(one, 'audio/wind_rush.mp3')).size;
  say('the ride goes on with its own files', !(await second(p)) && (await wind()) === old);
  await p.evaluate(() => { window.__game.menu.show('ride', true); });
  say('the menu offers the new version', await button(p, 'Restart to update'));
  await picture(p, 'new-version');

  // --- A second window does not take the first one's version away
  const q = await open();
  await up(q);
  say('a second window stays on the version of the first', !(await second(q)) && !(await second(p)) && (await wind()) === old);
  say('and says why', await button(q, 'Update: close other'), took());
  await q.close();

  // --- The next start has it
  await p.evaluate(() => [...document.querySelectorAll('.menu .bar button')].find((e) => e.textContent.startsWith('Restart')).click());
  await p.waitForFunction(() => document.querySelector('meta[name=version]')?.content.startsWith('SECOND00'), null, { timeout: 20000 });
  await up(p);
  say('a restart brings the new version, whole', (await second(p)) && (await wind()) === old + 1, took());
  const kept = await p.evaluate(async () => { const all = []; for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) all.push(r.url); return all; });
  say('the version before is cleared away', !kept.some((u) => /assets\/index-(?!SECOND00).*\.js/.test(u)) && kept.some((u) => u.endsWith('index-SECOND00.js')), `${kept.length} files`);

  // --- An online start takes what is new by itself, behind the start picture
  const starts = async (make) => { live = make; const seen = []; const see = (f) => { if (f === p.mainFrame()) seen.push(f.url()); }; p.on('framenavigated', see); const t = Date.now(); await p.goto(home); await until(p, () => !!window.__game?.menu?.open && !document.getElementById('start') && !document.querySelector('.menu').hidden); await up(p); p.off('framenavigated', see); return { ms: Date.now() - t, loads: seen.length }; };
  const same = await starts(two), fresh = await starts(one);
  say('an online start has the new version straight away', !(await second(p)) && fresh.loads === 2, `${fresh.ms} ms in ${fresh.loads} loads, without news ${same.ms} ms in ${same.loads}`);
  slow = 25000;
  const late = await starts(two);
  say('a slow line does not hold the start up for long', !(await second(p)) && late.loads === 1, `${late.ms} ms in ${late.loads} load`);
  await until(p, () => [...document.querySelectorAll('.menu .bar button')].some((e) => e.textContent.startsWith('Restart') && e.offsetParent !== null), 40000);
  slow = 0;
  await p.goto(home); await up(p);
  say('and the next start has it', await second(p), took());

  // --- A half published version (the way back to the first one, with one file still of the second)
  live = one; stale = '';
  const mixed = 'audio/wind_rush.mp3', half = path.join(work, 'half');
  fs.cpSync(one, half, { recursive: true }); fs.copyFileSync(path.join(two, mixed), path.join(half, mixed)); live = half;
  const end = await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); const seen = new Promise((done) => r.addEventListener('updatefound', () => { const w = r.installing; w.addEventListener('statechange', () => { if (w.state !== 'installing') done(w.state); }); })); r.update().catch(() => undefined); return Promise.race([seen, new Promise((d) => setTimeout(() => d('nothing'), 15000))]); });
  say('a half published version is not taken', end === 'redundant' && (await second(p)), end);

  // --- A friend's newer room fetches the version and comes back with the code
  live = one;
  await p.evaluate(() => void window.__game.room.onNewerGame('KRTB', () => true));
  await p.waitForFunction(() => location.search.includes('room=KRTB') && !document.querySelector('meta[name=version]')?.content.startsWith('SECOND00'), null, { timeout: 30000 });
  say('a friend\'s other version is fetched, and the page comes back into the room', true, took());
  await up(p); // (else the next page still counts as loaded again a moment ago, and does not do it once more)

  // --- The own computer keeps nothing
  await p.goto(home.replace('pwa=1&', ''));
  await until(p, async () => !(await navigator.serviceWorker.getRegistration()) && (await caches.keys()).length === 0, 30000);
  await up(p);
  say('without ?pwa a page on localhost clears it all away', await p.evaluate(() => !navigator.serviceWorker.controller), took());
  // --- The way out: a build that keeps nothing (made with OFFLINE=no) takes the place of one that does
  if (off) {
    live = one;
    await p.goto(home); await up(p);
    await until(p, async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated');
    const out = await starts(off), gone = () => p.evaluate(async () => !navigator.serviceWorker.controller && !(await navigator.serviceWorker.getRegistration()) && (await caches.keys()).length === 0 && !document.querySelector('.menu .kept:not([hidden])'));
    say('switched off, the next online start lets go of everything', out.loads === 2 && await gone(), `${out.ms} ms in ${out.loads} loads`);
    const after = await starts(off);
    say('and it stays that way', after.loads === 1 && await gone(), took());
  }
  // --- A new version in a browser that was opened just now, as a player's is: Chrome puts some things off until it has started
  const profile = path.join(work, 'profile'), view = { width: 1280, height: 720 };
  live = one;
  let c = await visit(profile, view), n = c.pages()[0];
  await n.goto(home); await up(n);
  await until(n, async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated');
  for (const [what, to, is] of [['a browser just opened has the new version straight away', two, true], ['and the one after that too', one, false]]) {
    await c.close();
    live = to;
    c = await visit(profile, view); n = c.pages()[0];
    const t = Date.now();
    await n.goto(home); await until(n, () => !!window.__game?.menu?.open && !document.getElementById('start')); await up(n);
    say(what, (await second(n)) === is, `${Date.now() - t} ms, ${took()}`);
  }
  await c.close();
  say('no errors on the page', errors.length === 0, errors.join(' | '));
} catch (e) {
  say('ran to the end', false, e.message.split('\n')[0]);
}
console.log(wrong ? `${wrong} wrong` : 'all right', took());
await b.close();
server.close();
fs.rmSync(work, { recursive: true, force: true });
process.exit(wrong ? 1 : 0);
