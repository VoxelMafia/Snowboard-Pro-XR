// What a chase camera showed on a ride, from a log with one line a frame:
// [camera x, y, z, quaternion x, y, z, w, lens, rider x, y, z, speed, in the air, fallen, on a rail, grab, flip, spin, snow under the lens, lens in a tree, air view 0..1]
/** Where a world point stands in the picture of log line f: x and y in % from the top left, and whether it is in it. */
function at(f, x, y, z, aspect) {
  const [cx, cy, cz, a, b, c, d, fov] = f, vx = x - cx, vy = y - cy, vz = z - cz;
  // (turned back by the camera's quaternion)
  const tx = 2 * (-b * vz + c * vy), ty = 2 * (-c * vx + a * vz), tz = 2 * (-a * vy + b * vx);
  const X = vx + d * tx + (-b * tz + c * ty), Y = vy + d * ty + (-c * tx + a * tz), Z = vz + d * tz + (-a * ty + b * tx);
  const t = Math.tan((fov * Math.PI) / 360), px = X / (-Z * t * aspect), py = Y / (-Z * t);
  return { x: 50 + 50 * px, y: 50 - 50 * py, in: Z < 0 && Math.abs(px) < 0.97 && Math.abs(py) < 0.97 };
}
const pct = (a, q) => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))] : NaN;
const span = (a, k = 0) => `${pct(a, 0.05).toFixed(k)}..${pct(a, 0.5).toFixed(k)}..${pct(a, 0.95).toFixed(k)}`;

export function measure(log, aspect, skip = 121) {
  const see = (f, x, y, z) => at(f, x, y, z, aspect);
  const big = [], xs = [], ys = [], fast = [], turn = [], roll = [], airs = []; let lost = 0, inTree = 0, inSnow = 0, n = 0, cuts = 0;
  for (let i = skip; i < log.length; i++) {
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
