/**
 * Kelp 对战页规则引擎（D1 §2：规则引擎 API 与可回放状态）。
 *
 * 规则来源：/opt/data/reference/kelp13.txt（v1.3）。凡规则书文本未逐条公布的细节，
 * 均按 docs/rules-d1.md 中带页码的“D1 解读”实现，不静默猜测。
 *
 * 约束（plans/D1.md §2 禁止事项）：
 * - 纯状态、纯命令；state 只含 JSON 值；不访问 DOM、网络、时钟。
 * - 随机性只经 state.rng（uint32, mulberry32）与命令参数消耗。
 * - applyCommand 不变更输入 state，返回 { state, events }。
 * - getView 只输出该角色可见的信息；鲨鱼视图里隐藏方块只有 { zoneId, visibility }。
 */

import { DAY_V15_SPACES } from '../geometry/day-v15-map.js';
import { DAY_V15_PORTS, DAY_V15_TURNS } from '../geometry/day-v15-ports.js';
import { enumeratePortMoves } from './port-movement.js';
import { CARD_CATALOG } from './card-catalog.js';

const VERSION = 'kelp-day-v15-graph-27-parallel-setup';

/* ------------------------------------------------------------------ */
/* 棋盘几何（DESIGN.md §2.1 / §7：viewBox 0 0 820 820，不规则分区与闭环） */
/* ------------------------------------------------------------------ */

const BOARD = {
  viewBox: '0 0 820 820',
  x: 14,
  y: 14,
  width: 792,
  height: 792,
  rx: 30,
  cx: 410,
  cy: 410,
};

/** 形状抖动表：固定常量，保证同一版本几何完全确定（不使用随机数）。 */
const SHAPE_JITTER = [3, -5, 4, -2, 6, -4, 1, -6, 5, -3, 2, -1, 6, -5, 4, -2];

function jitter(index) {
  return SHAPE_JITTER[((index % SHAPE_JITTER.length) + SHAPE_JITTER.length) % SHAPE_JITTER.length];
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

/** 极坐标转版图坐标；角度按 SVG 习惯：0° 指向右（东），顺时针增大。 */
function polar(radius, degrees) {
  const radians = (degrees * Math.PI) / 180;
  return {
    x: round1(BOARD.cx + radius * Math.cos(radians)),
    y: round1(BOARD.cy + radius * Math.sin(radians)),
  };
}

/**
 * 八个外围区域（DESIGN.md §2.1 / §7）。
 * 区域值依据规则书 p.4 版图解剖图：中央 2+、四个海藻区 4+、四个岩礁角区 5+
 * （page4.png 四个角区橙色胶囊实测均为 5+；页码与判读见 docs/rules-d1.md）。
 */
const ZONE_DEFS = [
  { id: 'kelp-n', kind: 'kelp', name: '海藻区·北', value: 4, angle: 270, span: 20, inner: 262, outer: 352, slot: 300, seed: 1 },
  { id: 'kelp-e', kind: 'kelp', name: '海藻区·东', value: 4, angle: 0, span: 20, inner: 262, outer: 352, slot: 300, seed: 3 },
  { id: 'kelp-s', kind: 'kelp', name: '海藻区·南', value: 4, angle: 90, span: 20, inner: 262, outer: 352, slot: 300, seed: 5 },
  { id: 'kelp-w', kind: 'kelp', name: '海藻区·西', value: 4, angle: 180, span: 20, inner: 262, outer: 352, slot: 300, seed: 7 },
  { id: 'rock-nw', kind: 'rocky', name: '岩礁区·西北', value: 5, angle: 225, span: 20, inner: 246, outer: 346, slot: 300, den: true, seed: 9 },
  { id: 'rock-ne', kind: 'rocky', name: '岩礁区·东北', value: 5, angle: 315, span: 20, inner: 246, outer: 346, slot: 300, den: true, seed: 11 },
  { id: 'rock-se', kind: 'rocky', name: '岩礁区·东南', value: 5, angle: 45, span: 20, inner: 246, outer: 346, slot: 300, den: true, seed: 13 },
  { id: 'rock-sw', kind: 'rocky', name: '岩礁区·西南', value: 5, angle: 135, span: 20, inner: 246, outer: 346, slot: 300, den: true, seed: 15 },
];

const CENTER_ZONE = { id: 'center', kind: 'center', name: '中央暴露区', value: 2, angle: null, seed: 0 };

const ZONE_ORDER = [CENTER_ZONE, ...ZONE_DEFS].map((zone) => zone.id);

/** 正交相邻（规则书 p.6：相邻只算正交，不算对角）。 */
const ZONE_NEIGHBORS = {
  center: ['kelp-n', 'kelp-e', 'kelp-s', 'kelp-w'],
  'kelp-n': ['center', 'rock-ne', 'rock-nw'],
  'kelp-e': ['center', 'rock-ne', 'rock-se'],
  'kelp-s': ['center', 'rock-se', 'rock-sw'],
  'kelp-w': ['center', 'rock-sw', 'rock-nw'],
  'rock-nw': ['kelp-w', 'kelp-n'],
  'rock-ne': ['kelp-n', 'kelp-e'],
  'rock-se': ['kelp-e', 'kelp-s'],
  'rock-sw': ['kelp-s', 'kelp-w'],
};

/** 中央区：不规则浅色海床，不是正圆。 */
function centerPolygon() {
  const radii = [150, 158, 143, 156, 148, 155, 141, 158, 146, 152, 144, 157];
  return radii.map((radius, index) => {
    const point = polar(radius, (360 / radii.length) * index + 8);
    return [point.x, point.y];
  });
}

/** 海藻叶片状内缘 / 岩礁断崖轮廓：外缘与内缘都带固定抖动。 */
function sectorPolygon(def) {
  const steps = 7;
  const outer = [];
  const inner = [];
  for (let step = 0; step < steps; step += 1) {
    const t = step / (steps - 1);
    const angle = def.angle - def.span + 2 * def.span * t;
    const wobble = jitter(def.seed + step);
    outer.push(polar(def.outer + wobble, angle));
    const innerAngle = angle + (step % 2 === 0 ? 2.5 : -2.5);
    inner.push(polar(def.inner - wobble, innerAngle));
  }
  const points = [...outer, ...inner.reverse()];
  return points.map((point) => [point.x, point.y]);
}

function zonePolygon(def) {
  if (def.id === 'center') return centerPolygon();
  return sectorPolygon(def);
}

function zoneGeometry(def) {
  const isCenter = def.id === 'center';
  const blockSpace = isCenter
    ? { x: BOARD.cx, y: BOARD.cy, width: 46, height: 58, radius: 8 }
    : { ...polar(def.slot, def.angle), width: 46, height: 58, radius: 8 };
  const valueLabel = isCenter
    ? { x: BOARD.cx, y: BOARD.cy - 62, width: 42, height: 24, radius: 12 }
    : { ...polar(def.slot + 46, def.angle), width: 42, height: 24, radius: 12 };
  const labelPoint = isCenter
    ? { x: BOARD.cx, y: BOARD.cy + 66 }
    : polar(def.slot - 36, def.angle);
  return {
    id: def.id,
    kind: def.kind,
    name: def.name,
    value: def.value,
    valueText: `${def.value}+`,
    den: Boolean(def.den),
    angle: def.angle,
    polygon: zonePolygon(def),
    blockSpace,
    valueLabel,
    labelPoint,
    neighbors: [...(ZONE_NEIGHBORS[def.id] || [])],
  };
}

const ZONE_GEOMETRY = [CENTER_ZONE, ...ZONE_DEFS].map(zoneGeometry);

const ZONE_GEOMETRY_BY_ID = Object.fromEntries(ZONE_GEOMETRY.map((zone) => [zone.id, zone]));

/**
 * 原 16 个水流格保留原 ID，另增加原图的 4 个外侧水流格：
 * NW den → north-west → north → north-east → NE den → east-north → east → east-south
 * → SE den → south-east → south → south-west → SW den → west-south → west → west-north。
 * 巢穴格落在序位 0 / 4 / 8 / 12。
 */
const CURRENT_NAMES = [
  'NW den',
  'north-west',
  'north',
  'north-east',
  'NE den',
  'east-north',
  'east',
  'east-south',
  'SE den',
  'south-east',
  'south',
  'south-west',
  'SW den',
  'west-south',
  'west',
  'west-north',
  'north-outer', 'east-outer', 'south-outer', 'west-outer',
];

/**
 * 每个水流格正交相邻的区域。规则书 p.4 / p.14：鲨鱼只能搜索/打击相邻区域；
 * 四正方向的水流格夹在中央区与海藻区之间，因此同时相邻中央区（2+ 容易搜索）。
 */
const CURRENT_ADJACENCY = [
  ['rock-nw'],
  ['rock-nw', 'kelp-n'],
  ['kelp-n', 'center'],
  ['kelp-n', 'rock-ne'],
  ['rock-ne'],
  ['rock-ne', 'kelp-e'],
  ['kelp-e', 'center'],
  ['kelp-e', 'rock-se'],
  ['rock-se'],
  ['rock-se', 'kelp-s'],
  ['kelp-s', 'center'],
  ['kelp-s', 'rock-sw'],
  ['rock-sw'],
  ['rock-sw', 'kelp-w'],
  ['kelp-w', 'center'],
  ['kelp-w', 'rock-nw'],
  ['kelp-n'], ['kelp-e'], ['kelp-s'], ['kelp-w'],
];

/** 巢穴所在水流格 → 岩礁区（规则书 p.4：巢穴位于岩礁区内侧的水流格）。 */
const DEN_ZONE_BY_INDEX = { 0: 'rock-nw', 4: 'rock-ne', 8: 'rock-se', 12: 'rock-sw' };

function currentSpaceGeometry(index) {
  const source=DAY_V15_SPACES[index];
  return {
    id: `cur-${index}`,
    index,
    name: CURRENT_NAMES[index],
    label: source.label,
    nodeId: source.nodeId,
    sourceX: source.x,
    sourceY: source.y,
    x: round1(source.x * 820 / 2906),
    y: round1(source.y * 820 / 3718),
    size: 22,
    adjacentZones: [...CURRENT_ADJACENCY[index]],
    denZoneId: DEN_ZONE_BY_INDEX[index] || null,
    denZoneName: DEN_ZONE_BY_INDEX[index] ? ZONE_GEOMETRY_BY_ID[DEN_ZONE_BY_INDEX[index]].name : null,
  };
}

const CURRENT_SPACE_GEOMETRY = DAY_V15_SPACES.map((_, index) => currentSpaceGeometry(index));

const DEN_SPACE_INDEXES = CURRENT_SPACE_GEOMETRY.filter((space) => space.denZoneId).map((space) => space.index);

/* ------------------------------------------------------------------ */
/* 组件数据（页码见 docs/rules-d1.md）                                  */
/* ------------------------------------------------------------------ */

const CONFRONTATION_COLORS = ['yellow', 'red', 'turquoise'];

const COLOR_NAMES = { yellow: '黄色', red: '红色', turquoise: '青绿' };

// 章鱼的三张对峙牌（牌面照片由用户提供，2026-11）：畏缩=青绿、战斗=红、脱逃=黄。
// 鲨鱼的三张「反制」牌是同色的对子，牌面文字写的就是「它可以取消的那个章鱼效果」。
// 用户裁定（2026-11-11）：打出同色 = 反制成功 = 章鱼的生存策略被取消 = 鲨鱼立即赢得整局，
// 所以反制效果不需要单独结算一步，它就是这个判定的解释文字。
const CONFRONTATION_STRATEGIES = {
  turquoise: {
    card: '畏缩', name: '牺牲触手', text: '交换章鱼和任意相邻方块。废弃本卡牌和对应的反制卡牌。',
    counter: { card: '反制畏缩', name: '击晕肢解', text: '阻止章鱼和相邻方块交换。' },
  },
  red: {
    card: '战斗', name: '扼制鲨鱼', text: '将鲨鱼移动到任意一个巢穴。废弃本卡牌和对应的反制卡牌。',
    counter: { card: '反制战斗', name: '死亡翻滚', text: '阻止章鱼将鲨鱼移动到一个巢穴。' },
  },
  yellow: {
    card: '脱逃', name: '墨汁遁逃', text: '隐藏章鱼。然后你可以将其和任意一个隐藏方块一同混洗（如可能）。废弃本卡牌和对应的反制卡牌。',
    counter: { card: '反制脱逃', name: '守住出口', text: '阻止章鱼隐藏并和任意隐藏方块一同混洗（如可能）。' },
  },
};

const TRAPS = {
  'hide-2': {
    id: 'hide-2',
    name: '隐藏 2 个方块',
    text: '章鱼立即隐藏至多 2 个方块；该陷阱方块不能被此效果隐藏（规则书 p.11）。',
  },
  'discard-1-current': {
    id: 'discard-1-current',
    name: '弃 1 个水流',
    text: '章鱼移除 1 个水流骰，放回鲨鱼骰袋（规则书 p.11）。',
  },
  'discard-2-currents': {
    id: 'discard-2-currents',
    name: '弃至多 2 个水流',
    text: '章鱼移除至多 2 个水流骰，放回鲨鱼骰袋（规则书 p.11）。',
  },
  'move-shark-to-den': {
    id: 'move-shark-to-den',
    name: '鲨鱼回巢',
    text: '章鱼把鲨鱼移到任一空闲巢穴水流格，朝向中央（规则书 p.11）。',
  },
};

const FOODS = {
  'red-rock-crab': {
    id: 'red-rock-crab',
    name: '红岩蟹',
    effect: 'increase-hand-size',
    text: '手牌上限变为 5，并立即补至手牌上限（规则书 p.11）。',
  },
  'cape-rock-lobster': {
    id: 'cape-rock-lobster',
    name: '开普岩龙虾',
    effect: 'hide-all',
    text: '立即隐藏所有已揭示方块（规则书 p.11）。',
  },
  'sea-snail': {
    id: 'sea-snail',
    name: '海螺',
    effect: 'recall-card',
    text: '从抽牌堆和/或弃牌堆搜索 1 张指定卡加入手牌，抽牌堆需洗牌（规则书 p.11）。',
  },
  'south-african-abalone': {
    id: 'south-african-abalone',
    name: '南非鲍',
    effect: 'learn-3',
    text: '免费学习至多 3 项；卡牌进弃牌堆，方块须与已揭示方块交换（规则书 p.11）。',
  },
};

/**
 * 历史机制描述，仅用于既有构造夹具与已匹配实物的交换/食物机制。
 * 自然牌库只来自CARD_CATALOG实体；真实费用、牌文与支持范围由cardDef/runtimeSupport读取。
 * Hide不是隐藏伪装；Sharp Senses的旧夹具不是实物敏锐感官的运行时支持。
 */
const CARDS = {
  hide: {
    id: 'hide',
    name: 'Hide',
    category: 'hide',
    cost: 0,
    starter: true,
    effect: { type: 'hide' },
    text: '隐藏 1 个已揭示方块（规则书 p.8）。',
  },
  'fast-learning': {
    id: 'fast-learning',
    name: 'Fast Learning',
    category: 'learn',
    cost: 0,
    starter: true,
    effect: { type: 'learn', amount: 2 },
    text: '免费学习 2 项（规则书 p.9）。',
  },
  'sharp-senses': {
    id: 'sharp-senses',
    name: 'Sharp Senses',
    category: 'learn',
    cost: 1,
    effect: { type: 'learn', amount: 2, eatLimit: 1 },
    text: '学习 2 项；每回合至多学习 1 张 Eat 卡（规则书 p.9）。',
  },
  'nimble-dodge': {
    id: 'nimble-dodge',
    name: 'Nimble Dodge',
    category: 'move',
    cost: 1,
    effect: { type: 'swap', pairs: 1 },
    text: '交换 1 对正交相邻方块，各自保持隐藏/揭示状态（规则书 p.8）。',
  },
  'eat-red-rock-crab': {
    id: 'eat-red-rock-crab',
    name: 'Eat: Red Rock Crab',
    category: 'eat',
    cost: 0,
    food: 'red-rock-crab',
    effect: { type: 'eat' },
    text: '章鱼须与同名食物方块正交相邻（规则书 p.9）。',
  },
  'eat-cape-rock-lobster': {
    id: 'eat-cape-rock-lobster',
    name: 'Eat: Cape Rock Lobster',
    category: 'eat',
    cost: 0,
    food: 'cape-rock-lobster',
    effect: { type: 'eat' },
    text: '章鱼须与同名食物方块正交相邻（规则书 p.9）。',
  },
  'eat-sea-snail': {
    id: 'eat-sea-snail',
    name: 'Eat: Sea Snail',
    category: 'eat',
    cost: 0,
    food: 'sea-snail',
    effect: { type: 'eat' },
    text: '章鱼须与同名食物方块正交相邻（规则书 p.9）。',
  },
  'eat-south-african-abalone': {
    id: 'eat-south-african-abalone',
    name: 'Eat: South African Abalone',
    category: 'eat',
    cost: 0,
    food: 'south-african-abalone',
    effect: { type: 'eat' },
    text: '章鱼须与同名食物方块正交相邻（规则书 p.9）。',
  },
};

const GROWTH_TILES = [
  { index: 0, ability: 'reroll-1', text: '每回合可重掷 1 颗骰。' },
  { index: 1, ability: 'energy-bonus', text: '花费储存能量且点数为 1-5 时，获得 5 点额外能量。' },
  { index: 2, ability: 'reroll-1', text: '每回合可额外重掷 1 次。' },
  { index: 3, ability: 'draw-1', text: '每回合可额外抽取 1 颗骰。' },
];

// kelp13.txt:42 组件为 15 蓝/10 黄/10 红标准六面骰；175-181 只规定初始袋构成，
// 全文没有颜色专属面值。旧原型把蓝骰当 1-3 是残留，必须按 1-6 结算。
const DIE_FACES = { current: 6, search: 6, strike: 6 };

/**
 * 储能区实体为 3 个骰位。
 * 依据：规则书 v1.3 第 4 页棋盘图（储能区为鲨鱼牌区旁竖排 3 个方格）；
 * 第 16 页 “3 颗必须购买 / 全部骰位填满却买不起则全部回袋” 也以 3 为满位。
 * FAQ（kelp13.txt:1057-1059）另规定放不下的骰由玩家选择，其余回袋。
 */
const ENERGY_SLOTS = 3;

/** 成长板 2：有至少 1 颗储能骰、且点数为 1–5 时，本次花费获得 5 点额外能量。 */
const ENERGY_BONUS_PIPS = 5;

const DIE_COLOR_NAMES = { current: '蓝色水流骰', search: '黄色搜索骰', strike: '红色打击骰' };

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function mulberryStep(state) {
  const next = (state + 0x6d2b79f5) >>> 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { state: next, value: ((t ^ (t >>> 14)) >>> 0) / 4294967296 };
}

function makeRandom(initial) {
  let rng = initial >>> 0;
  return {
    int(max) {
      const step = mulberryStep(rng);
      rng = step.state;
      return Math.floor(step.value * max);
    },
    nextValue() {
      const step = mulberryStep(rng);
      rng = step.state;
      return step.value;
    },
    get state() {
      return rng >>> 0;
    },
  };
}

function shuffleInPlace(list, random) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = random.int(i + 1);
    const tmp = list[i];
    list[i] = list[j];
    list[j] = tmp;
  }
  return list;
}

