import { createGame, applyCommand, getView, PUBLIC_COMMAND_TYPES } from './kelp-engine.js';
import { CARD_CATALOG } from './card-catalog.js';

const BASELINE_STATE = createGame(0);
export const EXPECTED_VERSION = BASELINE_STATE.version;
const EXPECTED_SUPPORT_NOTICE = getView(BASELINE_STATE, 'shark').octopus.supportNotice;

const EXPECTED_OCTOPUS_CARD_IDS = new Set(
  CARD_CATALOG.filter((c) => c.faction === 'octopus').map((c) => c.physicalId),
);
const EXPECTED_SHARK_CARD_IDS = new Set(
  CARD_CATALOG.filter((c) => c.faction === 'shark').map((c) => c.physicalId),
);
const EXPECTED_BLOCK_TYPES = Object.freeze({
  octopus: 1,
  food: 4,
  trap: 4,
  'double-shell': 1,
  shell: 8,
});
const EXPECTED_DIE_COLORS = Object.freeze({
  current: 15,
  search: 10,
  strike: 10,
});
const EXPECTED_ZONE_IDS = new Set(BASELINE_STATE.zones.map((z) => z.id));
const VALID_ROLES = new Set(['octopus', 'shark']);
const CONFRONTATION_COLORS = new Set(['yellow', 'red', 'turquoise']);
const VALID_BLOCK_LOCATIONS = new Set([
  'setup-bag',
  'zone',
  'reserve',
  'eat-pile',
  'food-track',
  'shuffle-bag',
  'shuffle-drawn',
]);
const FORBIDDEN_TOP_VIEW_KEYS = ['rng', 'history', 'blocks', 'reserve'];
const FORBIDDEN_SHUFFLE_VIEW_KEYS = ['bag', 'drawn', 'source', 'zoneIds', 'step', 'blockId'];
const EXPECTED_GEOMETRY_KEYS = ['board', 'currentOrder', 'currentSpaces', 'dens', 'perimeter', 'viewBox', 'zones'];
const SAFE_TOKEN_RE = /^[A-Za-z0-9_-]+$/;

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function containsToken(serialized, token) {
  if (!token) return false;
  const re = new RegExp(`(?:^|[^A-Za-z0-9_-])${escapeRegExp(token)}(?=$|[^A-Za-z0-9_-])`);
  return re.test(serialized);
}

export function extractTokens(serialized) {
  return new Set(serialized.match(/[A-Za-z0-9_-]+/g) || []);
}

function hasToken(tokens, serialized, token) {
  if (!token) return false;
  return SAFE_TOKEN_RE.test(token) ? tokens.has(token) : containsToken(serialized, token);
}

function addViolation(list, code, message, detail = undefined) {
  list.push(detail === undefined ? { code, message } : { code, message, detail });
}

function collectSharkCards(state) {
  const s = state.shark;
  return [
    ...(Array.isArray(s.market) ? s.market : []),
    ...(Array.isArray(s.deck) ? s.deck : []),
    ...(Array.isArray(s.cards) ? s.cards : []),
    ...(Array.isArray(s.discard) ? s.discard : []),
    ...(s.pendingAdventure?.card ? [s.pendingAdventure.card] : []),
  ];
}

function collectOctopusCards(state) {
  const o = state.octopus;
  const marketCards = o.market && typeof o.market === 'object'
    ? Object.values(o.market).flatMap((pile) => (Array.isArray(pile) ? pile : []))
    : [];
  return [
    ...(Array.isArray(o.hand) ? o.hand : []),
    ...(Array.isArray(o.draw) ? o.draw : []),
    ...(Array.isArray(o.discard) ? o.discard : []),
    ...(Array.isArray(o.trash) ? o.trash : []),
    ...(Array.isArray(o.played) ? o.played : []),
    ...marketCards,
  ];
}

export function collectAllDice(state) {
  const shark = state.shark || {};
  return [
    ...(Array.isArray(shark.supply) ? shark.supply : []),
    ...(Array.isArray(shark.bag) ? shark.bag : []),
    ...(Array.isArray(shark.pool) ? shark.pool : []),
    ...(Array.isArray(shark.drawnDice) ? shark.drawnDice : []),
    ...(Array.isArray(shark.storedEnergy) ? shark.storedEnergy : []),
    ...(Array.isArray(shark.hunger) ? shark.hunger : []),
    ...(Array.isArray(shark.cards) ? shark.cards.flatMap((c) => (c?.savedDie ? [c.savedDie] : [])) : []),
    ...(Array.isArray(shark.growth) ? shark.growth.flatMap((t) => (Array.isArray(t?.dice) ? t.dice : [])) : []),
    ...(Array.isArray(state.currentSpaces) ? state.currentSpaces.flatMap((x) => (x?.die ? [x.die] : [])) : []),
    ...(Array.isArray(state.stagedActions) ? state.stagedActions.map((x) => x?.die).filter(Boolean) : []),
    ...(Array.isArray(state.pendingGrowth) ? state.pendingGrowth.map((x) => x?.die).filter(Boolean) : []),
    ...(state.confrontation?.die ? [state.confrontation.die] : []),
  ];
}

