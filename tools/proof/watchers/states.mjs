// What a change of state leaves behind. The rider goes some way through the game's own buttons (menu and back, a fall, a
// track and off it, a flight, a chain of such things) and must then have all that a fresh ride had: the same things in
// the scene and on the screen, the same camera, light and sound, hands that steer, a jump whose name stands in the picture
// and counts once. Compared with the start of the same page, at the same place on the hill, so place and chance stay out.
import fs from 'node:fs'; import path from 'node:path';

/** Samples of one look round, and the frames between them. What is there in every one before and in none after is gone. */
const LOOKS = 5, GAP = 14;
/** Seconds ridden from being set down until the look round: the camera has settled by then. */
const SETTLE = 1.4;
/** Limits, with what the clean game measured beside them. */
const LIMIT = {
  distance: 0.3,    // part of the camera's distance to the rider; 0.15
  angle: 25,        // degrees between where the camera stood, or looked, and now; 15
  fov: 5,           // degrees; 0.1
  light: 0.3,       // part of a light's strength, of the exposure; 0.05
  fog: 0.006,       // so thick is no weather; 0.0016
  near: 12,         // m: nearer to the rider than this nothing new may stand
  far: 40,          // m: what stood farther off than this may be gone (but for the mountain, the sky and the lights)
  seen: 20,         // frames (of about 130) in which the trick's name must stand free in the picture; 30 to 100, 11 in a bad place
  steer: 0.12,      // rad of edge a held key must bring; 0.7
};
/** Comes and goes with the ride itself: hints once followed, the best run's ghost, snow thrown up, the combo's line. */
const PASSING = /ride-hint|ghosts|spray|traffic|score-hud \.(sub|bar)/;
/** The hour and the weather stand still, or the light of an evening ride would never be the same twice. */
const HOLD = 'time=0.3&storm=0&screensaver=0';

