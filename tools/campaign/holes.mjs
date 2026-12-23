// Is there snow under the rider, and is the camera over it? Rides a track with the autopilot, looks at every frame, and takes pictures of the first ones where not.
// node tools/campaign/holes.mjs <outDir> <dist> <trackId> [--for=20] [--player] [--shots=4] [--at=4,6] [--query=...]   (--at: pictures at these seconds whatever is found)
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.slice(2), '1'] : [a.slice(2, i), a.slice(i + 1)]; }));
const [out, dist, track] = process.argv.slice(2).filter((a) => !a.startsWith('--')), secs = Number(flags.for ?? 20);
fs.mkdirSync(out, { recursive: true });
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, 240000).unref();
const srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on('pageerror', (e) => console.log('PAGEERR', e.message));
// What each mountain thread is asked for and when it answers (they are first in, first out: the time between answers is the work).
await p.addInitScript(() => {
  window.__jobs = []; const W = window.Worker; let n = 0;
  const kind = (m) => (m && m.section ? 'section' : m && m.tile === true ? 'tile' : m && m.tile === false ? 'ground' : 'other');
  window.Worker = class extends W {
    constructor(...a) { super(...a); const w = (this.__n = n++), open = (this.__open = []); this.addEventListener('message', (e) => { const q = open.shift(), at = performance.now(); if (q) { const from = Math.max(q.at, this.__free ?? 0); window.__jobs.push([w, q.k, Math.round(q.at), Math.round(at), Math.round(at - from)]); } this.__free = at; }); }
    postMessage(m, t) { if (!(m && 'seed' in m)) this.__open.push({ k: kind(m), at: performance.now() }); super.postMessage(m, t); }
  };
});
await p.addInitScript(() => {
  const raf = window.requestAnimationFrame.bind(window); window.__rows = []; window.__cut = 0;
  const loc = new Float64Array(2);
  window.requestAnimationFrame = (cb) => raf((t) => {
    if (window.__freeze) { window.requestAnimationFrame(cb); return; }
    cb(t);
    const g = window.__game; if (!g?.campaign?.run) return;
    const st = g.physics.state, c = g.camera.position, o = g.origin, tv = g.terrainView;
    if (window.__last === st.time) return; window.__last = st.time;
    const s0 = -st.position.z, over = (a, b) => g.terrain.heightLocal(a, b);
    g.spline.project(st.position.x, st.position.z, window.__s ?? g.campaign.track.start, loc); const s = (window.__s = loc[0]), l = loc[1];
    g.spline.project(c.x + o.x, c.z + o.z, s, loc);
    const h = c.y + o.y - over(loc[0], loc[1]), cv = tv.covered;
    const row = { t: +g.campaign.run.time.toFixed(2), s: +s.toFixed(1), l: +l.toFixed(1), air: +(st.position.y - over(s, l)).toFixed(2), cam: +h.toFixed(2), camS: +loc[0].toFixed(1), camL: +loc[1].toFixed(1), tile: tv.drawnAt(s, l), camTile: tv.drawnAt(loc[0], loc[1]), cov: s > cv.x && s < cv.y && l > cv.z && l < cv.w, gone: tv.wanted.size, run: g.campaign.run.phase };
    window.__rows.push(row);
    if (row.run === 'ride' && (h < 0.3 || !row.tile || !row.camTile) && window.__cut < (window.__max ?? 0) && row.t > (window.__quiet ?? -1)) { window.__cut++; window.__quiet = row.t + 1; window.__why = row; window.__freeze = true; }
    if (window.__ats?.length && row.t >= window.__ats[0]) { window.__ats.shift(); window.__why = row; window.__freeze = true; }
  });
});
await p.goto(`http://localhost:${srv.address().port}/?dream=0&unlock&view=third&${flags.player ? '' : `menu=0&autopilot&count&track=${track}`}&${flags.query ?? ''}`);
await p.waitForFunction(() => window.__game, null, { timeout: 200000 });
await p.evaluate(([m, a]) => { window.__max = m; window.__ats = a; }, [Number(flags.shots ?? 4), (flags.at ?? '').split(',').filter(Boolean).map(Number)]);
// (--player: no autopilot, the track picked while the menu is open, then the space bar as soon as it works)
if (flags.player) {
  await p.waitForTimeout(8000); const free = await p.evaluate(() => window.__game.terrainView.wanted.size);
  const t0 = Date.now(); await p.evaluate((id) => window.__game.campaign.pick(id), track);
  await p.waitForFunction((id) => { const g = window.__game; return g.campaign.current === id && !g.menu.open && g.physics.state.holding; }, track, { timeout: 30000 }).catch(() => undefined);
  const at = await p.evaluate(() => window.__game.terrainView.wanted.size); console.log(`missing tiles: ${free} in the menu, ${at} at the start gate ${((Date.now() - t0) / 1000).toFixed(1)} s after the pick`);
  if (flags.wait) await p.waitForTimeout(Number(flags.wait) * 1000);
  for (let i = 0; i < 10 && (await p.evaluate(() => window.__game.campaign.run?.phase)) !== 'ride'; i++) { await p.keyboard.press('Space', { delay: 100 }); await p.waitForTimeout(300); }
  console.log(`dropped in ${((Date.now() - t0) / 1000).toFixed(1)} s after the pick`);
}
const end = Date.now() + (secs + 25) * 1000;
while (Date.now() < end) {
  const q = await p.evaluate(() => ({ stop: window.__freeze, why: window.__why, t: window.__rows.at(-1)?.t ?? 0, run: window.__rows.at(-1)?.run }));
  if (q.stop) { await p.screenshot({ path: path.join(out, `${track}-${q.why.t}.jpg`), type: 'jpeg', quality: 85 }); console.log('picture', JSON.stringify(q.why)); await p.evaluate(() => { window.__freeze = false; }); }
  if (q.run === 'done' || q.t > secs) break;
  await p.waitForTimeout(60);
}
const rows = (await p.evaluate(() => window.__rows)).filter((r) => r.run === 'ride'), spans = (f) => { const l = []; let a = null, z = null; for (const r of rows) if (f(r)) { a ??= r; z = r; } else if (a) { l.push([a, z]); a = null; } if (a) l.push([a, z]); return l; };
console.log(`== ${track} ${flags.player ? 'as a player' : 'by link'} ${path.basename(dist)}: ${rows.length} frames, to ${rows.at(-1)?.t} s`);
for (const [name, f] of [['camera under the snow (or less than 0.3 m over it)', (r) => r.cam < 0.3], ['no near tile under the rider', (r) => !r.tile], ['no near tile under the camera', (r) => !r.camTile], ['not covered by the near ring', (r) => !r.cov]]) {
  const l = spans(f); console.log(`${name}: ${l.length} times`); for (const [a, z] of l.slice(0, 8)) console.log(`  ${a.t}-${z.t} s at s ${a.s}..${z.s} l ${a.l}, camera ${a.cam} m over the snow, rider ${a.air}, tiles missing ${a.gone}`);
}
const jobs = await p.evaluate(() => window.__jobs), t1 = await p.evaluate(() => performance.now());
for (const w of [...new Set(jobs.map((j) => j[0]))].sort()) for (const [from, to] of [[0, t1 - secs * 1000], [t1 - secs * 1000, t1]]) {
  const mine = jobs.filter((j) => j[0] === w && j[3] >= from && j[3] < to), by = {};
  for (const j of mine) { const o = (by[j[1]] ??= [0, 0, 0]); o[0]++; o[1] += j[4]; o[2] = Math.max(o[2], j[3] - j[2]); }
  console.log(`thread ${w} ${from ? 'in the ride' : 'before'} (${((to - from) / 1000).toFixed(0)} s): ${Object.entries(by).map(([k, o]) => `${o[0]} x ${k} ${Math.round(o[1] / o[0])} ms each, answered after up to ${o[2]} ms`).join('; ')}`);
}
fs.writeFileSync(path.join(out, `${track}.json`), JSON.stringify(rows));
await b.close(); srv.close(); process.exit(0);