function scanStringTokens(str, out) {
  if (
    !str.includes('blk-')
    && !str.includes('die-')
    && !str.includes('octopus-')
    && !str.includes('shark-')
  ) {
    return;
  }
  if (SAFE_TOKEN_RE.test(str)) {
    out.add(str);
    return;
  }
  const matches = str.match(/[A-Za-z0-9_-]+/g);
  if (matches) {
    for (let i = 0; i < matches.length; i += 1) out.add(matches[i]);
  }
}

function collectPrefixedTokens(root, role, violations) {
  const out = new Set();
  const ancestors = new Set();
  const completed = new WeakSet();
  let cycleReported = false;

  if (root.octopus?.supportNotice !== undefined && root.octopus.supportNotice !== EXPECTED_SUPPORT_NOTICE) {
    addViolation(violations, 'VIEW_PRIVACY', `${role} 视图中 supportNotice 出现动态内容差异`, { role });
  }
  if (root.board?.geometry) {
    const geomKeys = Object.keys(root.board.geometry).sort();
    if (geomKeys.length !== EXPECTED_GEOMETRY_KEYS.length || geomKeys.some((k, i) => k !== EXPECTED_GEOMETRY_KEYS[i])) {
      addViolation(violations, 'VIEW_PRIVACY', `${role} 视图中 board.geometry 包含意外字段：${geomKeys.join(',')}`, { role, geomKeys });
    }
  }

  function walk(node, skipGeomRoot, skipOctopusNoticeRoot) {
    if (node === null || node === undefined) return;
    const t = typeof node;
    if (t === 'string') {
      scanStringTokens(node, out);
      return;
    }
    if (t !== 'object') return;
    if (ancestors.has(node)) {
      if (!cycleReported) {
        cycleReported = true;
        addViolation(violations, 'VIEW_PRIVACY', `${role} 视图包含循环引用，无法序列化`, { role });
      }
      return;
    }
    if (completed.has(node) && !skipGeomRoot && !skipOctopusNoticeRoot) return;
    ancestors.add(node);
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        walk(node[i], false, false);
      }
    } else {
      const keys = Object.keys(node);
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        if (skipGeomRoot && k === 'geometry') continue;
        if (skipOctopusNoticeRoot && k === 'supportNotice') continue;
        scanStringTokens(k, out);
        const val = node[k];
        if (typeof val === 'string') {
          scanStringTokens(val, out);
        } else if (val !== null && typeof val === 'object') {
          walk(val, k === 'board' && node === root, k === 'octopus' && node === root);
        }
      }
    }
    ancestors.delete(node);
    if (!skipGeomRoot && !skipOctopusNoticeRoot) completed.add(node);
  }

  walk(root, false, false);
  return out;
}

