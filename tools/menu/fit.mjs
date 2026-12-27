// Every page of the menu at many screen sizes: nothing may lie outside the screen, be cut off, or scroll.
//   node tools/menu/fit.mjs <address of a running game> <folder for the pictures> [--shots=1600x900,844x390] [--only=rider,ride]
// The mountain is not waited for: only the page over it is looked at. Exits 1 when something does not fit.
import fs from 'node:fs'; import path from 'node:path';
import { launch } from '../loop/browser.mjs';

const [url = 'http://localhost:5179/', out = '.tmp-menu-fit', ...flags] = process.argv.slice(2);
const shots = (flags.find((f) => f.startsWith('--shots=')) ?? '').slice(8).split(',').filter(Boolean);
const only = (flags.find((f) => f.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean);
const SIZES = [
  [3840, 2160], [2560, 1080], [1920, 1080], [1600, 900], [1440, 900], [1366, 768], [1280, 720], [1024, 768], [1024, 640], [800, 600], [1000, 500], // screens, windows, the headset's browser
  [932, 430], [844, 390], [740, 360], [667, 331], [568, 268], // phones sideways, with the browser's bar
  [1024, 1366], [768, 1024], [430, 932], [390, 760], [360, 640], [320, 480], // upright
];
fs.mkdirSync(out, { recursive: true });

/** The campaign's 21 tracks with the longest line one has, a full room and a long name: the worst the menu has to hold. */
const fill = () => {
  const { menu, room } = window.__game;
  const names = ['Sunset Triple', 'Timber Line', 'Twin Lips', 'Crevasse', 'The Long One', 'Hip King', 'Glow Pipe', 'Double Barrel', 'The Wall', 'Gorge Rail', 'Ropeway', 'Neon Tubes', 'Skylight', 'Corkscrew', 'Three Mouths', 'Boardercross', 'Canyon Race', 'Avalanche Race', 'Spine Wall', 'Pillow Drop', 'The Last Line'];
  const levels = ['Slopestyle', 'Big Air', 'Halfpipe', 'Rails and tubes', 'Bobsled tunnels', 'Races', 'Freeride finals'];
  let current = 't6';
  // The game as an app, with what it can have to say in the bar.
  window.__app = (now) => menu.setApp?.({ online: true, update: 'none', kept: true, install: 'no', onChange: null, askInstall() {}, restart() {}, ...now });
  window.__app({});
  menu.setTracks({ list: () => names.map((name, i) => ({ id: `t${i}`, name, chapter: levels[Math.floor(i / 3)], highlight: 'Tighter and tighter, then the lip', medal: i < 9 ? i % 4 : 0, best: i < 9 ? '128,400' : '', locked: i > 11 ? `Win 2 more medals in ${levels[Math.floor(i / 3) - 1]}` : '' })),
    get current() { return current; }, canPick: true, pick: (id) => { current = id; }, address: (url) => `${url}&track=${current}`, get next() { return current; }, suggested: 't6', rider: { level: 27, points: 1284000 },
    top: () => Array.from({ length: 10 }, (_, i) => ({ name: `Longname Rider ${i}`, points: 128400 - 900 * i, me: i === 3 })) });
  window.__lobby = (on) => {
    room.state = on ? 'in' : 'off'; room.code = on ? 'KRTB' : '';
    for (let i = 0; i < 7; i++) room.friends[i] = on ? { id: `f${i}`, slot: i, name: `Longname Rider ${i}`, score: 128400 - i, best: 9100, trick: 'Switch Backside Rodeo 1080 Method', combo: 64000, track: { read: () => false }, wire: { send() {}, close() {} } } : null;
    menu.show(on ? 'friends' : 'ride');
  };
};
/** What is wrong with the page as it stands. */
const check = () => {
  const root = document.querySelector('.menu'), W = innerWidth, H = innerHeight, bad = [];
  const seen = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const name = (e) => `${e.tagName.toLowerCase()}${e.className ? '.' + String(e.className).replace(/ /g, '.') : ''} "${(e.textContent || e.placeholder || '').slice(0, 24)}"`;
  for (const e of root.querySelectorAll('*')) {
    if (!seen(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) bad.push(`outside: ${name(e)} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.right)},${Math.round(r.bottom)}`);
    const style = getComputedStyle(e);
    if (/auto|scroll/.test(style.overflowY + style.overflowX) && e.tagName !== 'INPUT') bad.push(`scrolls: ${name(e)}`);
    if (e.matches('.panel, section, .groups, .group, .tracks, .tracks h3, .track, .track *, .entry, .choice .value, button') && ((e.scrollHeight > e.clientHeight + 2 && !e.matches('.entry')) || e.scrollWidth > e.clientWidth + 2) && e.clientHeight > 0) bad.push(`too full: ${name(e)} ${e.scrollWidth}x${e.scrollHeight} in ${e.clientWidth}x${e.clientHeight}`);
  }
  // (an entry's big letters reach over their line by design)
  // Words on top of one another: controls may not overlap.
  const stops = [...root.querySelectorAll('button, a, input, p, h1, h2, h3, .track > *')].filter((e) => seen(e) && e.getBoundingClientRect().width > 0);
  for (let i = 0; i < stops.length; i++) for (let j = i + 1; j < stops.length; j++) {
    if (stops[i].contains(stops[j]) || stops[j].contains(stops[i])) continue;
    const a = stops[i].getBoundingClientRect(), b = stops[j].getBoundingClientRect();
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) bad.push(`overlap: ${name(stops[i])} / ${name(stops[j])}`);
  }
  if (document.documentElement.scrollHeight > H || document.body.scrollHeight > H) bad.push('the page itself scrolls');
  const small = stops.filter((e) => e.tagName === 'BUTTON').map((e) => e.getBoundingClientRect().height), text = parseFloat(getComputedStyle(root.querySelector('.screen')).fontSize);
  return { bad, button: Math.round(Math.min(...small)), text: Math.round(text * 10) / 10 };
};

const b = await launch();
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on('pageerror', (e) => console.log('page error:', e.message));
await p.goto(url + (url.includes('?') ? '&' : '?') + 'screensaver=0');
await p.waitForFunction(() => window.__game?.menu?.open, null, { timeout: 180000 });
await p.evaluate(fill);
await p.evaluate(() => { document.getElementById('start')?.remove(); window.requestAnimationFrame = () => 0; }); // the mountain stands still behind the page
let wrong = 0;
for (const [width, height] of SIZES) {
  await p.setViewportSize({ width, height });
  const line = [];
  for (const [what, set] of [
    ['ride', () => { window.__lobby(false); window.__game.menu.show('ride', false); }], ['paused', () => window.__game.menu.show('ride', true)],
    ['offline', () => { window.__app({ online: false }); window.__game.menu.show('ride', false); }], ['offline friends', () => window.__game.menu.show('friends')],
    ['update', () => { window.__app({ update: 'ready' }); window.__game.menu.show('ride', false); }], ['update held', () => window.__app({ update: 'blocked' })], ['update held offline', () => window.__app({ online: false, update: 'blocked' })], ['install', () => window.__app({ install: 'ask' })],
    // (what a friend's link brought, at its longest)
    ['dared', () => { window.__app({}); const m = window.__game.menu; m.setDares({ notice: { title: 'Beat Longname Rider 7', text: '1,284,000 points on Avalanche Race. The ghost of that run rides with you.' }, has: () => false, link: () => null }); m.show('ride', false); }],
    ['told', () => { const m = window.__game.menu; m.setDares({ notice: { title: 'Old link', text: 'Avalanche Race has changed since Longname Rider 7 rode it, so the ghost no longer fits. Ride the track all the same, and ask for a new link.' }, has: () => true, link: () => null }); m.show('ride', false); }],
    // (the ride just stopped, with the button that sends it to a friend; paused as well, where one more entry stands)
    ['stopped', () => { const m = window.__game.menu; m.setDares({ notice: { title: '1,284,000 points', text: 'Your last run: 12.4 km down the mountain. Can a friend beat it?', send: true }, has: () => true, link: () => null, last: () => null }); m.show('ride', false); }],
    ['stopped paused', () => window.__game.menu.show('ride', true)],
    ['vr', () => {
      window.__game.menu.setDares({ notice: null, has: () => true, link: () => null }); // (from here on with the button that sends one's own)
      const vr = document.querySelector('.vr-enter'); vr.hidden = false;
      // (the switch for the kind of VR ride, where the build has none yet)
      if (!vr.querySelector('.vr-ride')) vr.insertAdjacentHTML('afterbegin', '<button type="button" class="vr-ride"><strong>VR ride: calm</strong><span>From behind the rider, slower, sitting down. Your first ride lasts one minute. Press for the full ride.</span></button>');
      window.__game.menu.show('ride', false);
    }],
    ['vr stopped', () => { const m = window.__game.menu; m.setDares({ notice: { title: '1,284,000 points', text: 'Your last run: 12.4 km down the mountain. Can a friend beat it?', send: true }, has: () => true, link: () => null, last: () => null }); m.show('ride', true); }],
    ['tracks', () => { document.querySelector('.vr-enter').hidden = true; window.__game.menu.show('tracks', false); }],
    ['friends', () => window.__game.menu.show('friends')], ['lobby', () => window.__lobby(true)], ['scores', () => window.__game.menu.show('scores')],
    ['top', () => document.querySelector('.menu section:not([hidden]) .choice')?.click()],
    ['settings', () => { window.__lobby(false); window.__game.menu.show('settings'); }],
    ['save', () => window.__game.menu.saveCode.onclick()],
    // (a full save from another device, looked at: the longest thing the sheet ever says, with its two buttons)
    ['offer', () => {
      const field = document.querySelector('.menu .save input[type=text]'), page = window.__game.menu.save;
      field.value = page.desk.code();
      page.look({ file: { save: { name: 'Longname Rider 7', points: 1284000, car: { level: 7, banked: 184000 }, tracks: Array.from({ length: 21 }, () => ({ medal: 3, top: Array(10).fill({ me: true }) })) }, runs: new Map() }, changes: new Map([['a', 'b']]), ghosts: 504 });
    }],
    // (a level above the page's name, and everything there is to wear)
    ['rider', () => { window.__game.menu.show('ride', false); document.querySelector('.menu .rank').click(); }],
  ]) {
    if (only.length && !only.includes(what)) continue;
    await p.evaluate(set);
    await p.waitForTimeout(60);
    // The settings' groups (and the kinds of looks) one after the other where only one is shown.
    const tabs = what === 'settings' || what === 'rider' ? await p.locator('.menu :is(.tabs, .kinds) button:visible').count() : 0;
    for (let i = 0; i < Math.max(1, tabs); i++) {
      if (tabs) await p.evaluate((n) => [...document.querySelectorAll('.menu :is(.tabs, .kinds) button')].filter((b) => b.offsetParent)[n].click(), i);
      const r = await p.evaluate(check);
      line.push(`${what}${tabs ? i : ''} ${r.bad.length ? 'BAD' : 'ok'} (${r.button})`);
      wrong += r.bad.length;
      for (const t of r.bad.slice(0, 6)) console.log(`  ${width}x${height} ${what}: ${t}`);
      if (i === 0 && (r.bad.length || shots.includes(`${width}x${height}`))) await p.screenshot({ path: path.join(out, `${width}x${height}-${what}.png`) });
    }
  }
  console.log(`${width}x${height}: ${line.join(', ')}`);
}
await b.close();
console.log(wrong ? `${wrong} things do not fit` : 'everything fits');
process.exit(wrong ? 1 : 0);
