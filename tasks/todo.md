# Close the gap to X Games runs (2026-12-15)

- [x] Landings: legs and deep snow soak up the hit, A as the snow arrives bends into it
- [x] Corks: diagonal trick stick, wound up in the crouch, tuck and grabs keep the flip turning
- [x] Logs: ride straight on, real contact names (boardslide, lipslide, tail, nose, blunt), spins on and out
- [x] Rock: slid, slashed, only fast and square into a face is a crash
- [x] Melon / Method / Stalefish sectors, Cab naming
- [x] VR: shoulders, lean and own turn on logs; tucked turns spin the board faster
- [ ] Log transfers: logs close enough to hop from one to the next
- [ ] Try all of it in a real headset

## Review (simulated pad player, same jumps before and after)
- Stomped landings: 106 of 1314 landed tricks (8%) -> 573 of 1174 (49%)
- Landed tricks: 78% -> 70% of 1680 tries, now also on much smaller jumps
- Jumps big enough for a double cork: 102 -> 270 of 291; triple cork 1440: 50 -> 156
- Logs: straight line, no steering: at most 10 -> 28 to 38 of 78; a player who steers at them: 53 to 72 of 78
- Physics step cost unchanged (about 43 us)

## Rail lines v2, round 1 (2026-12-19)

- [x] `Rail` knows its line and neighbours (`linkRails`); `stepRail` hands the board over at bends and kinks
- [x] On a line: speed never under entry speed, `railLineGain` downhill, lock-on from the air `railLineAssist` 0.8 m, easier balance
- [x] Points: `railLine` (whole line) and `railTransfer` (line to line without snow)
- [x] Deadfall lines in the japan and glades worlds, one merged mesh per line, two lines drawn at most
- [x] Tests: `tests/raillines.test.ts`

### Review

- Checked on HEAD plus this change only (other sessions had unfinished edits in the tree): tsc clean, 199 tests in 12 files pass.
- Every deadfall line on three seeds is ridden end to end by a hands-off pad rider.
- Not checked: the look in a browser or headset, pad feel. On a 30 degree glade a line is left at 20 to 25 m/s (gravity, as on single logs before).
- Next rounds: the other rail types, then super moves.

## The never-ending loop, round 1 (2026-12-22)

Method, ranked list and log: `docs/improvement-loop.md`.

- [x] Picture test: same twelve places, same clock, old and new side by side (`tools/loop/look.mjs`)
- [x] Board track without teeth or beads, on both profiles
- [x] Snow grain and pixel-fine sparkles
- [x] Spray lit by the scene's own lights
- [x] Black cloth that shows its folds
- [x] Round 2: first visit without the black screen; mountain about 2 s sooner (goal of 5 s not reached yet)
- [x] Round 3: spray as one wall from the board's edge; tracks with rim and crumbs only outside the turn
- [x] Round 4: first person (one body, pose, folds, own shadow, snow that stays, night)
- [ ] Rounds 3 and 4: frame times on both profiles, full tests, all places side by side
- [x] Round 5: snow in the air lit by the hour, ribs and gullies on the far mountains
- [ ] Round 5: load time and frame time of the far mountains
- [x] Round 6: trees grown bough by bough
- [ ] Round 6: frame time in the dense forest
- [x] Round 6: old tracks near the rider
- [x] Round 6: shaders of a first visit ready before the ride
- [ ] Round 6: measure the first visit, old and new in turns
- [ ] Round 6: cost of the old tracks in the snow shader
- [ ] Round 6: headset triangles under 200k (after the helicopter flight is live)

## Campaign: 7 levels, 21 permanent tracks (2026-12-22)

How a track is written, scored and tested: `src/campaign/` (start at `Tracks.ts`), film tools in `tools/campaign/`.

- [x] Track engine: fixed plans, landings laid for slow and fast riders, the same on every seed
- [x] Run logic: start, finish, medals, points, rider level, saved lists, back to where the rider left the mountain
- [x] Rooms: track in the link, level starts when two meet, shared countdown, live places, results, rematch
- [x] First two tracks: Sunset Triple, Boardercross
- [x] The campaign on the giant mountain: faces 1 to 3, face 0 stays the free ride's
- [x] The other 19 tracks, each ridden by somebody who did not build it
- [x] Tunnel camera on the tube's own floor, the rider always in the picture
- [x] Tracks page: a row per level with what opens it, every line whole

## Full-screen game menu (2026-12-22)

Darius: "Expand the Menu with the Auto Run in Background to a Full Screen no scroll One Pager with Full Screen Game Menue".

- [x] One page: big entries left, the page of the entry chosen right, quick choices in the corner, never a scrollbar
- [x] The menu stands in front of a hovering helicopter; every entry has its own angle and way of getting out
- [x] The self-riding run is the idle screen; any key or click brings the menu back
- [x] A Tracks page fed through `TrackSource` (`src/menu/TrackMenu.ts`; the campaign fills it), solo and in a room
- [x] Mouse, keyboard, pad and touch; prompts follow the device in use; VR buttons first on a headset
- [x] Helicopters wait on the mountain (`HeliStop`): stop beside one and the menu opens there; in the headset a board to look at (`HeliBoard`)
- [ ] Helicopters on all faces of the giant mountain; hand the helicopter to the player's own flight (`HeliScene.release`)

