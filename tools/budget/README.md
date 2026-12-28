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
| `tris.mjs` | Headset setting on a ride: triangles a frame against the limit, and every draw (triangles and draw calls) by what it belongs to |
| `ownshade.mjs` | The rider's own fine shadow (`rider.html`), whole against simpler throwers: pictures, differences, triangles |
| `layers.mjs` | Which snow layer shows where, each in its own colour. Two layers in one place show as a speckle |
| `farkick.mjs` | A kicker in a far tile (headset setting), as laid against from fewer triangles: pictures 34 to 60 m from it, pixels that differ |
| `inst.mjs` | Headset setting, standing: every instanced mesh that is drawn, how many of how many triangles, how far from the eye |
| `dotlook.mjs` | The headset's lightest tree against the light one, same standing game: outline, colour, contrast where the far trees are, triangles each way, pictures |
| `viewlook.mjs` | Headset: trees drawn only where the camera looks against all of them, the camera turned round and tilted; every pair must be the same picture |
| `viewxr.mjs` | The same inside the emulated headset session: the head swings fast, every tree in either eye's picture must be drawn |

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

## Headset count and the wide fine snow (2026-12-24)

- The counter the 200,000 limit is checked against (`renderer.info.render.triangles`) is the last render call only. The
  rider's own fine shadow (`RiderShadow`) is a render call of its own and was never in it: 15,000 to 25,000 a frame.
  `tris.mjs` counts every draw, so its split adds up to more than its mean.
- Kept, headset only (`QualityProfile.riderShadowCell`): that shadow is thrown by the clothes welded on a 3 cm grid,
  gloves 2 cm. 11,000 fewer triangles a frame in third person, 16,000 in first. Pictures of two grabs, two flips and a
  carve differ in 26 to 623 of 810,000 pixels, on shadow edges. Throwing only back faces changed the picture more.
- Not done: thinning the plain near snow from 30 m instead of 45 m would save about 2,000. A headset tile's grid is only
  about 7,000 triangles; tiles that draw 12,000 to 14,000 hold 5,000 to 7,000 of tunnel and kicker mesh, far from the
  rider too, which no thinning touches.
- Trial, off by default (`?wide=1`, desktop): a second powder patch, 20 cm out to 38 m, laid by depth with the terrain's
  own points sunk under it. It works and no edge shows, but it costs 1.4 ms of a 6.5 ms frame at 1920x1080 (1.9 ms at
  2560x1440) and the pictures are nearly the same: the track shading already reads as a rut, and the rider's own track
  lies behind the camera. Triangles smaller than a pixel at a flat angle make the card shade the same snow several times.
- Trap: the terrain's `vSnowSL` is (l, s), not (s, l). With the two swapped the terrain never sank, both layers lay in
  one place, and the first pictures and times were of a trial that mostly showed the old snow. `layers.mjs` found it in
  one picture; a difference picture had only shown small checkered spots.

## Far kickers (2026-12-24)

- The counter now counts the whole frame on the headset setting too (`renderer.info.autoReset` off, emptied once in
  `renderFrame`): readings rose by about 9,500 triangles and 2 to 4 draw calls, the rider's own shadow pass.
- What far tiles draw besides plain snow is kickers, not tunnels. A kicker's patch is laid "as fine as fits" its
  tile's spare vertices (3,800 on the headset), so every tile with a kicker carries about 7,000 triangles of it, 200 m
  away as well: 17,000 a frame past 45 m on average, 39,000 at most. (Kicker vertices start right behind the tunnel's
  used ones, not behind `tunnelCap`: a count by vertex range calls most of them "tunnel".)
- Built, headset only (`TileGrid.kickerFar`): the baker writes a second list for the kicker patches behind the tile's
  triangles (`KickerPatch.layFar`), and `HighView` draws it while the tile is thinned (from 45 m, back at 33 m). It
  keeps whole rows and columns of the fine grid, taking in the row or column through the worst point until none is
  more than 1.5 cm off each way (normals and the packed-snow mask bounded too), and zips the rim to the same grid
  vertices. 27% of the triangles are left. One ride before and after: mean 225k to 212k, most 267k to 257k, frames
  over 200k 93% to 79%; pictures 34 to 60 m from a kicker differ in 1 to 49 of 1.9 million pixels.
