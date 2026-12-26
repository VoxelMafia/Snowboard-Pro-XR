/*
 * The way back. If the live game must ever go to a version from before the offline support, publish this file as
 * public/sw.js with it: installed games then let go of what they kept and load from the net again. Without it they
 * would stay on the version they have for ever, because a missing sw.js changes nothing for them.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const base = new URL('./', self.location.href).pathname;
  await caches.delete(`snowboard-pro-xr ${base}`);
  await self.registration.unregister();
})()));
