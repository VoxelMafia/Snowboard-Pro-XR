import * as THREE from 'three';

/** How many new shaders go to the graphics process between two frames. */
const PER_FRAME = 3;
/** The side three's shadow map draws of a surface that names none (WebGLShadowMap). */
const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide } as const;

/** Ice and rock take the driver the longest after the snow (2.6 s against 2 s and less, all made side by side). */
const LONG = new Set(['glacier ice', 'black rock']);
const isLong = (o: THREE.Object3D): boolean => { const m = (o as THREE.Mesh).material; return LONG.has((Array.isArray(m) ? m[0] : m)?.name ?? ''); };

/** What a caller may want to hear on the way. */
export interface Warming {
  /** How much of it is done, 0..1. */
  tell?(done: number): void;
  /** What the first picture cannot do without is ready. */
  first?(): void;
  /** All the others are. */
  rest?(): void;
  /** Every shader is asked for: from here on the page only waits. */
  asked?(): void;
  /** False: nothing is left out of the picture meanwhile (warmBehind). */
  hide?: boolean;
  /** All at once, not a few a frame: while the page is busy anyway. */
  atOnce?: boolean;
  /** How many go out between two frames, where nobody plays yet. */
  perFrame?: number;
}

/** Objects kept out of the picture until their shader is there: by how many rounds, and the layers they get back. */
const held = new Map<THREE.Object3D, { by: number; mask: number }>();
function hold(o: THREE.Object3D): void {
  const h = held.get(o);
  if (h) { h.by++; return; }
  held.set(o, { by: 1, mask: o.layers.mask });
  o.layers.mask = 0;
}
function release(o: THREE.Object3D): void {
  const h = held.get(o);
  if (!h || --h.by > 0) return;
  held.delete(o);
  o.layers.mask = h.mask;
}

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
 * On a slow computer the ride begins before all are done. Drawing with a shader that is not ready
 * freezes the picture until it is, so until then its object is left out of it (all but the snow the first frame waits for;
 * `hide` false: nothing is, see warmBehind).
 */
export async function warmScene(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null, first: readonly THREE.Object3D[], rest = true, on: Warming = {}): Promise<void> {
  const seen = new Set<unknown>(), all: THREE.Object3D[] = [], ready: Promise<unknown>[] = [];
  const add = (o: THREE.Object3D): void => {
    if (seen.has(o) || !(o as THREE.Mesh).material) return;
    seen.add(o);
    all.push(o);
  };
  for (const f of first) f.traverse(add);
  const needed = rest ? all.length : 0;
  if (rest) {
    scene.traverseVisible(add);
    scene.traverse(add);
    // (the driver works on a few at a time: the longest of them asked last would be waited for alone at the end)
    all.push(...all.splice(needed).sort((a, b) => Number(isLong(b)) - Number(isLong(a))));
  }
  if (on.hide !== false) for (let i = needed; i < all.length; i++) hold(all[i]!);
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
      const mat = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.MeshStandardMaterial, own = o.customDepthMaterial, side = mat.shadowSide ?? SHADOW_SIDE[mat.side];
      // (three hands these on to it: with a picture on the caster it is another shader)
      const key = `${own?.uuid ?? ''} ${side} ${mat.map?.channel} ${mat.alphaMap?.channel} ${mat.alphaTest}`;
      let depth = depths.get(key);
      if (!depth) {
        depth = own ? own.clone() : new THREE.MeshDepthMaterial();
        depth.side = side;
        Object.assign(depth, { map: mat.map ?? null, alphaMap: mat.alphaMap ?? null, alphaTest: mat.alphaTest });
        if (own) { depth.onBeforeCompile = own.onBeforeCompile; depth.customProgramCacheKey = own.customProgramCacheKey.bind(own); }
        depths.set(key, depth);
      }
      const fog = scene.fog;
      scene.fog = null; // (there is none in the shadow map, and with it this would be another shader)
      done.push(compile(Object.create(o, { material: { value: depth } }) as THREE.Mesh, shadowTarget));
      scene.fog = fog;
    }
    ready.push(Promise.all(done).finally(() => { ask(); if (i >= needed && on.hide !== false) release(o); on.tell?.(++told / all.length); }));
    if (i === needed - 1) void Promise.all(ready).finally(() => on.first?.());
    const now = r.info.programs?.length ?? 0;
    // (the snow all at once: it takes the longest, so every frame it is asked for sooner is one saved)
    if (on.atOnce || now < sent + (on.perFrame ?? PER_FRAME) || i < needed - 1) continue;
    sent = now;
    await nextFrame();
  }
  on.asked?.();
  void Promise.all(ready.slice(needed)).finally(() => on.rest?.());
  await Promise.all(ready);
  shadowTarget.dispose();
}

/**
 * Draws the scene once behind the loading screen, all but `without` (whose shaders are still being made): what stands in
 * it goes to the graphics card now, while the page waits anyway, and not in the first picture, which stood still for it.
 */
export function drawAhead(scene: THREE.Scene, without: readonly THREE.Object3D[], draw: () => void): void {
  const culled: THREE.Object3D[] = [], shown = without.map((o) => o.visible);
  scene.traverseVisible((o) => { if (o.frustumCulled) { o.frustumCulled = false; culled.push(o); } });
  for (const o of without) o.visible = false;
  try { draw(); } finally {
    for (const o of culled) o.frustumCulled = true;
    without.forEach((o, i) => { o.visible = shown[i]!; });
  }
}

/** Once the graphics card is through with all it was given so far. (Not longer than `most` ms: a lost one never answers.) */
export function drawnOut(r: THREE.WebGLRenderer, most = 3000): Promise<void> {
  const gl = r.getContext() as WebGL2RenderingContext, sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), until = performance.now() + most;
  gl.flush();
  return new Promise((done) => {
    const ask = (): void => {
      if (sync && gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED && performance.now() < until) { setTimeout(ask, 10); return; }
      gl.deleteSync(sync);
      done();
    };
    setTimeout(ask, 10);
  });
}

/**
 * The same for a second way of drawing, straight to the display (what VR does), while the game goes on being drawn the
 * first way (through PostFX): nothing is hidden, because the picture uses other shaders than those compiled here.
 */
export async function warmBehind(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Promise<void> {
  await warmScene(r, scene, camera, null, [], true, { hide: false });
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
