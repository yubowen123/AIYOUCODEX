/**
 * JSON Schema (draft-07) of the scene document, built as a plain object so the
 * app, the command-line tools and the emitted schema file all share one source.
 */
import { ASPECTS, MOVE_IDS, SCENE_FORMAT, SCENE_VERSION } from './types.ts';

type Json = Record<string, unknown>;

const num = (extra: Json = {}): Json => ({ type: 'number', ...extra });
const str = (extra: Json = {}): Json => ({ type: 'string', ...extra });
const tuple = (length: number, description?: string): Json => ({
  type: 'array',
  items: { type: 'number' },
  minItems: length,
  maxItems: length,
  ...(description ? { description } : {}),
});
const object = (properties: Json, required: string[] = [], extra: Json = {}): Json => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
  ...extra,
});
const union = (tag: string, branches: Json[], description?: string): Json => ({
  type: 'object',
  discriminator: { propertyName: tag },
  required: [tag],
  oneOf: branches,
  ...(description ? { description } : {}),
});

const color = str({ pattern: '^#[0-9a-fA-F]{6}$', description: '"#rrggbb"' });
const id = str({
  pattern: '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$',
  description: 'Unique in the document. Letters, digits, "_", ".", "-"; at most 64 characters.',
});
const ref = str({ minLength: 1, description: 'The id of another node.' });
const positive = num({ exclusiveMinimum: 0 });
const anchor = { enum: ['center', 'bottom'], description: 'Local origin: the centre (default) or the middle of the underside.' };

const material = object({
  color,
  roughness: num({ minimum: 0, maximum: 1 }),
  metalness: num({ minimum: 0, maximum: 1 }),
  opacity: num({ minimum: 0, maximum: 1 }),
});

const shape = (kind: string, properties: Json, required: string[], description: string): Json =>
  object({ kind: { const: kind }, ...properties }, ['kind', ...required], { description });

const shapes = union('kind', [
  shape('box', { size: tuple(3), anchor }, ['size'], 'Box of size [x, y, z].'),
  shape('sphere', { radius: positive, segments: { type: 'integer', minimum: 4, maximum: 64 }, anchor }, ['radius'], 'Sphere.'),
  shape(
    'cylinder',
    { radius: positive, radiusTop: num({ minimum: 0 }), height: positive, sides: { type: 'integer', minimum: 3, maximum: 64 }, anchor },
    ['radius', 'height'],
    'Upright cylinder; radiusTop tapers it; a small `sides` makes a prism (6 = hexagonal).',
  ),
  shape('cone', { radius: positive, height: positive, sides: { type: 'integer', minimum: 3, maximum: 64 }, anchor }, ['radius', 'height'], 'Upright cone.'),
  shape('pyramid', { base: { anyOf: [positive, tuple(2)] }, height: positive, anchor }, ['base', 'height'], 'Four-sided pyramid; base is the edge length or [x, z].'),
  shape('capsule', { radius: positive, height: positive, anchor }, ['radius', 'height'], 'Upright capsule; height includes both caps.'),
  shape('plane', { size: tuple(2) }, ['size'], 'Flat horizontal rectangle [x, z], facing up.'),
  shape('prism', { size: tuple(3), anchor }, ['size'], 'Triangular prism (a gable roof): base x wide, y tall, ridge running z long.'),
  shape(
    'torus',
    { radius: positive, tube: positive, arc: num({ exclusiveMinimum: 0, maximum: 360 }), anchor },
    ['radius', 'tube'],
    'Ring standing in the XY plane; arc in degrees (180 = an arch).',
  ),
  shape(
    'extrude',
    { outline: { type: 'array', items: tuple(2), minItems: 3, maxItems: 256 }, height: positive, anchor },
    ['outline', 'height'],
    'Polygon outline of [x, z] points pushed straight up by `height`.',
  ),
]);

