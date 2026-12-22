/**
 * First thing the page runs. Game consoles (Edge on Xbox) have no developer tools, so a failed
 * start has to say what failed on the screen itself instead of leaving a blank page. Also asks the
 * console's browser to hand the controller to the page rather than driving its mouse cursor with it.
 */
const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
export const isConsole = /Xbox|PlayStation/i.test(ua);
const speak = isConsole || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('diag'));

let box: HTMLElement | null = null;
/** Put a plain message on the screen, above everything (the first one stays on top). */
export function sayOnScreen(text: string): void {
  if (typeof document === 'undefined') return;
  if (!box) {
    box = document.createElement('pre');
    Object.assign(box.style, {
      position: 'fixed', left: '6vw', right: '6vw', top: '8vh', margin: '0', padding: '18px 22px', zIndex: '99999', whiteSpace: 'pre-wrap',
      font: '500 20px/1.45 system-ui, sans-serif', color: '#fff', background: 'rgba(10,20,36,0.94)', borderRadius: '12px',
    });
    (document.body ?? document.documentElement).appendChild(box);
  }
  if (box.textContent && box.textContent.length > 1500) return;
  box.textContent += (box.textContent ? '\n\n' : '') + text;
}

if (typeof window !== 'undefined') {
  // Legacy Edge on Xbox honours this; browsers that do not know it ignore it.
  try { (navigator as Navigator & { gamepadInputEmulation?: string }).gamepadInputEmulation = 'gamepad'; } catch { /* read-only here */ }

  if (speak) {
    addEventListener('error', (e) => sayOnScreen(`The game hit an error: ${e.message}\n${(e.filename ?? '').split('/').pop() ?? ''}:${e.lineno}`));
    addEventListener('unhandledrejection', (e) => sayOnScreen(`The game hit an error: ${String((e.reason as Error | undefined)?.message ?? e.reason)}`));
  }

  // Three.js needs WebGL 2. Edge on Xbox One only offers WebGL 1 (the browser gets a reduced
  // graphics level there); Series X|S offer WebGL 2. Say so instead of dying on a blank page.
  const probe = document.createElement('canvas');
  let why = '';
  probe.addEventListener('webglcontextcreationerror', (e) => { why = (e as WebGLContextEvent).statusMessage || why; });
  const gl = probe.getContext('webgl2');
  // Given back at once: left to the garbage collector it went seconds later, in the middle of the
  // shaders being compiled, and the page stood still until the graphics process had time for it.
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  if (!gl) {
    // A fresh canvas for the second question: the answer must not depend on the first.
    const old = document.createElement('canvas');
    old.addEventListener('webglcontextcreationerror', (e) => { why = (e as WebGLContextEvent).statusMessage || why; });
    sayOnScreen((old.getContext('webgl')
      ? 'This browser only offers WebGL 1, and the game needs WebGL 2.\nEdge on Xbox One is limited to WebGL 1. Xbox Series X|S, a PC or a Quest headset can run the game.'
      : 'This browser is giving out no WebGL right now, which the game needs to draw the mountain.\n'
        + 'On an Xbox the browser switches WebGL off after its graphics process has crashed, until it is restarted:\n'
        + 'quit any running game, then quit Edge completely (Menu button on its tile, Quit) or restart the console, and open the game again.')
      + (why ? `\n\nBrowser says: ${why}` : '') + `\n\n${ua}`);
  }
}

// On a console the browser's address bar eats the picture: go fullscreen on the first press.
// A browser only allows that from a press (click, key or controller button), so it is asked for
// on each one until it holds; B or the browser's own gesture leaves it again.
if (typeof window !== 'undefined' && (isConsole || new URLSearchParams(location.search).get('fullscreen') === '1')) {
  const root = document.documentElement;
  let asked = 0;
  const go = (): void => {
    const now = performance.now();
    if (document.fullscreenElement || !root.requestFullscreen || now - asked < 1000) return;
    asked = now;
    void root.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
  };
  for (const kind of ['pointerdown', 'keydown', 'click'] as const) addEventListener(kind, go, true);
  // Controller buttons raise no page event: watch them.
  const watch = (): void => {
    if (!document.fullscreenElement && navigator.getGamepads) {
      for (const pad of navigator.getGamepads()) if (pad?.buttons.some((b) => b.pressed)) { go(); break; }
    }
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
}

/**
 * Stepping down after a graphics crash. A console's browser kills the page's 3D canvas (the sad face)
 * when the scene is more than its reduced graphics budget takes, and raises no error for it. So each
 * start leaves a note of how far it got; a start that finds the last one unfinished loads lighter:
 * 1 = no shadows or edge smoothing, 3/4 resolution; 2 = also no far terrain ring; 3 = half resolution.
 * ?safe=0..3 picks a level by hand.
 */
const STAGE = 'console.stage', SAFE = 'console.safe';
const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } };
const asked = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('safe') : null;
const before = isConsole ? read(STAGE) : null;
let level = asked !== null ? Number(asked) || 0 : isConsole ? Number(read(SAFE)) || 0 : 0;
if (asked === null && before && before !== 'ok' && before !== 'boot') {
  level += 1;
  sayOnScreen(`Last time the browser's graphics stopped at: ${before}.\nStarting with lighter graphics (level ${Math.min(3, level)} of 3).`);
  setTimeout(() => { if (box) box.style.display = 'none'; }, 9000);
}
/** 0 = the profile as it is, 1..3 = lighter after graphics crashes on a console. */
export const safeLevel = Math.max(0, Math.min(3, level));
if (isConsole) { write(SAFE, String(safeLevel)); write(STAGE, 'boot'); }

/** Note how far the start got (kept for the next visit). */
export function markStage(stage: string): void { if (isConsole) write(STAGE, stage); }

/** Tell the player when the browser takes the 3D canvas away, and start again one level lighter. */
export function watchCanvas(canvas: HTMLCanvasElement): void {
  canvas.addEventListener('webglcontextlost', () => {
    if (!isConsole && !speak) return;
    if (read(STAGE) === 'ok') markStage('riding');
    if (box) box.style.display = '';
    const more = isConsole && safeLevel < 3;
    sayOnScreen(`The browser stopped the game's graphics (level ${safeLevel} of 3).` + (more ? '\nStarting again with lighter graphics...' : '\nThis is already the lightest setting.'));
    if (more) setTimeout(() => location.reload(), 2500);
  });
}

// Leaving or reloading the page on purpose is not a crash.
let lost = false;
if (typeof window !== 'undefined' && isConsole) {
  addEventListener('webglcontextlost', () => { lost = true; }, true);
  addEventListener('pagehide', () => { if (!lost) write(STAGE, 'ok'); });
}
