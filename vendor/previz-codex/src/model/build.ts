/**
 * Turning scene nodes into three.js objects.
 * No canvas or DOM needed: the stage, the GLB writer and the command-line tools share it.
 */
import * as THREE from 'three';
import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { geometryFor, materialFor } from '../engine/parts.ts';
import { DEFAULTS, GLB_EXTRAS_KEY } from '../protocol/types.ts';
import type { CurveKind, MaterialDef, MeshNode, SceneNode, Vec3 } from '../protocol/types.ts';
import { buildFigure } from './figure.ts';

/** A character read from a GLB: its body (skinned meshes and the bones they hang on) and its clips. */
export interface Rig {
  /** Never shown itself: each character on stage is a copy of it. */
  root: THREE.Object3D;
  clips: THREE.AnimationClip[];
}

/** Geometry, materials and rigs that came out of a GLB and are kept as they are, looked up by key. */
export interface SceneAssets {
  geometries: Map<string, THREE.BufferGeometry>;
  materials: Map<string, THREE.Material>;
  rigs: Map<string, Rig>;
}

export const emptyAssets = (): SceneAssets => ({ geometries: new Map(), materials: new Map(), rigs: new Map() });

/** Adds what `from` keeps to `into`. */
export function mergeAssets(into: SceneAssets, from: SceneAssets): void {
  for (const [key, value] of from.geometries) into.geometries.set(key, value);
  for (const [key, value] of from.materials) into.materials.set(key, value);
  for (const [key, value] of from.rigs) into.rigs.set(key, value);
}

let serial = 0;
/** A key that is unique for the life of the page, so assets from different files never collide. */
export function assetKey(kind: 'g' | 'm' | 'r'): string {
  serial += 1;
  return `${kind}${serial.toString(36)}`;
}

/** The clips of each character object, by the object. */
const clipsByObject = new WeakMap<THREE.Object3D, THREE.AnimationClip[]>();

/** The clips a character object can play; none for anything else. */
export function clipsFor(object: THREE.Object3D): THREE.AnimationClip[] {
  return clipsByObject.get(object) ?? [];
}

/** A character's body: built for a figure, copied from a kept rig, or (rig missing) nothing to see. */
function characterObject(def: Extract<SceneNode, { type: 'character' }>, assets: SceneAssets): THREE.Object3D {
  const rig = def.rig !== undefined ? assets.rigs.get(def.rig) : undefined;
  const made = def.figure ? buildFigure(def.figure) : rig ? { root: cloneRig(rig.root), clips: rig.clips } : null;
  if (!made) return new THREE.Group();
  made.root.traverse((part) => {
    const mesh = part as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Bones move the vertices where the bounds do not follow: never leave a moving body out of the picture.
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) mesh.frustumCulled = false;
  });
  clipsByObject.set(made.root, made.clips);
  return made.root;
}

const rad = THREE.MathUtils.degToRad;

/** Stored materials with changes applied on top, so the same change is not cloned twice. */
const adjusted = new Map<string, THREE.Material>();

export function meshMaterial(def: MeshNode, palette: Record<string, MaterialDef>, assets: SceneAssets): THREE.Material {
  const material = def.material;
  if (material !== null && typeof material === 'object' && 'ref' in material) {
    const stored = assets.materials.get(material.ref);
    if (!stored) return materialFor(material);
    const { color, roughness, metalness, opacity } = material;
    if (color === undefined && roughness === undefined && metalness === undefined && opacity === undefined) return stored;
    // A stored material keeps its textures and the rest; only what was changed is laid over a copy.
    const key = `${material.ref}|${color}|${roughness}|${metalness}|${opacity}`;
    let copy = adjusted.get(key) as THREE.MeshStandardMaterial | undefined;
    if (!copy) {
      copy = stored.clone() as THREE.MeshStandardMaterial;
      if (color !== undefined) copy.color?.set(color);
      if (roughness !== undefined && 'roughness' in copy) copy.roughness = roughness;
      if (metalness !== undefined && 'metalness' in copy) copy.metalness = metalness;
      if (opacity !== undefined) {
        copy.opacity = opacity;
        copy.transparent = opacity < 1;
      }
      adjusted.set(key, copy);
    }
    return copy;
  }
  return materialFor(typeof material === 'string' ? palette[material] : material);
}

