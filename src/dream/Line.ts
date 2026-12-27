import type { ArchDef } from './arches';

/**
 * What a dream line is, as plain data: one ride of about 4 km down the middle of a side that keeps
 * splitting into three ways and meeting again. A side's line is one file in lines/, like the
 * campaign's tracks: where its ways run, which new hits stand on them and what snow is moved for
 * them. Everything that was on the mountain before stays where it is, and stands in no list here: a
 * way simply runs over it.
 *
 * The rules a line has to keep are tests (tests/dream/lineRules.ts):
 * do nothing and you ride the calm way; a split is seen 8 seconds before it and can be changed until
 * 4 seconds before; a missed jump lands on the easier way; the ways of a split end within 2 seconds
 * of each other; nothing laid before moves.
 */

/** A place: metres down the side, and metres right of its middle. */
export type Spot = readonly [s: number, off: number];
/** A stretch of a way, metres down the side. */
export type Stretch = readonly [from: number, to: number];

/**
 * calm: smooth, no jump needed, the one a rider gets who does nothing. big: a hit every 80 to 110 m.
 * wild: gaps, rails, narrow landings.
 */
export type WayKind = 'calm' | 'big' | 'wild';
export const WAY_KINDS: readonly WayKind[] = ['calm', 'big', 'wild'];

/** Where a hit stands across its way: metres right of the way's own middle there (0 when absent). */
interface Beside { off?: number }
/** A shovelled kicker with a landing built for it, as big as its spot takes: `lip` is where riders leave it. */
export interface JumpDef extends Beside {
  kind: 'jump'; lip: number;
  /** Snow kept for its landing, m past the lip (78 at most), and the banks its sides ease out over, m left and right. */
  room?: number; edges?: readonly [number, number];
}
/** A line of steel tubes (or fallen logs, 'trunk') `pieces` times 10 m long, ridden onto without a hop. `turn`: it ends this far to the right of where it starts, m. */
export interface TubeDef extends Beside { kind: 'tube'; s: number; pieces: number; turn?: number; look?: 'tubeOrange' | 'tubePurple' | 'trunk' }
/** A soft roll across the way. */
export interface RollDef extends Beside { kind: 'roll'; s: number; length: number; height: number; width?: number }
/** A staircase of snow pillows, each of its `tiers` 9 m further down. Without a height it is as tall as its slope takes. */
export interface PillowsDef extends Beside { kind: 'pillows'; s: number; tiers: number; width?: number; height?: number }
export type HitDef = JumpDef | TubeDef | RollDef | PillowsDef;

/** A shallow dish that brings the ways together: deepest in its middle, gone at `long` / 2 and `wide` / 2 from it. */
export interface BowlDef { kind: 'bowl'; s: number; off: number; long: number; wide: number; deep: number }
/** A long low bank of snow, `wide` metres across, easing in and out over its ends: it leads into a way, and it is the sign of it. */
export interface BankDef { kind: 'bank'; path: readonly Spot[]; height: number; wide: number }
export type SnowDef = BowlDef | BankDef;

/** One way down: a path from its first point to its last, over old hits and new ones. */
export interface WayDef {
  kind: WayKind;
  path: readonly Spot[];
  /** Where two ways of a split cross at different heights (a gorge's rim and its floor, a tunnel and its roof): which this is. */
  level?: 'over' | 'under';
  /** New hits, from the top down. */
  hits?: readonly HitDef[];
  /** Stretches whose bumps are eased and whose tilt is taken out, `half` metres to either side of the path (7 when absent). */
  ease?: readonly Stretch[];
  half?: number;
  /** Stretches where the wind packed the snow: faster than powder. */
  firm?: readonly Stretch[];
  /** Stretches where trees keep off the way. */
  cut?: readonly Stretch[];
}

/** A stretch of the line everybody rides. */
export interface LegDef { part: 'leg'; way: WayDef; snow?: readonly SnowDef[] }
/** Where the line parts, into two or three ways, and meets again. */
export interface SplitDef {
  part: 'split'; name: string; ways: readonly WayDef[]; snow?: readonly SnowDef[];
  /** It lies in an ice hall (terrain/halls): the leg before it leads in by the hall's one mouth, its ways lead out by their own. */
  hall?: boolean;
  /** Seconds before it that it is seen, and until which it can still be changed (SEEN and LAST when absent: less where the ways lie close together and each is safe). */
  seen?: number; last?: number;
  /** Metres above it that its light in the snow begins (175 when absent: less where splits follow each other closely). */
  light?: number;
  /** Stretch over which a rider may go over from one way to another anywhere (a crest between two flanks), not only where the line parts. */
  open?: Stretch;
}
export type PartDef = LegDef | SplitDef;
/** How long before a split it has to be in sight, s, how long before it a rider can still change over, s, and the most its ways may differ, s. */
export const SEEN = 8, LAST = 4, APART = 2;

export interface LineDef {
  id: string;
  name: string;
  /** The side it runs down: 0 sunset, 1 glacier, 2 canyon, 3 forest. */
  face: number;
  /** Legs and splits in riding order: each begins where the one before it ends. */
  parts: readonly PartDef[];
  /** Snow arches: one way runs over them, another through. */
  arches?: readonly ArchDef[];
  /** Trees of the line's own, three numbers each: s, metres right of the middle, and size (1: some 10 m tall). They keep off every way. */
  trees?: readonly number[];
}
