import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyCommand, getView } from './kelp-engine.js';

function takeRealShark(s, id) {
  for (const pile of [s.shark.market, s.shark.deck]) {
    const index = pile.findIndex(c => c.physicalId === id);
    if (index >= 0) return pile.splice(index, 1)[0];
  }
  throw new Error(`missing ${id}`);
}
function allDice(s) {
  return [...s.shark.supply, ...s.shark.bag, ...s.shark.pool, ...(s.shark.drawnDice ?? []), ...s.shark.storedEnergy,
    ...s.shark.hunger, ...s.shark.cards.flatMap(c => c.savedDie ? [c.savedDie] : []), ...s.shark.growth.flatMap(t => t.dice),
    ...s.currentSpaces.flatMap(x => x.die ? [x.die] : []), ...s.stagedActions.map(x => x.die),
    ...s.pendingGrowth.map(x => x.die), ...(s.confrontation?.die ? [s.confrontation.die] : [])];
}
function assertDice(s) {
  const dice = allDice(s);
  assert.equal(dice.length, 35, '35 physical dice must stay present');
  assert.equal(new Set(dice.map(d => d.id)).size, 35, '35 physical dice must stay unique');
  assert.equal(Object.keys(s.blocks).length, 18);
  const cards = [...s.shark.market, ...s.shark.deck, ...s.shark.cards, ...s.shark.discard, ...(s.shark.pendingAdventure ? [s.shark.pendingAdventure.card] : [])];
  assert.equal(cards.length, 23);
  assert.equal(new Set(cards.map(c => c.id)).size, 23);
}
function kept(seed, physicalId) {
  const s = applyCommand(createGame(seed), { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  s.pendingSetup = null;
  s.phase = 'shark-energy';
  s.activeRole = 'shark';
  s.shark.cards = [takeRealShark(s, 'shark-S3-5')];
  s.shark.deck.unshift(takeRealShark(s, physicalId));
  const drawn = applyCommand(s, getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE')).state;
  const state = applyCommand(drawn, getView(drawn, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE_KEEP')).state;
  const card = state.shark.cards.find(c => c.physicalId === physicalId);
  assert.equal(card.available, true);
  assert.equal(card.diceGranted, false);
  return { state, card };
}
function activate(state, command, card) {
  const supplyBefore = state.shark.supply.length;
  const r = applyCommand(state, command);
  assert.ok(!r.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(r.events));
  assert.ok(!r.events.some(e => e.type === 'AVAILABLE_CARD_ACTIVATED'));
  assert.equal(r.state.shark.cards.find(c => c.id === card.id).available, false);
  assert.equal(r.state.shark.cards.find(c => c.id === card.id).used, true);
  assert.equal(r.state.shark.supply.length, supplyBefore, 'B6-1: available cards grant no dice from supply');
  assertDice(r.state);
  return r.state;
}
function poolFromBag(s, colors) {
  const picked = [];
  for (const color of colors) {
    const die = s.shark.bag.splice(s.shark.bag.findIndex(d => d.color === color), 1)[0];
    die.value = 2;
    s.shark.pool.push(die);
    picked.push(die);
  }
  return picked;
}

test('retained Reactive activation keeps all 35 dice without granting supply dice (B6-1)', () => {
  const { state, card } = kept(17, 'shark-S1-1');
  state.phase = 'shark-pre-roll';
  state.activeRole = 'shark';
  const a = state.shark.bag.splice(state.shark.bag.findIndex(d => d.color === 'current'), 1)[0];
  const b = state.shark.bag.splice(state.shark.bag.findIndex(d => d.color === 'search'), 1)[0];
  a.value = 1; b.value = 2;
  state.shark.drawnDice = [a, b];
  const command = getView(state, 'shark').legalCommands.find(c => c.type === 'SHARK_REACTIVE' && c.cardId === card.id);
  assert.ok(command);
  activate(state, command, card);
});

test('retained Hungry activation draws from bag without granting supply dice (B6-1)', () => {
  const { state, card } = kept(17, 'shark-S2-5');
  state.phase = 'shark-move';
  state.activeRole = 'shark';
  state.shark.drawWindow = true;
  const command = getView(state, 'shark').legalCommands.find(c => c.type === 'SHARK_HUNGRY' && c.cardId === card.id);
  assert.ok(command);
  assert.equal(command.spaceId, undefined);
  const supplyBefore = state.shark.supply.length;
  const before = state.shark.bag.length + state.shark.pool.length;
  const r = applyCommand(state, command);
  assert.ok(!r.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(r.events));
  assert.equal(r.state.shark.supply.length, supplyBefore);
  assert.equal(r.state.shark.bag.length + r.state.shark.pool.length, before);
  assert.equal(r.state.shark.cards.find(c => c.id === card.id).available, false);
  assert.equal(r.state.shark.cards.find(c => c.id === card.id).used, true);
  assertDice(r.state);
});

for (const [label, id, setup, type] of [
  ['Relentless', 'shark-S2-1', s => { s.phase='shark-move'; s.activeRole='shark'; s.shark.drawWindow=true; poolFromBag(s,['search']); }, 'SHARK_RELENTLESS'],
  ['Daring', 'shark-S1-3', s => { s.phase='shark-move'; s.activeRole='shark'; s.shark.drawWindow=true; poolFromBag(s,['current','strike']); }, 'SHARK_DARING'],
  ['Cunning', 'shark-S3-4', s => { s.phase='shark-move'; s.activeRole='shark'; s.shark.drawWindow=true; poolFromBag(s,['current','search']); }, 'SHARK_CUNNING'],
  ['Vigilant', 'shark-S1-2', s => { s.phase='shark-move'; s.activeRole='shark'; s.shark.drawWindow=true; poolFromBag(s,['current']); }, 'SHARK_VIGILANT'],
  ['Agile', 'shark-S3-1', s => { s.shark.position={space:0,facing:'center',incoming:null}; s.phase='shark-move'; s.activeRole='shark'; const move=getView(s,'shark').legalCommands.find(c=>c.type==='MOVE'); Object.assign(s,applyCommand(s,move).state); s.phase='shark-move'; s.activeRole='shark'; }, 'SHARK_AGILE'],
  ['Observant', 'shark-S1-5', s => { s.phase='trap'; s.activeRole='shark'; s.pendingTrap={type:'hide-2',zoneId:'center'}; }, 'SHARK_OBSERVANT'],
  ['Ruthless', 'shark-S1-6', s => { s.phase='shark-move'; s.activeRole='shark'; s.shark.drawWindow=true; poolFromBag(s,['search']); }, 'SHARK_RUTHLESS'],
]) {
  test(`retained ${label} activation resolves card effect without supply dice and keeps conservation`, () => {
    const { state, card } = kept(17, id);
    setup(state);
    const command = getView(state, 'shark').legalCommands.find(c => c.type === type && c.cardId === card.id);
    assert.ok(command, `${label} command should be offered`);
    activate(state, command, card);
  });
}

test('retained Fraud activation offers optional window on octopus search without supply dice (B6-1/B6-3)', () => {
  const { state, card } = kept(17, 'shark-S2-2');
  state.phase = 'shark-actions';
  state.activeRole = 'shark';
  state.shark.position = { space: 2, facing: 'center', incoming: null };
  const die = state.shark.bag.splice(state.shark.bag.findIndex(d => d.color === 'search'), 1)[0];
  die.value = 6;
  state.shark.pool = [die];
  const search = getView(state, 'shark').legalCommands.find(c => c.type === 'SEARCH' && c.zoneId !== 'center');
  assert.ok(search);
  const octopus = state.blocks['blk-octopus'];
  const target = state.zones.find(z => z.id === search.zoneId);
  const old = state.zones.find(z => z.id === octopus.zoneId);
  const displaced = target.blockId ? state.blocks[target.blockId] : null;
  if (old) old.blockId = displaced?.id ?? null;
  if (displaced) displaced.zoneId = old?.id ?? null;
  target.blockId = octopus.id;
  octopus.zoneId = search.zoneId;
  octopus.visibility = 'hidden';
  const supplyBefore = state.shark.supply.length;
  let out = applyCommand(state, search).state;
  out = applyCommand(out, { type: 'END_ACTION_PLACEMENT' }).state;
  const revealed = applyCommand(out, { type: 'REVEAL_ACTION', dieId: search.dieId, zoneId: search.zoneId });
  assert.equal(revealed.state.phase, 'fraud');
  const fraudCmd = getView(revealed.state, 'shark').legalCommands.find(c => c.type === 'SHARK_FRAUD' && c.cardId === card.id);
  assert.ok(fraudCmd);
  const result = applyCommand(revealed.state, fraudCmd);
  assert.ok(!result.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(result.events));
  assert.equal(result.state.shark.supply.length, supplyBefore);
  assert.equal(result.state.blocks['blk-octopus'].zoneId, 'center');
  assert.equal(result.state.shark.cards.find(c => c.id === card.id).available, false);
  assert.equal(result.state.shark.cards.find(c => c.id === card.id).used, true);
  assertDice(result.state);
});

test('retained Hungry with empty bag and empty supply still allows current recycle under B6-1', () => {
  const { state, card } = kept(17, 'shark-S2-5');
  const removed = state.shark.supply.filter(d => card.dice.includes(d.color));
  state.shark.supply = state.shark.supply.filter(d => !card.dice.includes(d.color));
  state.shark.hunger.push(...removed);
  state.shark.hunger.push(...state.shark.bag.splice(0));
  const die = state.shark.supply.find(d => d.color === 'current');
  die.value = 3;
  state.currentSpaces[0].die = die;
  state.currentSpaces[0].value = 3;
  state.shark.supply = state.shark.supply.filter(d => d.id !== die.id);
  state.phase = 'shark-move';
  state.activeRole = 'shark';
  state.shark.drawWindow = true;
  const view = getView(state, 'shark');
  const hungry = view.legalCommands.find(c => c.type === 'SHARK_HUNGRY' && c.cardId === card.id && c.spaceId === 'cur-0');
  assert.ok(hungry);
  assert.equal(view.shark.availableCards.find(c => c.id === card.id).availableSupplyBlocked, false);
  const r = applyCommand(state, hungry);
  assert.ok(!r.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(r.events));
  assert.equal(r.state.currentSpaces[0].value, null);
  assert.equal(r.state.shark.pool.length, 1);
  assertDice(r.state);
});

test('retained Reactive with empty supply is never blocked under B6-1', () => {
  const { state, card } = kept(17, 'shark-S1-1');
  const removed = state.shark.supply.filter(d => card.dice.includes(d.color));
  state.shark.supply = state.shark.supply.filter(d => !card.dice.includes(d.color));
  state.shark.hunger.push(...removed);
  const a = state.shark.bag.splice(state.shark.bag.findIndex(d => d.color === 'current'), 1)[0];
  const b = state.shark.bag.splice(state.shark.bag.findIndex(d => d.color === 'search'), 1)[0];
  a.value = 1; b.value = 2;
  state.shark.drawnDice = [a, b];
  state.phase = 'shark-pre-roll';
  state.activeRole = 'shark';
  const view = getView(state, 'shark');
  const cmd = view.legalCommands.find(c => c.type === 'SHARK_REACTIVE' && c.cardId === card.id);
  assert.ok(cmd);
  assert.equal(view.shark.availableCards.find(c => c.id === card.id).availableSupplyBlocked, false);
  activate(state, cmd, card);
});