/** Lives in the page as window.__st: looks, counts, and gives the hands. */
function kit(g) {
  const S = window.__st = {}, V = g.camera.position.constructor, P = window.__proof, bus = g.physics.bus;
  const v = new V(), a = new V(), b = new V(), loc = new Float64Array(2), xz = new Float64Array(2);

  // --- Names: what holds a thing in the game's own handle says what it is
  const known = new Map(), been = new Set([g.scene, g.camera, g.renderer]);
  let ring = Object.entries(g).filter(([, o]) => o && typeof o === 'object' && !Array.isArray(o));
  for (let deep = 0; deep < 4; deep++) {
    const next = [];
    for (const [name, o] of ring) {
      if (been.has(o)) continue; been.add(o);
      if (o.isObject3D) { if (!known.has(o)) known.set(o, name); continue; }
      if (ArrayBuffer.isView(o) || o instanceof Node || o.isMaterial || o.isBufferGeometry || o.isTexture) continue;
      let list = []; try { list = Object.entries(o); } catch { /* not ours to look into */ }
      if (list.length < 200) for (const [k, x] of list) if (x && typeof x === 'object' && !Array.isArray(x)) next.push([/^(group|mesh|root)$/.test(k) ? name : `${name}.${k}`, x]);
    }
    ring = next;
  }
  let rig = g.riderModel.root; while (rig.parent && rig.parent !== g.scene) rig = rig.parent;
  known.set(rig, 'rig');
  /** (else by its place among its brothers the first time it was seen, and by what it is made of) */
  const made = (o) => { let m = o; while (m && !m.geometry) m = m.children[0]; return m ? `${m.isInstancedMesh ? 'many ' : ''}${m.material?.name || [].concat(m.material)[0]?.type?.replace(/^Mesh|Material$/g, '')}` : 'empty'; };
  const label = (o, i) => { let n = known.get(o); if (!n) known.set(o, n = o.name || `${o.isPoints ? 'points' : o.isMesh ? 'mesh' : o.isLight ? 'light' : 'group'}${i}${o.isLight ? '' : ` (${made(o)})`}`); return n; };
  /** Something of it would be drawn. */
  const drawn = (o) => {
    if (!o.visible) return false;
    if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.count !== 0 && o.geometry?.drawRange.count !== 0 && ![].concat(o.material).every((m) => m.visible === false || (m.transparent && m.opacity < 0.02))) return true;
    if (o.isLight) return o.intensity > 0.001;
    return o.children.some(drawn);
  };
  const m4 = g.camera.matrixWorld.clone();
  /** Metres from the rider to the nearest part of it that is drawn. */
  const near = (o) => {
    let best = Infinity;
    if (!o.visible) return best;
    if (o.geometry && drawn(o)) {
      const c = o.geometry.boundingSphere?.center;
      for (let i = 0; i < Math.min(o.isInstancedMesh ? o.count : 1, 24); i++) {
        m4.copy(o.matrixWorld); if (o.isInstancedMesh) { o.getMatrixAt(i, m4); m4.premultiply(o.matrixWorld); }
        if (c && !o.isInstancedMesh) a.copy(c).applyMatrix4(m4); else a.setFromMatrixPosition(m4);
        best = Math.min(best, a.add(g.origin).distanceTo(g.physics.state.position));
      }
    }
    for (const c of o.children) best = Math.min(best, near(c));
    return best;
  };
  /** Everything drawn, by name, with its distance. */
  const things = () => {
    const out = {};
    const walk = (o, name, deep) => o.children.forEach((c, i) => { if (c === g.camera && o === g.scene) return; const l = label(c, i); if (!drawn(c)) return; const n = name + l; out[n] = Math.round(near(c)); if (deep > 0) walk(c, `${n}/`, deep - 1); });
    walk(g.scene, '', 0);
    walk(rig, 'rig/', 1);
    walk(g.camera, 'eye/', 0);
    if (g.xr.active) walk(g.xr.rig.dolly, 'player/', 1);
    return out;
  };

  // --- The page: what can be read or pressed, where the player sees it
  const screen = () => {
    const out = [], sheet = document.createElement('style');
    for (const an of document.getAnimations()) try { if (an.effect?.getTiming().iterations !== Infinity) an.finish(); } catch { /* it never ends */ }
    sheet.textContent = '*{pointer-events:auto!important}'; document.head.append(sheet); // (else what lets the mouse through is not found)
    const solid = (e) => { const c = getComputedStyle(e), m = /rgba?\(([^)]+)\)/.exec(c.backgroundColor)?.[1].split(/[ ,/]+/) ?? []; return +c.opacity > 0.5 && (m.length === 3 || +m[3] > 0.55 || /url/.test(c.backgroundImage)); };
    for (const e of document.body.querySelectorAll('*')) {
      if (/^(SCRIPT|STYLE|OPTION)$/.test(e.tagName) || !(e.tagName === 'BUTTON' || e.tagName === 'IMG' || e.tagName === 'svg' || [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()))) continue;
      const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
      if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      let see = 1; for (let p = e; p; p = p.parentElement) see *= +getComputedStyle(p).opacity;
      if (see < 0.15) continue;
      const x = r.x + r.width / 2, y = r.y + r.height / 2; if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      let top = document.elementFromPoint(x, y), under = false;
      for (; top && top !== document.body && !top.contains(e) && !e.contains(top); top = top.parentElement) if (solid(top)) under = true;
      const names = []; for (let p = e; p && p !== document.body; p = p.parentElement) { const c = [...p.classList].filter((k) => !/^(on|ask-|counts|air)/.test(k)); names.unshift(p.id ? `#${p.id}` : c.length ? `.${c.join('.')}` : p.tagName.toLowerCase()); }
      if (names.join() === 'button') names.push(e.textContent.replace(/[^a-z ]|\bs\b/gi, '').trim()); // (without a name of its own: what it says)
      out.push(`${names.slice(0, 2).join(' ')}${under ? ' (covered)' : ''}`);
    }
    sheet.remove();
    return [...new Set(out)];
  };

  // --- Counting
  const count = S.count = { takeoff: 0, land: 0, bail: 0, dropIn: 0, railLock: 0, trick: 0, shots: 0, bank: 0 };
  S.ears = () => Object.fromEntries(Object.entries(bus.handlers).map(([k, l]) => [k, l.length]));
  S.first = S.ears(); // (before our own)
  /** So much faster up with the next take-off: there before the game plans a throw by its flight. */
  S.lift = 0;
  for (const k of ['takeoff', 'land', 'bail', 'dropIn', 'railLock']) { bus.on(k, () => { count[k]++; if (k === 'takeoff') { g.physics.state.velocity.y += S.lift; S.lift = 0; } }); S.first[k] = (S.first[k] ?? 0) + 1; }
  const shot = g.sound.playOneShot.bind(g.sound); g.sound.playOneShot = (...q) => { count.shots++; return shot(...q); };
  for (const k of ['onTrick', 'onBank']) { const f = g.tricks[k]; g.tricks[k] = (...q) => { count[k === 'onTrick' ? 'trick' : 'bank']++; return f?.(...q); }; }
  // Listeners put on the page and never taken off again.
  const net = S.page = {}, on = EventTarget.prototype.addEventListener, off = EventTarget.prototype.removeEventListener;
  const note = (t, k, by) => { if (t === window || t === document || t === undefined || t === g.renderer.domElement) net[k] = (net[k] ?? 0) + by; };
  EventTarget.prototype.addEventListener = function (k, f, o) { if (!o?.once) note(this, k, 1); return on.call(this, k, f, o); };
  EventTarget.prototype.removeEventListener = function (k, f, o) { note(this, k, -1); return off.call(this, k, f, o); };

  // --- The look round
  S.state = () => ({ flow: g.flow.state, menu: g.menu.open, hold: g.physics.state.holding, crashed: g.physics.state.crashed, fly: g.heliRide.active, sled: !!g.sledRide?.active, foot: g.foot.active, track: g.campaign.current ?? null, v: +g.physics.speed.toFixed(1), t: g.physics.state.time, air: !g.physics.state.grounded, xr: g.xr.phase, s: 0 });
  const lights = () => { const out = { exposure: g.renderer.toneMappingExposure, fog: g.scene.fog?.density ?? 0 }; g.scene.children.forEach((o, i) => { if (o.isLight) out[label(o, i)] = o.visible ? o.intensity : 0; }); return out; };
  const eye = () => {
    const s = g.physics.state, c = g.xr.active ? g.xr.manager.head : g.camera, t = Math.atan2(s.velocity.x, s.velocity.z), wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x)) * 57.3;
    c.updateWorldMatrix(true, false); c.getWorldPosition(a).add(g.origin).sub(s.position); c.getWorldDirection(b); if (!c.isCamera) b.negate();
    return { distance: a.length(), round: wrap(Math.atan2(a.x, a.z) - t), up: Math.asin(a.y / a.length()) * 57.3, look: wrap(Math.atan2(b.x, b.z) - t), tilt: Math.asin(b.y) * 57.3, fov: g.camera.fov, near: g.camera.near, aspect: Math.round(g.camera.aspect * 100) / 100, wide: g.renderer.domElement.clientWidth };
  };
  // (views laid out bit by bit keep atS NaN until done; the mountain thread works in real time, behind our clock)
  const late = () => Object.keys(g).filter((n) => /View$/.test(n) && Number.isNaN(g[n]?.atS));
  S.look = () => ({ late: late(), things: things(), screen: screen(), light: lights(), eye: eye(), sound: `${g.sound.state} ${g.sound.volume ?? ''} ${g.sound.muted}`, rider: g.riderModel.root.visible, arms: rig.children.some((c) => c !== g.riderModel.root.parent && drawn(c)) });

  // --- The place
  const f = g.features, clear = (s, l) => {
    for (let d = -6; d <= 130; d += 4) {
      g.spline.toWorldXZ(s + d, l, xz);
      if (f.nearFeature(s + d, l, 5) || f.inLiftLine(s + d, l) || f.waterAt(s + d, l) > 0.05 || f.tunnels.onSystem(s + d, l, 9) || f.solidAt(xz[0], xz[1], 3.5, g.terrain.heightLocal(s + d, l) + 0.6)) return false;
    }
    return true;
  };
  /** Open snow on a slope of the usual steepness, the same for every look: the first few such places below the start. */
  S.find = () => {
    g.spline.project(g.physics.state.position.x, g.physics.state.position.z, 200, loc); const mid = loc[1], out = [], high = (s, l) => g.terrain.heightLocal(s, l);
    for (let s = 205; s < 900 && out.length < 3; s += 15) for (let k = 0; k < 40 && out.length < 3; k++) {
      const l = mid + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 7; if (!g.sledPark.known(s + 130, l) || out.some((o) => Math.abs(o.l - l) < 20)) continue;
      const falls = [0, 30, 60, 90].map((d) => high(s + d, l) - high(s + d + 30, l)); if (falls.some((x) => x < 6 || x > 17) || !clear(s, l)) continue;
      out.push({ s, l });
    }
    S.spots = out; S.spot = out[0]; return out;
  };
  S.next = () => { S.spots.push(S.spots.shift()); S.spot = S.spots[0]; };
  S.ready = () => g.sledPark.known(S.spot.s, S.spot.l) && g.sledPark.known(S.spot.s + 130, S.spot.l);
  S.put = (speed) => {
    const h = g.spline.heading(S.spot.s, S.spot.l); g.spline.toWorldXZ(S.spot.s, S.spot.l, xz);
    // The mouse's look goes along (the game does that itself when it sets a rider down, only not for us).
    const t = g.physics.state.velocity, eyes = g.camera.parent !== g.scene, now = eyes ? Math.atan2(g.camera.getWorldDirection(b).x, b.z) : g.chase.gaze ? Math.atan2(t.x, t.z) + g.chase.gaze : NaN;
    const turn = now - Math.atan2(Math.sin(h), -Math.cos(h));
    if (turn === turn && document.pointerLockElement) g.renderer.domElement.dispatchEvent(new MouseEvent('mousemove', { movementX: Math.atan2(Math.sin(turn), Math.cos(turn)) / 0.0024 }));
    g.physics.getUp(xz[0], xz[1], Math.sin(h), -Math.cos(h), speed);
  };
  S.boost = (up) => { g.physics.state.velocity.y += up; };

  // --- The words: is one free in the picture?
  const free = (w) => {
    S.why = 'leaving'; if (!w.live || w.leaving >= 0) return false;
    S.why = 'hidden';
    for (let o = w.mesh.group; o; o = o.parent) if (!o.visible) return false; else if (o === g.scene) break;
    let top = w.mesh.group; while (top.parent) top = top.parent; if (top !== g.scene) return false;
    if (!drawn(w.mesh.group)) return false;
    const c = g.xr.active ? g.xr.manager.head : g.camera; c.updateWorldMatrix(true, false);
    a.setFromMatrixPosition(w.mesh.group.matrixWorld); a.y += w.mesh.height * 0.6;
    if (g.xr.active) { c.worldToLocal(v.copy(a)); v.set(v.x / -v.z, v.y / -v.z, v.z < 0 ? 0 : 2); } else v.copy(a).project(c); // (an eye sees about 45 degrees each way)
    S.why = `out ${v.x.toFixed(1)} ${v.y.toFixed(1)} ${v.z.toFixed(2)}`;
    if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || v.z > 1 || v.z < -1) return false;
    S.why = 'behind snow'; c.getWorldPosition(b);
    for (let k = 0.1; k < 0.95; k += 0.1) { const x = b.x + (a.x - b.x) * k + g.origin.x, y = b.y + (a.y - b.y) * k + g.origin.y, z = b.z + (a.z - b.z) * k + g.origin.z; g.spline.project(x, z, S.spot.s, loc); if (y < g.terrain.heightLocal(loc[0], loc[1]) - 0.2) return false; }
    return true;
  };
  S.watch = null;
  P.after.push(() => {
    g.tricks.flow = 1; // (or board and snow glow with what was won before)
    const w = S.watch; if (!w) return;
    w.frames++; const s = g.physics.state;
    let live = 0; for (const o of g.trickWords?.words ?? []) if (o.live && o.leaving < 0) { live++; if (free(o)) w.seen++; else w.why = S.why; }
    w.live = Math.max(w.live, live); w.edge = Math.max(w.edge, Math.abs(s.edgeAngle)); w.clock = s.time - w.t0;
  });
  S.begin = () => { S.watch = { why: '', frames: 0, seen: 0, live: 0, edge: 0, t0: g.physics.state.time, clock: 0, was: { ...count }, seq: g.competition.trickSeq, score: g.competition.score, tracker: g.tricks.score }; };
  S.end = () => { const w = S.watch; S.watch = null; const d = {}; for (const k in count) d[k] = count[k] - w.was[k]; return { ...w, was: undefined, d, words: g.competition.trickSeq - w.seq, text: g.competition.trickText, points: g.competition.score - w.score, last: g.tricks.last?.points ?? 0, chain: g.tricks.chain.points, crashed: g.physics.state.crashed, shown: document.querySelector('.score-hud .pts')?.className ?? '', pointsText: g.competition.pointsText }; };

  S.bank = () => { const v = g.tricks.chain.value, was = g.competition.score; g.tricks.bank(); return { v, got: g.competition.score - was }; };
  /** The number on the screen, read off the digits' strips. */
  S.digits = () => [...document.querySelectorAll('.score-hud .place.on .strip')].map((e) => Math.round(-parseFloat(/translateY\((-?[\d.]+)em/.exec(e.style.transform)?.[1] ?? 0) / 1.7)).join('');

  // --- Fingers on the glass, and the way out of the mouse's catch
  S.touch = (id, type, x, y) => { document.querySelector('.touchpad').dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true })); };
  S.keyAt = (cls) => { const r = document.querySelector(`.touchpad .${cls}`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  S.button = (re) => {
    const e = [...document.querySelectorAll('.menu button')].find((b) => new RegExp(re, 'i').test(b.innerText) && b.getBoundingClientRect().width > 4 && b.checkVisibility({ visibilityProperty: true })); if (!e) return null;
    const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];
  };
  /** The head in the emulated headset: at the toes until the ride begins, then down the hill over the shoulder; `turn` looks aside. */
  S.turn = S.nod = 0;
  S.wear = () => {
    const d = window.__xrdevice, side = Math.PI / 2, w = (x) => Math.atan2(Math.sin(x), Math.cos(x)), look = (y) => { const p = -S.nod, k = Math.sin(y / 2), m = Math.cos(y / 2), n = Math.sin(p / 2), o = Math.cos(p / 2); d.quaternion.set(m * n, k * o, -k * n, m * o); };
    d.position.set(0, 1.2, 0); look(0); if (S.worn) return; S.worn = true;
    P.before.push(() => {
      const s = g.physics.state;
      if (!g.xr.riding) { look(g.xr.phase === 'countdown' ? side : 0); return; }
      if (s.holding || g.physics.speed < 1) { look(side); return; }
      g.spline.project(s.position.x, s.position.z, 200, loc); look(S.turn + w(-g.spline.heading(loc[0], loc[1]) - g.xr.rig.dolly.rotation.y));
    });
  };
  S.tab = (away) => {
    for (const [k, x] of [['hidden', away], ['visibilityState', away ? 'hidden' : 'visible']]) Object.defineProperty(document, k, { configurable: true, get: () => x });
    if (away) { document.exitPointerLock?.(); dispatchEvent(new Event('blur')); }
    document.dispatchEvent(new Event('visibilitychange')); if (!away) dispatchEvent(new Event('focus'));
  };
}

