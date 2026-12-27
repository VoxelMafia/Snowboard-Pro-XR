// What the headset's forests cost: rides a track in the light profile, stops at given seconds, and draws that very frame with several distances for the lightest tree.
// node tools/campaign/forest.mjs <outDir> <dist> <trackId,trackId> [--at=5,15,25] [--from=0,90]   (0: never; triangles with shadow pass, and the trees' share)
// --sharp=2.5: the pictures that much finer, as a headset shows them (about 25 pixels a degree).
// A place on the free mountain instead of a track: name:start:lat, such as canyon:4000:79814 (seconds then count from the moment the game runs).
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.slice(2), '1'] : [a.slice(2, i), a.slice(i + 1)]; }));
const [out, dist, tracks] = process.argv.slice(2).filter((a) => !a.startsWith('--')), at = (flags.at ?? '5,15,25').split(',').map(Number), from = (flags.from ?? '0,90').split(',').map(Number);
fs.mkdirSync(out, { recursive: true });
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, 420000).unref();
const srv = serve(dist), b = await launch();
for (const place of tracks.split(',')) {
  const [track, start, lat] = place.split(':');
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  await p.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => raf((t) => {
      if (window.__freeze) { window.requestAnimationFrame(cb); return; }
      cb(t);
      const time = window.__free ? (t - (window.__t0 ??= t)) / 1000 : window.__game?.campaign?.run?.time; if (time !== undefined && window.__ats?.length && time >= window.__ats[0]) { window.__ats.shift(); window.__freeze = true; }
    });
  });
  await p.goto(`http://localhost:${srv.address().port}/?dream=0&unlock&view=third&quality=quest&menu=0&autopilot&count&${start ? `mountain=1&start=${start}&lat=${lat}` : `track=${track}`}`);
  await p.waitForFunction(() => window.__game, null, { timeout: 200000 });
  await p.evaluate(([a, free]) => { window.__free = free; window.__ats = a; }, [[...at], !!start]);
  for (const t of at) { // (looked for by a clock: asking frame by frame would stand still with the frozen picture)
    if (!(await p.waitForFunction(() => window.__freeze, null, { timeout: 90000, polling: 100 }).catch(() => null))) { console.log(track, 'never came to', t); break; }
    const r = await p.evaluate(([from, sharp]) => {
      const { terrainView: tv, renderer: R, scene, camera } = window.__game, fine = R.getPixelRatio(), all = [], usual = tv.speckFrom;
      const forest = ['trees', 'treesFar', 'treesSpeck', 'treesDot', 'birches', 'birchesFar'].map((k) => tv[k]).filter(Boolean);
      const draw = () => { R.info.reset(); R.render(scene, camera); return R.info.render.triangles; };
      R.info.autoReset = false; R.setPixelRatio(fine * sharp);
      for (const d of from) {
        tv.speckFrom = d || Infinity; tv.packTrees();
        const triangles = draw(), shot = R.domElement.toDataURL('image/png'), n = forest.map((m) => m.count), seen = forest.map((m) => m.visible);
        forest.forEach((m) => { m.visible = false; }); const bare = draw(); forest.forEach((m, i) => { m.visible = seen[i]; });
        all.push({ d, triangles, forest: triangles - bare, n, shot });
      }
      const size = R.domElement.height; R.setPixelRatio(fine); R.info.autoReset = true; tv.speckFrom = usual; tv.packTrees();
      return { all, size, fov: camera.fov };
    }, [from, Number(flags.sharp ?? 1)]);
    for (const a of r.all) {
      fs.writeFileSync(path.join(out, `${track}-${t}-${a.d}.png`), Buffer.from(a.shot.split(',')[1], 'base64'));
      console.log(`${track} ${t} s, light tree ${a.d ? `from ${a.d} m` : 'never'}: ${a.triangles} triangles, forest ${a.forest} (near ${a.n[0]}, far ${a.n[1]}, light ${a.n[2]}, birches ${a.n[3]}+${a.n[4]})`);
    }
    if (t === at[0]) console.log(`picture ${r.size} px high, ${r.fov.toFixed(0)} degrees: ${(r.size / 2 / Math.tan(r.fov * Math.PI / 360)).toFixed(0)} px for something as tall as it is far`);
    await p.evaluate(() => { window.__freeze = false; });
  }
  await p.close();
}
await b.close(); srv.close(); process.exit(0);
