/**
 * D1 §2 原生测试：规则引擎 API、确定性状态模型与可回放机制。
 *
 * 只依赖 node:test 与 node:assert/strict；不使用真实时间、网络、DOM 或 Math.random。
 * §3/§4 的结算集测试（四食物、第七格、对峙、陷阱、搜索到章鱼）在后续阶段追加。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame, applyCommand, getView } from './kelp-engine.js';

const SEED = 17;

function serializer(value) {
  return JSON.stringify(value);
}

/** 从 requires.reveal.candidates 里凑出刚好等于费用的方块集合。 */
function pickReveal(command) {
  const reveal = command.requires && command.requires.reveal;
  if (!reveal) return null;
  const picked = [];
  let total = 0;
  for (const candidate of reveal.candidates) {
    if (total >= reveal.required) break;
    if (!candidate || picked.includes(candidate.zoneId)) continue;
    picked.push(candidate.zoneId);
    total += candidate.weight;
  }
  return total === reveal.required ? picked : null;
}

/** 只依据视图提供的候选构造章鱼命令；不复制任何规则判定。 */
function composeOctopusCommand(state) {
  const view = getView(state, 'octopus');
  const commands = view.legalCommands;
  const plays = commands.filter((command) => command.type === 'OCTOPUS_PLAY_CARD');

  for (const play of plays) {
    const target = play.requires && play.requires.target;
    if (!target) continue;
    const reveal = pickReveal(play);
    if (reveal === null) continue;
    if ((target.kind === 'hide-zone' || target.kind === 'eat-zone') && target.candidates.length > 0) {
      return { type: 'OCTOPUS_PLAY_CARD', cardUid: play.cardUid, reveal, target: { zoneId: target.candidates[0].zoneId } };
    }
    if (target.kind === 'swap-pairs' && target.candidates.length > 0) {
      const pair = target.candidates[0];
      return { type: 'OCTOPUS_PLAY_CARD', cardUid: play.cardUid, reveal, target: { pairs: [[pair.a, pair.b]] } };
    }
    if (target.kind === 'learn-gains') {
      const pile = target.piles.find((item) => item.count > 0 && item.top && item.top.effect.type !== 'eat');
      if (pile) {
        return {
          type: 'OCTOPUS_PLAY_CARD',
          cardUid: play.cardUid,
          reveal,
          target: { gains: [{ kind: 'card', pile: pile.pile }] },
        };
      }
    }
  }

  const discard = commands.find((command) => command.type === 'OCTOPUS_DISCARD_HIDE');
  if (discard) {
    const zone = discard.hideCandidates && discard.hideCandidates[0];
    return { type: 'OCTOPUS_DISCARD_HIDE', cardUid: discard.cardUid, ...(zone ? { zoneId: zone.zoneId } : {}) };
  }
  const draw = commands.find((command) => command.type === 'OCTOPUS_DRAW');
  return draw ? { type: 'OCTOPUS_DRAW' } : null;
}

/** 只依据视图提供的候选构造一条命令；role 决定读谁的视图。 */
function composeGenericCommand(state, role) {
  const view = getView(state, role);
  const commands = view.legalCommands;
  if (commands.length === 0) return null;

  const order = [
    'DRAW_AND_ROLL',
    'MOVE',
    'SEARCH',
    'STRIKE',
    'END_SHARK_TURN',
    'PLACE_CURRENT',
    'RESOLVE_TRAP',
    'CONFRONTATION_CHOICE',
  ];
  const found = order.map((type) => commands.find((command) => command.type === type)).find(Boolean) || commands[0];
  const command = { type: found.type };
  for (const key of ['spaceId', 'steps', 'direction', 'zoneId', 'role', 'color', 'dieId']) {
    if (found[key] !== undefined && found[key] !== null) command[key] = found[key];
  }
  if (found.type === 'RESOLVE_TRAP') {
    const requires = found.requires || {};
    if (requires.kind === 'hide-2') {
      command.choice = { zoneIds: requires.zoneIds.slice(0, 2).map((item) => item.zoneId) };
    } else if (requires.kind === 'discard-2-currents') {
      command.choice = { spaceIds: requires.spaces.slice(0, 2).map((item) => item.spaceId) };
    } else {
      command.choice = found.choice ? JSON.parse(JSON.stringify(found.choice)) : {};
    }
  }
  return command;
}