// --- The hands -----------------------------------------------------------------------------------------
const KEYS = { steer: 'KeyD', lean: 'KeyW', jump: 'Space', view: 'KeyC', again: 'KeyR', fly: 'KeyH', foot: 'KeyU' };
const GLASS = { jump: 'jump', view: 'view-key', again: 'again-key', fly: 'grab', foot: 'foot-key', menu: 'menu-key' };

function hands(game, view) {
  const { page } = game, down = new Map();
  const glass = {
    async down(what) {
      const id = 10 + down.size, stick = what === 'steer' || what === 'lean', at = stick ? [120, 220] : await game.eval((_g, c) => window.__st.keyAt(c), GLASS[what]);
      down.set(what, [id, at]);
      await game.eval((_g, [i, x, y, dx, dy]) => { const S = window.__st; S.touch(i, 'pointerdown', x, y); if (dx || dy) S.touch(i, 'pointermove', x + dx, y + dy); }, [id, ...at, what === 'steer' ? 44 : 0, what === 'lean' ? -44 : 0]);
    },
    async up(what) { const [id, at] = down.get(what); down.delete(what); await game.eval((_g, [i, x, y]) => window.__st.touch(i, 'pointerup', x, y), [id, ...at]); },
  };
  const ctl = (hand, id, on) => game.eval((_g, [k, i, v]) => window.__xrdevice.controllers[k].updateButtonValue(i, v), [hand, id, on]), body = (x, y) => game.eval((_g, [a, b]) => window.__xrdevice.position.set(a, b, 0), [x, y]);
  const worn = async (what, on) => {
    if (what === 'steer') await game.eval((_g, a) => { window.__st.turn = a; }, on ? -0.7 : 0); else if (what === 'jump') await body(0, on ? 0.9 : 1.2); else if (what === 'lean') await body(on ? -0.25 : 0, on ? 1.17 : 1.2);
    else if (what === 'grab') for (const k of ['left', 'right']) await ctl(k, 'trigger', on ? 1 : 0); else if (what === 'stop') await ctl('right', 'a-button', on ? 1 : 0); else if (what === 'fly') await ctl('left', 'thumbstick', on ? 1 : 0); else if (what === 'skip') await ctl('left', 'y-button', on ? 1 : 0);
    else await (on ? page.keyboard.down(KEYS[what]) : page.keyboard.up(KEYS[what]));
  };
  const h = view.worn ? { down: (what) => worn(what, true), up: (what) => worn(what, false) } : view.touch ? glass : { down: (what) => page.keyboard.down(KEYS[what]), up: (what) => page.keyboard.up(KEYS[what]) };
  h.hold = async (what, s) => { await h.down(what); await game.ride(s); await h.up(what); await game.ride(1 / 30); };
  h.wornOff = () => game.eval((g) => { void g.xr.manager.current?.end(); });
  h.tap = (what) => h.hold(what, what === 'again' && view.touch ? 0.65 : 0.1);
  /**
   * A jump with a trick, as a player throws it: the spin is wound up in the crouch and let go with the jump (PR 124; what is
   * steered in the air turns nobody any more). In the headset a grab, once in the air.
   */
  h.leap = async () => {
    if (!view.worn) await h.down('steer');
    await h.down('jump'); await game.ride(view.worn ? 0.4 : 0.7);
    await game.eval(() => { window.__st.lift = 5; }); await h.up('jump');
    if (view.worn) await h.hold('grab', 0.55); else { await game.ride(0.1); await h.up('steer'); await game.ride(0.5); }
    await game.eval(() => { window.__st.lift = 0; });
  };
  h.click = async (re) => {
    const at = await game.eval((_g, r) => window.__st.button(r), re); if (!at) throw new Stuck(`no button ${re} in the menu`);
    if (view.touch) await page.touchscreen.tap(...at); else await page.mouse.click(...at);
    await game.ride(0.15);
  };
  return h;
}

