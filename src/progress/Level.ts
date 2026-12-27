/**
 * The rider's level: one ladder for everything that is ridden. Tracks pay points for every finished run and medal, the
 * car pays for every mark reached and every metre brought home, and both add up here.
 */
export { levelOf } from '../campaign/ScoreBook';

/** Points a level takes (the other way round: levelOf). */
export const needs = (level: number): number => 4000 * (level - 1) ** 2;

/**
 * What the car is worth. It used to have a ladder of its own, whose level k opened the k-th peak for the helicopter; the
 * marks pay so much that reaching the k-th still means at least level k + 1, where that peak opens now. So nobody lost a
 * peak when the two ladders became one, and nothing had to be converted: it is worked out from what the car always kept.
 */
export const carPoints = (car: { readonly level: number; readonly banked: number }): number => needs(car.level + 1) + Math.floor(car.banked);