export function createNodeObject(def: SceneNode, palette: Record<string, MaterialDef>, assets: SceneAssets): THREE.Object3D {
  switch (def.type) {
    case 'mesh': {
      const stored = def.geometry !== undefined ? assets.geometries.get(def.geometry) : undefined;
      const geometry = stored ?? geometryFor(def.shape ?? { kind: 'box', size: [1, 1, 1] });
      const mesh = new THREE.Mesh(geometry, meshMaterial(def, palette, assets));
      // Costs nothing until some light is set to throw shadows.
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    }
    case 'camera': {
      const lens = def.camera ?? {};
      const near = lens.near ?? DEFAULTS.camera.near;
      const far = lens.far ?? DEFAULTS.camera.far;
      const ratio = lens.aspect ?? 16 / 9;
      if (lens.ortho !== undefined) {
        const half = lens.ortho / 2;
        return new THREE.OrthographicCamera(-half * ratio, half * ratio, half, -half, near, far);
      }
      return new THREE.PerspectiveCamera(lens.fov ?? DEFAULTS.camera.fov, ratio, near, far);
    }
    case 'light': {
      const { kind, color = DEFAULTS.light.color, intensity = DEFAULTS.light.intensity } = def.light;
      if (kind === 'point') {
        const point = new THREE.PointLight(color, intensity, def.light.distance ?? DEFAULTS.light.distance, 2);
        point.castShadow = def.light.castShadow === true;
        point.shadow.mapSize.set(1024, 1024);
        point.shadow.bias = -0.002;
        return point;
      }
      const light =
        kind === 'directional'
          ? new THREE.DirectionalLight(color, intensity)
          : new THREE.SpotLight(
              color,
              intensity,
              def.light.distance ?? DEFAULTS.light.distance,
              rad(def.light.angle ?? DEFAULTS.light.angle),
              def.light.penumbra ?? DEFAULTS.light.penumbra,
              2,
            );
      // Both shine from their own position towards `target`: keep it one unit down the light's -Z,
      // which is also how glTF describes a light's direction.
      light.target.position.set(0, 0, -1);
      light.target.name = 'target';
      light.target.userData = { [GLB_EXTRAS_KEY]: { helper: true } };
      light.add(light.target);
      light.castShadow = def.light.castShadow === true;
      light.shadow.mapSize.set(2048, 2048);
      light.shadow.bias = -0.0005;
      light.shadow.normalBias = 0.04;
      return light;
    }
    case 'marker':
      return new THREE.Object3D();
    case 'character':
      return characterObject(def, assets);
    default:
      return new THREE.Group();
  }
}

export function applyNodeTransform(object: THREE.Object3D, def: SceneNode): void {
  const [px, py, pz] = def.position ?? [0, 0, 0];
  object.position.set(px, py, pz);
  const [rx, ry, rz] = def.rotation ?? [0, 0, 0];
  object.rotation.set(rad(rx), rad(ry), rad(rz), 'XYZ');
  if (typeof def.scale === 'number') object.scale.setScalar(def.scale);
  else if (def.scale) object.scale.set(def.scale[0], def.scale[1], def.scale[2]);
  else object.scale.set(1, 1, 1);
  object.visible = def.visible !== false;
}

/** The curve of a path node: smooth through its points, or straight from point to point. */
export function buildCurve(points: Vec3[], closed: boolean, smooth: boolean, kind: CurveKind = 'centripetal', tension = 0.5): THREE.CatmullRomCurve3 {
  const curve = new THREE.CatmullRomCurve3(
    points.map((point) => new THREE.Vector3(point[0], point[1], point[2])),
    closed,
    smooth ? kind : 'catmullrom',
    smooth ? tension : 0,
  );
  curve.arcLengthDivisions = Math.max(200, points.length * 40);
  return curve;
}
