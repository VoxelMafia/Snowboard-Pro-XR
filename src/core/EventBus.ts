import type { StuntKind } from '../physics/Stunts';
import type { SuperKind } from '../physics/Bindings';
export type RunEndReason = 'crash' | 'edgeCatch' | 'bail' | 'quit';

export type LandingGrade = 'stomp' | 'sketchy' | 'bail';
export type BailReason = 'edgeCatch' | 'impact' | 'underRotated' | 'overFlipped' | 'grabbing' | 'railBalance' | 'balance' | 'caseKnuckle' | 'tree' | 'rock' | 'obstacle' | 'sink' | 'avalanche' | 'boardOff';

export type GrabKind = 'Indy' | 'Mute' | 'Method' | 'Melon' | 'Stalefish' | 'Japan' | 'Crail' | 'Roast beef' | 'Nose grab' | 'Tail grab';

export interface LandingEvent {
  grade: LandingGrade;
  /** Speed into the surface at touchdown, m/s. */
  impactSpeed: number;
  /** Board-vs-travel misalignment at touchdown, rad (0 = clean, switch counts as clean). */
  misalignment: number;
  /** Total yaw rotated in the air, rad (signed). */
  rotation: number;
  airTime: number;
  /** Seconds a grab was held in the air. */
  grabTime: number;
  /** True if the board touched down nose-backwards relative to take-off. */
  switchLanding: boolean;
  /** Rider was riding switch (non-natural stance) at take-off. */
  switchTakeoff: boolean;
  /** Total flip (pitch) rotation in the air, rad; + = backflip. */
  flip: number;
  /** Grab held longest in the air, or '' if none. */
  grabKind: GrabKind | '';
  /** 0..1 how hard the grab was tweaked (peak lean while holding it). */
  grabTweak: number;
  x: number;
  z: number;
  time: number;
  /** Super move held longest-ranked this air (feet out of the bindings), and for how long, s. */
  superKind?: SuperKind;
  superTime?: number;
  /** Where the weight came down along the board: 0 = centred, + = on the leading end, - = on the trailing end; beyond about 0.5 is off-centre. */
  weight?: number;
}

export interface GameEvents {
  edgeCatch: { speed: number; time: number };
  /** The rider wobbled toward an edge catch and recovered (peak = how close it got, 0..1). */
  edgeSave: { peak: number; speed: number; time: number };
  land: LandingEvent;
  takeoff: { time: number; fromLip: boolean; popped: boolean };
  /** ice: the 'rock' was a block of glacier ice. */
  bail: { reason: BailReason; ice?: boolean; time: number };
  /** A hit or mistake the rider is riding out (clipped a tree, landed a little short of the rotation). */
  stumble: { cause: BailReason; strength: number; time: number };
  /** The board locked onto a rail or log. `trick`: what it is doing there ("Lipslide"); `spinOn`: rad turned on the way on (+ = left). */
  railLock: { kind: 'rail' | 'box'; style: 'fiftyFifty' | 'boardslide'; time: number; trick?: string; spinOn?: number; /** Whole flips made in the air before getting on (+ = backflip), e.g. hopping from one rail to the next. */ flips?: number; /** The super move held in the air on the way on, and for how long, s. */ superKind?: SuperKind; superTime?: number; /** What it is: steel or wood (for the sound of it). */ surface?: 'metal' | 'wood'; /** On a line of pieces: its id, the piece got on and how many it has. */ line?: number; piece?: number; pieces?: number };
  /** Moved into another slide or press while still on the rail. */
  railTrick: { trick: string; time: number; /** A stunt with the feet out (Stunts.ts): paid by how long it is held, when it ends. */ stunt?: StuntKind };
  /** A stunt on or off a rail is over: how long the shape was held, s. */
  stuntEnd: { kind: StuntKind; held: number; time: number };
  /** The boots are hammered back into the bindings out of a stunt; `perfect`: timed to the moment. */
  strapIn: { from: StuntKind; perfect: boolean; time: number };
  /** The board touched rock and rode on: tapped, slashed or slid over it. `strength` 0..1 from the speed into it. */
  rockTouch: { strength: number; speed: number; time: number };
  railExit: { kind: 'rail' | 'box'; style: 'fiftyFifty' | 'boardslide'; distance: number; time: number; /** On a line of pieces: its id, the piece left, how many it has, and whether the board ran off that piece's far end (not hopped off early). */ line?: number; piece?: number; pieces?: number; end?: boolean };
  runEnd: { reason: RunEndReason; time: number };
  /** The rider released the start edge-hold and rolled in; switch = tail leading. */
  dropIn: { switchStance: boolean; time: number };
  /** Avalanche: the snowpack collapsed under the rider (the low thump; sound hooks in here). */
  whumpf: { strength: number };
  /** Avalanche: the slab broke loose above the rider. */
  slabRelease: { width: number };
  /** Living mountain: the snow on a tree came down beside the rider (`strength` 0..1). Sound hooks in here. */
  treeDump: { strength: number };
  /** Living mountain: a piece of the lip broke away under the rider at take-off. */
  lipBreak: { time: number };
  /** Rescue: the beacon beeped; `distance` (m) on its display, so the beep rate can rise as you close in. */
  beaconBeep: { distance: number };
  /** Rescue: the probe struck the buried partner (soft, giving); `depth` m. */
  probeStrike: { depth: number };
  /** Rescue: one shovel load moved; `effort` 0..1. */
  shovelDig: { effort: number };
  /** Rescue: the airway is clear (or too late); `minutes` on the game clock. */
  partnerFound: { outcome: 'saved' | 'injured' | 'lost'; minutes: number };
}

type Handler<T> = (payload: T) => void;

/** Typed synchronous event bus. Payload objects should be reused by emitters to avoid allocation. */
export class EventBus<E extends object = GameEvents> {
  private readonly handlers: { [K in keyof E]?: Handler<E[K]>[] } = {};
  on<K extends keyof E>(type: K, h: Handler<E[K]>): () => void {
    (this.handlers[type] ??= []).push(h);
    return () => {
      const list = this.handlers[type];
      if (list) list.splice(list.indexOf(h), 1);
    };
  }
  emit<K extends keyof E>(type: K, payload: E[K]): void {
    const list = this.handlers[type];
    if (list) for (let i = 0; i < list.length; i++) list[i]!(payload);
  }
}