function composeSharkCommand(state) {
  return composeGenericCommand(state, 'shark');
}

/**
 * 按当前阶段挑一条可推进的命令。
 * 对峙与陷阱阶段双方都有合法命令，因此两种角色都试一遍，避免自动推进卡死。
 */
function nextCommand(state) {
  const roleOrder = state.activeRole === 'octopus' ? ['octopus', 'shark'] : ['shark', 'octopus'];
  for (const role of roleOrder) {
    if (getView(state, role).legalCommands.length === 0) continue;
    const command = role === 'octopus'
      ? (composeOctopusCommand(state) || composeGenericCommand(state, 'octopus'))
      : composeGenericCommand(state, 'shark');
    if (command) return command;
  }
  return null;
}

/** 推进至多 steps 条命令，返回 { state, commands }。 */
function play(seed, steps) {
  let state = createGame(seed);
  const commands = [];
  for (let index = 0; index < steps; index += 1) {
    if (state.phase === 'gameover') break;
    const command = nextCommand(state);
    if (!command) break;
    const result = applyCommand(state, command);
    if (result.events.some((event) => event.type === 'COMMAND_REJECTED')) {
      throw new Error(`自动推进被拒：${JSON.stringify(command)} → ${JSON.stringify(result.events)}`);
    }
    state = result.state;
    commands.push(command);
  }
  return { state, commands };
}

test('同 seed 初始状态字节串相同', () => {
  assert.equal(serializer(createGame(SEED)), serializer(createGame(SEED)));
});

test('不同 seed 初始状态不同', () => {
  assert.notEqual(serializer(createGame(SEED)), serializer(createGame(SEED + 1)));
});

test('createGame 只接受 uint32 seed', () => {
  for (const bad of [-1, 1.5, 2 ** 32, '17', null, undefined]) {
    assert.throws(() => createGame(bad), TypeError);
  }
  assert.doesNotThrow(() => createGame(0));
  assert.doesNotThrow(() => createGame(0xffffffff));
});

test('状态只含 JSON 值且 rng 为 uint32', () => {
  const state = createGame(SEED);
  assert.deepEqual(JSON.parse(serializer(state)), state);
  assert.ok(Number.isInteger(state.rng) && state.rng >= 0 && state.rng <= 0xffffffff);
  assert.ok(!serializer(state).includes('undefined'));
  assert.ok(!/NaN|Infinity/.test(serializer(state)));
  assert.equal(state.turn, 1);
  assert.equal(state.phase, 'octopus');
  assert.equal(state.activeRole, 'octopus');
});

test('开局组件数量符合规则书 p.5', () => {
  const state = createGame(SEED);
  const blocks = Object.values(state.blocks);
  const count = (predicate) => blocks.filter(predicate).length;
  assert.equal(blocks.length, 18);
  assert.equal(count((block) => block.type === 'octopus'), 1);
  assert.equal(count((block) => block.type === 'food'), 4);
  assert.equal(count((block) => block.type === 'trap'), 4);
  assert.equal(count((block) => block.type === 'double-shell'), 1);
  assert.equal(count((block) => block.type === 'shell'), 8);
  assert.equal(count((block) => block.location === 'zone'), 9);
  assert.equal(count((block) => block.location === 'reserve'), 8);
  assert.equal(count((block) => block.location === 'eat-pile'), 1);
  assert.equal(state.shark.bag.length, 11);
  assert.equal(state.octopus.hand.length, 4);
  assert.equal(state.octopus.hand[0].cardId, 'fast-learning');
  assert.equal(state.octopus.draw.length, 8);
  assert.equal(state.octopus.market.move.length, 4);
  assert.equal(state.octopus.market.hide.length, 2);
  assert.equal(state.octopus.market.learn.length, 2);
  assert.equal(state.octopus.market.eat.length, 4);
});

