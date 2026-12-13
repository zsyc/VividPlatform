import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyCommand, getView } from './kelp-engine.js';

function base(phase) {
  const s = createGame(42); s.shark.position = { space: 0, facing: 'center', incoming: null }; s.activeRole = 'shark'; s.phase = phase;
  return s;
}
function legal(s, type) {
  const cmd = getView(s, 'shark').legalCommands.find(c => c.type === type);
  assert.ok(cmd, `missing legal ${type}`);
  return cmd;
}
function fixtures() {
  const draw = base('shark-draw');
  const recycle = base('shark-draw'); recycle.shark.bag = [{id:'only', color:'search'}];
  recycle.currentSpaces.forEach((space, i) => { space.value = i < 2 ? 1 : null; });
  const recycleState = applyCommand(recycle, {type:'DRAW_AND_ROLL'}).state;
  const pre = applyCommand(draw, {type:'DRAW_AND_ROLL'}).state;
  const move = applyCommand(pre, {type:'ROLL_DRAWN_DICE'}).state;
  const reroll = structuredClone(move); reroll.shark.growth.forEach(g => { g.active = true; g.filled = 3; });
  const daring = base('shark-move'); daring.shark.drawWindow = true; daring.shark.pool = [{id:'red',color:'strike',value:2},{id:'blue',color:'current',value:3}]; daring.shark.cards = [{id:'d',cardId:'daring',used:false}];
  const agile = structuredClone(daring); agile.shark.cards = [{id:'a',cardId:'agile',used:false}];
  const moved = applyCommand(agile, legal(agile, 'MOVE')).state; moved.phase = 'shark-move';
  const hungry = structuredClone(move); hungry.shark.cards = [{id:'h',cardId:'hungry',used:false}];
  const relentless = structuredClone(move); relentless.shark.cards = [{id:'r',cardId:'relentless',used:false}];
  const actions = base('shark-actions');
  const store = base('shark-actions'); store.shark.storedEnergy = Array.from({length:2},(_,i)=>({id:`e${i}`,color:'current',value:1})); store.shark.pool = [{id:'p1',color:'current',value:2},{id:'p2',color:'search',value:4}];
  const storeChoice = applyCommand(store,{type:'END_SHARK_TURN'}).state;
  const energy = base('shark-energy'); energy.shark.storedEnergy = [{id:'e',color:'current',value:5}];
  const card = id => ({id,cardId:id,name:id,cost:1,dice:[],effect:null,dataStatus:'test-fixture'});
  energy.shark.market = [card('a'),card('b')]; energy.shark.deck = [card('c')]; energy.shark.marketDataComplete = true;
  return [
    [draw, legal(draw,'DRAW_AND_ROLL')], [recycleState,legal(recycleState,'RECYCLE_CURRENT')],
    [pre,legal(pre,'ROLL_DRAWN_DICE')], [reroll,{type:'REROLL',dieIds:[reroll.shark.pool[0].id]}],
    [moved,legal(moved,'SHARK_AGILE')], [daring,legal(daring,'SHARK_DARING')],
    [hungry,legal(hungry,'SHARK_HUNGRY')], [relentless,legal(relentless,'SHARK_RELENTLESS')],
    [move,legal(move,'MOVE')], [actions,{type:'END_SHARK_TURN'}],
    [storeChoice,legal(storeChoice,'STORE_ENERGY_DICE')], [energy,legal(energy,'SHARK_BUY_CARD')],
    [energy,legal(energy,'SHARK_REFRESH_CARD')], [energy,legal(energy,'END_SHARK_ENERGY')],
  ];
}

test('shark commands reject explicit conflicting roles without changing state or RNG; omitted role remains compatible', () => {
  for (const [state, command] of fixtures()) {
    const before = structuredClone(state);
    const legacy = applyCommand(state, command);
    assert.ok(!legacy.events.some(e => e.type === 'COMMAND_REJECTED'), `${command.type}: ${JSON.stringify(legacy.events)}`);
    const explicit = applyCommand(state, {...command, role:'shark'});
    assert.ok(!explicit.events.some(e => e.type === 'COMMAND_REJECTED'), command.type);
    for (const role of ['octopus', null, 'invalid']) {
      const result = applyCommand(state, {...command, role});
      assert.equal(result.events[0]?.type, 'COMMAND_REJECTED', `${command.type} role=${role}`);
      assert.deepEqual(result.state, before, command.type);
      assert.equal(result.state.rng, before.rng, command.type);
      assert.deepEqual(state, before, command.type);
    }
  }
});
