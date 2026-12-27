import type { EventBus } from '../core/EventBus';
import type { SurfaceType } from '../physics/SurfaceModel';
import { landingMix, railMix, type LandingMix, type RailMix } from './Contact';

/** Physics & environment snapshot fed to the sound engine each render frame. */
export interface RideAudioState {
  /** Board speed in m/s. */
  speed: number;
  /** True when the board is in contact with snow (not airborne and not on a rail). */
  grounded: boolean;
  /** True while waiting on the summit heel-edge hold before dropping in. */
  holding: boolean;
  /** True after a bail while the rider tumbles/slides to a stop. */
  crashed: boolean;
  /** Crash slide speed on snow, m/s. */
  crashSlideSpeed: number;
  /** True after the run-over card has appeared. */
  runOver: boolean;
  /** Signed board edge angle, rad (+ = toe, - = heel). */
  edgeAngle: number;
  /** Slip angle between board nose and velocity, rad (0 = pure rail carve, pi/2 = sideways brake check). */
  slipAngle: number;
  /** True when physics reports a clean locked-in carve. */
  carving: boolean;
  /** Surface under the board. */
  surface: SurfaceType;
  /** High-frequency board vibration / bump chatter, 0..1+. */
  chatter: number;
  /** Edge-catch wobble warning, 0..1. */
  wobble: number;
  /** Active park feature contact, or null. */
  rail: 'rail' | 'box' | null;
  /** What that is made of (steel when not said). */
  railSurface?: 'metal' | 'wood';
  /** Speed along it, m/s (the ride's speed when not said). */
  railSpeed?: number;
  /** How much of the board drags across it: 0 = straight along it, 1 = fully sideways or on nose or tail. */
  railAcross?: number;
  /** Dream whiteout / fade veil, 0..1 (gently softens highs during dream transition). */
  veil: number;
}

/** Computed per-stem target mix (pure, deterministic, unit-testable without Web Audio). */
export interface SoundMixTargets {
  glideGain: number;
  glideRate: number;
  glideCutoff: number;

  carveGain: number;
  carveRate: number;
  carveCutoff: number;
  carvePan: number;

  powderGain: number;
  powderRate: number;
  powderCutoff: number;

  crudGain: number;
  crudRate: number;

  windGain: number;
  windRate: number;
  windCutoff: number;
}

const SURFACE_HARDNESS: Readonly<Record<SurfaceType, number>> = {
  ice: 1.0,
  glacier: 1.0,
  windcrust: 0.78,
  groomer: 0.62,
  crud: 0.42,
  powder: 0.08,
  water: 0.3,
};

