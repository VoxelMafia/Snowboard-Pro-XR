import { Quaternion, Vector3 } from 'three';

/**
 * Fixed-size scratch pools. Acquire freely inside a step, call reset() once per step.
 * Never hold a pooled object across steps.
 */
export class Vec3Pool {
  private readonly items: Vector3[];
  private i = 0;
  constructor(size = 64) { this.items = Array.from({ length: size }, () => new Vector3()); }
  get(): Vector3 {
    const v = this.items[this.i++];
    if (!v) throw new Error('Vec3Pool exhausted');
    return v.set(0, 0, 0);
  }
  reset(): void { this.i = 0; }
}

export class QuatPool {
  private readonly items: Quaternion[];
  private i = 0;
  constructor(size = 16) { this.items = Array.from({ length: size }, () => new Quaternion()); }
  get(): Quaternion {
    const q = this.items[this.i++];
    if (!q) throw new Error('QuatPool exhausted');
    return q.identity();
  }
  reset(): void { this.i = 0; }
}
