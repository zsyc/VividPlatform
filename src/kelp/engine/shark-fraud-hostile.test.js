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
function dieInventory(s) {
  return [...s.shark.supply, ...s.shark.bag, ...s.shark.pool, ...(s.shark.drawnDice ?? []),
    ...s.shark.storedEnergy, ...s.shark.hunger, ...s.shark.cards.flatMap(c => c.savedDie ? [c.savedDie] : []),
    ...s.shark.growth.flatMap(t => t.dice), ...s.currentSpaces.flatMap(x => x.die ? [x.die] : []),
    ...s.stagedActions.map(x => x.die), ...s.pendingGrowth.map(x => x.die),
    ...(s.confrontation?.die ? [s.confrontation.die] : [])].map(d => d.id).sort();
}
function assertInventory(s) {
  const all = dieInventory(s);
  assert.equal(all.length, 35, '35 dice must stay present');
  assert.equal(new Set(all).size, 35, '35 dice IDs must stay unique');
  assert.equal(Object.keys(s.blocks).length, 18, '18 blocks must stay present');
  const cards = [...s.shark.market, ...s.shark.deck, ...s.shark.cards, ...s.shark.discard].map(c => c.id).sort();
  assert.equal(cards.length, 23, '23 shark cards must stay present');
  assert.equal(new Set(cards).size, 23, '23 shark card IDs must stay unique');
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
}

function moveOctopusTo(s, targetZoneId) {
  const octopus = s.blocks['blk-octopus'];
  const target = s.zones.find(z => z.id === targetZoneId);
  const old = s.zones.find(z => z.id === octopus.zoneId);
  const displaced = target.blockId ? s.blocks[target.blockId] : null;
  if (old) old.blockId = displaced?.id ?? null;
  if (displaced) displaced.zoneId = old?.id ?? null;
  target.blockId = octopus.id;
  octopus.zoneId = targetZoneId;
  octopus.visibility = 'hidden';
}
function searchSetup(seed = 7) {
  const s = applyCommand(createGame(seed), { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  s.pendingSetup = null;
  s.shark.position = { space: 2, facing: 'center', incoming: null };
  s.phase = 'shark-actions';
  s.activeRole = 'shark';
  s.shark.cards = [takeRealShark(s, 'shark-S2-2')];
  const die = s.shark.bag.splice(s.shark.bag.findIndex(d => d.color === 'search'), 1)[0];
  die.value = 6;
  s.shark.pool = [die];
  const search = getView(s, 'shark').legalCommands.find(c => c.type === 'SEARCH' && c.zoneId !== 'center');
  assert.ok(search, 'need a non-center search target');
  moveOctopusTo(s, search.zoneId);
  return { s, search };
}
function revealSearchResult(s, search) {
  const staged = applyCommand(s, search);
  const ended = applyCommand(staged.state, { type: 'END_ACTION_PLACEMENT' });
  const revealed = applyCommand(ended.state, { type: 'REVEAL_ACTION', dieId: search.dieId, zoneId: search.zoneId });
  return { state: revealed.state, events: [...staged.events, ...ended.events, ...revealed.events] };
}
function revealSearch(s, search) {
  return revealSearchResult(s, search).state;
}

test('Fraud opens optional fraud window when search reveals octopus outside center, supporting both swap and skip (B6-3)', () => {
  const { s, search } = searchSetup();
  const centerBefore = s.zones.find(z => z.id === 'center').blockId;
  assert.ok(centerBefore && centerBefore !== 'blk-octopus');
  const before = structuredClone(s);
  const r = applyCommand(s, search);
  assert.ok(!r.events.some(e => e.type === 'COMMAND_REJECTED'));
  const ended = applyCommand(r.state, { type: 'END_ACTION_PLACEMENT' }).state;
  const offered = applyCommand(ended, { type: 'REVEAL_ACTION', dieId: search.dieId, zoneId: search.zoneId });
  assert.ok(!offered.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(offered.events));
  assert.equal(offered.state.phase, 'fraud');
  assert.deepEqual(offered.state.pendingFraud, { searchZoneId: search.zoneId });
  assert.ok(offered.events.some(e => e.type === 'FRAUD_OFFERED'));
  assert.equal(offered.state.blocks['blk-octopus'].zoneId, search.zoneId, 'must wait for manual decision');

  // Skip path leaves card unused and octopus unmoved
  const skipCmd = getView(offered.state, 'shark').legalCommands.find(c => c.type === 'SHARK_SKIP_FRAUD');
  assert.ok(skipCmd);
  const skipped = applyCommand(offered.state, skipCmd);
  assert.ok(skipped.events.some(e => e.type === 'FRAUD_SKIPPED'));
  assert.equal(skipped.state.phase, 'shark-actions');
  assert.equal(skipped.state.blocks['blk-octopus'].zoneId, search.zoneId);
  assert.equal(skipped.state.shark.cards.find(c => c.physicalId === 'shark-S2-2').used, false);
  assertInventory(skipped.state);

  // Swap path exchanges octopus with center block
  const fraudCmd = getView(offered.state, 'shark').legalCommands.find(c => c.type === 'SHARK_FRAUD');
  assert.ok(fraudCmd);
  const used = applyCommand(offered.state, fraudCmd);
  assert.equal(used.state.phase, 'shark-actions');
  assert.equal(used.state.pendingFraud, null);
  assert.equal(used.state.blocks['blk-octopus'].zoneId, 'center');
  assert.equal(used.state.zones.find(z => z.id === search.zoneId).blockId, centerBefore);
  assert.equal(used.state.shark.cards.find(c => c.physicalId === 'shark-S2-2').used, true);
  assert.ok(used.events.some(e => e.type === 'SHARK_CARD_USED' && e.effect === 'fraud'));
  assert.ok(used.events.some(e => e.type === 'BLOCKS_SWAPPED'));
  assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(before)), search), r);
  assertInventory(used.state);
});