test('棋盘几何与 DESIGN 一致：区域值、ID、水流顺序、巢穴', () => {
  const geometry = getView(createGame(SEED), 'octopus').board.geometry;
  const zones = Object.fromEntries(geometry.zones.map((zone) => [zone.id, zone]));
  assert.deepEqual(
    Object.keys(zones).sort(),
    ['center', 'kelp-e', 'kelp-n', 'kelp-s', 'kelp-w', 'rock-ne', 'rock-nw', 'rock-se', 'rock-sw'],
  );
  assert.equal(zones.center.value, 2);
  for (const id of ['kelp-n', 'kelp-e', 'kelp-s', 'kelp-w']) assert.equal(zones[id].value, 4);
  for (const id of ['rock-nw', 'rock-ne', 'rock-se', 'rock-sw']) {
    assert.equal(zones[id].value, 5);
    assert.equal(zones[id].den, true);
  }
  assert.equal(geometry.currentOrder.length, 16);
  assert.deepEqual(geometry.currentOrder.slice(0, 4), ['cur-0', 'cur-1', 'cur-2', 'cur-3']);
  assert.deepEqual(geometry.dens.map((den) => den.spaceId), ['cur-0', 'cur-4', 'cur-8', 'cur-12']);
  assert.deepEqual(geometry.dens.map((den) => den.zoneId), ['rock-nw', 'rock-ne', 'rock-se', 'rock-sw']);
  for (const zone of geometry.zones) {
    assert.ok(zone.polygon.length >= 12);
    assert.ok(Number.isFinite(zone.blockSpace.x));
    assert.ok(Number.isFinite(zone.valueLabel.y));
  }
  const radii = geometry.perimeter.map((point) => Math.round(Math.hypot(point.x - geometry.board.cx, point.y - geometry.board.cy)));
  assert.ok(new Set(radii).size > 8, '外围水流必须是不规则闭环');
});

test('视图可序列化：两个角色', () => {
  const state = createGame(SEED);
  for (const role of ['octopus', 'shark']) {
    const view = getView(state, role);
    assert.deepEqual(JSON.parse(serializer(view)), view);
    assert.equal(view.role, role);
  }
  assert.throws(() => getView(state, 'judge'), TypeError);
});

test('视图隔离：鲨鱼视图不泄漏隐藏方块与章鱼私密信息', () => {
  const shark = getView(createGame(SEED), 'shark');
  let hidden = 0;
  for (const zone of shark.board.zones) {
    if (!zone.block || zone.block.visibility !== 'hidden') continue;
    hidden += 1;
    assert.deepEqual(Object.keys(zone.block).sort(), ['visibility', 'zoneId']);
  }
  assert.equal(hidden, 9);
  assert.ok(!('blocks' in shark));
  assert.ok(!('rng' in shark) && !('seed' in shark));
  assert.ok(!('hand' in shark.octopus));
  assert.ok(!('market' in shark.octopus));
  assert.ok(!serializer(shark).includes('blk-'));
  assert.equal(shark.shark.pool.length, 0);
});

test('非法命令返回 COMMAND_REJECTED 且状态深度相等', () => {
  const state = createGame(SEED);
  const before = serializer(state);
  for (const command of [{ type: 'NOPE' }, {}, null, { type: 'MOVE', steps: 1 }]) {
    const result = applyCommand(state, command);
    assert.ok(result.events.some((event) => event.type === 'COMMAND_REJECTED'));
    assert.equal(serializer(result.state), before);
  }
  assert.equal(serializer(state), before);
});

test('applyCommand 不变更输入状态', () => {
  const state = createGame(SEED);
  const snapshot = serializer(state);
  const command = composeOctopusCommand(state);
  const result = applyCommand(state, command);
  assert.equal(serializer(state), snapshot);
  assert.notEqual(serializer(result.state), snapshot);
});

