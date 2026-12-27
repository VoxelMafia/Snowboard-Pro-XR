import type { Card } from '../campaign/Campaign';
import { distanceRidden } from '../flow/RunFlow';
import type { Room } from '../net/Room';
import type { CarSave } from '../progress/CarSave';
import { points, type Competition } from '../score/Competition';
import { ResultCard } from '../score/ResultCard';
import type { TrickTracker } from '../training/TrickTracker';
import type { Comfort } from '../vr/Comfort';
import type { XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';

export interface ResultsDeps {
  ride: Ride; carSave: CarSave; competition: Competition; room: Room; tricks: TrickTracker; xr: XRMode; comfort: Comfort;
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
  const { ride, carSave, competition, room, tricks, xr, comfort, trailToe, trailHeel, shown, keepBest, debrief } = deps;
  const card = new ResultCard();
  return {
    hide(): void { card.hide(); },
    /** A track's card (null: away with it). */
    track(result: Card | null): void {
      if (!result) { if (!ride.over) card.hide(); return; }
      keepBest();
      if (shown) card.show({ ...result, over: result.name, note: [result.earned, result.next].filter(Boolean).join('\n') });
      if (xr.active) xr.showResult(`${result.name}  ·  ${result.title}`, [[result.main, result.stats].filter(Boolean).join('  ·  '), result.board.split('\n').slice(0, 3).join('\n'), result.earned].filter(Boolean).join('\n'));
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
      const ended = { title: tricks.bailText ?? 'Run over', stats: `${points(distanceRidden(ride.s, ride.fromS))} m  ·  ${points(tricks.score)} points`, board: competition.summary(), note: debrief() };
      if (shown) card.show(ended);
      // In the headset the page can't be seen: the card floats in front of the rider and the view comes back.
      if (xr.active) { comfort.resume(); xr.showResult(ended.title, [ended.stats, ended.board, ended.note].filter(Boolean).join('\n')); }
      trailToe.break();
      trailHeel.break();
    },
  };
}