/** The game does not go on where it should: that is a finding, not a fault of this program. */
class Stuck extends Error {}
const state = (game) => game.eval(() => window.__st.state());
async function until(game, what, seconds, test) {
  for (let t = 0; ; t += 0.25) {
    const s = await state(game); if (test(s)) return s;
    if (t >= seconds) throw new Stuck(`${what} (${JSON.stringify(s)})`);
    await game.ride(0.25);
  }
}

/** Down the hill: whoever stands at a start drops in. */
async function off(game, h, view) {
  let s = await state(game);
  if (s.hold) { if (view.touch) await h.tap('jump'); else { await h.down('lean'); try { s = await until(game, 'standing at the start, leaning forward does nothing', 6, (x) => !x.hold); } finally { await h.up('lean'); } } }
  await until(game, 'the ride does not begin', 6, (x) => x.flow === 'run' && !x.menu);
}
async function callMenu(game, view, h) {
  if (view.touch) await h.tap('menu'); else {
    await game.eval(() => { if (document.pointerLockElement) document.exitPointerLock(); else dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true })); }); // (a page without a window hears no Esc for the mouse)
    await game.ride(0.2);
  }
  await until(game, 'the menu does not come', 1, (s) => s.menu);
}
const flying = (s) => s.fly, onSnow = (s) => !s.fly && !s.air && s.flow === 'run' && !s.crashed;

