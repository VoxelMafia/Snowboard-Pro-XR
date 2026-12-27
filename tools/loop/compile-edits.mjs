const rep = (f, a, b, n = 1) => { const c = f.split(a).length - 1; if (c < n) throw new Error('not found: ' + a); return f.split(a).join(b); };
const off = (...conds) => (f, v) => { for (const c of conds) f = rep(f, `if (${c}`, `if (false && (true || ${c.replace(/ &&$/, '')}) ${c.endsWith('&&') ? '&&' : ''}`.replace(/\) $/, ')')); return [f, v]; };
const cut = (c) => (f, v) => [rep(f, `if (${c})`, 'if (false)'), v];
const head = (c) => (f, v) => { const i = f.indexOf(`if (${c}`); if (i < 0) throw new Error(c); return [f.slice(0, i) + 'if (false && ' + f.slice(i + 4), v]; };
const undef = (...d) => (f, v) => { for (const x of d) { f = f.replace(new RegExp(`^#define ${x}\\b.*$`, 'm'), ''); v = v.replace(new RegExp(`^#define ${x}\\b.*$`, 'm'), ''); } return [f, v]; };
const chain = (...e) => (f, v) => { for (const x of e) [f, v] = x(f, v); return [f, v]; };
const A = {
  '-rock relief': cut('rockFade > 0.005'), '-macro': cut('fadeFar > 0.005'), '-drift': cut('fadeMid > 0.005'), '-piste': cut('fadePiste > 0.01'),
  '-powder': cut('fadeC > 0.01'), '-best': undef('SNOW_BEST'), '-rock palette': head('vRock > 0.001 || vRelief.y'), '-black rock': head('vSnowSL.x > '),
  '-ice': cut('vRock < -0.001'), '-trails': undef('SNOW_TRAILS'), '-crumbs': cut('lies > 0.01'), '-ripples': head('bare > 0.01 &&'), '-wisps': cut('driftOn > 0.01'),
  '-crystals': cut('glow * lookOn > 0.01'), '-sea': undef('SNOW_SEA', 'SEA_AT'), '-contact': (f, v) => [rep(f, 'contactSky(vSnowWorld, normalize(vWorldGeoN))', '1.0'), v], '-shadows': undef('USE_SHADOWMAP'),
};
const loops = {
  rock: (f, v) => [f.replace(/float h0 = rockRelief3D\(rp\);[\s\S]*?\) \/ er;/, `vec3 rg = vec3(0.0);
    for (int k = 0; k < taps + 1; k++) { vec3 o = vec3(k == 1, k == 2, k == 3); rg += rockRelief3D(rp + o * er) * (k == 0 ? vec3(-1.0) : o); }
    rg /= er;`), v],
  macro: (f, v) => [f.replace(/float m0 = snowMacroField\(w\);[\s\S]*?\/ e3 \*/, `vec2 g = vec2(0.0);
    for (int k = 0; k < taps; k++) { vec2 o = vec2(k == 1, k == 2); g += snowMacroField(w + o * e3) * (k == 0 ? vec2(-1.0) : o); }
    gw += vec3(g.x, 0.0, g.y) / e3 *`), v],
  drift: (f, v) => [f.replace(/float d0 = snowDriftField\(w\);[\s\S]*?float strength/, `vec2 g = vec2(0.0);
    for (int k = 0; k < taps; k++) { vec2 o = vec2(k == 1, k == 2); g += snowDriftField(w + o * e2) * (k == 0 ? vec2(-1.0) : o); }
    float strength`).replace('gw += vec3(dx - d0, 0.0, dz - d0) / e2', 'gw += vec3(g.x, 0.0, g.y) / e2'), v],
  piste: (f, v) => [f.replace(/float p0 = pisteTrackField\(vSnowSL, w\);[\s\S]*?\/ ep \*/, `vec2 g = vec2(0.0);
    for (int k = 0; k < taps; k++) { vec2 o = vec2(k == 1, k == 2); g += pisteTrackField(vSnowSL + o * ep * 0.25, w + o * ep) * (k == 0 ? vec2(-1.0) : o); }
    gw += vec3(g.x, 0.0, g.y) / ep *`), v],
  powder: (f, v) => [f.replace(/float dipSun, h0 = powderField\([\s\S]*?dipSun\);/, `float h0 = 0.0, h1 = 0.0;
    for (int k = 0; k < taps - 1; k++) { float dipK, hK = powderField(k == 0 ? vSnowSL : vSnowSL + dS, fine, close, oldAmt, dipK); if (k == 0) { h0 = hK; softDip = dipK; } else h1 = hK; }`), v],
  crystal: (f, v) => [f.replace(/float g = crystal\([^;]*;/, `float g = 0.0;
    for (int k = 0; k < taps - 1; k++) g += crystal(vSnowWorld.xz, gwx, gwy, exp2(level + float(k)), H) * (k == 0 ? 1.0 - into : 1.0);`), v],
  trail: (f, v) => [f.replace(/vec3 trailSoft\(vec2 w, float d\) \{[\s\S]*?\n  \}/, `vec3 trailSoft(vec2 w, float d) {
    vec3 a = vec3(0.0);
    for (int k = 0; k < taps * 3; k++) { vec2 o = vec2(k % 3 - 1, k / 3 - 1); float q = dot(o, o), h = trailH(w + o * d) * (q > 1.5 ? 0.368 : q > 0.5 ? 0.607 : 1.0); a += vec3(o * h, h); }
    return vec3(a.xy, a.z / 4.9 * 2.686 * d) / (2.686 * d);
  }`).replace('vec3 t = texture2D(uTrailMap, uv).rgb;', 'vec3 t = textureLod(uTrailMap, uv, 0.0).rgb;'), v],
};
const taps = (f, v) => [rep(f, 'varying float vPiste;', 'uniform int taps;\nvarying float vPiste;'), v];
const three = (f, v) => [f.replace(/k < taps/g, 'k < 3'), v];
// (only to see what it costs: reads that need the neighbouring pixels, inside a branch)
const lod = (f, v) => { for (const x of ['texture2D(uGrain, on * 0.19)', 'texture2D(uGrain, on * 0.83)']) f = rep(f, x, x.replace('texture2D', 'textureLod').replace(/\)$/, ', 0.0)'));
  f = f.replace(/float wisp = [^;]*;/, (s) => s.replace(/texture2D\(uGrain, (vec2\(.*?\))\)\.z/g, 'textureLod(uGrain, $1, 0.0).z'));
  f = rep(f, 'vec2 r = texture2D(uRipples, vec2(dot(w, wind), wind.x * w.y - wind.y * w.x) / size)', 'vec2 r = textureLod(uRipples, vec2(dot(w, wind), wind.x * w.y - wind.y * w.x) / size, 0.0)');
  f = rep(f, 'float px = max(length(dFdx(vSnowWorld.xz)), length(dFdy(vSnowWorld.xz)));', 'float px = rockPx;'); return [f, v]; };
const allLoops = chain(taps, ...Object.values(loops));
export default { ...A, '-all of these': chain(...Object.values(A)),
  ...Object.fromEntries(Object.entries(loops).map(([k, e]) => [`loop ${k}`, chain(taps, e)])),
  'all loops': allLoops, 'all loops, 3 fixed': chain(allLoops, three), 'no reads in branches': lod, 'both': chain(allLoops, lod) };
