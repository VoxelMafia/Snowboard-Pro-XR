# How work flows in this repo

Several Claude threads work on this game at once. These rules keep them from tripping over each other.

1. **origin/integration is the source of truth.** It is master plus the queued work. Local `master` in
   `F:\SnowboardProXR` only mirrors `origin/master`; nobody commits on it.
2. **One branch and one worktree per thread.** Start from the latest integration:
   `git fetch origin && git worktree add -b claude/project-thread-<id> ../SnowboardProXR-<topic> origin/integration`.
   Install its own packages there (`npm ci`). Never link `node_modules` by junction or symlink: on 16 December 2026
   deleting a folder with such a link emptied the shared packages of every thread.
3. **Stage by explicit path.** `git add src/foo.ts tests/foo.test.ts`, never `git add -A` or `.`; other threads'
   files may sit in the same tree.
4. **Only the publish thread merges** into integration and pushes master and Pages. Other threads hand their
   finished commits (branch + hashes) to the coordinator, who passes them on.
5. **Rebase before handing over** if integration moved: `git fetch origin && git rebase origin/integration`.
6. **Keep main.ts thin.** A new feature is one file in `src/extras/` and does not touch main.ts at all; who owns what
   stands in `docs/modules.md`.
7. **Look for links before deleting a worktree.** An old one may still hold a `node_modules` junction: remove that first
   with `cmd /c rmdir <worktree>\node_modules` (no `/s`), then `git worktree remove`. `F:\hcint` and `F:\hc95` belong to the
   publish thread: leave them alone.
8. **Dev server ports:** Darius plays the frozen build on 5173; threads pick their own free port.
9. **Test only what you touched:** `npm run check` runs the tests your change can reach and none that passed before in the
   same state. The full run is GitHub's job, on every pull request into integration. `npm run check -- --list` shows which.
10. **The next thing to fix** stands on top of `FINDINGS.md` on the branch `proof-memory`; see `docs/improvement-loop.md`.
11. **What a step of the ride costs:** GitHub compares it with integration on every pull request that touches `src/`, side by
   side of the mountain, and shows "Speed of the ride" red from 1.5 times on. By hand: `npm run speed`. All other tests stay
   green when the ride gets slower, so look at this one before you merge.

## Releases and the installed game

The live game installs as an app and is kept on the device by a service worker (`tools/offline`, page side in
`src/app/Offline.ts`). `vite build` writes it with the fingerprint of every file, under a name of the version's own
(`dist/sw-….js`, and once more as `sw.js` for games from before December 27, 2026), and that name into
`dist/the-newest-version-of-the-game.txt`.

- **Change nothing in `dist` after the build.** One file that differs from its fingerprint keeps every player on the
  version before.
- **An online start takes a new version by itself**: the page asks the server first of all (`tools/offline/ask.js`), and
  what is newer takes over behind the loading screen (it waits a few seconds for the files, on a slower line the next
  start has it). Only
  another open window of the game, or a game already standing, keeps the old one; the menu then offers "Restart to
  update". To be sure which version a browser shows, compare `<meta name="version">` with the live page's.
- **GitHub hands out copies for ten minutes** after a release, whatever a request says, and a `?…` behind the address
  changes nothing. The game goes past them with an address spelled differently each time (`fresh()`), and so does
  `live.mjs`. Somebody whose browser does not keep the game yet can still get the version before for up to ten minutes.
- **The packed desktop app keeps nothing**: it brings its files along. Only pages from https are kept.
- **After publishing**: `node tools/offline/live.mjs` holds every file of the live game against its fingerprint.
- **The way out**, should keeping the game on devices itself go wrong: `offline({ keep: false })` in `vite.config.ts`,
  and publish. The game stays as it is, nothing is kept any more, and installed games let go of what they kept the next
  time they start with a connection. A game that never gets a connection again rides on with what it has.
- **Going back to an earlier version** needs nothing special as long as it has this support. One from before it (older
  than December 27, 2026) needs `tools/offline/retire.js` published with it as `public/sw.js`. Without that, installed
  games stay on the version they have.
- **Rooms** compare the ground: the hash in `MountainWorker`'s file name. A release that changes it makes the older
  side of a room fetch the newer game first; a release that does not lets old and new ride together.
- **localhost keeps nothing.** `?pwa=1` turns it on for a test. Check: `npx vite build && node tools/offline/check.mjs dist`
  (with the way out: also `OFFLINE=no npx vite build --outDir dist-off`, then `--off=dist-off`).
