import type { Vector3 } from 'three';
import type { SurfaceType } from '../physics/SurfaceModel';

/** What physics needs from the world. Implemented by ChunkGenerator and by test planes. */
export interface GroundSample {
  height: number;
  /** Unit surface normal (written in place). */
  normal: Vector3;
  surface: SurfaceType;
  /** Loose snow depth over the base, metres (optional; powder defaults to deep when absent). */
  depth?: number;
  /** The caller only reads the height: normal, surface and depth may be left as they were (far cheaper). */
  heightOnly?: boolean;
  /**
   * Height of whoever asks (the rider), if it matters: under a tunnel's spur the ground is the
   * tube's floor for a rider inside it, the spur's top for one riding over it. Left out: the top.
   */
  probeY?: number | undefined;
  /** Set by the ground: this is a tunnel's floor, the snow on top of it lies higher. */
  roofed?: boolean;
  /** The sample looks ahead of whoever asks: a roof they ride on may rise in front of them (physics/Solids). */
  ahead?: boolean;
  /**
   * Far from the rider: where the snow is not made yet, leave the height NaN and have it made in
   * the background, rather than make it on the spot (a whole chunk, 15 to 90 ms in one frame).
   */
  ifReady?: boolean;
}

export interface Ground {
  /** Sample at world (x, z). Must not allocate. */
  sample(x: number, z: number, out: GroundSample): GroundSample;
  /**
   * Is (x, z) on the take-off of a jump placed to be flown? (Any other edge of the same shape may be ridden down.)
   * 'track': on one of a campaign track, whose landings are laid out for the flight of a rider who weighs double near the snow.
   */
  builtLip?(x: number, z: number): boolean | 'track';
  /** Is (x, z) on a lip that is to be flown just as the speed carries it, without a jump of its own (a glacier's crevasse)? */
  softLip?(x: number, z: number): boolean;
  /** Is the snow at slope (s, l) made yet? If not, it is asked for in the background. Cheap. */
  ask?(s: number, l: number): boolean;
}
