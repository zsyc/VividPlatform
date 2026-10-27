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

const VERSION = 'kelp-d1';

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
 * 16 个水流格的固定阅读顺序（DESIGN.md §2.1）：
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
];

/** 半径逐格不同：外围是不规则闭环，不是正圆（DESIGN.md §7）。 */
const CURRENT_RADII = [376, 350, 226, 344, 370, 352, 236, 346, 378, 348, 222, 350, 372, 344, 232, 352];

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
];

/** 巢穴所在水流格 → 岩礁区（规则书 p.4：巢穴位于岩礁区内侧的水流格）。 */
const DEN_ZONE_BY_INDEX = { 0: 'rock-nw', 4: 'rock-ne', 8: 'rock-se', 12: 'rock-sw' };

function currentSpaceGeometry(index) {
  const point = polar(CURRENT_RADII[index], 225 + 22.5 * index);
  return {
    id: `cur-${index}`,
    index,
    name: CURRENT_NAMES[index],
    x: point.x,
    y: point.y,
    size: 22,
    angle: 225 + 22.5 * index,
    adjacentZones: [...CURRENT_ADJACENCY[index]],
    denZoneId: DEN_ZONE_BY_INDEX[index] || null,
    denZoneName: DEN_ZONE_BY_INDEX[index] ? ZONE_GEOMETRY_BY_ID[DEN_ZONE_BY_INDEX[index]].name : null,
  };
}

const CURRENT_SPACE_GEOMETRY = Array.from({ length: 16 }, (_, index) => currentSpaceGeometry(index));

const DEN_SPACE_INDEXES = CURRENT_SPACE_GEOMETRY.filter((space) => space.denZoneId).map((space) => space.index);

/* ------------------------------------------------------------------ */
/* 组件数据（页码见 docs/rules-d1.md）                                  */
/* ------------------------------------------------------------------ */

const CONFRONTATION_COLORS = ['yellow', 'red', 'turquoise'];

const COLOR_NAMES = { yellow: '黄色', red: '红色', turquoise: '青绿' };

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
 * 章鱼卡表。规则书未逐张公布牌名与费用；D1 只用规则书已点名的卡，
 * 费用为 D1 解读（docs/rules-d1.md 记录），不作官方费用声明。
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

const DIE_FACES = { current: 3, search: 6, strike: 6 };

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
  return CARDS[entry.cardId];
}

function removeFromHand(s, uid) {
  const index = s.octopus.hand.findIndex((card) => card.uid === uid);
  if (index < 0) return null;
  return s.octopus.hand.splice(index, 1)[0];
}

function reserveBlockIds(s) {
  return s.reserve.filter((id) => s.blocks[id]);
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

function addGrowthDie(s, value, events, source) {
  const tile = s.shark.growth.find((item) => item.filled < 3 && !item.active);
  if (!tile) {
    events.push({
      type: 'GROWTH_DIE_TO_BAG',
      value,
      message: `${source}骰 ${value} 直接回骰袋（成长轨已全满）。`,
    });
    return;
  }
  tile.filled += 1;
  events.push({
    type: 'GROWTH_DIE_PLACED',
    tile: tile.index,
    value,
    filled: tile.filled,
    message: `${source}骰 ${value} 放到成长轨第 ${tile.index + 1} 格（${tile.filled}/3）。`,
  });
  if (tile.filled === 3) {
    tile.active = true;
    tile.filled = 0;
    events.push({
      type: 'GROWTH_TILE_FLIPPED',
      tile: tile.index,
      ability: tile.ability,
      message: `成长轨第 ${tile.index + 1} 格翻面：${tile.text}`,
    });
  }
}

function placeHungerDie(s, value, events) {
  s.shark.hunger.push(value);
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
  s.confrontation = null;
  s.pendingTrap = null;
  s.octopus.actionsRemaining = 0;
  events.push({
    type: 'GAME_OVER',
    winner,
    reason,
    message: `对局结束：${winner === 'octopus' ? '章鱼' : '鲨鱼'}胜利（${reasonText(reason)}）。`,
  });
}

function startSharkTurn(s, events) {
  s.activeRole = 'shark';
  s.phase = 'shark-draw';
  s.shark.pool = [];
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

function reject(state, command, reason) {
  return {
    state: clone(state),
    events: [{ type: 'COMMAND_REJECTED', reason, command: clone(command || null), message: `命令被拒绝：${reason}` }],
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
    bag.push({ id: `die-${index + 1}`, color });
  });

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

  // 章鱼把袋中方块逐块立起放入方块位（自上而下、自左而右）。
  zones.forEach((zone, index) => {
    const spec = bagBlocks[index];
    spec.zoneId = zone.id;
    addBlock(spec, 'zone', 'hidden');
    zone.blockId = spec.id;
  });

  // 章鱼卡：24 张 = 1 Fast Learning + 11 起始 Hide + 4 Move + 2 Hide + 2 Learn + 4 Eat（规则书 p.5）。
  let cardSeq = 0;
  const makeCard = (cardId) => ({ uid: `c${(cardSeq += 1)}`, cardId });
  const fastLearning = makeCard('fast-learning');
  const starterDraw = shuffleInPlace(Array.from({ length: 11 }, () => makeCard('hide')), random);
  const movePile = Array.from({ length: 4 }, () => makeCard('nimble-dodge'));
  const hidePile = Array.from({ length: 2 }, () => makeCard('hide'));
  const learnPile = Array.from({ length: 2 }, () => makeCard('sharp-senses'));
  const eatPile = shuffleInPlace(
    Object.keys(CARDS)
      .filter((cardId) => CARDS[cardId].category === 'eat')
      .map((cardId) => makeCard(cardId)),
    random,
  );

  const eatTopCard = eatPile[0];
  const eatTopFood = CARDS[eatTopCard.cardId].food;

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
    phase: 'octopus',
    winner: null,
    endReason: null,
    zones,
    blocks,
    reserve,
    foodTrack: [],
    currentSpaces: Array.from({ length: 16 }, (_, index) => ({
      id: `cur-${index}`,
      index,
      value: null,
    })),
    octopus: {
      hand: [fastLearning],
      draw: starterDraw,
      discard: [],
      trash: [],
      played: [],
      handSize: 4,
      actionsRemaining: 2,
      eatLearnedThisTurn: 0,
      market: { move: movePile, hide: hidePile, learn: learnPile, eat: eatPile },
      eatPileFoodId: `blk-food-${eatTopFood}`,
      usedFoodEffects: [],
    },
    shark: {
      bag,
      pool: [],
      storedEnergy: [],
      hunger: [],
      growth: GROWTH_TILES.map((tile) => ({
        index: tile.index,
        ability: tile.ability,
        text: tile.text,
        filled: 0,
        active: false,
      })),
      position: { space: DEN_SPACE_INDEXES[random.int(DEN_SPACE_INDEXES.length)], facing: 'center' },
      rerollsUsed: 0,
      nextDieId: 100,
    },
    confrontation: null,
    pendingTrap: null,
    history: [],
  };

  // 开局手牌：Fast Learning + 3 张起始牌（规则书 p.5）。
  drawCards(state, 3, random, []);
  startOctopusTurn(state, []);
  return state;
}

