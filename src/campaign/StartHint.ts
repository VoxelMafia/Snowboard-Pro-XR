/** What a rider must know before the drop, on the tracks whose shape does not say it. */
const HINTS: Readonly<Record<string, string>> = {
  'glow-pipe': 'Ride wall to wall for points',
  'double-barrel': 'Ride wall to wall for points',
};

/** The one line for track `id`, '' where there is nothing to say. */
export const hintFor = (id: string | null): string => (id === null ? '' : HINTS[id] ?? '');

/** Seconds the line is up at least: Ride in the menu drops in at once, and a line gone in the same moment was never there. */
const READ = 3;

/** One quiet line low on the screen while the rider stands at the start (the headset has it on its own panel). */
export class StartHint {
  private readonly el = document.createElement('div');
  /** Is it up now? (The first ride's key hints use the same place and wait for it.) */
  on = false;
  private stood = false;
  private seen = 0;

  constructor() {
    this.el.className = 'ride-hint';
    document.body.appendChild(this.el);
  }

  /** Once a frame. `text`: what this track has to say, '' = nothing now (no such track, the menu is open, the headset is on). */
  update(dt: number, text: string, standing: boolean): void {
    if (standing && !this.stood) this.seen = 0;
    this.stood = standing;
    const on = text !== '' && (standing || this.seen < READ);
    if (on) this.seen += dt;
    if (on === this.on) return;
    this.on = on;
    if (on) this.el.textContent = text;
    this.el.classList.toggle('on', on);
  }
}
