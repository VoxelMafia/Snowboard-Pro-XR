import * as THREE from 'three';

/**
 * Soft sun shadows without noise or texel grain. Three's PCF turns five taps by a different angle
 * in every pixel (interleaved gradient noise), made for a renderer that blurs the noise away over
 * frames (TAA). We have none, so soft shadow edges wore a fixed screen-door grain, a different one
 * in each eye of the headset, and where a whole shadow is soft (the rider's own, under a low sun)
 * the shadow map's texels showed through as a woven grid. Here instead: The Witness's tent filter
 * (Castaño, "Shadow mapping summary"), whose hardware 2x2 comparisons are placed and weighted from
 * where the point falls in its texel, so the result slides smoothly from texel to texel. Desktop
 * (radius 3.5 texels): a 5x5 tent in 9 reads. Light profile (radius 1.5): a 3x3 tent in 4 reads,
 * one fewer than before. Call once, before anything renders.
 */
export function stableShadows(): boolean {
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const from = /float phi = interleavedGradientNoise\( gl_FragCoord\.xy \) \* PI2;\s*shadow = \([\s\S]*?\) \* 0\.2;/; // (three's build strips the GLSL comments)
  if (!from.test(chunk)) {
    console.warn('stableShadows: three\'s PCF shadow chunk changed, left as it is');
    return false;
  }
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk.replace(from, `vec2 tc = shadowCoord.xy * shadowMapSize;
				vec2 base = floor( tc + 0.5 );
				vec2 f = tc + 0.5 - base;
				base = ( base - 0.5 ) * texelSize;
				float sum = 0.0;
				if ( shadowRadius > 2.0 ) {
					vec3 wu = vec3( 4.0 - 3.0 * f.x, 7.0, 1.0 + 3.0 * f.x );
					vec3 wv = vec3( 4.0 - 3.0 * f.y, 7.0, 1.0 + 3.0 * f.y );
					vec3 ou = vec3( ( 3.0 - 2.0 * f.x ) / wu.x - 2.0, ( 3.0 + f.x ) / 7.0, f.x / wu.z + 2.0 );
					vec3 ov = vec3( ( 3.0 - 2.0 * f.y ) / wv.x - 2.0, ( 3.0 + f.y ) / 7.0, f.y / wv.z + 2.0 );
					for ( int i = 0; i < 3; i ++ ) for ( int j = 0; j < 3; j ++ )
						sum += wu[ i ] * wv[ j ] * texture( shadowMap, vec3( base + vec2( ou[ i ], ov[ j ] ) * texelSize, shadowCoord.z ) );
					shadow = sum / 144.0;
				} else {
					vec2 wu = vec2( 3.0 - 2.0 * f.x, 1.0 + 2.0 * f.x );
					vec2 wv = vec2( 3.0 - 2.0 * f.y, 1.0 + 2.0 * f.y );
					vec2 ou = vec2( ( 2.0 - f.x ) / wu.x - 1.0, f.x / wu.y + 1.0 );
					vec2 ov = vec2( ( 2.0 - f.y ) / wv.x - 1.0, f.y / wv.y + 1.0 );
					for ( int i = 0; i < 2; i ++ ) for ( int j = 0; j < 2; j ++ )
						sum += wu[ i ] * wv[ j ] * texture( shadowMap, vec3( base + vec2( ou[ i ], ov[ j ] ) * texelSize, shadowCoord.z ) );
					shadow = sum / 16.0;
				}`);
  return true;
}
