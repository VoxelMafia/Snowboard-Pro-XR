import * as THREE from 'three';

/**
 * What the loose ends of the rider's clothes do: the hem hangs behind when the body stops or turns, swings up
 * on a landing and streams with the wind of the ride; the hood nods after it. Two damped weights, worked out
 * once a frame in the world and read by every shell the rider wears (BodyShell.commit), from outside and from
 * their own eyes alike. Offsets in metres.
 */
export const swing = { hem: new THREE.Vector3(), hood: new THREE.Vector3(), gust: 0, phase: 0 };

/** Swings a second, share of critical damping, share of the body's own pushes that reach it, and the furthest it gets. */
const HEM = { rate: 1.6, damp: 0.34, push: 0.24, most: 0.12 }, HOOD = { rate: 2.5, damp: 0.3, push: 0.2, most: 0.045 };
/** Wind on the hem, metres of drift at 1 (m/s)^2. */
const DRAG = 1.8e-4;

const last = new THREE.Vector3(), push = new THREE.Vector3(), now = new THREE.Vector3(), f = new THREE.Vector3();
const hemV = new THREE.Vector3(), hoodV = new THREE.Vector3();

function move(x: THREE.Vector3, v: THREE.Vector3, k: typeof HEM, wind: number, dt: number): void {
  const w = 2 * Math.PI * k.rate;
  f.copy(now).multiplyScalar(-wind * now.length()).sub(x).multiplyScalar(w * w).addScaledVector(v, -2 * k.damp * w).addScaledVector(push, -k.push);
  v.addScaledVector(f, dt);
  x.addScaledVector(v, dt);
  const l = x.length();
  if (l > k.most) { x.multiplyScalar(k.most / l); v.multiplyScalar(0.5); }
}

/** Once a frame: the body's velocity in the world, m/s. */
export function swingCloth(dt: number, vx: number, vy: number, vz: number): void {
  dt = Math.min(dt, 1 / 20);
  if (dt <= 0) return;
  now.set(vx, vy, vz);
  push.subVectors(now, last);
  last.copy(now);
  // (put somewhere else, not thrown there)
  if (push.lengthSq() > 400) push.set(0, 0, 0);
  push.multiplyScalar(1 / dt).clampLength(0, 60);
  for (let i = 0; i < 2; i++) {
    move(swing.hem, hemV, HEM, DRAG, dt / 2);
    move(swing.hood, hoodV, HOOD, DRAG * 0.3, dt / 2);
  }
  const speed = now.length();
  swing.gust = 0.012 * Math.min(1, speed / 20) ** 1.5;
  swing.phase = (swing.phase + dt * (6 + speed * 1.1)) % (2 * Math.PI * 100);
}
