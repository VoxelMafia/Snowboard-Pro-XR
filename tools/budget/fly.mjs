// node tools/budget/fly.mjs <dist> <name> [traceDir]
// Publishing's flight (menu, Fly, 5 s hover, 6 s climb, 3 s climb + forward, 25 s forward, 2 s coast, 6 s down, jump, 12 s ride),
// WITHOUT pictures (a screenshot stalls the page), with the browser's trace and a CPU profile running.
// Prints the worst frame of every part, and for each frame over 50 ms: where, what the riding thread did, what the graphics process did.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const [dist, name, traceDir = ''] = process.argv.slice(2);
setTimeout(() => { console.log(name, 'TIME LIMIT'); process.exit(2); }, 300000);
const srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const bad = []; p.on('pageerror', (e) => bad.push('PAGEERR ' + e.message.slice(0, 200)));
await p.goto(`http://localhost:${srv.address().port}/?dream=0&time=0.3`);
await p.waitForFunction(() => !!window.__game && !document.getElementById('start'), null, { timeout: 120000 }); await p.waitForTimeout(4000);
if (!(await p.evaluate(() => document.body.classList.contains('menu-open')))) { await p.keyboard.press('Enter'); await p.waitForTimeout(3000); }
let traced = true; try { await b.startTracing(p, { categories: ['toplevel', 'gpu', 'gpu.angle', 'disabled-by-default-gpu.service', 'blink.user_timing'] }); } catch (e) { traced = false; console.log(name, 'no trace:', e.message.slice(0, 120)); }
const c = await p.context().newCDPSession(p); await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 500 }); await c.send('Profiler.start');
const at0 = await p.evaluate(() => performance.now());
const cpuNow = () => { let idle = 0, all = 0; for (const k of os.cpus()) { for (const j in k.times) all += k.times[j]; idle += k.times.idle; } return [idle, all]; };
const load = []; let cpuWas = cpuNow(); const tie = Date.now() - at0;
const meter = setInterval(() => { const k = cpuNow(); load.push([Date.now() - tie, 100 * (1 - (k[0] - cpuWas[0]) / Math.max(1, k[1] - cpuWas[1]))]); cpuWas = k; }, 500);
await p.evaluate(() => { const g = window.__game, st = g.physics.state, R = window.__r = { ft: [], big: [], ph: [], t0: performance.now(), sync0: g.terrain.syncBuilt }; let last = R.t0;
  const rings = [g.terrainView, g.farView, g.wholeView];
  const f = () => { const t = performance.now(), d = t - last; last = t; R.ft.push(t, d);
    if (d > 50 && R.big.length < 80) { performance.mark('long#' + R.big.length); R.big.push([t - d, t, g.heliRide.active ? 'heli' : g.flow.state + (st.crashed ? '/down' : ''), Math.round(g.camera.position.y), g.renderer.info.programs.length, rings.map((r) => (r ? r.wanted.size : -1)).join('/'), g.terrain.syncBuilt - R.sync0]); }
    requestAnimationFrame(f); }; requestAnimationFrame(f); });
const ph = (n) => p.evaluate((n) => { window.__r.ph.push([n, performance.now()]); }, n);
await ph('hover'); await p.getByRole('navigation', { name: 'Menu' }).getByText('Fly', { exact: true }).click(); await p.waitForTimeout(5000);
await ph('climb'); await p.keyboard.down('ArrowUp'); await p.waitForTimeout(6000);
await ph('climb+forward'); await p.keyboard.down('KeyW'); await p.waitForTimeout(3000); await p.keyboard.up('ArrowUp');
await ph('forward'); await p.waitForTimeout(25000); await p.keyboard.up('KeyW');
await ph('coast'); await p.waitForTimeout(2000);
await ph('down'); await p.keyboard.down('ArrowDown'); await p.waitForTimeout(6000); await p.keyboard.up('ArrowDown');
await ph('jump+ride'); await p.keyboard.press('Space', { delay: 150 }); await p.waitForTimeout(12000);
const r = await p.evaluate(() => { const R = window.__r, g = window.__game; return { ft: R.ft, big: R.big, ph: R.ph, t0: R.t0, fly: g.heliRide.active, flow: g.flow.state, sync: g.terrain.syncBuilt - R.sync0, heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6) }; });
const { profile } = await c.send('Profiler.stop'); clearInterval(meter);
let buf = null; if (traced) try { buf = await b.stopTracing(); } catch (e) { console.log(name, 'trace lost:', e.message.slice(0, 120)); }
await b.close(); srv.close();

// the parts of the flight
const phaseOf = (t) => { let n = 'before'; for (const [k, at] of r.ph) if (at <= t) n = k; return n; };
const parts = new Map(); let over50 = 0, over100 = 0, worst = 0; const all = [];
for (let i = 0; i < r.ft.length; i += 2) { const t = r.ft[i], d = r.ft[i + 1]; if (t < r.ph[0][1]) continue; const k = phaseOf(t); const q = parts.get(k) ?? { n: 0, worst: 0, o50: 0 }; q.n++; q.worst = Math.max(q.worst, d); if (d > 50) { q.o50++; over50++; } if (d > 100) over100++; worst = Math.max(worst, d); parts.set(k, q); all.push(d); }
all.sort((x, y) => x - y);
console.log(`RUN ${name}: worst ${worst.toFixed(0)} ms, ${over50} frames over 50 ms, ${over100} over 100 ms, median ${all[all.length >> 1].toFixed(1)} ms, ended ${r.fly ? 'still flying' : r.flow}, ground made on the riding thread ${r.sync}, heap ${r.heapMB} MB ${bad.join(' | ')}`);
console.log('  worst frame per part (ms, frames over 50):', [...parts].map(([k, q]) => `${k} ${q.worst.toFixed(0)} (${q.o50})`).join(' | '));
{ const v = load.map((l) => l[1]).sort((x, y) => x - y); if (v.length) console.log(`  whole PC busy (all cores, this browser included): median ${Math.round(v[v.length >> 1])}%, highest ${Math.round(v[v.length - 1])}%`); }
const busyAt = (t) => { let best = null; for (const l of load) if (!best || Math.abs(l[0] - t) < Math.abs(best[0] - t)) best = l; return best ? Math.round(best[1]) : -1; };