export function checkViewPrivacy(state, octoView, sharkView) {
  const violations = [];
  if (!octoView || !sharkView) {
    addViolation(violations, 'VIEW_PRIVACY', '缺少章鱼或鲨鱼视图');
    return violations;
  }

  const octoTokens = collectPrefixedTokens(octoView, 'octopus', violations);
  const sharkTokens = collectPrefixedTokens(sharkView, 'shark', violations);

  const eatTopHidden = state.activeRole === 'octopus' && (state.octopus?.eatLearnedThisTurn ?? 0) > 0;
  const hiddenMarketIds = [
    ...(state.octopus?.market?.move?.slice(1) ?? []),
    ...(state.octopus?.market?.hide?.slice(1) ?? []),
    ...(state.octopus?.market?.learn?.slice(1) ?? []),
    ...(state.octopus?.market?.eat?.slice(eatTopHidden ? 0 : 1) ?? []),
  ].map((c) => c?.physicalId).filter(Boolean);
  const hiddenSharkDeckIds = (state.shark?.deck ?? []).map((c) => c?.physicalId ?? c?.id).filter(Boolean);

  for (const [role, view, tokens] of [
    ['octopus', octoView, octoTokens],
    ['shark', sharkView, sharkTokens],
  ]) {
    for (const key of FORBIDDEN_TOP_VIEW_KEYS) {
      if (Object.hasOwn(view, key) && view[key] !== undefined) {
        addViolation(violations, 'VIEW_PRIVACY', `${role} 视图泄露顶层隐私字段 ${key}`, { role, key });
      }
    }
    if (view.octopus && Object.hasOwn(view.octopus, 'draw') && view.octopus.draw !== undefined) {
      addViolation(violations, 'VIEW_PRIVACY', `${role} 视图泄露 octopus.draw`, { role });
    }
    if (view.octopus && Object.hasOwn(view.octopus, 'played') && view.octopus.played !== undefined) {
      addViolation(violations, 'VIEW_PRIVACY', `${role} 视图泄露 octopus.played`, { role });
    }
    for (const key of ['bag', 'deck', 'supply']) {
      if (view.shark && Object.hasOwn(view.shark, key) && view.shark[key] !== undefined) {
        addViolation(violations, 'VIEW_PRIVACY', `${role} 视图泄露 shark.${key}`, { role, key });
      }
    }
    if (eatTopHidden && view.octopus?.market?.eat?.top !== null) {
      addViolation(violations, 'VIEW_PRIVACY', `${role} 视图在同回合已学过 Eat 时仍暴露了 eat.top`, { role });
    }
    if (state.confrontation?.active && view.confrontation && Object.hasOwn(view.confrontation, 'chosen')) {
      addViolation(violations, 'VIEW_PRIVACY', `${role} 视图在对峙期间泄露 chosen`, { role });
    }
    if (state.pendingShuffle && view.pendingShuffle) {
      for (const key of FORBIDDEN_SHUFFLE_VIEW_KEYS) {
        if (Object.hasOwn(view.pendingShuffle, key)) {
          addViolation(violations, 'VIEW_PRIVACY', `${role} 视图在 pendingShuffle 泄露 ${key}`, { role, key });
        }
      }
    }
    if (view.pendingSetup && Object.hasOwn(view.pendingSetup, 'blockBag')) {
      addViolation(violations, 'VIEW_PRIVACY', `${role} 视图在 pendingSetup 泄露 blockBag`, { role });
    }
    for (const pid of hiddenSharkDeckIds) {
      if (tokens.has(pid)) {
        addViolation(violations, 'VIEW_PRIVACY', `${role} 视图泄露鲨鱼暗牌库牌身份 ${pid}`, { role, pid });
      }
    }
    for (const pid of hiddenMarketIds) {
      if (tokens.has(pid)) {
        addViolation(violations, 'VIEW_PRIVACY', `${role} 视图泄露章鱼暗牌堆牌身份 ${pid}`, { role, pid });
      }
    }
  }

  for (const key of ['pendingLearning', 'pendingCardEffect', 'pendingSnailSearch']) {
    if (Object.hasOwn(sharkView, key) && sharkView[key] !== undefined) {
      addViolation(violations, 'VIEW_PRIVACY', `鲨鱼视图泄露 ${key}`, { key });
    }
  }
  for (const key of ['hand', 'reserveBlocks', 'eatPileFoodId']) {
    if (sharkView.octopus && Object.hasOwn(sharkView.octopus, key) && sharkView.octopus[key] !== undefined) {
      addViolation(violations, 'VIEW_PRIVACY', `鲨鱼视图泄露 octopus.${key}`, { key });
    }
  }
  if (Array.isArray(state.zones) && Array.isArray(sharkView.board?.zones)) {
    for (const zone of state.zones) {
      const realBlock = zone.blockId ? state.blocks?.[zone.blockId] : null;
      if (!realBlock || realBlock.visibility !== 'hidden') continue;
      const viewZone = sharkView.board.zones.find((z) => z.id === zone.id);
      const vb = viewZone?.block;
      if (!vb || vb.visibility !== 'hidden') {
        addViolation(violations, 'VIEW_PRIVACY', `鲨鱼视图在隐藏区域 ${zone.id} 的 block 可见性异常`, { zoneId: zone.id });
        continue;
      }
      const keys = Object.keys(vb).sort();
      if (keys.length !== 2 || keys[0] !== 'visibility' || keys[1] !== 'zoneId') {
        addViolation(violations, 'VIEW_PRIVACY', `鲨鱼视图在隐藏区域 ${zone.id} 泄露额外字段：${keys.join(',')}`, { zoneId: zone.id, keys });
      }
    }
  }
  const octopusBlock = Object.values(state.blocks || {}).find((b) => b?.type === 'octopus');
  if (octopusBlock && octopusBlock.visibility !== 'revealed' && sharkView.octopus?.octopusZoneId !== null) {
    addViolation(violations, 'VIEW_PRIVACY', '章鱼未揭示时鲨鱼视图泄露 octopusZoneId');
  }
  for (const blockId of Object.keys(state.blocks || {})) {
    if (sharkTokens.has(blockId)) {
      addViolation(violations, 'VIEW_PRIVACY', `鲨鱼视图泄露内部方块 ID ${blockId}`, { blockId });
    }
  }
  for (const card of [...(state.octopus?.hand ?? []), ...(state.octopus?.draw ?? [])]) {
    if (card?.physicalId && sharkTokens.has(card.physicalId)) {
      addViolation(violations, 'VIEW_PRIVACY', `鲨鱼视图泄露章鱼手牌/抽牌堆身份 ${card.physicalId}`, { physicalId: card.physicalId });
    }
  }
  if (sharkView.confrontation?.pendingStrategy && Object.hasOwn(sharkView.confrontation.pendingStrategy, 'candidates')) {
    addViolation(violations, 'VIEW_PRIVACY', '鲨鱼视图泄露对峙策略 candidates');
  }

  if (!Array.isArray(octoView.shark?.pool) || octoView.shark.pool.length !== 0) {
    addViolation(violations, 'VIEW_PRIVACY', '章鱼视图泄露 shark.pool');
  }
  if (!Array.isArray(octoView.shark?.drawnDice) || octoView.shark.drawnDice.length !== 0) {
    addViolation(violations, 'VIEW_PRIVACY', '章鱼视图泄露 shark.drawnDice');
  }
  if (octoView.options?.poolDice !== undefined && (!Array.isArray(octoView.options.poolDice) || octoView.options.poolDice.length !== 0)) {
    addViolation(violations, 'VIEW_PRIVACY', '章鱼视图泄露 options.poolDice');
  }
  for (const die of [...(state.shark?.pool ?? []), ...(state.shark?.drawnDice ?? [])]) {
    if (die?.id && octoTokens.has(die.id)) {
      addViolation(violations, 'VIEW_PRIVACY', `章鱼视图泄露鲨鱼骰池/已抽未掷骰 ID ${die.id}`, { dieId: die.id });
    }
  }
  if (state.phase !== 'octopus-search') {
    for (const card of state.octopus?.draw ?? []) {
      if (card?.physicalId && octoTokens.has(card.physicalId)) {
        addViolation(violations, 'VIEW_PRIVACY', `章鱼视图泄露抽牌堆顺序/身份 ${card.physicalId}`, { physicalId: card.physicalId });
      }
    }
  }

  return violations;
}

