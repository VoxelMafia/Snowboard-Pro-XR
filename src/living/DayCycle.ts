import type * as THREE from 'three';

/** Metres of riding for one whole day, morning to morning. */
export const DAY_LENGTH = 24000;

/**
 * One look of the sky: everything the time of day changes, as plain numbers (linear colour).
 * Always perfect weather: only the light moves.
 */
const FIELDS = [
  'elev', // light above the horizon, rad (the sun by day, the moon by night)
  'sunR', 'sunG', 'sunB', 'sunI', // the direct light and its strength
  'skyR', 'skyG', 'skyB', 'gndR', 'gndG', 'gndB', 'fillI', // fill from the sky and bounce from the snow
  'fogR', 'fogG', 'fogB', // air between here and the far peaks
  'zenR', 'zenG', 'zenB', // top of the sky
  'horR', 'horG', 'horB', // horizon under the light
  'coolR', 'coolG', 'coolB', // horizon away from the light
  'glowR', 'glowG', 'glowB', // glow of the air around the light
  'hazeR', 'hazeG', 'hazeB', // valley haze below the horizon
  'discR', 'discG', 'discB', // the disc itself
  'dim', // cloud brightness
  'night', // 0 day .. 1 night (stars, glowing flakes)
] as const;
type Field = (typeof FIELDS)[number];
const N = FIELDS.length;
const IDX = Object.fromEntries(FIELDS.map((f, i) => [f, i])) as Record<Field, number>;

const DEG = Math.PI / 180;
/** Golden hour: the game's own look, exactly as the scene is built (the north-star photo). */
const GOLD: readonly number[] = [
  14.5 * DEG, 1, 0.775, 0.578, 3.6, 0.275, 0.445, 0.888, 0.552, 0.658, 0.855, 0.85,
  0.40, 0.54, 0.80, 0.028, 0.159, 0.631, 1, 0.694, 0.392, 0.46, 0.66, 1.0, 1.0, 0.62, 0.30,
  0.584, 0.672, 0.791, 1, 0.624, 0.296, 1, 0,
];
const LATE_MORNING: readonly number[] = [
  32 * DEG, 1, 0.90, 0.78, 3.8, 0.27, 0.45, 0.92, 0.56, 0.67, 0.87, 0.95,
  0.41, 0.57, 0.86, 0.025, 0.15, 0.64, 0.85, 0.78, 0.66, 0.44, 0.65, 1.0, 0.55, 0.42, 0.30,
  0.58, 0.68, 0.82, 1, 0.86, 0.66, 1, 0,
];
const MIDDAY: readonly number[] = [
  56 * DEG, 1, 0.97, 0.92, 4.0, 0.24, 0.44, 0.95, 0.58, 0.69, 0.88, 1.0,
  0.40, 0.58, 0.92, 0.018, 0.12, 0.60, 0.62, 0.76, 0.98, 0.42, 0.64, 1.0, 0.22, 0.20, 0.18,
  0.56, 0.68, 0.86, 1, 0.96, 0.88, 1, 0,
];
const SUNSET: readonly number[] = [
  3.5 * DEG, 1, 0.46, 0.20, 3.0, 0.30, 0.30, 0.72, 0.66, 0.50, 0.58, 0.78,
  0.48, 0.37, 0.52, 0.04, 0.085, 0.42, 1.0, 0.40, 0.14, 0.52, 0.38, 0.68, 1.0, 0.34, 0.10,
  0.70, 0.46, 0.46, 1, 0.42, 0.13, 0.9, 0,
];
const DUSK: readonly number[] = [
  2 * DEG, 0.6, 0.45, 0.7, 0.12, 0.20, 0.22, 0.60, 0.32, 0.32, 0.58, 0.72,
  0.15, 0.16, 0.36, 0.015, 0.03, 0.19, 0.55, 0.22, 0.26, 0.13, 0.15, 0.42, 0.5, 0.16, 0.18,
  0.18, 0.18, 0.38, 0, 0, 0, 0.45, 0.35,
];
/** Bright full moon: cold light, hard shadows on the snow, the air itself faintly lit. */
const NIGHT: readonly number[] = [
  40 * DEG, 0.50, 0.68, 1.0, 1.25, 0.07, 0.17, 0.40, 0.10, 0.20, 0.38, 0.62,
  0.030, 0.055, 0.13, 0.003, 0.008, 0.032, 0.05, 0.10, 0.20, 0.025, 0.05, 0.13, 0.10, 0.18, 0.36,
  0.035, 0.065, 0.15, 0.42, 0.50, 0.58, 0.10, 1,
];
const LATE_NIGHT: readonly number[] = NIGHT.map((v, i) => (i === 0 ? 30 * DEG : v));
const DAWN: readonly number[] = [
  2 * DEG, 0.6, 0.5, 0.7, 0.10, 0.24, 0.26, 0.62, 0.36, 0.34, 0.58, 0.72,
  0.19, 0.19, 0.38, 0.02, 0.045, 0.24, 0.75, 0.36, 0.34, 0.19, 0.21, 0.48, 0.7, 0.28, 0.26,
  0.28, 0.25, 0.42, 0, 0, 0, 0.5, 0.4,
];
const SUNRISE: readonly number[] = [
  4 * DEG, 1, 0.52, 0.32, 2.8, 0.36, 0.38, 0.80, 0.72, 0.56, 0.66, 0.8,
  0.50, 0.42, 0.60, 0.04, 0.11, 0.48, 1.0, 0.48, 0.28, 0.58, 0.47, 0.76, 1.0, 0.40, 0.22,
  0.76, 0.55, 0.58, 1, 0.48, 0.22, 0.95, 0,
];

