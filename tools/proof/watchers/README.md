# Watchers

A watcher is one file here that looks at the game for one kind of fault no ordinary test sees. The loop
(`node tools/proof/loop.mjs`) picks the places looked at least, hands them to the watchers, ranks what they find and
remembers it. Adding a file is all it takes to add a watcher.

```js
export const watcher = {
  name: 'flicker',                      // same as the file
  sees: 'pixels that jump back and forth while the camera hardly moves',
  browser: true,                        // false: runs in Node alone, ctx.open is not there
  places: (round) => [{ id: 'summit-dusk', query: 'view=third&time=0.55' }],   // everything it could look at; stable ids
  async watch(ctx, place) { return [finding]; },   // one place, under about 60 s in the cloud, never throws for a fault it found
};
// Faults put in on purpose. Every watcher proves with them that it sees; `node tools/proof/loop.mjs --prove`.
export const plants = [{
  name: 'far mountains fight for depth', place: { id: '...', query: '...' },
  plant: (g) => { /* runs in the page, g = window.__game */ },   // Node watchers: gets what their own code passes in
  expect: 'flicker/far',                // the finding's key must start with this
}];
```

`round` is a number that grows with every round: use it as a seed for places nobody has been to, and put the seed in the id.

`ctx`: `dist` (the build), `seed`, `out` (folder for pictures), `log(text)`, `plant` (the plant's function or undefined:
run it right after opening), and `open(query, options)`, which is `openGame` from `../page.mjs` with the build filled in,
the plant applied and the page closed afterwards.

A finding:

```js
{
  key: 'flicker/far-range',             // the same fault has the same key next time; no numbers that change between runs
  title: 'Far range flickers at dusk',  // plain words, for a person
  weight: 0.6,                          // 0 to 1: how much a player notices it (how big, how long, how often)
  where: 'view=third&time=0.55&start=...',  // address parameters that lead there
  facts: { pixels: 0.012 },             // the numbers behind it
  picture: 'flicker-far.jpg',           // in ctx.out, or none
}
```

Rules: a clean game gives no finding (a watcher that cries wolf gets ignored, so raise a limit rather than explain it away);
thresholds stand at the top of the file with the measured value of the clean game beside them; no change to `src/`.

Every round on GitHub starts by putting all planted faults in. The game changes under the watchers (PR 124 made spins thrown from
the take-off, and the trick words were watched by nobody), so what is missed stands on top of `FINDINGS.md`: mend that first.
