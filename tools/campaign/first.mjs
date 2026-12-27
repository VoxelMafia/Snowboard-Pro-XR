// How long a fresh start waits for the mountain: when the snow under the rider, the whole near ring and the sections (kickers, ice walls) are there.
// node tools/campaign/first.mjs <query> <dist> [<dist> ...] [--rounds=3] [--jobs=40]   (the versions take turns; seconds from the first job a mountain thread gets)
import { serve, launch } from '../loop/browser.mjs';
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('='))), [query, ...dists] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, 900000).unref();
const all = dists.map(() => []);
for (let r = 0; r < Number(flags.rounds ?? 3); r++) for (let v = 0; v < dists.length; v++) {
  const srv = serve(dists[v]), b = await launch(), p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  await p.addInitScript(() => {
    // (the first mountain thread is the near ring's: its jobs in order, sent and answered at)
    const W = window.Worker, at = () => +((performance.now() - (window.__t0 ??= performance.now())) / 1000).toFixed(2), open = []; window.__jobs = []; let lead = null;
    window.Worker = class extends W {
      postMessage(m, t) {
        if (m && 'seed' in m && !lead) { lead = this; this.addEventListener('message', () => { const j = open.shift(); if (j) j.push(at()); }); }
        else if (lead === this) { const j = [m.section ? `section ${m.k}/${m.b}` : `${m.tile ? 'tile' : 'ground'} ${m.index}/${m.li}`, at()]; open.push(j); window.__jobs.push(j); }
        at(); super.postMessage(m, t);
      }
    };
    // (by a clock, not by frames: behind the start picture there are hardly any)
    const e = (window.__e = {}), loc = new Float64Array(2); let begun = false;
    setInterval(() => {
      const g = window.__game; if (!g || window.__t0 === undefined) return;
      const now = +((performance.now() - window.__t0) / 1000).toFixed(2), tv = g.terrainView, f = g.features, q = g.physics.state.position;
      g.spline.project(q.x, q.z, window.__s ?? g.physics.state.s ?? -q.z, loc); const [s, l] = loc; window.__s = s;
      e.at ??= `${s | 0}/${l | 0}`; if (tv.drawnAt(s, l)) e.under ??= now; if (tv.wanted.size > 0) begun = true; else if (begun) e.ring ??= now; if (g.renderer.info.render.frame > 0 && document.getElementById('start') === null) e.shown ??= now;
      const k = Math.floor(s / f.sectionLength), b = f.bandOf(l); let n = 0; for (let i = -1; i <= 3; i++) for (let j = -1; j <= 1; j++) if (f.sectionReady(k + i, b + j)) n++;
      if (f.sectionReady(k, b)) e.own ??= now; if (n >= 8) e.half ??= now; if (n === 15) e.all ??= now;
    }, 10);
  });
  await p.goto(`http://localhost:${srv.address().port}/?dream=0&unlock&menu=0&${query}`);
  await p.waitForFunction(() => window.__e?.all && window.__e.ring && window.__e.under && window.__e.shown, null, { timeout: 90000 }).catch(() => undefined);
  const e = await p.evaluate(() => window.__e); all[v].push(e); console.log(dists[v], JSON.stringify(e));
  if (flags.jobs && r === 0) for (const j of (await p.evaluate(() => window.__jobs)).slice(0, Number(flags.jobs))) console.log('  ', j[0].padEnd(16), 'sent', j[1], 'back', j[2] ?? '-');
  await b.close(); srv.close();
}
const mid = (l) => l.filter((x) => x !== undefined).sort((a, b) => a - b)[l.length >> 1];
console.log('middle values, s: snow under the rider | near ring whole | start picture gone | own section | 8 of 15 sections round the rider | all 15');
dists.forEach((d, v) => console.log(d, ['under', 'ring', 'shown', 'own', 'half', 'all'].map((n) => mid(all[v].map((e) => e[n]))).join(' | ')));
process.exit(0);
