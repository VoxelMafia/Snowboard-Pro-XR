// node tools/budget/census.mjs <dist> "<query>" [frames]
// Who is in the scene and who really moves. three.js composes the matrix of every object each frame unless it is
// told not to (matrixAutoUpdate = false): this counts the objects by kind, how many of them changed their own
// matrix in <frames> frames of riding, and times the walk as it is and with every object that never moved switched off.
import { serve, launch } from '../loop/browser.mjs';
const [dist, q = '', frames = '240'] = process.argv.slice(2);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, 400 * 1000);
const srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on('pageerror', (e) => console.log('PAGEERR', e.message.slice(0, 300)));
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&view=third&autopilot&avy=1&car=1&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
await p.waitForTimeout(25000);
const r = await p.evaluate(async (frames) => {
  const g = window.__game, scene = g.scene, was = new Map(), moved = new Map(), seen = new Map();
  const label = (o) => {
    const names = []; for (let a = o; a && a !== scene; a = a.parent) if (a.name) names.push(a.name);
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    return `${o.type}${o.isInstancedMesh ? ' x' + o.count : ''} ${m ? (m.name || m.type) : ''} ${o.geometry ? Object.keys(o.geometry.attributes).slice(0, 4).join('+') : ''} [${names.slice(0, 3).join(' < ')}]`.replace(/\s+/g, ' ');
  };
  const same = (e, w) => { for (let i = 0; i < 16; i++) if (e[i] !== w[i]) return false; return true; };
  for (let f = 0; f < frames; f++) {
    await new Promise((ok) => requestAnimationFrame(ok));
    scene.traverse((o) => {
      const w = was.get(o), e = o.matrix.elements;
      seen.set(o, (seen.get(o) ?? 0) + 1);
      if (!w) { was.set(o, Float64Array.from(e)); return; }
      if (!same(e, w)) { w.set(e); moved.set(o, (moved.get(o) ?? 0) + 1); }
    });
  }
  let all = 0, auto = 0, shown = 0, still = 0; const kinds = new Map(), stillOnes = [];
  scene.traverse((o) => {
    all++; if (o.matrixAutoUpdate) auto++;
    let vis = true; for (let a = o; a; a = a.parent) if (!a.visible) { vis = false; break; }
    if (vis) shown++;
    const n = moved.get(o) ?? 0, k = label(o), row = kinds.get(k) ?? { n: 0, auto: 0, moving: 0, moves: 0 };
    row.n++; if (o.matrixAutoUpdate) row.auto++; if (n > 0) row.moving++; row.moves += n; kinds.set(k, row);
    if (n === 0 && o.matrixAutoUpdate && (seen.get(o) ?? 0) > frames / 2) { still++; stillOnes.push(o); }
  });
  const time = () => { const t = performance.now(); for (let i = 0; i < 300; i++) scene.updateMatrixWorld(); return (performance.now() - t) / 300; };
  time(); const asIs = time();
  for (const o of stillOnes) o.matrixAutoUpdate = false;
  time(); const off = time();
  for (const o of stillOnes) o.matrixAutoUpdate = true;
  return { all, auto, shown, still, asIs, off, kinds: [...kinds].sort((a, c) => c[1].n - a[1].n).slice(0, 45) };
}, +frames);
console.log(`${dist} ${q}: ${r.all} objects in the scene, ${r.shown} shown, ${r.auto} compose their matrix every frame, ${r.still} of those never moved in ${frames} frames`);
console.log(`  the walk over the scene (updateMatrixWorld): ${r.asIs.toFixed(3)} ms as it is, ${r.off.toFixed(3)} ms with those that never moved switched off`);
for (const [k, v] of r.kinds) console.log(`  ${String(v.n).padStart(5)} objects, ${String(v.moving).padStart(5)} moved (${(v.moves / +frames).toFixed(1)} a frame), ${v.auto} auto: ${k}`);
await b.close(); srv.close(); process.exit(0);