test('Fraud does not trigger without a central block, and the search still resolves successfully', () => {
  const noCenter = searchSetup();
  noCenter.s.zones.find(z => z.id === 'center').blockId = null;
  const result = revealSearchResult(noCenter.s, noCenter.search);
  assert.ok(!result.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(result.events));
  assert.ok(result.events.some(e => e.type === 'BLOCK_SEARCHED'), JSON.stringify(result.events));
  assert.ok(result.events.some(e => e.type === 'OCTOPUS_FOUND'), JSON.stringify(result.events));
  assert.equal(result.state.phase, 'shark-actions');
  assert.equal(result.state.pendingFraud, null);
  assert.equal(result.state.shark.cards.find(c => c.physicalId === 'shark-S2-2').used, false);
  assert.equal(result.state.blocks['blk-octopus'].zoneId, noCenter.search.zoneId);
  assertInventory(result.state);
});

test('Fraud does not offer again after it has already been used', () => {
  const { s, search } = searchSetup();
  const offered = revealSearch(s, search);
  const first = applyCommand(offered, getView(offered, 'shark').legalCommands.find(c => c.type === 'SHARK_FRAUD')).state;
  assert.equal(first.blocks['blk-octopus'].zoneId, 'center');
  assert.equal(first.shark.cards.find(c => c.physicalId === 'shark-S2-2').used, true);
  const next = structuredClone(first);
  next.phase = 'shark-actions';
  next.activeRole = 'shark';
  next.actionPlacementClosed = false;
  const die = next.shark.bag.splice(next.shark.bag.findIndex(d => d.color === 'search'), 1)[0];
  die.value = 6;
  next.shark.pool.push(die);
  let second = null;
  for (let position = 0; position < next.currentSpaces.length && !second; position += 1) {
    const probe = structuredClone(next);
    probe.shark.position.space = position;
    const command = getView(probe, 'shark').legalCommands.find(c => c.type === 'SEARCH' && c.zoneId !== search.zoneId);
    if (command) { next.shark.position.space = position; second = command; }
  }
  assert.ok(second, 'need another hidden search target after the first Fraud swap');
  const result = revealSearchResult(next, second);
  assert.ok(!result.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(result.events));
  assert.ok(!result.events.some(e => e.type === 'SHARK_CARD_USED' && e.effect === 'fraud'));
  assert.ok(!result.events.some(e => e.type === 'BLOCKS_SWAPPED'));
  assert.equal(result.state.phase, 'shark-actions');
  assert.equal(result.state.blocks['blk-octopus'].zoneId, 'center');
  assertInventory(result.state);
});

