import * as THREE from 'three';

/** How many new shaders go to the graphics process between two frames. */
const PER_FRAME = 3;
/** The side three's shadow map draws of a surface that names none (WebGLShadowMap). */
const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide } as const;

/** (A page in the background gets no frames.) */
const nextFrame = (): Promise<void> => new Promise((next) => { const t = setTimeout(next, 60); requestAnimationFrame(() => { clearTimeout(t); next(); }); });

/**
 * Compiles every material of `scene` for `target` before the first frame, hidden ones included, and
 * what each caster draws into the sun's shadow map. The browser compiles side by side, but first
 * translates each shader on the one thread that also draws the page: all eighty at once and the menu
 * stands still for a second and a half. So a few go out per frame: those under `first` (the snow: by
 * far the longest to compile), then what is in
 * the scene now, then the rest (`rest` false: only `first`, which has joined the scene since).
 *
 * `tell` hears how much of it is done, 0..1.
 *
 * On a slow computer the ride begins before all are done. Drawing with a shader that is not ready
 * freezes the picture until it is, so until then its object is left out of it (all but the snow the first frame waits for;
 * `hide` false: nothing is, see warmBehind).
 */
export async function warmScene(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null, first: readonly THREE.Object3D[], rest = true, tell?: (done: number) => void, hide = true): Promise<void> {
  const seen = new Set<unknown>(), all: THREE.Object3D[] = [], ready: Promise<unknown>[] = [];
  const add = (o: THREE.Object3D): void => {
    if (seen.has(o) || !(o as THREE.Mesh).material) return;
    seen.add(o);
    all.push(o);
  };
  for (const f of first) f.traverse(add);
  let needed = rest ? all.length : 0;
  if (rest) {
    scene.traverseVisible(add);
    scene.traverse(add);
  }
  if (!hide) needed = all.length;
  const layers = all.map((o) => o.layers.mask);
  for (let i = needed; i < all.length; i++) all[i]!.layers.mask = 0;
  // (one object at a time, without its children, and without counting any light a second time)
  const compile = (o: THREE.Object3D, to: THREE.WebGLRenderTarget | null): Promise<unknown> => {
    const one = { traverse: (f: (o: THREE.Object3D) => void) => f(o), traverseVisible: () => undefined } as unknown as THREE.Object3D;
    r.setRenderTarget(to);
    const done = r.compileAsync(one, camera, scene);
    r.setRenderTarget(null);
    return done;
  };
  const shadowTarget = new THREE.WebGLRenderTarget(1, 1), depths = new Map<string, THREE.Material>();
  // A shader's first use asks the driver for its errors and its inputs, and waits for the answers: asked here instead.
  const asked = new Set<THREE.WebGLProgram>();
  const ask = (): void => {
    for (const p of (r.info.programs ?? []) as (THREE.WebGLProgram & { isReady(): boolean })[]) {
      if (asked.has(p) || !p.isReady()) continue;
      asked.add(p);
      p.getUniforms();
      p.getAttributes();
    }
  };
  let told = 0;
  let sent = r.info.programs?.length ?? 0;
  for (let i = 0; i < all.length; i++) {
    const o = all[i] as THREE.Mesh, done = [compile(o, target)];
    if (o.castShadow && o.isMesh) {
      // The caster itself, but in its shadow material. That one is shared by many and set anew by three
      // for each caster, so it is not touched here: a copy with the same code gives the same shader.
      const mat = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.Material, own = o.customDepthMaterial, side = mat.shadowSide ?? SHADOW_SIDE[mat.side];
      const key = `${own?.uuid ?? ''} ${side}`;
      let depth = depths.get(key);
      if (!depth) {
        depth = own ? own.clone() : new THREE.MeshDepthMaterial();
        depth.side = side;
        if (own) { depth.onBeforeCompile = own.onBeforeCompile; depth.customProgramCacheKey = own.customProgramCacheKey.bind(own); }
        depths.set(key, depth);
      }
      const fog = scene.fog;
      scene.fog = null; // (there is none in the shadow map, and with it this would be another shader)
      done.push(compile(Object.create(o, { material: { value: depth } }) as THREE.Mesh, shadowTarget));
      scene.fog = fog;
    }
    ready.push(Promise.all(done).finally(() => { ask(); if (i >= needed) o.layers.mask = layers[i]!; tell?.(++told / all.length); }));
    const now = r.info.programs?.length ?? 0;
    if (now < sent + PER_FRAME) continue;
    sent = now;
    await nextFrame();
  }
  await Promise.all(ready);
  shadowTarget.dispose();
}

/**
 * The same for a second way of drawing, straight to the display (what VR does), while the game goes on being drawn the
 * first way (through PostFX): nothing is hidden, because the picture uses other shaders than those compiled here.
 */
export async function warmBehind(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Promise<void> {
  await warmScene(r, scene, camera, null, [], true, undefined, false);
  // (three asks a material's present shader whether it is ready, and here that is the picture's again by then)
  const asked = new Set<THREE.WebGLProgram>();
  for (;;) {
    const left = ((r.info.programs ?? []) as (THREE.WebGLProgram & { isReady(): boolean })[]).filter((p) => !asked.has(p));
    if (left.length === 0) return;
    // A driver's answers take some milliseconds each: a few a frame, or the menu stands still for seconds.
    const until = performance.now() + 4;
    for (const p of left) {
      if (!p.isReady()) continue;
      asked.add(p);
      p.getUniforms();
      p.getAttributes();
      if (performance.now() > until) break;
    }
    await nextFrame();
  }
}