- Tried first and dropped: merging flat squares of fine cells (a quadtree with fans). 28% saved at 1.5 cm and only
  half at 10 cm: lip and walls cut the flat parts into strips narrower than the squares, and every square beside a
  finer one is fanned into as many triangles as it saved.

## Closing checks (2026-12-26)

- Far kickers alone for publishing: 1f689d6 (on integration's 78c7713).
- `tests/backcountry.test.ts` and `tests/flow.test.ts` again with the ten-minute limit: 35 of 35 pass in 75 s. The
  three that ran out of time in the full run of a98e6c3 were the old 30 and 60 s limits on a busy PC.
- The canyon side (`quality=quest&view=first&mountain=1&start=4000&lat=79814`, up to 346k triangles) is the near
  ring's far tree: standing, 1,169 trees of 90 triangles = 105k, nearest 92 m, middle 187 m, furthest 335 m, only 65
  within 120 m; 124k to 140k on a ride. `treesFar` is one instanced mesh, never culled, so trees out of view count
  too. Sent to the campaign thread, which has the headset forests; this thread left the trees alone.
- Nothing is taken out of the shadow at the 91-draw-call spot near the top (coordinator's decision).

## 2026-12-27: the wide fine snow trial is out of the branch

The trial (`?wide=1`, commit 4962203) was not worth its 1.4 ms and clashed with the quicker snow shader (PR 82), so
the branch now carries integration's snow files unchanged. The code and its two tools (`widelook.mjs`,
`widetime.mjs`) are in the history at 4962203 and d01d9da.

## Far trees on the headset (2026-12-27)

- The "canyon spot" (`start=4000&lat=79814`) is not the canyon's own pines (those are a fifth of what grew there,
  `FEW_PINES`): its 1,169 trees are the forests of two campaign tracks 400 m left and right (bands 398 and 400,
  sections 15 and 16), and nearly all of them are hidden behind the spine the rider stands beside. With the
  44-triangle tree from 80 m (PR 53) they were 51k standing, 59k riding, of 241k to 247k.
- Far trees are seldom seen at all: past 130 m they fill 0.1 to 0.6% of the picture even when the camera looks at
  the forest, because the convex slope and nearer trees hide them. Hidden triangles still cost their vertices.
- Built: a third headset tree, `spruceGeometry(…, 'dot')`, 20 triangles, from `TREE_DOT` = 130 m. Trees alone on a
  20 s ride: canyon spot 58.8k to 33.7k, Timber Line 128k to 87k (frame 323k to 282k), The Long One 133k to 91k
  (298k to 256k), forest side 28k to 24k. Desktop draws what it drew (1,045,4xx both ways).
- Not done, on purpose: leaving out hidden trees (a horizon test costs the processor more at every repack than the
  hidden vertices cost the graphics card), and thinning the forest (Darius: dense enough as it is).
- Seen on the way: on one headset ride at the canyon spot (s 4129, in the air) two instanced meshes with
  `aCol aMove aLive aTint` drew 135k triangles and the frame had 95 draw calls. Not trees; reported.
- `dotlook.mjs` may not fake the clock: with `performance.now` frozen between frames today's start never finishes.

## Trees only where the head looks (2026-12-27)

- What a headset frame was made of after the lighter trees (mean of a 20 s ride): trees 24k to 91k, near snow 31k to
  40k, middle ring 23k, whole-mountain ring 11k to 27k, far peaks 8k to 18k, the track's fine snow sheet
  (`PowderPatch`) 20.5k, the rider about 40k and their shadow passes about 15k. The rings and far peaks are already
  drawn only where the camera looks (`JoinedTiles`, tile by tile). The tree meshes were not: one instanced mesh a
  level for the whole ring, never culled.
