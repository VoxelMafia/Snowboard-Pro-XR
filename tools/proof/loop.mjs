// The loop that never ends: picks the places looked at least, sends the watchers there, ranks what they find, remembers it.
//
//   node tools/proof/loop.mjs [--minutes=10] [--jobs=2]       one round on this version (builds it first)
//   node tools/proof/loop.mjs --only=flicker/start            one place, or all of a watcher: --only=solids
//   node tools/proof/loop.mjs --prove[=flicker]               do the watchers still see? puts every planted fault in
//   node tools/proof/loop.mjs --list                          the ranked list as it stands
//
// --dist=<folder>: a finished build (vite build --base ./) instead of building. --home=<folder>: memory, list and
// pictures (default .proof). --round=<n>, --part=2/4: one of several machines sharing a round; --merge=<folder>: their looks into one memory.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
import { execFileSync, spawn } from 'node:child_process'; import { fileURLToPath, pathToFileURL } from 'node:url';
import { choose, load, ranked, report, save, take } from './memory.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '../..');
const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.slice(2), ''] : [a.slice(2, i), a.slice(i + 1)]; }));
const home = path.resolve(arg.home ?? path.join(ROOT, '.proof')), file = path.join(home, 'memory.json'), pictures = path.join(home, 'pictures');
/** One look may take so long before it is given up, ms. */
const PATIENCE = 8 * 60000;

const names = fs.readdirSync(path.join(HERE, 'watchers')).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)).sort();
const modules = async () => Promise.all(names.map((n) => import(pathToFileURL(path.join(HERE, 'watchers', `${n}.mjs`)).href)));
const accepted = JSON.parse(fs.readFileSync(path.join(HERE, 'accepted.json'), 'utf8'));

/** The one look a process of its own does: what hangs or crashes there takes nobody with it. */
async function look({ watcher: name, place, plant, dist, out, seed }) {
  const m = await import(pathToFileURL(path.join(HERE, 'watchers', `${name}.mjs`)).href), fault = plant === undefined ? undefined : m.plants[plant];
  let browser; const games = [];
  const open = async (query, options) => {
    const [{ launch }, { openGame }] = await Promise.all([import('../loop/browser.mjs'), import('./page.mjs')]);
    browser ??= await launch();
    const game = await openGame(browser, dist, query, { seed, ...options }); games.push(game);
    if (fault) await game.eval(fault.plant);
    return game;
  };
  const findings = await m.watcher.watch({ dist, seed, out, plant: fault?.plant, open, log: (...a) => console.log('   ', ...a) }, place);
  // (what the page itself complains about is a finding whoever was looking)
  if (!fault) for (const c of games.flatMap((g) => g.complaints).slice(0, 5)) {
    const text = c.text.replace(/https?:\S+/g, '').replace(/\d+/g, '#').slice(0, 90);
    if (!findings.some((f) => f.key === `page/${text}`)) findings.push({ key: `page/${text}`, title: `The page reports an error: ${c.text.slice(0, 140)}`, weight: 0.6, where: place.query, facts: { text: c.text } });
  }
  await browser?.close().catch(() => undefined);
  return findings;
}

