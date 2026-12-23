# The rider's clothes

Jacket and pants are one skinned mesh each (`BodyShell.ts`). Since 2026-12-23 their folds come from a cloth simulation instead of noise in the shader. Every rider wears them: third person, own eyes, headset, ghosts, friends, helicopter crew.

## How it works

- **Two folded poses.** The cut is simulated in Blender in a riding pose (`ride`) and a crouch (`deep`). Stored per point: how far the folded cloth lies from the smooth cut. Stored as pictures: which way the fine folds look, and how open to the sky each spot is. The game mixes the two poses by how far each joint bends (`foldMix`), so an elbow can be bent while the knees are not.
- **Loose ends.** `ClothSwing.ts`: hem and hood are two damped weights, worked out once a frame, pushed by turns, take-offs and landings and carried by the wind of the ride. At most 20 cm (hem) and 8 cm (hood).
- **The rider's own shadow.** `RiderShadow.ts`: a small sun shadow map (1024, headset 512) that covers only the rider, so arms shade the chest and folds shade cloth. The slope keeps the big map.
- **Black that can be read.** Black cloth lit normally is a flat shape at sundown. It gets more of the light thrown back by the snow, and the sun runs along its edges. The edge light fades within 2 m of the eye: looking down one's own chest, everything would be edge, and the jacket turned beige.

## Making the files again

`BodyShell`'s cut changed? Then the files in `public/models/clothes` no longer fit and have to be made again (Blender 5.2, about 25 minutes, most of it the simulation):

```
npx rolldown ./tools/clothes/export.ts --platform node -d .tmp-clothes --entry-file-names export.mjs && node .tmp-clothes/export.mjs .tmp-clothes
blender -b -t 2 --factory-startup --python tools/clothes/fold.py -- .tmp-clothes ride
blender -b -t 2 --factory-startup --python tools/clothes/fold.py -- .tmp-clothes deep
blender -b --factory-startup --python tools/clothes/bake.py -- .tmp-clothes public/models/clothes
python tools/clothes/pack.py .tmp-clothes public/models/clothes
```

Without the files (tests in node, a failed download) the smooth cut is worn.

## Traps

- The first simulation crumpled like tissue paper: too soft and too much extra cloth. A shell jacket needs a stiff bend (18) and few, large folds.
- Unwrap the patterns limb by limb. Blender's automatic unwrap made hundreds of scraps with a light line round each.
- Take the pictures with both cloths in the cut's rest pose. In the folded pose the rays hit the next fold.
- Turn the baked directions back through the bones, or bent knees get bright patches.
- `Material.clone()` drops `onBeforeCompile`.
