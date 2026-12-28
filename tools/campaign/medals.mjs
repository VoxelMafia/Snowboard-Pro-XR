// The ghosts of the medals (src/campaign/medalRuns.ts): rides every track until one ride just earns bronze, one silver, one gold.
// node tools/campaign/medals.mjs                    the tracks whose ghosts no longer fit (after a track was changed)
// node tools/campaign/medals.mjs all | <id,id>      these tracks anew
// node tools/campaign/medals.mjs use <id> <bronze|silver|gold> "<link>"   a person's run instead, as the game's "Challenge a friend" gives it
import { spawn, spawnSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import { createInterface } from 'node:readline';
const FILE = 'src/campaign/medalRuns.ts', AT = Number(process.env.AT ?? 4); // (AT: how many at once)
const kept = () => JSON.parse(/= (\{[\s\S]*\});/.exec(fs.readFileSync(FILE, 'utf8').replace(/,(\s*[\]}])/g, '$1'))?.[1] ?? '{}');
const save = (runs) => fs.writeFileSync(FILE, `import type { MedalLinks } from './MedalGhosts';

/** Made by tools/campaign/medals.mjs: the runs worth bronze, silver and gold on every track, packed like "Beat my run" links. */
export const MEDAL_RUNS: MedalLinks = ${JSON.stringify(Object.fromEntries(Object.keys(runs).sort().map((id) => [id, runs[id]])), null, 2)};\n`);
const list = fs.readdirSync('src/campaign/tracks').flatMap((f) => [...fs.readFileSync(path.join('src/campaign/tracks', f), 'utf8').matchAll(/\bid: '([\w-]+)', level:/g)].map((m) => m[1]));
const [what = 'stale', id, medal, link] = process.argv.slice(2), runs = kept();
if (what === 'use') {
  const m = ['bronze', 'silver', 'gold'].indexOf(medal), run = /#beat=([\w-]+)/.exec(link ?? '')?.[1];
  if (!list.includes(id) || m < 0 || !run) throw new Error('use <id> <bronze|silver|gold> "<link>"');
  (runs[id] ??= ['', '', ''])[m] = run;
  save(runs);
  console.log('Now: npx vitest run tests/medal-runs.test.ts (it tells whether the run fits the track and earns the medal)');
  process.exit(0);
}
let ids = what === 'all' ? list : what.split(',');
if (what === 'stale') {
  const out = spawnSync('npx vitest run tests/medal-runs.test.ts --reporter=json', { shell: true, encoding: 'utf8', maxBuffer: 1e8 }).stdout;
  const failed = JSON.parse(out.slice(out.indexOf('{"'))).testResults[0].assertionResults.filter((a) => a.status === 'failed').map((a) => a.title.split(':')[0]);
  ids = list.filter((t) => failed.includes(t));
}
if (ids.length === 0) { console.log('Every ghost fits.'); process.exit(0); }
const ridden = new Set(), traces = process.env.TRACES;
if (traces) fs.mkdirSync(traces, { recursive: true });
const of = Math.min(AT, ids.length);
await Promise.all(Array.from({ length: of }, (_, k) => new Promise((done) => {
  const p = spawn('npx vitest run --disable-console-intercept=true tests/medal-runs.test.ts -t "rides for the medals"', { shell: true, env: { ...process.env, MEDALS: ids.join(','), PART: String(k), OF: String(of) } });
  createInterface({ input: p.stdout }).on('line', (l) => {
    const [, kind, name, rest] = /^([=~])(\S+) (.*)$/.exec(l) ?? [];
    if (kind === '=') { runs[name] = JSON.parse(rest); ridden.add(name); }
    else if (kind === '~') fs.writeFileSync(path.join(traces, `${name}.txt`), rest.replace(/;/g, '\n')); // (for a plot of the lines)
    else if (l.startsWith('#') || /rror/.test(l)) console.log(l);
  });
  p.stderr.on('data', (d) => process.stderr.write(d));
  p.on('close', done);
})));
for (const t of ids) if (!ridden.has(t)) console.log(t, 'was not ridden');
save(runs);