test('history 记录 rngBefore/rngAfter 与命令', () => {
  const { state, commands } = play(SEED, 6);
  assert.equal(state.history.length, commands.length);
  assert.ok(state.history.length >= 6);
  state.history.forEach((entry, index) => {
    assert.deepEqual(entry.command, commands[index]);
    assert.equal(typeof entry.rngBefore, 'number');
    assert.equal(typeof entry.rngAfter, 'number');
    assert.ok(entry.rngAfter >= 0 && entry.rngAfter <= 0xffffffff);
  });
});

test('序列化重放：12 条以上命令回放后状态一致', () => {
  const { state } = play(SEED, 24);
  assert.ok(state.history.length >= 12, `只推进了 ${state.history.length} 条命令`);
  let replay = createGame(SEED);
  for (const entry of state.history) {
    const result = applyCommand(replay, entry.command);
    assert.ok(
      !result.events.some((event) => event.type === 'COMMAND_REJECTED'),
      `回放被拒：${entry.command.type}`,
    );
    replay = result.state;
  }
  assert.equal(serializer(replay), serializer(state));
});

test('合法命令自带候选，UI 不必复制规则判定', () => {
  const state = createGame(SEED);
  const view = getView(state, 'octopus');
  const plays = view.legalCommands.filter((command) => command.type === 'OCTOPUS_PLAY_CARD');
  assert.ok(plays.length >= 1);
  for (const play of plays) {
    assert.ok(play.requires && play.requires.reveal, '缺少支付费用候选');
    assert.ok(Array.isArray(play.requires.reveal.candidates));
    assert.ok(play.requires.target && typeof play.requires.target.kind === 'string');
  }
  const discards = view.legalCommands.filter((command) => command.type === 'OCTOPUS_DISCARD_HIDE');
  assert.ok(discards.length >= 1);
  for (const discard of discards) {
    assert.equal(typeof discard.cardUid, 'string');
    assert.ok(Array.isArray(discard.hideCandidates));
  }
});

/* ------------------------------------------------------------------ */
/* D1 §3/§4 结算集：四食物、饥饿第七格、对峙、陷阱、搜索到章鱼          */
/* 布阵工具只改 JSON 状态的摆位（zone.blockId / block.zoneId 同步维护）， */
/* 不复制任何规则判定；结算一律经 applyCommand。                        */
/* ------------------------------------------------------------------ */

function blockIdOf(state, type, subtype) {
  const id = Object.keys(state.blocks).find((key) => {
    const block = state.blocks[key];
    return block.type === type && (subtype === undefined || block.subtype === subtype);
  });
  if (!id) throw new Error(`找不到方块：${type}/${subtype || ''}`);
  return id;
}

/** 把 blockId 摆到 zoneId；原方块退回板边，保持 zone.blockId 与 block.zoneId 一致。 */
function placeBlock(state, zoneId, blockId) {
  const zone = state.zones.find((item) => item.id === zoneId);
  if (!zone) throw new Error(`没有区域：${zoneId}`);
  const block = state.blocks[blockId];
  const origin = block.zoneId ? state.zones.find((item) => item.id === block.zoneId) : null;
  if (origin && origin.id !== zoneId && origin.blockId === blockId) origin.blockId = null;
  const previous = zone.blockId ? state.blocks[zone.blockId] : null;
  if (previous && previous.id !== blockId) {
    previous.zoneId = null;
    previous.location = 'reserve';
    if (!state.reserve.includes(previous.id)) state.reserve.push(previous.id);
  }
  state.reserve = state.reserve.filter((id) => id !== blockId);
  block.location = 'zone';
  block.zoneId = zoneId;
  zone.blockId = blockId;
  return block;
}

function blockInZone(state, zoneId) {
  const zone = state.zones.find((item) => item.id === zoneId);
  return zone.blockId ? state.blocks[zone.blockId] : null;
}

function setPool(state, dice) {
  state.shark.pool = dice.map((die) => ({ ...die }));
}

function beginSharkActions(state, space, facing = 'cw') {
  state.phase = 'shark-actions';
  state.activeRole = 'shark';
  state.shark.position = { space, facing };
  return state;
}

