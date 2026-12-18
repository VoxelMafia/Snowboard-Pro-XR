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
  if (!probe.getContext('webgl2')) {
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
