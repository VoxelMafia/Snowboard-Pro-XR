import * as THREE from 'three';
import { drawSimply } from './ShadowShape';
import { SUN_FAR, SUN_NEAR } from './Sun';

/**
 * The rider's own sun shadow. The sun's big shadow map covers the whole slope: a texel of it is wider than a
 * wrist, so it cannot say what an arm does to a jacket. This one covers the rider alone (REACH metres round the
 * hips) in millimetres: arms shade the chest, the hood the back, every fold the cloth behind it. Only the
 * rider's own surfaces read it (`shadeByRider`); the slope keeps the big map. Whatever throws a shadow is drawn
 * by a stand-in that shares the mesh's points and bones, so nothing is posed twice.
 */
const REACH = 1.35;
/** How far off its surface a point asks for light, metres: past the slant of one texel, less than a fold. */
const LIFT = 0.007;
/** What stands nearer than this toward the sun is the rider, metres: the big map's shadow of it is not asked for. */
const SELF = 2.2;

const uniforms = {
  uRiderShade: { value: null as THREE.DepthTexture | null },
  uRiderShadeAt: { value: new THREE.Matrix4() },
  /** Texels across; 0 = no map this frame, all lit. */
  uRiderShadeSize: { value: 0 },
};

interface Caster { source: THREE.Mesh; twin: THREE.Mesh }

export class RiderShadow {
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-REACH, REACH, REACH, -REACH, 0, 2 * REACH);
  private readonly target: THREE.WebGLRenderTarget;
  private readonly casters: Caster[] = [];
  private readonly at = new THREE.Vector3();

  /**
   * @param coarse the headset: every thrower's points closer than this become one (metres), or 0. With 512 texels and
   * 3 cm, a third fewer triangles a frame are drawn for this map (11 of 26 thousand, the rider seen from behind) and
   * the shade keeps its place: in pictures of a flip and a carve, 26 to 350 of 810,000 pixels differ by more than 5%,
   * all on shadow edges. (Shapes coarser than the cloth could shade it wrongly: at 5 cm the edges begin to move.)
   */
  constructor(private readonly size: number, private readonly coarse = 0) {
    const depth = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
    depth.compareFunction = THREE.LessEqualCompare;
    depth.minFilter = depth.magFilter = THREE.LinearFilter;
    this.target = new THREE.WebGLRenderTarget(size, size, { depthTexture: depth, generateMipmaps: false });
    // (matrices are set by hand from the meshes the twins stand for)
    this.scene.matrixWorldAutoUpdate = false;
  }

  /**
   * `mesh` throws a shadow from now on, whenever it is drawn. `cell`: points closer than this become one (metres).
   * `most`: and never further apart than this, however coarse the headset draws the rest (fingers).
   */
  cast(mesh: THREE.Mesh, cell = 0, most = Infinity): void {
    const geometry = mesh.geometry;
    cell = Math.min(Math.max(cell, this.coarse), most);
    const material = mesh.customDepthMaterial ? own(mesh.customDepthMaterial) : new THREE.MeshDepthMaterial();
    material.side = THREE.DoubleSide;
    material.colorWrite = false;
    let twin: THREE.Mesh;
    if (mesh instanceof THREE.SkinnedMesh) {
      const s = twin = new THREE.SkinnedMesh(geometry, material);
      s.bindMode = mesh.bindMode;
      s.skeleton = mesh.skeleton;
      s.bindMatrix = mesh.bindMatrix;
      s.bindMatrixInverse = mesh.bindMatrixInverse;
    } else twin = new THREE.Mesh(geometry, material);
    if (cell > 0) {
      // Fewer triangles, the same points: the simpler list is in place only while the twin is drawn.
      let whole: THREE.BufferAttribute | null = null;
      twin.onBeforeRender = (): void => { whole = drawSimply(mesh, geometry, cell); };
      twin.onAfterRender = (): void => { if (whole) geometry.setIndex(whole); };
    }
    twin.frustumCulled = false;
    twin.matrixWorld = mesh.matrixWorld;
    twin.matrixAutoUpdate = twin.matrixWorldAutoUpdate = false;
    this.scene.add(twin);
    this.casters.push({ source: mesh, twin });
  }

  /** Forget a mesh that is gone. */
  drop(mesh: THREE.Mesh): void {
    const i = this.casters.findIndex((c) => c.source === mesh);
    if (i < 0) return;
    const { twin } = this.casters.splice(i, 1)[0]!;
    this.scene.remove(twin);
    (twin.material as THREE.Material).dispose();
  }

  /** Compile what draws the map (its light-less scene makes shaders of its own) before the first frame needs it. */
  warm(renderer: THREE.WebGLRenderer): Promise<unknown> {
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    const done = renderer.compileAsync(this.scene, this.cam);
    renderer.setRenderTarget(before);
    return done;
  }

  /**
   * Draw the map round `centre` (world) for light that comes from the way `sun` points. Before the picture, once
   * a frame, with the rider posed; both eyes read the same one.
   */
  draw(renderer: THREE.WebGLRenderer, centre: THREE.Vector3, sun: THREE.Vector3): void {
    let any = false;
    for (const c of this.casters) {
      c.twin.visible = seen(c.source);
      if (c.twin.visible) { c.source.updateWorldMatrix(true, false); any = true; }
    }
    uniforms.uRiderShadeSize.value = any ? this.size : 0;
    if (!any) return;
    const cam = this.cam;
    cam.position.copy(centre).addScaledVector(this.at.copy(sun).normalize(), REACH);
    cam.lookAt(centre);
    cam.updateMatrixWorld();
    const xr = renderer.xr.enabled, before = renderer.getRenderTarget(), shadows = renderer.shadowMap.autoUpdate;
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false; // (this scene has no light: nothing to redo)
    renderer.setRenderTarget(this.target);
    renderer.clear(true, true, false);
    renderer.render(this.scene, cam);
    renderer.setRenderTarget(before);
    renderer.shadowMap.autoUpdate = shadows;
    renderer.xr.enabled = xr;
    uniforms.uRiderShade.value = this.target.depthTexture;
    uniforms.uRiderShadeAt.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
  }

  dispose(): void {
    this.target.dispose();
    for (const c of [...this.casters]) this.drop(c.source);
    uniforms.uRiderShadeSize.value = 0;
  }
}