test('Fraud does not trigger on a strike reveal or on a rejected/stale reveal', () => {
  const s = applyCommand(createGame(7), { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  s.pendingSetup = null;
  s.shark.position = { space: 2, facing: 'center', incoming: null };
  s.phase = 'shark-actions';
  s.activeRole = 'shark';
  s.shark.cards = [takeRealShark(s, 'shark-S2-2')];
  const die = s.shark.bag.splice(s.shark.bag.findIndex(d => d.color === 'strike'), 1)[0];
  die.value = 6;
  s.shark.pool = [die];
  const strike = getView(s, 'shark').legalCommands.find(c => c.type === 'STRIKE' && c.zoneId !== 'center');
  assert.ok(strike);
  moveOctopusTo(s, strike.zoneId);
  let state = applyCommand(s, strike).state;
  state = applyCommand(state, { type: 'END_ACTION_PLACEMENT' }).state;
  state = applyCommand(state, { type: 'REVEAL_ACTION', dieId: strike.dieId, zoneId: strike.zoneId }).state;
  assert.equal(state.phase, 'confrontation');
  assert.equal(state.pendingFraud, null);
  assert.equal(state.shark.cards.find(c => c.physicalId === 'shark-S2-2').used, false);
  assertInventory(state);

  const bad = structuredClone(s);
  const stale = applyCommand(bad, { type: 'REVEAL_ACTION', dieId: 'missing-die', zoneId: strike.zoneId });
  assert.equal(stale.events[0]?.type, 'COMMAND_REJECTED');
  assert.deepEqual(stale.state, bad);
  const wrongRole = applyCommand(bad, { ...strike, role: 'octopus' });
  assert.equal(wrongRole.events[0]?.type, 'COMMAND_REJECTED');
  assert.deepEqual(wrongRole.state, bad);
});

function hostileSetup({ octopus = ['yellow', 'red', 'turquoise'], shark = ['yellow', 'red', 'turquoise'] } = {}) {
  const s = createGame(17);
  s.shark.position = { space: 0, facing: 'center', incoming: null };
  s.phase = 'shark-energy';
  s.activeRole = 'shark';
  let hostile = s.shark.market.find(c => c.physicalId === 'shark-S3-3');
  if (!hostile) {
    hostile = takeRealShark(s, 'shark-S3-3');
    const displaced = s.shark.market[0];
    s.shark.market[0] = hostile;
    s.shark.deck.push(displaced);
  }
  const stored = s.shark.bag.filter(d => d.color === 'search').slice(0, 3);
  for (const die of stored) s.shark.bag.splice(s.shark.bag.findIndex(d => d.id === die.id), 1);
  s.shark.storedEnergy = stored.map(d => ({ ...d, value: 6 }));
  s.confrontation.remaining = { octopus: [...octopus], shark: [...shark] };
  return { s, hostile };
}

test('Hostile enters acquired cards unused on buy and triggers manually via SHARK_HOSTILE on Shark turn (B6-2)', () => {
  const { s, hostile } = hostileSetup();
  const buyCmd = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_BUY_CARD' && c.marketCardId === hostile.id);
  assert.ok(buyCmd);
  const buyRes = applyCommand(s, buyCmd);
  assert.ok(!buyRes.events.some(e => e.type === 'COMMAND_REJECTED'));
  const boughtState = buyRes.state;
  const boughtCard = boughtState.shark.cards.find(c => c.physicalId === 'shark-S3-3');
  assert.equal(boughtCard.used, false);
  assert.equal(boughtState.confrontation.remaining.octopus.length, 3);
  assert.ok(!buyRes.events.some(e => e.type === 'HOSTILE_TRIGGERED'));
  assert.equal(boughtState.shark.market.length, 4);
  assert.equal(boughtState.shark.deck.length, 18);

  const hostileCmd = getView(boughtState, 'shark').legalCommands.find(c => c.type === 'SHARK_HOSTILE' && c.cardId === boughtCard.id);
  assert.ok(hostileCmd);
  const before = structuredClone(boughtState);
  const r = applyCommand(boughtState, hostileCmd);
  assert.ok(!r.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(r.events));
  const next = r.state;
  assert.equal(next.shark.cards.find(c => c.physicalId === 'shark-S3-3').used, true);
  assert.equal(next.confrontation.remaining.octopus.length, 2);
  const triggered = r.events.find(e => e.type === 'HOSTILE_TRIGGERED');
  assert.ok(triggered);
  assert.equal(next.confrontation.remaining.octopus.includes(triggered.color), false);
  assert.equal(next.confrontation.remaining.shark.length, 2);
  assert.equal(next.confrontation.remaining.shark.includes(triggered.color), false);
  assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(before)), hostileCmd), r);
  assertInventory(next);
});

