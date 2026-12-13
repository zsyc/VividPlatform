import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, getView } from './kelp-engine.js';
import { CARD_CATALOG } from './card-catalog.js';
import { checkStateInvariants } from './invariants.js';
import {
  listDebugFixtures,
  resolveDebugFixtureId,
  buildDebugFixture,
} from './debug-fixtures.js';

const EXPECTED_EDGE_IDS = [
  'fresh-setup',
  'trap-keen-prompt',
  'empty-market-energy',
  'confrontation-duel',
  'confrontation-last-pair',
  'fraud-prompt',
  'shuffle-dual-role',
  'octopus-learn-eat-hidden',
  'shark-no-strike-hopeless-brink',
  'shark-vigilant-store-energy',
  'shark-swift-two-segments',
  'shark-growth-reroll-window',
];
const EXPECTED_SHARK_IDS = CARD_CATALOG.filter((c) => c.faction === 'shark').map((c) => `card-${c.physicalId}`);

test('目录列表包含精确 12 个边界场景与 23 张实体鲨鱼牌场景（共 35 项）', () => {
  const list = listDebugFixtures();
  assert.equal(list.length, 35);
  const edgeIds = list.filter((f) => f.group === 'edge').map((f) => f.id);
  const sharkIds = list.filter((f) => f.group === 'shark-card').map((f) => f.id);
  assert.deepEqual(edgeIds.sort(), [...EXPECTED_EDGE_IDS].sort());
  assert.deepEqual(sharkIds.sort(), [...EXPECTED_SHARK_IDS].sort());
  assert.equal(resolveDebugFixtureId('trap-keen-prompt'), 'trap-keen-prompt');
  assert.equal(resolveDebugFixtureId('unknown-fixture'), null);
  assert.equal(resolveDebugFixtureId(123), null);
});

test('全部 35 项夹具在多个 uint32 seed 下均通过状态守恒、历史清空与确定性重构', () => {
  const list = listDebugFixtures();
  for (const seed of [1, 17, 42]) {
    for (const entry of list) {
      const a = buildDebugFixture(entry.id, seed);
      const b = buildDebugFixture(entry.id, seed);
      assert.deepEqual(a, b, `${entry.id} (seed=${seed}) 须完全确定性`);
      assert.equal(a.history.length, 0, `${entry.id} 初始 delta history 应为空`);
      const inv = checkStateInvariants(a);
      assert.equal(inv.ok, true, `${entry.id} (seed=${seed}) 守恒失败: ${JSON.stringify(inv.violations)}`);
    }
  }
});

test('全部 23 张实体鲨鱼牌夹具在多个 seed 下均暴露可执行目标牌命令且执行后守恒', () => {
  const sharkFixtures = listDebugFixtures().filter((f) => f.group === 'shark-card');
  assert.equal(sharkFixtures.length, 23);
  for (const seed of [1, 17, 42]) {
    for (const f of sharkFixtures) {
      const state = buildDebugFixture(f.id, seed);
      const cmds = getView(state, 'shark').legalCommands;
      const match = cmds.find(
        (c) => c.cardId === f.physicalId || c.swiftCardId === f.physicalId || c.marketCardId === f.physicalId,
      );
      assert.ok(match, `${f.id} (seed=${seed}) 未找到对应可执行命令`);
      const res = applyCommand(state, match);
      assert.ok(!res.events.some((e) => e.type === 'COMMAND_REJECTED'), `${f.id} 命令被拒: ${res.events[0]?.reason}`);
      const postInv = checkStateInvariants(res.state);
      assert.equal(postInv.ok, true, `${f.id} 执行后守恒失败: ${JSON.stringify(postInv.violations)}`);
    }
  }
});

