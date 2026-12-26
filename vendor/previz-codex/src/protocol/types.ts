/**
 * The scene model. Scenes travel as GLB files (binary glTF 2.0): shapes, hierarchy,
 * cameras, lights and animation are plain glTF, and what glTF has no place for
 * (ids, the timeline, routes, "select as one object") rides in `extras` under one key.
 *
 * In memory, and in scene descriptions that scripts write before they are compiled
 * to GLB, a scene is the plain-JSON document below. Units are metres, Y is up,
 * right-handed; rotations are Euler XYZ in degrees; colours are "#rrggbb"; times are seconds.
 * The machine-readable definitions live in `schema.ts`.
 */

export const SCENE_FORMAT = 'previz-stage/scene';
export const SCENE_VERSION = 1;
/** The single key this app uses inside glTF `extras`. */
export const GLB_EXTRAS_KEY = 'previzStage';

export const ASPECTS = ['16:9', '9:16', '3:4', '4:3', '1:1', '21:9'] as const;
export type AspectId = (typeof ASPECTS)[number];

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

export interface MaterialDef {
  color?: string;
  roughness?: number;
  metalness?: number;
  opacity?: number;
}

/** Where a shape's local origin sits: its centre (default) or the middle of its underside. */
export type Anchor = 'center' | 'bottom';

export type Shape =
  | { kind: 'box'; size: Vec3; anchor?: Anchor }
  | { kind: 'sphere'; radius: number; segments?: number; anchor?: Anchor }
  | { kind: 'cylinder'; radius: number; radiusTop?: number; height: number; sides?: number; anchor?: Anchor }
  | { kind: 'cone'; radius: number; height: number; sides?: number; anchor?: Anchor }
  | { kind: 'pyramid'; base: number | Vec2; height: number; anchor?: Anchor }
  | { kind: 'capsule'; radius: number; height: number; anchor?: Anchor }
  | { kind: 'plane'; size: Vec2 }
  | { kind: 'prism'; size: Vec3; anchor?: Anchor }
  | { kind: 'torus'; radius: number; tube: number; arc?: number; anchor?: Anchor }
  | { kind: 'extrude'; outline: Vec2[]; height: number; anchor?: Anchor };

export type ShapeKind = Shape['kind'];

export interface LightDef {
  kind: 'directional' | 'point' | 'spot';
  color?: string;
  intensity?: number;
  /** point / spot: reach in metres, 0 = unlimited. */
  distance?: number;
  /** spot: cone half-angle in degrees. */
  angle?: number;
  /** spot: edge softness 0..1. */
  penumbra?: number;
  /** Whether this light throws shadows. Default false. */
  castShadow?: boolean;
}

export interface CameraDef {
  /** Vertical field of view in degrees. */
  fov?: number;
  /** Height of the view in metres. Makes the camera orthographic (no perspective); `fov` is then unused. */
  ortho?: number;
  /** Width ÷ height of this camera's own frame. The scene's frame shape (`settings.aspect`) wins; this is used when the scene sets none. */
  aspect?: number;
  near?: number;
  far?: number;
}

interface NodeCommon {
  /** Unique in the document; other parts of the file refer to nodes by it. */
  id: string;
  /** Display name; falls back to the id. */
  name?: string;
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3 | number;
  visible?: boolean;
  /** Free text from whoever generated the file; never interpreted. */
  note?: string;
  /** Any other data the generator attached to the node. Kept exactly as it is, never interpreted. */
  extras?: Record<string, unknown>;
}

interface Aimable {
  /** Id of a node this one keeps facing, every frame. Wins over rotation and lookAt. */
  aim?: string;
}

export interface GroupNode extends NodeCommon, Aimable {
  type: 'group';
  /** A click on anything inside selects this group as one object. */
  unit?: boolean;
  /** Where the contents came from, when this group was brought in from another file. */
  asset?: string;
  children: SceneNode[];
}

