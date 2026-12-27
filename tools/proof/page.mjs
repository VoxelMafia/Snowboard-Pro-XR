// The game in a browser with its own clock, for every watcher: a frame is 1/60 s whatever the machine does, chance is
// seeded, and the picture is only drawn when somebody wants to see it, so a minute of riding takes seconds.
//
//   const game = await openGame(browser, dist, 'view=third&start=2200&lat=14', { seed: 7 });
//   await game.ride(10);                 // ten seconds of the game
//   await game.eval((g) => g.physics.speed);
//   const jpg = await game.picture();    // the frame as it is now, as a Buffer
import { serve } from '../loop/browser.mjs';

const servers = new Map();
/** One server per build, for as long as the program runs. */
function address(dist) {
  if (!servers.has(dist)) { const s = serve(dist); s.unref(); servers.set(dist, s); }
  return new Promise((ok) => { const s = servers.get(dist), go = () => ok(`http://localhost:${s.address().port}`); s.listening ? go() : s.once('listening', go); });
}

/** Known noise of a machine without a graphics card or a network. */
const NOISE = /ReadPixels|toNonIndexed|AudioContext|KHR_par|404|ERR_|Failed to load|peerjs|play\(\)|GPU stall|swiftshader/i;

/** So long a page may take over one answer, ms. */
const PATIENCE = 240000;

function clock({ seed }) {
  const raf = window.requestAnimationFrame.bind(window), real = performance.now.bind(performance);
  const P = window.__proof = { frames: 0, stop: 4, draw: false, before: [], after: [], real };
  // Inside a frame of the ride time runs on (work in slices would else never end), but never into the next frame: a
  // picture that takes a second to draw is still 1/60 s of the ride.
  const FRAME = 1000 / 60 - 0.1;
  let now = 0, last = -1, at = 0, most = 0, dice = seed, up = false;
  // While the game is loading its clock is the real one: it waits for its threads by it, and gives up waiting by it.
  // (this mark is set right before the first picture of the ride, src/app/Start.ts)
  const isUp = () => (up ||= !!window.__game && performance.getEntriesByName('start: laid out').length > 0);
  Math.random = () => { dice = (dice * 16807) % 2147483647; return dice / 2147483647; };
  performance.now = () => (up ? (most = Math.max(most, now + Math.min(FRAME, real() - at))) : real());
  window.requestAnimationFrame = (cb) => raf((t) => {
    if (!isUp()) { cb(t); return; }
    if (P.frames >= P.stop) { at = real(); window.requestAnimationFrame(cb); return; }
    if (t === last) { cb(now); return; }
    if (!P.frames) stub();
    last = t; now = Math.max((now || real()) + 1000 / 60, most); at = real(); P.frames++;
    for (const f of P.before) f(window.__game, P.frames);
    cb(now);
    for (const f of P.after) f(window.__game, P.frames);
  });
  // Without drawing the scene's matrices still move on, so whoever asks where a thing is gets the truth.
  function stub() {
    const g = window.__game, draw = g.renderer.render.bind(g.renderer);
    g.renderer.render = (s, c) => { if (P.draw) return draw(s, c); if (s === g.scene) { s.updateMatrixWorld(); if (!c.parent) c.updateMatrixWorld(); } };
  }
}

/**
 * query: the page's own address parameters (menu=0 and dream=0 unless given). size: [width, height].
 * Everything the page complains about is in game.complaints.
 */
export async function openGame(browser, dist, query = '', { seed = 7, size = [640, 360], menu = false, touch = false } = {}) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: touch });
  // (a page that draws answers late on a machine without a graphics card: the 30 s Playwright gives it are not enough)
  context.setDefaultTimeout(PATIENCE);
  const page = await context.newPage(), complaints = [];
  const hear = (kind, text) => { if (!NOISE.test(text) && complaints.length < 50) complaints.push({ kind, text: text.slice(0, 400) }); };
  page.on('pageerror', (e) => hear('error', `${e.message} ${(e.stack ?? '').split('\n').slice(1, 3).join(' | ')}`));
  page.on('console', (m) => { if (m.type() === 'error') hear('console', m.text()); });
  await page.addInitScript(clock, { seed });
  const q = new URLSearchParams(query);
  if (!q.has('dream')) q.set('dream', '0');
  if (!menu && !q.has('menu')) q.set('menu', '0');
  const url = `${await address(dist)}/?${q}`;
  await page.goto(url);
  await page.waitForFunction(() => window.__game && window.__proof.frames >= window.__proof.stop, null, { timeout: PATIENCE, polling: 100 });

  const game = {
    page, complaints, query: String(q), url,
    /** Runs fn(game, arg) in the page; fn must stand on its own. */
    eval: (fn, arg) => page.evaluate(`(${fn})(window.__game, ${JSON.stringify(arg ?? null)})`),
    /** Rides on for this many seconds of the game. draw: also draw every frame. */
    async ride(seconds, { draw = false } = {}) {
      await page.evaluate(([n, d]) => { const P = window.__proof; P.draw = d; P.stop = P.frames + n; }, [Math.max(1, Math.round(seconds * 60)), draw]);
      await page.waitForFunction(() => window.__proof.frames >= window.__proof.stop, null, { timeout: 900000, polling: 30 });
    },
    /** Calls fn(game, frame) in the page before (or after) every frame from now on. */
    each: (fn, when = 'after') => page.evaluate(`window.__proof.${when}.push(${fn})`),
    /** Rides two drawn frames on (what is only laid out when drawn is there by then) and returns the picture. */
    async picture(quality = 85) { await game.ride(2 / 60, { draw: true }); return page.screenshot({ type: 'jpeg', quality }); },
    close: () => context.close(),
  };
  return game;
}
