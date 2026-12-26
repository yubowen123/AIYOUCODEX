/**
 * The prop catalogue: everyday things built from the basic shapes, at real-world size, standing on the
 * ground (y = 0) and facing +Z. Each is a scene description group, so the editor can add it, an agent can
 * write it into a scene, and adding one is told as a plain `node.add` like anything else.
 */
import { FIGURE_DEFAULTS, SEAT_HEIGHT } from './figures.ts';
import type { GroupNode, MeshNode, Shape, Vec3 } from './types.ts';

export type PropCategory = 'furniture' | 'street' | 'nature' | 'vehicle' | 'building' | 'things';

export const PROP_CATEGORIES: { id: PropCategory; label: string }[] = [
  { id: 'furniture', label: '家具' },
  { id: 'street', label: '街道' },
  { id: 'nature', label: '自然' },
  { id: 'vehicle', label: '交通' },
  { id: 'building', label: '建筑' },
  { id: 'things', label: '杂物' },
];

export interface PropInfo {
  id: string;
  name: string;
  category: PropCategory;
  /** Other words it is found by. */
  words: string[];
  /** The prop itself: a group of parts that is selected as one. */
  node: GroupNode;
}

const WOOD = '#a57442';
const DARK_WOOD = '#6e4a2b';
const METAL = '#5c6066';
const DARK = '#2b2d31';
const WHITE = '#ece8df';
const GLASS = '#a8c4d6';
const TIRE = '#222326';
const BARK = '#6b4a2f';

interface Look {
  roughness?: number;
  metalness?: number;
  scale?: Vec3;
}

/** What each kind of part is called; a part's id is its kind, numbered when there are several. */
const PART_NAMES: Record<string, string> = {
  top: '顶部', leg: '腿', seat: '座面', post: '立柱', back: '靠背', base: '底座', cushion: '坐垫', arm: '扶手',
  frame: '床架', mattress: '床垫', headboard: '床头板', pillow: '枕头', blanket: '被子', side: '侧板', shelf: '隔板',
  book: '书', pole: '杆', shade: '灯罩', support: '支架', head: '灯头', lamp: '灯', body: '主体', cap: '顶盖', nut: '顶帽',
  outlets: '侧出水口', 'front-outlet': '前出水口', lid: '盖子', housing: '灯箱', red: '红灯', yellow: '黄灯', green: '绿灯',
  cone: '锥体', band: '箍带', trunk: '树干', crown: '树冠', tier: '树冠层', clump: '叶丛', stone: '石块', pebble: '小石块',
  pot: '花盆', rim: '盆沿', soil: '土', leaves: '叶子', flower: '花', cabin: '舱室', windshield: '前挡风玻璃',
  'rear-window': '后窗', 'side-window': '侧窗', wheel: '轮子', headlight: '前灯', taillight: '尾灯', chassis: '底盘', cab: '驾驶室',
  cargo: '货厢', hull: '船身', deck: '甲板', mast: '桅杆', 'top-tube': '上管', 'down-tube': '下管', 'seat-post': '座杆',
  saddle: '车座', fork: '前叉', handlebar: '车把', crank: '牙盘', walls: '墙体', roof: '屋顶', door: '门', window: '窗',
  chimney: '烟囱', step: '台阶', rail: '横杆', wall: '墙', coping: '墙帽', box: '箱体', bottom: '下段', middle: '中段',
  hoop: '铁箍', rung: '横档', canopy: '伞面',
};

function partName(id: string): string {
  const [, kind = id, number = ''] = /^(.*?)((?:-\d+)*)$/.exec(id) ?? [];
  const name = PART_NAMES[kind] ?? kind;
  return number ? `${name} ${number.slice(1)}` : name;
}

function mesh(id: string, shape: Shape, color: string, at: Vec3 = [0, 0, 0], turn?: Vec3, look: Look = {}): MeshNode {
  return {
    type: 'mesh',
    id,
    name: partName(id),
    position: at,
    ...(turn ? { rotation: turn } : {}),
    ...(look.scale ? { scale: look.scale } : {}),
    shape,
    material: { color, roughness: look.roughness ?? 0.8, ...(look.metalness !== undefined ? { metalness: look.metalness } : {}) },
  };
}

