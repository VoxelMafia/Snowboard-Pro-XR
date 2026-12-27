# How work flows in this repo

Several Claude threads work on this game at once. These rules keep them from tripping over each other.

1. **origin/integration is the source of truth.** It is master plus the queued work. Local `master` in
   `F:\SnowboardProXR` only mirrors `origin/master`; nobody commits on it.
2. **One branch and one worktree per thread.** Start from the latest integration:
   `git fetch origin && git worktree add -b claude/project-thread-<id> ../SnowboardProXR-<topic> origin/integration`.
   Link packages instead of installing: `New-Item -ItemType Junction -Path <worktree>\node_modules -Target F:\SnowboardProXR\node_modules`.
3. **Stage by explicit path.** `git add src/foo.ts tests/foo.test.ts`, never `git add -A` or `.`; other threads'
   files may sit in the same tree.
4. **Only the publish thread merges** into integration and pushes master and Pages. Other threads hand their
   finished commits (branch + hashes) to the coordinator, who passes them on.
5. **Rebase before handing over** if integration moved: `git fetch origin && git rebase origin/integration`.
6. **Keep main.ts thin.** A new feature is one file in `src/extras/` and does not touch main.ts at all; who owns what
   stands in `docs/modules.md`.
7. **Never recursive-delete a worktree that holds a `node_modules` junction.** Remove the junction first with
   `rmdir <worktree>\node_modules` (no `/s`), then `git worktree remove`. `F:\hcint` and `F:\hc95` belong to the
   publish thread: leave them alone.
8. **Dev server ports:** Darius plays the frozen build on 5173; threads pick their own free port.