test('四食物获胜', () => {
  const state = createGame(5);
  state.foodTrack = ['cape-rock-lobster', 'sea-snail', 'south-african-abalone'];
  placeBlock(state, 'center', 'blk-octopus');
  const foodId = blockIdOf(state, 'food', 'red-rock-crab');
  placeBlock(state, 'kelp-n', foodId);
  state.octopus.hand.push({ uid: 'test-eat-crab', cardId: 'eat-red-rock-crab' });

  const result = applyCommand(state, {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: 'test-eat-crab',
    reveal: [],
    target: { zoneId: 'kelp-n' },
  });

  const eaten = result.events.find((event) => event.type === 'FOOD_EATEN');
  assert.ok(eaten, '必须产生 FOOD_EATEN');
  assert.equal(eaten.track, 4);
  const over = result.events.find((event) => event.type === 'GAME_OVER');
  assert.ok(over, '第 4 个食物必须立即结束对局');
  assert.equal(over.winner, 'octopus');
  assert.equal(result.state.phase, 'gameover');
  assert.equal(result.state.winner, 'octopus');
  assert.equal(result.state.endReason, 'four-food');
  assert.equal(result.state.foodTrack.length, 4);
  assert.equal(result.state.blocks[foodId].location, 'food-track');
  assert.equal(blockInZone(result.state, 'kelp-n').type, 'shell', '食物方块由备用贝壳替换（规则书 p.9）');
  assert.deepEqual(getView(result.state, 'octopus').legalCommands, [], '对局结束后不再有合法命令');
});

test('饥饿到第七格失败', () => {
  const state = createGame(9);
  beginSharkActions(state, 2);
  setPool(state, [{ id: 'test-red', color: 'strike', value: 6 }]);
  state.shark.hunger = [1, 2, 3, 4, 5, 6];
  placeBlock(state, 'kelp-n', blockIdOf(state, 'shell'));

  const result = applyCommand(state, { type: 'STRIKE', dieId: 'test-red', zoneId: 'kelp-n' });

  const hunger = result.events.find((event) => event.type === 'HUNGER_ADDED');
  assert.ok(hunger, '打击非章鱼方块必须放红骰上饥饿轨（规则书 p.14）');
  assert.equal(hunger.count, 7);
  const over = result.events.find((event) => event.type === 'GAME_OVER');
  assert.ok(over, '第 7 颗饥饿骰必须立即结束对局');
  assert.equal(over.winner, 'octopus');
  assert.equal(result.state.phase, 'gameover');
  assert.equal(result.state.endReason, 'exhausted');
  assert.equal(result.state.winner, 'octopus');
  assert.equal(result.state.shark.hunger.length, 7);
  assert.deepEqual(getView(result.state, 'shark').legalCommands, []);
});

/** 用一次真实打击把对局推进到对峙阶段。 */
function strikeOctopus(state) {
  beginSharkActions(state, 2);
  setPool(state, [{ id: 'test-red', color: 'strike', value: 6 }]);
  state.blocks['blk-octopus'].visibility = 'hidden';
  placeBlock(state, 'kelp-n', 'blk-octopus');
  return applyCommand(state, { type: 'STRIKE', dieId: 'test-red', zoneId: 'kelp-n' });
}

/** 对同一区域的章鱼再次打击：下一次对峙要等新的打击（规则书 p.17）。 */
function strikeOctopusAgain(state, dieId) {
  state.phase = 'shark-actions';
  state.activeRole = 'shark';
  state.shark.position = { space: 2, facing: 'cw' };
  setPool(state, [{ id: dieId, color: 'strike', value: 6 }]);
  return applyCommand(state, { type: 'STRIKE', dieId, zoneId: 'kelp-n' });
}

function confrontationChoice(state, role, color) {
  return applyCommand(state, { type: 'CONFRONTATION_CHOICE', role, color });
}

