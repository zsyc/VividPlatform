import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame, applyCommand, getView} from './kelp-engine.js';
import {createInteraction} from '../interaction/interaction.js';

test('Reactive exchanges two drawn dice for a chosen die after draw and before roll', () => {
  let s=createGame(42); s.activeRole='shark'; s.phase='shark-draw';
  s.shark.cards=[{id:'react',cardId:'reactive',used:false}];
  s.shark.bag=[{id:'a',color:'current'},{id:'b',color:'search'},{id:'c',color:'strike'}];
  s=applyCommand(s,{type:'DRAW_AND_ROLL'}).state;
  const returned=s.shark.drawnDice.map(d=>d.id), replacement=s.shark.bag[0].id;
  const cmd=getView(s,'shark').legalCommands.find(c=>c.type==='SHARK_REACTIVE' && c.replacementDieId===replacement);
  assert.ok(cmd);
  assert.deepEqual(cmd.returnDieIds,returned);
  const app=createInteraction(s,'shark'); app.beginCommandChoice(cmd); app.commitCommandChoice(); app.confirm();
  const r=applyCommand(s,cmd);
  assert.equal(r.state.phase,'shark-pre-roll');
  assert.deepEqual(r.state.shark.drawnDice.map(d=>d.id),[replacement]);
  assert.deepEqual(new Set(r.state.shark.bag.map(d=>d.id)),new Set(returned));
  assert.equal(r.state.shark.cards[0].used,true);
  assert.deepEqual(app.view().game.shark.drawnDice,r.state.shark.drawnDice);
  const rolled=applyCommand(r.state,{type:'ROLL_DRAWN_DICE'}).state;
  assert.equal(rolled.shark.pool.length,1);
});

test('Reactive enforces timing, distinct drawn dice, card ownership, role and bag choice', () => {
  let s=createGame(11); s.activeRole='shark'; s.phase='shark-draw';
  s.shark.cards=[{id:'r',cardId:'reactive',used:false}];
  s.shark.bag=[{id:'a',color:'current'},{id:'b',color:'search'},{id:'c',color:'strike'}];
  const before=structuredClone(s);
  s=applyCommand(s,{type:'DRAW_AND_ROLL'}).state;
  const cmd=getView(s,'shark').legalCommands.find(c=>c.type==='SHARK_REACTIVE');
  const rejected=(state,command)=>assert.ok(applyCommand(state,command).events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.ok(!getView(s,'octopus').legalCommands.some(c=>c.type==='SHARK_REACTIVE'));
  rejected(before,cmd);
  rejected(s,{...cmd,role:'octopus'});
  rejected(s,{...cmd,cardId:'missing'});
  rejected(s,{...cmd,returnDieIds:[cmd.returnDieIds[0],cmd.returnDieIds[0]]});
  rejected(s,{...cmd,returnDieIds:[cmd.returnDieIds[0],s.shark.bag[0].id]});
  rejected(s,{...cmd,replacementDieId:'missing'});
  const used=applyCommand(s,cmd).state;
  rejected(used,cmd);
  const rolled=applyCommand(s,{type:'ROLL_DRAWN_DICE'}).state;
  rejected(rolled,cmd);
  assert.ok(!getView(rolled,'shark').legalCommands.some(c=>c.type==='SHARK_REACTIVE'));
});

test('Reactive can choose a returned die from an initially empty bag and leaves other drawn dice', () => {
  let s=createGame(12); s.activeRole='shark'; s.phase='shark-draw'; s.shark.growth[3].active=true;
  s.shark.cards=[{id:'r',cardId:'reactive',used:false}];
  s.shark.bag=[{id:'a',color:'current'},{id:'b',color:'search'},{id:'c',color:'strike'}];
  s=applyCommand(s,{type:'DRAW_AND_ROLL',drawExtra:true}).state;
  const options=getView(s,'shark').legalCommands.filter(c=>c.type==='SHARK_REACTIVE');
  assert.equal(options.length,6);
  const cmd=options.find(c=>c.replacementDieId===c.returnDieIds[0]);
  const r=applyCommand(s,cmd);
  assert.equal(r.state.shark.drawnDice.length,2);
  assert.ok(r.state.shark.drawnDice.some(d=>d.id===cmd.replacementDieId));
  assert.equal(r.state.shark.bag.length,1);
  assert.equal(r.state.rng,s.rng);
  assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),cmd),r);
});
