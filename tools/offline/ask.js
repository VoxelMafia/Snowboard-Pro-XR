// The first thing on the page of a game that is kept on the device (plugin.mjs puts it there, with BASE, NEWEST and OWN):
// is there a newer version? Asked here and not in the game's own code, which has the page busy for seconds before an answer
// gets through. The browser then fetches it by itself; the loading screen waits a moment for it (window.newer), and
// src/app/Offline.ts has it take over.
(() => {
  const sw = navigator.serviceWorker;
  if (!sw?.controller || (location.protocol !== 'https:' && !/[?&]pwa\b/.test(location.search))) return;
  // (why it is written like that: fresh() in src/app/Offline.ts)
  const address = BASE + NEWEST.replace(/[a-z]/gi, (c) => (Math.random() < 0.5 ? c : `%${c.charCodeAt(0).toString(16)}`));
  window.newest = fetch(address, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).then((text) => {
    const name = text.trim();
    if (!/^sw-[\w-]+\.js$/.test(name)) return '';
    if (name !== OWN) {
      const here = sw.register(BASE + name, { scope: BASE }).then(({ installing: w }) => w && new Promise((done) => {
        w.addEventListener('statechange', () => { if (w.state !== 'installing') done(); });
      }));
      window.newer = Promise.race([here.catch(() => undefined), new Promise((done) => setTimeout(done, 3000))]);
    }
    return name;
  }).catch(() => '');
})();
