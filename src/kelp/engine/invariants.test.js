import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame, applyCommand, getView } from './kelp-engine.js';
import {
  checkStateInvariants,
  assertStateInvariants,
  checkViewPrivacy,
  checkApplyCommandNoSideEffects,
  checkReplayDeterminism,
} from './invariants.js';
import { runFuzzGame, formatBattleReport } from '../scripts/fuzz-invariants.mjs';

function startTurn1(seed = 17, spaceId = 'cur-0') {
  let state = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', spaceId }).state;
  state = applyCommand(state, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  return state;
}

function hasCode(result, code) {
  return result.violations.some((v) => v.code === code);
}

test('初始状态通过完整状态守恒与视角隐私检查', () => {
  const s = createGame(17);
  const res = checkStateInvariants(s);
  assert.equal(res.ok, true, JSON.stringify(res.violations));
  assert.doesNotThrow(() => assertStateInvariants(s));
});

test('18 方块守恒：缺失、重复 reserve、区域不一致、章鱼进 reserve 与畸形 pendingShuffle 均必拒', () => {
  const s1 = createGame(17);
  delete s1.blocks['blk-shell-aside'];
  const r1 = checkStateInvariants(s1);
  assert.equal(r1.ok, false);
  assert.ok(hasCode(r1, 'BLOCKS_CONSERVATION'));
  assert.throws(() => assertStateInvariants(s1), /BLOCKS_CONSERVATION/);

  const s2 = createGame(17);
  s2.reserve.push(s2.reserve[0]);
  const r2 = checkStateInvariants(s2);
  assert.equal(r2.ok, false);
  assert.ok(hasCode(r2, 'BLOCKS_CONSERVATION'));

  const s3 = startTurn1(17);
  s3.zones[0].blockId = s3.zones[1].blockId;
  const r3 = checkStateInvariants(s3);
  assert.equal(r3.ok, false);
  assert.ok(hasCode(r3, 'BLOCKS_CONSERVATION'));

  const s4 = startTurn1(17);
  const octoZone = s4.zones.find((z) => z.blockId === 'blk-octopus');
  const reserveShellId = s4.reserve.find((id) => s4.blocks[id].type === 'shell');
  octoZone.blockId = reserveShellId;
  s4.blocks[reserveShellId].location = 'zone';
  s4.blocks[reserveShellId].zoneId = octoZone.id;
  s4.blocks['blk-octopus'].location = 'reserve';
  s4.blocks['blk-octopus'].zoneId = null;
  s4.blocks['blk-octopus'].visibility = 'revealed';
  s4.reserve = s4.reserve.filter((id) => id !== reserveShellId);
  s4.reserve.push('blk-octopus');
  const r4 = checkStateInvariants(s4);
  assert.equal(r4.ok, false);
  assert.ok(hasCode(r4, 'BLOCKS_CONSERVATION'));

  const s5 = startTurn1(17);
  s5.pendingShuffle = {
    source: 'octopus-O1-1',
    returnPhase: 'octopus',
    paidCost: 0,
    revealedZoneIds: [],
    stage: 'draw',
    decisionRole: 'octopus',
    step: 2,
    bag: [s5.zones[0].blockId],
    drawn: null,
    emptyZones: ['kelp-n', 'kelp-e'],
    zoneIds: ['kelp-n', 'kelp-e'],
  };
  const r5 = checkStateInvariants(s5);
  assert.equal(r5.ok, false);
  assert.ok(hasCode(r5, 'BLOCKS_CONSERVATION'));
});

test('35 骰守恒：缺骰、重复 ID、颜色配比破坏、水流格不一致、储能超限与已翻面成长格滞留骰均必拒', () => {
  const s1 = createGame(17);
  s1.shark.supply.pop();
  const r1 = checkStateInvariants(s1);
  assert.equal(r1.ok, false);
  assert.ok(hasCode(r1, 'DICE_CONSERVATION'));

  const s2 = createGame(17);
  s2.shark.pool.push({ ...structuredClone(s2.shark.bag[0]), value: 3 });
  const r2 = checkStateInvariants(s2);
  assert.equal(r2.ok, false);
  assert.ok(hasCode(r2, 'DICE_CONSERVATION'));

  const s3 = createGame(17);
  const idx = s3.shark.supply.findIndex((d) => d.color === 'current');
  s3.shark.supply[idx].color = 'strike';
  const r3 = checkStateInvariants(s3);
  assert.equal(r3.ok, false);
  assert.ok(hasCode(r3, 'DICE_CONSERVATION'));

  const s4 = createGame(17);
  s4.currentSpaces[0].value = 4;
  const r4 = checkStateInvariants(s4);
  assert.equal(r4.ok, false);
  assert.ok(hasCode(r4, 'DICE_CONSERVATION'));

  const s5 = createGame(17);
  s5.shark.storedEnergy = s5.shark.bag.splice(0, 4).map((d) => ({ ...d, value: 3 }));
  const r5 = checkStateInvariants(s5);
  assert.equal(r5.ok, false);
  assert.ok(hasCode(r5, 'DICE_CONSERVATION'));

  const s6 = createGame(17);
  const gDie = s6.shark.bag.pop();
  gDie.value = 2;
  s6.shark.growth[0].active = true;
  s6.shark.growth[0].dice = [gDie];
  s6.shark.growth[0].filled = 1;
  const r6 = checkStateInvariants(s6);
  assert.equal(r6.ok, false);
  assert.ok(hasCode(r6, 'DICE_CONSERVATION'));
});

test('24+23 牌守恒：缺失或重复章鱼/鲨鱼实体牌均必拒', () => {
  const s1 = createGame(17);
  s1.octopus.draw.pop();
  const r1 = checkStateInvariants(s1);
  assert.equal(r1.ok, false);
  assert.ok(hasCode(r1, 'CARDS_CONSERVATION'));

  const s2 = createGame(17);
  s2.octopus.hand.push(structuredClone(s2.octopus.hand[0]));
  const r2 = checkStateInvariants(s2);
  assert.equal(r2.ok, false);
  assert.ok(hasCode(r2, 'CARDS_CONSERVATION'));

  const s3 = createGame(17);
  s3.shark.deck.pop();
  const r3 = checkStateInvariants(s3);
  assert.equal(r3.ok, false);
  assert.ok(hasCode(r3, 'CARDS_CONSERVATION'));

  const s4 = createGame(17);
  s4.shark.market[0] = structuredClone(s4.shark.market[1]);
  const r4 = checkStateInvariants(s4);
  assert.equal(r4.ok, false);
  assert.ok(hasCode(r4, 'CARDS_CONSERVATION'));
});

test('非终局死锁与终局缺胜者均必拒', () => {
  const s1 = startTurn1(17);
  s1.phase = 'shark-draw-recycle';
  s1.activeRole = 'shark';
  s1.shark.storedEnergy.push(...s1.shark.bag.splice(0).map((d) => ({ ...d, value: 3 })));
  const r1 = checkStateInvariants(s1);
  assert.equal(r1.ok, false);
  assert.ok(hasCode(r1, 'LEGAL_COMMANDS'));

  const s2 = createGame(17);
  s2.phase = 'gameover';
  s2.winner = null;
  const r2 = checkStateInvariants(s2);
  assert.equal(r2.ok, false);
  assert.ok(hasCode(r2, 'LEGAL_COMMANDS'));
});

test('getView 隐私黑名单对各类泄密必拒，且对 die-1 / die-10 令牌边界不误报', () => {
  const s = startTurn1(17);

  // 边界测试：公开启饿区含 die-10 且鲨鱼私密池含 die-1 时，不得因前/后缀重叠误判泄密。
  const die10Idx = s.shark.bag.findIndex((d) => d.id === 'die-10');
  const die10 = s.shark.bag.splice(die10Idx, 1)[0];
  die10.value = 6;
  s.shark.hunger.push(die10);
  const die1Idx = s.shark.bag.findIndex((d) => d.id === 'die-1');
  const die1 = s.shark.bag.splice(die1Idx, 1)[0];
  die1.value = 3;
  s.shark.pool.push(die1);
  assert.deepEqual(checkViewPrivacy(s, getView(s, 'octopus'), getView(s, 'shark')), []);

  const baseOcto = getView(s, 'octopus');
  const baseShark = getView(s, 'shark');

  // 1. 鲨鱼视图泄露 octopus.hand
  const v1 = structuredClone(baseShark);
  v1.octopus.hand = [];
  assert.ok(checkViewPrivacy(s, baseOcto, v1).some((v) => v.code === 'VIEW_PRIVACY'));

  // 2. 鲨鱼视图泄露隐藏方块 type
  const v2 = structuredClone(baseShark);
  const hiddenZoneIdx = s.zones.findIndex((z) => s.blocks[z.blockId].visibility === 'hidden');
  v2.board.zones[hiddenZoneIdx].block.type = 'shell';
  assert.ok(checkViewPrivacy(s, baseOcto, v2).some((v) => v.code === 'VIEW_PRIVACY'));

  // 3. 鲨鱼视图泄露 pendingLearning
  const v3 = structuredClone(baseShark);
  v3.pendingLearning = { stage: 'learn' };
  assert.ok(checkViewPrivacy(s, baseOcto, v3).some((v) => v.code === 'VIEW_PRIVACY'));

  // 4. 鲨鱼视图泄露 rng
  const v4 = structuredClone(baseShark);
  v4.rng = 12345;
  assert.ok(checkViewPrivacy(s, baseOcto, v4).some((v) => v.code === 'VIEW_PRIVACY'));

  // 5. 鲨鱼视图泄露 blk-octopus 内部 ID
  const v5 = structuredClone(baseShark);
  v5.octopus.leakedToken = 'blk-octopus';
  assert.ok(checkViewPrivacy(s, baseOcto, v5).some((v) => v.code === 'VIEW_PRIVACY'));

  // 6. 章鱼视图泄露 shark.pool
  const o1 = structuredClone(baseOcto);
  o1.shark.pool = [{ id: 'die-1', color: 'current', value: 3 }];
  assert.ok(checkViewPrivacy(s, o1, baseShark).some((v) => v.code === 'VIEW_PRIVACY'));

  // 7. 章鱼同回合学过 Eat 后仍暴露 eat.top
  const sEat = startTurn1(17);
  sEat.octopus.eatLearnedThisTurn = 1;
  const oEat = getView(sEat, 'octopus');
  const shEat = getView(sEat, 'shark');
  assert.deepEqual(checkViewPrivacy(sEat, oEat, shEat), []);
  oEat.octopus.market.eat.top = { physicalId: sEat.octopus.market.eat[0].physicalId };
  assert.ok(checkViewPrivacy(sEat, oEat, shEat).some((v) => v.code === 'VIEW_PRIVACY'));

  // 8. 鲨鱼暗牌库物理 ID 泄露到视角 JSON
  const v8 = structuredClone(baseShark);
  v8.shark.leakedDeckCard = s.shark.deck[0].physicalId;
  assert.ok(checkViewPrivacy(s, baseOcto, v8).some((v) => v.code === 'VIEW_PRIVACY'));
});

test('applyCommand 无副作用校验：真实引擎通过，篡改输入 state/command 必拒', () => {
  const s0 = createGame(17);
  const cmdOk = { type: 'SETUP_SHARK_DEN', spaceId: 'cur-0' };
  const c1 = checkApplyCommandNoSideEffects(s0, cmdOk);
  assert.equal(c1.ok, true, JSON.stringify(c1.violations));

  const cmdBad = { type: 'SETUP_SHARK_DEN', spaceId: 'cur-1' };
  const c2 = checkApplyCommandNoSideEffects(s0, cmdBad);
  assert.equal(c2.ok, true, JSON.stringify(c2.violations));

  const badStateCheck = checkApplyCommandNoSideEffects(s0, cmdOk, {
    checkResultInvariants: false,
    applyFn: (st, c) => {
      st.turn = 99;
      return applyCommand(st, c);
    },
  });
  assert.equal(badStateCheck.ok, false);
  assert.ok(hasCode(badStateCheck, 'INPUT_STATE_MUTATED'));

  const badCmdCheck = checkApplyCommandNoSideEffects(s0, cmdOk, {
    checkResultInvariants: false,
    applyFn: (st, c) => {
      c.mutated = true;
      return applyCommand(st, c);
    },
  });
  assert.equal(badCmdCheck.ok, false);
  assert.ok(hasCode(badCmdCheck, 'INPUT_COMMAND_MUTATED'));
});

test('同 seed 重放一致性校验：真实轨迹通过，篡改终局必报 REPLAY_DRIFT', () => {
  const res = runFuzzGame(7, { maxSteps: 1200, checkSideEffects: true, verifyReplay: true });
  assert.equal(res.ok, true, JSON.stringify(res.failure));

  const tampered = structuredClone(res.finalState);
  tampered.rng = (tampered.rng ^ 1) >>> 0;
  const drift = checkReplayDeterminism(7, res.commands, tampered);
  assert.equal(drift.ok, false);
  assert.ok(hasCode(drift, 'REPLAY_DRIFT'));
});

test('固定 20 局随机对撞烟雾测试（seed 1..20）：0 崩溃、0 死锁、0 守恒违例、0 重放漂移', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const res = runFuzzGame(seed, { maxSteps: 1200, checkSideEffects: true, verifyReplay: true });
    assert.equal(res.ok, true, `seed ${seed} 失败：${JSON.stringify(res.failure)}`);
  }
});

test('中文白话战报导出：格式完整且绝不使用「棋盘」一词', () => {
  const res = runFuzzGame(1, { maxSteps: 1200, checkSideEffects: true, verifyReplay: true, recordTrace: true });
  assert.equal(res.ok, true);
  const report = formatBattleReport(res);
  assert.ok(report.includes('# 藻影追猎 · 随机对撞战报（Seed 1）'));
  assert.ok(report.includes('## 【开局布置】'));
  assert.ok(report.includes('## 【第 1 回合】'));
  assert.ok(report.includes('## 【终局复核统计】'));
  assert.ok(report.includes('守恒与重放校验'));
  assert.equal(report.includes('棋盘'), false, '战报不得包含「棋盘」字样，应统一使用「版图」');
});
