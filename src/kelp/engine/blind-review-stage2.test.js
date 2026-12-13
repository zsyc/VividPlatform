import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, getView, PUBLIC_COMMAND_TYPES } from './kelp-engine.js';
import { CARD_CATALOG } from './card-catalog.js';

function startTurn1(seed = 17, spaceId = 'cur-0') {
  let state = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', spaceId, role: 'octopus' }).state;
  state = applyCommand(state, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  return state;
}

function deepEq(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function commandOffered(commands, badCmd, viewerRole) {
  return commands.some((c) => {
    if (c.type !== badCmd.type) return false;
    const offeredRole = c.role ?? viewerRole;
    if (badCmd.role && offeredRole !== badCmd.role) return false;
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
    `非法指令不应出现在 ${viewerRole} legalCommands 中: ${JSON.stringify(badCmd)}`,
  );
  if ((badCmd.role === 'octopus' || badCmd.role === 'shark') && badCmd.role !== viewerRole) {
    assert.equal(
      commandOffered(getView(state, badCmd.role).legalCommands, badCmd, badCmd.role),
      false,
      `非法指令不应出现在 ${badCmd.role} legalCommands 中`,
    );
  }
  const res = applyCommand(state, badCmd);
  const rej = res.events.find((e) => e.type === 'COMMAND_REJECTED');
  assert.ok(rej, `直接传入 applyCommand 必须拒收: ${JSON.stringify(badCmd)} -> ${JSON.stringify(res.events)}`);
  if (reasonPattern) {
    assert.match(rej.reason || rej.message || '', reasonPattern);
  }
  assert.equal(JSON.stringify(state), before);
  assert.equal(JSON.stringify(res.state), before);
  assert.equal(res.state.rng, rngBefore);
  return res;
}

function assertLegalOk(state, cmd) {
  const res = applyCommand(state, cmd);
  assert.ok(!res.events.some((e) => e.type === 'COMMAND_REJECTED'), `合法命令被拒: ${JSON.stringify(res.events)}`);
  return res;
}

function takeRealSharkCard(state, physicalId) {
  for (const pile of [state.shark.market, state.shark.deck]) {
    const idx = pile.findIndex((c) => c.physicalId === physicalId);
    if (idx >= 0) return pile.splice(idx, 1)[0];
  }
  throw new Error(`找不到鲨鱼卡: ${physicalId}`);
}

function giveOctopusCard(state, physicalId) {
  const existing = state.octopus.hand.find((c) => c.physicalId === physicalId);
  if (existing) return existing;
  for (const pile of [state.octopus.draw, ...Object.values(state.octopus.market)]) {
    const idx = pile.findIndex((c) => c.physicalId === physicalId);
    if (idx >= 0) {
      const card = pile.splice(idx, 1)[0];
      state.octopus.hand.push(card);
      return card;
    }
  }
  throw new Error(`找不到章鱼卡: ${physicalId}`);
}

function relocateBlock(state, blockId, zoneId, visibility) {
  const target = state.zones.find((z) => z.id === zoneId);
  const block = state.blocks[blockId];
  const oldZone = block.zoneId ? state.zones.find((z) => z.id === block.zoneId) : null;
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
  block.zoneId = zoneId;
  block.location = 'zone';
  target.blockId = blockId;
  if (visibility) block.visibility = visibility;
}

function takeDie(state, color, value) {
  const idx = state.shark.bag.findIndex((d) => d.color === color);
  assert.ok(idx >= 0);
  const die = state.shark.bag.splice(idx, 1)[0];
  if (value !== undefined) die.value = value;
  return die;
}

/* =================== Stage 2A Rulings =================== */

test('Stage2A A-1：开局由章鱼在 4 个巢穴中选择鲨鱼初始位置；鲨鱼/非巢穴/跳过开局均双层拒绝', () => {
  const init = createGame(17);
  assert.equal(init.phase, 'setup');
  assert.equal(init.activeRole, 'octopus');
  assert.equal(init.turn, 0);
  assert.equal(init.shark.position.space, null);

  const octCmds = getView(init, 'octopus').legalCommands;
  assert.deepEqual(octCmds.map((c) => c.spaceId).sort(), ['cur-0', 'cur-12', 'cur-4', 'cur-8']);
  assert.equal(getView(init, 'shark').legalCommands.some((c) => c.type === 'SETUP_AUTO_PLACE_BLOCKS'), true);

  assertDualRejected(init, 'shark', { type: 'SETUP_SHARK_DEN', spaceId: 'cur-0', role: 'shark' }, /只有章鱼/);
  assertDualRejected(init, 'octopus', { type: 'SETUP_SHARK_DEN', spaceId: 'cur-1', role: 'octopus' }, /巢穴/);
  assertDualRejected(init, 'octopus', { type: 'OCTOPUS_DRAW', role: 'octopus' }, /开局布置/);

  const afterDen = assertLegalOk(init, { type: 'SETUP_SHARK_DEN', spaceId: 'cur-8', role: 'octopus' }).state;
  assert.equal(afterDen.phase, 'setup');
  assert.equal(afterDen.shark.position.space, 8);
  assert.equal(afterDen.shark.position.facing, 'center');

  const after = assertLegalOk(afterDen, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  assert.equal(after.phase, 'octopus');
  assert.equal(after.activeRole, 'octopus');
  assert.equal(after.turn, 1);
  assert.equal(after.octopus.actionsRemaining, 2);
});

test('Stage2A B1-1：Agile 180° 掉头后在 2 度水流格严格禁行原前进方向出口', () => {
  let s = startTurn1(17, 'cur-0');
  s.phase = 'shark-move';
  s.activeRole = 'shark';
  const enterCur1 = getView(s, 'shark').legalCommands.find((c) => c.type === 'MOVE' && c.destination === 'cur-1');
  assert.ok(enterCur1);
  s = assertLegalOk(s, enterCur1).state;

  const agile = takeRealSharkCard(s, 'shark-S3-1');
  s.shark.cards.push(agile);
  s.phase = 'shark-move';
  s.activeRole = 'shark';

  const forwardMoves = getView(s, 'shark').legalCommands.filter((c) => c.type === 'MOVE');
  assert.ok(forwardMoves.some((m) => m.destination === 'cur-2'), '正常朝向应允许向前进入 cur-2');
  assert.ok(!forwardMoves.some((m) => m.destination === 'cur-0'), '正常朝向禁止向后返回 cur-0');

  const rev = assertLegalOk(s, { type: 'SHARK_AGILE', cardId: agile.id, role: 'shark' }).state;
  assert.equal(rev.shark.position.reversed, true);
  const revMoves = getView(rev, 'shark').legalCommands.filter((c) => c.type === 'MOVE');
  assert.ok(revMoves.some((m) => m.destination === 'cur-0'), '掉头后允许沿原入向返回 cur-0');
  assert.ok(!revMoves.some((m) => m.destination === 'cur-2'), '掉头后禁止继续驶向原前进出口 cur-2');

  const forgedForward = forwardMoves.find((m) => m.destination === 'cur-2');
  assertDualRejected(rev, 'shark', { type: 'MOVE', path: forgedForward.path, destination: 'cur-2' }, /不合法/);
});

test('Stage2A B1-2：PLACE_CURRENT 禁止将蓝色水流骰放到鲨鱼当前所占的水流格', () => {
  const s = startTurn1(17, 'cur-4');
  s.phase = 'shark-move';
  s.activeRole = 'shark';
  const currentDie = takeDie(s, 'current', 3);
  s.shark.pool = [currentDie];

  assertDualRejected(s, 'shark', { type: 'PLACE_CURRENT', dieId: currentDie.id, spaceId: 'cur-4' });
  assert.ok(!getView(s, 'shark').options.currentPlacements.some((p) => p.spaceId === 'cur-4'));
  const ok = assertLegalOk(s, { type: 'PLACE_CURRENT', dieId: currentDie.id, spaceId: 'cur-0' });
  assert.equal(ok.state.currentSpaces[0].value, 3);
});

test('Stage2A B2-1：6/7 饥饿时Secrets对峙异色逃脱立即放第 7 颗饥饿骰并判终局，跳过生存策略', () => {
  const s = startTurn1(17, 'cur-0');
  s.shark.hunger = Array.from({ length: 6 }, (_, i) => ({ id: `h-${i}`, color: 'strike', value: i + 1 }));
  s.phase = 'shark-actions';
  s.activeRole = 'shark';
  s.shark.position = { space: 2, facing: 'cw', incoming: null };
  const strike = takeDie(s, 'strike', 6);
  s.shark.pool = [strike];
  relocateBlock(s, 'blk-octopus', 'kelp-n', 'hidden');

  let cur = assertLegalOk(s, { type: 'STRIKE', dieId: strike.id, zoneId: 'kelp-n' }).state;
  cur = assertLegalOk(cur, { type: 'END_ACTION_PLACEMENT' }).state;
  cur = assertLegalOk(cur, { type: 'REVEAL_ACTION', dieId: strike.id, zoneId: 'kelp-n' }).state;
  assert.equal(cur.phase, 'confrontation');

  cur = assertLegalOk(cur, { type: 'CONFRONTATION_CHOICE', role: 'octopus', color: 'yellow' }).state;
  const endRes = assertLegalOk(cur, { type: 'CONFRONTATION_CHOICE', role: 'shark', color: 'red' });
  assert.equal(endRes.state.phase, 'gameover');
  assert.equal(endRes.state.winner, 'octopus');
  assert.equal(endRes.state.endReason, 'exhausted');
  assert.equal(endRes.state.shark.hunger.length, 7);
  assert.deepEqual(getView(endRes.state, 'octopus').legalCommands, []);
  assertDualRejected(endRes.state, 'octopus', { type: 'CONFRONTATION_SKIP_STRATEGY', role: 'octopus' }, /已结束/);
});

test('Stage2A B2-2：待使用区 available 的 daring（含红骰图标）不能豁免无红骰绝境判负', () => {
  const s = startTurn1(17, 'cur-0');
  s.phase = 'shark-actions';
  s.activeRole = 'shark';
  s.shark.hunger = Array.from({ length: 6 }, (_, i) => ({ id: `h-${i}`, color: 'current', value: 1 }));
  const daring = takeRealSharkCard(s, 'shark-S1-3');
  assert.ok(daring.dice.includes('strike'));
  daring.available = true;
  daring.used = false;
  s.shark.cards = [daring];
  // 清除非 supply 的一切红骰，market/deck 为空
  s.shark.bag = s.shark.bag.filter((d) => d.color !== 'strike');
  s.shark.pool = [];
  s.shark.storedEnergy = [];
  s.shark.market = [];
  s.shark.deck = [];
  s.shark.marketDataComplete = false;
  // 即便 supply 有红骰，B6-1 + B2-2 下 available daring 也不能当作无饥饿获红骰路径
  assert.ok(s.shark.supply.some((d) => d.color === 'strike'));

  const res = assertLegalOk(s, { type: 'END_SHARK_TURN', role: 'shark' });
  assert.equal(res.state.phase, 'gameover');
  assert.equal(res.state.winner, 'octopus');
  assert.equal(res.state.endReason, 'exhausted');
  assert.ok(res.events.some((e) => e.type === 'NO_STRIKE_DIE_HOPELESS'));
});

test('Stage2A B3-1 & A-4①：成长板重掷仅限 shark-move 且 drawWindow 为 true，放置或移动后双层拒绝', () => {
  const s = startTurn1(17, 'cur-0');
  s.phase = 'shark-move';
  s.activeRole = 'shark';
  s.shark.growth[0].active = true;
  s.shark.drawWindow = true;
  const cDie = takeDie(s, 'current', 1);
  s.shark.pool = [cDie];
  assert.ok(getView(s, 'shark').legalCommands.some((c) => c.type === 'REROLL'));

  const afterPlace = assertLegalOk(s, { type: 'PLACE_CURRENT', dieId: cDie.id, spaceId: 'cur-1' }).state;
  assert.equal(afterPlace.shark.drawWindow, false);
  assertDualRejected(afterPlace, 'shark', { type: 'REROLL', dieIds: [cDie.id] }, /重掷窗口/);

  const inActions = structuredClone(s);
  inActions.phase = 'shark-actions';
  assertDualRejected(inActions, 'shark', { type: 'REROLL', dieIds: [cDie.id] }, /重掷窗口/);
});

test('Stage2A B3-2 & B5-2：buildLegalCommands 过滤不可打出的 eat/swap/reveal-trap/hide/shuffle 死牌', () => {
  const s = startTurn1(17, 'cur-0');
  for (const z of s.zones) s.blocks[z.blockId].visibility = 'revealed';

  const swap = giveOctopusCard(s, 'octopus-O1-3'); // cost 1 swap
  const hide2 = giveOctopusCard(s, 'octopus-O1-2'); // cost 0 hide 2
  const trapCard = giveOctopusCard(s, 'octopus-O3-1'); // cost 0 reveal-trap
  const shuf = giveOctopusCard(s, 'octopus-O1-1'); // cost 2 shuffle
  const snail = giveOctopusCard(s, 'octopus-O3-6'); // eat (need adjacent food)

  const cmds = getView(s, 'octopus').legalCommands.filter((c) => c.type === 'OCTOPUS_PLAY_CARD').map((c) => c.cardUid);
  assert.ok(!cmds.includes(swap.uid), '无隐藏块时 1 费 swap 不可出现在合法命令');
  assert.ok(!cmds.includes(trapCard.uid), '无隐藏陷阱时 O3-1 不可出现在合法命令');
  assert.ok(!cmds.includes(shuf.uid), '无隐藏块时 O1-1 不可出现在合法命令');
  assert.ok(!cmds.includes(snail.uid), '无正交相邻同名食物时 eat 卡不可出现在合法命令');
  assert.ok(cmds.includes(hide2.uid), '全明置时 0 费隐蔽伪装应可打出');
});

test('Stage2A B3-3：≥1 费学习牌顶层 requires.target.legalGains 包含付费用后新揭示交换区并校验 Learn 2 可完成性', () => {
  const s = startTurn1(17, 'cur-0');
  for (const z of s.zones) s.blocks[z.blockId].visibility = 'hidden';
  // 只留 1 张 move 牌 + eat 牌库与非食物备用块，强制依赖付费翻开非章鱼非食物区作为交换目标
  s.octopus.market.move = s.octopus.market.move.slice(0, 1);
  s.octopus.market.hide = [];
  s.octopus.market.learn = [];
  const tpl = getView(s, 'octopus').legalCommands.find((c) => c.type === 'OCTOPUS_PLAY_CARD' && c.cardUid === 'octopus-O1-5');
  assert.ok(tpl);
  assert.ok(tpl.requires.target.legalGains.some((g) => Boolean(g.exchangeZoneId)), '顶层 target.legalGains 必须反映支付翻块后可得交换区');
  assert.ok(tpl.requires.target.exchangeZones.some((z) => z.requiresReveal === true));
});

test('Stage2A B4-1：陷阱阶段仅当持有可用敏锐时询问鲨鱼；已使用后直接交章鱼结算并拒绝敏锐', () => {
  const s = startTurn1(17, 'cur-0');
  s.phase = 'trap';
  s.activeRole = 'shark';
  s.pendingTrap = { type: 'hide-2', zoneId: 'kelp-n' };
  const obs = takeRealSharkCard(s, 'shark-S1-5');
  obs.available = true;
  obs.used = false;
  s.shark.cards = [obs];
  s.shark.supply = [];

  assert.deepEqual(getView(s, 'shark').decisionRoles, ['shark']);
  assertDualRejected(s, 'octopus', { type: 'RESOLVE_TRAP', role: 'octopus', choice: { zoneIds: [] } }, /Observant/);
  assert.ok(getView(s, 'shark').legalCommands.some((c) => c.type === 'SHARK_OBSERVANT'));

  const usedObs = structuredClone(s);
  usedObs.shark.cards[0].used = true;
  assert.deepEqual(getView(usedObs, 'shark').decisionRoles, ['octopus']);
  assertDualRejected(usedObs, 'shark', { type: 'SHARK_OBSERVANT', role: 'shark', cardId: obs.id }, /不能使用 Observant/);
  assertDualRejected(usedObs, 'shark', { type: 'SHARK_SKIP_OBSERVANT', role: 'shark' }, /不能跳过 Observant/);
});

test('Stage2A B4-2：hide-2 陷阱拒绝重复 zoneIds 与非数组畸形 zoneIds 参数', () => {
  const s = startTurn1(17, 'cur-0');
  s.phase = 'trap';
  s.activeRole = 'shark';
  s.pendingTrap = { type: 'hide-2', zoneId: 'kelp-n' };
  s.blocks[s.zones.find((z) => z.id === 'center').blockId].visibility = 'revealed';

  assertDualRejected(s, 'octopus', { type: 'RESOLVE_TRAP', role: 'octopus', choice: { zoneIds: ['center', 'center'] } }, /不能重复/);
  assertDualRejected(s, 'octopus', { type: 'RESOLVE_TRAP', role: 'octopus', choice: { zoneIds: 'center' } }, /数组/);
  assertLegalOk(s, { type: 'RESOLVE_TRAP', role: 'octopus', choice: { zoneIds: ['center'] } });
});

test('Stage2A B4-3：多骰先后揭示期间若前序位移导致搜索目标已明置或打击目标不再合法，REVEAL_ACTION 退回骰袋', () => {
  const s = startTurn1(17, 'cur-0');
  s.phase = 'shark-actions';
  s.activeRole = 'shark';
  s.shark.position = { space: 2, facing: 'cw', incoming: null };
  const yellow = takeDie(s, 'search', 6);
  const red = takeDie(s, 'strike', 6);
  s.shark.pool = [yellow, red];
  relocateBlock(s, 'blk-octopus', 'center', 'hidden');
  const shellId = Object.keys(s.blocks).find((id) => s.blocks[id].type === 'shell');
  relocateBlock(s, shellId, 'kelp-n', 'hidden');

  let cur = assertLegalOk(s, { type: 'SEARCH', dieId: yellow.id, zoneId: 'center' }).state;
  cur = assertLegalOk(cur, { type: 'STRIKE', dieId: red.id, zoneId: 'kelp-n' }).state;
  cur = assertLegalOk(cur, { type: 'END_ACTION_PLACEMENT' }).state;
  // 手动模拟前序后续效果把 center 已变成 revealed、kelp-n 也已变成 revealed 的普通贝壳
  cur.blocks[cur.zones.find((z) => z.id === 'center').blockId].visibility = 'revealed';
  cur.blocks[cur.zones.find((z) => z.id === 'kelp-n').blockId].visibility = 'revealed';

  const r1 = assertLegalOk(cur, { type: 'REVEAL_ACTION', dieId: yellow.id, zoneId: 'center' });
  assert.ok(r1.events.some((e) => e.type === 'ACTION_DIE_RETURNED' && e.dieId === yellow.id));
  assert.ok(r1.state.shark.bag.some((d) => d.id === yellow.id));
  // resumeStagedActions 或下一次 REVEAL_ACTION 也确保不会对已揭示非章鱼执行打击
  if (r1.state.phase === 'shark-reveal') {
    const r2 = assertLegalOk(r1.state, { type: 'REVEAL_ACTION', dieId: red.id, zoneId: 'kelp-n' });
    assert.ok(r2.events.some((e) => e.type === 'ACTION_DIE_RETURNED' && e.dieId === red.id));
    assert.equal(r2.state.shark.hunger.length, 0);
  } else {
    assert.ok(r1.events.some((e) => e.type === 'ACTION_DIE_RETURNED' && e.dieId === red.id));
    assert.equal(r1.state.shark.hunger.length, 0);
  }
});

test('Stage2A A-2②：红色生存策略与移动巢穴陷阱的可用空巢穴候选均排除鲨鱼当前所在巢穴', () => {
  const s = startTurn1(17, 'cur-0');
  s.phase = 'confrontation-strategy';
  s.activeRole = 'octopus';
  s.confrontation = {
    active: false,
    chosen: {},
    remaining: { octopus: ['yellow', 'turquoise'], shark: ['yellow', 'red'] },
    pendingStrategy: { color: 'red', stage: 'choose' },
    lastResult: { winner: 'octopus' },
    die: { id: 'strike-x', color: 'strike', value: 4 },
  };
  const viewDens = getView(s, 'octopus').legalCommands.filter((c) => c.type === 'CONFRONTATION_STRATEGY').map((c) => c.spaceId);
  assert.deepEqual(viewDens.sort(), ['cur-12', 'cur-4', 'cur-8']);
  assertDualRejected(s, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus', spaceId: 'cur-0' }, /巢穴/);

  // 即使其他 3 个巢穴全被水流占住，仍只允许从其余 3 巢移除水流并移动，不得选原站立巢穴 cur-0
  for (const idx of [4, 8, 12]) {
    s.currentSpaces[idx].value = 1;
    s.currentSpaces[idx].die = { id: `occ-${idx}`, color: 'current', value: 1 };
  }
  assertDualRejected(s, 'octopus', { type: 'CONFRONTATION_STRATEGY', role: 'octopus', spaceId: 'cur-0' }, /巢穴/);
  assertLegalOk(s, { type: 'CONFRONTATION_STRATEGY', role: 'octopus', spaceId: 'cur-4' });

  // 陷阱 move-shark-to-den 同样排除当前巢穴
  const sTrap = startTurn1(17, 'cur-8');
  sTrap.phase = 'trap';
  sTrap.activeRole = 'shark';
  sTrap.pendingTrap = { type: 'move-shark-to-den', zoneId: 'kelp-n' };
  assertDualRejected(sTrap, 'octopus', { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceId: 'cur-8' } }, /巢穴/);
  assertLegalOk(sTrap, { type: 'RESOLVE_TRAP', role: 'octopus', choice: { spaceId: 'cur-0' } });
});

test('Stage2A A-3：允许投机换牌（即使无其他买得起的牌），且换牌后不强制必须购买', () => {
  const s = startTurn1(17, 'cur-0');
  s.phase = 'shark-actions';
  s.activeRole = 'shark';
  const e1 = takeDie(s, 'current', 3);
  s.shark.storedEnergy = [e1];
  s.shark.pool = [];
  s.shark.market = [
    { id: 'exp-1', cardId: 'none', name: 'E1', cost: 6, dice: [], effect: { type: 'none' }, dataStatus: 'test' },
    { id: 'exp-2', cardId: 'none', name: 'E2', cost: 7, dice: [], effect: { type: 'none' }, dataStatus: 'test' },
  ];
  s.shark.deck = [{ id: 'rep-1', cardId: 'none', name: 'R1', cost: 8, dice: [], effect: { type: 'none' }, dataStatus: 'test' }];
  s.shark.marketDataComplete = true;

  const energy = assertLegalOk(s, { type: 'END_SHARK_TURN', role: 'shark' }).state;
  const refreshed = assertLegalOk(energy, { type: 'SHARK_REFRESH_CARD', marketCardId: 'exp-1', energyDieId: e1.id }).state;
  assert.equal(refreshed.shark.storedEnergy[0].value, 2);
  assert.equal(refreshed.shark.marketRefreshMustBuy, false);
  assert.ok(getView(refreshed, 'shark').legalCommands.some((c) => c.type === 'END_SHARK_ENERGY'));
  assertLegalOk(refreshed, { type: 'END_SHARK_ENERGY' });
});

test('Stage2A A-5①：多步学习禁止同次学习复用同一交换格，或立即把刚换出块放回版图', () => {
  const s = startTurn1(17, 'cur-0');
  const z1 = s.zones.find((z) => s.blocks[z.blockId].type === 'shell');
  const z2 = s.zones.find((z) => z.id !== z1.id && s.blocks[z.blockId].type === 'shell');
  s.blocks[z1.blockId].visibility = 'revealed';
  s.blocks[z2.blockId].visibility = 'revealed';

  const blockA = s.reserve.find((id) => s.blocks[id].type === 'shell');
  const blockB = s.reserve.find((id) => id !== blockA && s.blocks[id].type !== 'food');
  const step1 = assertLegalOk(s, {
    type: 'OCTOPUS_PLAY_CARD',
    cardUid: 'octopus-O1-5',
    reveal: [s.zones.find((z) => z.id !== z1.id && z.id !== z2.id && s.blocks[z.blockId].type === 'shell').id],
    target: { gains: [{ kind: 'block', blockId: blockA, exchangeZoneId: z1.id }] },
  }).state;

  const cont = getView(step1, 'octopus').legalCommands.find((c) => c.type === 'CONTINUE_LEARNING');
  assertDualRejected(step1, 'octopus', {
    type: 'CONTINUE_LEARNING',
    role: 'octopus',
    learningStep: cont.learningStep,
    gain: { kind: 'block', blockId: blockB, exchangeZoneId: z1.id },
  }, /同一/);

  assertDualRejected(step1, 'octopus', {
    type: 'CONTINUE_LEARNING',
    role: 'octopus',
    learningStep: cont.learningStep,
    gain: { kind: 'block', blockId: z1.blockId, exchangeZoneId: z2.id },
  }, /刚换出/);

  const step2 = assertLegalOk(step1, {
    type: 'CONTINUE_LEARNING',
    role: 'octopus',
    learningStep: cont.learningStep,
    gain: { kind: 'block', blockId: blockB, exchangeZoneId: z2.id },
  }).state;
  assert.equal(step2.pendingLearning, null);
});

test('Stage2A A-6：PUBLIC_COMMAND_TYPES 包含补齐的 6 个学习/混洗命令及阶段 2 新增命令', () => {
  for (const type of [
    'CONTINUE_LEARNING', 'END_LEARNING', 'RESOLVE_LEARNING_TOPDECK', 'RESOLVE_CARD_EFFECT',
    'SHUFFLE_DRAW', 'SHUFFLE_PLACE',
    'SETUP_SHARK_DEN', 'SHARK_VIGILANT_STORE_ENERGY', 'SHARK_FRAUD', 'SHARK_SKIP_FRAUD', 'SHARK_HOSTILE',
  ]) {
    assert.ok(PUBLIC_COMMAND_TYPES.has(type), `${type} 应在 PUBLIC_COMMAND_TYPES 中`);
    const s = type === 'SETUP_SHARK_DEN' ? startTurn1(17) : createGame(17);
    const rej = applyCommand(s, { type });
    assert.equal(rej.events[0].commandType, type, `${type} 被拒时不退化为 null`);
  }
});

/* =================== Stage 2B Rulings =================== */

test('Stage2B B5-1 / 2B-1：O1-2 隐蔽伪装 与 O2-5 故作伎俩 名称已校准且全目录无字形待定', () => {
  const o12 = CARD_CATALOG.find((c) => c.physicalId === 'octopus-O1-2');
  const o25 = CARD_CATALOG.find((c) => c.physicalId === 'octopus-O2-5');
  assert.equal(o12.name, '隐蔽伪装');
  assert.equal(o25.name, '故作伎俩');
  for (const card of CARD_CATALOG) {
    assert.ok(!card.unknowns?.some((u) => u.field === 'name'), `${card.physicalId} 不应保留待确认名称`);
  }
});

test('Stage2B B6-1 & 2B-4：Adventure 留牌激活不再从供应获骰；供应不足时购牌与拿骰仅取 0..N 现存骰且 Hungry 袋空照常回收', () => {
  // B6-1 + 2B-4 Hungry available with empty bag & empty supply
  const s = startTurn1(17, 'cur-0');
  s.phase = 'shark-move';
  s.activeRole = 'shark';
  s.shark.drawWindow = true;
  const hungry = takeRealSharkCard(s, 'shark-S2-5');
  hungry.available = true;
  hungry.used = false;
  s.shark.cards = [hungry];
  s.shark.supply = [];
  s.shark.bag = [];
  s.currentSpaces[1].value = 2;
  s.currentSpaces[1].die = { id: 'board-cur-1', color: 'current', value: 2 };

  const res = assertLegalOk(s, { type: 'SHARK_HUNGRY', cardId: hungry.id, spaceId: 'cur-1', role: 'shark' });
  assert.equal(res.state.shark.cards[0].available, false);
  assert.equal(res.state.shark.cards[0].used, true);
  assert.ok(!res.events.some((e) => e.type === 'AVAILABLE_CARD_ACTIVATED'), 'B6-1 留牌激活不再从供应发骰');
  assert.equal(res.state.shark.pool.length, 1);
  assert.equal(res.state.shark.pool[0].id, 'board-cur-1');

  // 2B-4: 购买和冒险拿骰在部分颜色缺货时取 0..N 颗不报错
  const buyState = startTurn1(17, 'cur-0');
  buyState.phase = 'shark-energy';
  buyState.activeRole = 'shark';
  const card2Dice = takeRealSharkCard(buyState, 'shark-S2-4'); // dice: ['current', 'search'] cost 5
  buyState.shark.market = [card2Dice];
  buyState.shark.storedEnergy = [takeDie(buyState, 'current', 5)];
  buyState.shark.supply = buyState.shark.supply.filter((d) => d.color !== 'current'); // only search remains
  const bagBefore = buyState.shark.bag.length;
  const bought = assertLegalOk(buyState, { type: 'SHARK_BUY_CARD', marketCardId: card2Dice.id });
  assert.equal(bought.state.shark.bag.length, bagBefore + 1, '供应缺青留黄时仅获可得的 1 颗');
});

test('Stage2B B6-2：敌意由鲨鱼于回合内手动触发，不可用/已用/最后 1 对均双层拦截', () => {
  const s = startTurn1(17, 'cur-0');
  s.phase = 'shark-actions';
  s.activeRole = 'shark';
  const hostile = takeRealSharkCard(s, 'shark-S3-3');
  s.shark.cards = [hostile];
  assert.ok(getView(s, 'shark').legalCommands.some((c) => c.type === 'SHARK_HOSTILE' && c.cardId === hostile.id));

  const res = assertLegalOk(s, { type: 'SHARK_HOSTILE', cardId: hostile.id, role: 'shark' });
  assert.equal(res.state.confrontation.remaining.octopus.length, 2);
  assert.equal(res.state.confrontation.remaining.shark.length, 2);
  assert.equal(res.state.shark.cards[0].used, true);
  assert.ok(res.events.some((e) => e.type === 'HOSTILE_TRIGGERED'));
  assertDualRejected(res.state, 'shark', { type: 'SHARK_HOSTILE', cardId: hostile.id, role: 'shark' }, /不可用/);

  // 仅剩 1 对时拦截
  const lastPair = structuredClone(res.state);
  lastPair.shark.cards[0].used = false;
  lastPair.confrontation.remaining = { octopus: ['yellow'], shark: ['yellow'] };
  assertDualRejected(lastPair, 'shark', { type: 'SHARK_HOSTILE', cardId: hostile.id, role: 'shark' }, /最后 1 对/);
});

test('Stage2B B6-3：欺诈为可选询问窗口（仅非中央揭示章鱼触发），确认交换与跳过保留均完整覆盖', () => {
  const base = startTurn1(17, 'cur-0');
  base.phase = 'shark-actions';
  base.activeRole = 'shark';
  base.shark.position = { space: 2, facing: 'cw', incoming: null };
  const fraud = takeRealSharkCard(base, 'shark-S2-2');
  base.shark.cards = [fraud];
  relocateBlock(base, 'blk-octopus', 'kelp-n', 'hidden');
  const cBlock = base.blocks[base.zones.find((z) => z.id === 'center').blockId];
  assert.notEqual(cBlock.id, 'blk-octopus');

  const d1 = takeDie(base, 'search', 6);
  base.shark.pool = [d1];
  let cur = assertLegalOk(base, { type: 'SEARCH', dieId: d1.id, zoneId: 'kelp-n' }).state;
  cur = assertLegalOk(cur, { type: 'END_ACTION_PLACEMENT' }).state;
  const revRes = assertLegalOk(cur, { type: 'REVEAL_ACTION', dieId: d1.id, zoneId: 'kelp-n' });
  assert.equal(revRes.state.phase, 'fraud');
  assert.equal(revRes.state.pendingFraud.searchZoneId, 'kelp-n');
  assertDualRejected(revRes.state, 'shark', { type: 'END_SHARK_TURN', role: 'shark' }, /欺诈/);
  assert.deepEqual(getView(revRes.state, 'octopus').legalCommands, []);

  // 分支 A：放弃使用欺诈 -> 不交换且牌保持可用
  const skipped = assertLegalOk(revRes.state, { type: 'SHARK_SKIP_FRAUD', role: 'shark' });
  assert.equal(skipped.state.phase, 'shark-actions');
  assert.equal(skipped.state.blocks['blk-octopus'].zoneId, 'kelp-n');
  assert.equal(skipped.state.shark.cards[0].used, false);
  assert.ok(skipped.events.some((e) => e.type === 'FRAUD_SKIPPED'));

  // 分支 B：确认使用欺诈 -> 章鱼与中央交换且置 used
  const swapped = assertLegalOk(revRes.state, { type: 'SHARK_FRAUD', cardId: fraud.id, role: 'shark' });
  assert.equal(swapped.state.phase, 'shark-actions');
  assert.equal(swapped.state.blocks['blk-octopus'].zoneId, 'center');
  assert.equal(swapped.state.blocks[cBlock.id].zoneId, 'kelp-n');
  assert.equal(swapped.state.shark.cards[0].used, true);
});

test('Stage2B 2B-3：Vigilant 保存的骰子可在后续回合将骰移入储能区，同回合或购买/刷新后双层拒绝', () => {
  const s = startTurn1(17, 'cur-0');
  s.phase = 'shark-move';
  s.activeRole = 'shark';
  s.shark.drawWindow = true;
  const vig = takeRealSharkCard(s, 'shark-S1-2');
  const saved = takeDie(s, 'search', 5);
  s.shark.pool = [saved, takeDie(s, 'current', 2)];
  s.shark.cards = [vig];

  const afterSave = assertLegalOk(s, { type: 'SHARK_VIGILANT', cardId: vig.id, dieId: saved.id, role: 'shark' }).state;
  const actionsSameTurn = structuredClone(afterSave);
  actionsSameTurn.phase = 'shark-actions';
  actionsSameTurn.shark.pool = [];
  assertDualRejected(actionsSameTurn, 'shark', { type: 'SHARK_VIGILANT_STORE_ENERGY', cardId: vig.id, dieId: saved.id, role: 'shark' }, /没有可移入/);

  // 下一回合：shark-actions（无暂存骰）和 shark-energy（买/刷前）均可移入储能区
  const nextTurnEnergy = structuredClone(actionsSameTurn);
  nextTurnEnergy.turn = actionsSameTurn.turn + 2;
  nextTurnEnergy.phase = 'shark-energy';
  assert.ok(getView(nextTurnEnergy, 'shark').legalCommands.some((c) => c.type === 'SHARK_VIGILANT_STORE_ENERGY'));
  const stored = assertLegalOk(nextTurnEnergy, { type: 'SHARK_VIGILANT_STORE_ENERGY', cardId: vig.id, dieId: saved.id, role: 'shark' });
  assert.equal(stored.state.shark.storedEnergy.at(-1).id, saved.id);
  assert.equal(stored.state.shark.cards[0].savedDie, null);

  // 已开始购买后拒绝再从警惕移入储能
  const afterBuyState = structuredClone(nextTurnEnergy);
  afterBuyState.shark.energyPurchased = 1;
  assertDualRejected(afterBuyState, 'shark', { type: 'SHARK_VIGILANT_STORE_ENERGY', cardId: vig.id, dieId: saved.id, role: 'shark' }, /开始购买或刷新/);
});

test('Stage2A A-4②：0 颗储能骰时允许购买 0 费鲨鱼牌且不加饥饿、不触发 +5 加成，非 0 费拒收', () => {
  const s = startTurn1(17, 'cur-0');
  s.phase = 'shark-actions';
  s.activeRole = 'shark';
  s.shark.growth[1].active = true;
  s.shark.storedEnergy = [];
  s.shark.pool = [];
  s.shark.market = [
    { id: 'free-0', cardId: 'none', name: 'Free0', cost: 0, dice: ['current'], effect: { type: 'none' }, dataStatus: 'test' },
    { id: 'paid-1', cardId: 'none', name: 'Paid1', cost: 1, dice: ['current'], effect: { type: 'none' }, dataStatus: 'test' },
  ];
  const energy = assertLegalOk(s, { type: 'END_SHARK_TURN', role: 'shark' }).state;
  assert.equal(energy.shark.energyBonus, 0);
  assertDualRejected(energy, 'shark', { type: 'SHARK_BUY_CARD', marketCardId: 'paid-1' }, /没有储能骰/);
  const bought = assertLegalOk(energy, { type: 'SHARK_BUY_CARD', marketCardId: 'free-0' }).state;
  assert.equal(bought.shark.energySpent, 0);
  assert.equal(bought.shark.energyBonus, 0);
  const ended = assertLegalOk(bought, { type: 'END_SHARK_ENERGY' }).state;
  assert.equal(ended.shark.hunger.length, 0);
});

test('Stage2B B5-3：南非鲍鱼可选学习当后续可学项为 0 时不再生成 CONTINUE_LEARNING，仅保留 END_LEARNING', () => {
  const s = startTurn1(17, 'cur-0');
  const abaloneFood = s.blocks['blk-food-south-african-abalone'];
  s.reserve = s.reserve.filter((id) => id !== abaloneFood.id);
  if (s.octopus.eatPileFoodId === abaloneFood.id) s.octopus.eatPileFoodId = null;
  abaloneFood.location = 'food-track';
  s.foodTrack = ['south-african-abalone'];
  for (const pile of ['hide', 'learn', 'eat']) s.octopus.discard.push(...s.octopus.market[pile].splice(0));
  s.octopus.discard.push(...s.octopus.market.move.splice(1));
  for (const z of s.zones) s.blocks[z.blockId].visibility = 'hidden';

  const first = assertLegalOk(s, { type: 'USE_FOOD_EFFECT', food: 'south-african-abalone', gains: [{ kind: 'card', pile: 'move' }] }).state;
  assert.ok(first.pendingLearning);
  const legal = getView(first, 'octopus').legalCommands;
  assert.equal(legal.some((c) => c.type === 'CONTINUE_LEARNING'), false);
  assert.equal(legal.some((c) => c.type === 'END_LEARNING'), true);
  assertDualRejected(first, 'octopus', { type: 'CONTINUE_LEARNING', role: 'octopus', learningStep: first.pendingLearning.learningStep, gain: { kind: 'card', pile: 'move' } }, /为空|无效/);
  const done = assertLegalOk(first, { type: 'END_LEARNING', role: 'octopus' }).state;
  assert.equal(done.pendingLearning, null);
});

test('Stage2B B6-4 / 2B-2：Swift 跨中间空水流格两段各自递减且跨段不递减合法，单段非递减仍禁止', () => {
  const cross = startTurn1(17, 'cur-0');
  cross.phase = 'shark-move';
  cross.activeRole = 'shark';
  const swift = takeRealSharkCard(cross, 'shark-S2-4');
  cross.shark.cards = [swift];
  for (const [idx, val] of [[16, 2], [17, 3]]) {
    cross.currentSpaces[idx].value = val;
    cross.currentSpaces[idx].die = { id: `swift-d-${idx}`, color: 'current', value: val };
  }
  const route = getView(cross, 'shark').options.moveSteps.find((m) => m.swiftCardId === swift.id && m.skipped.length === 2 && m.skipped[0] === 'cur-16' && m.skipped[1] === 'cur-17');
  assert.ok(route, 'B6-4 / 2B-2 跨空水流格cur-4两段各自递减应生成完整路线');

  const same = startTurn1(17, 'cur-0');
  same.phase = 'shark-move';
  same.activeRole = 'shark';
  const swift2 = takeRealSharkCard(same, 'shark-S2-4');
  same.shark.cards = [swift2];
  for (const [idx, val] of [[1, 2], [2, 3]]) {
    same.currentSpaces[idx].value = val;
    same.currentSpaces[idx].die = { id: `same-d-${idx}`, color: 'current', value: val };
  }
  assert.ok(!getView(same, 'shark').options.moveSteps.some((m) => m.swiftCardId && m.skipped.includes('cur-1') && m.skipped.includes('cur-2')));
});
