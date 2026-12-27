// node tools/budget/sections.mjs <dist> "<query>" [secs]
// Sections laid out on the riding thread in the middle of a ride (each one stalls it for tens of milliseconds): which
// one, where the rider was, how long it took, whether it had been there before and was thrown away, how many are
// kept, and who asked (the first names on the stack). The mountain thread should have sent every one of them first.
import { serve, launch } from '../loop/browser.mjs';
const [dist, q = '', secs = '90'] = process.argv.slice(2);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, (+secs + 240) * 1000);
const srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on('pageerror', (e) => console.log('PAGEERR', e.message.slice(0, 300)));
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&view=third&autopilot&avy=1&car=1&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
await p.waitForTimeout(15000);
const r = await p.evaluate(async (secs) => {
  const g = window.__game, f = g.features, st = g.physics.state, loc = [0, 0], rows = [], had = new Set(), t0 = performance.now(); let sWas = 0, sent = 0, depth = 0;
  const where = () => { try { g.spline.project(st.position.x, st.position.z, sWas, loc); sWas = Math.max(0, loc[0]); return [Math.round(loc[0]), Math.round(loc[1])]; } catch { return [0, 0]; } };
  const key = (k, b2) => k + '/' + b2;
  const adopt = f.adoptSection.bind(f); f.adoptSection = (k, b2, ...a) => { sent++; had.add(key(k, b2)); return adopt(k, b2, ...a); };
  const section = f.section.bind(f);
  f.section = (k, b2) => {
    if (k < 1 || f.sectionReady(k, b2)) { had.add(key(k, b2)); return section(k, b2); }
    const t = performance.now(), again = had.has(key(k, b2)), outer = depth === 0; depth++;
    try { return section(k, b2); } finally { depth--; had.add(key(k, b2));
      if (outer && rows.length < 60) { const [s, l] = where(); rows.push({ at: +((t - t0) / 1000).toFixed(1), k, b: b2, s, l, sk: Math.floor(s / f.sectionLength), sb: f.bandOf(l), ms: +(performance.now() - t).toFixed(1), again, kept: f.cache?.size ?? -1, who: (new Error().stack ?? '').split('\n').slice(2, 9).map((x) => x.trim().replace(/^at /, '').replace(/ \(.*$/, '')).join(' < ') }); } }
  };
  await new Promise((ok) => setTimeout(ok, secs * 1000));
  return { rows, sent, kept: f.cache?.size ?? -1, end: where() };
}, +secs);
console.log(`${dist} ${q}: ${r.rows.length} sections laid out on the riding thread in ${secs} s, ${r.sent} sent by the mountain thread, ${r.kept} kept, rider ended at s ${r.end[0]} l ${r.end[1]}`);
for (const x of r.rows) console.log(`  ${x.at} s: section ${x.k}/${x.b} in ${x.ms} ms${x.again ? ', had been there before' : ''}; rider at s ${x.s} l ${x.l} (section ${x.sk}/${x.sb}), ${x.kept} kept; asked by ${x.who}`);
await b.close(); srv.close(); process.exit(0);
