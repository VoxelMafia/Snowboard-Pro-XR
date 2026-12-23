import * as THREE from 'three';

/** The scene's shared colours; the time of day changes them in place (living/DayCycle). */
export const PALETTE = {
  zenith: new THREE.Color(0x2f6fd0),
  horizon: new THREE.Color(0xffd9a8),
  sun: new THREE.Color(0xffcf94),
  haze: new THREE.Color(0xc9d6e6),
  shadow: new THREE.Color(0x6f8fc4),
  rock: new THREE.Color(0x2d3340),
  snow: new THREE.Color(0xf2f5fa),
};