/** Shapes standing on their underside, or centred where they turn (`block`, `disc`, `ball`, `ring`). */
const box = (size: Vec3): Shape => ({ kind: 'box', size, anchor: 'bottom' });
const block = (size: Vec3): Shape => ({ kind: 'box', size });
const post = (radius: number, height: number, sides = 12, radiusTop?: number): Shape => ({ kind: 'cylinder', radius, height, sides, anchor: 'bottom', ...(radiusTop !== undefined ? { radiusTop } : {}) });
const disc = (radius: number, height: number, sides = 16): Shape => ({ kind: 'cylinder', radius, height, sides });
const ball = (radius: number, segments = 12): Shape => ({ kind: 'sphere', radius, segments });
const cone = (radius: number, height: number, sides = 12): Shape => ({ kind: 'cone', radius, height, sides, anchor: 'bottom' });
const ring = (radius: number, tube: number): Shape => ({ kind: 'torus', radius, tube });

/**
 * Heights measured from the top of a seat. The catalogue's seats are where the sitting pose of the
 * built-in figure rests at its default height, so that someone put on a chair, a sofa or a bench sits
 * on it and not in it.
 */
const seatTop = (above = 0) => Math.round((SEAT_HEIGHT * FIGURE_DEFAULTS.height + above) * 100) / 100;

const corners = (x: number, z: number): [number, number][] => [
  [-x, -z],
  [x, -z],
  [-x, z],
  [x, z],
];

function prop(id: string, name: string, category: PropCategory, words: string[], parts: MeshNode[]): PropInfo {
  return { id, name, category, words, node: { type: 'group', id, name, unit: true, children: parts } };
}

function bookshelf(): MeshNode[] {
  const parts = [
    ...[-0.48, 0.48].map((x, index) => mesh(`side-${index + 1}`, box([0.04, 1.8, 0.32]), WOOD, [x, 0, 0])),
    mesh('back', box([0.92, 1.8, 0.02]), DARK_WOOD, [0, 0, -0.15]),
    ...[0, 0.45, 0.9, 1.35, 1.77].map((y, index) => mesh(`shelf-${index + 1}`, box([0.92, 0.03, 0.3]), WOOD, [0, y, 0])),
  ];
  const widths = [0.07, 0.06, 0.08, 0.06, 0.07, 0.09];
  const heights = [0.3, 0.26, 0.34, 0.28, 0.31, 0.24];
  const colors = ['#b04a3c', '#3c6aa8', '#d2a54a', '#4f8a5a', '#7a4fa0', '#c97a3c'];
  for (const [row, y] of [0.03, 0.48, 1.38].entries()) {
    let x = -0.42;
    for (let book = 0; book < 6; book += 1) {
      const turn = (row + book) % 6;
      x += widths[turn] / 2;
      parts.push(mesh(`book-${row + 1}-${book + 1}`, box([widths[turn], heights[turn], 0.22]), colors[turn], [Math.round(x * 1000) / 1000, y, 0.01]));
      x += widths[turn] / 2 + 0.012;
    }
  }
  return parts;
}