// --- The ways ------------------------------------------------------------------------------------------
/** The headset on: the button on the page, the still hold, the countdown. */
async function putOn(game, h) {
  await game.eval(() => window.__st.wear()); await h.click('left foot forward');
  await until(game, 'the ride in the headset does not begin', 25, (s) => s.xr === 'riding'); await game.ride(1);
}
/** Each begins and ends riding. */
const WAYS = {
  fresh: async () => {},
  menu: async (game, h, view) => { await callMenu(game, view, h); await game.ride(0.6); await h.click('^ride'); },
  menuBack: async (game, h, view) => { await callMenu(game, view, h); await h.click('^scores'); await h.click('^back'); await h.click('^settings'); for (let i = 0; i < 4 && (await state(game)).menu; i++) { await game.page.keyboard.press('Escape'); await game.ride(0.2); } },
  restart: async (game, h) => { await h.tap('again'); await until(game, 'no new run', 2, (s) => s.flow === 'hold'); await game.ride(0.4); },
  viewRide: async (game, h) => { for (let i = 0; i < 4; i++) { await h.tap('view'); await game.ride(0.25); } },
  viewAir: async (game, h) => { await game.eval(() => window.__st.put(13)); await game.ride(0.2); await h.hold('jump', 0.4); await game.eval(() => window.__st.boost(9)); for (let i = 0; i < 4; i++) { await h.tap('view'); await game.ride(0.1); } },
  menuAir: async (game, h, view) => { await game.eval(() => window.__st.put(13)); await game.ride(0.2); await h.hold('jump', 0.4); await game.eval(() => window.__st.boost(7)); await h.down('steer'); await game.ride(0.2); await callMenu(game, view, h); await h.up('steer'); await game.ride(0.4); await h.click('^ride'); },
  crash: async (game) => { await game.eval((g) => g.physics.knockDown('edgeCatch')); await game.ride(0.3); await until(game, 'does not get up from a fall', 12, onSnow); },
  menuCrash: async (game, h, view) => { await game.eval((g) => g.physics.knockDown('edgeCatch')); await game.ride(0.4); await callMenu(game, view, h); await game.ride(0.4); await h.click('^ride'); await until(game, 'does not get up from a fall', 12, onSnow); },
  track: async (game, h, view) => {
    await callMenu(game, view, h); await h.click('^tracks');
    const name = await game.eval((g) => g.campaign.list().find((t) => !t.locked).name); await h.click(name);
    let s = await state(game); if (s.menu) { await game.ride(0.5); s = await state(game); if (s.menu) await h.click('^ride').catch(() => undefined); }
    await until(game, 'the track does not come', 20, (x) => x.track && !x.menu && (x.hold || x.flow === 'run'));
    await off(game, h, view); await game.ride(2.5);
    await callMenu(game, view, h); await h.click('^tracks'); await h.click('^free ride');
    await game.ride(0.5); if ((await state(game)).menu) await h.click('^ride').catch(() => undefined);
    await until(game, 'the free ride does not come back', 20, (x) => !x.track && !x.menu && (x.hold || x.flow === 'run'));
  },
  heli: async (game, h, view) => {
    await WAYS.restart(game, h); await h.tap('fly'); await until(game, 'the helicopter does not come', 2, flying);
    await game.ride(2); await h.tap(view.worn ? 'skip' : 'fly'); await until(game, 'no way off the helicopter', 25, (s) => !s.fly);
    await until(game, 'no landing after the flight', 12, (s) => onSnow(s) || s.crashed); await until(game, 'does not get up after the flight', 12, onSnow);
  },
  sled: async (game, h, view) => {
    await WAYS.restart(game, h); await off(game, h, view);
    const at = await game.eval((g) => { const p = g.sledPark.all.find((o) => o.here); if (!p) return false; g.physics.getUp(p.at.x + 1.2, p.at.z, 0, 1, 0.5); return true; });
    if (!at) return;
    await game.ride(0.1); await h.tap('fly'); await until(game, 'no way onto the snowmobile', 2, (s) => s.sled);
    await h.hold(view.touch ? 'jump' : 'lean', 1.5); await h.tap('fly'); await until(game, 'no way off the snowmobile', 8, (s) => !s.sled); await game.ride(0.5);
  },
  foot: async (game, h) => {
    await WAYS.restart(game, h); await h.tap('foot'); await until(game, 'no way off the board', 1, (s) => s.foot);
    await h.hold('lean', 1); await h.tap('foot'); await until(game, 'no way back onto the board', 1, (s) => !s.foot);
  },
  tab: async (game, h) => {
    await game.eval(() => window.__st.tab(true)); await game.ride(0.1);
    await game.eval(() => { let once = true; window.__proof.before.push(() => { if (!once) return; once = false; const P = window.__proof, t = P.real(); while (P.real() - t < 1500); performance.now(); }); });
    await game.ride(0.1); await game.eval(() => window.__st.tab(false)); await game.ride(0.4);
    if ((await state(game)).menu) await h.click('^ride');
  },
  headset: async (game, h, view) => {
    await callMenu(game, view, h); await putOn(game, h); await h.wornOff(); await game.ride(0.4);
    await until(game, 'no menu after the headset', 3, (s) => s.menu && s.xr === 'off'); await h.click('^ride');
  },
  stop: async (game, h) => {
    await h.tap('stop'); await game.ride(0.8); if (!await game.eval((g) => g.xr.stopped)) throw new Stuck('the stop button does not stop the ride');
    // The first answer, a little below straight ahead, is to ride on.
    await game.eval(() => { window.__st.nod = 0.21; }); await game.ride(0.4); await h.tap('stop'); await game.ride(0.4); await game.eval(() => { window.__st.nod = 0; });
    if (await game.eval((g) => g.xr.stopped)) throw new Stuck('no way on from the stop card');
    await game.ride(1);
  },
  resize: async (game) => { const [w, y] = game.size; await game.page.setViewportSize({ width: 500, height: 620 }); await game.ride(0.5); await game.page.setViewportSize({ width: 900, height: 420 }); await game.ride(0.5); await game.page.setViewportSize({ width: w, height: y }); await game.ride(0.3); },
};

