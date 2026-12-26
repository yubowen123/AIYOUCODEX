/**
 * Water on the stage: the surface rises and falls with a few waves of different lengths and
 * directions, and catches the light as it tilts. Longer waves travel faster (deep water), so the
 * crests drift apart instead of sliding along together. The timeline's time drives it.
 */
import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { Shape } from '../protocol/types.ts';

export interface WaterUniforms {
  uWaveTime: { value: number };
  seaReflection: { value: THREE.Texture | null };
  seaMatrix: { value: THREE.Matrix4 };
  reflectionOn: { value: number };
  /** Wave number of the longest wave: 2π over its length. */
  uWaveK: { value: number };
  /** Height of the longest wave, in metres. */
  uWaveHeight: { value: number };
}

export const createWaterUniforms = (): WaterUniforms => ({ seaReflection:{value:null},seaMatrix:{value:new THREE.Matrix4()},reflectionOn:{value:0}, uWaveTime: { value: 0 }, uWaveK: { value: 1 }, uWaveHeight: { value: 0 } });

const GLSL = /* glsl */ `
uniform float uWaveTime;
uniform float uWaveK;
uniform float uWaveHeight;
varying vec2 vWavePlane;
varying vec4 vReflect;
uniform mat4 seaMatrix;
uniform sampler2D seaReflection;
uniform float reflectionOn;
const vec2 WAVE_DIR[4] = vec2[4]( vec2( 1.0, 0.0 ), vec2( 0.8, 0.6 ), vec2( -0.42, 0.91 ), vec2( -0.53, -0.85 ) );
const vec4 WAVE_LENGTH = vec4( 1.0, 0.62, 0.38, 0.23 );
const vec4 WAVE_HEIGHT = vec4( 1.0, 0.5, 0.28, 0.14 );
// Height of the surface at a point of the ground plane, and its slope along x and z.
vec3 waveField( vec2 p ) {
  vec3 sum = vec3( 0.0 );
  for ( int i = 0; i < 4; i ++ ) {
    float k = uWaveK / WAVE_LENGTH[ i ];
    float omega = sqrt( 9.81 * k );
    float a = uWaveHeight * WAVE_HEIGHT[ i ];
    float phase = k * dot( WAVE_DIR[ i ], p ) - omega * uWaveTime + float( i ) * 1.7;
    phase += 1.35 * sin(dot(p, vec2(.27,.14)) * uWaveK + float(i)) +
      .74 * cos(dot(p, vec2(.21,-.33)) * uWaveK + float(i)*1.4);
    sum.x += a * sin( phase );
    sum.yz += a * k * cos( phase ) * WAVE_DIR[ i ];
  }
  return sum;
}
`;

/** One rippling copy of each material that water uses. */
const rippling = new WeakMap<THREE.Material, THREE.Material>();

export function waterMaterial(source: THREE.Material, uniforms: WaterUniforms): THREE.Material {
  let material = rippling.get(source);
  if (material) return material;
  material = source.clone();
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${GLSL}`).replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vec4 waveWorld = modelMatrix * vec4( transformed, 1.0 );
      vWavePlane = waveWorld.xz;
      vReflect = seaMatrix * waveWorld;
      mvPosition.xyz += ( viewMatrix * vec4( 0.0, waveField( waveWorld.xz ).x, 0.0, 0.0 ) ).xyz;
      gl_Position = projectionMatrix * mvPosition;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      if (reflectionOn > .5 && vReflect.w > .0) {
        vec2 uvSea = vReflect.xy / vReflect.w + waveSlope.yz * vec2(.036,.085);
        vec3 reflected = texture2D(seaReflection,clamp(uvSea,.001,.999)).rgb;
        float f = pow(1. - clamp(dot(normal, normalize(vViewPosition)),0.,1.), 3.);
        outgoingLight = mix(outgoingLight, reflected, .13 + .54*f);
      }
      #include <opaque_fragment>`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${GLSL}`).replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      vec3 waveSlope = waveField( vWavePlane );
      float fade = 1.0 - smoothstep( .18, 1.1, length(fwidth(vWavePlane)) * uWaveK );
      waveSlope.yz *= fade;
      waveSlope.yz += .056*fade*vec2(sin(5.3*vWavePlane.y+cos(vWavePlane.x*3.4)+uWaveTime), cos(6.1*vWavePlane.x+sin(2.8*vWavePlane.y)-uWaveTime));
      normal = normalize( normal + ( viewMatrix * vec4( -waveSlope.y, 0.0, -waveSlope.z, 0.0 ) ).xyz );`,
    );
  };
  material.customProgramCacheKey = () => 'stage-water';
  rippling.set(source, material);
  return material;
}