const common: Json = {
  id,
  name: str({ maxLength: 128 }),
  position: tuple(3, 'Metres, relative to the parent.'),
  rotation: tuple(3, 'Euler XYZ in degrees, relative to the parent.'),
  scale: { anyOf: [num(), tuple(3)] },
  visible: { type: 'boolean' },
  note: str({ maxLength: 2000, description: 'Free text from the generator; never interpreted.' }),
  extras: { type: 'object', description: 'Any other data from the generator. Kept as it is, never interpreted.' },
};

const curveKind = { enum: ['centripetal', 'chordal', 'catmullrom'], description: 'How the smooth curve is fitted. Default centripetal.' };
const tension = num({ minimum: 0, maximum: 1, description: 'For curve "catmullrom" only. Default 0.5.' });
const pathPreset = object(
  {
    id: { enum: [...MOVE_IDS] },
    intensity: num({ minimum: 0.25, maximum: 2 }),
    framing: { enum: ['close', 'medium', 'wide'] },
  },
  ['id'],
  { description: 'The camera move this route was generated from.' },
);
const pathAnchor = object({ origin: tuple(3), focus: tuple(3), radius: num({ exclusiveMinimum: 0 }) }, ['origin', 'focus', 'radius'], {
  description: 'What the move was built around: where the camera stood, what it looked at, how far that was.',
});
const lens: Json = {
  fov: num({ minimum: 5, maximum: 120, description: 'Vertical field of view in degrees.' }),
  ortho: num({ exclusiveMinimum: 0, description: 'Height of the view in metres; makes the camera orthographic.' }),
  aspect: num({ minimum: 0.1, maximum: 10, description: "Width ÷ height of this camera's own frame, used when the scene sets no frame shape." }),
  near: positive,
  far: positive,
};
const aim = { ...ref, description: 'Id of a node to keep facing every frame. Wins over rotation and lookAt.' };
const lookAt = tuple(3, 'World point to face once, at load. Ignored when rotation is given.');
const water = {
  type: 'boolean',
  description:
    'true: the surface ripples as water on the stage. false: it stays still. Unset: meshes named like water (sea, lake, river, pond, water, waves, 海面, 湖面, 水面, 池塘…) ripple. A mesh that is itself animated never ripples. Files keep the flat mesh.',
};
const figure = object(
  {
    build: { enum: ['jointed', 'blocky'], description: 'jointed (default): rounded limbs with ball joints. blocky: boxes.' },
    height: num({ minimum: 0.5, maximum: 2.5, description: 'Standing height in metres. Default 1.75; shorter figures get a child\'s proportions.' }),
    color,
  },
  [],
  { description: 'A figure the stage builds itself. Its clips: stand, walk, run, wave, nod, jump, and the poses sit, point, crouch.' },
);
const motionProps: Json = {
  start: num({ minimum: 0, description: 'Second of the timeline at which the clip starts; until then its first frame is held. Default 0.' }),
  speed: num({ exclusiveMinimum: 0, maximum: 10, description: '1 plays the clip at its own pace. Default 1.' }),
  loop: { type: 'boolean', description: 'false plays the clip once, then holds its last frame. Default true.' },
  hold: num({ minimum: 0, maximum: 1, description: 'Holds the clip still at this point of it (0 its start, 1 its end): a pose.' }),
};
const motion = object({ clip: str({ minLength: 1, maxLength: 128, description: 'Name of one of the character\'s clips.' }), ...motionProps }, ['clip'], {
  description: 'What a character does over the timeline. Absent: it stands still in its rest pose.',
});

const node = (type: string, properties: Json, required: string[], description: string): Json =>
  object({ type: { const: type }, ...common, ...properties }, ['type', 'id', ...required], { description });

