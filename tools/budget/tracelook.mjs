// node tools/budget/tracelook.mjs <trace.json> : every event inside the longest marked frame, by thread, and what led up to it
import fs from 'node:fs';
const ev = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).traceEvents, proc = new Map(), thread = new Map();
for (const e of ev) if (e.ph === 'M') { if (e.name === 'process_name') proc.set(e.pid, e.args.name); if (e.name === 'thread_name') thread.set(e.pid + '/' + e.tid, e.args.name); }
const marks = ev.filter((e) => typeof e.name === 'string' && e.name.startsWith('long ')).map((e) => ({ name: e.name, ts: e.ts, ms: +e.name.split(' ')[1] })).sort((a, c) => c.ms - a.ms);
const m = marks[0]; console.log(m.name); const A = m.ts - m.ms * 1000 - 100000, Z = m.ts;
const rows = new Map();
for (const e of ev) { if (e.ph !== 'X' || e.ts > Z || e.ts + (e.dur ?? 0) < A) continue; const k = `${proc.get(e.pid) ?? e.pid}/${thread.get(e.pid + '/' + e.tid) ?? e.tid}: ${e.name}`; const r = rows.get(k) ?? { n: 0, ms: 0, max: 0, arg: '' }; r.n++; r.ms += e.dur / 1000; if (e.dur / 1000 > r.max) { r.max = e.dur / 1000; r.arg = JSON.stringify(e.args ?? {}).slice(0, 260); r.at = (e.ts - (m.ts - m.ms * 1000)) / 1000; } rows.set(k, r); }
for (const [k, r] of [...rows].sort((a, c) => c[1].max - a[1].max).slice(0, 45)) console.log(`${r.max.toFixed(0).padStart(5)} ms longest (starts ${r.at.toFixed(0)} ms into the frame), ${r.n} x, ${r.ms.toFixed(0)} ms in all  ${k}  ${r.arg}`);
// instant and async events of the graphics process in the window (names only)
const inst = new Map(); for (const e of ev) { if (e.ph === 'X' || e.ph === 'M' || e.ts > Z || e.ts < A) continue; if (!/GPU/i.test(proc.get(e.pid) ?? '')) continue; const k = `${e.ph} ${e.cat}: ${e.name}`; inst.set(k, (inst.get(k) ?? 0) + 1); }
console.log('other graphics-process events:', [...inst].sort((a, c) => c[1] - a[1]).slice(0, 30).map(([k, n]) => `${k} x${n}`).join(' | '));
