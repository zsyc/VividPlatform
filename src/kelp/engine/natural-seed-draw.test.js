import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, getView } from './kelp-engine.js';

// 预览页用 ?seed= 复现自然局；这些用例把「哪个 seed 第 1 次抽骰抽到什么」钉住，
// 免得 RNG 调整后 scripts/e2e-natural.mjs 的假设静默失效。
function firstSharkDraw(seed) {
  let state = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', spaceId: 'cur-0' }).state;
  state = applyCommand(state, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  const legal = (role) => getView(state, role).legalCommands;
  for (let i = 0; i < 2; i += 1) {
    const discard = legal('octopus').find((c) => c.type === 'OCTOPUS_DISCARD_HIDE');
    assert.ok(discard, '开局应能弃掉一个真实实体完成一个行动');
    state = applyCommand(state, discard).state;
  }
  const end = legal('octopus').find((c) => c.type === 'END_OCTOPUS_TURN');
  assert.ok(end, '两个行动后应能结束章鱼回合');
  state = applyCommand(state, end).state;

  const draw = legal('shark').find((c) => c.type === 'DRAW_AND_ROLL');
  assert.ok(draw, '鲨鱼抽骰阶段应能抽取骰子');
  state = applyCommand(state, draw).state;
  const roll = legal('shark').find((c) => c.type === 'ROLL_DRAWN_DICE');
  assert.ok(roll, '抽骰后应能掷骰');
  state = applyCommand(state, roll).state;
  return state;
}

test('seed 17 第 1 次抽骰固定为真实市场版本骰序（61 次 setup RNG 后含 search 分支）', () => {
  const state = firstSharkDraw(17);
  assert.deepEqual(
    state.shark.pool.map((die) => `${die.color}:${die.value}`),
    ['current:4', 'search:1'],
  );
});

test('B1 seed 1 第1次抽骰为真实市场版本固定骰序', () => {
  const state = firstSharkDraw(1);
  assert.deepEqual(
    state.shark.pool.map((die) => `${die.color}:${die.value}`),
    ['current:4', 'current:4'],
  );
});

test('B1 seed 4 第1次抽骰为真实市场版本固定骰序', () => {
  assert.deepEqual(firstSharkDraw(4).shark.pool.map(d => `${d.color}:${d.value}`), ['current:2', 'current:6']);
});

test('同一 seed 重复开局得到相同骰序', () => {
  // 比较颜色+点数，而不是骰子 id：id 是固定编号，换了取值来源也会相同，锁不住骰序。
  const pool = () => firstSharkDraw(1).shark.pool.map((die) => `${die.color}:${die.value}`);
  assert.deepEqual(pool(), pool());
});
