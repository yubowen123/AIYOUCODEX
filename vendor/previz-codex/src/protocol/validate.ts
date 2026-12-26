/**
 * Checks scenes against the protocol and explains every problem with the place
 * it sits at, so a person or an agent can fix the file.
 * Structure comes from the JSON Schemas; the cross-reference rules live here.
 */
import {checkStructure,checkSceneExtras,checkNodeExtras,checkOperations,checkJournal,checkOutline} from './checks.mjs';
import type { ValidateFunction } from 'ajv';
import { characterClips } from './figures.ts';
import { journalSchema, nodeExtrasSchema, operationsSchema, outlineSchema, sceneExtrasSchema, sceneSchema } from './schema.ts';
import { SCENE_FORMAT, SCENE_VERSION, walkNodes } from './types.ts';
import type { SceneDocument, SceneNode } from './types.ts';

export interface Issue {
  /** JSON path such as `nodes[3].children[0].shape`. */
  path: string;
  message: string;
}

export interface SceneStats {
  nodes: number;
  meshes: number;
  cameras: number;
  lights: number;
  paths: number;
  characters: number;
  tracks: number;
  duration: number;
}

export interface ValidationResult {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  /** Present only when `ok`. */
  doc?: SceneDocument;
  stats?: SceneStats;
}

const MAX_NODES = 20000;
const MAX_DEPTH = 32;

function pointerToPath(pointer: string): string {
  if (!pointer) return '(文件根)';
  return pointer
    .split('/')
    .slice(1)
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
    .map((part, index) => (/^\d+$/.test(part) ? `[${part}]` : index === 0 ? part : `.${part}`))
    .join('');
}

/** The id of the node that contains the JSON pointer, to make messages easy to locate. */
function owningNodeId(root: unknown, pointer: string): string | undefined {
  let current: unknown = root;
  let found: string | undefined;
  for (const raw of pointer.split('/').slice(1)) {
    if (current === null || typeof current !== 'object') break;
    current = (current as Record<string, unknown>)[raw.replace(/~1/g, '/').replace(/~0/g, '~')];
    if (current !== null && typeof current === 'object' && !Array.isArray(current)) {
      const candidate = current as Record<string, unknown>;
      if (typeof candidate.id === 'string' && typeof candidate.type === 'string') found = candidate.id;
    }
  }
  return found;
}

