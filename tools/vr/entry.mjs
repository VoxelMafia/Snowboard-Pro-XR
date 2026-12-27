// node tools/vr/entry.mjs <starts> <name=dist> [<name=dist> ...] [--query=...] [--card]
// The jolt as a rider enters the headset: each build opened <starts> times by turns in a fresh profile, in the emulated
// headset, "VR, left foot forward" pressed, 12 s watched. For each start the longest gap between two pictures, when it
// falls, and what the page did in it: its own functions, calls to the graphics driver that kept it waiting, shaders made.
// Without a graphics card drawing itself is left out (--card draws all the same).
import { CARD, launch, serve } from '../loop/browser.mjs';
const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), [starts, ...builds] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const query = flags.find((a) => a.startsWith('--query='))?.slice(8) ?? 'dream=0&screensaver=0&view=first&emulate=1&seated=1&vrride=full&quality=quest', draws = CARD || flags.includes('--card');
const all = builds.map((b) => ({ name: b.slice(0, b.indexOf('=')), srv: serve(b.slice(b.indexOf('=') + 1)), longest: [] }));
const name = (n) => `${n.callFrame.functionName || '(anon)'}:${n.callFrame.lineNumber + 1}:${n.callFrame.columnNumber + 1}`;
for (let n = 0; n < +starts; n++) for (const one of n % 2 ? [...all].reverse() : all) {
  const b = await launch(), p = await b.newPage({ viewport: { width: 1100, height: 620 } }), c = await p.context().newCDPSession(p);
  p.on('pageerror', (e) => console.log(one.name, 'page error:', e.message));
  await p.addInitScript((draws) => {
    const P = WebGL2RenderingContext.prototype, C = window.__calls = [];
    for (const f of ['linkProgram', 'getProgramInfoLog', 'getShaderInfoLog', 'getProgramParameter', 'getParameter', 'getError', 'readPixels', 'checkFramebufferStatus', 'bufferData', 'bufferSubData', 'texImage2D', 'texSubImage2D', 'texImage3D', 'texStorage2D', 'texStorage3D', 'generateMipmap', 'drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements']) {
      const o = P[f], draw = f.startsWith('draw');
      P[f] = function (...a) {
        if (draw && !draws) return undefined;
        const t = performance.now(), r = o.apply(this, a), ms = performance.now() - t;
        if (f === 'linkProgram') { const s = this.getShaderSource(this.getAttachedShaders(a[0])[1]); C.push([t, `shader made ${(s.match(/SHADER_NAME (.*)/) ?? [])[1] ?? '?'} ${s.length} long`, ms]); } else if (ms > 2) C.push([t, f, ms]);
        return r;
      };
    }
  }, draws);
  await p.goto(`http://localhost:${one.srv.address().port}/?${query}`);
  await p.waitForFunction(() => window.__game && performance.getEntriesByName('start: live').length && [...document.querySelectorAll('button')].some((x) => /left foot forward/.test(x.textContent) && !x.disabled), null, { timeout: 120000, polling: 100 });
  await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 500 }); await c.send('Profiler.start');
  await p.evaluate(() => {
    const F = window.__frames = [], x = window.__game.xr, o = x.frame.bind(x);
    x.frame = (...a) => { F.push(performance.now()); return o(...a); };
    window.__in = performance.now();
    [...document.querySelectorAll('button')].find((b) => /left foot forward/.test(b.textContent)).click();
  });
  // (the profiler's clock and the page's are set against each other by a function of a known moment)
  await p.evaluate(() => { const t = performance.now(); window.__mark = t; (function clockMark() { while (performance.now() < t + 5); })(); });
  await p.waitForTimeout(12000);
  const { profile } = await c.send('Profiler.stop'), r = await p.evaluate(() => ({ frames: window.__frames, calls: window.__calls, at: window.__in, mark: window.__mark, live: performance.getEntriesByName('start: live')[0].startTime }));
  const by = new Map(profile.nodes.map((x) => [x.id, x])), up = new Map(); for (const x of profile.nodes) for (const k of x.children ?? []) up.set(k, x.id);
  const when = []; let t = profile.startTime; profile.samples.forEach((s, i) => { t += profile.timeDeltas[i]; when.push([t / 1000, s, (profile.timeDeltas[i + 1] ?? 0) / 1000]); });
  const zero = (when.find(([, s]) => by.get(s).callFrame.functionName === 'clockMark')?.[0] ?? NaN) - r.mark;
  const gaps = r.frames.slice(1).map((f, i) => [f - r.frames[i], r.frames[i], i + 1]).sort((x, y) => y[0] - x[0]);
  one.longest.push(Math.round(gaps[0][0]));
  console.log(`\n${one.name}: live after ${Math.round(r.live)} ms, pressed at ${Math.round(r.at)}, first picture ${Math.round(r.frames[0] - r.at)} ms later. Longest gaps: ${gaps.slice(0, 6).map(([d, f, i]) => `${Math.round(d)} (after picture ${i}, ${Math.round(f - r.at)} ms)`).join(', ')}`);
  console.log(`  shaders made after it was pressed: ${r.calls.filter((x) => x[1].startsWith('shader made') && x[0] > r.at).map((x) => `${x[1].slice(12)} at ${Math.round(x[0] - r.at)}`).join(', ') || 'none'}`);
  for (const [d, from] of gaps.slice(0, 2)) {
    const total = {}, own = {};
    for (const [at, s, ms] of when) {
      if (at - zero < from || at - zero > from + d) continue;
      own[name(by.get(s))] = (own[name(by.get(s))] ?? 0) + ms;
      const seen = new Set(); for (let q = s; q; q = up.get(q)) { const k = name(by.get(q)); if (!seen.has(k)) { seen.add(k); total[k] = (total[k] ?? 0) + ms; } }
    }
    const top = (o, k) => Object.entries(o).sort((x, y) => y[1] - x[1]).filter((x) => x[1] >= 3).slice(0, k).map(([f, ms]) => `${ms.toFixed(0)} ${f}`).join(' | ');
    console.log(`  ${Math.round(d)} ms, itself: ${top(own, 12)}\n    with what it called: ${top(total, 45)}\n    driver: ${r.calls.filter((x) => x[0] >= from - 1 && x[0] <= from + d).map((x) => `${x[1]} ${x[2].toFixed(0)}`).join(', ')}`);
  }
  await b.close();
}
console.log('');
for (const one of all) { console.log(one.name.padEnd(12), 'longest gap of each start, ms:', one.longest.join(' ')); one.srv.close(); }