const SURFACE_POWDER: Readonly<Record<SurfaceType, number>> = {
  powder: 1.0,
  crud: 0.48,
  windcrust: 0.14,
  groomer: 0.0,
  ice: 0.0,
  glacier: 0.0,
  water: 0.0,
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Pure acoustic mix model calibrated against real GoPro snowboard footage (Winter 26/27 & Ifen Reels):
 * - Base snow crystal glide rises quickly from walking speed and brightens on hardpack/ice.
 * - Edge bite (`carve_edge`) responds to both high-angle locked carves AND sideways heel/toe speed checks (`sin(slip)`).
 * - Deep powder surf (`powder_surf`) blooms in off-piste powder/crud and during deep powder carves.
 * - Chopped crud chatter (`crud_chatter`) tracks surface roughness (`crud`/`windcrust`/`ice`), board `chatter`, and `wobble`.
 * - Alpine wind (`wind_rush`) swells nonlinearly with speed and opens up cleanly while airborne when snow goes silent.
 */
export function computeSoundMix(s: RideAudioState, out?: SoundMixTargets): SoundMixTargets {
  if (s.runOver) {
    return out ? Object.assign(out, RUN_OVER) : { ...RUN_OVER };
  }

  const activeSpeed = s.crashed ? s.crashSlideSpeed : s.holding ? 0 : s.speed;
  const speedNorm = clamp(activeSpeed / 24, 0, 1.35);
  const moving = smoothstep(0.35, 3.2, activeSpeed);
  const hard = SURFACE_HARDNESS[s.surface] ?? 0.6;
  const pow = SURFACE_POWDER[s.surface] ?? 0;
  const onSnow = s.grounded && !s.rail && !s.holding;
  const veilDuck = 1 - clamp(s.veil, 0, 1) * 0.55;

  // 1. Crystalline base snow glide (from 08_this_view).
  const glideSurface = (1 - pow * 0.68) * (0.65 + 0.35 * hard);
  const glideGain = onSnow ? moving * (0.18 + 0.34 * clamp(speedNorm, 0, 1)) * glideSurface * veilDuck : 0;
  const glideRate = clamp(0.78 + speedNorm * 0.42 + hard * 0.08, 0.72, 1.42);
  const glideCutoff = (1800 + speedNorm * 4800 + hard * 2600) * (1 - s.veil * 0.45);

  // 2. Steel-edge carve & heel/toe skid scrape (from 14_zero_clouds).
  const absEdge = Math.abs(s.edgeAngle);
  const edgeLoad = smoothstep(0.12, 0.78, absEdge);
  const skidLoad = Math.abs(Math.sin(s.slipAngle));
  const carveIntensity = clamp(edgeLoad * (s.carving ? 0.92 : 0.62) + skidLoad * 0.88, 0, 1.25);
  const carveSurface = 0.32 + 0.68 * hard;
  const carveGain = onSnow && !s.crashed
    ? moving * smoothstep(1.5, 8.0, activeSpeed) * carveIntensity * carveSurface * 0.58 * veilDuck
    : 0;
  const carveRate = clamp(0.84 + speedNorm * 0.32 + skidLoad * 0.14 + (hard - 0.5) * 0.12, 0.78, 1.45);
  const carveCutoff = (2400 + carveIntensity * 4500 + hard * 3200) * (1 - pow * 0.35);
  // Subtle stereo cue toward the active biting edge (+ = toe right, - = heel left).
  const carvePan = clamp(Math.sign(s.edgeAngle) * Math.min(1, absEdge * 1.4) * 0.32, -0.35, 0.35);

  // 3. Deep powder surf & billowing spray (from 06_sound_on).
  const crashPlow = s.crashed && s.grounded ? smoothstep(0.8, 7.0, s.crashSlideSpeed) * 0.85 : 0;
  const powderSurf = onSnow
    ? Math.max(crashPlow, moving * pow * (0.28 + 0.52 * clamp(speedNorm, 0, 1.1) + 0.30 * edgeLoad))
    : 0;
  const powderGain = clamp(powderSurf * 0.68 * veilDuck, 0, 0.78);
  const powderRate = clamp(0.82 + speedNorm * 0.34 + edgeLoad * 0.08, 0.75, 1.32);
  const powderCutoff = (1600 + speedNorm * 3600 + edgeLoad * 1800) * (1 - s.veil * 0.4);

  // 4. Chopped crud / ice board-flex chatter (from 05_chopped_still_sending).
  const roughSurface = s.surface === 'crud' ? 0.55 : s.surface === 'windcrust' ? 0.42 : s.surface === 'ice' || s.surface === 'glacier' ? 0.38 : 0.08;
  const chatterDrive = clamp(s.chatter * 0.85 + s.wobble * 0.65 + roughSurface * speedNorm * 0.75, 0, 1.2);
  const crudGain = onSnow && !s.crashed
    ? smoothstep(2.5, 9.0, activeSpeed) * chatterDrive * 0.46 * veilDuck
    : 0;
  const crudRate = clamp(0.86 + speedNorm * 0.36 + hard * 0.1, 0.8, 1.4);

  // 5. High-alpine wind rush (from 04_glacier_groomer): swells at high speed and opens in clean air.
  const airBoost = !s.grounded && !s.rail && !s.holding ? 1.28 : 1.0;
  const summitBreeze = s.holding ? 0.045 : 0.02;
  const windSpeedCurve = Math.pow(clamp(activeSpeed / 26, 0, 1.3), 1.55);
  const windGain = clamp((summitBreeze + windSpeedCurve * 0.52 * airBoost) * veilDuck, 0, 0.68);
  const windRate = clamp(0.76 + speedNorm * 0.44 + (airBoost - 1) * 0.12, 0.72, 1.42);
  const windCutoff = 380 + windSpeedCurve * 1450 * airBoost;

  if (!out) return { glideGain, glideRate, glideCutoff, carveGain, carveRate, carveCutoff, carvePan, powderGain, powderRate, powderCutoff, crudGain, crudRate, windGain, windRate, windCutoff };
  out.glideGain = glideGain; out.glideRate = glideRate; out.glideCutoff = glideCutoff;
  out.carveGain = carveGain; out.carveRate = carveRate; out.carveCutoff = carveCutoff; out.carvePan = carvePan;
  out.powderGain = powderGain; out.powderRate = powderRate; out.powderCutoff = powderCutoff;
  out.crudGain = crudGain; out.crudRate = crudRate;
  out.windGain = windGain; out.windRate = windRate; out.windCutoff = windCutoff;
  return out;
}

/** The mix once the run is over: copied, never handed out, so callers may change theirs. */
const RUN_OVER: Readonly<SoundMixTargets> = {
  glideGain: 0, glideRate: 0.85, glideCutoff: 1200,
  carveGain: 0, carveRate: 0.9, carveCutoff: 1800, carvePan: 0,
  powderGain: 0, powderRate: 0.9, powderCutoff: 1600,
  crudGain: 0, crudRate: 0.9,
  windGain: 0.02, windRate: 0.8, windCutoff: 450,
};

type LoopId = 'glide' | 'carve' | 'powder' | 'crud' | 'wind' | 'railScrape' | 'railRing' | 'woodSlide';
export type ShotId = 'dropIn' | 'takeoff' | 'landStomp' | 'landHeavy'
  | 'railOn1' | 'railOn2' | 'railOff' | 'woodOn' | 'landPowder1' | 'landPowder2' | 'landFirm1' | 'landFirm2' | 'landBig';

const LOOP_FILES: Record<LoopId, string> = {
  glide: 'audio/glide_groomer.mp3',
  carve: 'audio/carve_edge.mp3',
  powder: 'audio/powder_surf.mp3',
  crud: 'audio/crud_chatter.mp3',
  wind: 'audio/wind_rush.mp3',
  railScrape: 'audio/rail_scrape.mp3',
  railRing: 'audio/rail_ring.mp3',
  woodSlide: 'audio/wood_slide.mp3',
};

/** Loops whose end is blended into their start here, so any recording can take their place (public/audio/README.md). */
const BLENDED: ReadonlySet<string> = new Set<LoopId>(['railScrape', 'railRing', 'woodSlide']);

const SHOT_FILES: Record<ShotId, string> = {
  dropIn: 'audio/drop_in.mp3',
  takeoff: 'audio/takeoff_pop.mp3',
  landStomp: 'audio/land_stomp.mp3',
  landHeavy: 'audio/land_heavy.mp3',
  railOn1: 'audio/rail_on_1.mp3',
  railOn2: 'audio/rail_on_2.mp3',
  railOff: 'audio/rail_off.mp3',
  woodOn: 'audio/wood_on.mp3',
  landPowder1: 'audio/land_powder_1.mp3',
  landPowder2: 'audio/land_powder_2.mp3',
  landFirm1: 'audio/land_firm_1.mp3',
  landFirm2: 'audio/land_firm_2.mp3',
  landBig: 'audio/land_big.mp3',
};

/** Where in the clip from the footage the board comes down, s: before it there is a third of a second of flight. */
const HEAVY_HIT = 0.3;

interface LoopChannel {
  source: AudioBufferSourceNode | null;
  filter: BiquadFilterNode;
  panner: StereoPannerNode | null;
  gain: GainNode;
}

/** The loop's last tenth of a second blended into its first, and the silence an MP3 has at both ends left out. */
function blendLoop(ctx: AudioContext, from: AudioBuffer): AudioBuffer {
  const rate = from.sampleRate, skip = Math.round(0.05 * rate), over = Math.round(0.1 * rate), n = from.length - 2 * skip - over;
  if (n < 2 * over) return from;
  const to = ctx.createBuffer(from.numberOfChannels, n, rate);
  for (let c = 0; c < from.numberOfChannels; c++) {
    const a = from.getChannelData(c), b = to.getChannelData(c);
    b.set(a.subarray(skip, skip + n));
    for (let i = 0; i < over; i++) {
      const t = (i / over) * Math.PI * 0.5;
      b[i] = a[skip + i]! * Math.sin(t) + a[skip + n + i]! * Math.cos(t);
    }
  }
  return to;
}

/**
 * Real-footage snowboard sound engine powered by mastered GoPro audio from Winter 26/27 & Ifen Reels.
 * Lazily unlocks Web Audio on the first user gesture or XR session start; press M to mute/unmute.
 */
export class SoundSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly loops = new Map<LoopId, LoopChannel>();
  /** Everything that goes on and on: a landing pushes it down for a moment, so the hit is heard. */
  private bed: GainNode | null = null;
  /** All single hits, held under the ceiling together: a landing is up to four clips in the same moment. */
  private hits: DynamicsCompressorNode | null = null;
  /** The snow under the board, as of the last frame. */
  private surface: SurfaceType = 'powder';
  /** Takes turns between two takes of the same hit. */
  private take = false;
  private readonly landing = {} as LandingMix;
  private loading = false;
  private loaded = false;
  private _muted = false;
  private _volume = 1;
  private lastShotAt = 0;

  constructor(bus: EventBus, baseUrl = import.meta.env.BASE_URL ?? '/') {
    if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return;

    const unlock = (): void => {
      this.ensureStarted(baseUrl);
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyM' && !e.repeat) {
        this.muted = !this._muted;
      }
      unlock();
    });
    window.addEventListener('touchstart', unlock, { passive: true });

    bus.on('dropIn', () => {
      this.playOneShot('dropIn', 0.62, 0.96 + Math.random() * 0.08, 4500);
    });
    bus.on('takeoff', (e) => {
      this.playOneShot('takeoff', e.popped ? 0.55 : 0.34, e.popped ? 1.06 : 0.94, 5200);
    });
    bus.on('land', (e) => {
      this.land(e.impactSpeed, e.airTime, e.grade === 'sketchy');
    });
    bus.on('edgeSave', (e) => {
      this.playOneShot('takeoff', 0.22 + 0.28 * clamp(e.peak, 0, 1), 0.82, 3200);
    });
    bus.on('stumble', (e) => {
      this.playOneShot('landStomp', 0.28 + 0.35 * clamp(e.strength, 0, 1), 0.85, 2600);
    });
    bus.on('bail', () => {
      this.playOneShot('landHeavy', 0.82, 0.84, 3400);
    });
    bus.on('railLock', (e) => {
      this.railOn(e.surface === 'wood', 1);
    });
    bus.on('railExit', () => {
      if (this.railWood) this.layer('takeoff', 0.3, 0.8, 1800);
      else this.layer('railOff', 0.5, 0.95 + Math.random() * 0.1, 9000);
    });
    // The boots hammered back into the bindings: a deep thud with the click of the board on top.
    bus.on('strapIn', (e) => {
      const big = e.from !== 'Flamingo';
      this.playOneShot(big ? 'landHeavy' : 'landStomp', big ? 0.8 : 0.35, 1.05, 6000);
      if (big) this.railOn(false, e.perfect ? 0.8 : 0.6);
      if (e.perfect) this.playOneShot('landHeavy', 1, 0.7, 9000);
    });
  }

  /** Where a sound made elsewhere (the helicopter's rotor) joins the mix; null before the page may play any. */
  get out(): { ctx: AudioContext; node: AudioNode } | null {
    if (!this.ctx || !this.master || !this.asked) return null;
    return (this.outlet ??= { ctx: this.ctx, node: this.master });
  }
  private outlet: { ctx: AudioContext; node: AudioNode } | null = null;

  get muted(): boolean {
    return this._muted;
  }

  set muted(m: boolean) {
    this._muted = m;
    this.level();
  }

  /** 0 .. 1, the player's own setting. */
  set volume(v: number) {
    this._volume = v;
    this.level();
  }

  private level(): void {
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(this._muted ? 0 : 0.9 * this._volume, this.ctx.currentTime, 0.04);
  }

  get state(): string {
    if (this._muted) return 'muted';
    if (!this.ctx || !this.asked) return 'standby';
    return this.ctx.state === 'running' ? (this.loaded ? 'on' : 'loading') : this.ctx.state;
  }

  /** Call when entering WebXR or starting an interactive run to ensure context is active. */
  wake(baseUrl = import.meta.env.BASE_URL ?? '/'): void {
    this.ensureStarted(baseUrl);
  }

  /** A press has asked for sound (before one the browser keeps it silent). */
  private asked = false;

  /** Set up in silence while the page loads: opening the sound output takes some 80 ms, too long for the frame of the first press. */
  prepare(): void {
    if (typeof AudioContext === 'undefined') return;
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext({ latencyHint: 'interactive' });
      } catch {
        return;
      }
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 3.5;
      comp.attack.value = 0.006;
      comp.release.value = 0.16;

      this.master = this.ctx.createGain();
      this.master.gain.value = this._muted ? 0 : 0.9 * this._volume;
      this.bed = this.ctx.createGain();
      comp.connect(this.bed);
      this.bed.connect(this.master);
      this.master.connect(this.ctx.destination);
      this.hits = this.ctx.createDynamicsCompressor();
      this.hits.threshold.value = -12;
      this.hits.knee.value = 10;
      this.hits.ratio.value = 6;
      this.hits.attack.value = 0.002;
      this.hits.release.value = 0.14;
      // (the browser's compressor turns everything up by what it could have taken away: down again by that)
      const down = this.ctx.createGain();
      down.gain.value = 0.66;
      this.hits.connect(down);
      down.connect(this.master);

      for (const id of Object.keys(LOOP_FILES) as LoopId[]) {
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 2400;
        filter.Q.value = id === 'carve' ? 0.85 : 0.5;
        const panner = typeof this.ctx.createStereoPanner === 'function' ? this.ctx.createStereoPanner() : null;
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        if (panner) {
          filter.connect(panner);
          panner.connect(gain);
        } else {
          filter.connect(gain);
        }
        gain.connect(comp);
        this.loops.set(id, { source: null, filter, panner, gain });
      }
    }
  }

  private ensureStarted(baseUrl: string): void {
    this.prepare();
    if (!this.ctx) return;
    this.asked = true;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    if (!this.loading && !this.loaded) {
      this.loading = true;
      void this.loadAll(baseUrl);
    }
  }

  private async loadAll(baseUrl: string): Promise<void> {
    if (!this.ctx) return;
    const prefix = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const entries: [string, string][] = [
      ...Object.entries(LOOP_FILES),
      ...Object.entries(SHOT_FILES),
    ];
    await Promise.all(
      entries.map(async ([key, rel]) => {
        try {
          const res = await fetch(`${prefix}${rel}`);
          if (!res.ok || !this.ctx) return;
          const arr = await res.arrayBuffer();
          const buf = await this.ctx.decodeAudioData(arr);
          this.buffers.set(key, BLENDED.has(key) ? blendLoop(this.ctx, buf) : buf);
        } catch {
          // Keep running gracefully if an asset fails to fetch offline.
        }
      }),
    );
    this.loaded = true;
    this.startLoopSources();
  }

  private startLoopSources(): void {
    if (!this.ctx) return;
    for (const [id, ch] of this.loops) {
      if (ch.source) continue;
      const buf = this.buffers.get(id);
      if (!buf) continue;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      // Trim LAME MP3 encoder lead-in/lead-out padding for 100% seamless gapless wraparound.
      if (buf.duration > 0.25 && !BLENDED.has(id)) {
        src.loopStart = 0.032;
        src.loopEnd = Math.max(0.15, buf.duration - 0.038);
      }
      // Stagger initial phases so loops never align artificially.
      const offset = (buf.duration * 0.5) * Math.random();
      src.connect(ch.filter);
      src.start(0, offset);
      ch.source = src;
    }
  }

  playOneShot(id: ShotId, volume: number, rate: number, cutoffHz: number): void {
    if (!this.ctx || this.ctx.state !== 'running' || this._muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastShotAt < 0.035) return;
    this.lastShotAt = now;
    this.layer(id, volume, rate, cutoffHz);
  }

  /** One clip, also several in the same moment; `from`: where in it to begin, s (the start of an MP3 is silent, so a hit would come late). */
  private layer(id: ShotId, volume: number, rate: number, cutoffHz: number, from = 0.025): void {
    if (!this.ctx || this.ctx.state !== 'running' || this._muted) return;
    const now = this.ctx.currentTime;
    const buf = this.buffers.get(id);
    if (!buf || !this.hits || volume <= 0.01) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = clamp(rate, 0.65, 1.45);

    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = clamp(cutoffHz, 600, 14000);

    const g = this.ctx.createGain();
    g.gain.value = clamp(volume, 0, 1);
    if (from > 0.03) {
      // Begun in the middle of a clip: eased in over some thousandths of a second, or it cracks.
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(clamp(volume, 0, 1), now + 0.012);
    }

    src.connect(flt);
    flt.connect(g);
    g.connect(this.hits);
    src.start(now, from);
  }

  /** The board comes down on snow: what it lands in, over the clip from the footage. */
  private land(impact: number, air: number, sketchy: boolean): void {
    // (a fall right after it has a clip of its own: not both on top of each other)
    if (this.ctx) this.lastShotAt = this.ctx.currentTime;
    const m = landingMix(this.surface, impact, air, sketchy, this.landing);
    this.take = !this.take;
    const rate = 0.94 + Math.random() * 0.12;
    this.layer(this.take ? 'landPowder1' : 'landPowder2', m.powder, rate, m.cutoff);
    this.layer(this.take ? 'landFirm1' : 'landFirm2', m.firm, rate, m.cutoff);
    this.layer('landBig', m.big, 0.95 + Math.random() * 0.1, 6000);
    if (m.heavy) this.layer('landHeavy', m.footage, 0.92 + Math.random() * 0.1, 7000, HEAVY_HIT);
    else this.layer('landStomp', m.footage, 0.96 + Math.random() * 0.1, 6700);
    this.dip(m.dip);
  }

  /** The board comes down on steel or wood. */
  private railOn(wood: boolean, strength: number): void {
    this.take = !this.take;
    if (wood) this.layer('woodOn', 0.85 * strength, 0.92 + Math.random() * 0.16, 7000);
    else this.layer(this.take ? 'railOn1' : 'railOn2', 0.95 * strength, 0.95 + Math.random() * 0.1, 7000);
    this.dip(0.3 * strength);
  }

  /** Wind and slide step back by `much` for a tenth of a second. */
  private dip(much: number): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.bed) return;
    const g = this.bed.gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(1 - much, now, 0.008);
    g.setTargetAtTime(1, now + 0.1, 0.14);
  }

  /** Reused every frame by update(). */
  private readonly mix = {} as SoundMixTargets;
  private readonly rail = {} as RailMix;
  private railWood = false;

  private apply(id: LoopId, t: number, gain: number, rate: number, cutoff: number, pan = 0): void {
    const ch = this.loops.get(id);
    if (!ch) return;
    const tau = 0.045;
    ch.gain.gain.setTargetAtTime(gain, t, tau);
    ch.filter.frequency.setTargetAtTime(clamp(cutoff, 200, 14000), t, tau);
    if (ch.source) ch.source.playbackRate.setTargetAtTime(rate, t, 0.06);
    if (ch.panner) ch.panner.pan.setTargetAtTime(pan, t, 0.06);
  }

  /** Update continuous audio stems each render frame. */
  update(state: RideAudioState): void {
    this.surface = state.surface;
    if (state.rail) this.railWood = state.railSurface === 'wood';
    if (!this.ctx || this.ctx.state !== 'running') return;
    const mix = computeSoundMix(state, this.mix);
    const t = this.ctx.currentTime;

    this.apply('glide', t, mix.glideGain, mix.glideRate, mix.glideCutoff);
    this.apply('carve', t, mix.carveGain, mix.carveRate, mix.carveCutoff, mix.carvePan);
    this.apply('powder', t, mix.powderGain, mix.powderRate, mix.powderCutoff);
    this.apply('crud', t, mix.crudGain, mix.crudRate, 4600);
    this.apply('wind', t, mix.windGain, mix.windRate, mix.windCutoff);

    const r = railMix(state, this.rail);
    this.apply('railScrape', t, r.scrape, r.rate, r.cutoff);
    this.apply('railRing', t, r.ring, 1, r.ringCutoff);
    this.apply('woodSlide', t, r.wood, r.rate, r.cutoff);
  }
}
