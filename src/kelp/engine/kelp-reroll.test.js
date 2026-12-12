import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, getView, applyCommand } from './kelp-engine.js';

function stateFor(phase) {
  const s = createGame(17);
  s.phase = phase;
  s.activeRole = 'shark';
  s.shark.drawWindow = phase === 'shark-move';
  s.shark.growth[0].active = true;
  s.shark.rerollsUsed = 0;
  s.shark.pool = [{id:'test-die',color:'current',value:1}];
  return s;
}
test('shark-move drawWindow: 已解锁时提供可执行的单骰重掷，耗尽后不再提供', () => {
  const s = stateFor('shark-move');
  const before = getView(s, 'shark');
  assert.equal(before.shark.rerollsLeft, 1);
  const rerolls = before.legalCommands.filter(c => c.type === 'REROLL');
  assert.equal(rerolls.length, 1);
  assert.deepEqual(rerolls[0].dieIds, ['test-die']);
  const next = applyCommand(s, rerolls[0]);
  assert.ok(next.events.some(e => e.type === 'DICE_REROLLED'));
  assert.equal(getView(next.state, 'shark').legalCommands.filter(c => c.type === 'REROLL').length, 0);
});
for (const phase of ['shark-draw', 'shark-actions']) {
  test(`${phase}: 非移动重掷窗口不提供且拒绝 REROLL`, () => {
    const s = stateFor(phase);
    assert.ok(!getView(s, 'shark').legalCommands.some(c => c.type === 'REROLL'));
    const rej = applyCommand(s, { type: 'REROLL', dieIds: ['test-die'] });
    assert.equal(rej.events[0]?.type, 'COMMAND_REJECTED');
    assert.deepEqual(rej.state, s);
  });
}
test('无解锁、空骰池及非鲨鱼视角不提供重掷', () => {
  const s = stateFor('shark-move');
  s.shark.growth[0].active = false;
  assert.ok(!getView(s, 'shark').legalCommands.some(c => c.type === 'REROLL'));
  s.shark.growth[0].active = true; s.shark.pool = [];
  assert.ok(!getView(s, 'shark').legalCommands.some(c => c.type === 'REROLL'));
  s.shark.pool = [{id:'test-die',color:'current',value:1}];
  assert.ok(!getView(s, 'octopus').legalCommands.some(c => c.type === 'REROLL'));
});

test('规则 14：成长板 1+3 均解锁后可对同一颗骰连掷 2 次，第 3 次双层拦截', () => {
  const s = stateFor('shark-move');
  s.shark.growth[2].active = true;
  s.shark.pool = [{ id: 'die-a', color: 'current', value: 1 }, { id: 'die-b', color: 'search', value: 2 }];
  assert.equal(getView(s, 'shark').shark.rerollsLeft, 2);
  const firstCmd = getView(s, 'shark').legalCommands.find(c => c.type === 'REROLL' && c.dieIds[0] === 'die-a');
  assert.ok(firstCmd);
  const r1 = applyCommand(s, firstCmd);
  assert.ok(r1.events.some(e => e.type === 'DICE_REROLLED'));
  assert.equal(getView(r1.state, 'shark').shark.rerollsLeft, 1);

  const secondCmd = getView(r1.state, 'shark').legalCommands.find(c => c.type === 'REROLL' && c.dieIds[0] === 'die-a');
  assert.ok(secondCmd, '同一颗骰必须允许连续第二次重掷');
  const r2 = applyCommand(r1.state, secondCmd);
  assert.ok(r2.events.some(e => e.type === 'DICE_REROLLED'));
  assert.equal(getView(r2.state, 'shark').shark.rerollsLeft, 0);
  assert.ok(!getView(r2.state, 'shark').legalCommands.some(c => c.type === 'REROLL'));

  const before3 = structuredClone(r2.state);
  const r3 = applyCommand(r2.state, { type: 'REROLL', dieIds: ['die-a'] });
  assert.equal(r3.events[0]?.type, 'COMMAND_REJECTED');
  assert.deepEqual(r3.state, before3);
  assert.deepEqual(r2.state, before3);
});

test('规则 14：成长板 1+3 均解锁后可对两颗不同骰各重掷 1 次，且拒绝单次 3 颗骰', () => {
  const s = stateFor('shark-move');
  s.shark.growth[2].active = true;
  s.shark.pool = [
    { id: 'die-a', color: 'current', value: 1 },
    { id: 'die-b', color: 'search', value: 2 },
    { id: 'die-c', color: 'strike', value: 3 },
  ];
  const before = structuredClone(s);
  const tooMany = applyCommand(s, { type: 'REROLL', dieIds: ['die-a', 'die-b', 'die-c'] });
  assert.equal(tooMany.events[0]?.type, 'COMMAND_REJECTED');
  assert.deepEqual(tooMany.state, before);
  assert.deepEqual(s, before);

  const r1 = applyCommand(s, { type: 'REROLL', dieIds: ['die-a'] });
  assert.ok(r1.events.some(e => e.type === 'DICE_REROLLED'));
  const r2 = applyCommand(r1.state, { type: 'REROLL', dieIds: ['die-b'] });
  assert.ok(r2.events.some(e => e.type === 'DICE_REROLLED'));
  assert.equal(getView(r2.state, 'shark').shark.rerollsLeft, 0);
  assert.ok(!getView(r2.state, 'shark').legalCommands.some(c => c.type === 'REROLL'));
  const r3 = applyCommand(r2.state, { type: 'REROLL', dieIds: ['die-c'] });
  assert.equal(r3.events[0]?.type, 'COMMAND_REJECTED');
  assert.deepEqual(r3.state, r2.state);
});