test('边界场景：fresh-setup、trap-keen-prompt 与 empty-market-energy', () => {
  const fresh = buildDebugFixture('fresh-setup', 17);
  assert.equal(fresh.phase, 'setup');
  assert.equal(fresh.turn, 0);
  assert.ok(getView(fresh, 'octopus').legalCommands.some((c) => c.type === 'SETUP_SHARK_DEN'));
  assert.ok(getView(fresh, 'shark').legalCommands.some((c) => c.type === 'SETUP_AUTO_PLACE_BLOCKS'));

  const trap = buildDebugFixture('trap-keen-prompt', 17);
  assert.equal(trap.phase, 'trap');
  assert.deepEqual(getView(trap, 'shark').decisionRoles, ['shark']);
  assert.ok(getView(trap, 'shark').legalCommands.some((c) => c.type === 'SHARK_OBSERVANT'));
  const skipCmd = getView(trap, 'shark').legalCommands.find((c) => c.type === 'SHARK_SKIP_OBSERVANT');
  assert.ok(skipCmd);
  assert.equal(getView(trap, 'octopus').legalCommands.filter((c) => c.type === 'RESOLVE_TRAP').length, 0);
  const afterSkip = applyCommand(trap, skipCmd).state;
  assert.deepEqual(getView(afterSkip, 'octopus').decisionRoles, ['octopus']);
  const trapCmd = getView(afterSkip, 'octopus').legalCommands.find((c) => c.type === 'RESOLVE_TRAP');
  assert.ok(trapCmd);

  const empty = buildDebugFixture('empty-market-energy', 17);
  assert.equal(empty.shark.market.length, 0);
  assert.equal(empty.shark.storedEnergy.length, 3);
  const endEnergy = getView(empty, 'shark').legalCommands.find((c) => c.type === 'END_SHARK_ENERGY');
  assert.ok(endEnergy);
  const afterEmpty = applyCommand(empty, endEnergy).state;
  assert.equal(afterEmpty.phase, 'octopus');
  assert.equal(afterEmpty.shark.storedEnergy.length, 0);
  assert.equal(afterEmpty.shark.hunger.length, 0);
});

test('边界场景：confrontation-duel、confrontation-last-pair、fraud-prompt 与 shuffle-dual-role', () => {
  const duel = buildDebugFixture('confrontation-duel', 17);
  assert.equal(duel.phase, 'confrontation');
  assert.deepEqual(getView(duel, 'shark').decisionRoles.sort(), ['octopus', 'shark']);
  assert.ok(getView(duel, 'octopus').legalCommands.some((c) => c.type === 'CONFRONTATION_CHOICE'));
  assert.ok(getView(duel, 'shark').legalCommands.some((c) => c.type === 'CONFRONTATION_CHOICE'));

  const lastPair = buildDebugFixture('confrontation-last-pair', 17);
  assert.ok(!getView(lastPair, 'shark').legalCommands.some((c) => c.type === 'SHARK_HOSTILE'));
  const rejHostile = applyCommand(lastPair, { type: 'SHARK_HOSTILE', role: 'shark', cardId: 'shark-S3-3' });
  assert.ok(rejHostile.events.some((e) => e.type === 'COMMAND_REJECTED'));
  const strikeCmd = getView(lastPair, 'shark').legalCommands.find((c) => c.type === 'STRIKE');
  assert.ok(strikeCmd);
  const placed = applyCommand(lastPair, strikeCmd).state;
  const closed = applyCommand(placed, getView(placed, 'shark').legalCommands.find((c) => c.type === 'END_ACTION_PLACEMENT')).state;
  const won = applyCommand(closed, getView(closed, 'shark').legalCommands.find((c) => c.type === 'REVEAL_ACTION'));
  assert.equal(won.state.phase, 'gameover');
  assert.equal(won.state.winner, 'shark');
  assert.equal(won.state.confrontation.lastResult.autoMatched, true);

  const fraud = buildDebugFixture('fraud-prompt', 17);
  assert.ok(getView(fraud, 'shark').legalCommands.some((c) => c.type === 'SHARK_FRAUD'));
  assert.ok(getView(fraud, 'shark').legalCommands.some((c) => c.type === 'SHARK_SKIP_FRAUD'));
  const fraudRes = applyCommand(fraud, getView(fraud, 'shark').legalCommands.find((c) => c.type === 'SHARK_FRAUD'));
  assert.equal(fraudRes.state.pendingFraud, null);

  const shuf = buildDebugFixture('shuffle-dual-role', 17);
  const drawCmd = getView(shuf, 'octopus').legalCommands.find((c) => c.type === 'SHUFFLE_DRAW');
  assert.ok(drawCmd);
  const drawn = applyCommand(shuf, drawCmd).state;
  assert.deepEqual(getView(drawn, 'shark').decisionRoles, ['shark']);
  const placeCmd = getView(drawn, 'shark').legalCommands.find((c) => c.type === 'SHUFFLE_PLACE');
  assert.ok(placeCmd);
});

