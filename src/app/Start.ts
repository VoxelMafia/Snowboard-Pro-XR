import * as THREE from 'three';
import type { SoundSystem } from '../audio/SoundSystem';
import { trackNo, TRACKS } from '../campaign/Tracks';
import { markStage } from '../core/ConsoleBoot';
import type { HeliRide } from '../heli/HeliRide';
import type { Framing } from '../menu/Framing';
import type { GameMenu } from '../menu/GameMenu';
import type { PostFX } from '../render/PostFX';
import type { RiderModel } from '../render/RiderModel';
import type { RiderShadow } from '../render/RiderShadow';
import type { TrailMap } from '../render/TrailMap';
import { drawAhead, drawnOut, warmScene, type Warming } from '../render/WarmShaders';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import { sectionsRound } from '../terrain/StartSections';
import type { QualityProfile } from '../vr/QualityProfile';
import { loading, type Ready } from './Loading';
import type { buildMountainViews } from './MountainViews';
import { settle, type OfflineApp } from './Offline';
import type { Ride } from './Ride';

export interface StartDeps extends Pick<ReturnType<typeof buildMountainViews>, 'terrainView' | 'powderPatch' | 'farView' | 'wholeView'> {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; post: PostFX | null; quality: QualityProfile;
  terrain: ChunkGenerator; features: FeaturePlacer; trailMap: TrailMap; ownShade: RiderShadow | null; riderModel: RiderModel;
  ride: Ride; sound: SoundSystem; menu: GameMenu; framing: Framing; heliRide: HeliRide;
  /** The menu's helicopter is there: none of one's own has to be built. */
  heli: boolean;
  /** Lets the shaders of VR on a PC be made, once the game runs (null: none are needed). */
  vrShaders: (() => void) | null;
  /** Keeps the game on the device, from the first pictures on. */
  app: OfflineApp;
  /** A picture of the running game. */
  animate(t: number, frame?: XRFrame): void;
}

/** One depth material for each kind of shadow caster. */
function shareDepth(scene: THREE.Scene): void {
  // Every shadow caster without a depth material of its own shares one inside three, which then looks up
  // another shader each time the caster changes between plain, instanced and skinned: many times a frame.
  const depthMats = new Map<string, THREE.MeshDepthMaterial>();
  scene.traverse((o) => {
    const m = o as THREE.InstancedMesh;
    const kind = m.isInstancedMesh ? (m.instanceColor ? 'instanced, coloured' : 'instanced') : (o as THREE.SkinnedMesh).isSkinnedMesh ? 'skinned' : '';
    if (!kind || !m.castShadow || m.customDepthMaterial) return;
    if (!depthMats.has(kind)) depthMats.set(kind, new THREE.MeshDepthMaterial());
    m.customDepthMaterial = depthMats.get(kind)!;
  });
}

