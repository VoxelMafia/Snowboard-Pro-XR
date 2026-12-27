// node tools/budget/trace.mjs <dist> "<query>" [secs] [out.json]
// What the graphics process does during a long frame: an autopilot ride with the browser's own trace running
// (tasks of every process, GPU and ANGLE events). Each frame over 50 ms leaves a mark in the trace; for the longest ones
// the script prints the longest events of the graphics process and of the riding thread inside that frame.
import fs from 'node:fs'; import { serve, launch } from '../loop/browser.mjs';
const [dist, q = '', secs = '60', out = '.tmp/trace.json'] = process.argv.slice(2);
const srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
const bad = []; p.on('pageerror', (e) => bad.push('PAGEERR ' + e.message));
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&view=third&autopilot&avy=1&car=1&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
await p.waitForTimeout(15000);
await b.startTracing(p, { categories: ['toplevel', 'gpu', 'gpu.angle', 'disabled-by-default-gpu.service', 'blink.user_timing'] });
const r = await p.evaluate(async (secs) => {
  const g = window.__game, st = g.physics.state, p0 = st.position.clone(); let last = performance.now(), t0 = last, n = 0, over = 0, max = 0; const loc = [0, 0]; let sWas = 0; const where = () => { try { g.spline.project(st.position.x, st.position.z, sWas, loc); sWas = Math.max(0, loc[0]); return `s ${Math.round(loc[0])} l ${Math.round(loc[1])}`; } catch { return '?'; } };
  await new Promise((done) => { const f = () => { const t = performance.now(), d = t - last; last = t; n++; if (d > max) max = d;
    if (d > 50) { over++; performance.mark(`long ${Math.round(d)} ms at ${((t - t0) / 1000).toFixed(1)} s, ${where()}, ${g.flow.state}${st.crashed ? '/down' : ''}, ${g.renderer.info.programs.length} programs`); }
    if (t - t0 > secs * 1000) done(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  return { frames: n, over50: over, max: Math.round(max), syncBuilt: g.terrain.syncBuilt };
}, +secs);
const buf = await b.stopTracing(); fs.writeFileSync(out, buf);
await b.close(); srv.close();
console.log(`${dist} ${q}`, JSON.stringify(r), `trace ${(buf.length / 1e6).toFixed(0)} MB`, bad.join(' | '));
const ev = JSON.parse(buf.toString('utf8')).traceEvents, proc = new Map(), thread = new Map();
for (const e of ev) if (e.ph === 'M') { if (e.name === 'process_name') proc.set(e.pid, e.args.name); if (e.name === 'thread_name') thread.set(e.pid + '/' + e.tid, e.args.name); }
// (begin/end pairs made into spans like the complete events)
const spans = [], open = new Map();
for (const e of ev) {
  if (e.ph === 'X') spans.push(e);
  else if (e.ph === 'B') { const k = e.pid + '/' + e.tid; if (!open.has(k)) open.set(k, []); open.get(k).push(e); }
  else if (e.ph === 'E') { const s = open.get(e.pid + '/' + e.tid)?.pop(); if (s) spans.push({ ...s, ph: 'X', dur: e.ts - s.ts }); }
}
const marks = ev.filter((e) => e.cat && e.cat.includes('blink.user_timing') && typeof e.name === 'string' && e.name.startsWith('long ')).map((e) => ({ name: e.name, ts: e.ts, ms: +e.name.split(' ')[1] })).sort((a, c) => c.ms - a.ms);
const where = (e) => `${proc.get(e.pid) ?? e.pid}/${thread.get(e.pid + '/' + e.tid) ?? e.tid}`;
for (const m of marks.slice(0, 12)) {
  const a = m.ts - m.ms * 1000, z = m.ts, seen = new Map();
  for (const s of spans) { if (!(s.dur > 15000) || s.ts > z || s.ts + s.dur < a) continue; const k = `${where(s)}: ${s.name}`; const part = (Math.min(z, s.ts + s.dur) - Math.max(a, s.ts)) / 1000; seen.set(k, Math.max(seen.get(k) ?? 0, part)); }
  console.log(`  ${m.name}`);
  const rows = [...seen].sort((x, y) => y[1] - x[1]); const gpu = rows.filter(([k]) => /GPU/i.test(k)).slice(0, 10), other = rows.filter(([k]) => !/GPU/i.test(k)).slice(0, 6);
  console.log('    graphics process:', gpu.map(([k, v]) => `${k.replace(/^.*?\//, '')} ${v.toFixed(0)}`).join(' | ') || 'nothing over 15 ms');
  console.log('    elsewhere:', other.map(([k, v]) => `${k} ${v.toFixed(0)}`).join(' | ') || 'nothing over 15 ms');
}
process.exit(0);