/** A material kept in memory as read from a GLB (textures and all), named by its key, with optional changes on top. */
export interface MaterialRef extends MaterialDef {
  ref: string;
}

export interface MeshNode extends NodeCommon, Aimable {
  type: 'mesh';
  /** A parametric shape: what scene descriptions and objects added in the editor use. */
  shape?: Shape;
  /** Or the key of a geometry kept in memory, for meshes read from a GLB. Never appears in a description. */
  geometry?: string;
  /** Which basic shape this mesh started as, once it only has stored geometry. Informational. */
  primitive?: string;
  /** A key of the document's `materials`, an inline material, or a material kept in memory. */
  material?: string | MaterialDef | MaterialRef;
  /** Ripples as water, or stays still. Unset: the name decides (see `looksLikeWater`). */
  water?: boolean;
}

export interface LightNode extends NodeCommon, Aimable {
  type: 'light';
  light: LightDef;
  /** World point to face once, at load. Ignored when `rotation` is given. */
  lookAt?: Vec3;
}

export interface CameraNode extends NodeCommon, Aimable {
  type: 'camera';
  camera?: CameraDef;
  lookAt?: Vec3;
  /** Id of the node the lens is focused on (depth of field). Recorded; the stage does not blur. */
  focus?: string;
}

export interface PathNode extends NodeCommon {
  type: 'path';
  /** Waypoints in the path's own space. */
  points: Vec3[];
  closed?: boolean;
  /** true (default): a smooth curve through the points; false: straight segments. */
  smooth?: boolean;
  /** How the smooth curve is fitted. Default 'centripetal'. */
  curve?: CurveKind;
  /** 0..1, for curve 'catmullrom' only. Default 0.5. */
  tension?: number;
  /** The camera move this route was generated from, so it can be regenerated with other settings. */
  preset?: PathPreset;
  /** What the move was built around: where the camera stood, what it looked at, and how far that was. */
  anchor?: PathAnchor;
}

export type CurveKind = 'centripetal' | 'chordal' | 'catmullrom';

/** The named camera moves; `moves.ts` builds their routes. */
export const MOVE_IDS = [
  'circle-full',
  'circle-half',
  'swing-left',
  'swing-right',
  'helix-up',
  'helix-down',
  'eight-loop',
  'push-in',
  'pull-out',
  'low-push',
  'slide-left',
  'slide-right',
  'weave',
  'rise',
  'descend',
  'overfly',
  'pull-back-high',
  'reveal',
] as const;
export type MoveId = (typeof MOVE_IDS)[number];

export interface PathPreset {
  id: MoveId;
  /** How pronounced the move is, 0.25..2. Default 1. */
  intensity?: number;
  /** How far from the point of interest the move plays out. Default 'medium'. */
  framing?: 'close' | 'medium' | 'wide';
}

export interface PathAnchor {
  origin: Vec3;
  focus: Vec3;
  radius: number;
}

export interface MarkerNode extends NodeCommon, Aimable {
  type: 'marker';
}

/** A figure the stage builds itself, with the clips that come with it (`figures.ts`). */
export interface Figure {
  /** 'jointed' (default): rounded limbs with ball joints, like an artist's mannequin. 'blocky': boxes. */
  build?: 'jointed' | 'blocky';
  /** Standing height in metres. Default 1.75. Shorter figures get a child's proportions. */
  height?: number;
  /** Colour of the body. */
  color?: string;
}

/** What a character does over the timeline: plays one of its clips, or holds one still as a pose. */
export interface Motion {
  /** Name of one of the character's clips. */
  clip: string;
  /** Second of the timeline at which the clip starts; until then the clip's first frame is held. Default 0. */
  start?: number;
  /** 1 plays the clip at its own pace. Default 1. */
  speed?: number;
  /** false plays the clip once and then holds its last frame. Default: over and over. */
  loop?: boolean;
  /** Holds the clip still at this point of it (0 its start, 1 its end) instead of playing it: a pose. */
  hold?: number;
}