/** From the last line of main.ts's making to the first picture of the live mountain, behind the loading screen. */
export function startGame(deps: StartDeps): void {
  const { renderer, scene, camera, post, quality, terrain, terrainView, powderPatch, farView, wholeView, features, trailMap, ownShade, riderModel, ride, sound, menu, framing, heliRide, heli, vrShaders, app, animate } = deps;
  shareDepth(scene);
  // Shaders first: a material compiled when it first comes into view (the first birch, the first
  // boulder) freezes the ride for a tenth of a second or more. The browser compiles them side by side
  // here; if a driver is slow about it the game starts anyway. The mountain is built in the meantime.
  markStage('building the mountain and its shaders');
  loading.mark('code');
  /**
   * The park and backcountry sections round the start, one a tick, nearest first, while this thread only
   * waits on the mountain. Else the first frame lays them all out at once for the rails, tunnels and
   * kickers it draws: half a second and more frozen as the game appears. True once all are there.
   */
  const layOutStart = (): boolean => {
    // (the kickers' reach: what KickerRenderer lays out, two sections an update, once the game runs)
    const { k0, k1, b0, b1 } = sectionsRound(features, ride.s, ride.l, (quality.nearAhead + Math.max(0, quality.farAhead)) * terrain.chunkLength, quality.name === 'desktop' ? 800 : 400), bc = features.bandOf(ride.l);
    for (let d = 0; d <= k1 - k0 + Math.max(bc - b0, b1 - bc); d++) for (let k = k0; k <= Math.min(k1, k0 + d); k++) {
      const db = d - (k - k0);
      for (let i = 0; i < 2; i++) {
        const b = i === 0 ? bc - db : bc + db;
        if (b < b0 || b > b1 || (i === 1 && db === 0) || features.sectionReady(k, b)) continue;
        features.section(k, b);
        return false;
      }
    }
    return true;
  };
  /** What the loading screen shows. */
  const ready: Ready = { shaders: 0, snow: 0, laid: 0 };
  loading.tell(ready);
  // The tracks too, one a tick: else the first pick stops to lay them all out. But the start does not wait for them, so only
  // once all shaders are asked for; what is left then (on a later visit, whose shaders the browser has) goes on under the menu.
  let laid = 0, waits = false;
  const trial = new URLSearchParams(location.search).get('rings') ?? '';
  const rings = setInterval(() => { // TRIAL
    if (farView && farView.built === 1) loading.mark('far'); if (wholeView && wholeView.built === 1) loading.mark('whole');
    if ((farView?.built ?? 1) === 1 && (wholeView?.built ?? 1) === 1) clearInterval(rings);
  }, 20);
  const prebuild = setInterval(() => { if (waits && laid < TRACKS.length) trackNo(laid++); terrain.prefetch(ride.s, ride.l); terrainView.update(ride.s, ride.l); if (trial !== 'wait' || snowThere) { farView?.update(ride.s, ride.l); wholeView?.update(ride.s, ride.l); } const hits = layOutStart(); ready.snow = terrainView.built; ready.laid = (Number(hits) + laid / TRACKS.length) / 2; loading.tell(ready); }, 0);
  let shadersLit: Promise<void>;
  const snowFirst = [terrainView.group, ...(powderPatch ? [powderPatch.mesh] : []), ...(farView ? [farView.group] : []), ...(wholeView ? [wholeView.group] : [])];
  const warm = (first: readonly THREE.Object3D[], all = true, on: Warming = {}): Promise<void> => (post ? post.warm(first, all, on) : warmScene(renderer, scene, camera, null, first, all, on));
  const later = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  // (the first frame stands still until the snow's shaders are there, so they are waited for, however long; the rest is left out of the picture until it is ready)
  let restLit: Promise<void>, waiting = true, snowThere = false;
  const snowLit = new Promise<void>((first) => { restLit = new Promise((rest) => { shadersLit = warm(snowFirst, true, { first, rest, tell: (done) => { ready.shaders = done; }, asked: () => { waits = true; }, perFrame: 8 }); }); });
  // (the clothes come over the net, after the round above has begun: a round of their own)
  const clothesLit = riderModel.ready.then(() => Promise.all([warm([riderModel.root], false), ownShade?.warm(renderer)]));
  // (all of it is drawn once before the first picture, which else stands still for it; with the snow, where that is there already. The start waits until the graphics card is through with it: else the work is only put off into the first pictures)
  const drawnOnce = Promise.all([restLit!, clothesLit]).then(() => { if (!waiting) return; drawAhead(scene, snowThere ? [] : snowFirst, () => { if (post) post.render(0); else renderer.render(scene, camera); loading.mark('drawn ahead'); }); return drawnOut(renderer).then(() => loading.mark('drawn')); }).catch(console.error);
  sound.prepare();
  void snowLit.then(() => { snowThere = true; loading.mark('snow shaders'); });
  void Promise.race([Promise.all([shadersLit!, drawnOnce, trailMap.warm(renderer), ownShade?.warm(renderer)]).then(() => loading.mark('all shaders')), Promise.all([snowLit, later(6000)]), later(15000)])
    .catch(() => undefined)
    // (and the near snow round the rider: else the first frames show the coarse ring, the kickers soft
    // mounds without their walls and lines, and the rider sunk into it, until the near tiles land; and
    // every section laid out: else the first second of the ride stutters with it)
    .then(() => new Promise<void>((done) => {
      ready.shaders = 1;
      loading.mark('shaders waited for');
      const until = performance.now() + 8000;
      const wait = (): void => {
        let ready = true; // (an error here must not leave the start picture standing for ever: the game shows it, or rides on)
        try { const c = terrainView.covered; ready = c.y > c.x && layOutStart(); } catch (e) { console.error(e); }
        if (terrainView.covered.y > terrainView.covered.x) loading.mark('snow');
        if (ready || performance.now() > until) done(); else setTimeout(wait, 20);
      };
      wait();
    }))
    .then(() => settle(() => { loading.newer = true; }))
    .then(() => {
      clearInterval(prebuild);
      loading.mark('laid out');
      // (Without the menu's helicopter, one of your own: built behind the start picture, or the ride stands still for a tenth of a second while it is.)
      const mine = heli ? null : heliRide.prepare();
      framing.update(0, camera, menu.rider, true); // (beside the menu from the first picture on, as in the one of the loading screen)
      waiting = false;
      renderer.setAnimationLoop(animate);
      // Two frames on, the first one is on the screen: the loading screen gives way to the live mountain.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        renderer.domElement.style.opacity = '1';
        loading.mark('live');
        loading.done();
      }));
      markStage('the first frames');
      void app.start();
      setTimeout(() => markStage('ok'), 20000);
      const others = setInterval(() => { if (laid >= TRACKS.length) clearInterval(others); else if (menu.open) trackNo(laid++); }, 400);
      if (vrShaders) setTimeout(vrShaders, 2500);
      // Its shaders in good time too, but not before the first pictures: they take longer.
      if (mine) setTimeout(() => void warm([mine], false).catch(() => undefined), 2500);
    });
}
