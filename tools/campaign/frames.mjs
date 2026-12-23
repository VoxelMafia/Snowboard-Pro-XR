// Long frames on a track: every frame over 50 ms with where the rider was, what the page's own thread worked in it
// (thread time, from a trace), and whether an empty page in a browser of its own stalled in the same moment (then it is the PC).
// node tools/campaign/frames.mjs <dist> <trackId> [--pick] [--for=60] [--query=mountain=1] [--profile] [--menu]
// (--menu: as a visitor does it, the track picked in the menu before the helicopter; --pick: from the free ride, by the menu; --profile: names what a long frame worked in; build with --minify false for real names)
import { serve, launch } from '../loop/browser.mjs';
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.slice(2), '1'] : [a.slice(2, i), a.slice(i + 1)]; }));
const [dist, track] = process.argv.slice(2).filter((a) => !a.startsWith('--')), secs = Number(flags.for ?? 60);
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, (secs + 150) * 1000).unref();
const calm = ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
const srv = serve(dist), b = await launch(calm), e = await launch(calm);
const watch = () => { const L = (window.__gaps = []); let last = 0, js = 0; const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((t) => { const a = performance.now(); cb(t); js += performance.now() - a; });
  const tick = () => { const n = performance.now(), g = window.__game; if (last && n - last > 50) L.push({ at: performance.timeOrigin + n, end: n, gap: n - last, js, s: g ? Math.round(-g.physics.state.position.z) : 0, run: g?.campaign.run ? `${g.campaign.run.phase} ${Math.round((g.campaign.lastS ?? 0) - g.campaign.track.start)} m` : 'free', v: g ? Math.round(g.physics.speed) : 0, built: g?.terrain.syncBuilt }); js = 0; last = n; raf(tick); }; raf(tick); };
const empty = await e.newPage(); await empty.goto('about:blank'); await empty.evaluate(watch);
const p = await b.newPage({ viewport: { width: 1280, height: 720 } }); p.on('pageerror', (x) => console.log('PAGEERR', x.message));
await p.addInitScript(watch);
const cdp = await b.newBrowserCDPSession(), events = []; cdp.on('Tracing.dataCollected', (x) => { for (const v of x.value) if (v.ph === 'X' && v.dur > 3000 || v.name === '__zero' || v.name === 'thread_name') events.push(v); });
await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { recordMode: 'recordUntilFull', traceBufferSizeInKb: 400000, includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8', 'disabled-by-default-v8.gc', 'blink.user_timing'] } });
const pc1 = flags.profile ? await p.context().newCDPSession(p) : null;
if (pc1) { await pc1.send('Profiler.enable'); await pc1.send('Profiler.setSamplingInterval', { interval: 1000 }); await pc1.send('Profiler.start'); }
await p.goto(`http://localhost:${srv.address().port}/?dream=0&unlock&view=third&${flags.menu ? '' : 'menu=0&autopilot&count&'}${flags.pick || flags.menu ? '' : `track=${track}`}&${flags.query ?? ''}`);
await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
const zero = await p.evaluate(() => { performance.mark('__zero'); return performance.now(); });
if (flags.pick || flags.menu) { await p.waitForTimeout(12000); await p.evaluate((id) => { window.__picked = performance.now(); window.__game.campaign.pick(id); }, track); }
if (flags.menu) for (let i = 0; i < 3; i++) { await p.waitForTimeout(3000); await p.keyboard.press('Space'); } // (drop in)
await p.waitForTimeout(secs * 1000);
const r = await p.evaluate(() => ({ gaps: window.__gaps, picked: window.__picked ?? 0, done: window.__game.campaign.run?.phase, now: performance.now() })), idle = await empty.evaluate(() => window.__gaps);
const prof = pc1 ? (await pc1.send('Profiler.stop')).profile : null;
const ended = new Promise((ok) => cdp.once('Tracing.tracingComplete', ok)); await cdp.send('Tracing.end'); await ended; await b.close(); await e.close(); srv.close();
// What the samples between two moments were in: every function with what it called, once per sample.
const nodes = new Map(prof?.nodes.map((n) => [n.id, n]) ?? []), up = new Map(); for (const n of nodes.values()) for (const c of n.children ?? []) up.set(c, n.id);
const worked = (a, c) => { const sum = {}; let t = prof.startTime; prof.samples.forEach((id, i) => { t += prof.timeDeltas[i]; if (t < a || t > c) return; const seen = new Set(); for (let n = id; n; n = up.get(n)) { const f = nodes.get(n).callFrame, k = f.functionName || `line ${f.lineNumber + 1}`; if (!/^\((root|program)\)$/.test(k) && !seen.has(k)) { seen.add(k); sum[k] = (sum[k] ?? 0) + (prof.timeDeltas[i + 1] ?? 0) / 1000; } } });
  return Object.entries(sum).sort((x, y) => y[1] - x[1]).slice(0, 22).map(([k, v]) => `${k} ${Math.round(v)}`).join(' < '); };
const z = events.find((x) => x.name === '__zero'), us = (ms) => z.ts + (ms - zero) * 1000, mine = events.filter((x) => x.ph === 'X' && x.pid === z.pid && x.tid === z.tid);
console.log(`== ${track} ${flags.menu ? 'picked in the menu' : flags.pick ? 'picked in the ride' : 'by link'} ${flags.query ?? ''}: ${r.gaps.length} frames over 50 ms, ends ${r.done}; the empty page had ${idle.length}`);
for (const g of r.gaps) {
  if (g.gap < 80 && !flags.all) continue;
  const a = us(g.end - g.gap), c = us(g.end), over = mine.filter((x) => x.ts < c && x.ts + x.dur > a), tasks = over.filter((x) => /RunTask/.test(x.name));
  const cpu = Math.round(tasks.reduce((n, x) => n + (x.tdur ?? 0), 0) / 1000), gc = Math.round(Math.max(0, ...over.filter((x) => /MajorGC|MinorGC|MarkCompact/.test(x.name)).map((x) => x.dur)) / 1000);
  const tops = {}; for (const x of over) if (!/RunTask|FireAnimationFrame|Commit/.test(x.name)) { const k = x.name + (x.args?.data?.functionName ? `:${x.args.data.functionName}` : ''); tops[k] = Math.max(tops[k] ?? 0, Math.round(x.dur / 1000)); }
  const pc = idle.filter((x) => x.at - x.gap < g.at && x.at > g.at - g.gap).map((x) => Math.round(x.gap));
  console.log(`  ${((g.end - zero) / 1000).toFixed(1)} s${r.picked ? ` (${((g.end - r.picked) / 1000).toFixed(1)} after the pick)` : ''} ${g.run} ${g.v} m/s: ${Math.round(g.gap)} ms, script ${Math.round(g.js)}, thread ${cpu}, gc ${gc}${pc.length ? `, EMPTY PAGE TOO ${pc}` : ''}; ${Object.entries(tops).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  if (prof) console.log(`      ${worked(a, c)}`);
}
