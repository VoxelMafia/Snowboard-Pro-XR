// Rides the real physics on the real mountain without a browser, some hundred times faster than the clock, on lines
// nobody took before, and reports what a player would call broken: dead stops, jumps, traps, falls for nothing, dull stretches.
// The rides themselves are in ../headless/ride.ts. A fault counts only when other riders sent over the same spot meet it too.
import { setFlagsFromString } from 'node:v8'; import { runInNewContext } from 'node:vm';
import { runnerImport } from 'vite';

const FILE = decodeURIComponent(new URL('../headless/ride.ts', import.meta.url).pathname).replace(/^\/(?=[a-z]:)/i, '');
let loaded;
const rides = () => (loaded ??= runnerImport(FILE, { configFile: false, logLevel: 'error' }).then((r) => r.module));

/** What counts as a fault on one ride. Beside each: the game as it is, 49 places and 420 km ridden. */
const LIMITS = {
  stopFrom: 7, stopShare: 0.5, stopTime: 0.1,  // m/s before, share left, s: met twice, both real (a pillow right behind a cliff: 19 to 2 m/s)
  jump: 0.5,                                   // m further than the speed carries in a step: 0 but for ice walls (1.1 to 2.9 aside) and the edge of big lips (0.6 to 0.8 up)
  lift: 0.3,                                   // m a stop may lift the rider: 0.4 to 1.0 in all powder, a real fault
  under: 1.5,                                  // m below the snow where there is no tunnel: never met
  stuckRound: 8, stuckFor: 12, heldFor: 40,    // m, s until it counts, s until the ride is given up: 13 to 16 s in the hollows of side 2
  againRound: 45, againFalls: 4,               // m, falls in a minute: met once, by one rider
  railStill: 3, relock: 4, fling: 12,          // s, times, m/s: never met
};
/** Riders sent over a spot after a fault, and how many of them must meet it too (most odd ones: 0 or 1). */
const PROBES = ['careful', 'fast', 'straight', 'trick', 'clumsy', 'careful'], AGREE = 2;
/** Of six who can ride, so many fall at the same spot: nobody gets past it (elsewhere 0 to 3). */
const NOBODY = 5;
/** ... unless so many of eight who come from 40 m further up do get past (two ponds under a wall of snow: 1 and 3; a harmless ridge: 5). */
const PASS = 5;
/** Longest stretch of a kilometre with nothing on it, s: the middle place has 7, the worst 21. */
const DULL = 35;
/** Processor time of one step of a ride over ground already laid, µs (24 to 160), and bytes left behind by one (20 to 139 thousand:
 *  numbers boxed by V8). YARD: what yard() costs here with the machine to itself, µs. */
const STEP_CPU = 400, STEP_BYTES = 250000, YARD = 55000;
/** Lines ridden at one place. */
const LINES = 5;
const KMS = 12, FACES = 4, RIDERS = ['careful', 'fast', 'clumsy', 'trick', 'straight', 'keys'];

/** How bad each is when everybody meets it, 0 to 1, and what a person calls it. */
const KINDS = {
  nan: [1, 'The rider vanishes'], under: [0.9, 'The rider falls through the snow'], stop: [0.7, 'A dead stop out of nothing'],
  'unseen-solid': [0.85, 'The rider hits something that is not there'], stuck: [0.75, 'A hollow that holds the rider'],
  'lifted-out': [0.45, 'The rider gets stuck until the game puts them elsewhere'], again: [0.55, 'Up from a fall and straight into the next'],
  fling: [0.6, 'A fallen rider is flung away'], jump: [0.4, 'The rider jumps from one spot to another'], 'stop-lift': [0.45, 'Stopping in deep snow lifts the rider into the air'],
  'no-reason': [0.5, 'A fall for no reason to be seen'], 'rail-stuck': [0.55, 'Stuck on a rail'], 'rail-flicker': [0.3, 'On and off a rail all the time'],
  'trick-stuck': [0.5, 'A trick goes on after the landing'], nobody: [0.45, 'Everybody falls here'],
  dull: [0.15, 'A long stretch with nothing to do'], 'hit-dead': [0.3, 'A jump nobody lands'], 'hit-shut': [0.2, 'A jump nobody can reach'],
  chance: [0.8, 'The same ride ends elsewhere the second time'], order: [0.6, 'The ground depends on where one came from'],
  cpu: [0.5, 'A step of the ride costs too much time'], bytes: [0.3, 'A step of the ride leaves too much rubbish behind'],
};