const nodes = union('type', [
  node(
    'group',
    {
      aim,
      unit: { type: 'boolean', description: 'A click on anything inside selects this whole group.' },
      asset: str({ maxLength: 2000, description: 'Where the contents came from, for a group brought in from another file.' }),
      children: { type: 'array', items: { $ref: '#/definitions/node' } },
    },
    ['children'],
    'Container. Only groups have children.',
  ),
  node('mesh', { aim, shape: shapes, material: { anyOf: [str({ minLength: 1 }), material] }, water }, ['shape'], 'One primitive shape.'),
  node(
    'light',
    {
      aim,
      lookAt,
      light: object(
        {
          kind: { enum: ['directional', 'point', 'spot'] },
          color,
          intensity: num({ minimum: 0 }),
          distance: num({ minimum: 0 }),
          angle: num({ exclusiveMinimum: 0, maximum: 89 }),
          penumbra: num({ minimum: 0, maximum: 1 }),
          castShadow: { type: 'boolean', description: 'Whether the light throws shadows. Default false.' },
        },
        ['kind'],
      ),
    },
    ['light'],
    'Light. Directional and spot lights shine along their -Z axis.',
  ),
  node(
    'camera',
    {
      aim,
      lookAt,
      camera: object(lens),
      focus: { ...ref, description: 'Id of the node the lens is focused on. Recorded only.' },
    },
    [],
    'Shot camera; looks along its -Z axis.',
  ),
  node(
    'path',
    {
      points: { type: 'array', items: tuple(3), minItems: 2, maxItems: 512 },
      closed: { type: 'boolean' },
      smooth: { type: 'boolean' },
      curve: curveKind,
      tension,
      preset: pathPreset,
      anchor: pathAnchor,
    },
    ['points'],
    'A route through waypoints, for cameras and objects to follow.',
  ),
  node('marker', { aim }, [], 'An empty point in space: something to aim at or to animate.'),
  node('character', { aim, figure, motion }, ['figure'], 'A person: a figure with bones, moved by its clips. Faces +Z and stands on its origin.'),
]);

const times = { type: 'array', items: num({ minimum: 0 }), minItems: 1, maxItems: 4096 };

const keyframes = (properties: string[], valueSize: Json): Json =>
  object(
    {
      kind: { const: 'keyframes' },
      target: ref,
      property: { enum: properties },
      times,
      values: { type: 'array', items: valueSize, minItems: 1, maxItems: 4096 },
      ease: { enum: ['linear', 'smooth', 'step'] },
      repeat: { type: 'boolean' },
    },
    ['kind', 'target', 'property', 'times', 'values'],
    { description: 'Keyed values for one property of one node. Values are absolute and replace the node\'s own value.' },
  );

const follow = object(
  {
    kind: { const: 'follow' },
    target: ref,
    path: ref,
    start: num({ minimum: 0 }),
    end: num({ minimum: 0 }),
    ease: { enum: ['linear', 'in', 'out', 'inout', 'smooth'] },
    orient: { enum: ['none', 'tangent'] },
    bounce: { type: 'boolean', description: 'Go to the end and come back within the same time.' },
    repeat: { type: 'boolean', description: 'After `end`, start over, for the rest of the timeline.' },
    roll: num({ minimum: -360, maximum: 360, description: 'Degrees of roll about the direction faced.' }),
    enabled: { type: 'boolean', description: 'false switches the track off without deleting it.' },
  },
  ['kind', 'target', 'path'],
  { description: 'Moves a node along a path node between `start` and `end` seconds at constant speed.' },
);

/** Tracks as a scene description may write them. */
const tracks = union('kind', [keyframes(['position', 'rotation', 'scale'], tuple(3)), follow]);
/** Tracks as a GLB carries them: the same, plus quaternion keys read from glTF animation. */
const storedTracks = union('kind', [
  keyframes(['position', 'rotation', 'scale', 'quaternion'], { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 4 }),
  follow,
]);