test('Hostile rejects invalid roles/stale/repeated commands and never invents a missing pair (B6-2)', () => {
  const { s, hostile } = hostileSetup();
  const bought = applyCommand(s, { type: 'SHARK_BUY_CARD', marketCardId: hostile.id }).state;
  bought.phase = 'shark-move';
  const cmd = getView(bought, 'shark').legalCommands.find(c => c.type === 'SHARK_HOSTILE');
  assert.ok(cmd, 'SHARK_HOSTILE must also be offered in shark-move');
  const wrongRole = applyCommand(bought, { ...cmd, role: 'octopus' });
  assert.equal(wrongRole.events[0]?.type, 'COMMAND_REJECTED');
  assert.deepEqual(wrongRole.state, bought);
  const stale = applyCommand(bought, { ...cmd, cardId: 'shark-missing' });
  assert.equal(stale.events[0]?.type, 'COMMAND_REJECTED');
  assert.deepEqual(stale.state, bought);
  const once = applyCommand(bought, cmd).state;
  const repeat = applyCommand(once, cmd);
  assert.equal(repeat.events[0]?.type, 'COMMAND_REJECTED');
  assert.deepEqual(repeat.state, once);

  const missing = hostileSetup({ octopus: ['yellow'], shark: ['red'] });
  const mBought = applyCommand(missing.s, { type: 'SHARK_BUY_CARD', marketCardId: missing.hostile.id }).state;
  const mCmd = getView(mBought, 'shark').legalCommands.find(c => c.type === 'SHARK_HOSTILE');
  const mr = applyCommand(mBought, mCmd);
  const trig = mr.events.find(e => e.type === 'HOSTILE_TRIGGERED');
  assert.ok(trig);
  assert.equal(trig.color, 'yellow');
  assert.equal(trig.sharkTrashed, false);
  assert.deepEqual(mr.state.confrontation.remaining.shark, ['red']);
  assert.equal(mr.state.confrontation.remaining.octopus.includes('yellow'), false);

  const empty = hostileSetup({ octopus: [], shark: ['yellow'] });
  const eBought = applyCommand(empty.s, { type: 'SHARK_BUY_CARD', marketCardId: empty.hostile.id }).state;
  assert.ok(!getView(eBought, 'shark').legalCommands.some(c => c.type === 'SHARK_HOSTILE'));
  const eRej = applyCommand(eBought, { type: 'SHARK_HOSTILE', cardId: empty.hostile.id });
  assert.equal(eRej.events[0]?.type, 'COMMAND_REJECTED');
  assert.deepEqual(eRej.state.confrontation.remaining.shark, ['yellow']);
  assertInventory(eRej.state);
});

test('规则 15（方案 B）：仅剩最后 1 对同色对峙牌时仍可购买「敌视」拿蓝骰，SHARK_HOSTILE 禁用且打击跳过盲选获胜', () => {
  const { s, hostile } = hostileSetup({ octopus: ['turquoise'], shark: ['turquoise'] });
  const buy = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_BUY_CARD' && c.marketCardId === hostile.id);
  assert.ok(buy, '方案 B 下仍允许花费 10 点购买敌意获取 1 颗水流骰');
  const rngBefore = s.rng;
  const bagBefore = s.shark.bag.length;
  const res = applyCommand(s, buy);
  assert.ok(!res.events.some(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(res.events));
  const next = res.state;
  const bought = next.shark.cards.find(c => c.physicalId === 'shark-S3-3');
  assert.equal(bought.used, false);
  assert.equal(next.shark.bag.length, bagBefore + 1, '仍应从供应获得 1 颗蓝色水流骰');
  assert.equal(next.rng, rngBefore, '不得消耗 rng');
  assert.ok(!getView(next, 'shark').legalCommands.some(c => c.type === 'SHARK_HOSTILE'));
  const denied = applyCommand(next, { type: 'SHARK_HOSTILE', cardId: bought.id });
  assert.equal(denied.events[0]?.type, 'COMMAND_REJECTED');
  assert.deepEqual(next.confrontation.remaining, { octopus: ['turquoise'], shark: ['turquoise'] });
  assertInventory(next);

  // 随后在行动阶段用红骰打击章鱼：跳过盲选直接判鲨鱼胜
  next.phase = 'shark-actions';
  next.activeRole = 'shark';
  next.shark.position.space = 2;
  const red = next.shark.bag.splice(next.shark.bag.findIndex(d => d.color === 'strike'), 1)[0];
  red.value = 6;
  next.shark.pool = [red];
  moveOctopusTo(next, 'kelp-n');
  let cur = applyCommand(next, { type: 'STRIKE', dieId: red.id, zoneId: 'kelp-n' }).state;
  cur = applyCommand(cur, { type: 'END_ACTION_PLACEMENT' }).state;
  const finalRes = applyCommand(cur, { type: 'REVEAL_ACTION', dieId: red.id, zoneId: 'kelp-n' });
  assert.equal(finalRes.state.phase, 'gameover');
  assert.equal(finalRes.state.winner, 'shark');
  assert.equal(finalRes.state.confrontation.lastResult.autoMatched, true);
  assertInventory(finalRes.state);
});
