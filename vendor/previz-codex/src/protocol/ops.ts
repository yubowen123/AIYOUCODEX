/**
 * Operations: small edits to a scene, as data. This is what an agent (or any tool) sends when
 * it wants to change a few things instead of replacing the whole file. A list is applied as a
 * whole or not at all, to a copy of the scene; the stage then shows the result as one undoable step.
 */
import { characterClips, tidyFigure, tidyMotion } from './figures.ts';
import { anchorRadius, moveInfo, movePoints } from './moves.ts';
import { defaultCamera, walkNodes } from './types.ts';
import type {
  AspectId,
  CameraDef,
  CurveKind,
  Ease,
  Figure,
  FollowTrack,
  GroupNode,
  KeyframeTrack,
  LightDef,
  MaterialDef,
  Motion,
  PathAnchor,
  PathNode,
  PathPreset,
  SceneDocument,
  SceneNode,
  Shape,
  Shot,
  Track,
  Vec3,
} from './types.ts';
import { checkReferences, operationsIssues } from './validate.ts';
import type { Issue } from './validate.ts';

interface Placing {
  id?: string;
  name?: string;
  /** Id of the group to put the new node in. Top level when absent. */
  parent?: string;
  /** Id of the sibling the new node comes right after. Last when absent. */
  after?: string;
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3 | number;
}

/** A camera's route: waypoints, or a named move (`preset`) to build them from. */
export interface RigPath {
  points?: Vec3[];
  closed?: boolean;
  smooth?: boolean;
  curve?: CurveKind;
  tension?: number;
  preset?: PathPreset;
  /** What a named move is built around. Left out: where the camera stands and what it aims at (or the route's previous anchor). */
  anchor?: Omit<PathAnchor, 'radius'> & { radius?: number };
}

export type RigFollow = Pick<FollowTrack, 'start' | 'end' | 'ease' | 'orient' | 'bounce' | 'repeat' | 'roll' | 'enabled'>;

export type Operation =
  | { op: 'timeline.set'; duration?: number; fps?: number; shots?: Shot[] }
  | { op: 'stage.set'; title?: string; aspect?: AspectId; background?: string; ambient?: number }
  | ({ op: 'node.add'; node: SceneNode } & Pick<Placing, 'parent' | 'after'>)
  | ({ op: 'node.copy'; source: string; ids?: Record<string, string> } & Placing)
  | ({ op: 'node.add.shape'; shape: Shape; material?: string | MaterialDef; water?: boolean } & Placing)
  | ({ op: 'node.add.glb'; url: string } & Placing)
  | ({ op: 'camera.add'; camera?: CameraDef; lookAt?: Vec3 } & Placing)
  | ({ op: 'light.add'; light: LightDef; lookAt?: Vec3 } & Placing)
  | { op: 'node.move'; id: string; position?: Vec3; rotation?: Vec3; quaternion?: [number, number, number, number]; scale?: Vec3 | number }
  | { op: 'node.rename'; id: string; name: string }
  | { op: 'node.visible'; id: string; visible: boolean }
  | { op: 'node.remove'; id: string }
  | { op: 'path.set'; id: string; points?: Vec3[]; closed?: boolean; smooth?: boolean; curve?: CurveKind | null; tension?: number | null; preset?: PathPreset | null; anchor?: PathAnchor | null }
  | ({ op: 'node.follow'; id: string; path: string | null } & RigFollow)
  | ({ op: 'character.motion'; id: string; clip: string | null } & Omit<Motion, 'clip'>)
  | { op: 'character.figure'; id: string; figure: Figure }
  | ({ op: 'camera.lens'; id: string } & Omit<CameraDef, 'ortho' | 'aspect'> & { ortho?: number | null; aspect?: number | null })
  | { op: 'camera.activate'; id: string }
  | ({ op: 'light.set'; id: string } & Omit<LightDef, 'kind'>)
  | ({ op: 'mesh.paint'; id: string; water?: boolean | null } & MaterialDef)
  | { op: 'camera.rig'; id: string; path?: RigPath | null; aim?: string | null; focus?: string | null; follow?: RigFollow }
  | { op: 'node.keys'; id: string; property: KeyframeTrack['property']; keys: { times: number[]; values: number[][]; ease?: Ease; repeat?: boolean } | null }
  | { op: 'shot.trim'; shot: number | string; edge: 'start' | 'end'; time: number; expect?: { start?: number; end?: number } };

