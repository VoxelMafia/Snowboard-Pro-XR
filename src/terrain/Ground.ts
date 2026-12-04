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
}

export interface Ground {
  /** Sample at world (x, z). Must not allocate. */
  sample(x: number, z: number, out: GroundSample): GroundSample;
}