const meta = object({ title: str({ maxLength: 128 }), description: str({ maxLength: 4000 }), generator: str({ maxLength: 200 }) });
const settings = object({
  aspect: { enum: [...ASPECTS] },
  background: color,
  ambient: num({ minimum: 0, maximum: 10 }),
  view: object({ position: tuple(3), target: tuple(3) }, ['position', 'target']),
  activeCamera: { ...ref, description: 'Id of the camera shown in the corner preview.' },
});
const timeline = object(
  {
    duration: num({ exclusiveMinimum: 0, maximum: 3600 }),
    fps: num({ minimum: 1, maximum: 120 }),
    shots: {
      type: 'array',
      items: object({ camera: ref, start: num({ minimum: 0 }), end: num({ minimum: 0 }), name: str({ maxLength: 128 }) }, ['camera', 'start', 'end']),
    },
  },
  ['duration'],
);

const DRAFT = 'http://json-schema.org/draft-07/schema#';

/** A scene description: the JSON a scene script (or a person) writes, compiled to GLB by the tools. */
export const sceneSchema: Json = {
  $schema: DRAFT,
  $id: `${SCENE_FORMAT}/v${SCENE_VERSION}`,
  title: 'Previz stage scene description',
  description: 'Units: metres, Y up, right-handed. Rotations: Euler XYZ degrees. Colours: "#rrggbb". Times: seconds.',
  type: 'object',
  properties: {
    format: { const: SCENE_FORMAT },
    version: { const: SCENE_VERSION },
    meta,
    settings,
    materials: { type: 'object', additionalProperties: material },
    nodes: { type: 'array', items: { $ref: '#/definitions/node' } },
    animation: object({ tracks: { type: 'array', items: tracks } }, ['tracks']),
    timeline,
    extras: { type: 'object', description: 'Any other data from the generator. Kept as it is, never interpreted.' },
  },
  required: ['format', 'version', 'nodes'],
  additionalProperties: false,
  definitions: { node: nodes },
};

/** What a GLB written for this app carries in its scene `extras.previzStage`. */
export const sceneExtrasSchema: Json = {
  $schema: DRAFT,
  $id: `${SCENE_FORMAT}/glb-scene-extras/v${SCENE_VERSION}`,
  title: 'Previz stage: GLB scene extras',
  ...object({ version: { const: SCENE_VERSION }, meta, settings, timeline, tracks: { type: 'array', items: storedTracks } }, ['version']),
};

/** What a node of such a GLB may carry in its `extras.previzStage`. */
export const nodeExtrasSchema: Json = {
  $schema: DRAFT,
  $id: `${SCENE_FORMAT}/glb-node-extras/v${SCENE_VERSION}`,
  title: 'Previz stage: GLB node extras',
  ...object({
    id,
    name: str({ maxLength: 128 }),
    kind: { enum: ['marker', 'path'], description: 'marker: an empty point. path: a route whose waypoints are its children.' },
    unit: { type: 'boolean', description: 'A click on anything inside selects this whole node.' },
    aim: { ...ref, description: 'Id of a node to keep facing every frame.' },
    note: str({ maxLength: 2000 }),
    hidden: { type: 'boolean' },
    closed: { type: 'boolean', description: 'Paths only.' },
    smooth: { type: 'boolean', description: 'Paths only. Default true.' },
    curve: curveKind,
    tension,
    preset: pathPreset,
    anchor: pathAnchor,
    focus: { ...ref, description: 'Cameras only: id of the node the lens is focused on.' },
    ortho: num({ exclusiveMinimum: 0, description: 'Cameras only: the height of an orthographic view in metres.' }),
    aspect: num({ minimum: 0.1, maximum: 10, description: "Cameras only: width ÷ height of the camera's own frame." }),
    castShadow: { type: 'boolean', description: 'Lights only: whether the light throws shadows.' },
    shape: { ...shapes, description: 'Meshes only: the basic shape this mesh is. Read back as that shape while the geometry in the file still matches it.' },
    primitive: str({ maxLength: 32, description: 'Meshes only: which basic shape the mesh started as, when no more than that is known.' }),
    water: { ...water, description: `Meshes only: ${water.description}` },
    asset: str({ maxLength: 2000, description: 'Groups only: where imported contents came from.' }),
    character: object(
      { figure, motion, clips: { type: 'array', items: str({ minLength: 1, maxLength: 128 }), maxItems: 256 } },
      [],
      {
        description:
          'Marks a character. With figure the stage builds it again (what lies below is for other programs); without, what lies below is the rig and clips names its animations in the file, written "<id>/<clip>".',
      },
    ),
    waypoint: { type: 'integer', minimum: 0, description: 'This child of a path is its n-th waypoint, counting from 0.' },
    helper: { type: 'boolean', description: 'A technical node, such as a light target: never listed.' },
  }),
};