/** A copy of a depth material that keeps what was written into its shader. */
function own(m: THREE.Material): THREE.Material {
  const c = m.clone();
  c.onBeforeCompile = m.onBeforeCompile;
  c.customProgramCacheKey = m.customProgramCacheKey.bind(m);
  return c;
}

function seen(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** The part of `mat`'s first directional light (the sun) that gets past the rider. For surfaces of the rider only. */
export function shadeByRider<M extends THREE.Material>(mat: M): M {
  const before = mat.onBeforeCompile.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    before(sh, r);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uRiderShadeAt; varying vec3 vRiderShade;')
      // (here the point and its normal have been through every bone)
      .replace('#include <project_vertex>', `#include <project_vertex>
vRiderShade = (uRiderShadeAt * modelMatrix * vec4(transformed + objectNormal * ${LIFT.toFixed(4)}, 1.0)).xyz;`)
      // Trees and rocks shade the rider through the big map, the rider's own coarse shadow in it does not.
      .replace('#include <shadowmap_vertex>', `#include <shadowmap_vertex>
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
vDirectionalShadowCoord[0].z -= ${(SELF / (SUN_FAR - SUN_NEAR)).toFixed(6)};
#endif`);
    const full = sh.fragmentShader.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin);
    sh.fragmentShader = full
      .replace('#include <common>', `#include <common>
uniform highp sampler2DShadow uRiderShade; uniform float uRiderShadeSize; varying vec3 vRiderShade;
/** How much of the sun gets past the rider's own body: a 3x3 tent in four compared reads (see StableShadows). */
float pastRider() {
  if (uRiderShadeSize == 0.0 || any(greaterThan(abs(vRiderShade - 0.5), vec3(0.495)))) return 1.0;
  vec2 tc = vRiderShade.xy * uRiderShadeSize, base = floor(tc + 0.5), f = tc + 0.5 - base;
  base -= 0.5;
  vec2 wu = vec2(3.0 - 2.0 * f.x, 1.0 + 2.0 * f.x), wv = vec2(3.0 - 2.0 * f.y, 1.0 + 2.0 * f.y);
  vec2 ou = vec2((2.0 - f.x) / wu.x - 1.0, f.x / wu.y + 1.0), ov = vec2((2.0 - f.y) / wv.x - 1.0, f.y / wv.y + 1.0);
  float s = 0.0, z = vRiderShade.z - 0.0008;
  for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++) s += wu[i] * wv[j] * texture(uRiderShade, vec3((base + vec2(ou[i], ov[j])) / uRiderShadeSize, z));
  return s / 16.0;
}`)
      .replace('getDirectionalLightInfo( directionalLight, directLight );', `$&
		#if UNROLLED_LOOP_INDEX == 0
		directLight.color *= pastRider();
		#endif`);
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => key() + '-own-shade';
  return mat;
}