test('三张对峙牌消耗与必胜', () => {
  const started = strikeOctopus(createGame(21));
  const opened = started.events.find((event) => event.type === 'CONFRONTATION_STARTED');
  assert.ok(opened, '打击到章鱼必须进入对峙');
  let state = started.state;
  assert.equal(state.phase, 'confrontation');
  assert.deepEqual(state.confrontation.remaining.octopus, ['yellow', 'red', 'turquoise']);
  assert.deepEqual(state.confrontation.remaining.shark, ['yellow', 'red', 'turquoise']);

  // 第 1 次对峙：颜色不匹配 → 章鱼逃脱；双方各消耗一张「章鱼所选颜色」的牌。
  state = confrontationChoice(state, 'octopus', 'yellow').state;
  const round1 = confrontationChoice(state, 'shark', 'red');
  const resolved1 = round1.events.find((event) => event.type === 'CONFRONTATION_RESOLVED');
  assert.equal(resolved1.outcome, 'escape');
  state = round1.state;
  assert.deepEqual(state.confrontation.remaining.octopus, ['red', 'turquoise'], '章鱼失去用掉的黄牌');
  assert.deepEqual(state.confrontation.remaining.shark, ['red', 'turquoise'], '鲨鱼失去与之匹配的黄牌，而非自己打出的红牌');
  assert.equal(state.confrontation.active, false, '逃脱后本次对峙结束，对局继续');
  assert.equal(state.confrontation.round, 2);
  assert.equal(state.phase, 'shark-actions');
  assert.equal(state.shark.hunger.length, 1, '逃脱后的红骰上饥饿轨（规则书 p.14）');

  // 第 2 次对峙：鲨鱼再次打击章鱼；仍不匹配 → 再消耗一对同色牌，双方各剩 1 张。
  const restrike2 = strikeOctopusAgain(state, 'test-red-2');
  assert.ok(restrike2.events.some((event) => event.type === 'CONFRONTATION_STARTED'));
  state = confrontationChoice(restrike2.state, 'octopus', 'turquoise').state;
  const round2 = confrontationChoice(state, 'shark', 'red');
  assert.equal(round2.events.find((event) => event.type === 'CONFRONTATION_RESOLVED').outcome, 'escape');
  state = round2.state;
  assert.deepEqual(state.confrontation.remaining.octopus, ['red']);
  assert.deepEqual(state.confrontation.remaining.shark, ['red']);
  assert.equal(state.confrontation.round, 3);
  assert.equal(state.shark.hunger.length, 2);

  // 第 3 次对峙：鲨鱼必定胜利并立即结束对局（规则书 p.17）。
  const restrike3 = strikeOctopusAgain(state, 'test-red-3');
  state = confrontationChoice(restrike3.state, 'octopus', 'red').state;
  const round3 = confrontationChoice(state, 'shark', 'red');
  const resolved3 = round3.events.find((event) => event.type === 'CONFRONTATION_RESOLVED');
  assert.equal(resolved3.round, 3);
  assert.equal(resolved3.outcome, 'shark-win');
  const over = round3.events.find((event) => event.type === 'GAME_OVER');
  assert.ok(over, '第 3 次对峙必须结束对局');
  assert.equal(over.winner, 'shark');
  assert.equal(round3.state.phase, 'gameover');
  assert.equal(round3.state.winner, 'shark');
  assert.equal(round3.state.endReason, 'confrontation');
  assert.deepEqual(getView(round3.state, 'shark').legalCommands, []);

  // 第 3 次对峙的「必定胜利」不以颜色匹配为前提：即使不匹配也判鲨鱼胜。
  const forced = strikeOctopus(createGame(22)).state;
  forced.confrontation.round = 3;
  forced.confrontation.remaining = { octopus: ['yellow'], shark: ['red'] };
  forced.confrontation.chosen = { octopus: null, shark: null };
  const forcedOctopus = confrontationChoice(forced, 'octopus', 'yellow').state;
  const forcedShark = confrontationChoice(forcedOctopus, 'shark', 'red');
  const forcedResolved = forcedShark.events.find((event) => event.type === 'CONFRONTATION_RESOLVED');
  assert.equal(forcedResolved.outcome, 'shark-win', '第 3 次对峙颜色不匹配时鲨鱼仍必胜');
  assert.equal(forcedShark.state.winner, 'shark');
});