function checkFiniteJsonValues(root) {
  const ancestors = new Set();
  const completed = new WeakSet();
  function walk(val) {
    if (val === null || val === undefined) return null;
    const t = typeof val;
    if (t === 'string' || t === 'boolean') return null;
    if (t === 'number') {
      return Number.isFinite(val) ? null : '状态包含 NaN 或 Infinity';
    }
    if (t !== 'object') {
      return `状态不可 JSON 序列化：包含 ${t}`;
    }
    if (ancestors.has(val)) {
      return '状态不可 JSON 序列化：存在循环引用';
    }
    if (completed.has(val)) return null;
    ancestors.add(val);
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i += 1) {
        const err = walk(val[i]);
        if (err) return err;
      }
    } else {
      const keys = Object.keys(val);
      for (let i = 0; i < keys.length; i += 1) {
        const err = walk(val[keys[i]]);
        if (err) return err;
      }
    }
    ancestors.delete(val);
    completed.add(val);
    return null;
  }
  return walk(root);
}

function checkSchema(state, violations) {
  if (!state || typeof state !== 'object') {
    addViolation(violations, 'STATE_SCHEMA', '状态不是有效对象');
    return false;
  }
  if (state.version !== EXPECTED_VERSION) {
    addViolation(violations, 'STATE_SCHEMA', `状态版本不匹配：期望 ${EXPECTED_VERSION}，实际 ${state.version}`);
  }
  if (!Number.isInteger(state.rng) || state.rng < 0 || state.rng > 0xffffffff) {
    addViolation(violations, 'STATE_SCHEMA', `rng 非有效 uint32：${state.rng}`);
  }
  if (!Number.isInteger(state.turn) || state.turn < 0) {
    addViolation(violations, 'STATE_SCHEMA', `turn 非有效非负整数：${state.turn}`);
  }
  if (!VALID_ROLES.has(state.activeRole)) {
    addViolation(violations, 'STATE_SCHEMA', `activeRole 非法：${state.activeRole}`);
  }
  if (!Array.isArray(state.history)) {
    addViolation(violations, 'STATE_SCHEMA', 'history 不是数组');
  }
  const jsonErr = checkFiniteJsonValues(state);
  if (jsonErr) {
    addViolation(violations, 'STATE_SCHEMA', jsonErr);
    return false;
  }
  return true;
}

