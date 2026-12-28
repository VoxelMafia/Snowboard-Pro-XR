import type { Card } from '../campaign/Campaign';
import { distanceRidden } from '../flow/RunFlow';
import type { Room } from '../net/Room';
import type { CarSave } from '../progress/CarSave';
import { points, type Competition } from '../score/Competition';
import { ResultCard, type Result } from '../score/ResultCard';
import type { TrickTracker } from '../training/TrickTracker';
import type { Comfort } from '../vr/Comfort';
import type { XRMode } from '../vr/XRMode';
import { DARE, type Dares } from './Dares';
import { passOn } from './PassOn';
import type { Ride } from './Ride';

export interface ResultsDeps {
  ride: Ride; carSave: CarSave; competition: Competition; room: Room; tricks: TrickTracker; dares: Dares; xr: XRMode; comfort: Comfort;
  trailToe: { break(): void }; trailHeel: { break(): void };
  /** False: the page shows no card (the virtual test driver). */
  shown: boolean;
  /** The run so far, kept if it is one of the best (app/RunsKept). */
  keepBest(): void;
  /** What the avalanche day has to say about the run. */
  debrief(): string;
}

/** The end of a run: its card on the page and in the headset, on a track and on the free mountain. */
export function makeResults(deps: ResultsDeps) {
  const { ride, carSave, competition, room, tricks, dares, xr, comfort, trailToe, trailHeel, shown, keepBest, debrief } = deps;
  const card = new ResultCard();
  /** The track whose result is on the card. */
  let track: string | null = null;
  card.onDare = async () => { const link = track ? dares.link(track) : dares.last(); return link ? passOn(link.url, link.text) : ''; };
  return {
    hide(): void { card.hide(); },
    /** A track's card (null: away with it). */
    track(result: Card | null): void {
      if (!result) { if (!ride.over) card.hide(); return; }
      keepBest();
      track = result.id;
      if (shown) card.show({ ...result, over: result.name, note: [result.earned, result.next].filter(Boolean).join('\n'), dare: !dares.has(track) ? '' : result.back ? `Send it back to ${result.back}` : DARE });
      if (xr.active) xr.showResult(`${result.name}  ·  ${result.title}`, [[result.main, result.stats].filter(Boolean).join('  ·  '), result.board.split('\n').slice(0, 3).join('\n'), result.earned].filter(Boolean).join('\n'));
    },
    /** Against a friend's ride on the free mountain (null: away with it). In the headset the big words say it: the ride goes on. */
    rival(result: Result | null): void {
      if (!result) { if (!ride.over) card.hide(); return; }
      track = null;
      if (shown && !xr.active) card.show(result);
    },
    /** The run is over, on the free mountain or by a fall. */
    runOver(): void {
      ride.over = true;
      keepBest();
      ride.overAt = performance.now();
      if (carSave.runEnded(xr.active)) {
        // Saved at the car: its own card (marks, level, heli peaks) replaces the result line.
        if (xr.active) { comfort.resume(); xr.showResult('Run saved', 'Look at a peak, raise a hand to fly'); }
        return;
      }
      competition.update(room, 1);
      track = null;
      const ended = { dare: dares.fresh ? DARE : '', title: tricks.bailText ?? 'Run over', stats: `${points(distanceRidden(ride.s, ride.fromS))} m  ·  ${points(tricks.score)} points`, board: competition.summary(), note: debrief() };
      if (shown) card.show(ended);
      // In the headset the page can't be seen: the card floats in front of the rider and the view comes back.
      if (xr.active) { comfort.resume(); xr.showResult(ended.title, [ended.stats, ended.board, ended.note].filter(Boolean).join('\n')); }
      trailToe.break();
      trailHeel.break();
    },
  };
}
