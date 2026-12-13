import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, getView } from '../engine/kelp-engine.js';
import { createInteraction } from './interaction.js';

function startTurn1(seed = 1, spaceId = 'cur-0') {
  let s = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', spaceId }).state;
  return applyCommand(s, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
}

test('S5-R12 契约：快速学习第 2 项通过 CONTINUE_LEARNING.requires.gain 完成全流程并进入 topdeck', () => {
  const app = createInteraction(startTurn1(1), 'octopus');
  const fastLearnTpl = app
    .view()
    .game.legalCommands.find((c) => c.type === 'OCTOPUS_PLAY_CARD' && c.cardUid === 'octopus-O1-5');
  assert.ok(fastLearnTpl, 'seed=1 开局手牌应含快速学习 octopus-O1-5');
  assert.equal(fastLearnTpl.requires?.target?.kind, 'learn-gains');

  app.beginCommandChoice(fastLearnTpl);
  const payZone = fastLearnTpl.requires.reveal.candidates[0].zoneId;
  app.updateCommandChoice('reveal', [payZone]);
  const payment = app
    .view()
    .selection.template.requires.learningPayments.find(
      (p) => p.reveal.length === 1 && p.reveal[0] === payZone
    );
  assert.ok(payment, '应匹配支付费用后的学习候选');
  const firstGain = payment.gains.find((g) => g.kind === 'card' && g.pile !== 'eat');
  assert.ok(firstGain, '应存在非进食的第 1 项学习牌堆候选');

  app.updateCommandChoice('target', { gains: [firstGain] });
  app.commitCommandChoice();
  app.confirm();

  const afterFirst = app.view();
  assert.equal(afterFirst.game.pendingLearning?.remaining, 1);
  const contTpl = afterFirst.game.legalCommands.find((c) => c.type === 'CONTINUE_LEARNING');
  assert.ok(contTpl, '第 1 项学习后应生成 CONTINUE_LEARNING 命令');
  assert.equal(contTpl.requires?.target, undefined, 'CONTINUE_LEARNING 候选位于 requires.gain 而非 requires.target');
  assert.equal(contTpl.requires?.gain?.kind, 'learn-gains');
  assert.ok((contTpl.requires?.gain?.legalGains?.length || 0) > 0);

  const secondGain = contTpl.requires.gain.legalGains.find((g) => g.kind === 'card' && g.pile !== 'eat')
    || contTpl.requires.gain.legalGains[0];
  app.beginCommandChoice(contTpl);
  app.updateCommandChoice('gain', secondGain);
  app.commitCommandChoice();
  app.confirm();

  const afterSecond = app.view();
  assert.equal(afterSecond.game.pendingLearning?.stage, 'topdeck', '学满 2 项后应进入置顶抉择阶段');
  const skipTopdeck = afterSecond.game.legalCommands.find(
    (c) => c.type === 'RESOLVE_LEARNING_TOPDECK' && c.skip
  );
  assert.ok(skipTopdeck);
  app.execute(skipTopdeck);

  const finished = app.view();
  assert.equal(finished.game.pendingLearning, undefined);
  assert.equal(finished.game.octopus.actionsRemaining, 1);
});

test('S5-R13 契约：南非鲍鱼 USE_FOOD_EFFECT 拒绝多项打包提交，须单步提交并经 CONTINUE_LEARNING 续学或结束', () => {
  const s = startTurn1(17);
  const abaloneBlock = s.blocks['blk-food-south-african-abalone'];
  assert.ok(abaloneBlock);
  s.reserve = s.reserve.filter((id) => id !== abaloneBlock.id);
  if (s.octopus.eatPileFoodId === abaloneBlock.id) s.octopus.eatPileFoodId = null;
  abaloneBlock.location = 'food-track';
  abaloneBlock.zoneId = null;
  s.foodTrack.push('south-african-abalone');

  // 引擎侧直接校验：一次传 2 项 gains 必须被拒绝
  const multiReject = applyCommand(s, {
    type: 'USE_FOOD_EFFECT',
    role: 'octopus',
    food: 'south-african-abalone',
    gains: [
      { kind: 'card', pile: 'move' },
      { kind: 'card', pile: 'hide' },
    ],
  });
  assert.ok(
    multiReject.events.some((e) => e.type === 'COMMAND_REJECTED' && /每步只能选择一项学习/.test(e.reason || e.message || '')),
    '多项一次提交必须被引擎拒绝'
  );

  // 交互层单步提交 1 项 -> 进入 optional pendingLearning -> 再学第 2 项 -> END_LEARNING 结束
  const app = createInteraction(s, 'octopus');
  const foodTpl = app
    .view()
    .game.legalCommands.find((c) => c.type === 'USE_FOOD_EFFECT' && c.food === 'south-african-abalone');
  assert.ok(foodTpl);
  assert.equal(foodTpl.requires?.target?.kind, 'learn-gains');

  const firstGain = foodTpl.requires.target.legalGains.find((g) => g.kind === 'card' && g.pile !== 'eat');
  assert.ok(firstGain);
  app.beginCommandChoice(foodTpl);
  app.updateCommandChoice('gains', [firstGain]);
  app.commitCommandChoice();
  app.confirm();

  const afterStep1 = app.view();
  assert.equal(afterStep1.game.pendingLearning?.optional, true);
  assert.equal(afterStep1.game.pendingLearning?.remaining, 2);

  const contTpl = afterStep1.game.legalCommands.find((c) => c.type === 'CONTINUE_LEARNING');
  assert.ok(contTpl);
  assert.equal(contTpl.requires?.gain?.kind, 'learn-gains');
  const secondGain = contTpl.requires.gain.legalGains.find((g) => g.kind === 'card' && g.pile !== 'eat');
  assert.ok(secondGain);

  app.beginCommandChoice(contTpl);
  app.updateCommandChoice('gain', secondGain);
  app.commitCommandChoice();
  app.confirm();

  const afterStep2 = app.view();
  assert.equal(afterStep2.game.pendingLearning?.optional, true);
  assert.equal(afterStep2.game.pendingLearning?.remaining, 1);
  const endCmd = afterStep2.game.legalCommands.find((c) => c.type === 'END_LEARNING');
  assert.ok(endCmd);
  app.execute(endCmd);
  assert.equal(app.view().game.pendingLearning, undefined);

  // 验证 0 项跳过路径也可正常执行
  const appSkip = createInteraction(s, 'octopus');
  const skipTpl = appSkip
    .view()
    .game.legalCommands.find((c) => c.type === 'USE_FOOD_EFFECT' && c.food === 'south-african-abalone');
  appSkip.beginCommandChoice(skipTpl);
  appSkip.updateCommandChoice('gains', []);
  appSkip.commitCommandChoice();
  appSkip.confirm();
  assert.equal(appSkip.view().game.pendingLearning, undefined);
  assert.ok(appSkip.view().game.octopus.usedFoodEffects.includes('south-african-abalone'));
});