function checkBlocksConservation(state, violations) {
  if (!state.blocks || typeof state.blocks !== 'object' || Array.isArray(state.blocks)) {
    addViolation(violations, 'BLOCKS_CONSERVATION', 'blocks 容器缺失或格式错误');
    return;
  }
  const entries = Object.entries(state.blocks);
  if (entries.length !== 18) {
    addViolation(violations, 'BLOCKS_CONSERVATION', `方块总数必须为 18，实际 ${entries.length}`);
  }

  const typeCounts = { octopus: 0, food: 0, trap: 0, 'double-shell': 0, shell: 0 };
  const byLocation = {
    'setup-bag': new Set(),
    zone: new Set(),
    reserve: new Set(),
    'eat-pile': new Set(),
    'food-track': new Set(),
    'shuffle-bag': new Set(),
    'shuffle-drawn': new Set(),
  };

  for (const [key, block] of entries) {
    if (!block || typeof block !== 'object' || block.id !== key) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `方块键名与 id 不一致：${key}`);
      continue;
    }
    if (!Object.hasOwn(typeCounts, block.type)) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `未知方块类型：${block.id} (${block.type})`);
    } else {
      typeCounts[block.type] += 1;
    }
    if (!VALID_BLOCK_LOCATIONS.has(block.location)) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `方块 ${block.id} 位置非法：${block.location}`);
    } else {
      byLocation[block.location].add(block.id);
    }
    if (block.visibility !== 'hidden' && block.visibility !== 'revealed') {
      addViolation(violations, 'BLOCKS_CONSERVATION', `方块 ${block.id} 可见性非法：${block.visibility}`);
    }
    if ((block.location === 'reserve' || block.location === 'eat-pile' || block.location === 'food-track') && block.visibility !== 'revealed') {
      addViolation(violations, 'BLOCKS_CONSERVATION', `板边/食物区方块 ${block.id} 必须为 revealed`);
    }
    if (block.type === 'octopus' && ['reserve', 'eat-pile', 'food-track'].includes(block.location)) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `章鱼本体方块处于非法容器：${block.location}`);
    }
    if (block.location !== 'zone' && block.zoneId !== null) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `非版图方块 ${block.id} (${block.location}) 仍残留 zoneId=${block.zoneId}`);
    }
  }

  for (const [type, expected] of Object.entries(EXPECTED_BLOCK_TYPES)) {
    if (typeCounts[type] !== expected) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `方块类型 ${type} 数量期望 ${expected}，实际 ${typeCounts[type]}`);
    }
  }

  // zones 双向一致性
  if (!Array.isArray(state.zones) || state.zones.length !== 9) {
    addViolation(violations, 'BLOCKS_CONSERVATION', `zones 数量必须为 9，实际 ${state.zones?.length}`);
    return;
  }
  const zoneIdsSeen = new Set();
  const occupiedZoneBlocks = new Set();
  const emptyZoneIds = [];
  for (const zone of state.zones) {
    if (!zone || !EXPECTED_ZONE_IDS.has(zone.id) || zoneIdsSeen.has(zone.id)) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `zone 定义异常或重复：${zone?.id}`);
      continue;
    }
    zoneIdsSeen.add(zone.id);
    if (zone.blockId === null) {
      emptyZoneIds.push(zone.id);
    } else {
      if (occupiedZoneBlocks.has(zone.blockId)) {
        addViolation(violations, 'BLOCKS_CONSERVATION', `方块 ${zone.blockId} 同时出现在多个区域`);
      }
      occupiedZoneBlocks.add(zone.blockId);
      const b = state.blocks[zone.blockId];
      if (!b || b.location !== 'zone' || b.zoneId !== zone.id) {
        addViolation(violations, 'BLOCKS_CONSERVATION', `区域 ${zone.id} 的 blockId (${zone.blockId}) 与 blocks 记录不双向一致`);
      }
    }
  }
  for (const id of byLocation.zone) {
    if (!occupiedZoneBlocks.has(id)) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `blocks 标记为 zone 的 ${id} 未被任何区域持有`);
    }
  }

  // reserve 双向一致性
  if (!Array.isArray(state.reserve)) {
    addViolation(violations, 'BLOCKS_CONSERVATION', 'reserve 不是数组');
  } else {
    const reserveSet = new Set(state.reserve);
    if (reserveSet.size !== state.reserve.length) {
      addViolation(violations, 'BLOCKS_CONSERVATION', 'reserve 中存在重复方块 ID');
    }
    for (const id of reserveSet) {
      if (!byLocation.reserve.has(id)) {
        addViolation(violations, 'BLOCKS_CONSERVATION', `reserve 引用了非 reserve 状态的方块 ${id}`);
      }
    }
    for (const id of byLocation.reserve) {
      if (!reserveSet.has(id)) {
        addViolation(violations, 'BLOCKS_CONSERVATION', `blocks 中 location=reserve 的 ${id} 不在 reserve 列表中`);
      }
    }
  }

  // eat-pile 双向一致性
  if (byLocation['eat-pile'].size > 1) {
    addViolation(violations, 'BLOCKS_CONSERVATION', `eat-pile 最多只能有 1 块，实际 ${byLocation['eat-pile'].size}`);
  } else if (byLocation['eat-pile'].size === 1) {
    const [eatId] = [...byLocation['eat-pile']];
    const eatBlock = state.blocks[eatId];
    if (eatBlock?.type !== 'food') {
      addViolation(violations, 'BLOCKS_CONSERVATION', `eat-pile 方块 ${eatId} 必须为 food 类型`);
    }
    if (state.octopus?.eatPileFoodId !== eatId) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `eatPileFoodId (${state.octopus?.eatPileFoodId}) 与 eat-pile 方块 (${eatId}) 不一致`);
    }
  } else if (state.octopus?.eatPileFoodId !== null) {
    addViolation(violations, 'BLOCKS_CONSERVATION', `无 eat-pile 方块时 eatPileFoodId 应为 null，实际 ${state.octopus?.eatPileFoodId}`);
  }

  // food-track 双向一致性
  if (!Array.isArray(state.foodTrack)) {
    addViolation(violations, 'BLOCKS_CONSERVATION', 'foodTrack 不是数组');
  } else {
    const trackSet = new Set(state.foodTrack);
    if (trackSet.size !== state.foodTrack.length) {
      addViolation(violations, 'BLOCKS_CONSERVATION', 'foodTrack 包含重复食物');
    }
    if (trackSet.size !== byLocation['food-track'].size) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `foodTrack 数量 (${trackSet.size}) 与 food-track 方块数 (${byLocation['food-track'].size}) 不一致`);
    }
    for (const id of byLocation['food-track']) {
      const b = state.blocks[id];
      if (b?.type !== 'food' || !trackSet.has(b.subtype)) {
        addViolation(violations, 'BLOCKS_CONSERVATION', `food-track 方块 ${id} 未正确登记于 foodTrack`);
      }
    }
  }

  // pendingSetup / pendingShuffle 双向一致性
  if (state.phase === 'setup' && state.pendingSetup) {
    const setupBag = Array.isArray(state.pendingSetup.blockBag) ? state.pendingSetup.blockBag : [];
    const setupBagSet = new Set(setupBag);
    if (setupBagSet.size !== setupBag.length || setupBagSet.size !== byLocation['setup-bag'].size || ![...byLocation['setup-bag']].every((id) => setupBagSet.has(id))) {
      addViolation(violations, 'BLOCKS_CONSERVATION', 'pendingSetup.blockBag 与 setup-bag 方块不双向一致');
    }
    if (emptyZoneIds.length !== setupBag.length) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `开局待摆方块数 (${setupBag.length}) 与空区域数 (${emptyZoneIds.length}) 不一致`);
    }
    if (byLocation['shuffle-bag'].size > 0 || byLocation['shuffle-drawn'].size > 0) {
      addViolation(violations, 'BLOCKS_CONSERVATION', '开局布置期间不得存在 shuffle-bag 或 shuffle-drawn 方块');
    }
  } else {
    if (state.pendingSetup) {
      addViolation(violations, 'BLOCKS_CONSERVATION', `非 setup 阶段 (${state.phase}) 仍残留 pendingSetup`);
    }
    if (byLocation['setup-bag'].size > 0) {
      addViolation(violations, 'BLOCKS_CONSERVATION', '非 setup 阶段仍残留 setup-bag 方块');
    }
    if (!state.pendingShuffle) {
      if (emptyZoneIds.length > 0) {
        addViolation(violations, 'BLOCKS_CONSERVATION', `非混洗期间存在空区域：${emptyZoneIds.join(',')}`);
      }
      if (byLocation['shuffle-bag'].size > 0 || byLocation['shuffle-drawn'].size > 0) {
        addViolation(violations, 'BLOCKS_CONSERVATION', '非混洗期间存在 shuffle-bag 或 shuffle-drawn 方块');
      }
    } else {
      const p = state.pendingShuffle;
      const shuffleEmpty = Array.isArray(p.emptyZones) ? p.emptyZones : [];
      const bagIds = Array.isArray(p.bag) ? p.bag : [];
      const drawnIds = p.drawn ? [p.drawn] : [];
      if (new Set(shuffleEmpty).size !== shuffleEmpty.length || emptyZoneIds.length !== shuffleEmpty.length) {
        addViolation(violations, 'BLOCKS_CONSERVATION', 'pendingShuffle.emptyZones 与版图实际空位数量不匹配');
      } else {
        for (const zId of shuffleEmpty) {
          if (!emptyZoneIds.includes(zId)) {
            addViolation(violations, 'BLOCKS_CONSERVATION', `pendingShuffle.emptyZones 包含非空区域 ${zId}`);
          }
        }
      }
      if (bagIds.length + drawnIds.length !== emptyZoneIds.length) {
        addViolation(violations, 'BLOCKS_CONSERVATION', '混洗袋+手头抽取块数不等于版图空位数');
      }
      const bagSet = new Set(bagIds);
      if (bagSet.size !== bagIds.length || bagSet.size !== byLocation['shuffle-bag'].size || ![...byLocation['shuffle-bag']].every((id) => bagSet.has(id))) {
        addViolation(violations, 'BLOCKS_CONSERVATION', 'pendingShuffle.bag 与 shuffle-bag 方块不双向一致');
      }
      if (drawnIds.length !== byLocation['shuffle-drawn'].size || !drawnIds.every((id) => byLocation['shuffle-drawn'].has(id))) {
        addViolation(violations, 'BLOCKS_CONSERVATION', 'pendingShuffle.drawn 与 shuffle-drawn 方块不双向一致');
      }
    }
  }
}

