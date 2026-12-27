import { faceOf } from '../campaign/Region';
import type { LineDef } from './Line';
import { LinePlan } from './LinePlan';
import { CANYON_LINE } from './lines/Canyon';
import { FOREST_LINE } from './lines/Forest';
import { GLACIER_LINE } from './lines/Glacier';
import { SUNSET_LINE } from './lines/Sunset';

/** The mountain the lines are laid on: hits that only fit one snow stand on no other. (It is the game's own seed.) */
export const LINE_SEED = 1337;

/** Every side's line. A side without one is as it was. */
export const LINES: readonly LineDef[] = [SUNSET_LINE, GLACIER_LINE, CANYON_LINE, FOREST_LINE];

const plans: (LinePlan | null | undefined)[] = [];
/** Side `face`'s line, laid out the first time it is asked for; null where there is none. */
export function lineOf(face: number): LinePlan | null {
  let p = plans[face];
  if (p === undefined) {
    const def = LINES.find((d) => d.face === face);
    plans[face] = p = def ? new LinePlan(def) : null;
  }
  return p;
}
/** The line of the side lateral l lies on. */
export const lineAt = (l: number): LinePlan | null => lineOf(faceOf(l));
