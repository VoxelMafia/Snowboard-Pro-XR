import type * as THREE from 'three';

/** How many new shaders go to the graphics process between two frames. */
const PER_FRAME = 3;

/**
 * Compiles every material of `scene` for `target` before the first frame, hidden ones included. The
 * browser compiles side by side, but first translates each shader on the one thread that also draws the
 * page: all eighty at once and the menu stands still for a second and a half. So a few go out per frame,
 * those under `first` (the snow: by far the longest to compile) before the rest. `all` false: only those.
 */
export async function warmScene(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null, first: readonly THREE.Object3D[], all = true): Promise<void> {
  const seen = new Set<unknown>(), list: THREE.Object3D[] = [], ready: Promise<unknown>[] = [];
  const add = (o: THREE.Object3D): void => {
    if (seen.has(o) || !(o as THREE.Mesh).material) return;
    seen.add(o);
    list.push(o);
  };
  for (const f of first) f.traverse(add);
  if (all) scene.traverse(add);
  let sent = r.info.programs?.length ?? 0;
  for (const o of list) {
    // (one object at a time, without its children, and without counting any light a second time)
    const one = { traverse: (f: (o: THREE.Object3D) => void) => f(o), traverseVisible: () => undefined } as unknown as THREE.Object3D;
    r.setRenderTarget(target);
    ready.push(r.compileAsync(one, camera, scene));
    r.setRenderTarget(null);
    const now = r.info.programs?.length ?? 0;
    if (now < sent + PER_FRAME) continue;
    sent = now;
    // (a page in the background gets no frames)
    await new Promise<void>((next) => { const t = setTimeout(next, 60); requestAnimationFrame(() => { clearTimeout(t); next(); }); });
  }
  await Promise.all(ready);
}
