// The stunts in the real game: a long steel rail is laid in front of the rider, the pad plays them, pictures come out on one sheet.
//   node tools/stunts/ride.mjs <finished build> <out.jpg> <third|first> <Skyscraper|Lighthouse|Headliner|Whirlybird|air> [from s] [to s] [step s] [more query]
import fs from 'node:fs'; import { serve, launch } from '../loop/browser.mjs';
const [dist, out, view, kind, from = '0', to = '3.4', step = '0.2', more = ''] = process.argv.slice(2);
let errs = 0;
const kill = setTimeout(() => { console.error('too long'); process.exit(1); }, 110000);
const srv = serve(dist), b = await launch(), W = 480, H = 300;
const p = await b.newPage({ viewport: { width: W, height: H } });
p.on('pageerror', (e) => (errs++ < 2 && console.log('PAGEERR', e.stack.slice(0, 700))));
await p.addInitScript(() => {
  const raf = window.requestAnimationFrame.bind(window), real = performance.now.bind(performance);
  let now = 0, last = -1, seed = 7; window.__steps = Infinity; window.__shots = [];
  performance.now = () => now || real();
  Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const pad = { axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), mapping: 'standard', connected: true, index: 0, id: 'test', timestamp: 0 };
  window.__pad = pad; navigator.getGamepads = () => [pad];
  window.requestAnimationFrame = (cb) => raf((t) => {
    if (window.__steps <= 0) { window.requestAnimationFrame(cb); return; }
    if (t !== last) { last = t; now = (now || real()) + 1000 / 60; window.__steps--; window.__each?.(); }
    cb(now);
    window.__after?.();
  });
});
await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&debug&flow=1&view=${view}&start=2200&lat=14${more.includes('time=') ? '' : '&time=0.3'}${more}`);
await p.waitForFunction(() => window.__game && window.__sim, null, { timeout: 60000 });
await p.waitForTimeout(2500);
const said = await p.evaluate(async ([kind, from, to, step]) => {
  const g = window.__game, ph = g.physics, pad = window.__pad, s = ph.state, log = [];
  const press = (i, on) => { pad.buttons[i].pressed = on; pad.buttons[i].value = on ? 1 : 0; };
  press(0, true); await new Promise((r) => setTimeout(r, 400)); press(0, false);
  await new Promise((r) => { const t = setInterval(() => { if (!s.holding && ph.speed > 7) { clearInterval(t); r(); } }, 30); setTimeout(r, 1500); }); log.push(JSON.stringify([s.position, s.velocity, s.holding]));
  if (s.holding) { s.holding = false; s.velocity.set(0, 0, -8); s.forward.set(0, 0, -1); }
  const V = s.position.constructor, dir = new V(0, 0, -1), gs = { height: 0, normal: new V(), surface: '' };
  const at = (d) => new V(s.position.x + dir.x * d, 0, s.position.z + dir.z * d);
  // &mirror: a friend in the room who does what you do, 2 m to the side, over the real wire format.
  if (location.search.includes('mirror')) {
    const wire = { peer: 'mirror', close() {}, onMessage: null, onClose: null, send(d) {
      if (typeof d === 'string' || d[0] !== 1) return;
      const c = d.slice().buffer, v = new DataView(c); v.setFloat32(8, v.getFloat32(8) + 2, false); setTimeout(() => wire.onMessage?.(c), 0);
    } };
    g.room.state = 'in'; g.room.welcome(wire);
  }
  let mode = 'wait', t = 0, next = from, lit = 0;
  const m = ph.bindings.moment;
  const canvas = g.renderer.domElement;
  await new Promise((done) => {
    window.__each = () => {
      if (mode === 'wait') {
        mode = 'on'; t = 0;
        if (kind === 'air') { s.position.y += 16; s.grounded = false; ph.state.velocity.y += 3; }
        else {
          // One piece of steel, 80 m down the line, a little over the snow at both ends.
          const y = (q) => { let best = -1e9; for (let k = -1; k <= 1; k++) { const o = { height: 0, normal: new V(), surface: '' }; g.terrain.sample(q.x, q.z + k, o); best = Math.max(best, o.height); } return best; };
          const a = at(3), e = at(83); let up = 0.5; const y0 = y(a), y1 = y(e);
          for (let d = 0; d <= 80; d += 2) { const q = at(3 + d); up = Math.max(up, y(q) - (y0 + (y1 - y0) * d / 80) + 0.4); }
          a.y = y0 + up; e.y = y1 + up;
          const rail = {};
          const d3 = e.clone().sub(a), length = d3.length(); d3.divideScalar(length);
          Object.assign(rail, { id: 987654, kind: 'rail', surface: 'metal', a, b: e, dir: d3, length, capture: 0.5, friction: 0.03, solid: false, next: null, prev: null, line: 0, piece: 0, pieces: 1 });
          ph.rails.extraRails = { near: () => [rail] };
          s.position.copy(a).addScaledVector(d3, 0.5); s.position.y += 0.3; s.velocity.copy(d3).multiplyScalar(12); s.grounded = false;
          log.push(JSON.stringify([a, e, d3, length, s.position, s.velocity, ph.speed]));
        }
      }
      t += 1 / 60;
      const on = kind === 'air' ? t > 0.15 : t > 0.35 && t < 2.3;
      press(4, on); press(5, on);
      pad.axes[2] = on && kind === 'Whirlybird' ? 1 : 0;
      pad.axes[3] = !on ? 0 : kind === 'Lighthouse' ? -1 : kind === 'Headliner' || kind === 'air' ? 1 : 0;
      // The button moment: the right button a third of a second after it lights up.
      lit = m.open ? lit + 1 / 60 : 0;
      for (let i = 0; i < 4; i++) press(i, m.open && lit > 0.35 && i === m.button);
      const st = ph.bindings.stunt;
      if (t >= next && t <= to) window.__want = `${t.toFixed(2)} ${st.from || '-'}>${st.to || '-'} ${st.u.toFixed(2)}${s.rail ? ' rail' : s.grounded ? ' snow' : ' air'}${m.open ? ' ' + 'ABXY'[m.button] : m.hit ? ' PERFECT' : ''}${s.crashed ? ' FALL ' + s.crashReason : ''}`;
      if (t > to) { window.__each = null; window.__steps = 0; done(); }
    };
    window.__after = () => {
      if (!window.__want) return;
      const c = document.createElement('canvas'); c.width = 480; c.height = 300; const x = c.getContext('2d');
      x.drawImage(canvas, 0, 0, 480, 300); x.fillStyle = '#fff'; x.fillRect(0, 284, 300, 16); x.fillStyle = '#000'; x.font = '13px monospace'; x.fillText(window.__want, 4, 296);
      window.__shots.push(c.toDataURL('image/jpeg', 0.85)); log.push(window.__want); window.__want = ''; next += step;
    };
  });
  return log;
}, [kind, Number(from), Number(to), Number(step)]);
console.log(said.join('\n')); if (said.length < 2) process.exit(1);
const urls = await p.evaluate(() => window.__shots), n = 4;
const sheet = await b.newPage({ viewport: { width: n * W, height: Math.ceil(urls.length / n) * H } });
await sheet.setContent(`<body style="margin:0;display:flex;flex-wrap:wrap;background:#fff">${urls.map((u) => `<img src="${u}" width=${W} height=${H}>`).join('')}</body>`);
await sheet.waitForTimeout(200);
fs.writeFileSync(out, await sheet.screenshot({ type: 'jpeg', quality: 85 }));
await b.close(); srv.close(); clearTimeout(kill); process.exit(0);
