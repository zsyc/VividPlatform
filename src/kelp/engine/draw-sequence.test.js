import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame, applyCommand, getView} from './kelp-engine.js';

test('draw available die before asking for a current, then expose pre-roll window', () => {
  const s=createGame(42); s.activeRole='shark'; s.phase='shark-draw';
  s.shark.bag=[{id:'only',color:'search'}];
  s.currentSpaces.forEach((space,i)=>(space.value=i<2?1:null,space.die=i<2?{id:`fixture-current-${i}`,color:"current",value:1}:null));
  const start=getView(s,'shark').legalCommands.find(c=>c.type==='DRAW_AND_ROLL');
  assert.ok(start); assert.equal(start.spaceIds,undefined);
  const first=applyCommand(s,start);
  assert.equal(first.state.shark.drawnDice[0].id,'only');
  assert.equal(first.state.shark.drawnDice[0].value,undefined);
  assert.equal(first.state.shark.bag.length,0);
  assert.equal(first.events.some(e=>e.type==='DICE_ROLLED'),false);
  const choices=getView(first.state,'shark').legalCommands;
  assert.equal(choices.filter(c=>c.type==='RECYCLE_CURRENT').length,2);
  assert.deepEqual(getView(first.state,'octopus').legalCommands,[]);
  const second=applyCommand(first.state,choices[0]);
  assert.equal(second.state.shark.drawnDice.length,2);
  assert.equal(second.events.some(e=>e.type==='DICE_ROLLED'),false);
  const roll=getView(second.state,'shark').legalCommands.find(c=>c.type==='ROLL_DRAWN_DICE');
  assert.ok(roll);
  const final=applyCommand(second.state,roll);
  assert.equal(final.state.shark.pool.length,2);
  assert.ok(final.state.shark.pool.every(d=>Number.isInteger(d.value)));
  assert.equal(final.state.phase,'shark-move');
  assert.deepEqual(final,applyCommand(second.state,roll));
});
