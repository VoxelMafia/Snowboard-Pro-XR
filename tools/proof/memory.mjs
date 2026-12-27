// What the loop knows: where it has looked, what it found there, and whether that is still so.
import fs from 'node:fs'; import path from 'node:path';

/** So many looks without it, at the places where a fault was seen, and it counts as gone. */
const GONE = 2;
/** What was not seen again for so long leaves the list's memory altogether, ms. */
const FORGET = 60 * 864e5;

export function load(file) {
  const m = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  return { round: 0, places: {}, findings: {}, blind: [], ...m };
}
export function save(file, m) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(m, null, 1)); }

/** Takes in one look: { watcher, place, build, at, ms, findings, error }. */
export function take(m, look) {
  const id = `${look.watcher}/${look.place}`, was = m.places[id];
  if (look.error) { m.places[id] = { ...(was ?? { looks: 0, keys: [] }), at: look.at, ms: look.ms, error: look.error }; return; }
  m.places[id] = { looks: (was?.looks ?? 0) + 1, at: look.at, ms: look.ms, build: look.build, keys: look.findings.map((f) => f.key) };
  for (const f of look.findings) {
    const old = m.findings[f.key];
    // (where it is worst is where to send a person)
    const best = old && old.weight > f.weight && old.missed === 0 ? old : { ...f, place: look.place };
    m.findings[f.key] = {
      key: f.key, watcher: look.watcher, title: best.title, weight: best.weight, where: best.where, facts: best.facts, picture: best.picture, place: best.place,
      first: old?.first ?? look.at, last: look.at, build: look.build, seen: (old?.seen ?? 0) + 1, missed: 0, back: (old?.back ?? 0) + (old && old.missed >= GONE ? 1 : 0),
      places: [...new Set([...(old?.places ?? []), look.place])].slice(-8),
    };
  }
  for (const f of Object.values(m.findings)) if (f.watcher === look.watcher && f.places.includes(look.place) && !look.findings.some((g) => g.key === f.key)) f.missed++;
  for (const [k, f] of Object.entries(m.findings)) if (look.at - f.last > FORGET) delete m.findings[k];
}

/** Worst first: how bad, how surely, and what came back after it was gone. */
export function ranked(m, accepted = {}) {
  const rank = (f) => f.weight * (f.seen / (f.seen + f.missed)) * (1 + 0.1 * Math.min(3, f.places.length - 1)) * (f.back ? 1.2 : 1);
  return Object.values(m.findings).filter((f) => f.missed < GONE && !Object.keys(accepted).some((k) => f.key.startsWith(k))).map((f) => ({ ...f, rank: +rank(f).toFixed(2) })).sort((a, b) => b.rank - a.rank);
}
export const gone = (m) => Object.values(m.findings).filter((f) => f.missed >= GONE).sort((a, b) => b.last - a.last);

/**
 * What to look at next: first where a fault was seen (is it still there?), a third of the list at most, then what nobody
 * looked at yet, then what was looked at longest ago. The watchers take turns, so none starves behind one with many places.
 */
export function choose(m, watchers, count, round) {
  const again = new Set(ranked(m).slice(0, Math.ceil(count / 3)).map((f) => `${f.watcher}/${f.place}`));
  const rows = watchers.map((w, i) => {
    // (a fixed shuffle of its own each round, so that the first of the list are not always the first ones looked at)
    const mix = (s) => { let h = round * 7919 + i; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h; };
    return w.places(round).map((p) => { const id = `${w.name}/${p.id}`; return { watcher: w.name, place: p, sort: [again.has(id) ? 0 : 1, m.places[id]?.at ?? 0, mix(p.id)] }; })
      .sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1] || a.sort[2] - b.sort[2]);
  });
  const out = [];
  for (let k = 0; out.length < count && rows.some((r) => r[k]); k++) for (const r of rows) if (r[k] && out.length < count) out.push({ watcher: r[k].watcher, place: r[k].place });
  return out;
}

/** The list as a page a person or a thread can work from. */
export function report(m, accepted = {}, live = 'https://voxelmafia.github.io/Snowboard-Pro-XR/') {
  const day = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' '), open = ranked(m, accepted), done = gone(m), places = Object.entries(m.places);
  const row = (f, n) => [
    `### ${n + 1}. ${f.title}`, '',
    `Weight ${f.rank}, seen ${f.seen} time${f.seen > 1 ? 's' : ''} at ${f.places.length} place${f.places.length > 1 ? 's' : ''}, first ${day(f.first)}, last ${day(f.last)} UTC${f.back ? ', **came back after it was gone**' : ''}.`, '',
    `- Key: \`${f.key}\``, `- See it: ${live}?${f.where}`, `- Again: \`node tools/proof/loop.mjs --only=${f.watcher}/${f.place}\``,
    ...(f.facts ? [`- Numbers: \`${JSON.stringify(f.facts).slice(0, 300)}\``] : []), ...(f.picture ? ['', `![](pictures/${f.picture})`] : []), '',
  ].join('\n');
  const broke = places.filter(([, p]) => p.error);
  return [`# What the loop found`, '', `Round ${m.round}, ${places.length} places looked at so far. ${open.length} open, ${done.length} gone. Worst first.`, '',
    // (a watcher that sees nothing looks just like a game without faults)
    ...(m.blind?.length ? ['## Blind: mend these first', '', 'Faults planted on purpose that nobody saw in the last round. The game has probably changed under the watcher.', '',
      ...m.blind.map((e) => `- ${e.watcher}: ${e.name} (instead: ${[].concat(e.instead).map((k) => `\`${k}\``).join(', ') || 'nothing'})`), ''] : []),
    ...open.map(row), ...(done.length ? ['## Gone', '', ...done.slice(0, 30).map((f) => `- ${f.title} (\`${f.key}\`, last seen ${day(f.last)})`), ''] : []),
    ...(broke.length ? ['## Looks that broke off', '', ...broke.slice(0, 20).map(([id, p]) => `- \`${id}\`: ${p.error}`), ''] : [])].join('\n');
}