- Built: `TerrainRenderer.look(world, projection)`, headset only. The trees that cast no shadow (all but the nearest
  26 spruces) are packed only if their ball touches a cone round the picture: the picture's furthest corner plus
  `LOOK_TURN` 15 degrees, every tree counted `LOOK_MOVE` 8 m larger. They are packed again when the camera has turned
  15 degrees or moved 7 m. No extra draw call, nothing sent that was not sent before; one pack costs what it did.
- Rides before and after, whole frame: Timber Line 282k to 245k, The Long One 256k to 215k, canyon spot 230k to 200k,
  forest side 224k to 222k (few trees there).
- `viewlook.mjs`: 32 picture pairs each at Timber Line, the canyon spot and the forest side, 0 pixels differ.
- Trap found by `viewxr.mjs`: in a session three works out the eyes' place in the world only as it draws, so the game's
  camera is one picture late. With the head at 290 degrees a second 143 of 1.3 million trees in the eyes' pictures were
  missing. The head's place for the coming picture is in `renderer.xr.getCamera().matrix` (rig space) before the game's
  frame runs; `main.ts` multiplies it with the rig's world matrix. After that: 0 missing in 1,800 pictures.
- In the emulated session `renderer.info` counts both eyes: about 420k a picture where the desktop page with the
  headset setting says 210k. The 200k limit is checked on the desktop page.
- Next largest part out of the picture: `PowderPatch` behind the head (about half of 20.5k).

## Fine snow only where the picture is (2026-12-27)

- `PowderPatch` drew all its 20,522 triangles every frame on the headset, also the half behind the head. Its vertices
  exist only on the graphics card, so there is nothing to cull by hand and nothing to send.
- Now its index holds the same triangles four times (`listByDirections`), each list in the order of the triangles'
  furthest point along one direction: down the slope, across it, both diagonals. `PowderPatch.look` finds which of
  the 64 terrain cells (2 m, as balls with 1.2 m of slack for the trench and the eyes) touch the picture's four sides
  and draws the shortest stretch of one list that holds them (`stretch`, `setDrawRange`). One draw call as before.
- Sheet alone on rides: 20.5k to 13.2k (canyon spot), 13.0k (Timber Line), 10.2k (forest side), 17.3k seen from
  behind the rider (The Long One). Whole frame: 200k to 197k, 245k to 237k, 222k to 209k, 215k to 209k.
- `viewlook.mjs` (now also the fine snow, and one more tilt of 70 degrees down): 20 picture pairs each at Timber
  Line and the canyon spot, 0 pixels differ; behind the rider on the forest side 2 pixels by one step in one pair,
  the same two as before this change (they come with the trees).
- Trap: the whole sheet drawn in another of its four orders already differs from the first in 100 to 800 of 1.6
  million pixels by one step of 255 on the canvas (not in a render target of our own, with or without
  multisampling). So the comparison draws "all" in the order `look` chose.
- `viewxr.mjs` (now also the fine snow): 1,202 pictures with the head swinging, 27,164 cells in the eyes' pictures,
  none with a triangle missing; no tree missing either.
- What is left over 200k without a trade that shows: nothing large. Rider about 40k with shadow passes 15k, near
  snow 31k to 40k, trees in view 16k to 49k, middle and whole-mountain rings 34k to 50k, far peaks 8k to 18k.

## Desktop riding: freezes and the hitch by a ridge (2026-12-27)

- Rides: `LONG=24 node tools/budget/frame.mjs <dist> "<query>" 150 1920x1080 sync` on the four sides (`start=2200&lat=14`,
  `start=2700&lat=39000`, `start=3000&lat=79814`, `start=3000&lat=119800`). `LONG` is new: from which length a frame
  is listed with what ran in it.
