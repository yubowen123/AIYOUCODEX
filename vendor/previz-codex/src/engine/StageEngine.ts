import { seaMirror } from './water.ts';
import { CoastLandscape, coastSky, offshoreGeometry, HarborLook, isHarbor } from './coast.ts';
/**
 * The stage: one object that owns the WebGL canvas and everything drawn on it.
 * It reads a scene document, lets the person look around and edit, plays the
 * timeline, and can always write the current state back as a scene document.
 * The interface around it only calls the public methods and listens to events.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { writeGlb } from '../glb/write.ts';
import { eased, applyAnimation as poseScene, compilePlan, faceToward, releasePlan, sampleVec3 } from '../model/animate.ts';
import type { AnimationPlan, PlanNode } from '../model/animate.ts';
import { applyNodeTransform, buildCurve, clipsFor, createNodeObject, emptyAssets, mergeAssets, meshMaterial } from '../model/build.ts';
import type { SceneAssets } from '../model/build.ts';
import { FIGURE_CLIPS, FIGURE_DEFAULTS, tidyFigure, tidyMotion } from '../protocol/figures.ts';
import { roundNumbers } from '../protocol/format.ts';
import { movePoints } from '../protocol/moves.ts';
import { outlineOf } from '../protocol/outline.ts';
import type { SceneOutline } from '../protocol/outline.ts';
import { DEFAULTS, SCENE_FORMAT, SCENE_VERSION, aspectRatio, sceneAspect } from '../protocol/types.ts';
import type {
  AspectId,
  CameraNode,
  FollowTrack,
  GroupNode,
  KeyframeTrack,
  LightNode,
  MaterialDef,
  Motion,
  NodeType,
  PathAnchor,
  PathNode,
  PathPreset,
  SceneDocument,
  SceneMeta,
  SceneNode,
  SceneSettings,
  Shape,
  Shot,
  Track,
  Vec3,
} from '../protocol/types.ts';
import { isWater } from '../protocol/water.ts';
import { ICON_PIXELS, buildIcon, createGrid, createPathLine, createTrail, frameRect } from './parts.ts';
import type { IconKind } from './parts.ts';
import { createWaterUniforms, waterGeometry, waterMaterial, waveScale } from './water.ts';

export type RecType = NodeType | 'waypoint';
export type AppMode = 'stage' | 'film';
export type ViewMode = { kind: 'orbit' } | { kind: 'top' } | { kind: 'camera'; id: string };
export type GizmoMode = 'all' | 'translate' | 'rotate' | 'scale';
export type AddKind = 'sphere' | 'box' | 'pyramid' | 'sun' | 'point' | 'spot' | 'camera' | 'figure' | 'child' | 'blocky';
export type ThumbSource = 'top' | 'orbit' | { camera: string };

export interface TreeItem {
  id: string;
  name: string;
  type: RecType;
  depth: number;
  parent: string | null;
  childCount: number;
  visible: boolean;
}

export interface NodeValues {
  light?: { color: string; intensity: number; castShadow: boolean; kind: string };
  id: string;
  type: RecType;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  /** Present for single shapes and for figures the stage builds. */
  color: string | null;
  /** Characters only: the clips it can play and what it does. */
  character?: { clips: { name: string; label: string; pose: boolean }[]; motion: Motion | null };
  /** Meshes only: whether it ripples as water; `byName` when the mesh does not say, so its name decides; `moving` when animation keeps it still. */
  water?: { on: boolean; byName: boolean; moving: boolean };
  /** A camera (or anything) travelling a route, the route itself, or one of its waypoints: how the travel goes. */
  route?: RouteInfo;
}

export interface RouteInfo {
  /** What travels the route, and the route. */
  rider: string;
  riderName: string;
  riderType: RecType;
  path: string;
  /** The rider's field of view, when it is a perspective camera. */
  fov: number | null;
  start: number;
  end: number;
  ease: NonNullable<FollowTrack['ease']>;
  bounce: boolean;
  repeat: boolean;
  /** What the rider faces: along the route, the way it was turned, or a node it keeps facing. */
  look: { kind: 'path' } | { kind: 'keep' } | { kind: 'aim'; id: string };
  /** The named move the route was built from, and whether it knows what it was built around (so it can be built again). */
  preset: PathPreset | null;
  anchored: boolean;
  /** The waypoints, with the moment the rider first passes each. */
  points: { id: string; time: number }[];
}

export interface ShotInfo extends Shot {
  cameraName: string;
}

export type EngineEvent =
  | { type: 'structure' }
  | { type: 'selection' }
  | { type: 'values' }
  | { type: 'time' }
  | { type: 'history' }
  | { type: 'view' }
  | { type: 'doc' }
  | { type: 'message'; text: string; tone: 'info' | 'error' };

interface Rec {
  id: string;
  type: RecType;
  /** The node as written in the document, without children. Null for waypoints, which live in their path's `points`. */
  def: SceneNode | null;
  object: THREE.Object3D;
  parent: Rec | null;
  children: Rec[];
  icon: THREE.Group | null;
  line: THREE.Line | null;
  curve: THREE.CatmullRomCurve3 | null;
  /** Waypoints: position in the path's `points`. */
  index: number;
}

type Pointer = { x: number; y: number; button: number };
type Gizmo = TransformControls & { pointerHover(pointer: Pointer): void };
type GizmoKey = 'translate' | 'rotate' | 'scale';

const rad = THREE.MathUtils.degToRad;
const deg = THREE.MathUtils.radToDeg;
const clamp = THREE.MathUtils.clamp;
/** Positions written into the document: a tenth of a millimetre is close enough. */
const round = (value: number) => Math.round(value * 1e4) / 1e4;
/** Rounds to the precision scene files are written with. */
const tidy = (value: number) => {
  const rounded = Math.round(value * 1e4) / 1e4;
  return Object.is(rounded, -0) ? 0 : rounded;
};
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _box = new THREE.Box3();

const ADD_LABELS: Record<AddKind, [prefix: string, label: string]> = {
  sphere: ['sphere', '球体'],
  box: ['box', '立方体'],
  pyramid: ['pyramid', '棱锥'],
  sun: ['sun-light', '平行光'],
  point: ['point-light', '点光源'],
  spot: ['spot-light', '聚光灯'],
  camera: ['camera', '相机'],
  figure: ['person', '人偶'],
  child: ['child', '小孩'],
  blocky: ['person', '方块人'],
};
const NEW_SHAPE_COLOR = '#86c8ff';
const GIZMO_SIZE = { translate: 1.15, rotate: 0.68, scale: 0.36 } as const;
const HISTORY_LIMIT = 100;
/** One state the history can go back to: the scene as text, and which arrival (see `getArrival`) it is an edit of. */
interface Step {
  snapshot: string;
  arrival: number;
}
/** How bright the light from all around is, against the background colour, when a document asks for `ambient: 1`. */
const ROOM_STRENGTH = 1;
const _waterLevel = new THREE.Matrix4().makeTranslation(0,1,0);

const isLens = (rec: Rec) => rec.type === 'camera' || rec.type === 'light';
const aimOf = (rec: Rec): string | undefined => (rec.def as { aim?: string } | null)?.aim;

export class StageEngine {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly contentRoot = new THREE.Group();
  private readonly overlay = new THREE.Group();
  private readonly iconLayer = new THREE.Group();
  private readonly lineLayer = new THREE.Group();
  private readonly gizmoLayer = new THREE.Group();
  /** Where the selected animated object travels over the timeline. */
  private readonly trail = createTrail();
  /** Set while a video is being drawn: the frame loop and resizing stand aside. */
  private filming = false;
  /** The light from all around: the background colour, as an environment every material takes light from and mirrors. */
  private readonly pmrem: THREE.PMREMGenerator;
  private room: { key: string; target: THREE.WebGLRenderTarget } | null = null;
  private readonly sky = coastSky();
  private landscape?: CoastLandscape;
  private environmentEnabled=true;

  hasHarbor() { return this.harbor!==null; }

  setEnvironment(enabled:boolean) {
    this.environmentEnabled=enabled;
    this.sky.visible=!!this.harbor && !this.settings.background && enabled;
    this.scene.fog=this.sky.visible ? new THREE.FogExp2(0xcce0e7,0.00205) : null;
    this.waves.reflectionOn.value=0;
    this.markContent();
  }

  private releaseMirror?: () => void;
  private offshore: THREE.Mesh | null = null;
  private harbor: HarborLook | null = null;
  private guides = false;
  private revealing = false;

  setGuides(enabled: boolean) {
    this.guides = enabled;
    this.invalidate();
  }

