import type { MakeExtra } from '../app/Extras';
import { LINE_SEED } from '../dream/Lines';
import { SplitLights } from '../dream/SplitLights';
import { trialsFrom } from '../dream/Trials';

/** Light in the snow before every split of the dream lines (?lines=1), on the mountain and the seed they are laid on. */
const splitLights: MakeExtra = ({ params, seed, world, spline, terrain, features, scene, origin, ride }) => {
  if (!world.shape || seed !== LINE_SEED || !trialsFrom(params).lines) return null;
  const lights = new SplitLights({ spline, terrain, features });
  scene.add(lights.mesh);
  return { frame: (dt) => { lights.update(dt, ride.s, ride.l, origin); } };
};
export default splitLights;
