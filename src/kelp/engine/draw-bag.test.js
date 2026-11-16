import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame, applyCommand, getView} from './kelp-engine.js';
import {createInteraction} from '../interaction/interaction.js';

function fixture() { const s=createGame(42); s.activeRole='shark'; s.phase='shark-draw'; return s; }
test('standard draw shakes the bag and replays deterministically', () => {
  const s=fixture(); s.shark.bag=[{id:'a',color:'current'},{id:'b',color:'search'},{id:'c',color:'strike'},{id:'d',color:'current'}];
  const r=applyCommand(s,{type:'DRAW_AND_ROLL'});
  assert.notDeepEqual(r.state.shark.drawnDice.map(d=>d.id),['a','b']);
  assert.deepEqual(r,applyCommand(s,{type:'DRAW_AND_ROLL'}));
});
test('empty bag recycles one current at a time via interaction', () => {
  const s=fixture(); s.shark.bag=[]; s.currentSpaces.forEach((space,i)=>(space.value=i<3?1:null,space.die=i<3?{id:`fixture-current-${i}`,color:"current",value:1}:null));
  const app=createInteraction(s,'shark'); app.execute({type:'DRAW_AND_ROLL'});
  let options=app.view().game.legalCommands; assert.equal(options.length,3);
  assert.throws(()=>app.execute({type:'RECYCLE_CURRENT',spaceId:'invalid'}));
  app.execute(options[0]); options=app.view().game.legalCommands; assert.equal(options.length,2);
  app.execute(options[0]); assert.equal(app.view().game.phase,'shark-pre-roll');
  app.execute({type:'ROLL_DRAWN_DICE'}); assert.equal(app.view().game.shark.pool.length,2);
});
test('growth requires an explicit draw choice and two dice never block on a third', () => {
  const s=fixture(); s.shark.growth[3].active=true; s.shark.bag=[{id:'only',color:'search'}];
  s.currentSpaces.forEach((space,i)=>(space.value=i===0?1:null,space.die=i===0?{id:`fixture-current-${i}`,color:"current",value:1}:null));
  const choices=getView(s,'shark').legalCommands.filter(c=>c.type==='DRAW_AND_ROLL');
  assert.deepEqual(choices.map(c=>c.drawExtra),[false,true]);
  assert.ok(applyCommand(s,{type:'DRAW_AND_ROLL'}).events.some(e=>e.type==='COMMAND_REJECTED'));
  const app=createInteraction(s,'shark'); assert.throws(()=>app.execute({type:'DRAW_AND_ROLL'}));
  app.beginCommandChoice(choices[1]); app.commitCommandChoice(); app.confirm();
  assert.equal(app.view().game.shark.drawnDice.length,1);
  app.execute(app.view().game.legalCommands.find(c=>c.type==='RECYCLE_CURRENT'));
  assert.equal(app.view().game.shark.drawnDice.length,2);
  assert.equal(app.view().game.phase,'shark-pre-roll');
  app.execute({type:'ROLL_DRAWN_DICE'}); assert.equal(app.view().game.shark.pool.length,2);
});
test('growth choice draws two or three, validates inputs, and reports unavailable extra', () => {
  const s=fixture(); s.shark.growth[3].active=true;
  s.shark.bag=['a','b','c'].map(id=>({id,color:'search'}));
  for (const choice of [false,true]) {
    const cmd={type:'DRAW_AND_ROLL',drawExtra:choice};
    const app=createInteraction(s,'shark'); app.execute(cmd);
    const r=applyCommand(s,cmd);
    assert.equal(r.state.shark.drawnDice.length,choice?3:2);
    assert.deepEqual(r,applyCommand(JSON.parse(JSON.stringify(s)),cmd));
    assert.equal(app.view().game.shark.drawnDice.length,choice?3:2);
  }
  for (const drawExtra of [null,1,'true'])
    assert.ok(applyCommand(s,{type:'DRAW_AND_ROLL',drawExtra}).events.some(e=>e.type==='COMMAND_REJECTED'));
  const locked=fixture();
  assert.ok(applyCommand(locked,{type:'DRAW_AND_ROLL',drawExtra:true}).events.some(e=>e.type==='COMMAND_REJECTED'));
  s.shark.bag.pop(); s.currentSpaces.forEach(space=>space.value=1);
  const r=applyCommand(s,{type:'DRAW_AND_ROLL',drawExtra:true});
  assert.equal(r.state.phase,'shark-pre-roll');
  assert.equal(r.state.shark.drawnDice.length,2);
  assert.ok(r.events.some(e=>e.type==='EXTRA_DIE_UNAVAILABLE'));
  assert.equal(r.state.currentSpaces.filter(space=>space.value!==null).length,s.currentSpaces.length);
});
test('prior state version is explicitly rejected rather than silently replayed under changed RNG rules', () => {
  const s=fixture(); s.version='kelp-day-v15-graph-6-shuffled-draw';
  assert.throws(()=>getView(s,'shark'),/旧版存档/);
  assert.ok(applyCommand(s,{type:'DRAW_AND_ROLL'}).events.some(e=>e.type==='COMMAND_REJECTED'));
});
