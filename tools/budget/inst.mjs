// node tools/budget/inst.mjs <dist> "<query>": every instanced mesh that is drawn, standing: triangles of one, how many, how far from the eye
import { serve, launch } from '../loop/browser.mjs';
const [dist, q = ''] = process.argv.slice(2);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, 240000);
const srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width: 1280, height: 1280 } });
p.on('pageerror', (e) => console.log('PAGEERR ' + e.message.slice(0, 200)));
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&avy=1&car=1&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000, polling: 200 });
await p.waitForTimeout(16000);
const r = await p.evaluate(() => {
  const g = window.__game, out = [], eye = g.camera.getWorldPosition(new g.camera.position.constructor());
  const M = new g.camera.matrixWorld.constructor(), V = eye.clone();
  g.scene.traverseVisible((o) => {
    if (!o.isInstancedMesh || o.count === 0) return;
    const ge = o.geometry, tri = (ge.index ? ge.index.count : ge.attributes.position.count) / 3;
    let root = ''; for (let a = o; a; a = a.parent) { if (a === g.terrainView.group) root = 'near ring'; else if (a === g.farView?.group) root = 'middle ring'; else if (a === g.wholeView?.group) root = 'whole ring'; }
    // how far its instances are from the eye: nearest, middle one, furthest
    const ds = []; for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, M); V.setFromMatrixPosition(M).applyMatrix4(o.matrixWorld); ds.push(V.distanceTo(eye)); } ds.sort((a, b2) => a - b2);
    out.push({ root, tri, count: o.count, total: tri * o.count, attrs: Object.keys(ge.attributes).join(' '), mat: o.material.type, shadow: o.castShadow, near: Math.round(ds[0]), mid: Math.round(ds[ds.length >> 1]), far: Math.round(ds[ds.length - 1]), within60: ds.filter((d) => d < 60).length, within120: ds.filter((d) => d < 120).length });
  });
  return { out: out.sort((a, b2) => b2.total - a.total), info: [g.renderer.info.render.triangles, g.renderer.info.render.calls] };
});
console.log(`${dist} ${q}: counter ${r.info[0]} triangles, ${r.info[1]} calls`);
for (const o of r.out) console.log(`  ${o.root || 'elsewhere'}: ${o.count} x ${o.tri} = ${Math.round(o.total / 1000)}k triangles${o.shadow ? ', casts shadow' : ''}; from the eye ${o.near} m, middle ${o.mid} m, furthest ${o.far} m; ${o.within60} within 60 m, ${o.within120} within 120 m [${o.attrs}; ${o.mat}]`);
await b.close(); srv.close(); process.exit(0);
