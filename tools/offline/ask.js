// The first thing on the page of a game that is kept on the device (plugin.mjs puts it there, with BASE): is there a newer
// version? Asked here and not in the game's own code, which has the page busy for seconds before an answer gets through.
// window.newest is the answer, for src/app/Offline.ts, which has the new version take over: its worker, or null.
// window.newer is there only once a newer one is known: the loading screen waits for that, a moment at most.
(() => {
  const sw = navigator.serviceWorker;
  if (!sw?.controller || (location.protocol !== 'https:' && !/[?&]pwa\b/.test(location.search))) return;
  window.newest = (async () => {
    const reg = await sw.getRegistration(BASE), before = reg?.active;
    // Asked by registering again, with the other of two settings that mean the same to a worker without imports: only a
    // changed one asks the server. reg.update() is what this looks like, but Chrome leaves that until it has finished
    // starting itself, 20 s and more after it was opened (2026-12-28).
    if (reg) await sw.register(`${BASE}sw.js`, { scope: BASE, updateViaCache: reg.updateViaCache === 'none' ? 'imports' : 'none' });
    // (few and small files may be here already; and the worker that ends all this, retire.js, waits for nobody)
    const worker = reg?.installing ?? reg?.waiting ?? (reg?.active === before ? null : reg.active);
    if (worker) window.newer = new Promise((done) => {
      const see = () => { if (worker.state !== 'installing') done(); };
      worker.addEventListener('statechange', see);
      see(); setTimeout(done, 3000);
    });
    return worker;
  })();
  window.newest.catch(() => undefined); // (no connection)
})();