// the riding thread inside each long frame
const by = new Map(profile.nodes.map((n) => [n.id, n])), par = new Map(); for (const n of profile.nodes) for (const k of n.children ?? []) par.set(k, n.id);
let tt = profile.startTime / 1000; const base = tt - at0, W = r.big.map(() => new Map()), WS = r.big.map(() => new Map()), C = r.big.map(() => 0);
const nameOf = (n) => n.callFrame.functionName || '(anonymous)';
profile.samples.forEach((id, i) => { const dt = profile.timeDeltas[i] / 1000; tt += dt; const nm = nameOf(by.get(id)); if (nm === '(idle)') return;
  const wi = r.big.findIndex(([a, z]) => tt - base > a && tt - base < z); if (wi < 0) return; C[wi] += dt; WS[wi].set(nm, (WS[wi].get(nm) ?? 0) + dt);
  const seen = new Set(); for (let k = id; k !== undefined; k = par.get(k)) seen.add(nameOf(by.get(k))); for (const s of seen) W[wi].set(s, (W[wi].get(s) ?? 0) + dt); });
const skip = /^\(root\)|^\(program\)$|^$/, top = (m, n) => [...m].filter(([k]) => !skip.test(k)).sort((a, z) => z[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(', ');

// the graphics process inside each long frame
let spans = [], marks = new Map(), proc = new Map(), thread = new Map();
if (buf) try { const ev = JSON.parse(buf.toString('utf8')).traceEvents, open = new Map();
  for (const e of ev) { if (e.ph === 'M') { if (e.name === 'process_name') proc.set(e.pid, e.args.name); if (e.name === 'thread_name') thread.set(e.pid + '/' + e.tid, e.args.name); }
    else if (e.ph === 'X') { if (e.dur > 8000) spans.push(e); }
    else if (e.ph === 'B') { const k = e.pid + '/' + e.tid; if (!open.has(k)) open.set(k, []); open.get(k).push(e); }
    else if (e.ph === 'E') { const s = open.get(e.pid + '/' + e.tid)?.pop(); if (s && e.ts - s.ts > 8000) spans.push({ ...s, dur: e.ts - s.ts }); }
    if (typeof e.name === 'string' && e.name.startsWith('long#') && !marks.has(e.name)) marks.set(e.name, e.ts); }
  console.log(`  trace ${(buf.length / 1e6).toFixed(0)} MB, ${spans.length} events over 8 ms, ${marks.size} marks`);
} catch (e) { console.log('  trace not readable:', e.message.slice(0, 120)); }
const whereOf = (e) => `${proc.get(e.pid) ?? e.pid}/${thread.get(e.pid + '/' + e.tid) ?? e.tid}`;
const order = r.big.map((g, i) => i).sort((x, y) => (r.big[y][1] - r.big[y][0]) - (r.big[x][1] - r.big[x][0]));
for (const i of order.slice(0, 10)) { const [a, z, state, y, programs, wanted, sync] = r.big[i], ms = z - a;
  console.log(`  long frame ${ms.toFixed(0)} ms in "${phaseOf(z)}" ${((z - r.ph[0][1]) / 1000).toFixed(1)} s after the start (${state}, camera height ${y}, ${programs} programs, tiles waiting ${wanted}, ground made on the riding thread so far ${sync}, whole PC ${busyAt(z)}% busy)`);
  console.log(`    riding thread worked ${C[i].toFixed(0)} ms:`, top(W[i], 14), '| itself:', top(WS[i], 6));
  const ts = marks.get('long#' + i); if (ts === undefined) continue; const A = ts - ms * 1000, seen = new Map();
  for (const s of spans) { if (s.ts > ts || s.ts + s.dur < A) continue; const k = `${whereOf(s)}: ${s.name}`, part = (Math.min(ts, s.ts + s.dur) - Math.max(A, s.ts)) / 1000; if (part > 8) seen.set(k, Math.max(seen.get(k) ?? 0, part)); }
  const rows = [...seen].sort((u, v) => v[1] - u[1]), gpu = rows.filter(([k]) => /GPU/i.test(k)).slice(0, 10), other = rows.filter(([k]) => !/GPU/i.test(k)).slice(0, 6);
  console.log('    graphics process:', gpu.map(([k, v]) => `${k.replace(/^.*?\//, '')} ${v.toFixed(0)}`).join(' | ') || 'nothing over 8 ms');
  console.log('    elsewhere:', other.map(([k, v]) => `${k} ${v.toFixed(0)}`).join(' | ') || 'nothing over 8 ms'); }
if (buf && traceDir && worst > 150) { fs.mkdirSync(traceDir, { recursive: true }); fs.writeFileSync(path.join(traceDir, name + '.json'), buf); }
process.exit(0);
