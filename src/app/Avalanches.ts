import * as THREE from 'three';
import { AvalancheFx, FX_DESKTOP, FX_QUEST } from '../avalanche/AvalancheFx';
import { lineAt } from '../avalanche/LineChoice';
import { Rescue, planBurial } from '../avalanche/Rescue';
import { RescueView } from '../avalanche/RescueView';
import { SlabRelease, SwimMeter, triggerChance } from '../avalanche/SlabRelease';
import { makeSnowpack } from '../avalanche/Snowpack';
import type { SummitDecision } from '../avalanche/SummitDecision';
import { ZoneRisk, slideEndsRun, zoneTrigger, avalancheModes, SECTION, BAND_W } from '../avalanche/ZoneRisk';
import type { DesktopController } from '../input/DesktopController';
import { findPad, type GamepadPlay } from '../input/GamepadInput';
import { Rng } from '../core/Rng';
import { freeZoneOf } from '../terrain/FreerideDesigner';
import type { GroundSample } from '../terrain/Ground';
import type { Comfort } from '../vr/Comfort';
import { wrapAngle, yawOf } from '../vr/Stance';
import type { Game } from './Game';

/** Everything main.ts hands the avalanches; names match main.ts so the bodies read the same. */
export interface AvalancheDeps extends Pick<Game, 'params' | 'seed' | 'quality' | 'scene' | 'camera' | 'origin' | 'renderer' | 'xr' | 'bus' | 'spline' | 'features' | 'terrain' | 'physics' | 'tricks' | 'flow' | 'campaign' | 'ride'> {
  comfort: Comfort; desktop: DesktopController; padPlay: GamepadPlay;
  /** The go/no-go on the summit, the day its snow is from, and whether it is asked at all (?brief=1). */
  summit: SummitDecision; day: number; briefing: boolean;
  /** Are there avalanches on this ride (?avy)? */
  avalanche: boolean;
  /** This run is held at an easy speed. */
  eased: () => boolean;
  /** On a snowmobile. */
  driving: () => boolean;
  /** The rider was put somewhere else: nothing is drawn between there and here. */
  markStep: () => void;
  endRun: () => void;
}