// ---------------------------------------------------------------- operations

const where: Json = {
  parent: { ...ref, description: 'Id of the group to put it in. Top level when absent.' },
  after: { ...ref, description: 'Id of the sibling it comes right after. Last when absent.' },
};
const placing: Json = { id, name: str({ maxLength: 128 }), ...where, position: tuple(3), rotation: tuple(3), scale: { anyOf: [num(), tuple(3)] } };
const lightProps: Json = {
  color,
  intensity: num({ minimum: 0 }),
  distance: num({ minimum: 0 }),
  angle: num({ exclusiveMinimum: 0, maximum: 89 }),
  penumbra: num({ minimum: 0, maximum: 1 }),
  castShadow: { type: 'boolean' },
};
const orNull = (schema: Json): Json => ({ anyOf: [{ type: 'null' }, schema] });
const operation = (name: string, properties: Json, required: string[], description: string): Json =>
  object({ op: { const: name }, ...properties }, ['op', ...required], { description });

/** Small edits to a scene, sent as a list and applied together as one undoable step. */
export const operationsSchema: Json = {
  $schema: DRAFT,
  $id: `${SCENE_FORMAT}/operations/v${SCENE_VERSION}`,
  title: 'Previz stage: scene operations',
  type: 'array',
  maxItems: 2000,
  definitions: { node: nodes },
  items: union('op', [
    operation(
      'timeline.set',
      {
        duration: num({ exclusiveMinimum: 0, maximum: 3600 }),
        fps: num({ minimum: 1, maximum: 120 }),
        shots: {
          type: 'array',
          items: object({ camera: ref, start: num({ minimum: 0 }), end: num({ minimum: 0 }), name: str({ maxLength: 128 }) }, ['camera', 'start', 'end']),
        },
      },
      [],
      'Changes the length of the timeline, its frame rate, or its shots.',
    ),
    operation(
      'stage.set',
      { title: str({ minLength: 1, maxLength: 128 }), aspect: { enum: [...ASPECTS] }, background: color, ambient: num({ minimum: 0, maximum: 10 }) },
      [],
      'Changes the title, the frame shape, the background or the fill light.',
    ),
    operation(
      'node.add',
      { node: { $ref: '#/definitions/node', description: 'The node as a scene description writes it, children included.' }, ...where },
      ['node'],
      'Adds a node of any kind, described in full: a group with its contents, a marker, a path, a shape, a light, a camera, a person.',
    ),
    operation(
      'node.copy',
      {
        source: ref,
        ids: { type: 'object', additionalProperties: id, maxProperties: 20000, description: 'Ids for the copies, by the id of the node each is a copy of. Any left out are made up.' },
        ...placing,
      },
      ['source'],
      'Copies a node and everything inside it, whatever it is made of. Without a place of its own the copy sits right after the original.',
    ),
    operation('node.add.shape', { ...placing, shape: shapes, material: { anyOf: [str({ minLength: 1 }), material] }, water }, ['shape'], 'Adds a basic shape.'),
    operation('node.add.glb', { ...placing, url: str({ minLength: 1 }) }, ['url'], 'Adds the contents of a GLB file as one object.'),
    operation('camera.add', { ...placing, camera: object(lens), lookAt: tuple(3) }, [], 'Adds a camera.'),
    operation('light.add', { ...placing, light: object({ kind: { enum: ['directional', 'point', 'spot'] }, ...lightProps }, ['kind']), lookAt: tuple(3) }, ['light'], 'Adds a light.'),
    operation(
      'node.move',
      { id: ref, position: tuple(3), rotation: tuple(3), quaternion: tuple(4, '[x, y, z, w]; used instead of rotation when given.'), scale: { anyOf: [num(), tuple(3)] } },
      ['id'],
      'Sets the position, rotation or scale of a node.',
    ),
    operation('node.rename', { id: ref, name: str({ minLength: 1, maxLength: 128 }) }, ['id', 'name'], 'Renames a node.'),
    operation('node.visible', { id: ref, visible: { type: 'boolean' } }, ['id', 'visible'], 'Shows or hides a node on the stage.'),
    operation(
      'path.set',
      {
        id: ref,
        points: { type: 'array', items: tuple(3), minItems: 2, maxItems: 512 },
        closed: { type: 'boolean' },
        smooth: { type: 'boolean' },
        curve: orNull(curveKind),
        tension: orNull(tension),
        preset: orNull(pathPreset),
        anchor: orNull(pathAnchor),
      },
      ['id'],
      'Changes the waypoints or the shape of a route, or which named move it counts as built from. Whatever travels it keeps travelling it.',
    ),
    operation(
      'node.follow',
      {
        id: ref,
        path: orNull({ ...ref, description: 'Id of the path node to travel. null takes the node off its route.' }),
        start: num({ minimum: 0 }),
        end: num({ minimum: 0 }),
        ease: { enum: ['linear', 'in', 'out', 'inout', 'smooth'] },
        orient: { enum: ['none', 'tangent'] },
        bounce: { type: 'boolean' },
        repeat: { type: 'boolean' },
        roll: num({ minimum: -360, maximum: 360 }),
        enabled: { type: 'boolean' },
      },
      ['id', 'path'],
      'Sets how a node of any kind travels a route, replacing how it travelled before; null takes it off its route (the route stays).',
    ),
    operation('node.remove', { id: ref }, ['id'], 'Removes a node and whatever only made sense with it.'),
    operation(
      'character.motion',
      { id: ref, clip: orNull(str({ minLength: 1, maxLength: 128, description: 'Name of one of its clips. null: it stands still in its rest pose.' })), ...motionProps },
      ['id', 'clip'],
      'Sets what a character does, replacing what it did: which clip, from when, how fast, once or over and over, or held still as a pose.',
    ),
    operation('character.figure', { id: ref, figure }, ['id', 'figure'], 'Changes the build, height or colour of a figure the stage builds.'),
    operation(
      'camera.lens',
      { id: ref, ...lens, ortho: orNull(lens.ortho as Json), aspect: orNull(lens.aspect as Json) },
      ['id'],
      "Changes a camera's lens: field of view, clipping range, its own frame shape. `ortho: null` goes back to perspective; `aspect: null` drops the camera's own frame shape.",
    ),
    operation('camera.activate', { id: ref }, ['id'], 'Makes a camera the one shown in the corner preview.'),
    operation('light.set', { id: ref, ...lightProps }, ['id'], 'Changes a light.'),
    operation(
      'mesh.paint',
      { id: ref, color, roughness: num({ minimum: 0, maximum: 1 }), metalness: num({ minimum: 0, maximum: 1 }), opacity: num({ minimum: 0, maximum: 1 }), water: orNull({ type: 'boolean' }) },
      ['id'],
      'Changes the look of a mesh. `water: true` makes it ripple as water, `false` keeps it still, `null` lets its name decide again.',
    ),
    operation(
      'camera.rig',
      {
        id: ref,
        path: orNull(
          object(
            {
              points: { type: 'array', items: tuple(3), minItems: 2, maxItems: 512 },
              closed: { type: 'boolean' },
              smooth: { type: 'boolean' },
              curve: curveKind,
              tension,
              preset: pathPreset,
              anchor: object({ origin: tuple(3), focus: tuple(3), radius: num({ exclusiveMinimum: 0 }) }, ['origin', 'focus']),
            },
            [],
            { anyOf: [{ required: ['points'] }, { required: ['preset'] }], description: 'Waypoints, or a named move to build them from.' },
          ),
        ),
        aim: orNull(ref),
        focus: orNull(ref),
        follow: object({
          start: num({ minimum: 0 }),
          end: num({ minimum: 0 }),
          ease: { enum: ['linear', 'in', 'out', 'inout', 'smooth'] },
          orient: { enum: ['none', 'tangent'] },
          bounce: { type: 'boolean' },
          repeat: { type: 'boolean' },
          roll: num({ minimum: -360, maximum: 360 }),
          enabled: { type: 'boolean' },
        }),
      },
      ['id'],
      'Sets how a camera moves: the route it travels (null removes it), what it keeps facing, what it focuses on, and the timing.',
    ),
    operation(
      'node.keys',
      {
        id: ref,
        property: { enum: ['position', 'rotation', 'scale', 'quaternion'] },
        keys: orNull(
          object(
            {
              times,
              values: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 4 }, minItems: 1, maxItems: 4096 },
              ease: { enum: ['linear', 'smooth', 'step'] },
              repeat: { type: 'boolean' },
            },
            ['times', 'values'],
          ),
        ),
      },
      ['id', 'property', 'keys'],
      'Sets the keyed animation of one property of a node, replacing what it had; null removes it. Angles (rotation) and quaternions replace each other.',
    ),
    operation(
      'shot.trim',
      {
        shot: { anyOf: [{ type: 'integer', minimum: 0 }, str({ minLength: 1 })], description: 'Index in timeline.shots (from 0), or the camera id or name of exactly one shot.' },
        edge: { enum: ['start', 'end'] },
        time: num({ minimum: 0 }),
        expect: object({ start: num({ minimum: 0 }), end: num({ minimum: 0 }) }, [], {
          description: 'Where the shot is believed to be. The edit is refused when it has moved by more than 0.05 s since.',
        }),
      },
      ['shot', 'edge', 'time'],
      'Moves the start or end of one shot to a time. A cut it shares with the shot next to it moves too.',
    ),
  ]),
};

