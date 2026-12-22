/** A place on the screen, as getBoundingClientRect gives it. */
export interface Box { left: number; top: number; right: number; bottom: number }

/** How much a step to the side counts against a step ahead: straight neighbours first. */
const ASIDE = 3;

/**
 * Which of `boxes` a stick or arrow press (dx, dy: one of them -1 or 1) goes to from `from`: the
 * nearest one lying that way, straight ahead before off to the side. -1 when there is none.
 */
export function toward(from: Box, boxes: readonly Box[], dx: number, dy: number): number {
  let found = -1, least = Infinity;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    // Ahead: from the edge being left to the near edge of the other (touching or overlapping a little still counts).
    const gap = dx > 0 ? b.left - from.right : dx < 0 ? from.left - b.right : dy > 0 ? b.top - from.bottom : from.top - b.bottom;
    const size = dx !== 0 ? from.right - from.left : from.bottom - from.top;
    if (gap < -0.4 * size) continue;
    // Aside: the space between the two across the way pressed, and a little for being off centre.
    const aside = dx !== 0 ? Math.max(0, b.top - from.bottom, from.top - b.bottom) : Math.max(0, b.left - from.right, from.left - b.right);
    const off = dx !== 0 ? Math.abs(b.top + b.bottom - from.top - from.bottom) : Math.abs(b.left + b.right - from.left - from.right);
    const cost = Math.max(0, gap) + ASIDE * aside + 0.1 * off;
    if (cost < least) { least = cost; found = i; }
  }
  return found;
}
