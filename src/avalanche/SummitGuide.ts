/**
 * The guided go/no-go on the summit, as pure state so it runs headless: 1 read the bulletin,
 * 2 hover every line (gaze in VR, mouse on desktop, left stick on the pad), 3 decide, 4 commit
 * (step into the stance in VR, click / Enter on desktop, A on the pad). Committing to the most
 * sheltered line is how the others are turned down.
 */
export type GuideStep = 'read' | 'hover' | 'decide' | 'committed';

export interface GuideTiming {
  /** Bulletin on its own for this long before the lines are offered, seconds. */
  readSeconds: number;
  /** A line counts as looked at after this long under the gaze, seconds. */
  dwell: number;
}

export const DEFAULT_GUIDE: GuideTiming = { readSeconds: 3.5, dwell: 0.6 };

export class SummitGuide {
  step: GuideStep = 'read';
  /** Seconds in the current step. */
  time = 0;
  hover: number | null = null;
  chosen: number | null = null;
  /** Short nudge after a commit that came too early (shown for a moment). */
  nudge = '';
  private nudgeTime = 0;
  private readonly dwell: number[];

  constructor(readonly lineCount: number, readonly timing: GuideTiming = DEFAULT_GUIDE) {
    this.dwell = new Array<number>(lineCount).fill(0);
  }

  /** 1..4 for the prompt. */
  get stepNumber(): number {
    return this.step === 'read' ? 1 : this.step === 'hover' ? 2 : this.step === 'decide' ? 3 : 4;
  }

  seen(i: number): boolean {
    return (this.dwell[i] ?? 0) >= this.timing.dwell;
  }

  get allSeen(): boolean {
    for (let i = 0; i < this.lineCount; i++) if (!this.seen(i)) return false;
    return true;
  }

  /** Is the guide still holding the rider at the top? */
  get active(): boolean {
    return this.step !== 'committed';
  }

  /**
   * One frame: `hover` is the line under the gaze / mouse / stick (or null), `commit` a fresh
   * commit press. Returns the line committed to this frame, else null.
   */
  update(dt: number, hover: number | null, commit: boolean): number | null {
    if (this.step === 'committed') return null;
    this.time += dt;
    this.nudgeTime = Math.max(0, this.nudgeTime - dt);
    if (this.nudgeTime === 0) this.nudge = '';
    this.hover = hover !== null && hover >= 0 && hover < this.lineCount ? hover : null;
    if (this.step === 'read') {
      if (this.time >= this.timing.readSeconds || (this.hover !== null && this.time >= 1)) this.enter('hover');
      else if (commit) this.say('Read the bulletin first');
      return null;
    }
    if (this.hover !== null) this.dwell[this.hover]! += dt;
    if (this.step === 'hover' && this.allSeen) this.enter('decide');
    if (!commit) return null;
    if (this.step === 'hover') { this.say('Look at every line before you choose'); return null; }
    if (this.hover === null) { this.say('Look at the line you want, then commit'); return null; }
    this.chosen = this.hover;
    this.enter('committed');
    return this.chosen;
  }

  /** The guide line for the current step. */
  prompt(vr: boolean, pad: boolean): string {
    if (this.nudge) return this.nudge;
    const look = vr ? 'Look at' : pad ? 'Point the left stick at' : 'Move the mouse over';
    const commit = vr ? 'step into your stance' : pad ? 'press A' : 'click or press Enter';
    switch (this.step) {
      case 'read': return '1 / 4  Read today\'s avalanche bulletin';
      case 'hover': {
        let n = 0;
        for (let i = 0; i < this.lineCount; i++) if (this.seen(i)) n++;
        return `2 / 4  ${look} each line to read its card  (${n}/${this.lineCount})`;
      }
      case 'decide': return `3 / 4  GO or NO-GO? Pick the line you trust. 4: ${commit}`;
      default: return '';
    }
  }

  private say(msg: string): void {
    this.nudge = msg;
    this.nudgeTime = 1.6;
  }

  private enter(s: GuideStep): void {
    this.step = s;
    this.time = 0;
  }
}