- Freezes of 1 to 2 s came at a different place in every ride and only while all 12 cores were full. With the PC
  quiet every side holds 60 a second and the game takes 1.1 to 2.4 cores. What filled them: builds, installs and
  test runs of other threads. They now run at low priority.
- The game's own hitch, canyon side: one frame of 143 to 203 ms near s 4450 to 4950. `sections.mjs` (new) lists
  every section laid out on the riding thread in mid-ride with who asked: `plantNear` planting the face beside
  the ridge read the section two before the one it planted (67 to 117 ms each). Fixed in
  `FeaturePlacer.plantReady`; test `tests/plant-ready.test.ts`.
- Before and after in one sitting, canyon side, 150 s: worst frame 159 ms to 27 ms, frames over 50 ms 2 to 0;
  sections laid out in mid-ride 1 and 2 (two rides) to 0 and 0.
- `sent.mjs` (new) names what is sent to the graphics card and for which object: 10 MB a second, half of it new
  ground once per tile. Not a cause of slow frames.

## What freezes the game on the PC, and the game's own thread on the headset setting (2026-12-28)

- Trials on the live version, slope side, 60 to 75 s with the frame limit, one sitting. Worst frame beside nothing
  32 ms; beside 12 cores filled at low priority 35 ms; at normal priority 48 ms; beside a second copy of the game
  being started in a test browser 335 ms (normal priority) and 187 ms (low). Processor work never freezes the
  game. Another browser starting the game on the same graphics card does.
- Without a frame limit a picture costs 7.6 ms at 1280x720 and at 1920x1080, 10.5 ms at 2560x1440 (forest side).
- `census.mjs` (new): who is in the scene and who really moves. 590 objects, 530 never move; walking them costs
  0.135 ms, 0.05 ms with those switched off. Not worth doing.
- New ground sent to the graphics card costs about 0.5 ms per near tile and never made a late frame.
- `frame.mjs` takes `SLOW=<n>` (the page's processor n times slower) and `WHO=<name,name>` (who calls a function
  and what that costs a frame). Headset setting (`quality=quest`): the game's own thread works 3.3 to 3.6 ms a
  frame, 14.6 to 16.4 ms with `SLOW=4`; a headset frame at 72 a second is 13.9 ms. The profile is flat: drawing
  1.2 to 1.6 ms, then many small jobs.
- One job was done four times a frame with the same answer: the rider's address on the other three faces
  (`MountainSpline.charts`, asked by the three rings of drawn ground and by the snow made ahead). Kept for the
  frame now: 0.22 to 0.28 ms down to 0.06 ms a frame on the canyon side. Test `tests/charts-kept.test.ts`.
- The headset's diagnostics board has a new line, "own work x ms of y a frame": the processor's share of a frame.
- `frame.mjs` also takes `TREE=<ms>`: the whole ride as a tree of who calls whom, in ms a frame, branches under
  that many ms left out. Readable only on a build made with `--minify false`. A frame on the headset setting
  (canyon side, 3.2 ms): drawing 1.29 (issuing draw calls 0.73, matrix walk 0.19, sorting 0.18, shadow maps
  0.17), scenery 0.39, physics 0.28, cameras 0.18, rider 0.17, track texture 0.12, rider's own shadow 0.11.
- Draw calls on the headset setting are 58 to 78 a frame and belong to things that each need their own. In VR
  each is issued once per eye: three.js 0.187's WebGLRenderer has no multiview (only its WebGPU build names it).
- Placing the boots walked the rider's 107 parts twice a frame (the body, then the board with the body on it).
  The doubled walk is gone. The other one has to stay: the rider's own shadow is drawn before the picture and
  reads the parts as bones (`MeshBatch.bindParts`), so they must be in place by then. Test
  `tests/place-boots.test.ts`. Before removing a matrix walk, list who draws before the main picture.
  It saved little: 0.08 down to 0.07 ms a frame. A walk over parts that were just walked costs about 0.01 ms;
  the first walk after the pose pays for fetching them (0.06 ms), whoever does it. Doubled walks are not worth
  hunting.
