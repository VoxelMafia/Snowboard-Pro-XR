# Who owns what

`src/main.ts` had grown to 3,100 lines that everybody had to touch. It is being taken apart, one area at a time.
This is the map: where a thing lives, and where something new goes. Change it with the code.

## Something new

| It is … | It goes … |
| --- | --- |
| a feature of its own (a place with its sound and light, a sight, a sign, a helper) | one file in `src/extras/`. The build finds it, `main.ts` is not touched. How: `src/extras/README.md` |
| ground: halls, tunnels, kickers, walls, trees | `src/terrain/` (what a side of the mountain is made of: `FaceCharacter`, `GlacierFace`, `CanyonFace`, `ForestFace`) or a track in `src/campaign/tracks/`. Never an extra: the threads that build the mountain and the build's own start sections must lay out the very same ground |
| a building (stations, towers, a hut) | its own `SolidSource` (`src/physics/Solids.ts`), told to `buildings.add` (`src/app/Buildings.ts`): walls nobody passes and roofs to ride on, for riding, walking, driving, getting up and the camera |
| something else solid | the features' `solidAt` / `wallPush`, so that riding, walking, driving and getting up all know it |
| a setting | `src/menu/Settings.ts` |
| a trick, a move, how the ride feels | `src/physics/`, told to the rest by an event on the bus (`src/core/EventBus.ts`) |
| what the rider looks like | `src/render/RiderModel.ts` and its parts |
| a change to one of the areas below | the module of that area |

An extra has three moments: `placed` (the rider was put down somewhere new), `step` (120 times a second while riding)
and `frame` (once a picture, everything in its place, just before it is drawn). What it can see is `src/app/Game.ts`.
Needs it another moment, add it to `src/app/Extras.ts` and its one call to `main.ts`.

## The areas

"In main.ts" means: not moved yet. Each is moved in a pull request of its own that changes nothing in the game.

