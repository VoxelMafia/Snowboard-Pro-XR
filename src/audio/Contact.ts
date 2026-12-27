import type { SurfaceType } from '../physics/SurfaceModel';
import type { RideAudioState } from './SoundSystem';

/** How loud each part of a slide on steel or wood is (0..1), and how bright. */
export interface RailMix {
  /** Base and edge scraping along steel. */
  scrape: number;
  /** The tube singing under them: its notes stay, whatever the speed. */
  ring: number;
  /** Along a trunk. */
  wood: number;
  /** Playback speed of the scraping (never of the ring). */
  rate: number;
  cutoff: number;
  ringCutoff: number;
}

/** How loud each part of a landing is, 0..1. */
export interface LandingMix {
  powder: number;
  firm: number;
  /** The deep blow of a big drop. */
  big: number;
  /** The clip from Darius's footage under it: the heavy one, or the short stomp. */
  footage: number;
  heavy: boolean;
  cutoff: number;
  /** How far wind and slide step back for it. */
  dip: number;
}

const unit = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (a: number, b: number, x: number): number => { const t = unit((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/**
 * Sliding on something hard. Loudness goes with the root of speed times load, and the roughness passes faster, so the
 * scraping rises in pitch while the thing scraped keeps its own notes (van den Doel, Kry, Pai: FoleyAutomatic, 2001).
 */
export function railMix(s: RideAudioState, out: RailMix): RailMix {
  const speed = Math.abs(s.railSpeed ?? s.speed), across = unit(s.railAcross ?? 0);
  const on = s.rail && !s.crashed && !s.runOver ? ease(0.3, 2.5, speed) * (1 - unit(s.veil) * 0.55) : 0;
  const drive = on * Math.sqrt(unit(speed / 20));
  const wood = s.railSurface === 'wood';
  out.scrape = wood ? 0 : drive * (0.62 + 0.3 * across);
  // A closed box rings less than an open tube.
  out.ring = wood ? 0 : drive * (0.3 + 0.28 * across) * (s.rail === 'box' ? 0.45 : 1);
  out.wood = wood ? drive * (0.75 + 0.2 * across) : 0;
  out.rate = 0.78 + 0.5 * unit(speed / 24);
  out.cutoff = 2200 + 9000 * unit(speed / 20);
  out.ringCutoff = 1500 + 5000 * unit(speed / 20);
  return out;
}

/** How soft each snow is to land in, 0 (ice) .. 1 (bottomless). */
const SOFT: Readonly<Record<SurfaceType, number>> = { powder: 1, crud: 0.6, windcrust: 0.3, groomer: 0.15, ice: 0, glacier: 0, water: 0.8 };

/**
 * Coming down after `air` seconds with `impact` m/s into the snow. A good landing on a steep slope hardly hits it at all,
 * and still has to be heard after a long flight: so the time in the air counts too.
 */
export function landingMix(surface: SurfaceType, impact: number, air: number, sketchy: boolean, out: LandingMix): LandingMix {
  const soft = SOFT[surface];
  const force = unit(Math.max(impact / 9, Math.min(0.75, air * 0.32)) + (sketchy ? 0.1 : 0));
  const loud = 0.3 + 0.7 * Math.sqrt(force);
  out.powder = loud * Math.sqrt(soft) * 0.95;
  out.firm = loud * Math.sqrt(1 - soft) * 0.9;
  out.big = ease(0.4, 0.95, force) * 0.8;
  out.heavy = impact >= 4.8 || sketchy;
  out.footage = (out.heavy ? 0.2 : 0.12) + 0.28 * force;
  out.cutoff = 2600 + 9000 * force;
  out.dip = 0.25 + 0.35 * force;
  return out;
}
