// Does a build ride exactly like another? For changes that must change nothing (code moved from file to file).
// node tools/loop/same.mjs <old dist> <new dist> [--only=a,b] [--jobs=3]
// Both ride the same scenes with the same keys at the same frames, the same clock and the same dice; every
// frame the ride, the camera and what stands on the page are written down and compared, to the last digit.
// Nothing is drawn (the pictures: look.mjs), and the mountain is built without threads, whose timing is chance.
import { serve, launch } from './browser.mjs';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const dists = process.argv.slice(2).filter((a) => !a.startsWith('--'));
/** keys: [frame, code, frames held]; call: [frame, what the page does then]. */
const SCENES = [
  { name: 'autopilot', query: 'menu=0&view=third&autopilot&start=2200&lat=14', frames: 1500 },
  { name: 'eyes', query: 'menu=0&view=first&autopilot&start=5000&lat=40&time=0.6', frames: 900 },
  { name: 'keys', query: 'menu=0&view=third&start=1300&lat=-80', frames: 1500, keys: [[10, 'KeyT', 3], [30, 'KeyW', 30], [120, 'KeyA', 40], [180, 'KeyD', 60], [260, 'Space', 30], [292, 'KeyQ', 40], [300, 'KeyG', 20], [420, 'KeyC', 3], [500, 'KeyC', 3], [600, 'Space', 25], [626, 'KeyS', 40], [760, 'KeyU', 3], [900, 'KeyS', 90], [1100, 'KeyR', 30], [1200, 'KeyW', 30]] },
  // (the mouse captured as a click would, looked about with, then let go by Esc)
  { name: 'mouse', query: 'menu=0&view=third&start=1300&lat=-80', frames: 1100, call: [[20, 'const c = document.querySelector("canvas"); window.__hold = (on) => { Object.defineProperty(document, "pointerLockElement", { value: on ? c : null, configurable: true }); document.dispatchEvent(new Event("pointerlockchange")); }; window.__move = (x, y) => c.dispatchEvent(new MouseEvent("mousemove", { movementX: x, movementY: y })); __hold(true)'], [150, '__move(300, 0)'], [260, '__move(-500, 40)'], [420, '__move(150, -60)'], [620, '__move(400, 0)'], [760, '__move(-300, 100)'], [1000, '__hold(false)']], keys: [[30, 'KeyW', 30], [330, 'Space', 30], [500, 'KeyC', 3], [560, 'Space', 30]] },
  { name: 'walk', query: 'menu=0&view=third&start=1300&lat=-80', frames: 600, keys: [[20, 'KeyU', 3], [60, 'KeyW', 120], [200, 'KeyA', 60], [300, 'KeyU', 3], [360, 'KeyW', 30]] },
  // (a ball thrown on foot, then knocked over by a friend's)
  { name: 'snowball', query: 'menu=0&view=third&start=1300&lat=-80', frames: 700, call: [[90, '__game.foot.click()'], [180, '__game.foot.onHit(6, 0, 4, true)'], [620, '__game.foot.onHit(-6, 0, 4, false)']], keys: [[20, 'KeyU', 3], [60, 'KeyW', 60], [420, 'Space', 5], [520, 'KeyW', 30]] },
  { name: 'menu', query: '', frames: 900, call: [[60, '__game.menu.hide(); __game.menu.onPlay()'], [400, '__game.menu.onRestart()'], [500, '__game.flow.askUp()']], keys: [[200, 'KeyD', 60], [600, 'Escape', 3], [700, 'KeyA', 30]] },
  { name: 'saver', query: 'screensaver=2', frames: 900, keys: [[700, 'KeyX', 3]] },
  { name: 'dream', query: 'menu=0&dream=1&hints', frames: 700, keys: [[60, 'KeyD', 60], [300, 'Space', 30], [500, 'Enter', 5]] },
  { name: 'heli', query: '', frames: 1300, call: [[80, '__game.menu.hide(); __game.menu.onFly()']], keys: [[300, 'KeyW', 300], [420, 'KeyA', 60], [640, 'Space', 5], [652, 'Space', 5], [900, 'KeyD', 60]] },
  { name: 'sled', query: 'menu=0&view=third&start=1300&lat=-80', frames: 900, call: [[120, '{ const g = __game, at = g.sledPark.all.find((p) => p.here); g.takeSled(at); }']], keys: [[140, 'KeyW', 300], [260, 'KeyD', 80], [500, 'KeyH', 5], [700, 'KeyR', 30]] },
  // (onto the chairlift's valley deck, and off the chair on the way up; ?debug gives the lift to the page)
  { name: 'lift', query: 'menu=0&view=third&start=1300&lat=-80&debug', frames: 460, call: [[200, '{ const d = __lifts.way.decks[1], p = __game.physics; p.resetEdgeHold(d.x, d.z, Math.sin(d.yaw), Math.cos(d.yaw), d.y); }']], keys: [[30, 'KeyW', 30], [370, 'Space', 5]] },
  { name: 'slide', query: 'menu=0&view=third&autopilot&start=2200&lat=14&slide=1&avy=1', frames: 1500, keys: [[500, 'KeyA', 6], [510, 'KeyD', 6], [520, 'KeyA', 6], [530, 'KeyD', 6]] },
  { name: 'rescue', query: 'menu=0&view=third&start=2200&lat=14&rescue=1', frames: 1500, keys: [[10, 'KeyW', 40], [400, 'KeyW', 300], [720, 'KeyA', 30], [800, 'Space', 5], [900, 'Space', 5]] },
  { name: 'briefing', query: 'menu=0&view=third&brief=1&avy=1', frames: 500, keys: [[60, 'Enter', 5], [200, 'KeyD', 40]] },
  { name: 'track', query: 'menu=0&view=third&autopilot&track=sunset-triple&count', frames: 1200 },
  // (put down shortly before a track's finish: its card, the run kept, and again with it as a ghost)
  { name: 'finish', query: 'menu=0&view=third&track=sunset-triple', frames: 1400, call: [[200, '{ const g = __game, t = g.campaign.track, s = t.finish - 60, l = g.campaign.run.middle(s), w = [0, 0], h = g.spline.heading(s, l); g.spline.toWorldXZ(s, l, w); g.physics.reset(w[0], w[1], Math.sin(h), -Math.cos(h), 15); g.tricks.score += 9000; }']], keys: [[20, 'KeyW', 60], [900, 'KeyR', 30]] },
  // (the end of a run on the free mountain, another go, and all ghosts taken away)
  { name: 'over', query: 'menu=0&view=third&start=1300&lat=-80', frames: 1100, keys: [[20, 'KeyW', 200], [500, 'KeyR', 30]], call: [[400, '__game.flow.hooks.showResult()'], [800, '__game.menu.onResetGhosts()']] },
  { name: 'quest', query: 'menu=0&view=third&quality=quest&autopilot&start=2200&lat=14', frames: 600 },
  { name: 'phone', query: 'menu=0&touch=1&quality=phone&view=third&start=2200&lat=14', frames: 600, keys: [[20, 'KeyW', 30], [100, 'KeyD', 60]] },
  { name: 'headset', query: 'menu=0&emulate=1&dream=0&vrride=full', frames: 1500, xr: true, call: [[600, '__xrdevice.position.z -= 0.15; __xrdevice.position.x -= 0.15'], [900, '__xrdevice.position.x += 0.1'], [1200, '__xrdevice.position.x -= 0.2']] },
  { name: 'headset-calm', query: 'menu=0&emulate=1&dream=0&vrride=calm', frames: 1200, xr: true, call: [[600, '__xrdevice.position.z -= 0.15; __xrdevice.position.x -= 0.15']] },
].filter((s) => !flags.only || flags.only.split(',').includes(s.name));

