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
