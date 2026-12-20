import { hash2 } from '../core/Rng';
import type { Feature } from '../terrain/FeaturePlacer';

/** Cuts a mark that is already there into the track map (RiderTracks.mark), world x/z. */
export type MarkFn = (x0: number, z0: number, x1: number, z1: number, halfWidth: number, depth: number, half?: number) => void;
type ToWorld = (s: number, l: number, out: Float64Array) => unknown;

/** Boot prints: stride along a walk, half width and depth of a print, half its length. */
const STRIDE = 0.78, BOOT_W = 0.075, BOOT_D = 0.7, BOOT_L = 0.11;

const a = new Float64Array(2), b = new Float64Array(2);

/**
 * What a crew leaves around a kicker it built: the bootpack it walked up beside the ramp, prints
 * trodden all over round the lip and the knuckle, shovel scrapes where snow was thrown, maybe a
 * sled that hauled the tools in, and the test hit somebody rode off it, landing and riding out.
 * All of it different from kicker to kicker (seeded by its spot), cut into the powder once with
 * everyone's tracks, so it costs nothing to draw. Roughly 90-120 marks.
 */
export function markKickerSite(mark: MarkFn, toWorld: ToWorld, f: Feature, hw: number): void {
  const seed = hash2(Math.round(f.s * 4), Math.round(f.lateral * 4));
  let n = 0;
  const rnd = (): number => (hash2(seed, n++) >>> 8) / 16777216;
  const lip = f.s + f.inRun, side = rnd() < 0.5 ? -1 : 1;
  const seg = (s0: number, l0: number, s1: number, l1: number, w: number, d: number, half?: number): void => {
    toWorld(s0, l0, a); toWorld(s1, l1, b);
    mark(a[0]!, a[1]!, b[0]!, b[1]!, w, d, half);
  };
  const boot = (s: number, l: number, ds: number, dl: number): void => {
    const k = BOOT_L / (Math.hypot(ds, dl) || 1);
    seg(s, l, s + ds * k, l + dl * k, BOOT_W, BOOT_D * (0.75 + 0.3 * rnd()), BOOT_L);
  };

  // The bootpack: from the knuckle up the side of the kicker to the top of the run-in, a wandering
  // line of prints (left, right) that zigzags a little where the slope steepens.
  const top = f.s - 2 - 6 * rnd(), foot = lip + 4 + 6 * rnd();
  const off = hw + 2.2 + 2.5 * rnd(), wob = 0.6 + 1.2 * rnd(), ph = rnd() * 6.28;
  const steps = Math.min(56, Math.round((foot - top) / STRIDE));
  for (let i = 0; i < steps; i++) {
    const t = i / steps, s = foot - (foot - top) * t;
    const l = f.lateral + side * (off + Math.sin(ph + t * 7) * wob) + (i % 2 ? 0.14 : -0.14);
    boot(s, l, -1, Math.cos(ph + t * 7) * wob * 0.15);
  }

  // Trodden round the lip and onto the knuckle (shaping, packing, looking at the landing).
  for (let i = 0; i < 18; i++) {
    const s = lip - 3 + 9 * rnd(), l = f.lateral + (2 * rnd() - 1) * (hw + 2.5);
    if (Math.abs(l - f.lateral) < hw && s < lip + 0.5) continue; // (the ramp itself is packed smooth)
    const h = rnd() * 6.28;
    boot(s, l, Math.cos(h), Math.sin(h));
  }

  // Shovel scrapes either side of the ramp, where the snow for it was dug and thrown on.
  for (let i = 0; i < 5; i++) {
    const sd = rnd() < 0.5 ? -1 : 1, s = f.s + f.runIn! + (f.inRun - f.runIn!) * rnd(), l = f.lateral + sd * (hw + 1 + 2 * rnd());
    seg(s, l, s + 0.3 * rnd(), l + sd * (0.4 + 0.4 * rnd()), 0.14 + 0.06 * rnd(), 0.25 + 0.15 * rnd(), 0.2);
  }

  // A sled that hauled the shovels in (one site in two): a pair of runners curving in from the side.
  if (rnd() < 0.5) {
    const from = (rnd() < 0.5 ? -1 : 1) * (24 + 14 * rnd()), s0 = lip - 30 - 20 * rnd(), s1 = lip - 2 + 6 * rnd();
    const l1 = f.lateral + Math.sign(from) * (hw + 3 + 2 * rnd());
    for (let i = 0; i < 14; i++) {
      const p = (t: number, r: number): [number, number] => {
        const q = 1 - t, s = q * s0 + t * s1, l = f.lateral + from * q * q + (l1 - f.lateral) * (1 - q * q);
        return [s, l + r];
      };
      for (const r of [-0.28, 0.28]) {
        const [sa, la] = p(i / 14, r), [sb, lb] = p((i + 1) / 14, r);
        seg(sa, la, sb, lb, 0.05, 0.45);
      }
    }
  }

  // The test hit: landed a little left or right of the middle, carved out across the landing.
  const land = lip + 9 + 0.9 * f.height * (4 + 3 * rnd()), drift = (2 * rnd() - 1) * 1.2, turn = (rnd() < 0.5 ? -1 : 1) * (3 + 5 * rnd());
  seg(land - 0.6, f.lateral + drift, land + 0.6, f.lateral + drift, 0.45, 0.8, 0.5); // (the bomb hole of the landing)
  for (let i = 0; i < 18; i++) {
    const t0 = i / 18, t1 = (i + 1) / 18;
    seg(land + t0 * 30, f.lateral + drift + turn * Math.sin(t0 * 3.1), land + t1 * 30, f.lateral + drift + turn * Math.sin(t1 * 3.1), 0.14, 0.6);
  }
}
