// node tools/loop/trace.mjs <name=dist> [<name=dist> ...] [--from=-500] [--to=2000] [--at=live] [--query=...] [--size=1920x1080] [--later]
// What the browser and its graphics process are busy with round a mark of the start ("start: live"): one first visit with every shader
// new, recorded by the browser itself. For each thread the time it worked in that window, and what took it longest there.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { serve, visit } from './browser.mjs';
const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), builds = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (k, d) => flags.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d, [width, height] = flag('size', '1920x1080').split('x').map(Number);
const from = +flag('from', -500), to = +flag('to', 2000), at = flag('at', 'live');
for (const build of builds) {
  const name = build.slice(0, build.indexOf('=')), srv = serve(build.slice(build.indexOf('=') + 1)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-'));
  const url = `http://localhost:${srv.address().port}/?${flag('query', '')}`, live = (p) => p.waitForFunction(() => performance.getEntriesByName('start: live').length, null, { timeout: 90000, polling: 100 });
  if (flags.includes('--later')) { const c = await visit(dir, { width, height }), p = await c.newPage(); await p.goto(url); await live(p); await p.waitForTimeout(8000); await c.close(); }
  const c = await visit(dir, { width, height }), p = await c.newPage(), s = await c.browser().newBrowserCDPSession();
  // (the graphics driver keeps compiled shaders of its own on disk: a number of this run's in every shader makes them all new)
  if (!flags.includes('--later')) await p.addInitScript((mark) => {
    const P = WebGL2RenderingContext.prototype, src = P.shaderSource;
    P.shaderSource = function (sh, text) {
      const end = text.lastIndexOf('}'), vert = this.getShaderParameter(sh, this.SHADER_TYPE) === this.VERTEX_SHADER;
      src.call(this, sh, text.slice(0, end) + (vert ? `\nif (gl_Position.x == ${mark}) gl_Position.y += 1.0;\n` : `\nif (gl_FragCoord.x == -${mark}) discard;\n`) + text.slice(end));
    };
  }, (1e4 + Math.random() * 1e6).toFixed(3));
  const events = []; s.on('Tracing.dataCollected', (d) => { for (const e of d.value) events.push(e); });
  await s.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { recordMode: 'recordAsMuchAsPossible', includedCategories: ['toplevel', 'gpu', 'gpu.angle', 'cc', 'viz', 'blink.user_timing', 'devtools.timeline', 'disabled-by-default-gpu.service', 'disabled-by-default-gpu.angle'] } });
  await p.goto(url); await live(p); await p.waitForTimeout(to + 500);
  const all = new Promise((done) => s.once('Tracing.tracingComplete', done)); await s.send('Tracing.end'); await all; await c.close(); srv.close(); fs.rmSync(dir, { recursive: true, force: true });
  const zero = events.find((e) => e.name === `start: ${at}`)?.ts, threads = new Map(events.filter((e) => e.name === 'thread_name').map((e) => [`${e.pid} ${e.tid}`, e.args.name]));
  if (!zero) { console.log(name, `no mark "start: ${at}"`); continue; }
  console.log(`\n${name}: from ${from} to ${to} ms round "start: ${at}" (${events.length} events)`);
  for (const e of events.filter((x) => x.name.startsWith('start: ') && x.cat.includes('user_timing')).sort((a, b) => a.ts - b.ts)) console.log(`  ${((e.ts - zero) / 1000).toFixed(0).padStart(6)} ${e.name}`);
  // (some are told by a begin and an end)
  const open = new Map(), slices = [];
  for (const e of events.sort((a, b) => a.ts - b.ts)) {
    const k = `${e.pid} ${e.tid}`;
    if (e.ph === 'X') slices.push({ k, name: e.name, t: (e.ts - zero) / 1000, d: (e.dur ?? 0) / 1000 });
    else if (e.ph === 'B') { if (!open.has(k)) open.set(k, []); open.get(k).push(e); } else if (e.ph === 'E') { const b = open.get(k)?.pop(); if (b) slices.push({ k, name: b.name, t: (b.ts - zero) / 1000, d: (e.ts - b.ts) / 1000 }); }
  }
  // (how evenly pictures reach the screen: the loading screen moves without the page, but not without the graphics process)
  const swaps = slices.filter((x) => x.name === 'Display::DrawAndSwap').map((x) => x.t).sort((a, b) => a - b);
  for (const [span, a, b] of [['while loading', swaps[0], 0], ['the 2 s after', 0, 2000]]) {
    const gaps = swaps.map((t, i) => [t, (swaps[i + 1] ?? t) - t]).filter(([t, d]) => t >= a && t < b && d > 50);
    console.log(`  no new picture for over 50 ms, ${span}: ${gaps.reduce((sum, [, d]) => sum + d, 0).toFixed(0)} ms in ${gaps.length}, longest ${Math.max(0, ...gaps.map(([, d]) => d)).toFixed(0)}: ${gaps.map(([t, d]) => `${t.toFixed(0)}+${d.toFixed(0)}`).join(' ')}`);
  }
  const byThread = Map.groupBy(slices.filter((x) => x.t + x.d > from && x.t < to), (x) => x.k);
  const busy = [...byThread].map(([k, l]) => { let end = from, sum = 0; for (const x of l.sort((a, b) => a.t - b.t || b.d - a.d)) { const a = Math.max(end, x.t), b = Math.min(to, x.t + x.d); if (b > a) { sum += b - a; end = b; } } return { k, l, sum }; }).filter((x) => x.sum > 100).sort((a, b) => b.sum - a.sum).slice(0, 8);
  for (const { k, l, sum } of busy) {
    console.log(`  ${threads.get(k) ?? k}: ${sum.toFixed(0)} ms at work`);
    // (each thing's own time, without what it called meanwhile; the way down to it behind it)
    const stack = [];
    for (const x of l) { while (stack.length && stack.at(-1).t + stack.at(-1).d <= x.t) stack.pop(); x.own = x.d; x.way = stack.slice(-3).map((y) => y.name).reverse().join(' < '); if (stack.length) stack.at(-1).own -= x.d; stack.push(x); }
    const names = [...Map.groupBy(l, (x) => x.name)].map(([n, x]) => [n, x.length, x.reduce((a, y) => a + y.own, 0), Math.max(...x.map((y) => y.own))]).sort((a, b) => b[2] - a[2]).slice(0, 10);
    for (const [n, count, d, most] of names.filter((x) => x[2] > 10)) console.log(`      ${d.toFixed(0).padStart(6)} ms in ${String(count).padStart(5)}, longest ${most.toFixed(0).padStart(5)}  ${n}`);
    for (const x of l.filter((y) => y.own > 40).sort((a, b) => a.t - b.t).slice(0, 25)) console.log(`      at ${x.t.toFixed(0).padStart(5)} + ${x.own.toFixed(0).padStart(5)}  ${x.name} < ${x.way}`);
  }
}
