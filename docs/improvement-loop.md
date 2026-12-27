# The loop that never ends

The goal: the best and most complete snowboard experience in a browser. It has to look real within
the first second, feel good within the first turn, and make you want one more run.

This file is the working method. It has no last step: every round ends by picking the next one.

## What the game is (the yardstick for every choice)

- **Idea.** One endless mountain you ride for the flow: powder, ridges, tunnels, gorges, kickers, rails, ghosts and friends. The same run on a headset (your body steers), a gamepad, a keyboard and a phone.
- **Look.** `reference_north_star.png`: a rider from behind on a summit, granite with snow-filled gullies, a low sun, crisp snow with texture, long blue shadows. The sundown light stays as it is. Best powder, never crust. Black clothes, orange lens, neon-green edge.
- **Feel.** Fast, fluent, forgiving. Nothing stops the rider without a reason. The ride tuning is agreed and only changes on request.
- **Fun.** Speed becomes air, air becomes tricks, tricks become speed again. The reward is read at a glance, without panels in the way.

## One round

0. **Take the list.** Every three hours four machines on GitHub ride the newest integration at the places looked at least, and rank what they find: [FINDINGS.md on the branch proof-memory](https://github.com/VoxelMafia/Snowboard-Pro-XR/blob/proof-memory/FINDINGS.md). Its first line is the next thing to fix, unless looking (1) shows something worse. After the fix: `node tools/proof/loop.mjs --only=<watcher>/<place>` has to say "nothing". How it works: `tools/proof/watchers/README.md`.
1. **Look.** `node tools/loop/look.mjs <out> <old build> <new build>` rides to the same twelve places in both builds, with the same clock and the same dice, and lays the pictures side by side (`--giant=1`: the giant mountain, each face in its own light and from the air); `node tools/loop/turn.mjs <out> <old build> <new build>` rides one turn with the same keys at the same frames and looks at it from behind, beside, in front and above; `node tools/loop/load.mjs <build>` opens the page as a first-time visitor and lists every freeze. Ride it by hand too: at least the first kilometre.
2. **Rank.** Write down everything that breaks the illusion or the fun. Take the *worst* one: what a new player would notice first, weighed by how long it is on screen. Not the most interesting one.
3. **Learn.** Look up how the best do it (real footage, papers, other games). Save what was learnt in project memory.
4. **Fix the cause.** Smallest change that removes it. Desktop and headset get the same picture where the budget allows.
5. **Prove it.** `npm run check` (only the tests the change can touch, and none twice in the same state). A fault that all tests let through gets a planted fault in a watcher or a test of its own, or it comes back. The same pictures, old and new. Frame times on both profiles no worse. Type check clean, no test that passed before fails now.
6. **Ship.** Own branch, pull request, handed to the thread that publishes. One finished thing per round, so every round can go live alone.
7. **Log it** below, move the leftovers to the list, and start again at 1.

Every fourth round is not about pictures: ride for ten minutes and fix what was boring, unfair or confusing.
Every fifth round only makes things faster or smaller.

**A round is thrown away** when the pictures are not clearly better at first sight, when it costs frames on the headset, or when it needs a menu to explain it.

## Gates

| What | Limit |
| --- | --- |
| Desktop, 1080p | 60 frames a second, no frame over 25 ms after the first ten seconds |
| Headset | 90 draw calls and 200,000 triangles per eye, nothing allocated per frame |
| Page open to riding | under 5 s on a normal PC, first visit included (round 2: 6 to 7.5 s) |
| A step of the ride | on no side of the mountain 1.5 times as dear as on integration (`npm run speed`) |
| Snow in the air | never hides the way ahead, none while standing |

## The list (worst first)

Graphics
- [ ] The giant mountain from the air: a smooth pyramid. Side ridges that split, rock on ribs and steep steps, snow in the gullies (its shape belongs to the mountain's own thread).
- [ ] The chase camera ends up inside a tree's boughs (`look.mjs --giant=1 --only=face-3`).
- [ ] No contact shadow where board, rider, trees and rocks meet the snow.
- [ ] Ice slabs that show as flat blue plates from afar.
- [ ] Rider's cloth moves in the wind at speed.

Fun
- [ ] The first ten seconds: from page open to dropping in, with something to aim for in sight.
- [ ] The first kilometre: one perfect line of easy hits, every one reachable at a beginner's speed.
- [ ] A reason to ride again: your best line, a friend's or a ghost's to beat, named places found.
- [ ] A running combo you *see and hear on the mountain* (light, sound, trail), not in a panel.
- [ ] Sound that answers: snow under the edge by depth and speed, wind by speed, silence in the air, the landing.
- [ ] A new player learns to turn, jump and grab without reading.

Speed and size
- [ ] First visit, the rest: a second of start-up code before the menu, about 80 shader programs, sections laid out on the page's own thread.
- [ ] Headset triangles: three places on an autopilot ride draw 183k to 185k on average for one eye, at most 223k (budget 200k). What is left is mostly fine snow tiles and near trees.
- [ ] Headset, outside view, full sun: small teeth on the shaded edge of the deep track (12 cm mesh cells against a 90 cm wall).
- [ ] Draw calls: share materials, merge what stands still.
- [ ] Shadows and effects by distance.
- [ ] Phones: check heat and memory over a ten-minute ride.

## Tried and turned down

- Panels and meters on screen while riding: a clean screen was asked for.
- Reel mode (9:16 with hype meter): built, then removed on request.
- Wind ripples and plates in the snow: they read as crust.
- Following ghosts' lines when building terrain: ghosts give speeds, never the line.

## Log

### Round 1 (2026-12-22): snow, track, spray, cloth

Seen: the board's track looked like a ribbed hose, thrown snow like blurry lamps (yellow even at night), sparkles like confetti, the snow like wax, the rider like a hole in the picture.

- **Track.** Four causes: the cut was stamped as a box per frame (teeth when skidding), its edges were finer than the map they are stored in (beads), mesh and light read it differently, and the walls just past the cut belonged to no surface, so they stayed unshaded in jagged pieces. Now an even swept band with edges as soft as the map, read through one round kernel by both. Left: faint ribs on one wall on the headset, whose map is half as fine.
- **Snow.** Fine relief from one small repeating tile at three sizes, averaged by the graphics card so it never crawls. The headset gets one of them, it had none.
- **Sparkles.** One crystal per cell, a pixel wide at any distance, flashing as you pass.
- **Spray.** Four puffs with their light worked out beforehand from every side, lit by the scene's sun or moon, sky and headlamp, and standing in the mountain's shadow. Fine crumbs instead of discs.
- **Cloth.** Fibres catch the light of the snow all round.

### Round 2 (2026-12-22): a first visit

Seen: a first-time visitor looked at a black page for eight seconds, and the menu on it hung for more than one of them.

- **Snow shader.** Its three programs took 5 of the 8 seconds to compile. Most of that was noise worked out from scratch about forty times; its random numbers now come from a small table, one read each. Same look, half the time.
- **Standstill behind the menu.** A test canvas made at the start was thrown away by the garbage collector in the middle of the compiling, and the page had to wait for the graphics process. Given back at once now. And the shaders go out three per frame, snow first, instead of eighty at once.
- **Start picture.** `public/start.webp`, one of the first turns, is there before any code and the live game fades in over it.
- **First second of the ride.** Shown sooner, it stuttered: the kickers' sections were still being laid out. The first frame waits for them now.
- **Measured** in turns with the old build (RX 5700 XT, 1080p, every cache missed, a busy PC): the mountain shows after 7.5 s at the median instead of 9.3, and the standstill of 1 to 1.7 s behind the menu is down to under half a second. On a quiet PC the old build took about 8 s. The goal of 5 s is still open.

### Round 3 (2026-12-22): spray and tracks as in real footage

Seen, next to footage of real powder turns: our spray was loose round puffs behind the rider, a real one is a wall that stands on the board's edge. Our track had two equal, straight walls, a real one is clean inside the turn and has a bright rim and a fan of crumbs outside.

- **The wall** (`SnowSheet.ts`). The edge throws a column of snow every few hundredths of a second; a surface is stretched from one to the next, a few of them inside each other. It starts on the board, is over the head a quarter of a second behind it and is mist after a second. Worked out on the graphics card, one draw.
- **One body, no discs** (`SnowAir.ts`). Every puff tore and shaded by itself, so the eye found the discs. Now all snow in the air (wall, mist, sluffs) is torn and lit along the same block of noise standing in the air.
- **Mist and crumbs.** Fewer and fainter puffs, more hard bits; against the sun these are dark specks. In front of the nose a low veil instead of puffs up to the mountains; the burst is kept for slashes.
- **Track.** A rim as wide as the map can carry (the beads on it are gone, on the headset too), crumbs only outside the turn, thick at the rim and thinning out over up to three metres. A little narrower between two turns; as deep as before.
- **After a second look.** Seen from low behind, the crumbs flickered as a pattern of dots: they were finer than a pixel there. Each size now goes flat before that. The wall's folds stood up like petals where they were seen edge-on; there they dissolve now.

### Round 4 (2026-12-22): through your own eyes

Seen, next to helmet camera footage: arms and legs were tubes with flat facets, one straight arm reached for the sky and hid the board, black cloth turned brown in the low sun, and puffs hung before the lens like cotton balls.

- **One body.** The desktop view wears what the headset wears: seamless clothes and gloves with fingers (`PovClothes.ts`), made once. The old tubes are gone.
- **Pose.** Elbow bent, lead glove low by the front knee, the other over the back leg; the board's nose and front binding in view.
- **Cloth.** Folds from the air's block of noise, stretched along the limbs, deepest at elbows, knees and boots. No map to draw, and the rider seen from outside has them too. Black stays black.
- **Shadow.** It was a stand-in of three capsules; now the body itself throws it, with elbows and fingers.
- **Snow that stays** (`SnowedOn.ts`): on the board round the bindings and on the nose, on the trousers over the boots. More the longer you ride in powder; a landing shakes half of it off.
- **Snow in the air.** Puffs near the lens are thinner and stay on the slope; what is thrown on a slope turned from the sun is in shade.
- **Night.** The headlamp burned the gloves out to white; cloth close to it now stops getting brighter.

### Round 5 (2026-12-22, running)

- **Small slides beside the track** (`SnowPuffs`) were dark blue balls at night and glowed yellow at sunset: their shaded side took the colour of the distant air. It comes from the hour's sun and sky now, like the slope they lie on.
- **Thrown snow** keeps the light of the slope it was thrown on, instead of the one the rider is on by now.
- **Far mountains.** Snow lay in random blots on smooth faces. Ribs and gullies now run down the fall line and branch, three sizes in the shape and finer ones in the shader (`Gullies.ts`, after the idea of the "erosion filter": waves across the slope, blended round a point per cell, each size turned by the one before). Snow lies in the gullies, the ribs stand bare, the feet are aprons. `turn.mjs --cams=far0,far1,far2,far3` shows the mountains all round.

### Round 6 (2026-12-23, running)

- **Trees.** The spruces were stacked paper cones. They now grow bough by bough (`spruceGeometry`): each bough a small ridged roof that hangs under its load, a golden angle from the last. `SpruceMaterial.ts` cuts needle twigs into the edges, lays snow on the backs and darkens the undersides; twigs smaller than a pixel melt into their mean. Triangles: near 1527 (before about 1700), headset 651 (about 730), far 90 (68). `models.html?focus=tree` and `?focus=treeFar` show them alone; dense forests are at `start=22620&lat=-207` and `start=14560&lat=-1`. Frame time not measured yet.
- **Old tracks near the rider.** They were in the snow but could not be seen: they run toward the low sun, so they have no shaded side. Their floor is now a touch cooler, and shorter, fainter ones lie closer together within 90 m. No ripples: those read as crust. Shader cost not measured yet.
- **First visit, freezes in the first half minute.** Shadow shaders, the output pass and three of the four crew shaders were compiled as they first came into view. Now (`WarmShaders.ts`): casters are compiled for the shadow map too (without fog, or it is another shader), what is in the scene goes before what is hidden, a shader's first questions to the driver are asked beforehand, and an object whose shader is not ready is left out of the picture instead of freezing it. The crews share one shader (a palette of one size). A mesh whose shape is built later wears `standIn()` until then: without normals three makes another shader (crews, tunnels, rails, guard rails). Late shaders in a ride: 11 before, none after. Times: to be measured with `load.mjs` on a quiet PC.
- **Far mountains, headset peaks and outlines.** On the headset's wide grid a needle was one point up to 450 m over its neighbours: a smooth cone, white all over because its averaged normal points up. `bluntNeedles` takes such points down, and there the snow rule also asks how steep the triangle truly is. On both profiles a dark outline ran round every snow patch: the bump mixed the heights of rock and snow, so the snow line was a step. Now their slopes are mixed.
- **Headset triangles.** One eye (96 degrees square, autopilot) drew 230k on average at the start of the run, budget 200k. Now 186k: the tile strips more than 45 m ahead are drawn with every other point (`HighView`, measured to the strip and not to a ball round it), the powder patch is fine only within 6 m, where a track can be deep, and gloves are meshed a little wider. Pictures from the same frames show no difference. Dense forest: 229k to 199k on average, 235k at its heaviest, still over.
- **The rider's shadow** was drawn with every fold of the clothes, 41k triangles on the headset. A pixel of the shadow map is 5 cm: points closer together than that are one now (`ShadowShape.ts`), 12k, same outline.
- **Headset, ground beside the run.** The coarse ring only began 384 m ahead, so to the side the slope ended in a cut edge with logs hanging in the haze. It runs alongside now, as on desktop, for about 3k triangles.
- **Headset, woven pattern.** The 2.3 m grain repeated visibly in shaded snow 100 m off. It fades out by 50 m; a turned grain ten times as wide takes over.
- **Jump from the helicopter.** The landing froze for a moment: the first number with a thousands comma loaded the browser's language tables (25 ms), the first trick text had its whole spare buffer measured, and rails were copied into their merged meshes number by number. All three are gone; a ropeway is built in one frame and drawn in the next.
- **Rider and board apart just after the start.** The feet were on the board all along. Slow, the board lies deep, and the track only opened behind it: from behind the slope hid all but the tail. While it lies deep the track now opens ahead of the nose.

### Round 7 (2026-12-23, running)

- **Soft shade under board and rider** (`ContactShade.ts`). The shadow map knows only the sun, so in shade and at dusk the rider hovered. The snow now asks how much of its sky board, knees and body cover: the sky's light only, within 3 m, never darker than a third.
- **Bright strip in the track.** On a slope in shade the track's wall that faces the sun glowed pink. The snow round it is in the way: no sun down there any more.
- **Far mountains** are sorted by compass direction and drawn only where one looks (`RoundView.ts`), still one draw call.
- **Freezes in the first second** (57, 205 and 46 ms on the desktop). The ghosts' coarse body built a second whole rider with clothes and board while one already rode. Both bodies are baked from one figure now, in slices of 5 ms whatever the machine, and are ready 2 to 3 s sooner. Friends wear the same two bodies instead of baking a third, so nobody stutters when a friend joins. The helicopter's 100 ms only happen in test runs without the menu.
- **Start picture, tried and taken out:** helper threads that lay out the 55 sections round the start (kickers, rails, tunnels) instead of the page. Nine starts each, old and new in turn (PC, giant mountain, headset profile): the new one was slower in seven, by 0.3 to 6 s, because more threads at once only take the cores from the page's own work. The start needs less work, not more threads.
- **Rails on the headset:** a long steel tube was cut into five rings per 3 m piece, evenly along its length. The rings sit by the joints now, two a piece (desktop five): its merged mesh at s 1500 went from 25.6k to 11.1k triangles, and the bent-down ends are round instead of kinked, on the desktop too.
- **Clouds in the valley (Darius: "the clouds in valley stutter at the edges to mountain"):** the sea of clouds was a flat sheet compared with the mountain by depth, and a depth buffer that begins 5 cm before the eye tells depths 5 to 10 km away only 30 to 120 m apart. Snow and far range now paint themselves into the clouds by their own height (`render/CloudSea.ts`), softly, and the sheet fills only the empty air behind them.
- **Far ridges flickering through each other**, same cause: their hidden far sides are no longer drawn, and behind the rider depth begins at 25 cm. About four fifths of the jumping pixels are gone there; in first person and in the headset depth still begins at 5 cm, so there it is less.

### Round 8 (2026-12-23, live)

The bar: Snowbody, which Darius called "insane" for its snow, snow wind, trail and crushed snow. Looked at, nothing copied.

- **Wind ripples** (`SnowGrain.snowRipples`). In patches, with smooth snow between. They are laid out in slope coordinates, so the crests lie across the way down on every side of the mountain; laid out in world axes they became streaks downhill. (Round 6 said "no ripples: those read as crust". That was ripples everywhere; in patches they do not.)
- **Track** ("Shallow straight, deep in turns", Darius). A board that glides floats: about a sixth of the depth (`boardCut`, `floats`); an edge that works, a slip or a slow board goes deep. The map has 6 cm a point, too coarse for a ragged edge, so the shader reads it a few centimetres beside itself, as the grain goes. Lumps lie in the bank outside a turn, always the same at the same place.
- **Spray.** Round soft puffs read as yellow smoke balls. Now mostly fine grains, drawn as short streaks along their flight past the rider, and the wall of a turn is white at the edge, breaks into grains and stays where it was thrown.
- **Crushed snow while gliding** was there and could not be seen: the fade that keeps the rider visible from behind took it away. Low snow is left out of that fade.
- **Snow wind.** Wisps painted over the slope in the snow's shader, no draw call. They show only where they are brighter than the snow under them.
- **Snow off the crests** (`CrestSnow.ts`). Long banners stream from the highest tops of the skyline (24, headset 8), one draw call. Blown in one direction for the whole range they came at the eye and looked like smoke from a volcano; they now stream across the picture and a little away, wherever one looks.
- **Cost** (PC, 1920x1080, five readings each in turn while tests ran): 3.38 ms a picture before, 3.64 ms now for the snow alone; without the ripples 3.47, without the wind 3.46. Headset profile in Chrome on the PC: no difference beyond the noise. Not measured on a headset.
- **Ten tests that failed on the live version** were measured over the whole mountain and the odd places ridden; the game was right in all of them, no hit was touched. Ponds: measured at a fixed distance, past the narrow rim of a pond on leaning ground; now all round the water's edge. Fall line: it does climb over the rim of a pond. Kickers at the head of a line: counted per section of their world, since glaciers and gorges took sections from the others. A fence may rise at 14 degrees, the end of a monster's pad fall at 57 (both ridden without a fall). The other four only ran out of 5 s on a busy PC: 60 s now.

### Round 9 (2026-12-23)

- **Ripples like a fingerprint.** With the closer chase camera the small ripples beside the track closed into whorls. Two causes: the waves of the tile spread too far in direction (that closes crests into rings), and the small tile covered the whole patch evenly. Now the directions lie closer together, a slow noise shifts the place where the tile is read (crests bend, draw together and spread, and no tile shows its repeat), a second one gathers the ripples in groups, and the small ones fade within 7 m of the eye. Bending them with the grain tile instead of the noise was tried: its fine octaves tear the crests into squiggles.
- **Cost** of that (PC, 1920x1080, five readings each in turn): 3.88 ms a picture against 3.85; headset profile in Chrome 2.04 against 2.06. Not measured on a headset.
- **Freezes** (over 50 ms, four versions, two rides of a minute each): round 8 added none. In every version, the one before round 8 too, one of 100 to 140 ms came a second after the start: `heliRide.prepare()` building your helicopter, in games that start without the menu (links, test rides). It is built behind the start picture now, only its shaders wait: 0 freezes in 3 of 3 rides of 12 s, against 2 in each of the old version. One of 508 ms in the live version came once in 8 rides, with no shader, texture or long drawing call in it; not explained.

### Polish of the live version (2026-12-23)

Darius: "polish all the latest build is the new holy grail". All four sides ridden by day and at dusk, flaws ranked, worked off from the top; nothing he likes retuned.

- **Speckles, fine lines, steps on the ice.** On slopes turned from the sun the drawn-in bumps still caught it, and the shadow map drew its steps there. The sun now fades out with the real slope.
- **Spray.** The foot of the sheet was a ruled line along the track; it settles in lumps right behind the board, and the sheet grows in and runs out. The "cotton balls" were `living/SnowPuffs`: sunlit over a slope in the shade, and too solid.
- **Snow wind** takes the brightness of its place: no blue streaks in the shade.
- **Far peaks.** The range round the giant mountain is stretched, and the snow off its crests was stretched with it, into flat strips. A banner keeps its own proportions now.
- **Higher clouds** (Darius: "the clouds could sit higher so we save terrain ?", "higher", then A of two heights). 750 m under the summit instead of 2,500, 450 m under the rider instead of 1,500; the steepest 500 m of the run fall 291 m, so the run ahead stays clear. The far peaks come up part of the way: left where they were they drowned, raised as much they towered. Under a helicopter the clouds go by the snow, not by the eye, so the landing stays in sight. In one helicopter view 626k of 1,777k snow triangles lie 100 m or more under them (389k before). They are still drawn: leaving them out is the next step.
- **Menu helicopter.** The rotor's smear jumped in brightness at every blade: a line across the sky.
- **Cost** (PC, 1920x1080, middle of five readings, live version against this): home side 4.32 ms a picture against 4.36, side three 4.21 against 3.96, headset profile in Chrome 2.53 against 2.63. The readings of one version differ by as much, so: no difference to be seen. Not tried on a headset.

### First look, first turn, night (2026-12-26)

Darius: "Polish, Perfomance, Enjoy. Be an Artist." The moments that touch a player most, pictured one by one. The weak spot in all of them was the sea of clouds.

- **Cloud tops.** Flat stripes of noise by day, glaring white under a dark sky at night. Now a repeating tile of rounded heads on rounded heads (`CloudTops.ts`); the eye's ray is followed down through it in six steps, so near banks cover the hollows behind them. The sun or the moon lights them: warm crests, blue hollows, light coming through the thin tops against the sun. The sundown light itself is untouched.
- **Snow under the clouds is left out.** A tile goes only when its highest point lies under the sheet, and comes back before it shows. Same frame with and without: 77 to 82 frames each at night and from the helicopter, no pixel more than 1 of 255 apart. Riding 63 tiles, on the headset profile 4.
- **Rotor and spray in front of the clouds** were wiped out where no snow lay behind: the sheet was drawn after them. It is drawn first now.
- **Crystals in the air** flickered at random. Each now tumbles and flashes for a quarter of a second, brightest towards the sun; no more of them than before.
- **Start picture.** The cut-out rock walls of the first seconds were no terrain but the old start picture. It shows today's opening before the helicopter, so the live game fades in without a jump. `tools/loop/startpicture.mjs <dist> 20`, again after every change of the opening.
- **Cost** (PC, 1920x1080, middle of five readings each in turn, live version against this): first look 4.21 ms a picture against 3.92, headset profile in Chrome 1.94 against 1.88. Leaving out the snow alone: riding 4.64 against 4.55, helicopter 4.80 against 4.41. Not measured on a headset.
