import type * as THREE from 'three';
import type { SoundSystem } from '../audio/SoundSystem';
import type { Campaign } from '../campaign/Campaign';
import type { EventBus } from '../core/EventBus';
import type { RunFlow } from '../flow/RunFlow';
import type { OnFoot } from '../foot/OnFoot';
import type { GameMenu } from '../menu/GameMenu';
import type { Settings } from '../menu/Settings';
import type { Room } from '../net/Room';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { Competition } from '../score/Competition';
import type { MountainClient } from '../terrain/MountainClient';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { World } from '../terrain/MountainWorld';
import type { TrickTracker } from '../training/TrickTracker';
import type { QualityProfile } from '../vr/QualityProfile';
import type { XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';

/** What the game is made of, for features that hook themselves in (Extras) and for the modules main.ts is split into. */
export interface Game {
  readonly params: URLSearchParams;
  readonly seed: number;
  readonly quality: QualityProfile;
  readonly settings: Settings;
  /** Opened by a tool, at a place or in a mode of its own: no menu, no dream. */
  readonly tooling: boolean;

  readonly world: World;
  readonly spline: SlopeSpline;
  readonly features: FeaturePlacer;
  readonly terrain: ChunkGenerator;
  /** The near ground as drawn: its snow, and a thread that lays out ground (null: none on this device). */
  readonly ground: { readonly material: THREE.Material; readonly thread: MountainClient | null };
  /** All that stands under the open sky, for who hides it while the rider is deep under the snow. */
  readonly outside: readonly (THREE.Object3D | null | undefined)[];

  readonly bus: EventBus;
  readonly physics: SnowboardPhysics;
  readonly tricks: TrickTracker;
  readonly flow: RunFlow;
  readonly foot: OnFoot;
  /** Where the rider is and how the ride stands. An extra only reads it: the rider is moved through physics or the flow. */
  readonly ride: Ride;

  readonly competition: Competition;
  readonly campaign: Campaign;
  readonly room: Room;

  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** Render space = world - origin; it moves with the rider every kilometre. */
  readonly origin: THREE.Vector3;
  readonly xr: XRMode;
  readonly menu: GameMenu;
  readonly sound: SoundSystem;

  /** Big words over the ride, with a small line under them. */
  say(text: string, small?: string): void;
  /** Felt in the hands, on the pad and on the headset's controllers alike: 0..1, seconds. */
  feel(strength: number, seconds: number): void;
}