export const PROPS: readonly PropInfo[] = [
  prop('table', '桌子', 'furniture', ['餐桌', '书桌', '桌', 'table', 'desk'], [
    mesh('top', box([1.4, 0.05, 0.8]), WOOD, [0, 0.71, 0]),
    ...corners(0.62, 0.32).map(([x, z], index) => mesh(`leg-${index + 1}`, box([0.06, 0.71, 0.06]), DARK_WOOD, [x, 0, z])),
  ]),
  prop('chair', '椅子', 'furniture', ['凳子', '座椅', 'chair', 'seat'], [
    mesh('seat', box([0.46, 0.05, 0.46]), WOOD, [0, seatTop(-0.05), 0]),
    ...corners(0.2, 0.2).map(([x, z], index) => mesh(`leg-${index + 1}`, box([0.04, seatTop(-0.05), 0.04]), DARK_WOOD, [x, 0, z])),
    ...[-0.2, 0.2].map((x, index) => mesh(`post-${index + 1}`, box([0.04, 0.5, 0.04]), DARK_WOOD, [x, seatTop(), -0.2])),
    mesh('back', box([0.44, 0.22, 0.03]), WOOD, [0, seatTop(0.23), -0.2]),
  ]),
  prop('sofa', '沙发', 'furniture', ['长沙发', '客厅', 'sofa', 'couch'], [
    mesh('base', box([2, seatTop(-0.12), 0.9]), '#56688a', [0, 0, 0]),
    mesh('cushion', box([1.6, 0.12, 0.7]), '#6a7da0', [0, seatTop(-0.12), 0.06]),
    mesh('back', box([2, 0.5, 0.22]), '#56688a', [0, seatTop(-0.12), -0.34]),
    ...[-0.9, 0.9].map((x, index) => mesh(`arm-${index + 1}`, box([0.2, 0.26, 0.9]), '#4d5d7c', [x, seatTop(-0.12), 0])),
  ]),
  prop('bed', '床', 'furniture', ['双人床', '卧室', 'bed'], [
    mesh('frame', box([1.6, 0.3, 2.1]), WOOD, [0, 0, 0]),
    mesh('mattress', box([1.5, 0.22, 2]), '#efece6', [0, 0.3, 0.02]),
    mesh('headboard', box([1.6, 0.95, 0.08]), DARK_WOOD, [0, 0, -1.09]),
    ...[-0.36, 0.36].map((x, index) => mesh(`pillow-${index + 1}`, box([0.6, 0.12, 0.36]), '#ffffff', [x, 0.52, -0.72])),
    mesh('blanket', box([1.52, 0.04, 1.2]), '#7f9cc0', [0, 0.52, 0.4]),
  ]),
  prop('bookshelf', '书架', 'furniture', ['书柜', '架子', '书', 'bookshelf', 'shelf'], bookshelf()),
  prop('floor-lamp', '落地灯', 'furniture', ['台灯', '灯', 'lamp'], [
    mesh('base', post(0.18, 0.03, 16), METAL, [0, 0, 0], undefined, { metalness: 0.6, roughness: 0.4 }),
    mesh('pole', post(0.015, 1.5, 8), METAL, [0, 0.03, 0], undefined, { metalness: 0.6, roughness: 0.4 }),
    mesh('shade', post(0.22, 0.28, 16, 0.12), '#f3e7c9', [0, 1.42, 0]),
  ]),

  prop('bench', '长椅', 'street', ['公园', '椅子', '座椅', 'bench'], [
    mesh('seat', box([1.6, 0.05, 0.42]), WOOD, [0, seatTop(-0.05), 0.02]),
    mesh('back', box([1.6, 0.32, 0.04]), WOOD, [0, seatTop(0.04), -0.2], [-12, 0, 0]),
    ...[-0.72, 0.72].map((x, index) => mesh(`leg-${index + 1}`, box([0.06, seatTop(-0.05), 0.42]), DARK, [x, 0, 0.02])),
    ...[-0.72, 0.72].map((x, index) => mesh(`support-${index + 1}`, box([0.06, 0.4, 0.04]), DARK, [x, seatTop(-0.05), -0.2], [-12, 0, 0])),
  ]),
  prop('streetlight', '路灯', 'street', ['灯柱', '街灯', '灯', 'street light', 'lamp post'], [
    mesh('base', post(0.16, 0.35, 12), DARK, [0, 0, 0]),
    mesh('pole', post(0.06, 4, 10), DARK, [0, 0.35, 0]),
    mesh('arm', box([0.06, 0.06, 0.9]), DARK, [0, 4.3, 0.45]),
    mesh('head', box([0.26, 0.1, 0.45]), DARK, [0, 4.2, 0.85]),
    mesh('lamp', box([0.2, 0.03, 0.38]), '#fff2c2', [0, 4.18, 0.85], undefined, { roughness: 0.3 }),
  ]),
  prop('hydrant', '消防栓', 'street', ['消火栓', '红色', 'hydrant', 'fire'], [
    mesh('base', post(0.17, 0.06, 12), '#9e2a22', [0, 0, 0]),
    mesh('body', post(0.13, 0.55, 12), '#c8352b', [0, 0.06, 0], undefined, { roughness: 0.5 }),
    mesh('cap', ball(0.14, 10), '#c8352b', [0, 0.61, 0], undefined, { roughness: 0.5, scale: [1, 0.7, 1] }),
    mesh('nut', post(0.04, 0.08, 8), '#9e2a22', [0, 0.68, 0]),
    mesh('outlets', disc(0.05, 0.4, 8), '#9e2a22', [0, 0.42, 0], [0, 0, 90]),
    mesh('front-outlet', disc(0.06, 0.12, 8), '#9e2a22', [0, 0.36, 0.15], [90, 0, 0]),
  ]),
  prop('trash-bin', '垃圾桶', 'street', ['垃圾箱', '果皮箱', 'trash', 'bin'], [
    mesh('body', post(0.27, 0.85, 16, 0.3), '#3d6b4c', [0, 0, 0]),
    mesh('lid', post(0.32, 0.06, 16), '#2f5640', [0, 0.85, 0]),
  ]),
  prop('traffic-light', '红绿灯', 'street', ['信号灯', '交通灯', '路口', 'traffic light'], [
    mesh('pole', post(0.07, 3.2, 10), DARK, [0, 0, 0]),
    mesh('housing', box([0.34, 0.95, 0.26]), '#25272b', [0, 2.3, 0.17]),
    mesh('red', ball(0.09, 10), '#e04a3c', [0, 3.04, 0.31], undefined, { roughness: 0.3 }),
    mesh('yellow', ball(0.09, 10), '#e8b23a', [0, 2.775, 0.31], undefined, { roughness: 0.3 }),
    mesh('green', ball(0.09, 10), '#3fae5a', [0, 2.51, 0.31], undefined, { roughness: 0.3 }),
  ]),
  prop('traffic-cone', '路障锥', 'street', ['雪糕筒', '锥桶', '施工', 'cone'], [
    mesh('base', box([0.42, 0.03, 0.42]), '#c4511a', [0, 0, 0]),
    mesh('cone', cone(0.17, 0.72, 16), '#f26b1d', [0, 0.03, 0], undefined, { roughness: 0.6 }),
    mesh('band', post(0.096, 0.1, 16, 0.072), WHITE, [0, 0.36, 0], undefined, { roughness: 0.4 }),
  ]),

  prop('tree', '树', 'nature', ['大树', '阔叶树', '绿化', 'tree'], [
    mesh('trunk', post(0.16, 1.9, 8, 0.1), BARK, [0, 0, 0]),
    mesh('crown', ball(0.95, 10), '#4c8a3e', [0, 2.5, 0]),
    mesh('crown-2', ball(0.7, 10), '#5a9a47', [0.55, 2.15, 0.25]),
    mesh('crown-3', ball(0.65, 10), '#467f39', [-0.5, 2.25, -0.3]),
  ]),
  prop('pine', '松树', 'nature', ['针叶树', '圣诞树', '树', 'pine', 'tree'], [
    mesh('trunk', post(0.13, 0.9, 8), BARK, [0, 0, 0]),
    mesh('tier-1', cone(1.05, 1.5, 10), '#2f6b3a', [0, 0.6, 0]),
    mesh('tier-2', cone(0.82, 1.35, 10), '#357740', [0, 1.35, 0]),
    mesh('tier-3', cone(0.56, 1.2, 10), '#3b8247', [0, 2.05, 0]),
  ]),
  prop('bush', '灌木', 'nature', ['草丛', '树丛', '绿化', 'bush', 'shrub'], [
    mesh('clump', ball(0.45, 10), '#5b8f44', [0, 0.45, 0]),
    mesh('clump-2', ball(0.36, 10), '#689c4f', [0.38, 0.36, 0.12]),
    mesh('clump-3', ball(0.33, 10), '#527f3d', [-0.34, 0.33, -0.1]),
  ]),
  prop('rock', '石头', 'nature', ['岩石', '石块', 'rock', 'stone'], [
    mesh('stone', ball(0.6, 6), '#8e8a83', [0, 0.37, 0], [0, 20, 0], { scale: [1.3, 0.62, 1] }),
    mesh('pebble', ball(0.32, 5), '#9a958d', [0.75, 0.19, 0.3], [0, 40, 0], { scale: [1.1, 0.6, 1] }),
  ]),
  prop('flower-pot', '盆栽', 'nature', ['花盆', '花', '植物', 'plant', 'flower'], [
    mesh('pot', post(0.16, 0.32, 14, 0.21), '#b9643c', [0, 0, 0]),
    mesh('rim', post(0.225, 0.05, 14), '#a8572f', [0, 0.3, 0]),
    mesh('soil', post(0.2, 0.02, 14), '#4a3424', [0, 0.33, 0]),
    mesh('leaves', ball(0.2, 8), '#4f8f3f', [0, 0.5, 0]),
    mesh('leaves-2', ball(0.14, 8), '#5c9c48', [0.12, 0.62, 0.05]),
    mesh('leaves-3', ball(0.12, 8), '#47833a', [-0.1, 0.6, -0.06]),
    mesh('flower', ball(0.06, 6), '#e05a7a', [0.05, 0.72, 0.1]),
    mesh('flower-2', ball(0.06, 6), '#f2c14e', [-0.12, 0.7, 0.02]),
  ]),

  prop('car', '小汽车', 'vehicle', ['汽车', '轿车', '车', 'car'], [
    mesh('body', box([1.8, 0.62, 4.2]), '#c0392b', [0, 0.3, 0], undefined, { roughness: 0.4, metalness: 0.2 }),
    mesh('cabin', box([1.62, 0.55, 2.1]), '#a83226', [0, 0.92, -0.25], undefined, { roughness: 0.4, metalness: 0.2 }),
    mesh('windshield', box([1.5, 0.42, 0.04]), GLASS, [0, 0.98, 0.81], undefined, { roughness: 0.15 }),
    mesh('rear-window', box([1.5, 0.42, 0.04]), GLASS, [0, 0.98, -1.31], undefined, { roughness: 0.15 }),
    ...[-0.82, 0.82].map((x, index) => mesh(`side-window-${index + 1}`, box([0.04, 0.38, 1.8]), GLASS, [x, 1, -0.25], undefined, { roughness: 0.15 })),
    ...corners(0.82, 1.35).map(([x, z], index) => mesh(`wheel-${index + 1}`, disc(0.34, 0.26), TIRE, [x, 0.34, z], [0, 0, 90])),
    ...[-0.6, 0.6].map((x, index) => mesh(`headlight-${index + 1}`, box([0.3, 0.12, 0.04]), '#fff4cf', [x, 0.65, 2.1], undefined, { roughness: 0.2 })),
    ...[-0.6, 0.6].map((x, index) => mesh(`taillight-${index + 1}`, box([0.3, 0.12, 0.04]), '#d33a2c', [x, 0.65, -2.12], undefined, { roughness: 0.2 })),
  ]),
  prop('truck', '货车', 'vehicle', ['卡车', '厢式货车', '车', 'truck', 'van'], [
    mesh('chassis', box([2.2, 0.3, 6]), DARK, [0, 0.45, 0]),
    mesh('cab', box([2.2, 1.7, 1.7]), '#d9a02b', [0, 0.75, 2.05], undefined, { roughness: 0.5 }),
    mesh('windshield', box([1.9, 0.6, 0.04]), GLASS, [0, 1.65, 2.91], undefined, { roughness: 0.15 }),
    mesh('cargo', box([2.4, 2.3, 4.1]), '#e9e6df', [0, 0.75, -0.85]),
    ...[2.1, -1.3, -2.3].flatMap((z, row) => [-1, 1].map((x, side) => mesh(`wheel-${row * 2 + side + 1}`, disc(0.45, 0.3), TIRE, [x, 0.45, z], [0, 0, 90]))),
  ]),
  prop('boat', '小船', 'vehicle', ['船', '渔船', '码头', 'boat'], [
    mesh('hull', { kind: 'extrude', outline: [[-0.75, -2], [0.75, -2], [0.8, 0.8], [0, 2.2], [-0.8, 0.8]], height: 0.6, anchor: 'bottom' }, '#e8e2d4'),
    mesh('deck', box([1.3, 0.04, 3]), WOOD, [0, 0.56, -0.4]),
    mesh('cabin', box([1, 0.7, 1.2]), '#3c6aa8', [0, 0.6, -0.6]),
    mesh('mast', post(0.04, 2.2, 8), DARK_WOOD, [0, 0.6, 0.6]),
  ]),
  prop('bicycle', '自行车', 'vehicle', ['单车', '脚踏车', '车', 'bicycle', 'bike'], [
    ...[-0.52, 0.52].map((z, index) => mesh(`wheel-${index + 1}`, ring(0.33, 0.03), TIRE, [0, 0.36, z], [0, 90, 0])),
    mesh('top-tube', block([0.035, 0.035, 0.62]), '#2f7fb8', [0, 0.7, 0.05]),
    mesh('down-tube', block([0.035, 0.035, 0.6]), '#2f7fb8', [0, 0.53, 0.22], [-32, 0, 0]),
    mesh('seat-post', post(0.018, 0.38, 8), METAL, [0, 0.36, -0.22]),
    mesh('saddle', block([0.12, 0.04, 0.24]), DARK, [0, 0.76, -0.24]),
    mesh('fork', post(0.02, 0.48, 8), METAL, [0, 0.36, 0.5]),
    mesh('handlebar', block([0.55, 0.03, 0.03]), DARK, [0, 0.85, 0.48]),
    mesh('crank', disc(0.08, 0.03), METAL, [0, 0.36, 0], [0, 0, 90]),
  ]),

  prop('house', '小房子', 'building', ['房子', '民居', '住宅', 'house', 'home'], [
    mesh('walls', box([4, 2.6, 3.4]), '#e6dccb'),
    mesh('roof', { kind: 'prism', size: [4.5, 1.5, 3.9], anchor: 'bottom' }, '#8f3c2f', [0, 2.6, 0]),
    mesh('door', box([0.9, 1.95, 0.06]), DARK_WOOD, [0, 0, 1.7]),
    ...[-1.25, 1.25].map((x, index) => mesh(`window-${index + 1}`, box([0.8, 0.75, 0.06]), '#9fc3d8', [x, 1.2, 1.7], undefined, { roughness: 0.2 })),
    mesh('chimney', box([0.4, 1.2, 0.4]), '#8a7d70', [1.1, 2.9, -0.6]),
    mesh('step', box([1.3, 0.12, 0.5]), '#b8b0a3', [0, 0, 1.95]),
  ]),
  prop('fence', '栅栏', 'building', ['篱笆', '围栏', 'fence'], [
    ...Array.from({ length: 7 }, (_, index) => mesh(`post-${index + 1}`, box([0.08, 1, 0.08]), WHITE, [-1.5 + index * 0.5, 0, 0])),
    ...[0.3, 0.75].map((y, index) => mesh(`rail-${index + 1}`, box([3.08, 0.07, 0.04]), WHITE, [0, y, 0.06])),
  ]),
  prop('wall', '围墙', 'building', ['墙', '砖墙', 'wall'], [
    mesh('body', box([4, 1.8, 0.3]), '#b4654a'),
    mesh('coping', box([4.1, 0.08, 0.38]), '#9d9488', [0, 1.8, 0]),
  ]),

  prop('crate', '木箱', 'things', ['箱子', '货箱', '箱', 'crate', 'box'], [
    mesh('box', box([0.8, 0.8, 0.8]), '#b08850'),
    ...[0.06, 0.64].map((y, index) => mesh(`band-${index + 1}`, box([0.84, 0.1, 0.84]), '#8a6534', [0, y, 0])),
  ]),
  prop('barrel', '木桶', 'things', ['桶', '酒桶', 'barrel'], [
    mesh('bottom', post(0.27, 0.3, 16, 0.31), '#8b5a2b', [0, 0, 0]),
    mesh('middle', post(0.31, 0.3, 16), '#8b5a2b', [0, 0.3, 0]),
    mesh('top', post(0.31, 0.3, 16, 0.27), '#8b5a2b', [0, 0.6, 0]),
    ...[0.12, 0.74].map((y, index) => mesh(`hoop-${index + 1}`, post(0.315, 0.04, 16), '#3a3a3a', [0, y, 0], undefined, { metalness: 0.5, roughness: 0.5 })),
  ]),
  prop('ladder', '梯子', 'things', ['爬梯', '木梯', 'ladder'], [
    ...[-0.22, 0.22].map((x, index) => mesh(`rail-${index + 1}`, box([0.05, 2.4, 0.05]), WOOD, [x, 0, 0])),
    ...Array.from({ length: 7 }, (_, index) => mesh(`rung-${index + 1}`, box([0.44, 0.04, 0.04]), WOOD, [0, 0.3 * (index + 1), 0])),
  ]),
  prop('umbrella', '遮阳伞', 'things', ['伞', '太阳伞', '户外', 'umbrella', 'parasol'], [
    mesh('base', post(0.25, 0.08, 12), DARK, [0, 0, 0]),
    mesh('pole', post(0.025, 2.3, 8), '#d8d2c4', [0, 0.08, 0]),
    mesh('canopy', cone(1.2, 0.45, 8), '#e3a33b', [0, 1.95, 0]),
  ]),
];

/**
 * Props whose name, words or category hold what was typed, in catalogue order. Chinese is found anywhere
 * in a word; letters only at the start of one ("tree" is not in "street light").
 */
export function findProps(query: string, category: PropCategory | null = null): PropInfo[] {
  const wanted = query.trim().toLowerCase();
  const latin = /^[\x20-\x7e]+$/.test(wanted);
  const label = (id: PropCategory) => PROP_CATEGORIES.find((item) => item.id === id)?.label ?? id;
  const fits = (word: string) => {
    const text = word.toLowerCase();
    return latin ? text.startsWith(wanted) || text.split(/[\s-]+/).some((part) => part.startsWith(wanted)) : text.includes(wanted);
  };
  return PROPS.filter((item) => (category === null || item.category === category) && (wanted === '' || [item.name, label(item.category), ...item.words].some(fits)));
}
