import type { OpenDare } from '../campaign/OpenDare';
import type { LastRun, Spot } from '../progress/LastRun';
import { points, type Words } from '../score/Competition';
import type { Result } from '../score/ResultCard';

export interface RivalryHooks {
  /** Big words in front of the rider for two seconds. */
  say(text: string, small: string): void;
  /** The chain still open counts: there is no more snow to end it on. */
  bank(): void;
  /** The ride is decided: show this (null: away with it). */
  result(card: Result | null): void;
}

/** Whoever rides on this far below the end has read the result, metres. */
const ON = 200;

/**
 * Against a friend's ride on the open mountain (a "Beat my run" link): more points than theirs by the place where they
 * stopped. The words in the corner while it is on, and the verdict at the end. It counts as long as the rider rides from
 * the start all the way: up a lift, in the helicopter or beside a friend it is off until the next start.
 */
export class Rivalry implements Words {
  version = 0;
  pointsText = '';
  comboText = '';
  bestText = '';
  readonly listCount = 0;
  readonly listMine = -1;
  readonly listRank: readonly string[] = [];
  readonly listName: readonly string[] = [];
  readonly listPoints: readonly string[] = [];
  /** The verdict is on the screen. */
  done = false;

  private dare: OpenDare | null = null;
  private start: Spot | null = null;
  private ahead = false;

  constructor(private readonly ridden: LastRun, private readonly hooks: RivalryHooks) {}

  /** A ride begins at `start`, against `dare` or nobody. */
  begin(dare: OpenDare | null, start: Spot): void {
    this.dare = dare;
    this.start = start;
    this.done = this.ahead = false;
    if (dare) this.hooks.say(`Beat ${dare.name}`, `${points(dare.value)} points`);
  }

  /** In the corner of the picture; null: nobody to beat now. */
  get words(): Words | null { return this.dare && this.ridden.start === this.start ? this : null; }

  /** Once a picture of the ride. `combo`: the chain being built, as the points display writes it. */
  frame(s: number, combo: string): void {
    const { dare, ridden } = this;
    if (!dare || ridden.start !== this.start) { if (this.done) this.away(); return; }
    if (this.done) { if (s > dare.end + ON) this.away(); return; }
    if (s >= dare.end) this.hooks.bank();
    const now = ridden.points;
    if (s >= dare.end) this.decide(dare, now);
    else if (now > dare.value && !this.ahead) { this.ahead = true; this.hooks.say(`Ahead of ${dare.name}`, 'Ride on to the end'); }
    const m = Math.max(0, dare.end - s), far = m < 1000 ? `${Math.ceil(m / 50) * 50} m` : `${(m / 1000).toFixed(1)} km`, main = points(now);
    const sub = this.done ? this.bestText : combo || `${this.ahead ? `Ahead of ${dare.name}` : `Beat ${dare.name}: ${points(dare.value)}`}  \u00B7  ${far} left`;
    if (main === this.pointsText && sub === this.bestText) return;
    this.pointsText = main; this.bestText = sub; this.version++;
  }

  private decide(dare: OpenDare, now: number): void {
    const won = now > dare.value, me = `You  ${points(now)}  <`, them = `${dare.name}  ${points(dare.value)}`;
    this.ridden.stop();
    this.done = true;
    this.bestText = won ? `You beat ${dare.name}` : `${dare.name} stays ahead`;
    this.version++;
    this.hooks.say(won ? `You beat ${dare.name}!` : `${dare.name} stays ahead`, `${points(now)} points`);
    this.hooks.result({
      title: won ? 'You win' : 'So close', over: `Against ${dare.name}`, main: `${points(now)} points`, stats: '',
      board: won ? `1. ${me}\n2. ${them}` : `1. ${them}\n2. ${me}`, note: '', dare: won ? `Send it back to ${dare.name}` : '',
    });
  }

  private away(): void {
    this.done = false;
    this.dare = null;
    this.hooks.result(null);
  }
}
