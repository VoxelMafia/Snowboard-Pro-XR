import type { RiderInputState } from '../physics/Biomechanics';

/** Anything that can drive the rider: Quest body tracking, keyboard/gamepad, autopilot, replay. */
export interface InputSource {
  readonly name: string;
  /** Fill `out` for this fixed step. Must not allocate. */
  sample(dt: number, out: RiderInputState): void;
  dispose?(): void;
}