function issuesOf(check: ValidateFunction, input: unknown, prefix = ''): Issue[] {
  if (check(input)) return [];
  const issues: Issue[] = [];
  const seen = new Set<string>();
  for (const error of check.errors ?? []) {
    const params = error.params as Record<string, unknown>;
    let message: string;
    switch (error.keyword) {
      case 'additionalProperties':
        message = `未知字段 "${String(params.additionalProperty)}"`;
        break;
      case 'required':
        message = `缺少必填字段 "${String(params.missingProperty)}"`;
        break;
      case 'discriminator':
        message = `"${String(params.tag)}" 的取值不在协议内：${JSON.stringify(params.tagValue)}`;
        break;
      case 'const':
        message = `应为 ${JSON.stringify(params.allowedValue)}`;
        break;
      case 'enum':
        message = `应为以下之一：${(params.allowedValues as unknown[]).map((value) => JSON.stringify(value)).join('、')}`;
        break;
      case 'type':
        message = `类型应为 ${String(params.type)}`;
        break;
      case 'minItems':
        message = `至少要有 ${String(params.limit)} 项`;
        break;
      case 'maxItems':
        message = `最多只能有 ${String(params.limit)} 项`;
        break;
      case 'minimum':
      case 'maximum':
      case 'exclusiveMinimum':
      case 'exclusiveMaximum':
        message = `数值应 ${String(params.comparison)} ${String(params.limit)}`;
        break;
      case 'pattern':
        message = `写法不对，应匹配 ${String(params.pattern)}`;
        break;
      case 'anyOf':
      case 'oneOf':
        continue; // the branch errors already say what is wrong
      default:
        message = error.message ?? error.keyword;
    }
    const owner = owningNodeId(input, error.instancePath);
    const at = pointerToPath(error.instancePath);
    const path = prefix === '' ? at : error.instancePath === '' ? prefix : at.startsWith('[') ? `${prefix}${at}` : `${prefix}.${at}`;
    const issue = { path, message: owner ? `${message}（节点 ${owner}）` : message };
    const key = `${issue.path}|${issue.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      issues.push(issue);
    }
  }
  return issues;
}

function referenceIssues(doc: SceneDocument, errors: Issue[], warnings: Issue[]): SceneStats {
  const byId = new Map<string, { node: SceneNode; trail: string }>();
  const stats: SceneStats = { nodes: 0, meshes: 0, cameras: 0, lights: 0, paths: 0, characters: 0, tracks: 0, duration: 0 };
  const depthOf = (trail: string) => trail.split('.children').length;

  walkNodes(doc.nodes, (node, _parent, trail) => {
    stats.nodes += 1;
    if (node.type === 'mesh') stats.meshes += 1;
    if (node.type === 'camera') stats.cameras += 1;
    if (node.type === 'light') stats.lights += 1;
    if (node.type === 'path') stats.paths += 1;
    const earlier = byId.get(node.id);
    if (earlier) errors.push({ path: `${trail}.id`, message: `id "${node.id}" 重复，已在 ${earlier.trail} 用过` });
    else byId.set(node.id, { node, trail });
    if (depthOf(trail) > MAX_DEPTH) errors.push({ path: trail, message: `嵌套超过 ${MAX_DEPTH} 层` });
    if (node.type === 'mesh' && typeof node.material === 'string' && !doc.materials?.[node.material]) {
      errors.push({ path: `${trail}.material`, message: `materials 里没有 "${node.material}"` });
    }
    if (node.type === 'group' && node.children.length === 0) {
      warnings.push({ path: trail, message: `分组 "${node.id}" 没有子节点` });
    }
    if (node.type === 'character') {
      stats.characters += 1;
      if (node.figure === undefined && node.rig === undefined) errors.push({ path: trail, message: `角色 "${node.id}" 既没有 figure 也没有读入的骨骼` });
      const known = characterClips(node);
      if (node.motion && known && !known.includes(node.motion.clip)) {
        errors.push({ path: `${trail}.motion.clip`, message: `没有叫 "${node.motion.clip}" 的片段，可用的有：${known.join('、') || '（没有）'}` });
      }
    }
  });
  if (stats.nodes > MAX_NODES) errors.push({ path: 'nodes', message: `节点数 ${stats.nodes} 超过上限 ${MAX_NODES}` });

  walkNodes(doc.nodes, (node, _parent, trail) => {
    if (node.type === 'camera' && node.focus !== undefined && !byId.has(node.focus)) {
      errors.push({ path: `${trail}.focus`, message: `找不到 id 为 "${node.focus}" 的节点` });
    }
    if (node.type === 'path' || node.aim === undefined) return;
    if (node.aim === node.id) errors.push({ path: `${trail}.aim`, message: '不能对准自己' });
    else if (!byId.has(node.aim)) errors.push({ path: `${trail}.aim`, message: `找不到 id 为 "${node.aim}" 的节点` });
  });
  const active = doc.settings?.activeCamera;
  if (active !== undefined && byId.get(active)?.node.type !== 'camera') {
    errors.push({ path: 'settings.activeCamera', message: `"${active}" 不是 camera 节点` });
  }

  const duration = doc.timeline?.duration ?? 0;
  stats.duration = duration;
  const tracks = doc.animation?.tracks ?? [];
  stats.tracks = tracks.length;
  const moved = new Map<string, string>();
  tracks.forEach((track, index) => {
    const trail = `animation.tracks[${index}]`;
    const target = byId.get(track.target);
    if (!target) errors.push({ path: `${trail}.target`, message: `找不到 id 为 "${track.target}" 的节点` });
    if (track.kind === 'keyframes') {
      if (track.times.length !== track.values.length) {
        errors.push({ path: trail, message: `times 有 ${track.times.length} 项，values 有 ${track.values.length} 项，两者必须一样多` });
      }
      const size = track.property === 'quaternion' ? 4 : 3;
      if (track.values.some((value) => value.length !== size)) {
        errors.push({ path: `${trail}.values`, message: `${track.property} 的每个值必须是 ${size} 个数` });
      }
      for (let i = 1; i < track.times.length; i += 1) {
        if (track.times[i] <= track.times[i - 1]) {
          errors.push({ path: `${trail}.times[${i}]`, message: '时间必须严格递增' });
          break;
        }
      }
      if (track.repeat && track.times.length < 2) {
        errors.push({ path: `${trail}.repeat`, message: '循环至少需要两个关键帧' });
      }
      if (duration > 0 && !track.repeat && track.times[track.times.length - 1] > duration) {
        warnings.push({ path: `${trail}.times`, message: `最后一个关键帧超出了时间轴长度 ${duration} 秒` });
      }
      if (track.property === 'position') {
        const other = moved.get(track.target);
        if (other) warnings.push({ path: trail, message: `节点 "${track.target}" 的位置已被 ${other} 控制，后写的生效` });
        moved.set(track.target, trail);
      }
    } else {
      const path = byId.get(track.path);
      if (!path) errors.push({ path: `${trail}.path`, message: `找不到 id 为 "${track.path}" 的节点` });
      else if (path.node.type !== 'path') errors.push({ path: `${trail}.path`, message: `"${track.path}" 不是 path 节点` });
      if (track.target === track.path) errors.push({ path: `${trail}.target`, message: '路径不能沿自己移动' });
      const start = track.start ?? 0;
      if (track.end !== undefined && track.end <= start) errors.push({ path: `${trail}.end`, message: 'end 必须大于 start' });
      const other = moved.get(track.target);
      if (other) warnings.push({ path: trail, message: `节点 "${track.target}" 的位置已被 ${other} 控制，后写的生效` });
      moved.set(track.target, trail);
    }
  });

  const shots = doc.timeline?.shots ?? [];
  let previousEnd = 0;
  shots.forEach((shot, index) => {
    const trail = `timeline.shots[${index}]`;
    const camera = byId.get(shot.camera);
    if (!camera) errors.push({ path: `${trail}.camera`, message: `找不到 id 为 "${shot.camera}" 的节点` });
    else if (camera.node.type !== 'camera') errors.push({ path: `${trail}.camera`, message: `"${shot.camera}" 不是 camera 节点` });
    if (shot.end <= shot.start) errors.push({ path: trail, message: 'end 必须大于 start' });
    if (shot.end > duration) errors.push({ path: `${trail}.end`, message: `超出了时间轴长度 ${duration} 秒` });
    if (shot.start < previousEnd) errors.push({ path: `${trail}.start`, message: '镜头必须按时间先后排列，且不能重叠' });
    previousEnd = Math.max(previousEnd, shot.end);
  });
  if (stats.cameras > 0 && shots.length === 0) {
    warnings.push({ path: 'timeline.shots', message: '有相机但没有镜头：预览模式会默认用第一个相机' });
  }

  const view = doc.settings?.view;
  if (view && view.position.every((value, axis) => value === view.target[axis])) {
    errors.push({ path: 'settings.view', message: 'position 和 target 不能是同一个点' });
  }
  return stats;
}

/** The cross-reference rules alone, for a scene that is already known to be well-formed (one read from a GLB). */
export function checkReferences(doc: SceneDocument): { errors: Issue[]; warnings: Issue[]; stats: SceneStats } {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const stats = referenceIssues(doc, errors, warnings);
  return { errors, warnings, stats };
}

/** Problems in the `extras` this app keeps in a GLB: on the scene, or on one node. `where` names the place. */
export function extrasIssues(kind: 'scene' | 'node', value: unknown, where: string): Issue[] {
  return issuesOf(kind === 'scene' ? checkSceneExtras : checkNodeExtras, value, where);
}

/** Problems in the shape of an operation journal. */
export function journalIssues(value: unknown): Issue[] {
  return issuesOf(checkJournal, value, 'journal');
}

/** Problems in the shape of a list of operations. */
export function operationsIssues(value: unknown): Issue[] {
  return issuesOf(checkOperations, value, 'operations');
}



/** Problems in the shape of a scene outline. The stage only writes outlines, so the check is built the first time something asks. */
export function outlineIssues(value: unknown): Issue[] {

  return issuesOf(checkOutline, value, 'outline');
}

/** Validates an already-parsed value. Never throws. */
export function validateScene(input: unknown): ValidationResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: [{ path: '(文件根)', message: '场景文件必须是一个 JSON 对象' }], warnings };
  }
  const head = input as { format?: unknown; version?: unknown };
  if (head.format !== SCENE_FORMAT) {
    return { ok: false, errors: [{ path: 'format', message: `应为 "${SCENE_FORMAT}"，这不是场景文件` }], warnings };
  }
  if (typeof head.version === 'number' && head.version > SCENE_VERSION) {
    return {
      ok: false,
      errors: [{ path: 'version', message: `文件是 v${head.version}，这个程序只认识到 v${SCENE_VERSION}，请先升级程序` }],
      warnings,
    };
  }
  errors.push(...issuesOf(checkStructure, input));
  if (errors.length > 0) return { ok: false, errors, warnings };
  const doc = input as SceneDocument;
  const stats = referenceIssues(doc, errors, warnings);
  if (errors.length > 0) return { ok: false, errors, warnings };
  return { ok: true, errors, warnings, doc, stats };
}

/** Validates file text. Never throws. */
export function parseScene(text: string): ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [{ path: '(文件根)', message: `不是合法的 JSON：${reason}` }], warnings: [] };
  }
  return validateScene(parsed);
}

export function describeIssues(issues: Issue[], limit = 20): string {
  const lines = issues.slice(0, limit).map((issue) => `${issue.path}: ${issue.message}`);
  if (issues.length > limit) lines.push(`…另有 ${issues.length - limit} 处`);
  return lines.join('\n');
}