/* ------------------------------------------------------------------ */
/* 命令结算                                                            */
/* ------------------------------------------------------------------ */

export function applyCommand(state, cmd) {
  if (!cmd || typeof cmd !== 'object' || typeof cmd.type !== 'string') {
    return reject(state, cmd, '命令缺少 type');
  }
  if (state.phase === 'gameover') {
    return reject(state, cmd, '对局已结束');
  }

  const rngBefore = state.rng >>> 0;
  const random = makeRandom(state.rng);
  const next = clone(state);
  const events = [];

  let failure = null;
  try {
    failure = dispatch(next, cmd, events, random);
  } catch (error) {
    failure = `结算异常：${error && error.message ? error.message : String(error)}`;
  }
  if (failure) {
    return reject(state, cmd, failure);
  }

  next.rng = random.state >>> 0;
  next.history.push({
    turn: next.turn,
    role: state.activeRole,
    phase: state.phase,
    command: clone(cmd),
    events: events.map((event) => event.type),
    rngBefore,
    rngAfter: next.rng,
  });
  return { state: next, events };
}

function dispatch(s, cmd, events, random) {
  switch (cmd.type) {
    case 'OCTOPUS_DRAW':
      return octopusDraw(s, cmd, events, random);
    case 'OCTOPUS_PLAY_CARD':
      return octopusPlayCard(s, cmd, events, random);
    case 'OCTOPUS_DISCARD_HIDE':
      return octopusDiscardHide(s, cmd, events);
    case 'USE_FOOD_EFFECT':
      return useFoodEffect(s, cmd, events, random);
    case 'DRAW_AND_ROLL':
      return sharkDrawAndRoll(s, cmd, events, random);
    case 'REROLL':
      return sharkReroll(s, cmd, events, random);
    case 'PLACE_CURRENT':
      return sharkPlaceCurrent(s, cmd, events);
    case 'MOVE':
      return sharkMove(s, cmd, events);
    case 'SEARCH':
      return sharkSearch(s, cmd, events);
    case 'STRIKE':
      return sharkStrike(s, cmd, events);
    case 'END_SHARK_TURN':
      return sharkEndTurn(s, cmd, events);
    case 'RESOLVE_TRAP':
      return resolveTrap(s, cmd, events);
    case 'CONFRONTATION_CHOICE':
      return confrontationChoice(s, cmd, events);
    default:
      return `未知命令类型：${cmd.type}`;
  }
}

/* ---------------- 章鱼 ---------------- */

function spendOctopusAction(s, events) {
  s.octopus.actionsRemaining -= 1;
  if (s.octopus.actionsRemaining <= 0) {
    s.octopus.actionsRemaining = 0;
    endOctopusTurn(s, events);
  }
}

function endOctopusTurn(s, events) {
  // 回合结束时把打出的牌放进弃牌堆（规则书 p.7）。
  s.octopus.discard.push(...s.octopus.played);
  s.octopus.played = [];
  if (s.phase === 'gameover') return;
  startSharkTurn(s, events);
}

