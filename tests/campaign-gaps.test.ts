import { it } from 'vitest';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { rideTrack } from './trackRider';

/** Not a check but a table for whoever shapes a track: GAPS=skylight,spine-wall (or GAPS=all) npx vitest run tests/campaign-gaps.test.ts prints the longest stretches without air or a rail. */
const ask = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env.GAPS;
it.skipIf(!ask)('lists the longest stretches without air', () => {
  const lines: string[] = [];
  TRACKS.forEach((d, n) => {
    if (ask !== 'all' && !ask!.split(',').includes(d.id)) return;
    const t = trackNo(n)!, long = t.finish - t.start;
    for (const [name, o] of [['plain', {}], ['weaving', { weave: 0.35 }], ['left', { lane: -6 }], ['right', { lane: 6 }], ['tricks', { style: true }]] as const) {
      // (a rail is no dry stretch)
      const busy: [number, number][] = [];
      let on = NaN, last = 0;
      const r = rideTrack(t, { ...o, each: ({ state, s }) => {
        last = s - t.start;
        if (state.rail) { if (on !== on) on = last; } else if (on === on) { busy.push([on, last]); on = NaN; }
      } }), gaps: [number, number][] = [];
      for (const a of r.airs) busy.push([a.s, a.s + a.far]);
      busy.push([long, long]);
      let from = 0;
      for (const [a, b] of busy.sort((x, y) => x[0] - y[0])) { gaps.push([from, a]); from = Math.max(from, b); }
      const worst = gaps.map(([a, b]) => [a, b, (b - a) / r.mean] as const).filter((g) => g[2] > 5).map(([a, b, s]) => `${a.toFixed(0)}-${b.toFixed(0)} (${s.toFixed(0)} s)`);
      lines.push(`${d.id.padEnd(15)} ${name.padEnd(8)} ${r.time.toFixed(1)} s, ${r.airs.length} airs, hardest ${Math.max(0, ...r.airs.map((a) => a.hit)).toFixed(1)}, points ${Math.round(r.score)}, falls ${r.falls.map((x) => `${x.s.toFixed(0)}:${x.why}`).join(' ') || 0}; dry ${worst.join(' ') || '-'}`);
    }
  });
  console.log(lines.join('\n'));
}, 900000);
