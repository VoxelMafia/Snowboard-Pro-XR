import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ChaseCamera, CLOSE_CHASE, type ChaseCameraConfig } from '../src/render/ChaseCamera';

interface Frame { air: boolean; left: number; size: number; roll: number; rider: number; landing: number; landingIn: boolean; over: number; turn: number; bird: number }

/** Down a slope of `slope` degrees at v m/s: straight, in linked turns, or off a lip into `flight` seconds of air at 6 s. */
function ride(cfg: ChaseCameraConfig, slope: number, v: number, flight = 0, swing = 0, setup?: (c: ChaseCamera) => void): Frame[] {
  const g = Math.tan((slope * Math.PI) / 180), ground = (_x: number, z: number): number => g * z, dt = 1 / 60;
  const chase = new ChaseCamera(cfg), cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 6000);
  setup?.(chase);
  const p = new THREE.Vector3(), d = new THREE.Vector3(), q = new THREE.Quaternion(), land = new THREE.Vector3(), t = new THREE.Vector3(), out: Frame[] = [];
  const see = (x: number, y: number, z: number): THREE.Vector3 => t.set(x, y, z).project(cam);
  let air = false, vy = 0;
  for (let f = 0; f < 600; f++) {
    const yaw = swing * Math.sin((f * dt * 2 * Math.PI) / 3.4);
    d.set(Math.sin(yaw), -g * Math.cos(yaw), -Math.cos(yaw)).normalize();
    const vx = d.x * v, vz = d.z * v;
    p.x += vx * dt; p.z += vz * dt;
    if (flight && f === 360) { air = true; vy = d.y * v + (flight * 9.81) / 2; }
    const gy = ground(p.x, p.z);
    if (air) { vy -= 9.81 * dt; p.y += vy * dt; if (p.y <= gy && f > 365) { p.y = gy; air = false; } } else p.y = gy;
    const a = vy - g * vz, left = air ? (a + Math.sqrt(a * a + 19.62 * (p.y - gy))) / 9.81 : 0;
    if (air) { land.set(p.x + vx * left, 0, p.z + vz * left); land.y = ground(land.x, land.z); d.set(vx, vy, vz); } else d.multiplyScalar(v);
    const speed = d.length();
    chase.update(dt, cam, p, d.divideScalar(speed), speed, ground, air);
    cam.updateMatrixWorld();
    const foot = see(p.x, p.y, p.z).y, head = see(p.x, p.y + 1.6, p.z).y, l = see(land.x, land.y, land.z), ly = l.y, inside = Math.abs(l.x) < 0.95 && Math.abs(ly) < 0.95;
    const turn = f ? (q.angleTo(cam.quaternion) * 180) / Math.PI / dt : 0;
    q.copy(cam.quaternion);
    out.push({
      air, left, size: (head - foot) * 50, roll: Math.abs(Math.asin(t.set(1, 0, 0).applyQuaternion(cam.quaternion).y)) * 57.3, rider: (foot + head) / 2,
      landing: ly, landingIn: inside, over: cam.position.y - p.y, turn, bird: chase.airView,
    });
  }
  return out;
}

describe('the close chase camera', () => {
  it('keeps the rider about a third of the picture high, slow or fast, and the horizon all but level', () => {
    for (const slope of [12, 28]) for (const v of [8, 15, 22]) for (const swing of [0, 0.7]) {
      for (const f of ride(CLOSE_CHASE, slope, v, 0, swing).slice(300)) {
        expect(f.size, `${slope} degrees, ${v} m/s`).toBeGreaterThan(26);
        expect(f.size).toBeLessThan(39);
        expect(f.roll).toBeLessThan(2);
      }
    }
  });

  it('in a big air climbs over the rider with the landing in the picture ahead of them, and is down again for the touchdown', () => {
    for (const slope of [12, 28]) for (const v of [15, 22]) {
      const all = ride(CLOSE_CHASE, slope, v, 2.4), fly = all.filter((f) => f.air), mid = fly[Math.floor(fly.length / 2)]!, last = fly.at(-1)!;
      expect(fly.every((f) => f.landingIn)).toBe(true);
      expect(mid.over).toBeGreaterThan(4);
      expect(mid.landing - mid.rider).toBeGreaterThan(0.12); // (above the rider in the picture, not hidden behind them)
      expect(last.bird).toBeLessThan(0.15);
      expect(last.over).toBeLessThan(mid.over - 1.5);
      expect(Math.max(...all.slice(120).map((f) => f.turn))).toBeLessThan(75); // (glides, never whips)
    }
  });

  it('stays where it is for a hop, and under a roof', () => {
    expect(Math.max(...ride(CLOSE_CHASE, 20, 15, 0.8).map((f) => f.bird))).toBeLessThan(0.02);
    expect(Math.max(...ride(CLOSE_CHASE, 20, 15, 2.4, 0, (c) => { c.noAirView = true; }).map((f) => f.bird))).toBe(0);
  });

  it('forgets the air view when it is reset in mid air', () => {
    const c = new ChaseCamera(CLOSE_CHASE), cam = new THREE.PerspectiveCamera(), p = new THREE.Vector3(0, 30, 0), d = new THREE.Vector3(0, 0, -1);
    for (let i = 0; i < 60; i++) c.update(1 / 60, cam, p, d, 12, () => 0, true);
    expect(c.airView).toBeGreaterThan(0.3);
    c.reset();
    c.update(1 / 60, cam, p, d, 12, () => 0, false);
    expect(c.airView).toBe(0);
  });

  it('comes round cleanly when the ride starts the other way: one way round, no spin, no dive over the rider', () => {
    const c = new ChaseCamera(CLOSE_CHASE), cam = new THREE.PerspectiveCamera(), p = new THREE.Vector3(), d = new THREE.Vector3(), f = new THREE.Vector3(), q = new THREE.Quaternion();
    const flat = (): number => 0, dt = 1 / 60;
    for (let i = 0; i < 60; i++) c.update(dt, cam, p, d.set(0, 0, -1), 5, flat);
    let speed = 0, way = 0;
    for (let i = 0; i < 300; i++) {
      // off again the other way, the line itself swinging across the half turn
      const yaw = Math.PI + 0.3 * Math.sin(i / 15);
      speed = Math.min(8, speed + 0.07); d.set(Math.sin(yaw), 0, -Math.cos(yaw)); p.addScaledVector(d, speed * dt);
      cam.getWorldDirection(f); q.copy(cam.quaternion); const x = f.x, z = f.z;
      c.update(dt, cam, p, d, speed, flat); cam.updateMatrixWorld(); cam.getWorldDirection(f);
      expect(q.angleTo(cam.quaternion) / dt).toBeLessThan(3.2);
      expect(f.y).toBeGreaterThan(-0.6);
      way += Math.atan2(x * f.z - z * f.x, x * f.x + z * f.z);
    }
    expect(Math.abs(Math.abs(way) - Math.PI)).toBeLessThan(0.5);
  });
});
