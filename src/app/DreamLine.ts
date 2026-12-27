import type { DreamCamera, SaverPage, Screensaver } from '../flow/Screensaver';
import type { RunFlow } from '../flow/RunFlow';
import type { OnFoot } from '../foot/OnFoot';
import { Autopilot } from '../input/Autopilot';
import { findPad } from '../input/GamepadInput';
import type { InputSource } from '../input/InputSource';
import type { GameMenu } from '../menu/GameMenu';
import type { Room } from '../net/Room';
import type { createInput } from '../physics/Biomechanics';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { CarSave } from '../progress/CarSave';
import type { ChaseCamera } from '../render/ChaseCamera';
import type { Competition } from '../score/Competition';
import type { SummitDecision } from '../avalanche/SummitDecision';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';

/** What the dream line needs of the game; names match main.ts. */
export interface DreamLineDeps {
  saver: Screensaver; saverCam: DreamCamera; saverPage: SaverPage; chase: ChaseCamera;
  physics: SnowboardPhysics; spline: SlopeSpline; features: FeaturePlacer; input: ReturnType<typeof createInput>; flow: RunFlow; ride: Ride;
  competition: Competition; carSave: CarSave; summit: SummitDecision; foot: OnFoot; room: Room; menu: GameMenu; xr: XRMode;
  useMenu: boolean;
  /** Who steers: the hands on the flat screen, and whoever does right now. */
  flatSource: InputSource; source: () => InputSource; setSource: (who: InputSource) => void;
  callMenu: () => void;
}

/** Seconds one dream line runs before the next begins from the summit. */
const SAVER_LINE = 150;

/** The dream line: left alone at the menu, the game rides by itself until anything is touched. */
export function makeDreamLine(deps: DreamLineDeps) {
  const { saver, saverCam, saverPage, chase, physics, spline, features, input, flow, ride, competition, carSave, summit, foot, room, menu, xr, useMenu, flatSource, source, setSource, callMenu } = deps;
  let saverPilot: Autopilot | null = null;
  let saverStuck = 0;
  let saverLines = 0;
  /** The scripted rider takes the board: nothing it rides is scored, kept or saved at the car. */
  function saverRide(): void {
    ride.jumped = true;
    competition.paused = true;
    carSave.idle();
    saverPilot = new Autopilot(physics, spline, features);
    saverPilot.stylish = true;
    // Each line is ridden a little differently: another turn rhythm, the tricks in another order.
    saverPilot.targetSpeed = 16;
    saverPilot.period = 2.6 + ((saverLines % 3) - 1) * 0.3;
    saverPilot.trickN = saverLines * 3;
    saverLines++;
    setSource(saverPilot);
    saverStuck = 0;
  }
  /** The board is given back: on the summit, standing, as the game was left. (Into the headset: that start has already placed the rider.) */
  function saverDone(): void {
    if (source() === saverPilot) setSource(flatSource);
    saverPilot = null;
    saverCam.end(chase);
    saverPage.film(false);
    competition.paused = false;
    delete input.flip;
    delete input.spin;
    input.spot = 0;
    if (!xr.active) flow.restart();
  }
  /** Once a frame: begin the dream line when the menu is left alone at the start, film it, and give the board back at the first touch. */
  function updateSaver(dt: number, now: number): void {
    const s = physics.state, pad = findPad();
    let busy = false;
    if (pad) {
      for (let i = 0; i < pad.buttons.length && !busy; i++) busy = pad.buttons[i]?.pressed ?? false;
      for (let i = 0; i < pad.axes.length && !busy; i++) busy = Math.abs(pad.axes[i] ?? 0) > 0.35;
    }
    saver.pad(busy);
    const waiting = flow.state === 'hold' && s.holding && !ride.over && !summit.active && !foot.active;
    // Left standing at the start after Play: the menu comes back, and the dream line with it.
    if (saver.due && waiting && useMenu && !menu.open && !xr.active && room.state === 'off') {
      if (ride.mouse) document.exitPointerLock();
      callMenu();
    }
    const can = useMenu && menu.open && !xr.active && room.state === 'off';
    const change = saver.update(dt, saver.on ? can : can && waiting && menu.idle);
    if (change === 'start') {
      saverRide();
      saverPage.film(true);
      saverCam.begin(chase);
    } else if (change === 'stop') saverDone();
    if (!saver.on) return;
    saverCam.update(dt, chase, !s.grounded && !s.rail);
    // A line that has ended (buried, or stopped dead somewhere) or run long begins again from the top.
    saverStuck = !s.crashed && !s.holding && physics.speed < 0.6 ? saverStuck + dt : 0;
    if ((ride.over && now - ride.overAt > 1500) || saverStuck > 5 || saver.time > SAVER_LINE) {
      if (flow.restart()) { saverRide(); saver.time = 0; }
    }
  }
  return { update: updateSaver };
}
