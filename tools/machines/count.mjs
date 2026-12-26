// How many triangles each detail level of the machines has, and how long building them takes. The dev server must be running.
// node tools/machines/count.mjs <address>
import { launch } from '../loop/browser.mjs';
const end = setTimeout(() => process.exit(1), 60000), b = await launch(), p = await b.newPage();
await p.goto(`${process.argv[2]}/models.html?machine=none`);
console.log(await p.evaluate(async () => {
  const out = [];
  for (const [path, name] of [['/src/living/SnowcatModel.ts', 'SnowcatModel'], ['/src/progress/CarModel.ts', 'CarModel']]) {
    const file = await import(path).catch(() => null);
    if (!file) continue;
    for (const fine of [true, false]) {
      const t = performance.now(), m = new file[name](fine), ms = performance.now() - t, seen = [];
      for (const off of [0, 60, 500]) { m.update(0.016, 0.05, off); let n = 0; m.root.traverse((o) => { if (o.isMesh && o.visible) n += o.geometry.getAttribute('position').count / 3; }); seen.push(`${off} m: ${n}`); }
      out.push(`${name} ${fine ? 'desktop' : 'headset'}: ${seen.join(', ')} triangles; built in ${ms.toFixed(0)} ms`);
    }
  }
  return out.join('\n');
}));
await b.close(); clearTimeout(end);
