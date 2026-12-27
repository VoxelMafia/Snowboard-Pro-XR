// node tools/loop/own.mjs <dist> [--until="snow asked"] [--runs=3] [--top=40] [--query=...]
// What the page itself is busy with from opening it until a mark of the start: each line of the main script that takes over 5 ms,
// with all it calls, and the functions that take most on their own (middle of the runs, a new browser each).
// Build with: vite build --base ./ --minify false (else the names are gone).
import fs from 'node:fs'; import path from 'node:path';
import { serve, launch } from './browser.mjs';
const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), dist = process.argv.slice(2).find((a) => !a.startsWith('--'));
const flag = (k, d) => flags.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d, until = `start: ${flag('until', 'snow asked')}`;
const srv = serve(dist), runs = [];
for (let n = 0; n < +flag('runs', 3); n++) {
  const b = await launch(), p = await b.newPage({ viewport: { width: 1920, height: 1080 } }), c = await p.context().newCDPSession(p);
  await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 500 }); await c.send('Profiler.start');
  await p.goto(`http://localhost:${srv.address().port}/?${flag('query', '')}`, { waitUntil: 'commit' });
  await p.waitForFunction((mark) => performance.getEntriesByName(mark).length, until, { timeout: 90000, polling: 50 });
  const { profile } = await c.send('Profiler.stop'), marks = await p.evaluate(() => ({ at: performance.now(), marks: performance.getEntriesByType('mark').map((m) => [m.name, m.startTime]), loaded: performance.getEntriesByType('resource').map((r) => [r.name.split('/').at(-1), r.startTime, r.responseEnd]) }));
  await b.close();
  runs.push({ profile, ...marks });
}
srv.close();
const lines = new Map(), own = new Map(), add = (map, k, n, ms) => { if (!map.has(k)) map.set(k, []); const l = map.get(k); l[n] = (l[n] ?? 0) + ms; };
runs.forEach(({ profile, at, marks }, n) => {
  const nodes = new Map(profile.nodes.map((x) => [x.id, x])), up = new Map();
  for (const x of profile.nodes) for (const k of x.children ?? []) up.set(k, x.id);
  // (the profile's clock against the page's: it ends a moment after the page was asked, near enough for a cut at the mark)
  const end = marks.find(([m]) => m === until)[1], shift = profile.endTime / 1000 - at;
  let t = profile.startTime / 1000;
  profile.samples.forEach((id, i) => {
    t += profile.timeDeltas[i] / 1000;
    if (t - shift > end || t - shift < 0) return;
    const ms = (profile.timeDeltas[i + 1] ?? 0) / 1000, f = nodes.get(id).callFrame, file = path.basename(f.url).replace(/-[\w-]{8}\.js$/, '');
    add(own, `${f.functionName || '(top of the file)'} ${file}:${f.lineNumber + 1}`, n, ms);
    // the first call out of the script's own top level
    let k = id, below = null;
    while (up.has(k)) { const o = nodes.get(up.get(k)); if (o.callFrame.functionName === '' && /^http/.test(o.callFrame.url) && !up.get(up.get(up.get(k)))) break; below = k; k = up.get(k); }
    const top = nodes.get(k).callFrame;
    add(lines, up.has(k) ? `${top.functionName || '(top of the file)'} ${path.basename(top.url)}:${top.lineNumber + 1}` : `${nodes.get(below ?? id).callFrame.functionName || '(top of the file)'}`, n, ms);
  });
  console.log(`run ${n + 1}: "${until}" at ${end.toFixed(0)} ms`);
});
const middle = (l) => { const v = Array.from(runs, (_, n) => l[n] ?? 0).sort((a, b) => a - b); return v[v.length >> 1]; };
for (const [title, map] of [['called from the top of a file', lines], ['on its own', own]]) {
  console.log(`\n${title}, ms:`);
  for (const [k, ms] of [...map].map(([k, l]) => [k, middle(l)]).sort((a, b) => b[1] - a[1]).slice(0, +flag('top', 40)).filter((x) => x[1] > 5)) console.log(`${ms.toFixed(0).padStart(6)}  ${k}`);
}
