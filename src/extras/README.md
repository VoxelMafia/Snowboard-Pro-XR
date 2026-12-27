# Features that hook themselves in

One file here is one feature. The build finds it by itself: nothing to add to `src/main.ts`, so
features built side by side never meet in the same file.

```ts
import type { MakeExtra } from '../app/Extras';

/** The bells at the hall's gate (?bells=0 off). */
const bells: MakeExtra = ({ params, scene, origin, ride }) => {
  if (params.get('bells') === '0') return null;
  const group = new THREE.Group();
  scene.add(group);
  return {
    placed: (s, l) => { /* the rider was put down somewhere new */ },
    step: (dt) => { /* 120 times a second while riding */ },
    frame: (dt) => { group.position.copy(origin).negate(); /* once a picture, before it is drawn */ },
  };
};
export default bells;
```

- What a feature can use is in `src/app/Game.ts`. Something is missing there: add it there and where `main.ts` fills it in.
- Hang what is drawn into the scene while the feature is made: its shaders are then ready before the first picture.
  What comes later is warmed first (`src/render/WarmShaders.ts`), or the ride stops while it is compiled.
- Nothing in `step` and `frame` may allocate.
- Several files for one feature: the rest of them go into a folder of their own (`src/dream/…`), only the hook lives here.
- The ground itself (halls, tunnels, kickers, trees) is not hooked in here. It is laid out in `src/terrain`, as the
  threads that build the mountain have to make the very same ground (see `docs/modules.md`).