/** What a `node.add.glb` operation brings in, read by the caller beforehand (reading a file takes time, applying does not). */
export interface ImportedScene {
  nodes: SceneNode[];
  tracks: Track[];
}

export interface OperationsResult {
  /** The edited copy; present only when every operation applied. */
  doc?: SceneDocument;
  errors: Issue[];
}

const defined = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;

/**
 * Writes a position, rotation or scale the way scenes keep them: nothing where the value is the
 * default (origin, no turn, size 1), one number where the three scales agree.
 */
function setTransform(node: SceneNode, change: { position?: Vec3; rotation?: Vec3; scale?: Vec3 | number }): void {
  const still = (value: Vec3) => value.every((item) => item === 0);
  if (change.position) {
    if (still(change.position)) delete node.position;
    else node.position = change.position;
  }
  if (change.rotation) {
    if (still(change.rotation)) delete node.rotation;
    else node.rotation = change.rotation;
  }
  if (change.scale !== undefined) {
    const scale = Array.isArray(change.scale) && change.scale[0] === change.scale[1] && change.scale[1] === change.scale[2] ? change.scale[0] : change.scale;
    if (scale === 1) delete node.scale;
    else node.scale = scale;
  }
}

/** A name that only repeats the id is not written: the id is what shows when there is no name. */
function setName(node: SceneNode, name: string): void {
  if (name === node.id) delete node.name;
  else node.name = name;
}

/** Euler XYZ degrees for a unit quaternion [x, y, z, w]. */
function eulerDegrees([x, y, z, w]: [number, number, number, number]): Vec3 {
  // Rotation matrix terms, then the same decomposition three.js uses for order XYZ.
  const m11 = 1 - 2 * (y * y + z * z);
  const m12 = 2 * (x * y - z * w);
  const m13 = 2 * (x * z + y * w);
  const m22 = 1 - 2 * (x * x + z * z);
  const m23 = 2 * (y * z - x * w);
  const m32 = 2 * (y * z + x * w);
  const m33 = 1 - 2 * (x * x + y * y);
  const clamped = Math.max(-1, Math.min(1, m13));
  const ry = Math.asin(clamped);
  const [rx, rz] = Math.abs(clamped) < 0.9999999 ? [Math.atan2(-m23, m33), Math.atan2(-m12, m11)] : [Math.atan2(m32, m22), 0];
  const degrees = (radians: number) => Math.round(((radians * 180) / Math.PI) * 1e4) / 1e4;
  return [degrees(rx), degrees(ry), degrees(rz)];
}