Review: `tools/menu/fit.mjs` finds everything on the screen at 22 sizes; `tests/helistop.test.ts`; tried in the browser with mouse, keys,
a stand-in pad, a phone, the headset emulator, and two browsers in one room by the invite link. The helicopter costs 9 draw calls on the Quest build.

## The giant mountain (2026-12-22, ?mountain=1)

- [x] Four faces round one summit; today's slope is face 0 (MountainShape, MountainSpline, MountainWorld)
- [x] Ridges without a step, nothing built on them
- [x] The whole mountain from the air: coarse ring, haze, sea of clouds
- [x] Ride over a ridge; the next face's ground is asked for in time
- [x] Ghosts, best run, old tracks, car and rooms over a ridge
- [x] Freezes near a ridge measured next to the plain slope: the next face is laid out, planted and made in the background from 300 m before it
- [x] Full test run (same failures as without the mountain); Quest profile: the all-round ring at a third of its triangles
- [x] Live behind ?mountain=1 (745ae0a)
- [x] Flight, campaign tracks and graphics merged; the coarsest ground is always ready round the rider, so the helicopter never flies without ground
- [ ] Headset under 200k triangles while riding and flying (at the start it is; over a ridge up to 266k)
- [ ] Ridden in a real headset
- [x] Draft pull request
- [x] Browser crash: the test command's own time limit closed the browser (an empty page "crashes" the same way)
- [x] Today's side equal to the last bit
- [x] Side ridges and gullies (Gullies.ts): ground on faces 1 to 3 beside the lines, on face 0 only seen from afar
- [ ] Side ridges checked while riding, and what they cost on the headset

## A calm VR ride (2026-12-22)

- [x] Calm or full, chosen on the page and in the headset; the first ride is one calm minute (`src/vr/VrRide.ts`)
- [x] View from behind that glides (`GlideCamera`), platform fixed to the room (`CalmDeck`), easy speed, no tricks, no avalanches
- [x] Stop at once: hand on the headset, A / X, headset off or system menu; answers by looking (`ChoiceCard`)
- [x] Start on the smoothest slope with nothing near it (`CalmStart`, `tests/calm-scan.test.ts`)
- [x] Tests: `tests/calm.test.ts`; emulated headset: `tools/vr/calm-check.mjs`
- [ ] Ridden in a real headset

### Review

- The displayed frame ran by the wall clock and the physics by the frame clock: the view trembled by a centimetre or two. Both now use the frame clock.
- There is no gentle slope on the mountain: the start is about 27 degrees. Easy speed and the averaged camera height do the calming.
- Only a real headset shows: how it feels, whether the hand on the headset is always seen, the frame rate.

## Graphics round 8: the snow of Snowbody and more (2026-12-23)

- [x] Wind ripples in patches, across the way down
- [x] Track shallow straight, deep in turns, ragged edges, lumpy bank outside a turn
- [x] Spray of grains instead of puffs, low ribbon while gliding, snow wind
- [x] Drawing cost, freezes, all tests compared with the version before
- [x] Merged with the trail fix for the caves
- [x] Snow blowing off the crests
- [x] The tests that failed on the live version too: found out why, corrected
- [ ] Ridden in a real headset

Review: numbers and reasons in `docs/improvement-loop.md`, round 8.

## Graphics round 9: ripples up close, freezes (2026-12-23)

- [x] Ripples no longer close into whorls like a fingerprint
- [x] What freezes the ride: round 8 or older? Older: the helicopter built one second in
- [x] Helicopter built behind the start picture
- [x] Drawing cost, old against new
- [ ] Ridden in a real headset

Review: numbers and reasons in `docs/improvement-loop.md`, round 9.

## Snowcat and car rebuilt (2026-12-26)

- [x] Real machines studied, numbers in project memory
- [x] Snowcat: running tracks, blade, tiller, cab with driver, lamps, three levels of detail
- [x] Car that saves the run: interior, roof box, boards, wheels, hazard lights, three levels of detail
- [x] Both sit flush on sloping snow (snowcat and sleds had leaned the wrong way)
- [x] Same solid bodies, stops, saving and road gaps as before
- [ ] Seen in a real headset

## Polish of the live version (2026-12-23)

- [x] Ride all four sides, day and dusk, and rank the flaws
- [x] Speckles, fine lines, steps on the ice
- [x] Spray without a ruled edge, loose snow as a veil
- [x] Flat strips across the far peaks, lines from the menu's rotor
- [x] Higher clouds: Darius picked 450 m below the rider (300 m was the other)
- [x] Skip the snow tiles that lie wholly under the clouds
- [x] Drawing cost, old against new
- [ ] Ridden in a real headset

Review: reasons in `docs/improvement-loop.md`, "Polish of the live version".

## First look, first turn, night (2026-12-26)

- [x] Picture the moments: first look, first turns, morning, night
- [x] Sea of clouds with real tops, lit by sun and moon
- [x] Crystals flash in the low sun
- [x] Start picture of today's opening
- [x] Drawing cost, old against new
- [ ] Jump against the sun
- [ ] Ridden in a real headset

Review: `docs/improvement-loop.md`, "First look, first turn, night".
