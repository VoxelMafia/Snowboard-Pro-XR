/** It goes on without the rest after this long, ms (a slow machine: then the picture stands still, as it did before). */
const PATIENCE = 5000;

/**
 * Before the rider is put down far from here (a track's start): the mountain thread lays the place out first,
 * while the picture stays alive. Done on arrival, all of it in the first frame there, it froze the game for up to 1.5 s.
 */
export class Arrival {
  private readonly todo: (() => void)[] = [];
  private until = 0;

  /** `ready`: is the place laid out? What is not is asked for. */
  constructor(private readonly ready: () => boolean, private readonly now: () => number = () => performance.now()) {}

  get waiting(): boolean { return this.todo.length > 0; }

  /** Do this there: at once when everything is ready, else when it is, in the order asked. */
  then(go: () => void): void {
    if (!this.waiting) {
      if (this.ready()) { go(); return; }
      this.until = this.now() + PATIENCE;
    }
    this.todo.push(go);
  }

  /** Once a frame. `must`: whatever is still missing. */
  frame(must = false): void {
    if (!this.waiting || (!must && this.now() < this.until && !this.ready())) return;
    for (const go of this.todo.splice(0)) go();
  }
}
