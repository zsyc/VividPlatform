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
function cardInventory(s) {
  return [...s.shark.market, ...s.shark.deck, ...s.shark.cards, ...s.shark.discard, ...(s.shark.pendingAdventure ? [s.shark.pendingAdventure.card] : [])];
}
function diceInventory(s) {
  return [...s.shark.supply, ...s.shark.bag, ...s.shark.pool, ...(s.shark.drawnDice ?? []), ...s.shark.storedEnergy, ...s.shark.hunger,
    ...s.shark.cards.flatMap(c => c.savedDie ? [c.savedDie] : []), ...s.shark.growth.flatMap(t => t.dice),
    ...s.currentSpaces.flatMap(x => x.die ? [x.die] : []), ...s.stagedActions.map(x => x.die), ...s.pendingGrowth.map(x => x.die),
    ...(s.confrontation?.die ? [s.confrontation.die] : [])];
}
function assertInventory(s) {
  const cards = cardInventory(s);
  assert.equal(cards.length, 23);
  assert.equal(new Set(cards.map(c => c.id)).size, 23);
  const dice = diceInventory(s);
  assert.equal(dice.length, 35);
  assert.equal(new Set(dice.map(d => d.id)).size, 35);
  assert.equal(Object.keys(s.blocks).length, 18);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
}
function adventureState(seed = 17) {
  const s = createGame(seed);
  s.phase = 'shark-energy';
  s.activeRole = 'shark';
  s.shark.cards = [takeRealShark(s, 'shark-S3-5')];
  return s;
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

test('Adventure draws the deck top, keeps market unchanged, and gain-dice moves real supply dice', () => {
  const s = adventureState();
  const top = s.shark.deck[0];
  const marketBefore = s.shark.market.map(c => c.id);
  const deckBefore = s.shark.deck.length;
  const supplyBefore = s.shark.supply.length;
  const command = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE');
  assert.ok(command);
  const r = applyCommand(s, command);
  assert.ok(!r.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(r.events));
  const pending = r.state.shark.pendingAdventure;
  assert.equal(pending.card.id, top.id);
  assert.equal(r.state.shark.deck.length, deckBefore - 1);
  assert.deepEqual(r.state.shark.market.map(c => c.id), marketBefore);
  assert.equal(r.state.shark.cards.find(c => c.physicalId === 'shark-S3-5').used, true);
  const view = getView(r.state, 'shark');
  assert.equal(view.shark.pendingAdventure.card.id, top.id);
  assert.equal(view.shark.marketDeckCount, deckBefore - 1);
  assertInventory(r.state);

  const gain = getView(r.state, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE_GAIN');
  assert.ok(gain);
  const g = applyCommand(r.state, gain);
  assert.ok(!g.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(g.events));
  assert.equal(g.state.shark.pendingAdventure, null);
  assert.ok(g.state.shark.discard.some(c => c.id === top.id));
  assert.equal(g.state.shark.supply.length, supplyBefore - top.dice.length);
  assert.equal(g.state.shark.bag.length, r.state.shark.bag.length + top.dice.length);
  assertInventory(g.state);
  assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)), command), r);
});

