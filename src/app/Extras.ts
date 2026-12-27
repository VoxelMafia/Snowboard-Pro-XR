import type { Game } from './Game';

/**
 * A feature of its own that is hooked into the ride without main.ts knowing of it. Only the moments it
 * needs are there. Nothing here may allocate: `step` runs 120 times a second, `frame` once a picture.
 */
export interface Extra {
  /** The rider was put down somewhere new: a start, a restart, a chosen line. */
  placed?(s: number, l: number): void;
  /** One step of the ride (1/120 s), once the rider has moved and the walls have pushed. Not while flying, driving, walking or up a lift. */
  step?(dt: number): void;
  /** Once a picture, with the rider, the camera, the light and the snow in their places, just before it is drawn. Also behind the menu. */
  frame?(dt: number): void;
}

/** What a file in src/extras exports by default. null: switched off (by the address, on this device). */
export type MakeExtra = (game: Game) => Extra | null;

/** Calls every extra at its moments, always in the same order: that of the file names. */
export class Extras {
  private readonly placers: Extra[] = [];
  private readonly steppers: Extra[] = [];
  private readonly framers: Extra[] = [];
  /** Those that are on, by file name (for checks from outside). */
  readonly on: Record<string, Extra> = {};

  constructor(files: Record<string, { default: MakeExtra }>, game: Game) {
    for (const path of Object.keys(files).sort()) {
      const extra = files[path]!.default(game);
      if (!extra) continue;
      this.on[path.replace(/^.*\/|\.ts$/g, '')] = extra;
      if (extra.placed) this.placers.push(extra);
      if (extra.step) this.steppers.push(extra);
      if (extra.frame) this.framers.push(extra);
    }
  }

  placed(s: number, l: number): void { for (let i = 0; i < this.placers.length; i++) this.placers[i]!.placed!(s, l); }
  step(dt: number): void { for (let i = 0; i < this.steppers.length; i++) this.steppers[i]!.step!(dt); }
  frame(dt: number): void { for (let i = 0; i < this.framers.length; i++) this.framers[i]!.frame!(dt); }
}

/** Every file in src/extras, found by the build: a new feature is a new file, and no line anywhere else. */
export const extraFiles = (): Record<string, { default: MakeExtra }> => import.meta.glob<{ default: MakeExtra }>('../extras/*.ts', { eager: true });