test('边界场景：octopus-learn-eat-hidden、hopeless-brink、vigilant、swift 与 reroll-window', () => {
  const octEat = buildDebugFixture('octopus-learn-eat-hidden', 17);
  assert.equal(getView(octEat, 'octopus').octopus.market.eat.top, null);
  const endOct = applyCommand(octEat, { type: 'END_OCTOPUS_TURN', role: 'octopus' }).state;
  assert.ok(getView(endOct, 'octopus').octopus.market.eat.top !== null);

  const brink = buildDebugFixture('shark-no-strike-hopeless-brink', 17);
  const buy = getView(brink, 'shark').legalCommands.find(
    (c) => c.type === 'SHARK_BUY_CARD' && c.marketCardId === 'shark-S3-1',
  );
  assert.ok(buy);
  const bought = applyCommand(brink, buy).state;
  const endBrink = getView(bought, 'shark').legalCommands.find(
    (c) => c.type === 'END_SHARK_ENERGY' && bought.shark.storedEnergy.some((d) => d.id === c.hungerDieId && d.color === 'strike'),
  );
  assert.ok(endBrink);
  const hopeless = applyCommand(bought, endBrink);
  assert.ok(hopeless.events.some((e) => e.type === 'NO_STRIKE_DIE_HOPELESS'));
  assert.equal(hopeless.state.phase, 'gameover');
  assert.equal(hopeless.state.winner, 'octopus');

  const vig = buildDebugFixture('shark-vigilant-store-energy', 17);
  const vigCmd = getView(vig, 'shark').legalCommands.find((c) => c.type === 'SHARK_VIGILANT_STORE_ENERGY');
  assert.ok(vigCmd);
  const afterVig = applyCommand(vig, vigCmd).state;
  assert.equal(afterVig.shark.storedEnergy.length, 1);

  const swift = buildDebugFixture('shark-swift-two-segments', 17);
  const swiftCmd = getView(swift, 'shark').legalCommands.find((c) => c.type === 'MOVE' && c.swiftCardId === 'shark-S2-4');
  assert.ok(swiftCmd);
  const afterSwift = applyCommand(swift, swiftCmd).state;
  assert.equal(afterSwift.pendingGrowth.length, 1);

  const reroll = buildDebugFixture('shark-growth-reroll-window', 17);
  assert.equal(getView(reroll, 'shark').shark.rerollsLeft, 2);
  const rrCmd = getView(reroll, 'shark').legalCommands.find((c) => c.type === 'REROLL');
  assert.ok(rrCmd);
  const moved = applyCommand(reroll, getView(reroll, 'shark').legalCommands.find((c) => c.type === 'MOVE')).state;
  assert.ok(!getView(moved, 'shark').legalCommands.some((c) => c.type === 'REROLL'));
});

test('Fail-closed：未知 fixtureId 与非法 seed 均抛出异常', () => {
  assert.throws(() => buildDebugFixture('nonexistent-fixture', 17));
  assert.throws(() => buildDebugFixture('', 17));
  for (const badSeed of [-1, 1.5, '17', NaN, Infinity, 0x100000000, null]) {
    assert.throws(() => buildDebugFixture('fresh-setup', badSeed));
  }
});
