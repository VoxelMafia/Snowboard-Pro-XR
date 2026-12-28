import type * as THREE from 'three';
import type { OnFoot } from '../foot/OnFoot';
import type { RunFlow } from '../flow/RunFlow';
import type { Screensaver } from '../flow/Screensaver';
import type { HeliBoard, Line } from '../heli/HeliBoard';
import type { HeliRide } from '../heli/HeliRide';
import type { HeliScene } from '../heli/HeliScene';
import { HeliStop } from '../heli/HeliStop';
import type { DayCycle } from '../living/DayCycle';
import type { Framing } from '../menu/Framing';
import type { GameMenu } from '../menu/GameMenu';
import type { Settings } from '../menu/Settings';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { CarSave } from '../progress/CarSave';
import { type HeliPeak, MARKS_KM } from '../progress/Progress';
import type { World } from '../terrain/MountainWorld';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { Comfort } from '../vr/Comfort';
import type { XRMode } from '../vr/XRMode';
import { DARE, type Notice } from './Dares';
import { DESKTOP } from './Desktop';
import type { Ride } from './Ride';

/** What the helicopter behind the menu needs; names match main.ts. */
export interface HeliMenuDeps {
  ride: Ride; physics: SnowboardPhysics; flow: RunFlow; foot: OnFoot;
  world: World; spline: SlopeSpline; day: DayCycle | null;
  camera: THREE.PerspectiveCamera; origin: THREE.Vector3; xr: XRMode; comfort: Comfort;
  settings: Settings; menu: GameMenu; framing: Framing; saver: Screensaver; carSave: CarSave;
  /** The one that hovers behind the menu, where it waits on the way down, and its menu in the headset (null: ?heli=0, or no menu). */
  heli: HeliScene | null; heliStop: HeliStop | null; heliBoard: HeliBoard | null;
  /** The one you fly yourself, and aboard it (app/Flying). */
  heliRide: HeliRide; takeHeli: () => void;
  /** Rolling again where the rider is, turned so far off the fall line, at this speed. */
  backOnBoard: (turn: number, speed: number) => void;
  callMenu: () => void;
  /** The ride that ended here, to send to a friend (null: none), and its link copied: what to say about that. */
  dares: { readonly fresh: boolean; readonly own: Notice | null }; keepBest: () => void; copyLast: () => Promise<string>;
  /** A run from one of the peaks. */
  rideFrom: (peak: HeliPeak) => void;
}