/** The zones' risk, the slab that goes, its chase and the swim in it, the rescue of a partner, and rocks felt ahead. */
export function makeAvalanches(deps: AvalancheDeps) {
  const { params, seed, quality, scene, camera, origin, renderer, xr, comfort, desktop, padPlay, bus, spline, features, terrain, physics, tricks, flow, campaign, summit, ride, day: avyDay, briefing, avalanche, eased, driving, markStep, endRun } = deps;

  // --- Avalanche stage 2: the slab the rider can trigger, the chase and the swim ------------------
  const slide = new SlabRelease();
  const swim = new SwimMeter();
  const slopeAt = new Float64Array(2);
  const slopeWorld = {
    toWorldXZ: (a: number, l: number, out: Float64Array) => spline.toWorldXZ(a, l, out),
    ground: terrain,
    // (asked where it will be read: beside a ridge the same place has its address on the next face)
    ask: (a: number, l: number) => { spline.toWorldXZ(a, l, slopeAt); spline.project(slopeAt[0]!, slopeAt[1]!, a, slopeAt); return terrain.ask(slopeAt[0]!, slopeAt[1]!); },
    zoneAt: (a: number, l: number) => freeZoneOf(features, Math.floor(a / features.sectionLength), features.bandOf(l)),
  };
  // No markers on the mountain in play (?flags=1 shows the debug flag poles).
  const zoneRisk = new ZoneRisk(slopeWorld, (b) => features.isFreeride(b), params.get('flags') === '1');
  zoneRisk.setDay(makeSnowpack(seed, avyDay));
  if (zoneRisk.mesh) scene.add(zoneRisk.mesh);
  const avyFx = new AvalancheFx(slopeWorld, quality.name === 'desktop' ? FX_DESKTOP : FX_QUEST);
  avyFx.attachVeil(camera);
  const avyEye = new THREE.Vector3();
  scene.add(avyFx.group);
  /** ?slide=1: a slab breaks ~25 m after every drop-in (testing and screenshots). */
  const forceSlide = params.get('slide') === '1' || params.get('rescue') === '1';
  const evWhumpf = { strength: 1 };
  const evSlab = { width: 0 };
  /** At the drop-in (the flow entering 'run'): will this line slide today? */
  let slideFlowWas = '';
  let zoneWas = -1;
  function armSlide(): void {
    zoneWas = -1;
    const z = campaign.track?.zones.find((x) => x.kind === 'slide');
    if (z && !eased()) { slide.chase(z.s0, campaign.run!.middle(z.s0), z.s1); return; }
    if (!briefing && !forceSlide) { slide.reset(); return; }
    const line = summit.chosen;
    if (!line && !forceSlide) { slide.reset(); return; }
    const sp = summit.snowpack ?? makeSnowpack(seed, 0);
    slide.arm(line ?? lineAt(slopeWorld, sp, ride.s, ride.l), sp, seed, ride.s, forceSlide);
  }

  /** Result card text: the go/no-go call and, if the slope went, what happened in the slide. */
  function debrief(): string {
    // Freeride: no lesson card (the briefing and its debrief only with ?brief=1).
    if (!briefing) {
      // Buried: the card says what happened; no lesson outside the guided mode.
      const d = slideEndsRun(slide.phase) ? slide.debrief() : null;
      return [d?.text ?? '', rescue.debrief()].filter(Boolean).join('\n');
    }
    const d = slide.debrief();
    return [summit.debriefText(), d ? `${d.text} Lesson: ${d.concept}.` : '', rescue.debrief()].filter(Boolean).join('\n');
  }

  /** Danger close by: the same deep, soft rumble on the pad and on the headset controllers. */
  function buzz(strength: number, seconds: number): void {
    if (xr.active) xr.haptics.warn(renderer.xr.getSession(), strength, seconds);
    else padPlay.warn(strength, seconds);
  }

  /** Rocks in the line ahead are felt before they are hit: looked for a few times a second, half a second down the line. */
  let rockWatch = 0;
  const rockLoc = new Float64Array(2);
  function watchRocks(dt: number): void {
    if ((rockWatch -= dt) > 0) return;
    rockWatch = 0.12;
    const s = physics.state;
    if (!s.grounded || s.holding || s.crashed || driving() || physics.speed < 5 || flow.state !== 'run') return;
    // (the physics runs in world space: no `origin` here, or the warning looks a kilometre off after a kilometre)
    const x = s.position.x + s.velocity.x * 0.5, z = s.position.z + s.velocity.z * 0.5;
    // (trees and snow there may not be made yet: felt a moment later then, never waited for)
    spline.project(x, z, ride.s, rockLoc);
    if (!terrain.ask(rockLoc[0]!, rockLoc[1]!) || !features.planted(rockLoc[0]!, rockLoc[1]!)) return;
    if (features.obstacleAt(x, z, 2.5, s.position.y + s.velocity.y * 0.5) === 'rock') buzz(0.3, 0.15);
  }

  function updateSlide(dt: number): void {
    if (flow.state === 'hold' && slide.phase !== 'none') slide.reset();
    if (flow.state === 'run' && slideFlowWas !== 'run' && slideFlowWas !== 'crash' && !driving()) armSlide(); // (getting up from a fall is the same run)
    // Freeride: riding into a zone rolls its release from the zone's risk and the slope under the board.
    if (flow.state === 'run' && !briefing && !forceSlide && !campaign.track && !ride.calm && !driving() && zoneRisk.snowpack && (slide.phase === 'none' || (slide.phase === 'armed' && slide.triggerS === Infinity))) {
      const k = Math.floor(ride.s / SECTION), b = Math.round(ride.l / BAND_W), key = k * 4096 + b;
      if (key !== zoneWas && features.isFreeride(b)) {
        // The roll waits until the zone is rated and the snow under the line is there (a few frames):
        // rating it on the spot made whole chunks of snow at once and stalled the frame.
        const level = zoneRisk.peek(k, b);
        if (level === undefined) zoneRisk.prefetch(ride.s - SECTION, ride.l);
        else if (zoneRisk.lineReady(ride.s, ride.l)) {
          zoneWas = key;
          const line = zoneRisk.lineHere(ride.s, ride.l);
          const at = zoneTrigger(line, level, seed, avyDay, k, b, ride.s, triggerChance);
          if (at < Infinity) slide.armAt(line, zoneRisk.snowpack, at);
        }
      }
    }
    if (zoneRisk.mesh && (avalanche || forceSlide)) zoneRisk.update(ride.s, ride.l, origin);
    else if (flow.state === 'run' && avalanche && !briefing && !forceSlide) {
      const k = Math.floor(ride.s / SECTION), b = Math.round(ride.l / BAND_W);
      const here = features.isFreeride(b) ? zoneRisk.peek(k, b) : undefined;
      // Rate the zone you are in first, then the one ahead, a slice per frame.
      zoneRisk.prefetch(here === undefined ? ride.s - SECTION : ride.s, ride.l);
    }
    slideFlowWas = flow.state;
    if (slide.phase === 'none') { avyFx.update(dt, slide, origin, camera.getWorldPosition(avyEye)); return; }
    let effort = 0;
    if (slide.swimming) {
      if (xr.active) effort = swim.hands(dt, xr.input.body.left, xr.input.body.right);
      else {
        // Keys, else the pad or the touch stick (the same pad stand-in): fast side to side is a stroke.
        const key = desktop.isDown('KeyA') || desktop.isDown('ArrowLeft') ? -1 : desktop.isDown('KeyD') || desktop.isDown('ArrowRight') ? 1 : 0;
        effort = swim.stick(dt, key !== 0 ? key : findPad()?.axes[0] ?? 0);
      }
    }
    slide.update(dt, ride.s, ride.l, effort);
    // Out of it and the debris long stopped: over, so the next risky zone can go too (not just one slide a run).
    if (slide.settled && !briefing && !forceSlide && !partnerRides) { slide.reset(); return; }
    if (slide.whumpf) { bus.emit('whumpf', evWhumpf); buzz(0.9, 0.35); }
    if (slide.released) { evSlab.width = slide.halfWidth * 2; bus.emit('slabRelease', evSlab); buzz(1, 0.6); }
    if (slide.phase === 'sliding' && slide.gap < 25) buzz(Math.max(0.2, 1 - slide.gap / 25) * 0.6, 0.1);
    if (slide.caught) { swim.reset(); physics.knockDown('avalanche'); }
    // ?rescue=1: skip the chase, the slide has already run and stopped.
    if (slide.released && rescueDebug) { slide.phase = 'escaped'; slide.escape = 'flank'; slide.frontS = slide.crownS + slide.runout; slide.out = true; }
    // You got out; your partner, dropping in behind you, did not.
    if (slide.out && slide.phase === 'escaped' && partnerRides) rescuePending = true;
    if (slide.swimming) buzz(0.3 + 0.5 * slide.depth, 0.1);
    if (slide.out && slide.phase === 'surfaced') {
      // On top: back on the board where the debris let go, rolling down the fall line.
      const p = physics.state.position, h = spline.heading(ride.s, ride.l);
      physics.reset(p.x, p.z, Math.sin(h), -Math.cos(h), 6);
      tricks.bailText = null;
      if (xr.active) comfort.resume();
    }
    avyFx.update(dt, slide, origin, camera.getWorldPosition(avyEye));
  }
  if (params.has('debug') || forceSlide) (window as unknown as { __avy: unknown }).__avy = { slide, avyFx, swim };

  // --- Avalanche stage 3: companion rescue (beacon, probe, shovel) -----------------------------
  // Your partner drops in after you; when the slab goes and you get out, they are caught and buried.
  // ?partner=0 rides alone; ?rescue=1 starts a rescue straight away on a fresh debris field.
  const rescue = new Rescue();
  const rescueView = new RescueView();
  scene.add(rescueView.group);
  rescueView.attachScreen(camera);
  const rescueDebug = params.get('rescue') === '1';
  // Off in freeride play: only ?rescue=1 (or ?partner=1) brings the partner and the rescue.
  const partnerRides = avalancheModes(params).partner;
  let rescuePending = false;
  /** Seconds the outcome stays up before the result card. */
  let rescueOutro = -1;
  const walkerXZ = new Float64Array(2);
  const rescueP = new THREE.Vector3();
  const rescueQ = new THREE.Vector3();
  const rescueLoc = new Float64Array(2);
  const rescueGs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'powder' };
  const evBeep = { distance: 0 };
  const evStrike = { depth: 0 };
  const evDig = { effort: 0 };
  const evFound: { outcome: 'saved' | 'injured' | 'lost'; minutes: number } = { outcome: 'saved', minutes: 0 };
  const rescueSwim = new SwimMeter();
  let rescueYaw = 0;
  let pressWas = true;

  function held(): boolean {
    return rescue.active || rescueOutro >= 0;
  }

  /** (s, l) on the snow, world space. */
  function rescueWorld(a: number, l: number, out: THREE.Vector3): THREE.Vector3 {
    spline.toWorldXZ(a, l, walkerXZ);
    return out.set(walkerXZ[0]!, terrain.sample(walkerXZ[0]!, walkerXZ[1]!, rescueGs).height, walkerXZ[1]!);
  }

  /** A fresh action press from any input: Space / Enter, pad A, a controller trigger. */
  function rescuePress(): boolean {
    let down = desktop.isDown('Space') || desktop.isDown('Enter');
    const pad = xr.active ? null : findPad();
    if (pad?.buttons[0]?.pressed) down = true;
    const session = xr.active ? renderer.xr.getSession() : null;
    if (session) for (const src of session.inputSources) if ((src.gamepad?.buttons[0]?.value ?? 0) > 0.8) down = true;
    const fresh = down && !pressWas;
    pressWas = down;
    return fresh;
  }

  function beginRescue(): void {
    const rng = new Rng(seed ^ 0x5e5c).fork(Math.round(slide.crownS));
    const plan = planBurial(slide.crownS, slide.centreL, slide.halfWidth, slide.runout, () => rng.next());
    rescue.begin(plan.burial, plan.seenS, plan.seenL);
    // Off the board, on foot at the flank of the debris on your side, level with the last-seen point.
    const side = ride.l >= slide.centreL ? 1 : -1;
    spline.toWorldXZ(plan.seenS + 6, slide.centreL + side * (slide.halfWidth + 4), walkerXZ);
    const h = spline.heading(plan.seenS, plan.seenL);
    physics.reset(walkerXZ[0]!, walkerXZ[1]!, Math.sin(h), -Math.cos(h), 0);
    markStep();
    rescueYaw = ride.look = yawOf(Math.sin(h), -Math.cos(h));
    rescueSwim.reset();
    pressWas = true;
    tricks.bailText = 'Avalanche rescue';
    if (xr.active) comfort.blink();
  }

  function updateRescue(dt: number): void {
    if (rescuePending && !rescue.active && slide.frontS >= slide.crownS + slide.runout - 0.5) {
      rescuePending = false;
      beginRescue();
    }
    if (!rescue.active && rescueOutro < 0) { if (!rescue.outcome) rescueView.hide(); return; }
    if (rescueOutro >= 0) {
      rescueOutro += dt;
      rescueView.update(rescue, origin, rescueWorld, 0);
      if (rescueOutro > 3.5) { rescueOutro = -1; rescueView.hide(); endRun(); }
      return;
    }
    const st = physics.state;
    // Facing: the head in the headset, the mouse / arrows / stick on the screen.
    const pad = xr.active ? null : findPad();
    let fwd = 0, turn = 0, strafe = 0;
    if (desktop.isDown('KeyW') || desktop.isDown('ArrowUp')) fwd += 1;
    if (desktop.isDown('KeyS') || desktop.isDown('ArrowDown')) fwd -= 1;
    const digging = rescue.step === 'dig';
    if (!digging) {
      if (desktop.isDown('KeyA') || desktop.isDown('ArrowLeft')) turn += 1;
      if (desktop.isDown('KeyD') || desktop.isDown('ArrowRight')) turn -= 1;
    }
    if (pad) {
      const ly = pad.axes[1] ?? 0, lx = pad.axes[0] ?? 0, rx = pad.axes[2] ?? 0;
      if (Math.abs(ly) > 0.2) fwd = -ly;
      if (!digging && Math.abs(lx) > 0.25) turn = -lx;
      if (Math.abs(rx) > 0.25) turn = -rx;
    }
    if (xr.active) {
      camera.getWorldDirection(rescueP);
      rescueYaw = yawOf(rescueP.x, rescueP.z);
      const sx = xr.manager.status.stickX, sy = xr.manager.status.stickY;
      if (Math.abs(sy) > 0.2) fwd = -sy;
      if (Math.abs(sx) > 0.2) strafe = sx;
    } else {
      ride.look = wrapAngle(ride.look + turn * 1.8 * dt);
      rescueYaw = ride.look;
    }
    // On foot over the debris: half running, half sliding, ~2.8 m/s; slower backwards and while the beacon reads close (the fine search).
    if (!digging && rescue.step !== 'probe' && (fwd !== 0 || strafe !== 0)) {
      const speed = (rescue.step === 'fine' ? 0.8 : 2.8) * (fwd < 0 ? 0.6 : 1);
      const fx = -Math.sin(rescueYaw), fz = -Math.cos(rescueYaw);
      const nx = st.position.x + (fx * fwd - fz * strafe) * speed * dt;
      const nz = st.position.z + (fz * fwd + fx * strafe) * speed * dt;
      physics.reset(nx, nz, fx, fz, 0);
    } else physics.reset(st.position.x, st.position.z, -Math.sin(rescueYaw), -Math.cos(rescueYaw), 0);
    markStep();
    spline.project(st.position.x, st.position.z, ride.s, rescueLoc);
    // The dig: the same metered work from every input.
    let effort = 0;
    if (digging) {
      if (xr.active) effort = rescueSwim.hands(dt, xr.input.body.left, xr.input.body.right);
      else if (pad && ((pad.buttons[6]?.value ?? 0) > 0.1 || (pad.buttons[7]?.value ?? 0) > 0.1)) effort = rescueSwim.stick(dt, (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0));
      else effort = rescueSwim.keys(dt, desktop.isDown('KeyA') || desktop.isDown('ArrowLeft') ? -1 : desktop.isDown('KeyD') || desktop.isDown('ArrowRight') ? 1 : 0);
    }
    rescue.update(dt, rescueLoc[0]!, rescueLoc[1]!, rescuePress(), effort);
    if (rescue.beep) { evBeep.distance = rescue.beacon.distance; bus.emit('beaconBeep', evBeep); }
    if (rescue.strike) { evStrike.depth = rescue.burial.depth; bus.emit('probeStrike', evStrike); buzz(0.5, 0.25); }
    if (rescue.scoop) { evDig.effort = effort; bus.emit('shovelDig', evDig); buzz(0.25, 0.06); }
    if (rescue.found) {
      evFound.outcome = rescue.outcome ?? 'lost';
      evFound.minutes = rescue.minutes;
      bus.emit('partnerFound', evFound);
      try {
        const k = 'avy.rescues', log = JSON.parse(localStorage.getItem(k) ?? '[]') as unknown[];
        log.push({ outcome: evFound.outcome, minutes: Math.round(evFound.minutes * 10) / 10, depth: rescue.burial.depth });
        localStorage.setItem(k, JSON.stringify(log.slice(-50)));
      } catch { /* private mode: no record */ }
      rescueOutro = 0;
    }
    // The beacon arrow, relative to where you face.
    let arrow = 0;
    if (rescue.beacon.live) {
      rescueWorld(rescueLoc[0]!, rescueLoc[1]!, rescueP);
      rescueWorld(rescueLoc[0]! + rescue.beacon.ds, rescueLoc[1]! + rescue.beacon.dl, rescueQ);
      arrow = wrapAngle(yawOf(rescueQ.x - rescueP.x, rescueQ.z - rescueP.z) - rescueYaw);
    }
    if (xr.active) rescueView.attachHand(xr.rig.dolly, xr.input.body.left, xr.input.body.head);
    else if (rescueView.beacon.mesh.parent !== camera) rescueView.attachScreen(camera);
    rescueView.update(rescue, origin, rescueWorld, arrow);
  }
  if (params.has('debug') || forceSlide) (window as unknown as { __rescue: unknown }).__rescue = { rescue, rescueView };

  /** Once a picture, after it is drawn. */
  function update(dt: number): void {
    updateSlide(dt);
    watchRocks(dt);
    updateRescue(dt);
  }
  return { zoneRisk, slide, held, buzz, debrief, update };
}
