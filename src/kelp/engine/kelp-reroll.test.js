import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, getView, applyCommand } from './kelp-engine.js';

function stateFor(phase) {
  const s = createGame(17);
  s.phase = phase;
  s.activeRole = 'shark';
  s.shark.growth[0].active = true;
  s.shark.rerollsUsed = 0;
  s.shark.pool = [{id:'test-die',color:'current',value:1}];
  return s;
}
for (const phase of ['shark-draw','shark-move','shark-actions']) {
  test(`${phase}: 已解锁时提供可执行的单骰重掷，耗尽后不再提供`, () => {
    const s = stateFor(phase);
    const before = getView(s, 'shark');
    assert.equal(before.shark.rerollsLeft, 1);
    const rerolls = before.legalCommands.filter(c => c.type === 'REROLL');
    assert.equal(rerolls.length, 1);
    assert.deepEqual(rerolls[0].dieIds, ['test-die']);
    const next = applyCommand(s, rerolls[0]);
    assert.ok(next.events.some(e => e.type === 'DICE_REROLLED'));
    assert.equal(getView(next.state, 'shark').legalCommands.filter(c => c.type === 'REROLL').length, 0);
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
