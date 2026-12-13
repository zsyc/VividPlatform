import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, getView } from './kelp-engine.js';
import { checkStateInvariants } from './invariants.js';

function assertOkAndInvariant(state, cmd) {
  const res = applyCommand(state, cmd);
  assert.equal(
    res.events.some((e) => e.type === 'COMMAND_REJECTED'),
    false,
    `${cmd.type} 不应被拒：${JSON.stringify(res.events)}`,
  );
  const inv = checkStateInvariants(res.state);
  assert.equal(inv.ok, true, `${cmd.type} 后守恒/隐私失败：${JSON.stringify(inv.violations)}`);
  return res;
}

function assertRejectedNoMutation(state, cmd, reasonRe) {
  const before = structuredClone(state);
  const res = applyCommand(state, cmd);
  const rej = res.events.find((e) => e.type === 'COMMAND_REJECTED');
  assert.ok(rej, `非法命令必须被拒：${JSON.stringify(cmd)}`);
  if (reasonRe) assert.match(rej.reason || '', reasonRe);
  assert.deepEqual(res.state, before);
}

test('并行开局顺序 1：章鱼先选巢，鲨鱼逐格盲摆 9 枚后进入第 1 回合且全程零泄露', () => {
  let state = createGame(17);
  assert.equal(state.phase, 'setup');
  assert.equal(state.turn, 0);
  assert.deepEqual(getView(state, 'octopus').decisionRoles, ['octopus', 'shark']);
  assert.deepEqual(getView(state, 'shark').decisionRoles, ['octopus', 'shark']);
  assert.equal(checkStateInvariants(state).ok, true);

  // 未摆完/未选巢前不能提前抽牌或行动
  assertRejectedNoMutation(state, { type: 'OCTOPUS_DRAW', role: 'octopus' }, /开局布置/);

  // 章鱼先选巢
  state = assertOkAndInvariant(state, { type: 'SETUP_SHARK_DEN', spaceId: 'cur-4', role: 'octopus' }).state;
  assert.equal(state.phase, 'setup');
  assert.deepEqual(getView(state, 'shark').decisionRoles, ['shark']);
  assert.deepEqual(getView(state, 'octopus').legalCommands, []);
  assert.equal(getView(state, 'shark').pendingSetup.denChosen, true);
  assert.equal(getView(state, 'shark').pendingSetup.remainingBlocks, 9);

  // 重复选巢被拒
  assertRejectedNoMutation(state, { type: 'SETUP_SHARK_DEN', spaceId: 'cur-0', role: 'octopus' }, /已经选择过/);

  // 鲨鱼逐格盲摆 9 枚
  const order = ['center', 'kelp-n', 'kelp-e', 'kelp-s', 'kelp-w', 'rock-nw', 'rock-ne', 'rock-se', 'rock-sw'];
  for (let i = 0; i < order.length; i += 1) {
    const zoneId = order[i];
    const res = assertOkAndInvariant(state, { type: 'SETUP_PLACE_BLOCK', zoneId, role: 'shark' });
    state = res.state;
    const ev = res.events.find((e) => e.type === 'SETUP_BLOCK_PLACED');
    assert.ok(ev);
    for (const blockId of Object.keys(state.blocks)) {
      assert.equal(JSON.stringify(res.events).includes(blockId), false, `事件不应泄露 ${blockId}`);
    }
    if (i < order.length - 1) {
      assert.equal(state.phase, 'setup');
      assert.equal(getView(state, 'shark').pendingSetup.remainingBlocks, 8 - i);
      // 已占格拒绝再次盲摆
      assertRejectedNoMutation(state, { type: 'SETUP_PLACE_BLOCK', zoneId, role: 'shark' }, /已有方块/);
    }
  }

  assert.equal(state.phase, 'octopus');
  assert.equal(state.turn, 1);
  assert.equal(state.pendingSetup, null);
  assert.equal(state.shark.position.space, 4);
  assert.equal(state.octopus.actionsRemaining, 2);
});

test('并行开局顺序 2：鲨鱼先盲摆，章鱼后选巢后进入第 1 回合', () => {
  let state = createGame(42);
  state = assertOkAndInvariant(state, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  assert.equal(state.phase, 'setup');
  assert.deepEqual(getView(state, 'octopus').decisionRoles, ['octopus']);
  assert.deepEqual(getView(state, 'shark').legalCommands, []);
  assert.equal(getView(state, 'octopus').pendingSetup.denChosen, false);
  assert.equal(getView(state, 'octopus').pendingSetup.remainingBlocks, 0);

  // 已摆完后不能再次盲摆
  assertRejectedNoMutation(state, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }, /摆放完毕/);

  // 章鱼最后选巢，直接进入第 1 回合
  state = assertOkAndInvariant(state, { type: 'SETUP_SHARK_DEN', spaceId: 'cur-12', role: 'octopus' }).state;
  assert.equal(state.phase, 'octopus');
  assert.equal(state.turn, 1);
  assert.equal(state.shark.position.space, 12);
});

test('并行开局顺序 3：穿插操作、错角色拦截、历史归属正确与旧 graph-26 存档拒收', () => {
  let state = createGame(9);

  // 错角色拒绝
  assertRejectedNoMutation(state, { type: 'SETUP_SHARK_DEN', spaceId: 'cur-0', role: 'shark' }, /只有章鱼/);
  assertRejectedNoMutation(state, { type: 'SETUP_PLACE_BLOCK', zoneId: 'center', role: 'octopus' }, /只有鲨鱼/);
  assertRejectedNoMutation(state, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'octopus' }, /只有鲨鱼/);

  // 鲨鱼摆 2 枚 -> 章鱼选巢 -> 鲨鱼一键摆完剩余 7 枚
  state = assertOkAndInvariant(state, { type: 'SETUP_PLACE_BLOCK', zoneId: 'center', role: 'shark' }).state;
  state = assertOkAndInvariant(state, { type: 'SETUP_PLACE_BLOCK', zoneId: 'kelp-n', role: 'shark' }).state;
  state = assertOkAndInvariant(state, { type: 'SETUP_SHARK_DEN', spaceId: 'cur-8', role: 'octopus' }).state;
  assert.equal(state.phase, 'setup');
  state = assertOkAndInvariant(state, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;

  assert.equal(state.phase, 'octopus');
  assert.equal(state.turn, 1);
  assert.deepEqual(state.history.map((h) => h.role), ['shark', 'shark', 'octopus', 'shark']);

  // 旧版 graph-26 存档明确拒收
  const old = structuredClone(state);
  old.version = 'kelp-day-v15-graph-26-blind-review';
  assert.throws(() => getView(old, 'octopus'), /旧版/);
  assertRejectedNoMutation(old, { type: 'END_OCTOPUS_TURN', role: 'octopus' }, /旧版/);
});