const VIEWS = {
  third: { query: 'view=third', points: true },
  first: { query: 'view=first', points: true, eyes: true },
  classic: { query: 'view=third&camera=classic', points: true },
  clear: { query: 'view=third', press: 3 }, // (the view button pressed so often: from behind with nothing on the screen; the names stay)
  clearEyes: { query: 'view=third', press: 1, eyes: true },
  quest: { query: 'view=third&quality=quest', points: true },
  questEyes: { query: 'view=first&quality=quest', points: true, eyes: true },
  worn: { query: 'view=first&emulate=1&quality=quest&seated=1&vrride=full', worn: true, ways: ['fresh', 'stop', 'restart', 'viewRide', 'crash', 'heli', 'foot'] },
  pageVr: { query: 'view=third&emulate=1&quality=quest&seated=1&vrride=full', points: true, ways: ['headset'] },
  touch: { query: 'view=third&touch=1&quality=quest', points: true, touch: true, size: [844, 390] },
};

// --- The look round ------------------------------------------------------------------------------------
/** quick: without the jump. */
async function probe(game, h, view, quick = false) {
  const S = (fn, arg) => game.eval(fn, arg), looks = [];
  await until(game, 'the snow at the place looked at does not come back', 20, () => S(() => window.__st.ready()));
  await S(() => window.__st.put(13)); await game.ride(SETTLE);
  for (let i = 0; i < LOOKS; i++) { await game.ride(GAP / 60); looks.push(await S(() => window.__st.look())); }
  let steer; // (a bump or a gust of its own turning may hide it once)
  for (let go = 0; go < 3 && !(steer?.edge >= LIMIT.steer); go++) { if (go) { await S(() => window.__st.put(13)); await game.ride(0.4); } await S(() => window.__st.begin()); await h.hold('steer', 0.4); steer = await S(() => window.__st.end()); }
  let jump = null;
  for (let go = 0; go < 3 && !quick; go++) { // (a landing may go wrong by itself, a turn be no trick: once more)
    await S(() => { const s = window.__st; s.put(13); }); await game.ride(0.25); await S(() => { window.__st.bank(); window.__st.begin(); });
    await h.leap();
    for (let t = 0; t < 2 && (await state(game)).air; t += 0.1) await game.ride(0.1);
    await game.ride(1.3);
    const bank = await S(() => window.__st.bank()); await game.ride(0.05);
    jump = { ...await S(() => window.__st.end()), bank, digits: await S(() => window.__st.digits()) };
    if (!jump.d.bail && jump.words && jump.text !== 'Air') break;
  }
  return { looks, steer, jump, ears: await S(() => [window.__st.ears(), { ...window.__st.page }]) };
}

// --- What is different -----------------------------------------------------------------------------------
const names = (x) => (Array.isArray(x) ? x : Object.keys(x));
const always = (looks, k) => names(looks[0][k]).filter((n) => looks.every((o) => names(o[k]).includes(n)));
const ever = (looks, k) => new Set(looks.flatMap((o) => names(o[k])));
const plain = (n) => n.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-|-$/g, '');
const toward = (round, up) => { const r = Math.PI / 180; return [Math.sin(round * r) * Math.cos(up * r), Math.sin(up * r), Math.cos(round * r) * Math.cos(up * r)]; };
const between = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 57.3;

