/**
 * The program around the game's page (NW.js, a Chromium that can also draw into a headset on the cable). Everything the
 * game does, it does in the page, exactly as on the web; this looks after the window and the way out to other pages.
 * It runs before the game, which finds it as `shell` (src/app/Desktop.ts). pack.mjs puts it and LINKS into the package.
 */
(() => {
  // The web page's switches, for whoever tries something out: "Snowboard Pro XR.exe" "?throw=1&winds=1"
  const asked = nw.App.argv.find((a) => /^\?[\w=&.,-]+$/.test(a));
  if (asked && !location.search) { location.replace(asked); return; }

  const { Shell } = nw, win = nw.Window.get(), full = () => win.isFullscreen, tellers = [];
  const toggleFull = () => win.toggleFullscreen();
  const tell = () => { for (const t of tellers) t(full()); };
  win.on('enter-fullscreen', tell);
  win.on('restore', tell);
  addEventListener('resize', tell); // (leaving full screen for a window tells nothing else)

  const quit = () => win.close();
  // Gone from the screen at once; the page may take a moment more to put its things away.
  win.on('close', () => { win.hide(); win.close(true); });

  addEventListener('keydown', (e) => {
    if (e.repeat || !(e.code === 'F11' || (e.code === 'Enter' && e.altKey))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    toggleFull();
  }, true);

  // Pages of the web open in the player's own browser, and only the ones the game links to.
  win.on('new-win-policy', (_frame, url, policy) => { policy.ignore(); if (LINKS.some((l) => url.startsWith(l))) Shell.openExternal(url); });
  navigation.addEventListener('navigate', (e) => { if (new URL(e.destination.url).origin !== location.origin) e.preventDefault(); });

  // NW.js gives its window functions only together with Node's, and those reach every file of the player's. The game needs
  // neither (and libraries take a page with `process` for a server): they stay in here.
  // (`chrome` has to stay: NW.js's own window functions look for it each time.)
  for (const k of ['nw', 'require', 'process', 'global', 'Buffer', 'module', 'exports', '__dirname', '__filename']) {
    delete globalThis[k];
    if (globalThis[k] !== undefined) Object.defineProperty(globalThis, k, { value: undefined });
  }

  globalThis.shell = Object.freeze({ isFull: async () => full(), toggleFull, quit, onFull: (t) => { tellers.push(t); } });
})();