// ---------------------------------------------------------------- journal

/** The record of operation batches a project has received, kept next to its GLB. */
export const journalSchema: Json = {
  $schema: DRAFT,
  $id: `${SCENE_FORMAT}/journal/v${SCENE_VERSION}`,
  title: 'Previz stage: operation journal',
  definitions: { node: nodes },
  ...object(
    {
      version: { const: 1 },
      checkpoint: { type: 'integer', minimum: 0, description: 'Batches up to this number are already inside the saved GLB.' },
      entries: {
        type: 'array',
        maxItems: 5000,
        items: object(
          {
            sequence: { type: 'integer', minimum: 1, description: 'Order of arrival, counting from 1.' },
            id: str({ minLength: 1, maxLength: 128, description: 'Names the batch, so that it is never applied twice.' }),
            origin: { enum: ['agent', 'tool'] },
            task: str({ maxLength: 128, description: 'The agent run that produced the batch.' }),
            at: str({ maxLength: 40, description: 'ISO 8601.' }),
            status: { enum: ['pending', 'applied', 'rejected'] },
            problem: str({ maxLength: 4000, description: 'Why a rejected batch did not apply.' }),
            operations: { type: 'array', items: operationsSchema.items, maxItems: 2000 },
          },
          ['sequence', 'id', 'origin', 'status', 'operations'],
        ),
      },
    },
    ['version', 'checkpoint', 'entries'],
  ),
};

