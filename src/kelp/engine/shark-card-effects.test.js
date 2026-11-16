import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, getView } from './kelp-engine.js';
import { CARD_CATALOG } from './card-catalog.js';
import { createInteraction } from '../interaction/interaction.js';
import { DAY_V15_PORTS } from '../geometry/day-v15-ports.js';

// Constructed card/dice states: no printed cost or granted dice are asserted.
function fixture() {
  const s = createGame(7);
  s.activeRole = 'shark'; s.phase = 'shark-move'; s.shark.drawWindow = true;
  s.shark.cards = [{ id: 'fixture-daring', cardId: 'daring', name: 'Daring', used: false, dataStatus: 'test-fixture' }];
  s.shark.pool = [{ id:'red', color:'strike', value:2 }, { id:'blue', color:'current', value:3 }];
  return s;
}

test('23真实鲨鱼实体绑定目录费用/骰子/机制且副本不合并',()=>{
 const s=createGame(17),all=[...s.shark.market,...s.shark.deck];
 assert.equal(all.length,23);assert.equal(new Set(all.map(c=>c.physicalId)).size,23);
 for(const card of all){
  const face=CARD_CATALOG.find(c=>c.physicalId===card.physicalId);assert.ok(face);
  assert.equal(card.cost,face.energyCost.value);assert.deepEqual(card.dice,face.grantedDice.colors);
  assert.equal(card.name,face.name);assert.equal(card.used,false);
 }
 const byId=id=>all.find(c=>c.physicalId===id);
 assert.deepEqual(byId('shark-S4-3').dice,['current','search']);
 assert.equal(byId('shark-S1-6').cardId,'ruthless');assert.equal(byId('shark-S1-6').effect.maxIncrease,2);
 assert.equal(byId('shark-S4-1').effect.maxIncrease,3);assert.equal(byId('shark-S1-4').cardId,'none');
 assert.equal(byId('shark-S2-2').cardId,'fraud');assert.equal(byId('shark-S3-3').cardId,'hostile');assert.equal(byId('shark-S3-4').cardId,'cunning');assert.equal(byId('shark-S3-5').cardId,'adventure');
 const view=getView(s,'shark').shark.cards;assert.deepEqual(view,[]);
});
function takeRealShark(s,id){for(const pile of [s.shark.market,s.shark.deck]){const i=pile.findIndex(c=>c.physicalId===id);if(i>=0)return pile.splice(i,1)[0];}throw new Error(`missing ${id}`);}
test('Ruthless真实实体按S1-6/S4-1参数增加点数，S1-4无效果',()=>{
 for(const [id,max] of [['shark-S1-6',2],['shark-S4-1',3]]){let s=createGame(17);const card=takeRealShark(s,id);s.shark.cards=[card];s.phase='shark-move';s.activeRole='shark';s.shark.drawWindow=true;s.shark.pool=[{id:'real-die',color:'search',value:3}];
  const cmd=getView(s,'shark').legalCommands.find(c=>c.type==='SHARK_RUTHLESS'&&c.cardId===card.id&&c.increase===max);assert.ok(cmd,`${id}应有${max}增量`);const r=applyCommand(s,cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(r.state.shark.pool[0].value,3+max);assert.equal(r.state.shark.cards[0].used,true);assert.ok(applyCommand(r.state,cmd).events.some(e=>e.type==='COMMAND_REJECTED'));}
 let s=createGame(17);const none=takeRealShark(s,'shark-S1-4');s.shark.cards=[none];s.phase='shark-move';s.activeRole='shark';s.shark.drawWindow=true;s.shark.pool=[{id:'d',color:'strike',value:2}];
 assert.ok(!getView(s,'shark').legalCommands.some(c=>c.type==='SHARK_RUTHLESS'));
});
test('Daring: before movement sacrifice another pool die and set strike die to six once', () => {
  const s = fixture();
  const legal = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_DARING');
  assert.ok(legal);
  assert.equal(legal.cardId, 'fixture-daring');
  assert.equal(legal.hungerDieId, 'blue');
  assert.equal(legal.strikeDieId, 'red');
  assert.ok(!getView(s, 'octopus').legalCommands.some(c => c.type === 'SHARK_DARING'));
  const r = applyCommand(s, legal);
  assert.equal(r.state.shark.pool.find(d => d.id === 'red').value, 6);
  assert.deepEqual(r.state.shark.hunger, [{id:'blue',color:'current',value:3}]);
  assert.equal(r.state.shark.cards[0].used, true);
  assert.ok(!getView(r.state, 'shark').legalCommands.some(c => c.type === 'SHARK_DARING'));
  assert.ok(applyCommand(r.state, legal).events.some(e => e.type === 'COMMAND_REJECTED'));
  assert.equal(s.shark.pool.length, 2);
});

test('Daring command is executable through interaction and rejected for wrong role or forged dice', () => {
  const s = fixture();
  const command = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_DARING');
  const app = createInteraction(s, 'shark');
  app.selectCommand(command); app.confirm();
  assert.equal(app.view().game.shark.cards[0].used, true);
  assert.ok(applyCommand(s, { ...command, hungerDieId:'red' }).events.some(e => e.type === 'COMMAND_REJECTED'));
  s.activeRole = 'octopus';
  assert.ok(!getView(s, 'shark').legalCommands.some(c => c.type === 'SHARK_DARING'));
  assert.ok(applyCommand(s, command).events.some(e => e.type === 'COMMAND_REJECTED'));
});

test('Daring cannot be used after movement or without another die; seventh hunger immediately ends game', () => {
  const s = fixture();
  const command = getView(s, 'shark').legalCommands.find(c => c.type === 'SHARK_DARING');
  s.phase = 'shark-actions';
  assert.ok(applyCommand(s, command).events.some(e => e.type === 'COMMAND_REJECTED'));
  s.phase = 'shark-move'; s.shark.pool = [s.shark.pool[0]];
  assert.ok(!getView(s, 'shark').legalCommands.some(c => c.type === 'SHARK_DARING'));
  const lethal = fixture(); lethal.shark.hunger = [1,1,1,1,1,1].map((value,i)=>({id:`fixture-hunger-${i}`,color:'strike',value}));
  const r = applyCommand(lethal, command);
  assert.equal(r.state.phase, 'gameover');
  assert.equal(r.state.winner, 'octopus');
  assert.equal(r.state.shark.pool[0].value, 2);
});

test('Hungry draws and rolls one extra die only in draw and roll window, once', () => {
  const s = createGame(42); s.activeRole = 'shark'; s.phase = 'shark-draw';
  s.shark.cards = [{id:'fixture-hungry',cardId:'hungry',used:false,dataStatus:'test-fixture'}];
  const rolled = applyCommand(applyCommand(s, {type:'DRAW_AND_ROLL'}).state, {type:'ROLL_DRAWN_DICE'}).state;
  const command = getView(rolled,'shark').legalCommands.find(c=>c.type==='SHARK_HUNGRY');
  assert.ok(command);
  const app=createInteraction(rolled,'shark');
  app.selectCommand(command); app.confirm();
  assert.equal(app.view().game.shark.cards[0].used,true);
  const r = applyCommand(rolled,command);
  assert.equal(r.state.shark.pool.length,rolled.shark.pool.length+1);
  assert.equal(r.state.shark.bag.length,rolled.shark.bag.length-1);
  assert.equal(r.state.shark.cards[0].used,true);
  assert.ok(!getView(r.state,'shark').legalCommands.some(c=>c.type==='SHARK_HUNGRY'));
  assert.ok(applyCommand(r.state,command).events.some(e=>e.type==='COMMAND_REJECTED'));
  const late=structuredClone(rolled); late.phase='shark-actions';
  assert.ok(applyCommand(late,command).events.some(e=>e.type==='COMMAND_REJECTED'));
});

// Constructed owned card and pool; printed price and granted dice are unknown.
test('Relentless rerolls one or two distinct pool dice during draw window once', () => {
  const s=createGame(42); s.activeRole='shark'; s.phase='shark-draw';
  s.shark.cards=[{id:'fixture-relentless',cardId:'relentless',used:false,dataStatus:'test-fixture'}];
  const rolled=applyCommand(applyCommand(s,{type:'DRAW_AND_ROLL'}).state,{type:'ROLL_DRAWN_DICE'}).state;
  const options=getView(rolled,'shark').legalCommands.filter(c=>c.type==='SHARK_RELENTLESS');
  const command=options.find(c=>c.dieIds.length===2);
  assert.ok(command); assert.ok(options.some(c=>c.dieIds.length===1));
  const app=createInteraction(rolled,'shark'); app.selectCommand(command); app.confirm();
  assert.equal(app.view().game.shark.cards[0].used,true);
  const r=applyCommand(rolled,command);
  assert.equal(r.state.shark.cards[0].used,true);
  assert.equal(r.state.shark.rerollsUsed,rolled.shark.rerollsUsed);
  assert.ok(r.events.some(e=>e.type==='SHARK_CARD_USED'));
  assert.ok(applyCommand(r.state,command).events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.ok(applyCommand(rolled,{...command,dieIds:[command.dieIds[0],command.dieIds[0]]}).events.some(e=>e.type==='COMMAND_REJECTED'));
  const late=structuredClone(rolled); late.shark.drawWindow=false;
  assert.ok(!getView(late,'shark').legalCommands.some(c=>c.type==='SHARK_RELENTLESS'));
  assert.ok(applyCommand(late,command).events.some(e=>e.type==='COMMAND_REJECTED'));
  const wrong=structuredClone(rolled); wrong.activeRole='octopus';
  assert.ok(applyCommand(wrong,command).events.some(e=>e.type==='COMMAND_REJECTED'));
});

// Command templates must preserve card and dice identity through the interaction draft.
test('Relentless supports the interaction command-template confirmation path', () => {
  const s=createGame(42); s.activeRole='shark'; s.phase='shark-draw';
  s.shark.cards=[{id:'fixture-relentless',cardId:'relentless',used:false,dataStatus:'test-fixture'}];
  const rolled=applyCommand(applyCommand(s,{type:'DRAW_AND_ROLL'}).state,{type:'ROLL_DRAWN_DICE'}).state;
  const app=createInteraction(rolled,'shark');
  const command=app.view().game.legalCommands.find(c=>c.type==='SHARK_RELENTLESS');
  app.beginCommandChoice(command); app.commitCommandChoice(); app.confirm();
  assert.equal(app.view().game.shark.cards[0].used,true);
});

test('Hungry shakes bag before drawing and preserves deterministic replay', () => {
  const s=fixture(); s.shark.drawWindow=true;
  s.shark.cards=[{id:'h',cardId:'hungry',used:false}];
  s.shark.bag=[{id:'first',color:'current'},{id:'second',color:'strike'},{id:'third',color:'search'}];
  const picked=new Set();
  for(let rng=1;rng<=20;rng++) { const state=structuredClone(s); state.rng=rng; const cmd={type:'SHARK_HUNGRY',cardId:'h'}; const a=applyCommand(state,cmd), b=applyCommand(state,cmd); assert.deepEqual(a,b); picked.add(a.state.shark.pool.at(-1).id); }
  assert.ok(picked.size>1);
});

test('Hungry on empty bag lets shark choose a current and rolls exactly one extra die', () => {
  const s=fixture(); s.shark.drawWindow=true; s.shark.bag=[];
  s.shark.cards=[{id:'h',cardId:'hungry',used:false}];
  s.currentSpaces.forEach(x=>x.value=null); s.currentSpaces[2].value=1; s.currentSpaces[5].value=4; s.currentSpaces[2].die={id:'fixture-current-2',color:'current',value:1}; s.currentSpaces[5].die={id:'fixture-current-5',color:'current',value:4};
  const cmds=getView(s,'shark').legalCommands.filter(c=>c.type==='SHARK_HUNGRY');
  assert.deepEqual(cmds.map(c=>c.spaceId),[s.currentSpaces[2].id,s.currentSpaces[5].id]);
  const cmd=cmds[1]; const app=createInteraction(s,'shark'); app.beginCommandChoice(cmd); app.commitCommandChoice(); app.confirm();
  const r=applyCommand(s,cmd); assert.equal(r.state.shark.pool.length,3); assert.equal(r.state.currentSpaces[2].value,1); assert.equal(r.state.currentSpaces[5].value,null); assert.equal(r.state.shark.cards[0].used,true);
  assert.deepEqual(app.view().game.shark.pool,r.state.shark.pool);
  assert.ok(applyCommand(s,{type:'SHARK_HUNGRY',cardId:'h',spaceId:'bad'}).events.some(e=>e.type==='COMMAND_REJECTED'));
  const restored=JSON.parse(JSON.stringify(s)); assert.deepEqual(applyCommand(restored,cmd),r);
});


test('Observant ignores a revealed trap without applying its effect and is shark-only', () => {
  const s=fixture(); s.phase='trap'; s.pendingTrap={type:'discard-1-current',zoneId:'center'};
  s.currentSpaces[0].value=4; s.shark.cards=[{id:'obs',cardId:'observant',used:false}];
  const cmd=getView(s,'shark').legalCommands.find(c=>c.type==='SHARK_OBSERVANT');
  assert.ok(cmd); assert.ok(getView(s,'shark').decisionRoles.includes('shark'));
  assert.ok(!getView(s,'octopus').legalCommands.some(c=>c.type==='SHARK_OBSERVANT'));
  const app=createInteraction(s,'shark'); app.beginCommandChoice(cmd); app.commitCommandChoice(); app.confirm();
  const r=applyCommand(s,{...cmd,role:'shark'});
  assert.equal(r.state.phase,'shark-actions'); assert.equal(r.state.pendingTrap,null);
  assert.equal(r.state.currentSpaces[0].value,4); assert.equal(r.state.shark.cards[0].used,true);
  assert.equal(app.view().game.phase,'shark-actions');
  assert.ok(applyCommand(s,{...cmd,role:'octopus'}).events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.ok(applyCommand(r.state,{...cmd,role:'shark'}).events.some(e=>e.type==='COMMAND_REJECTED'));
});


test('Observant trap window gives shark priority to use or decline before octopus chooses', () => {
  const s=fixture(); s.phase='trap'; s.pendingTrap={type:'discard-1-current',zoneId:'center'};
  s.currentSpaces[0].value=4; s.shark.cards=[{id:'obs',cardId:'observant',used:false}];
  assert.ok(!getView(s,'octopus').legalCommands.some(c=>c.type==='RESOLVE_TRAP'));
  assert.ok(applyCommand(s,{type:'RESOLVE_TRAP',role:'octopus',choice:{spaceId:'cur-0'}}).events.some(e=>e.type==='COMMAND_REJECTED'));
  const cmd=getView(s,'shark').legalCommands.find(c=>c.type==='SHARK_SKIP_OBSERVANT'); assert.ok(cmd);
  const app=createInteraction(s,'shark'); app.selectCommand(cmd); app.confirm();
  assert.ok(app.view().game.shark.cards.some(c=>!c.used));
  app.setRole('octopus'); assert.ok(app.view().game.legalCommands.some(c=>c.type==='RESOLVE_TRAP'));
  const r=applyCommand(s,cmd); assert.equal(r.state.shark.cards[0].used,false);
  assert.ok(!getView(r.state,'shark').legalCommands.some(c=>c.type==='SHARK_OBSERVANT'));
  assert.ok(!applyCommand(r.state,{type:'RESOLVE_TRAP',role:'octopus',choice:{spaceId:'cur-0'}}).events.some(e=>e.type==='COMMAND_REJECTED'));
});


test('Agile reverses heading before moving, once, through command-template interaction', () => {
  let s=fixture(); s.shark.cards=[];
  const first=getView(s,'shark').legalCommands.find(c=>c.type==='MOVE');
  assert.ok(first); s=applyCommand(s,first).state; s.phase='shark-move';
  s.shark.cards=[{id:'ag',cardId:'agile',used:false}];
  const prior=getView(s,'shark').legalCommands.filter(c=>c.type==='MOVE');
  const cmd=getView(s,'shark').legalCommands.find(c=>c.type==='SHARK_AGILE'); assert.ok(cmd);
  const app=createInteraction(s,'shark'); app.beginCommandChoice(cmd); app.commitCommandChoice(); app.confirm();
  const r=applyCommand(s,cmd); assert.equal(r.state.shark.cards[0].used,true);
  const after=getView(r.state,'shark').legalCommands.filter(c=>c.type==='MOVE');
  assert.ok(after.length); assert.notDeepEqual(after.map(c=>c.path),prior.map(c=>c.path));
  assert.deepEqual(app.view().game.legalCommands.filter(c=>c.type==='MOVE'),after);
  assert.ok(applyCommand(r.state,cmd).events.some(e=>e.type==='COMMAND_REJECTED'));
  const late=structuredClone(s); late.phase='shark-actions';
  assert.ok(applyCommand(late,cmd).events.some(e=>e.type==='COMMAND_REJECTED'));
});

// The existing turn model excludes only an exact 180-degree turn, not all obtuse turns.
test('Agile uses the same turn policy for the reversed heading', () => {
 let checked=0;
 for(let seed=1;seed<=30;seed++) {
  let s=fixture(); s.rng=seed;
  for(const move of getView(s,'shark').legalCommands.filter(c=>c.type==='MOVE')) {
   let a=applyCommand(s,move).state; a.phase='shark-move'; a.shark.cards=[{id:'ag',cardId:'agile',used:false}];
   const ports=DAY_V15_PORTS[`cur-${a.shark.position.space}`], incoming=ports.find(p=>p.id===a.shark.position.incoming);
   const candidate=ports.find(p=>p.id!==incoming.id && p.vector.x*incoming.vector.x+p.vector.y*incoming.vector.y<0 && p.vector.x*incoming.vector.x+p.vector.y*incoming.vector.y>-1+1e-10);
   if(!candidate) continue;
   const cmd=getView(a,'shark').legalCommands.find(c=>c.type==='SHARK_AGILE'); a=applyCommand(a,cmd).state;
   const paths=getView(a,'shark').legalCommands.filter(c=>c.type==='MOVE');
   if(paths.some(c=>c.path[0]===candidate.id)) {checked++; break;}
   assert.fail('non-opposite exit incorrectly excluded after reversal');
  }
  if(checked) break;
 }
 assert.ok(checked);
});
