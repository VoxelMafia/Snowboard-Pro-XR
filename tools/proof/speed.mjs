// What a step of the ride costs on every side of the mountain, here and on integration, by turns on the same machine.
//
//   npm run speed [-- --base=<ref>] [--limit=1.5] [--rounds=5] [--sides=canyon,forest]
//
// Two costs a side, in processor time: "step", riding over ground already laid (what every 1/120 s of a ride costs), and
// "new ground", the first time over it (what laying it costs). Each version lives in a process of its own; they take
// turns, and the best of each counts: a busy machine only ever makes a step dearer. Fails from `limit` times on.
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync, fork } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), RIDE = 'tools/proof/headless/ride.ts';
const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.slice(2), ''] : [a.slice(2, i), a.slice(i + 1)]; }));
const SIDES = ['sunset', 'glacier', 'canyon', 'forest'];
/**
 * Where each side is ridden: [metres down, metres beside its middle, rider]. One mountain for all of them, as in the game: some
 * slowness only comes with the kilometres (2026-12-27: a new kind of record in the canyon's walls made the engine throw away
 * its fast code for every look at the snow, but not before a dozen sections were laid).
 */
const LANES = [[1100, 0, 'straight'], [2100, 150, 'fast'], [3100, 0, 'straight'], [4100, -100, 'careful'], [5100, 0, 'straight'], [6100, 200, 'fast']];
/** Seconds of one ride. */
const SECONDS = 20;
/** Below this a step is so cheap that a factor says nothing, µs. */
const CHEAP = 15;

if (arg.ride !== undefined) {
  // One version, waiting to be told what to ride.
  const R = (await runnerImport(path.join(arg.ride, RIDE), { root: arg.ride, configFile: false, logLevel: 'error' })).module;
  const LIMITS = { stopFrom: 7, stopShare: 0, stopTime: 0.1, jump: 1e9, lift: 1e9, under: 1e9, stuckRound: 0, stuckFor: 1e9, heldFor: 1e9, againRound: 0, againFalls: 1e9, railStill: 1e9, relock: 1e9, fling: 1e9 };
  const go = (g, face, [s, u, who]) => {
    const t = process.cpuUsage(), r = R.ride(g, { limits: LIMITS, who, seed: 5, seconds: SECONDS, from: { s, l: R.faceLine(face, 0) + u, v: 8, yaw: 0 } }), d = process.cpuUsage(t);
    return (d.user + d.system) / r.steps;
  };
  process.on('message', ({ face }) => {
    const g = R.makeGround();
    process.send(LANES.map((lane) => { const fresh = go(g, face, lane); return { fresh, step: Math.min(go(g, face, lane), go(g, face, lane)) }; }));
  });
  process.send('ready');
} else {
  const t0 = Date.now(), base = arg.base ?? 'origin/integration', there = path.join(ROOT, '.proof/base'), git = (...a) => execFileSync('git', a, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  if (!git('diff', '--name-only', base, '--', 'src') && !git('ls-files', '--others', '--exclude-standard', 'src')) { console.log(`src/ is the same as on ${base}: nothing to compare.`); process.exit(0); }
  // (inside this folder, so that it finds the packages installed here)
  fs.rmSync(there, { recursive: true, force: true }); fs.mkdirSync(there, { recursive: true });
  execFileSync('tar', ['-x', '-C', there], { input: execFileSync('git', ['archive', base, 'src', 'package.json', 'tsconfig.json'], { cwd: ROOT, maxBuffer: 1 << 30 }) });
  // The same riders on both; where they don't fit the older game, it gets those it came with.
  const riders = (from) => { fs.mkdirSync(path.join(there, path.dirname(RIDE)), { recursive: true }); fs.writeFileSync(path.join(there, RIDE), from); };
  riders(fs.readFileSync(path.join(ROOT, RIDE)));
  const start = (root) => new Promise((ok, no) => { const p = fork(fileURLToPath(import.meta.url), [`--ride=${root}`], { cwd: root }); p.once('message', () => ok(p)); p.once('exit', (c) => no(new Error(`the riders of ${root} broke off (${c})`))); });
  const ask = (p, m) => new Promise((ok, no) => { const gone = () => no(new Error('broke off in the middle of a ride')); p.once('exit', gone); p.once('message', (r) => { p.off('exit', gone); ok(r); }); p.send(m); });
  try { (await start(there)).removeAllListeners('exit').kill(); } catch {
    let own; try { own = execFileSync('git', ['show', `${base}:${RIDE}`], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { console.log(`${base} is too different to be ridden the same way: nothing to compare.`); process.exit(0); }
    riders(own);
  }
  const limit = +(arg.limit ?? 1.5), rounds = +(arg.rounds ?? 4), slow = [];
  console.log(`${git('rev-parse', '--short', base)} (${base}) against ${git('rev-parse', '--short', 'HEAD')}, processor time in µs`);
  const sides = SIDES.map((side, face) => ({ side, face, said: [] })).filter((x) => !arg.sides || arg.sides.split(',').includes(x.side)), left = [...sides];
  const measure = async ({ side, face, said }, old, now) => {
    const best = [old, now].map(() => LANES.map(() => ({ fresh: Infinity, step: Infinity })));
    const turn = async (k) => { for (const i of k % 2 ? [1, 0] : [0, 1]) (await ask([old, now][i], { face })).forEach((r, lane) => { const b = best[i][lane]; b.fresh = Math.min(b.fresh, r.fresh); b.step = Math.min(b.step, r.step); }); };
    const sum = (i, what) => best[i].reduce((n, b) => n + b[what], 0) / LANES.length, times = (what) => sum(1, what) / Math.max(CHEAP, sum(0, what));
    // (two rounds tell most of the time; what is near the limit is ridden again before anybody is told)
    const clear = (x) => x < limit * 0.85 || x > limit * 1.4;
    for (let k = 0; k < rounds; k++) { if (k > 1 && clear(times('step')) && clear(times('fresh'))) break; await turn(k); }
    for (const [what, name] of [['step', 'step'], ['fresh', 'new ground']]) {
      const x = times(what), bad = x >= limit; if (bad) slow.push(`${side}, ${name}: ${x.toFixed(1)} times`);
      said.push(`${bad ? 'SLOWER' : 'ok    '} ${side.padEnd(8)} ${name.padEnd(11)} ${sum(0, what).toFixed(0).padStart(5)} -> ${sum(1, what).toFixed(0).padStart(5)}   ${x.toFixed(2)} times`);
    }
  };
  // Two sides at once: four processes, of which two work.
  await Promise.all([0, 1].slice(0, sides.length).map(async () => {
    const pair = await Promise.all([start(there), start(ROOT)]);
    while (left.length) await measure(left.shift(), ...pair);
    for (const p of pair) { p.removeAllListeners(); p.kill(); }
  }));
  for (const x of sides) console.log(x.said.join('\n'));
  fs.rmSync(there, { recursive: true, force: true });
  console.log(`${Math.round((Date.now() - t0) / 1000)} s`);
  if (slow.length) console.log(`${process.env.GITHUB_ACTIONS ? '::error title=A step of the ride got slower::' : ''}Slower than ${base}: ${slow.join('; ')}`);
  process.exit(slow.length ? 1 : 0);
}