function checkDiceConservation(state, violations) {
  const shark = state.shark || {};
  const allDice = collectAllDice(state);
  if (allDice.length !== 35) {
    addViolation(violations, 'DICE_CONSERVATION', `全部实体骰必须为 35 颗，实际 ${allDice.length}`);
  }
  const seenIds = new Set();
  const colorCounts = { current: 0, search: 0, strike: 0 };
  for (const die of allDice) {
    if (!die || typeof die !== 'object' || typeof die.id !== 'string' || !die.id) {
      addViolation(violations, 'DICE_CONSERVATION', '存在无效骰子对象或缺失 id');
      continue;
    }
    if (seenIds.has(die.id)) {
      addViolation(violations, 'DICE_CONSERVATION', `骰子 ID 重复：${die.id}`);
    }
    seenIds.add(die.id);
    if (!Object.hasOwn(colorCounts, die.color)) {
      addViolation(violations, 'DICE_CONSERVATION', `未知骰子颜色：${die.id} (${die.color})`);
    } else {
      colorCounts[die.color] += 1;
    }
    if (!Object.hasOwn(die, 'value') || (die.value !== null && (!Number.isInteger(die.value) || die.value < 1 || die.value > 6))) {
      addViolation(violations, 'DICE_CONSERVATION', `骰子 ${die.id} 点数非法：${die.value}`);
    }
  }
  for (const [color, expected] of Object.entries(EXPECTED_DIE_COLORS)) {
    if (colorCounts[color] !== expected) {
      addViolation(violations, 'DICE_CONSERVATION', `颜色 ${color} 骰子总数期望 ${expected}，实际 ${colorCounts[color]}`);
    }
  }

  for (const die of shark.pool ?? []) {
    if (!Number.isInteger(die?.value) || die.value < 1 || die.value > 6) {
      addViolation(violations, 'DICE_CONSERVATION', `骰池中的骰子 ${die?.id} 点数必须为 1–6`);
    }
  }
  if ((shark.storedEnergy?.length ?? 0) > 3) {
    addViolation(violations, 'DICE_CONSERVATION', `storedEnergy 超过上限 3：${shark.storedEnergy.length}`);
  }
  for (const die of shark.storedEnergy ?? []) {
    if (!Number.isInteger(die?.value) || die.value < 1 || die.value > 6) {
      addViolation(violations, 'DICE_CONSERVATION', `储能区骰子 ${die?.id} 点数必须为 1–6`);
    }
  }
  if ((shark.hunger?.length ?? 0) > 7) {
    addViolation(violations, 'DICE_CONSERVATION', `饥饿轨超过上限 7：${shark.hunger.length}`);
  }
  for (const tile of shark.growth ?? []) {
    if (tile.filled !== tile.dice?.length) {
      addViolation(violations, 'DICE_CONSERVATION', `成长板 ${tile.index} filled 与 dice.length 不一致`);
    }
    if ((tile.dice?.length ?? 0) > 3) {
      addViolation(violations, 'DICE_CONSERVATION', `成长板 ${tile.index} 骰子超过 3 颗`);
    }
    if (tile.active && (tile.dice?.length ?? 0) > 0) {
      addViolation(violations, 'DICE_CONSERVATION', `已翻面成长板 ${tile.index} 仍滞留骰子`);
    }
  }
  for (const space of state.currentSpaces ?? []) {
    if (space.die !== null) {
      if (space.die.color !== 'current' || space.value !== space.die.value || !Number.isInteger(space.value) || space.value < 1 || space.value > 6) {
        addViolation(violations, 'DICE_CONSERVATION', `水流格 ${space.id} die 与 value 不一致或颜色/点数非法`);
      }
    } else if (space.value !== null) {
      addViolation(violations, 'DICE_CONSERVATION', `空水流格 ${space.id} 仍残留 value=${space.value}`);
    }
  }
}

