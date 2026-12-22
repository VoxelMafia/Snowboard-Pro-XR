import type { FlagStore } from '../flow/DreamPolicy';

/**
 * How the headset ride feels. `calm` is for a first try and for anyone who gets queasy: the rider is
 * watched from behind by a camera that glides, at an easy speed, sitting and facing forward, with no
 * tricks. `full` is the game as built: through the rider's own eyes, full speed, the view turning with flips.
 */
export type VrRide = 'calm' | 'full';

const RIDE = 'sbx.vrRide';
const MINUTE = 'sbx.vrMinute';

/** Easy speed of the very first minute and of calm rides after it, m/s. Queasiness grows from 3 to 10 m/s and hardly beyond (So, Lo & Ho 2001). */
export const FIRST_SPEED = 7, CALM_SPEED = 10;
/** Seconds of riding before the first ride stops by itself and asks how it was. */
export const FIRST_SECONDS = 60;

/** The player's choice, remembered on this device. Nobody has to choose: the first ride in a headset is the calm minute. */
export class VrRidePolicy {
  /** forced: ?vrride=calm|full, for tests and links. */
  constructor(private readonly store: FlagStore, private readonly forced: string | null = null) {}

  get ride(): VrRide {
    const v = this.forced ?? this.store.get(RIDE);
    return v === 'full' ? 'full' : 'calm';
  }
  set ride(v: VrRide) { this.store.set(RIDE, v); }

  /** The first calm ride: slower, and over after a minute. */
  get firstMinute(): boolean { return this.ride === 'calm' && this.store.get(MINUTE) !== '1'; }
  minuteDone(): void { this.store.set(MINUTE, '1'); }

  get topSpeed(): number { return this.firstMinute ? FIRST_SPEED : CALM_SPEED; }
}

/** How far below the top speed the pull starts: on an ordinary slope gravity then settles the rider at about `top`, m/s. */
const EASE = 1.5;
/** Holds a velocity near `top`: nothing well below it, a soft pull that grows above, so there is never a jolt. In place. */
export function easySpeed(v: { x: number; y: number; z: number }, top: number, dt: number): void {
  const speed = Math.hypot(v.x, v.y, v.z), from = top - EASE;
  if (speed <= from) return;
  const k = 1 - Math.min(1, dt * 2.5) * (1 - from / speed);
  v.x *= k; v.y *= k; v.z *= k;
}

/** The page's choice between the two, in plain words: one button that a press turns over. */
export function rideButton(policy: VrRidePolicy): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'vr-ride';
  const name = document.createElement('strong'), what = document.createElement('span');
  b.append(name, what);
  const show = (): void => {
    const calm = policy.ride === 'calm';
    name.textContent = calm ? 'VR ride: calm' : 'VR ride: full';
    what.textContent = calm
      ? `From behind the rider, slower, sitting down.${policy.firstMinute ? ' Your first ride lasts one minute.' : ''} Press for the full ride.`
      : 'Through your own eyes, full speed, flips turn the view. Press for the calm ride.';
  };
  b.onclick = () => { policy.ride = policy.ride === 'calm' ? 'full' : 'calm'; show(); };
  // (Back from the headset the choice may have changed in there.)
  addEventListener('focus', show);
  show();
  return b;
}