/**
 * A character: a body with bones, moved by clips. Faces +Z and stands on its origin.
 * Either a figure the stage builds, or a rig read from a GLB (skinned meshes, bones and clips).
 */
export interface CharacterNode extends NodeCommon, Aimable {
  type: 'character';
  /** A figure the stage builds. What scene descriptions use. */
  figure?: Figure;
  /** Or the key of a rig kept in memory, read from a GLB. Never appears in a description. */
  rig?: string;
  /** A kept rig's clips, by name, as they were read with it. */
  clips?: string[];
  /** What it does. Absent: it stands still in its rest pose. */
  motion?: Motion;
}

export type SceneNode = GroupNode | MeshNode | LightNode | CameraNode | PathNode | MarkerNode | CharacterNode;
export type NodeType = SceneNode['type'];

export type Ease = 'linear' | 'smooth' | 'step';

export interface KeyframeTrack {
  kind: 'keyframes';
  target: string;
  /** `rotation` is Euler degrees; `quaternion` ([x, y, z, w]) is what animation read from a GLB uses. */
  property: 'position' | 'rotation' | 'scale' | 'quaternion';
  times: number[];
  values: number[][];
  ease?: Ease;
  /** Loop the keyed span for the whole timeline instead of holding the last key. */
  repeat?: boolean;
}

export interface FollowTrack {
  kind: 'follow';
  target: string;
  /** Id of a path node. */
  path: string;
  start?: number;
  end?: number;
  /** How speed changes along the way. 'smooth' eases both ends gently. Default 'linear'. */
  ease?: 'linear' | 'in' | 'out' | 'inout' | 'smooth';
  /** 'tangent': face along the direction of travel. Default 'none'. */
  orient?: 'none' | 'tangent';
  /** Go to the end and come back within the same time. */
  bounce?: boolean;
  /** After `end`, start over, for the rest of the timeline. */
  repeat?: boolean;
  /** Degrees of roll about the direction faced, applied when the track or an aim sets the direction. */
  roll?: number;
  /** false switches the track off without deleting it. */
  enabled?: boolean;
}

export type Track = KeyframeTrack | FollowTrack;

export interface Shot {
  /** Id of a camera node. */
  camera: string;
  start: number;
  end: number;
  name?: string;
}

export interface SceneSettings {
  aspect?: AspectId;
  background?: string;
  /** Strength of the soft fill light the stage adds on top of the document's lights. */
  ambient?: number;
  /** Where the editor's free camera starts. */
  view?: { position: Vec3; target: Vec3 };
  /** Id of the camera shown in the corner preview, when it is not simply the first shot's camera. */
  activeCamera?: string;
}

export interface SceneMeta {
  title?: string;
  description?: string;
  /** Who or what wrote the file, e.g. "agent:scene-script". */
  generator?: string;
}

export interface SceneDocument {
  format: typeof SCENE_FORMAT;
  version: typeof SCENE_VERSION;
  meta?: SceneMeta;
  settings?: SceneSettings;
  materials?: Record<string, MaterialDef>;
  nodes: SceneNode[];
  animation?: { tracks: Track[] };
  timeline?: { duration: number; fps?: number; shots?: Shot[] };
  /** Any other data the generator attached to the scene. Kept exactly as it is, never interpreted. */
  extras?: Record<string, unknown>;
}

/** What a GLB written by this app carries in its scene `extras`, under GLB_EXTRAS_KEY. */
export interface SceneExtras {
  version: 1;
  meta?: SceneMeta;
  settings?: SceneSettings;
  timeline?: { duration: number; fps?: number; shots?: Shot[] };
  /** The animation as authored. The same motion is also baked into a standard glTF animation. */
  tracks?: Track[];
}

