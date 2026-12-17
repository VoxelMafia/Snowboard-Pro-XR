/** Lean from true vertical (rad) up to which a turn is drawn exactly as it is ridden. */
const FREE = 0.75;
/** How much of any lean past that is still drawn. */
const PAST = 0.3;

/**
 * How far a lean is drawn. The physics leans board and body from the slope, and on a steep face a
 * hard turn away from the hill adds the slope's own tilt on top: the rider would hang flat over the
 * drop, head below the board. Drawn, the lean eases off as it nears the horizontal, as a rider who
 * keeps the weight over the edge does. Turns into the hill and turns on gentle ground are unchanged.
 * @param lean angle from the slope normal, rad (+ = toward the toes)
 * @param tilt the slope normal's own angle from true vertical in the same direction, rad
 */
export function easeLean(lean: number, tilt: number): number {
  const side = Math.sign(lean), total = (lean + tilt) * side;
  if (total <= FREE) return lean;
  const eased = (FREE + (total - FREE) * PAST) * side - tilt;
  // A steep hill alone never takes the board off its edge: part of every lean stays.
  return side * Math.max(Math.abs(lean) * 0.35, eased * side);
}
