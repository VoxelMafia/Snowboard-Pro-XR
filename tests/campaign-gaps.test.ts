import { it } from 'vitest';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { rideTrack } from './trackRider';

/** Not a check but a table for whoever shapes a track: GAPS=skylight,spine-wall (or GAPS=all) npx vitest run tests/campaign-gaps.test.ts prints the longest stretches without air. */
const ask = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env.GAPS;
it.skipIf(!ask)('lists the longest stretches without air', () => {
  const lines: string[] = [];
  TRACKS.forEach((d, n) => {
    if (ask !== 'all' && !ask!.split(',').includes(d.id)) return;
    const t = trackNo(n)!, long = t.finish - t.start;
    for (const [name, o] of [['plain', {}], ['weaving', { weave: 0.35 }], ['left', { lane: -6 }], ['right', { lane: 6 }], ['tricks', { style: true }]] as const) {
      const r = rideTrack(t, o), gaps: [number, number][] = [];
      let from = 0;
      for (const a of [...r.airs.filter((x) => x.air > 0.4), { s: long, far: 0 }]) { gaps.push([from, a.s]); from = a.s + a.far; }
      const worst = gaps.map(([a, b]) => [a, b, (b - a) / r.mean] as const).filter((g) => g[2] > 5).map(([a, b, s]) => `${a.toFixed(0)}-${b.toFixed(0)} (${s.toFixed(0)} s)`);
      lines.push(`${d.id.padEnd(15)} ${name.padEnd(8)} ${r.time.toFixed(1)} s, ${r.airs.length} airs, hardest ${Math.max(0, ...r.airs.map((a) => a.hit)).toFixed(1)}, points ${Math.round(r.score)}, falls ${r.falls.map((x) => `${x.s.toFixed(0)}:${x.why}`).join(' ') || 0}; dry ${worst.join(' ') || '-'}`);
    }
  });
  console.log(lines.join('\n'));
}, 900000);
