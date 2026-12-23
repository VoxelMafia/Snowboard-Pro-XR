// Rides the same line with two chase cameras and measures what each shows: how large the rider is and where, whether
// the landing is in the picture while they fly, how fast the view turns, whether a tree or the snow swallows the lens.
// node tools/camera/ride.mjs <outDir> <dist> <name> --query="track=sunset-triple" [--for=40] [--cams=classic,close] [--keys="d:90,a:90"] [--shots=600,660] [--film=600-900] [--size=640x360]
import fs from 'node:fs'; import path from 'node:path'; import { serve, launch } from '../loop/browser.mjs';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return [a.slice(2, i), a.slice(i + 1)]; }));
const [out, dist, name] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const [w, h] = (flags.size ?? '640x360').split('x').map(Number), frames = Number(flags.for ?? 40) * 60, cams = (flags.cams ?? 'classic,close').split(',');
const film = (flags.film ?? '').split('-').map(Number), shots = (flags.shots ?? '').split(',').filter(Boolean).map(Number);
const step = Number(flags.step ?? 2);
const keys = (flags.keys ?? '').split(',').filter(Boolean).map((k) => { const [key, n] = k.split(':'); return [key, Number(n)]; });
fs.mkdirSync(out, { recursive: true });
setTimeout(() => { console.log('GAVE UP: over the limit'); process.exit(2); }, Number(flags.limit ?? 280) * 1000).unref();
const b = await launch(), srv = serve(dist);