function octopusDraw(s, cmd, events, random) {
  const guard = guardPhase(s, ['octopus']);
  if (guard) return guard;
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
    if (!block) return `区域 ${zoneId} 没有方块`;
    if (block.visibility !== 'hidden') return `区域 ${zoneId} 的方块已揭示，不能用于支付费用`;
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
  if (!Array.isArray(gains) || gains.length < 1 || gains.length > max) {
    return `需要选择 1-${max} 项学习`;
  }
  const eatLimit = options.eatLimit === undefined ? 1 : options.eatLimit;
  const eatenThisTurn = s.octopus.eatLearnedThisTurn;
  const zonesUsed = new Set();
  let eatCount = 0;
  for (const gain of gains) {
    if (!gain || typeof gain !== 'object') return '学习参数不合法';
    if (gain.kind === 'card') {
      const pile = s.octopus.market[gain.pile];
      if (!pile || pile.length === 0) return `牌堆 ${gain.pile} 为空`;
      const top = pile[0];
      const def = cardDef(top);
      if (def.effect.type === 'eat') {
        eatCount += 1;
        const food = findFoodBlock(s, def.food, ['eat-pile', 'reserve']);
        if (!food) return `场上已没有 ${FOODS[def.food].name} 食物方块可供获得`;
        const error = exchangeTargetError(s, gain.exchangeZoneId);
        if (error) return error;
        if (zonesUsed.has(gain.exchangeZoneId)) return '两项学习不能交换同一个方块位';
        zonesUsed.add(gain.exchangeZoneId);
      } else if (!def) {
        return '未知卡牌';
      }
    } else if (gain.kind === 'block') {
      if (!reserveBlockIds(s).includes(gain.blockId)) return '板边没有该方块';
      const error = exchangeTargetError(s, gain.exchangeZoneId);
      if (error) return error;
      if (zonesUsed.has(gain.exchangeZoneId)) return '两项学习不能交换同一个方块位';
      zonesUsed.add(gain.exchangeZoneId);
    } else {
      return '学习参数不合法';
    }
  }
  if (eatCount + eatenThisTurn > eatLimit) {
    return `每回合至多学习 ${eatLimit} 张 Eat 卡`;
  }
  return null;
}