/** Everything wrong with a look round `q`, against the looks at the start (null: only what must always hold). */
function judge(q, base, view) {
  const out = [], bad = (key, title, weight, facts) => out.push({ key, title, weight, facts }), j = q.jump, last = q.looks.at(-1);
  if (q.steer.edge < LIMIT.steer) bad('input-steer', 'steering does nothing', 1, { edge: q.steer.edge });
  if (q.steer.clock < q.steer.frames / 120) bad('clock', 'the ride\'s clock stands', 0.6, { seconds: q.steer.clock });
  if (j) {
    if (!j.d.takeoff && !j.words) bad('input-jump', 'there is no way into the air', 1, {}); // (off a bump just before the count is a jump too)
    // (three spins thrown and not one of them named: either the game lost them or our hands no longer know how to throw; without a
    // word here the next check would go blind and nobody would hear of it, as it did with PR 124)
    else if (!j.words || !j.d.trick || j.text === 'Air') bad('trick-missing', 'a spin landed is no trick any more', 0.9, { landings: j.d.land, named: j.text });
    else if (j.seen < LIMIT.seen) bad('word-missing', `the name of the trick ${j.live ? 'stands where nobody sees it' : 'does not come'}`, 0.9, { frames: j.seen, standing: j.live, last: j.why });
    if (j.d.trick > j.d.land + 2 * j.d.railLock || j.words > j.d.trick) bad('counted-twice', 'one jump is counted as two', 0.7, { landings: j.d.land, tricks: j.d.trick, names: j.words });
    if (j.bank.got !== j.bank.v) bad('points-twice', 'the points of one jump are not what was won', 0.7, j.bank);
    if (view.points && j.digits !== j.pointsText.replace(/,/g, '')) bad('points-screen', 'the points on the screen are not the points won', 0.7, { shown: j.digits, won: j.pointsText });
  }
  if (view.points && !always(q.looks, 'screen').includes('.score-hud .pts')) bad('points-hidden', 'the points are not on the screen', 0.7, {});
  if (view.worn ? !last.things.player && !names(last.things).some((n) => n.startsWith('player/')) : view.eyes ? last.rider || !last.arms : !last.rider || last.arms) bad('rider', view.eyes ? 'the rider\'s own arms are not to be seen' : 'the rider is not to be seen', 1, {});
  if (!base) return out;
  for (const [kind, what] of [['things', 'in the scene'], ['screen', 'on the screen']]) {
    const was = always(base.looks, kind), is = ever(q.looks, kind), had = ever(base.looks, kind);
    for (const n of was) if (!is.has(n) && !PASSING.test(n) && !last.late.includes(n.split('/')[0]) && !(base.looks[0][kind][n] > LIMIT.far && !/View|light|^mesh0|^group1 /.test(n)) && !(n === '.score-hud .pts' && view.points)) bad(`gone/${plain(n)}`, `"${n}" ${what} is gone`, 0.6, {});
    // (what is far away comes and goes by itself: cars, lifts, other riders)
    for (const n of always(q.looks, kind)) if (!had.has(n) && !PASSING.test(n) && !(q.looks.at(-1)[kind][n] > LIMIT.near)) bad(`left/${plain(n)}`, `"${n}" ${what} was not there before`, 0.5, { metres: last[kind][n] ?? 0 });
  }
  const a = base.looks.at(-1), e = last.eye, f = a.eye;
  if (Math.abs(e.distance / f.distance - 1) > LIMIT.distance) bad('camera-distance', 'the camera is not where it was', 0.7, { before: f.distance, now: e.distance });
  const moved = between(toward(e.round, e.up), toward(f.round, f.up)), turned = between(toward(e.look, e.tilt), toward(f.look, f.tilt));
  if (moved > LIMIT.angle) bad('camera-place', 'the camera stands on another side of the rider', 0.7, { degrees: moved });
  if (turned > LIMIT.angle && !view.worn) bad('camera-look', 'the camera looks another way', 0.7, { degrees: turned }); // (in the headset the head is the player's own)
  if (!view.worn && (Math.abs(e.fov - f.fov) > LIMIT.fov || e.aspect !== f.aspect || e.wide !== f.wide || e.near !== f.near)) bad('camera-lens', 'the picture has another lens or shape', 0.6, { before: [f.fov, f.aspect, f.wide, f.near].join(' '), now: [e.fov, e.aspect, e.wide, e.near].join(' ') });
  for (const k in a.light) { const x = a.light[k], y = last.light[k] ?? 0, far = k === 'fog' ? Math.max(x, y) > LIMIT.fog : Math.abs(x - y) > LIMIT.light * Math.max(x, y, 0.3); if (far) bad(`light/${plain(k)}`, `the light is another (${k})`, 0.5, { before: x, now: y }); }
  if (a.sound !== last.sound) bad('sound', 'the sound is another', 0.6, { before: a.sound, now: last.sound });
  for (const [i, first] of base.ears.entries()) for (const k in q.ears[i]) if (q.ears[i][k] > (first[k] ?? 0)) bad(`listener/${plain(k)}`, `"${k}" is listened to once more than before`, 0.4, { before: first[k] ?? 0, now: q.ears[i][k] });
  return out;
}

// --- The watcher ----------------------------------------------------------------------------------------
const SAID = {
  fresh: 'at a fresh start', menu: 'after the menu was opened and closed', menuBack: 'after a walk through the menu\'s pages and Esc', restart: 'after a new run', viewRide: 'after the view button went round while riding',
  viewAir: 'after the view button went round in the air', menuAir: 'after the menu was opened in a jump', crash: 'after a fall', menuCrash: 'after the menu was opened in a fall', track: 'after a track and back to free ride',
  heli: 'after a helicopter flight', sled: 'after a ride on the snowmobile', foot: 'after a walk without the board', tab: 'after another tab', headset: 'after a ride in the headset', stop: 'after the stop card in the headset', resize: 'after the window changed its size',
};
const places = (round) => {
  const out = [], ways = Object.keys(WAYS);
  for (const w of ways) for (const v of Object.keys(VIEWS)) if (VIEWS[v].ways ? VIEWS[v].ways.includes(w) : w !== 'stop' && w !== 'headset') out.push({ id: `${v}-${w}`, view: v, ways: [w] });
  // Chains nobody has gone yet: the round is the seed.
  let dice = (round * 48271 + 11) % 2147483647; const roll = (n) => (dice = (dice * 16807) % 2147483647) % n;
  for (let i = 0; i < 6; i++) {
    const view = Object.keys(VIEWS)[roll(Object.keys(VIEWS).length)], chain = [], able = VIEWS[view].ways?.length > 1 ? VIEWS[view].ways : ways.filter((w) => w !== 'stop' && (w !== 'headset' || VIEWS[view].ways));
    for (let n = 3 + roll(3); n > 0; n--) chain.push(able[1 + roll(able.length - 1)]);
    out.splice(i * 12 + 5, 0, { id: `${view}-${chain.join('+')}`, view, ways: chain, round });
  }
  return out.map((p) => ({ ...p, query: `${VIEWS[p.view].query}&${HOLD}` }));
};