async function ride(cam) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  p.on('pageerror', (e) => console.log(cam, 'PAGEERR', e.message));
  // Every frame is 1/60 s and chance is seeded, so both cameras see the very same ride.
  await p.addInitScript(([keys]) => {
    const raf = window.requestAnimationFrame.bind(window), real = performance.now.bind(performance);
    let now = 0, last = -1, seed = 7, k = 0, left = 0, down = '';
    window.__n = 0; window.__stop = 1; window.__log = [];
    performance.now = () => now || real();
    Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const key = (type, c) => window.dispatchEvent(new KeyboardEvent(type, { code: 'Key' + c.toUpperCase(), key: c, bubbles: true }));
    window.requestAnimationFrame = (cb) => raf((t) => {
      if (window.__game && window.__n >= window.__stop) { window.requestAnimationFrame(cb); return; }
      const first = t !== last;
      if (first) {
        last = t; now = (now || real()) + 1000 / 60;
        if (window.__game) {
          window.__n++;
          if (keys.length && window.__n > 120 && left-- <= 0) { if (down) key('keyup', down); [down, left] = keys[k++ % keys.length]; if (down === '-') down = ''; if (down) key('keydown', down); }
        }
      }
      cb(now);
      if (!first || !window.__game) return;
      const g = window.__game, s = g.physics.state, o = g.origin, c = g.camera, q = c.quaternion, r = g.riderModel.root.parent.position;
      const x = c.position.x + o.x, y = c.position.y + o.y, z = c.position.z + o.z, l = new Float64Array(2);
      g.spline.project(x, z, Math.max(0, -s.position.z), l);
      window.__log.push([x, y, z, q.x, q.y, q.z, q.w, c.fov, r.x + o.x, r.y + o.y, r.z + o.z, g.physics.pace, s.grounded || s.rail ? 0 : 1, s.crashed ? 1 : 0, s.rail ? 1 : 0, s.grabKind ? 1 : 0, s.flipAngle ?? 0, s.spinAngle ?? 0,
        g.terrain.heightLocal(l[0], l[1]), g.chase.crowns?.(c.position.x, c.position.y, c.position.z) ? 1 : 0, g.chase.airView ?? 0]);
    });
  }, [keys]);
  await p.goto(`http://localhost:${srv.address().port}/?dream=0&menu=0&score=0&unlock&view=third&camera=${cam}&${flags.query ?? 'autopilot&start=2200&lat=14'}`);
  const to = async (n) => { await p.evaluate((n) => { window.__stop = n; }, n); await p.waitForFunction((n) => window.__game && window.__n >= n, n, { timeout: 270000, polling: 30 }); };
  for (let n = 0; n < frames;) {
    // on to the next frame a picture is wanted of
    let next = frames;
    for (const s of shots) if (s > n) next = Math.min(next, s);
    if (film[1] && n < film[1]) next = Math.min(next, n < film[0] ? film[0] : n + step);
    await to(n = next);
    if (shots.includes(n)) await p.screenshot({ path: path.join(out, `${name}-${n}-${cam}.jpg`), type: 'jpeg', quality: 90 });
    if (film[1] && n >= film[0] && n <= film[1]) { fs.mkdirSync(path.join(out, `${name}-${cam}`), { recursive: true }); await p.screenshot({ path: path.join(out, `${name}-${cam}`, `${String(Math.round((n - film[0]) / step)).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 90 }); }
  }
  const log = await p.evaluate(() => window.__log);
  fs.writeFileSync(path.join(out, `${name}-${cam}.json`), JSON.stringify(log));
  await p.close();
  return log;
}

/** Where a world point stands in the picture of log line f: x and y in % from the top left, and whether it is in it. */
function see(f, x, y, z) {
  const [cx, cy, cz, a, b, c, d, fov] = f, vx = x - cx, vy = y - cy, vz = z - cz;
  // (turned back by the camera's quaternion)
  const tx = 2 * (-b * vz + c * vy), ty = 2 * (-c * vx + a * vz), tz = 2 * (-a * vy + b * vx);
  const X = vx + d * tx + (-b * tz + c * ty), Y = vy + d * ty + (-c * tx + a * tz), Z = vz + d * tz + (-a * ty + b * tx);
  const t = Math.tan((fov * Math.PI) / 360), px = X / (-Z * t * (w / h)), py = Y / (-Z * t);
  return { x: 50 + 50 * px, y: 50 - 50 * py, in: Z < 0 && Math.abs(px) < 0.97 && Math.abs(py) < 0.97 };
}
const pct = (a, q) => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))] : NaN;
const span = (a, k = 0) => `${pct(a, 0.05).toFixed(k)}..${pct(a, 0.5).toFixed(k)}..${pct(a, 0.95).toFixed(k)}`;

export function measure(log) {
  const big = [], xs = [], ys = [], fast = [], turn = [], roll = [], airs = []; let lost = 0, inTree = 0, inSnow = 0, n = 0, cuts = 0;
  for (let i = 121; i < log.length; i++) {
    const f = log[i], g = log[i - 1], jump = Math.hypot(f[8] - g[8], f[10] - g[10]) > 3;
    const chest = see(f, f[8], f[9] + 1.1, f[10]), foot = see(f, f[8], f[9], f[10]), head = see(f, f[8], f[9] + 1.6, f[10]);
    n++; if (!chest.in) lost++; if (f[19]) inTree++; if (f[1] < f[18] + 0.15) inSnow++;
    const dot = Math.min(1, Math.abs(f[3] * g[3] + f[4] * g[4] + f[5] * g[5] + f[6] * g[6])), rate = 2 * Math.acos(dot) * 57.3 * 60;
    if (!jump && dot < 1 - 1e-9) turn.push(rate);
    if (!jump && rate > 200) cuts++;
    roll.push(Math.abs(Math.asin(2 * (f[3] * f[4] + f[5] * f[6]))) * 57.3);
    if (!f[12] && !f[13]) { big.push(foot.y - head.y); xs.push(chest.x); ys.push(chest.y); if (f[11] > 15) fast.push(foot.y - head.y); }
    if (f[12] && !g[12]) airs.push({ from: i });
    if (!f[12] && g[12] && airs.length) airs.at(-1).to = i;
  }
  const flights = airs.filter((a) => a.to && a.to - a.from > 30).map((a) => {
    const d = log[a.to]; let seen = 0, both = 0, up = 0; const ly = [], ry = [], rate = [];
    for (let i = a.from; i < a.to; i++) {
      const f = log[i], l = see(f, d[8], d[9], d[10]), r = see(f, f[8], f[9] + 0.9, f[10]), g = log[i - 1];
      if (l.in) seen++; if (l.in && r.in && l.y < r.y - 6) both++; ly.push(l.y); ry.push(r.y); up = Math.max(up, f[1] - f[9]);
      rate.push(2 * Math.acos(Math.min(1, Math.abs(f[3] * g[3] + f[4] * g[4] + f[5] * g[5] + f[6] * g[6]))) * 57.3 * 60);
    }
    const N = a.to - a.from;
    return `  air at ${a.from} ${(N / 60).toFixed(2)} s, ${(log[a.from][9] - d[9]).toFixed(0)} m down${log[a.from + 5]?.[15] || log[a.from + (N >> 1)][15] ? ' grab' : ''}${d[13] ? ' FELL' : ''}: landing in picture ${(100 * seen / N).toFixed(0)} %, clear over the rider ${(100 * both / N).toFixed(0)} %, camera up to ${up.toFixed(1)} m over, turns ${pct(rate, 0.95).toFixed(0)}/s, landing y ${span(ly)}, rider y ${span(ry)}`;
  });
  return `rider ${span(big)} % (over 15 m/s ${span(fast)}), x ${span(xs)} y ${span(ys)}, turns ${span(turn)} max ${Math.max(...turn).toFixed(0)}/s, jumps of the view ${cuts}, roll ${span(roll, 1)}, rider out of picture ${lost}/${n}, lens in tree ${inTree}, in snow ${inSnow}\n${flights.join('\n')}`;
}
const logs = await Promise.all(cams.map(ride));
let text = `${name}: ${flags.query ?? ''}\n`;
cams.forEach((c, i) => { text += `${c}: ${measure(logs[i])}\n`; });
const e = logs.map((l) => l.at(-1));
if (e[1]) text += `same ride: ${Math.hypot(e[0][8] - e[1][8], e[0][9] - e[1][9], e[0][10] - e[1][10]) < 0.01}\n`;
console.log(text); fs.writeFileSync(path.join(out, `${name}.txt`), text);
await b.close(); srv.close();
