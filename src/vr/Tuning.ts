/**
 * Every number that decides how the body steers the board in the headset, in one place, so a first
 * session on a real Quest can set them without touching code:
 *   - in the headset: open diagnostics (grip squeeze), then thumbstick up/down picks a value and
 *     left/right changes it; the change applies at once and is remembered on that device;
 *   - on the page: ?t_<key>=<value> (e.g. ?t_dead=0.1&t_gaze=0.5), or window.__tune.set('dead', 0.1);
 *   - ?t_reset drops everything remembered and goes back to the defaults below.
 */
export interface TuneDef { key: string; label: string; def: number; min: number; max: number; step: number }

export const TUNE_DEFS = [
  { key: 'sens', label: 'lean sensitivity', def: 1, min: 0.5, max: 2, step: 0.05 },
  { key: 'dead', label: 'dead zone', def: 0.15, min: 0, max: 0.25, step: 0.01 },
  { key: 'expo', label: 'fine control (expo)', def: 0.45, min: 0, max: 0.9, step: 0.05 },
  { key: 'lead', label: 'lean anticipation s', def: 0.07, min: 0, max: 0.2, step: 0.01 },
  { key: 'smooth', label: 'lean filter Hz', def: 6, min: 1.5, max: 20, step: 0.5 },
  { key: 'tilt', label: 'head tilt share', def: 0, min: 0, max: 1, step: 0.05 },
  { key: 'recentre', label: 'auto centre s (0 off)', def: 4, min: 0, max: 30, step: 1 },
  { key: 'leanShare', label: 'lean: share of the steering', def: 0.6, min: 0, max: 1, step: 0.05 },
  { key: 'hold', label: 'edge holds steady (tension)', def: 0.6, min: 0, max: 1, step: 0.05 },
  { key: 'gaze', label: 'look steers: strength', def: 1, min: 0, max: 1.5, step: 0.05 },
  { key: 'gazeRate', label: 'look steers: quickness', def: 10, min: 4, max: 25, step: 1 },
  { key: 'gazeLead', label: 'look steers: eases off early s', def: 0.18, min: 0, max: 0.5, step: 0.02 },
  { key: 'free', label: 'free look deg', def: 5, min: 0, max: 60, step: 1 },
  { key: 'full', label: 'look for a full turn deg', def: 34, min: 10, max: 90, step: 1 },
  { key: 'aim', label: 'view centre = line of travel', def: 1, min: 0, max: 1, step: 0.1 },
  { key: 'boardOpen', label: 'board drawn turned off the line of travel deg (0 = nose points where you ride)', def: 0, min: 0, max: 60, step: 1 },
  { key: 'look', label: 'head turn = straight deg (start)', def: 55, min: 20, max: 90, step: 1 },
  { key: 'lookAdapt', label: 'straight-ahead follows s (0 off)', def: 6, min: 0, max: 60, step: 1 },
  { key: 'shoulder', label: 'shoulder line share', def: 0.25, min: 0, max: 1, step: 0.05 },
  { key: 'shoulderAdapt', label: 'shoulder habit follows s (0 off)', def: 6, min: 0, max: 30, step: 1 },
  { key: 'scrub', label: 'open shoulders brake', def: 0.2, min: 0, max: 1, step: 0.05 },
  { key: 'snake', label: 'snake: twist-to-edge', def: 0.3, min: 0, max: 1.5, step: 0.05 },
  { key: 'snakeDeg', label: 'snake: twist for full edge deg', def: 22, min: 8, max: 60, step: 1 },
  { key: 'bodySpin', label: 'air spin = your own turn (0 never, 1 standing, 2 always)', def: 1, min: 0, max: 2, step: 1 },
  { key: 'tuckSpin', label: 'air spin: extra turns when tucked or grabbing (0 = only your own)', def: 2, min: 0, max: 4, step: 0.5 },
  { key: 'spinSnap', label: 'air spin settles on clean landings (0 = degree for degree)', def: 1, min: 0, max: 1, step: 0.1 },
  { key: 'wind', label: 'spin wind-up starts deg', def: 45, min: 20, max: 80, step: 1 },
  { key: 'windSpan', label: 'wind-up to full spin deg', def: 10, min: 4, max: 40, step: 1 },
  { key: 'windHold', label: 'wind-up stays loaded s', def: 1.2, min: 0.3, max: 5, step: 0.1 },
  { key: 'headLead', label: 'head leads spin deg', def: 15, min: 5, max: 45, step: 1 },
  { key: 'spotDelay', label: 'spin commits for s', def: 0.2, min: 0, max: 1, step: 0.05 },
  { key: 'flipPitch', label: 'head back = backflip deg', def: 25, min: 10, max: 60, step: 1 },
  { key: 'grabY', label: 'grab: hand below m', def: 0.45, min: 0.15, max: 0.8, step: 0.01 },
  { key: 'superLift', label: 'super move: grab hand pulled up m', def: 0.4, min: 0.2, max: 0.8, step: 0.02 },
  { key: 'gloveTilt', label: 'glove on controller: tilt deg', def: 20, min: -60, max: 60, step: 2 },
  { key: 'gloveRoll', label: 'glove on controller: roll deg', def: 0, min: -90, max: 90, step: 2 },
  { key: 'glovePitch', label: 'glove on controller: pitch deg', def: 0, min: -60, max: 60, step: 2 },
  { key: 'crouch', label: 'seated full crouch m', def: 0.14, min: 0.05, max: 0.35, step: 0.01 },
  { key: 'pop', label: 'seated pop speed m/s', def: 0.45, min: 0.2, max: 1.5, step: 0.05 },
  { key: 'rumble', label: 'controller rumble', def: 1, min: 0, max: 2, step: 0.1 },
] as const satisfies readonly TuneDef[];