  private readonly grid = createGrid();
  private readonly orbitCamera = new THREE.PerspectiveCamera(45, 1, 0.5, 5000);
  private readonly topCamera = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 2000);
  private readonly thumbTopCamera = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 2000);
  private readonly shotProxy = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 2000);
  private readonly shotFlat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 2000);
  /** The last drag of a keyed object: what its keys were before, so that keying right after can keep the pose for that moment only. */
  private posed: { id: string; time: number; snapshot: string; moved: { track: KeyframeTrack; before: number[][] }[] } | null = null;
  private readonly orbit: OrbitControls;
  private readonly topOrbit: OrbitControls;
  private readonly gizmos: Record<GizmoKey, Gizmo>;
  private readonly raycaster = new THREE.Raycaster();
  private readonly listeners = new Set<(event: EngineEvent) => void>();
  private readonly resizeObserver: ResizeObserver;

  // the document
  private meta: SceneMeta | undefined;
  private extras: Record<string, unknown> | undefined;
  private settings: SceneSettings = {};
  private materials: Record<string, MaterialDef> = {};
  private tracks: Track[] = [];
  private duration: number = DEFAULTS.duration;
  private fps: number = DEFAULTS.fps;
  private shots: Shot[] = [];
  private aspect: AspectId = DEFAULTS.aspect;
  /** Geometry and materials read from GLB files, shared with the undo history by key. */
  private assets: SceneAssets = emptyAssets();
  private recs = new Map<string, Rec>();
  private roots: Rec[] = [];
  private plan: AnimationPlan = { keys: [], acts: [], follows: [], aims: [] };
  /** Meshes rippling as water, with the geometry and material they have when still. */
  private watered = new Map<THREE.Mesh, { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] }>();
  private waves = createWaterUniforms();
  private bounds = new THREE.Box3(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 10, 10));

  // editing state
  private selectedId: string | null = null;
  private mode: AppMode = 'stage';
  private view: ViewMode = { kind: 'orbit' };
  private gizmoMode: GizmoMode = 'all';
  private pipCameraId: string | null = null;
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];
  private current = '';
  /** How many whole scenes this stage has been given, and which of them the scene on stage is an edit of. */
  private arrivals = 0;
  private arrival = 0;
  private clipboard: { node: SceneNode; parent: string | null; pastes: number } | null = null;
  private pendingEdit: { rec: Rec; timer: number } | null = null;
  /** A change through a control that is not in the history yet; see `settle`. */
  private settleTimer = 0;
  /** Read-only: every method that would change the scene does nothing. */
  private locked = false;
  private draggingGizmo = false;
  private down: { x: number; y: number; button: number; onGizmo: boolean } | null = null;
  private topFitted = false;

  // time
  private time = 0;
  private playing = false;
  private speed = 1;

  // rendering
  private raf = 0;
  private last = 0;
  private dirty = true;
  private contentDirty = true;
  private thumbsDirty = true;
  private thumbsAt = 0;
  private width = 1;
  private height = 1;
  private pipCanvas: HTMLCanvasElement | null = null;
  private thumbs = new Map<string, { canvas: HTMLCanvasElement; source: ThumbSource }>();
  private fly = new Set<string>();
  private tween: { from: [THREE.Vector3, THREE.Vector3]; to: [THREE.Vector3, THREE.Vector3]; start: number; span: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Shadows cost nothing until a light is set to throw them; their maps are redrawn only when the scene changed.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.scene.background = new THREE.Color(DEFAULTS.background);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.lightRoom(DEFAULTS.background, DEFAULTS.ambient);
    this.overlay.add(this.grid.mesh, this.lineLayer, this.iconLayer);
    this.lineLayer.add(this.trail.line, this.trail.keys);
    this.sky.visible = false;
    this.scene.add(this.contentRoot, this.overlay, this.gizmoLayer, this.sky);

    this.orbit = new OrbitControls(this.orbitCamera, canvas);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.addEventListener('change', this.invalidate);

    this.topCamera.up.set(0, 0, -1);
    this.thumbTopCamera.up.set(0, 0, -1);
    this.topOrbit = new OrbitControls(this.topCamera, canvas);
    this.topOrbit.enableRotate = false;
    this.topOrbit.enableDamping = true;
    this.topOrbit.dampingFactor = 0.12;
    this.topOrbit.screenSpacePanning = true;
    this.topOrbit.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.topOrbit.enabled = false;
    this.topOrbit.addEventListener('change', this.invalidate);

    // Capture-phase listeners run before the controls' own, so one handle wins when several overlap.
    canvas.addEventListener('pointerdown', this.onPointerDownCapture, true);
    canvas.addEventListener('pointermove', this.onPointerMoveCapture, true);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('contextmenu', this.onContextMenu);

    const makeGizmo = (mode: GizmoKey): Gizmo => {
      const gizmo = new TransformControls(this.orbitCamera, canvas) as Gizmo;
      gizmo.setMode(mode);
      gizmo.setSize(GIZMO_SIZE[mode]);
      gizmo.setSpace('world');
      if (mode === 'rotate') {
        // Keep only the three axis rings: the free-rotation ball and the outer screen ring would sit on top of the move arrows.
        const parts = (gizmo as unknown as { _gizmo: Record<'gizmo' | 'picker', Record<string, THREE.Object3D>> })._gizmo;
        for (const set of [parts.gizmo.rotate, parts.picker.rotate]) {
          for (const handle of [...set.children]) if (handle.name === 'E' || handle.name === 'XYZE') set.remove(handle);
        }
      }
      const events = gizmo as unknown as THREE.EventDispatcher<Record<string, { value?: boolean }>>;
      events.addEventListener('change', this.invalidate);
      events.addEventListener('dragging-changed', (event) => this.onGizmoDrag(gizmo, event.value === true));
      events.addEventListener('objectChange', this.onGizmoMove);
      this.gizmoLayer.add(gizmo);
      return gizmo;
    };
    this.gizmos = { translate: makeGizmo('translate'), rotate: makeGizmo('rotate'), scale: makeGizmo('scale') };

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------------ events

  on(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: EngineEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private invalidate = (): void => {
    this.dirty = true;
  };

  private markContent(): void {
    this.dirty = true;
    this.contentDirty = true;
    this.thumbsDirty = true;
    this.renderer.shadowMap.needsUpdate = true;
  }

  // ------------------------------------------------------------------ document in / out

  /**
   * Shows a document. `undoable` keeps the history and adds this as one step
   * (an edit made by something else, e.g. an agent); otherwise the history restarts.
   * `arrival` says an undoable step is a whole new scene, not an edit of the one on stage
   * (a load that restarts the history always is one): see `getArrival`.
   */
  load(doc: SceneDocument, options: { assets?: SceneAssets; undoable?: boolean; keepView?: boolean; arrival?: boolean } = {}): void {
    this.flushPendingEdit();
    const keepSelection = options.undoable || options.keepView ? this.selectedId : null;
    const incoming = options.assets ?? emptyAssets();
    const outgoing = this.assets;
    const from = this.arrival;
    if (!options.undoable || options.arrival) {
      this.arrivals += 1;
      this.arrival = this.arrivals;
    }
    if (options.undoable) {
      // Earlier steps of the history may still need what they refer to: add, never drop.
      mergeAssets(outgoing, incoming);
    } else {
      this.assets = incoming;
      this.clipboard = null;
    }
    this.build(structuredClone(doc));
    if (options.undoable) {
      this.commit(from);
    } else {
      const kept = new Set<unknown>([...incoming.geometries.values(), ...incoming.materials.values(), ...[...incoming.rigs.values()].map((rig) => rig.root)]);
      for (const item of [...outgoing.geometries.values(), ...outgoing.materials.values()]) if (!kept.has(item)) item.dispose();
      for (const rig of outgoing.rigs.values()) {
        if (kept.has(rig.root)) continue;
        rig.root.traverse((part) => {
          const mesh = part as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.geometry.dispose();
          for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
        });
      }
      this.undoStack = [];
      this.redoStack = [];
      this.current = JSON.stringify(this.serialize());
      if (!options.keepView) {
        this.time = 0;
        this.playing = false;
        this.view = { kind: 'orbit' };
        this.topFitted = false;
        this.resetOrbit();
      }
      this.applyAnimation();
    }
    this.selectedId = null;
    this.select(keepSelection && this.recs.has(keepSelection) ? keepSelection : null, true);
    this.syncControls();
    this.emit({ type: 'structure' });
    this.emit({ type: 'history' });
    this.emit({ type: 'time' });
    this.emit({ type: 'view' });
  }

  /** The current state as a document: exactly what `load` accepts. */
  // Presentation only. The document and its undo record always contain the complete build.
  directorReveal(ids: string[]) {
    this.revealing=true;this.markContent();
    const hidden=new Map<string,THREE.Object3D>();
    for (const id of ids) {
      const obj=this.recs.get(id)?.object;
      if(obj?.visible){hidden.set(id,obj);obj.visible=false;}
    }
    const show=(id:string)=>{const obj=hidden.get(id);if(obj)obj.visible=true;hidden.delete(id);this.markContent();};
    return {show,all:()=>{this.revealing=false;this.markContent();Array.from(hidden.keys()).forEach(show)}};
  }
  directorBounds(){return this.canvas.getBoundingClientRect()}
  directorPoint(id?:string){
    const obj=id && this.recs.get(id)?.object;
    if(!obj)return null;
    const v=obj.getWorldPosition(new THREE.Vector3()).project(this.orbitCamera);
    const rect=this.canvas.getBoundingClientRect();
    return {x:rect.left+(v.x+1)*rect.width/2,y:rect.top+(1-v.y)*rect.height/2};
  }

  serialize(): SceneDocument {
    const write = (rec: Rec): SceneNode =>
      rec.type === 'group' ? ({ ...rec.def, children: rec.children.map(write) } as SceneNode) : ({ ...rec.def } as SceneNode);
    return roundNumbers({
      format: SCENE_FORMAT,
      version: SCENE_VERSION,
      ...(this.meta ? { meta: this.meta } : {}),
      settings: this.settingsOut(),
      ...(Object.keys(this.materials).length > 0 ? { materials: this.materials } : {}),
      nodes: this.roots.map(write),
      ...(this.tracks.length > 0 ? { animation: { tracks: this.tracks } } : {}),
      timeline: { duration: this.duration, fps: this.fps, shots: this.shots },
      ...(this.extras ? { extras: this.extras } : {}),
    } as SceneDocument);
  }

  /** What the scene holds, as rows: readable without opening the GLB. */
  outline(): SceneOutline {
    return outlineOf(this.serialize(), (ref) => {
      const material = this.assets.materials.get(ref) as THREE.MeshStandardMaterial | undefined;
      return material?.color ? `#${material.color.getHexString()}` : undefined;
    });
  }

  /** The camera the corner preview shows when nothing says otherwise: the first shot's, else the first camera. */
  private defaultCamera(): string | null {
    return this.shots[0]?.camera ?? this.cameraRecs()[0]?.id ?? null;
  }

  private settingsOut(): SceneSettings {
    const { activeCamera: _dropped, ...rest } = this.settings;
    const active = this.getPipCamera();
    return { ...rest, aspect: this.aspect, ...(active && active !== this.defaultCamera() ? { activeCamera: active } : {}) };
  }

  private build(doc: SceneDocument): void {
    this.clearContent();
    this.meta = doc.meta;
    this.extras = doc.extras;
    this.settings = { ...doc.settings };
    this.materials = doc.materials ?? {};
    this.tracks = doc.animation?.tracks ?? [];
    this.duration = doc.timeline?.duration ?? DEFAULTS.duration;
    this.fps = doc.timeline?.fps ?? DEFAULTS.fps;
    this.shots = doc.timeline?.shots ?? [];
    this.aspect = sceneAspect(doc);
    (this.scene.background as THREE.Color).set(doc.settings?.background ?? DEFAULTS.background);
    this.lightRoom(doc.settings?.background ?? DEFAULTS.background, doc.settings?.ambient ?? DEFAULTS.ambient);
    this.harbor?.dispose();
    this.harbor = isHarbor(doc) ? new HarborLook() : null;
    if (this.harbor && !this.landscape) {
      this.landscape=new CoastLandscape();
      this.scene.add(this.landscape.group);
    } else if (!this.harbor && this.landscape) {
      this.landscape.dispose();
      this.landscape=undefined;
    }
    this.setEnvironment(this.environmentEnabled);
    this.roots = doc.nodes.map((node) => this.createRec(node, null));
    this.contentRoot.updateMatrixWorld(true);
    for (const rec of this.recs.values()) {
      const def = rec.def as (LightNode | CameraNode) | null;
      if (def && (def.type === 'light' || def.type === 'camera') && def.lookAt && !def.rotation) {
        faceToward(rec.object, _v1.set(def.lookAt[0], def.lookAt[1], def.lookAt[2]), true);
      }
    }
    this.time = Math.min(this.time, this.duration);
    this.afterStructureChange(false);
    const active = doc.settings?.activeCamera;
    if (active && this.recs.get(active)?.type === 'camera') this.pipCameraId = active;
    else if (!this.pipCameraId || !this.recs.has(this.pipCameraId)) this.pipCameraId = this.defaultCamera();
    if (this.view.kind === 'camera' && !this.recs.has(this.view.id)) this.view = { kind: 'orbit' };
  }

  private clearContent(): void {
    for (const gizmo of Object.values(this.gizmos)) gizmo.detach();
    for (const rec of this.recs.values()) this.disposeRec(rec);
    this.contentRoot.clear();
    this.recs.clear();
    this.roots = [];
    this.watered.clear();
  }

  private disposeRec(rec: Rec): void {
    if (rec.object instanceof THREE.Light) rec.object.dispose();
    if (rec.icon) {
      this.iconLayer.remove(rec.icon);
      rec.icon.traverse((part) => {
        const drawn = part as THREE.Mesh | THREE.LineSegments;
        (drawn.material as THREE.Material | undefined)?.dispose();
        if ((drawn as THREE.LineSegments).isLineSegments) drawn.geometry.dispose();
      });
    }
    if (rec.line) {
      this.lineLayer.remove(rec.line);
      rec.line.geometry.dispose();
      (rec.line.material as THREE.Material).dispose();
    }
  }

  private createRec(def: SceneNode, parent: Rec | null): Rec {
    const { children, ...own } = def as GroupNode;
    const object = createNodeObject(def, this.materials, this.assets);
    this.harbor?.apply(def, object);
    object.userData.nid = def.id;
    applyNodeTransform(object, def);
    const rec: Rec = { id: def.id, type: def.type, def: own as SceneNode, object, parent, children: [], icon: null, line: null, curve: null, index: -1 };
    this.recs.set(rec.id, rec);
    (parent ? parent.object : this.contentRoot).add(object);
    if (def.type === 'group') rec.children = (children ?? []).map((child) => this.createRec(child, rec));
    if (def.type === 'path') this.buildWaypoints(rec);
    if (def.type === 'light' || def.type === 'camera' || def.type === 'marker') this.attachIcon(rec, def.type);
    return rec;
  }

  private attachIcon(rec: Rec, kind: IconKind): void {
    const icon = buildIcon(kind);
    icon.userData.kind = kind;
    icon.traverse((part) => {
      part.userData.nid = rec.id;
    });
    rec.icon = icon;
    this.iconLayer.add(icon);
  }

  private buildWaypoints(path: Rec): void {
    const def = path.def as PathNode;
    for (const child of path.children) {
      path.object.remove(child.object);
      this.disposeRec(child);
      this.recs.delete(child.id);
    }
    path.children = def.points.map((point, index) => {
      const object = new THREE.Object3D();
      object.position.set(point[0], point[1], point[2]);
      const rec: Rec = { id: `${path.id}/${index}`, type: 'waypoint', def: null, object, parent: path, children: [], icon: null, line: null, curve: null, index };
      object.userData.nid = rec.id;
      path.object.add(object);
      this.recs.set(rec.id, rec);
      this.attachIcon(rec, 'waypoint');
      return rec;
    });
    path.curve = buildCurve(def.points, def.closed === true, def.smooth !== false, def.curve, def.tension);
    if (!path.line) {
      path.line = createPathLine();
      this.lineLayer.add(path.line);
    }
    this.refreshPathLine(path);
  }

  private refreshPathLine(path: Rec): void {
    const curve = path.curve;
    if (!curve || !path.line) return;
    path.children.forEach((child, index) => curve.points[index]?.copy(child.object.position));
    curve.arcLengthDivisions = Math.max(200, curve.points.length * 40);
    curve.updateArcLengths();
    path.line.geometry.dispose();
    path.line.geometry = new THREE.BufferGeometry().setFromPoints(curve.getPoints(curve.points.length * 24));
  }

  /** The light from all around: the background colour at a strength, built again only when either changes. */
  private lightRoom(background: string, strength: number): void {
    const key = `${background}|${strength}`;
    if (this.room?.key === key) return;
    const room = new THREE.Scene();
    room.background = new THREE.Color(background).multiplyScalar(Math.max(0, strength) * ROOM_STRENGTH);
    // A diffuse ceiling, darker bounce and a large key reflection. Respect
    // explicit ambient zero and avoid adding a light per mesh.
    const dome = new THREE.Mesh(new THREE.SphereGeometry(4,32,16),
      new THREE.MeshBasicMaterial({side:THREE.BackSide, vertexColors:true}));
    const pos = dome.geometry.getAttribute('position');
    const colors = [];
    const keyDir = new THREE.Vector3(-0.65,0.62,0.45).normalize();
    for (let i=0; i<pos.count; i++) {
      const dir = new THREE.Vector3().fromBufferAttribute(pos,i).normalize();
      const c = room.background.clone().multiplyScalar(0.5+0.65*dir.y+0.35*dir.y*dir.y);
      c.add(room.background.clone().multiplyScalar(5 * Math.pow(Math.max(0,dir.dot(keyDir)),22)));
      colors.push(c.r,c.g,c.b);
    }
    dome.geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    room.add(dome);
    const target = this.pmrem.fromScene(room, 0, 0.1, 10);
    dome.geometry.dispose();
    dome.material.dispose();
    this.room?.target.dispose();
    this.room = { key, target };
    this.scene.environment = target.texture;
  }

  /** Makes every shadow-throwing sun light cover the whole scene, no more. */
  private fitShadows(): void {
    const sphere = this.bounds.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 1);
    for (const rec of this.recs.values()) {
      const light = rec.object as THREE.DirectionalLight;
      if (!light.isDirectionalLight || !light.castShadow) continue;
      // The shadow camera sits at the light and looks down its -Z. Where the scene's middle lies in that frame
      // says how wide the view must be (it need not be on the light's axis) and how near and far it reaches.
      light.updateWorldMatrix(true, false);
      const middle = light.worldToLocal(_v1.copy(sphere.center));
      const half = Math.hypot(middle.x, middle.y) + radius;
      const camera = light.shadow.camera;
      camera.left = -half;
      camera.right = half;
      camera.top = half;
      camera.bottom = -half;
      // Directional light is infinitely distant. Casters can sit behind
      // its editing handle, so keep the whole signed orthographic depth.
      camera.near = -middle.z - radius;
      camera.far = Math.max(camera.near + 1, -middle.z + radius);
      camera.updateProjectionMatrix();
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Call after nodes, tracks or shots change. */
  private afterStructureChange(emit = true): void {
    const nodes = new Map<string, PlanNode>();
    for (const rec of this.recs.values()) {
      const motion = rec.def?.type === 'character' ? rec.def.motion : undefined;
      nodes.set(rec.id, { object: rec.object, lens: isLens(rec), aim: aimOf(rec), curve: rec.curve, ...(motion ? { motion } : {}) });
    }
    // Clips of the old plan put their bones back at rest first, or the new plan would take a pose for the rest pose.
    releasePlan(this.plan);
    this.plan = compilePlan(this.tracks, nodes.values(), (id) => nodes.get(id));
    this.applyAnimation();
    this.contentRoot.updateMatrixWorld(true);
    this.refreshWater();
    _box.makeEmpty();
    this.contentRoot.traverseVisible((part) => {
      const mesh = part as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (mesh.geometry.boundingBox) _box.union(new THREE.Box3().copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld));
    });
    if (_box.isEmpty()) _box.set(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 10, 10));
    this.bounds.copy(_box);
    this.fitShadows();
    this.fitThumbTopCamera();
    this.refreshTrail();
    if (emit) this.emit({ type: 'structure' });
  }

  /**
   * Puts ripples on the meshes that are water and takes them off those that no longer are. The smallest
   * stretch of water sets the size of the waves; a basic shape gets enough vertices to move.
   */
  private refreshWater(): void {
    if (this.offshore) {
      this.releaseMirror?.();
      this.releaseMirror=undefined;
      this.offshore.removeFromParent();
      this.offshore.geometry.dispose();
      this.offshore=null;
    }
    const moving = new Set(this.tracks.map((track) => track.target));
    const waters: { mesh: THREE.Mesh; shape: Shape | undefined; reach: number }[] = [];
    let extent = Infinity;
    for (const rec of this.recs.values()) {
      const mesh = rec.object as THREE.Mesh;
      if (rec.def?.type !== 'mesh' || !mesh.isMesh || !isWater(rec.def, moving.has(rec.id))) continue;
      const still = this.watered.get(mesh)?.geometry ?? mesh.geometry;
      if (!still.boundingBox) still.computeBoundingBox();
      const size = still.boundingBox?.getSize(_v1) ?? _v1.set(1, 1, 1);
      const scale = mesh.getWorldScale(_v2);
      const reach = Math.max(Math.abs(scale.x), Math.abs(scale.z), 1e-6);
      extent = Math.min(extent, Math.max(size.x * Math.abs(scale.x), size.z * Math.abs(scale.z)));
      waters.push({ mesh, shape: rec.def.shape, reach });
    }
    for (const [mesh, still] of this.watered) {
      if (waters.some((water) => water.mesh === mesh)) continue;
      mesh.layers.set(0);
      mesh.geometry = still.geometry;
      mesh.material = still.material;
      this.watered.delete(mesh);
    }
    if (waters.length === 0) return;
    const scale = waveScale(extent);
    this.waves.uWaveK.value = scale.k;
    this.waves.uWaveHeight.value = scale.height;
    for (const { mesh, shape, reach } of waters) {
      let still = this.watered.get(mesh);
      if (!still) {
        still = { geometry: mesh.geometry, material: mesh.material };
        this.watered.set(mesh, still);
      }
      mesh.geometry = (shape && waterGeometry(shape, scale.step / reach)) ?? still.geometry;
      mesh.material = Array.isArray(still.material) ? still.material.map((material) => waterMaterial(material, this.waves)) : waterMaterial(still.material, this.waves);
      if (this.harbor && mesh.userData.nid==='sea' && shape?.kind==='box' &&
          shape.size.join(',')==='150,1,110' && !Array.isArray(mesh.material)) {
        this.offshore = new THREE.Mesh(offshoreGeometry(),mesh.material);
        this.offshore.matrixAutoUpdate=false;
        this.offshore.receiveShadow=true;
        this.scene.add(this.offshore);
        if (waters.length===1 && this.renderer.extensions.has('EXT_color_buffer_float')) {
          this.releaseMirror=seaMirror(this.offshore,this.waves,[this.overlay,this.gizmoLayer]);
        }
        // Use a single continuous surface. Keep the original object for
        // raycasting and transforms, but omit its overlapping colour pass.
        mesh.layers.set(1);
        this.raycaster.layers.enable(1);
      }
    }
  }

  /**
   * Draws where the selected object travels over the whole timeline, with a dot at each of its position keys.
   * A part of an animated group shows the group's travel; cameras show their routes instead.
   */
  private refreshTrail(): void {
    const { line, keys } = this.trail;
    line.visible = false;
    keys.visible = false;
    let rec = this.selectedId ? this.recs.get(this.selectedId) : undefined;
    if (!rec || rec.type === 'camera' || rec.type === 'waypoint' || this.mode !== 'stage') return;
    const travels = (item: Rec) =>
      this.plan.keys.some(({ object, track }) => object === item.object && track.property === 'position' && track.times.length > 1) ||
      this.plan.follows.some(({ object, track }) => object === item.object && track.enabled !== false);
    while (rec && !travels(rec)) rec = rec.parent ?? undefined;
    if (!rec) return;
    const object = rec.object;
    const where = (time: number) => {
      poseScene(this.plan, this.contentRoot, time, this.duration, null);
      object.updateWorldMatrix(true, false);
      return object.getWorldPosition(new THREE.Vector3());
    };
    const samples = Math.min(400, Math.max(40, Math.round(this.duration * 20)));
    const points = Array.from({ length: samples + 1 }, (_, index) => where((index / samples) * this.duration));
    const keyed = new Set<number>();
    for (const { object: target, track } of this.plan.keys) {
      if (target === object && track.property === 'position') for (const time of track.times) keyed.add(Math.min(time, this.duration));
    }
    const dots = [...keyed].map(where);
    // Sampling moved everything about: back to the current time.
    this.applyAnimation();
    line.geometry.dispose();
    line.geometry = new THREE.BufferGeometry().setFromPoints(points);
    keys.geometry.dispose();
    keys.geometry = new THREE.BufferGeometry().setFromPoints(dots);
    line.visible = true;
    keys.visible = dots.length > 0;
  }

  // ------------------------------------------------------------------ animation

  private applyAnimation(skip: Rec | null = null): void {
    poseScene(this.plan, this.contentRoot, this.time, this.duration, skip?.object ?? null);
    this.waves.uWaveTime.value = this.time;
    this.markContent();
  }

  /** Which of a node's own values are overridden by animation, so they are not written back into the document. */
  private drivenBy(rec: Rec): { position: boolean; rotation: boolean; scale: boolean; follow: boolean } {
    const driven = { position: false, rotation: aimOf(rec) !== undefined, scale: false, follow: false };
    for (const item of this.plan.keys) {
      if (item.object === rec.object) driven[item.track.property === 'quaternion' ? 'rotation' : item.track.property] = true;
    }
    for (const item of this.plan.follows) {
      if (item.object !== rec.object || item.track.enabled === false) continue;
      driven.position = true;
      driven.follow = true;
      if (item.track.orient === 'tangent') driven.rotation = true;
    }
    return driven;
  }

  // ------------------------------------------------------------------ time

  getTime(): number {
    return this.time;
  }

  getDuration(): number {
    return this.duration;
  }

  getFps(): number {
    return this.fps;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getSpeed(): number {
    return this.speed;
  }

  setTime(time: number): void {
    const next = clamp(time, 0, this.duration);
    if (next === this.time) return;
    this.time = next;
    this.applyAnimation();
    this.emit({ type: 'time' });
    if (this.selectedId) this.emit({ type: 'values' });
  }

  setPlaying(playing: boolean): void {
    if (playing === this.playing) return;
    if (playing && this.time >= this.duration) this.time = 0;
    this.playing = playing;
    this.last = performance.now();
    this.dirty = true;
    this.emit({ type: 'time' });
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.emit({ type: 'time' });
  }

  // ------------------------------------------------------------------ what the interface reads

  getTitle(): string {
    return this.meta?.title ?? '未命名场景';
  }

  getAspect(): AspectId {
    return this.aspect;
  }

  getMode(): AppMode {
    return this.mode;
  }

  getView(): ViewMode {
    return this.view;
  }

  getGizmoMode(): GizmoMode {
    return this.gizmoMode;
  }

  getSelection(): string | null {
    return this.selectedId;
  }

  getPipCamera(): string | null {
    return this.pipCameraId && this.recs.has(this.pipCameraId) ? this.pipCameraId : null;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  private nameOf(rec: Rec): string {
    if (rec.type === 'waypoint') return `路径点 ${rec.index + 1}`;
    return rec.def?.name ?? rec.id;
  }

  getName(id: string): string {
    const rec = this.recs.get(id);
    return rec ? this.nameOf(rec) : id;
  }

  getType(id: string): RecType | null {
    return this.recs.get(id)?.type ?? null;
  }

  getTree(): TreeItem[] {
    const items: TreeItem[] = [];
    const visit = (rec: Rec, depth: number) => {
      items.push({
        id: rec.id,
        name: this.nameOf(rec),
        type: rec.type,
        depth,
        parent: rec.parent?.id ?? null,
        childCount: rec.children.length,
        visible: rec.type === 'waypoint' ? true : rec.def?.visible !== false,
      });
      for (const child of rec.children) visit(child, depth + 1);
    };
    for (const root of this.roots) visit(root, 0);
    return items;
  }

  private cameraRecs(): Rec[] {
    return [...this.recs.values()].filter((rec) => rec.type === 'camera');
  }

  getCameras(): { id: string; name: string }[] {
    return this.cameraRecs().map((rec) => ({ id: rec.id, name: this.nameOf(rec) }));
  }

  getShots(): ShotInfo[] {
    return this.shots.map((shot) => ({ ...shot, cameraName: this.getName(shot.camera) }));
  }

  getValues(id: string | null): NodeValues | null {
    const rec = id ? this.recs.get(id) : undefined;
    if (!rec) return null;
    const { position, rotation, scale } = rec.object;
    // The colour is read off the mesh itself, so it is right whichever way the material was given.
    const tint = rec.def?.type === 'mesh' ? ((rec.object as THREE.Mesh).material as THREE.MeshStandardMaterial).color : undefined;
    const def = rec.def;
    const light = rec.object instanceof THREE.Light ? rec.object : null;
    const figure = def?.type === 'character' ? def.figure : undefined;
    return {
      id: rec.id,
      type: rec.type,
      position: [position.x, position.y, position.z],
      rotation: [deg(rotation.x), deg(rotation.y), deg(rotation.z)],
      scale: [scale.x, scale.y, scale.z],
      color: tint ? `#${tint.getHexString()}` : figure ? (figure.color ?? FIGURE_DEFAULTS.color) : null,
      ...(def?.type === 'character'
        ? {
            character: {
              clips: figure
                ? FIGURE_CLIPS.map(({ name, label, kind }) => ({ name, label, pose: kind === 'pose' }))
                : clipsFor(rec.object).map((clip) => ({ name: clip.name, label: clip.name, pose: clip.duration === 0 })),
              motion: def.motion ?? null,
            },
          }
        : {}),
      ...(light && def?.type === 'light' ? { light: {
        color: '#'+light.color.getHexString(), intensity: light.intensity,
        castShadow: light.castShadow, kind: def.light.kind,
      }} : {}),
      ...(def?.type === 'mesh' ? { water: this.waterOf(def) } : {}),
      ...this.routeValues(rec),
    };
  }

  private routeValues(rec: Rec): { route?: RouteInfo } {
    const found = this.routeOf(rec);
    if (!found) return {};
    const { rider, path, track } = found;
    const def = rider.def as SceneNode;
    const route = path.def as PathNode;
    const lens = rider.object as THREE.PerspectiveCamera;
    const aim = def.type !== 'path' ? def.aim : undefined;
    const times = this.passTimes(path, track);
    return {
      route: {
        rider: rider.id,
        riderName: this.nameOf(rider),
        riderType: rider.type,
        path: path.id,
        fov: def.type === 'camera' && lens.isPerspectiveCamera ? lens.fov : null,
        start: track.start ?? 0,
        end: track.end ?? this.duration,
        ease: track.ease ?? 'linear',
        bounce: track.bounce === true,
        repeat: track.repeat === true,
        look: aim !== undefined ? { kind: 'aim', id: aim } : track.orient === 'tangent' ? { kind: 'path' } : { kind: 'keep' },
        preset: route.preset ?? null,
        anchored: route.anchor !== undefined,
        points: path.children.map((child, index) => ({ id: child.id, time: times[index] ?? 0 })),
      },
    };
  }

  /** The route a node is about: the one it travels, or the one it is (or is a waypoint of), with what travels it. */
  private routeOf(rec: Rec | undefined): { rider: Rec; path: Rec; track: FollowTrack } | null {
    if (!rec) return null;
    const route = rec.type === 'waypoint' ? rec.parent : rec.type === 'path' ? rec : null;
    const track = this.tracks.find((item): item is FollowTrack => item.kind === 'follow' && (route ? item.path === route.id : item.target === rec.id));
    const rider = track ? this.recs.get(track.target) : undefined;
    const path = track ? this.recs.get(track.path) : undefined;
    return track && rider?.def && path?.def?.type === 'path' && path.curve ? { rider, path, track } : null;
  }

  /** When the rider first reaches each waypoint: how far along the route it lies, then when the easing gets there. */
  private passTimes(path: Rec, track: FollowTrack): number[] {
    const curve = path.curve;
    if (!curve) return [];
    const count = curve.points.length;
    const lengths = curve.getLengths();
    const divisions = lengths.length - 1;
    const total = lengths[divisions] || 1;
    const start = track.start ?? 0;
    const span = Math.max(0, (track.end ?? this.duration) - start);
    return curve.points.map((_, index) => {
      const at = curve.closed ? index / count : count > 1 ? index / (count - 1) : 0;
      const along = (lengths[Math.round(at * divisions)] ?? 0) / total;
      let low = 0;
      let high = 1;
      for (let step = 0; step < 30; step += 1) {
        const middle = (low + high) / 2;
        if (eased(track.ease, middle) < along) low = middle;
        else high = middle;
      }
      const through = (low + high) / 2;
      return start + (track.bounce ? through / 2 : through) * span;
    });
  }

  private waterOf(def: SceneNode & { type: 'mesh' }): NonNullable<NodeValues['water']> {
    const moving = this.tracks.some((track) => track.target === def.id);
    return { on: isWater(def, moving), byName: def.water === undefined, moving };
  }

  // ------------------------------------------------------------------ selection and gizmos

  select(id: string | null, force = false): void {
    const next = id && this.recs.has(id) ? id : null;
    if (next === this.selectedId && !force) return;
    this.flushPendingEdit();
    this.selectedId = next;
    const rec = next ? this.recs.get(next) : undefined;
    if (rec?.type === 'camera') this.pipCameraId = rec.id;
    this.refreshGizmos();
    this.refreshTrail();
    this.markContent();
    this.emit({ type: 'selection' });
  }

  setGizmoMode(mode: GizmoMode): void {
    this.gizmoMode = mode;
    this.refreshGizmos();
    this.emit({ type: 'view' });
  }

  private gizmosUsable(): boolean {
    return !this.locked && this.mode === 'stage' && this.view.kind !== 'camera' && this.selectedId !== null;
  }

  /** A scene that can be watched, looked around and played, but not changed: what a share link opens. */
  setReadOnly(locked: boolean): void {
    this.flushPendingEdit();
    this.locked = locked;
    this.refreshGizmos();
  }

  isReadOnly(): boolean {
    return this.locked;
  }

  private refreshGizmos(): void {
    const rec = this.selectedId ? this.recs.get(this.selectedId) : undefined;
    const camera = this.view.kind === 'top' ? this.topCamera : this.orbitCamera;
    for (const [mode, gizmo] of Object.entries(this.gizmos) as [GizmoKey, Gizmo][]) {
      const wanted = this.gizmosUsable() && (rec?.type === 'waypoint' ? mode === 'translate' : this.gizmoMode === 'all' || this.gizmoMode === mode);
      if (rec && wanted) {
        gizmo.camera = camera;
        gizmo.attach(rec.object);
      } else {
        gizmo.detach();
      }
      gizmo.enabled = Boolean(rec && wanted);
    }
    this.dirty = true;
  }

  private pointerOf(event: PointerEvent): Pointer {
    const rect = this.canvas.getBoundingClientRect();
    return { x: ((event.clientX - rect.left) / rect.width) * 2 - 1, y: -((event.clientY - rect.top) / rect.height) * 2 + 1, button: event.button };
  }

  /** Decides which of the overlapping gizmos the pointer is on: innermost first. Only that one stays live. */
  private arbitrate(event: PointerEvent): Gizmo | null {
    if (this.draggingGizmo || !this.gizmosUsable()) return null;
    const pointer = this.pointerOf(event);
    let winner: Gizmo | null = null;
    for (const gizmo of [this.gizmos.scale, this.gizmos.rotate, this.gizmos.translate]) {
      if (!gizmo.object) continue;
      if (winner) {
        gizmo.enabled = false;
        gizmo.axis = null;
        continue;
      }
      gizmo.enabled = true;
      gizmo.pointerHover(pointer);
      if (gizmo.axis !== null) winner = gizmo;
    }
    if (winner) {
      for (const gizmo of Object.values(this.gizmos)) {
        if (gizmo === winner) continue;
        gizmo.enabled = false;
        gizmo.axis = null;
      }
    }
    return winner;
  }

  private onPointerDownCapture = (event: PointerEvent): void => {
    this.down = { x: event.clientX, y: event.clientY, button: event.button, onGizmo: false };
    this.tween = null;
    if (event.button !== 0) return;
    if (this.arbitrate(event)) {
      this.down.onGizmo = true;
      this.orbit.enabled = false;
      this.topOrbit.enabled = false;
    }
  };

  private onPointerMoveCapture = (event: PointerEvent): void => {
    if (event.buttons === 0) this.arbitrate(event);
  };

  private onPointerUp = (event: PointerEvent): void => {
    const down = this.down;
    this.down = null;
    this.syncControls();
    if (!down || down.button !== 0 || down.onGizmo || this.mode !== 'stage' || this.view.kind === 'camera') return;
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return;
    this.pick(event);
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onGizmoDrag(active: Gizmo, dragging: boolean): void {
    this.draggingGizmo = dragging;
    const rec = this.selectedId ? this.recs.get(this.selectedId) : undefined;
    if (dragging) {
      this.flushPendingEdit();
      for (const gizmo of Object.values(this.gizmos)) if (gizmo !== active) gizmo.visible = false;
    } else {
      this.refreshGizmos();
      this.syncControls();
      if (rec) this.commitTransform(rec);
    }
    this.dirty = true;
  }

  private onGizmoMove = (): void => {
    const rec = this.selectedId ? this.recs.get(this.selectedId) : undefined;
    if (!rec) return;
    if (rec.type === 'waypoint' && rec.parent) this.refreshPathLine(rec.parent);
    this.applyAnimation(rec);
  };

  private pick(event: PointerEvent): void {
    const pointer = this.pointerOf(event);
    const camera = this.view.kind === 'top' ? this.topCamera : this.orbitCamera;
    this.raycaster.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), camera);
    this.iconLayer.updateMatrixWorld(true);
    const iconHit = this.raycaster.intersectObjects(this.iconLayer.children, true).find((hit) => hit.object.visible && hit.object.parent?.visible);
    if (iconHit) {
      this.select(String(iconHit.object.userData.nid));
      return;
    }
    for (const hit of this.raycaster.intersectObject(this.contentRoot, true)) {
      let shown = true;
      let owner: Rec | undefined;
      for (let part: THREE.Object3D | null = hit.object; part && part !== this.contentRoot; part = part.parent) {
        if (!part.visible) shown = false;
        if (!owner && typeof part.userData.nid === 'string') owner = this.recs.get(part.userData.nid);
      }
      if (!shown || !owner) continue;
      let unit: Rec | undefined;
      for (let rec: Rec | null = owner; rec; rec = rec.parent) {
        if (rec.type === 'group' && (rec.def as GroupNode).unit) unit = rec;
      }
      this.select((unit ?? owner).id);
      return;
    }
    this.select(null);
  }

  // ------------------------------------------------------------------ editing

  /** Adds the scene on stage to the history as one step. `from` is the arrival the scene before it belonged to. */
  private commit(from: number = this.arrival): void {
    const snapshot = JSON.stringify(this.serialize());
    if (snapshot === this.current) return;
    this.undoStack.push({ snapshot: this.current, arrival: from });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.current = snapshot;
    this.redoStack = [];
    // A move of a keyed object shifts its keys: its trail follows.
    this.refreshTrail();
    this.emit({ type: 'history' });
    this.emit({ type: 'doc' });
  }

  undo(): void {
    if (this.locked) return;
    this.flushPendingEdit();
    const previous = this.undoStack.pop();
    if (previous === undefined) return;
    this.redoStack.push({ snapshot: this.current, arrival: this.arrival });
    this.restore(previous);
  }

  redo(): void {
    if (this.locked) return;
    this.flushPendingEdit();
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push({ snapshot: this.current, arrival: this.arrival });
    this.restore(next);
  }

  /**
   * Which whole scene the one on stage is an edit of, as a count of the scenes this stage has been
   * given. Undo and redo can step from one to another, so whoever keeps a scene "as it arrived"
   * to tell edits apart keeps one for each of these.
   */
  getArrival(): number {
    return this.arrival;
  }

  /** Every arrival the history can still reach, the current one included. */
  arrivalsInReach(): Set<number> {
    return new Set([this.arrival, ...this.undoStack.map((step) => step.arrival), ...this.redoStack.map((step) => step.arrival)]);
  }

  private restore(step: Step): void {
    const selected = this.selectedId;
    const { snapshot } = step;
    this.current = snapshot;
    this.arrival = step.arrival;
    this.build(JSON.parse(snapshot) as SceneDocument);
    this.selectedId = null;
    this.select(selected && this.recs.has(selected) ? selected : null, true);
    this.syncControls();
    this.emit({ type: 'structure' });
    this.emit({ type: 'history' });
    this.emit({ type: 'view' });
    this.emit({ type: 'doc' });
  }

  private commitTransform(rec: Rec): void {
    if (rec.type === 'waypoint' && rec.parent) {
      const path = rec.parent;
      const { x, y, z } = rec.object.position;
      (path.def as PathNode).points[rec.index] = [tidy(x), tidy(y), tidy(z)];
      this.refreshPathLine(path);
    } else if (rec.def) {
      const def = rec.def;
      const driven = this.drivenBy(rec);
      const { position, rotation, scale } = rec.object;
      const moved: { track: KeyframeTrack; before: number[][] }[] = [];
      /** The node is keyed: keep the edit by carrying the whole keyed motion along with it. */
      const carry = (property: 'position' | 'rotation' | 'scale', now: Vec3, combine: (value: number, was: number, is: number) => number): boolean => {
        const track = this.plan.keys.find((item) => item.object === rec.object && item.track.property === property)?.track;
        if (!track) return false;
        const was = sampleVec3(track, this.time);
        if (now.every((value, axis) => Math.abs(value - was[axis]) < 1e-6)) return true;
        moved.push({ track, before: track.values });
        track.values = track.values.map((value) => value.map((item, axis) => tidy(combine(item, was[axis], now[axis]))));
        return true;
      };
      const offset = (value: number, was: number, is: number) => value + is - was;
      if (driven.follow) {
        this.emit({ type: 'message', text: '这个对象的位置由路径控制：要改动它的走向，请拖动路径点', tone: 'info' });
      } else if (!carry('position', [position.x, position.y, position.z], offset) && !driven.position) {
        def.position = [tidy(position.x), tidy(position.y), tidy(position.z)];
        if (def.position.every((value) => value === 0)) delete def.position;
      }
      const steered = aimOf(rec) !== undefined || this.plan.follows.some((item) => item.object === rec.object && item.track.enabled !== false && item.track.orient === 'tangent');
      if (!steered && !carry('rotation', [deg(rotation.x), deg(rotation.y), deg(rotation.z)], offset) && !driven.rotation) {
        def.rotation = [tidy(deg(rotation.x)), tidy(deg(rotation.y)), tidy(deg(rotation.z))];
        if (def.rotation.every((value) => value === 0)) delete def.rotation;
      }
      if (!carry('scale', [scale.x, scale.y, scale.z], (value, was, is) => (Math.abs(was) > 1e-9 ? (value * is) / was : is)) && !driven.scale) {
        const [sx, sy, sz] = [tidy(scale.x), tidy(scale.y), tidy(scale.z)];
        if (sx === 1 && sy === 1 && sz === 1) delete def.scale;
        else def.scale = sx === sy && sy === sz ? sx : [sx, sy, sz];
      }
      if ('lookAt' in def) delete def.lookAt;
      this.applyAnimation();
      if (rec.type === 'light') this.fitShadows();
      this.commit();
      this.posed = moved.length > 0 ? { id: rec.id, time: this.time, snapshot: this.current, moved } : null;
      this.emit({ type: 'values' });
      return;
    }
    this.applyAnimation();
    this.commit();
    this.emit({ type: 'values' });
  }

  /** Typing or scrubbing a number: applied at once, written to the history shortly after the last change. */
  setValue(id: string, property: 'position' | 'rotation' | 'scale', axis: 0 | 1 | 2, value: number): void {
    const rec = this.recs.get(id);
    if (!rec || !Number.isFinite(value) || this.locked) return;
    if (this.pendingEdit && this.pendingEdit.rec !== rec) this.flushPendingEdit();
    const key = (['x', 'y', 'z'] as const)[axis];
    if (property === 'rotation') rec.object.rotation[key] = rad(value);
    else rec.object[property][key] = value;
    if (rec.type === 'waypoint' && rec.parent) this.refreshPathLine(rec.parent);
    this.applyAnimation(rec);
    if (this.pendingEdit) window.clearTimeout(this.pendingEdit.timer);
    this.pendingEdit = { rec, timer: window.setTimeout(() => this.flushPendingEdit(), 700) };
    this.emit({ type: 'values' });
  }

  flushPendingEdit(): void {
    if (this.settleTimer) this.settle(true);
    const pending = this.pendingEdit;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    this.pendingEdit = null;
    if (this.recs.get(pending.rec.id) === pending.rec) this.commitTransform(pending.rec);
  }

  setColor(id: string, color: string, done: boolean): void {
    const rec = this.recs.get(id);
    if (this.locked) return;
    if (rec?.def?.type === 'character' && rec.def.figure) {
      rec.def.figure = tidyFigure({ ...rec.def.figure, color: color.toLowerCase() });
      this.rebuildObject(rec);
      this.emit({ type: 'values' });
      this.settle(done);
      return;
    }
    if (!rec || rec.def?.type !== 'mesh') return;
    const def = rec.def;
    const mesh = rec.object as THREE.Mesh;
    const current = def.material;
    // A named material is copied into the node; a material that came out of a GLB keeps its key and gains the change.
    def.material = { ...(typeof current === 'string' ? this.materials[current] : current), color: color.toLowerCase() };
    const material = meshMaterial(def, this.materials, this.assets);
    const still = this.watered.get(mesh);
    if (still) still.material = material;
    mesh.material = still ? waterMaterial(material, this.waves) : material;
    if (id==="sea" && this.offshore) this.offshore.material=mesh.material;
    this.markContent();
    this.emit({ type: 'values' });
    this.settle(done);
  }

  setLight(id: string, patch: Partial<Pick<NonNullable<NodeValues['light']>, 'color' | 'intensity' | 'castShadow'>>, done=true) {
    const rec=this.recs.get(id);
    if (this.locked || rec?.def?.type!=='light' || !(rec.object instanceof THREE.Light)) return;
    const light=rec.object;
    if (patch.color !== undefined) light.color.set(patch.color);
    if (patch.intensity !== undefined && Number.isFinite(patch.intensity)) light.intensity=Math.max(0,patch.intensity);
    if (patch.castShadow !== undefined) light.castShadow=patch.castShadow;
    Object.assign(rec.def.light,{color:'#'+light.color.getHexString(), intensity:light.intensity, castShadow:light.castShadow});
    if (patch.castShadow !== undefined) this.fitShadows();
    this.markContent();
    this.emit({type:'values'});
    this.settle(done);
  }

  /** Whether a mesh ripples as water: `null` lets its name decide again. */
  setWater(id: string, water: boolean | null): void {
    const rec = this.recs.get(id);
    if (rec?.def?.type !== 'mesh' || this.locked) return;
    if (water === null) delete rec.def.water;
    else rec.def.water = water;
    this.afterStructureChange(false);
    this.emit({ type: 'values' });
    this.settle(true);
  }

  /**
   * How a node travels its route: from when to when, how it speeds up and slows down, there and back, over
   * and over. `id` may also be the route or one of its waypoints. Pass `done: false` while a slider moves.
   */
  setRoute(id: string, changes: Partial<Pick<FollowTrack, 'start' | 'end' | 'ease' | 'bounce' | 'repeat'>>, done = true): void {
    const found = this.routeOf(this.recs.get(id));
    if (!found || this.locked) return;
    const { track } = found;
    const start = clamp(changes.start ?? track.start ?? 0, 0, this.duration);
    let end = changes.end ?? track.end ?? this.duration;
    // Turning there-and-back on keeps the speed: the way back takes as long again (and off, half as long).
    if (changes.bounce !== undefined && changes.bounce !== (track.bounce === true) && changes.end === undefined) {
      end = start + (end - start) * (changes.bounce ? 2 : 0.5);
      if (end > this.duration) this.stretchTimeline(end);
    }
    end = clamp(end, start + 0.1, Math.max(this.duration, start + 0.1));
    track.start = start;
    track.end = end;
    if (changes.ease !== undefined) {
      if (changes.ease === 'linear') delete track.ease;
      else track.ease = changes.ease;
    }
    for (const key of ['bounce', 'repeat'] as const) {
      if (changes[key] === true) track[key] = true;
      else if (changes[key] === false) delete track[key];
    }
    this.afterStructureChange(false);
    this.emit({ type: 'values' });
    this.settle(done);
  }

  /**
   * Makes the timeline longer. Routes that ran to its old end keep the length they had; a shot that ended
   * there ends at the new end.
   */
  private stretchTimeline(to: number): void {
    const before = this.duration;
    const after = Math.round(to * 100) / 100;
    if (after <= before) return;
    for (const track of this.tracks) if (track.kind === 'follow' && track.end === undefined) track.end = before;
    for (const shot of this.shots) if (Math.abs(shot.end - before) < 1e-6) shot.end = after;
    this.duration = after;
    this.emit({ type: 'structure' });
  }

  /**
   * What a travelling node faces: along its route, the way it is turned now (kept from then on), or a node.
   * `id` may also be the route or one of its waypoints.
   */
  setLook(id: string, look: RouteInfo['look']): void {
    const found = this.routeOf(this.recs.get(id));
    if (!found || this.locked) return;
    const { rider, track } = found;
    const def = rider.def;
    if (!def || def.type === 'path' || (look.kind === 'aim' && (look.id === rider.id || !this.recs.get(look.id)?.def))) return;
    this.flushPendingEdit();
    if (look.kind === 'keep') {
      // Facing where it faces now, at this moment of the timeline.
      const { x, y, z } = rider.object.rotation;
      def.rotation = [deg(x), deg(y), deg(z)];
      if ('lookAt' in def) delete def.lookAt;
    }
    if (look.kind === 'aim') def.aim = look.id;
    else delete def.aim;
    if (look.kind === 'path') track.orient = 'tangent';
    else delete track.orient;
    this.afterStructureChange(false);
    this.emit({ type: 'values' });
    this.commit();
  }

  /** A camera's field of view in degrees. Pass `done: false` while a slider moves. */
  setFov(id: string, fov: number, done = true): void {
    const rec = this.recs.get(id);
    const lens = rec?.object as THREE.PerspectiveCamera | undefined;
    if (rec?.def?.type !== 'camera' || !lens?.isPerspectiveCamera || this.locked) return;
    const value = clamp(Math.round(fov), 10, 150);
    rec.def.camera = { ...rec.def.camera, fov: value };
    lens.fov = value;
    lens.updateProjectionMatrix();
    this.markContent();
    this.emit({ type: 'values' });
    this.settle(done);
  }

  /**
   * Makes a named move stronger or weaker, nearer or wider: its route is built again around what it was
   * built around, with the same timing. Pass `done: false` while a slider moves.
   */
  restyleMove(id: string, changes: Pick<PathPreset, 'intensity' | 'framing'>, done = true): void {
    const found = this.routeOf(this.recs.get(id));
    const def = found?.path.def as PathNode | undefined;
    if (!found || !def?.preset || !def.anchor || this.locked) return;
    const { intensity, framing } = { ...def.preset, ...changes };
    def.preset = {
      id: def.preset.id,
      ...(intensity !== undefined && intensity !== 1 ? { intensity: clamp(Math.round(intensity * 100) / 100, 0.25, 2) } : {}),
      ...(framing !== undefined && framing !== 'medium' ? { framing } : {}),
    };
    def.points = movePoints(def.preset, def.anchor).points;
    const selected = this.selectedId;
    this.buildWaypoints(found.path);
    if (selected && !this.recs.has(selected)) this.select(found.path.id);
    this.afterStructureChange(false);
    this.emit({ type: 'values' });
    this.settle(done);
  }

  /**
   * Adds a waypoint where the traveller is at the current time, between the waypoints it is passing, and
   * selects it: a new position to drag the route through. `id` may be the traveller, the route or a waypoint.
   */
  addRoutePoint(id: string | null = this.selectedId): boolean {
    const found = this.routeOf(id ? this.recs.get(id) : undefined);
    if (!found || this.locked) return false;
    this.flushPendingEdit();
    const { rider, path, track } = found;
    const def = path.def as PathNode;
    const count = def.points.length;
    const passed = this.passTimes(path, track).findIndex((time) => time > this.time + 1e-3);
    const index = def.closed ? (passed < 0 ? count : Math.max(passed, 1)) : clamp(passed < 0 ? count - 1 : passed, 1, count - 1);
    rider.object.updateWorldMatrix(true, false);
    path.object.updateWorldMatrix(true, false);
    const at = path.object.worldToLocal(rider.object.getWorldPosition(_v1));
    // Standing on a waypoint already: that one is the place to drag from.
    const near = [index - 1, index % count].find((other) => {
      const point = def.points[other];
      return point !== undefined && at.distanceTo(_v2.set(point[0], point[1], point[2])) < 0.05;
    });
    if (near !== undefined) {
      this.select(`${path.id}/${near}`);
      this.emit({ type: 'message', text: `机位点 ${near + 1} 就在这里，可以直接拖它`, tone: 'info' });
      return false;
    }
    def.points.splice(index, 0, [round(at.x), round(at.y), round(at.z)]);
    this.buildWaypoints(path);
    this.afterStructureChange();
    this.select(`${path.id}/${index}`);
    this.commit();
    return true;
  }

  /**
   * What a named move for a camera is built around when the camera has nothing to aim at: where it stands,
   * and what it looks at — where its line of sight meets the ground, else the point of that line nearest
   * the middle of the scene.
   */
  moveAnchor(id: string): PathAnchor | null {
    const rec = this.recs.get(id);
    if (!rec) return null;
    rec.object.updateWorldMatrix(true, false);
    const origin = rec.object.getWorldPosition(new THREE.Vector3());
    // Cameras look down their -Z; other objects face +Z.
    const ahead = new THREE.Vector3(0, 0, rec.type === 'camera' ? -1 : 1).applyQuaternion(rec.object.getWorldQuaternion(new THREE.Quaternion()));
    const scene = this.bounds.getBoundingSphere(new THREE.Sphere());
    const toGround = ahead.y < -0.02 ? -origin.y / ahead.y : Infinity;
    const toMiddle = _v2.copy(scene.center).sub(origin).dot(ahead);
    const distance = toGround < Math.max(4, scene.radius * 3) ? toGround : toMiddle > 1 ? toMiddle : Math.max(4, scene.radius * 0.6);
    const focus = origin.clone().addScaledVector(ahead, distance);
    const vec = (v: THREE.Vector3): Vec3 => [round(v.x), round(v.y), round(v.z)];
    return { origin: vec(origin), focus: vec(focus), radius: round(origin.distanceTo(focus)) };
  }

  /**
   * What a character does: one of its clips, or nothing (it stands at rest). While a slider is being
   * dragged pass `done: false`, and `true` on letting go: only then is it a step in the history.
   */
  setMotion(id: string, motion: Motion | null, done = true): void {
    const rec = this.recs.get(id);
    if (rec?.def?.type !== 'character' || this.locked) return;
    if (motion) rec.def.motion = tidyMotion(motion);
    else delete rec.def.motion;
    this.afterStructureChange(false);
    this.emit({ type: 'values' });
    this.settle(done);
  }

  /**
   * Writes a change made through a control to the history: at once when the control says it is done,
   * otherwise shortly after the last change, so that nothing is lost when no "done" ever comes.
   */
  private settle(done: boolean): void {
    window.clearTimeout(this.settleTimer);
    this.settleTimer = 0;
    if (done) this.commit();
    else this.settleTimer = window.setTimeout(() => this.settle(true), 700);
  }

  /** Builds an object's body again from its node, where it stands: for a figure whose looks changed. */
  private rebuildObject(rec: Rec): void {
    if (!rec.def) return;
    const fresh = createNodeObject(rec.def, this.materials, this.assets);
    fresh.userData.nid = rec.id;
    fresh.position.copy(rec.object.position);
    fresh.quaternion.copy(rec.object.quaternion);
    fresh.scale.copy(rec.object.scale);
    fresh.visible = rec.object.visible;
    rec.object.parent?.add(fresh);
    rec.object.removeFromParent();
    rec.object = fresh;
    this.refreshGizmos();
    this.afterStructureChange(false);
  }

  rename(id: string, name: string): void {
    const rec = this.recs.get(id);
    const text = name.trim().slice(0, 128);
    if (!rec?.def || !text || text === this.nameOf(rec) || this.locked) return;
    rec.def.name = text;
    this.commit();
    this.emit({ type: 'structure' });
  }

  setVisible(id: string, visible: boolean): void {
    const rec = this.recs.get(id);
    if (!rec?.def || this.locked) return;
    if (visible) delete rec.def.visible;
    else rec.def.visible = false;
    rec.object.visible = visible;
    this.markContent();
    this.commit();
    this.emit({ type: 'structure' });
  }

  setAspect(aspect: AspectId): void {
    if (aspect === this.aspect || this.locked) return;
    this.aspect = aspect;
    this.markContent();
    this.commit();
    this.emit({ type: 'view' });
  }

  private uniqueId(prefix: string): string {
    for (let count = 1; ; count += 1) {
      const candidate = `${prefix}-${count}`;
      if (!this.recs.has(candidate)) return candidate;
    }
  }

  private uniqueName(label: string): string {
    const taken = new Set([...this.recs.values()].map((rec) => this.nameOf(rec)));
    for (let count = 1; ; count += 1) {
      const candidate = `${label} ${count}`;
      if (!taken.has(candidate)) return candidate;
    }
  }

  private insert(def: SceneNode, parent: Rec | null, after: Rec | null): Rec {
    const rec = this.createRec(def, parent);
    const siblings = parent ? parent.children : this.roots;
    const at = after ? siblings.indexOf(after) + 1 : siblings.length;
    siblings.splice(at > 0 ? at : siblings.length, 0, rec);
    return rec;
  }

  /** Adds a new object at the top level and selects it. */
  add(kind: AddKind): string | null {
    if (this.locked) return null;
    const [prefix, label] = ADD_LABELS[kind];
    const common = { id: this.uniqueId(prefix), name: this.uniqueName(label) };
    // Lights and cameras appear on the line of sight, part-way to what the viewer is looking at.
    const sight = _v1.copy(this.orbitCamera.position).lerp(this.orbit.target, 0.6);
    const position: Vec3 = [sight.x, sight.y, sight.z];
    const { x, y, z } = this.orbitCamera.rotation.clone().reorder('XYZ');
    const facing: Vec3 = [deg(x), deg(y), deg(z)];
    let def: SceneNode;
    const material = { color: NEW_SHAPE_COLOR, roughness: 0.5 };
    if (kind === 'sphere') def = { type: 'mesh', ...common, shape: { kind: 'sphere', radius: 0.5, anchor: 'bottom' }, material };
    else if (kind === 'box') def = { type: 'mesh', ...common, shape: { kind: 'box', size: [1, 1, 1], anchor: 'bottom' }, material };
    else if (kind === 'pyramid') def = { type: 'mesh', ...common, shape: { kind: 'pyramid', base: 1, height: 1, anchor: 'bottom' }, material };
    else if (kind === 'camera') def = { type: 'camera', ...common, position, rotation: facing, camera: { fov: 45 } };
    else if (kind === 'sun') def = { type: 'light', ...common, position, rotation: facing, light: { kind: 'directional', intensity: 2, castShadow: true } };
    else if (kind === 'spot') def = { type: 'light', ...common, position, rotation: facing, light: { kind: 'spot', intensity: 400, angle: 30, castShadow: true } };
    else if (kind === 'point') def = { type: 'light', ...common, position, light: { kind: 'point', intensity: 60, castShadow: true } };
    else {
      // A person stands where the viewer is looking, at rest but alive.
      const figure = kind === 'child' ? { height: 1.2 } : kind === 'blocky' ? { build: 'blocky' as const } : {};
      return this.insertStanding({ type: 'character', ...common, figure, motion: { clip: 'stand' } });
    }
    return this.finishInsert(this.insert(def, null, null));
  }

  /** The last person or prop put in by `insertStanding`, and where the view was looking then. */
  private lastStood: { target: THREE.Vector3; id: string } | null = null;

  /**
   * Inserts a person or a prop at the top level, standing on whatever is under the point the viewer looks
   * at and facing the viewer. While the view stays put, each next one stands to the right of the one
   * before instead of inside it.
   */
  private insertStanding(def: SceneNode): string {
    const target = this.orbit.target;
    const toward = Math.atan2(this.orbitCamera.position.x - target.x, this.orbitCamera.position.z - target.z);
    const right = new THREE.Vector3(Math.cos(toward), 0, -Math.sin(toward));
    // How wide something is across the view: measured unturned, then turned by how it faces against the viewer.
    const width = (object: THREE.Object3D) => {
      const turned = object.quaternion.clone();
      const yaw = object.rotation.y;
      object.quaternion.identity();
      object.updateMatrixWorld(true);
      const size = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());
      object.quaternion.copy(turned);
      object.updateMatrixWorld(true);
      return Math.abs(size.x * Math.cos(yaw - toward)) + Math.abs(size.z * Math.sin(yaw - toward));
    };
    const previous = this.lastStood && this.lastStood.target.distanceTo(target) < 1e-3 ? this.recs.get(this.lastStood.id) : undefined;
    const rec = this.insert({ ...def, position: [tidy(target.x), 0, tidy(target.z)], rotation: [0, tidy(deg(toward)), 0] }, null, null);
    rec.object.updateMatrixWorld(true);
    const spot = target.clone();
    if (previous) {
      previous.object.getWorldPosition(spot).addScaledVector(right, (width(previous.object) + width(rec.object)) / 2 + 0.4);
      spot.y = target.y;
    }
    // It must not stand on itself.
    const shown = rec.object.visible;
    rec.object.visible = false;
    const position: Vec3 = [tidy(spot.x), tidy(this.groundAt(spot)), tidy(spot.z)];
    rec.object.visible = shown;
    if (rec.def) rec.def.position = position;
    rec.object.position.set(...position);
    this.lastStood = { target: target.clone(), id: rec.id };
    return this.finishInsert(rec);
  }

  /**
   * Adds the contents of another scene (read from a GLB) to this one, as a single object at the top level.
   * `asset` is where that file can be read again; the object remembers it.
   */
  addImported(name: string, doc: SceneDocument, assets: SceneAssets, asset: string = name): string | null {
    if (this.locked) return null;
    mergeAssets(this.assets, assets);
    const copy = structuredClone(doc);
    // Ids already taken here are replaced, and everything that referred to them follows.
    const renamed = new Map<string, string>();
    const reserved = new Set<string>();
    const visit = (node: SceneNode) => {
      let id = node.id;
      for (let count = 2; this.recs.has(id) || reserved.has(id); count += 1) id = `${node.id.slice(0, 56)}-${count}`;
      reserved.add(id);
      if (id !== node.id) renamed.set(node.id, id);
      node.id = id;
      if (node.type === 'group') node.children.forEach(visit);
    };
    copy.nodes.forEach(visit);
    const mapped = (id: string) => renamed.get(id) ?? id;
    const retarget = (node: SceneNode) => {
      if (node.type !== 'path' && node.aim !== undefined) node.aim = mapped(node.aim);
      if (node.type === 'camera' && node.focus !== undefined) node.focus = mapped(node.focus);
      if (node.type === 'group') node.children.forEach(retarget);
    };
    copy.nodes.forEach(retarget);
    for (const track of copy.animation?.tracks ?? []) {
      this.tracks.push(track.kind === 'follow' ? { ...track, target: mapped(track.target), path: mapped(track.path) } : { ...track, target: mapped(track.target) });
    }
    const group: GroupNode = { type: 'group', id: this.uniqueId('import'), name: name.slice(0, 128) || '导入的模型', unit: true, asset, children: copy.nodes };
    return this.finishInsert(this.insert(group, null, null));
  }

  /** Adds a prop from the catalogue as one object (a click on any part selects all of it), placed like a person. */
  addProp(prop: GroupNode): string | null {
    if (this.locked) return null;
    const copy = structuredClone(prop);
    const top = this.uniqueId(copy.id);
    const taken = new Set<string>([top]);
    // Parts are named after the prop, so they stay apart from everything else in the scene.
    const rename = (node: SceneNode) => {
      if (node.type !== 'group') return;
      for (const child of node.children) {
        const wanted = `${node.id}.${child.id}`.slice(0, 60);
        let id = wanted;
        for (let count = 2; this.recs.has(id) || taken.has(id); count += 1) id = `${wanted}-${count}`;
        taken.add(id);
        child.id = id;
        rename(child);
      }
    };
    copy.id = top;
    rename(copy);
    return this.insertStanding({ ...copy, name: this.uniqueName(copy.name ?? prop.id), unit: true });
  }

  /**
   * How high the first surface shown below a point is, searching from a little over head height above it
   * (high enough to clear a thick floor or a table, low enough to stay under a ceiling); 0 where nothing is.
   * Nobody stands on a person.
   */
  private groundAt(point: THREE.Vector3): number {
    this.contentRoot.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(point.x, Math.max(point.y, 0) + 2, point.z), new THREE.Vector3(0, -1, 0));
    const ground = (object: THREE.Object3D | null): boolean => {
      if (!object || object === this.contentRoot) return true;
      const rec = typeof object.userData.nid === 'string' ? this.recs.get(object.userData.nid) : undefined;
      if (!object.visible || rec?.type === 'character') return false;
      return ground(object.parent);
    };
    const hit = ray.intersectObject(this.contentRoot, true).find((item) => (item.object as THREE.Mesh).isMesh && ground(item.object));
    return hit ? Math.max(0, hit.point.y) : 0;
  }

  private finishInsert(rec: Rec): string {
    this.afterStructureChange();
    this.commit();
    this.select(rec.id);
    return rec.id;
  }

  private exportNode(rec: Rec): SceneNode {
    const write = (item: Rec): SceneNode =>
      item.type === 'group' ? ({ ...item.def, children: item.children.map(write) } as SceneNode) : ({ ...item.def } as SceneNode);
    return structuredClone(write(rec));
  }

  /** Inserts a copy of `node` (fresh ids, nudged aside) next to `after`, or at the top level. */
  private insertCopy(node: SceneNode, parent: Rec | null, after: Rec | null, nudge: number): string {
    const copy = structuredClone(node);
    const renamed = new Map<string, string>();
    const reserved = new Set<string>();
    const visit = (item: SceneNode) => {
      let candidate = `${item.id}-copy`;
      for (let count = 2; this.recs.has(candidate) || reserved.has(candidate); count += 1) candidate = `${item.id}-copy-${count}`;
      candidate = candidate.slice(-64).replace(/^[^A-Za-z0-9]+/, '');
      reserved.add(candidate);
      renamed.set(item.id, candidate);
      item.id = candidate;
      if (item.type === 'group') item.children.forEach(visit);
    };
    visit(copy);
    const retarget = (item: SceneNode) => {
      if (item.type !== 'path' && item.aim && renamed.has(item.aim)) item.aim = renamed.get(item.aim);
      if (item.type === 'camera' && item.focus && renamed.has(item.focus)) item.focus = renamed.get(item.focus);
      if (item.type === 'group') item.children.forEach(retarget);
    };
    retarget(copy);
    copy.name = `${node.name ?? node.id} 副本`.slice(0, 128);
    const [px, py, pz] = copy.position ?? [0, 0, 0];
    copy.position = [px + nudge, py, pz + nudge];
    return this.finishInsert(this.insert(copy, parent, after));
  }

  duplicate(id: string | null): string | null {
    const rec = id ? this.recs.get(id) : undefined;
    if (!rec?.def || this.locked) return null;
    return this.insertCopy(this.exportNode(rec), rec.parent, rec, 0.5);
  }

  copy(id: string | null): boolean {
    const rec = id ? this.recs.get(id) : undefined;
    if (!rec?.def) return false;
    this.clipboard = { node: this.exportNode(rec), parent: rec.parent?.id ?? null, pastes: 0 };
    return true;
  }

  paste(): string | null {
    const clip = this.clipboard;
    if (!clip || this.locked) return null;
    clip.pastes += 1;
    const parent = clip.parent ? this.recs.get(clip.parent) : undefined;
    return this.insertCopy(clip.node, parent?.type === 'group' ? parent : null, null, 0.5 * clip.pastes);
  }

  /** Removes a node and everything that only made sense with it (its tracks, its shots, aims at it). */
  remove(id: string): void {
    const rec = this.recs.get(id);
    if (!rec || this.locked) return;
    this.flushPendingEdit();
    if (rec.type === 'waypoint' && rec.parent) {
      const path = rec.parent;
      const def = path.def as PathNode;
      if (def.points.length <= 2) {
        this.emit({ type: 'message', text: '路径至少要保留两个点', tone: 'info' });
        return;
      }
      def.points.splice(rec.index, 1);
      this.select(null);
      this.buildWaypoints(path);
    } else {
      const gone = new Set<string>();
      const collect = (item: Rec) => {
        gone.add(item.id);
        item.children.forEach(collect);
      };
      collect(rec);
      if (this.selectedId && gone.has(this.selectedId)) this.select(null);
      for (const goneId of gone) {
        const item = this.recs.get(goneId);
        if (item) this.disposeRec(item);
        this.recs.delete(goneId);
      }
      rec.object.removeFromParent();
      const siblings = rec.parent ? rec.parent.children : this.roots;
      siblings.splice(siblings.indexOf(rec), 1);
      this.tracks = this.tracks.filter((track) => !gone.has(track.target) && !(track.kind === 'follow' && gone.has(track.path)));
      this.shots = this.shots.filter((shot) => !gone.has(shot.camera));
      for (const other of this.recs.values()) {
        const def = other.def as { aim?: string; focus?: string } | null;
        if (def?.aim && gone.has(def.aim)) delete def.aim;
        // A camera focused on something that is gone would leave a file that cannot be opened again.
        if (def?.focus && gone.has(def.focus)) delete def.focus;
      }
      if (this.pipCameraId && gone.has(this.pipCameraId)) this.pipCameraId = this.shots[0]?.camera ?? this.cameraRecs()[0]?.id ?? null;
      if (this.view.kind === 'camera' && gone.has(this.view.id)) this.setView({ kind: 'orbit' });
    }
    this.afterStructureChange();
    this.commit();
  }

  // ------------------------------------------------------------------ keys, shots, title

  /** Whether anything moves over the timeline: keyed values, travel along a route, or a character's motion. */
  hasMotion(): boolean {
    return this.tracks.some((track) => track.kind === 'keyframes' || track.enabled !== false) || [...this.recs.values()].some((rec) => rec.def?.type === 'character' && rec.def.motion !== undefined);
  }

  /** The times at which a node has keys, for the timeline. */
  getKeyTimes(id: string | null): number[] {
    if (!id) return [];
    const times = new Set<number>();
    for (const track of this.tracks) {
      if (track.kind === 'keyframes' && track.target === id) for (const time of track.times) times.add(time);
    }
    return [...times].sort((a, b) => a - b);
  }

  /** The current time, snapped to the nearest frame. */
  private frameTime(): number {
    return Math.round(this.time * this.fps) / this.fps;
  }

  /** Records the node's position, rotation and scale as keys at the current time. */
  addKeyframe(id: string | null = this.selectedId): boolean {
    const rec = id ? this.recs.get(id) : undefined;
    if (!rec?.def || this.locked) return false;
    this.flushPendingEdit();
    const posed = this.posed;
    this.posed = null;
    if (posed && posed.id === rec.id && posed.time === this.time && posed.snapshot === this.current) {
      // The object was just posed here and is now keyed: the pose is for this moment only, so the rest of its motion goes back where it was.
      for (const { track, before } of posed.moved) track.values = before;
    }
    const time = this.frameTime();
    const near = 0.5 / this.fps;
    const { position, rotation, scale, quaternion } = rec.object;
    const riding = this.plan.follows.find((item) => item.object === rec.object && item.track.enabled !== false);
    const steered = aimOf(rec) !== undefined || riding?.track.orient === 'tangent';
    const now: Record<'position' | 'rotation' | 'scale', number[]> = {
      position: [tidy(position.x), tidy(position.y), tidy(position.z)],
      rotation: [tidy(deg(rotation.x)), tidy(deg(rotation.y)), tidy(deg(rotation.z))],
      scale: [tidy(scale.x), tidy(scale.y), tidy(scale.z)],
    };
    let keyed = false;
    for (const property of ['position', 'rotation', 'scale'] as const) {
      // What a path or an aim decides cannot be keyed as well.
      if ((property === 'position' && riding) || (property === 'rotation' && steered)) continue;
      let track = this.tracks.find(
        (item): item is KeyframeTrack =>
          item.kind === 'keyframes' && item.target === rec.id && (item.property === property || (property === 'rotation' && item.property === 'quaternion')),
      );
      if (!track) {
        track = { kind: 'keyframes', target: rec.id, property, times: [], values: [] };
        this.tracks.push(track);
      }
      const value = track.property === 'quaternion' ? [quaternion.x, quaternion.y, quaternion.z, quaternion.w] : now[property];
      const existing = track.times.findIndex((item) => Math.abs(item - time) < near);
      if (existing >= 0) {
        track.values[existing] = value;
      } else {
        const later = track.times.findIndex((item) => item > time);
        const at = later < 0 ? track.times.length : later;
        track.times.splice(at, 0, time);
        track.values.splice(at, 0, value);
      }
      keyed = true;
    }
    if (!keyed) {
      this.emit({ type: 'message', text: '这个对象的位置和朝向都由路径或对准目标决定，不能打关键帧', tone: 'info' });
      return false;
    }
    this.afterStructureChange();
    this.commit();
    return true;
  }

  /** Removes the node's keys at the current time. */
  removeKeyframe(id: string | null = this.selectedId): boolean {
    if (!id || this.locked) return false;
    const time = this.frameTime();
    const near = 0.5 / this.fps;
    let removed = false;
    for (const track of this.tracks) {
      if (track.kind !== 'keyframes' || track.target !== id) continue;
      const at = track.times.findIndex((item) => Math.abs(item - time) < near);
      if (at < 0) continue;
      track.times.splice(at, 1);
      track.values.splice(at, 1);
      removed = true;
    }
    if (!removed) return false;
    this.tracks = this.tracks.filter((track) => track.kind !== 'keyframes' || track.times.length > 0);
    this.afterStructureChange();
    this.commit();
    return true;
  }

  /** Moves the playhead to the next or previous key: of the selected node, or of any node when nothing is selected. */
  jumpKeyframe(direction: 1 | -1): void {
    const near = 0.5 / this.fps;
    const all = new Set<number>();
    for (const track of this.tracks) {
      if (track.kind === 'keyframes' && (!this.selectedId || track.target === this.selectedId)) for (const time of track.times) all.add(time);
    }
    const times = [...all].sort((a, b) => a - b);
    const next = direction > 0 ? times.find((time) => time > this.time + near) : times.reverse().find((time) => time < this.time - near);
    if (next !== undefined) this.setTime(next);
  }

  /** Replaces the shots. Returns what is wrong with them, or null once applied. */
  setShots(shots: Shot[]): string | null {
    if (this.locked) return '只读的分享副本不能改';
    const ordered = [...shots].sort((a, b) => a.start - b.start);
    let previousEnd = 0;
    for (const shot of ordered) {
      if (this.recs.get(shot.camera)?.type !== 'camera') return `"${shot.camera}" 不是相机`;
      if (shot.end <= shot.start || shot.start < previousEnd || shot.end > this.duration) return '镜头必须按时间先后排列、互不重叠，并且不超出时间轴';
      previousEnd = shot.end;
    }
    this.shots = ordered;
    this.markContent();
    this.commit();
    this.emit({ type: 'structure' });
    this.emit({ type: 'view' });
    return null;
  }

  setTitle(title: string): void {
    const text = title.trim().slice(0, 128);
    if (!text || text === this.getTitle() || this.locked) return;
    this.meta = { ...this.meta, title: text };
    this.commit();
    this.emit({ type: 'structure' });
  }

  // ------------------------------------------------------------------ views

  setMode(mode: AppMode): void {
    if (mode === this.mode) return;
    this.flushPendingEdit();
    this.mode = mode;
    if (mode === 'film') this.select(null);
    this.refreshGizmos();
    this.syncControls();
    this.markContent();
    this.emit({ type: 'view' });
  }

  setView(view: ViewMode): void {
    if (view.kind === 'camera' && this.recs.get(view.id)?.type !== 'camera') return;
    this.view = view;
    if (view.kind === 'top' && !this.topFitted) this.fitTopCamera();
    this.refreshGizmos();
    this.syncControls();
    this.markContent();
    this.emit({ type: 'view' });
  }

  private syncControls(): void {
    const free = this.mode === 'stage' && !this.draggingGizmo;
    this.orbit.enabled = free && this.view.kind === 'orbit';
    this.topOrbit.enabled = free && this.view.kind === 'top';
  }

  private resetOrbit(): void {
    const view = this.settings.view;
    const center = this.bounds.getCenter(_v1);
    if (view) {
      this.orbitCamera.position.set(view.position[0], view.position[1], view.position[2]);
      this.orbit.target.set(view.target[0], view.target[1], view.target[2]);
    } else {
      const radius = Math.max(this.bounds.getSize(_v2).length() / 2, 2);
      this.orbit.target.copy(center);
      this.orbitCamera.position.copy(center).add(_v2.set(0.62, 0.42, 0.66).normalize().multiplyScalar(radius * 2.4));
    }
    this.orbit.update();
    this.dirty = true;
  }

  private fitOrtho(camera: THREE.OrthographicCamera, aspect: number): void {
    const center = this.bounds.getCenter(_v1);
    const size = this.bounds.getSize(_v2);
    const half = Math.max(size.z, size.x / aspect, 1) * 0.58;
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
    camera.zoom = 1;
    camera.near = 0.1;
    camera.far = size.y + 600;
    camera.position.set(center.x, this.bounds.max.y + 300, center.z);
    camera.lookAt(center.x, 0, center.z);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  private fitTopCamera(): void {
    this.fitOrtho(this.topCamera, this.width / this.height);
    this.topOrbit.target.set(this.topCamera.position.x, 0, this.topCamera.position.z);
    this.topOrbit.update();
    this.topFitted = true;
  }

  private fitThumbTopCamera(): void {
    this.fitOrtho(this.thumbTopCamera, 16 / 9);
  }

  /** Glides the free camera to a new position and target. */
  private flyTo(position: THREE.Vector3, target: THREE.Vector3): void {
    this.tween = {
      from: [this.orbitCamera.position.clone(), this.orbit.target.clone()],
      to: [position.clone(), target.clone()],
      start: performance.now(),
      span: 450,
    };
    this.dirty = true;
  }

  /** Brings an object to the middle of the view. */
  focus(id: string): void {
    const rec = this.recs.get(id);
    if (!rec) return;
    this.contentRoot.updateMatrixWorld(true);
    _box.setFromObject(rec.object);
    const center = _box.isEmpty() ? rec.object.getWorldPosition(new THREE.Vector3()) : _box.getCenter(new THREE.Vector3());
    const radius = _box.isEmpty() ? 1.5 : Math.max(_box.getSize(_v2).length() / 2, 0.75);
    if (this.view.kind === 'top') {
      this.topOrbit.target.set(center.x, 0, center.z);
      this.topCamera.position.set(center.x, this.topCamera.position.y, center.z);
      this.topCamera.zoom = clamp(this.topCamera.top / (radius * 3), 0.2, 60);
      this.topCamera.updateProjectionMatrix();
      this.topOrbit.update();
      this.dirty = true;
      return;
    }
    if (this.mode !== 'stage' || this.view.kind !== 'orbit') return;
    const away = _v3.copy(this.orbitCamera.position).sub(this.orbit.target).normalize();
    this.flyTo(center.clone().addScaledVector(away, Math.max(radius * 2.8, 4)), center);
  }

  /** Moves the free camera to stand just behind a shot camera. */
  locateCamera(id: string): void {
    const rec = this.recs.get(id);
    if (!rec || this.mode !== 'stage') return;
    if (this.view.kind !== 'orbit') this.setView({ kind: 'orbit' });
    rec.object.updateWorldMatrix(true, false);
    const at = rec.object.getWorldPosition(new THREE.Vector3());
    const back = new THREE.Vector3(0.55, 0.45, 1).normalize().transformDirection(rec.object.matrixWorld);
    const stand = at.clone().addScaledVector(back, 16);
    stand.y = Math.max(stand.y, at.y + 2);
    this.flyTo(stand, at);
  }

  setFlyKey(code: string, down: boolean): void {
    if (down) this.fly.add(code);
    else this.fly.delete(code);
    this.dirty = true;
  }

  private stepFly(dt: number): void {
    if (this.mode !== 'stage' || this.view.kind !== 'orbit') return;
    const forward = _v1.copy(this.orbit.target).sub(this.orbitCamera.position);
    const distance = forward.length();
    forward.normalize();
    const right = _v2.crossVectors(forward, this.orbitCamera.up).normalize();
    const move = _v3.set(0, 0, 0);
    if (this.fly.has('KeyW')) move.add(forward);
    if (this.fly.has('KeyS')) move.sub(forward);
    if (this.fly.has('KeyD')) move.add(right);
    if (this.fly.has('KeyA')) move.sub(right);
    if (this.fly.has('KeyE')) move.y += 1;
    if (this.fly.has('KeyQ')) move.y -= 1;
    if (move.lengthSq() === 0) return;
    move.normalize().multiplyScalar(1.2 * distance * dt);
    this.orbitCamera.position.add(move);
    this.orbit.target.add(move);
  }

  // ------------------------------------------------------------------ drawing

  setPipCanvas(canvas: HTMLCanvasElement | null): void {
    this.pipCanvas = canvas;
    this.markContent();
  }

  setThumb(key: string, canvas: HTMLCanvasElement | null, source: ThumbSource = 'top'): void {
    if (canvas) this.thumbs.set(key, { canvas, source });
    else this.thumbs.delete(key);
    this.thumbsDirty = true;
    this.thumbsAt = 0;
    this.dirty = true;
  }

  /** The current main view as a PNG data URL. */
  capture(): string {
    this.drawMain();
    return this.canvas.toDataURL('image/png');
  }

  /** The visible shot inside the camera guides, or the full free/top view. */
  imageBounds() {
    const { width, height } = this.canvas;
    if (!this.mainShot()) return { x: 0, y: 0, width, height };
    const frame = frameRect(this.width, this.height, aspectRatio(this.aspect));
    const scale = this.renderer.getPixelRatio();
    return {
      x: Math.round(frame.x * scale), y: Math.round(frame.y * scale),
      width: Math.max(1, Math.round(frame.w * scale)), height: Math.max(1, Math.round(frame.h * scale)),
    };
  }

  /** Copy pixels synchronously before WebGL clears them, then compress off the render path. */
  async capturePng(): Promise<Blob> {
    if (this.filming) throw new Error('请等视频导出完成');
    const { x, y, width, height } = this.imageBounds();
    const image = document.createElement('canvas');
    image.width = width;
    image.height = height;
    const context = image.getContext('2d');
    if (!context || !width || !height) throw new Error('预演画面暂不可用');
    try {
      this.drawMain(false);
      context.drawImage(this.canvas, x, y, width, height, 0, 0, width, height);
    } finally {
      this.drawMain();
    }
    return new Promise((resolve, reject) => image.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('未能生成 PNG 图片'));
    }, 'image/png'));
  }

  /** A small JPEG of the current main view, as a data URL: the picture a project list shows. */
  snapshot(width = 480): string {
    this.drawMain();
    const small = document.createElement('canvas');
    small.width = width;
    small.height = Math.max(1, Math.round((width * this.canvas.height) / Math.max(1, this.canvas.width)));
    small.getContext('2d')?.drawImage(this.canvas, 0, 0, small.width, small.height);
    return small.toDataURL('image/jpeg', 0.8);
  }

  /**
   * Draws the film one frame at a time at a fixed size, for a video: what the shots show, with no editing aids.
   * `frame(time)` poses the scene at that moment and paints `canvas`; `done()` puts the stage back as it was.
   */
  filmRecorder(width: number, height: number): { canvas: HTMLCanvasElement; frame: (time: number) => boolean; done: () => void } {
    this.flushPendingEdit();
    this.setPlaying(false);
    this.filming = true;
    const ratio = this.renderer.getPixelRatio();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.overlay.visible = false;
    this.gizmoLayer.visible = false;
    const frame = (time: number): boolean => {
      const rec = this.shotCameraAt(time);
      if (!rec || !context) return false;
      poseScene(this.plan, this.contentRoot, time, this.duration, null);
      this.waves.uWaveTime.value = time;
      this.contentRoot.updateMatrixWorld(true);
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, width, height);
      this.renderScene(this.aimShotProxy(rec, null));
      // Copied in the same task as the render, before the browser clears the WebGL buffer.
      context.drawImage(this.renderer.domElement, 0, 0, width, height);
      return true;
    };
    const done = () => {
      this.filming = false;
      this.renderer.setPixelRatio(ratio);
      this.applyAnimation();
      // Back to the page's size, including any resize that came in meanwhile.
      this.width = 0;
      this.resize();
    };
    return { canvas, frame, done };
  }

  /** The scene as a GLB file: what gets saved, exported and handed to other tools. */
  async exportGlb(finish=false): Promise<ArrayBuffer> {
    this.flushPendingEdit();
    return writeGlb(this.serialize(), this.assets, finish ? this.harbor ?? undefined : undefined);
  }

  /** The size of the main view in CSS pixels. */
  getViewport(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  resize(): void {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    // While a video is drawn the renderer keeps the video's size; the new size applies once it is done.
    if (this.filming) return;
    this.renderer.setSize(width, height, false);
    this.orbitCamera.aspect = width / height;
    this.orbitCamera.updateProjectionMatrix();
    const half = this.topCamera.top;
    this.topCamera.left = -half * (width / height);
    this.topCamera.right = half * (width / height);
    this.topCamera.updateProjectionMatrix();
    this.markContent();
    // Draw at once: a resized canvas is blank until the next frame otherwise.
    this.drawFrame(performance.now());
  }

  private shotCameraAt(time: number): Rec | null {
    const shot = this.shots.find((item) => time >= item.start && time < item.end) ?? [...this.shots].reverse().find((item) => time >= item.start) ?? this.shots[0];
    const rec = shot ? this.recs.get(shot.camera) : undefined;
    return rec?.type === 'camera' ? rec : (this.cameraRecs()[0] ?? null);
  }

  /** The camera node the main view looks through, or null for the free and top views. */
  private mainShot(): Rec | null {
    if (this.mode === 'film') return this.shotCameraAt(this.time);
    if (this.view.kind === 'camera') return this.recs.get(this.view.id) ?? null;
    return null;
  }

  /** Whether the main view currently shows a shot, framed inside the viewport. */
  isFramed(): boolean {
    return this.mainShot() !== null;
  }

  /** Sets up the stand-in camera that draws a camera node's view, in the project's frame shape, and returns it. */
  private aimShotProxy(rec: Rec, frame: { x: number; y: number; w: number; h: number } | null): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    const lens = (rec.def as CameraNode).camera ?? {};
    const aspect = aspectRatio(this.aspect);
    let proxy: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    if (lens.ortho !== undefined) {
      const half = lens.ortho / 2;
      this.shotFlat.left = -half * aspect;
      this.shotFlat.right = half * aspect;
      this.shotFlat.top = half;
      this.shotFlat.bottom = -half;
      proxy = this.shotFlat;
    } else {
      this.shotProxy.fov = lens.fov ?? DEFAULTS.camera.fov;
      this.shotProxy.aspect = aspect;
      proxy = this.shotProxy;
    }
    proxy.near = lens.near ?? DEFAULTS.camera.near;
    proxy.far = lens.far ?? DEFAULTS.camera.far;
    rec.object.updateWorldMatrix(true, false);
    rec.object.matrixWorld.decompose(proxy.position, proxy.quaternion, _v3);
    if (frame) proxy.setViewOffset(frame.w, frame.h, -frame.x, -frame.y, this.width, this.height);
    else proxy.clearViewOffset();
    proxy.updateProjectionMatrix();
    proxy.updateMatrixWorld(true);
    return proxy;
  }

  /** Draws `camera` into a corner of the WebGL canvas and copies that corner onto a 2D canvas. */
  private drawInto(target: HTMLCanvasElement, camera: THREE.Camera, imageAspect: number): void {
    const context = target.getContext('2d');
    if (!context || target.width === 0 || target.height === 0) return;
    const ratio = this.renderer.getPixelRatio();
    let w = target.width;
    let h = Math.round(w / imageAspect);
    if (h > target.height) {
      h = target.height;
      w = Math.round(h * imageAspect);
    }
    const source = this.renderer.domElement;
    w = Math.min(w, source.width);
    h = Math.min(h, source.height);
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(0, 0, w / ratio, h / ratio);
    this.renderer.setScissor(0, 0, w / ratio, h / ratio);
    this.renderScene(camera);
    context.fillStyle = '#000';
    context.fillRect(0, 0, target.width, target.height);
    context.drawImage(source, 0, source.height - h, w, h, Math.round((target.width - w) / 2), Math.round((target.height - h) / 2), w, h);
  }

  private drawSide(now: number): void {
    const pipRec = this.pipCanvas && this.mainShot() === null ? this.recs.get(this.getPipCamera() ?? '') : undefined;
    const thumbsDue = this.thumbsDirty && this.thumbs.size > 0 && now - this.thumbsAt > 160;
    if (!pipRec && !thumbsDue) return;
    this.overlay.visible = false;
    this.gizmoLayer.visible = false;
    if (pipRec && this.pipCanvas && this.contentDirty) {
      this.drawInto(this.pipCanvas, this.aimShotProxy(pipRec, null), aspectRatio(this.aspect));
    }
    if (thumbsDue) {
      for (const { canvas, source } of this.thumbs.values()) {
        if (source === 'top') this.drawInto(canvas, this.thumbTopCamera, 16 / 9);
        else if (source === 'orbit') {
          const aspect = this.orbitCamera.aspect;
          this.orbitCamera.aspect = 16 / 9;
          this.orbitCamera.updateProjectionMatrix();
          this.drawInto(canvas, this.orbitCamera, 16 / 9);
          this.orbitCamera.aspect = aspect;
          this.orbitCamera.updateProjectionMatrix();
        }
        else {
          const rec = this.recs.get(source.camera);
          if (rec?.type !== 'camera') continue;
          this.drawInto(canvas, this.aimShotProxy(rec, null), aspectRatio(this.aspect));
        }
      }
      this.thumbsDirty = false;
      this.thumbsAt = now;
    }
    this.overlay.visible = true;
    this.gizmoLayer.visible = true;
  }

  /** Keeps icons the same size on screen and path lines glued to their paths. */
  private syncHelpers(camera: THREE.Camera): void {
    const selected = this.selectedId ? this.recs.get(this.selectedId) : undefined;
    const guides = this.guides || this.revealing;
    this.grid.mesh.visible = !this.revealing && (guides || !this.recs.size);
    const ortho = camera === this.topCamera;
    const worldPerPixel = ortho
      ? (this.topCamera.top - this.topCamera.bottom) / this.topCamera.zoom / this.height
      : (2 * Math.tan(rad(this.orbitCamera.fov) / 2)) / this.height;
    for (const rec of this.recs.values()) {
      if (rec.line) {
        const shown = this.isShown(rec);
        const active = selected === rec || selected?.parent === rec;
        const material = rec.line.material as THREE.LineBasicMaterial;
        rec.line.visible = shown && (guides || active);
        material.opacity = active ? 1 : 0.6;
        material.color.set(active ? 0xd4ecff : 0x7cc0ff);
        rec.line.matrix.copy(rec.object.matrixWorld);
        rec.line.matrixWorldNeedsUpdate = true;
      }
      if (!rec.icon) continue;
      rec.icon.visible = (guides || selected === rec || (rec.type === "waypoint" && rec.parent === selected)) && this.isShown(rec);
      if (!rec.icon.visible) continue;
      rec.object.getWorldPosition(rec.icon.position);
      if (rec.type === 'camera') rec.object.getWorldQuaternion(rec.icon.quaternion);
      else rec.icon.quaternion.copy(camera.quaternion);
      const distance = ortho ? 1 : Math.max(rec.icon.position.distanceTo(camera.position), 0.01);
      const kind = rec.icon.userData.kind as IconKind;
      rec.icon.scale.setScalar(distance * worldPerPixel * ICON_PIXELS[kind] * (selected === rec ? 1.25 : 1));
    }
  }

  private isShown(rec: Rec): boolean {
    for (let item: Rec | null = rec; item; item = item.parent) if (!item.object.visible) return false;
    return true;
  }

  private renderScene(camera: THREE.Camera) {
    if (this.offshore) {
      const sea=this.recs.get('sea');
      this.offshore.visible=this.environmentEnabled && !!sea && this.isShown(sea);
      if (sea) sea.object.layers.set(this.environmentEnabled?1:0);
      if (sea) {
        sea.object.updateWorldMatrix(true,false);
        this.offshore.matrix.copy(sea.object.matrixWorld).multiply(_waterLevel);
        this.offshore.matrixWorldNeedsUpdate=true;
      }
    }
    if (this.landscape) {
      const land=this.recs.get('land');
      this.landscape.group.visible=this.environmentEnabled && !!land && this.isShown(land);
    }
    this.renderer.render(this.scene,camera);
  }

  private drawMain(showHelpers = true): void {
    const shot = this.mainShot();
    let camera: THREE.Camera;
    if (shot) {
      camera = this.aimShotProxy(shot, frameRect(this.width, this.height, aspectRatio(this.aspect)));
      this.overlay.visible = false;
      this.gizmoLayer.visible = false;
    } else {
      const top = this.view.kind === 'top';
      camera = top ? this.topCamera : this.orbitCamera;
      const distance = top ? ((this.topCamera.top - this.topCamera.bottom) / this.topCamera.zoom) * 1.1 : this.orbitCamera.position.distanceTo(this.orbit.target);
      if (!top) {
        this.orbitCamera.near = clamp(distance / 200, 0.05, 5);
        this.orbitCamera.far = Math.max(distance * 60, 3000);
        this.orbitCamera.updateProjectionMatrix();
      }
      this.contentRoot.updateMatrixWorld(true);
      this.grid.update(top ? this.topOrbit.target : this.orbit.target, distance);
      this.syncHelpers(camera);
      this.overlay.visible = showHelpers;
      this.gizmoLayer.visible = showHelpers;
    }
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, this.width, this.height);
    this.renderScene(camera);
  }

  private drawFrame(now: number): void {
    this.dirty = false;
    this.drawSide(now);
    this.drawMain();
    this.contentDirty = false;
    // Thumbnails are refreshed a few times a second at most; come back if one is still owed.
    if (this.thumbsDirty && this.thumbs.size > 0) this.dirty = true;
  }

  private loop = (now: number): void => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.filming) return;
    if (this.playing) {
      let next = this.time + dt * this.speed;
      if (next >= this.duration) next = this.duration > 0 ? next % this.duration : 0;
      this.time = next;
      this.applyAnimation();
      this.emit({ type: 'time' });
      if (this.selectedId) this.emit({ type: 'values' });
    }
    if (this.tween) {
      const f = clamp((now - this.tween.start) / this.tween.span, 0, 1);
      const eased = 1 - (1 - f) ** 3;
      this.orbitCamera.position.lerpVectors(this.tween.from[0], this.tween.to[0], eased);
      this.orbit.target.lerpVectors(this.tween.from[1], this.tween.to[1], eased);
      if (f >= 1) this.tween = null;
      this.dirty = true;
    }
    if (this.fly.size > 0) {
      this.stepFly(dt);
      this.dirty = true;
    }
    if (this.view.kind === 'top') this.topOrbit.update();
    else this.orbit.update();
    if (this.dirty) this.drawFrame(now);
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.settleTimer);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDownCapture, true);
    this.canvas.removeEventListener('pointermove', this.onPointerMoveCapture, true);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.flushPendingEdit();
    this.clearContent();
    for (const gizmo of Object.values(this.gizmos)) gizmo.dispose();
    this.orbit.dispose();
    this.topOrbit.dispose();
    this.room?.target.dispose();
    this.releaseMirror?.();
    this.offshore?.geometry.dispose();
    this.landscape?.dispose();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.harbor?.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    this.listeners.clear();
  }
}
