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
| `tracelook.mjs` | Every event inside the longest marked frame of a trace written by `trace.mjs`, by process and thread |
| `fly.mjs` | The helicopter flight (menu, Fly, climb, forward, down, jump, ride) without pictures: worst frame per part, trace and profile of every frame over 50 ms |
| `card.mjs` | A track by link: is a long frame the result card's first drawing? (`warm` shows the card once early) |

Rides on autopilot are not repeatable: compare two builds standing still or on the same page, never by a ride.
Build with `--minify false` for `frame.mjs` and `trace.mjs`, or the function names in the report are unreadable.

## Before you chase a freeze

A long frame only counts when all three hold:

1. No screenshot fell into the timing window (a screenshot stalls a headless page by 50 ms to over a second).
2. The whole PC was quiet. `frame.mjs` and `fly.mjs` print how busy all cores were beside every long frame. With other
   work on the PC a sampled profile blames whatever small function happened to run (`uniformMatrix4fv`, `summit`).
3. It repeats at the same place or in the same function in a second run.

## What was found (2026-12-23 and 24)

- Live and kept: plain snow beyond 260 m is drawn with fewer triangles on desktop while riding (`src/heli/HighView.ts`).
  It is off in helicopter flight; the double ground seen from the helicopter was the rings' cut-out (fixed in 4119258).
- Dropped: far rings as one draw call each on desktop (stutter of 100 to 250 ms when the camera turns, 70 to 100 MB).
- Riding has no freezes: 200 s down the giant mountain on 8715d23 without one frame over 50 ms (worst 30 ms), the slope
  the same. Reported half-second freezes were screenshots inside timing windows and other threads' work on the PC.
- One frame of 200 to 370 ms on a track ridden by link with `menu=0`: the result card's first drawing. The browser's
  graphics process compiles for 260 ms to draw that HTML (`DawnPlatformImpl::RunWorkerTask` inside a raster flush), and the
  game's own drawing waits behind it. Picked in the menu, as a visitor does, the finish is smooth: the menu has drawn
  the same type and effects before. Smaller ones of the same kind: 80 ms after pressing Fly, 60 ms after the jump.
- Rails and fallen trees sent their whole shared buffers for every change: 1,400 to 1,700 MB a minute from 2.4 km, about
  500 MB with the bug hunt's patch 0013. On an RX 5700 XT a frame sending 10 MB costs 40 ms at worst.
- A frame at 2.2 km on a quiet PC, 1920x1080: 6.6 ms; three rings and the powder patch 2.9; rider, sky, far peaks and the
  rest 1.4; post chain 0.7; half the pixels each way would save 2.2; shadows nothing measurable.
- A dev server started in the main folder watched all `.tmp-*` worktrees and used one to two processor cores for hours;
  `vite.config.ts` now leaves those folders alone.