test('四种陷阱效果', () => {
  // 1) 隐藏至多 2 个方块：由一次真实搜索触发；该陷阱方块本身不能被此效果隐藏。
  const trapState = createGame(31);
  beginSharkActions(trapState, 2);
  setPool(trapState, [{ id: 'test-yellow', color: 'search', value: 6 }]);
  const trapId = blockIdOf(trapState, 'trap', 'hide-2');
  placeBlock(trapState, 'kelp-n', trapId);
  trapState.blocks[trapId].visibility = 'hidden';

  const searched = applyCommand(trapState, { type: 'SEARCH', dieId: 'test-yellow', zoneId: 'kelp-n' });
  const pending = searched.state;
  assert.equal(pending.phase, 'trap');
  assert.equal(pending.pendingTrap.type, 'hide-2');
  assert.ok(searched.events.some((event) => event.type === 'TRAP_TRIGGERED'));

  const illegal = applyCommand(pending, { type: 'RESOLVE_TRAP', choice: { zoneIds: ['kelp-n'] } });
  assert.ok(illegal.events.some((event) => event.type === 'COMMAND_REJECTED'), '陷阱方块不能被自己隐藏');
  assert.equal(serializer(illegal.state), serializer(pending));

  // 另两个方块变为已揭示，作为「隐藏至多 2 个方块」的目标。
  const hideTargets = pending.zones.filter((zone) => zone.id !== 'kelp-n' && zone.blockId).slice(0, 2);
  for (const zone of hideTargets) pending.blocks[zone.blockId].visibility = 'revealed';
  const resolved = applyCommand(pending, {
    type: 'RESOLVE_TRAP',
    choice: { zoneIds: hideTargets.map((zone) => zone.id) },
  });
  for (const zone of hideTargets) {
    assert.equal(resolved.state.blocks[zone.blockId].visibility, 'hidden');
  }
  assert.equal(resolved.state.blocks[trapId].visibility, 'revealed', '触发过的陷阱方块保持揭示');
  assert.equal(resolved.state.pendingTrap, null);
  assert.equal(resolved.state.phase, 'shark-actions');
  assert.ok(resolved.events.some((event) => event.type === 'TRAP_RESOLVED'));

  // 2) 弃 1 个水流：只弃选中的那一个，骰子回骰袋。
  const one = createGame(32);
  one.phase = 'trap';
  one.activeRole = 'shark';
  one.pendingTrap = { type: 'discard-1-current', zoneId: 'kelp-n' };
  one.currentSpaces[1].value = 2;
  one.currentSpaces[5].value = 3;
  const bagBeforeOne = one.shark.bag.length;
  const oneResult = applyCommand(one, { type: 'RESOLVE_TRAP', choice: { spaceId: 'cur-1' } });
  const discardedOne = oneResult.events.find((event) => event.type === 'CURRENT_DISCARDED');
  assert.equal(discardedOne.count, 1);
  assert.equal(oneResult.state.currentSpaces[1].value, null);
  assert.equal(oneResult.state.currentSpaces[5].value, 3, '只能弃 1 个水流');
  assert.equal(oneResult.state.shark.bag.length, bagBeforeOne + 1);

  // 3) 弃至多 2 个水流：可弃 2 个，两个骰都回骰袋。
  const two = createGame(33);
  two.phase = 'trap';
  two.activeRole = 'shark';
  two.pendingTrap = { type: 'discard-2-currents', zoneId: 'kelp-n' };
  two.currentSpaces[1].value = 2;
  two.currentSpaces[5].value = 3;
  const bagBeforeTwo = two.shark.bag.length;
  const twoResult = applyCommand(two, { type: 'RESOLVE_TRAP', choice: { spaceIds: ['cur-1', 'cur-5'] } });
  const discardedTwo = twoResult.events.find((event) => event.type === 'CURRENT_DISCARDED');
  assert.equal(discardedTwo.count, 2);
  assert.equal(twoResult.state.currentSpaces[1].value, null);
  assert.equal(twoResult.state.currentSpaces[5].value, null);
  assert.equal(twoResult.state.shark.bag.length, bagBeforeTwo + 2);

  // 4) 鲨鱼回任一合法巢穴：被水流占据的巢穴格先清空（骰回骰袋），朝向回中央。
  const den = createGame(34);
  den.phase = 'trap';
  den.activeRole = 'shark';
  den.pendingTrap = { type: 'move-shark-to-den', zoneId: 'kelp-n' };
  den.shark.position = { space: 6, facing: 'cw' };
  den.currentSpaces[0].value = 1;
  const denResult = applyCommand(den, { type: 'RESOLVE_TRAP', choice: { spaceId: 'cur-0' } });
  assert.ok(denResult.events.some((event) => event.type === 'SHARK_MOVED_TO_DEN'));
  assert.ok(denResult.events.some((event) => event.type === 'CURRENT_RETURNED'), '占据巢穴的水流骰回骰袋');
  assert.equal(denResult.state.shark.position.space, 0);
  assert.equal(denResult.state.shark.position.facing, 'center');
  assert.equal(denResult.state.currentSpaces[0].value, null);

  // 4b) 空闲巢穴：只移动，不产生额外弃骰事件。
  const freeDen = createGame(35);
  freeDen.phase = 'trap';
  freeDen.activeRole = 'shark';
  freeDen.pendingTrap = { type: 'move-shark-to-den', zoneId: 'kelp-n' };
  freeDen.shark.position = { space: 6, facing: 'cw' };
  const freeResult = applyCommand(freeDen, { type: 'RESOLVE_TRAP', choice: { spaceId: 'cur-4' } });
  assert.equal(freeResult.state.shark.position.space, 4);
  assert.ok(!freeResult.events.some((event) => event.type === 'CURRENT_RETURNED'));

  // 5) 边界：场上没有水流骰时，「弃 1 个水流」必须给出可提交的结算命令，否则 UI 无法推进。
  const empty = createGame(36);
  empty.phase = 'trap';
  empty.activeRole = 'shark';
  empty.pendingTrap = { type: 'discard-1-current', zoneId: 'kelp-n' };
  const emptyCommands = getView(empty, 'shark').legalCommands.filter((command) => command.type === 'RESOLVE_TRAP');
  assert.equal(emptyCommands.length, 1, '没有水流骰时也必须有一条可提交的 RESOLVE_TRAP');
  const emptyResult = applyCommand(empty, emptyCommands[0]);
  assert.ok(emptyResult.events.some((event) => event.type === 'TRAP_NO_EFFECT'));
  assert.ok(emptyResult.events.some((event) => event.type === 'TRAP_RESOLVED'));
  assert.equal(emptyResult.state.phase, 'shark-actions');
  assert.equal(emptyResult.state.pendingTrap, null);
});