/** How long and how high the waves are, from the size of the smallest stretch of water: a pond ripples, a sea swells. */
export function waveScale(extent: number): { k: number; height: number; step: number } {
  const length = THREE.MathUtils.clamp(extent / 24, 0.3, 40);
  return { k: (2 * Math.PI) / length, height: length * 0.035, step: length / 3 };
}

const subdivided = new Map<string, THREE.BufferGeometry>();

/**
 * A basic shape with enough vertices for the waves to move it: a few points per wave length, up to
 * a limit. Null for shapes that are not flat stretches (only boxes and planes are).
 */
export function waterGeometry(shape: Shape, step: number): THREE.BufferGeometry | null {
  if (shape.kind !== 'box' && shape.kind !== 'plane') return null;
  const [width, depth] = shape.kind === 'box' ? [shape.size[0], shape.size[2]] : shape.size;
  const across = THREE.MathUtils.clamp(Math.ceil(width / step), 1, 160);
  const along = THREE.MathUtils.clamp(Math.ceil(depth / step), 1, 160);
  const key = `${JSON.stringify(shape)}|${across}|${along}`;
  let geometry = subdivided.get(key);
  if (geometry) return geometry;
  if (shape.kind === 'box') {
    geometry = new THREE.BoxGeometry(width, shape.size[1], depth, across, 1, along);
    if (shape.anchor === 'bottom') geometry.translate(0, shape.size[1] / 2, 0);
  } else {
    geometry = new THREE.PlaneGeometry(width, depth, across, along);
    geometry.rotateX(-Math.PI / 2);
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  subdivided.set(key, geometry);
  return geometry;
}

// One small planar reflection for a hero shot. Skip overhead views and
// thumbnails. Reflector supplies the oblique clip plane and mirrored camera.
export function seaMirror(sea: THREE.Mesh, uniforms: WaterUniforms, helpers: THREE.Object3D[]) {
  const mirror = new Reflector(new THREE.PlaneGeometry(1,1),{textureWidth:512,textureHeight:320,multisample:0});
  const tilt = new THREE.Matrix4().makeRotationX(-Math.PI/2);
  const inverse = new THREE.Matrix4();
  const material = mirror.material as THREE.ShaderMaterial;
  uniforms.seaReflection.value = mirror.getRenderTarget().texture;
  sea.onBeforeRender = (renderer,scene,camera) => {
    uniforms.reflectionOn.value=0;
    if (!(camera instanceof THREE.PerspectiveCamera) || renderer.getRenderTarget() ||
        camera.position.y>50 || camera.position.y<=sea.matrixWorld.elements[13] ||
        (renderer.getScissorTest() && renderer.getScissor(scratch).z < 360)) return;
    const visible=helpers.map(node=>node.visible);
    helpers.forEach(node=>node.visible=false);
    sea.visible=false;
    try {
      mirror.matrixWorld.multiplyMatrices(sea.matrixWorld,tilt);
      mirror.onBeforeRender(renderer,scene,camera,mirror.geometry,material,null!);
      uniforms.seaMatrix.value.multiplyMatrices(material.uniforms.textureMatrix.value,inverse.copy(mirror.matrixWorld).invert());
      uniforms.reflectionOn.value=1;
    } finally {
      helpers.forEach((node,i)=>node.visible=visible[i]);
      sea.visible=true;
    }
  };
  return () => {
    uniforms.reflectionOn.value=0;
    uniforms.seaReflection.value=null;
    mirror.geometry.dispose();
    mirror.dispose();
  };
}
const scratch = new THREE.Vector4();