function checkCardsConservation(state, violations) {
  const octopusCards = collectOctopusCards(state);
  if (octopusCards.length !== 24) {
    addViolation(violations, 'CARDS_CONSERVATION', `章鱼实体牌必须为 24 张，实际 ${octopusCards.length}`);
  }
  const seenOcto = new Set();
  for (const card of octopusCards) {
    const pid = card?.physicalId;
    if (!pid || !EXPECTED_OCTOPUS_CARD_IDS.has(pid)) {
      addViolation(violations, 'CARDS_CONSERVATION', `存在未知章鱼实体牌：${pid}`);
      continue;
    }
    if (seenOcto.has(pid)) {
      addViolation(violations, 'CARDS_CONSERVATION', `章鱼实体牌重复：${pid}`);
    }
    seenOcto.add(pid);
  }
  if (seenOcto.size !== EXPECTED_OCTOPUS_CARD_IDS.size) {
    addViolation(violations, 'CARDS_CONSERVATION', `章鱼去重后实体牌数必须为 24，实际 ${seenOcto.size}`);
  }

  const sharkCards = collectSharkCards(state);
  if (sharkCards.length !== 23) {
    addViolation(violations, 'CARDS_CONSERVATION', `鲨鱼实体牌必须为 23 张，实际 ${sharkCards.length}`);
  }
  const seenShark = new Set();
  for (const card of sharkCards) {
    const pid = card?.physicalId ?? card?.id;
    if (!pid || !EXPECTED_SHARK_CARD_IDS.has(pid)) {
      addViolation(violations, 'CARDS_CONSERVATION', `存在未知鲨鱼实体牌：${pid}`);
      continue;
    }
    if (seenShark.has(pid)) {
      addViolation(violations, 'CARDS_CONSERVATION', `鲨鱼实体牌重复：${pid}`);
    }
    seenShark.add(pid);
  }
  if (seenShark.size !== EXPECTED_SHARK_CARD_IDS.size) {
    addViolation(violations, 'CARDS_CONSERVATION', `鲨鱼去重后实体牌数必须为 23，实际 ${seenShark.size}`);
  }

  if (state.confrontation) {
    for (const side of ['octopus', 'shark']) {
      const rem = state.confrontation.remaining?.[side];
      if (!Array.isArray(rem) || new Set(rem).size !== rem.length || rem.some((c) => !CONFRONTATION_COLORS.has(c))) {
        addViolation(violations, 'CARDS_CONSERVATION', `对峙剩余牌 remaining.${side} 异常`);
      }
    }
  }
}

