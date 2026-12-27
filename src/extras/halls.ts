import type { MakeExtra } from '../app/Extras';
import { HallMesh } from '../render/HallMesh';

/** The halls under the snow (?halls=1, or with the dream lines): their own mesh, and the world outside left out while the rider is deep in one. */
const halls: MakeExtra = ({ features, scene, spline, quality, ground, outside, ride, physics, camera, origin }) => {
  if (features.tunnels.halls.length === 0) return null;
  const mesh = new HallMesh({ scene, halls: features.tunnels.halls, runY: (s) => features.runY(s), spline, material: ground.material, cell: quality.nearCell, thread: ground.thread, outside });
  const eye = camera.position.clone();
  return { frame: () => mesh.frame(ride.s, ride.l, physics.state.position.y, camera.getWorldPosition(eye), origin) };
};
export default halls;
