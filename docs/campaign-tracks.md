# Building a campaign track

A track is a list of pieces in `src/campaign/tracks/<Level>.ts`, one file per level. `TrackBuilder` lays
them down metre by metre, reckons how fast a rider comes and shapes each landing for slow and fast riders.
`Slopestyle.ts` and `Races.ts` show two finished tracks. Research: real sizes and medals are in the
project memory file `knowledge-stunt-tracks.md`.

## Rules (each comes from the player)

- Every track is unique and has exactly one highlight (`t.highlight(back)`), late in the run.
- Backcountry, never a resort: no pistes, signs, nets, dye or park steel. Snow, ice, rock, trees, trunks,
  old cable and, at night, light.
- 1200 to 1500 m, 45 to 75 s. Something to do every 5 to 8 s, and a calm stretch before the highlight.
- Nobody falls for riding straight down the middle, fast or slow. The way to gold is style and line.
- Everything one can hit is seen in time. Two riders fit side by side everywhere, eight at the start.
- Nothing random: the same for everybody, every time.

## Where the tracks lie

`face` 1 to 3, `off` -400 or 400, `at` from this table. Two tracks may never share a place.

| at | pitch | face 1 | face 2 | face 3 |
|---|---|---|---|---|
| 1300 | 26 to 32 deg | -400 Sunset Triple, 400 Twin Lips | -400 Glow Pipe, 400 Double Barrel | -400 Boardercross, 400 Canyon Race |
| 3520 | 34 deg | -400 Timber Line, 400 Hip King | -400 The Wall, 400 Gorge Rail | -400 Avalanche Race, 400 Skylight |
| 5740 | 34 deg | -400 Crevasse, 400 The Long One | -400 Ropeway, 400 Neon Tubes | -400 Corkscrew, 400 Three Mouths |
| 7960 | 34 deg | -400 Spine Wall | -400 Pillow Drop | -400 The Last Line |

The finish has to lie within 1500 m of `at`. The middle line may swing up to 90 m either side of the column's middle.

## What riding is like (measured)

- Powder settles at about 21 m/s on 26 deg and 27 on 34; packed snow (`packed(1)`) half as fast again.
- Good kickers: h 1.4 to 3.4 m, up 2 to 10 deg. More throws people too far.
- Rollers above 30 m/s must be 30 m long or more, or they throw the rider.
- On 34 deg, calm stretches given a gentler angle pile the track up over the mountain (`over`). `run(n)` without
  an angle brings it back. `ends x m over the slope` in the report should stay below about 25.
- Rails are caught by riding onto them; `ahead` gives room to line up. Lines of trunk 0.45 m over the snow work.
- `slide(len)`: an avalanche breaks loose behind the rider and keeps about 25 to 50 m behind; it knocks over whoever is
  slower than about 19 m/s for long and stops after `len` metres. The headless rides do not have it.
- `tunnel((q) => q.run(24).turn(..)...)` digs a tube round whatever is laid inside it; the turns' banks are the tube's floor.
  Packed snow in it is fast (33 to 39 m/s). A short `fall` (12 or more) with a `drop()` right behind it is a way out high in an ice
  wall. `lanes` makes several tubes side by side. No kickers or rails inside. `tests/campaign-tunnels.test.ts` checks that
  a tunnel is open from end to end and its walls have no holes.
- The pieces are documented at their methods in `TrackBuilder.ts`.

## Testing

```
TRACK=<id> npx vitest run --disable-console-intercept=true tests/campaign-report.test.ts
```

rides it seven ways and prints speed, every flight, how hard it lands (m/s into the snow) and every fall.
A track is good when nobody falls in any of the seven, landings within 9 m of the middle stay below 13,
and `with tricks` shows real flights. Points medals: bronze about 0.3, silver 0.7, gold 1.4 times the points
of `with tricks`. Time medals: gold just under the fastest of the seven, silver about 8 % more, bronze 25 % more.

`npx vitest run tests/campaign.test.ts -t <id>` is the check every track has to pass.

### The medals' ghosts

Bronze, silver and gold ride along on every track, each a ride that just earns its medal (`src/campaign/medalRuns.ts`).
Once a track's snow, features, tunnels or medals have changed its old ghosts stay away and `tests/medal-runs.test.ts` fails. Then

```
node tools/campaign/medals.mjs
```

rides those tracks anew (about a minute each) and writes the file. A person's ride is better still: ride the track, take the link of
"Challenge a friend", and `node tools/campaign/medals.mjs use <id> gold "<link>"` puts it in place of that medal's ghost.
Where no ride is fast enough for a time gold, the rider practises: small shifts of the line every 50 m, kept when they were faster
(`avalanche-race` took about 1,600 rides, up to 15 minutes; its gold is far below the 56.3 s of the plain test ride).

Pictures (build first with `npx vite build --base=./ --outDir <dist> --emptyOutDir`):

```
node tools/campaign/ride.mjs <outDir> <dist> <id> --every=5 --size=960x540 "--query=count&mountain=1"
```
