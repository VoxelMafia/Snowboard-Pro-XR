import { expect, it } from 'vitest';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { easySpeed } from '../src/vr/VrRide';

// Not a test but the search behind src/vr/CalmStart.ts, some minutes long. Run it again when the mountain changes:
//   VITE_CALM_SCAN=1 npx vitest run tests/calm-scan.test.ts --disable-console-intercept
// It looks for the smoothest 460 m with nothing to hit nearby, then rides the best ones for a minute.
it.runIf(import.meta.env.VITE_CALM_SCAN)('finds the smoothest open slope', () => {
  const seed = 1337, sp = new SlopeSpline({ seed }), f = new FeaturePlacer(seed);
  const t = new ChunkGenerator(sp, { seed, decorate: f.decorate, surfaceAt: (s, l) => f.surfaceAt(s, l), lipAt: (s, l) => f.lipAt(s, l), depthAt: (s, l) => f.snowDepth(s, l) });
  f.attach(t);
  const w = new Float64Array(2), q = new Float64Array(2), LEN = 460, D = 5, S0 = 320, S1 = 2600, deg = 57.3;
  const near = (s: number, l: number, reach: number): number => {
    let o = 0;
    // Rails, logs and cables: the view glides over the snow and must never have to go through one.
    sp.toWorldXZ(s, l, w);
    for (const r of f.near(w[0]!, w[1]!)) {
      const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z, k = Math.max(0, Math.min(1, ((w[0]! - r.a.x) * dx + (w[1]! - r.a.z) * dz) / (dx * dx + dz * dz)));
      if (Math.hypot(r.a.x + k * dx - w[0]!, r.a.z + k * dz - w[1]!) < 14) o++;
    }
    for (let d = -reach; d <= reach; d += 4) { sp.toWorldXZ(s, l + d, w); if (f.obstacleAt(w[0]!, w[1]!, 2) || f.waterAt(s, l + d) > 0.1) o++; }
    return o;
  };
  const rows: { s: number; l: number; text: string; score: number }[] = [];
  for (let l = -520; l <= 520; l += 13) {
    const h: number[] = [], sd: number[] = [], ob: number[] = [];
    for (let s = S0; s < S1 + LEN + 20; s += D) {
      h.push(t.heightLocal(s, l));
      sd.push(Math.abs(Math.atan2(t.heightLocal(s, l + 6) - t.heightLocal(s, l - 6), 12) * deg));
      ob.push(near(s, l, 20));
    }
    const a = h.slice(1).map((x, i) => Math.atan2(h[i]! - x, D) * deg), n = LEN / D;
    for (let i = 0; i + n < a.length - 2; i += 4) {
      let max = 0, min = 99, sum = 0, bump = 0, side = 0, o = 0;
      for (let j = i; j < i + n; j++) {
        max = Math.max(max, a[j]!); min = Math.min(min, a[j]!); sum += a[j]!; side = Math.max(side, sd[j]!); o += ob[j]!;
        if (j > i) bump = Math.max(bump, Math.abs(a[j]! - a[j - 1]!));
      }
      const score = bump * 1.5 + Math.max(0, max - 18) * 1.5 + Math.max(0, 8 - min) * 1.5 + sum / n + side * 0.5 + o;
      rows.push({ s: S0 + i * D, l, score, text: `mean ${(sum / n).toFixed(1)} min ${min.toFixed(1)} max ${max.toFixed(1)} side ${side.toFixed(1)} bump ${bump.toFixed(1)} near ${o}` });
    }
  }
  rows.sort((a, b) => a.score - b.score);
  const out: { score: number; text: string }[] = [];
  for (const r of rows.slice(0, 60)) {
    const p = new SnowboardPhysics(t, { ...ARCADE_PHYSICS }, undefined, f, f), inp = createInput();
    inp.assist = 0.6;
    sp.toWorldXZ(r.s, r.l, w);
    const h = sp.heading(r.s);
    p.reset(w[0]!, w[1]!, Math.sin(h), -Math.cos(h), 3);
    let run = 0, longest = 0, airs = 0, slow = 99, side = 0, s = r.s, i = 0;
    for (; i < 62 * 120 && !p.state.crashed; i++) {
      p.step(inp, 1 / 120);
      easySpeed(p.state.velocity, 7, 1 / 120);
      if (p.state.grounded) run = 0; else { if (!run) airs++; longest = Math.max(longest, ++run / 120); }
      if (i > 600) slow = Math.min(slow, p.speed);
      if (i % 60 === 0) { sp.project(p.state.position.x, p.state.position.z, s, q); s = q[0]!; side = Math.max(side, Math.abs(q[1]! - r.l)); }
    }
    const rode = i / 120;
    out.push({ score: r.score + (rode < 61 ? 200 : 0) + longest * 40 + Math.max(0, 5 - slow) * 10, text: `s${r.s} l${r.l} ${r.score.toFixed(0)} ${r.text} | rode ${rode.toFixed(0)} s ${(s - r.s).toFixed(0)} m, airs ${airs} longest ${longest.toFixed(2)} s, slowest ${slow.toFixed(1)}, drift ${side.toFixed(0)} ${p.state.crashReason ?? ''}` });
  }
  out.sort((a, b) => a.score - b.score);
  console.info(out.slice(0, 25).map((o) => `${o.score.toFixed(0)} ${o.text}`).join('\n'));
  expect(out.length).toBeGreaterThan(0);
}, 1_800_000);
