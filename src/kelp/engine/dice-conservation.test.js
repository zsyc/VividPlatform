import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame, applyCommand, getView} from './kelp-engine.js';

test('full growth track returns the actual search die to the bag', () => {
 let s=applyCommand(createGame(17),{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state; s.pendingSetup=null; s.phase='shark-actions'; s.activeRole='shark'; s.shark.position.space=2;
 const index=s.shark.bag.findIndex(d=>d.color==='search'); const die=s.shark.bag.splice(index,1)[0]; die.value=6; s.shark.pool=[die];
 s.shark.growth.forEach(t=>t.active=true);
 const cmd=getView(s,'shark').legalCommands.find(c=>c.type==='SEARCH'); assert.ok(cmd);
 s=applyCommand(s,cmd).state; s=applyCommand(s,{type:'END_ACTION_PLACEMENT'}).state;
 s=applyCommand(s,{type:'REVEAL_ACTION',dieId:die.id,zoneId:cmd.zoneId}).state;
 s=applyCommand(s,{type:'END_SHARK_TURN'}).state;
 assert.ok(s.shark.bag.some(d=>d.id===die.id && d.color===die.color));
});

function playerDice(s) {
 return [...s.shark.bag,...s.shark.pool,...(s.shark.drawnDice||[]),...s.shark.storedEnergy,...s.shark.hunger,...s.shark.cards.flatMap(c=>c.savedDie?[c.savedDie]:[]),...s.shark.growth.flatMap(t=>t.dice),...s.currentSpaces.flatMap(x=>x.die?[x.die]:[]),...s.stagedActions.map(x=>x.die),...s.pendingGrowth.map(x=>x.die),...(s.confrontation?.die?[s.confrontation.die]:[])];
}
function allDice(s) { return [...s.shark.supply,...playerDice(s)]; }
function conserved(s, playerIds) {
 const clone=JSON.parse(JSON.stringify(s));
 const all=allDice(clone); assert.ok(all.every(d=>d && typeof d.id==='string' && typeof d.color==='string' && Object.hasOwn(d,'value')));
 assert.equal(all.length,35,'全35颗实体骰必须始终存在');
 assert.equal(new Set(all.map(d=>d.id)).size,all.length);
 assert.equal(new Set(all.map(d=>d.id)).size,35);
 const player=playerDice(clone);
 assert.equal(new Set(player.map(d=>d.id)).size,player.length);
 assert.deepEqual(player.map(d=>d.id).sort(),playerIds);
 const supply=clone.shark.supply.map(d=>d.id);
 assert.equal(new Set(supply).size,supply.length);
 assert.equal(new Set([...player.map(d=>d.id),...supply]).size,35);
}
function conservedAll(s) {
 const clone=JSON.parse(JSON.stringify(s));
 const all=allDice(clone);
 assert.ok(all.every(d=>d && typeof d.id==='string' && typeof d.color==='string' && Object.hasOwn(d,'value')));
 assert.equal(all.length,35,'全35颗实体骰必须始终存在');
 assert.equal(new Set(all.map(d=>d.id)).size,35,'全35颗实体骰ID必须唯一');
 const player=playerDice(clone);
 const supply=clone.shark.supply.map(d=>d.id);
 assert.equal(new Set([...player.map(d=>d.id),...supply]).size,35,'player+supply 必须覆盖全部35颗');
 assert.equal(player.length+supply.length,35,'player 与 supply 不得重复或遗漏');
}
test('Vigilant preserves every physical die while a die is saved',()=>{
 let s=createGame(17), ids=s.shark.bag.map(d=>d.id).sort();
 s.phase='shark-move';s.activeRole='shark';s.shark.drawWindow=true;
 const die=s.shark.bag.splice(s.shark.bag.findIndex(d=>d.color==='current'),1)[0];die.value=4;s.shark.pool=[die];
 s.shark.cards=[{id:'v',cardId:'vigilant',used:false}];conserved(s,ids);
 const result=applyCommand(s,{type:'SHARK_VIGILANT',cardId:'v',dieId:die.id});
 assert.ok(!result.events.some(e=>e.type==='COMMAND_REJECTED'));s=result.state;
 assert.deepEqual(s.shark.cards[0].savedDie,die);conserved(s,ids);
});
for (const color of ['current','search','strike']) test(`Vigilant ${color} die keeps its identity across turns and placement`,()=>{
 let s=applyCommand(createGame(17),{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state,ids=s.shark.bag.map(d=>d.id).sort();
 s.pendingSetup=null; s.phase='shark-move';s.activeRole='shark';s.shark.drawWindow=true;s.shark.position.space=2;
 const die=s.shark.bag.splice(s.shark.bag.findIndex(d=>d.color===color),1)[0];die.value=6;s.shark.pool=[die];
 s.shark.cards=[{id:'v',cardId:'vigilant',used:false}];
 const step=cmd=>{const r=applyCommand(JSON.parse(JSON.stringify(s)),cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(r.events));s=r.state;conserved(s,ids);};
 conserved(s,ids);step({type:'SHARK_VIGILANT',cardId:'v',dieId:die.id});
 assert.deepEqual(s.shark.cards[0].savedDie,die);
 // Model the later shark turn without replacing the actual saved die.
 s.turn+=2;s.shark.drawWindow=false;s.phase=color==='current'?'shark-move':'shark-actions';conserved(s,ids);
 const type={current:'PLACE_CURRENT',search:'SEARCH',strike:'STRIKE'}[color];
 const cmd=getView(s,'shark').legalCommands.find(c=>c.type===type&&c.dieId===die.id);assert.ok(cmd);
 if(color==='strike') {const zone=s.zones.find(z=>z.id===cmd.zoneId);s.blocks[zone.blockId].type='octopus';}
 step(cmd);assert.equal(s.shark.cards[0].savedDie,null);
 if(color==='current') {assert.deepEqual(s.currentSpaces.find(x=>x.id===cmd.spaceId).die,die);return;}
 assert.deepEqual(s.stagedActions.find(x=>x.die.id===die.id).die,die);
 step({type:'END_ACTION_PLACEMENT'});step({type:'REVEAL_ACTION',dieId:die.id,zoneId:cmd.zoneId});
 if(color==='search') assert.deepEqual(s.pendingGrowth.find(x=>x.die.id===die.id).die,die);
 else {
  assert.deepEqual(s.confrontation.die,die);
  step({type:'CONFRONTATION_CHOICE',role:'octopus',color:'yellow'});
  step({type:'CONFRONTATION_CHOICE',role:'shark',color:'red'});
  step({type:'CONFRONTATION_SKIP_STRATEGY',role:'octopus'});
  assert.deepEqual(s.shark.hunger.find(d=>d.id===die.id),die);
 }
});
test('initial dice, growth flip and draw preserve all physical dice through JSON',()=>{
 let s=applyCommand(createGame(17),{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state; const ids=s.shark.bag.map(d=>d.id).sort(); conserved(s,ids);
 s.pendingSetup=null; s.phase='shark-actions';s.activeRole='shark';s.shark.position.space=2;
 const selected=s.shark.bag.filter(d=>d.color==='search');
 for (const d of selected) s.shark.bag.splice(s.shark.bag.findIndex(x=>x.id===d.id),1);
 s.shark.growth[0].dice=selected.slice(0,2).map((d,i)=>({...d,value:i+1}));s.shark.growth[0].filled=2;
 s.shark.pool=[{...selected[2],value:6}];conserved(s,ids);
 const cmd=getView(s,'shark').legalCommands.find(c=>c.type==='SEARCH');
 s=applyCommand(s,cmd).state;conserved(s,ids);s=applyCommand(s,{type:'END_ACTION_PLACEMENT'}).state;
 s=applyCommand(s,{type:'REVEAL_ACTION',dieId:cmd.dieId,zoneId:cmd.zoneId}).state;conserved(s,ids);
 s=applyCommand(s,{type:'END_SHARK_TURN'}).state;conserved(s,ids);
 assert.equal(s.shark.growth[0].active,true);assert.equal(s.shark.growth[0].dice.length,0);
 for(const d of selected) assert.ok(s.shark.bag.some(x=>x.id===d.id));
});

test('current placement and empty bag recycle return identical die through interaction',async()=>{
 const {createInteraction}=await import('../interaction/interaction.js');
 let s=createGame(17),ids=s.shark.bag.map(d=>d.id).sort();s.phase='shark-move';s.activeRole='shark';
 const d=s.shark.bag.splice(s.shark.bag.findIndex(x=>x.color==='current'),1)[0];d.value=2;s.shark.pool=[d];
 s=applyCommand(s,{type:'PLACE_CURRENT',dieId:d.id,spaceId:'cur-0'}).state;conserved(s,ids);assert.equal(s.currentSpaces[0].die.id,d.id);
 s=createGame(17);s.phase='shark-draw-recycle';s.activeRole='shark';s.shark.drawTarget=2;
 const current=s.shark.bag.splice(s.shark.bag.findIndex(x=>x.color==='current'),1)[0];current.value=2;
 s.currentSpaces[0].die=current;s.currentSpaces[0].value=2;s.shark.storedEnergy=s.shark.bag.splice(0);s.shark.drawnDice=[];
 const app=createInteraction(JSON.parse(JSON.stringify(s)),'shark');app.execute({type:'RECYCLE_CURRENT',spaceId:'cur-0'});
 s=applyCommand(s,{type:'RECYCLE_CURRENT',spaceId:'cur-0',role:'shark'}).state;conserved(s,ids);assert.ok(s.shark.drawnDice.some(x=>x.id===current.id)); assert.ok(app.view().game.shark.drawnDice.some(x=>x.id===current.id));
});

test('confrontation retains the actual strike die until escape, then moves it to hunger',()=>{
 let s=applyCommand(createGame(17),{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state, ids=s.shark.bag.map(d=>d.id).sort();s.pendingSetup=null;s.phase='shark-actions';s.activeRole='shark';s.shark.position.space=2;
 const d=s.shark.bag.splice(s.shark.bag.findIndex(x=>x.color==='strike'),1)[0];d.value=6;s.shark.pool=[d];
 const cmd=getView(s,'shark').legalCommands.find(c=>c.type==='STRIKE');assert.ok(cmd);
 const zone=s.zones.find(z=>z.id===cmd.zoneId);s.blocks[zone.blockId].type='octopus';
 s=applyCommand(s,cmd).state;conserved(s,ids);s=applyCommand(s,{type:'END_ACTION_PLACEMENT'}).state;
 s=applyCommand(s,{type:'REVEAL_ACTION',dieId:d.id,zoneId:cmd.zoneId}).state;conserved(s,ids);assert.deepEqual(s.confrontation.die,d);
 s=applyCommand(JSON.parse(JSON.stringify(s)),{type:'CONFRONTATION_CHOICE',role:'octopus',color:'yellow'}).state;
 s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'shark',color:'red'}).state;conserved(s,ids);
 s=applyCommand(s,{type:'CONFRONTATION_SKIP_STRATEGY',role:'octopus'}).state;conserved(s,ids);
 assert.deepEqual(s.shark.hunger,[d]);assert.equal(s.confrontation.die,null);
});

test('Daring hunger and subsequent bag shuffle conserve IDs and colors',()=>{
 let s=createGame(17), ids=s.shark.bag.map(d=>d.id).sort();s.phase='shark-move';s.activeRole='shark';s.shark.drawWindow=true;
 const blue=s.shark.bag.splice(s.shark.bag.findIndex(d=>d.color==='current'),1)[0];
 const red=s.shark.bag.splice(s.shark.bag.findIndex(d=>d.color==='strike'),1)[0];blue.value=2;red.value=4;s.shark.pool=[blue,red];
 s.shark.cards=[{id:'daring-fixture',cardId:'daring',used:false}];
 s=applyCommand(s,{type:'SHARK_DARING',cardId:'daring-fixture',hungerDieId:blue.id,strikeDieId:red.id}).state;
 conserved(s,ids);assert.deepEqual(s.shark.hunger,[blue]);
 s.shark.bag.push(...s.shark.pool.splice(0));s.phase='shark-draw';
 s=applyCommand(JSON.parse(JSON.stringify(s)),{type:'DRAW_AND_ROLL'}).state;conserved(s,ids);
 s=applyCommand(s,{type:'ROLL_DRAWN_DICE'}).state;conserved(s,ids);
});

test('previous staged-action version is rejected instead of inventing missing identities',()=>{
 const s=createGame(17);s.version='kelp-day-v15-graph-8-staged-actions';
 assert.throws(()=>getView(s,'shark'),/旧版/);
 const r=applyCommand(s,{type:'DRAW_AND_ROLL'});assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED'));assert.deepEqual(r.state,s);
});

test('current skipped by swimming enters growth with its original identity',()=>{
 let s=createGame(17), ids=s.shark.bag.map(d=>d.id).sort();s.phase='shark-move';s.activeRole='shark';s.shark.position={space:0,facing:'center',incoming:null};
 const ds=s.shark.bag.filter(d=>d.color==='current').slice(0,2);
 ds.forEach((d,i)=>{s.shark.bag.splice(s.shark.bag.findIndex(x=>x.id===d.id),1);d.value=3-i;const x=s.currentSpaces[[16,4][i]];x.die=d;x.value=d.value;});
 const move=getView(s,'shark').legalCommands.find(c=>c.type==='MOVE' && getView(s,'shark').options.moveSteps.some(x=>x.skipped.join(',')==='cur-16,cur-4'&&JSON.stringify(x.path)===JSON.stringify(c.path)));
 assert.ok(move);s=applyCommand(s,move).state;conserved(s,ids);assert.equal(s.pendingGrowth[0].die.id,ds[0].id);assert.equal(s.currentSpaces[4].die.id,ds[1].id);
});

test('trap removing current returns its original die, not a new identity',()=>{
 let s=createGame(17),ids=s.shark.bag.map(d=>d.id).sort();s.phase='trap';s.activeRole='shark';s.pendingTrap={type:'discard-1-current',zoneId:'kelp-n'};
 const d=s.shark.bag.splice(s.shark.bag.findIndex(x=>x.color==='current'),1)[0];d.value=2;s.currentSpaces[0].die=d;s.currentSpaces[0].value=2;
 const cmd=getView(s,'octopus').legalCommands.find(c=>c.type==='RESOLVE_TRAP'&&c.choice?.spaceId==='cur-0');assert.ok(cmd);
 const r=applyCommand(s,cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));s=r.state;conserved(s,ids);assert.ok(s.shark.bag.some(x=>x.id===d.id));
});

function takeRealShark(s,id){for(const pile of [s.shark.market,s.shark.deck]){const index=pile.findIndex(c=>c.id===id);if(index>=0)return pile.splice(index,1)[0];}throw new Error(`missing ${id}`);}

test('all 35 physical dice stay unique through Vigilant, purchase, refresh and ENERGY',()=>{
 let s=createGame(17);
 const base=s.shark.bag.map(d=>d.id).sort();
 conserved(s,base);
 // Vigilant save keeps the same player set and all 24 supply dice.
 s.phase='shark-move';s.activeRole='shark';s.shark.drawWindow=true;
 const saved=s.shark.bag.splice(s.shark.bag.findIndex(d=>d.color==='current'),1)[0];saved.value=4;s.shark.pool=[saved];
 s.shark.cards=[{id:'vigilant-check',cardId:'vigilant',used:false}];
 const vr=applyCommand(s,{type:'SHARK_VIGILANT',cardId:'vigilant-check',dieId:saved.id});
 assert.ok(!vr.events.some(e=>e.type==='COMMAND_REJECTED'));s=vr.state;conserved(s,base);
 assert.deepEqual(s.shark.cards[0].savedDie,saved);

 // Fresh purchase/refresh/ENERGY path.
 s=createGame(17);
 const baseIds=s.shark.bag.map(d=>d.id).sort();
 s.phase='shark-energy';s.activeRole='shark';
 const stored=s.shark.bag.filter(d=>d.color==='search').slice(0,3);
 for(const die of stored)s.shark.bag.splice(s.shark.bag.findIndex(d=>d.id===die.id),1);
 s.shark.storedEnergy=stored.map(d=>({...d,value:6}));
 conserved(s,baseIds);
 const refresh=getView(s,'shark').legalCommands.find(c=>c.type==='SHARK_REFRESH_CARD');
 if(refresh){s=applyCommand(s,refresh).state;conservedAll(s);assert.equal(s.shark.discard.length,1);}
 const buy=getView(s,'shark').legalCommands.find(c=>c.type==='SHARK_BUY_CARD');assert.ok(buy);
 const bought=s.shark.market.find(c=>c.id===buy.marketCardId);
 const supplyBefore=s.shark.supply.length,playerBefore=playerDice(s).length;
 const br=applyCommand(s,buy);assert.ok(!br.events.some(e=>e.type==='COMMAND_REJECTED'));s=br.state;
 conservedAll(s);
 assert.equal(s.shark.supply.length,supplyBefore-bought.dice.length);
 assert.equal(playerDice(s).length,playerBefore+bought.dice.length);
 assert.ok(baseIds.every(id=>allDice(s).some(d=>d.id===id)));
 const end=getView(s,'shark').legalCommands.find(c=>c.type==='END_SHARK_ENERGY');assert.ok(end);
 s=applyCommand(s,end).state;conservedAll(s);
 assert.equal(s.phase,'octopus');
});

test('all 35 physical dice stay unique through a real confrontation gameover',()=>{
 let s=applyCommand(createGame(17),{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state;const baseIds=s.shark.bag.map(d=>d.id).sort();
 s.pendingSetup=null; s.phase='shark-actions';s.activeRole='shark';s.shark.position.space=2;
 const strike=s.shark.bag.splice(s.shark.bag.findIndex(d=>d.color==='strike'),1)[0];strike.value=6;s.shark.pool=[strike];
 const cmd=getView(s,'shark').legalCommands.find(c=>c.type==='STRIKE');assert.ok(cmd);
 const zone=s.zones.find(z=>z.id===cmd.zoneId);s.blocks[zone.blockId].type='octopus';s.blocks[zone.blockId].subtype=null;s.blocks[zone.blockId].visibility='hidden';
 s=applyCommand(s,cmd).state;conservedAll(s);
 s=applyCommand(s,{type:'END_ACTION_PLACEMENT'}).state;
 s=applyCommand(s,{type:'REVEAL_ACTION',dieId:strike.id,zoneId:cmd.zoneId}).state;conservedAll(s);
 s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'octopus',color:'yellow'}).state;
 s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'shark',color:'yellow'}).state;
 assert.equal(s.phase,'gameover');assert.equal(s.winner,'shark');
 conservedAll(s);
 assert.ok(baseIds.every(id=>allDice(s).some(d=>d.id===id)));
});
