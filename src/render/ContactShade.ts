import * as THREE from 'three';

/**
 * The soft shade under board and rider. The sun's shadow map knows only the sun: in shade, at dusk and at
 * night the rider hovered over the snow. Here the snow asks how much of its sky they cover: the board as a
 * bar (the view factor of a cylinder, cut to its length), knees and body as balls. It fades by itself as
 * the board leaves the snow, so it tells height in the air too. Worked out per pixel, within 3 m only.
 */
const BAR = 0.15, HALF = 0.72, REACH = 3;
/** Balls on the rider: height over the board, radius, m. */
const KNEES = [0.34, 0.24] as const, BODY = [0.95, 0.3] as const;

/** Read by every snow material. xyz render space; uContactBar.w = how much of it there is, 0..1. */
export const contactUniforms = {
  uContactBar: { value: new THREE.Vector4() },
  /** Along the board, unit. */
  uContactWay: { value: new THREE.Vector3(0, 0, 1) },
  uContactUp: { value: new THREE.Vector3(0, 1, 0) },
};

/** Once a frame: where the board is (render space) and how it lies; amount 0 = nobody there. */
export function shadeContact(at: THREE.Vector3, turn: THREE.Quaternion, amount: number): void {
  contactUniforms.uContactBar.value.set(at.x, at.y, at.z, amount);
  contactUniforms.uContactWay.value.set(0, 0, 1).applyQuaternion(turn);
  contactUniforms.uContactUp.value.set(0, 1, 0).applyQuaternion(turn);
}

const f = (x: number): string => x.toFixed(3);
/** `contactSky(p, n)`: the share of its sky a point of snow still sees. */
export const CONTACT_GLSL = /* glsl */ `
uniform vec4 uContactBar;
uniform vec3 uContactWay, uContactUp;
float contactBall(vec3 d, vec3 n, float r) {
  float l2 = max(dot(d, d), r * r);
  return clamp(dot(d, n), 0.0, 1.0) * r * r / (l2 * sqrt(l2));
}
float contactSky(vec3 p, vec3 n) {
  vec3 d = uContactBar.xyz - p;
  float far = dot(d, d);
  if (uContactBar.w <= 0.0 || far > ${f(REACH * REACH)}) return 1.0;
  vec3 bar = d - uContactWay * clamp(dot(d, uContactWay), -${f(HALF)}, ${f(HALF)});
  float l = max(length(bar), ${f(BAR)});
  float open = 1.0 - clamp(dot(bar, n) / l, 0.0, 1.0) * ${f(BAR)} / l * ${f(HALF)} / sqrt(${f(HALF * HALF)} + l * l);
  open *= 1.0 - contactBall(d + uContactUp * ${f(KNEES[0])}, n, ${f(KNEES[1])});
  open *= 1.0 - contactBall(d + uContactUp * ${f(BODY[0])}, n, ${f(BODY[1])});
  // (White snow all round throws light back in: never darker than a third.)
  return mix(1.0, 0.36 + 0.64 * open, uContactBar.w * (1.0 - smoothstep(${f((REACH - 1) ** 2)}, ${f(REACH * REACH)}, far)));
}`;