export type TuneKey = (typeof TUNE_DEFS)[number]['key'];
// v9: calmer look steering (wider free look, more head turn for a full carve, softer build-up).
// v10: the board's nose points where you ride (boardOpen 0).
const STORE = 'sbxr.tune.v10';

export class Tuning {
  /** Current values by key (plain numbers: read every frame). */
  readonly v = {} as Record<TuneKey, number>;
  /** Index of the value the thumbstick is on. */
  selected = 0;

  constructor(search = typeof location !== 'undefined' ? location.search : '') {
    for (const d of TUNE_DEFS) this.v[d.key] = d.def;
    const q = new URLSearchParams(search);
    if (q.has('t_reset')) this.forget();
    else this.restore();
    for (const d of TUNE_DEFS) {
      const p = q.get(`t_${d.key}`);
      if (p !== null && p !== '' && Number.isFinite(Number(p))) this.v[d.key] = clamp(Number(p), d.min, d.max);
    }
  }

  get defs(): readonly TuneDef[] { return TUNE_DEFS; }

  set(key: TuneKey, value: number): number {
    const d = TUNE_DEFS.find((x) => x.key === key);
    if (!d || !Number.isFinite(value)) return NaN;
    this.v[key] = clamp(Math.round(value / d.step) * d.step, d.min, d.max);
    this.save();
    return this.v[key];
  }

  /** Thumbstick: move the selection by `dSel` rows and the selected value by `dVal` steps. */
  nudge(dSel: number, dVal: number): void {
    const n = TUNE_DEFS.length;
    this.selected = (((this.selected + dSel) % n) + n) % n;
    const d = TUNE_DEFS[this.selected]!;
    if (dVal !== 0) this.set(d.key, this.v[d.key] + dVal * d.step);
  }

  /** One line for the diagnostics panel: the selected value and how to change it. */
  line(): string {
    const d = TUNE_DEFS[this.selected]!;
    const changed = Math.abs(this.v[d.key] - d.def) > 1e-9 ? `  (default ${fmt(d.def)})` : '';
    return `tune ${this.selected + 1}/${TUNE_DEFS.length}: ${d.label} = ${fmt(this.v[d.key])}${changed}`;
  }

  /** Everything that differs from the defaults, as a URL query to note down or share. */
  query(): string {
    return TUNE_DEFS.filter((d) => Math.abs(this.v[d.key] - d.def) > 1e-9).map((d) => `t_${d.key}=${fmt(this.v[d.key])}`).join('&');
  }

  reset(): void {
    for (const d of TUNE_DEFS) this.v[d.key] = d.def;
    this.forget();
  }

  private save(): void {
    try { localStorage.setItem(STORE, JSON.stringify(this.v)); } catch { /* private mode or no storage: values last for the session */ }
  }

  private restore(): void {
    try {
      const raw = localStorage.getItem(STORE);
      if (!raw) return;
      const o = JSON.parse(raw) as Record<string, unknown>;
      for (const d of TUNE_DEFS) {
        const x = o[d.key];
        if (typeof x === 'number' && Number.isFinite(x)) this.v[d.key] = clamp(x, d.min, d.max);
      }
    } catch { /* nothing remembered */ }
  }

  private forget(): void {
    try { localStorage.removeItem(STORE); } catch { /* nothing to forget */ }
  }
}

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const fmt = (x: number): string => String(Math.round(x * 1000) / 1000);