const two = (n) => String(n).padStart(2, '0'), r25 = (x) => Math.round(x / 25) * 25;
const worked = () => { const u = process.cpuUsage(); return u.user + u.system; };

function places(round) {
  const out = [];
  for (let km = 0; km < KMS; km++) for (let face = 0; face < FACES; face++) {
    for (const who of RIDERS) out.push({ id: `face${face}-km${two(km)}-${who}`, query: `view=third&start=${Math.max(212, km * 1000)}&lat=${face * 40000 - 200}`, face, km, who, round });
    out.push({ id: `face${face}-km${two(km)}-tunnels`, query: `view=third&start=${Math.max(212, km * 1000)}&lat=${face * 40000 - 200}`, face, km, tunnels: true, round });
  }
  for (let n = 0; n < 21; n++) out.push({ id: `track${two(n)}`, query: 'view=third', track: n, round });
  return out;
}

async function watch(ctx, place) {
  const R = await rides(), tamper = {}; ctx.plant?.(tamper);
  const t0 = worked(), g = R.makeGround(tamper), rng = new R.Rng(R.hash2(R.hash2(place.round ?? ctx.seed ?? 0, 77), [...place.id].reduce((h, c) => R.hash2(h, c.charCodeAt(0)), 1)));
  const seed = () => Math.floor(rng.next() * 1e9), found = new Map(); let km = 0;
  const run = (o) => { const r = R.ride(g, { limits: LIMITS, ...o }); km += r.km; return r; };
  const report = (kind, s, l, { share = 1, what = '', from, facts = {}, everywhere = false }) => {
    const face = R.faceOf(l), u = l - R.faceLine(face, 0), [weight, title] = KINDS[kind];
    // (one cause seen in two ways, or a wall right across the slope, is one finding: the worst that comes of it)
    const same = [...found.values()].find((f) => Math.abs(f.s - s) < 30 && Math.abs(f.l - l) < (f.kind === kind ? 250 : 30) && !everywhere && !f.everywhere);
    if (same) { same.weight = Math.max(same.weight, weight * (0.3 + 0.7 * share)); (same.facts.also ??= []).push(`${kind} at ${Math.round(s)}, ${Math.round(l)}`); return; }
    const key = everywhere ? `rides/${kind}` : `rides/${kind}-face${face}-s${r25(s)}-l${r25(u)}`;
    if (everywhere && found.has(key)) return;
    found.set(key, { key, kind, s, l, everywhere, title: everywhere ? title : `${title}: ${what || `side ${face}, ${Math.round(s)} m down`}`, weight: weight * (0.3 + 0.7 * share),
      where: `view=third&start=${Math.round(from?.s ?? Math.max(212, s - 30))}&lat=${Math.round(from?.l ?? l)}`, facts: { s: Math.round(s), lat: Math.round(l), what, ...facts } });
  };
  /** Six riders over the same spot: how many of them does `met` count? */
  const send = (from, met, o = {}) => { let n = 0; PROBES.forEach((who, i) => { const r = run({ who: o.riders?.[i] ?? who, seed: seed(), from: { ...from, l: from.l + (from.y === undefined || !o.wide ? 0 : (i - 2.5) * 0.7) }, seconds: 8, ...o.plan }); if (met(r)) n++; }); return n; };

  // --- The lines ---
  const plans = [];
  if (place.track !== undefined) {
    const t = R.track(place.track);
    for (const [who, lane] of [['fast', 0], ['careful', rng.next() * 6 - 3], ['trick', rng.next() * 4 - 2], ['clumsy', 0]]) plans.push({ who, lane, track: t, from: { s: t.start, l: t.centre + t.mid[Math.round(t.start - t.from)], v: 3, yaw: 0 }, seconds: 200 });
  } else if (place.tunnels) {
    const all = R.tunnelsIn(g, place.face, Math.max(300, place.km * 1000), place.km * 1000 + 1000, 1400);
    for (let i = 0; i < LINES && all.length; i++) { const t = all.splice(Math.floor(rng.next() * all.length), 1)[0]; for (const who of [RIDERS[i % 6], RIDERS[(i + 3) % 6]]) plans.push({ who, from: R.mouth(g, t, 9 + rng.next() * 12), to: t.sb + 80, seconds: 40 }); }
  } else {
    const s = Math.max(212, place.km * 1000 + rng.next() * 250), c = R.faceLine(place.face, 0), wide = Math.min(1400, g.shape.halfWidth(place.face, s, 1), g.shape.halfWidth(place.face, s, -1));
    const x = rng.next() * 2 - 1, l = c + Math.sign(x) * Math.abs(x) ** 1.3 * wide;
    for (let i = 0; i < LINES; i++) plans.push({ who: place.who, from: { s, l: l + (rng.next() - 0.5) * 120, v: 6 + rng.next() * 6, yaw: (rng.next() - 0.5) * 0.6 }, to: s + 1000 });
  }
  const done = plans.map((p) => { const o = { ...p, seed: seed() }; return { o, r: run(o) }; });
  const faults = done.flatMap(({ o, r }) => r.faults.map((f) => ({ ...f, track: o.track, lane: o.lane, replay: o })));
  const falls = done.flatMap(({ o, r }) => r.falls.map((f) => ({ ...f, track: o.track, lane: o.lane })));

  // --- Does it happen to others too? ---
  const spots = [];
  for (const f of faults.sort((a, b) => KINDS[b.kind][0] - KINDS[a.kind][0])) if (!spots.some((q) => q.kind === f.kind && Math.hypot(q.s - f.s, q.l - f.l) < 30) && !(f.kind === 'stop-lift' && spots.some((q) => q.kind === f.kind))) spots.push(f);
  for (const f of spots.slice(0, 8)) {
    const facts = { replay: { ...f.replay, track: f.track && place.track }, path: f.path.slice(-8) }, near = (q) => q.kind === f.kind && Math.hypot(q.s - f.s, q.l - f.l) < 30;
    if (f.kind === 'stop-lift') { report(f.kind, f.s, f.l, { what: f.what, facts, everywhere: true }); continue; }
    const from = f.kind === 'stuck' || f.kind === 'lifted-out' ? { s: f.s, l: f.l, v: 1.5, yaw: 0, ...(f.y === undefined ? {} : { y: f.y }) } : f.from ?? { s: Math.max(212, f.s - 25), l: f.l, v: 12, yaw: 0 };
    const held = [];
    const n = send(from, (r) => { for (const q of r.faults) if (q.kind === 'stuck' && near(q)) held.push(q.held); return r.faults.some((q) => near(q) || (f.kind === 'stuck' && q.kind === 'lifted-out' && Math.hypot(q.s - f.s, q.l - f.l) < 30)); }, { wide: true, plan: { track: f.track, lane: f.lane, seconds: f.kind === 'stuck' ? LIMITS.heldFor + 5 : f.kind === 'again' ? 30 : 8 } });
    ctx.log(`${f.kind} s ${f.s.toFixed(0)} l ${f.l.toFixed(0)} ${f.who}: ${f.what} (${n} of ${PROBES.length} others) ${JSON.stringify(facts.replay)}`);
    if (n < AGREE && f.kind !== 'nan' && f.kind !== 'under') continue;
    report(f.kind, f.s, f.l, { share: Math.max(1, n) / PROBES.length, what: f.what, from: f.from, facts: { ...facts, others: `${n} of ${PROBES.length}`, ...(held.length ? { held: held.map(Math.round) } : {}) } });
  }
  // --- Falls nobody can help ---
  const drops = [];
  for (const f of falls) if (f.from && ['impact', 'balance', 'edgeCatch', 'caseKnuckle'].includes(f.why) && !drops.some((q) => Math.hypot(q.s - f.s, q.l - f.l) < 40)) drops.push(f);
  for (const f of drops.slice(0, 3)) {
    const n = send(f.from, (r) => r.falls.some((q) => q.why === f.why && Math.hypot(q.s - f.s, q.l - f.l) < 30), { wide: true, riders: ['careful', 'fast', 'straight', 'careful', 'fast', 'careful'], plan: { track: f.track, lane: f.lane, seconds: 6, once: true } });
    ctx.log(`fall ${f.why} s ${f.s.toFixed(0)} l ${f.l.toFixed(0)} at ${f.v.toFixed(0)} m/s: ${n} of 6 others`);
    // (they all share the first one's flight: who comes from 40 m further up may well pass, and then the ground is not to blame)
    if (n < NOBODY) continue;
    const passed = f.track || place.tunnels ? 0 : [-12, -8, -4, 0, 0, 4, 8, 12].filter((off, i) => {
      const r = run({ who: ['careful', 'fast', 'straight', 'trick'][i % 4], seed: seed(), from: { s: Math.max(212, f.from.s - 40), l: f.from.l + off, v: i < 4 ? 9 : 14, yaw: 0 }, to: f.s + 40, seconds: 20, once: true });
      return !r.falls.length && r.end.s > f.s + 30;
    }).length;
    if (passed < PASS) report('nobody', f.s, f.l, { share: n / 6, what: `${n + 1} of 7 fall (${f.why})`, from: f.from, facts: { why: f.why, speed: Math.round(f.v), passed: `${passed} of 8 from 40 m further up` } });
  }

  if (place.track === undefined && !place.tunnels) {
    // --- Dull: only where the best of the lines finds nothing either ---
    const least = done.map(({ r }) => r.dull).sort((a, b) => a.sec - b.sec)[Math.floor(done.length / 4)];
    if (least.sec > DULL && place.who !== 'keys') report('dull', (least.s0 + least.s1) / 2, least.l, { what: `${least.sec.toFixed(0)} s without a hit, an air or a turn`, facts: { seconds: Math.round(least.sec), from: Math.round(least.s0), to: Math.round(least.s1) } });
    // --- Hits: is there a speed at which one gets there and lands it? ---
    const { s } = plans[0].from, hits = R.hitsIn(g, s + 60, s + 1000, plans[0].from.l, 120).filter((f) => f.runIn !== undefined && !R.onATrack(f.s, f.lateral));
    for (let i = 0; i < 3 && hits.length; i++) {
      const f = hits.splice(Math.floor(rng.next() * hits.length), 1)[0], lip = f.s + f.inRun; let there = 0, landed = 0; const speeds = [], ends = [];
      for (const [who, v] of [['careful', 9], ['straight', 9], ['straight', 14], ['fast', 14], ['straight', 19], ['careful', 14]]) {
        // (landed is who then rides on for a second: a tree 100 m further on is not the jump's doing)
        let at = 0, last = 0, on = 0, then = 0;
        const r = run({ who, seed: seed(), line: f.lateral, from: { s: Math.max(212, f.s - 40), l: f.lateral, v, yaw: 0 }, to: lip + 160, seconds: 25, once: true, each: (p, a, b, t) => { if (last < lip && a >= lip && Math.abs(b - f.lateral) < f.width / 2 + 1 && p.speed > 3) at = p.speed; if (at && p.state.grounded && !p.state.crashed) on += t - then; last = a; then = t; } });
        if (at) { there++; speeds.push(Math.round(at)); const [fell] = r.falls; if (fell && on < 1) ends.push(`${fell.why} ${Math.round(fell.s - lip)} m past the lip`); else landed++; }
      }
      const facts = { lip: Math.round(lip), height: +f.height.toFixed(1), speeds, landed: `${landed} of ${there}`, ends }, from = { s: Math.max(212, f.s - 40), l: f.lateral };
      // (from 40 m above a cross slope may carry everybody off: from close by, and from either side, somebody has to get there)
      const near = () => [0, -15, 15].some((off) => { let at = false, last = 0; const s = Math.max(212, f.s - 20); run({ who: 'straight', seed: seed(), line: f.lateral, from: { s, l: f.lateral + off, v: 9, yaw: Math.atan2(-off, lip - s) }, to: lip + 5, seconds: 15, once: true, each: (p, a, b) => { at ||= last < lip && a >= lip && Math.abs(b - f.lateral) < f.width / 2 + 1 && p.speed > 3; last = a; } }); return at; });
      if (there === 0 && !near()) report('hit-shut', lip, f.lateral, { what: 'none of 9 riders sent at it gets there', from, facts });
      if (landed === 0 && there >= 4) report('hit-dead', lip, f.lateral, { what: `all ${there} who flew it fell`, from, facts });
    }
  }

  // --- The same again: here, and on a mountain laid out from below ---
  if (done.length) {
    const o = { ...done[0].o, once: false, seconds: 25, mark: 12 }, a = run(o), b = run(o);
    // (with its walls, as the game's mountain thread hands a section over: rock that is not laid out yet is not there for the rider)
    const g2 = R.makeGround(tamper), b0 = g2.features.bandOf(o.from.l), k0 = Math.floor(o.from.s / 260);
    for (let k = k0 + 3; k >= k0; k--) for (let q = b0 + 1; q >= b0 - 1; q--) { g2.features.section(k, q); g2.features.iceWalls(k, q); }
    const c = R.ride(g2, { limits: LIMITS, ...o, seconds: 12 });
    for (const [kind, x, y] of [['chance', a, b], ['order', a, c]]) {
      if (found.has('rides/chance')) break;
      const i = y.marks.slice(0, -1).findIndex((m, j) => m !== x.marks[j]);
      if (i >= 0) { const at = i * 0.1; report(kind, o.from.s, o.from.l, { what: `apart after ${at.toFixed(1)} s`, from: o.from, facts: { apart: at, first: x.marks[i], second: y.marks[i], rider: o.who }, everywhere: kind === 'chance' }); }
    }
    // (somebody who does not look round: what is measured is the game, not the rider's head)
    const plain = { ...o, who: 'straight', mark: 0 }; run(plain);
    let cpu = Infinity;
    // (a crowded machine makes the same steps up to five times dearer: scaled by a fixed piece of work, and the best of a few)
    for (let i = 0; i < 5 && cpu > STEP_CPU; i++) { const y = yard(), t = worked(), { steps } = run(plain), used = worked() - t; cpu = Math.min(cpu, used / steps / Math.max(1, (y + yard()) / 2 / YARD)); }
    const bytes = left(R, g, plain);
    if (cpu > STEP_CPU) report('cpu', o.from.s, o.from.l, { what: `${Math.round(cpu)} µs a step`, facts: { cpu: Math.round(cpu) }, everywhere: true });
    if (bytes > STEP_BYTES) report('bytes', o.from.s, o.from.l, { what: `${Math.round(bytes)} bytes a step`, facts: { bytes: Math.round(bytes) }, everywhere: true });
    const sec = (worked() - t0) / 1e6;
    ctx.log(`${km.toFixed(1)} km in ${sec.toFixed(0)} s of work (${(km / sec).toFixed(2)} km/s), ${falls.length} falls, dull ${done.map(({ r }) => r.dull.sec.toFixed(0)).join('/')} s, ${cpu.toFixed(0)} µs and ${bytes.toFixed(0)} bytes a step`);
  }
  return [...found.values()].map(({ kind, s, l, everywhere, ...f }) => ({ ...f, weight: +f.weight.toFixed(2) })).sort((a, b) => b.weight - a.weight);
}