/** The day as the run goes down: where in the 24 km each look sits (0..1), morning first and last. */
export const PHASES: readonly { at: number; name: string; look: readonly number[] }[] = [
  { at: 0.00, name: 'morning', look: GOLD },
  { at: 0.07, name: 'late morning', look: LATE_MORNING },
  { at: 0.16, name: 'midday', look: MIDDAY },
  { at: 0.24, name: 'afternoon', look: LATE_MORNING },
  // Sundown is stretched (Darius 2026-12-21): golden hour to dusk is ~6.7 km of riding, twice the
  // old span, while real golden hour is the short magic part of the day. Midday gives way for it.
  { at: 0.32, name: 'golden hour', look: GOLD },
  { at: 0.48, name: 'sunset', look: SUNSET },
  { at: 0.60, name: 'dusk', look: DUSK },
  { at: 0.67, name: 'night', look: NIGHT },
  { at: 0.86, name: 'late night', look: LATE_NIGHT },
  { at: 0.925, name: 'dawn', look: DAWN },
  { at: 0.965, name: 'sunrise', look: SUNRISE },
  { at: 1.00, name: 'morning', look: GOLD },
];

/** What the cycle writes to (the scene's own objects, changed in place). */
export interface DayTargets {
  sunDir: THREE.Vector3;
  /** The same as it stands over today's slope, whatever side is ridden. */
  sunHome?: THREE.Vector3;
  sun: THREE.DirectionalLight;
  fill: THREE.HemisphereLight;
  fog: THREE.Color;
  palette: { zenith: THREE.Color; horizon: THREE.Color; sun: THREE.Color; haze: THREE.Color };
  sky: { cool: THREE.Color; glow: THREE.Color; dim: { value: number }; night: { value: number } };
  range: { sun: THREE.Color; sky: THREE.Color; haze: THREE.Color; hazeWarm: THREE.Color };
}

const smooth = (t: number): number => t * t * (3 - 2 * t);

/**
 * A 24 km run is one day: morning at the top, midday, golden hour, sunset, dusk, a bright-moon
 * night, dawn, and morning again. The time is the distance ridden down the mountain, so the light
 * only changes as fast as the rider goes. No weather: every hour is a perfect one.
 * Nothing is allocated after construction.
 */
