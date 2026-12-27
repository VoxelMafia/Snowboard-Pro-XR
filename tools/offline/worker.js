/*
 * The service worker that keeps the game on the device. plugin.mjs puts two lines in front of it for every build:
 *   const FILES = { 'index.html': '<sha-256>', 'assets/index-….js': '<sha-256>', … };
 *
 * The rules:
 * - A version is kept whole or not at all. Every file is checked against its fingerprint on the way in, so a server
 *   (or a cache on the way) that still hands out a file of the version before makes this one wait, never mix.
 * - The files of a version lie under their fingerprint. What did not change is not loaded again, and what broke off
 *   half way goes on from there.
 * - A new version waits until the page says so. The page does that only as it starts, with no other window of the game
 *   open (src/app/Offline.ts). So nobody riding ever has the files changed under them.
 * - Other sites (the radio, the players' matching server) and files that are not on the list go straight to the net.
 */
const BASE = new URL('./', self.location.href).pathname;
const CACHE = `snowboard-pro-xr ${BASE}`; // (other games may live on the same site)
const has = (path) => Object.prototype.hasOwnProperty.call(FILES, path);
const placeOf = (path) => `${self.location.origin}${BASE}kept/${encodeURIComponent(FILES[path])}/${path}`;

/** One file of exactly this version from the net, or an error. */
async function fetchExact(path) {
  const from = (address) => fetch(BASE + address, { integrity: `sha256-${FILES[path]}`, cache: 'no-cache' }).catch(() => null);
  // GitHub's servers hand out a copy for ten minutes, however new the file behind it is, and go by the address as it is
  // written (fresh() in src/app/Offline.ts says more). So each file is asked for in a spelling of its own first.
  let r = await from(path.replace(/[a-z]/gi, (c) => (Math.random() < 0.5 ? c : `%${c.charCodeAt(0).toString(16)}`)));
  if (!r?.ok) r = await from(path);
  if (!r?.ok) throw new Error(`${path}: ${r ? r.status : 'not this version, or no connection'}`);
  // (a fresh answer: its address is then the one the page asked for, and nothing of the way it came is kept)
  return new Response(r.body, { headers: { 'content-type': r.headers.get('content-type') ?? 'application/octet-stream' } });
}

async function keepAll() {
  const cache = await caches.open(CACHE), here = new Set((await cache.keys()).map((r) => r.url));
  const todo = Object.keys(FILES).filter((path) => !here.has(placeOf(path)));
  // A few at a time: somebody may be riding meanwhile.
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let path = todo.shift(); path !== undefined; path = todo.shift()) await cache.put(placeOf(path), await fetchExact(path));
  }));
}

/** The files of versions gone by. Not while yet another version is coming in: it counts on what it found here. */
async function tidy() {
  const cache = await caches.open(CACHE), mine = new Set(Object.keys(FILES).map(placeOf));
  if (self.registration.installing || self.registration.waiting) return;
  for (const r of await cache.keys()) if (!mine.has(r.url)) await cache.delete(r);
}

self.addEventListener('install', (e) => e.waitUntil(self.navigator.locks.request(CACHE, keepAll)));
self.addEventListener('activate', (e) => e.waitUntil(self.navigator.locks.request(CACHE, { ifAvailable: true }, (free) => (free ? tidy() : undefined))));
self.addEventListener('message', (e) => { if (e.data === 'take over') e.waitUntil(self.skipWaiting()); });

self.addEventListener('fetch', (e) => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  const path = url.pathname.slice(BASE.length) || 'index.html';
  if (!has(path)) return;
  e.respondWith((async () => {
    const kept = await caches.match(placeOf(path), { cacheName: CACHE });
    // (Not there although it was: the browser cleared up. The page may then be any version, its parts only this one.)
    return kept ?? (path === 'index.html' ? fetch(request) : fetchExact(path));
  })());
});