test('Adventure keep moves the card to the public available area and uses its dice on first real use', () => {
  const s = adventureState();
  // Put a known active card on top so the retained card can be exercised at its window.
  const cunning = takeRealShark(s, 'shark-S3-4');
  s.shark.deck.unshift(cunning);
  const command = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE');
  const drawn = applyCommand(s, command).state;
  const keep = getView(drawn, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE_KEEP');
  const kept = applyCommand(drawn, keep).state;
  const available = kept.shark.cards.find(c => c.physicalId === 'shark-S3-4');
  assert.ok(available);
  assert.equal(available.available, true);
  assert.equal(available.diceGranted, false);
  assert.equal(kept.shark.discard.some(c => c.id === available.id), false);
  const view = getView(kept, 'shark');
  assert.ok(view.shark.availableCards.some(c => c.id === available.id));
  assert.ok(!view.shark.cards.some(c => c.id === available.id));
  assertInventory(kept);

  const move = structuredClone(kept);
  move.phase = 'shark-move';
  move.activeRole = 'shark';
  move.shark.drawWindow = true;
  const current = move.shark.bag.splice(move.shark.bag.findIndex(d => d.color === 'current'), 1)[0];
  const current2 = move.shark.bag.splice(move.shark.bag.findIndex(d => d.color === 'current'), 1)[0];
  current.value = 2; current2.value = 5;
  move.shark.pool = [current, current2];
  const use = getView(move, 'shark').legalCommands.find(c => c.type === 'SHARK_CUNNING' && c.cardId === available.id);
  assert.ok(use, 'retained Cunning should be offered at its window');
  const inventoryBefore = diceInventory(move).length;
  const supplyBefore = move.shark.supply.length;
  const result = applyCommand(move, use);
  assert.ok(!result.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(result.events));
  assert.ok(result.events.some(e => e.type === 'AVAILABLE_CARD_ACTIVATED'));
  assert.equal(result.state.shark.supply.length, supplyBefore - available.dice.length);
  assert.equal(diceInventory(result.state).length, inventoryBefore);
  assert.equal(result.state.shark.cards.find(c => c.id === available.id).available, false);
  assert.equal(result.state.shark.cards.find(c => c.id === available.id).used, true);
  assertInventory(result.state);
});

test('Adventure rejects outside energy, empty deck, wrong role, stale and repeated commands exactly', () => {
  const s = adventureState();
  const command = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE');
  rejectedExactly({ ...s, phase: 'shark-move' }, command);
  rejectedExactly(s, { ...command, role: 'octopus' });
  const empty = structuredClone(s); empty.shark.deck = [];
  rejectedExactly(empty, command);
  const drawn = applyCommand(s, command).state;
  const gain = getView(drawn, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE_GAIN');
  rejectedExactly(drawn, { ...gain, step: gain.step + 1 });
  rejectedExactly(drawn, { ...gain, cardId: 'forged-card' });
  rejectedExactly(drawn, { type: 'SHARK_BUY_CARD', marketCardId: 'anything' });
  const kept = applyCommand(drawn, getView(drawn, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE_KEEP')).state;
  rejectedExactly(kept, command);
  assert.equal(kept.shark.pendingAdventure, null);
});

test('Adventure gain is not offered and is rejected exactly when supply is insufficient; keep remains legal', () => {
  const s = adventureState();
  const top = s.shark.deck[0];
  const moved = s.shark.supply.filter(d => top.dice.includes(d.color));
  s.shark.supply = s.shark.supply.filter(d => !top.dice.includes(d.color));
  s.shark.bag.push(...moved);
  const command = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE');
  const drawn = applyCommand(s, command).state;
  assert.equal(drawn.shark.pendingAdventure.canGainDice, false);
  const legal = getView(drawn, 'shark').legalCommands;
  assert.ok(!legal.some(c => c.type === 'SHARK_ADVENTURE_GAIN'));
  assert.ok(legal.some(c => c.type === 'SHARK_ADVENTURE_KEEP'));
  const forged = { type: 'SHARK_ADVENTURE_GAIN', cardId: top.id, step: drawn.shark.pendingAdventure.step };
  rejectedExactly(drawn, forged);
  const keep = legal.find(c => c.type === 'SHARK_ADVENTURE_KEEP');
  const kept = applyCommand(drawn, keep).state;
  assert.equal(kept.shark.pendingAdventure, null);
  assertInventory(kept);
});

test('Adventure pending and available cards are public to the octopus view but deck order is not', () => {
  const s = adventureState();
  const command = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE');
  const drawn = applyCommand(s, command).state;
  const octo = getView(drawn, 'octopus');
  assert.equal(octo.shark.pendingAdventure.card.id, drawn.shark.pendingAdventure.card.id);
  assert.ok(!Object.hasOwn(octo.shark, 'deck'));
  assert.equal(octo.shark.marketDeckCount, drawn.shark.deck.length);
  assert.equal(octo.shark.availableCards.length, 0);
  const kept = applyCommand(drawn, getView(drawn, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE_KEEP')).state;
  const octoKept = getView(kept, 'octopus');
  assert.equal(octoKept.shark.availableCards.length, 1);
  assert.ok(!Object.hasOwn(octoKept.shark, 'deck'));
  assert.equal(octoKept.shark.marketDeckCount, kept.shark.deck.length);
});


test('Adventure keeping an immediate/no-timing card leaves the energy turn playable (idle card, not a lock)', () => {
  for (const id of ['shark-S3-3','shark-S1-4']) {
    const s=adventureState();
    const card=takeRealShark(s,id);
    s.shark.deck.unshift(card);
    const stored=s.shark.bag.splice(s.shark.bag.findIndex(d=>d.color==='search'),1)[0];
    stored.value=2;
    s.shark.storedEnergy=[stored];
    const draw=applyCommand(s,getView(s,'shark').legalCommands.find(c=>c.type==='SHARK_ADVENTURE')).state;
    const keep=applyCommand(draw,getView(draw,'shark').legalCommands.find(c=>c.type==='SHARK_ADVENTURE_KEEP')).state;
    const available=keep.shark.cards.find(c=>c.id===card.id);
    assert.equal(available.available,true);
    assert.equal(keep.shark.pendingAdventure,null);
    const view=getView(keep,'shark');
    const availableView=view.shark.availableCards.find(c=>c.id===card.id);
    assert.equal(availableView.availableNoTiming,true);
    assert.ok(!view.legalCommands.some(c=>c.cardId===card.id),'immediate/none card has no later play command');
    assert.ok(view.legalCommands.some(c=>c.type==='END_SHARK_ENERGY'),'energy can still end');
    const next=applyCommand(keep,view.legalCommands.find(c=>c.type==='END_SHARK_ENERGY')).state;
    assert.equal(next.phase,'octopus');
    assertInventory(next);
  }
});

test('pending Adventure rejects END and BUY exactly with no state change and no residual pending', () => {
  const s = adventureState();
  const stored = s.shark.bag.splice(s.shark.bag.findIndex(d => d.color === 'search'), 1)[0];
  stored.value = 3;
  s.shark.storedEnergy = [stored];
  const drawn = applyCommand(s, getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_ADVENTURE')).state;
  const pendingStep = drawn.shark.pendingAdventure.step;
  for (const command of [
    { type: 'END_SHARK_ENERGY' },
    { type: 'END_SHARK_ENERGY', hungerDieId: stored.id },
    { type: 'SHARK_BUY_CARD', marketCardId: drawn.shark.market[0].id },
  ]) {
    const r = applyCommand(drawn, command);
    assert.equal(r.events[0]?.type, 'COMMAND_REJECTED');
    assert.equal(r.events[0]?.reason, '必须先完成冒险选择');
    assert.deepEqual(r.state, drawn);
    assert.equal(r.state.shark.pendingAdventure.step, pendingStep);
  }
  const legal = getView(drawn, 'shark').legalCommands;
  assert.ok(legal.every(c => ['SHARK_ADVENTURE_GAIN','SHARK_ADVENTURE_KEEP'].includes(c.type)));
});
