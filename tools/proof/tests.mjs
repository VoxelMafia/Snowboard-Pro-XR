// The tests a change can touch, and no others.
//
//   npm run check                 what differs from integration here, less what passed before in exactly this state
//   npm run check -- --all        every test that has not passed in exactly this state (what GitHub runs)
//   npm run check -- --fresh      forget what passed; with --all: everything
//   npm run check -- --list       only say which
//
// Integration itself is tested to its end on GitHub, so a test that stands on nothing changed since then has passed.
// "Exactly this state": the test, every file it reaches, the packages, Node and the kind of machine. Remembered beside the
// repository's .git, so all worktrees of one clone share it (PROOF_PASSED: another place).
// --part=2/6: one of several machines, by how long each test took last time. --base=<ref>: compare with something else.
// GitHub also asks --parts (how many machines are worth it, as JSON) and --merge=<folder> (what the parts remember, into
// one; fails when a test is left over that has not passed).
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { execFileSync, spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { allTests, graph, looksAround } from './graph.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.slice(2), ''] : [a.slice(2, i), a.slice(i + 1)]; }));
const git = (...a) => { try { return execFileSync('git', a, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return null; } };
const file = process.env.PROOF_PASSED ?? path.join(path.resolve(ROOT, git('rev-parse', '--git-common-dir') ?? '.git'), 'proof-passed.json');
const read = () => { try { return { passed: {}, ms: {}, failed: [], ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { return { passed: {}, ms: {}, failed: [] }; } };
function write(m) { fs.mkdirSync(path.dirname(file), { recursive: true }); const fresh = `${file}.${process.pid}`; fs.writeFileSync(fresh, JSON.stringify(m)); fs.renameSync(fresh, file); }
/** What passed longer ago than this is forgotten, ms: the list must not grow for ever. */
const KEEP = 30 * 864e5;
/** A test nobody has timed yet is taken for this long, ms. */
const GUESS = 15000;

if (arg.merge) {
  const m = read();
  for (const f of fs.readdirSync(arg.merge, { recursive: true }).map(String).filter((x) => x.endsWith('.json'))) {
    const n = { passed: {}, ms: {}, failed: [], ran: [], ...JSON.parse(fs.readFileSync(path.join(arg.merge, f), 'utf8')) };
    // (a part knows the new time of what it ran; what it only read is the old one)
    Object.assign(m.passed, n.passed); for (const [t, ms] of Object.entries(n.ms)) if (m.ms[t] === undefined || n.ran.includes(t)) m.ms[t] = ms;
    m.failed = [...new Set([...m.failed.filter((t) => !n.ran.includes(t)), ...n.failed])];
  }
  write(m);
}
const memory = read(), g = graph(ROOT);
// (some tests ride more when asked to by one of these)
const place = [process.version.split('.')[0], process.platform, process.arch, ...['ALL_TRACKS', 'GAPS', 'TRACK'].map((k) => process.env[k] ?? '')].join();
const print = (t) => `${g.print(t)}:${place}`;
let tests = allTests(ROOT), why = 'every test';
const total = tests.length;

if (arg.all === undefined) {
  const base = arg.base ?? 'origin/integration', from = git('merge-base', 'HEAD', base);
  if (!from) console.log(`${base} is not here (git fetch origin integration): taking every test`);
  else {
    const changed = new Set([...git('diff', '--name-only', from).split('\n'), ...git('ls-files', '--others', '--exclude-standard').split('\n')].filter(Boolean));
    tests = tests.filter((t) => looksAround(ROOT, t) || [...g.reach(t)].some((f) => changed.has(f)));
    why = `standing on one of ${changed.size} files changed since ${base}`;
  }
}
const stands = tests.length;
if (arg.fresh === undefined) tests = tests.filter((t) => looksAround(ROOT, t) || !memory.passed[print(t)]);
const known = stands - tests.length, ms = (t) => memory.ms[t] ?? GUESS;
// What failed last comes first, then the longest: so nothing long starts last and keeps everybody waiting.
tests.sort((a, b) => memory.failed.includes(b) - memory.failed.includes(a) || ms(b) - ms(a) || (a < b ? -1 : 1));

if (arg.part) {
  const [part, of] = arg.part.split('/').map(Number), loads = Array.from({ length: of }, () => ({ ms: 0, longest: 0, tests: [] }));
  // Longest first, each to the machine that is done soonest: a machine is busy for its share of the work, or for its longest test.
  const side = os.availableParallelism(), busy = (l, t = 0) => Math.max((l.ms + t) / side, l.longest, t);
  for (const t of [...tests].sort((a, b) => ms(b) - ms(a) || (a < b ? -1 : 1))) { const l = loads.reduce((x, y) => (busy(y, ms(t)) < busy(x, ms(t)) || (busy(y, ms(t)) === busy(x, ms(t)) && y.ms < x.ms) ? y : x)); l.tests.push(t); l.ms += ms(t); l.longest = Math.max(l.longest, ms(t)); }
  tests = loads[part - 1].tests;
}
if (arg.parts !== undefined) {
  // (a machine takes half a minute to get going: one more for every two minutes of work, six at most)
  const n = tests.length ? Math.min(6, Math.max(1, Math.ceil(tests.reduce((x, t) => x + ms(t), 0) / 4 / 90000))) : 0;
  console.log(JSON.stringify(Array.from({ length: n }, (_, i) => `${i + 1}/${n}`))); process.exit(0);
}
console.log(`${total} test files, ${stands} ${why}, ${known} of them passed before in this very state${arg.part ? `, part ${arg.part}` : ''}: ${tests.length} to run, about ${Math.round(Math.max(tests.reduce((n, t) => n + ms(t), 0) / os.availableParallelism(), ...tests.map(ms), 0) / 1000)} s`);
if (arg.merge) {
  if (tests.length) console.log(`have not passed:\n${tests.join('\n')}`);
  process.exit(tests.length ? 1 : 0);
}
if (arg.list !== undefined) { console.log(tests.join('\n')); process.exit(0); }
if (!tests.length) process.exit(0);

const out = path.join(os.tmpdir(), `proof-tests-${process.pid}.json`), prints = new Map(tests.map((t) => [t, print(t)]));
const run = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--reporter=default', '--reporter=json', `--outputFile.json=${out}`, ...tests], { cwd: ROOT, stdio: 'inherit' });
if (fs.existsSync(out)) {
  const r = JSON.parse(fs.readFileSync(out, 'utf8')), now = Date.now(), m = read(), after = graph(ROOT); fs.rmSync(out);
  for (const t of r.testResults) {
    const f = path.relative(ROOT, t.name).replace(/\\/g, '/'), good = t.status === 'passed';
    m.ms[f] = Math.round(t.endTime - t.startTime); m.failed = m.failed.filter((x) => x !== f);
    // (files edited while the tests ran: nobody knows which state was tested)
    if (good && `${after.print(f)}:${place}` === prints.get(f)) m.passed[prints.get(f)] = now; else if (!good) m.failed.push(f);
  }
  for (const [k, t] of Object.entries(m.passed)) if (now - t > KEEP) delete m.passed[k];
  m.ran = [...prints.keys()];
  write(m);
}
process.exit(run.status ?? 1);
