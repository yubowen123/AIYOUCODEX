/**
 * A scene's outline: every node as one flat row, plus the timeline, readable without opening the
 * GLB. It is saved next to a project's GLB, and it is what an agent is shown to see what a scene holds.
 */
import { characterClips } from './figures.ts';
import { isWater } from './water.ts';
import { DEFAULTS, defaultCamera, sceneAspect } from './types.ts';
import type { AspectId, CameraDef, Figure, LightDef, MaterialDef, Motion, NodeType, SceneDocument, SceneNode, Shape, Shot, Vec3 } from './types.ts';

export interface OutlineNode {
  id: string;
  type: NodeType;
  /** Id of the group it sits in; absent at the top level. */
  parent?: string;
  name?: string;
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3 | number;
  visible?: false;
  note?: string;
  /** Id of the node it keeps facing. */
  aim?: string;
  /** Groups: how many nodes sit directly inside. */
  children?: number;
  unit?: true;
  asset?: string;
  /** Meshes: the basic shape, when the mesh is one. */
  shape?: Shape;
  /** Meshes: which basic shape it started as, when only that is known. */
  primitive?: string;
  /** Meshes: it ripples as water, because it says so or its name does. */
  water?: true;
  /** Meshes: true when the geometry exists only in the GLB. Characters: true when the body is a rig read from a GLB. */
  stored?: true;
  /** Characters: the figure the stage builds, the clips it can play, and what it does. */
  figure?: Figure;
  clips?: string[];
  motion?: Motion;
  /** Meshes: the colour, when it is known. */
  color?: string;
  light?: LightDef;
  camera?: CameraDef;
  lookAt?: Vec3;
  /** Cameras: id of the node the lens is focused on. */
  focus?: string;
  /** Paths: the waypoints, and how they are joined. */
  points?: Vec3[];
  closed?: true;
  smooth?: false;
  /** Paths: the named camera move the route was built from. */
  move?: string;
}

export interface OutlineTrack {
  target: string;
  kind: 'keyframes' | 'follow';
  /** Keyed tracks: which value is keyed, and how many keys. */
  property?: string;
  keys?: number;
  /** Travelling tracks: id of the route. */
  path?: string;
  /** The stretch of the timeline it covers, in seconds. */
  start: number;
  end: number;
  repeat?: true;
}

export interface SceneOutline {
  version: 1;
  title?: string;
  aspect: AspectId;
  duration: number;
  fps: number;
  shots: Shot[];
  /** Id of the camera the corner preview shows. */
  activeCamera?: string;
  counts: { nodes: number; meshes: number; cameras: number; lights: number; paths: number; characters: number };
  /** In tree order: a group comes before what is inside it. */
  nodes: OutlineNode[];
  tracks: OutlineTrack[];
}

/**
 * The outline of a scene. `colorOf` answers for materials kept as a GLB had them (named by key),
 * which the scene document itself knows nothing about.
 */
export function outlineOf(doc: SceneDocument, colorOf: (ref: string) => string | undefined = () => undefined): SceneOutline {
  const palette = doc.materials ?? {};
  const duration = doc.timeline?.duration ?? DEFAULTS.duration;
  const counts = { nodes: 0, meshes: 0, cameras: 0, lights: 0, paths: 0, characters: 0 };
  const moving = new Set((doc.animation?.tracks ?? []).map((track) => track.target));
  const nodes: OutlineNode[] = [];
  const visit = (list: SceneNode[], parent: string | undefined) => {
    for (const node of list) {
      counts.nodes += 1;
      const row: OutlineNode = { id: node.id, type: node.type };
      if (parent !== undefined) row.parent = parent;
      if (node.name !== undefined && node.name !== node.id) row.name = node.name;
      if (node.position) row.position = node.position;
      if (node.rotation) row.rotation = node.rotation;
      if (node.scale !== undefined) row.scale = node.scale;
      if (node.visible === false) row.visible = false;
      if (node.note !== undefined) row.note = node.note;
      if (node.type !== 'path' && node.aim !== undefined) row.aim = node.aim;
      if (node.type === 'group') {
        row.children = node.children.length;
        if (node.unit) row.unit = true;
        if (node.asset !== undefined) row.asset = node.asset;
      } else if (node.type === 'mesh') {
        counts.meshes += 1;
        if (node.shape) row.shape = node.shape;
        else row.stored = true;
        if (node.primitive !== undefined) row.primitive = node.primitive;
        if (isWater(node, moving.has(node.id))) row.water = true;
        const material = node.material;
        const look: MaterialDef | undefined = typeof material === 'string' ? palette[material] : material;
        const color = look?.color ?? (material !== undefined && typeof material === 'object' && 'ref' in material ? colorOf(material.ref) : node.shape ? DEFAULTS.material.color : undefined);
        if (color !== undefined) row.color = color.toLowerCase();
      } else if (node.type === 'light') {
        counts.lights += 1;
        row.light = node.light;
        if (node.lookAt) row.lookAt = node.lookAt;
      } else if (node.type === 'camera') {
        counts.cameras += 1;
        if (node.camera) row.camera = node.camera;
        if (node.lookAt) row.lookAt = node.lookAt;
        if (node.focus !== undefined) row.focus = node.focus;
      } else if (node.type === 'path') {
        counts.paths += 1;
        row.points = node.points;
        if (node.closed) row.closed = true;
        if (node.smooth === false) row.smooth = false;
        if (node.preset) row.move = node.preset.id;
      } else if (node.type === 'character') {
        counts.characters += 1;
        if (node.figure) row.figure = node.figure;
        else row.stored = true;
        row.clips = characterClips(node) ?? [];
        if (node.motion) row.motion = node.motion;
      }
      nodes.push(row);
      if (node.type === 'group') visit(node.children, node.id);
    }
  };
  visit(doc.nodes, undefined);

  const tracks = (doc.animation?.tracks ?? []).map((track): OutlineTrack =>
    track.kind === 'follow'
      ? { target: track.target, kind: 'follow', path: track.path, start: track.start ?? 0, end: track.end ?? duration, ...(track.repeat ? { repeat: true as const } : {}) }
      : {
          target: track.target,
          kind: 'keyframes',
          property: track.property,
          keys: track.times.length,
          start: track.times[0] ?? 0,
          end: track.repeat ? duration : (track.times[track.times.length - 1] ?? 0),
          ...(track.repeat ? { repeat: true as const } : {}),
        },
  );
  const active = doc.settings?.activeCamera ?? defaultCamera(doc);
  return {
    version: 1,
    ...(doc.meta?.title !== undefined ? { title: doc.meta.title } : {}),
    aspect: sceneAspect(doc),
    duration,
    fps: doc.timeline?.fps ?? DEFAULTS.fps,
    shots: doc.timeline?.shots ?? [],
    ...(active !== undefined ? { activeCamera: active } : {}),
    counts,
    nodes,
    tracks,
  };
}