/** The helicopter that hovers behind the menu and waits on the way down; stopped beside it, the menu opens (in the headset: its board). */
export function makeHeliMenu(deps: HeliMenuDeps) {
  const { ride, physics, flow, foot, world, spline, day, camera, origin, xr, comfort, settings, menu, framing, saver, carSave, heli, heliStop, heliBoard, heliRide, takeHeli, backOnBoard, callMenu, rideFrom, dares, keepBest, copyLast } = deps;
  /** The pull-out it was last sent to. */
  let heliLot: HeliStop['lot'] = null;
  /** It hovers beside the start while the menu is up there, and climbs away as the ride begins. */
  function updateHeli(dt: number): void {
    if (!heli) return;
    const s = physics.state, here = flow.state === 'hold' && s.holding && !ride.over && !foot.active;
    if (menu.open && (here || ride.atHeli) && !saver.on && !xr.active) {
      heli.portrait = !menu.dressing ? '' : menu.dressing === 'jacket' ? 'front' : 'back';
      if (heli.state === 'lent') heliRide.giveBack(); // (still on its way after a flight)
      if (ride.atHeli) heli.open(); else if (!heli.on) heli.arrive(s.position.x, s.position.z, yawDown(ride.s, ride.l));
      heli.aim(menu.page === 'today' || menu.page === 'map' ? 'tracks' : menu.page);
    } else if (heli.on) heli.leave(xr.active || saver.on);
    // The ride went on somewhere else: the dream run, the dream line, a new run from the top.
    if (heli.state !== 'off' && (flow.state === 'dream' || saver.on || (heli.view > 0 && Math.hypot(s.position.x - heli.spot.x, s.position.z - heli.spot.z) > 400))) heli.clear();
    // On to where it waits next.
    const lot = heliStop?.lot ?? null;
    if (lot && lot !== heliLot && heli.state !== 'hover') {
      const at = HeliStop.padS(lot);
      spline.toWorldXZ(at, lot.l, heliXZ);
      if (heli.send(heliXZ[0]!, heliXZ[1]!, yawDown(at, lot.l), s.position)) heliLot = lot;
    } else if (!lot) heliLot = null;
    heli.update(dt, origin, day ? day.night : 0, camera.aspect, s.position);
    if (!xr.active) heli.lead(camera);
    framing.update(dt, camera, menu.rider, xr.active);
  }
  const heliXZ = new Float64Array(2);
  /** The rider has stopped beside it. */
  function stopAtHeli(): void {
    ride.atHeli = true;
    keepBest();
    if (!xr.active) { callMenu(); if (ride.mouse) document.exitPointerLock(); return; }
    xr.choosing = true;
    xr.takeChoice();
    comfort.resume();
    showBoard();
  }
  /** Back on the board where the rider stopped, rolling; the helicopter flies on ahead. */
  function leaveHeli(): void {
    if (!ride.atHeli) return;
    ride.atHeli = false;
    heliStop?.next();
    backOnBoard(0, 8);
  }
  function closeBoard(): void {
    heliBoard?.hide();
    xr.choosing = false;
  }
  /** After the picture is drawn: only then the camera is where the head is. */
  function updateBoard(dt: number): void {
    if (!heliBoard?.open) return;
    if (!xr.active || !ride.atHeli) { closeBoard(); return; }
    heliBoard.look(camera, dt);
    if (xr.takeChoice()) heliBoard.take();
  }
  /** The headset's menu: the ride goes on, or somewhere else. */
  function showBoard(at = 0, said = ''): void {
    const now = settings.now, tracks = menu.trackSource, lines: Line[] = [
      { text: 'Keep riding', run: () => { closeBoard(); leaveHeli(); } },
      { text: 'Fly the helicopter', run: () => { closeBoard(); takeHeli(); } },
      { text: 'New run from the summit', run: () => { closeBoard(); if (flow.restart()) comfort.blink(); } },
    ];
    if (dares.fresh) {
      const dareAt = lines.length;
      lines.push({ text: DARE, value: said || dares.own!.title, run: () => void copyLast().then((s) => { if (heliBoard?.open) showBoard(dareAt, s || 'Saved in the menu'); }) });
    }
    if (tracks) lines.push({ text: 'Tracks', run: showTracks });
    if (world.shape) lines.push({ text: 'Peaks', run: showPeaks });
    const radioAt = lines.length;
    if (!DESKTOP) lines.push({ text: 'Radio', value: now.radio ? 'On' : 'Off', run: () => { settings.set('radio', !settings.now.radio); showBoard(radioAt); } });
    lines.push({ text: 'Points while riding', value: now.scores ? 'On' : 'Off', run: () => { settings.set('scores', !settings.now.scores); showBoard(DESKTOP ? radioAt : radioAt + 1); } });
    heliBoard?.show('Helicopter', lines, camera, at);
  }
  function showTracks(): void {
    const t = menu.trackSource;
    if (!t) return;
    const lines: Line[] = t.list().map((c) => ({ text: c.name, value: c.locked || c.best || '', ...(t.canPick && !c.locked ? { run: () => { closeBoard(); t.pick(c.id); leaveHeli(); } } : {}) }));
    if (t.canPick) lines.push({ text: 'Free ride', run: () => { closeBoard(); t.pick(null); leaveHeli(); } });
    lines.push({ text: 'Back', run: () => showBoard() });
    heliBoard?.show('Tracks', lines, camera, lines.findIndex((l) => l.run));
  }
  /** The peaks of the mountain map, for the headset. */
  function showPeaks(): void {
    const { progress } = carSave;
    const lines: Line[] = progress.peaks.map((p) => ({ text: p.name, value: progress.unlocked(p) ? '' : `Car at ${MARKS_KM[p.level - 1]} km`, ...(progress.unlocked(p) ? { run: () => { closeBoard(); rideFrom(p); leaveHeli(); } } : {}) }));
    lines.push({ text: 'Back', run: () => showBoard() });
    heliBoard?.show('Where to?', lines, camera, 0);
  }
  /** The way down the hill at (s, l), as a turn from +z. */
  function yawDown(s: number, l: number): number {
    const a = spline.toWorldXZ(s, l, new Float64Array(2)), b = spline.toWorldXZ(s + 5, l, new Float64Array(2));
    return Math.atan2(b[0]! - a[0]!, b[1]! - a[1]!);
  }
  return {
    /** Once a frame, before the picture. */
    update: updateHeli,
    /** Once a frame, after the picture: the board in the headset. */
    afterPicture: updateBoard,
    stop: stopAtHeli,
    leave: leaveHeli,
  };
}
