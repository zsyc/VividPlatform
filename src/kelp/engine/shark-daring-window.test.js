import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, getView } from './kelp-engine.js';

function takeRealShark(s, id) {
  for (const pile of [s.shark.market, s.shark.deck]) {
    const index = pile.findIndex(card => card.physicalId === id);
    if (index >= 0) return pile.splice(index, 1)[0];
  }
  throw new Error(`missing ${id}`);
}
function addPoolDie(s, color, value) {
  const die = s.shark.bag.splice(s.shark.bag.findIndex(d => d.color === color), 1)[0];
  die.value = value;
  s.shark.pool.push(die);
  return die;
}
function realDaringState(seed = 17) {
  const s = createGame(seed);
  s.shark.position = { space: 0, facing: 'center', incoming: null };
  s.activeRole = 'shark';
  s.phase = 'shark-move';
  s.shark.drawWindow = true;
  s.shark.cards = [takeRealShark(s, 'shark-S1-3'), takeRealShark(s, 'shark-S1-6')];
  const current = addPoolDie(s, 'current', 2);
  const search = addPoolDie(s, 'search', 2);
  const strike = addPoolDie(s, 'strike', 2);
  return { s, current, search, strike };
}
function rejectedExactly(state, command) {
  const r = applyCommand(state, command);
  assert.equal(r.events[0]?.type, 'COMMAND_REJECTED', JSON.stringify(r.events));
  assert.ok(r.events[0]?.reason && r.events[0].reason !== '结算异常', JSON.stringify(r.events[0]));
  assert.deepEqual(r.state, state);
  assert.equal(r.state.rng, state.rng);
  assert.deepEqual(r.state.history, state.history);
  return r;
}

test('Daring is rejected exactly when drawWindow is false, including after PLACE_CURRENT', () => {
  const { s, current, search, strike } = realDaringState();
  const daring = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_DARING');
  assert.ok(daring);
  // A real PLACE_CURRENT closes the draw-and-roll window; Daring must then be rejected with no side effects.
  const place = getView(s, 'shark').legalCommands.find(c => c.type === 'PLACE_CURRENT' && c.dieId === current.id);
  assert.ok(place);
  const placed = applyCommand(s, place).state;
  assert.equal(placed.shark.drawWindow, false);
  assert.ok(!getView(placed, 'shark').legalCommands.some(c => c.type === 'SHARK_DARING'));
  rejectedExactly(placed, { ...daring, hungerDieId: search.id, strikeDieId: strike.id });
  assert.equal(placed.shark.pool.find(d => d.id === strike.id).value, 2);
  assert.ok(placed.shark.pool.some(d => d.id === search.id));
});

test('Daring keeps the draw window open so real S1-3 + S1-6 can both resolve in the same step', () => {
  const { s, current, search, strike } = realDaringState();
  const daring = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_DARING' && c.hungerDieId === current.id && c.strikeDieId === strike.id);
  assert.ok(daring);
  const before = structuredClone(s);
  const r = applyCommand(s, daring);
  assert.ok(!r.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(r.events));
  const after = r.state;
  assert.equal(after.shark.drawWindow, true, 'Daring must not close the draw/roll window');
  assert.deepEqual(after.shark.pool.find(d => d.id === strike.id), { ...strike, value: 6 });
  assert.deepEqual(after.shark.hunger.map(d => d.id), [current.id]);
  assert.ok(after.shark.cards.find(c => c.physicalId === 'shark-S1-3').used);
  assert.ok(!after.shark.pool.some(d => d.id === current.id));
  assert.equal(new Set([...after.shark.pool.map(d => d.id), ...after.shark.hunger.map(d => d.id)]).size, 3);
  const ruthless = getView(after, 'shark').legalCommands.find(c => c.type === 'SHARK_RUTHLESS' && c.cardId === after.shark.cards.find(card => card.physicalId === 'shark-S1-6').id && c.dieId === search.id && c.increase === 2);
  assert.ok(ruthless, 'Ruthless must remain legal in the same draw/roll window after Daring');
  const rr = applyCommand(after, ruthless);
  assert.ok(!rr.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(rr.events));
  assert.equal(rr.state.shark.pool.find(d => d.id === search.id).value, 4);
  assert.ok(rr.state.shark.cards.find(c => c.physicalId === 'shark-S1-6').used);
  assert.deepEqual(rr.state.shark.hunger.map(d => d.id), [current.id]);
  assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)), daring), r);
  assert.deepEqual(before, s);
});

test('Daring is rejected after movement closes the draw window', () => {
  const { s, search, strike } = realDaringState();
  const dare = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_DARING');
  const move = getView(s, 'shark').legalCommands.find(c => c.type === 'MOVE');
  assert.ok(dare && move);
  const moved = applyCommand(s, move).state;
  assert.equal(moved.shark.drawWindow, false);
  rejectedExactly(moved, { ...dare, hungerDieId: search.id, strikeDieId: strike.id });
});

test('Vigilant, Hungry and Relentless keep the same drawWindow boundary', () => {
  const { s } = realDaringState();
  s.shark.cards.push(
    { id: 'vig', cardId: 'vigilant', used: false },
    { id: 'hun', cardId: 'hungry', used: false },
    { id: 'rel', cardId: 'relentless', used: false },
  );
  const types = ['SHARK_VIGILANT', 'SHARK_HUNGRY', 'SHARK_RELENTLESS'];
  for (const type of types) {
    const withWindow = getView(s, 'shark').legalCommands.filter(c => c.type === type);
    assert.ok(withWindow.length, `${type} should be offered with drawWindow=true`);
    const closed = structuredClone(s);
    closed.shark.drawWindow = false;
    assert.ok(!getView(closed, 'shark').legalCommands.some(c => c.type === type), `${type} must not be offered with drawWindow=false`);
    rejectedExactly(closed, withWindow[0]);
  }
});

test('Daring rejects using the same die as sacrifice and strike, and never offers it', () => {
  const { s, strike } = realDaringState();
  const card = s.shark.cards.find(c => c.physicalId === 'shark-S1-3');
  assert.ok(!getView(s, 'shark').legalCommands.some(c => c.type === 'SHARK_DARING' && c.hungerDieId === c.strikeDieId));
  rejectedExactly(s, { type: 'SHARK_DARING', cardId: card.id, hungerDieId: strike.id, strikeDieId: strike.id });
});