/** What a fixed piece of sums and memory costs right now, µs. */
function yard() {
  const m = new Float64Array(200000), t = worked(); let x = 0;
  for (let k = 0; k < 20; k++) for (let i = 0; i < m.length; i++) { m[(i * 7919) % m.length] += Math.sqrt(i + x); x = m[i] % 3; }
  return worked() - t;
}

/** Bytes a step leaves for the collector, the middle one of many short stretches (one with a collection in it does not count). */
function left(R, g, o) {
  setFlagsFromString('--expose-gc'); const gc = runInNewContext('gc'), got = []; gc();
  let n = 0, was = 0;
  R.ride(g, { limits: LIMITS, ...o, mark: 0, seconds: 15, each: () => { if (n++ % 60) return; const h = process.memoryUsage().heapUsed; if (h > was && was) got.push((h - was) / 60); was = process.memoryUsage().heapUsed; } });
  return got.sort((a, b) => a - b)[got.length >> 1] ?? 0;
}

export const watcher = {
  name: 'rides',
  sees: 'dead stops, jumps, traps, falls for nothing, dull stretches and dear steps on rides through the whole mountain',
  browser: false, places, watch,
};

const at = (id) => places(1).find((p) => p.id === id);
export const plants = [
  { name: 'a wall of snow across the way', place: at('face0-km05-fast'), expect: 'rides/stop', plant: (t) => { t.raise = (s) => (s > 5600 && s < 5606 ? 5 : 0); } },
  { name: 'something solid nobody sees', place: at('face1-km03-straight'), expect: 'rides/unseen-solid', plant: (t) => { t.solid = (s) => Math.abs(s - 3500) < 0.4; } },
  { name: 'a rider who cannot get going', place: at('face3-km02-careful'), expect: 'rides/lifted-out', plant: (t) => { t.after = (st, s) => { if (s > 2500 && s < 2520 && !st.crashed) st.velocity.multiplyScalar(0.9); }; } },
  { name: 'chance in a step', place: at('face0-km02-fast'), expect: 'rides/chance', plant: (t) => { t.after = (st) => { if (!st.crashed) st.velocity.x += (Math.random() - 0.5) * 1e-4; }; } },
];
