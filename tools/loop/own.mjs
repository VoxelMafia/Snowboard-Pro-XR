// node tools/loop/own.mjs <dist> [--until="snow asked"] [--runs=3] [--top=40] [--in=makeScenery] [--idle | --later] [--query=...]
// What the page itself is busy with from opening it until a mark of the start: each line of the main script that takes over 5 ms,
// with all it calls, and the functions that take most on their own (middle of the runs, a new browser each).
// --in: how a function's time falls to those it calls, down to 15 ms, over the whole recording (last run).
// --idle: the browser has stood open at an empty page for 5 s first, as a player's has (else its graphics process starts up meanwhile).
// --later: a visit after two others, in a new browser each: compiled code and most shaders are there.
// Build with: vite build --base ./ --minify false (else the names are gone).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { serve, launch, visit } from './browser.mjs';
const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), dist = process.argv.slice(2).find((a) => !a.startsWith('--'));
const flag = (k, d) => flags.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d, until = `start: ${flag('until', 'snow asked')}`;
const srv = serve(dist), runs = [];
for (let n = 0; n < +flag('runs', 3); n++) {
  const viewport = { width: 1920, height: 1080 }, later = flags.includes('--later'), dir = later ? fs.mkdtempSync(path.join(os.tmpdir(), 'own-')) : '';
  if (later) for (let k = 0; k < 2; k++) {
    const b = await visit(dir, viewport), p = await b.newPage();
    await p.goto(`http://localhost:${srv.address().port}/?${flag('query', '')}`); await p.waitForFunction(() => performance.getEntriesByName('start: live').length, null, { timeout: 90000, polling: 100 }); await p.waitForTimeout(8000);
    await b.close();
  }
  const b = later ? await visit(dir, viewport) : await launch(), p = await b.newPage(later ? {} : { viewport }), c = await p.context().newCDPSession(p);
  if (flags.includes('--idle')) { await p.route('**/none', (x) => x.fulfill({ contentType: 'text/html', body: '<p>nothing' })); await p.goto(`http://localhost:${srv.address().port}/none`); await p.waitForTimeout(5000); }
  // (a few ms under a name of their own: where the page's clock stands in the profile)
  await p.addInitScript(() => { window.__zero = performance.now(); (function zeroHere() { while (performance.now() < window.__zero + 4); })(); });
  await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 500 }); await c.send('Profiler.start');
  await p.goto(`http://localhost:${srv.address().port}/?${flag('query', '')}`, { waitUntil: 'commit' });
  await p.waitForFunction((mark) => performance.getEntriesByName(mark).length, until, { timeout: 90000, polling: 50 });
  const { profile } = await c.send('Profiler.stop'), marks = await p.evaluate(() => ({ zero: window.__zero, marks: performance.getEntriesByType('mark').map((m) => [m.name, m.startTime]) }));
  await b.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true });
  runs.push({ profile, ...marks });
}
srv.close();
const lines = new Map(), at = new Map(), own = new Map(), add = (map, k, n, ms) => { if (!map.has(k)) map.set(k, []); const l = map.get(k); l[n] = (l[n] ?? 0) + ms; };
runs.forEach(({ profile, zero, marks }, n) => {
  const nodes = new Map(profile.nodes.map((x) => [x.id, x])), up = new Map();
  for (const x of profile.nodes) for (const k of x.children ?? []) up.set(k, x.id);
  const end = marks.find(([m]) => m === until)[1], zeros = new Set(profile.nodes.filter((x) => x.callFrame.functionName === 'zeroHere').map((x) => x.id));
  const first = profile.samples.findIndex((id) => zeros.has(id)), shift = (profile.startTime + profile.timeDeltas.slice(0, first + 1).reduce((a, x) => a + x, 0)) / 1000 - zero;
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
  // (which line of a file's top level took it, where no function did; over the whole recording)
  for (const x of profile.nodes) if (x.callFrame.functionName === '' && /^http/.test(x.callFrame.url)) {
    const file = path.basename(x.callFrame.url), text = fs.existsSync(path.join(dist, 'assets', file)) ? fs.readFileSync(path.join(dist, 'assets', file), 'utf8').split('\n') : [];
    const tick = (profile.endTime - profile.startTime) / 1000 / profile.samples.length;
    for (const { line, ticks } of x.positionTicks ?? []) add(at, `${file}:${line}  ${(text[line - 1] ?? '').trim().slice(0, 110)}`, n, ticks * tick);
  }
  console.log(`run ${n + 1}: "${until}" at ${end.toFixed(0)} ms`);
});
const middle = (l) => { const v = Array.from(runs, (_, n) => l[n] ?? 0).sort((a, b) => a - b); return v[v.length >> 1]; };
for (const [title, map] of [['called from the top of a file', lines], ['on its own', own], ['on its own, line of the top of a file', at]]) {
  console.log(`\n${title}, ms:`);
  for (const [k, ms] of [...map].map(([k, l]) => [k, middle(l)]).sort((a, b) => b[1] - a[1]).slice(0, +flag('top', 40)).filter((x) => x[1] > 5)) console.log(`${ms.toFixed(0).padStart(6)}  ${k}`);
}

if (flag('in', '')) {
  const { profile } = runs.at(-1), nodes = new Map(profile.nodes.map((x) => [x.id, x])), took = new Map();
  profile.samples.forEach((id, i) => took.set(id, (took.get(id) ?? 0) + (profile.timeDeltas[i + 1] ?? 0) / 1000));
  const all = (x) => (x.all ??= (took.get(x.id) ?? 0) + (x.children ?? []).reduce((sum, k) => sum + all(nodes.get(k)), 0));
  const tell = (same, deep) => {
    const ms = same.reduce((sum, x) => sum + all(x), 0), f = same[0].callFrame;
    if (ms < 15 || deep > 9) return;
    console.log(`${ms.toFixed(0).padStart(6)}  ${'  '.repeat(deep)}${f.functionName || '(no name)'} :${f.lineNumber + 1}`);
    const below = Map.groupBy(same.flatMap((x) => (x.children ?? []).map((k) => nodes.get(k))), (x) => `${x.callFrame.functionName}:${x.callFrame.lineNumber}:${x.callFrame.columnNumber}`);
    for (const l of [...below.values()].sort((a, b) => b.reduce((n, x) => n + all(x), 0) - a.reduce((n, x) => n + all(x), 0))) tell(l, deep + 1);
  };
  console.log(`\n${flag('in', '')} and what it calls, ms:`);
  tell(profile.nodes.filter((x) => x.callFrame.functionName === flag('in', '')), 0);
}
