import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, getView } from './kelp-engine.js';
import { createSaveStore, decodeSave, encodeSave } from '../interaction/local-save.js';

function deepEq(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function gainMatches(candidate, target) {
  if (!candidate || !target || candidate.kind !== target.kind) return false;
  if (candidate.kind === 'card') {
    return candidate.pile === target.pile && candidate.exchangeZoneId === target.exchangeZoneId;
  }
  return candidate.blockId === target.blockId && candidate.exchangeZoneId === target.exchangeZoneId;
}

function commandOffered(commands, badCmd, viewerRole) {
  return commands.some((c) => {
    if (c.type !== badCmd.type) return false;
    const offeredRole = c.role ?? viewerRole;
    if (badCmd.role && offeredRole !== badCmd.role) return false;

    if (badCmd.type === 'CONTINUE_LEARNING') {
      if (badCmd.learningStep !== undefined && c.learningStep !== badCmd.learningStep) return false;
      const legalGains = c.requires?.gain?.legalGains ?? [];
      return legalGains.some((g) => gainMatches(g, badCmd.gain));
    }
    if (badCmd.type === 'USE_FOOD_EFFECT') {
      if (c.food !== badCmd.food) return false;
      if (Array.isArray(badCmd.gains) && badCmd.gains.length === 1) {
        const legalGains = c.requires?.target?.legalGains ?? [];
        return legalGains.some((g) => gainMatches(g, badCmd.gains[0]));
      }
      return !Array.isArray(badCmd.gains);
    }
    if (badCmd.type === 'OCTOPUS_PLAY_CARD') {
      if (c.cardUid !== badCmd.cardUid) return false;
      if (Array.isArray(badCmd.target?.gains) && badCmd.target.gains.length === 1 && Array.isArray(badCmd.reveal)) {
        const payments = c.requires?.learningPayments ?? [];
        if (payments.length) {
          return payments.some((p) =>
            deepEq(p.reveal, badCmd.reveal)
            && (p.gains ?? []).some((g) => gainMatches(g, badCmd.target.gains[0])));
        }
        const legalGains = c.requires?.target?.legalGains ?? [];
        return legalGains.some((g) => gainMatches(g, badCmd.target.gains[0]));
      }
      return true;
    }
    if (badCmd.type === 'RESOLVE_TRAP') {
      if (c.choice) return deepEq(c.choice, badCmd.choice);
      if (c.requires?.kind === 'discard-2-currents') {
        const ids = badCmd.choice?.spaceIds;
        const min = c.requires.min ?? 0;
        const max = c.requires.max ?? 2;
        const validIds = new Set((c.requires.spaces ?? []).map((s) => s.spaceId));
        return Array.isArray(ids)
          && ids.length >= min
          && ids.length <= max
          && new Set(ids).size === ids.length
          && ids.every((id) => validIds.has(id));
      }
      return false;
    }
    if (badCmd.type === 'CONFRONTATION_STRATEGY') {
      return (c.zoneId ?? undefined) === (badCmd.zoneId ?? undefined)
        && (c.spaceId ?? undefined) === (badCmd.spaceId ?? undefined);
    }
    if (badCmd.type === 'END_SHARK_ENERGY') {
      return (c.hungerDieId ?? undefined) === (badCmd.hungerDieId ?? undefined);
    }

    for (const [k, v] of Object.entries(badCmd)) {
      if (k === 'type' || k === 'role' || k === 'label') continue;
      if (!deepEq(c[k], v)) return false;
    }
    return true;
  });
}

function assertDualRejected(state, viewerRole, badCmd, reasonPattern) {
  const before = JSON.stringify(state);
  const rngBefore = state.rng;
  const viewCommands = getView(state, viewerRole).legalCommands;
  assert.equal(
    commandOffered(viewCommands, badCmd, viewerRole),
    false,
    `非法指令不应出现在 ${viewerRole} 的 legalCommands 中: ${JSON.stringify(badCmd)}`,
  );
  if ((badCmd.role === 'octopus' || badCmd.role === 'shark') && badCmd.role !== viewerRole) {
    const actorCommands = getView(state, badCmd.role).legalCommands;
    assert.equal(
      commandOffered(actorCommands, badCmd, badCmd.role),
      false,
      `非法指令不应出现在 ${badCmd.role} 的 legalCommands 中: ${JSON.stringify(badCmd)}`,
    );
  }
  const res = applyCommand(state, badCmd);
  const rej = res.events.find((e) => e.type === 'COMMAND_REJECTED');
  assert.ok(rej, `直接传入 applyCommand 必须拒收: ${JSON.stringify(badCmd)}，实际事件: ${JSON.stringify(res.events)}`);
  if (reasonPattern) {
    const text = rej.reason || rej.message || '';
    assert.match(text, reasonPattern, `拒绝原因应匹配 ${reasonPattern}，实际为 "${text}"`);
  }
  assert.equal(JSON.stringify(state), before, '不得原地修改输入 state');
  assert.equal(JSON.stringify(res.state), before, '拒绝后返回状态应与原状态完全一致');
  assert.equal(res.state.rng, rngBefore, '拒绝后不得消耗 rng');
  return res;
}

function assertLegalOk(state, cmd) {
  const res = applyCommand(state, cmd);
  assert.ok(!res.events.some((e) => e.type === 'COMMAND_REJECTED'), `合法指令不应被拒: ${JSON.stringify(res.events)}`);
  return res;
}

function relocateBlock(state, blockId, zoneId, visibility) {
  const target = state.zones.find((z) => z.id === zoneId);
  const block = state.blocks[blockId];
  const oldZoneId = block.zoneId;
  const oldZone = oldZoneId ? state.zones.find((z) => z.id === oldZoneId) : null;
  const displaced = target.blockId ? state.blocks[target.blockId] : null;
  if (oldZone) oldZone.blockId = displaced?.id ?? null;
  if (displaced && oldZone) {
    displaced.zoneId = oldZone.id;
    displaced.location = 'zone';
  } else if (displaced) {
    displaced.zoneId = null;
    displaced.location = 'reserve';
    if (!state.reserve.includes(displaced.id)) state.reserve.push(displaced.id);
  }
  state.reserve = state.reserve.filter((id) => id !== blockId);
  target.blockId = blockId;
  block.zoneId = zoneId;
  block.location = 'zone';
  if (visibility) block.visibility = visibility;
}

function clearBoardZonesReveal(state, visibility = 'hidden') {
  for (const zone of state.zones) {
    if (zone.blockId) state.blocks[zone.blockId].visibility = visibility;
  }
}

function moveAllReserveNonFoodOff(state) {
  state.reserve = state.reserve.filter((id) => state.blocks[id]?.type === 'food');
}

function sharkCardFixture(id, cost, dice = [], overrides = {}) {
  return {
    id,
    cardId: id,
    physicalId: id,
    name: id,
    cost,
    dice,
    effect: null,
    dataStatus: 'test-fixture',
    ...overrides,
  };
}

function takeRealSharkCard(state, physicalId) {
  for (const pile of [state.shark.market, state.shark.deck]) {
    const idx = pile.findIndex((c) => c.physicalId === physicalId);
    if (idx >= 0) return pile.splice(idx, 1)[0];
  }
  throw new Error(`找不到鲨鱼卡: ${physicalId}`);
}

function takeBagDie(state, color, value) {
  const idx = state.shark.bag.findIndex((d) => !color || d.color === color);
  assert.ok(idx >= 0, `骰袋缺少 ${color ?? '任意'} 骰`);
  const die = state.shark.bag.splice(idx, 1)[0];
  if (value !== undefined) die.value = value;
  return die;
}

function purgeAllStrikeDiceExcept(state) {
  const toBagOrReplace = (die) => {
    if (!die || die.color !== 'strike') return die;
    die.color = 'current';
    return die;
  };
  state.shark.bag = state.shark.bag.filter((d) => d.color !== 'strike');
  state.shark.pool = state.shark.pool.filter((d) => d.color !== 'strike');
  if (state.shark.drawnDice) state.shark.drawnDice = state.shark.drawnDice.filter((d) => d.color !== 'strike');
  state.shark.storedEnergy = state.shark.storedEnergy.filter((d) => d.color !== 'strike');
  for (const card of state.shark.cards) {
    if (card.savedDie?.color === 'strike') card.savedDie = null;
  }
  for (const track of state.shark.growth) {
    track.dice = track.dice.map(toBagOrReplace);
  }
  state.pendingGrowth = state.pendingGrowth.filter((g) => g.die?.color !== 'strike');
  state.stagedActions = state.stagedActions.filter((a) => a.die?.color !== 'strike');
  if (state.confrontation?.die?.color === 'strike') state.confrontation.die = null;
}

function fillHungerToSix(state) {
  const hungerDice = [];
  for (const color of ['current', 'search']) {
    for (let i = state.shark.bag.length - 1; i >= 0 && hungerDice.length < 6; i -= 1) {
      if (state.shark.bag[i].color === color) {
        hungerDice.push(state.shark.bag.splice(i, 1)[0]);
      }
    }
  }
  while (hungerDice.length < 6 && state.shark.supply.length > 0) {
    const idx = state.shark.supply.findIndex((d) => d.color !== 'strike');
    hungerDice.push(state.shark.supply.splice(idx >= 0 ? idx : 0, 1)[0]);
  }
  state.shark.hunger = hungerDice.map((d) => ({ ...d, value: d.value ?? 1 }));
  assert.equal(state.shark.hunger.length, 6);
}

function startTurn1(seed = 17) {
  let state = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', spaceId: 'cur-0' }).state;
  return applyCommand(state, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
}

test('NEG-01：禁止精确 180° 原路掉头，其余相连出口（含斜向）均允许', () => {
  // 1) 从 cur-0 驶入 cur-1，入向明确后禁止原路 180° 返回 cur-0 或经来向端口去 cur-16
  let s = startTurn1(17);
  s.phase = 'shark-move';
  s.activeRole = 'shark';
  const enterCur1 = getView(s, 'shark').legalCommands.find((c) => c.type === 'MOVE' && c.destination === 'cur-1');
  assert.ok(enterCur1);
  s = assertLegalOk(s, enterCur1).state;
  s.phase = 'shark-move';
  assert.equal(s.shark.position.space, 1);
  assert.equal(s.shark.position.incoming, 'edge-487aa9fc-4d4c-4e28-9ca5-fc06302936e2:0:b');

  // 原路 180° 掉头回 cur-0 / 反向叉路 cur-16 必须双层拦截
  assertDualRejected(s, 'shark', {
    type: 'MOVE',
    path: ['edge-487aa9fc-4d4c-4e28-9ca5-fc06302936e2:0:b', 'edge-911d5c6e-298b-4b1a-8878-8bb8cc96617a:0:b'],
    destination: 'cur-0',
  }, /不合法/);
  assertDualRejected(s, 'shark', {
    type: 'MOVE',
    path: ['edge-487aa9fc-4d4c-4e28-9ca5-fc06302936e2:0:b', 'edge-911d5c6e-298b-4b1a-8878-8bb8cc96617a:1:a'],
    destination: 'cur-16',
  }, /不合法/);

  // 其余相连前向与侧向出口（cur-2 / cur-15 / cur-14）全部出现在 legalCommands 且可执行
  const forwardMoves = getView(s, 'shark').legalCommands.filter((c) => c.type === 'MOVE');
  assert.deepEqual(forwardMoves.map((m) => m.destination).sort(), ['cur-14', 'cur-15', 'cur-2']);
  for (const move of forwardMoves) {
    const moved = assertLegalOk(structuredClone(s), move);
    assert.equal(`cur-${moved.state.shark.position.space}`, move.destination);
  }

  // 2) 斜向出口验证：从 cur-16 斜向驶入岩礁角区 cur-4 后，禁止 180° 掉头回 cur-16/cur-3，允许所有斜向前行出口（cur-5 / cur-17）
  let d = createGame(17);
  d.phase = 'shark-move';
  d.activeRole = 'shark';
  d.shark.position = { space: 16, facing: 'forward', incoming: 'edge-911d5c6e-298b-4b1a-8878-8bb8cc96617a:1:b', reversed: false };
  const enterCur4 = getView(d, 'shark').legalCommands.find((c) => c.type === 'MOVE' && c.destination === 'cur-4');
  assert.ok(enterCur4);
  d = assertLegalOk(d, enterCur4).state;
  d.phase = 'shark-move';
  assert.equal(d.shark.position.space, 4);
  assertDualRejected(d, 'shark', {
    type: 'MOVE',
    path: ['edge-c698aabf-7063-47f1-85b3-637c6ecbeaae:0:a', 'edge-c698aabf-7063-47f1-85b3-637c6ecbeaae:1:a'],
    destination: 'cur-16',
  }, /不合法/);
  assertDualRejected(d, 'shark', {
    type: 'MOVE',
    path: ['edge-c698aabf-7063-47f1-85b3-637c6ecbeaae:0:a', 'edge-0fbd9420-6ea4-4053-97e9-ef68dc47159f:0:b'],
    destination: 'cur-3',
  }, /不合法/);
  const diagExits = getView(d, 'shark').legalCommands.filter((c) => c.type === 'MOVE');
  assert.deepEqual(diagExits.map((m) => m.destination).sort(), ['cur-17', 'cur-5']);
  for (const exitMove of diagExits) {
    assertLegalOk(structuredClone(d), exitMove);
  }
});

test('NEG-02：已移出的秘密对峙牌颜色，双方均不得再次选用', () => {
  const s = createGame(17);
  s.phase = 'confrontation';
  s.activeRole = 'shark';
  s.confrontation = {
    active: true,
    round: 2,
    remaining: { octopus: ['yellow', 'turquoise'], shark: ['yellow', 'turquoise'] },
    chosen: { octopus: null, shark: null },
    die: { id: 'die-11', color: 'strike', value: 5 },
    lastResult: { round: 1, octopusColor: 'red', sharkColor: 'yellow', outcome: 'octopus-win', winner: 'octopus' },
  };
  assertDualRejected(s, 'octopus', { type: 'CONFRONTATION_CHOICE', role: 'octopus', color: 'red' }, /已没有这个颜色/);
  assertDualRejected(s, 'shark', { type: 'CONFRONTATION_CHOICE', role: 'shark', color: 'red' }, /已没有这个颜色/);
});

test('NEG-03：秘密对峙禁止非合法角色、已选方重复/改选及结算后提交选牌', () => {
  const s = createGame(17);
  s.phase = 'confrontation';
  s.activeRole = 'shark';
  s.confrontation = {
    active: true,
    round: 1,
    remaining: { octopus: ['yellow', 'red', 'turquoise'], shark: ['yellow', 'red', 'turquoise'] },
    chosen: { octopus: null, shark: null },
    die: { id: 'die-11', color: 'strike', value: 5 },
    lastResult: null,
  };
  assertDualRejected(s, 'shark', { type: 'CONFRONTATION_CHOICE', role: 'spectator', color: 'yellow' }, /octopus 或 shark/);
  const mid = assertLegalOk(s, { type: 'CONFRONTATION_CHOICE', role: 'octopus', color: 'yellow' }).state;
  // 已选方重复/修改选择必须拦截
  assertDualRejected(mid, 'octopus', { type: 'CONFRONTATION_CHOICE', role: 'octopus', color: 'yellow' }, /已经选择/);
  assertDualRejected(mid, 'octopus', { type: 'CONFRONTATION_CHOICE', role: 'octopus', color: 'turquoise' }, /已经选择/);

  // 双方均选完后进入策略阶段，不得再提交对峙选牌
  const afterBoth = assertLegalOk(mid, { type: 'CONFRONTATION_CHOICE', role: 'shark', color: 'red' }).state;
  assert.equal(afterBoth.phase, 'confrontation-strategy');
  assert.equal(afterBoth.confrontation.active, false);
  assertDualRejected(afterBoth, 'octopus', { type: 'CONFRONTATION_CHOICE', role: 'octopus', color: 'turquoise' }, /阶段|对峙/);
  assertDualRejected(afterBoth, 'shark', { type: 'CONFRONTATION_CHOICE', role: 'shark', color: 'turquoise' }, /阶段|对峙/);
});

test('NEG-04：第 7 颗打击骰落入饥饿轨立即终局，继续选策略与推进回合全部拦截且双方 legalCommands 为空', () => {
  const s = createGame(17);
  fillHungerToSix(s);
  const strikeDie = takeBagDie(s, 'strike', 5);
  s.phase = 'confrontation';
  s.activeRole = 'shark';
  s.confrontation = {
    active: true,
    round: 2,
    remaining: { octopus: ['yellow', 'turquoise'], shark: ['red', 'turquoise'] },
    chosen: { octopus: null, shark: null },
    die: strikeDie,
    lastResult: null,
  };
  let cur = assertLegalOk(s, { type: 'CONFRONTATION_CHOICE', role: 'octopus', color: 'yellow' }).state;
  cur = assertLegalOk(cur, { type: 'CONFRONTATION_CHOICE', role: 'shark', color: 'red' }).state;

  assert.equal(cur.phase, 'gameover');
  assert.equal(cur.winner, 'octopus');
  assert.equal(cur.endReason, 'exhausted');
  assert.equal(cur.shark.hunger.length, 7);
  assert.deepEqual(getView(cur, 'octopus').legalCommands, []);
  assert.deepEqual(getView(cur, 'shark').legalCommands, []);

  assertDualRejected(cur, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus' }, /已结束/);
  assertDualRejected(cur, 'octopus', { type: 'CONFRONTATION_SKIP_STRATEGY', role: 'octopus' }, /已结束/);
  assertDualRejected(cur, 'shark', { type: 'END_SHARK_TURN' }, /已结束/);
  assertDualRejected(cur, 'shark', { type: 'REVEAL_ACTION', dieId: 'die-1', zoneId: 'center' }, /已结束/);
  assertDualRejected(cur, 'octopus', { type: 'OCTOPUS_DRAW' }, /已结束/);
});

test('NEG-05：生存策略未显式选择「执行 / 不执行」前拦截结束回合与其他动作，并拦截越权跳过', () => {
  const s = createGame(17);
  s.phase = 'confrontation-strategy';
  s.activeRole = 'shark';
  s.octopus.actionsRemaining = 0;
  s.confrontation = {
    active: false,
    round: 1,
    remaining: { octopus: ['yellow', 'red', 'turquoise'], shark: ['yellow', 'red', 'turquoise'] },
    chosen: { octopus: 'turquoise', shark: 'red' },
    die: takeBagDie(s, 'strike', 4),
    lastResult: { round: 1, octopusColor: 'turquoise', sharkColor: 'red', outcome: 'octopus-win', winner: 'octopus' },
    pendingStrategy: { color: 'turquoise', stage: 'execute' },
  };
  assertDualRejected(s, 'shark', { type: 'END_SHARK_TURN' }, /阶段/);
  assertDualRejected(s, 'shark', { type: 'REVEAL_ACTION', dieId: 'die-1', zoneId: 'center' }, /阶段/);
  assertDualRejected(s, 'octopus', { type: 'OCTOPUS_DRAW' }, /阶段/);
  assertDualRejected(s, 'octopus', { type: 'END_OCTOPUS_TURN' }, /必须完成两个章鱼行动/);
  assertDualRejected(s, 'shark', { type: 'CONFRONTATION_SKIP_STRATEGY', role: 'shark' }, /只有章鱼/);

  const skipped = assertLegalOk(s, { type: 'CONFRONTATION_SKIP_STRATEGY', role: 'octopus' }).state;
  assert.equal(skipped.phase, 'shark-actions');
});

test('NEG-06：青绿「畏缩 / 牺牲触手」拒绝与不相邻方块交换，合法交换保留双方明暗态', () => {
  const s = startTurn1(17);
  relocateBlock(s, 'blk-octopus', 'kelp-n', 'hidden');
  const centerBlockId = s.zones.find((z) => z.id === 'center').blockId;
  s.blocks[centerBlockId].visibility = 'revealed';
  s.phase = 'confrontation-strategy';
  s.activeRole = 'shark';
  s.confrontation = {
    active: false,
    round: 1,
    remaining: { octopus: ['yellow', 'red', 'turquoise'], shark: ['yellow', 'red', 'turquoise'] },
    chosen: { octopus: 'turquoise', shark: 'yellow' },
    die: takeBagDie(s, 'strike', 4),
    lastResult: { round: 1, octopusColor: 'turquoise', sharkColor: 'yellow', outcome: 'octopus-win', winner: 'octopus' },
    pendingStrategy: { color: 'turquoise', stage: 'execute' },
  };

  assertDualRejected(s, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus', zoneId: 'kelp-e' }, /相邻/);
  assertDualRejected(s, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus', zoneId: 'rock-sw' }, /相邻/);

  const res = assertLegalOk(s, { type: 'CONFRONTATION_STRATEGY', role: 'octopus', zoneId: 'center' });
  assert.equal(res.state.blocks['blk-octopus'].zoneId, 'center');
  assert.equal(res.state.blocks['blk-octopus'].visibility, 'hidden');
  assert.equal(res.state.blocks[centerBlockId].zoneId, 'kelp-n');
  assert.equal(res.state.blocks[centerBlockId].visibility, 'revealed');
});

test('NEG-07：红「战斗 / 扼制鲨鱼」有空巢穴拒选占巢与非巢；四巢全占拒选非巢并可移水流回袋', () => {
  const baseRed = () => {
    const s = createGame(17);
    s.phase = 'confrontation-strategy';
    s.activeRole = 'shark';
    s.shark.position = { space: 6, facing: 'forward', incoming: null };
    s.confrontation = {
      active: false,
      round: 1,
      remaining: { octopus: ['yellow', 'red', 'turquoise'], shark: ['yellow', 'red', 'turquoise'] },
      chosen: { octopus: 'red', shark: 'yellow' },
      die: takeBagDie(s, 'strike', 4),
      lastResult: { round: 1, octopusColor: 'red', sharkColor: 'yellow', outcome: 'octopus-win', winner: 'octopus' },
      pendingStrategy: { color: 'red', stage: 'execute' },
    };
    return s;
  };

  // ① 有空巢穴时，cur-0 被水流占住，不能强选 cur-0 或非巢 cur-1
  const partial = baseRed();
  partial.currentSpaces[0].die = takeBagDie(partial, 'current', 3);
  partial.currentSpaces[0].value = 3;
  assertDualRejected(partial, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus', spaceId: 'cur-0' }, /空巢穴/);
  assertDualRejected(partial, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus', spaceId: 'cur-1' }, /巢穴/);

  // ② 四巢全部被水流占满时，非巢 cur-1 仍被拒，选择被占巢穴 cur-0 则把该水流骰回袋并移动鲨鱼
  const full = baseRed();
  for (const idx of [0, 4, 8, 12]) {
    const die = takeBagDie(full, 'current', 4);
    full.currentSpaces[idx].die = die;
    full.currentSpaces[idx].value = 4;
  }
  const displacedDieId = full.currentSpaces[0].die.id;
  assertDualRejected(full, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus', spaceId: 'cur-1' }, /巢穴/);
  assertDualRejected(full, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus' }, /需要选择一个巢穴/);

  const res = assertLegalOk(full, { type: 'CONFRONTATION_STRATEGY', role: 'octopus', spaceId: 'cur-0' });
  assert.ok(res.events.some((e) => e.type === 'CURRENT_RETURNED' && e.spaceId === 'cur-0'));
  assert.equal(res.state.currentSpaces[0].value, null);
  assert.equal(res.state.currentSpaces[0].die, null);
  assert.ok(res.state.shark.bag.some((d) => d.id === displacedDieId));
  assert.equal(res.state.shark.position.space, 0);
  assert.equal(res.state.shark.position.facing, 'center');
});

test('NEG-08：黄「脱逃 / 墨汁遁逃」混洗阶段拒绝选择明置方块与章鱼自身位置', () => {
  const s = startTurn1(17);
  relocateBlock(s, 'blk-octopus', 'kelp-e', 'revealed');
  const centerId = s.zones.find((z) => z.id === 'center').blockId;
  s.blocks[centerId].visibility = 'revealed';
  const hiddenRockId = s.zones.find((z) => z.id === 'rock-se').blockId;
  s.blocks[hiddenRockId].visibility = 'hidden';

  s.phase = 'confrontation-strategy';
  s.activeRole = 'shark';
  s.confrontation = {
    active: false,
    round: 1,
    remaining: { octopus: ['yellow', 'red', 'turquoise'], shark: ['yellow', 'red', 'turquoise'] },
    chosen: { octopus: 'yellow', shark: 'red' },
    die: takeBagDie(s, 'strike', 4),
    lastResult: { round: 1, octopusColor: 'yellow', sharkColor: 'red', outcome: 'octopus-win', winner: 'octopus' },
    pendingStrategy: { color: 'yellow', stage: 'execute' },
  };

  assertDualRejected(s, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus', zoneId: 'rock-se' }, /不需要选择目标/);
  const shuffleStage = assertLegalOk(s, { type: 'CONFRONTATION_STRATEGY', role: 'octopus' }).state;
  assert.equal(shuffleStage.confrontation.pendingStrategy.stage, 'shuffle');
  assertDualRejected(shuffleStage, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus', zoneId: 'center' }, /只能与隐藏方块混洗/);
  assertDualRejected(shuffleStage, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus', zoneId: 'kelp-e' }, /章鱼所在位置/);
});

test('NEG-09：储能区已满 3 颗骰且市场有买得起的牌时，拒绝直接结束 ENERGY', () => {
  const s = createGame(17);
  s.phase = 'shark-energy';
  s.activeRole = 'shark';
  s.shark.energySpent = 0;
  s.shark.energyPurchased = 0;
  s.shark.energyBonus = 0;
  s.shark.storedEnergy = [takeBagDie(s, 'current', 2), takeBagDie(s, 'current', 2), takeBagDie(s, 'search', 2)];
  s.shark.market = [sharkCardFixture('affordable-4', 4, ['search'])];
  assertDualRejected(s, 'shark', { type: 'END_SHARK_ENERGY' }, /3 颗或更多储能骰必须购买/);
});

test('NEG-10：储能区上限为 3 颗骰，禁止超存或第 4 颗强存', () => {
  const s = createGame(17);
  s.phase = 'shark-actions';
  s.activeRole = 'shark';
  const s1 = takeBagDie(s, 'current', 1);
  const s2 = takeBagDie(s, 'current', 2);
  const p1 = takeBagDie(s, 'search', 3);
  const p2 = takeBagDie(s, 'search', 4);
  s.shark.storedEnergy = [s1, s2];
  s.shark.pool = [p1, p2];

  const choiceState = assertLegalOk(s, { type: 'END_SHARK_TURN' }).state;
  assert.equal(choiceState.phase, 'shark-energy-store-choice');
  assertDualRejected(choiceState, 'shark', { type: 'STORE_ENERGY_DICE', dieIds: [p1.id, p2.id] }, /必须恰好选择 1 颗骰/);
  assertDualRejected(choiceState, 'shark', { type: 'STORE_ENERGY_DICE', dieIds: [] }, /必须恰好选择 1 颗骰/);

  // 已满 3 颗再结束行动时第 4 颗自动回袋，不能再次向储能区塞入第 4 颗
  const full = createGame(17);
  full.phase = 'shark-actions';
  full.activeRole = 'shark';
  const f1 = takeBagDie(full, 'current', 1);
  const f2 = takeBagDie(full, 'current', 1);
  const f3 = takeBagDie(full, 'current', 1);
  const extra = takeBagDie(full, 'search', 5);
  full.shark.storedEnergy = [f1, f2, f3];
  full.shark.pool = [extra];
  const energyState = assertLegalOk(full, { type: 'END_SHARK_TURN' }).state;
  assert.equal(energyState.phase, 'shark-energy');
  assert.equal(energyState.shark.storedEnergy.length, 3);
  assert.ok(energyState.shark.bag.some((d) => d.id === extra.id));
  assertDualRejected(energyState, 'shark', { type: 'STORE_ENERGY_DICE', dieIds: [extra.id] }, /阶段/);
});

test('NEG-11：储能预算（含锁定加成）不足以支付目标卡费用时，拒绝购买该牌', () => {
  const s = createGame(17);
  s.phase = 'shark-energy';
  s.activeRole = 'shark';
  s.shark.growth[1].active = true;
  s.shark.energyBonus = 5;
  s.shark.energySpent = 0;
  s.shark.energyPurchased = 0;
  s.shark.storedEnergy = [takeBagDie(s, 'current', 3)]; // 总预算 3 + 5 = 8
  s.shark.market = [sharkCardFixture('too-pricey-9', 9, ['strike'])];
  assertDualRejected(s, 'shark', { type: 'SHARK_BUY_CARD', marketCardId: 'too-pricey-9' }, /储能点数不足/);
});

test('NEG-12：满 3 骰买不起回袋、仅买 0 费牌饥饿增量均为 0；同回合连买多张收费牌饥饿增量恰好为 1', () => {
  // ① 满 3 骰全部买不起 -> 全部回袋，饥饿增量 = 0
  const s1 = createGame(17);
  s1.phase = 'shark-energy';
  s1.activeRole = 'shark';
  s1.shark.storedEnergy = [takeBagDie(s1, 'current', 1), takeBagDie(s1, 'current', 1), takeBagDie(s1, 'search', 1)];
  s1.shark.market = [sharkCardFixture('expensive', 10, ['current'])];
  const hBefore1 = s1.shark.hunger.length;
  const r1 = assertLegalOk(s1, { type: 'END_SHARK_ENERGY' });
  assert.equal(r1.state.shark.hunger.length - hBefore1, 0);
  assert.equal(r1.state.shark.storedEnergy.length, 0);

  // ② 满 3 骰：仅买 0 费牌 -> 若无其他可买收费牌允许结束且饥饿增量 = 0；若有另一张可买收费牌则不得直接结束 ENERGY（规则 13 对齐）
  const s2 = createGame(17);
  s2.phase = 'shark-energy';
  s2.activeRole = 'shark';
  s2.shark.storedEnergy = [takeBagDie(s2, 'current', 2), takeBagDie(s2, 'current', 2), takeBagDie(s2, 'search', 2)];
  s2.shark.market = [
    sharkCardFixture('free-card', 0, ['current']),
    sharkCardFixture('paid-5', 5, ['search']),
  ];
  const afterFreeWithPaid = assertLegalOk(s2, { type: 'SHARK_BUY_CARD', marketCardId: 'free-card' }).state;
  assert.equal(afterFreeWithPaid.shark.energyPurchased, 1);
  assert.equal(afterFreeWithPaid.shark.energySpent, 0);
  assertDualRejected(afterFreeWithPaid, 'shark', { type: 'END_SHARK_ENERGY' }, /3 颗或更多储能骰必须购买/);

  const s2NoPaid = structuredClone(s2);
  s2NoPaid.shark.market = [
    sharkCardFixture('free-only', 0, ['current']),
    sharkCardFixture('unaffordable-10', 10, ['search']),
  ];
  const afterFreeOnly = assertLegalOk(s2NoPaid, { type: 'SHARK_BUY_CARD', marketCardId: 'free-only' }).state;
  const endedFreeOnly = assertLegalOk(afterFreeOnly, { type: 'END_SHARK_ENERGY' });
  assert.equal(endedFreeOnly.state.shark.hunger.length - s2NoPaid.shark.hunger.length, 0);
  assert.equal(endedFreeOnly.state.shark.storedEnergy.length, 0);

  // ③ 同回合连买 2 张收费牌 -> 必须选 1 颗入饥饿轨且饥饿增量恰好为 1
  const s3 = createGame(17);
  s3.phase = 'shark-energy';
  s3.activeRole = 'shark';
  const e1 = takeBagDie(s3, 'current', 4);
  const e2 = takeBagDie(s3, 'search', 5);
  const e3 = takeBagDie(s3, 'strike', 3);
  s3.shark.storedEnergy = [e1, e2, e3];
  s3.shark.market = [
    sharkCardFixture('paid-a', 4, ['current']),
    sharkCardFixture('paid-b', 4, ['search']),
  ];
  let cur3 = assertLegalOk(s3, { type: 'SHARK_BUY_CARD', marketCardId: 'paid-a' }).state;
  cur3 = assertLegalOk(cur3, { type: 'SHARK_BUY_CARD', marketCardId: 'paid-b' }).state;
  assertDualRejected(cur3, 'shark', { type: 'END_SHARK_ENERGY' }, /必须选择 1 颗储能骰放入饥饿轨/);
  const r3 = assertLegalOk(cur3, { type: 'END_SHARK_ENERGY', hungerDieId: e1.id });
  assert.equal(r3.state.shark.hunger.length - s3.shark.hunger.length, 1);
  assert.equal(r3.state.shark.hunger.at(-1).id, e1.id);
});

test('NEG-13：成长板 2 已解锁，储能为 0 颗骰或点数和 > 5 时不得享受 +5 预算加成', () => {
  // 0 颗骰
  const sZero = startTurn1(17);
  sZero.phase = 'shark-actions';
  sZero.activeRole = 'shark';
  sZero.shark.growth[1].active = true;
  sZero.shark.storedEnergy = [];
  sZero.shark.pool = [];
  sZero.shark.market = [
    sharkCardFixture('cost-4', 4, ['current']),
    sharkCardFixture('cost-1', 1, ['current']),
    sharkCardFixture('cost-0', 0, ['current']),
  ];
  const zeroEnergy = assertLegalOk(sZero, { type: 'END_SHARK_TURN' }).state;
  assert.equal(zeroEnergy.shark.energyBonus, 0);
  assertDualRejected(zeroEnergy, 'shark', { type: 'SHARK_BUY_CARD', marketCardId: 'cost-4' }, /没有储能骰/);
  assertDualRejected(zeroEnergy, 'shark', { type: 'SHARK_BUY_CARD', marketCardId: 'cost-1' }, /没有储能骰/);
  const boughtFree = assertLegalOk(zeroEnergy, { type: 'SHARK_BUY_CARD', marketCardId: 'cost-0' }).state;
  assert.equal(boughtFree.shark.energyBonus, 0);
  assert.equal(boughtFree.shark.hunger.length, 0);

  // 点数和 = 6（> 5）
  const sSix = startTurn1(17);
  sSix.phase = 'shark-actions';
  sSix.activeRole = 'shark';
  sSix.shark.growth[1].active = true;
  sSix.shark.storedEnergy = [takeBagDie(sSix, 'current', 6)];
  sSix.shark.pool = [];
  sSix.shark.market = [sharkCardFixture('cost-7', 7, ['current'])];
  const sixEnergy = assertLegalOk(sSix, { type: 'END_SHARK_TURN' }).state;
  assert.equal(sixEnergy.shark.energyBonus, 0);
  assertDualRejected(sixEnergy, 'shark', { type: 'SHARK_BUY_CARD', marketCardId: 'cost-7' }, /储能点数不足/);
});

test('NEG-14：进 ENERGY 时总储能 > 5，买完首张或换牌降点后剩余落入 1–5 均不追溯触发 +5', () => {
  // ① 进场 7 点（4+3），买 3 费后剩 4 点，不追溯触发 +5（不能买 5 费牌）
  const sBuy = createGame(17);
  sBuy.phase = 'shark-actions';
  sBuy.activeRole = 'shark';
  sBuy.shark.growth[1].active = true;
  sBuy.shark.storedEnergy = [takeBagDie(sBuy, 'current', 4), takeBagDie(sBuy, 'search', 3)];
  sBuy.shark.pool = [];
  sBuy.shark.market = [sharkCardFixture('cost-3', 3, ['current']), sharkCardFixture('cost-5', 5, ['search'])];
  const enteredBuy = assertLegalOk(sBuy, { type: 'END_SHARK_TURN' }).state;
  assert.equal(enteredBuy.shark.energyBonus, 0);
  const afterBuy = assertLegalOk(enteredBuy, { type: 'SHARK_BUY_CARD', marketCardId: 'cost-3' }).state;
  assert.equal(afterBuy.shark.energyBonus, 0);
  assertDualRejected(afterBuy, 'shark', { type: 'SHARK_BUY_CARD', marketCardId: 'cost-5' }, /储能点数不足/);

  // ② 进场 6 点（3+3），换牌减 1 点后变为 5 点，不追溯触发 +5（不能买 6 费牌）
  const sRef = createGame(17);
  sRef.phase = 'shark-actions';
  sRef.activeRole = 'shark';
  sRef.shark.growth[1].active = true;
  const d1 = takeBagDie(sRef, 'current', 3);
  const d2 = takeBagDie(sRef, 'search', 3);
  sRef.shark.storedEnergy = [d1, d2];
  sRef.shark.pool = [];
  sRef.shark.market = [
    sharkCardFixture('keep-2', 2, ['current']),
    sharkCardFixture('replace-4', 4, ['current']),
    sharkCardFixture('target-6', 6, ['search']),
  ];
  const enteredRef = assertLegalOk(sRef, { type: 'END_SHARK_TURN' }).state;
  assert.equal(enteredRef.shark.energyBonus, 0);
  const afterRef = assertLegalOk(enteredRef, {
    type: 'SHARK_REFRESH_CARD',
    marketCardId: 'replace-4',
    energyDieId: d1.id,
  }).state;
  assert.equal(afterRef.shark.storedEnergy.reduce((n, d) => n + d.value, 0), 5);
  assert.equal(afterRef.shark.energyBonus, 0);
  assertDualRejected(afterRef, 'shark', { type: 'SHARK_BUY_CARD', marketCardId: 'target-6' }, /储能点数不足/);
});

test('NEG-15：付完翻块费用后可学项 < 2（进食牌堆至多计 1 项且食物方块不可单学）时，Learn 2 不在合法命令里且被拒收', () => {
  // ① 全部 9 块初始暗置：付 1 费翻开 1 个贝壳后场上仅剩该 1 个可换出区；
  // 备品区仅剩 food 方块，其他三堆清空、进食牌堆虽有 4 张但至多计 1 项，导致 Learn 2 无法凑满 2 项
  const s = startTurn1(17);
  clearBoardZonesReveal(s, 'hidden');
  const revealZone = s.zones.find((z) => s.blocks[z.blockId]?.type === 'shell').id;
  s.octopus.market.move = [];
  s.octopus.market.hide = [];
  s.octopus.market.learn = [];
  moveAllReserveNonFoodOff(s);

  const fastLearning = s.octopus.hand.find((c) => c.physicalId === 'octopus-O1-5');
  assert.ok(fastLearning);
  const foodReserveId = s.reserve[0];
  assert.equal(s.blocks[foodReserveId].type, 'food');

  assertDualRejected(s, 'octopus', {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: fastLearning.uid,
    reveal: [revealZone],
    target: { gains: [{ kind: 'card', pile: 'eat', exchangeZoneId: revealZone }] },
  }, /无法完成全部 2 项学习/);

  assertDualRejected(s, 'octopus', {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: fastLearning.uid,
    reveal: [revealZone],
    target: { gains: [{ kind: 'block', blockId: foodReserveId, exchangeZoneId: revealZone }] },
  }, /食物方块必须随对应的进食牌一同学习/);

  // ② 本回合已学过 1 张 Eat，仅余 1 张 move 牌与备品区未翻食物块，即使进食牌堆尚有 3 张仍凑不满 2 项
  const s2 = startTurn1(17);
  clearBoardZonesReveal(s2, 'hidden');
  const shells2 = s2.zones.filter((z) => s2.blocks[z.blockId]?.type === 'shell').map((z) => z.id);
  s2.blocks[s2.zones.find((z) => z.id === shells2[1]).blockId].visibility = 'revealed';
  s2.octopus.eatLearnedThisTurn = 1;
  s2.octopus.market.move = s2.octopus.market.move.slice(0, 1);
  s2.octopus.market.hide = [];
  s2.octopus.market.learn = [];
  s2.octopus.market.eat = s2.octopus.market.eat.slice(0, 3);
  moveAllReserveNonFoodOff(s2);
  const fl2 = s2.octopus.hand.find((c) => c.physicalId === 'octopus-O1-5');
  assertDualRejected(s2, 'octopus', {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: fl2.uid,
    reveal: [shells2[0]],
    target: { gains: [{ kind: 'card', pile: 'move' }] },
  }, /无法完成全部 2 项学习/);
});

test('NEG-16：Learn 2 仅学 1 项时禁止提前结束学习；对照南非鲍鱼 1–2 项可提前结束、第 4 项被拦截', () => {
  const s = startTurn1(17);
  const fastLearning = s.octopus.hand.find((c) => c.physicalId === 'octopus-O1-5');
  const shellPay = s.zones.find((z) => s.blocks[z.blockId]?.type === 'shell' && s.blocks[z.blockId].visibility === 'hidden').id;
  const step1 = assertLegalOk(s, {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: fastLearning.uid,
    reveal: [shellPay],
    target: { gains: [{ kind: 'card', pile: 'move' }] },
  }).state;
  assert.equal(step1.pendingLearning.remaining, 1);
  assert.equal(step1.pendingLearning.optional, false);
  assertDualRejected(step1, 'octopus', { type: 'END_LEARNING', role: 'octopus' }, /必须完成全部项目，不能提前结束/);

  // 对照：南非鲍鱼可 1 项或 2 项后提前结束，选第 4 项拦截
  const abaloneState = startTurn1(17);
  abaloneState.foodTrack.push('south-african-abalone');
  const ab1 = assertLegalOk(abaloneState, {
    type: 'USE_FOOD_EFFECT',
    food: 'south-african-abalone',
    gains: [{ kind: 'card', pile: 'move' }],
  }).state;
  assert.ok(getView(ab1, 'octopus').legalCommands.some((c) => c.type === 'END_LEARNING'));
  const abEndAfter1 = assertLegalOk(structuredClone(ab1), { type: 'END_LEARNING', role: 'octopus' }).state;
  assert.equal(abEndAfter1.pendingLearning, null);

  const c2 = getView(ab1, 'octopus').legalCommands.find((c) => c.type === 'CONTINUE_LEARNING');
  const ab2 = assertLegalOk(ab1, {
    type: 'CONTINUE_LEARNING',
    role: 'octopus',
    learningStep: c2.learningStep,
    gain: { kind: 'card', pile: 'hide' },
  }).state;
  assert.ok(getView(ab2, 'octopus').legalCommands.some((c) => c.type === 'END_LEARNING'));
  const abEndAfter2 = assertLegalOk(structuredClone(ab2), { type: 'END_LEARNING', role: 'octopus' }).state;
  assert.equal(abEndAfter2.pendingLearning, null);

  const c3 = getView(ab2, 'octopus').legalCommands.find((c) => c.type === 'CONTINUE_LEARNING');
  const ab3 = assertLegalOk(ab2, {
    type: 'CONTINUE_LEARNING',
    role: 'octopus',
    learningStep: c3.learningStep,
    gain: { kind: 'card', pile: 'learn' },
  }).state;
  assert.equal(ab3.pendingLearning, null);
  assertDualRejected(ab3, 'octopus', {
    type: 'CONTINUE_LEARNING',
    role: 'octopus',
    gain: { kind: 'card', pile: 'move' },
  }, /当前没有待完成的学习/);
});

test('NEG-17：同回合限学 1 张进食牌、食物块禁单学、暗置进食牌堆双方视角保密、回合末自动翻开下一张', () => {
  const s = startTurn1(17);
  const fastLearning = s.octopus.hand.find((c) => c.physicalId === 'octopus-O1-5');
  const tactics = s.octopus.hand.find((c) => c.physicalId === 'octopus-O1-6')
    ?? (() => {
      const idx = s.octopus.draw.findIndex((c) => c.physicalId === 'octopus-O1-6');
      const card = s.octopus.draw.splice(idx, 1)[0];
      s.octopus.hand.push(card);
      return card;
    })();
  const shells = s.zones.filter((z) => s.blocks[z.blockId]?.type === 'shell').map((z) => z.id);
  const pay1 = shells[0];
  const exchange1 = shells[1];
  const pay2 = shells[2];
  const exchange2 = shells[3];
  s.blocks[s.zones.find((z) => z.id === exchange1).blockId].visibility = 'revealed';
  s.blocks[s.zones.find((z) => z.id === exchange2).blockId].visibility = 'revealed';

  // ① 在 Learn 2 中学完第 1 张进食牌
  const afterEat1 = assertLegalOk(s, {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: fastLearning.uid,
    reveal: [pay1],
    target: { gains: [{ kind: 'card', pile: 'eat', exchangeZoneId: exchange1 }] },
  }).state;
  assert.equal(afterEat1.octopus.eatLearnedThisTurn, 1);
  assert.equal(afterEat1.octopus.eatPileFoodId, null);

  // 第 2 步尝试再学第 2 张进食牌必须双层拦截
  assertDualRejected(afterEat1, 'octopus', {
    type: 'CONTINUE_LEARNING',
    role: 'octopus',
    learningStep: afterEat1.pendingLearning.learningStep,
    gain: { kind: 'card', pile: 'eat', exchangeZoneId: exchange2 },
  }, /至多学习 1 张 Eat 卡/);

  // 试图直接单学备品区食物方块亦被拦截
  const otherFoodReserveId = afterEat1.reserve.find((id) => afterEat1.blocks[id]?.type === 'food');
  assert.ok(otherFoodReserveId);
  assertDualRejected(afterEat1, 'octopus', {
    type: 'CONTINUE_LEARNING',
    role: 'octopus',
    learningStep: afterEat1.pendingLearning.learningStep,
    gain: { kind: 'block', blockId: otherFoodReserveId, exchangeZoneId: exchange2 },
  }, /食物方块必须随对应的进食牌一同学习/);

  // 隐私断言：回合结束前未翻开的下一张进食牌堆顶对章鱼/鲨鱼均不可见，打乱剩余 eat 堆两者视图全等
  assert.equal(getView(afterEat1, 'octopus').octopus.market.eat.top, null);
  assert.equal(getView(afterEat1, 'shark').octopus.market.eat.top, null);
  const shuffledSecretEat = structuredClone(afterEat1);
  shuffledSecretEat.octopus.market.eat = [...shuffledSecretEat.octopus.market.eat].reverse();
  assert.deepEqual(getView(afterEat1, 'octopus'), getView(shuffledSecretEat, 'octopus'));
  assert.deepEqual(getView(afterEat1, 'shark'), getView(shuffledSecretEat, 'shark'));

  // 完成 Learn 2（学非 Eat 牌并跳过置顶），检查同回合第 2 动同样不得再学进食牌
  const contMove = getView(afterEat1, 'octopus').legalCommands.find((c) => c.type === 'CONTINUE_LEARNING');
  const moveGain = contMove.requires.gain.legalGains.find((g) => g.kind === 'card' && g.pile === 'move');
  let cur = assertLegalOk(afterEat1, {
    type: 'CONTINUE_LEARNING',
    role: 'octopus',
    learningStep: contMove.learningStep,
    gain: moveGain,
  }).state;
  cur = assertLegalOk(cur, {
    type: 'RESOLVE_LEARNING_TOPDECK',
    role: 'octopus',
    learningStep: cur.pendingLearning.learningStep,
    skip: true,
  }).state;
  assert.equal(cur.octopus.actionsRemaining, 1);

  assertDualRejected(cur, 'octopus', {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: tactics.uid,
    reveal: [pay2],
    target: { gains: [{ kind: 'card', pile: 'eat', exchangeZoneId: exchange2 }] },
  }, /至多学习 1 张 Eat 卡/);

  // 用掉第 2 个行动后结束章鱼回合：自动翻开下一张 Eat 顶牌并把对应食物块移入 eat-pile
  cur = assertLegalOk(cur, { type: 'OCTOPUS_DISCARD_HIDE', cardUid: tactics.uid }).state;
  assert.equal(cur.octopus.actionsRemaining, 0);
  const expectedNextCardId = cur.octopus.market.eat[0].cardId;
  const ended = assertLegalOk(cur, { type: 'END_OCTOPUS_TURN' }).state;
  assert.ok(ended.octopus.eatPileFoodId);
  const revealedFood = ended.blocks[ended.octopus.eatPileFoodId];
  assert.equal(revealedFood.location, 'eat-pile');
  assert.equal(`eat-${revealedFood.subtype}`, expectedNextCardId);
  assert.equal(Object.keys(ended.blocks).length, 18);
  assert.ok(getView(ended, 'octopus').octopus.market.eat.top);
  assert.ok(getView(ended, 'shark').octopus.market.eat.top);
});

test('NEG-18：版图 0 明置块时 0 费学习牌禁止换得方块/进食，≥1 费学习牌支付翻开非章鱼非食物块后合法可换', () => {
  // ① 0 明置块下：0 费学习牌与南非鲍鱼不能获得进食或备用方块
  const sZero = startTurn1(17);
  clearBoardZonesReveal(sZero, 'hidden');
  sZero.octopus.market.move = [];
  sZero.octopus.market.hide = [];
  sZero.octopus.market.learn = [];
  const freeLearn = { uid: 'learn-0', cardId: 'fast-learning' };
  sZero.octopus.hand.push(freeLearn);
  sZero.foodTrack.push('south-african-abalone');

  assertDualRejected(sZero, 'octopus', {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: freeLearn.uid,
    reveal: [],
    target: { gains: [{ kind: 'card', pile: 'eat', exchangeZoneId: 'center' }] },
  }, /已揭示方块/);
  assertDualRejected(sZero, 'octopus', {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: freeLearn.uid,
    reveal: [],
    target: { gains: [{ kind: 'block', blockId: 'blk-shell-aside', exchangeZoneId: 'center' }] },
  }, /已揭示方块/);
  assertDualRejected(sZero, 'octopus', {
    type: 'USE_FOOD_EFFECT',
    food: 'south-african-abalone',
    gains: [{ kind: 'card', pile: 'eat', exchangeZoneId: 'center' }],
  }, /已揭示方块/);
  assertDualRejected(sZero, 'octopus', {
    type: 'USE_FOOD_EFFECT',
    food: 'south-african-abalone',
    gains: [{ kind: 'block', blockId: 'blk-shell-aside', exchangeZoneId: 'center' }],
  }, /已揭示方块/);

  // ② 对照：0 明置块下打出 1 费学习牌 octopus-O1-6（全新战术），支付翻开 1 个隐藏贝壳块后即可交换该刚揭示方块；
  // 但如果翻开的是隐藏章鱼，章鱼不可被换出因此仍拒绝用该区交换
  const sPaid = startTurn1(17);
  clearBoardZonesReveal(sPaid, 'hidden');
  sPaid.octopus.market.move = [];
  sPaid.octopus.market.hide = [];
  sPaid.octopus.market.learn = [];
  if (!sPaid.octopus.hand.some((c) => c.physicalId === 'octopus-O1-6')) {
    const idx = sPaid.octopus.draw.findIndex((c) => c.physicalId === 'octopus-O1-6');
    sPaid.octopus.hand.push(sPaid.octopus.draw.splice(idx, 1)[0]);
  }
  const tactics = sPaid.octopus.hand.find((c) => c.physicalId === 'octopus-O1-6');
  const shellPayZone = sPaid.zones.find((z) => sPaid.blocks[z.blockId]?.type === 'shell').id;
  const octopusZone = sPaid.blocks['blk-octopus'].zoneId;

  // 若只翻开章鱼，章鱼不能换出 -> 拒绝
  assertDualRejected(structuredClone(sPaid), 'octopus', {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: tactics.uid,
    reveal: [octopusZone],
    target: { gains: [{ kind: 'card', pile: 'eat', exchangeZoneId: octopusZone }] },
  }, /章鱼与食物方块不能被交换/);

  // 翻开隐藏贝壳块作为费用 -> 允许以该刚揭示方块换入进食牌食物或备用方块
  const playCmd = getView(sPaid, 'octopus').legalCommands.find((c) => c.type === 'OCTOPUS_PLAY_CARD' && c.cardUid === tactics.uid);
  assert.ok(playCmd);
  assert.ok(playCmd.requires.reveal.candidates.some((c) => c.zoneId === shellPayZone));
  const afterEat = assertLegalOk(structuredClone(sPaid), {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: tactics.uid,
    reveal: [shellPayZone],
    target: { gains: [{ kind: 'card', pile: 'eat', exchangeZoneId: shellPayZone }] },
  }).state;
  assert.equal(afterEat.blocks[afterEat.zones.find((z) => z.id === shellPayZone).blockId].type, 'food');

  const afterReserveBlock = assertLegalOk(structuredClone(sPaid), {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: tactics.uid,
    reveal: [shellPayZone],
    target: { gains: [{ kind: 'block', blockId: 'blk-shell-aside', exchangeZoneId: shellPayZone }] },
  }).state;
  assert.equal(afterReserveBlock.zones.find((z) => z.id === shellPayZone).blockId, 'blk-shell-aside');
});

test('NEG-19：触发陷阱且鲨鱼持有可用「敏锐」时，鲨鱼未响应前拦截章鱼直接结算陷阱', () => {
  const s = createGame(17);
  s.phase = 'trap';
  s.activeRole = 'shark';
  s.pendingTrap = { type: 'hide-2', zoneId: 'center' };
  const observant = takeRealSharkCard(s, 'shark-S1-5');
  observant.used = false;
  s.shark.cards = [observant];

  assert.ok(getView(s, 'shark').legalCommands.some((c) => c.type === 'SHARK_OBSERVANT'));
  assert.ok(getView(s, 'shark').legalCommands.some((c) => c.type === 'SHARK_SKIP_OBSERVANT'));
  assertDualRejected(s, 'octopus', { type: 'RESOLVE_TRAP', role: 'octopus', choice: { zoneIds: [] } }, /先决定是否使用 Observant/);
});

test('NEG-20：鲨鱼无「敏锐」或已耗尽时，不得生成敏锐询问阶段且拒绝提交敏锐指令', () => {
  for (const exhausted of [false, true]) {
    const s = createGame(17);
    s.phase = 'trap';
    s.activeRole = 'shark';
    s.pendingTrap = { type: 'hide-2', zoneId: 'center' };
    if (exhausted) {
      const obs = takeRealSharkCard(s, 'shark-S1-5');
      obs.used = true;
      s.shark.cards = [obs];
    } else {
      s.shark.cards = [];
    }
    const obsId = s.shark.cards[0]?.id ?? 'shark-S1-5';
    assertDualRejected(s, 'shark', { type: 'SHARK_OBSERVANT', role: 'shark', cardId: obsId }, /Observant/);
    assertDualRejected(s, 'shark', { type: 'SHARK_SKIP_OBSERVANT', role: 'shark' }, /Observant/);
    assert.ok(getView(s, 'octopus').legalCommands.some((c) => c.type === 'RESOLVE_TRAP'));
  }
});

test('NEG-21：discard-2-currents 陷阱限制 1–2 颗并受场上水流总数上界约束（无水流时仅允许 0 颗）', () => {
  const mkTrap = (currentsCount) => {
    const s = createGame(17);
    s.phase = 'trap';
    s.activeRole = 'shark';
    s.pendingTrap = { type: 'discard-2-currents', zoneId: 'center' };
    for (let i = 0; i < currentsCount; i += 1) {
      const die = takeBagDie(s, 'current', 3);
      s.currentSpaces[i].die = die;
      s.currentSpaces[i].value = 3;
    }
    return s;
  };

  // ① 场上有 3 颗水流：0 颗和 3 颗双层拦截，1 颗和 2 颗允许
  const s3 = mkTrap(3);
  assertDualRejected(s3, 'octopus', { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceIds: [] } }, /至少弃 1 个水流/);
  assertDualRejected(s3, 'octopus', { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceIds: ['cur-0', 'cur-1', 'cur-2'] } }, /至多弃 2 个水流/);
  assertLegalOk(structuredClone(s3), { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceIds: ['cur-0'] } });
  assertLegalOk(structuredClone(s3), { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceIds: ['cur-0', 'cur-1'] } });

  // ② 场上有 1 颗水流：0 颗与 2 颗（空位）均拦截，仅 1 颗允许
  const s1 = mkTrap(1);
  assertDualRejected(s1, 'octopus', { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceIds: [] } }, /至少弃 1 个水流/);
  assertDualRejected(s1, 'octopus', { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceIds: ['cur-0', 'cur-1'] } }, /只能弃掉有骰子的水流格/);
  assertLegalOk(structuredClone(s1), { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceIds: ['cur-0'] } });

  // ③ 场上 0 颗水流：允许 []（1 颗拦截）
  const s0 = mkTrap(0);
  assertDualRejected(s0, 'octopus', { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceIds: ['cur-0'] } }, /只能弃掉有骰子的水流格/);
  assertLegalOk(structuredClone(s0), { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceIds: [] } });
});

test('NEG-22：搜索/打击骰尚未结束放置时禁止提前揭示已放置的数字格', () => {
  const s = startTurn1(17);
  s.phase = 'shark-actions';
  s.activeRole = 'shark';
  s.shark.position.space = 2;
  const d1 = takeBagDie(s, 'search', 6);
  const d2 = takeBagDie(s, 'search', 6);
  s.shark.pool = [d1, d2];

  const first = getView(s, 'shark').legalCommands.find((c) => c.type === 'SEARCH' && c.dieId === d1.id);
  const staged = assertLegalOk(s, first).state;
  assert.equal(staged.phase, 'shark-actions');
  assertDualRejected(staged, 'shark', { type: 'REVEAL_ACTION', dieId: d1.id, zoneId: first.zoneId }, /阶段/);

  const second = getView(staged, 'shark').legalCommands.find((c) => c.type === 'SEARCH' && c.dieId === d2.id);
  const bothStaged = assertLegalOk(staged, second).state;
  assertDualRejected(bothStaged, 'shark', { type: 'REVEAL_ACTION', dieId: d1.id, zoneId: first.zoneId }, /阶段/);

  const revealPhase = assertLegalOk(bothStaged, { type: 'END_ACTION_PLACEMENT' }).state;
  assert.equal(revealPhase.phase, 'shark-reveal');
  assert.ok(getView(revealPhase, 'shark').legalCommands.some((c) => c.type === 'REVEAL_ACTION' && c.dieId === d1.id));
});

test('NEG-23：前一揭示导致后续已置骰不再相邻时，后一骰必须回袋，禁止继续揭示/打击该失邻目标', () => {
  const s = startTurn1(17);
  s.phase = 'shark-actions';
  s.activeRole = 'shark';
  s.shark.position.space = 2; // 相邻 kelp-n 与 center
  const dSearch = takeBagDie(s, 'search', 6);
  const dStrike = takeBagDie(s, 'strike', 6);
  s.shark.pool = [dSearch, dStrike];

  const trapBlock = s.blocks[s.zones.find((z) => z.id === 'center').blockId];
  trapBlock.type = 'trap';
  trapBlock.subtype = 'move-shark-to-den';
  trapBlock.visibility = 'hidden';

  let cur = assertLegalOk(s, { type: 'SEARCH', dieId: dSearch.id, zoneId: 'center' }).state;
  cur = assertLegalOk(cur, { type: 'STRIKE', dieId: dStrike.id, zoneId: 'kelp-n' }).state;
  cur = assertLegalOk(cur, { type: 'END_ACTION_PLACEMENT' }).state;
  cur = assertLegalOk(cur, { type: 'REVEAL_ACTION', dieId: dSearch.id, zoneId: 'center' }).state;
  assert.equal(cur.phase, 'trap');

  // 移鲨鱼至 cur-8 巢穴，不再与 kelp-n 相邻 -> 打击骰 dStrike 自动回袋
  const afterTrap = assertLegalOk(cur, { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceId: 'cur-8' } });
  assert.ok(afterTrap.events.some((e) => e.type === 'ACTION_DIE_RETURNED' && e.dieId === dStrike.id));
  assert.equal(afterTrap.state.phase, 'shark-actions');
  assert.equal(afterTrap.state.stagedActions.length, 0);
  assert.ok(afterTrap.state.shark.bag.some((d) => d.id === dStrike.id));
  assertDualRejected(afterTrap.state, 'shark', { type: 'REVEAL_ACTION', dieId: dStrike.id, zoneId: 'kelp-n' }, /阶段|放置/);
});

test('NEG-24：海螺搜索开始后禁止取消与无关指令，未取牌不消耗效果，含抽牌堆时无论从何处取牌都洗混抽牌堆', () => {
  for (const mode of ['draw', 'both']) {
    const s = startTurn1(mode === 'draw' ? 17 : 42);
    s.foodTrack = ['sea-snail'];
    const discarded = s.octopus.draw.pop();
    s.octopus.discard.push(discarded);

    const begun = assertLegalOk(s, { type: 'START_SNAIL_SEARCH', from: mode, role: 'octopus' }).state;
    assert.equal(begun.phase, 'octopus-search');
    assert.ok(!begun.octopus.usedFoodEffects.includes('sea-snail'), '取牌前不得提前消耗海螺效果');

    const badCommands = [
      { type: 'CANCEL_SNAIL_SEARCH' },
      { type: 'OCTOPUS_DRAW' },
      { type: 'END_OCTOPUS_TURN' },
      { type: 'START_SNAIL_SEARCH', from: 'draw', role: 'octopus' },
      { type: 'SELECT_SNAIL_CARD', from: mode, cardUid: 'missing-uid' },
      { type: 'SELECT_SNAIL_CARD', from: 'discard', cardUid: discarded.uid, role: 'shark' },
      ...(mode === 'draw' ? [{ type: 'SELECT_SNAIL_CARD', from: 'discard', cardUid: discarded.uid }] : []),
    ];
    for (const bad of badCommands) {
      assertDualRejected(begun, 'octopus', bad);
    }

    const pick = mode === 'draw'
      ? { type: 'SELECT_SNAIL_CARD', from: 'draw', cardUid: begun.octopus.draw[0].uid }
      : { type: 'SELECT_SNAIL_CARD', from: 'discard', cardUid: discarded.uid };
    const done = assertLegalOk(begun, pick).state;
    assert.equal(done.phase, 'octopus');
    assert.equal(done.pendingSnailSearch, null);
    assert.ok(done.octopus.usedFoodEffects.includes('sea-snail'));
    assert.ok(done.octopus.hand.some((c) => c.uid === pick.cardUid));
    assert.notEqual(done.rng, begun.rng, '含抽牌堆搜索即使从弃牌堆取牌也必须洗混剩余抽牌堆');
  }
});

test('NEG-25：写入旧版本号（graph-24）或篡改 history 含非法指令，decodeSave 与存档加载必须拒收并锁定槽位', () => {
  const valid = startTurn1(17);
  const drawCmd = getView(valid, 'octopus').legalCommands.find((c) => c.type === 'OCTOPUS_PLAY_CARD');
  const next = assertLegalOk(valid, {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: drawCmd.cardUid,
    reveal: [drawCmd.requires.reveal.candidates[0].zoneId],
    target: { gains: [drawCmd.requires.learningPayments[0].gains[0]] },
  }).state;
  const encoded = encodeSave(next, 'octopus');

  // 1) 旧版本号拒绝
  const oldSave = JSON.parse(encoded);
  oldSave.state.version = 'kelp-day-v15-graph-24-shark-available';
  const oldText = JSON.stringify(oldSave);
  assert.throws(() => decodeSave(oldText), /旧版存档/);

  // 2) history 篡改（插入非法命令）拒绝
  const tamperedSave = JSON.parse(encoded);
  tamperedSave.state.history.push({ role: 'shark', command: { type: 'END_SHARK_ENERGY' } });
  const tamperedText = JSON.stringify(tamperedSave);
  assert.throws(() => decodeSave(tamperedText), /存档/);

  // 3) 存档槽位加载拒绝并锁定，拒绝后续覆盖写入与合法导入
  for (const [raw, expectedErr] of [
    [oldText, /旧版存档/],
    [tamperedText, /存档/],
  ]) {
    const backing = new Map([[`kelp-local-save-1-seed-${next.seed}`, raw]]);
    const store = createSaveStore({
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => backing.set(k, v),
    }, next.seed);
    assert.throws(() => store.load(), expectedErr);
    assert.throws(() => store.save(next, 'octopus'), /已锁定/);
    assert.throws(() => store.import(encoded), /已锁定/);
    assert.equal(backing.get(store.key), raw, '锁定槽位不得覆盖原损坏数据');
  }
});

test('NEG-26：行动结算完毕 / 回合边界无红骰绝境即刻判章鱼胜，并校验动作中途/0费/警觉/可回袋储能对照不误判', () => {
  const hopelessBase = () => {
    const s = startTurn1(17);
    fillHungerToSix(s);
    purgeAllStrikeDiceExcept(s);
    s.shark.supply = s.shark.supply.filter((d) => d.color !== 'strike');
    s.shark.market = [];
    s.shark.deck = [];
    s.shark.marketDataComplete = false;
    return s;
  };

  // ① END_OCTOPUS_TURN 边界触发绝境判负
  const sOctEnd = hopelessBase();
  sOctEnd.phase = 'octopus';
  sOctEnd.activeRole = 'octopus';
  sOctEnd.octopus.actionsRemaining = 0;
  const rOctEnd = assertLegalOk(sOctEnd, { type: 'END_OCTOPUS_TURN' });
  assert.equal(rOctEnd.state.phase, 'gameover');
  assert.equal(rOctEnd.state.winner, 'octopus');
  assert.equal(rOctEnd.state.endReason, 'exhausted');
  assert.ok(rOctEnd.events.some((e) => e.type === 'NO_STRIKE_DIE_HOPELESS'));
  assert.deepEqual(getView(rOctEnd.state, 'shark').legalCommands, []);
  assertDualRejected(rOctEnd.state, 'shark', { type: 'DRAW_AND_ROLL' }, /已结束/);

  // ② REVEAL_ACTION 最后一颗待揭示骰结算后进入 shark-actions 边界触发绝境
  const sReveal = hopelessBase();
  sReveal.phase = 'shark-reveal';
  sReveal.activeRole = 'shark';
  sReveal.shark.position.space = 2;
  const hiddenCenterId = sReveal.zones.find((z) => z.id === 'center').blockId;
  sReveal.blocks[hiddenCenterId].type = 'shell';
  sReveal.blocks[hiddenCenterId].visibility = 'hidden';
  const stagedYellow = takeBagDie(sReveal, 'search', 6);
  sReveal.stagedActions = [{ zoneId: 'center', die: stagedYellow, type: 'SEARCH' }];
  const rReveal = assertLegalOk(sReveal, { type: 'REVEAL_ACTION', dieId: stagedYellow.id, zoneId: 'center' });
  assert.equal(rReveal.state.phase, 'gameover');
  assert.equal(rReveal.state.winner, 'octopus');
  assert.equal(rReveal.state.endReason, 'exhausted');
  assert.ok(rReveal.events.some((e) => e.type === 'NO_STRIKE_DIE_HOPELESS'));
  assertDualRejected(rReveal.state, 'shark', { type: 'END_SHARK_TURN' }, /已结束/);

  // ③ END_SHARK_ENERGY 边界触发绝境
  const sEnergy = hopelessBase();
  sEnergy.phase = 'shark-energy';
  sEnergy.activeRole = 'shark';
  sEnergy.shark.storedEnergy = [takeBagDie(sEnergy, 'current', 2)];
  const rEnergy = assertLegalOk(sEnergy, { type: 'END_SHARK_ENERGY' });
  assert.equal(rEnergy.state.phase, 'gameover');
  assert.equal(rEnergy.state.winner, 'octopus');
  assert.equal(rEnergy.state.endReason, 'exhausted');
  assert.ok(rEnergy.events.some((e) => e.type === 'NO_STRIKE_DIE_HOPELESS'));
  assertDualRejected(rEnergy.state, 'octopus', { type: 'OCTOPUS_DRAW' }, /已结束/);

  // ④ 对照 1：待用骰池中尚有红骰时，ACTION_REVEAL 结算中途/进入 ENERGY 不得误判绝境
  const ctrlPool = hopelessBase();
  ctrlPool.phase = 'shark-reveal';
  ctrlPool.activeRole = 'shark';
  const ctrlCenterId = ctrlPool.zones.find((z) => z.id === 'center').blockId;
  ctrlPool.blocks[ctrlCenterId].type = 'shell';
  ctrlPool.blocks[ctrlCenterId].visibility = 'hidden';
  const yPool = takeBagDie(ctrlPool, 'search', 6);
  ctrlPool.stagedActions = [{ zoneId: 'center', die: yPool, type: 'SEARCH' }];
  ctrlPool.shark.pool = [{ id: 'die-11', color: 'strike', value: 5 }];
  const afterCtrlPool = assertLegalOk(ctrlPool, { type: 'REVEAL_ACTION', dieId: yPool.id, zoneId: 'center' }).state;
  assert.equal(afterCtrlPool.phase, 'shark-actions');

  // 对照 2：市场有 0 费红骰牌且供应有红骰 -> 不绝境
  const ctrlFreeCard = hopelessBase();
  ctrlFreeCard.phase = 'octopus';
  ctrlFreeCard.activeRole = 'octopus';
  ctrlFreeCard.octopus.actionsRemaining = 0;
  ctrlFreeCard.shark.supply = [{ id: 'die-supply-strike', color: 'strike', value: null }];
  ctrlFreeCard.shark.market = [sharkCardFixture('free-red', 0, ['strike'])];
  ctrlFreeCard.shark.marketDataComplete = true;
  const afterFreeCard = assertLegalOk(ctrlFreeCard, { type: 'END_OCTOPUS_TURN' }).state;
  assert.equal(afterFreeCard.phase, 'shark-draw');

  // 对照 3：牌面「警觉」暂存有红骰 -> 不绝境
  const ctrlVigilant = createGame(17);
  const vigilant = takeRealSharkCard(ctrlVigilant, 'shark-S1-2');
  fillHungerToSix(ctrlVigilant);
  purgeAllStrikeDiceExcept(ctrlVigilant);
  ctrlVigilant.shark.supply = ctrlVigilant.shark.supply.filter((d) => d.color !== 'strike');
  ctrlVigilant.shark.market = [];
  ctrlVigilant.shark.deck = [];
  ctrlVigilant.shark.marketDataComplete = false;
  ctrlVigilant.phase = 'octopus';
  ctrlVigilant.activeRole = 'octopus';
  ctrlVigilant.octopus.actionsRemaining = 0;
  vigilant.savedDie = { id: 'die-11', color: 'strike', value: null };
  ctrlVigilant.shark.cards = [vigilant];
  const afterVigilant = assertLegalOk(ctrlVigilant, { type: 'END_OCTOPUS_TURN' }).state;
  assert.equal(afterVigilant.phase, 'shark-draw');

  // 对照 4：储能红骰存在免饥饿回袋路径（① 满 3 骰均买不起；② 成长板 2 激活时存在 sum=6 的非单调低谷使得最坏预算 6 < minPaidCost 7）-> 不绝境
  const ctrlStored3 = hopelessBase();
  ctrlStored3.phase = 'octopus';
  ctrlStored3.activeRole = 'octopus';
  ctrlStored3.octopus.actionsRemaining = 0;
  ctrlStored3.shark.storedEnergy = [
    { id: 'die-11', color: 'strike', value: 2 },
    takeBagDie(ctrlStored3, 'current', 2),
    takeBagDie(ctrlStored3, 'search', 2),
  ];
  ctrlStored3.shark.market = [sharkCardFixture('too-costly', 9, ['current'])];
  ctrlStored3.shark.marketDataComplete = true;
  assert.equal(assertLegalOk(ctrlStored3, { type: 'END_OCTOPUS_TURN' }).state.phase, 'shark-draw');

  const ctrlGrowth2Dip = hopelessBase();
  ctrlGrowth2Dip.phase = 'octopus';
  ctrlGrowth2Dip.activeRole = 'octopus';
  ctrlGrowth2Dip.octopus.actionsRemaining = 0;
  ctrlGrowth2Dip.shark.growth[1].active = true;
  ctrlGrowth2Dip.shark.storedEnergy = [{ id: 'die-11', color: 'strike', value: 2 }];
  ctrlGrowth2Dip.shark.market = [sharkCardFixture('cost-7', 7, ['current'])];
  ctrlGrowth2Dip.shark.marketDataComplete = true;
  assert.equal(assertLegalOk(ctrlGrowth2Dip, { type: 'END_OCTOPUS_TURN' }).state.phase, 'shark-draw');
});

test('NEG-27：空市场且牌库耗尽时的 ENERGY 流转（3 骰回袋无饥饿、1–2 骰保留、购买被拦截）', () => {
  // ① 3 颗储能骰进入空市场 ENERGY：允许结束并全部回袋，饥饿增量 = 0
  const s3 = createGame(91);
  s3.shark.market = [];
  s3.shark.deck = [];
  s3.shark.marketDataComplete = false;
  s3.phase = 'shark-actions';
  s3.activeRole = 'shark';
  const stored3 = [takeBagDie(s3, 'current', 3), takeBagDie(s3, 'search', 4), takeBagDie(s3, 'current', 5)];
  s3.shark.storedEnergy = stored3;
  const energy3 = assertLegalOk(s3, { type: 'END_SHARK_TURN' }).state;
  assert.equal(energy3.phase, 'shark-energy');
  assertDualRejected(energy3, 'shark', { type: 'SHARK_BUY_CARD', marketCardId: 'shark-S1-1' }, /市场中没有/);
  const end3 = assertLegalOk(energy3, { type: 'END_SHARK_ENERGY' }).state;
  assert.equal(end3.activeRole, 'octopus');
  assert.equal(end3.shark.storedEnergy.length, 0);
  assert.equal(end3.shark.hunger.length, 0);
  for (const die of stored3) assert.ok(end3.shark.bag.some((d) => d.id === die.id));

  // ② 2 颗储能骰进入空市场 ENERGY：可保留储能并无饥饿结束
  const s2 = createGame(91);
  s2.shark.market = [];
  s2.shark.deck = [];
  s2.shark.marketDataComplete = false;
  s2.phase = 'shark-actions';
  s2.activeRole = 'shark';
  const stored2 = [takeBagDie(s2, 'current', 3), takeBagDie(s2, 'search', 4)];
  s2.shark.storedEnergy = stored2;
  const energy2 = assertLegalOk(s2, { type: 'END_SHARK_TURN' }).state;
  assertDualRejected(energy2, 'shark', { type: 'SHARK_BUY_CARD', marketCardId: 'shark-S1-1' }, /市场中没有/);
  const end2 = assertLegalOk(energy2, { type: 'END_SHARK_ENERGY' }).state;
  assert.equal(end2.activeRole, 'octopus');
  assert.equal(end2.shark.storedEnergy.length, 2);
  assert.equal(end2.shark.hunger.length, 0);
});

test('RULE-15：最后 1 对同色对峙牌购买「敌意」仅获蓝骰并禁用激活移除，随后打击跳过盲选直接获胜', () => {
  const s = startTurn1(17);
  s.phase = 'shark-energy';
  s.activeRole = 'shark';
  let hostile = s.shark.market.find((c) => c.physicalId === 'shark-S3-3');
  if (!hostile) {
    hostile = takeRealSharkCard(s, 'shark-S3-3');
    const displaced = s.shark.market[0];
    s.shark.market[0] = hostile;
    s.shark.deck.push(displaced);
  }
  s.shark.storedEnergy = [takeBagDie(s, 'search', 6), takeBagDie(s, 'search', 6), takeBagDie(s, 'current', 6)];
  s.confrontation.remaining = { octopus: ['red'], shark: ['red'] };

  const rngBefore = s.rng;
  const bagBefore = s.shark.bag.length;
  const bought = assertLegalOk(s, { type: 'SHARK_BUY_CARD', marketCardId: hostile.id });
  assert.equal(bought.state.rng, rngBefore, '购买敌意时不得提前消耗 rng');
  assert.equal(bought.state.shark.bag.length, bagBefore + 1, '仍应从供应获得 1 颗水流骰');
  assert.ok(!bought.events.some((e) => e.type === 'HOSTILE_NO_EFFECT'));
  const hostileCard = bought.state.shark.cards.find((c) => c.physicalId === 'shark-S3-3');
  assert.equal(hostileCard?.used, false);
  assert.deepEqual(bought.state.confrontation.remaining, { octopus: ['red'], shark: ['red'] });
  assertDualRejected(bought.state, 'shark', { type: 'SHARK_HOSTILE', cardId: hostileCard.id }, /最后 1 对/);

  // 后续同一局中红骰打击命中章鱼 -> 跳过盲选，立即鲨鱼胜，且对峙后不能提交选牌
  const cur = bought.state;
  cur.phase = 'shark-actions';
  cur.activeRole = 'shark';
  cur.shark.position.space = 2;
  const red = takeBagDie(cur, 'strike', 6);
  cur.shark.pool = [red];
  relocateBlock(cur, 'blk-octopus', 'kelp-n', 'hidden');

  let step = assertLegalOk(cur, { type: 'STRIKE', dieId: red.id, zoneId: 'kelp-n' }).state;
  step = assertLegalOk(step, { type: 'END_ACTION_PLACEMENT' }).state;
  const winRes = assertLegalOk(step, { type: 'REVEAL_ACTION', dieId: red.id, zoneId: 'kelp-n' });
  assert.equal(winRes.state.phase, 'gameover');
  assert.equal(winRes.state.winner, 'shark');
  assert.equal(winRes.state.confrontation.active, false);
  assert.equal(winRes.state.confrontation.lastResult.autoMatched, true);
  assert.deepEqual(getView(winRes.state, 'octopus').legalCommands, []);
  assert.deepEqual(getView(winRes.state, 'shark').legalCommands, []);
  assertDualRejected(winRes.state, 'octopus', { type: 'CONFRONTATION_CHOICE', role: 'octopus', color: 'red' }, /已结束/);
});
