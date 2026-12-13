import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, getView } from './kelp-engine.js';
import { createInteraction } from '../interaction/interaction.js';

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
function cunningState() {
  const s = applyCommand(createGame(17), { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  s.pendingSetup = null;
  s.activeRole = 'shark';
  s.phase = 'shark-move';
  s.shark.drawWindow = true;
  s.shark.cards = [takeRealShark(s, 'shark-S3-4')];
  const search = addPoolDie(s, 'search', 2);
  const current = addPoolDie(s, 'current', 6);
  // Pick a real hidden zone with value >= 3 adjacent to some current space; the
  // search die 2 cannot search it, but after swapping with the current 6 it can.
  const target = s.zones.find(z => z.blockId && s.blocks[z.blockId].visibility === 'hidden' && z.value >= 3);
  assert.ok(target, 'need a hidden zone with value >= 3');
  let position = null;
  for (let index = 0; index < s.currentSpaces.length && position === null; index += 1) {
    const probe = structuredClone(s);
    probe.shark.position.space = index;
    if (getView(probe, 'shark').shark.adjacentZones.includes(target.id)) position = index;
  }
  assert.notEqual(position, null);
  s.shark.position.space = position;
  return { s, search, current, target };
}
function allDice(s) {
  return [...s.shark.supply, ...s.shark.bag, ...s.shark.pool, ...(s.shark.drawnDice ?? []), ...s.shark.storedEnergy, ...s.shark.hunger,
    ...s.shark.cards.flatMap(c => c.savedDie ? [c.savedDie] : []), ...s.shark.growth.flatMap(t => t.dice),
    ...s.currentSpaces.flatMap(x => x.die ? [x.die] : []), ...s.stagedActions.map(x => x.die), ...s.pendingGrowth.map(x => x.die),
    ...(s.confrontation?.die ? [s.confrontation.die] : [])];
}
function assertInventory(s) {
  const dice = allDice(s);
  assert.equal(dice.length, 35);
  assert.equal(new Set(dice.map(d => d.id)).size, 35);
  assert.equal(Object.keys(s.blocks).length, 18);
  const cards = [...s.shark.market, ...s.shark.deck, ...s.shark.cards, ...s.shark.discard];
  assert.equal(cards.length, 23);
  assert.equal(new Set(cards.map(c => c.id)).size, 23);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
}
function rejectedExactly(state, command) {
  const before = structuredClone(state);
  const r = applyCommand(state, command);
  assert.equal(r.events[0]?.type, 'COMMAND_REJECTED', JSON.stringify(r.events));
  assert.ok(r.events[0]?.reason && r.events[0].reason !== '结算异常', JSON.stringify(r.events[0]));
  assert.deepEqual(r.state, before);
  assert.equal(r.state.rng, before.rng);
  assert.deepEqual(r.state.history, before.history);
}

test('Cunning swaps two distinct pool dice, changing a later search-zone check', () => {
  const { s, search, current, target } = cunningState();
  const searchView = state => getView({ ...structuredClone(state), phase: 'shark-actions', actionPlacementClosed: false }, 'shark');
  assert.ok(!searchView(s).legalCommands.some(c => c.type === 'SEARCH' && c.zoneId === target.id));
  const card = s.shark.cards.find(c => c.physicalId === 'shark-S3-4');
  const commands = getView(s, 'shark').legalCommands.filter(c => c.type === 'SHARK_CUNNING');
  assert.equal(commands.length, 1);
  assert.deepEqual(commands[0].dieIds, [search.id, current.id]);
  const r = applyCommand(s, commands[0]);
  assert.ok(!r.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(r.events));
  const after = r.state;
  assert.equal(after.shark.pool.find(d => d.id === search.id).value, 6);
  assert.equal(after.shark.pool.find(d => d.id === current.id).value, 2);
  assert.equal(after.shark.pool.length, 2);
  assert.equal(after.shark.pool.find(d => d.id === search.id).color, 'search');
  assert.equal(after.shark.pool.find(d => d.id === current.id).color, 'current');
  assert.equal(after.shark.cards.find(c => c.id === card.id).used, true);
  assert.ok(searchView(after).legalCommands.some(c => c.type === 'SEARCH' && c.zoneId === target.id));
  assert.equal(after.shark.hunger.length, 0);
  assert.equal(after.shark.bag.length, s.shark.bag.length);
  assertInventory(after);
  assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)), commands[0]), r);
});

test('Cunning legal commands contain every distinct pair and never the same die twice', () => {
  const { s } = cunningState();
  const commands = getView(s, 'shark').legalCommands.filter(c => c.type === 'SHARK_CUNNING');
  assert.equal(commands.length, 1);
  for (const command of commands) {
    assert.equal(command.dieIds.length, 2);
    assert.equal(new Set(command.dieIds).size, 2);
    assert.ok(command.dieIds.every(id => s.shark.pool.some(d => d.id === id)));
  }
  const three = structuredClone(s);
  const extra = three.shark.bag.splice(three.shark.bag.findIndex(d => d.color === 'strike'), 1)[0];
  extra.value = 1;
  three.shark.pool.push(extra);
  const all = getView(three, 'shark').legalCommands.filter(c => c.type === 'SHARK_CUNNING');
  assert.equal(all.length, 3);
  assert.ok(all.every(c => new Set(c.dieIds).size === 2));
});

test('Cunning rejects closed window, same die, fewer than two dice, wrong role, stale and repeated use exactly', () => {
  const { s, search, current } = cunningState();
  const card = s.shark.cards.find(c => c.physicalId === 'shark-S3-4');
  const valid = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_CUNNING');
  rejectedExactly({ ...s, shark: { ...s.shark, drawWindow: false } }, valid);
  rejectedExactly(s, { type: 'SHARK_CUNNING', cardId: card.id, dieIds: [search.id, search.id] });
  const one = structuredClone(s);
  one.shark.pool = [one.shark.pool.find(d => d.id === search.id)];
  rejectedExactly(one, { type: 'SHARK_CUNNING', cardId: card.id, dieIds: [search.id, current.id] });
  rejectedExactly(s, { ...valid, role: 'octopus' });
  rejectedExactly(s, { ...valid, cardId: 'forged-card' });
  rejectedExactly(s, { ...valid, dieIds: [search.id, 'forged-die'] });
  const used = applyCommand(s, valid).state;
  rejectedExactly(used, valid);
});

test('Cunning is executable through the interaction adapter', () => {
  const { s, search, current } = cunningState();
  const command = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_CUNNING');
  const app = createInteraction(s, 'shark');
  app.selectCommand(command);
  app.confirm();
  const game = app.view().game;
  assert.equal(game.shark.pool.find(d => d.id === search.id).value, 6);
  assert.equal(game.shark.pool.find(d => d.id === current.id).value, 2);
  assert.equal(game.shark.cards[0].used, true);
});