// ---------------------------------------------------------------- outline

const count = { type: 'integer', minimum: 0 };

/** One node of a scene as the outline lists it: one flat row, with only what its kind has. */
const outlineNode = object(
  {
    id,
    type: { enum: ['group', 'mesh', 'light', 'camera', 'path', 'marker', 'character'] },
    parent: { ...ref, description: 'Id of the group it sits in; absent at the top level.' },
    name: str({ maxLength: 128 }),
    position: tuple(3),
    rotation: tuple(3),
    scale: { anyOf: [num(), tuple(3)] },
    visible: { const: false, description: 'Present only when the node is hidden.' },
    note: str({ maxLength: 2000 }),
    aim: { ...ref, description: 'Id of the node it keeps facing.' },
    children: { ...count, description: 'Groups: how many nodes sit directly inside.' },
    unit: { const: true, description: 'Groups: a click on anything inside selects the whole group.' },
    asset: str({ maxLength: 2000, description: 'Groups: where imported contents came from.' }),
    shape: { ...shapes, description: 'Meshes: the basic shape, when the mesh is one.' },
    primitive: str({ maxLength: 32, description: 'Meshes: which basic shape it started as, when only that is known.' }),
    water: { const: true, description: 'Meshes: it ripples as water, because it says so or its name does.' },
    stored: { const: true, description: 'Meshes: the geometry exists only in the GLB. Characters: the body is a rig read from a GLB.' },
    figure: { ...figure, description: 'Characters: the figure the stage builds.' },
    clips: { type: 'array', items: str({ minLength: 1, maxLength: 128 }), maxItems: 256, description: 'Characters: the clips it can play.' },
    motion: { ...motion, description: 'Characters: what it does.' },
    color: { ...color, description: 'Meshes: the colour, when it is known.' },
    light: object({ kind: { enum: ['directional', 'point', 'spot'] }, ...lightProps }, ['kind']),
    camera: object(lens),
    lookAt: tuple(3),
    focus: { ...ref, description: 'Cameras: id of the node the lens is focused on.' },
    points: { type: 'array', items: tuple(3), minItems: 2, maxItems: 512, description: 'Paths: the waypoints.' },
    closed: { const: true },
    smooth: { const: false },
    move: { enum: [...MOVE_IDS], description: 'Paths: the named camera move the route was built from.' },
  },
  ['id', 'type'],
);

