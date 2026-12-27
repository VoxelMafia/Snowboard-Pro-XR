// node tools/budget/sent.mjs <dist> "<query>" [secs] [WxH]
// What is sent to the graphics card while riding, and for which object: every frame, just before the picture is drawn,
// each vertex list, index and instance list in the scene whose version has moved on is counted with the bytes three will
// send for it (its update ranges, or all of it). Prints the largest senders, and beside them what the browser really
// took in buffer and texture calls, so that what the scene does not explain shows.
import { serve, launch } from '../loop/browser.mjs';
const [dist, q = '', secs = '40', size = '1920x1080'] = process.argv.slice(2), [w, h] = size.split('x').map(Number);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, (+secs + 240) * 1000);
const srv = serve(dist), b = await launch(), p = await b.newPage({ viewport: { width: w, height: h } });
p.on('pageerror', (e) => console.log('PAGEERR', e.message.slice(0, 300)));
await p.addInitScript(() => { const x = window.__gl = { buf: 0, bufN: 0, tex: 0, texN: 0 }, P = WebGL2RenderingContext.prototype, size = (d, len) => (typeof d === 'number' ? d : !d ? 0 : len ? len * (d.BYTES_PER_ELEMENT ?? 1) : d.byteLength ?? 0);
  for (const k of ['bufferData', 'bufferSubData']) { const f = P[k]; P[k] = function (...a) { x.buf += size(a[k === 'bufferData' ? 1 : 2], a[4]); x.bufN++; return f.apply(this, a); }; }
  for (const k of ['texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D']) { const f = P[k]; P[k] = function (...a) { const d = a[a.length - 1]; x.tex += d && d.byteLength ? d.byteLength : d && d.width ? d.width * d.height * 4 : 0; x.texN++; return f.apply(this, a); }; } });
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&view=third&autopilot&avy=1&car=1&${q}`);
await p.waitForFunction(() => window.__game && !document.getElementById('start'), null, { timeout: 180000 });
await p.waitForTimeout(15000);
const r = await p.evaluate(async (secs) => {
  const g = window.__game, seen = new Map(), by = new Map(), gl0 = { ...window.__gl }; let frames = 0, objects = 0;
  const under = (o) => { const n = []; for (let k = o.parent; k && n.length < 3; k = k.parent) n.push(k.name || k.type); return n.join(' < '); };
  const label = (o, what, a) => `${o.isInstancedMesh ? 'instanced' : o.isSkinnedMesh ? 'skinned' : o.type} "${o.name}" (${(Array.isArray(o.material) ? o.material[0] : o.material)?.type ?? ''}${o.geometry?.attributes ? ', ' + Object.keys(o.geometry.attributes).join(' ') : ''}; under ${under(o)}): ${what}, ${Math.round(a.array.byteLength / 1024)} KB whole`;
  const look = (o, what, a) => { if (!a || !a.array) return; const d = a.isInterleavedBufferAttribute ? a.data : a, was = seen.get(d); seen.set(d, d.version); if (was === undefined || was === d.version) return;
    let bytes = 0; if (d.updateRanges?.length) for (const u of d.updateRanges) bytes += u.count * d.array.BYTES_PER_ELEMENT; else bytes = d.array.byteLength;
    const k = label(o, what, d), e = by.get(k) ?? { bytes: 0, n: 0, most: 0 }; e.bytes += bytes; e.n++; e.most = Math.max(e.most, bytes); by.set(k, e); };
  const old = g.scene.onBeforeRender;
  g.scene.onBeforeRender = function (...a) { old?.apply(this, a); frames++; objects = 0;
    g.scene.traverse((o) => { objects++; const geo = o.geometry; if (geo) { for (const k in geo.attributes) look(o, k, geo.attributes[k]); look(o, 'index', geo.index); } if (o.isInstancedMesh) { look(o, 'instance places', o.instanceMatrix); look(o, 'instance colours', o.instanceColor); } }); };
  await new Promise((ok) => setTimeout(ok, 3000)); // (the first look only notes the versions)
  by.clear(); frames = 0; Object.assign(gl0, window.__gl);
  await new Promise((ok) => setTimeout(ok, secs * 1000));
  const gl = window.__gl;
  return { frames, objects, buf: gl.buf - gl0.buf, bufN: gl.bufN - gl0.bufN, tex: gl.tex - gl0.tex, texN: gl.texN - gl0.texN, rows: [...by].sort((x, y) => y[1].bytes - x[1].bytes).slice(0, 40) };
}, +secs);
const mb = (v) => (v / 1e6).toFixed(2), told = r.rows.reduce((s, [, e]) => s + e.bytes, 0);
console.log(`${dist} ${q} ${size}: ${r.frames} frames in ${secs} s, ${r.objects} objects in the scene`);
console.log(`  the browser took ${mb(r.buf / +secs)} MB a second in ${Math.round(r.bufN / r.frames)} buffer calls a frame, and ${mb(r.tex / +secs)} MB a second in ${(r.texN / r.frames).toFixed(1)} texture calls a frame; the scene's lists explain ${mb(told / +secs)} MB a second`);
for (const [k, e] of r.rows) console.log(`  ${mb(e.bytes / +secs).padStart(6)} MB/s, ${(e.n / r.frames * 100).toFixed(0).padStart(3)}% of frames, most ${Math.round(e.most / 1024)} KB at once: ${k}`);
await b.close(); srv.close(); process.exit(0);