function checkLegalCommandsAndViews(state, providedViews, violations) {
  let octoView = providedViews?.octopus;
  let sharkView = providedViews?.shark;
  try {
    if (!octoView) octoView = getView(state, 'octopus');
    if (!sharkView) sharkView = getView(state, 'shark');
  } catch (error) {
    addViolation(violations, 'LEGAL_COMMANDS', `getView 抛出异常：${error?.message ?? error}`);
    return { octoView: null, sharkView: null };
  }

  if (state.phase === 'gameover') {
    if (!VALID_ROLES.has(state.winner)) {
      addViolation(violations, 'LEGAL_COMMANDS', `gameover 状态缺少有效 winner：${state.winner}`);
    }
    if ((octoView.legalCommands?.length ?? 0) > 0 || (sharkView.legalCommands?.length ?? 0) > 0) {
      addViolation(violations, 'LEGAL_COMMANDS', 'gameover 状态下 legalCommands 必须为空');
    }
    if ((octoView.decisionRoles?.length ?? 0) > 0 || (sharkView.decisionRoles?.length ?? 0) > 0) {
      addViolation(violations, 'LEGAL_COMMANDS', 'gameover 状态下 decisionRoles 必须为空');
    }
  } else {
    if (state.winner !== null) {
      addViolation(violations, 'LEGAL_COMMANDS', `非终局阶段 (${state.phase}) 不得提前设置 winner=${state.winner}`);
    }
    const octoRoles = octoView.decisionRoles ?? [];
    const sharkRoles = sharkView.decisionRoles ?? [];
    if (JSON.stringify(octoRoles) !== JSON.stringify(sharkRoles) || octoRoles.length === 0) {
      addViolation(violations, 'LEGAL_COMMANDS', `双方视图 decisionRoles 不一致或为空：octo=${JSON.stringify(octoRoles)}, shark=${JSON.stringify(sharkRoles)}`);
    }
    for (const role of octoRoles) {
      const cmds = role === 'octopus' ? octoView.legalCommands : sharkView.legalCommands;
      if (!Array.isArray(cmds) || cmds.length === 0) {
        addViolation(violations, 'LEGAL_COMMANDS', `非终局死锁：阶段 ${state.phase} 中决策方 ${role} 的 legalCommands 为空`);
      }
    }
    if ((octoView.legalCommands?.length ?? 0) + (sharkView.legalCommands?.length ?? 0) === 0) {
      addViolation(violations, 'LEGAL_COMMANDS', `非终局死锁：阶段 ${state.phase} 双方均无合法命令`);
    }
  }

  for (const cmd of [...(octoView.legalCommands ?? []), ...(sharkView.legalCommands ?? [])]) {
    if (!PUBLIC_COMMAND_TYPES.has(cmd?.type)) {
      addViolation(violations, 'LEGAL_COMMANDS', `合法命令类型 ${cmd?.type} 未列入 PUBLIC_COMMAND_TYPES`);
    }
  }

  const privacyViolations = checkViewPrivacy(state, octoView, sharkView);
  violations.push(...privacyViolations);
  return { octoView, sharkView };
}

export function checkStateInvariants(state, options = {}) {
  const violations = [];
  if (!checkSchema(state, violations)) {
    return { ok: false, violations };
  }
  checkBlocksConservation(state, violations);
  checkDiceConservation(state, violations);
  checkCardsConservation(state, violations);
  checkLegalCommandsAndViews(state, options.views, violations);
  return { ok: violations.length === 0, violations };
}

export function assertStateInvariants(state, options = {}) {
  const result = checkStateInvariants(state, options);
  if (!result.ok) {
    const summary = result.violations.map((v) => `[${v.code}] ${v.message}`).join('; ');
    throw new Error(`状态守恒校验失败（${result.violations.length} 项）：${summary}`);
  }
  return result;
}

export function checkApplyCommandNoSideEffects(state, command, options = {}) {
  const applyFn = options.applyFn || applyCommand;
  const beforeStateJson = JSON.stringify(state);
  const beforeCmdJson = JSON.stringify(command);
  const violations = [];

  const result = applyFn(state, command);

  if (JSON.stringify(state) !== beforeStateJson) {
    addViolation(violations, 'INPUT_STATE_MUTATED', `执行 ${command?.type} 修改了输入 state 对象`);
  }
  if (JSON.stringify(command) !== beforeCmdJson) {
    addViolation(violations, 'INPUT_COMMAND_MUTATED', `执行 ${command?.type} 修改了输入 command 对象`);
  }

  const rejected = result?.events?.some((e) => e.type === 'COMMAND_REJECTED');
  if (!rejected && result?.state) {
    if (
      result.state === state
      || result.state.zones === state.zones
      || result.state.blocks === state.blocks
      || result.state.octopus === state.octopus
      || result.state.shark === state.shark
    ) {
      addViolation(violations, 'SHARED_MUTABLE_REF', `执行 ${command?.type} 后返回状态仍与原状态共享顶层容器引用`);
    }
  }

  if (options.checkResultInvariants !== false && result?.state) {
    const inv = checkStateInvariants(result.state, { views: options.resultViews });
    violations.push(...inv.violations);
  }

  return { ok: violations.length === 0, violations, result };
}

export function checkReplayDeterminism(seed, commands, expectedFinalState) {
  const violations = [];
  let replayed = createGame(seed);
  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i];
    const result = applyCommand(replayed, cmd);
    if (result.events.some((e) => e.type === 'COMMAND_REJECTED')) {
      addViolation(violations, 'REPLAY_REJECTED', `重放第 ${i + 1} 步（${cmd?.type}）被拒绝：${result.events[0]?.reason ?? ''}`, { step: i + 1, command: cmd });
      return { ok: false, violations, finalState: replayed };
    }
    replayed = result.state;
  }
  if (JSON.stringify(replayed) !== JSON.stringify(expectedFinalState)) {
    addViolation(violations, 'REPLAY_DRIFT', `同 seed (${seed}) 重放 ${commands.length} 步后最终状态发生漂移`);
  }
  return { ok: violations.length === 0, violations, finalState: replayed };
}
