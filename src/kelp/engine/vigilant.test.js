import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,applyCommand,getView} from './kelp-engine.js';
import {createInteraction} from '../interaction/interaction.js';

test('Vigilant saves a rolled die outside the pool and places it unchanged on a later turn',()=>{
  const s=createGame(42); s.activeRole='shark'; s.phase='shark-draw';
  s.shark.cards=[{id:'v',cardId:'vigilant',used:false}];
  const rolled=applyCommand(applyCommand(s,{type:'DRAW_AND_ROLL'}).state,{type:'ROLL_DRAWN_DICE'}).state;
  const cmd=getView(rolled,'shark').legalCommands.find(c=>c.type==='SHARK_VIGILANT');
  assert.ok(cmd);
  const app=createInteraction(rolled,'shark'); app.beginCommandChoice(cmd); app.commitCommandChoice(); app.confirm();
  const saved=applyCommand(rolled,cmd).state;
  const die=rolled.shark.pool.find(d=>d.id===cmd.dieId);
  assert.equal(saved.shark.cards[0].used,true);
  assert.deepEqual(saved.shark.cards[0].savedDie,die);
  assert.ok(!saved.shark.pool.some(d=>d.id===die.id));
  assert.ok(!getView(saved,'shark').legalCommands.some(c=>c.dieId===die.id && c.type==='PLACE_CURRENT'));
  assert.ok(applyCommand(saved,cmd).events.some(e=>e.type==='COMMAND_REJECTED'));
  const later=structuredClone(saved); later.turn+=2; later.shark.cards[0].savedDie={id:'saved',color:'current',value:4};
  const place=getView(later,'shark').legalCommands.find(c=>c.type==='PLACE_CURRENT'&&c.dieId==='saved');
  assert.ok(place);
  const result=applyCommand(later,place);
  assert.equal(result.state.currentSpaces.find(x=>x.id===place.spaceId).value,4);
  assert.equal(result.state.shark.cards[0].savedDie,null);
});


test('Vigilant enforces ownership, timing, role and saved dice cannot be rerolled or used as pool dice',()=>{
  const s=createGame(9); s.activeRole='shark'; s.phase='shark-move'; s.shark.drawWindow=true;
  s.shark.cards=[{id:'v',cardId:'vigilant',used:false}]; s.shark.pool=[{id:'d',color:'search',value:6}];
  const cmd={type:'SHARK_VIGILANT',cardId:'v',dieId:'d'};
  for(const bad of [{...cmd,role:'octopus'},{...cmd,cardId:'fake'},{...cmd,dieId:'fake'}]) assert.ok(applyCommand(s,bad).events.some(e=>e.type==='COMMAND_REJECTED'));
  const late=structuredClone(s);late.shark.drawWindow=false;
  assert.ok(applyCommand(late,cmd).events.some(e=>e.type==='COMMAND_REJECTED'));
  const saved=applyCommand(s,cmd).state; saved.turn+=2; saved.shark.growth[0].active=true;
  assert.ok(!getView(saved,'shark').legalCommands.some(c=>c.type==='REROLL'&&c.dieIds.includes('d')));
  assert.ok(applyCommand(saved,{type:'REROLL',dieIds:['d']}).events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.ok(!getView(saved,'octopus').legalCommands.some(c=>c.dieId==='d'));
});

test('Vigilant search and strike dice are placed directly from the card, never into the pool',()=>{
  for(const color of ['search','strike']) {
    const s=applyCommand(createGame(31),{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state;s.pendingSetup=null;s.activeRole='shark';s.phase='shark-actions';s.turn=3;s.shark.position.space=2;s.shark.pool=[];
    s.shark.cards=[{id:'v',cardId:'vigilant',used:true,savedTurn:1,savedDie:{id:'saved',color,value:6}}];
    const type=color==='search'?'SEARCH':'STRIKE';
    const cmd=getView(s,'shark').legalCommands.find(c=>c.type===type&&c.dieId==='saved');assert.ok(cmd);
    assert.ok(applyCommand(s,{...cmd,role:'octopus'}).events.some(e=>e.type==='COMMAND_REJECTED'));
    const app=createInteraction(s,'shark');app.selectCommand(cmd);app.confirm();
    assert.equal(app.view().game.shark.cards[0].savedDie,null);
    assert.equal(app.view().game.shark.pool.length,0);
  }
});