export const watcher = {
  name: 'states',
  sees: 'things gone, left over or stuck after a change of state: menu, new run, view, fall, track, flight, snowmobile, tab, window',
  browser: true,
  places,
  async watch(ctx, place) {
    const view = VIEWS[place.view], size = view.size ?? [640, 360], found = [], told = new Set();
    const game = await ctx.open(place.query, { menu: true, touch: !!view.touch, size }); game.size = size;
    const h = hands(game, view), steps = `${place.query} : ride`;
    const tell = async (list, way, done) => {
      let picture = '';
      for (const f of list) {
        if (told.has(f.key)) continue; told.add(f.key); // (what one step broke stays broken in the next)
        if (!picture) { picture = `states-${place.view}-${plain(way)}-${plain(f.key)}.jpg`; await shoot(game, h, /word|trick/.test(f.key), path.join(ctx.out, picture)); }
        for (const k in f.facts) if (typeof f.facts[k] === 'number') f.facts[k] = Math.round(f.facts[k] * 1000) / 1000;
        const t = f.title[0].toUpperCase() + f.title.slice(1);
        found.push({ key: `states/${f.key}/${way}`, title: `${t} ${SAID[way]} (${place.view})`, weight: f.weight, where: [steps, ...done].join(' > '), facts: f.facts, picture });
      }
    };
    /** Looks, and where something is wrong again: only what is wrong every time counts. A name has its place on the hill by
     *  what stands there, so it gets three goes: at the start at three places, later where it was seen at the start. */
    const look = async (base, quick) => {
      const list = judge(await probe(game, h, view, quick), base, view); if (!list.length) return list;
      if (quick) quick = !list.some((f) => /word|trick|jump/.test(f.key));
      let left = list;
      for (let i = 0; left.length && i < (left.some((f) => /word/.test(f.key)) ? 3 : 1); i++) {
        if (!base) await game.eval(() => window.__st.next());
        const again = judge(await probe(game, h, view, quick), base, view); left = left.filter((f) => again.some((a) => a.key === f.key));
      }
      return left;
    };
    await game.eval(kit); await game.ride(1.2);
    const done = [];
    let way = 'fresh';
    try {
      await (view.worn ? putOn(game, h) : h.click('^ride')); await off(game, h, view);
      for (let i = 0; i < (view.press ?? 0); i++) { await h.tap('view'); await game.ride(0.2); }
      for (let i = 0; !(await game.eval(() => window.__st.find())).length; i++) { if (i > 20) throw new Error('states: no open snow to look round on'); await game.ride(0.25); } // (it is still being laid out)
      await probe(game, h, view, true); // (warms up: what is laid out bit by bit is there afterwards)
      await tell(await look(null, false), way, done); if (found.length) return found;
      const a = await probe(game, h, view, true), b = await probe(game, h, view, true), base = { looks: [...a.looks, ...b.looks], ears: b.ears };
      for (const [i, w] of place.ways.entries()) {
        way = w; done.push(w); ctx.log(w);
        await WAYS[w](game, h, view); await game.ride(0.2); await off(game, h, view);
        await tell(await look(base, i < place.ways.length - 1), w, done);
      }
    } catch (e) {
      if (!(e instanceof Stuck)) throw e;
      await tell([{ key: 'stuck', title: e.message.replace(/ \(\{.*/, ''), weight: 1, facts: { state: /\((\{.*\})\)/.exec(e.message)?.[1] ?? '' } }], way, done);
    }
    for (const c of game.complaints) await tell([{ key: `error/${plain(c.text.slice(0, 40)).replace(/\d+/g, 'n')}`, title: `the page complains: ${c.text.slice(0, 120)}`, weight: 0.6, facts: { kind: c.kind } }], way, done);
    return found;
  },
};

/** The picture of a finding: where the word should stand, or the ride as it is. */
async function shoot(game, h, jump, file) {
  try {
    if (await game.eval((g) => !g.menu.open && g.flow.state === 'run')) {
      await game.eval(() => window.__st.put(13)); await game.ride(jump ? 0.25 : SETTLE);
      if (jump) { await h.leap(); for (let t = 0; t < 2 && (await state(game)).air; t += 0.1) await game.ride(0.1); await game.ride(0.5); }
    }
    fs.writeFileSync(file, await game.picture());
  } catch { /* a page that is gone has no picture */ }
}

const at = (id) => { const p = places(1).find((x) => x.id === id); return p; };
export const plants = [{
  name: 'trick words stay hidden once the menu was open', place: at('third-menu'), expect: 'states/word-missing/menu',
  plant: (g) => { const w = g.trickWords, up = w.update.bind(w); let was = 0; w.update = (...a) => { up(...a); if (g.menu.open && g.flow.state === 'run') was = 1; if (was) w.group.visible = false; }; },
}, {
  name: 'trick words not shown through the rider\'s own eyes', place: at('first-fresh'), expect: 'states/word-missing/fresh',
  plant: (g) => { const w = g.trickWords, up = w.update.bind(w); w.update = (...a) => { up(...a); if (g.camera.parent !== g.scene) w.group.visible = false; }; },
}, {
  name: 'the points stay hidden after a new run', place: at('third-restart'), expect: 'states/points-hidden/restart',
  plant: (g) => { const again = g.flow.restart.bind(g.flow); g.flow.restart = () => { document.querySelector('.score-hud').style.visibility = 'hidden'; return again(); }; },
}, {
  name: 'the keys are dead after the menu', place: at('third-menu'), expect: 'states/input-steer/menu',
  plant: (g) => { const show = g.menu.show.bind(g.menu); g.menu.show = (...a) => { addEventListener('keydown', (e) => { if (/Key[ADWS]|Space/.test(e.code)) e.stopImmediatePropagation(); }, true); show(...a); }; },
}, {
  name: 'a landing is heard twice after a flight', place: at('third-heli'), expect: 'states/listener/land/heli',
  plant: (g) => { const board = g.heliRide.board.bind(g.heliRide), l = g.physics.bus.handlers.land; g.heliRide.board = (...a) => { l.push(...l.slice()); board(...a); }; },
}, {
  name: 'the camera stays far off after a fall', place: at('third-crash'), expect: 'states/camera-distance/crash',
  plant: (g) => { g.physics.bus.on('bail', () => { g.chase.cfg.distance *= 2.2; }); },
}];