/** What a node of such a GLB carries in its `extras`, under GLB_EXTRAS_KEY. */
export interface NodeExtras {
  id?: string;
  /** The display name exactly as typed (glTF loaders tidy node names). */
  name?: string;
  kind?: 'marker' | 'path';
  unit?: boolean;
  aim?: string;
  note?: string;
  hidden?: boolean;
  /** Paths only. */
  closed?: boolean;
  smooth?: boolean;
  /** Paths only: see PathNode. */
  curve?: CurveKind;
  tension?: number;
  preset?: PathPreset;
  anchor?: PathAnchor;
  /** Cameras only: id of the focus node. */
  focus?: string;
  /** Cameras only: the height of an orthographic view in metres. */
  ortho?: number;
  /** Cameras only: width ÷ height of the camera's own frame. */
  aspect?: number;
  /** Lights only. */
  castShadow?: boolean;
  /** Meshes only: the basic shape the mesh is, in full, so it can be rebuilt and described again. */
  shape?: Shape;
  /** Meshes only: which basic shape it started as, when no more than that is known. */
  primitive?: string;
  /** Meshes only: see MeshNode. */
  water?: boolean;
  /** Groups only: where imported contents came from. */
  asset?: string;
  /**
   * Marks a character. With `figure` the stage builds it again and what the file holds below this node
   * is only for other programs; without, what lies below is the rig, and `clips` names its animations
   * in the file (`<id>/<clip>`).
   */
  character?: { figure?: Figure; motion?: Motion; clips?: string[] };
  /** Marks a child of a path as its n-th waypoint (from 0). */
  waypoint?: number;
  /** A technical node (a light's target): never shown, never listed. */
  helper?: boolean;
}

export const DEFAULTS = {
  aspect: '16:9' as AspectId,
  background: '#858a91',
  ambient: 1,
  duration: 10,
  fps: 24,
  material: { color: '#c5c6c3', roughness: 1, metalness: 0, opacity: 1 },
  camera: { fov: 50, near: 0.05, far: 2000 },
  light: { color: '#ffffff', intensity: 1, distance: 0, angle: 30, penumbra: 0.3 },
};

export function aspectRatio(aspect: AspectId): number {
  const [w, h] = aspect.split(':').map(Number);
  return w / h;
}

/** The frame shape closest to a width ÷ height ratio. */
export function nearestAspect(ratio: number): AspectId {
  let best: AspectId = DEFAULTS.aspect;
  for (const aspect of ASPECTS) if (Math.abs(aspectRatio(aspect) - ratio) < Math.abs(aspectRatio(best) - ratio)) best = aspect;
  return best;
}

/** The frame shape a scene is shown in: its own, else that of the first camera that has one, else 16:9. */
export function sceneAspect(doc: SceneDocument): AspectId {
  if (doc.settings?.aspect !== undefined) return doc.settings.aspect;
  let found: AspectId | undefined;
  walkNodes(doc.nodes, (node) => {
    if (found === undefined && node.type === 'camera' && node.camera?.aspect !== undefined) found = nearestAspect(node.camera.aspect);
  });
  return found ?? DEFAULTS.aspect;
}

/** The camera the corner preview shows when the scene names none: the first shot's, else the first camera in the tree. */
export function defaultCamera(doc: SceneDocument): string | undefined {
  const shot = doc.timeline?.shots?.[0]?.camera;
  if (shot !== undefined) return shot;
  let first: string | undefined;
  walkNodes(doc.nodes, (node) => {
    if (first === undefined && node.type === 'camera') first = node.id;
  });
  return first;
}

/** Depth-first visit of every node; `trail` is the JSON path of the node. */
export function walkNodes(
  nodes: SceneNode[],
  visit: (node: SceneNode, parent: GroupNode | null, trail: string) => void,
  parent: GroupNode | null = null,
  trail = 'nodes',
): void {
  nodes.forEach((node, index) => {
    const here = `${trail}[${index}]`;
    visit(node, parent, here);
    if (node.type === 'group') walkNodes(node.children, visit, node, `${here}.children`);
  });
}