export class DayCycle {
  /** The look right now (see FIELDS). */
  readonly now = new Float32Array(N);
  /** 0..1 through the day and the name of the hour (for tests and the debug read-out). */
  phase = 0;
  hour = 'morning';
  private azX: number;
  private azZ: number;
  private readonly homeX: number;
  private readonly homeZ: number;
  private applied = -1;

  constructor(private readonly to: DayTargets | null) {
    const d = to?.sunDir, h = d ? Math.hypot(d.x, d.z) : 1;
    this.homeX = this.azX = d ? d.x / h : 0.62;
    this.homeZ = this.azZ = d ? d.z / h : -0.785;
    this.set(0);
  }

  get night(): number { return this.now[IDX.night]!; }
  get(field: Field): number { return this.now[IDX[field]]!; }

  /** Where the day starts at the top (0..1): the hour picked before the drop. */
  start = 0;

  /** The time for a distance down the mountain, metres. */
  ride(distance: number): void {
    const p = this.start + distance / DAY_LENGTH;
    this.set(p - Math.floor(p));
  }

  /** The sun stands this much further round, radians clockwise from above (render/Sun.sunTurn). */
  face(turn: number): void {
    const c = Math.cos(turn), s = Math.sin(turn);
    this.azX = this.homeX * c - this.homeZ * s;
    this.azZ = this.homeX * s + this.homeZ * c;
    if (this.to) this.apply(this.to);
  }

  /** Set the time directly, 0..1 (0 = morning). */
  set(phase: number): void {
    this.phase = phase;
    let k = 0;
    while (k < PHASES.length - 2 && PHASES[k + 1]!.at <= phase) k++;
    const a = PHASES[k]!, b = PHASES[k + 1]!;
    const u = Math.min(1, Math.max(0, (phase - a.at) / (b.at - a.at))), t = smooth(u);
    for (let i = 0; i < N; i++) this.now[i] = a.look[i]! + (b.look[i]! - a.look[i]!) * t;
    this.hour = u < 0.5 ? a.name : b.name;
    // Too small a step to see: leave the scene alone (the light moves over kilometres).
    if (this.to && Math.abs(phase - this.applied) > 2e-5) { this.applied = phase; this.apply(this.to); }
  }

  private apply(to: DayTargets): void {
    const v = this.now, e = Math.max(2 * DEG, v[0]!), c = Math.cos(e);
    to.sunDir.set(this.azX * c, Math.sin(e), this.azZ * c);
    to.sunHome?.set(this.homeX * c, Math.sin(e), this.homeZ * c);
    to.sun.color.setRGB(v[1]!, v[2]!, v[3]!);
    to.sun.intensity = v[4]!;
    to.fill.color.setRGB(v[5]!, v[6]!, v[7]!);
    to.fill.groundColor.setRGB(v[8]!, v[9]!, v[10]!);
    to.fill.intensity = v[11]!;
    to.fog.setRGB(v[12]!, v[13]!, v[14]!);
    to.palette.zenith.setRGB(v[15]!, v[16]!, v[17]!);
    to.palette.horizon.setRGB(v[18]!, v[19]!, v[20]!);
    to.sky.cool.setRGB(v[21]!, v[22]!, v[23]!);
    to.sky.glow.setRGB(v[24]!, v[25]!, v[26]!);
    to.palette.haze.setRGB(v[27]!, v[28]!, v[29]!);
    to.palette.sun.setRGB(v[30]!, v[31]!, v[32]!);
    to.sky.dim.value = v[33]!;
    to.sky.night.value = v[34]!;
    // The far range is lit by the same light and sits in the same air.
    const s = v[4]! / 3.6;
    to.range.sun.setRGB(v[1]! * s, v[2]! * s * 1.03, v[3]! * s);
    to.range.sky.setRGB(v[12]! * 1.05, v[13]! * 1.04, v[14]! * 1.07);
    to.range.haze.setRGB(v[12]!, v[13]!, v[14]!);
    to.range.hazeWarm.setRGB(Math.min(1, v[12]! * 2.5), v[13]! * 1.48, v[14]! * 0.7);
  }
}
