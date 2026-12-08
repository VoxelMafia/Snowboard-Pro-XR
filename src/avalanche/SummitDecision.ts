import * as THREE from 'three';
import type { RiderInputState } from '../physics/Biomechanics';
import { AvalancheUi } from './AvalancheUi';
import { chooseLines, debrief, pickByBearing, stickPointer, type Debrief, type Line } from './LineChoice';
import type { SlopeWorld } from './SlopeHazard';
import { makeSnowpack, type Snowpack } from './Snowpack';
import { SummitGuide } from './SummitGuide';

/**
 * The summit go/no-go, wired for the game: builds the day and its lines when the rider arrives on
 * top, turns gaze / mouse / stick into a hover, holds the drop-in until a line is committed, and
 * keeps the debrief for the result card. One per game; the host calls begin() on every summit.
 */
export interface SummitPointer {
  /** Desktop mouse in normalised device coordinates, or null (VR, pointer locked, mouse away). */
  mouse: { x: number; y: number } | null;
  /** Gamepad left stick x, or 0. */
  stickX: number;
  /** The pad was the last thing touched. */
  pad: boolean;
  vr: boolean;
  /** A click this frame (a click is always a fresh press). */
  commit: boolean;
  /** Enter or pad A is down right now: it commits only when pressed anew after the boards opened. */
  held: boolean;
}

/** What draws the boards (AvalancheUi; a stub in headless tests). */
export type SummitView = Pick<AvalancheUi, 'update' | 'hide'>;

const yaw = (x: number, z: number): number => Math.atan2(-x, -z);

export class SummitDecision {
  snowpack: Snowpack | null = null;
  lines: Line[] = [];
  guide: SummitGuide | null = null;
  /** Result of the last committed run, for the result card. */
  last: Debrief | null = null;
  /** The line committed to this run (null before the call, or with the guide off). */
  chosen: Line | null = null;
  private readonly bearings: number[] = [];
  private fallYaw = 0;
  /** The pad's pointer yaw over the lines. */
  private padYaw = 0;
  private stepCommit = false;
  /** The commit button has been seen released since begin(): a press carried over (the heli launch) never commits. */
  private armed = false;
  private heldWas = true;
  /** The boards have been drawn: a VR step into stance counts only after that. */
  private shown = false;
  private readonly w = new Float64Array(2);
  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly dir = new THREE.Vector3();

  constructor(private readonly world: SlopeWorld, private readonly seed: number, readonly ui: SummitView = new AvalancheUi()) {}

  /** The rider is on the summit at (s0, lateral) of band centre `band`, world position (x, z). */
  begin(day: number, s0: number, lateral: number, band: number, x: number, z: number): void {
    this.snowpack = makeSnowpack(this.seed, day);
    this.lines = chooseLines(this.world, this.snowpack, s0, lateral, band, this.seed);
    this.guide = new SummitGuide(this.lines.length);
    this.last = null;
    this.chosen = null;
    this.armed = false;
    this.heldWas = true;
    this.shown = false;
    this.stepCommit = false;
    this.bearings.length = 0;
    // Each line's bearing: toward a point 70 m down it, seen from the hold.
    for (const l of this.lines) {
      this.world.toWorldXZ(s0 + 70, l.lateral, this.w);
      this.bearings.push(yaw(this.w[0]! - x, this.w[1]! - z));
    }
    this.world.toWorldXZ(s0 + 70, lateral, this.w);
    this.fallYaw = yaw(this.w[0]! - x, this.w[1]! - z);
    this.padYaw = this.fallYaw;
  }

  /** Still choosing: the rider is held at the top. */
  get active(): boolean {
    return !!this.guide?.active;
  }

  /** Bearings of the lines from the hold (world yaw), left to right. */
  get lineBearings(): readonly number[] {
    return this.bearings;
  }

  /**
   * Physics step while choosing: any drop-in (the VR step into stance, a pad pop, a lean) is held
   * back and read as a commit instead. Call after the input source has sampled.
   */
  gateInput(input: RiderInputState): void {
    if (!this.active) return;
    if (input.pop > 0 && this.shown) this.stepCommit = true;
    input.pop = 0;
    input.foreAft = 0;
    input.windup = 0;
  }

  /** Per frame while on the summit. Returns the line committed to this frame, else null. */
  frame(dt: number, camera: THREE.Camera, p: SummitPointer): Line | null {
    const g = this.guide, sp = this.snowpack;
    if (!g || !sp || !g.active) { this.ui.hide(); return null; }
    let look: number;
    if (p.pad && !p.vr) look = this.padYaw = stickPointer(this.padYaw, p.stickX, dt, this.bearings);
    else {
      if (p.mouse && !p.vr) {
        this.ndc.set(p.mouse.x, p.mouse.y);
        this.ray.setFromCamera(this.ndc, camera);
        this.dir.copy(this.ray.ray.direction);
      } else camera.getWorldDirection(this.dir);
      look = yaw(this.dir.x, this.dir.z);
    }
    const hover = pickByBearing(this.bearings, look);
    if (!p.held) this.armed = true;
    const press = this.armed && p.held && !this.heldWas;
    this.heldWas = p.held;
    const commit = (this.shown && p.commit) || press || this.stepCommit;
    this.stepCommit = false;
    const chosen = g.update(dt, hover, commit);
    if (chosen !== null) {
      this.ui.hide();
      const line = this.lines[chosen]!;
      this.last = debrief(line, this.lines);
      this.chosen = line;
      return line;
    }
    this.shown = true;
    this.ui.update(camera, sp, this.lines, this.bearings, this.fallYaw, g, g.prompt(p.vr, p.pad), p.vr ? 1 : 0.55);
    return null;
  }

  /** Stop the guide without a choice (tooling, or leaving the summit). */
  cancel(): void {
    this.guide = null;
    this.ui.hide();
  }

  /** The debrief for the result card: two short lines, or '' when no call was made. */
  debriefText(): string {
    const d = this.last;
    return d ? `${d.headline}\nLesson · ${d.concept}: ${d.lesson}` : '';
  }
}