/** Applies operations to a copy of the scene. Never throws. `imported` supplies the contents for `node.add.glb`, by position in the list. */
export function applyOperations(source: SceneDocument, operations: unknown, imported: Map<number, ImportedScene> = new Map()): OperationsResult {
  const shape = operationsIssues(operations);
  if (shape.length > 0) return { errors: shape };
  const doc = structuredClone(source);
  const errors: Issue[] = [];
  const tracks = () => (doc.animation ??= { tracks: [] }).tracks;

  const locate = (id: string): { node: SceneNode; siblings: SceneNode[]; parent: GroupNode | null } | undefined => {
    let found: { node: SceneNode; siblings: SceneNode[]; parent: GroupNode | null } | undefined;
    walkNodes(doc.nodes, (node, parent) => {
      if (!found && node.id === id) found = { node, siblings: parent ? parent.children : doc.nodes, parent };
    });
    return found;
  };
  const taken = (id: string) => locate(id) !== undefined;
  const fresh = (wanted: string | undefined, prefix: string): string | null => {
    if (wanted !== undefined) return taken(wanted) ? null : wanted;
    for (let count = 1; ; count += 1) if (!taken(`${prefix}-${count}`)) return `${prefix}-${count}`;
  };

  (operations as Operation[]).forEach((operation, index) => {
    const fail = (message: string) => errors.push({ path: `operations[${index}]`, message });
    const target = (id: string, type?: SceneNode['type']): SceneNode | undefined => {
      const node = locate(id)?.node;
      if (!node) fail(`找不到 id 为 "${id}" 的节点`);
      else if (type && node.type !== type) fail(`"${id}" 不是 ${type} 节点`);
      else return node;
      return undefined;
    };
    /** Puts a new node where the operation asks; false when it cannot. */
    const place = (node: SceneNode, parent: string | undefined, after: string | undefined): boolean => {
      let siblings = doc.nodes;
      if (parent !== undefined) {
        const group = target(parent, 'group');
        if (group?.type !== 'group') return false;
        siblings = group.children;
      }
      if (after === undefined) {
        siblings.push(node);
        return true;
      }
      const at = siblings.findIndex((item) => item.id === after);
      if (at < 0) {
        fail(`"${after}" 不在${parent === undefined ? '最外层' : ` "${parent}" 里`}，没法排在它后面`);
        return false;
      }
      siblings.splice(at + 1, 0, node);
      return true;
    };
    const created = (prefix: string, placing: Placing) => {
      const id = fresh(placing.id, prefix);
      if (id === null) fail(`id "${placing.id}" 已经被占用`);
      if (id === null) return null;
      const common = { id, ...(placing.name !== undefined && placing.name !== id ? { name: placing.name } : {}) } as SceneNode;
      setTransform(common, placing);
      return common as Pick<SceneNode, 'id' | 'name' | 'position' | 'rotation' | 'scale'>;
    };

    switch (operation.op) {
      case 'timeline.set': {
        const timeline = (doc.timeline ??= { duration: 10 });
        if (operation.duration !== undefined) timeline.duration = operation.duration;
        if (operation.fps !== undefined) timeline.fps = operation.fps;
        if (operation.shots !== undefined) timeline.shots = operation.shots;
        break;
      }
      case 'stage.set': {
        const { op: _op, title, ...settings } = operation;
        if (title !== undefined) doc.meta = { ...doc.meta, title };
        if (Object.keys(defined(settings)).length > 0) doc.settings = { ...doc.settings, ...defined(settings) };
        break;
      }
      case 'node.add': {
        const node = structuredClone(operation.node);
        let clash: string | undefined;
        walkNodes([node], (item) => {
          if (clash === undefined && taken(item.id)) clash = item.id;
        });
        if (clash !== undefined) fail(`id "${clash}" 已经被占用`);
        else place(node, operation.parent, operation.after);
        break;
      }
      case 'node.copy': {
        const found = locate(operation.source);
        if (!found) {
          fail(`找不到 id 为 "${operation.source}" 的节点`);
          break;
        }
        const source = found.node;
        const copy = structuredClone(source);
        const wanted: Record<string, string> = { ...operation.ids, ...(operation.id !== undefined ? { [source.id]: operation.id } : {}) };
        const renamed = new Map<string, string>();
        const used = new Set<string>();
        let clash: string | undefined;
        const visit = (item: SceneNode) => {
          let id = wanted[item.id];
          if (id !== undefined) {
            if (taken(id) || used.has(id)) clash ??= id;
          } else {
            // No id asked for: the source's id with "-copy", and a number when that is taken too.
            const stem = `${item.id}-copy`.slice(-58).replace(/^[^A-Za-z0-9]+/, '');
            id = stem;
            for (let count = 2; taken(id) || used.has(id); count += 1) id = `${stem}-${count}`;
          }
          used.add(id);
          renamed.set(item.id, id);
          item.id = id;
          if (item.type === 'group') item.children.forEach(visit);
        };
        visit(copy);
        if (clash !== undefined) {
          fail(`id "${clash}" 已经被占用`);
          break;
        }
        // What pointed at something inside the original points at its copy.
        walkNodes([copy], (item) => {
          if (item.type !== 'path' && item.aim !== undefined) item.aim = renamed.get(item.aim) ?? item.aim;
          if (item.type === 'camera' && item.focus !== undefined) item.focus = renamed.get(item.focus) ?? item.focus;
        });
        setName(copy, operation.name ?? `${source.name ?? source.id} 副本`.slice(0, 128));
        setTransform(copy, operation);
        // Left to itself a copy sits right after its original.
        const beside = operation.parent === undefined || operation.parent === found.parent?.id;
        place(copy, operation.parent ?? found.parent?.id, operation.after ?? (beside ? source.id : undefined));
        break;
      }
      case 'node.add.shape': {
        const common = created(operation.shape.kind, operation);
        if (common) {
          const { material, water } = operation;
          place({ type: 'mesh', ...common, shape: operation.shape, ...(material !== undefined ? { material } : {}), ...(water !== undefined ? { water } : {}) }, operation.parent, operation.after);
        }
        break;
      }
      case 'node.add.glb': {
        const contents = imported.get(index);
        const common = created('import', operation);
        if (!contents) fail(`没有读到 ${operation.url}`);
        else if (common) {
          // Ids the scene already uses are replaced inside the newcomer, and whatever referred to them follows.
          const renamed = new Map<string, string>();
          const visit = (node: SceneNode) => {
            let id = node.id;
            for (let count = 2; taken(id) || [...renamed.values()].includes(id); count += 1) id = `${node.id.slice(0, 56)}-${count}`;
            renamed.set(node.id, id);
            node.id = id;
            if (node.type === 'group') node.children.forEach(visit);
          };
          const nodes = structuredClone(contents.nodes);
          nodes.forEach(visit);
          const mapped = (id: string) => renamed.get(id) ?? id;
          const retarget = (node: SceneNode) => {
            if (node.type !== 'path' && node.aim !== undefined) node.aim = mapped(node.aim);
            if (node.type === 'camera' && node.focus !== undefined) node.focus = mapped(node.focus);
            if (node.type === 'group') node.children.forEach(retarget);
          };
          nodes.forEach(retarget);
          if (place({ type: 'group', ...common, unit: true, asset: operation.url, children: nodes }, operation.parent, operation.after)) {
            for (const track of contents.tracks) {
              tracks().push(track.kind === 'follow' ? { ...track, target: mapped(track.target), path: mapped(track.path) } : { ...track, target: mapped(track.target) });
            }
          }
        }
        break;
      }
      case 'camera.add': {
        const common = created('camera', operation);
        if (common) place(defined({ type: 'camera' as const, ...common, camera: operation.camera, lookAt: operation.lookAt }), operation.parent, operation.after);
        break;
      }
      case 'light.add': {
        const common = created('light', operation);
        if (common) place(defined({ type: 'light' as const, ...common, light: operation.light, lookAt: operation.lookAt }), operation.parent, operation.after);
        break;
      }
      case 'node.move': {
        const node = target(operation.id);
        if (!node) break;
        setTransform(node, { position: operation.position, rotation: operation.quaternion ? eulerDegrees(operation.quaternion) : operation.rotation, scale: operation.scale });
        if ((operation.rotation || operation.quaternion) && 'lookAt' in node) delete node.lookAt;
        break;
      }
      case 'node.rename': {
        const node = target(operation.id);
        if (node) setName(node, operation.name);
        break;
      }
      case 'node.visible': {
        const node = target(operation.id);
        if (!node) break;
        if (operation.visible) delete node.visible;
        else node.visible = false;
        break;
      }
      case 'path.set': {
        const node = target(operation.id, 'path');
        if (node?.type !== 'path') break;
        if (operation.points) node.points = operation.points;
        if (operation.closed === true) node.closed = true;
        else if (operation.closed === false) delete node.closed;
        if (operation.smooth === false) node.smooth = false;
        else if (operation.smooth === true) delete node.smooth;
        if (operation.curve === null) delete node.curve;
        else if (operation.curve !== undefined) node.curve = operation.curve;
        if (operation.tension === null) delete node.tension;
        else if (operation.tension !== undefined) node.tension = operation.tension;
        // Which named move the route counts as built from, and around what. The waypoints are whatever `points` says: nothing is rebuilt here.
        if (operation.preset === null) delete node.preset;
        else if (operation.preset !== undefined) node.preset = operation.preset;
        if (operation.anchor === null) delete node.anchor;
        else if (operation.anchor !== undefined) node.anchor = operation.anchor;
        break;
      }
      case 'node.follow': {
        const node = target(operation.id);
        if (!node) break;
        const { op: _op, id: _id, path, ...timing } = operation;
        const list = tracks();
        const at = list.findIndex((track) => track.kind === 'follow' && track.target === node.id);
        if (path === null) {
          // Off its route. The route stays: something else may travel it, and removing it is `node.remove`.
          if (at >= 0) list.splice(at, 1);
          break;
        }
        if (!target(path, 'path')) break;
        // The whole of how it travels is replaced, the way `node.keys` replaces keys: what is left out goes back to its default.
        const track: FollowTrack = { kind: 'follow', target: node.id, path, ...defined(timing) };
        if (at >= 0) list[at] = track;
        else list.push(track);
        break;
      }
      case 'character.motion': {
        const node = target(operation.id, 'character');
        if (node?.type !== 'character') break;
        const { op: _op, id: _id, clip, ...rest } = operation;
        if (clip === null) {
          delete node.motion;
          break;
        }
        const known = characterClips(node);
        if (known && !known.includes(clip)) {
          fail(`"${node.id}" 没有叫 "${clip}" 的片段，可用的有：${known.join('、') || '（没有）'}`);
          break;
        }
        // All of what it does is replaced: what is left out goes back to its default.
        node.motion = tidyMotion({ clip, ...defined(rest) });
        break;
      }
      case 'character.figure': {
        const node = target(operation.id, 'character');
        if (node?.type !== 'character') break;
        if (node.figure === undefined) {
          fail(`"${node.id}" 的身体是从文件读进来的骨骼，没有可以换的身材`);
          break;
        }
        node.figure = tidyFigure(operation.figure);
        break;
      }
      case 'node.remove': {
        const found = locate(operation.id);
        if (!found) {
          fail(`找不到 id 为 "${operation.id}" 的节点`);
          break;
        }
        const gone = new Set<string>();
        walkNodes([found.node], (node) => gone.add(node.id));
        found.siblings.splice(found.siblings.indexOf(found.node), 1);
        // Whatever only made sense with the removed nodes goes with them.
        if (doc.animation) doc.animation.tracks = doc.animation.tracks.filter((track) => !gone.has(track.target) && !(track.kind === 'follow' && gone.has(track.path)));
        if (doc.timeline?.shots) doc.timeline.shots = doc.timeline.shots.filter((shot) => !gone.has(shot.camera));
        if (doc.settings?.activeCamera && gone.has(doc.settings.activeCamera)) delete doc.settings.activeCamera;
        walkNodes(doc.nodes, (node) => {
          if (node.type !== 'path' && node.aim !== undefined && gone.has(node.aim)) delete node.aim;
          if (node.type === 'camera' && node.focus !== undefined && gone.has(node.focus)) delete node.focus;
        });
        break;
      }
      case 'camera.lens': {
        const node = target(operation.id, 'camera');
        if (node?.type !== 'camera') break;
        const { ortho, aspect, ...kept } = node.camera ?? {};
        // Left out keeps what the camera had; null takes it away.
        const pick = (given: number | null | undefined, previous: number | undefined) => (given === undefined ? previous : (given ?? undefined));
        node.camera = defined({
          ...kept,
          fov: operation.fov ?? kept.fov,
          near: operation.near ?? kept.near,
          far: operation.far ?? kept.far,
          ortho: pick(operation.ortho, ortho),
          aspect: pick(operation.aspect, aspect),
        });
        break;
      }
      case 'camera.activate': {
        if (target(operation.id, 'camera')) doc.settings = { ...doc.settings, activeCamera: operation.id };
        break;
      }
      case 'light.set': {
        const node = target(operation.id, 'light');
        const { op: _op, id: _id, ...changes } = operation;
        if (node?.type === 'light') node.light = { ...node.light, ...defined(changes) };
        break;
      }
      case 'mesh.paint': {
        const node = target(operation.id, 'mesh');
        const { op: _op, id: _id, water, ...changes } = operation;
        if (node?.type !== 'mesh') break;
        if (water === null) delete node.water;
        else if (water !== undefined) node.water = water;
        const look = defined(changes);
        if (Object.keys(look).length === 0) break;
        const current = typeof node.material === 'string' ? doc.materials?.[node.material] : node.material;
        node.material = { ...current, ...look };
        break;
      }
      case 'camera.rig': {
        const camera = target(operation.id, 'camera');
        if (camera?.type !== 'camera') break;
        if (operation.aim !== undefined) {
          if (operation.aim === null) delete camera.aim;
          else if (target(operation.aim)) camera.aim = operation.aim;
        }
        if (operation.focus !== undefined) {
          if (operation.focus === null) delete camera.focus;
          else if (target(operation.focus)) camera.focus = operation.focus;
        }
        const riding = tracks().find((track): track is FollowTrack => track.kind === 'follow' && track.target === camera.id);
        if (operation.path === null) {
          // Take the camera off its route: the track goes, and the route with it unless something else still travels it.
          if (riding) {
            doc.animation!.tracks = tracks().filter((track) => track !== riding);
            const shared = tracks().some((track) => track.kind === 'follow' && track.path === riding.path);
            const route = locate(riding.path);
            if (route && !shared) route.siblings.splice(route.siblings.indexOf(route.node), 1);
          }
        } else if (operation.path) {
          const found = riding ? locate(riding.path)?.node : undefined;
          const existing = found?.type === 'path' ? found : undefined;
          const { anchor: given, points: waypoints, ...shape } = operation.path;
          let points = waypoints;
          let anchor: PathAnchor | undefined = given ? { ...given, radius: given.radius ?? anchorRadius(given.origin, given.focus) } : undefined;
          let timing: RigFollow = {};
          if (!points && shape.preset) {
            // A named move: built around what the caller says, else around the route's last anchor,
            // else around where the camera stands and what it aims at.
            const aimed = camera.aim !== undefined ? locate(camera.aim)?.node : undefined;
            const focus = aimed ? (aimed.position ?? [0, 0, 0]) : camera.lookAt;
            anchor ??= existing?.anchor ?? (focus ? { origin: camera.position ?? [0, 0, 0], focus, radius: anchorRadius(camera.position ?? [0, 0, 0], focus) } : undefined);
            if (!anchor) {
              fail(`运镜 "${shape.preset.id}" 需要 anchor（origin 和 focus），或者先让相机 aim 一个节点`);
              break;
            }
            const move = moveInfo(shape.preset.id);
            const built = movePoints(shape.preset, anchor);
            points = built.points;
            shape.closed ??= built.closed;
            timing = { start: 0, end: Math.min(move.seconds, doc.timeline?.duration ?? move.seconds), ease: 'inout', orient: move.facing === 'ahead' ? 'tangent' : 'none' };
            if (move.facing === 'focus' && camera.aim === undefined) {
              // The move looks at its point of interest all the way: give the camera something there to aim at.
              const mark = fresh(undefined, `${camera.id}.focus`)!;
              doc.nodes.push({ type: 'marker', id: mark, name: `${camera.name ?? camera.id} 焦点`, position: anchor.focus });
              camera.aim = mark;
            }
          }
          if (!points) break;
          const route: PathNode = {
            type: 'path',
            id: existing?.id ?? fresh(undefined, `${camera.id}.route`)!,
            name: existing?.name ?? `${camera.name ?? camera.id} 路径`,
            // Waypoints of a named move are world positions: the route itself must not be moved.
            ...(existing?.position && !shape.preset ? { position: existing.position } : {}),
            ...defined(shape),
            points,
            ...(anchor ? { anchor } : {}),
          };
          if (existing) {
            for (const key of Object.keys(existing)) delete (existing as unknown as Record<string, unknown>)[key];
            Object.assign(existing, route);
          } else doc.nodes.push(route);
          if (riding) Object.assign(riding, shape.preset ? defined(timing) : {});
          else tracks().push({ kind: 'follow', target: camera.id, path: route.id, ...defined(timing) });
        }
        if (operation.follow && operation.path !== null) {
          const track = tracks().find((item): item is FollowTrack => item.kind === 'follow' && item.target === camera.id);
          if (track) Object.assign(track, defined(operation.follow));
          else if (!operation.path) fail(`相机 "${camera.id}" 还没有路径，先给它一条 path`);
        }
        break;
      }
      case 'node.keys': {
        const node = target(operation.id);
        if (!node) break;
        const turning = (property: string) => property === 'rotation' || property === 'quaternion';
        const same = (track: Track) =>
          track.kind === 'keyframes' && track.target === node.id && (track.property === operation.property || (turning(track.property) && turning(operation.property)));
        const list = tracks();
        const at = list.findIndex(same);
        const kept = list.filter((track) => !same(track));
        // The new keys take the place of the ones they replace, so what is written later still wins as before.
        if (operation.keys) kept.splice(at < 0 ? kept.length : at, 0, { kind: 'keyframes', target: node.id, property: operation.property, ...defined(operation.keys) });
        doc.animation = { tracks: kept };
        break;
      }
      case 'shot.trim': {
        const shots = doc.timeline?.shots ?? [];
        const { shot: wanted, edge, time, expect } = operation;
        const named = typeof wanted === 'number' ? (shots[wanted] ? [shots[wanted]] : []) : shots.filter((shot) => shot.camera === wanted || shot.name === wanted);
        const near = (value: number, believed: number | undefined) => believed === undefined || Math.abs(value - believed) <= 0.05;
        const fitting = named.filter((shot) => near(shot.start, expect?.start) && near(shot.end, expect?.end));
        const span = (shot: Shot) => `${shot.start}–${shot.end} 秒`;
        if (named.length === 0) fail(`找不到镜头 ${JSON.stringify(wanted)}`);
        else if (fitting.length === 0) fail(`镜头 ${JSON.stringify(wanted)} 已经变了（现在是 ${named.map(span).join('、')}），请按现在的时间重试`);
        else if (fitting.length > 1) fail(`有 ${fitting.length} 个镜头都对得上 ${JSON.stringify(wanted)}，请改用序号，或用 expect 写明它现在的起止时间`);
        else {
          const shot = fitting[0];
          const cut = shot[edge];
          // The shot that meets this one at the cut keeps meeting it.
          const neighbour = shots.find((other) => other !== shot && Math.abs((edge === 'start' ? other.end : other.start) - cut) < 1e-6);
          shot[edge] = time;
          if (neighbour) neighbour[edge === 'start' ? 'end' : 'start'] = time;
        }
        break;
      }
    }
  });

  if (errors.length > 0) return { errors };
  if (doc.animation && doc.animation.tracks.length === 0) delete doc.animation;
  // Naming the camera that would be shown anyway says nothing: scenes leave it out.
  if (doc.settings?.activeCamera !== undefined && doc.settings.activeCamera === defaultCamera(doc)) delete doc.settings.activeCamera;
  const checked = checkReferences(doc);
  if (checked.errors.length > 0) return { errors: checked.errors.map((issue) => ({ path: `应用后 ${issue.path}`, message: issue.message })) };
  return { doc, errors };
}
