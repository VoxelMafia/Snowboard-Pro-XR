import { it } from 'vitest';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { rideTrack } from './trackRider';

/** Not a check but a ride log for whoever shapes a track: TRACK=sunset-triple npx vitest run tests/campaign-report.test.ts */
const id = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env.TRACK;
it.skipIf(!id)('rides the track named in TRACK', () => {
  const t = trackNo(TRACKS.findIndex((d) => d.id === id))!;
  const f = (x: number, n = 1): string => x.toFixed(n);
  const lines = [`${t.def.name}: ${t.finish - t.start} m, reckoned ${f(t.par)} s, ends ${f(t.off[t.finish - t.from]!)} m over the slope, run-out ${f(t.off[t.count - 1]!)} m`];
  for (const h of t.hits) lines.push(`  hit ${h.name.padEnd(14)} at ${String(h.s - t.start).padStart(4)}  v ${f(h.v)}  far ${f(h.far)}  air ${f(h.air, 2)} s  fast ${f(h.top)} m  worst ${f(h.worst)}${h.gap ? `  gap needs ${f(h.gap)} m/s` : ''}`);
  for (const [name, o] of [['plain', {}], ['slow', { keep: 14 }], ['weaving', { weave: 0.35 }], ['left lane', { lane: -6 }], ['right lane', { lane: 6 }], ['no autojump', { pop: false }], ['with tricks', { style: true }]] as const) {
    const r = rideTrack(t, o);
    lines.push(`${name}: ${f(r.time)} s, mean ${f(r.mean)}, max ${f(r.max)}, pace ${r.pace.join(' ')}, wide ${f(r.wide)}, rail ${f(r.rail)} s, points ${Math.round(r.score)}`);
    for (const a of r.airs) lines.push(`    air at ${f(a.s, 0).padStart(4)} v ${f(a.v)}  ${f(a.air, 2)} s  ${f(a.far, 0)} m  hit ${f(a.hit)}  dl ${f(a.dl)} -> ${f(a.land)}`);
    for (const x of r.falls) lines.push(`    FALL at ${f(x.s, 0)} dl ${f(x.dl)} v ${f(x.v)} ${x.why}`);
  }
  console.log(lines.join('\n'));
}, 240000);