function isUint32(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function blockLabel(block) {
  if (!block) return '空';
  if (block.type === 'octopus') return '章鱼';
  if (block.type === 'food') return `食物·${FOODS[block.subtype].name}`;
  if (block.type === 'trap') return `陷阱·${TRAPS[block.subtype].name}`;
  if (block.type === 'double-shell') return '双壳';
  return '贝壳';
}

function findZone(s, zoneId) {
  return s.zones.find((zone) => zone.id === zoneId) || null;
}

function blockAtZone(s, zoneId) {
  const zone = findZone(s, zoneId);
  if (!zone || !zone.blockId) return null;
  return s.blocks[zone.blockId] || null;
}

function blockByType(s, type, subtype) {
  return Object.values(s.blocks).find(
    (block) => block.type === type && (subtype === undefined || block.subtype === subtype),
  );
}

function findFoodBlock(s, subtype, locations) {
  return Object.values(s.blocks).find(
    (block) => block.type === 'food'
      && block.subtype === subtype
      && locations.includes(block.location),
  ) || null;
}

function cardByUid(list, uid) {
  return list.find((card) => card.uid === uid) || null;
}

function cardDef(entry) {
  if (entry.physicalId) {
    const face = CARD_CATALOG.find(c => c.physicalId === entry.physicalId && c.faction === 'octopus');
    if (!face) return null;
    const existing = CARDS[face.mechanismId];
    return { ...existing, id: face.mechanismId || face.physicalId, name: face.name,
      category: face.starter ? (existing?.category??'starter') : face.pile,
      cost: face.revealCost.type === 'printed' ? face.revealCost.value : null,
      effect: face.effect, text: face.text };
  }
  return CARDS[entry.cardId];
}

// 目录没有已核实源码 mechanismId 的鲨鱼牌，运行时使用独立内部机制名；
// 不修改 card-catalog 的静态证据字段。
const SHARK_RUNTIME_MECHANISMS = {
  'shark-S1-4':'none', 'shark-S1-6':'ruthless', 'shark-S2-2':'fraud',
  'shark-S3-3':'hostile', 'shark-S3-4':'cunning', 'shark-S3-5':'adventure',
  'shark-S4-1':'ruthless',
};
function sharkMechanism(face) {
  return face.mechanismId ?? SHARK_RUNTIME_MECHANISMS[face.physicalId] ?? 'none';
}
function makeSharkCard(face) {
  return {
    id:face.physicalId, physicalId:face.physicalId, uid:face.physicalId,
    cardId:sharkMechanism(face), name:face.name, cost:face.energyCost.value,
    dice:[...face.grantedDice.colors], effect:clone(face.effect),
    text:face.text, timing:clone(face.printedTiming), dataStatus:'catalog',
    used:false,
  };
}

function runtimeSupport(entry) {
  if (!entry.physicalId) return 'legacy-fixture';
  if (entry.physicalId === 'octopus-O1-5') return 'b1-complete';
  if (['octopus-O1-1','octopus-O1-8'].includes(entry.physicalId)) return 'b3-complete';
  if (['octopus-O3-5','octopus-O3-6','octopus-O3-7','octopus-O3-8'].includes(entry.physicalId)) return 'b4-complete';
  if (['octopus-O2-1','octopus-O2-2','octopus-O2-4'].includes(entry.physicalId)) return 'b5-implemented';
  if (entry.physicalId === 'octopus-O2-3') return 'b6-implemented';
  if (['octopus-O2-6','octopus-O2-5','octopus-O2-8','octopus-O3-2','octopus-O3-3','octopus-O3-4','octopus-O2-7','octopus-O3-1'].includes(entry.physicalId)) return 'complete-local';
  if (['octopus-O1-2','octopus-O1-3','octopus-O1-4','octopus-O1-6','octopus-O1-7'].includes(entry.physicalId)) return 'b2-complete';
  const mechanismId=CARD_CATALOG.find(c=>c.physicalId===entry.physicalId)?.mechanismId;
  if (['nimble-dodge','eat-red-rock-crab','eat-cape-rock-lobster','eat-sea-snail','eat-south-african-abalone'].includes(mechanismId)) return 'existing-mechanism';
  return 'not-implemented';
}

function removeFromHand(s, uid) {
  const index = s.octopus.hand.findIndex((card) => card.uid === uid);
  if (index < 0) return null;
  return s.octopus.hand.splice(index, 1)[0];
}

function reserveBlockIds(s) {
  return s.reserve.filter((id) => s.blocks[id]);
}

function learnableReserveBlockIds(s) {
  return reserveBlockIds(s).filter((id) => s.blocks[id]?.type !== 'food');
}

function drawCards(s, count, random, events) {
  let drawn = 0;
  for (let i = 0; i < count; i += 1) {
    if (s.octopus.draw.length === 0) {
      if (s.octopus.discard.length === 0) break;
      s.octopus.draw = shuffleInPlace(s.octopus.discard.splice(0), random);
      events.push({ type: 'DISCARD_RESHUFFLED', message: '弃牌堆洗回抽牌堆。' });
    }
    s.octopus.hand.push(s.octopus.draw.shift());
    drawn += 1;
  }
  if (drawn > 0) {
    events.push({ type: 'CARDS_DRAWN', count: drawn, message: `章鱼抽 ${drawn} 张牌。` });
  }
  return drawn;
}

function drawUpToHandSize(s, random, events) {
  const missing = s.octopus.handSize - s.octopus.hand.length;
  if (missing <= 0) return 0;
  return drawCards(s, missing, random, events);
}

function addGrowthDie(s, die, events, source) {
  const value = die.value;
  const tile = s.shark.growth.find((item) => item.filled < 3 && !item.active);
  if (!tile) {
    s.shark.bag.push(die);
    events.push({
      type: 'GROWTH_DIE_TO_BAG',
      value,
      message: `${source}骰 ${value} 直接回骰袋（成长轨已全满）。`,
    });
    return;
  }
  tile.dice.push(die);
  tile.filled = tile.dice.length;
  events.push({
    type: 'GROWTH_DIE_PLACED',
    tile: tile.index,
    value,
    filled: tile.filled,
    message: `${source}骰 ${value} 放到成长轨第 ${tile.index + 1} 格（${tile.filled}/3）。`,
  });
  if (tile.filled === 3) {
    tile.active = true;
    s.shark.bag.push(...tile.dice.splice(0));
    tile.filled = 0;
    events.push({
      type: 'GROWTH_TILE_FLIPPED',
      tile: tile.index,
      ability: tile.ability,
      message: `成长轨第 ${tile.index + 1} 格翻面：${tile.text}`,
    });
  }
}

function placeHungerDie(s, die, events) {
  const value = die.value;
  s.shark.hunger.push(die);
  events.push({
    type: 'HUNGER_ADDED',
    value,
    count: s.shark.hunger.length,
    message: `饥饿轨放入骰 ${value}（${s.shark.hunger.length}/7）。`,
  });
  if (s.shark.hunger.length >= 7) {
    endGame(s, 'octopus', 'exhausted', events);
    return true;
  }
  return false;
}

function reasonText(reason) {
  if (reason === 'four-food') return '吃掉第 4 个食物';
  if (reason === 'exhausted') return '鲨鱼第 7 颗饥饿骰';
  if (reason === 'confrontation') return '对峙成功';
  return reason;
}

function endGame(s, winner, reason, events) {
  s.phase = 'gameover';
  s.winner = winner;
  s.endReason = reason;
  if (!s.confrontation?.lastResult) s.confrontation = null;
  s.pendingTrap = null;
  s.pendingFraud = null;
  s.octopus.actionsRemaining = 0;
  events.push({
    type: 'GAME_OVER',
    winner,
    reason,
    message: `对局结束：${winner === 'octopus' ? '章鱼' : '鲨鱼'}胜利（${reasonText(reason)}）。`,
  });
}

function isLastMatchingConfrontationPair(s) {
  const rem = s.confrontation?.remaining;
  return Boolean(
    rem
      && Array.isArray(rem.octopus)
      && Array.isArray(rem.shark)
      && rem.octopus.length === 1
      && rem.shark.length === 1
      && rem.octopus[0] === rem.shark[0],
  );
}

function hasReturnableStoredStrikeDie(s) {
  if (!s.shark.storedEnergy.some((d) => d.color === 'strike')) return false;
  if (s.phase === 'shark-energy' && s.shark.energySpent > 0) return false;
  if (s.shark.market.some((card) => !sharkCardPurchasable(card))) return true;
  const paidBuyable = s.shark.market.filter((card) => sharkCardBuyable(s, card) && card.cost > 0);
  if (paidBuyable.length === 0) return true;
  const minPaidCost = Math.min(...paidBuyable.map((card) => card.cost));
  const currentBudget = s.phase === 'shark-energy'
    ? energyBudget(s)
    : storedEnergyTotal(s) + energyBonusFor(s);
  if (s.shark.storedEnergy.length >= ENERGY_SLOTS) return currentBudget < minPaidCost;
  const slotsLeft = ENERGY_SLOTS - s.shark.storedEnergy.length;
  const minFutureTotal = storedEnergyTotal(s) + slotsLeft;
  const maxFutureTotal = storedEnergyTotal(s) + 6 * slotsLeft;
  let minFutureBudget = minFutureTotal
    + (s.shark.growth?.[1]?.active && minFutureTotal <= 5 ? ENERGY_BONUS_PIPS : 0);
  if (s.shark.growth?.[1]?.active && minFutureTotal <= 6 && maxFutureTotal >= 6) {
    minFutureBudget = Math.min(minFutureBudget, 6);
  }
  return minFutureBudget < minPaidCost;
}

function isSharkNoStrikeDieHopeless(s) {
  if (s.phase === 'gameover' || s.shark.hunger.length !== 6) return false;
  if (s.shark.bag.some((d) => d.color === 'strike')) return false;
  if (s.shark.pool.some((d) => d.color === 'strike')) return false;
  if ((s.shark.drawnDice ?? []).some((d) => d.color === 'strike')) return false;
  if ((s.stagedActions ?? []).some((a) => a.die?.color === 'strike')) return false;
  if (s.confrontation?.die?.color === 'strike') return false;
  if (s.shark.cards.some((c) => c.savedDie?.color === 'strike')) return false;
  if (s.shark.growth.some((t) => t.dice.some((d) => d.color === 'strike'))) return false;
  if ((s.pendingGrowth ?? []).some((g) => g.die?.color === 'strike')) return false;
  if (hasReturnableStoredStrikeDie(s)) return false;
  if (s.shark.supply.some((d) => d.color === 'strike')
      && s.shark.market.some((c) => sharkCardPurchasable(c) && c.cost === 0 && c.dice.includes('strike'))) return false;
  if (s.shark.pendingAdventure && s.shark.pendingAdventure.card?.dice?.includes('strike')
      && s.shark.supply.some((d) => d.color === 'strike')) return false;
  if (s.shark.cards.some((c) => c.cardId === 'adventure' && !c.used)
      && s.shark.deck.length > 0
      && s.shark.supply.some((d) => d.color === 'strike')) return false;
  return true;
}

function checkNoStrikeDieHopeless(s, events) {
  if (!isSharkNoStrikeDieHopeless(s)) return false;
  events.push({
    type: 'NO_STRIKE_DIE_HOPELESS',
    message: '饥饿轨已 6/7 且鲨鱼全区域无红骰、亦无免加饥饿获取红骰路径：鲨鱼陷入绝境。',
  });
  endGame(s, 'octopus', 'exhausted', events);
  return true;
}

function startSharkTurn(s, events) {
  s.activeRole = 'shark';
  s.phase = 'shark-draw';
  s.shark.pool = [];
  s.stagedActions = [];
  s.actionPlacementClosed = false;
  s.shark.rerollsUsed = 0;
  s.turn += 1;
  events.push({ type: 'TURN_STARTED', role: 'shark', turn: s.turn, message: `第 ${s.turn} 回合：鲨鱼行动。` });
}

function startOctopusTurn(s, events) {
  s.activeRole = 'octopus';
  s.phase = 'octopus';
  s.octopus.actionsRemaining = 2;
  s.octopus.eatLearnedThisTurn = 0;
  s.octopus.played = [];
  s.turn += 1;
  events.push({ type: 'TURN_STARTED', role: 'octopus', turn: s.turn, message: `第 ${s.turn} 回合：章鱼行动（2 个行动）。` });
}

function guardPhase(s, phases) {
  if (!phases.includes(s.phase)) {
    return `当前阶段（${s.phase}）不能执行该命令`;
  }
  return null;
}

// Only recognized command names may cross the public event boundary.
export const PUBLIC_COMMAND_TYPES = new Set([
  'SETUP_SHARK_DEN', 'SETUP_PLACE_BLOCK', 'SETUP_AUTO_PLACE_BLOCKS',
  'START_SNAIL_SEARCH', 'SELECT_SNAIL_CARD', 'OCTOPUS_DRAW', 'OCTOPUS_PLAY_CARD',
  'OCTOPUS_DISCARD_HIDE', 'USE_FOOD_EFFECT', 'END_OCTOPUS_TURN',
  'CONTINUE_LEARNING', 'END_LEARNING', 'RESOLVE_LEARNING_TOPDECK', 'RESOLVE_CARD_EFFECT',
  'SHUFFLE_DRAW', 'SHUFFLE_PLACE',
  'DRAW_AND_ROLL', 'RECYCLE_CURRENT', 'ROLL_DRAWN_DICE', 'SHARK_REACTIVE', 'REROLL',
  'SHARK_VIGILANT', 'SHARK_VIGILANT_STORE_ENERGY', 'SHARK_AGILE', 'SHARK_DARING',
  'SHARK_HUNGRY', 'SHARK_RELENTLESS', 'SHARK_OBSERVANT', 'SHARK_SKIP_OBSERVANT',
  'SHARK_FRAUD', 'SHARK_SKIP_FRAUD', 'SHARK_HOSTILE',
  'SHARK_ADVENTURE', 'SHARK_ADVENTURE_GAIN', 'SHARK_ADVENTURE_KEEP',
  'SHARK_CUNNING', 'SHARK_RUTHLESS', 'PLACE_CURRENT', 'MOVE', 'SEARCH', 'STRIKE',
  'END_ACTION_PLACEMENT', 'REVEAL_ACTION', 'END_SHARK_TURN', 'STORE_ENERGY_DICE',
  'SHARK_BUY_CARD', 'SHARK_REFRESH_CARD', 'END_SHARK_ENERGY', 'RESOLVE_TRAP',
  'CONFRONTATION_CHOICE', 'CONFRONTATION_SKIP_STRATEGY', 'CONFRONTATION_STRATEGY',
]);

function reject(state, command, reason) {
  const commandType = PUBLIC_COMMAND_TYPES.has(command?.type) ? command.type : null;
  return {
    state: clone(state),
    events: [{ type: 'COMMAND_REJECTED', commandType, reason, message: `命令被拒绝：${reason}` }],
  };
}

/* ------------------------------------------------------------------ */
/* createGame                                                          */
/* ------------------------------------------------------------------ */

export function createGame(seed) {
  if (!isUint32(seed)) throw new TypeError('createGame(seed) 需要 uint32');

  const random = makeRandom(seed);

  // 9 个区域（中央 + 4 海藻 + 4 岩礁），每区一个方块位。
  const zones = ZONE_GEOMETRY.map((zone) => ({
    id: zone.id,
    kind: zone.kind,
    name: zone.name,
    value: zone.value,
    den: zone.den,
    blockId: null,
  }));

  const blocks = {};
  const addBlock = (spec, location, visibility) => {
    blocks[spec.id] = {
      id: spec.id,
      type: spec.type,
      subtype: spec.subtype || null,
      zoneId: location === 'zone' ? spec.zoneId : null,
      location,
      visibility,
      used: false,
    };
    return blocks[spec.id];
  };

  // 骰袋：7 蓝水流、3 黄搜索、1 红打击（规则书 p.5 Setup）。
  const bag = [];
  const dieColors = [
    ...Array.from({ length: 7 }, () => 'current'),
    ...Array.from({ length: 3 }, () => 'search'),
    ...Array.from({ length: 1 }, () => 'strike'),
  ];
  dieColors.forEach((color, index) => {
    bag.push({ id: `die-${index + 1}`, color, value: null });
  });
  shuffleInPlace(bag, random);

  // 陷阱 4 种：1 个入袋、3 个放板边（规则书 p.5 Setup、p.11）。
  const trapTypes = shuffleInPlace(Object.keys(TRAPS), random);
  const bagTrapType = trapTypes[0];
  const asideTrapTypes = trapTypes.slice(1);

  // 入袋 9 块：1 章鱼、1 陷阱、7 贝壳（规则书 p.5）。
  const bagBlocks = shuffleInPlace(
    [
      { id: 'blk-octopus', type: 'octopus' },
      { id: 'blk-trap-bag', type: 'trap', subtype: bagTrapType },
      ...Array.from({ length: 7 }, (_, index) => ({ id: `blk-shell-${index + 1}`, type: 'shell' })),
    ],
    random,
  );

  // 起始 9 枚方块先保留在 setup-bag 中，由鲨鱼在并行开局阶段盲摆至 9 个方块位（位置/洗牌序不泄露给鲨鱼）。
  zones.forEach((zone) => {
    zone.blockId = null;
  });
  bagBlocks.forEach((spec) => {
    spec.zoneId = null;
    addBlock(spec, 'setup-bag', 'hidden');
  });

  // 实物实体：8起始 + 四市场各4；uid兼容交互键，值始终为physicalId。
  const entities = CARD_CATALOG.filter(c => c.faction === 'octopus');
  const makeCard = face => ({uid:face.physicalId, physicalId:face.physicalId, cardId:face.mechanismId || face.physicalId});
  const fastLearning = makeCard(entities.find(c => c.physicalId === 'octopus-O1-5'));
  const starterDraw = shuffleInPlace(entities.filter(c => c.starter && c.physicalId !== fastLearning.physicalId).map(makeCard), random);
  const marketPile = pile => shuffleInPlace(entities.filter(c => c.pile === pile).map(makeCard), random);
  const hidePile = marketPile('hide');
  const learnPile = marketPile('learn');
  const movePile = marketPile('move');
  const eatPile = marketPile('eat');

  const supplyColors = [
    ...Array.from({length:8},()=> 'current'),
    ...Array.from({length:7},()=> 'search'),
    ...Array.from({length:9},()=> 'strike'),
  ];
  const supply = supplyColors.map((color,index) => ({id:`die-${12+index}`,color,value:null}));
  const sharkEntities = CARD_CATALOG.filter(c=>c.faction==='shark').map(makeSharkCard);

  const eatTopCard = eatPile[0];
  const eatTopFood = cardDef(eatTopCard).food;

  // 板边：3 食物 + 1 贝壳 + 1 双壳 + 3 陷阱；第 4 个食物压在 Eat 牌堆顶（规则书 p.5）。
  const reserve = [];
  Object.keys(FOODS).forEach((food) => {
    const id = `blk-food-${food}`;
    if (food === eatTopFood) {
      addBlock({ id, type: 'food', subtype: food }, 'eat-pile', 'revealed');
      return;
    }
    addBlock({ id, type: 'food', subtype: food }, 'reserve', 'revealed');
    reserve.push(id);
  });

  addBlock({ id: 'blk-shell-aside', type: 'shell' }, 'reserve', 'revealed');
  reserve.push('blk-shell-aside');
  addBlock({ id: 'blk-double-shell', type: 'double-shell' }, 'reserve', 'revealed');
  reserve.push('blk-double-shell');

  asideTrapTypes.forEach((trapType, index) => {
    const id = `blk-trap-aside-${index + 1}`;
    addBlock({ id, type: 'trap', subtype: trapType }, 'reserve', 'revealed');
    reserve.push(id);
  });

  const state = {
    version: VERSION,
    seed: seed >>> 0,
    rng: random.state,
    turn: 0,
    activeRole: 'octopus',
    phase: 'setup',
    pendingSetup: {
      denChosen: false,
      blockBag: bagBlocks.map((spec) => spec.id),
    },
    winner: null,
    endReason: null,
    zones,
    blocks,
    reserve,
    foodTrack: [],
    currentSpaces: Array.from({ length: CURRENT_SPACE_GEOMETRY.length }, (_, index) => ({
      id: `cur-${index}`,
      index,
      value: null,
      die: null,
    })),
    octopus: {
      hand: [fastLearning],
      draw: starterDraw,
      discard: [],
      trash: [],
      played: [],
      handSize: 4,
      actionsRemaining: 0,
      eatLearnedThisTurn: 0,
      market: { move: movePile, hide: hidePile, learn: learnPile, eat: eatPile },
      eatPileFoodId: `blk-food-${eatTopFood}`,
      usedFoodEffects: [],
    },
    shark: {
      bag,
      supply,
      pool: [],
      storedEnergy: [],
      market: [],
      deck: [],
      cards: [],
      discard: [],
      pendingAdventure: null,
      marketDataComplete: false,
      energySpent: 0,
      energyPurchased: 0,
      marketRefreshUsed: false,
      marketRefreshMustBuy: false,
      hunger: [],
      growth: GROWTH_TILES.map((tile) => ({
        index: tile.index,
        ability: tile.ability,
        text: tile.text,
        filled: 0,
        dice: [],
        active: false,
      })),
      position: { space: null, facing: null, incoming: null },
      rerollsUsed: 0,
    },
    confrontation: {active:false,round:1,remaining:{octopus:['yellow','red','turquoise'],shark:['yellow','red','turquoise']},chosen:{octopus:null,shark:null},lastResult:null,pendingStrategy:null},
    pendingTrap: null,
    pendingFraud: null,
    stagedActions: [],
    pendingGrowth: [],
    actionPlacementClosed: false,
    history: [],
  };

  // 开局手牌：Fast Learning + 3 张起始牌（规则书 p.5）。
  drawCards(state, 3, random, []);
  // 23张鲨鱼实体洗牌：4张市场、19张牌库（规则书 p.5 setup）。
  const shuffledShark = shuffleInPlace(sharkEntities.slice(), random);
  state.shark.market = shuffledShark.slice(0, 4);
  state.shark.deck = shuffledShark.slice(4);
  state.shark.marketDataComplete = true;
  state.rng = random.state;
  return state;
}

/* ------------------------------------------------------------------ */
/* 命令结算                                                            */
/* ------------------------------------------------------------------ */

// Role is a command consistency check, not caller authentication. Legacy commands
// omit it; interruption decisions have their own role-specific validation.
const OCTOPUS_ROLE_COMMANDS = new Set([
  'SETUP_SHARK_DEN',
  'OCTOPUS_DRAW', 'OCTOPUS_PLAY_CARD', 'OCTOPUS_DISCARD_HIDE', 'USE_FOOD_EFFECT', 'END_OCTOPUS_TURN', 'START_SNAIL_SEARCH', 'SELECT_SNAIL_CARD', 'CONTINUE_LEARNING', 'END_LEARNING',
]);
const SHARK_ROLE_COMMANDS = new Set([
  'SETUP_PLACE_BLOCK', 'SETUP_AUTO_PLACE_BLOCKS',
  'DRAW_AND_ROLL', 'RECYCLE_CURRENT', 'ROLL_DRAWN_DICE', 'REROLL',
  'SHARK_VIGILANT_STORE_ENERGY', 'SHARK_FRAUD', 'SHARK_SKIP_FRAUD', 'SHARK_HOSTILE',
  'SHARK_AGILE', 'SHARK_DARING', 'SHARK_HUNGRY', 'SHARK_RELENTLESS', 'SHARK_CUNNING',
  'SHARK_ADVENTURE', 'SHARK_ADVENTURE_GAIN', 'SHARK_ADVENTURE_KEEP',
  'MOVE', 'END_SHARK_TURN', 'STORE_ENERGY_DICE', 'SHARK_BUY_CARD',
  'SHARK_REFRESH_CARD', 'END_SHARK_ENERGY', 'SHARK_RUTHLESS',
]);

export function applyCommand(state, cmd) {
  if (!state || state.version !== VERSION) return reject(state, cmd, '旧版存档与当前版图不兼容');
  if (!cmd || typeof cmd !== 'object' || typeof cmd.type !== 'string') {
    return reject(state, cmd, '命令缺少 type');
  }
  if (state.phase === 'gameover') {
    return reject(state, cmd, '对局已结束');
  }
  if (OCTOPUS_ROLE_COMMANDS.has(cmd.type) && cmd.role !== undefined && cmd.role !== 'octopus') {
    return reject(state, cmd, '只有章鱼可以执行此命令');
  }
  if (SHARK_ROLE_COMMANDS.has(cmd.type) && cmd.role !== undefined && cmd.role !== 'shark') {
    return reject(state, cmd, '只有鲨鱼可以执行此命令');
  }

  if (state.phase === 'setup' && !['SETUP_SHARK_DEN', 'SETUP_PLACE_BLOCK', 'SETUP_AUTO_PLACE_BLOCKS'].includes(cmd.type)) {
    return reject(state, cmd, '必须先完成开局布置');
  }
  if (state.phase === 'octopus-search' && cmd.type !== 'SELECT_SNAIL_CARD') return reject(state, cmd, '必须先完成海螺搜索');
  if (cmd.type === 'RESOLVE_LEARNING_TOPDECK' && cmd.role !== undefined && cmd.role !== 'octopus') return reject(state, cmd, '只有章鱼可以执行此命令');
  if(cmd.type==='RESOLVE_CARD_EFFECT'&&cmd.role!==undefined&&cmd.role!=='octopus')return reject(state,cmd,'只有章鱼可以执行牌效后续');
  if(state.pendingShuffle&&!['SHUFFLE_DRAW','SHUFFLE_PLACE'].includes(cmd.type))return reject(state,cmd,'必须先完成混洗');
  if(state.pendingCardEffect&&cmd.type!=='RESOLVE_CARD_EFFECT')return reject(state,cmd,'必须先完成当前牌效后续');
  if(state.pendingFraud&&!['SHARK_FRAUD','SHARK_SKIP_FRAUD'].includes(cmd.type))return reject(state,cmd,'必须先决定是否使用欺诈');
  if(state.shark?.pendingAdventure&&!['SHARK_ADVENTURE_GAIN','SHARK_ADVENTURE_KEEP'].includes(cmd.type))return reject(state,cmd,'必须先完成冒险选择');
  if (state.pendingLearning && !['CONTINUE_LEARNING','END_LEARNING','RESOLVE_LEARNING_TOPDECK'].includes(cmd.type)) return reject(state, cmd, '必须先完成学习');

  const rngBefore = state.rng >>> 0;
  const random = makeRandom(state.rng);
  const next = clone(state);
  const events = [];

  let failure = null;
  try {
    failure = dispatch(next, cmd, events, random);
  } catch (error) {
    // 内部异常不是规则拒绝：必须冒泡，让测试/调用方看到真实堆栈，不能伪装成 COMMAND_REJECTED。
    throw new Error(`内部结算异常：${cmd.type}：${error?.message ?? error}`, { cause: error });
  }
  if (failure) {
    return reject(state, cmd, failure);
  }

  next.rng = random.state >>> 0;
  next.history.push({
    turn: next.turn,
    role: cmd.type === 'SETUP_SHARK_DEN'
      ? 'octopus'
      : (['SETUP_PLACE_BLOCK', 'SETUP_AUTO_PLACE_BLOCKS'].includes(cmd.type)
        ? 'shark'
        : (['RESOLVE_TRAP', 'CONFRONTATION_CHOICE', 'CONFRONTATION_SKIP_STRATEGY', 'CONFRONTATION_STRATEGY','SHUFFLE_DRAW','SHUFFLE_PLACE'].includes(cmd.type) ? cmd.role : state.activeRole)),
    phase: state.phase,
    command: clone(cmd),
    events: events.map((event) => event.type),
    rngBefore,
    rngAfter: next.rng,
  });
  return { state: next, events };
}

function maybeFinishSetup(s, events) {
  if (s.pendingSetup?.denChosen && s.pendingSetup.blockBag.length === 0) {
    s.pendingSetup = null;
    startOctopusTurn(s, events);
  }
}

function setupSharkDen(s, cmd, events) {
  const guard = guardPhase(s, ['setup']);
  if (guard) return guard;
  if (cmd.role !== undefined && cmd.role !== 'octopus') return '只有章鱼可以在开局放置鲨鱼';
  if (!s.pendingSetup || s.pendingSetup.denChosen) return '已经选择过鲨鱼巢穴';
  const space = s.currentSpaces.find((item) => item.id === cmd.spaceId);
  if (!space || !CURRENT_SPACE_GEOMETRY[space.index].denZoneId) return '只能选择 4 个巢穴之一放置鲨鱼';
  s.shark.position = { space: space.index, facing: 'center', incoming: null };
  s.pendingSetup.denChosen = true;
  events.push({
    type: 'SHARK_DEN_SELECTED',
    spaceId: space.id,
    to: space.index,
    message: `开局布置：章鱼将鲨鱼置于巢穴 ${CURRENT_SPACE_GEOMETRY[space.index].denZoneName}（${space.id}），朝向中央。`,
  });
  maybeFinishSetup(s, events);
  return null;
}

function setupPlaceBlock(s, cmd, events) {
  const guard = guardPhase(s, ['setup']);
  if (guard) return guard;
  if (cmd.role !== undefined && cmd.role !== 'shark') return '只有鲨鱼可以在开局盲摆方块';
  if (!s.pendingSetup || s.pendingSetup.blockBag.length === 0) return '所有起始方块已摆放完毕';
  const zone = findZone(s, cmd.zoneId);
  if (!zone) return '未知区域';
  if (zone.blockId !== null) return '该区域已有方块';
  const blockId = s.pendingSetup.blockBag.shift();
  const block = s.blocks[blockId];
  block.location = 'zone';
  block.zoneId = zone.id;
  block.visibility = 'hidden';
  zone.blockId = blockId;
  events.push({
    type: 'SETUP_BLOCK_PLACED',
    zoneId: zone.id,
    remaining: s.pendingSetup.blockBag.length,
    message: `开局布置：鲨鱼将 1 枚暗置方块盲摆至 ${zone.id}（余 ${s.pendingSetup.blockBag.length} 枚）。`,
  });
  maybeFinishSetup(s, events);
  return null;
}

function setupAutoPlaceBlocks(s, cmd, events) {
  const guard = guardPhase(s, ['setup']);
  if (guard) return guard;
  if (cmd.role !== undefined && cmd.role !== 'shark') return '只有鲨鱼可以在开局盲摆方块';
  if (!s.pendingSetup || s.pendingSetup.blockBag.length === 0) return '所有起始方块已摆放完毕';
  const emptyZones = s.zones.filter((zone) => zone.blockId === null);
  const count = s.pendingSetup.blockBag.length;
  if (emptyZones.length !== count) return '空区域数量与待摆方块数不一致';
  const placedZones = [];
  for (const zone of emptyZones) {
    const blockId = s.pendingSetup.blockBag.shift();
    const block = s.blocks[blockId];
    block.location = 'zone';
    block.zoneId = zone.id;
    block.visibility = 'hidden';
    zone.blockId = blockId;
    placedZones.push(zone.id);
  }
  events.push({
    type: 'SETUP_BLOCKS_AUTO_PLACED',
    zoneIds: placedZones,
    count,
    message: `开局布置：鲨鱼已将剩余 ${count} 枚暗置方块随机盲摆就位。`,
  });
  maybeFinishSetup(s, events);
  return null;
}

function dispatch(s, cmd, events, random) {
  switch (cmd.type) {
    case 'SETUP_SHARK_DEN': return setupSharkDen(s, cmd, events);
    case 'SETUP_PLACE_BLOCK': return setupPlaceBlock(s, cmd, events);
    case 'SETUP_AUTO_PLACE_BLOCKS': return setupAutoPlaceBlocks(s, cmd, events);
    case 'CONTINUE_LEARNING': return continueLearning(s, cmd, events);
    case 'RESOLVE_LEARNING_TOPDECK': return resolveLearningTopdeck(s, cmd, events);
    case 'RESOLVE_CARD_EFFECT': return resolveCardEffect(s,cmd,events,random);
    case 'SHUFFLE_DRAW': return shuffleDraw(s,cmd,events);
    case 'SHUFFLE_PLACE': return shufflePlace(s,cmd,events);
    case 'END_LEARNING': return endLearning(s);
    case 'START_SNAIL_SEARCH': return startSnailSearch(s, cmd, events);
    case 'SELECT_SNAIL_CARD': return selectSnailCard(s, cmd, events, random);
    case 'OCTOPUS_DRAW':
      return octopusDraw(s, cmd, events, random);
    case 'OCTOPUS_PLAY_CARD':
      return octopusPlayCard(s, cmd, events, random);
    case 'OCTOPUS_DISCARD_HIDE':
      return octopusDiscardHide(s, cmd, events);
    case 'USE_FOOD_EFFECT':
      return useFoodEffect(s, cmd, events, random);
    case 'END_OCTOPUS_TURN':
      if (s.phase !== 'octopus' || s.octopus.actionsRemaining !== 0) return '必须完成两个章鱼行动后才能结束回合';
      endOctopusTurn(s, events);
      return null;
    case 'DRAW_AND_ROLL':
      return sharkDrawAndRoll(s, cmd, events, random);
    case 'RECYCLE_CURRENT':
      return sharkRecycleCurrent(s, cmd, events, random);
    case 'ROLL_DRAWN_DICE':
      return sharkRollDrawn(s, cmd, events, random);
    case 'SHARK_REACTIVE':
      return sharkReactive(s, cmd, events);
    case 'REROLL':
      return sharkReroll(s, cmd, events, random);
    case 'SHARK_VIGILANT':
      return sharkVigilant(s, cmd, events);
    case 'SHARK_VIGILANT_STORE_ENERGY':
      return sharkVigilantStoreEnergy(s, cmd, events);
    case 'SHARK_AGILE':
      return sharkAgile(s, cmd, events);
    case 'SHARK_DARING':
      return sharkDaring(s, cmd, events);
    case 'SHARK_HUNGRY':
      return sharkHungry(s, cmd, events, random);
    case 'SHARK_RELENTLESS':
      return sharkRelentless(s, cmd, events, random);
    case 'SHARK_CUNNING':
      return sharkCunning(s, cmd, events);
    case 'SHARK_HOSTILE':
      return sharkHostile(s, cmd, events, random);
    case 'SHARK_ADVENTURE':
      return sharkAdventure(s, cmd, events);
    case 'SHARK_ADVENTURE_GAIN':
      return sharkAdventureGain(s, cmd, events);
    case 'SHARK_ADVENTURE_KEEP':
      return sharkAdventureKeep(s, cmd, events);
    case 'SHARK_RUTHLESS':
      return sharkRuthless(s, cmd, events);
    case 'SHARK_OBSERVANT':
      return sharkObservant(s, cmd, events);
    case 'SHARK_SKIP_OBSERVANT':
      return skipObservant(s, cmd);
    case 'SHARK_FRAUD':
      return sharkFraud(s, cmd, events);
    case 'SHARK_SKIP_FRAUD':
      return sharkSkipFraud(s, cmd, events);
    case 'PLACE_CURRENT':
      return sharkPlaceCurrent(s, cmd, events);
    case 'MOVE':
      return sharkMove(s, cmd, events);
    case 'SEARCH':
      return sharkSearch(s, cmd, events);
    case 'STRIKE':
      return sharkStrike(s, cmd, events);
    case 'END_ACTION_PLACEMENT':
      return endActionPlacement(s, cmd, events);
    case 'REVEAL_ACTION':
      return revealAction(s, cmd, events);
    case 'END_SHARK_TURN':
      return sharkEndTurn(s, cmd, events);
    case 'STORE_ENERGY_DICE':
      return sharkStoreEnergyDice(s, cmd, events);
    case 'SHARK_BUY_CARD':
      return sharkBuyCard(s, cmd, events, random);
    case 'SHARK_REFRESH_CARD':
      return sharkRefreshCard(s, cmd, events);
    case 'END_SHARK_ENERGY':
      return sharkEndEnergy(s, cmd, events);
    case 'RESOLVE_TRAP':
      return resolveTrap(s, cmd, events);
    case 'CONFRONTATION_CHOICE':
      return confrontationChoice(s, cmd, events);
    case 'CONFRONTATION_SKIP_STRATEGY':
      return skipConfrontationStrategy(s, cmd, events);
    case 'CONFRONTATION_STRATEGY':
      return confrontationStrategy(s, cmd, events, random);
    default:
      return '未知命令类型';
  }
}

/* ---------------- 章鱼 ---------------- */

function spendOctopusAction(s, events) {
  s.octopus.actionsRemaining -= 1;
}

function revealNextEatTop(s) {
  if (!s.octopus.market.eat.length) {
    if (s.octopus.eatPileFoodId) {
      const prev = s.blocks[s.octopus.eatPileFoodId];
      if (prev && prev.location === 'eat-pile') {
        prev.location = 'reserve';
        prev.zoneId = null;
        prev.visibility = 'revealed';
        if (!s.reserve.includes(prev.id)) s.reserve.push(prev.id);
      }
    }
    s.octopus.eatPileFoodId = null;
    return;
  }
  const nextTop = s.octopus.market.eat[0];
  const food = cardDef(nextTop)?.food;
  const foodBlock = food ? findFoodBlock(s, food, ['eat-pile', 'reserve']) : null;
  if (s.octopus.eatPileFoodId && s.octopus.eatPileFoodId !== foodBlock?.id) {
    const prev = s.blocks[s.octopus.eatPileFoodId];
    if (prev && prev.location === 'eat-pile') {
      prev.location = 'reserve';
      prev.zoneId = null;
      prev.visibility = 'revealed';
      if (!s.reserve.includes(prev.id)) s.reserve.push(prev.id);
    }
  }
  if (!foodBlock) {
    s.octopus.eatPileFoodId = null;
    return;
  }
  s.reserve = s.reserve.filter((id) => id !== foodBlock.id);
  foodBlock.location = 'eat-pile';
  foodBlock.zoneId = null;
  foodBlock.visibility = 'revealed';
  s.octopus.eatPileFoodId = foodBlock.id;
}

function endOctopusTurn(s, events) {
  // 回合结束时把打出的牌放进弃牌堆（规则书 p.7）。
  s.octopus.discard.push(...s.octopus.played);
  s.octopus.played = [];
  if (s.octopus.eatLearnedThisTurn > 0 || (s.octopus.eatPileFoodId === null && s.octopus.market.eat.length > 0)) {
    revealNextEatTop(s);
  }
  if (s.phase === 'gameover') return;
  startSharkTurn(s, events);
  checkNoStrikeDieHopeless(s, events);
}

function octopusDraw(s, cmd, events, random) {
  const guard = guardPhase(s, ['octopus']);
  if (guard) return guard;
  if (s.octopus.actionsRemaining <= 0) return '章鱼行动已用完';
  if (s.octopus.hand.length >= s.octopus.handSize) {
    return '手牌已达上限，不能抽牌';
  }
  drawUpToHandSize(s, random, events);
  spendOctopusAction(s, events);
  return null;
}

function revealCost(s, zoneIds, cost) {
  if (!Array.isArray(zoneIds)) return '缺少 reveal 参数';
  const unique = [...new Set(zoneIds)];
  if (unique.length !== zoneIds.length) return '支付费用时不能重复选择同一个方块';
  let total = 0;
  for (const zoneId of unique) {
    const block = blockAtZone(s, zoneId);
    if (!block) return '所选区域没有方块';
    if (block.visibility !== 'hidden') return '所选区域的方块已揭示，不能用于支付费用';
    total += block.type === 'double-shell' ? 2 : 1;
  }
  if (total !== cost) return `费用不符：需要 ${cost}，已选 ${total}`;
  return null;
}

function exchangeTargetError(s, zoneId) {
  const exchange = blockAtZone(s, zoneId);
  if (!exchange) return '交换目标必须是一个有方块且已揭示的区域';
  if (exchange.visibility !== 'revealed') return '获得方块必须与已揭示方块交换';
  if (exchange.type === 'octopus' || exchange.type === 'food') return '章鱼与食物方块不能被交换出局';
  return null;
}

/** 学习类效果的前置校验（返回错误串或 null），结算阶段不再做二次判断。 */
function validateGains(s, gains, options) {
  const max = options.max;
  if (!Array.isArray(gains) || gains.length < (options.min ?? 1) || gains.length > max) {
    return `需要选择 1-${max} 项学习`;
  }
  const eatLimit = options.eatLimit === undefined ? 1 : options.eatLimit;
  const eatenThisTurn = s.octopus.eatLearnedThisTurn;
  const zonesUsed = new Set(options.usedExchangeZones ?? []);
  const blocksUsed = new Set();
  const excludedBlocks = new Set(options.exchangedOutBlocks ?? []);
  const pileOffsets = new Map();
  let eatCount = 0;
  for (const gain of gains) {
    if (!gain || typeof gain !== 'object') return '学习参数不合法';
    if (gain.kind === 'card') {
      const pile = s.octopus.market[gain.pile];
      const offset = pileOffsets.get(gain.pile) || 0;
      if (offset) return '必须先揭示新堆顶再选择';
      if (!Array.isArray(pile) || offset >= pile.length) return '所选牌堆为空或无效';
      const top = pile[offset];
      pileOffsets.set(gain.pile, offset + 1);
      const def = cardDef(top);
      if (!def) return '未知卡牌';
      if (def.effect.type === 'eat') {
        eatCount += 1;
        const food = findFoodBlock(s, def.food, ['eat-pile', 'reserve']);
        if (!food) return `场上已没有 ${FOODS[def.food].name} 食物方块可供获得`;
        const error = exchangeTargetError(s, gain.exchangeZoneId);
        if (error) return error;
        if (zonesUsed.has(gain.exchangeZoneId)) return '同一次学习不能重复交换同一个方块位';
        zonesUsed.add(gain.exchangeZoneId);
        const prevBlockId = blockAtZone(s, gain.exchangeZoneId)?.id;
        if (prevBlockId) excludedBlocks.add(prevBlockId);
      }
    } else if (gain.kind === 'block') {
      if (!reserveBlockIds(s).includes(gain.blockId)) return '板边没有该方块';
      if (s.blocks[gain.blockId]?.type === 'food') return '食物方块必须随对应的进食牌一同学习，不能单独获取';
      if (excludedBlocks.has(gain.blockId)) return '同一次学习不能立即重新获得刚换出的方块';
      if (blocksUsed.has(gain.blockId)) return '两项学习不能获取同一个备用方块';
      blocksUsed.add(gain.blockId);
      const error = exchangeTargetError(s, gain.exchangeZoneId);
      if (error) return error;
      if (zonesUsed.has(gain.exchangeZoneId)) return '同一次学习不能重复交换同一个方块位';
      zonesUsed.add(gain.exchangeZoneId);
      const prevBlockId = blockAtZone(s, gain.exchangeZoneId)?.id;
      if (prevBlockId) excludedBlocks.add(prevBlockId);
    } else {
      return '学习参数不合法';
    }
  }
  if (eatCount + eatenThisTurn > eatLimit) {
    return `每回合至多学习 ${eatLimit} 张 Eat 卡`;
  }
  return null;
}

function nextLearningContext(s, gains, context = {}) {
  const zones = [...(context.usedExchangeZones ?? [])];
  const blocks = [...(context.exchangedOutBlocks ?? [])];
  for (const gain of gains) {
    if (gain?.exchangeZoneId) {
      if (!zones.includes(gain.exchangeZoneId)) zones.push(gain.exchangeZoneId);
      const id = blockAtZone(s, gain.exchangeZoneId)?.id;
      if (id && !blocks.includes(id)) blocks.push(id);
    }
  }
  return { usedExchangeZones: zones, exchangedOutBlocks: blocks };
}

/** 枚举当前状态下单次可尝试的获得项（不做合法性判断，交给 validateGains）。 */
function candidateLearningGains(s) {
  const gains = [];
  const exchange = exchangeZoneOptions(s);
  for (const pile of Object.keys(s.octopus.market)) {
    const cards = s.octopus.market[pile];
    if (!Array.isArray(cards) || cards.length === 0) continue;
    const def = cardDef(cards[0]);
    if (def?.effect?.type === 'eat') {
      for (const zone of exchange) gains.push({ kind: 'card', pile, exchangeZoneId: zone.zoneId });
    } else {
      gains.push({ kind: 'card', pile });
    }
  }
  for (const blockId of learnableReserveBlockIds(s)) {
    for (const zone of exchange) gains.push({ kind: 'block', blockId, exchangeZoneId: zone.zoneId });
  }
  return gains;
}

function cloneLearningProbe(s) {
  const blocks = {};
  for (const [id, b] of Object.entries(s.blocks)) blocks[id] = { ...b };
  return {
    activeRole: s.activeRole,
    zones: s.zones.map((z) => ({ ...z })),
    blocks,
    reserve: [...s.reserve],
    octopus: {
      market: {
        move: [...s.octopus.market.move],
        hide: [...s.octopus.market.hide],
        learn: [...s.octopus.market.learn],
        eat: [...s.octopus.market.eat],
      },
      discard: [],
      eatLearnedThisTurn: s.octopus.eatLearnedThisTurn,
      eatPileFoodId: s.octopus.eatPileFoodId,
    },
  };
}

/**
 * 规则书 p.7：打牌前必须能完成整张牌的效果；p.9 的 Learn 2 是“获得 2 项”，
 * 不像南非鲍食物效果的 “up to 3” 可以少做，因此必须能凑满 amount 项。
 * 在轻量克隆状态上按实际校验规则逐项推演，避免只凭数量粗略判断或深拷贝 history/shark。
 */
function canCompleteLearning(s, firstGains, remaining, eatLimit, context = {}) {
  if (remaining <= 0) return true;
  const probe = cloneLearningProbe(s);
  const firstError = validateGains(probe, firstGains, { max: firstGains.length + remaining, eatLimit, ...context });
  if (firstError) return false;
  const nextContext = nextLearningContext(probe, firstGains, context);
  applyGains(probe, firstGains, []);
  return candidateLearningGains(probe).some(gain =>
    !validateGains(probe,[gain],{max:1,eatLimit,...nextContext}) &&
    (remaining === 1 || canCompleteLearning(probe,[gain],remaining-1,eatLimit,nextContext)));
}

function validRevealSubsets(s, cost) {
  if (cost === 0) return [[]];
  const hidden = hiddenZoneOptions(s);
  const subsets = [];
  for (let mask = 0; mask < 2 ** hidden.length; mask += 1) {
    const selected = hidden.filter((_, i) => mask & (1 << i));
    if (selected.reduce((n, z) => n + z.weight, 0) === cost) {
      subsets.push(selected.map((z) => z.zoneId));
    }
  }
  return subsets;
}

function learningAmount(card, reveal, s) {
  if(card.effect.ifRevealCostIncludedTrap && reveal.some(id=>blockAtZone(s,id)?.type==='trap')) return card.effect.ifRevealCostIncludedTrap;
  return card.effect.amount;
}

// 每一候选都对应实际支付后的状态；不假设其他隐藏块已揭示。
function learningPayments(s, card) {
  const payments=[];
  const eatLimit = card.effect.eatLimit ?? 1;
  for(const reveal of validRevealSubsets(s,card.cost)) {
    const probe=cloneLearningProbe(s);
    for(const id of reveal)blockAtZone(probe,id).visibility='revealed';
    const amount=learningAmount(card,reveal,probe);
    const gains=legalLearningGains(probe,amount,eatLimit);
    if(!gains.length) continue;
    const target=learnTargetOptions(probe,1,eatLimit,0,amount,{},[...gains]);
    if(amount>1)target.staged={step:1,total:amount};
    payments.push({reveal,gains,amount,target});
  }
  return payments;
}

function shuffleTargetOptions(s,card,reveal) {
  const probe=cloneLearningProbe(s);
  for(const id of reveal)blockAtZone(probe,id).visibility='revealed';
  if(card.effect.type==='reveal-octopus-if-hidden') {
    const octopus=blockByType(probe,'octopus');
    const candidates=hiddenZoneOptions(probe).filter(z=>z.zoneId!==octopus?.zoneId);
    return {kind:'shuffle-others',count:card.effect.after?.after?.otherHiddenBlocks??2,candidates,feasible:candidates.length>=2&&Boolean(octopus)};
  }
  if(card.effect.type==='shuffle'&&card.effect.includeCentralBlock) {
    const candidates=hiddenZoneOptions(probe).filter(z=>z.zoneId!=='center');
    return {kind:'shuffle-central',count:card.effect.hiddenBlocks,candidates,feasible:candidates.length>=card.effect.hiddenBlocks&&Boolean(blockAtZone(probe,'center'))};
  }
  if(card.effect.type==='shuffle') {
    const count=card.effect.count??2;
    const candidates=hiddenZoneOptions(probe);
    return {kind:'shuffle-zones',count,candidates,feasible:candidates.length>=count};
  }
  return null;
}

// O1-1/O1-8/O3-3/O3-4：只有支付后仍能选满目标集合的支付才能进入候选。
function shufflePayments(s,card) {
  const payments=[];
  for(const reveal of validRevealSubsets(s,card.cost)) {
    const target=shuffleTargetOptions(s,card,reveal);
    if(target?.feasible)payments.push({reveal,target});
  }
  return payments;
}

function legalLearningGains(s, remaining=1, eatLimit=1, context={}) {
  return candidateLearningGains(s).filter(gain=>!validateGains(s,[gain],{max:1,eatLimit,...context}) &&
    (remaining<=1 || canCompleteLearning(s,[gain],remaining-1,eatLimit,context))).map(gain=>
      gain.kind==='card'?{...gain,physicalId:s.octopus.market[gain.pile][0].physicalId??s.octopus.market[gain.pile][0].uid}:gain);
}

function recordLearningGain(s, gain) {
  const pending=s.pendingLearning;
  if(gain.kind==='card') {
    const entry=s.octopus.market[gain.pile][0];pending.gainedCards.push(entry.physicalId??entry.uid);
    const def=cardDef(entry);
    if(def.effect.type==='eat')pending.gainedBlocks.push(findFoodBlock(s,def.food,['eat-pile','reserve']).id);
  } else pending.gainedBlocks.push(gain.blockId);
}

function catalogAfter(physicalId) {
  return CARD_CATALOG.find(c=>c.physicalId===physicalId)?.effect?.after??null;
}

function finishLearningStep(s) {
  const pending=s.pendingLearning;
  if(pending.remaining>0)return;
  const after=catalogAfter(pending.sourcePhysicalId);
  if(pending.sourcePhysicalId==='octopus-O1-5'&&pending.gainedCards.length) {
    pending.stage='topdeck';pending.learningStep=s.history.length+1;
  } else {
    const gainedCards=pending.gainedCards??[];
    const cards=gainedCards.map(id=>s.octopus.discard.find(c=>(c.physicalId??c.uid)===id)).filter(Boolean);
    const nonEat=cards.filter(c=>cardDef(c)?.effect?.type!=='eat');
    if(after?.type==='to-hand'&&nonEat.length)s.pendingCardEffect={
      sourcePhysicalId:pending.sourcePhysicalId,stage:'to-hand-choice',decisionRole:'octopus',
      paidCost:pending.paidCost,revealedZoneIds:pending.revealedZoneIds,
      gainedCards:pending.gainedCards,gainedBlocks:pending.gainedBlocks,
      returnPhase:'octopus',effectStep:s.history.length+1,
    };
    else if(after?.type==='trash')s.pendingCardEffect={
      sourcePhysicalId:pending.sourcePhysicalId,stage:'trash-choice',decisionRole:'octopus',
      paidCost:pending.paidCost,revealedZoneIds:pending.revealedZoneIds,
      gainedCards:pending.gainedCards,gainedBlocks:pending.gainedBlocks,
      returnPhase:'octopus',effectStep:s.history.length+1,
    };
    else if(after?.type==='hide'&&after.target==='blocks-gained-and-placed-this-effect'){
      const blocks=(pending.gainedBlocks??[]).filter(id=>s.blocks[id]?.location==='zone');
      if(blocks.length)s.pendingCardEffect={
        sourcePhysicalId:pending.sourcePhysicalId,stage:'hide-gained-blocks',decisionRole:'octopus',
        paidCost:pending.paidCost,revealedZoneIds:pending.revealedZoneIds,
        gainedCards:pending.gainedCards,gainedBlocks:blocks,hiddenBlockIds:[],
        returnPhase:'octopus',effectStep:s.history.length+1,
      };
    }
    s.pendingLearning=null;
  }
}

function cardEffectCommands(s) {
  const p=s.pendingCardEffect;
  if(!p||s.phase!=='octopus'||s.activeRole!=='octopus')return [];
  const base={type:'RESOLVE_CARD_EFFECT',role:'octopus',sourcePhysicalId:p.sourcePhysicalId,effectStep:p.effectStep};
  const choices=[];
  if(p.stage==='trash-choice') {
    for(const from of ['hand','discard'])for(const entry of s.octopus[from]) {
      if(entry.physicalId===p.sourcePhysicalId)continue;
      choices.push({...base,from,physicalId:entry.physicalId,label:`废弃${from==='hand'?'手牌':'弃牌'}：${cardDef(entry).name}（${entry.physicalId}）`});
    }
  } else if(p.stage==='draw-choice') {
    if(s.octopus.draw.length||s.octopus.discard.length)choices.push({...base,draw:true,label:'抽取 1 张牌'});
  } else if(p.stage==='to-hand-choice') {
    for(const physicalId of p.gainedCards) {
      const entry=s.octopus.discard.find(c=>(c.physicalId??c.uid)===physicalId);
      if(entry&&cardDef(entry)?.effect?.type!=='eat')
        choices.push({...base,physicalId,label:`加入手牌：${cardDef(entry).name}（${physicalId}）`});
    }
  } else if(p.stage==='hide-gained-blocks') {
    for(const blockId of p.gainedBlocks){
      if(p.hiddenBlockIds.includes(blockId))continue;
      const block=s.blocks[blockId];if(block?.location!=='zone')continue;
      choices.push({...base,blockId,label:`隐藏本次所得 ${blockLabel(block)}（${block.zoneId}）`});
    }
  } else if(p.stage==='trap-swap-choice') {
    for(const zone of s.zones){
      if(zone.id===p.trapZoneId||!zone.blockId)continue;
      choices.push({...base,zoneId:zone.id,label:`交换陷阱与 ${zone.name} 的方块`});
    }
  } else if(p.stage==='swap-pairs-sequential') {
    for(const pair of adjacentPairOptions(s))
      choices.push({...base,pairs:[[pair.a,pair.b]],label:`交换 ${pair.label}`});
  } else if(p.stage==='swap-hidden-block') {
    const block=s.blocks[p.hiddenBlockId];
    if(block?.location==='zone'&&block.zoneId===p.hiddenZoneId&&block.visibility==='hidden') {
      for(const zoneId of ZONE_NEIGHBORS[block.zoneId]??[])if(blockAtZone(s,zoneId))
        choices.push({...base,blockId:block.id,zoneId,label:`交换刚隐藏方块与 ${findZone(s,zoneId).name}`});
    }
  }
  if(p.stage!=='swap-pairs-sequential'&&p.stage!=='trap-swap-choice')choices.push({...base,skip:true,label:p.stage==='trash-choice'?'跳过废弃':p.stage==='draw-choice'?'跳过抽牌':p.stage==='to-hand-choice'?'跳过加入手牌':p.stage==='hide-gained-blocks'?'跳过隐藏':'跳过交换'});
  return choices;
}

function resolveCardEffect(s,cmd,events,random) {
  const p=s.pendingCardEffect;
  if(!p||s.phase!=='octopus'||s.activeRole!=='octopus')return '当前没有待完成的牌效后续';
  if(cmd.sourcePhysicalId!==p.sourcePhysicalId)return '牌效来源不匹配';
  if(cmd.effectStep!==p.effectStep)return '陈旧的牌效步骤';
  if(cmd.skip===true) {
    if(p.stage==='swap-pairs-sequential')return '必须完成第二次交换';
    if(p.stage==='trap-swap-choice')return '必须完成陷阱交换';
    if(['from','physicalId','blockId','zoneId','draw','pairs'].some(k=>cmd[k]!==undefined))return '跳过不能指定目标';
  } else if(p.stage==='trash-choice') {
    if(!['hand','discard'].includes(cmd.from)||cmd.physicalId===p.sourcePhysicalId)return '废弃目标不在合法手牌或弃牌堆中';
    const pile=s.octopus[cmd.from],index=pile.findIndex(c=>c.physicalId===cmd.physicalId);
    if(index<0)return '废弃目标不在合法手牌或弃牌堆中';
    const entry=pile.splice(index,1)[0];s.octopus.trash.push(entry);
    events.push({type:'CARD_TRASHED',physicalId:entry.physicalId,message:`废弃 ${cardDef(entry).name}（${entry.physicalId}），移入公开废弃区。`});
  } else if(p.stage==='draw-choice') {
    if(cmd.draw!==true||['from','physicalId','blockId','zoneId'].some(k=>cmd[k]!==undefined))return '请选择抽取一张牌或跳过';
    if(!s.octopus.draw.length&&!s.octopus.discard.length)return '没有可抽取的牌';
    drawCards(s,1,random,events);
  } else if(p.stage==='to-hand-choice') {
    if(!p.gainedCards.includes(cmd.physicalId))return '只能选择本次学习所得牌';
    const index=s.octopus.discard.findIndex(c=>(c.physicalId??c.uid)===cmd.physicalId);
    if(index<0)return '本次所得牌不在弃牌堆';
    const entry=s.octopus.discard[index];
    if(cardDef(entry)?.effect?.type==='eat')return '进食牌不能加入手牌';
    s.octopus.discard.splice(index,1);s.octopus.hand.push(entry);
    events.push({type:'CARD_ADDED_TO_HAND',message:'将本次学习所得的一张牌加入手牌。'});
  } else if(p.stage==='hide-gained-blocks') {
    if(!p.gainedBlocks.includes(cmd.blockId)||p.hiddenBlockIds.includes(cmd.blockId))return '只能隐藏本次新获得且在版图上的方块';
    const block=s.blocks[cmd.blockId];if(!block||block.location!=='zone')return '只能隐藏本次新获得且在版图上的方块';
    block.visibility='hidden';p.hiddenBlockIds.push(cmd.blockId);
    events.push({type:'BLOCK_HIDDEN',zoneId:block.zoneId,message:`隐藏本次所得方块（${block.zoneId}）。`});
    const left=p.gainedBlocks.filter(id=>!p.hiddenBlockIds.includes(id)&&s.blocks[id]?.location==='zone');
    if(left.length){p.effectStep=s.history.length+1;return null;}
  } else if(p.stage==='trap-swap-choice') {
    if(cmd.zoneId===p.trapZoneId||!blockAtZone(s,cmd.zoneId))return '必须选择另一个方块进行交换';
    const trapZone=p.trapZoneId;swapBlocks(s,trapZone,cmd.zoneId);
    events.push({type:'BLOCKS_SWAPPED',zones:[trapZone,cmd.zoneId],message:`揭示的陷阱与 ${cmd.zoneId} 的方块交换。`});
  } else if(p.stage==='swap-pairs-sequential') {
    if(!Array.isArray(cmd.pairs)||cmd.pairs.length!==1||!Array.isArray(cmd.pairs[0])||cmd.pairs[0].length!==2)return '需要选择一对相邻方块';
    const [a,b]=cmd.pairs[0];
    if(!(ZONE_NEIGHBORS[a]??[]).includes(b))return '两个方块必须正交相邻';
    if(!blockAtZone(s,a)||!blockAtZone(s,b))return '交换的两个区域都必须有方块';
    swapBlocks(s,a,b);
    events.push({type:'BLOCKS_SWAPPED',zones:[a,b],message:`交换 ${a} 与 ${b} 的方块。`});
    p.remainingSwaps-=1;
    if(p.remainingSwaps>0){p.effectStep=s.history.length+1;return null;}
  } else if(p.stage==='swap-hidden-block') {
    if(cmd.blockId!==p.hiddenBlockId)return '只能交换本次刚隐藏的方块';
    const block=s.blocks[p.hiddenBlockId];
    if(!block||block.location!=='zone'||block.zoneId!==p.hiddenZoneId||block.visibility!=='hidden')return '刚隐藏方块已失效';
    if(!(ZONE_NEIGHBORS[block.zoneId]??[]).includes(cmd.zoneId))return '两个方块必须正交相邻';
    if(!blockAtZone(s,cmd.zoneId))return '交换的两个区域都必须有方块';
    const from=block.zoneId;swapBlocks(s,from,cmd.zoneId);
    events.push({type:'BLOCKS_SWAPPED',zones:[from,cmd.zoneId],message:`交换 ${from} 与 ${cmd.zoneId} 的方块。`});
  } else return '未知的牌效后续阶段';
  s.pendingCardEffect=null;
  events.push({type:'CARD_EFFECT_COMPLETED',message:'章鱼完成牌效后续选择。'});
  return null;
}

function resolveLearningTopdeck(s,cmd,events) {
  const pending=s.pendingLearning;
  if(s.phase!=='octopus'||s.activeRole!=='octopus'||pending?.stage!=='topdeck')return '当前没有待选置顶';
  if(cmd.learningStep!==pending.learningStep)return '陈旧的学习步骤';
  if(cmd.skip===true) {
    if(cmd.physicalId!==undefined)return '跳过不能指定牌';
  } else {
    if(cmd.skip!==undefined&&cmd.skip!==false)return '无效的置顶选项';
    if(!pending.gainedCards.includes(cmd.physicalId))return '只能置顶本次所得牌';
    const index=s.octopus.discard.findIndex(c=>(c.physicalId??c.uid)===cmd.physicalId);
    if(index<0)return '本次所得牌不在弃牌堆';
    s.octopus.draw.unshift(s.octopus.discard.splice(index,1)[0]);
  }
  s.pendingLearning=null;
  events.push({type:'LEARNING_COMPLETED',message:'章鱼完成学习后续选择。'});
  return null;
}

function octopusPlayCard(s, cmd, events, random) {
  const guard = guardPhase(s, ['octopus']);
  if (guard) return guard;
  if (s.octopus.actionsRemaining <= 0) return '章鱼行动已用完';
  const entry = cardByUid(s.octopus.hand, cmd.cardUid);
  if (!entry) return '手牌中没有该卡';
  const card = cardDef(entry);
  if (!card) return '未知卡牌';
  if(runtimeSupport(entry)==='not-implemented')return '实现限制：该实体牌效尚未实现，不能执行';

  const target = cmd.target && typeof cmd.target === 'object' ? cmd.target : {};

  // 食物无印刷数字费用；由既有进食校验检查相邻/对应牌，并由applyEat揭示双方。
  const costError = card.effect.type==='eat'
    ? (!Array.isArray(cmd.reveal??[])||(cmd.reveal??[]).length ? '进食不使用数字揭示费用选择' : null)
    : revealCost(s, cmd.reveal || [], card.cost);
  if (costError) return costError;

  // 支付费用：揭示方块。
  for (const zoneId of cmd.reveal || []) {
    const block = blockAtZone(s, zoneId);
    block.visibility = 'revealed';
    events.push({
      type: 'BLOCK_REVEALED',
      zoneId,
      blockType: block.type,
      message: `支付费用：揭示 ${zoneId} 的${blockLabel(block)}。`,
    });
  }

  if (card.effect.type === 'hide' && card.effect.target === 'all-revealed-kelp-blocks') {
    if (target.zoneId !== undefined || target.zoneIds !== undefined) return '隐入海藻不使用目标选择';
    if (!revealedKelpZoneOptions(s).length) return '海藻区没有已揭示方块，不能打出隐入海藻';
  } else if (card.effect.type === 'hide') {
    const variable=card.effect.min!==undefined,count=card.effect.count??1;
    const ids=variable?target.zoneIds:count===1?[target.zoneId]:target.zoneIds;
    if(variable&&(!Array.isArray(ids)||ids.length<card.effect.min||ids.length>card.effect.max||new Set(ids).size!==ids.length))return '需要选择 1 或 2 个不同的已揭示方块';
    if(!variable&&(!Array.isArray(ids)||ids.length!==count||new Set(ids).size!==count))return `需要选择 ${count} 个不同的已揭示方块`;
    for(const id of ids) {
      const block=blockAtZone(s,id);
      if(!block||block.visibility!=='revealed')return '只能隐藏已揭示的方块';
    }
  }

  if(card.effect.type==='reveal-trap') {
    const trap=blockAtZone(s,target.zoneId);
    if(!trap||trap.type!=='trap'||trap.visibility!=='hidden')return '只能选择当前隐藏的陷阱';
  }
  if(card.effect.type==='reveal-octopus-if-hidden') {
    const ids=target.zoneIds,octopus=blockByType(s,'octopus');
    if(!octopus)return '章鱼不在版图上';
    if(!Array.isArray(ids)||ids.length!==2||new Set(ids).size!==2)return '需要选择两个不同的隐藏方块';
    if(ids.includes(octopus.zoneId))return '另外两个方块不能包含章鱼';
    if(ids.some(id=>blockAtZone(s,id)?.visibility!=='hidden'))return '只能混洗费用支付后仍隐藏的方块';
  }
  if(card.effect.type==='shuffle'&&card.effect.includeCentralBlock) {
    const ids=target.zoneIds;
    if(!Array.isArray(ids)||ids.length!==card.effect.hiddenBlocks||new Set(ids).size!==ids.length)return `需要选择 ${card.effect.hiddenBlocks} 个不同的隐藏方块`;
    if(ids.includes('center'))return '中央方块单独计入，不能重复选择';
    if(ids.some(id=>blockAtZone(s,id)?.visibility!=='hidden'))return '只能混洗费用支付后仍隐藏的方块';
    if(!blockAtZone(s,'center'))return '中央区域没有方块';
  } else if(card.effect.type==='shuffle') {
    const ids=target.zoneIds;
    if(!Array.isArray(ids)||ids.length!==2||new Set(ids).size!==2)return '需要选择两个不同的隐藏方块';
    if(ids.some(id=>blockAtZone(s,id)?.visibility!=='hidden'))return '只能混洗费用支付后仍隐藏的方块';
  }

  if (card.effect.type === 'swap') {
    const pairs = Array.isArray(target.pairs) ? target.pairs : [];
    const pairCount=card.effect.sequential?1:card.effect.pairs;
    if (pairs.length !== pairCount) return `需要选择 ${pairCount} 对相邻方块`;
    for (const pair of pairs) {
      if (!Array.isArray(pair) || pair.length !== 2) return '交换参数不合法';
      const [a, b] = pair;
      if (!ZONE_NEIGHBORS[a] || !ZONE_NEIGHBORS[a].includes(b)) return '两个方块必须正交相邻';
      const blockA = blockAtZone(s, a);
      const blockB = blockAtZone(s, b);
      if (!blockA || !blockB) return '交换的两个区域都必须有方块';

    }
  }

  if (card.effect.type === 'learn') {
    if (!Array.isArray(target.gains) || target.gains.length !== 1) return '每步只能选择一项学习';
    const amount=learningAmount(card,cmd.reveal??[],s);
    const gainError = validateGains(s, target.gains, {
      max: amount,
      eatLimit: card.effect.eatLimit,
    });
    if (gainError) return gainError;
    const selected=target.gains[0];
    if(selected.kind==='card'&&selected.physicalId!==undefined&&selected.physicalId!==(s.octopus.market[selected.pile][0].physicalId??s.octopus.market[selected.pile][0].uid))return '学习选择已失效';
    const eatLimit = card.effect.eatLimit === undefined ? 1 : card.effect.eatLimit;
    if (amount > 1 && !canCompleteLearning(s, target.gains, amount - 1, eatLimit)) {
      return `无法完成全部 ${amount} 项学习：可获得的牌或方块不足，不能打出该牌`;
    }
  }

  if (card.effect.type === 'eat') {
    const octopusBlock = blockByType(s, 'octopus');
    const foodBlock = blockAtZone(s, target.zoneId);
    if (!foodBlock || foodBlock.type !== 'food') return '请选择场上的食物方块';
    if (foodBlock.subtype !== card.food) return 'Eat 卡与食物方块不匹配';
    if (!ZONE_NEIGHBORS[octopusBlock.zoneId] || !ZONE_NEIGHBORS[octopusBlock.zoneId].includes(foodBlock.zoneId)) {
      return '章鱼必须与食物方块正交相邻';
    }
    if (!reserveBlockIds(s).some((id) => s.blocks[id].type === 'shell')) return '板边没有备用贝壳';
  }

  if(card.effect.type==='reveal-trap') {
    const trap=blockAtZone(s,target.zoneId);
    trap.visibility='revealed';
    events.push({type:'BLOCK_REVEALED',zoneId:target.zoneId,blockType:'trap',message:`揭示 ${target.zoneId} 的陷阱。`});
    s.pendingCardEffect={sourcePhysicalId:entry.physicalId,stage:'trap-swap-choice',decisionRole:'octopus',
      paidCost:card.cost,revealedZoneIds:[],trapZoneId:target.zoneId,trapBlockId:trap.id,
      returnPhase:'octopus',effectStep:s.history.length+1};
  } else if(card.effect.type==='reveal-octopus-if-hidden') {
    const octopus=blockByType(s,'octopus');
    if(octopus.visibility!=='revealed'){octopus.visibility='revealed';events.push({type:'BLOCK_REVEALED',zoneId:octopus.zoneId,blockType:'octopus',message:`揭示 ${octopus.zoneId} 的章鱼。`});}
    octopus.visibility='hidden';events.push({type:'BLOCK_HIDDEN',zoneId:octopus.zoneId,message:`隐藏 ${octopus.zoneId} 的章鱼。`});
    beginShuffle(s,[octopus.zoneId,...target.zoneIds],entry.physicalId,'octopus',events,random,{paidCost:card.cost,revealedZoneIds:[...(cmd.reveal??[])]});
  } else if(card.effect.type==='shuffle'&&card.effect.includeCentralBlock) {
    beginShuffle(s,['center',...target.zoneIds],entry.physicalId,'octopus',events,random,{paidCost:card.cost,revealedZoneIds:[...(cmd.reveal??[])]});
  } else if(card.effect.type==='shuffle') {
    beginShuffle(s,target.zoneIds,entry.physicalId,'octopus',events,random,{paidCost:card.cost,revealedZoneIds:[...(cmd.reveal??[])]});
  } else if (card.effect.type === 'hide' && card.effect.target === 'all-revealed-kelp-blocks') {
    for(const zone of revealedKelpZoneOptions(s)) {
      blockAtZone(s,zone.zoneId).visibility='hidden';
      events.push({type:'BLOCK_HIDDEN',zoneId:zone.zoneId,message:`隐藏 ${zone.zoneId} 的方块。`});
    }
  } else if (card.effect.type === 'hide') {
    for(const zoneId of card.effect.min!==undefined?target.zoneIds:(card.effect.count??1)===1?[target.zoneId]:target.zoneIds) {
      blockAtZone(s,zoneId).visibility='hidden';
      events.push({type:'BLOCK_HIDDEN',zoneId,message:`隐藏 ${zoneId} 的方块。`});
    }
    if(entry.physicalId==='octopus-O1-7')s.pendingCardEffect={
      sourcePhysicalId:entry.physicalId,stage:'swap-hidden-block',decisionRole:'octopus',
      paidCost:card.cost,revealedZoneIds:[...(cmd.reveal??[])],hiddenBlockId:blockAtZone(s,target.zoneId).id,
      hiddenZoneId:target.zoneId,gainedCards:[],gainedBlocks:[],returnPhase:'octopus',effectStep:s.history.length+1,
    };
    if(['octopus-O2-2','octopus-O2-4'].includes(entry.physicalId))s.pendingCardEffect={
      sourcePhysicalId:entry.physicalId,stage:entry.physicalId==='octopus-O2-2'?'trash-choice':'draw-choice',decisionRole:'octopus',
      paidCost:card.cost,revealedZoneIds:[...(cmd.reveal??[])],hiddenZoneIds:[...target.zoneIds],
      hiddenBlockIds:target.zoneIds.map(id=>blockAtZone(s,id).id),gainedCards:[],gainedBlocks:[],returnPhase:'octopus',effectStep:s.history.length+1,
    };
    if(card.effect.after?.type==='shuffle'&&card.effect.after.target==='those-two-blocks'){
      beginShuffle(s,target.zoneIds,entry.physicalId,'octopus',events,random,{paidCost:card.cost,revealedZoneIds:[...(cmd.reveal??[])]});
    }
  } else if (card.effect.type === 'swap') {
    for (const [a, b] of target.pairs) {
      swapBlocks(s, a, b);
      events.push({ type: 'BLOCKS_SWAPPED', zones: [a, b], message: `交换 ${a} 与 ${b} 的方块。` });
    }
    if(card.effect.sequential&&card.effect.pairs>1)s.pendingCardEffect={
      sourcePhysicalId:entry.physicalId,stage:'swap-pairs-sequential',decisionRole:'octopus',
      paidCost:card.cost,revealedZoneIds:[...(cmd.reveal??[])],remainingSwaps:card.effect.pairs-1,
      returnPhase:'octopus',effectStep:s.history.length+1,
    };
  } else if (card.effect.type === 'learn') {
    const firstContext = nextLearningContext(s, target.gains);
    s.pendingLearning={sourcePhysicalId:entry.physicalId??entry.uid,stage:'learn',decisionRole:'octopus',
      paidCost:card.cost,revealedZoneIds:[...(cmd.reveal??[])],remaining:learningAmount(card,cmd.reveal??[],s)-1,
      eatLimit:card.effect.eatLimit??1,optional:false,gainedCards:[],gainedBlocks:[],
      usedExchangeZones:firstContext.usedExchangeZones,exchangedOutBlocks:firstContext.exchangedOutBlocks,
      learningStep:s.history.length+1};
    recordLearningGain(s,target.gains[0]);
    applyGains(s, target.gains, events);
    finishLearningStep(s);
  } else if (card.effect.type === 'eat') {
    applyEat(s, target.zoneId, events);
  }

  const removed = removeFromHand(s, cmd.cardUid);
  events.push({
    type: 'CARD_PLAYED',
    role: 'octopus',
    cardId: card.id,
    name: card.name,
    message: `章鱼打出 ${card.name}。`,
  });

  // Eat 卡与「隐入海藻」的指定自身效果结算后直接移出游戏。
  if (card.effect.type === 'hide' && card.effect.target === 'all-revealed-kelp-blocks') {
    s.octopus.trash.push(removed);
    events.push({type:'CARD_TRASHED',physicalId:removed.physicalId,message:`废弃 ${card.name}（${removed.physicalId}），移入公开废弃区。`});
  } else if (card.effect.type === 'eat') {
    s.octopus.trash.push(removed);
  } else {
    s.octopus.played.push(removed);
  }

  if (s.phase !== 'gameover') spendOctopusAction(s, events);
  return null;
}

function swapBlocks(s, a, b) {
  const zoneA = findZone(s, a);
  const zoneB = findZone(s, b);
  const blockA = s.blocks[zoneA.blockId];
  const blockB = s.blocks[zoneB.blockId];
  zoneA.blockId = blockB.id;
  zoneB.blockId = blockA.id;
  blockA.zoneId = b;
  blockB.zoneId = a;
}

function exchangeOut(s, block, events) {
  const zone = findZone(s, block.zoneId);
  if (zone && zone.blockId === block.id) zone.blockId = null;
  if (!s.reserve.includes(block.id)) s.reserve.push(block.id);
  block.zoneId = null;
  block.location = 'reserve';
  block.visibility = 'revealed';
  events.push({
    type: 'BLOCK_EXCHANGED_OUT',
    blockId: block.id,
    blockType: block.type,
    message: `${blockLabel(block)} 被交换到板边。`,
  });
}

function applyGains(s, gains, events) {
  for (const gain of gains) {
    if (gain.kind === 'card') {
      const pile = s.octopus.market[gain.pile];
      const entry = pile.shift();
      const def = cardDef(entry);
      s.octopus.discard.push(entry);
      events.push({
        type: 'CARD_LEARNED',
        role: 'octopus',
        cardId: def.id,
        name: def.name,
        message: `学习 ${def.name}（进入弃牌堆）。`,
      });
      if (def.effect.type === 'eat') {
        s.octopus.eatLearnedThisTurn += 1;
        const food = findFoodBlock(s, def.food, ['eat-pile', 'reserve']);
        const exchange = blockAtZone(s, gain.exchangeZoneId);
        exchangeOut(s, exchange, events);
        food.location = 'zone';
        food.zoneId = gain.exchangeZoneId;
        food.visibility = 'revealed';
        findZone(s, gain.exchangeZoneId).blockId = food.id;
        if (food.id === s.octopus.eatPileFoodId) {
          s.octopus.eatPileFoodId = null;
        } else {
          s.reserve = s.reserve.filter((id) => id !== food.id);
        }
        events.push({
          type: 'BLOCK_GAINED',
          blockType: 'food',
          subtype: def.food,
          zoneId: gain.exchangeZoneId,
          message: `获得食物方块（${FOODS[def.food].name}），置于 ${gain.exchangeZoneId}。`,
        });
      }
    } else {
      const block = s.blocks[gain.blockId];
      const exchange = blockAtZone(s, gain.exchangeZoneId);
      exchangeOut(s, exchange, events);
      s.reserve = s.reserve.filter((id) => id !== gain.blockId);
      block.location = 'zone';
      block.zoneId = gain.exchangeZoneId;
      block.visibility = 'revealed';
      findZone(s, gain.exchangeZoneId).blockId = block.id;
      events.push({
        type: 'BLOCK_GAINED',
        blockType: block.type,
        subtype: block.subtype,
        zoneId: gain.exchangeZoneId,
        message: `获得${blockLabel(block)}，置于 ${gain.exchangeZoneId}。`,
      });
    }
  }
}

function endLearning(s) {
  if (!s.pendingLearning || s.phase !== 'octopus' || s.activeRole !== 'octopus') return '当前没有待完成的学习';
  if (!s.pendingLearning.optional) {
    // 规则书 p.9：Learn 2 是“获得 2 项”，不像南非鲍食物效果的 “up to 3” 可以少做。
    return '本次学习必须完成全部项目，不能提前结束';
  }
  s.pendingLearning = null;
  return null;
}

function continueLearning(s, cmd, events) {
  if (!s.pendingLearning || s.phase !== 'octopus' || s.activeRole !== 'octopus') return '当前没有待完成的学习';
  if(s.pendingLearning.stage==='topdeck')return '必须先完成学习后续选择';
  if(s.pendingLearning.learningStep!==undefined && cmd.learningStep!==s.pendingLearning.learningStep)return '陈旧的学习步骤';
  const context = {
    usedExchangeZones: s.pendingLearning.usedExchangeZones ?? [],
    exchangedOutBlocks: s.pendingLearning.exchangedOutBlocks ?? [],
  };
  const error = validateGains(s, [cmd.gain], { max: 1, eatLimit: s.pendingLearning.eatLimit, ...context });
  if (error) return error;
  if(s.pendingLearning.sourcePhysicalId) {
    if(!legalLearningGains(s,s.pendingLearning.remaining,s.pendingLearning.eatLimit,context).some(g=>JSON.stringify(g)===JSON.stringify(cmd.gain)))return '学习选择已失效';
    recordLearningGain(s,cmd.gain);
  }
  const updatedContext = nextLearningContext(s, [cmd.gain], context);
  s.pendingLearning.usedExchangeZones = updatedContext.usedExchangeZones;
  s.pendingLearning.exchangedOutBlocks = updatedContext.exchangedOutBlocks;
  applyGains(s, [cmd.gain], events);
  s.pendingLearning.remaining-=1;
  s.pendingLearning.learningStep=s.history.length+1;
  finishLearningStep(s);
  return null;
}

function applyEat(s, foodZoneId, events) {
  const foodBlock = blockAtZone(s, foodZoneId);
  const octopusBlock = blockByType(s, 'octopus');
  foodBlock.visibility = 'revealed';
  octopusBlock.visibility = 'revealed';
  events.push({
    type: 'BLOCK_REVEALED',
    zoneId: foodZoneId,
    blockType: 'food',
    message: `进食：揭示食物方块（${FOODS[foodBlock.subtype].name}）与章鱼。`,
  });

  const shellId = reserveBlockIds(s).find((id) => s.blocks[id].type === 'shell');
  s.reserve = s.reserve.filter((id) => id !== shellId);
  const shell = s.blocks[shellId];
  shell.location = 'zone';
  shell.zoneId = foodZoneId;
  shell.visibility = 'revealed';
  findZone(s, foodZoneId).blockId = shell.id;

  foodBlock.location = 'food-track';
  foodBlock.zoneId = null;
  foodBlock.visibility = 'revealed';
  s.foodTrack.push(foodBlock.subtype);

  events.push({
    type: 'FOOD_EATEN',
    food: foodBlock.subtype,
    track: s.foodTrack.length,
    message: `吃掉食物（${FOODS[foodBlock.subtype].name}），Food Track ${s.foodTrack.length}/4。`,
  });

  if (s.foodTrack.length >= 4) {
    endGame(s, 'octopus', 'four-food', events);
  }
}

function octopusDiscardHide(s, cmd, events) {
  const guard = guardPhase(s, ['octopus']);
  if (guard) return guard;
  if (s.octopus.actionsRemaining <= 0) return '章鱼行动已用完';
  const entry = cardByUid(s.octopus.hand, cmd.cardUid);
  if (!entry) return '手牌中没有该卡';
  const zoneId = cmd.zoneId;
  if (zoneId) {
    const block = blockAtZone(s, zoneId);
    if (!block) return '该区域没有方块';
    if (block.visibility !== 'revealed') return '只能隐藏已揭示的方块';
  }
  const removed = removeFromHand(s, cmd.cardUid);
  s.octopus.discard.push(removed);
  events.push({
    type: 'CARD_DISCARDED',
    role: 'octopus',
    cardId: cardDef(removed).id,
    name: cardDef(removed).name,
    message: `弃掉 ${cardDef(removed).name}。`,
  });
  if (zoneId) {
    blockAtZone(s, zoneId).visibility = 'hidden';
    events.push({ type: 'BLOCK_HIDDEN', zoneId, message: `隐藏 ${zoneId} 的方块。` });
  }
  spendOctopusAction(s, events);
  return null;
}

function startSnailSearch(s, cmd, events) {
  if (s.phase !== 'octopus' || s.activeRole !== 'octopus' || !s.foodTrack.includes('sea-snail') || s.octopus.usedFoodEffects.includes('sea-snail')) return '当前不能使用海螺';
  if (!['draw','discard','both'].includes(cmd.from)) return '搜索来源无效';
  if ((cmd.from === 'draw' && !s.octopus.draw.length) || (cmd.from === 'discard' && !s.octopus.discard.length) || (cmd.from === 'both' && (!s.octopus.draw.length || !s.octopus.discard.length))) return '所选牌堆为空';
  s.pendingSnailSearch = {from:cmd.from};
  s.phase = 'octopus-search';
  events.push({type:'SNAIL_SEARCH_STARTED', message:'章鱼开始私下搜索。'});
  return null;
}

function selectSnailCard(s, cmd, events, random) {
  if (s.phase !== 'octopus-search' || s.activeRole !== 'octopus' || !s.pendingSnailSearch) return '当前没有海螺搜索';
  const mode=s.pendingSnailSearch.from;
  if (!['draw','discard'].includes(cmd.from) || (mode !== 'both' && mode !== cmd.from)) return '搜索来源无效';
  const pile=s.octopus[cmd.from];
  const index=pile.findIndex(c=>c.uid===cmd.cardUid);
  if (index<0) return '所选牌不在搜索牌堆';
  const [entry]=pile.splice(index,1);
  if (mode !== 'discard') shuffleInPlace(s.octopus.draw,random);
  s.octopus.hand.push(entry);
  if (cmd.from==='draw') events.push({type:'CARD_RECALLED',from:'draw',message:'从抽牌堆取回一张卡到手牌，抽牌堆已洗牌。'});
  else events.push({type:'CARD_RECALLED',from:'discard',cardId:cardDef(entry).id,message:`从弃牌堆取回 ${cardDef(entry).name} 到手牌。`});
  s.octopus.usedFoodEffects.push('sea-snail');
  events.push({type:'FOOD_EFFECT_USED',food:'sea-snail',message:'使用海螺食物效果。'});
  s.pendingSnailSearch=null;
  s.phase='octopus';
  return null;
}

function useFoodEffect(s, cmd, events, random) {
  const guard = guardPhase(s, ['octopus']);
  if (guard) return guard;
  const food = cmd.food;
  if (!s.foodTrack.includes(food)) return 'Food Track 上没有该食物';
  if (s.octopus.usedFoodEffects.includes(food)) return '该食物效果已使用';
  const def = FOODS[food];
  if (!def) return '未知食物';

  if (def.effect === 'increase-hand-size') {
    s.octopus.handSize = 5;
    events.push({ type: 'HAND_SIZE_INCREASED', handSize: 5, message: '手牌上限变为 5。' });
    drawUpToHandSize(s, random, events);
  } else if (def.effect === 'hide-all') {
    for (const zone of s.zones) {
      const block = zone.blockId ? s.blocks[zone.blockId] : null;
      if (block && block.visibility === 'revealed') {
        block.visibility = 'hidden';
        events.push({ type: 'BLOCK_HIDDEN', zoneId: zone.id, message: `隐藏 ${zone.id} 的方块。` });
      }
    }
  } else if (def.effect === 'recall-card') {
    return '请先开始海螺搜索';
  } else if (def.effect === 'learn-3') {
    if (!Array.isArray(cmd.gains) || cmd.gains.length > 1) return '每步只能选择一项学习';
    const gainError = validateGains(s, cmd.gains, { min: 0, max: 3, eatLimit: 1 });
    if (gainError) return gainError;
    const firstContext = nextLearningContext(s, cmd.gains);
    applyGains(s, cmd.gains, events);
    // 南非鲍是 “up to 3”，可随时停止，因此这一步之后仍允许提前结束。
    if (cmd.gains.length === 1) {
      s.pendingLearning = {
        remaining: 2,
        eatLimit: 1,
        optional: true,
        usedExchangeZones: firstContext.usedExchangeZones,
        exchangedOutBlocks: firstContext.exchangedOutBlocks,
        learningStep: s.history.length + 1,
      };
    }
  }

  s.octopus.usedFoodEffects.push(food);
  events.push({ type: 'FOOD_EFFECT_USED', food, message: `使用食物效果：${def.text}` });
  return null;
}

/* ---------------- 鲨鱼 ---------------- */

function sharkVigilant(s, cmd, events) {
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark') || s.phase !== 'shark-move' || !s.shark.drawWindow || s.pendingTrap || s.confrontation?.active) return '当前不能使用 Vigilant';
  const card = s.shark.cards.find(c => c.id === cmd.cardId && c.cardId === 'vigilant' && !c.used);
  const die = s.shark.pool.find(d => d.id === cmd.dieId);
  if (!card || !die) return 'Vigilant 的牌或骰子无效';
  const activated = activateAvailableCard(s, card, events); if (activated) return activated;
  card.used = true; card.savedDie = die; card.savedTurn = s.turn;
  s.shark.pool = s.shark.pool.filter(d => d.id !== die.id);
  events.push({type:'SHARK_CARD_USED',cardId:card.id,effect:'vigilant',die:clone(die),message:'使用 Vigilant 保存骰子。'});
  return null;
}
function placementDice(s) {
  return [...s.shark.pool, ...s.shark.cards.filter(c => c.cardId === 'vigilant' && c.savedDie && Number.isInteger(c.savedTurn) && s.turn > c.savedTurn).map(c => c.savedDie)];
}
function consumePlacementDie(s, id) {
  s.shark.pool = s.shark.pool.filter(d => d.id !== id);
  const card = s.shark.cards.find(c => c.cardId === 'vigilant' && c.savedDie?.id === id && s.turn > c.savedTurn);
  if (card) card.savedDie = null;
}

function sharkVigilantStoreEnergy(s, cmd, events) {
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '只有鲨鱼可以将警惕保存的骰子移入储能区';
  if (s.pendingTrap || s.pendingFraud || s.confrontation?.active || s.shark.pendingAdventure) return '当前有待解决事项，不能将警惕骰移入储能区';
  if (!['shark-actions', 'shark-energy'].includes(s.phase)) return '当前阶段不能将警惕保存的骰子移入储能区';
  if (s.phase === 'shark-actions' && s.stagedActions?.length) return '必须先揭示已放置的行动骰';
  if (s.phase === 'shark-energy' && (s.shark.energySpent > 0 || s.shark.energyPurchased > 0 || s.shark.marketRefreshUsed)) return '开始购买或刷新市场后不能再将警惕骰移入储能区';
  if (s.shark.storedEnergy.length >= ENERGY_SLOTS) return '储能区已满，没有空位';
  const card = s.shark.cards.find(c => c.id === cmd.cardId && c.cardId === 'vigilant' && c.savedDie && Number.isInteger(c.savedTurn) && s.turn > c.savedTurn);
  if (!card) return '没有可移入储能区的警惕保存骰';
  if (cmd.dieId !== undefined && cmd.dieId !== card.savedDie.id) return '指定骰子与警惕保存骰不匹配';
  const die = card.savedDie;
  card.savedDie = null;
  s.shark.storedEnergy.push({ id: die.id, color: die.color, value: die.value });
  if (s.phase === 'shark-energy') s.shark.energyBonus = energyBonusFor(s);
  events.push({
    type: 'VIGILANT_ENERGY_STORED',
    cardId: card.id,
    die: clone(die),
    phase: s.phase,
    message: `将警惕保存的 ${DIE_COLOR_NAMES[die.color]} ${die.value} 移入储能区。`,
  });
  return null;
}


function sharkAgile(s, cmd, events) {
  if (s.activeRole !== 'shark' || s.phase !== 'shark-move' || s.pendingTrap || s.confrontation?.active || s.shark.position.incoming === null) return '当前不能使用 Agile';
  const card=s.shark.cards.find(c=>c.id===cmd.cardId && c.cardId==='agile' && !c.used);
  if (!card) return 'Agile 牌无效';
  const activated=activateAvailableCard(s,card,events); if(activated)return activated;
  card.used=true;
  s.shark.position.reversed=!s.shark.position.reversed;
  events.push({type:'SHARK_CARD_USED',cardId:card.id,effect:'agile',message:'使用 Agile：转身 180°。'});
  return null;
}

function sharkDaring(s, cmd, events) {
  if (s.activeRole !== 'shark' || s.phase !== 'shark-move' || !s.shark.drawWindow || s.pendingTrap || s.confrontation?.active) return '当前不能使用 Daring';
  const card = s.shark.cards.find(c => c.id === cmd.cardId && c.cardId === 'daring' && !c.used);
  const sacrifice = s.shark.pool.find(d => d.id === cmd.hungerDieId);
  const strike = s.shark.pool.find(d => d.id === cmd.strikeDieId && d.color === 'strike');
  if (!card || !sacrifice || !strike || sacrifice.id === strike.id) return 'Daring 的牌或骰子选择无效';
  const activated = activateAvailableCard(s, card, events); if (activated) return activated;
  card.used = true;
  s.shark.pool = s.shark.pool.filter(d => d.id !== sacrifice.id);
  const over = placeHungerDie(s, sacrifice, events);
  if (!over) strike.value = 6;
  events.push({ type: 'SHARK_CARD_USED', cardId: card.id, effect: 'daring', message: '使用 Daring。' });
  return null;
}

function sharkCunning(s, cmd, events) {
  if (s.activeRole !== 'shark' || s.phase !== 'shark-move' || !s.shark.drawWindow || s.pendingTrap || s.confrontation?.active) return '当前不能使用 Cunning';
  const card = s.shark.cards.find(c => c.id === cmd.cardId && c.cardId === 'cunning' && !c.used);
  const ids = Array.isArray(cmd.dieIds) ? cmd.dieIds : [];
  if (!card || ids.length !== 2 || new Set(ids).size !== 2) return 'Cunning 的牌或骰子选择无效';
  const first = s.shark.pool.find(d => d.id === ids[0]);
  const second = s.shark.pool.find(d => d.id === ids[1]);
  if (!first || !second) return 'Cunning 的牌或骰子选择无效';
  const activated = activateAvailableCard(s, card, events); if (activated) return activated;
  const value = first.value;
  first.value = second.value;
  second.value = value;
  card.used = true;
  events.push({ type: 'SHARK_CARD_USED', cardId: card.id, effect: 'cunning', dieIds: [first.id, second.id], message: `使用 Cunning：交换 ${first.id} 与 ${second.id} 的点数。` });
  return null;
}

function takeSharkSupplyDice(s, card) {
  const added = [];
  for (const color of card?.dice ?? []) {
    const index = s.shark.supply.findIndex(die => die.color === color);
    if (index !== -1) added.push(s.shark.supply.splice(index, 1)[0]);
  }
  return added;
}

// 待使用牌仅保留一次性的牌面效果，不再发放牌面骰（B6-1）。
function activateAvailableCard(s, card) {
  if (!card?.available) return null;
  card.available = false;
  return null;
}

function canOfferCard() {
  return true;
}

function sharkAdventure(s, cmd, events) {
  const guard = guardPhase(s, ['shark-energy']);
  if (guard) return guard;
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '只有鲨鱼可以使用冒险';
  if (s.shark.pendingAdventure) return '已有待完成的冒险选择';
  const card = s.shark.cards.find(c => c.id === cmd.cardId && c.cardId === 'adventure' && !c.used);
  if (!card) return '冒险牌不可用';
  if (!s.shark.deck.length) return '鲨鱼牌库为空，不能使用冒险';
  card.used = true;
  const drawn = s.shark.deck.shift();
  const canGainDice = true;
  s.shark.pendingAdventure = {
    sourceCardId: card.id,
    card: clone(drawn),
    step: s.history.length + 1,
    canGainDice,
  };
  events.push({
    type: 'ADVENTURE_CARD_DRAWN',
    cardId: drawn.id,
    sourceCardId: card.id,
    canGainDice,
    message: `冒险抽到 ${drawn.name}；选择拿骰或留作待使用。`,
  });
  return null;
}

function adventurePendingError(s, cmd) {
  const pending = s.shark.pendingAdventure;
  if (!pending) return '没有待完成的冒险选择';
  if (cmd.step !== pending.step || cmd.cardId !== pending.card.id) return '陈旧的冒险选择';
  return null;
}

function sharkAdventureGain(s, cmd, events) {
  const guard = guardPhase(s, ['shark-energy']);
  if (guard) return guard;
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '只有鲨鱼可以完成冒险选择';
  const stale = adventurePendingError(s, cmd);
  if (stale) return stale;
  const pending = s.shark.pendingAdventure;
  const added = takeSharkSupplyDice(s, pending.card);
  s.shark.bag.push(...added);
  s.shark.discard.push(pending.card);
  s.shark.pendingAdventure = null;
  events.push({
    type: 'ADVENTURE_DICE_TAKEN',
    cardId: pending.card.id,
    dice: added.map(die => ({ ...die })),
    message: added.length
      ? `冒险选择拿骰：${pending.card.name} 进公开弃牌堆，获得 ${added.length} 颗骰。`
      : `冒险选择拿骰：${pending.card.name} 进公开弃牌堆（供应已无对应颜色骰，获得 0 颗骰）。`,
  });
  return null;
}

function sharkAdventureKeep(s, cmd, events) {
  const guard = guardPhase(s, ['shark-energy']);
  if (guard) return guard;
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '只有鲨鱼可以完成冒险选择';
  const stale = adventurePendingError(s, cmd);
  if (stale) return stale;
  const pending = s.shark.pendingAdventure;
  s.shark.cards.push({ ...clone(pending.card), used: false, available: true, diceGranted: false });
  s.shark.pendingAdventure = null;
  events.push({
    type: 'ADVENTURE_CARD_KEPT',
    cardId: pending.card.id,
    message: `冒险选择留牌：${pending.card.name} 进入公开待使用区（仅保留牌面效果，不拿骰）。`,
  });
  return null;
}

function sharkHungry(s, cmd, events, random) {
  if (s.activeRole !== 'shark' || s.phase !== 'shark-move' || !s.shark.drawWindow || s.pendingTrap || s.confrontation?.active) return '当前不能使用 Hungry';
  const card = s.shark.cards.find(c => c.id === cmd.cardId && c.cardId === 'hungry' && !c.used);
  if (!card) return 'Hungry 的牌不可用';
  const needsRecycle = !s.shark.bag.length;
  let recycled = null;
  if (needsRecycle) {
    const space = s.currentSpaces.find(item => item.id === cmd.spaceId && item.value !== null);
    if (!space) return '骰袋为空：请选择一颗场上的水流骰';
    recycled = space;
  } else if (cmd.spaceId !== undefined) return '骰袋不为空，不能回收水流骰';
  const activated = activateAvailableCard(s, card); if (activated) return activated;
  if (recycled) {
    const die = recycled.die;
    recycled.die = null;
    recycled.value = null;
    s.shark.bag.push(die);
    events.push({type:'CURRENT_RETURNED',spaceId:recycled.id,message:`骰袋为空：把 ${recycled.id} 的水流骰放回骰袋。`});
  }
  shuffleInPlace(s.shark.bag, random);
  const die = s.shark.bag.shift();
  die.value = 1 + random.int(DIE_FACES[die.color] || 6);
  s.shark.pool.push(die);
  card.used = true;
  events.push({type:'SHARK_CARD_USED',cardId:card.id,effect:'hungry',die:clone(die),message:`使用 Hungry：抽掷 ${die.id}（${die.value}）。`});
  return null;
}

function sharkRuthless(s, cmd, events) {
  if (s.activeRole !== 'shark' || s.phase !== 'shark-move' || !s.shark.drawWindow || s.pendingTrap || s.confrontation?.active) return '当前不能使用 Ruthless';
  const card=s.shark.cards.find(c=>c.id===cmd.cardId&&c.cardId==='ruthless'&&!c.used);
  const die=s.shark.pool.find(d=>d.id===cmd.dieId);
  if(!card||!die)return 'Ruthless 的牌或骰子无效';
  const max=card.effect?.maxIncrease??0;
  if(!Number.isInteger(cmd.increase)||cmd.increase<1||cmd.increase>max)return `Ruthless 增量必须为 1–${max}`;
  if(die.value+cmd.increase>DIE_FACES[die.color])return '骰子点数不能超过该骰面值';
  const activated=activateAvailableCard(s,card,events); if(activated)return activated;
  card.used=true;die.value+=cmd.increase;
  events.push({type:'SHARK_CARD_USED',cardId:card.id,effect:'ruthless',dieId:die.id,increase:cmd.increase,message:`使用 Ruthless：${die.id} 增加 ${cmd.increase} 点。`});
  return null;
}

function sharkRelentless(s, cmd, events, random) {
  if (s.activeRole !== 'shark' || s.phase !== 'shark-move' || !s.shark.drawWindow || s.pendingTrap || s.confrontation?.active) return '当前不能使用 Relentless';
  const card = s.shark.cards.find(c => c.id === cmd.cardId && c.cardId === 'relentless' && !c.used);
  const ids = cmd.dieIds;
  if (!card || !Array.isArray(ids) || ids.length < 1 || ids.length > 2 || new Set(ids).size !== ids.length || ids.some(id => !s.shark.pool.some(d => d.id === id))) return 'Relentless 的牌或骰子选择无效';
  const activated = activateAvailableCard(s, card, events); if (activated) return activated;
  const dice = ids.map(id => {
    const die = s.shark.pool.find(d => d.id === id);
    die.value = 1 + random.int(DIE_FACES[die.color] || 6);
    return clone(die);
  });
  card.used = true;
  events.push({type:'SHARK_CARD_USED',cardId:card.id,effect:'relentless',dice,message:'使用 Relentless 重掷骰子。'});
  return null;
}

function sharkDrawAndRoll(s, cmd, events, random) {
  if (s.activeRole !== 'shark' || s.phase !== 'shark-draw' || cmd.spaceIds !== undefined) return '当前不能抽骰或预先选择水流骰';
  if (s.shark.growth[3]?.active ? typeof cmd.drawExtra !== 'boolean' : cmd.drawExtra !== undefined) return '成长额外骰须明确选择，未解锁时不能选择';
  s.shark.drawnDice = [];
  s.shark.drawTarget = 2 + (cmd.drawExtra === true ? 1 : 0);
  drawAvailable(s, events, random);
  return null;
}
function drawAvailable(s, events, random) {
  while (s.shark.drawnDice.length < s.shark.drawTarget && s.shark.bag.length) {
    shuffleInPlace(s.shark.bag, random);
    s.shark.drawnDice.push(s.shark.bag.shift());
  }
  // 空袋只回收至两颗；第三颗无法取得时明确告知，不再要求回收。
  s.phase = s.shark.drawnDice.length >= 2 ? 'shark-pre-roll' : 'shark-draw-recycle';
  events.push({type:'DICE_DRAWN',count:s.shark.drawnDice.length,message:'已抽取可用骰子，尚未掷骰。'});
  if (s.phase === 'shark-pre-roll' && s.shark.drawnDice.length < s.shark.drawTarget)
    events.push({type:'EXTRA_DIE_UNAVAILABLE',message:'骰袋已空，额外骰无法抽取；已取得两颗骰。'});
}
function sharkRecycleCurrent(s, cmd, events, random) {
  if (s.activeRole !== 'shark' || s.phase !== 'shark-draw-recycle' || s.shark.bag.length) return '当前不能回收水流骰';
  const space = s.currentSpaces.find(item => item.id === cmd.spaceId && item.value !== null);
  if (!space) return '请选择场上的水流骰';
  s.shark.bag.push(space.die);
  space.die = null;
  space.value = null;
  events.push({type:'CURRENT_RETURNED',spaceId:space.id,message:`骰袋为空：把 ${space.id} 的水流骰放回骰袋。`});
  drawAvailable(s, events, random);
  return null;
}
function sharkReactive(s, cmd, events) {
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark') || s.phase !== 'shark-pre-roll' || s.pendingTrap || s.confrontation?.active) return '当前不能使用 Reactive';
  const card = s.shark.cards.find(c => c.id === cmd.cardId && c.cardId === 'reactive' && !c.used);
  const ids = cmd.returnDieIds;
  if (!card || !Array.isArray(ids) || ids.length !== 2 || new Set(ids).size !== 2 || ids.some(id => !s.shark.drawnDice.some(d => d.id === id))) return 'Reactive 的牌或归还骰子无效';
  const returned = s.shark.drawnDice.filter(d => ids.includes(d.id));
  if (![...s.shark.bag, ...returned].some(d => d.id === cmd.replacementDieId)) return 'Reactive 的替换骰子无效';
  const activated = activateAvailableCard(s, card, events); if (activated) return activated;
  // 激活待使用牌会把 supply 骰压入 bag；必须在激活后重新读取当前 bag，不能用旧快照覆盖。
  const available = [...s.shark.bag, ...returned];
  const replacement = available.find(d => d.id === cmd.replacementDieId);
  if (!replacement) return 'Reactive 的替换骰子无效';
  s.shark.bag = available.filter(d => d.id !== replacement.id);
  s.shark.drawnDice = [...s.shark.drawnDice.filter(d => !ids.includes(d.id)), replacement];
  card.used = true;
  events.push({type:'SHARK_CARD_USED',cardId:card.id,effect:'reactive',returnDieIds:[...ids],replacementDieId:replacement.id,message:'使用 Reactive：归还两颗骰并选择一颗替换骰。'});
  return null;
}

function sharkRollDrawn(s, cmd, events, random) {
  if (s.activeRole !== 'shark' || s.phase !== 'shark-pre-roll') return '当前不能掷已抽骰子';
  const rolled = s.shark.drawnDice.map(die => ({...die,value:1 + random.int(DIE_FACES[die.color] || 6)}));
  s.shark.pool.push(...rolled);
  s.shark.drawnDice = [];
  delete s.shark.drawTarget;
  events.push({type:'DICE_ROLLED',dice:rolled,message:`鲨鱼掷出 ${rolled.length} 颗骰。`});
  s.phase = 'shark-move';
  s.shark.drawWindow = true;
  return null;
}

function rerollsAllowed(s) {
  return (s.shark.growth[0] && s.shark.growth[0].active ? 1 : 0)
    + (s.shark.growth[2] && s.shark.growth[2].active ? 1 : 0);
}

function sharkReroll(s, cmd, events, random) {
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '只有鲨鱼可以重掷';
  const allowed = rerollsAllowed(s);
  if (allowed === 0) return '成长轨尚未解锁重掷';
  if (s.phase !== 'shark-move' || !s.shark.drawWindow || s.pendingTrap || s.pendingFraud || s.confrontation?.active) return '只能在掷骰后、放置或移动前的重掷窗口内重掷';
  const remaining = allowed - s.shark.rerollsUsed;
  if (remaining <= 0) return '本回合重掷次数已用完';
  const dieIds = Array.isArray(cmd.dieIds) ? cmd.dieIds : [];
  if (dieIds.length === 0 || dieIds.length > remaining) return `本回合还可重掷 ${remaining} 颗骰`;
  const results = [];
  for (const dieId of dieIds) {
    const die = s.shark.pool.find((item) => item.id === dieId);
    if (!die) return '骰池中没有该骰';
    const faces = DIE_FACES[die.color] || 6;
    die.value = 1 + random.int(faces);
    results.push({ id: die.id, color: die.color, value: die.value });
  }
  s.shark.rerollsUsed += dieIds.length;
  events.push({
    type: 'DICE_REROLLED',
    dice: results,
    message: `重掷：${results.map((die) => `${DIE_COLOR_NAMES[die.color]} ${die.value}`).join('、')}。`,
  });
  return null;
}

function sharkPlaceCurrent(s, cmd, events) {
  const guard = guardPhase(s, ['shark-move']);
  if (guard) return guard;
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '当前不能放置骰子';
  const die = placementDice(s).find((item) => item.id === cmd.dieId);
  if (!die) return '骰池中没有该骰';
  if (die.color !== 'current') return '只有蓝色水流骰可以放置为水流';
  const space = s.currentSpaces.find((item) => item.id === cmd.spaceId);
  if (!space) return '没有该水流格';
  if (space.index === s.shark.position.space) return '不能在鲨鱼当前所在的水流格放置水流骰';
  if (space.value !== null) return '该水流格已有骰子';
  s.shark.drawWindow = false;
  space.value = die.value;
  space.die = die;
  consumePlacementDie(s, die.id);
  events.push({
    type: 'CURRENT_PLACED',
    spaceId: space.id,
    value: die.value,
    message: `在 ${space.id} 放置水流骰 ${die.value}。`,
  });
  return null;
}

function legalMovementPaths(s) {
  const position=s.shark.position;
  const geometry=CURRENT_SPACE_GEOMETRY[position.space];
  if (!geometry || (position.incoming === null && (position.facing !== 'center' || !geometry.denZoneId)))
    return {moves:[],fallback:[]};
  const currents=Object.fromEntries(s.currentSpaces.map(space=>[space.id,space.value]));
  let turns=DAY_V15_TURNS;
  if (position.reversed && position.incoming !== null) {
    const incoming=DAY_V15_PORTS[geometry.id]?.find(p=>p.id===position.incoming);
    if (!incoming) return {moves:[],fallback:[]};
    turns={...turns,[geometry.id]:{...turns[geometry.id],[position.incoming]:[incoming.id]}};
  }
  return enumeratePortMoves(
    {spaces:CURRENT_SPACE_GEOMETRY.map(space=>space.id),ports:DAY_V15_PORTS,turns},
    {space:geometry.id,incoming:position.incoming},currents,
  );
}

// Swift：在两个正常移动阶段之间经过中间空水流格（B6-4 / 2B-2）；两段水流各自在 legalMovementPaths 内严格递减，跨段无需继续递减。
function swiftMovementPaths(s, available) {
  const result=[];
  const currentValue=id=>s.currentSpaces.find(x=>x.id===id)?.value ?? null;
  for (const first of available.moves) {
    const next={...s,shark:{...s.shark,position:{space:Number(first.destination.slice(4)),facing:'forward',incoming:first.incoming}}};
    for (const second of legalMovementPaths(next).moves) {
      if (second.spaces.some(id=>id===`cur-${s.shark.position.space}` || first.spaces.includes(id))) continue;
      const firstCurrents=first.spaces.filter(id=>currentValue(id)!==null);
      const secondCurrents=second.spaces.filter(id=>currentValue(id)!==null);
      const skipped=[...firstCurrents,...secondCurrents];
      result.push({destination:second.destination,path:[...first.path,...second.path],
        spaces:[...first.spaces,...second.spaces],incoming:second.incoming,skipped});
    }
  }
  return result;
}

function sharkMove(s, cmd, events) {
  const guard = guardPhase(s, ['shark-move']);
  if (guard) return guard;
  const position = s.shark.position;
  const from = position.space;
  if (!Array.isArray(cmd.path)) return '必须选择完整移动路径';
  const available=legalMovementPaths(s);
  const card=cmd.swiftCardId === undefined ? null : s.shark.cards.find(c=>c.id===cmd.swiftCardId && c.cardId==='swift' && !c.used);
  if (cmd.swiftCardId !== undefined && !card) return 'Swift 牌无效';
  const routes=card ? swiftMovementPaths(s,available) : (available.moves.length ? available.moves : available.fallback);
  const route=routes.find(candidate=>JSON.stringify(candidate.path)===JSON.stringify(cmd.path)
    && (cmd.destination===undefined || candidate.destination===cmd.destination));
  if (!route) return '该移动路径不合法';
  if (card) { const activated = activateAvailableCard(s, card, events); if (activated) return activated; }
  s.shark.drawWindow = false;
  const fallback=Boolean(route.removeToBag);
  const destination=Number(route.destination.slice(4));
  const skipped=fallback ? [] : (route.skipped ?? route.spaces.slice(0,-1));
  if (card) { card.used=true; events.push({type:'SHARK_CARD_USED',cardId:card.id,effect:'swift',message:'使用 Swift 额外移动一格。'}); }
  if (fallback) {
    const space=s.currentSpaces[destination];
    s.shark.bag.push(space.die);
    space.die=null;
    space.value=null;
    events.push({type:'CURRENT_RETURNED',spaceId:route.destination,message:`无法正常移动：${route.destination} 的水流骰放回骰袋。`});
  }
  position.space = destination;
  position.facing = 'forward';
  position.incoming = route.incoming;
  position.reversed = false;
  events.push({
    type: 'SHARK_MOVED',
    from,
    to: destination,
    skipped: skipped.length,
    path: [...route.path],
    message: `鲨鱼从 cur-${from} 移动到 cur-${destination}${skipped.length ? `（越过 ${skipped.length} 个水流）` : ''}。`,
  });

  if (skipped.length > 0) {
    // 只把越过的第一颗水流骰放到成长轨（规则书 p.13）。
    const first = s.currentSpaces.find(space=>space.id===skipped[0]);
    const die = first.die;
    first.die = null;
    first.value = null;
    s.pendingGrowth.push({die, source:'水流'});
  }

  if (s.phase !== 'gameover') s.phase = 'shark-actions';
  return null;
}

function sharkAdjacentZones(s) {
  return CURRENT_SPACE_GEOMETRY[s.shark.position.space]?.adjacentZones ?? [];
}

function zoneInRange(s, zoneId) {
  return sharkAdjacentZones(s).includes(zoneId);
}

// 规则书 p.14：只能打击隐藏方块或已揭示的章鱼。
function canStrikeBlock(block) {
  return Boolean(block && (block.visibility === 'hidden' || block.type === 'octopus'));
}

function sharkSearch(s, cmd, events) {
  if (s.actionPlacementClosed) return '本回合已结束放置';
  const guard = guardPhase(s, ['shark-actions']);
  if (guard) return guard;
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '当前不能放置骰子';
  const die = placementDice(s).find((item) => item.id === cmd.dieId);
  if (!die) return '骰池中没有该骰';
  if (die.color !== 'search') return '搜索必须使用黄色搜索骰';
  const zone = findZone(s, cmd.zoneId);
  if (!zone) return '没有该区域';
  if (!zoneInRange(s, zone.id)) return '只能搜索鲨鱼所在水流格正交相邻的区域';
  if (die.value < zone.value) return `骰子点数 ${die.value} 小于区域值 ${zone.value}`;
  const block = zone.blockId ? s.blocks[zone.blockId] : null;
  if (!block) return '该区域没有方块';
  if (block.visibility !== 'hidden') return '只能搜索隐藏方块';

  if ((s.stagedActions || []).some(item => item.zoneId === zone.id)) return '该区域已有骰子';
  consumePlacementDie(s, die.id);
  (s.stagedActions ||= []).push({die: clone(die), zoneId: zone.id, type:'SEARCH'});
  events.push({type:'ACTION_DIE_PLACED', zoneId:zone.id, die:clone(die), message:`搜索骰放置于 ${zone.id}。`});
  return null;
}

function resolveSearch(s, die, zone, block, events) {
  block.visibility = 'revealed';
  s.pendingGrowth.push({die, source:'搜索'});

  events.push({
    type: 'BLOCK_SEARCHED',
    zoneId: zone.id,
    blockType: block.type,
    message: `搜索 ${zone.id}：${blockLabel(block)}。`,
  });

  if (block.type === 'trap') {
    s.pendingTrap = { type: block.subtype, zoneId: zone.id };
    events.push({
      type: 'TRAP_TRIGGERED',
      trapType: block.subtype,
      zoneId: zone.id,
      message: `触发陷阱：${TRAPS[block.subtype].name}。`,
    });
    if (s.phase !== 'gameover') s.phase = 'trap';
    return null;
  }
  if (block.type === 'octopus') {
    // 规则书 p.14：黄骰搜索到章鱼只告知位置，不产生对峙或其它效果。
    events.push({
      type: 'OCTOPUS_FOUND',
      zoneId: zone.id,
      message: `搜索到章鱼：现在知道它在 ${zone.id}；搜索不产生对峙。`,
    });
    offerFraudOnOctopusSearch(s, zone, block, events);
  }
  return null;
}

// S2-2 欺诈：搜索揭示不在中央的章鱼时提供可选发动窗口（B6-3）。
function offerFraudOnOctopusSearch(s, zone, block, events) {
  if (block.type !== 'octopus') return;
  const center = findZone(s, 'center');
  if (!center || !center.blockId || center.blockId === block.id) return;
  const fraudCards = s.shark.cards.filter((item) => item.cardId === 'fraud' && !item.used && canOfferCard(s, item));
  if (!fraudCards.length) return;
  s.pendingFraud = { searchZoneId: zone.id };
  if (s.phase !== 'gameover') s.phase = 'fraud';
  events.push({
    type: 'FRAUD_OFFERED',
    zoneId: zone.id,
    message: `搜索在 ${zone.id} 揭示章鱼：可选择使用「欺诈」将其与中央区域方块交换，或放弃。`,
  });
}

function sharkFraud(s, cmd, events) {
  const guard = guardPhase(s, ['fraud']);
  if (guard) return guard;
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '只有鲨鱼可以使用欺诈';
  if (!s.pendingFraud) return '当前没有待处理的欺诈选择';
  const card = s.shark.cards.find((item) => item.id === cmd.cardId && item.cardId === 'fraud' && !item.used);
  if (!card) return '欺诈牌不可用';
  const zone = findZone(s, s.pendingFraud.searchZoneId);
  const center = findZone(s, 'center');
  const block = zone?.blockId ? s.blocks[zone.blockId] : null;
  if (!zone || !center || !center.blockId || !block || block.type !== 'octopus' || center.blockId === block.id) {
    return '当前不满足欺诈交换条件';
  }
  const activated = activateAvailableCard(s, card);
  if (activated) return activated;
  const centerBlockId = center.blockId;
  swapBlocks(s, zone.id, 'center');
  card.used = true;
  s.pendingFraud = null;
  events.push({
    type: 'SHARK_CARD_USED',
    cardId: card.id,
    effect: 'fraud',
    octopusZone: 'center',
    searchZone: zone.id,
    centralBlockId: centerBlockId,
    message: '使用欺诈：搜索揭示章鱼，将其与中央区域方块交换。',
  });
  events.push({
    type: 'BLOCKS_SWAPPED',
    zones: [zone.id, 'center'],
    message: `欺诈交换 ${zone.id} 与中央区域的方块。`,
  });
  resumeStagedActions(s, events);
  return null;
}

function sharkSkipFraud(s, cmd, events) {
  const guard = guardPhase(s, ['fraud']);
  if (guard) return guard;
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '只有鲨鱼可以放弃欺诈';
  if (!s.pendingFraud) return '当前没有待处理的欺诈选择';
  const zoneId = s.pendingFraud.searchZoneId;
  s.pendingFraud = null;
  events.push({
    type: 'FRAUD_SKIPPED',
    zoneId,
    message: '鲨鱼放弃使用欺诈。',
  });
  resumeStagedActions(s, events);
  return null;
}

function sharkStrike(s, cmd, events) {
  if (s.actionPlacementClosed) return '本回合已结束放置';
  const guard = guardPhase(s, ['shark-actions']);
  if (guard) return guard;
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '当前不能放置骰子';
  const die = placementDice(s).find((item) => item.id === cmd.dieId);
  if (!die) return '骰池中没有该骰';
  if (die.color !== 'strike') return '打击必须使用红色打击骰';
  const zone = findZone(s, cmd.zoneId);
  if (!zone) return '没有该区域';
  if (!zoneInRange(s, zone.id)) return '只能打击鲨鱼所在水流格正交相邻的区域';
  if (die.value < zone.value) return `骰子点数 ${die.value} 小于区域值 ${zone.value}`;
  const block = zone.blockId ? s.blocks[zone.blockId] : null;
  if (!block) return '该区域没有方块';

  if (!canStrikeBlock(block)) return '只能打击隐藏方块或已揭示的章鱼';
  if ((s.stagedActions || []).some(item => item.zoneId === zone.id)) return '该区域已有骰子';
  consumePlacementDie(s, die.id);
  (s.stagedActions ||= []).push({die: clone(die), zoneId: zone.id, type:'STRIKE'});
  events.push({type:'ACTION_DIE_PLACED', zoneId:zone.id, die:clone(die), message:`打击骰放置于 ${zone.id}。`});
  return null;
}

function resolveStrike(s, die, zone, block, events) {
  block.visibility = 'revealed';
  events.push({
    type: 'BLOCK_STRUCK',
    zoneId: zone.id,
    blockType: block.type,
    message: `打击 ${zone.id}：${blockLabel(block)}。`,
  });

  if (block.type === 'octopus') {
    // 规则书 p.17：逃脱只是「本次未分胜负」；双方剩余对峙牌与第几次对峙要留到下一次打击。
    const previous = s.confrontation;
    const round = previous ? previous.round : 1;
    const remaining = previous
      ? previous.remaining
      : { octopus: [...CONFRONTATION_COLORS], shark: [...CONFRONTATION_COLORS] };
    if (
      Array.isArray(remaining.octopus)
      && Array.isArray(remaining.shark)
      && remaining.octopus.length === 1
      && remaining.shark.length === 1
      && remaining.octopus[0] === remaining.shark[0]
    ) {
      const color = remaining.shark[0];
      const counter = CONFRONTATION_STRATEGIES[color]?.counter ?? null;
      s.confrontation = {
        active: false,
        round,
        remaining,
        chosen: { octopus: color, shark: color },
        die,
        lastResult: {
          round,
          octopusColor: color,
          sharkColor: color,
          outcome: 'shark-win',
          winner: 'shark',
          counterCard: counter?.card ?? null,
          counterName: counter?.name ?? null,
          octopusStrategy: CONFRONTATION_STRATEGIES[color]?.name ?? null,
          autoMatched: true,
        },
        pendingStrategy: null,
      };
      events.push({
        type: 'CONFRONTATION_RESOLVED',
        ...s.confrontation.lastResult,
        message: `仅剩最后 1 对同色对峙牌（${COLOR_NAMES[color] || color}）：自动匹配，鲨鱼打出${counter ? `${counter.card}（${counter.name}）` : '反制牌'}并赢得整局。`,
      });
      endGame(s, 'shark', 'confrontation', events);
      return null;
    }
    s.confrontation = {
      active: true,
      round,
      remaining,
      chosen: { octopus: null, shark: null },
      die,
      lastResult: previous ? previous.lastResult : null,
    };
    s.phase = 'confrontation';
    events.push({
      type: 'CONFRONTATION_STARTED',
      round: s.confrontation.round,
      message: `打击到章鱼：进入对峙（第 ${s.confrontation.round} 次），双方秘密选择颜色。`,
    });
    return null;
  }

  // 规则书 p.14：打击其它方块（含陷阱）后，红骰立即放上 Hunger Track。
  const over = placeHungerDie(s, die, events);
  if (over) return null;

  if (block.type === 'trap') {
    s.pendingTrap = { type: block.subtype, zoneId: zone.id };
    events.push({
      type: 'TRAP_TRIGGERED',
      trapType: block.subtype,
      zoneId: zone.id,
      message: `触发陷阱：${TRAPS[block.subtype].name}。`,
    });
    s.phase = 'trap';
  }
  return null;
}

function endActionPlacement(s, cmd, events) {
  const guard = guardPhase(s, ['shark-actions']);
  if (guard) return guard;
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '只有鲨鱼可以结束放置';
  if (!s.stagedActions?.length) return '没有待揭示的骰子';
  s.actionPlacementClosed = true;
  s.phase = 'shark-reveal';
  events.push({type:'ACTION_PLACEMENT_ENDED', message:'放置结束，请选择揭示目标。'});
  return null;
}

function isStagedActionValid(s, action) {
  const zone = findZone(s, action?.zoneId);
  const block = zone?.blockId ? s.blocks[zone.blockId] : null;
  if (!block || !zoneInRange(s, zone.id)) return false;
  const kind = action.type ?? (action.die?.color === 'strike' ? 'STRIKE' : 'SEARCH');
  return kind === 'SEARCH' ? block.visibility === 'hidden' : canStrikeBlock(block);
}

function revealAction(s, cmd, events) {
  const guard = guardPhase(s, ['shark-reveal']);
  if (guard) return guard;
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '只有鲨鱼可以选择揭示';
  const index = (s.stagedActions || []).findIndex(item => item.zoneId === cmd.zoneId && item.die.id === cmd.dieId);
  if (index < 0) return '没有该待揭示骰子';
  const action = s.stagedActions.splice(index, 1)[0];
  const zone = findZone(s, action.zoneId);
  const block = zone?.blockId ? s.blocks[zone.blockId] : null;
  const kind = action.type ?? (action.die?.color === 'strike' ? 'STRIKE' : 'SEARCH');
  if (!isStagedActionValid(s, action)) {
    s.shark.bag.push(action.die);
    events.push({type:'ACTION_DIE_RETURNED',zoneId:action.zoneId,dieId:action.die.id,message:'目标不再有效，骰子回袋。'});
  } else if (kind === 'SEARCH') resolveSearch(s, action.die, zone, block, events);
  else resolveStrike(s, action.die, zone, block, events);
  if (s.phase === 'shark-reveal' && !s.stagedActions.length) {
    s.phase = 'shark-actions';
    checkNoStrikeDieHopeless(s, events);
  }
  return null;
}

function resumeStagedActions(s, events) {
  if (s.phase === 'gameover') return;
  const remaining = [];
  for (const action of s.stagedActions || []) {
    if (isStagedActionValid(s, action)) remaining.push(action);
    else {
      s.shark.bag.push(action.die);
      events.push({type:'ACTION_DIE_RETURNED',zoneId:action.zoneId,dieId:action.die.id,message:'目标不再有效，骰子回袋。'});
    }
  }
  s.stagedActions = remaining;
  s.phase = remaining.length ? 'shark-reveal' : 'shark-actions';
  if (remaining.length === 0) checkNoStrikeDieHopeless(s, events);
}

function enterSharkEnergyPhase(s, events) {
  s.shark.energySpent = 0;
  s.shark.energyPurchased = 0;
  s.shark.marketRefreshUsed = false;
  s.shark.marketRefreshMustBuy = false;
  s.shark.energyBonus = energyBonusFor(s);
  s.phase = 'shark-energy';
  s.activeRole = 'shark';
  const total = storedEnergyTotal(s);
  events.push({
    type: 'ENERGY_PHASE_STARTED',
    count: s.shark.storedEnergy.length,
    total,
    bonus: s.shark.energyBonus,
    message: `进入 ENERGY 阶段：${s.shark.storedEnergy.length} 颗储能骰，共 ${total} 点${s.shark.energyBonus ? `（成长板 2 额外 +${s.shark.energyBonus} 点）` : ''}。`,
  });
  checkNoStrikeDieHopeless(s, events);
}

function sharkEndTurn(s, cmd, events) {
  if (s.stagedActions?.length) return '必须先揭示已放置的骰子';
  const guard = guardPhase(s, ['shark-actions']);
  if (guard) return guard;
  for (const item of s.pendingGrowth) addGrowthDie(s, item.die, events, item.source);
  s.pendingGrowth = [];
  const freeSlots = ENERGY_SLOTS - s.shark.storedEnergy.length;
  if (freeSlots > 0 && s.shark.pool.length > freeSlots) {
    s.phase = 'shark-energy-store-choice';
    s.activeRole = 'shark';
    events.push({
      type: 'ENERGY_STORE_CHOICE_REQUIRED',
      required: freeSlots,
      available: s.shark.pool.length,
      message: `储能区仅剩 ${freeSlots} 个空位：选择要储存的骰子，其余回到骰袋。`,
    });
    return null;
  }

  let stored = 0;
  let returned = 0;
  for (const die of s.shark.pool) {
    if (s.shark.storedEnergy.length >= ENERGY_SLOTS) {
      s.shark.bag.push(die);
      returned += 1;
    } else {
      s.shark.storedEnergy.push({ id: die.id, color: die.color, value: die.value });
      stored += 1;
    }
  }
  s.shark.pool = [];
  events.push({
    type: 'ENERGY_STORED',
    count: stored,
    message: `${stored} 颗剩余骰放入储存能量区。`,
  });
  if (returned) events.push({ type: 'ENERGY_DICE_RETURNED', count: returned, message: `${returned} 颗因储能区已满而回到骰袋。` });
  enterSharkEnergyPhase(s, events);
  return null;
}

function sharkStoreEnergyDice(s, cmd, events) {
  const guard = guardPhase(s, ['shark-energy-store-choice']);
  if (guard) return guard;
  const required = ENERGY_SLOTS - s.shark.storedEnergy.length;
  const ids = cmd.dieIds;
  if (!Array.isArray(ids) || ids.length !== required) return `必须恰好选择 ${required} 颗骰存入储能区`;
  if (new Set(ids).size !== ids.length) return '不能重复选择同一颗骰';
  const selected = new Set(ids);
  if (ids.some((id) => !s.shark.pool.some((die) => die.id === id))) return '选择中包含不在鲨鱼骰池的骰子';

  let stored = 0;
  let returned = 0;
  for (const die of s.shark.pool) {
    if (selected.has(die.id)) {
      s.shark.storedEnergy.push({ id: die.id, color: die.color, value: die.value });
      stored += 1;
    } else {
      s.shark.bag.push(die);
      returned += 1;
    }
  }
  s.shark.pool = [];
  events.push({ type: 'ENERGY_STORED', count: stored, message: `选择的 ${stored} 颗骰放入储存能量区。` });
  events.push({ type: 'ENERGY_DICE_RETURNED', count: returned, message: `未选择的 ${returned} 颗骰回到骰袋。` });
  enterSharkEnergyPhase(s, events);
  return null;
}

function storedEnergyTotal(s) {
  return s.shark.storedEnergy.reduce((sum, die) => sum + die.value, 0);
}

/**
 * 成长板 2 的额外能量：
 * - 必须已解锁，且储能区至少 1 颗骰（FAQ：Tile 2 需要有储能骰才能使用）。
 * - 只在花费的储能点数为 1–5 时给 5 点。
 * 在进入 ENERGY 时锁定一次，换牌降 1 点不会追溯改变本次预算；
 * 规则书/FAQ 未写明换牌后的追溯，这里按“进入阶段时的花费额”处理，属显式解读。
 */
function energyBonusFor(s) {
  if (!s.shark.growth?.[1]?.active) return 0;
  if (s.shark.storedEnergy.length === 0) return 0;
  const total = storedEnergyTotal(s);
  return total >= 1 && total <= 5 ? ENERGY_BONUS_PIPS : 0;
}

/** 本次 ENERGY 的可用购买预算（储能点数 + 成长板 2 加成）。 */
function energyBudget(s) {
  return storedEnergyTotal(s) + (s.shark.energyBonus ?? 0);
}

function sharkCardPurchasable(card) {
  return Boolean(
    card
      && typeof card.id === 'string'
      && typeof card.name === 'string'
      && Number.isInteger(card.cost)
      && card.cost >= 0
      && Array.isArray(card.dice)
      && card.dice.every((color) => ['current', 'search', 'strike'].includes(color)),
  );
}
function sharkSupplyEnough(s, card) {
  const need={};
  for(const color of card?.dice??[])need[color]=(need[color]??0)+1;
  return Object.entries(need).every(([color,count])=>s.shark.supply.filter(d=>d.color===color).length>=count);
}
function sharkCardBuyable(s, card) {
  return sharkCardPurchasable(card);
}

function chooseCombinations(items, count) {
  const result = [];
  function visit(start, chosen) {
    if (chosen.length === count) {
      result.push([...chosen]);
      return;
    }
    const needed = count - chosen.length;
    for (let index = start; index <= items.length - needed; index += 1) {
      chosen.push(items[index]);
      visit(index + 1, chosen);
      chosen.pop();
    }
  }
  if (Number.isInteger(count) && count >= 0 && count <= items.length) visit(0, []);
  return result;
}

function affordableSharkCards(s) {
  const remaining = energyBudget(s) - s.shark.energySpent;
  return s.shark.market.filter(
    (card) => sharkCardBuyable(s, card) && card.cost <= remaining && (card.cost === 0 || s.shark.storedEnergy.length > 0),
  );
}

function energyBlockedReason(s) {
  if (s.phase === 'shark-energy' && s.shark.energyPurchased === 0
      && s.shark.storedEnergy.length >= ENERGY_SLOTS && affordableSharkCards(s).length === 0
      // 牌列完全为空：没有任何可用牌可供购买（FAQ p.18 的“买不起任何可用牌”），不因缺牌表而卡死。
      // 只有在场牌位存在数据未录入、无法判断价格时才保守阻塞。
      && s.shark.market.some((card) => !sharkCardPurchasable(card))) {
    return '市场牌数据不完整，无法判断是否有买得起的牌，暂不能结束 ENERGY。';
  }
  return null;
}

const SHARK_TURN_HOSTILE_PHASES = [
  'shark-draw',
  'shark-draw-recycle',
  'shark-pre-roll',
  'shark-move',
  'shark-actions',
  'shark-reveal',
  'shark-energy-store-choice',
  'shark-energy',
];

function canActivateHostile(s) {
  if (!s || s.phase === 'gameover' || s.activeRole !== 'shark') return false;
  if (!SHARK_TURN_HOSTILE_PHASES.includes(s.phase)) return false;
  if (s.pendingTrap || s.pendingFraud || s.confrontation?.active || s.shark?.pendingAdventure || s.pendingShuffle) return false;
  const remaining = s.confrontation?.remaining;
  if (!remaining || !Array.isArray(remaining.octopus) || !remaining.octopus.length) return false;
  if (isLastMatchingConfrontationPair(s)) return false;
  return true;
}

// S3-3 敌视：主动在鲨鱼回合内任意时机发动，随机翻出并废弃一张剩余章鱼对峙牌及同色鲨鱼对峙牌（B6-2）。
function sharkHostile(s, cmd, events, random) {
  if (s.activeRole !== 'shark' || (cmd.role !== undefined && cmd.role !== 'shark')) return '只有鲨鱼可以使用敌视';
  if (!SHARK_TURN_HOSTILE_PHASES.includes(s.phase) || s.pendingTrap || s.pendingFraud || s.confrontation?.active || s.shark.pendingAdventure || s.pendingShuffle) {
    return '当前不能使用敌视';
  }
  const card = s.shark.cards.find((c) => c.id === cmd.cardId && c.cardId === 'hostile' && !c.used);
  if (!card) return '敌视牌不可用';
  const remaining = s.confrontation?.remaining;
  if (!remaining || !Array.isArray(remaining.octopus) || !remaining.octopus.length) return '没有剩余章鱼对峙牌，不能使用敌视';
  if (isLastMatchingConfrontationPair(s)) return '仅剩最后 1 对同色对峙牌，禁用敌视效果';
  const activated = activateAvailableCard(s, card);
  if (activated) return activated;
  const revealed = shuffleInPlace([...remaining.octopus], random)[0];
  remaining.octopus = remaining.octopus.filter((color) => color !== revealed);
  const sharkHadMatch = remaining.shark.includes(revealed);
  if (sharkHadMatch) remaining.shark = remaining.shark.filter((color) => color !== revealed);
  card.used = true;
  events.push({
    type: 'HOSTILE_TRIGGERED',
    cardId: card.id,
    color: revealed,
    octopusTrashed: true,
    sharkTrashed: sharkHadMatch,
    message: `敌视：随机翻出并废弃章鱼${revealed}对峙牌${sharkHadMatch ? `，并废弃对应鲨鱼${revealed}对峙牌` : '；对应鲨鱼对峙牌已不存在'}。`,
  });
  return null;
}

function sharkBuyCard(s, cmd, events) {
  const guard = guardPhase(s, ['shark-energy']);
  if (guard) return guard;
  if (s.shark.pendingAdventure) return '请先完成当前的冒险选择';
  const index = s.shark.market.findIndex((card) => card.id === cmd.marketCardId);
  if (index < 0) return '市场中没有该鲨鱼牌';
  const card = s.shark.market[index];
  if (!sharkCardPurchasable(card)) return '该鲨鱼牌的数据尚未录入，不能购买';
  if (card.cost > 0 && s.shark.storedEnergy.length === 0) return '没有储能骰，不能购买非 0 费牌';
  if (card.cost > energyBudget(s) - s.shark.energySpent) return '储能点数不足以购买该牌';

  // 固定事务顺序：校验支付 → 取可得供应骰（0..N）→ 加牌/骰 → 从 deck 补市场。
  s.shark.market.splice(index, 1);
  const addedDice = takeSharkSupplyDice(s, card);
  const purchased = { ...clone(card), used: false };
  s.shark.cards.push(purchased);
  s.shark.bag.push(...addedDice);
  s.shark.energySpent += card.cost;
  s.shark.energyPurchased += 1;
  events.push({
    type: 'SHARK_CARD_BOUGHT',
    cardId: card.id,
    cost: card.cost,
    dice: addedDice.map((die) => ({ ...die })),
    message: `购买 ${card.name}（费用 ${card.cost}），${addedDice.length ? `新增 ${addedDice.length} 颗骰` : '未新增骰子'}。`,
  });
  if (s.shark.deck.length > 0) {
    s.shark.market.push(s.shark.deck.shift());
    events.push({ type: 'SHARK_MARKET_REFILLED', message: '鲨鱼牌列已从牌库补充。' });
  }
  return null;
}

function sharkRefreshCard(s, cmd, events) {
  const guard = guardPhase(s, ['shark-energy']);
  if (guard) return guard;
  if (s.shark.pendingAdventure) return '请先完成当前的冒险选择';
  if (s.shark.marketRefreshUsed) return '本次 ENERGY 阶段已经换过牌';
  if (s.shark.deck.length === 0) return '鲨鱼牌库没有可补充的牌';
  const cardIndex = s.shark.market.findIndex((card) => card.id === cmd.marketCardId);
  if (cardIndex < 0) return '市场中没有该鲨鱼牌';
  const die = s.shark.storedEnergy.find((item) => item.id === cmd.energyDieId);
  if (!die) return '没有该储能骰';
  if (die.value <= 1) return '换牌会使该骰低于 1 点';
  if (energyBudget(s) - 1 < s.shark.energySpent) return '剩余储能不足以支付换牌点数';

  die.value -= 1;
  const replaced = s.shark.market[cardIndex];
  s.shark.discard.push(replaced);
  s.shark.market[cardIndex] = s.shark.deck.shift();
  s.shark.marketRefreshUsed = true;
  events.push({
    type: 'SHARK_MARKET_CARD_REPLACED',
    discardedCardId: replaced.id,
    energyDieId: die.id,
    remainingEnergy: energyBudget(s) - s.shark.energySpent,
    message: `降低储能骰 1 点并替换市场牌 ${replaced.name}。`,
  });
  return null;
}

function sharkEndEnergy(s, cmd, events) {
  const guard = guardPhase(s, ['shark-energy']);
  if (guard) return guard;
  if (s.shark.pendingAdventure) return '请先完成当前的冒险选择';

  // 只有真正花费储能点数才需要把 1 颗骰放入饥饿轨（规则书 p.16）；0 费牌不算花费。
  if (s.shark.energyPurchased > 0 && s.shark.energySpent > 0) {
    const index = s.shark.storedEnergy.findIndex((die) => die.id === cmd.hungerDieId);
    if (index < 0) return '购买牌后必须选择 1 颗储能骰放入饥饿轨';
    const [hungerDie] = s.shark.storedEnergy.splice(index, 1);
    for (const die of s.shark.storedEnergy) s.shark.bag.push(die);
    s.shark.storedEnergy = [];
    s.shark.energySpent = 0;
    s.shark.energyPurchased = 0;
    s.shark.energyBonus = 0;
    const over = placeHungerDie(s, hungerDie, events);
    if (!over && !checkNoStrikeDieHopeless(s, events)) startOctopusTurn(s, events);
    return null;
  }

  const affordable = affordableSharkCards(s);
  const blockedReason = energyBlockedReason(s);
  if (blockedReason) return blockedReason;
  if (s.shark.storedEnergy.length >= ENERGY_SLOTS && affordable.length > 0) {
    return '有买得起的鲨鱼牌时，3 颗或更多储能骰必须购买';
  }

  if (s.shark.storedEnergy.length >= ENERGY_SLOTS && affordable.length === 0) {
    // 规则书 p.16：储能位已满却买不起任何牌时，全部骰回袋且不进饥饿轨。
    const returned = s.shark.storedEnergy.splice(0);
    for (const die of returned) s.shark.bag.push(die);
    events.push({
      type: 'ENERGY_RETURNED',
      count: returned.length,
      message: '没有买得起的鲨鱼牌，储能骰全部回到骰袋，不增加饥饿。',
    });
  }
  s.shark.energySpent = 0;
  s.shark.energyPurchased = 0;
  s.shark.energyBonus = 0;
  if (!checkNoStrikeDieHopeless(s, events)) startOctopusTurn(s, events);
  return null;
}

/* ---------------- 陷阱 / 对峙 ---------------- */

function observantPending(s) {
  return s.phase === 'trap' && s.activeRole === 'shark' && s.pendingTrap && !s.pendingTrap.observantDeclined && s.shark.cards.some(c => c.cardId === 'observant' && !c.used);
}

function skipObservant(s, cmd) {
  if (cmd.role !== 'shark' || !observantPending(s)) return '当前不能跳过 Observant';
  s.pendingTrap.observantDeclined = true;
  return null;
}

function sharkObservant(s, cmd, events) {
  if (!observantPending(s) || cmd.role !== 'shark') return '当前不能使用 Observant';
  const card = s.shark.cards.find(c => c.id === cmd.cardId && c.cardId === 'observant' && !c.used);
  if (!card) return 'Observant 的牌不可用';
  const activated = activateAvailableCard(s, card, events); if (activated) return activated;
  card.used = true;
  const trapType = s.pendingTrap.type;
  s.pendingTrap = null;
  resumeStagedActions(s, events);
  events.push({type:'SHARK_CARD_USED',cardId:card.id,effect:'observant',trapType,message:'使用 Observant：忽略陷阱效果。'});
  return null;
}

function moveSharkDenCandidates(s) {
  const otherDens = s.currentSpaces.filter(
    (space) => CURRENT_SPACE_GEOMETRY[space.index].denZoneId && space.index !== s.shark.position.space,
  );
  const freeOtherDens = otherDens.filter((den) => den.value === null);
  return freeOtherDens.length > 0 ? freeOtherDens : otherDens;
}

function resolveTrap(s, cmd, events) {
  const guard = guardPhase(s, ['trap']);
  if (guard) return guard;
  if (cmd.role === undefined) return '旧格式陷阱命令缺少决策角色，不能安全重放';
  if (cmd.role !== 'octopus') return '只有章鱼可以选择陷阱效果';
  if (observantPending(s)) return '鲨鱼须先决定是否使用 Observant';
  const trap = s.pendingTrap;
  if (!trap) return '没有待结算的陷阱';
  const choice = cmd.choice && typeof cmd.choice === 'object' ? cmd.choice : {};

  if (trap.type === 'hide-2') {
    if (choice.zoneIds !== undefined && !Array.isArray(choice.zoneIds)) return 'hide-2 需要区域数组参数';
    const zoneIds = Array.isArray(choice.zoneIds) ? choice.zoneIds : [];
    if (zoneIds.length > 2) return '至多隐藏 2 个方块';
    if (new Set(zoneIds).size !== zoneIds.length) return '不能重复选择同一个区域';
    if (zoneIds.includes(trap.zoneId)) return '该陷阱方块不能被此效果隐藏';
    for (const zoneId of zoneIds) {
      const block = blockAtZone(s, zoneId);
      if (!block) return '所选区域没有方块';
      if (block.visibility !== 'revealed') return '所选区域的方块已隐藏';
    }
    for (const zoneId of zoneIds) {
      blockAtZone(s, zoneId).visibility = 'hidden';
      events.push({ type: 'BLOCK_HIDDEN', zoneId, message: `陷阱效果：隐藏 ${zoneId} 的方块。` });
    }
  } else if (trap.type === 'discard-1-current') {
    const occupied = s.currentSpaces.filter((space) => space.value !== null);
    if (occupied.length === 0) {
      events.push({ type: 'TRAP_NO_EFFECT', trapType: trap.type, message: '场上没有水流骰，陷阱无效果。' });
    } else {
      const space = s.currentSpaces.find((item) => item.id === choice.spaceId);
      if (!space || space.value === null) return '需要选择 1 个有骰子的水流格';
      s.shark.bag.push(space.die);
      space.die = null;
      space.value = null;
      events.push({
        type: 'CURRENT_DISCARDED',
        spaceId: space.id,
        count: 1,
        message: `陷阱效果：弃掉 ${space.id} 的水流骰。`,
      });
    }
  } else if (trap.type === 'discard-2-currents') {
    const occupied = s.currentSpaces.filter((space) => space.value !== null);
    if (choice.spaceIds !== undefined && !Array.isArray(choice.spaceIds)) return 'discard-2-currents 需要水流格数组参数';
    const spaceIds = Array.isArray(choice.spaceIds) ? choice.spaceIds : [];
    if (occupied.length > 0 && spaceIds.length < 1) return '场上存在水流骰时，至少弃 1 个水流';
    if (spaceIds.length > 2) return '至多弃 2 个水流';
    const unique = [...new Set(spaceIds)];
    if (unique.length !== spaceIds.length) return '不能重复选择同一个水流格';
    for (const spaceId of spaceIds) {
      const space = s.currentSpaces.find((item) => item.id === spaceId);
      if (!space || space.value === null) return '只能弃掉有骰子的水流格';
    }
    for (const spaceId of spaceIds) {
      const space = s.currentSpaces.find((item) => item.id === spaceId);
      s.shark.bag.push(space.die);
      space.die = null;
      space.value = null;
    }
    events.push({
      type: 'CURRENT_DISCARDED',
      spaceIds,
      count: spaceIds.length,
      message: `陷阱效果：弃掉 ${spaceIds.length} 个水流骰。`,
    });
  } else if (trap.type === 'move-shark-to-den') {
    const space = s.currentSpaces.find((item) => item.id === choice.spaceId);
    if (!space) return '需要选择一个巢穴水流格';
    if (!CURRENT_SPACE_GEOMETRY[space.index].denZoneId) return '只能移动到巢穴格';
    if (space.index === s.shark.position.space) return '不能选择鲨鱼当前所在的巢穴';
    const denCandidates = moveSharkDenCandidates(s);
    if (!denCandidates.some((den) => den.id === space.id)) return '存在其它空巢穴，不能选择有水流骰的巢穴';
    // 规则书 p.11：其余巢穴都被水流骰占据时，移除其中一个并把这颗骰放回骰袋。
    if (space.value !== null) {
      s.shark.bag.push(space.die);
      space.die = null;
      space.value = null;
      events.push({
        type: 'CURRENT_RETURNED',
        spaceId: space.id,
        message: `其余巢穴格均被水流骰占据：${space.id} 的骰子放回骰袋。`,
      });
    }
    const from = s.shark.position.space;
    s.shark.position.space = space.index;
    s.shark.position.facing = 'center';
    s.shark.position.incoming = null;
    s.shark.position.reversed = false;
    events.push({
      type: 'SHARK_MOVED_TO_DEN',
      from,
      to: space.index,
      message: `陷阱效果：鲨鱼被移回巢穴 cur-${space.index}。`,
    });
  } else {
    return '未知陷阱类型';
  }

  events.push({
    type: 'TRAP_RESOLVED',
    trapType: trap.type,
    message: `陷阱结算完成：${TRAPS[trap.type].name}。`,
  });
  s.pendingTrap = null;
  resumeStagedActions(s, events);
  return null;
}

function confrontationChoice(s, cmd, events) {
  const guard = guardPhase(s, ['confrontation']);
  if (guard) return guard;
  const confrontation = s.confrontation;
  if (!confrontation || !confrontation.active) return '没有进行中的对峙';
  const role = cmd.role;
  if (role !== 'octopus' && role !== 'shark') return 'role 必须是 octopus 或 shark';
  if (confrontation.chosen[role]) return '该方已经选择';
  const color = cmd.color;
  if (!CONFRONTATION_COLORS.includes(color)) return '颜色不合法';
  if (!confrontation.remaining[role].includes(color)) return '该方已没有这个颜色的对峙牌';

  confrontation.chosen[role] = color;
  events.push({
    type: 'CONFRONTATION_CHOSEN',
    role,
    message: `${role === 'octopus' ? '章鱼' : '鲨鱼'}秘密选择了一张对峙牌。`,
  });

  if (!confrontation.chosen.octopus || !confrontation.chosen.shark) return null;

  const octopusColor = confrontation.chosen.octopus;
  const sharkColor = confrontation.chosen.shark;
  const round = confrontation.round;
  const winner = octopusColor === sharkColor ? 'shark' : 'octopus';
  const outcome = `${winner}-win`;
  // 同色 = 鲨鱼打出的正是这张反制牌：取消章鱼的生存策略并立即赢得整局。
  const counter = CONFRONTATION_STRATEGIES[sharkColor]?.counter ?? null;
  confrontation.lastResult = {
    round, octopusColor, sharkColor, outcome, winner,
    counterCard: winner === 'shark' ? counter?.card ?? null : null,
    counterName: winner === 'shark' ? counter?.name ?? null : null,
    octopusStrategy: CONFRONTATION_STRATEGIES[octopusColor]?.name ?? null,
  };
  confrontation.active = false;
  confrontation.pendingStrategy = null;
  events.push({type:'CONFRONTATION_RESOLVED', ...confrontation.lastResult,
    message: winner === 'shark'
      ? `颜色相同：鲨鱼打出${counter ? `${counter.card}（${counter.name}）` : '反制牌'}，取消章鱼的效果并赢得整局。`
      : '颜色不同：章鱼成功逃脱。'});
  if (winner === 'shark') {
    endGame(s, 'shark', 'confrontation', events);
  } else {
    // B2-1：非同色逃脱先将本次打击骰放上饥饿轨；若放满（7 颗）则立即判章鱼赢并跳过生存策略。
    const die = confrontation.die;
    confrontation.die = null;
    const over = die ? placeHungerDie(s, die, events) : false;
    if (over) {
      confrontation.remaining.octopus = confrontation.remaining.octopus.filter((item) => item !== octopusColor);
      confrontation.remaining.shark = confrontation.remaining.shark.filter((item) => item !== octopusColor);
      confrontation.round += 1;
      confrontation.chosen = { octopus: null, shark: null };
      events.push({ type: 'CONFRONTATION_STRATEGY_SKIPPED', reason: 'hunger-full', message: '饥饿轨已满，跳过生存策略。' });
      return null;
    }
    confrontation.pendingStrategy = { color: octopusColor, stage: 'execute' };
    s.phase = 'confrontation-strategy';
  }
  return null;
}

// 当前策略允许的混洗对象：除章鱼本体以外的隐藏方块（章鱼翻开后已重新隐藏，不能算自己）。
function hiddenBlocksExceptOctopus(s) {
  const octopus = blockByType(s, 'octopus');
  return s.zones
    .filter((zone) => zone.blockId && zone.blockId !== octopus?.id)
    .map((zone) => s.blocks[zone.blockId])
    .filter((block) => block.visibility === 'hidden');
}

function strategyDens(s) {
  return s.currentSpaces.filter((space) => CURRENT_SPACE_GEOMETRY[space.index].denZoneId);
}

function beginShuffle(s,zoneIds,source,returnPhase,events,random,cost={paidCost:0,revealedZoneIds:[]}) {
  const bag=zoneIds.map(id=>findZone(s,id).blockId);
  for(const id of zoneIds) {
    const zone=findZone(s,id),block=s.blocks[zone.blockId];
    zone.blockId=null;block.zoneId=null;block.location='shuffle-bag';block.visibility='hidden';
  }
  shuffleInPlace(bag,random);
  s.pendingShuffle={source,returnPhase,...cost,stage:'draw',decisionRole:'octopus',step:s.history.length+1,bag,drawn:null,emptyZones:[...zoneIds],zoneIds:[...zoneIds]};
  events.push({type:'SHUFFLE_STARTED',zoneIds:[...zoneIds],message:`${zoneIds.length} 个隐藏方块入袋；空位：${zoneIds.join('、')}。`});
}

function shuffleCommandError(s,cmd,stage,role) {
  const p=s.pendingShuffle;
  if(!p)return '当前没有待完成的混洗';
  if(cmd.role!==role)return role==='octopus'?'只有章鱼可以盲抽':'只有鲨鱼可以指定空位';
  if(cmd.source!==p.source)return '混洗来源不匹配';
  if(cmd.step!==p.step)return '陈旧的混洗步骤';
  if(p.stage!==stage)return stage==='draw'?'当前不能盲抽':'当前不能放置';
  return null;
}

function shuffleDraw(s,cmd,events) {
  const error=shuffleCommandError(s,cmd,'draw','octopus');if(error)return error;
  if(Object.keys(cmd).some(k=>!['type','role','source','step','label'].includes(k)))return '盲抽不能指定方块';
  const p=s.pendingShuffle;p.drawn=p.bag.pop();s.blocks[p.drawn].location='shuffle-drawn';
  p.stage='place';p.decisionRole='shark';p.step=s.history.length+1;
  events.push({type:'SHUFFLE_DRAWN',message:'章鱼盲抽一块；等待鲨鱼指定空位。'});return null;
}

function shufflePlace(s,cmd,events) {
  const error=shuffleCommandError(s,cmd,'place','shark');if(error)return error;
  if(Object.keys(cmd).some(k=>!['type','role','source','step','zoneId','label'].includes(k)))return '放置不能指定方块';
  const p=s.pendingShuffle;
  if(!p.emptyZones.includes(cmd.zoneId)||findZone(s,cmd.zoneId)?.blockId)return '只能放入本次混洗的空位';
  const block=s.blocks[p.drawn];block.zoneId=cmd.zoneId;block.location='zone';block.visibility='hidden';findZone(s,cmd.zoneId).blockId=block.id;
  p.emptyZones=p.emptyZones.filter(id=>id!==cmd.zoneId);p.drawn=null;
  events.push({type:'SHUFFLE_PLACED',zoneId:cmd.zoneId,message:`鲨鱼指定 ${cmd.zoneId} 放回一块隐藏方块。`});
  if(p.bag.length){p.stage='draw';p.decisionRole='octopus';p.step=s.history.length+1;return null;}
  const returnPhase=p.returnPhase;s.pendingShuffle=null;
  events.push({type:'BLOCKS_SHUFFLED',message:'混洗完成，所有方块隐藏放回。'});
  if(returnPhase==='confrontation-strategy')return finalizeConfrontationStrategy(s,events);
  return null;
}

// 生存策略结算收尾：移除该颜色的双方对峙牌、清理残余打击骰（如构造态直接进策略阶段时）、继续鲨鱼行动。
function finalizeConfrontationStrategy(s, events) {
  const confrontation = s.confrontation;
  const color = confrontation.pendingStrategy.color;
  confrontation.remaining.octopus = confrontation.remaining.octopus.filter((item) => item !== color);
  confrontation.remaining.shark = confrontation.remaining.shark.filter((item) => item !== color);
  confrontation.pendingStrategy = null;
  confrontation.round += 1;
  confrontation.chosen = { octopus: null, shark: null };
  const die = confrontation.die;
  confrontation.die = null;
  events.push({
    type: 'CONFRONTATION_STRATEGY_RESOLVED',
    message: die ? '双方移除该颜色的对峙牌；本次打击骰进入饥饿轨。' : '双方移除该颜色的对峙牌。',
  });
  if (die) {
    const over = placeHungerDie(s, die, events);
    if (over) return null;
  }
  resumeStagedActions(s, events);
  return null;
}

function skipConfrontationStrategy(s, cmd, events) {
  const guard=guardPhase(s,['confrontation-strategy']);
  if (guard) return guard;
  if (cmd.role!=='octopus') return '只有章鱼可以选择不执行生存策略';
  const confrontation=s.confrontation;
  if (!confrontation?.pendingStrategy) return '没有待选择的生存策略';
  const stage = confrontation.pendingStrategy.stage;
  if (stage === 'shuffle') {
    events.push({type:'CONFRONTATION_STRATEGY_SKIPPED',message:'章鱼放弃混洗隐藏方块。'});
  } else {
    events.push({type:'CONFRONTATION_STRATEGY_SKIPPED',message:'章鱼选择不执行生存策略；双方移除对应颜色的对峙牌。'});
  }
  return finalizeConfrontationStrategy(s, events);
}

function confrontationStrategy(s, cmd, events, random) {
  const guard = guardPhase(s, ['confrontation-strategy']);
  if (guard) return guard;
  if (cmd.role !== 'octopus') return '只有章鱼可以执行生存策略';
  const pending = s.confrontation?.pendingStrategy;
  if (!pending) return '没有待选择的生存策略';
  const def = CONFRONTATION_STRATEGIES[pending.color];
  if (!def) return '未知的生存策略';
  const octopus = blockByType(s, 'octopus');

  if (pending.stage === 'shuffle') {
    if (pending.color !== 'yellow') return '当前策略没有混洗步骤';
    if (!cmd.zoneId) return '需要选择一个隐藏方块';
    const zone = findZone(s, cmd.zoneId);
    if (!zone?.blockId) return '所选区域没有方块';
    if (!octopus || zone.id === octopus.zoneId) return '不能与章鱼所在位置混洗';
    const block = s.blocks[zone.blockId];
    if (block.visibility !== 'hidden') return '只能与隐藏方块混洗';
    events.push({ type: 'CONFRONTATION_STRATEGY_EXECUTED', color: pending.color, name: def.name,
      message: `章鱼执行生存策略：${def.name}（与 ${zone.id} 的隐藏方块混洗）。` });
    beginShuffle(s,[octopus.zoneId,block.zoneId],'strategy-yellow','confrontation-strategy',events,random);
    return null;
  }

  if (pending.color === 'turquoise') {
    if (!octopus?.zoneId) return '章鱼不在版图上，无法交换';
    if (!cmd.zoneId) return '需要选择一个相邻方块';
    if (!(ZONE_NEIGHBORS[octopus.zoneId] || []).includes(cmd.zoneId)) return '牺牲触手只能与相邻方块交换';
    const target = findZone(s, cmd.zoneId);
    if (!target?.blockId) return '所选区域没有方块';
    const from = octopus.zoneId;
    events.push({ type: 'CONFRONTATION_STRATEGY_EXECUTED', color: pending.color, name: def.name,
      message: `章鱼执行生存策略：${def.name}（与 ${cmd.zoneId} 的方块交换位置）。` });
    swapBlocks(s, from, cmd.zoneId);
    events.push({ type: 'BLOCK_SWAPPED', zoneIds: [from, cmd.zoneId], message: `章鱼与 ${cmd.zoneId} 的方块交换位置。` });
    return finalizeConfrontationStrategy(s, events);
  }

  if (pending.color === 'red') {
    if (!cmd.spaceId) return '需要选择一个巢穴';
    const space = s.currentSpaces.find((item) => item.id === cmd.spaceId);
    if (!space) return '需要选择一个巢穴水流格';
    if (!CURRENT_SPACE_GEOMETRY[space.index].denZoneId) return '扼制鲨鱼只能把鲨鱼移到巢穴格';
    if (space.index === s.shark.position.space) return '不能选择鲨鱼当前所在的巢穴';
    const dens = moveSharkDenCandidates(s);
    if (!dens.some((den) => den.id === space.id)) return '存在其它空巢穴，不能选择有水流骰的巢穴';
    if (space.value !== null) {
      // 规则书 p.19：其余巢穴都被水流占据时，移除其中一个并把骰子放回骰袋。
      s.shark.bag.push(space.die);
      space.die = null;
      space.value = null;
      events.push({ type: 'CURRENT_RETURNED', spaceId: space.id, message: `其余巢穴格均被水流骰占据：${space.id} 的骰子放回骰袋。` });
    }
    const from = s.shark.position.space;
    s.shark.position = { space: space.index, facing: 'center', incoming: null, reversed: false };
    events.push({ type: 'CONFRONTATION_STRATEGY_EXECUTED', color: pending.color, name: def.name,
      message: `章鱼执行生存策略：${def.name}（鲨鱼被移到 cur-${space.index} 巢穴）。` });
    return finalizeConfrontationStrategy(s, events);
  }

  // 黄色（墨汁遁逃）：先隐藏章鱼，再按「如可能」决定是否进入混洗。
  if (cmd.zoneId || cmd.spaceId) return '隐藏章鱼不需要选择目标';
  if (!octopus) return '章鱼不在版图上';
  events.push({ type: 'CONFRONTATION_STRATEGY_EXECUTED', color: pending.color, name: def.name,
    message: `章鱼执行生存策略：${def.name}（章鱼重新隐藏）。` });
  if (octopus.visibility !== 'hidden') {
    octopus.visibility = 'hidden';
    events.push({ type: 'BLOCK_HIDDEN', zoneId: octopus.zoneId, message: `章鱼重新隐藏。` });
  }
  if (hiddenBlocksExceptOctopus(s).length === 0) return finalizeConfrontationStrategy(s, events);
  pending.stage = 'shuffle';
  return null;
}

/* ------------------------------------------------------------------ */
/* getView                                                             */
/* ------------------------------------------------------------------ */

// 对峙牌是双方同时翻开的，所以颜色和策略名称对双方可见；
// 具体可操作目标（相邻方块、巢穴、可混洗的隐藏方块）只给章鱼。
function strategyView(s, role) {
  const pending = s.confrontation.pendingStrategy;
  const def = CONFRONTATION_STRATEGIES[pending.color] || { card: '未知', name: '未知', text: '' };
  const view = {
    color: pending.color,
    colorName: COLOR_NAMES[pending.color] || pending.color,
    card: def.card,
    name: def.name,
    text: def.text,
    stage: pending.stage,
  };
  if (role !== 'octopus') return view;
  const zones = [];
  const dens = [];
  if (pending.stage === 'shuffle') {
    for (const block of hiddenBlocksExceptOctopus(s)) zones.push(block.zoneId);
  } else if (pending.color === 'turquoise') {
    const octopus = blockByType(s, 'octopus');
    for (const zoneId of (ZONE_NEIGHBORS[octopus?.zoneId] || [])) {
      if (findZone(s, zoneId)?.blockId) zones.push(zoneId);
    }
  } else if (pending.color === 'red') {
    for (const space of moveSharkDenCandidates(s)) dens.push(space.id);
  }
  return { ...view, candidates: { zones, dens } };
}

function blockView(block, role) {
  if (!block) return null;
  if (role === 'octopus') {
    return {
      zoneId: block.zoneId,
      visibility: block.visibility,
      type: block.type,
      subtype: block.subtype,
      label: blockLabel(block),
      used: Boolean(block.used),
    };
  }
  if (block.visibility === 'hidden') {
    // 规则书 p.6：鲨鱼不得看到隐藏方块的图案；视图只保留位置与可见性。
    return { zoneId: block.zoneId, visibility: 'hidden' };
  }
  return {
    zoneId: block.zoneId,
    visibility: 'revealed',
    type: block.type,
    subtype: block.subtype,
    label: blockLabel(block),
    used: Boolean(block.used),
  };
}

function sharkRuntimeSupport(card) {
  if (['reactive','vigilant','daring','hungry','relentless','observant','agile','swift','ruthless','fraud','hostile','cunning','adventure','none'].includes(card.cardId)) return 'shark-implemented';
  return 'shark-not-implemented';
}
function sharkCardView(card) {
  return { ...clone(card), runtimeSupport: sharkRuntimeSupport(card) };
}
function sharkSupportMatrix() {
  return CARD_CATALOG.filter((face) => face.faction === 'shark').map((face) => {
    const card = makeSharkCard(face);
    return { physicalId: face.physicalId, name: face.name, status: sharkRuntimeSupport(card) };
  });
}
let cachedSharkSupportNotice = null;
function sharkSupportNotice() {
  if (cachedSharkSupportNotice !== null) return cachedSharkSupportNotice;
  const matrix = sharkSupportMatrix();
  const group = (status) => matrix.filter((item) => item.status === status).map((item) => item.physicalId);
  const implemented = group('shark-implemented');
  const partial = group('shark-partial');
  const missing = group('shark-not-implemented');
  cachedSharkSupportNotice = `章鱼24张牌效已验收；鲨鱼真实市场与购买已接入；已实现 ${implemented.length} 张：${implemented.join('、')}；部分实现 ${partial.length} 张：${partial.join('、')}；未接入 ${missing.length} 张：${missing.join('、')}；非整局验收。`;
  return cachedSharkSupportNotice;
}

function cardView(entry) {
  const def = cardDef(entry);
  return {
    uid: entry.uid,
    ...(entry.physicalId?{physicalId:entry.physicalId}:{}),
    runtimeSupport:runtimeSupport(entry),
    cardId: def.id,
    name: def.name,
    category: def.category,
    cost: def.cost,
    effect: clone(def.effect),
    food: def.food || null,
    text: def.text,
  };
}

let cachedGeometryTemplate = null;
function geometryView() {
  if (!cachedGeometryTemplate) {
    cachedGeometryTemplate = {
      board: clone(BOARD),
      viewBox: BOARD.viewBox,
      perimeter: CURRENT_SPACE_GEOMETRY.map((space) => ({ x: space.x, y: space.y })),
      currentOrder: CURRENT_SPACE_GEOMETRY.map((space) => space.id),
      zones: ZONE_GEOMETRY.map((zone) => clone(zone)),
      currentSpaces: CURRENT_SPACE_GEOMETRY.map((space) => clone(space)),
      dens: CURRENT_SPACE_GEOMETRY
        .filter((space) => space.denZoneId)
        .map((space) => ({
          spaceId: space.id,
          index: space.index,
          zoneId: space.denZoneId,
          zoneName: space.denZoneName,
          x: space.x,
          y: space.y,
        })),
    };
  }
  return structuredClone(cachedGeometryTemplate);
}

function octopusPublicView(s) {
  return {
    supportNotice:sharkSupportNotice(),
    handCount: s.octopus.hand.length,
    handSize: s.octopus.handSize,
    drawCount: s.octopus.draw.length,
    market: Object.fromEntries(learnPileOptions(s).map(({pile, count, top}) => [pile, {count, top}])),
    discard: s.octopus.discard.map(cardView),
    trash:s.octopus.trash.map(cardView),
    discardCount: s.octopus.discard.length,
    trashCount: s.octopus.trash.length,
    actionsRemaining: s.octopus.actionsRemaining,
    eatLearnedThisTurn: s.octopus.eatLearnedThisTurn,
    usedFoodEffects: clone(s.octopus.usedFoodEffects),
  };
}

export function getView(state, role) {
  if (!state || state.version !== VERSION) throw new Error('旧版存档与当前版图不兼容');
  if (role !== 'octopus' && role !== 'shark') {
    throw new TypeError("getView(state, role) 的 role 必须是 'octopus' 或 'shark'");
  }
  const s = state;
  const octopusBlock = blockByType(s, 'octopus');

  const zones = s.zones.map((zone) => ({
    id: zone.id,
    kind: zone.kind,
    name: zone.name,
    value: zone.value,
    valueText: `${zone.value}+`,
    den: zone.den,
    block: blockView(zone.blockId ? s.blocks[zone.blockId] : null, role),
  }));

  const currentSpaces = s.currentSpaces.map((space) => {
    const geometry = CURRENT_SPACE_GEOMETRY[space.index];
    return {
      id: space.id,
      index: space.index,
      name: geometry.name,
      value: space.value,
      adjacentZones: [...geometry.adjacentZones],
      denZoneId: geometry.denZoneId,
    };
  });

  const octopusSection = role === 'octopus'
    ? {
        hand: s.octopus.hand.map(cardView),
        ...octopusPublicView(s),
        reserveBlocks: reserveBlockIds(s).map((id) => ({
          blockId: id,
          type: s.blocks[id].type,
          subtype: s.blocks[id].subtype,
          label: blockLabel(s.blocks[id]),
        })),

        eatPileFoodId: s.octopus.eatPileFoodId,
        octopusZoneId: octopusBlock && octopusBlock.location === 'zone' ? octopusBlock.zoneId : null,
      }
    : {
        ...octopusPublicView(s),
        octopusZoneId: octopusBlock && octopusBlock.location === 'zone' && octopusBlock.visibility === 'revealed' ? octopusBlock.zoneId : null,
      };

  const base = {
    version: s.version,
    role,
    turn: s.turn,
    activeRole: s.activeRole,
    decisionRoles: s.pendingShuffle
      ? [s.pendingShuffle.decisionRole]
      : (s.phase === 'gameover' || s.phase === 'confrontation-resolved')
        ? []
        : s.phase === 'setup' && s.pendingSetup
          ? [
              ...(!s.pendingSetup.denChosen ? ['octopus'] : []),
              ...(s.pendingSetup.blockBag.length > 0 ? ['shark'] : []),
            ]
          : s.phase === 'trap'
          ? (observantPending(s) ? ['shark'] : ['octopus'])
          : s.phase === 'fraud'
            ? ['shark']
            : s.phase === 'confrontation-strategy'
              ? ['octopus']
              : s.phase === 'confrontation' && s.confrontation?.active
                ? ['octopus', 'shark'].filter(r => !s.confrontation.chosen[r])
                : [s.activeRole],
    phase: s.phase,
    winner: s.winner,
    endReason: s.endReason,
    board: { geometry: geometryView(), zones, currentSpaces },
    foodTrack: clone(s.foodTrack),
    foodEffectOptions: s.foodTrack
      .filter((food) => !s.octopus.usedFoodEffects.includes(food))
      .map((food) => ({ food, name: FOODS[food].name, text: FOODS[food].text, effect: FOODS[food].effect })),
    shark: {
      position: {
        space: s.shark.position.space,
        spaceId: s.shark.position.space !== null ? `cur-${s.shark.position.space}` : null,
        facing: s.shark.position.facing,
        incoming: s.shark.position.incoming,
        reversed: Boolean(s.shark.position.reversed),
        onDen: s.shark.position.space !== null && Boolean(CURRENT_SPACE_GEOMETRY[s.shark.position.space]?.denZoneId),
      },
      adjacentZones: [...sharkAdjacentZones(s)],
      hunger: clone(s.shark.hunger),
      hungerCount: s.shark.hunger.length,
      storedEnergy: clone(s.shark.storedEnergy),
      energySlots: ENERGY_SLOTS,
      energyBonus: s.shark.energyBonus ?? 0,
      energySpent: s.shark.energySpent,
      energyRemaining: energyBudget(s) - s.shark.energySpent,
      market: s.shark.market.map(sharkCardView),
      marketDeckCount: s.shark.deck.length,
      cards: s.shark.cards.filter(card => !card.available || card.used).map(sharkCardView),
      availableCards: s.shark.cards.filter(card => card.available && !card.used).map(card => ({ ...sharkCardView(card), availableNoTiming: card.cardId === 'none', availableSupplyBlocked: false })),
      discard: s.shark.discard.map(sharkCardView),
      pendingAdventure: s.shark.pendingAdventure ? {
        sourceCardId: s.shark.pendingAdventure.sourceCardId,
        step: s.shark.pendingAdventure.step,
        canGainDice: Boolean(s.shark.pendingAdventure.canGainDice),
        card: sharkCardView(s.shark.pendingAdventure.card),
      } : null,
      supplyCounts: Object.fromEntries(['current','search','strike'].map(color=>[color,s.shark.supply.filter(die=>die.color===color).length])),
      marketDataComplete: Boolean(s.shark.marketDataComplete),
      energyBlockedReason: energyBlockedReason(s),
      growth: s.shark.growth.map((tile) => ({
        index: tile.index,
        filled: tile.filled,
        active: tile.active,
        ability: tile.ability,
        text: tile.text,
      })),
      stagedActions: clone(s.stagedActions || []),
      pendingGrowth: clone(s.pendingGrowth),
      pool: role === 'shark' ? clone(s.shark.pool) : [],
      drawnDice: role === 'shark' ? clone(s.shark.drawnDice || []) : [],
      poolCount: s.shark.pool.length,
      bagCount: s.shark.bag.length,
      rerollsLeft: rerollsAllowed(s) - s.shark.rerollsUsed,
    },
    octopus: octopusSection,
    ...(role==='octopus'&&s.pendingLearning?{pendingLearning:clone(s.pendingLearning)}:{}),
    ...(role==='octopus'&&s.pendingCardEffect?{pendingCardEffect:clone(s.pendingCardEffect)}:{}),
    ...(s.phase==='setup'&&s.pendingSetup?{pendingSetup:{denChosen:Boolean(s.pendingSetup.denChosen),remainingBlocks:s.pendingSetup.blockBag.length}}:{}),
    ...(s.pendingShuffle?{pendingShuffle:{stage:s.pendingShuffle.stage,decisionRole:s.pendingShuffle.decisionRole,emptyZones:[...s.pendingShuffle.emptyZones],remaining:s.pendingShuffle.bag.length+(s.pendingShuffle.drawn?1:0)}}:{}),
    confrontation: s.confrontation
      ? {
          active: Boolean(s.confrontation.active),
          round: s.confrontation.round,
          remaining: clone(s.confrontation.remaining),
          selfChoice: s.confrontation.chosen[role],
          opponentChosen: Boolean(s.confrontation.chosen[role === 'octopus' ? 'shark' : 'octopus']),
          lastResult: s.confrontation.lastResult ? clone(s.confrontation.lastResult) : null,
          pendingStrategy: s.confrontation.pendingStrategy ? strategyView(s, role) : null,
        }
      : null,
    pendingTrap: s.pendingTrap
      ? {
          type: s.pendingTrap.type,
          zoneId: s.pendingTrap.zoneId,
          name: TRAPS[s.pendingTrap.type].name,
          text: TRAPS[s.pendingTrap.type].text,
        }
      : null,
    pendingFraud: s.pendingFraud ? { searchZoneId: s.pendingFraud.searchZoneId } : null,
  };

  const options = s.pendingShuffle?{}:buildOptions(s, role);
  return { ...base, options, legalCommands: buildLegalCommands(s, role, options) };
}

/* ------------------------------------------------------------------ */
/* 可选目标                                                            */
/* ------------------------------------------------------------------ */

function hiddenZoneOptions(s) {
  return s.zones
    .map((zone) => {
      const block = zone.blockId ? s.blocks[zone.blockId] : null;
      if (!block || block.visibility !== 'hidden') return null;
      return {
        zoneId: zone.id,
        weight: block.type === 'double-shell' ? 2 : 1,
        label: `${zone.name}（隐藏方块${block.type === 'double-shell' ? '·双壳计 2' : ''}）`,
      };
    })
    .filter(Boolean);
}

function hiddenTrapOptions(s) {
  return s.zones.map(zone=>{const block=zone.blockId?s.blocks[zone.blockId]:null;if(!block||block.type!=='trap'||block.visibility!=='hidden')return null;return {zoneId:zone.id,label:`${zone.name}（隐藏陷阱）`};}).filter(Boolean);
}

function revealedZoneOptions(s) {
  return s.zones
    .map((zone) => {
      const block = zone.blockId ? s.blocks[zone.blockId] : null;
      if (!block || block.visibility !== 'revealed') return null;
      return { zoneId: zone.id, label: `${zone.name}（${blockLabel(block)}）`, type: block.type, subtype: block.subtype };
    })
    .filter(Boolean);
}

// O2-1“隐入海藻”：仅四个 kelp 区域；岩礁与中央不算海藻区。
function revealedKelpZoneOptions(s) {
  return revealedZoneOptions(s).filter(zone=>zone.zoneId.startsWith('kelp-'));
}

function exchangeZoneOptions(s) {
  return s.zones
    .map((zone) => {
      const block = zone.blockId ? s.blocks[zone.blockId] : null;
      if (!block || block.visibility !== 'revealed') return null;
      if (block.type === 'octopus' || block.type === 'food') return null;
      return { zoneId: zone.id, label: `${zone.name}（${blockLabel(block)}）` };
    })
    .filter(Boolean);
}

function adjacentPairOptions(s) {
  const pairs = [];
  const seen = new Set();
  for (const zone of s.zones) {
    for (const neighbor of ZONE_NEIGHBORS[zone.id]) {
      const key = [zone.id, neighbor].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const a = blockAtZone(s, zone.id);
      const b = blockAtZone(s, neighbor);
      if (!a || !b) continue;

      pairs.push({ a: zone.id, b: neighbor, label: `${zone.name} ↔ ${findZone(s, neighbor).name}` });
    }
  }
  return pairs;
}

function eatTargetsForFood(s, food) {
  const octopusBlock = blockByType(s, 'octopus');
  if (!octopusBlock) return [];
  return s.zones
    .map((zone) => {
      const block = zone.blockId ? s.blocks[zone.blockId] : null;
      if (!block || block.type !== 'food' || block.subtype !== food) return null;
      if (!ZONE_NEIGHBORS[octopusBlock.zoneId]?.includes(zone.id)) return null;
      return { zoneId: zone.id, label: zone.name };
    })
    .filter(Boolean);
}

function learnPileOptions(s) {
  return Object.entries(s.octopus.market).map(([pile, cards]) => {
    const top=cards.length>0 && !(pile==='eat' && s.octopus.eatLearnedThisTurn>0 && s.activeRole==='octopus') ? cardView(cards[0]):null;
    return {
      pile,
      label:`${pile} 牌堆`,
      count:cards.length,
      top,
      ...(top?.effect.type==='eat'?{foodAvailable:Boolean(findFoodBlock(s,top.food,['eat-pile','reserve']))}:{}),
    };
  });
}

function afterRevealState(s, reveal) {
  const probe = cloneLearningProbe(s);
  for (const id of reveal) blockAtZone(probe, id).visibility = 'revealed';
  return probe;
}

function learnTargetOptions(s, max, eatLimit = 1, revealCost = 0, remaining = 1, context = {}, precomputedLegalGains = null) {
  const legalGains = precomputedLegalGains ?? legalLearningGains(s, remaining, eatLimit, context);
  const usedZones = new Set(context.usedExchangeZones || []);
  const excludedBlocks = new Set(context.exchangedOutBlocks || []);
  return {
    kind: 'learn-gains',
    min: 1,
    max,
    eatLimit,
    legalGains,
    compositions: [
      { cards: 1, blocks: 0, allowed: legalGains.some(g => g.kind === 'card') },
      { cards: 0, blocks: 1, allowed: legalGains.some(g => g.kind === 'block') },
    ],
    piles: learnPileOptions(s),
    reserveBlocks: learnableReserveBlockIds(s)
      .filter(id => !excludedBlocks.has(id))
      .map(id => ({ blockId: id, type: s.blocks[id].type, subtype: s.blocks[id].subtype, label: blockLabel(s.blocks[id]) })),
    exchangeZones: [
      ...exchangeZoneOptions(s).filter(z => !usedZones.has(z.zoneId)),
      ...s.zones.flatMap(zone => {
        if (usedZones.has(zone.id)) return [];
        const block = blockAtZone(s, zone.id);
        if (!block || block.visibility !== 'hidden' || block.type === 'octopus' || block.type === 'food') return [];
        if ((block.type === 'double-shell' ? 2 : 1) > revealCost) return [];
        return [{ zoneId: zone.id, label: `${zone.name}（须用于支付费用）`, requiresReveal: true }];
      }),
    ],
  };
}

function playCardRequirements(s, card) {
  const reveal = {
    rule: 'hidden-blocks-sum-cost',
    required: card.effect.type === 'eat' ? 0 : card.cost,
    candidates: hiddenZoneOptions(s),
  };
  const effect = card.effect;
  if (effect.type === 'reveal-trap') {
    const allowed = new Set();
    const trapMap = new Map();
    for (const subset of validRevealSubsets(s, card.cost)) {
      const traps = hiddenTrapOptions(afterRevealState(s, subset));
      if (traps.length > 0) {
        for (const z of subset) allowed.add(z);
        for (const t of traps) if (!trapMap.has(t.zoneId)) trapMap.set(t.zoneId, t);
      }
    }
    reveal.candidates = reveal.candidates.filter(z => allowed.has(z.zoneId));
    return { reveal, target: { kind: 'trap-zone', candidates: [...trapMap.values()] } };
  }
  if (effect.type === 'reveal-octopus-if-hidden' || effect.type === 'shuffle') {
    const payments = shufflePayments(s, card);
    const allowed = new Set(payments.flatMap(p => p.reveal));
    reveal.candidates = reveal.candidates.filter(z => allowed.has(z.zoneId));
    const candMap = new Map();
    for (const p of payments) {
      for (const c of p.target?.candidates ?? []) {
        if (!candMap.has(c.zoneId)) candMap.set(c.zoneId, c);
      }
    }
    const baseTarget = payments[0]?.target ?? null;
    const target = baseTarget ? { ...baseTarget, candidates: [...candMap.values()] } : null;
    return { reveal, target, shufflePayments: payments };
  }
  if (effect.type === 'hide') {
    const minNeeded = effect.target === 'all-revealed-kelp-blocks' ? 1 : (effect.min ?? effect.count ?? 1);
    const allowed = new Set();
    const revealedMap = new Map();
    for (const subset of validRevealSubsets(s, card.cost)) {
      const probe = afterRevealState(s, subset);
      const opts = effect.target === 'all-revealed-kelp-blocks'
        ? revealedKelpZoneOptions(probe)
        : revealedZoneOptions(probe);
      if (opts.length >= minNeeded) {
        for (const z of subset) allowed.add(z);
        for (const o of opts) if (!revealedMap.has(o.zoneId)) revealedMap.set(o.zoneId, o);
      }
    }
    reveal.candidates = reveal.candidates.filter(z => allowed.has(z.zoneId));
    if (effect.target === 'all-revealed-kelp-blocks') {
      return { reveal, target: null, autoHideKelpZones: [...revealedMap.values()].map(z => z.zoneId) };
    }
    if (effect.min !== undefined) {
      return { reveal, target: { kind: 'hide-zones', min: effect.min, count: effect.max, candidates: [...revealedMap.values()] } };
    }
    const count = effect.count ?? 1;
    return { reveal, target: { kind: count === 1 ? 'hide-zone' : 'hide-zones', count, candidates: [...revealedMap.values()] } };
  }
  if (effect.type === 'swap') {
    const pairs = adjacentPairOptions(s);
    const allowed = pairs.length > 0 ? new Set(validRevealSubsets(s, card.cost).flat()) : new Set();
    reveal.candidates = reveal.candidates.filter(z => allowed.has(z.zoneId));
    if (effect.sequential) return { reveal, target: { kind: 'swap-pairs', count: 1, candidates: pairs, staged: { step: 1, total: effect.pairs } } };
    return { reveal, target: { kind: 'swap-pairs', count: effect.pairs, candidates: pairs } };
  }
  if (effect.type === 'learn') {
    // Learn 2 需分步：打出时只选第 1 项，拿走后先看新堆顶，再决定第 2 项。
    const stepMax = effect.amount > 1 ? 1 : effect.amount;
    const eatLimit = effect.eatLimit === undefined ? 1 : effect.eatLimit;
    const payments = learningPayments(s, card);
    let target;
    if (card.cost === 0 && payments.length === 1) {
      target = clone(payments[0].target);
    } else {
      target = learnTargetOptions(s, stepMax, eatLimit, card.cost);
      const gainMap = new Map();
      for (const p of payments) {
        for (const g of p.gains) {
          const key = JSON.stringify(g);
          if (!gainMap.has(key)) gainMap.set(key, g);
        }
      }
      target.legalGains = [...gainMap.values()];
      target.compositions = [
        { cards: 1, blocks: 0, allowed: target.legalGains.some(g => g.kind === 'card') },
        { cards: 0, blocks: 1, allowed: target.legalGains.some(g => g.kind === 'block') },
      ];
      if (effect.amount > 1 || payments.some(p => p.amount > 1)) {
        target.staged = { step: 1, total: effect.amount };
      }
    }
    reveal.candidates = reveal.candidates.filter(z => payments.some(p => p.reveal.includes(z.zoneId)));
    return { reveal, target, learningPayments: payments };
  }
  if (effect.type === 'eat') {
    return { reveal, target: { kind: 'eat-zone', food: card.food, candidates: eatTargetsForFood(s, card.food) } };
  }
  return { reveal, target: null };
}

function buildOptions(s, role) {
  const phase = s.phase;
  const options = {
    hiddenZones: [],
    revealedZones: [],
    exchangeZones: [],
    adjacentPairs: [],
    eatTargets: [],
    learn: null,
    reserveBlocks: [],
    discardCards: [],
    currentSpaces: [],
    currentPlacements: [],
    moveSteps: [],
    directions: [],
    searchTargets: [],
    strikeTargets: [],
    trapChoices: null,
    confrontationColors: [],
    poolDice: [],
  };

  if (phase === 'octopus' && role === 'octopus') {
    options.hiddenZones = hiddenZoneOptions(s);
    options.revealedZones = revealedZoneOptions(s);
    options.exchangeZones = exchangeZoneOptions(s);
    options.adjacentPairs = adjacentPairOptions(s);
    options.eatTargets = s.octopus.hand
      .filter((entry) => cardDef(entry).category === 'eat')
      .flatMap((entry) => {
        const def = cardDef(entry);
        return eatTargetsForFood(s, def.food).map((target) => ({
          cardUid: entry.uid,
          zoneId: target.zoneId,
          label: `${def.name} → ${target.label}`,
        }));
      });
    options.learn = {
      piles: learnPileOptions(s),
      reserveBlocks: [],
      exchangeZones: exchangeZoneOptions(s),
    };
    options.reserveBlocks = reserveBlockIds(s).map((id) => ({
      blockId: id,
      type: s.blocks[id].type,
      subtype: s.blocks[id].subtype,
      label: blockLabel(s.blocks[id]),
    }));
    options.discardCards = s.octopus.discard.map(cardView);
  }

  if (s.pendingTrap) {
    const trap = s.pendingTrap;
    if (trap.type === 'hide-2') {
      options.trapChoices = {
        kind: 'hide-2',
        max: 2,
        zoneIds: s.zones
          .filter((zone) => {
            const block = zone.blockId ? s.blocks[zone.blockId] : null;
            return block && block.visibility === 'revealed' && zone.id !== trap.zoneId;
          })
          .map((zone) => ({ zoneId: zone.id, label: zone.name })),
      };
    } else if (trap.type === 'discard-1-current' || trap.type === 'discard-2-currents') {
      const spaces = s.currentSpaces
        .filter((space) => space.value !== null)
        .map((space) => ({ spaceId: space.id, label: `${space.id}（骰 ${space.value}）`, value: space.value }));
      options.trapChoices = {
        kind: trap.type,
        ...(trap.type === 'discard-2-currents' ? { min: spaces.length > 0 ? 1 : 0 } : {}),
        max: trap.type === 'discard-2-currents' ? 2 : 1,
        spaces,
      };
    } else if (trap.type === 'move-shark-to-den') {
      options.trapChoices = {
        kind: 'move-shark-to-den',
        spaces: moveSharkDenCandidates(s).map((state) => {
          const geom = CURRENT_SPACE_GEOMETRY[state.index];
          return {
            spaceId: state.id,
            label: `${geom.denZoneName}（${state.id}）`,
            occupied: state.value !== null,
          };
        }),
      };
    }
  }

  if (s.confrontation && s.confrontation.active) {
    options.confrontationColors = [...s.confrontation.remaining[role]];
  }

  if (role === 'shark') {
    options.poolDice = clone(s.shark.pool);
    if (phase === 'shark-move') {
      for (const die of placementDice(s)) {
        if (die.color !== 'current') continue;
        for (const space of s.currentSpaces) {
          if (space.index === s.shark.position.space) continue;
          if (space.value !== null) continue;
          options.currentPlacements.push({
            dieId: die.id,
            spaceId: space.id,
            label: `水流骰 ${die.value} → ${space.id}`,
          });
        }
      }
      const available=legalMovementPaths(s);
      const routes=available.moves.length ? available.moves : available.fallback;
      for (const route of routes) {
        options.moveSteps.push({
          path:[...route.path], destination:route.destination,
          skipped:route.removeToBag ? [] : route.spaces.slice(0,-1),
          fallback:Boolean(route.removeToBag),
          label:route.removeToBag ? `移除最近水流并移动 → ${route.destination}` : `移动 → ${route.destination}`,
        });
      }
      const swiftCards=s.shark.cards.filter(c=>c.cardId==='swift' && !c.used && canOfferCard(s,c));
      if (swiftCards.length) {
        options.swiftLimitation='Swift 额外1格遵循普通移动前提；可跨两段水流，两段水流各自严格递减，跨段无需继续递减；成长轨只收本次移动越过的第一颗水流骰。';
        for (const card of swiftCards) for (const route of swiftMovementPaths(s,available)) {
          options.moveSteps.push({path:[...route.path],destination:route.destination,skipped:route.skipped,
            fallback:false,swiftCardId:card.id,label:`Swift（${card.id}）额外移动 → ${route.destination}`});
        }
      }
    }
    if (phase === 'shark-actions' && !s.actionPlacementClosed) {
      const adjacent = sharkAdjacentZones(s);
      for (const die of placementDice(s)) {
        for (const zoneId of adjacent) {
          const zone = findZone(s, zoneId);
          if (!zone || (s.stagedActions || []).some(item => item.zoneId === zoneId)) continue;
          if (die.value < zone.value) continue;
          const block = zone.blockId ? s.blocks[zone.blockId] : null;
          if (die.color === 'search' && block && block.visibility === 'hidden') {
            options.searchTargets.push({
              dieId: die.id,
              zoneId,
              dieValue: die.value,
              zoneValue: zone.value,
              label: `搜索骰 ${die.value} → ${zone.name}（区域值 ${zone.value}）`,
            });
          }
          if (die.color === 'strike' && canStrikeBlock(block)) {
            options.strikeTargets.push({
              dieId: die.id,
              zoneId,
              dieValue: die.value,
              zoneValue: zone.value,
              label: `打击骰 ${die.value} → ${zone.name}（区域值 ${zone.value}）`,
            });
          }
        }
      }
    }
  }

  return options;
}

/* ------------------------------------------------------------------ */
/* 合法命令                                                            */
/* ------------------------------------------------------------------ */

function buildLegalCommands(s, role, options) {
  const commands = [];
  const phase = s.phase;
  if(s.pendingShuffle){
    const p=s.pendingShuffle;if(role!==p.decisionRole)return [];
    const base={role,source:p.source,step:p.step};
    return p.stage==='draw'?[{type:'SHUFFLE_DRAW',...base,label:'盲抽一个方块'}]:p.emptyZones.map(zoneId=>({type:'SHUFFLE_PLACE',...base,zoneId,label:`放回 ${findZone(s,zoneId).name}`}));
  }
  if(s.pendingCardEffect)return role==='octopus'?cardEffectCommands(s):[];

  if (s.pendingLearning) {
    if (role === 'octopus') {
      const pending=s.pendingLearning;
      if(pending.stage==='topdeck') {
        for(const physicalId of pending.gainedCards) {
          const entry=s.octopus.discard.find(c=>(c.physicalId??c.uid)===physicalId);
          if(entry)commands.push({type:'RESOLVE_LEARNING_TOPDECK',role:'octopus',learningStep:pending.learningStep,physicalId,label:`置顶 ${cardDef(entry).name}`});
        }
        commands.push({type:'RESOLVE_LEARNING_TOPDECK',role:'octopus',learningStep:pending.learningStep,skip:true,label:'跳过置顶'});
        return commands;
      }
      const context = {
        usedExchangeZones: pending.usedExchangeZones ?? [],
        exchangedOutBlocks: pending.exchangedOutBlocks ?? [],
      };
      const stepRemaining = pending.optional ? 1 : pending.remaining;
      const legalGains = legalLearningGains(s, stepRemaining, pending.eatLimit, context);
      if (legalGains.length > 0) {
        commands.push({
          type: 'CONTINUE_LEARNING',
          role: 'octopus',
          ...(pending.learningStep !== undefined ? { learningStep: pending.learningStep } : {}),
          label: '继续学习',
          requires: {
            gain: {
              ...learnTargetOptions(s, 1, pending.eatLimit, 0, stepRemaining, context),
              legalGains,
            },
          },
        });
      }
      if (s.pendingLearning.optional) commands.push({type:'END_LEARNING',role:'octopus',label:'结束学习'});
    }
    return commands;
  }

  if (phase === 'gameover' || phase === 'confrontation-resolved') return commands;
  if (phase === 'setup' && s.pendingSetup) {
    if (role === 'octopus' && !s.pendingSetup.denChosen) {
      for (const space of CURRENT_SPACE_GEOMETRY.filter((sp) => sp.denZoneId)) {
        commands.push({
          type: 'SETUP_SHARK_DEN',
          spaceId: space.id,
          label: `放置鲨鱼于 ${space.denZoneName}（${space.id}）`,
        });
      }
    }
    if (role === 'shark' && s.pendingSetup.blockBag.length > 0) {
      for (const zone of s.zones.filter((z) => z.blockId === null)) {
        commands.push({
          type: 'SETUP_PLACE_BLOCK',
          zoneId: zone.id,
          label: `盲摆方块至 ${zone.name}`,
        });
      }
      commands.push({
        type: 'SETUP_AUTO_PLACE_BLOCKS',
        label: `一键盲摆剩余 ${s.pendingSetup.blockBag.length} 枚方块`,
      });
    }
    return commands;
  }
  if (phase === 'octopus-search') {
    if (role === 'octopus' && s.pendingSnailSearch) {
      const mode=s.pendingSnailSearch.from;
      for (const from of ['draw','discard']) if (mode === 'both' || mode === from)
        for (const entry of s.octopus[from]) commands.push({type:'SELECT_SNAIL_CARD',from,cardUid:entry.uid,cardId:entry.cardId,label:cardDef(entry).name});
    }
    return commands;
  }

  if (phase === 'confrontation-strategy') {
    const pending = s.confrontation?.pendingStrategy;
    if (role==='octopus' && pending) {
      if (pending.stage === 'shuffle') {
        // 墨汁遁逃第二步：可选与一个隐藏方块混洗。
        for (const block of hiddenBlocksExceptOctopus(s))
          commands.push({type:'CONFRONTATION_STRATEGY',role:'octopus',zoneId:block.zoneId,
            label:`混洗：与 ${block.zoneId} 的隐藏方块`});
        commands.push({type:'CONFRONTATION_SKIP_STRATEGY',role:'octopus',label:'放弃混洗'});
        return commands;
      }
      if (pending.color === 'turquoise') {
        const octopus = blockByType(s,'octopus');
        for (const zoneId of (ZONE_NEIGHBORS[octopus?.zoneId] || [])) {
          const zone = findZone(s, zoneId);
          if (!zone?.blockId) continue;
          commands.push({type:'CONFRONTATION_STRATEGY',role:'octopus',zoneId,
            label:`牺牲触手：与 ${zone.name} 的方块交换`});
        }
      } else if (pending.color === 'red') {
        for (const space of moveSharkDenCandidates(s)) {
          commands.push({type:'CONFRONTATION_STRATEGY',role:'octopus',spaceId:space.id,
            label:`扼制鲨鱼：把鲨鱼移到 ${space.id} 巢穴`});
        }
      } else if (pending.color === 'yellow') {
        commands.push({type:'CONFRONTATION_STRATEGY',role:'octopus',label:'墨汁遁逃：隐藏章鱼'});
      }
      commands.push({type:'CONFRONTATION_SKIP_STRATEGY',role:'octopus',label:'不执行生存策略'});
    }
    return commands;
  }

  if (s.confrontation && s.confrontation.active) {
    if (!s.confrontation.chosen[role]) {
      for (const color of s.confrontation.remaining[role]) {
        commands.push({
          type: 'CONFRONTATION_CHOICE',
          role,
          color,
          label: `选择${COLOR_NAMES[color]}`,
        });
      }
    }
    return commands;
  }

  if (s.pendingTrap) {
    if (observantPending(s)) {
      if (role === 'shark') {
        for (const card of s.shark.cards.filter(c => c.cardId === 'observant' && !c.used && canOfferCard(s,c)))
          commands.push({type:'SHARK_OBSERVANT',cardId:card.id,role:'shark',label:'Observant：忽略陷阱效果'});
        commands.push({type:'SHARK_SKIP_OBSERVANT',role:'shark',label:'不使用 Observant'});
      }
      return commands;
    }
    if (phase !== 'trap' || role !== 'octopus') return commands;
    const choices = options.trapChoices || { kind: s.pendingTrap.type, spaces: [], zoneIds: [] };
    if (choices.kind === 'discard-1-current') {
      if (choices.spaces.length === 0) {
        // 场上没有水流骰时陷阱无效果，但必须给出可提交的结算命令，否则阶段无法推进。
        commands.push({ type: 'RESOLVE_TRAP', role: 'octopus', choice: {}, label: '场上没有水流骰：确认陷阱无效果' });
      }
      for (const space of choices.spaces) {
        commands.push({
          type: 'RESOLVE_TRAP',
          choice: { spaceId: space.spaceId },
          label: `弃掉 ${space.spaceId} 的水流骰`,
          role: 'octopus',
        });
      }
    } else if (choices.kind === 'move-shark-to-den') {
      for (const space of choices.spaces) {
        commands.push({
          type: 'RESOLVE_TRAP',
          choice: { spaceId: space.spaceId },
          label: `把鲨鱼移回 ${space.label}`,
          role: 'octopus',
        });
      }
    } else {
      commands.push({
        type: 'RESOLVE_TRAP',
        requires: choices,
        role: 'octopus',
        label: choices.kind === 'hide-2' ? '选择至多 2 个方块隐藏' : '选择至多 2 个水流弃掉',
      });
    }
    return commands;
  }

  if (s.pendingFraud) {
    if (phase === 'fraud' && role === 'shark') {
      for (const card of s.shark.cards.filter((c) => c.cardId === 'fraud' && !c.used && canOfferCard(s, c))) {
        commands.push({
          type: 'SHARK_FRAUD',
          cardId: card.id,
          role: 'shark',
          label: `欺诈：将 ${s.pendingFraud.searchZoneId} 的章鱼与中央区域方块交换`,
        });
      }
      commands.push({ type: 'SHARK_SKIP_FRAUD', role: 'shark', label: '放弃使用欺诈' });
    }
    return commands;
  }

  if (phase === 'octopus' && role === 'octopus') {
    if (s.octopus.actionsRemaining > 0) {
    if (s.octopus.hand.length < s.octopus.handSize) {
      commands.push({ type: 'OCTOPUS_DRAW', label: '抽牌至手牌上限' });
    }
    for (const entry of s.octopus.hand) {
      const def = cardDef(entry);
      if (runtimeSupport(entry) === 'not-implemented') continue;
      const req = playCardRequirements(s, def);
      if (def.effect.type === 'eat') {
        const hasShell = reserveBlockIds(s).some((id) => s.blocks[id].type === 'shell');
        if (!hasShell || !req.target?.candidates?.length) continue;
      }
      if (def.effect.type === 'shuffle' || def.effect.type === 'reveal-octopus-if-hidden') {
        if (!req.shufflePayments?.length) continue;
      }
      // 规则书 p.7：打牌前必须能完成整张牌的效果；无法凑满 Learn 2 时不应作为可选行动列出。
      if (def.effect.type === 'learn' && !req.learningPayments?.length) continue;
      if (def.effect.type === 'hide') {
        const feasibleHide = validRevealSubsets(s, def.cost).some((reveal) => {
          const probe = afterRevealState(s, reveal);
          return def.effect.target === 'all-revealed-kelp-blocks'
            ? revealedKelpZoneOptions(probe).length > 0
            : revealedZoneOptions(probe).length >= (def.effect.min ?? def.effect.count ?? 1);
        });
        if (!feasibleHide) continue;
      }
      if (def.effect.type === 'reveal-trap') {
        const feasibleTrap = validRevealSubsets(s, def.cost).some(
          (reveal) => hiddenTrapOptions(afterRevealState(s, reveal)).length > 0,
        );
        if (!feasibleTrap) continue;
      }
      if (def.effect.type === 'swap') {
        if (!validRevealSubsets(s, def.cost).length || !adjacentPairOptions(s).length) continue;
      }
      commands.push({
        type: 'OCTOPUS_PLAY_CARD',
        cardUid: entry.uid,
        cardId: def.id,
        cost: def.cost,
        effect: clone(def.effect),
        requires: req,
        label: `打出 ${def.name}${def.cost > 0 ? `（费用 ${def.cost}）` : ''}`,
      });
    }
    for (const entry of s.octopus.hand) {
      const def = cardDef(entry);
      commands.push({
        type: 'OCTOPUS_DISCARD_HIDE',
        cardUid: entry.uid,
        cardId: def.id,
        hideCandidates: revealedZoneOptions(s),
        label: `弃掉 ${def.name}；可选隐藏 1 个方块`,
      });
    }
    } else {
      commands.push({type:'END_OCTOPUS_TURN', label:'结束章鱼回合'});
    }
    for (const food of s.foodTrack) {
      if (s.octopus.usedFoodEffects.includes(food)) continue;
      if (FOODS[food].effect === 'recall-card') {
        for (const from of ['draw','discard','both']) {
          if ((from === 'draw' && s.octopus.draw.length) || (from === 'discard' && s.octopus.discard.length) || (from === 'both' && s.octopus.draw.length && s.octopus.discard.length))
            commands.push({type:'START_SNAIL_SEARCH',from,label:`海螺：开始搜索${from === 'draw' ? '抽牌堆' : from === 'discard' ? '弃牌堆' : '两个牌堆'}`});
        }
        continue;
      }
      const command = { type: 'USE_FOOD_EFFECT', food, label: `使用食物效果：${FOODS[food].name}` };
      if (FOODS[food].effect === 'learn-3') command.requires = {target:{...learnTargetOptions(s,3,1),min:0}};
      commands.push(command);
    }
    return commands;
  }

  if (role !== 'shark') return commands;

  if (canActivateHostile(s)) {
    for (const card of s.shark.cards.filter((c) => c.cardId === 'hostile' && !c.used && canOfferCard(s, c))) {
      commands.push({
        type: 'SHARK_HOSTILE',
        cardId: card.id,
        label: '敌视：随机废弃双方 1 张同色对峙牌',
      });
    }
  }

  if (phase === 'shark-energy-store-choice') {
    const required = ENERGY_SLOTS - s.shark.storedEnergy.length;
    const names = { current: '水流骰', search: '搜索骰', strike: '打击骰' };
    const dice = s.shark.pool.map((die, index) => ({
      id: die.id,
      label: `第 ${index + 1} 颗${names[die.color] ?? '骰'}（${die.value} 点）`,
      value: die.value,
      color: die.color,
    }));
    for (const combination of chooseCombinations(s.shark.pool, required)) {
      const dieIds = combination.map((die) => die.id);
      const labels = dieIds.map((id) => dice.find((die) => die.id === id)?.label ?? id);
      commands.push({
        type: 'STORE_ENERGY_DICE',
        dieIds,
        requires: { count: required, dice },
        label: `存入 ${labels.join('、')}；其余骰回袋`,
      });
    }
    return commands;
  }

  if (phase === 'shark-energy') {
    if (s.shark.pendingAdventure) {
      const pending = s.shark.pendingAdventure;
      commands.push({
        type: 'SHARK_ADVENTURE_GAIN', cardId: pending.card.id, step: pending.step,
        label: `冒险拿骰：${pending.card.name}（${pending.card.dice.length} 颗）进弃牌`,
      });
      commands.push({
        type: 'SHARK_ADVENTURE_KEEP', cardId: pending.card.id, step: pending.step,
        label: `冒险留牌：${pending.card.name} 进入待使用区`,
      });
      return commands;
    }
    if (
      s.shark.energySpent === 0
      && s.shark.energyPurchased === 0
      && !s.shark.marketRefreshUsed
      && s.shark.storedEnergy.length < ENERGY_SLOTS
    ) {
      for (const card of s.shark.cards.filter((c) => c.cardId === 'vigilant' && c.savedDie && Number.isInteger(c.savedTurn) && s.turn > c.savedTurn)) {
        commands.push({
          type: 'SHARK_VIGILANT_STORE_ENERGY',
          cardId: card.id,
          dieId: card.savedDie.id,
          label: `将警惕保存的 ${DIE_COLOR_NAMES[card.savedDie.color]} ${card.savedDie.value} 移入储能区`,
        });
      }
    }
    for (const card of s.shark.cards.filter(c => c.cardId === 'adventure' && !c.used && canOfferCard(s,c))) {
      if (s.shark.deck.length) commands.push({
        type: 'SHARK_ADVENTURE', cardId: card.id,
        label: `使用 冒险：抽取牌库顶1张`,
      });
    }
    const remaining = energyBudget(s) - s.shark.energySpent;
    const affordable = affordableSharkCards(s);
    for (const card of affordable) {
      commands.push({
        type: 'SHARK_BUY_CARD',
        marketCardId: card.id,
        requires: { cost: card.cost, availableEnergy: remaining },
        label: `购买 ${card.name}（费用 ${card.cost}；剩余 ${remaining} 点）`,
      });
    }

    if (!s.shark.marketRefreshUsed && s.shark.deck.length > 0) {
      for (const card of s.shark.market) {
        if (typeof card.id !== 'string') continue;
        for (const die of s.shark.storedEnergy) {
          if (die.value <= 1 || remaining < 1) continue;
          commands.push({
            type: 'SHARK_REFRESH_CARD',
            marketCardId: card.id,
            energyDieId: die.id,
            label: `减 ${die.id} 的 1 点，替换 ${card.name ?? '未录入牌'}`,
          });
        }
      }
    }

    if (s.shark.energyPurchased > 0 && s.shark.energySpent > 0) {
      for (const [index, die] of s.shark.storedEnergy.entries()) {
        const dieName = { current: '水流骰', search: '搜索骰', strike: '打击骰' }[die.color] ?? '储能骰';
        commands.push({
          type: 'END_SHARK_ENERGY',
          hungerDieId: die.id,
          label: `结束 ENERGY：把第 ${index + 1} 颗储能骰（${dieName} ${die.value} 点）放入饥饿轨`,
        });
      }
    } else if (
      s.shark.energyPurchased > 0
      && s.shark.energySpent === 0
      && !energyBlockedReason(s)
      && (s.shark.storedEnergy.length < ENERGY_SLOTS || affordable.length === 0)
    ) {
      // 只买了 0 费牌：没有花费储能，不放饥饿骰。
      const label = s.shark.storedEnergy.length >= ENERGY_SLOTS
        ? '结束 ENERGY（未花费储能且无其余可买牌：储能骰回袋、不放饥饿骰）'
        : '结束 ENERGY（未花费储能，不放饥饿骰）';
      commands.push({ type: 'END_SHARK_ENERGY', label });
    } else if (
      s.shark.energyPurchased === 0
      && !energyBlockedReason(s)
      && (s.shark.storedEnergy.length < ENERGY_SLOTS || affordable.length === 0)
    ) {
      const label = s.shark.storedEnergy.length >= ENERGY_SLOTS
        ? '没有买得起的鲨鱼牌：储能骰回袋并结束 ENERGY'
        : '结束 ENERGY（保留储能）';
      commands.push({ type: 'END_SHARK_ENERGY', label });
    }
    return commands;
  }

  const rerollsLeft = rerollsAllowed(s) - s.shark.rerollsUsed;
  if (phase === 'shark-move' && s.shark.drawWindow && !s.pendingTrap && !s.pendingFraud && !s.confrontation?.active && rerollsLeft > 0) {
    for (const die of s.shark.pool) {
      commands.push({ type: 'REROLL', dieIds: [die.id], label: `重掷 1 颗骰（剩 ${rerollsLeft} 次）` });
    }
  }

  if (phase === 'shark-draw') {
    if (s.shark.growth[3]?.active) {
      commands.push({type:'DRAW_AND_ROLL',drawExtra:false,label:'抽两颗骰（不抽额外骰）'});
      commands.push({type:'DRAW_AND_ROLL',drawExtra:true,label:'抽两颗骰并尝试抽额外骰'});
    } else commands.push({type:'DRAW_AND_ROLL',label:'抽取可用骰子'});
    return commands;
  }
  if (phase === 'shark-draw-recycle') {
    for (const space of s.currentSpaces.filter(space => space.value !== null))
      commands.push({type:'RECYCLE_CURRENT',spaceId:space.id,label:`回收 ${space.id} 的水流骰`});
    return commands;
  }
  if (phase === 'shark-pre-roll') {
    if (s.activeRole === 'shark' && !s.pendingTrap && !s.confrontation?.active) {
      for (const card of s.shark.cards.filter(c => c.cardId === 'reactive' && !c.used && canOfferCard(s,c)))
        for (const dice of chooseCombinations(s.shark.drawnDice || [], 2))
          for (const replacement of [...s.shark.bag, ...dice])
            commands.push({type:'SHARK_REACTIVE',cardId:card.id,returnDieIds:dice.map(d=>d.id),replacementDieId:replacement.id,label:`Reactive：归还 ${dice.map(d=>d.id).join('、')}，选择 ${replacement.id}`});
    }
    commands.push({type:'ROLL_DRAWN_DICE',label:'掷已抽骰子'});
    return commands;
  }

  if (phase === 'shark-move') {
    if (s.activeRole === 'shark' && s.shark.drawWindow && !s.pendingTrap && !s.confrontation?.active)
      for (const card of s.shark.cards.filter(c => c.cardId === 'vigilant' && !c.used && canOfferCard(s,c)))
        for (const die of s.shark.pool)
          commands.push({type:'SHARK_VIGILANT',cardId:card.id,dieId:die.id,label:`Vigilant：保存 ${die.id}`});
    if (s.activeRole === 'shark' && s.shark.position.incoming !== null) for (const card of s.shark.cards.filter(c=>c.cardId==='agile' && !c.used && canOfferCard(s,c)))
      commands.push({type:'SHARK_AGILE',cardId:card.id,label:'Agile：转身 180°'});
    if (s.activeRole === 'shark' && s.shark.drawWindow) for (const card of s.shark.cards.filter(c=>c.cardId==='cunning' && !c.used && canOfferCard(s,c))) {
      for(let a=0;a<s.shark.pool.length;a++)for(let b=a+1;b<s.shark.pool.length;b++){
        const first=s.shark.pool[a],second=s.shark.pool[b];
        commands.push({type:'SHARK_CUNNING',cardId:card.id,dieIds:[first.id,second.id],label:`Cunning：交换 ${first.id}（${first.value}）与 ${second.id}（${second.value}）`});
      }
    }
    if (s.activeRole === 'shark' && s.shark.drawWindow) for (const card of s.shark.cards.filter(c=>c.cardId==='ruthless' && !c.used && canOfferCard(s,c))) {
      const max=card.effect?.maxIncrease??0;
      for(const die of s.shark.pool)for(let increase=1;increase<=max;increase++)
        if(die.value+increase<=DIE_FACES[die.color])commands.push({type:'SHARK_RUTHLESS',cardId:card.id,dieId:die.id,increase,label:`Ruthless：${die.id} 增加 ${increase} 点`});
    }
    if (s.activeRole === 'shark' && s.shark.drawWindow) {
      for (const card of s.shark.cards.filter(c => c.cardId === 'hungry' && !c.used && canOfferCard(s,c))) {
        const willHaveBag = s.shark.bag.length > 0;
        if (willHaveBag) commands.push({type:'SHARK_HUNGRY',cardId:card.id,label:'Hungry：额外抽掷一颗骰'});
        else for (const space of s.currentSpaces.filter(item => item.value !== null))
          commands.push({type:'SHARK_HUNGRY',cardId:card.id,spaceId:space.id,label:`Hungry：回收 ${space.id} 并额外抽掷一颗骰`});
      }
    }
    if (s.activeRole === 'shark' && s.shark.drawWindow) {
      for (const card of s.shark.cards.filter(c => c.cardId === 'relentless' && !c.used && canOfferCard(s,c))) {
        for (const count of [1, 2]) for (const dice of chooseCombinations(s.shark.pool, count))
          commands.push({type:'SHARK_RELENTLESS',cardId:card.id,dieIds:dice.map(d => d.id),label:`Relentless：重掷 ${dice.map(d => d.id).join('、')}`});
      }
    }
    if (s.activeRole === 'shark' && s.shark.drawWindow) for (const card of s.shark.cards.filter(c => c.cardId === 'daring' && !c.used && canOfferCard(s,c))) {
      for (const strike of s.shark.pool.filter(d => d.color === 'strike')) {
        for (const die of s.shark.pool.filter(d => d.id !== strike.id)) {
          commands.push({type:'SHARK_DARING', cardId:card.id, hungerDieId:die.id, strikeDieId:strike.id, label:`Daring：${die.id} 置于饥饿轨，${strike.id} 调至 6`});
        }
      }
    }
    for (const placement of options.currentPlacements) {
      commands.push({
        type: 'PLACE_CURRENT',
        dieId: placement.dieId,
        spaceId: placement.spaceId,
        label: placement.label,
      });
    }
    for (const step of options.moveSteps) {
      commands.push({ type:'MOVE', path:[...step.path], destination:step.destination, ...(step.swiftCardId ? {swiftCardId:step.swiftCardId} : {}), label:step.label });
    }
    return commands;
  }

  if (phase === 'shark-reveal') {
    for (const action of s.stagedActions || []) commands.push({type:'REVEAL_ACTION',dieId:action.die.id,zoneId:action.zoneId,label:`揭示 ${action.zoneId}`});
    return commands;
  }

  if (phase === 'shark-actions') {
    for (const target of options.searchTargets) {
      commands.push({ type: 'SEARCH', dieId: target.dieId, zoneId: target.zoneId, label: target.label });
    }
    for (const target of options.strikeTargets) {
      commands.push({ type: 'STRIKE', dieId: target.dieId, zoneId: target.zoneId, label: target.label });
    }
    if (s.stagedActions?.length) {
      commands.push({type:'END_ACTION_PLACEMENT',label:'结束放置并选择揭示'});
      return commands;
    }
    if (s.shark.storedEnergy.length < ENERGY_SLOTS) {
      for (const card of s.shark.cards.filter((c) => c.cardId === 'vigilant' && c.savedDie && Number.isInteger(c.savedTurn) && s.turn > c.savedTurn)) {
        commands.push({
          type: 'SHARK_VIGILANT_STORE_ENERGY',
          cardId: card.id,
          dieId: card.savedDie.id,
          label: `将警惕保存的 ${DIE_COLOR_NAMES[card.savedDie.color]} ${card.savedDie.value} 移入储能区`,
        });
      }
    }
    const freeSlots = ENERGY_SLOTS - s.shark.storedEnergy.length;
    const storeLabel = freeSlots > 0 && s.shark.pool.length > freeSlots
      ? `结束回合并选择 ${freeSlots} 颗骰储能`
      : '结束鲨鱼回合';
    commands.push({ type: 'END_SHARK_TURN', label: storeLabel });
    return commands;
  }

  return commands;
}
