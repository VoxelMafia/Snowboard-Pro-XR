// node tools/budget/card.mjs <dist> <name> [warm] [query]
// Is the one long frame on Skylight the result card's first appearance? Rides the track by link and notes for every frame
// over 50 ms where the run was and whether the card had just come on. With "warm" the card is shown once, 4 s after the
// start, with made-up words: if the long frame moves there and the finish stays smooth, the card's first drawing is the cause.
import { serve, launch } from '../loop/browser.mjs';
const [dist, name, warm = '', q = 'score=0'] = process.argv.slice(2);
setTimeout(() => { console.log(name, 'TIME LIMIT'); process.exit(2); }, 240000);
const srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
const bad = []; p.on('pageerror', (e) => bad.push('PAGEERR ' + e.message.slice(0, 200)));
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&weather=0&view=third&autopilot&avy=1&car=1&track=skylight&count&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
await p.evaluate(() => { const g = window.__game, R = window.__r = { big: [], t0: performance.now(), on: -1, n: 0 }; let last = R.t0; const card = document.querySelector('.result');
  const f = () => { const t = performance.now(), d = t - last; last = t; R.n++; const on = !!card && card.classList.contains('on'); if (on && R.on < 0) R.on = t;
    if (d > 50) R.big.push([Math.round(d), +((t - R.t0) / 1000).toFixed(1), g.campaign.run ? g.campaign.run.phase : 'no run', Math.round((g.campaign.lastS ?? 0) - (g.campaign.track ? g.campaign.track.start : 0)), on ? `card on since ${Math.round(t - R.on)} ms` : 'no card']);
    requestAnimationFrame(f); }; requestAnimationFrame(f); });
if (warm === 'warm') { await p.waitForTimeout(4000); const at = await p.evaluate(() => { const c = document.querySelector('.result'), R = window.__r; if (!c) return 'no card element';
    const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };
    const goals = el('ol', 'goals', ''); ['0:59.5', '0:57.5', '0:55.5'].forEach((g, i) => { const li = el('li', i < 1 ? 'won' : '', g); li.dataset.medal = String(i + 1); goals.append(li); });
    const board = el('ol', 'board', ''); for (let i = 1; i < 4; i++) { const li = el('li', i === 2 ? 'me' : '', ''); li.append(el('i', '', String(i)), el('span', '', 'Rider ' + i), el('b', '', '0:5' + i + '.4')); board.append(li); }
    c.dataset.medal = '1'; c.replaceChildren(el('p', 'over', 'Skylight'), el('h2', '', 'Bronze'), el('p', 'main', '0:58.4'), el('p', 'stats', 'Highlight landed  ·  New best'), goals, board, el('p', 'note', '+1,000 points'), el('p', 'hint', 'R or Enter to drop in again'));
    c.classList.add('on'); R.on = -1; return ((performance.now() - R.t0) / 1000).toFixed(1); });
  await p.waitForTimeout(1500); await p.evaluate(() => { document.querySelector('.result')?.classList.remove('on'); window.__r.on = -1; }); console.log(name, 'card shown for the test at', at, 's, then hidden'); }
await p.waitForTimeout(warm === 'warm' ? 64500 : 70000);
const r = await p.evaluate(() => ({ big: window.__r.big, n: window.__r.n, phase: window.__game.campaign.run?.phase, cardOnAt: window.__r.on < 0 ? null : +((window.__r.on - window.__r.t0) / 1000).toFixed(1) }));
console.log(`${name}: ${r.big.length} frames over 50 ms in ${r.n} frames, run ends as "${r.phase}", the game's card came on at ${r.cardOnAt} s ${bad.join(' | ')}`);
for (const g of r.big) console.log(`   ${g[0]} ms at ${g[1]} s, run ${g[2]} ${g[3]} m into the track, ${g[4]}`);
await b.close(); srv.close(); process.exit(0);
