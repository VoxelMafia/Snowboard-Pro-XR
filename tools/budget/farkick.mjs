// node tools/budget/farkick.mjs <dist as it was> <dist new> <out dir> ["<query>"]
// A kicker in a tile drawn far off (the headset setting), as it was against from fewer triangles: the same standing
// game in both, the camera put 34 to 60 m from the nearest such kicker (tiles change at 33 to 45 m from the rider).
// Writes both pictures of every view and says how many pixels differ.
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';
const [distA, distB, out, query = 'quality=quest&view=first&mountain=1&start=600'] = process.argv.slice(2);
setTimeout(() => { console.log('TIME LIMIT'); process.exit(2); }, 600000);
fs.mkdirSync(out, { recursive: true });
const b = await launch(), W = 1600, H = 1200;
async function open(dist) {
  const srv = serve(dist), p = await b.newPage({ viewport: { width: W, height: H } });
  p.on('pageerror', (e) => console.log(dist, 'PAGEERR', e.message.slice(0, 300)));
  await p.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window), real = performance.now.bind(performance);
    let now = 0, last = -1, seed = 7, up = 0; window.__still = false; window.__step = 0; window.__cam = null;
    performance.now = () => now || real();
    Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const hook = () => {
      const g = window.__game, c = g.camera, old = g.scene.onBeforeRender;
      if (g.scene.__hooked) return;
      g.scene.__hooked = true;
      g.scene.onBeforeRender = function (r, sc, camera, target) {
        old.call(this, r, sc, camera, target);
        const m = window.__cam;
        if (camera !== c || !m) return;
        const V = c.position.constructor, o = g.origin, eye = new V(m.eye[0] - o.x, m.eye[1] - o.y, m.eye[2] - o.z), at = new V(m.at[0] - o.x, m.at[1] - o.y, m.at[2] - o.z);
        c.matrixWorld.lookAt(eye, at, new V(0, 1, 0)); c.matrixWorld.setPosition(eye); c.matrixWorldInverse.copy(c.matrixWorld).invert();
      };
    };
    window.requestAnimationFrame = (cb) => raf((t) => {
      if (window.__still && window.__step <= 0) { window.requestAnimationFrame(cb); return; }
      if (t !== last) { last = t; if (window.__game) hook(); now = (now || real()) + 1000 / 60; if (window.__still) window.__step--; else if (window.__game && ++up >= 16 * 60) window.__still = true; }
      cb(now);
    });
  });
  await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&weather=0&avy=1&car=1&${query}`);
  await p.waitForFunction(() => window.__game && window.__still, null, { timeout: 240000, polling: 200 });
  return { p, srv };
}
const A = await open(distA), B = await open(distB);
// The nearest kicker in a tile drawn from its far list: its steepest face (a wall or the lip's face) is what to look at.
const aim = await B.p.evaluate(() => {
  const g = window.__game, v = g.terrainView, { ns, nl } = v.grid, o = g.origin, eye = g.camera.getWorldPosition(new g.camera.position.constructor());
  let best = null;
  for (const m of v.group.children) {
    const far = m.userData?.kickerFar;
    if (!m.isMesh || !m.visible || !far || far.count <= 0) continue;
    const ge = m.geometry, pos = ge.attributes.position, P = (i) => [pos.getX(i) + m.position.x, pos.getY(i) + m.position.y, pos.getZ(i) + m.position.z];
    // (is the far list what is drawn? its first triangle is then in the index)
    const src = ge.index.array, end = ge.drawRange.start + ge.drawRange.count; let drawn = false;
    for (let t = ge.drawRange.start; t < end && !drawn; t += 3) drawn = src[t] === far.list[0] && src[t + 1] === far.list[1] && src[t + 2] === far.list[2];
    const up = P((ns - 1) * nl + (nl >> 1)), top = P(nl >> 1), left = P((ns >> 1) * nl), right = P((ns >> 1) * nl + nl - 1);
    for (let t = 0; t < far.count; t += 3) {
      const a = P(far.list[t]), b2 = P(far.list[t + 1]), c = P(far.list[t + 2]);
      const ux = b2[0] - a[0], uy = b2[1] - a[1], uz = b2[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, area = Math.hypot(nx, ny, nz);
      if (area < 0.01 || Math.abs(ny) / area > 0.75) continue;
      const mid = [(a[0] + b2[0] + c[0]) / 3, (a[1] + b2[1] + c[1]) / 3, (a[2] + b2[2] + c[2]) / 3], d = Math.hypot(mid[0] - eye.x, mid[1] - eye.y, mid[2] - eye.z);
      if (!best || (drawn && !best.drawn) || (drawn === best.drawn && d < best.d)) best = { d, drawn, mid: [mid[0] + o.x, mid[1] + o.y, mid[2] + o.z], uphill: [top[0] - up[0], top[1] - up[1], top[2] - up[2]], across: [right[0] - left[0], right[1] - left[1], right[2] - left[2]], full: far.full / 3, far: far.count / 3 };
    }
  }
  return best;
});
if (!aim) { console.log('no kicker with a far list in view'); process.exit(1); }
const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); }, U = unit(aim.uphill), S = unit(aim.across);
console.log(`kicker ${Math.round(aim.d)} m from the rider, its tile ${aim.drawn ? 'drawn from the far list' : 'NOT drawn from the far list'}: ${aim.full} triangles as laid, ${aim.far} far`);
const from = (dir, dist, lift) => ({ eye: [aim.mid[0] + dir[0] * dist, aim.mid[1] + dir[1] * dist + lift, aim.mid[2] + dir[2] * dist], at: aim.mid });
const VIEWS = { 'uphill-34': from(U, 34, 2.2), 'uphill-45': from(U, 45, 2.2), 'uphill-60': from(U, 60, 2.2), 'side-34': from(S, 34, 3), 'side-45': from(S.map((x) => -x), 45, 3), 'below-40': from(U.map((x) => -x), 40, 4), 'above-34': from(U, 20, 28) };
for (const [name, cam] of Object.entries(VIEWS)) {
  const tris = [];
  for (const [tag, pg] of [['was', A], ['far', B]]) {
    await pg.p.evaluate((cam) => { window.__cam = cam; window.__step = 4; }, cam);
    await pg.p.waitForFunction(() => window.__step <= 0, null, { polling: 100 });
    await pg.p.waitForTimeout(300);
    tris.push(await pg.p.evaluate(() => window.__game.renderer.info.render.triangles));
    await pg.p.screenshot({ path: path.join(out, `${name}-${tag}.png`) });
  }
  // (compared in a page: every pixel that differs by more than 12 of 255 in any colour)
  const d = await A.p.evaluate(async ([a, b2]) => {
    const load = (s) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = 'data:image/png;base64,' + s; });
    const [ia, ib] = await Promise.all([load(a), load(b2)]), c = document.createElement('canvas'); c.width = ia.width; c.height = ia.height;
    const x = c.getContext('2d'); x.drawImage(ia, 0, 0); const da = x.getImageData(0, 0, c.width, c.height).data; x.drawImage(ib, 0, 0); const db = x.getImageData(0, 0, c.width, c.height).data;
    let n = 0, most = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
    for (let i = 0; i < da.length; i += 4) { const m = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2])); if (m > most) most = m; if (m > 12) { n++; const px = (i / 4) % c.width, py = Math.floor(i / 4 / c.width); x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); } }
    return { n, most, box: n ? [x0, y0, x1, y1] : null };
  }, [fs.readFileSync(path.join(out, `${name}-was.png`)).toString('base64'), fs.readFileSync(path.join(out, `${name}-far.png`)).toString('base64')]);
  console.log(`  ${name}: ${d.n} of ${W * H} pixels differ by more than 12 of 255 (most ${d.most}${d.box ? ', within ' + d.box.join(' ') : ''}); triangles ${tris[0]} as it was, ${tris[1]} far`);
}
await b.close(); A.srv.close(); B.srv.close(); process.exit(0);