function octopusPlayCard(s, cmd, events, random) {
  const guard = guardPhase(s, ['octopus']);
  if (guard) return guard;
  const entry = cardByUid(s.octopus.hand, cmd.cardUid);
  if (!entry) return '手牌中没有该卡';
  const card = cardDef(entry);
  if (!card) return '未知卡牌';

  const target = cmd.target && typeof cmd.target === 'object' ? cmd.target : {};

  const costError = revealCost(s, cmd.reveal || [], card.cost);
  if (costError) return costError;

  if (card.effect.type === 'hide') {
    const block = blockAtZone(s, target.zoneId);
    if (!block) return '请选择一个已揭示方块';
    if (block.visibility !== 'revealed') return '该方块已经处于隐藏状态';
  }

  if (card.effect.type === 'swap') {
    const pairs = Array.isArray(target.pairs) ? target.pairs : [];
    if (pairs.length !== card.effect.pairs) return `需要选择 ${card.effect.pairs} 对相邻方块`;
    for (const pair of pairs) {
      if (!Array.isArray(pair) || pair.length !== 2) return '交换参数不合法';
      const [a, b] = pair;
      if (!ZONE_NEIGHBORS[a] || !ZONE_NEIGHBORS[a].includes(b)) return '两个方块必须正交相邻';
      const blockA = blockAtZone(s, a);
      const blockB = blockAtZone(s, b);
      if (!blockA || !blockB) return '交换的两个区域都必须有方块';
      if (blockA.visibility !== blockB.visibility) return '交换双方必须保持相同隐藏/揭示状态';
    }
  }

  if (card.effect.type === 'learn') {
    const gainError = validateGains(s, target.gains, {
      max: card.effect.amount,
      eatLimit: card.effect.eatLimit,
    });
    if (gainError) return gainError;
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

  if (card.effect.type === 'hide') {
    blockAtZone(s, target.zoneId).visibility = 'hidden';
    events.push({ type: 'BLOCK_HIDDEN', zoneId: target.zoneId, message: `隐藏 ${target.zoneId} 的方块。` });
  } else if (card.effect.type === 'swap') {
    for (const [a, b] of target.pairs) {
      swapBlocks(s, a, b);
      events.push({ type: 'BLOCKS_SWAPPED', zones: [a, b], message: `交换 ${a} 与 ${b} 的方块。` });
    }
  } else if (card.effect.type === 'learn') {
    applyGains(s, target.gains, events);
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

  // Eat 卡结算后移出游戏（规则书 p.9「Trash the used Eat card」）。
  if (card.effect.type === 'eat') {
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
    const from = cmd.from === 'draw' ? 'draw' : 'discard';
    if (from === 'draw') {
      const cardId = cmd.cardId;
      const index = s.octopus.draw.findIndex((card) => card.cardId === cardId);
      if (index < 0) return '抽牌堆没有该卡';
      const entry = s.octopus.draw.splice(index, 1)[0];
      shuffleInPlace(s.octopus.draw, random);
      s.octopus.hand.push(entry);
      events.push({
        type: 'CARD_RECALLED',
        from,
        cardId: cardDef(entry).id,
        message: `从抽牌堆取回 ${cardDef(entry).name} 到手牌，抽牌堆已洗牌。`,
      });
    } else {
      const entry = cardByUid(s.octopus.discard, cmd.cardUid);
      if (!entry) return '弃牌堆没有该卡';
      s.octopus.discard = s.octopus.discard.filter((card) => card.uid !== entry.uid);
      s.octopus.hand.push(entry);
      events.push({
        type: 'CARD_RECALLED',
        from,
        cardId: cardDef(entry).id,
        message: `从弃牌堆取回 ${cardDef(entry).name} 到手牌。`,
      });
    }
  } else if (def.effect === 'learn-3') {
    const gainError = validateGains(s, cmd.gains, { max: 3, eatLimit: 1 });
    if (gainError) return gainError;
    applyGains(s, cmd.gains, events);
  }

  s.octopus.usedFoodEffects.push(food);
  events.push({ type: 'FOOD_EFFECT_USED', food, message: `使用食物效果：${def.text}` });
  return null;
}

/* ---------------- 鲨鱼 ---------------- */

function sharkDrawAndRoll(s, cmd, events, random) {
  const guard = guardPhase(s, ['shark-draw']);
  if (guard) return guard;
  const extra = s.shark.growth[3] && s.shark.growth[3].active ? 1 : 0;
  const count = 2 + extra;

  const rolled = [];
  for (let i = 0; i < count; i += 1) {
    if (s.shark.bag.length === 0) {
      // 规则书 p.17 FAQ：骰袋空时把场上的水流骰收回袋中，直到够 2 颗。
      // D1 解读：按 cur-0…cur-15 顺序取，避免 AI 决策进入引擎（docs/rules-d1.md）。
      const space = s.currentSpaces.find((item) => item.value !== null);
      if (!space) break;
      const die = { id: `die-${s.shark.nextDieId}`, color: 'current' };
      s.shark.nextDieId += 1;
      s.shark.bag.push(die);
      space.value = null;
      events.push({
        type: 'CURRENT_RETURNED',
        spaceId: space.id,
        message: `骰袋为空：把 ${space.id} 的水流骰放回骰袋。`,
      });
    }
    if (s.shark.bag.length === 0) break;
    const die = s.shark.bag.shift();
    const faces = DIE_FACES[die.color] || 6;
    const value = 1 + random.int(faces);
    s.shark.pool.push({ id: die.id, color: die.color, value });
    rolled.push({ id: die.id, color: die.color, value });
  }

  events.push({
    type: 'DICE_ROLLED',
    dice: rolled,
    message: `鲨鱼抽取并掷出 ${rolled.length} 颗骰：${rolled
      .map((die) => `${DIE_COLOR_NAMES[die.color]} ${die.value}`)
      .join('、')}。`,
  });
  s.phase = 'shark-move';
  return null;
}

function rerollsAllowed(s) {
  return (s.shark.growth[0] && s.shark.growth[0].active ? 1 : 0)
    + (s.shark.growth[2] && s.shark.growth[2].active ? 1 : 0);
}

function sharkReroll(s, cmd, events, random) {
  const allowed = rerollsAllowed(s);
  if (allowed === 0) return '成长轨尚未解锁重掷';
  if (!['shark-draw', 'shark-move', 'shark-actions'].includes(s.phase)) return '当前阶段不能重掷';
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
  const die = s.shark.pool.find((item) => item.id === cmd.dieId);
  if (!die) return '骰池中没有该骰';
  if (die.color !== 'current') return '只有蓝色水流骰可以放置为水流';
  const space = s.currentSpaces.find((item) => item.id === cmd.spaceId);
  if (!space) return '没有该水流格';
  if (space.value !== null) return '该水流格已有骰子';
  space.value = die.value;
  s.shark.pool = s.shark.pool.filter((item) => item.id !== die.id);
  events.push({
    type: 'CURRENT_PLACED',
    spaceId: space.id,
    value: die.value,
    message: `在 ${space.id} 放置水流骰 ${die.value}。`,
  });
  return null;
}

/** 计算某一朝向下走 steps 格的路径（返回 {ok, path}）。 */
function movePath(s, from, facing, steps) {
  const delta = facing === 'cw' ? 1 : -1;
  const path = [];
  let index = from;
  for (let i = 0; i < steps; i += 1) {
    index = (index + delta + 16) % 16;
    path.push(index);
  }
  const destination = path[path.length - 1];
  if (s.currentSpaces[destination].value !== null) return { ok: false, path };
  let previous = Infinity;
  for (const spaceIndex of path.slice(0, -1)) {
    const space = s.currentSpaces[spaceIndex];
    if (space.value === null) return { ok: false, path };
    if (space.value >= previous) return { ok: false, path };
    previous = space.value;
  }
  return { ok: true, path };
}

function sharkMove(s, cmd, events) {
  const guard = guardPhase(s, ['shark-move']);
  if (guard) return guard;
  const steps = Number(cmd.steps);
  if (!Number.isInteger(steps) || steps < 1) return '必须移动至少 1 格';

  const position = s.shark.position;
  const from = position.space;
  const onDen = Boolean(CURRENT_SPACE_GEOMETRY[from].denZoneId);

  let facing = position.facing;
  if (onDen) {
    if (cmd.direction !== 'cw' && cmd.direction !== 'ccw') return '在巢穴水流格上必须先选择方向（cw 或 ccw）';
    facing = cmd.direction;
  } else if (cmd.direction !== undefined && cmd.direction !== null) {
    return '只有在巢穴水流格上才能调整方向';
  }
  if (facing !== 'cw' && facing !== 'ccw') return '鲨鱼朝向尚未确定，请先选择方向';

  const { ok, path } = movePath(s, from, facing, steps);
  if (!ok) return '该移动不合法：终点必须为空水流格，越过的水流骰点数须递减';
  const destination = path[path.length - 1];
  const skipped = path.slice(0, -1);

  position.space = destination;
  position.facing = facing;
  events.push({
    type: 'SHARK_MOVED',
    from,
    to: destination,
    skipped: skipped.length,
    message: `鲨鱼从 cur-${from} 移动到 cur-${destination}${skipped.length ? `（越过 ${skipped.length} 个水流）` : ''}。`,
  });

  if (skipped.length > 0) {
    // 只把越过的第一颗水流骰放到成长轨（规则书 p.13）。
    const first = s.currentSpaces[skipped[0]];
    const dieValue = first.value;
    first.value = null;
    addGrowthDie(s, dieValue, events, '水流');
  }

  if (s.phase !== 'gameover') s.phase = 'shark-actions';
  return null;
}

function sharkAdjacentZones(s) {
  return CURRENT_SPACE_GEOMETRY[s.shark.position.space].adjacentZones;
}

function zoneInRange(s, zoneId) {
  return sharkAdjacentZones(s).includes(zoneId);
}

function sharkSearch(s, cmd, events) {
  const guard = guardPhase(s, ['shark-actions']);
  if (guard) return guard;
  const die = s.shark.pool.find((item) => item.id === cmd.dieId);
  if (!die) return '骰池中没有该骰';
  if (die.color !== 'search') return '搜索必须使用黄色搜索骰';
  const zone = findZone(s, cmd.zoneId);
  if (!zone) return '没有该区域';
  if (!zoneInRange(s, zone.id)) return '只能搜索鲨鱼所在水流格正交相邻的区域';
  if (die.value < zone.value) return `骰子点数 ${die.value} 小于区域值 ${zone.value}`;
  const block = zone.blockId ? s.blocks[zone.blockId] : null;
  if (!block) return '该区域没有方块';
  if (block.visibility !== 'hidden') return '只能搜索隐藏方块';

  block.visibility = 'revealed';
  s.shark.pool = s.shark.pool.filter((item) => item.id !== die.id);
  addGrowthDie(s, die.value, events, '搜索');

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
  }
  return null;
}

function sharkStrike(s, cmd, events) {
  const guard = guardPhase(s, ['shark-actions']);
  if (guard) return guard;
  const die = s.shark.pool.find((item) => item.id === cmd.dieId);
  if (!die) return '骰池中没有该骰';
  if (die.color !== 'strike') return '打击必须使用红色打击骰';
  const zone = findZone(s, cmd.zoneId);
  if (!zone) return '没有该区域';
  if (!zoneInRange(s, zone.id)) return '只能打击鲨鱼所在水流格正交相邻的区域';
  if (die.value < zone.value) return `骰子点数 ${die.value} 小于区域值 ${zone.value}`;
  const block = zone.blockId ? s.blocks[zone.blockId] : null;
  if (!block) return '该区域没有方块';

  block.visibility = 'revealed';
  s.shark.pool = s.shark.pool.filter((item) => item.id !== die.id);

  events.push({
    type: 'BLOCK_STRUCK',
    zoneId: zone.id,
    blockType: block.type,
    message: `打击 ${zone.id}：${blockLabel(block)}。`,
  });

  if (block.type === 'octopus') {
    // 规则书 p.17：逃脱只是「本次未分胜负」；双方剩余对峙牌与第几次对峙要留到下一次打击。
    const previous = s.confrontation;
    s.confrontation = {
      active: true,
      round: previous ? previous.round : 1,
      remaining: previous
        ? previous.remaining
        : { octopus: [...CONFRONTATION_COLORS], shark: [...CONFRONTATION_COLORS] },
      chosen: { octopus: null, shark: null },
      dieValue: die.value,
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
  const over = placeHungerDie(s, die.value, events);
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

function sharkEndTurn(s, cmd, events) {
  const guard = guardPhase(s, ['shark-actions']);
  if (guard) return guard;
  let stored = 0;
  for (const die of s.shark.pool) {
    if (s.shark.storedEnergy.length >= 10) {
      s.shark.bag.push({ id: die.id, color: die.color });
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
  startOctopusTurn(s, events);
  return null;
}

/* ---------------- 陷阱 / 对峙 ---------------- */

function resolveTrap(s, cmd, events) {
  const guard = guardPhase(s, ['trap']);
  if (guard) return guard;
  const trap = s.pendingTrap;
  if (!trap) return '没有待结算的陷阱';
  const choice = cmd.choice && typeof cmd.choice === 'object' ? cmd.choice : {};
  const freeDens = s.currentSpaces.filter((space) => CURRENT_SPACE_GEOMETRY[space.index].denZoneId);

  if (trap.type === 'hide-2') {
    const zoneIds = Array.isArray(choice.zoneIds) ? choice.zoneIds : [];
    if (zoneIds.length > 2) return '至多隐藏 2 个方块';
    if (zoneIds.includes(trap.zoneId)) return '该陷阱方块不能被此效果隐藏';
    for (const zoneId of zoneIds) {
      const block = blockAtZone(s, zoneId);
      if (!block) return `区域 ${zoneId} 没有方块`;
      if (block.visibility !== 'revealed') return `区域 ${zoneId} 的方块已隐藏`;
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
      s.shark.bag.push({ id: `die-${s.shark.nextDieId}`, color: 'current' });
      s.shark.nextDieId += 1;
      space.value = null;
      events.push({
        type: 'CURRENT_DISCARDED',
        spaceId: space.id,
        count: 1,
        message: `陷阱效果：弃掉 ${space.id} 的水流骰。`,
      });
    }
  } else if (trap.type === 'discard-2-currents') {
    const spaceIds = Array.isArray(choice.spaceIds) ? choice.spaceIds : [];
    if (spaceIds.length > 2) return '至多弃 2 个水流';
    const unique = [...new Set(spaceIds)];
    if (unique.length !== spaceIds.length) return '不能重复选择同一个水流格';
    for (const spaceId of spaceIds) {
      const space = s.currentSpaces.find((item) => item.id === spaceId);
      if (!space || space.value === null) return '只能弃掉有骰子的水流格';
    }
    for (const spaceId of spaceIds) {
      const space = s.currentSpaces.find((item) => item.id === spaceId);
      s.shark.bag.push({ id: `die-${s.shark.nextDieId}`, color: 'current' });
      s.shark.nextDieId += 1;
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
    // 规则书 p.11：四个巢穴都被水流骰占据时，移除其中一个并把这颗骰放回骰袋。
    if (space.value !== null) {
      s.shark.bag.push({ id: `die-${s.shark.nextDieId}`, color: 'current' });
      s.shark.nextDieId += 1;
      space.value = null;
      events.push({
        type: 'CURRENT_RETURNED',
        spaceId: space.id,
        message: `巢穴格被水流骰占据：${space.id} 的骰子放回骰袋。`,
      });
    }
    const from = s.shark.position.space;
    s.shark.position.space = space.index;
    s.shark.position.facing = 'center';
    events.push({
      type: 'SHARK_MOVED_TO_DEN',
      from,
      to: space.index,
      message: `陷阱效果：鲨鱼被移回巢穴 cur-${space.index}。`,
    });
  } else {
    return '未知陷阱类型';
  }

  if (freeDens.length === 0 && trap.type !== 'move-shark-to-den') {
    // 仅为可读性保留：其它陷阱与巢穴无关。
  }

  events.push({
    type: 'TRAP_RESOLVED',
    trapType: trap.type,
    message: `陷阱结算完成：${TRAPS[trap.type].name}。`,
  });
  s.pendingTrap = null;
  if (s.phase !== 'gameover') s.phase = 'shark-actions';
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
    color,
    message: `${role === 'octopus' ? '章鱼' : '鲨鱼'}秘密选择了一张对峙牌。`,
  });

  if (!confrontation.chosen.octopus || !confrontation.chosen.shark) return null;

  const octopusColor = confrontation.chosen.octopus;
  const sharkColor = confrontation.chosen.shark;
  const round = confrontation.round;
  const sharkWins = sharkColor === octopusColor || round === 3;

  if (sharkWins) {
    events.push({
      type: 'CONFRONTATION_RESOLVED',
      round,
      octopusColor,
      sharkColor,
      outcome: 'shark-win',
      message: `对峙第 ${round} 次：${sharkColor === octopusColor ? '颜色匹配' : '第 3 次对峙'}，鲨鱼胜利。`,
    });
    endGame(s, 'shark', 'confrontation', events);
    return null;
  }

  // 逃脱：双方移除本次所选匹配色的牌（规则书 p.17）。
  confrontation.remaining.octopus = confrontation.remaining.octopus.filter((item) => item !== octopusColor);
  confrontation.remaining.shark = confrontation.remaining.shark.filter((item) => item !== octopusColor);
  confrontation.lastResult = { round, octopusColor, sharkColor, outcome: 'escape' };
  events.push({
    type: 'CONFRONTATION_RESOLVED',
    round,
    octopusColor,
    sharkColor,
    outcome: 'escape',
    message: `对峙第 ${round} 次：章鱼用${COLOR_NAMES[octopusColor]}牌逃脱；双方移除${COLOR_NAMES[octopusColor]}牌。`,
  });
  // 本次对峙结束，但剩余牌与「第几次对峙」保留给下一次打击（规则书 p.17：第三次必定成功）。
  confrontation.active = false;
  confrontation.round = round + 1;
  confrontation.chosen = { octopus: null, shark: null };

  const over = placeHungerDie(s, confrontation.dieValue, events);
  if (over) return null;
  s.phase = 'shark-actions';
  return null;
}

/* ------------------------------------------------------------------ */
/* getView                                                             */
/* ------------------------------------------------------------------ */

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

function cardView(entry) {
  const def = cardDef(entry);
  return {
    uid: entry.uid,
    cardId: def.id,
    name: def.name,
    category: def.category,
    cost: def.cost,
    effect: clone(def.effect),
    food: def.food || null,
    text: def.text,
  };
}

function geometryView() {
  return {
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

function octopusPublicView(s) {
  return {
    handCount: s.octopus.hand.length,
    handSize: s.octopus.handSize,
    drawCount: s.octopus.draw.length,
    discard: s.octopus.discard.map(cardView),
    discardCount: s.octopus.discard.length,
    trashCount: s.octopus.trash.length,
    actionsRemaining: s.octopus.actionsRemaining,
    eatLearnedThisTurn: s.octopus.eatLearnedThisTurn,
    usedFoodEffects: clone(s.octopus.usedFoodEffects),
  };
}

export function getView(state, role) {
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
        market: {
          move: s.octopus.market.move.map(cardView),
          hide: s.octopus.market.hide.map(cardView),
          learn: s.octopus.market.learn.map(cardView),
          eat: s.octopus.market.eat.map(cardView),
        },
        eatPileFoodId: s.octopus.eatPileFoodId,
        octopusZoneId: octopusBlock ? octopusBlock.zoneId : null,
      }
    : {
        ...octopusPublicView(s),
        octopusZoneId: octopusBlock && octopusBlock.visibility === 'revealed' ? octopusBlock.zoneId : null,
      };

  const base = {
    version: s.version,
    role,
    turn: s.turn,
    activeRole: s.activeRole,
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
        spaceId: `cur-${s.shark.position.space}`,
        facing: s.shark.position.facing,
        onDen: Boolean(CURRENT_SPACE_GEOMETRY[s.shark.position.space].denZoneId),
      },
      adjacentZones: [...sharkAdjacentZones(s)],
      hunger: clone(s.shark.hunger),
      hungerCount: s.shark.hunger.length,
      storedEnergy: clone(s.shark.storedEnergy),
      growth: s.shark.growth.map((tile) => ({
        index: tile.index,
        filled: tile.filled,
        active: tile.active,
        ability: tile.ability,
        text: tile.text,
      })),
      pool: role === 'shark' ? clone(s.shark.pool) : [],
      poolCount: s.shark.pool.length,
      bagCount: s.shark.bag.length,
      rerollsLeft: rerollsAllowed(s) - s.shark.rerollsUsed,
    },
    octopus: octopusSection,
    confrontation: s.confrontation
      ? {
          active: Boolean(s.confrontation.active),
          round: s.confrontation.round,
          remaining: clone(s.confrontation.remaining),
          selfChoice: s.confrontation.chosen[role],
          opponentChosen: Boolean(s.confrontation.chosen[role === 'octopus' ? 'shark' : 'octopus']),
          lastResult: s.confrontation.lastResult ? clone(s.confrontation.lastResult) : null,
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
  };

  const options = buildOptions(s, role);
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

function revealedZoneOptions(s) {
  return s.zones
    .map((zone) => {
      const block = zone.blockId ? s.blocks[zone.blockId] : null;
      if (!block || block.visibility !== 'revealed') return null;
      return { zoneId: zone.id, label: `${zone.name}（${blockLabel(block)}）`, type: block.type, subtype: block.subtype };
    })
    .filter(Boolean);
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
      if (a.visibility !== b.visibility) continue;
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
  return Object.entries(s.octopus.market).map(([pile, cards]) => ({
    pile,
    label: `${pile} 牌堆`,
    count: cards.length,
    top: cards.length > 0 ? cardView(cards[0]) : null,
  }));
}

function playCardRequirements(s, card) {
  const reveal = {
    rule: 'hidden-blocks-sum-cost',
    required: card.cost,
    candidates: hiddenZoneOptions(s),
  };
  const effect = card.effect;
  if (effect.type === 'hide') {
    return { reveal, target: { kind: 'hide-zone', candidates: revealedZoneOptions(s) } };
  }
  if (effect.type === 'swap') {
    return { reveal, target: { kind: 'swap-pairs', count: effect.pairs, candidates: adjacentPairOptions(s) } };
  }
  if (effect.type === 'learn') {
    return {
      reveal,
      target: {
        kind: 'learn-gains',
        min: 1,
        max: effect.amount,
        eatLimit: effect.eatLimit === undefined ? 1 : effect.eatLimit,
        piles: learnPileOptions(s),
        reserveBlocks: reserveBlockIds(s).map((id) => ({
          blockId: id,
          type: s.blocks[id].type,
          subtype: s.blocks[id].subtype,
          label: blockLabel(s.blocks[id]),
        })),
        exchangeZones: exchangeZoneOptions(s),
      },
    };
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
      options.trapChoices = {
        kind: trap.type,
        max: trap.type === 'discard-2-currents' ? 2 : 1,
        spaces: s.currentSpaces
          .filter((space) => space.value !== null)
          .map((space) => ({ spaceId: space.id, label: `${space.id}（骰 ${space.value}）`, value: space.value })),
      };
    } else if (trap.type === 'move-shark-to-den') {
      options.trapChoices = {
        kind: 'move-shark-to-den',
        spaces: CURRENT_SPACE_GEOMETRY.filter((space) => space.denZoneId).map((space) => {
          const state = s.currentSpaces[space.index];
          return {
            spaceId: state.id,
            label: `${space.denZoneName}（${state.id}）`,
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
      for (const die of s.shark.pool) {
        if (die.color !== 'current') continue;
        for (const space of s.currentSpaces) {
          if (space.value !== null) continue;
          options.currentPlacements.push({
            dieId: die.id,
            spaceId: space.id,
            label: `水流骰 ${die.value} → ${space.id}`,
          });
        }
      }
      const position = s.shark.position;
      const onDen = Boolean(CURRENT_SPACE_GEOMETRY[position.space].denZoneId);
      options.directions = onDen
        ? [
            { direction: 'cw', label: '顺时针离开巢穴' },
            { direction: 'ccw', label: '逆时针离开巢穴' },
          ]
        : [];
      const facings = onDen ? ['cw', 'ccw'] : [position.facing];
      for (const facing of facings) {
        if (facing !== 'cw' && facing !== 'ccw') continue;
        for (let steps = 1; steps <= 8; steps += 1) {
          const { ok, path } = movePath(s, position.space, facing, steps);
          if (!ok) continue;
          const destination = path[path.length - 1];
          const skipped = path.slice(0, -1);
          options.moveSteps.push({
            steps,
            direction: onDen ? facing : null,
            destination,
            skipped,
            label: `移动 ${steps} 格 → cur-${destination}${skipped.length ? `（越过 ${skipped.length} 个水流）` : ''}`,
          });
        }
      }
    }
    if (phase === 'shark-actions') {
      const adjacent = sharkAdjacentZones(s);
      for (const die of s.shark.pool) {
        for (const zoneId of adjacent) {
          const zone = findZone(s, zoneId);
          if (!zone) continue;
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
          if (die.color === 'strike' && block) {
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

  if (phase === 'gameover') return commands;

  if (s.confrontation && s.confrontation.active) {
    if (!s.confrontation.chosen[role]) {
      for (const color of s.confrontation.remaining[role]) {
        commands.push({
          type: 'CONFRONTATION_CHOICE',
          role,
          color,
          label: `选择${COLOR_NAMES[color]}对峙牌`,
        });
      }
    }
    return commands;
  }

  if (s.pendingTrap) {
    const choices = options.trapChoices || { kind: s.pendingTrap.type, spaces: [], zoneIds: [] };
    if (choices.kind === 'discard-1-current') {
      if (choices.spaces.length === 0) {
        // 场上没有水流骰时陷阱无效果，但必须给出可提交的结算命令，否则阶段无法推进。
        commands.push({ type: 'RESOLVE_TRAP', choice: {}, label: '场上没有水流骰：确认陷阱无效果' });
      }
      for (const space of choices.spaces) {
        commands.push({
          type: 'RESOLVE_TRAP',
          choice: { spaceId: space.spaceId },
          label: `弃掉 ${space.spaceId} 的水流骰`,
        });
      }
    } else if (choices.kind === 'move-shark-to-den') {
      for (const space of choices.spaces) {
        commands.push({
          type: 'RESOLVE_TRAP',
          choice: { spaceId: space.spaceId },
          label: `把鲨鱼移回 ${space.label}`,
        });
      }
    } else {
      commands.push({
        type: 'RESOLVE_TRAP',
        requires: choices,
        label: choices.kind === 'hide-2' ? '选择至多 2 个方块隐藏' : '选择至多 2 个水流弃掉',
      });
    }
    return commands;
  }

  if (phase === 'octopus' && role === 'octopus') {
    if (s.octopus.hand.length < s.octopus.handSize) {
      commands.push({ type: 'OCTOPUS_DRAW', label: '抽牌至手牌上限' });
    }
    for (const entry of s.octopus.hand) {
      const def = cardDef(entry);
      commands.push({
        type: 'OCTOPUS_PLAY_CARD',
        cardUid: entry.uid,
        cardId: def.id,
        cost: def.cost,
        effect: clone(def.effect),
        requires: playCardRequirements(s, def),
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
        label: `弃掉 ${def.name}，然后隐藏 1 个方块`,
      });
    }
    for (const food of s.foodTrack) {
      if (s.octopus.usedFoodEffects.includes(food)) continue;
      const command = { type: 'USE_FOOD_EFFECT', food, label: `使用食物效果：${FOODS[food].name}` };
      if (FOODS[food].effect === 'recall-card') {
        command.requires = {
          from: ['draw', 'discard'],
          discardCards: s.octopus.discard.map(cardView),
          drawPileCount: s.octopus.draw.length,
        };
      }
      commands.push(command);
    }
    return commands;
  }

  if (role !== 'shark') return commands;

  if (phase === 'shark-draw') {
    commands.push({ type: 'DRAW_AND_ROLL', label: '抽取并掷 2 颗骰' });
    return commands;
  }

  if (phase === 'shark-move') {
    for (const placement of options.currentPlacements) {
      commands.push({
        type: 'PLACE_CURRENT',
        dieId: placement.dieId,
        spaceId: placement.spaceId,
        label: placement.label,
      });
    }
    for (const step of options.moveSteps) {
      const command = { type: 'MOVE', steps: step.steps, label: step.label };
      if (step.direction) command.direction = step.direction;
      commands.push(command);
    }
    return commands;
  }

  if (phase === 'shark-actions') {
    for (const target of options.searchTargets) {
      commands.push({ type: 'SEARCH', dieId: target.dieId, zoneId: target.zoneId, label: target.label });
    }
    for (const target of options.strikeTargets) {
      commands.push({ type: 'STRIKE', dieId: target.dieId, zoneId: target.zoneId, label: target.label });
    }
    for (const die of s.shark.pool) {
      if (s.shark.rerollsLeft > 0) {
        commands.push({ type: 'REROLL', dieIds: [die.id], label: `重掷 1 颗骰（剩 ${s.shark.rerollsLeft} 次）` });
      }
    }
    commands.push({ type: 'END_SHARK_TURN', label: '结束鲨鱼回合' });
    return commands;
  }

  return commands;
}