const outlineTrack = object(
  {
    target: ref,
    kind: { enum: ['keyframes', 'follow'] },
    property: { enum: ['position', 'rotation', 'scale', 'quaternion'], description: 'Keyed tracks: which value is keyed.' },
    keys: { type: 'integer', minimum: 1, description: 'Keyed tracks: how many keys.' },
    path: { ...ref, description: 'Travelling tracks: id of the route.' },
    start: num({ minimum: 0 }),
    end: num({ minimum: 0 }),
    repeat: { const: true },
  },
  ['target', 'kind', 'start', 'end'],
  { description: 'One animation track, in brief: what it moves and over which stretch of the timeline.' },
);

/**
 * What a scene holds, as rows: saved next to a project's GLB and handed to an agent, so the scene
 * can be read without opening the GLB. It is derived from the GLB and never read back by the stage.
 */
export const outlineSchema: Json = {
  $schema: DRAFT,
  $id: `${SCENE_FORMAT}/outline/v1`,
  title: 'Previz stage: scene outline',
  ...object(
    {
      version: { const: 1 },
      title: str({ maxLength: 128 }),
      aspect: { enum: [...ASPECTS] },
      duration: num({ exclusiveMinimum: 0, maximum: 3600 }),
      fps: num({ minimum: 1, maximum: 120 }),
      shots: {
        type: 'array',
        items: object({ camera: ref, start: num({ minimum: 0 }), end: num({ minimum: 0 }), name: str({ maxLength: 128 }) }, ['camera', 'start', 'end']),
      },
      activeCamera: { ...ref, description: 'Id of the camera the corner preview shows.' },
      counts: object({ nodes: count, meshes: count, cameras: count, lights: count, paths: count, characters: count }, ['nodes', 'meshes', 'cameras', 'lights', 'paths']),
      nodes: { type: 'array', items: outlineNode, maxItems: 20000, description: 'In tree order: a group comes before what is inside it.' },
      tracks: { type: 'array', items: outlineTrack },
    },
    ['version', 'aspect', 'duration', 'fps', 'shots', 'counts', 'nodes', 'tracks'],
  ),
};
