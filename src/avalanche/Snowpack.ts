import { Rng } from '../core/Rng';

/**
 * The day's snowpack: what an avalanche bulletin would say this morning. One seeded "day" per run,
 * pure and headless. Early runs skew toward low danger so the game teaches one idea at a time.
 *
 * Compass sectors run clockwise from north: 0 N, 1 NE, 2 E, 3 SE, 4 S, 5 SW, 6 W, 7 NW.
 * North is world -Z (the mountain's fall line at the summit).
 */
export type DangerLevel = 1 | 2 | 3 | 4 | 5;
export type AvalancheProblem = 'wind slab' | 'storm slab' | 'persistent weak layer' | 'wet snow';
export type ElevationBand = 'alpine' | 'treeline' | 'below treeline';
export type WarningSign = 'whumpfs' | 'shooting cracks' | 'recent slides' | 'rapid warming';

export const DANGER_NAMES: readonly string[] = ['', 'Low', 'Moderate', 'Considerable', 'High', 'Very high'];
/** European danger scale colours, 1..5. */
export const DANGER_COLOURS: readonly string[] = ['', '#ccff66', '#ffff00', '#ff9900', '#ff0000', '#9a0000'];
export const SECTOR_NAMES: readonly string[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export interface Snowpack {
  /** Which run of the visit this day belongs to (0 = first). */
  readonly day: number;
  readonly danger: DangerLevel;
  readonly problem: AvalancheProblem;
  /** Loaded aspects, one flag per compass sector (true = loaded / where the problem lives). */
  readonly loaded: readonly boolean[];
  /** Where the problem is worst. */
  readonly elevation: ElevationBand;
  /** New snow in the last 48 h, cm. */
  readonly newSnowCm: number;
  /** Sector the wind blew FROM. */
  readonly windFrom: number;
  /** 0 calm .. 3 strong. */
  readonly windStrength: 0 | 1 | 2 | 3;
  readonly signs: readonly WarningSign[];
}

const PROBLEMS: readonly AvalancheProblem[] = ['wind slab', 'storm slab', 'persistent weak layer', 'wet snow'];

/** The day for run `day` of a visit on world `seed`. Same inputs, same day. */
export function makeSnowpack(seed: number, day: number): Snowpack {
  const r = new Rng(seed ^ 0x5a0c).fork(day + 1);
  // The ceiling rises with experience: runs 0-1 at most moderate, then considerable, then anything.
  const cap = day < 2 ? 2 : day < 4 ? 3 : 5;
  const danger = (1 + Math.min(cap - 1, Math.floor(r.next() * cap))) as DangerLevel;
  // Early days teach the easy-to-see problem first: wind slab.
  const problem = day < 2 ? 'wind slab' : PROBLEMS[Math.floor(r.next() * PROBLEMS.length)]!;
  const windFrom = Math.floor(r.next() * 8);
  const windStrength = (problem === 'wind slab' ? 2 + Math.floor(r.next() * 2) : Math.floor(r.next() * 3)) as 0 | 1 | 2 | 3;
  const loaded = new Array<boolean>(8).fill(false);
  if (problem === 'wind slab') {
    // Snow is scoured off the windward side and dropped on the lee: the sectors facing away from the wind.
    const lee = (windFrom + 4) % 8;
    loaded[lee] = loaded[(lee + 1) % 8] = loaded[(lee + 7) % 8] = true;
  } else if (problem === 'wet snow') {
    // The sun works on the south half.
    loaded[3] = loaded[4] = loaded[5] = true;
    if (danger >= 3) loaded[2] = loaded[6] = true;
  } else if (problem === 'storm slab') {
    loaded.fill(true);
  } else {
    // A buried weak layer survives on shady slopes.
    loaded[7] = loaded[0] = loaded[1] = true;
    if (danger >= 3) loaded[2] = loaded[6] = true;
  }
  const elevation: ElevationBand = problem === 'wet snow' ? 'below treeline' : r.next() < 0.75 ? 'alpine' : 'treeline';
  const newSnowCm = problem === 'storm slab' ? Math.round(30 + r.next() * 30 + danger * 5)
    : problem === 'wet snow' ? 0 : Math.round(r.next() * 10 * danger);
  const signs: WarningSign[] = [];
  // The higher the danger the more the snowpack shouts.
  const chance = (danger - 1) * 0.22;
  if (problem !== 'wet snow' && r.next() < chance) signs.push('whumpfs');
  if ((problem === 'wind slab' || problem === 'storm slab') && r.next() < chance) signs.push('shooting cracks');
  if (danger >= 3 && r.next() < chance + 0.1) signs.push('recent slides');
  if (problem === 'wet snow') signs.push('rapid warming');
  return { day, danger, problem, loaded, elevation, newSnowCm, windFrom, windStrength, signs };
}

/** Compass sector (0 N .. 7 NW) of a world direction (x, z) in the horizontal plane; north = -Z, east = +X. */
export function sectorOf(x: number, z: number): number {
  const bearing = Math.atan2(x, -z); // clockwise from north
  return ((Math.round(bearing / (Math.PI / 4)) % 8) + 8) % 8;
}