| Area | Lives in | Goes to |
| --- | --- | --- |
| Hooks for new features | `src/app/Extras.ts`, `src/app/Game.ts`, `src/extras/` | |
| The ground the rider sees, its threads | `src/app/MountainViews.ts` | |
| Waiting for a far place to be laid out | `src/app/Arrival.ts` | |
| Loading screen: what it shows, when it goes | `src/app/Loading.ts` | |
| The game kept on the device, its versions, "Install app" | `src/app/Offline.ts` (the service worker: `tools/offline`) | |
| Mountain map in the menu | `src/app/MountainMap.ts` | |
| Save code | `src/app/SaveDesk.ts` | |
| The game as a Windows app: `DESKTOP`, full screen, Quit | `src/app/Desktop.ts` (window and packing: `desktop/`) | |
| The game inside Discord: `IN_DISCORD`, the words it has with Discord, links | `src/app/Discord.ts` (its page: `tools/discord`; how it is set up: `docs/discord.md`) | |
| Where the rider is and how the ride stands (s, l, view, look, over, …) | `src/app/Ride.ts`, one object: `ride.s`, `ride.view` | |
| Avalanches: zones, slab, swim, rescue, rocks felt ahead | `src/app/Avalanches.ts` (the go/no-go on the summit: still main.ts) | |
| What is built and solid: stations, towers, the old ropeway, the parked car | `src/app/Buildings.ts` (`buildings` in main.ts) | |
| Up on the gondola and the chairlift | `src/app/LiftUp.ts` | |
| Driving the snowmobile | `src/app/Driving.ts` | |
| Flying the helicopter yourself | `src/app/Flying.ts` | |
| The helicopter behind the menu and on the way down, its board in the headset | `src/app/HeliMenu.ts` | |
| What lives beside the ride: running snow, sleds and snowcat, lifts, tunnel lamps, ice walls, northern lights | `src/app/Scenery.ts` | |
| Off the board: walking, throwing, knocked over | `src/app/Walking.ts` (the walker: `src/foot`) | |
| Looking about with the mouse, and steering by it | `src/app/Looking.ts` (the headset: `src/vr`) | |
| Friends: what is sent, bumping, the jump to a friend | `src/app/Friends.ts` (`crew` in main.ts) | |
| Snow thrown up, ripples, sparks, the track the board cuts | `src/app/SnowThrown.ts` | |
| Thrown spins and flips (`?throw=0` = driven in the air, as before) | wound up, also a little early or late: `src/input/GamepadInput.ts`, `src/vr/BodyInput.ts`; the carve into the lip: `src/input/SetupCarve.ts`; the throw: `planThrow` in `src/physics/SnowboardPhysics.ts` | |
| Strong turns (`?turns=0` = as they were before) | the board: `carveForce` and `carveBuild` in `ARCADE_PHYSICS`, before: `OLD_TURNS` in `src/physics/SnowboardPhysics.ts`; thumb and keys: `DEFAULT_PAD` and `OLD_PAD` in `src/input/GamepadInput.ts`, `src/input/KeyPad.ts`; the look: `strong` in `src/vr/BodyInput.ts` | |
| Glow of board and jacket, its light on the snow, headlamp | `src/app/Glow.ts` | |
| The rider's pose seen from outside | `src/app/RiderPosed.ts` | |
| Where and how the board is drawn: depth, slope, rail, air | `src/app/BoardDrawn.ts` (`drawn` in main.ts) | |
| The cameras behind the rider and on every ride, slow motion | `src/app/Cameras.ts` (the views themselves: `src/render/ChaseCamera.ts`, `src/render/TubeCamera.ts`) | |
| Dream line: the game rides by itself at the menu | `src/app/DreamLine.ts` | |
| The first ride's hints | `src/app/Teaching.ts` | |
| Numbers for `?debug` and `?diag` | `src/app/Watches.ts` | |
| The campaign as it is ridden, the line of the day, friends' mini games, the way to a picked place | `src/app/CampaignRide.ts` (`tracks` in main.ts; the tracks and their rules: `src/campaign/`) | |
| The best runs: kept, forgotten, shown as ghosts and as a track in the snow | `src/app/RunsKept.ts` (`runs` in main.ts; the files: `src/progress/ExportRuns.ts`) | |
| The end of a run: its card on the page and in the headset | `src/app/Results.ts` (`results` in main.ts; the card itself: `src/score/ResultCard.ts`) | |
| A ghost for every medal of a track | `src/campaign/MedalGhosts.ts`, `src/campaign/medalRuns.ts` (the rides, made by `tools/campaign/medals.mjs`; the riders: `tests/medalRider.ts`) | `tests/medal-runs.test.ts` |
| "Beat my run": a run as a link to a friend, the link a page was opened with | `src/app/Dares.ts` (the link itself: `src/campaign/Dare.ts`, `src/progress/RunPack.ts`; passing it on: `src/app/PassOn.ts`) | |
| Stop anywhere and send that ride to a friend: the last ride kept, as a link, the contest against a friend's | `src/progress/LastRun.ts` (kept through `runs.keep()`), `src/campaign/OpenDare.ts` (the link), `src/app/Rivalry.ts` (corner words, verdict), `src/app/StopLine.ts` (the line on the snow; the menu, the stop card in the headset and the helicopter's board ask `Dares.own`) | |
| Start: shaders warmed, the place laid out, first pictures | `src/app/Start.ts` | |
| Sounds: which plays when (`SoundSystem.ts`), how loud on rails and at landings (`Contact.ts`), the files and whose they are (`public/audio/README.md`) | `src/audio/` | |
| Order of a step and of a picture, who listens to the buttons first | main.ts | stays |

## Rules

- `main.ts` makes the parts, in the order the start needs, and calls them in the order a frame needs. That order is
  written out there line by line and never left to chance or to a priority number.
- A module says what it needs in its own `…Deps` interface and gets it from `main.ts`. It never imports `main.ts`.
- What is made later than the module itself comes in as a function (`driving: () => boolean`).
- Nothing that runs in a step or a frame allocates: no `{}`, `[]`, closures, spread or `clone()`.
- Moving code and changing it are two pull requests. A move is proven with
  `node tools/loop/same.mjs <old build> <new build>` (builds made with `vite build --base ./`): both ride the same
  scenes, and every frame has to be the same to the last digit.