test('鲨鱼搜索到章鱼', () => {
  const state = createGame(41);
  beginSharkActions(state, 2);
  setPool(state, [{ id: 'test-yellow', color: 'search', value: 6 }]);
  state.blocks['blk-octopus'].visibility = 'hidden';
  placeBlock(state, 'kelp-n', 'blk-octopus');
  const hungerBefore = state.shark.hunger.length;

  const result = applyCommand(state, { type: 'SEARCH', dieId: 'test-yellow', zoneId: 'kelp-n' });
  const types = result.events.map((event) => event.type);

  assert.ok(types.includes('BLOCK_SEARCHED'));
  assert.ok(types.includes('OCTOPUS_FOUND'), '搜索到章鱼只记录发现（规则书 p.14）');
  assert.ok(!types.includes('CONFRONTATION_STARTED'), '搜索不触发对峙');
  assert.ok(!types.includes('GAME_OVER'), '搜索不结束对局');
  assert.equal(result.state.blocks['blk-octopus'].visibility, 'revealed');
  assert.equal(result.state.shark.hunger.length, hungerBefore, '搜索不增加 Hunger');
  assert.equal(result.state.phase, 'shark-actions');
  assert.equal(result.state.shark.pool.length, 0);
  assert.equal(result.state.shark.growth[0].filled, 1, '搜索骰上成长轨（规则书 p.15）');
  assert.equal(result.state.winner, null);
  assert.deepEqual(JSON.parse(serializer(result.events)), result.events);
});
