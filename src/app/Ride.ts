import * as THREE from 'three';
import type { DayCycle } from '../living/DayCycle';
import { SPAWN_L, SPAWN_S } from '../terrain/FeaturePlacer';

/** A place on the mountain: metres down it, and across. */
export interface Place { s: number; l: number }

/**
 * How this ride stands: what the parts of the game share about it, in one place. (What physics knows of the
 * rider is in physics.state, what the run is up to in flow.state.) Plain fields, written where a thing happens
 * and read everywhere else.
 */
export class Ride {
  // --- Where the rider is ---
  /** Down the mountain and across it, metres, as of this frame. */
  s = 0;
  l = 0;
  /** Where the rider is drawn, in render space (world minus origin), and the way they are going. */
  readonly at = new THREE.Vector3();
  readonly travel = new THREE.Vector3();
  /** Under a spur (in its tube): the chase camera stays down in the tube with the rider, not up on the spur. */
  inTunnel = false;
  /** Inside a tunnel it gets dark, so the neon board and the headlamp come on by themselves: 0..1, eased. */
  tunnelDark = 0;
  /** The hour of the mountain, if it has one. */
  day: DayCycle | null = null;
  /** How dark it is round the rider: 0 day .. 1 night, or deep in a tunnel. */
  get dark(): number { return Math.max(this.day ? this.day.night : 0, this.tunnelDark); }

  // --- This run ---
  /** Where the current run began: the home summit, a heli peak, or a tool's ?start / ?lat. */
  start: Place = { s: SPAWN_S, l: SPAWN_L };
  /** The s it is measured from, so the result can show the distance ridden rather than the position on the mountain. */
  fromS = 0;
  /** This run jumped to a friend (or was carried): not one line down the mountain any more, so it can't be the best one. */
  jumped = false;
  /** The run has ended, its result is on the screen; and when that was (performance.now). */
  over = false;
  overAt = 0;
  /** Where the last flight ended: runs start there until the helicopter is taken again or a start is picked. */
  dropAt: Place | null = null;
  /** The headset's calm ride is on (see VrRide): slower, no jumps thrown in, the rider watched from behind. */
  calm = false;
  /**
   * This run is held at an easy speed: every calm ride, but on a track only the first minute in a headset
   * (no gap can be jumped at 10 m/s). Settled at the start, so a run never gets faster on the way.
   */
  easy = false;
  /** Stopped at the helicopter: the ride waits, whatever is chosen. */
  atHeli = false;

  // --- The view and the hands ---
  view: 'first' | 'third' = 'third';
  /** Mouse gaze target in world yaw coordinates (yawOf convention). */
  look = 0;
  /** The page has caught the mouse. */
  mouse = false;
  /** Off the helicopter, the hands still on its controls: a stick held to fly forward is no front flip. */
  flightHands = false;
  /** The key that calls the helicopter is still held down. */
  heliHeld = true;
  /** A snowmobile stands within reach. */
  sledOffer = false;
  /** Controller buttons down last frame (XRStatus.buttons). */
  xrButtonsWas = 0;
}