const inPage = ([last, keys, calls, xr]) => {
  // No picture: every shader is an empty one and nothing is drawn, so a scene takes seconds without a graphics card too.
  for (const gl of [WebGL2RenderingContext.prototype]) {
    const source = gl.shaderSource;
    gl.shaderSource = function (sh, src) { source.call(this, sh, /gl_Position/.test(src) ? '#version 300 es\nvoid main(){gl_Position=vec4(0.);}' : '#version 300 es\nprecision mediump float;out vec4 c;void main(){c=vec4(0.);}'); };
    for (const f of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements', 'texImage2D', 'texSubImage2D', 'texImage3D', 'generateMipmap', 'clear', 'blitFramebuffer', 'copyTexSubImage2D']) gl[f] = () => {};
  }
  const raf = window.requestAnimationFrame.bind(window), real = performance.now.bind(performance);
  let now = 0, shown = -1, seed = 7, up = -1;
  const trace = (window.__trace = []);
  performance.now = () => now || real();
  Date.now = () => 1.8e12 + (now || 0);
  Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const key = (type, code) => dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
  // Where everything on the mountain stands (sleds, lifts, snow, lamps, friends), in one number.
  // (thing by thing in the scene, then put in order: which was put in first makes no difference)
  // (not the ground, its rails and kickers, nor what shows of them: when a piece comes goes by the wall clock)
  const placed = (g) => {
    const tiles = new Set([g.terrainView?.group, g.farView?.group, g.wholeView?.group, g.railView?.group, g.kickerView?.group, g.iceView?.group]);
    let sum = 0, n = 0;
    const add = (o) => {
      if (tiles.has(o)) return;
      const p = o.position, q = o.quaternion;
      sum += (p.x + 2 * p.y + 3 * p.z + 5 * q.x + 7 * q.y + 11 * q.z) * (1 + ++n % 97);
      for (const c of o.children) add(c);
    };
    const all = g.scene.children.map((o) => { sum = n = 0; add(o); return sum; }).sort((a, b) => a - b);
    return all.reduce((a, b) => a + b, 0);
  };
  // The result card's words, and how much is kept of the best runs.
  const card = () => { const c = document.querySelector('.result.on'); return c ? c.textContent.replace(/\s+/g, ' ') : ''; };
  const kept = () => { let n = 0; for (let i = 0; i < localStorage.length; i++) if (/^sbx\.(best|track)/.test(localStorage.key(i))) n += localStorage.getItem(localStorage.key(i)).length; return n; };
  const note = (g) => {
    const s = g.physics.state, m = g.camera.matrixWorld.elements;
    trace.push([up, s.position.x, s.position.y, s.position.z, s.velocity.x, s.velocity.y, s.velocity.z, s.edgeAngle, s.spinAngle, s.flipAngle, s.grounded, s.crashed, s.holding, g.flow.state, g.tricks.score,
      m[0], m[5], m[10], m[12], m[13], m[14], g.camera.fov, g.camera.near, g.riderModel.root.visible, g.riderModel.root.matrixWorld.elements[12], g.scene.fog.density, g.menu.open, g.foot.active, g.heliRide.active, !!g.sledRide?.active, g.origin.x,
      g.scene.children.length, (window.__lifts?.way.ridden ?? -1) >= 0, g.xr.active && g.xr.riding, up % 20 ? 0 : placed(g), g.bestTrack.uniforms.uBestWin.value.x,
      up % 20 ? 0 : `${card()}|${kept()}`.replaceAll(' ', '_')].map((v) => (typeof v === 'number' ? v : String(v))).join(' '));
  };
  // (once the ride is on, the next frame comes as soon as the last is done, not at the screen's pace)
  const next = new MessageChannel(), waiting = [];
  let turn = 0;
  next.port1.onmessage = () => { const all = waiting.splice(0); turn++; for (const cb of all) cb(-turn); };
  const soon = (cb) => { if (up < 0) return raf(cb); if (waiting.push(cb) === 1) next.port2.postMessage(0); return 0; };
  window.requestAnimationFrame = (cb) => soon((t) => {
    if (window.__done) return;
    if (t !== shown) {
      shown = t; now = (now || 1000) + 1000 / 60;
      const g = window.__game;
      // (from the very first frame the game draws; how long it loads before that is chance)
      if (up < 0 && g && performance.getEntriesByName('start: laid out').length > 0) { up = 0; seed = 7; now = 600000; if (xr) void g.xr.manager.start(); }
      if (up >= 0) {
        if (up > 0) note(g);
        for (const [at, code, held] of keys) { if (up === at) key('keydown', code); if (up === at + held) key('keyup', code); }
        for (const [at, what] of calls) if (up === at) { try { (0, eval)(what); } catch (e) { trace.push(`call at ${at}: ${e.message}`); } }
        if (++up > last) window.__done = true;
      }
    }
    cb(now);
  });
};

async function ride(b, dist, s) {
  const srv = serve(dist), context = await b.newContext({ viewport: { width: 480, height: 270 } }), p = await context.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(inPage, [s.frames, s.keys ?? [], s.call ?? [], !!s.xr]);
  await p.goto(`http://localhost:${srv.address().port}/?threads=0&radio=0&${s.query}`);
  await p.waitForFunction(() => window.__done, null, { timeout: 900000, polling: 500 }).catch(() => errors.push('never came to its end'));
  const trace = await p.evaluate(() => window.__trace);
  await context.close(); srv.close();
  return { trace, errors };
}

/** What the ride came through, so nobody trusts a scene that never got to what it is there for. */
const seen = (trace) => {
  const all = new Set();
  for (const line of trace) {
    const v = line.split(' ');
    if (v.length < 30) { all.add(line); continue; }
    all.add(v[13]); all.add(v[23] === 'true' ? 'rider seen' : 'own eyes');
    if (v[36]?.length > 1 && !v[36].startsWith('|')) all.add('result card');
    for (const [i, name] of [[11, 'crashed'], [26, 'menu'], [27, 'on foot'], [28, 'flying'], [29, 'driving'], [32, 'up a lift'], [33, 'in the headset']]) if (v[i] === 'true') all.add(name);
  }
  return [...all].join(', ');
};

const b = await launch(process.platform === 'win32' ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']);
let bad = 0;
const queue = [...SCENES];
await Promise.all(Array.from({ length: Number(flags.jobs ?? 2) }, async () => {
  for (let s; (s = queue.shift());) {
    const [old, now] = await Promise.all([ride(b, dists[0], s), ride(b, dists[1], s)]);
    const at = old.trace.findIndex((l, i) => l !== now.trace[i]), same = at < 0 && old.trace.length === now.trace.length && old.errors.join() === now.errors.join();
    if (!same) bad++;
    console.log(s.name.padEnd(14), same ? `the same, ${old.trace.length} frames: ${seen(old.trace)}` : `DIFFERENT from line ${at} of ${old.trace.length}/${now.trace.length}\n  old ${old.trace[at]}\n  new ${now.trace[at]}`, old.errors.length + now.errors.length ? `errors: ${[...new Set([...old.errors, ...now.errors])].join(' | ')}` : '');
  }
}));
await b.close();
process.exit(bad ? 1 : 0);