function send(job) {
  return new Promise((ok) => {
    const t = Date.now(), answer = path.join(os.tmpdir(), `proof-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
    // (a group of its own, so that its browser goes with it)
    const p = spawn(process.execPath, [fileURLToPath(import.meta.url), '--look'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let said = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { said = (said + d).slice(-6000); if (arg.loud !== undefined) process.stdout.write(d); });
    
    const stop = setTimeout(() => { said += '\ntook too long'; try { process.platform === 'win32' ? execFileSync('taskkill', ['/pid', String(p.pid), '/t', '/f']) : process.kill(-p.pid, 'SIGKILL'); } catch { /* gone already */ } }, PATIENCE);
    p.stdin.end(JSON.stringify({ ...job, answer }));
    p.on('close', () => {
      clearTimeout(stop); const lines = said.trim().split('\n'); let r = { error: (lines.find((l) => /took too long|Error: /.test(l)) ?? lines.findLast((l) => /error/i.test(l)))?.slice(0, 300) ?? 'broke off without a word' };
      if (fs.existsSync(answer)) { r = { findings: JSON.parse(fs.readFileSync(answer, 'utf8')) }; fs.rmSync(answer); }
      ok({ ...r, ms: Date.now() - t, said });
    });
  });
}
/** Several at once, until the list is empty or the time is over. What `done` gives back is sent too. */
async function sendAll(jobs, side, until, done) {
  const left = [...jobs];
  await Promise.all(Array.from({ length: side }, async () => { while (left.length && Date.now() < until) { const j = left.shift(), more = done(j, await send(j)); if (more) left.push(more); } }));
}
function build() {
  if (arg.dist) return path.resolve(arg.dist);
  const out = path.join(home, 'dist');
  console.log('building ...');
  execFileSync(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--base', './', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd: ROOT, stdio: 'inherit' });
  return out;
}
const version = () => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT }).toString().trim(); } catch { return '?'; } };
const list = (m) => { fs.writeFileSync(path.join(home, 'FINDINGS.md'), report(m, accepted)); return ranked(m, accepted); };

if (arg.look !== undefined) {
  let text = ''; for await (const d of process.stdin) text += d;
  const job = JSON.parse(text);
  fs.writeFileSync(job.answer, JSON.stringify(await look(job)));
  process.exit(0);
}
fs.mkdirSync(pictures, { recursive: true });
const jobs = +(arg.jobs ?? Math.max(1, Math.floor(os.availableParallelism() / 2)));

if (arg.list !== undefined) {
  for (const f of ranked(load(file), accepted)) console.log(`${f.rank.toFixed(2)}  ${f.title}\n      ${f.key}   ?${f.where}`);
} else if (arg.merge !== undefined) {
  const m = load(file);
  for (const f of fs.readdirSync(arg.merge, { recursive: true }).map(String).filter((x) => x.endsWith('looks.json')).sort()) {
    const { round, looks } = JSON.parse(fs.readFileSync(path.join(arg.merge, f), 'utf8'));
    m.round = Math.max(m.round, round); for (const l of looks) take(m, l);
    const from = path.join(arg.merge, path.dirname(f), 'pictures'); if (fs.existsSync(from)) fs.cpSync(from, pictures, { recursive: true });
  }
  const tried = fs.readdirSync(arg.merge, { recursive: true }).map(String).filter((x) => x.endsWith('eyes.json')).flatMap((f) => JSON.parse(fs.readFileSync(path.join(arg.merge, f), 'utf8')));
  if (tried.length) m.blind = tried.filter((e) => !e.seen);
  save(file, m); list(m);
  // (pictures of what is no longer on the list go)
  const kept = new Set(ranked(m, accepted).map((f) => f.picture)); for (const p of fs.readdirSync(pictures)) if (!kept.has(p)) fs.rmSync(path.join(pictures, p));
} else if (arg.prove !== undefined) {
  const dist = build(), all = (await modules()).filter((m) => !arg.prove || m.watcher.name === arg.prove).flatMap((m) => m.plants.map((p, plant) => ({ watcher: m.watcher.name, place: p.place, plant, expect: p.expect, name: p.name })));
  const [part, of] = (arg.part ?? '1/1').split('/').map(Number), eyes = [], planted = path.join(home, 'planted'); let blind = 0; // (its pictures never among those of real finds)
  fs.mkdirSync(planted, { recursive: true });
  await sendAll(all.filter((_, i) => i % of === part - 1).map((j) => ({ ...j, dist, out: planted, seed: 7 })), jobs, Infinity, (j, r) => {
    // (a look that broke off says nothing about the watcher's eyes: once more. One that saw nothing counts as it is)
    if (r.error && !j.again) { console.log(`again  ${j.watcher}: ${j.name} broke off (${Math.round(r.ms / 1000)} s): ${r.error}`); return { ...j, again: true }; }
    const hit = r.findings?.some((f) => f.key.startsWith(j.expect)); if (!hit) blind++;
    eyes.push({ watcher: j.watcher, name: j.name, seen: !!hit, at: Date.now(), instead: r.error ?? r.findings.map((f) => f.key).slice(0, 5) });
    console.log(`${hit ? 'seen  ' : 'MISSED'} ${j.watcher}: ${j.name} (${Math.round(r.ms / 1000)} s)${hit ? '' : ` ${r.error ?? JSON.stringify(r.findings.map((f) => f.key))}`}`);
  });
  fs.writeFileSync(path.join(home, 'eyes.json'), JSON.stringify(eyes));
  console.log(blind ? `${blind} planted faults were missed` : 'every planted fault was seen');
  process.exit(blind ? 1 : 0);
} else {
  const m = load(file), round = +(arg.round ?? m.round + 1), dist = build(), watchers = (await modules()).map((x) => x.watcher), build_ = version();
  const [part, of] = (arg.part ?? '1/1').split('/').map(Number), minutes = +(arg.minutes ?? 10);
  let picks;
  if (arg.only) {
    const [w, ...rest] = arg.only.split('/'), id = rest.join('/');
    const there = watchers.find((x) => x.name === w)?.places(+(/^(?:new-|ride-|chain-)(\d+)/.exec(id)?.[1] ?? round)) ?? [];
    picks = there.filter((p) => !id || p.id === id).map((place) => ({ watcher: w, place }));
    if (!picks.length) { console.log(`no such place; ${w} knows: ${there.map((p) => p.id).join(' ') || names.join(' ')}`); process.exit(2); }
  } else picks = choose(m, watchers, Math.ceil(minutes * jobs * of * 1.5), round).filter((_, i) => (i + Math.floor(i / of)) % of === part - 1); // (shifted each time: the watchers take turns in the list, and no machine shall get one of them only)
  const looks = [];
  await sendAll(picks.map((p) => ({ ...p, dist, out: pictures, seed: round })), jobs, arg.only ? Infinity : Date.now() + minutes * 60000, (j, r) => {
    console.log(`${j.watcher}/${j.place.id} (${Math.round(r.ms / 1000)} s): ${r.error ? `broke off: ${r.error}` : r.findings.length ? r.findings.map((f) => f.key).join(', ') : 'nothing'}`);
    looks.push({ watcher: j.watcher, place: j.place.id, build: build_, at: Date.now(), ms: r.ms, findings: r.findings ?? [], ...(r.error ? { error: r.error } : {}) });
  });
  if (of > 1) save(path.join(home, 'looks.json'), { round, looks });
  else { m.round = round; for (const l of looks) take(m, l); save(file, m); }
  const open = of > 1 ? [] : list(m);
  console.log(`\nround ${round}: ${looks.length} places, ${looks.reduce((n, l) => n + l.findings.length, 0)} findings.${of > 1 ? '' : ` Open: ${open.length}, the list is ${path.relative(process.cwd(), path.join(home, 'FINDINGS.md'))}`}`);
  for (const f of open.slice(0, 5)) console.log(`${f.rank.toFixed(2)}  ${f.title}`);
}
