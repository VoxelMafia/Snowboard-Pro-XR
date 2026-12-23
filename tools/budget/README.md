# Measuring where a frame goes

Tools of the detail-budget work (December 2026). Each takes a finished build (`npx vite build --base=./ --outDir <dist>`)
and opens it in the installed Chromium, as the tools in `tools/loop` do. Take the PC's measuring turn first.

| Tool | Answers |
| --- | --- |
| `bands.mjs` | Triangles per ring and distance band, their size on screen, time of each ring drawn alone |
| `same.mjs` | Same page, far snow thinned against full: pictures, difference picture, noise floor |
| `frame.mjs` | Whole frames on an autopilot ride: frame times, the riding thread's profile, every long frame with what ran in it, where the rider was and what had just happened |
| `spin.mjs` | Standing still with the camera turning: worst frames, draw calls |
| `first.mjs` | Page open until every ring is complete, longest frames on the way |
| `parts.mjs` | A whole frame with one part switched off at a time. Needs a build with `post` added to `__game` in `src/main.ts` |
| `trace.mjs` | The browser's own trace during a ride: what the graphics process does inside a long frame |

Rides on autopilot are not repeatable: compare two builds standing still or on the same page, never by a ride.
Build with `--minify false` for `frame.mjs` and `trace.mjs`, or the function names in the report are unreadable.

## Where the work stopped (2026-12-23, paused on Darius's word)

- Done and live: plain snow beyond 260 m is drawn with fewer triangles on desktop while riding (`src/heli/HighView.ts`).
- Dropped: far rings as one draw call each on desktop (stutter of 100 to 250 ms when the camera turns, 70 to 100 MB).
- Not run yet on the live build faaa2b1: `trace.mjs` and `frame.mjs` rides from `start=600` and `start=2400`, a ride with
  `mountain=0`, and `parts.mjs` at `start=2200`. `trace.mjs` and the place report in `frame.mjs` are untried.
- Leads for the half-second freezes: the riding thread waits inside calls to the graphics card (uniform uploads) with no
  new shader program and no state change, so the graphics process is the place to look; one step of
  `GuardRails.stretch` took 126 ms (inside `MountainShape.summit`); a side's campaign tracks were all laid out at the
  first question (fixed by the terrain thread in df4ec92).
