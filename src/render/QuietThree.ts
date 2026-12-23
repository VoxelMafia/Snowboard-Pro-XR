import type * as THREE from 'three';

type Values = { elements?: ArrayLike<number>; x?: number; y?: number; z?: number; w?: number; r?: number; g?: number; b?: number } & ArrayLike<number>;
interface Uniform { addr: WebGLUniformLocation; cache: unknown; type?: number; seq?: Uniform[]; setValue: (gl: WebGL2RenderingContext, v: never) => void }

/**
 * Three remembers each uniform's last value through helpers shared by every kind of value, and there
 * each changed number becomes an object (over a megabyte a second while riding). These setters do
 * the same for one kind each, in a typed array that is also what is sent.
 */
function put(c: Float32Array, i: number, x: number): boolean {
  const f = Math.fround(x);
  if (c[i] === f) return false;
  c[i] = f;
  return true;
}
const copy = (c: Float32Array, v: ArrayLike<number>): boolean => {
  let changed = false;
  for (let i = 0; i < c.length; i++) if (put(c, i, v[i]!)) changed = true;
  return changed;
};
const SETTERS: Record<number, { size: number; set: (this: Uniform, gl: WebGL2RenderingContext, v: Values) => void }> = {
  0x1406: { size: 1, set(gl, v) { const c = this.cache as Float32Array; if (put(c, 0, v as unknown as number)) gl.uniform1fv(this.addr, c); } },
  0x8b50: { size: 2, set(gl, v) {
    const c = this.cache as Float32Array;
    const a = put(c, 0, v.x ?? v[0]!), b = put(c, 1, v.y ?? v[1]!);
    if (a || b) gl.uniform2fv(this.addr, c);
  } },
  0x8b51: { size: 3, set(gl, v) {
    const c = this.cache as Float32Array;
    const x = put(c, 0, v.x ?? v.r ?? v[0]!), y = put(c, 1, v.y ?? v.g ?? v[1]!), z = put(c, 2, v.z ?? v.b ?? v[2]!);
    if (x || y || z) gl.uniform3fv(this.addr, c);
  } },
  0x8b52: { size: 4, set(gl, v) {
    const c = this.cache as Float32Array;
    const x = put(c, 0, v.x ?? v[0]!), y = put(c, 1, v.y ?? v[1]!), z = put(c, 2, v.z ?? v[2]!), w = put(c, 3, v.w ?? v[3]!);
    if (x || y || z || w) gl.uniform4fv(this.addr, c);
  } },
  0x8b5b: { size: 9, set(gl, v) { const c = this.cache as Float32Array; if (copy(c, v.elements ?? v)) gl.uniformMatrix3fv(this.addr, false, c); } },
  0x8b5c: { size: 16, set(gl, v) { const c = this.cache as Float32Array; if (copy(c, v.elements ?? v)) gl.uniformMatrix4fv(this.addr, false, c); } },
};

/** Three's own draw order, answering in whole numbers (a fractional answer is an object to clean up, hundreds a frame). */
function order(a: THREE.RenderItem, b: THREE.RenderItem, near: number): number {
  return a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder ||
    (near > 0 ? a.material!.id - b.material!.id || variant(a) - variant(b) : 0) ||
    (a.z === b.z ? a.id - b.id : a.z < b.z ? -near : near);
}
const variant = (i: THREE.RenderItem): number => (i as unknown as { materialVariant?: number }).materialVariant ?? 0;

/** Stops three from making garbage every frame, in its uniforms and its sorting. */
export class QuietThree {
  private seen = 0;
  private last: unknown = null;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    renderer.setOpaqueSort((a, b) => order(a, b, 1));
    renderer.setTransparentSort((a, b) => order(a, b, -1));
  }

  /** Call each frame: does nothing until a new shader turns up. */
  update(): void {
    const list = this.renderer.info.programs;
    if (!list || (list.length === this.seen && list[list.length - 1] === this.last)) return;
    let all = true;
    for (const p of list as unknown as { isReady(): boolean; getUniforms(): Uniform }[]) {
      // (asking a shader for its uniforms waits until it is compiled: those made ahead in the background, the
      // helicopter's above all, held the picture up for a fifth of a second here, so they are left until they are done)
      if (p.isReady()) this.quiet(p.getUniforms()); else all = false;
    }
    if (!all) return;
    this.seen = list.length;
    this.last = list[list.length - 1];
  }

  private quiet(u: Uniform): void {
    if (u.seq) { for (const c of u.seq) this.quiet(c); return; }
    const s = u.type === undefined ? undefined : SETTERS[u.type];
    if (!s || !Array.isArray(u.cache) || 'size' in u) return; // (done already, or an array of uniforms, which has a size)
    u.cache = new Float32Array(s.size).fill(NaN);
    u.setValue = s.set as Uniform['setValue'];
  }
}
