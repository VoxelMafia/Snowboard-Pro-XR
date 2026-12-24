// node tools/budget/tris.mjs <dist> "<query>" [secs] [WxH] [limit]
// Where the triangles go on a ride (made for the headset setting: quality=quest, limit 200k).
// Counts every draw by what it belongs to, each frame, and prints the worst places with their split.
import { serve, launch } from '../loop/browser.mjs';
const [dist, q = '', secs = '120', size = '1280x1280', limit = '200000'] = process.argv.slice(2), [w, h] = size.split('x').map(Number);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, (+secs + 200) * 1000);
const srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width: w, height: h } });
const bad = []; p.on('pageerror', (e) => bad.push('PAGEERR ' + e.message.slice(0, 200)));
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&autopilot&avy=1&car=1&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
await p.waitForTimeout(12000);
const r = await p.evaluate(async ([secs, limit]) => {
  const g = window.__game, R = g.renderer, st = g.physics.state, roots = [[g.terrainView?.group, 'near snow ring'], [g.farView?.group, 'middle ring'], [g.wholeView?.group, 'whole-mountain ring'], [g.railView?.group, 'rails'], [g.kickerView?.group, 'kickers'], [g.iceView?.group, 'ice']].filter((x) => x[0]);
  const kind = new Map(), now = new Map(), sum = new Map(), calls = new Map();
  // every 3D object reachable from the game's parts, one or two steps deep, by the part's name
  const owner = new Map(), seen = new Set(); const note = (v, name, depth) => { if (!v || typeof v !== 'object' || seen.has(v)) return; seen.add(v);
    if (v.isObject3D) { if (!v.isScene && !v.isCamera && !owner.has(v)) owner.set(v, name); return; } if (depth <= 0 || ArrayBuffer.isView(v)) return;
    let keys = []; try { keys = Array.isArray(v) ? v.slice(0, 40).map((_, i) => i) : Object.keys(v).slice(0, 80); } catch { return; }
    for (const k of keys) { let c; try { c = v[k]; } catch { continue; } note(c, Array.isArray(v) ? name : `${name}.${k}`, depth - 1); } };
  for (const k of Object.keys(g)) if (!['scene', 'camera', 'renderer', 'terrainView', 'farView', 'wholeView', 'railView', 'kickerView', 'iceView'].includes(k)) note(g[k], k, 3);
  const nameOf = (o) => { let k = kind.get(o); if (k) return k; k = '';
    for (let a = o; a; a = a.parent) { const hit = roots.find((x) => x[0] === a); if (hit) { k = hit[1] + (o.isInstancedMesh ? ': instanced (trees, rocks)' : ''); break; } }
    if (!k) { let own = ''; const names = []; for (let a = o; a && !a.isScene; a = a.parent) { if (!own && owner.has(a)) own = owner.get(a); if (a.name && names.length < 2) names.push(a.name); }
      const gt = o.geometry, tri = Math.round((gt.index ? gt.index.count : gt.attributes.position ? gt.attributes.position.count : 0) / 3);
      k = (own || names.join('<') || `unnamed ${o.material?.type ?? o.type}, mesh of ${tri > 999 ? Math.round(tri / 1000) + 'k' : tri} triangles [${Object.keys(gt.attributes).join(' ')}${o.material?.uniforms ? '; ' + Object.keys(o.material.uniforms).filter((u) => !/^(fog|ambient|light|directional|point|spot|rect|hemi|ltc|clipping|diffuse|opacity|map|alpha|envMap|reflectivity|ior|refraction|flipEnvMap|specular|aoMap|lightMap|emissive|bump|normal|displacement|roughness|metalness|uv|shadow|direction)/i.test(u)).slice(0, 5).join(' ') : ''}; under ${o.parent?.type}${o.parent?.children ? ' of ' + o.parent.children.length : ''}${o.frustumCulled ? '' : ', never culled'}${o.castShadow ? ', casts shadow' : ''}]`) + (o.isInstancedMesh ? ' (instanced)' : '') + (o.isSkinnedMesh ? ' (skinned)' : ''); }
    kind.set(o, k); return k; };
const nearRoot = g.terrainView?.group, nearNow = new Map(); let nearWorst = 0, nearList = '';
  const draw = R.renderBufferDirect.bind(R);
  R.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    { let k = ''; try { k = (material.isMeshDepthMaterial || material.isMeshDistanceMaterial ? 'shadow map: ' : '') + nameOf(object); } catch { k = object.type; } calls.set(k, (calls.get(k) ?? 0) + 1); }
    if (object.isMesh && !object.isInstancedMesh && !material.isMeshDepthMaterial && nearRoot && object.parent === nearRoot) nearNow.set(object, 1);
    if (object.isMesh) { const idx = geometry.index, pos = geometry.attributes.position, all = idx ? idx.count : pos ? pos.count : 0, dr = geometry.drawRange;
      let a = dr.start, z = Math.min(all, dr.start + dr.count); if (group) { a = Math.max(a, group.start); z = Math.min(z, group.start + group.count); }
      const inst = object.isInstancedMesh ? object.count : geometry.isInstancedBufferGeometry ? Math.min(geometry.instanceCount, geometry._maxInstanceCount ?? Infinity) : 1;
      const n = Math.max(0, z - a) / 3 * inst, k = (material.isMeshDepthMaterial || material.isMeshDistanceMaterial ? 'shadow map: ' : '') + nameOf(object); now.set(k, (now.get(k) ?? 0) + n); }
    return draw(camera, scene, geometry, material, object, group); };
  const loc = [0, 0]; let sWas = 0; const where = () => { try { g.spline.project(st.position.x, st.position.z, sWas, loc); sWas = Math.max(0, loc[0]); return [Math.round(loc[0]), Math.round(loc[1])]; } catch { return [0, 0]; } };
  const bins = new Map(), peaks = []; let n = 0, over = 0, max = 0, total = 0, callsMax = 0, t0 = performance.now();
  await new Promise((done) => { const f = () => { const i = R.info.render, tri = i.triangles, [s, l] = where(); n++; total += tri; if (tri > limit) over++; if (i.calls > callsMax) callsMax = i.calls;
      for (const [k, v] of now) sum.set(k, (sum.get(k) ?? 0) + v);
      const bin = Math.floor(s / 200) * 200, was = bins.get(bin); if (!was || tri > was.tri) bins.set(bin, { tri, s, l, calls: i.calls, air: !st.grounded, split: tri > limit ? [...now].sort((x, y) => y[1] - x[1]).slice(0, 12).map(([k, v]) => `${k} ${Math.round(v / 1000)}k`).join(', ') : '' });
      { let nt = 0; const rows = []; for (const o of nearNow.keys()) { const G = o.geometry, t = Math.min(G.index ? G.index.count : G.attributes.position.count, G.drawRange.start + G.drawRange.count) / 3; nt += t; rows.push([t, G.attributes.position.count]); }
        if (nt > nearWorst) { nearWorst = nt; rows.sort((x, y) => y[0] - x[0]); nearList = `${rows.length} tiles, ${Math.round(nt / 1000)}k at s ${s}: ` + rows.slice(0, 16).map((r) => `${(r[0] / 1000).toFixed(1)}k of ${(r[1] / 1000).toFixed(1)}k points`).join(', '); } nearNow.clear(); }
      if (tri > max) max = tri; now.clear();
      if (performance.now() - t0 > secs * 1000) done(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  return { frames: n, mean: Math.round(total / n), max, over, callsMax, quality: g.quality?.name, pixels: [R.domElement.width, R.domElement.height], nearList, bins: [...bins].sort((x, y) => x[0] - y[0]), calls_split: [...calls].sort((x, y) => y[1] - x[1]).slice(0, 40).map(([k, v]) => `${k.slice(0, 90)} ${(v / n).toFixed(1)}`).join(', '), mean_split: [...sum].sort((x, y) => y[1] - x[1]).slice(0, 30).map(([k, v]) => `${k} ${(v / n / 1000).toFixed(1)}k`).join(', ') };
}, [+secs, +limit]);
console.log(`${dist} ${q} ${size}: quality ${r.quality}, ${r.pixels.join('x')} pixels, ${r.frames} frames, triangles mean ${Math.round(r.mean / 1000)}k, most ${Math.round(r.max / 1000)}k, over ${limit / 1000}k in ${(100 * r.over / r.frames).toFixed(0)}% of frames, most draw calls ${r.callsMax} ${bad.join(' | ')}`);
console.log('  near snow ring at its most:', r.nearList);
console.log('  mean split (the counted draws, shadow maps included):', r.mean_split);
console.log('  draw calls a frame, by what they draw:', r.calls_split);
for (const [bin, v] of r.bins) console.log(`  s ${String(bin).padStart(5)} to ${bin + 200}: most ${Math.round(v.tri / 1000)}k (${v.calls} calls) at s ${v.s} l ${v.l}${v.air ? ', in the air' : ''}${v.split ? ' | ' + v.split : ''}`);
await b.close(); srv.close(); process.exit(0);
