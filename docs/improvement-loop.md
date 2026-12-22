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

1. **Look.** `node tools/loop/look.mjs <out> <old build> <new build>` rides to the same twelve places in both builds, with the same clock and the same dice, and lays the pictures side by side. Ride it by hand too: at least the first kilometre.
2. **Rank.** Write down everything that breaks the illusion or the fun. Take the *worst* one: what a new player would notice first, weighed by how long it is on screen. Not the most interesting one.
3. **Learn.** Look up how the best do it (real footage, papers, other games). Save what was learnt in project memory.
4. **Fix the cause.** Smallest change that removes it. Desktop and headset get the same picture where the budget allows.
5. **Prove it.** The same pictures, old and new. Frame times on both profiles no worse. Type check clean, no test that passed before fails now.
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
| Page open to riding | under 5 s on a normal PC (today far over that on a first visit, see list) |
| Snow in the air | never hides the way ahead, none while standing |

## The list (worst first)

Graphics
- [ ] First visit: the screen stands still for many seconds while the graphics card's programs are built. Compile fewer variants, and behind the summit picture.
- [ ] Far massif: snow lies in blots with noisy edges. It should fill gullies and ledges, as in the photo.
- [ ] First-person arms and legs: flat facets, sausage shapes.
- [ ] Trees read as stacked umbrellas. Snow-loaded boughs, and trunks.
- [ ] No contact shadow where board, rider, trees and rocks meet the snow.
- [ ] Ice slabs that show as flat blue plates from afar.
- [ ] Spray: a sheet that peels off the edge as one surface, close to the board.
- [ ] Rider's cloth moves in the wind at speed.

Fun
- [ ] The first ten seconds: from page open to dropping in, with something to aim for in sight.
- [ ] The first kilometre: one perfect line of easy hits, every one reachable at a beginner's speed.
- [ ] A reason to ride again: your best line, a friend's or a ghost's to beat, named places found.
- [ ] A running combo you *see and hear on the mountain* (light, sound, trail), not in a panel.
- [ ] Sound that answers: snow under the edge by depth and speed, wind by speed, silence in the air, the landing.
- [ ] A new player learns to turn, jump and grab without reading.

Speed and size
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
