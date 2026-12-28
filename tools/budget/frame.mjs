// node tools/budget/frame.mjs <dist> "<query>" [secs] [WxH] [free|sync]
// A whole frame while riding on autopilot: how long, and where the riding thread spends it.
// free: no frame limit (the time between frames is then what one frame costs: script + drawing + graphics card).
// LONG=<ms> in the environment: from which length a frame is listed with what ran in it (40).
// WHO=<name,name> in the environment: for each of these functions, who calls it and what that costs a frame.
// TREE=<ms> in the environment: the ride as a tree of who calls whom (ms a frame), without branches under that many ms. Best on a build made with --minify false.
// SLOW=<n> in the environment: the page's processor n times slower from the ride on (a headset's is about 4 times slower than the PC's); the times the profile prints are then the slowed ones.
// Prints frame times, frames over 25 / 50 ms with what ran in them, busy share of the riding thread, and the functions that take most.
import { serve, launch } from '../loop/browser.mjs';
const [dist, q = '', secs = '40', size = '1920x1080', mode = 'free', ride = 'ride'] = process.argv.slice(2), [w, h] = size.split('x').map(Number);
const srv = serve(dist), b = await launch(mode === 'free' ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []), p = await b.newPage({ viewport: { width: w, height: h } });
const bad = []; p.on('pageerror', (e) => bad.push('PAGEERR ' + e.message));
// bytes of vertex and index data sent to the graphics card
await p.addInitScript(() => { window.__sent = 0; window.__sends = 0; const P = WebGL2RenderingContext.prototype, size = (d, len) => (typeof d === 'number' ? d : !d ? 0 : len ? len * (d.BYTES_PER_ELEMENT ?? 1) : d.byteLength ?? 0);
  const bd = P.bufferData, bs = P.bufferSubData;
  P.bufferData = function (t, d, u, o, len) { window.__sent += size(d, len); window.__sends++; return len !== undefined ? bd.call(this, t, d, u, o, len) : o !== undefined ? bd.call(this, t, d, u, o) : bd.call(this, t, d, u); };
  P.bufferSubData = function (t, at, d, o, len) { window.__sent += size(d, len); window.__sends++; return len !== undefined ? bs.call(this, t, at, d, o, len) : o !== undefined ? bs.call(this, t, at, d, o) : bs.call(this, t, at, d); }; });
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&view=third${ride === 'ride' ? '&autopilot&avy=1&car=1' : ''}&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
await p.waitForTimeout(15000);
const c = await p.context().newCDPSession(p); if (process.env.SLOW) await c.send('Emulation.setCPUThrottlingRate', { rate: +process.env.SLOW }); await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 500 }); await c.send('Profiler.start');
const at0 = await p.evaluate(() => performance.now());
import os from 'node:os';
const cpuNow = () => { let idle = 0, all = 0; for (const c of os.cpus()) { for (const k in c.times) all += c.times[k]; idle += c.times.idle; } return [idle, all]; };
const load = []; let cpuWas = cpuNow(); const tie = Date.now() - at0;
const meter = setInterval(() => { const c = cpuNow(); load.push([Date.now() - tie, 100 * (1 - (c[0] - cpuWas[0]) / Math.max(1, c[1] - cpuWas[1]))]); cpuWas = c; }, 500);
const r = await p.evaluate(async ([secs, long]) => {
  const g = window.__game, st = g.physics.state, ft = [], big = []; let prog = -1, flowWas = ''; const ev = []; const loc = [0, 0]; let sWas = 0; const where = () => { try { g.spline.project(st.position.x, st.position.z, sWas, loc); sWas = Math.max(0, loc[0]); return `s ${Math.round(loc[0])} l ${Math.round(loc[1])}`; } catch { return '?'; } };
  let sentWas = window.__sent; const sent0 = window.__sent, sends0 = window.__sends; let sentMax = 0; let last = performance.now(), t0 = last, tri = 0, calls = 0, triSum = 0, n = 0, falls = 0, was = false;
  const re0 = [g.terrainView, g.farView, g.wholeView].map((v) => (v ? v.rebuilds : 0)), p0 = st.position.clone();
  await new Promise((done) => { const f = () => { const t = performance.now(), d = t - last; last = t; ft.push(d); { const sd = window.__sent - sentWas; sentWas = window.__sent; if (sd > sentMax) sentMax = sd; if (d > long && big.length < 60) big.push([t - d, t, where(), sd]); }
    { const pr = g.renderer.info.programs.length, fs = g.flow.state + (st.crashed ? '/down' : ''); if (pr !== prog || fs !== flowWas) { if (ev.length < 200) ev.push([+((t - t0) / 1000).toFixed(1), fs, pr, where()]); prog = pr; flowWas = fs; } }
    const i = g.renderer.info.render; tri = Math.max(tri, i.triangles); calls = Math.max(calls, i.calls); triSum += i.triangles; n++;
    if (st.crashed && !was) falls++; was = st.crashed;
    if (t - t0 > secs * 1000) done(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  const s = ft.slice().sort((a, c) => a - c), at = (x) => +s[Math.min(s.length - 1, (s.length * x) | 0)].toFixed(2);
  return { frames: n, fps: +(n / secs).toFixed(1), median: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), over25: ft.filter((d) => d > 25).length, over50: ft.filter((d) => d > 50).length, trisMax: tri, trisMean: Math.round(triSum / n), callsMax: calls,
    tiles: [g.terrainView, g.farView, g.wholeView].map((v, k) => (v ? v.rebuilds - re0[k] : 0)), metres: Math.round(st.position.distanceTo(p0)), falls, syncBuilt: g.terrain.syncBuilt, heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6), sentMB: +((window.__sent - sent0) / 1e6).toFixed(1), sends: window.__sends - sends0, sentMaxMB: +(sentMax / 1e6).toFixed(2), big, ev, t0 };
}, [+secs, +(process.env.LONG ?? 40)]);
const { profile } = await c.send('Profiler.stop'); clearInterval(meter);
const busyAt = (t) => { let best = null; for (const l of load) if (!best || Math.abs(l[0] - t) < Math.abs(best[0] - t)) best = l; return best ? Math.round(best[1]) : -1; };
const by = new Map(profile.nodes.map((n) => [n.id, n])), par = new Map(); for (const n of profile.nodes) for (const k of n.children ?? []) par.set(k, n.id);
let tt = profile.startTime / 1000; const base = tt - at0, self = new Map(), incl = new Map(), W = r.big.map(() => new Map()), WS = r.big.map(() => new Map()), C = r.big.map(() => 0); let busy = 0, total = 0, gc = 0;
const nameOf = (n) => n.callFrame.functionName || '(anonymous)';
profile.samples.forEach((id, i) => { const dt = profile.timeDeltas[i] / 1000; tt += dt; const node = by.get(id), nm = nameOf(node); total += dt;
  if (nm === '(idle)') return; busy += dt; if (nm === '(garbage collector)') gc += dt;
  self.set(nm, (self.get(nm) ?? 0) + dt); const seen = new Set(); for (let k = id; k !== undefined; k = par.get(k)) seen.add(nameOf(by.get(k))); for (const s of seen) incl.set(s, (incl.get(s) ?? 0) + dt);
  const wi = r.big.findIndex(([a, z]) => tt - base > a && tt - base < z); if (wi >= 0) { C[wi] += dt; WS[wi].set(nm, (WS[wi].get(nm) ?? 0) + dt); for (const s of seen) W[wi].set(s, (W[wi].get(s) ?? 0) + dt); } });
// WHO: for each named function the time it takes with all it calls, split by who called it (its outermost call on the stack, and the three names above).
const who = (process.env.WHO ?? '').split(',').filter(Boolean).map((fn) => [fn, new Map()]);
if (who.length) profile.samples.forEach((id, i) => { const dt = profile.timeDeltas[i] / 1000, stack = []; for (let k = id; k !== undefined; k = par.get(k)) stack.push(nameOf(by.get(k)));
  for (const [fn, m] of who) { const at = stack.lastIndexOf(fn); if (at < 0) continue; const key = stack.slice(at + 1, at + 4).join(' < '); m.set(key, (m.get(key) ?? 0) + dt); } });
const skip = /^\(root\)|^\(program\)$|^$/;
const top = (m, n, per) => [...m].filter(([k]) => !skip.test(k)).sort((a, c) => c[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${(v / per).toFixed(2)}`).join(', ');
const bigs = r.big.map(([a, z, at2, sd], i) => ({ at2, sd, t: z, ms: z - a, at: (a - r.t0) / 1000, m: W[i], ms2: WS[i], cpu: C[i] })); delete r.big; const ev = r.ev, T0 = r.t0; delete r.ev; delete r.t0;
console.log(`${dist} ${q} ${size} ${mode} ${ride}`); console.log(' ', JSON.stringify(r), bad.join(' | '));
console.log(`  riding thread busy ${(100 * busy / total).toFixed(0)}% = ${(busy / r.frames).toFixed(2)} ms a frame (garbage collector ${(gc / r.frames).toFixed(2)})`);
console.log('  ms a frame, with all it calls:', top(incl, 28, r.frames));
console.log('  ms a frame, itself:', top(self, 22, r.frames));
{ const v = load.map((l) => l[1]).sort((x, y) => x - y); console.log(`  whole PC busy (all cores, this browser included): median ${Math.round(v[v.length >> 1])}%, highest ${Math.round(v[v.length - 1])}%`); }
console.log('  what happened (seconds into the ride: state, shader programs, where):', ev.map((e) => `${e[0]}: ${e[1]} ${e[2]}p ${e[3]}`).join(' | '));
for (const [fn, m] of who) console.log(`  who calls ${fn} (ms a frame): ` + [...m].sort((x, y) => y[1] - x[1]).slice(0, 12).map(([k, v]) => `${(v / r.frames).toFixed(3)} ${k}`).join(' | '));
if (process.env.TREE) { // the whole ride as a tree of who calls whom, ms a frame with all it calls, branches under TREE ms left out
  const least = +process.env.TREE, own = new Map(), all = new Map();
  profile.samples.forEach((id, i) => own.set(id, (own.get(id) ?? 0) + profile.timeDeltas[i] / 1000));
  const sum = (n) => { let t = own.get(n.id) ?? 0; for (const k of n.children ?? []) t += sum(by.get(k)); all.set(n.id, t); return t; };
  sum(profile.nodes[0]);
  const show = (n, depth) => { const t = all.get(n.id) / r.frames, nm = nameOf(n); if (t < least || nm === '(idle)') return;
    console.log(`  ${' '.repeat(depth)}${t.toFixed(3)} ${nm}${n.callFrame.url ? ' @' + n.callFrame.url.split('/').pop().split('-')[0] + ':' + (n.callFrame.lineNumber + 1) : ''}${(own.get(n.id) ?? 0) / r.frames >= least ? ` (itself ${((own.get(n.id) ?? 0) / r.frames).toFixed(3)})` : ''}`);
    for (const k of [...(n.children ?? [])].sort((x, y) => all.get(y) - all.get(x))) show(by.get(k), depth + 1); };
  show(profile.nodes[0], 0);
}
bigs.sort((x, y) => y.ms - x.ms);
for (const g of bigs.slice(0, 14)) console.log(`  long frame ${g.ms.toFixed(0)} ms at ${g.at.toFixed(1)} s (${g.at2}, whole PC ${busyAt(g.t)}% busy, ${(g.sd / 1e6).toFixed(2)} MB sent to the card), riding thread worked ${g.cpu.toFixed(0)} ms:`, top(g.m, 16, 1), '| itself:', top(g.ms2, 6, 1));
await b.close(); srv.close(); process.exit(0);
