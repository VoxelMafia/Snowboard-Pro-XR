// node tools/budget/bands.mjs <dist> "<query>" [w] [h] [waitSecs]
// Where the ground's triangles go by distance from the eye, and how big they are on screen.
// For each ring (near, middle, whole) and distance band: triangles in the picture, how many lie under a finer
// ring (drawn for nothing), how many face away, the middle size of one in pixels, and how many are under 1 and 4 px.
// Then: ms a picture for each ring alone, and for the near ring with its far tiles drawn over every 2nd / 4th point.
import { serve, launch } from '../loop/browser.mjs';
const [d, q = '', w = '1920', h = '1080', wait = '30'] = process.argv.slice(2);
const s = serve(d), b = await launch(), p = await b.newPage({ viewport: { width: +w, height: +h } });
p.on('pageerror', (e) => console.log('ERR', e.message));
await p.goto(`http://localhost:${s.address().port}/?dream=0&menu=0&score=0&view=third&weather=0&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
const t0 = Date.now();
// until every ring has all its tiles (or the wait is over)
await p.waitForFunction(() => { const g = window.__game; return [g.terrainView, g.farView, g.wholeView].every((v) => !v || v.wanted.size === 0); }, null, { timeout: +wait * 1000, polling: 250 }).catch(() => console.log('rings not complete after', wait, 's'));
console.log('rings complete after', ((Date.now() - t0) / 1000).toFixed(1), 's');
await p.waitForTimeout(4000);
const r = await p.evaluate(() => {
  const g = window.__game, R = g.renderer, S = g.scene, C = g.camera, gl = R.getContext(), px = new Uint8Array(4);
  R.setAnimationLoop(null); R.setRenderTarget(null);
  C.updateMatrixWorld(); const W = R.domElement.width, H = R.domElement.height;
  const vp = C.projectionMatrix.clone().multiply(C.matrixWorldInverse).elements, eye = C.getWorldPosition(C.position.clone());
  const BANDS = [25, 50, 100, 200, 400, 800, 1600, 3200, 6400, Infinity];
  const rings = [['near', g.terrainView], ['middle', g.farView], ['whole', g.wholeView]].filter(([, v]) => v);
  const out = { size: [W, H], fov: C.fov, rows: [], rings: {}, cost: [], else: [] };
  const grounds = {};
  for (const [name, view] of rings) {
    const meshes = []; view.group.traverse((m) => { if (m.isMesh && !m.isInstancedMesh && m.geometry.index && m.visible) meshes.push(m); });
    grounds[name] = meshes;
    const stat = BANDS.map(() => ({ tris: 0, under: 0, back: 0, small1: 0, small4: 0, areas: [] }));
    let bytes = 0, all = 0; const seen = new Set();
    const holes = view.holes ?? [];
    for (const m of meshes) {
      const G = m.geometry, P = G.attributes.position, U = G.attributes.uv, I = G.index.array, n0 = G.drawRange.start, n1 = Math.min(I.length, n0 + G.drawRange.count);
      if (!seen.has(G)) { seen.add(G); for (const a of Object.values(G.attributes)) bytes += a.array.byteLength; }
      if (!seen.has(G.index)) { seen.add(G.index); bytes += I.byteLength; }
      m.updateMatrixWorld(); const e = m.matrixWorld.elements, ox = e[12], oy = e[13], oz = e[14], nv = P.count;
      const sx = new Float32Array(nv), sy = new Float32Array(nv), sw = new Float32Array(nv), dist = new Float32Array(nv);
      const pa = P.array;
      for (let v = 0; v < nv; v++) {
        const x = pa[v * 3] + ox, y = pa[v * 3 + 1] + oy, z = pa[v * 3 + 2] + oz;
        const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
        sw[v] = cw; sx[v] = ((vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / cw * 0.5 + 0.5) * W; sy[v] = ((vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / cw * 0.5 + 0.5) * H;
        dist[v] = Math.hypot(x - eye.x, y - eye.y, z - eye.z);
      }
      all += (n1 - n0) / 3;
      for (let k = n0; k + 2 < n1; k += 3) {
        const a = I[k], bb = I[k + 1], c = I[k + 2];
        if (sw[a] <= 0.1 || sw[bb] <= 0.1 || sw[c] <= 0.1) continue; // behind the eye (or through it)
        const cx = (sx[a] + sx[bb] + sx[c]) / 3, cy = (sy[a] + sy[bb] + sy[c]) / 3;
        if (cx < 0 || cx > W || cy < 0 || cy > H) continue;
        const dd = (dist[a] + dist[bb] + dist[c]) / 3; let band = 0; while (dd > BANDS[band]) band++;
        const st = stat[band]; st.tris++;
        const area = ((sx[bb] - sx[a]) * (sy[c] - sy[a]) - (sx[c] - sx[a]) * (sy[bb] - sy[a])) / 2;
        if (U && holes.length) {
          const l = (U.array[a * 2] + U.array[bb * 2] + U.array[c * 2]) / 3 * 4, ss = (U.array[a * 2 + 1] + U.array[bb * 2 + 1] + U.array[c * 2 + 1]) / 3 * 4;
          let cut = false; for (const ho of holes) if (ss > ho.x && ss < ho.y && l > ho.z && l < ho.w) cut = true;
          if (cut) { st.under++; continue; }
        }
        if (area <= 0) { st.back++; continue; }
        if (area < 1) st.small1++; if (area < 4) st.small4++;
        if (st.areas.length < 200000) st.areas.push(area);
      }
    }
    let inst = 0, instN = 0; view.group.traverse((m) => { if (m.isInstancedMesh && m.visible) { inst += m.count * (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3; instN += m.count; } });
    out.rings[name] = { tiles: meshes.length, slots: view.slots.length, slotCap: view.slotCap, loaded: all, mb: bytes / 1e6, cell: view.cell, ns: view.ns, nl: view.nl, tileLength: view.tileLength, tileWidth: view.tileWidth, instTris: inst, inst: instN };
    stat.forEach((st, i) => { if (!st.tris) return; st.areas.sort((x, y) => x - y); const vis = st.areas.length; out.rows.push([name, BANDS[i], st.tris, st.under, st.back, vis ? st.areas[vis >> 1] : 0, st.small1, st.small4, st.areas.reduce((x, y) => x + y, 0)]); });
  }
  // --- cost: ms a picture, each part alone
  const fin = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  R.info.autoReset = false;
  const cost = () => { const T = []; for (let k = 0; k < 7; k++) { R.render(S, C); fin(); const t = performance.now(); for (let i = 0; i < 12; i++) R.render(S, C); fin(); T.push((performance.now() - t) / 12); } T.sort((a, c) => a - c); R.info.reset(); R.render(S, C); return [T[3], R.info.render.calls, R.info.render.triangles]; };
  const tops = S.children.filter((c) => !c.isLight), was = new Map(tops.map((o) => [o, o.visible]));
  const ringGroups = new Set(rings.map(([, v]) => v.group));
  const only = (os) => { for (const o of tops) o.visible = false; for (const o of os) o.visible = was.get(o); };
  out.cost.push(['everything', ...cost()]);
  const shadow = R.shadowMap.autoUpdate; R.shadowMap.autoUpdate = false; out.cost.push(['everything, shadows not redrawn', ...cost()]);
  only([]); const none = cost(); out.cost.push(['nothing', ...none]);
  for (const [name, view] of rings) { only([view.group]); const c = cost(); out.cost.push([`${name} ring alone (ground, trees, rocks)`, c[0] - none[0], c[1] - none[1], c[2] - none[2]]); }
  only(tops.filter((o) => !ringGroups.has(o))); { const c = cost(); out.cost.push(['all but the rings', c[0] - none[0], c[1] - none[1], c[2] - none[2]]); }
  // each top-level thing that is not a ring, by triangles
  for (const o of tops) { if (ringGroups.has(o) || !was.get(o)) continue; only([o]); const cc = cost(), tr = cc[2] - none[2], ca = cc[1] - none[1], ms = cc[0] - none[0]; if (tr > 3000 || ca > 3 || ms > 0.08) { let y = ''; o.traverse((m) => { if (m.geometry && !y) y = (m.material?.type ?? '') + '/' + m.geometry.type + (m.material?.name ? ' ' + m.material.name : ''); }); out.else.push([o.name || o.type, y, ca, tr, ms]); } }
  // --- the near ring's ground alone, as it is, and with its far tiles thinned
  const Attr = g.terrainView.sharedIndex.constructor;
  const thinned = (m, view, step) => {
    // the tile's own triangles, of which every one whose three points are on the grid is kept only if it belongs to the thinned grid; all else (rock, tunnel, kicker) kept as is
    const { ns, nl } = view, G = m.geometry, I = G.index.array, n1 = G.drawRange.start + G.drawRange.count, grid = ns * nl, keep = [];
    const have = new Uint8Array((ns - 1) * (nl - 1));
    for (let k = G.drawRange.start; k + 2 < n1; k += 3) { const a = I[k], bb = I[k + 1], c = I[k + 2]; if (a < grid && bb < grid && c < grid) { const mn = Math.min(a, bb, c); have[Math.floor(mn / nl) * (nl - 1) + (mn % nl)] = 1; } else keep.push(a, bb, c); }
    const hs = (ns - 1), ws = (nl - 1);
    for (let i = 0; i < hs; i += step) for (let j = 0; j < ws; j += step) {
      let full = i + step <= hs && j + step <= ws; if (full) for (let u = 0; u < step && full; u++) for (let v2 = 0; v2 < step; v2++) if (!have[(i + u) * ws + j + v2]) { full = false; break; }
      if (full) { const a = i * nl + j, bb = a + step, dd = a + step * nl, e = dd + step; keep.push(a, bb, dd, bb, e, dd); }
      else for (let u = 0; u < step && i + u < hs; u++) for (let v2 = 0; v2 < step && j + v2 < ws; v2++) if (have[(i + u) * ws + j + v2]) { const a = (i + u) * nl + j + v2, bb = a + 1, dd = a + nl, e = dd + 1; keep.push(a, bb, dd, bb, e, dd); }
    }
    return new Attr(new Uint32Array(keep), 1);
  };
  const tileDist = (m) => { const sp = m.geometry.boundingSphere; return Math.max(0, Math.hypot(sp.center.x + m.position.x - eye.x, sp.center.y + m.position.y - eye.y, sp.center.z + m.position.z - eye.z) - sp.radius); };
  for (const [name, view] of rings) {
    const meshes = grounds[name], keepVis = new Map(); view.group.traverse((m) => keepVis.set(m, m.visible));
    only([view.group]); view.group.traverse((m) => { if (m.isInstancedMesh) m.visible = false; });
    const base = cost(); out.cost.push([`${name} ground alone`, base[0] - none[0], base[1] - none[1], base[2] - none[2]]);
    if (name !== 'whole') for (const [from2, from4] of [[100, 300], [200, 500], [300, 800]]) {
      const old = meshes.map((m) => [m.geometry.index, m.geometry.drawRange.count]);
      for (const m of meshes) { const dd = tileDist(m), step = dd > from4 ? 4 : dd > from2 ? 2 : 1; if (step > 1) { const ix = thinned(m, view, step); m.geometry.setIndex(ix); m.geometry.setDrawRange(0, ix.count); } }
      const c = cost(); out.cost.push([`  ${name} ground, every 2nd point from ${from2} m, 4th from ${from4} m`, c[0] - none[0], c[1] - none[1], c[2] - none[2]]);
      meshes.forEach((m, i) => { m.geometry.setIndex(old[i][0]); m.geometry.setDrawRange(0, old[i][1]); });
    }
    for (const [m, v] of keepVis) m.visible = v;
  }
  for (const o of tops) o.visible = was.get(o); R.shadowMap.autoUpdate = shadow;
  const mem = performance.memory ? performance.memory.usedJSHeapSize / 1e6 : 0;
  out.mem = { heapMB: mem, geometries: R.info.memory.geometries, textures: R.info.memory.textures, programs: R.info.programs.length };
  out.gpu = (() => { const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''; })();
  return out;
});
console.log(r.gpu, r.size.join('x'), 'fov', r.fov, JSON.stringify(r.mem));
for (const [k, v] of Object.entries(r.rings)) console.log(k.padEnd(7), `cell ${v.cell} m, tile ${v.tileLength}x${v.tileWidth} m (${v.ns}x${v.nl} points), ${v.tiles} tiles shown of ${v.slots} slots (cap ${v.slotCap}), ${(v.loaded / 1000).toFixed(0)}k tris loaded, ${v.mb.toFixed(1)} MB; trees/rocks ${v.inst} = ${(v.instTris / 1000).toFixed(0)}k tris`);
console.log('\nring    to (m)   in picture  under finer  facing away  middle px  <1px   <4px   screen share');
const tot = r.size[0] * r.size[1];
for (const [name, to, tris, under, back, med, s1, s4, area] of r.rows) console.log(name.padEnd(7), String(to).padStart(7), String(tris).padStart(11), String(under).padStart(12), String(back).padStart(12), med.toFixed(1).padStart(10), `${Math.round(100 * s1 / Math.max(1, tris - under - back))}%`.padStart(5), `${Math.round(100 * s4 / Math.max(1, tris - under - back))}%`.padStart(6), `${(100 * area / tot).toFixed(1)}%`.padStart(8));
console.log('\npart'.padEnd(64), '    ms  calls   k tris');
for (const [k, ms, calls, tris] of r.cost) console.log(k.padEnd(63), ms.toFixed(2).padStart(6), String(calls).padStart(6), (tris / 1000).toFixed(0).padStart(8));
console.log('\nother things over 3k triangles or 3 calls:');
for (const [n, y, ca, tr, ms] of r.else.sort((a, c) => c[4] - a[4])) console.log(' ', (n + ' ' + y).padEnd(60), ms.toFixed(2).padStart(6), 'ms', String(ca).padStart(4), 'calls', (tr / 1000).toFixed(0).padStart(6), 'k tris');
await b.close(); s.close(); process.exit(0);
