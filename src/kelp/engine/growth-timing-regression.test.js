import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,applyCommand,getView} from './kelp-engine.js';

test('setup persists RNG after all setup randomness',()=>{
 const seed=17, s=createGame(seed);
  // Fisher-Yates: 10 bag + 3 traps + 8 blocks + 6 other starters + 3 each hide/learn/move/eat + 22 shark-deck + one den.
  assert.equal(s.rng,(seed+Math.imul(61,0x6d2b79f5))>>>0);
});

test('previous physical dice save is rejected rather than replayed with new rules',()=>{
 const s=createGame(17);s.version='kelp-day-v15-graph-9-physical-dice';
 assert.throws(()=>getView(s,'shark'),/旧版/);
 assert.equal(applyCommand(s,{type:'END_SHARK_TURN'}).events[0].type,'COMMAND_REJECTED');
});

test('search dice wait until growth step; abilities cannot be used during reveal',()=>{
 let s=applyCommand(createGame(17),{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state;s.pendingSetup=null;s.phase='shark-actions';s.activeRole='shark';s.shark.position.space=2;
 const ds=s.shark.bag.filter(d=>d.color==='search');
 for(const d of ds)s.shark.bag.splice(s.shark.bag.findIndex(x=>x.id===d.id),1);
 s.shark.growth[0].dice=ds.slice(0,2).map(d=>({...d,value:1}));s.shark.growth[0].filled=2;
 s.shark.pool=[{...ds[2],value:6}];
 const cmd=getView(s,'shark').legalCommands.find(c=>c.type==='SEARCH');
 s.blocks[s.zones.find(z=>z.id===cmd.zoneId).blockId].type='shell';
 s=applyCommand(s,cmd).state;s=applyCommand(s,{type:'END_ACTION_PLACEMENT'}).state;
 s=applyCommand(s,{type:'REVEAL_ACTION',dieId:cmd.dieId,zoneId:cmd.zoneId}).state;
 assert.equal(s.shark.growth[0].active,false);
 assert.equal(s.pendingGrowth[0].die.id,cmd.dieId);
 s=applyCommand(s,{type:'END_SHARK_TURN'}).state;
 assert.equal(s.shark.growth[0].active,true);
 assert.equal(s.pendingGrowth.length,0);
});

test('confrontation victory stops growth while retaining all pending dice',()=>{
 let s=applyCommand(createGame(17),{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state;s.pendingSetup=null;s.phase='shark-actions';s.activeRole='shark';s.shark.position.space=2;
 const ids=s.shark.bag.map(d=>d.id).sort();
 const yellow=s.shark.bag.splice(s.shark.bag.findIndex(d=>d.color==='search'),1)[0];
 const red=s.shark.bag.splice(s.shark.bag.findIndex(d=>d.color==='strike'),1)[0];
 yellow.value=6;red.value=6;s.shark.pool=[yellow,red];
 const targets=getView(s,'shark').legalCommands.filter(c=>c.type==='SEARCH'&&c.dieId===yellow.id);
 const [a,b]=targets; s.blocks[s.zones.find(z=>z.id===a.zoneId).blockId].type='shell';
 s.blocks[s.zones.find(z=>z.id===b.zoneId).blockId].type='octopus';
 s=applyCommand(s,a).state;s=applyCommand(s,{type:'STRIKE',dieId:red.id,zoneId:b.zoneId}).state;
 s=applyCommand(s,{type:'END_ACTION_PLACEMENT'}).state;
 s=applyCommand(s,{type:'REVEAL_ACTION',dieId:yellow.id,zoneId:a.zoneId}).state;
 s=applyCommand(s,{type:'REVEAL_ACTION',dieId:red.id,zoneId:b.zoneId}).state;
 assert.equal(s.phase,'confrontation');assert.equal(s.shark.growth[0].filled,0);
 s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'octopus',color:'yellow'}).state;
 s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'shark',color:'yellow'}).state;
 assert.equal(s.phase,'gameover');assert.equal(s.pendingGrowth[0].die.id,yellow.id);
 assert.equal(s.shark.growth[0].filled,0);assert.equal(s.confrontation.die.id,red.id);
 const all=[...s.shark.bag,...s.pendingGrowth.map(x=>x.die),s.confrontation.die];
 assert.deepEqual(all.map(d=>d.id).sort(),ids);
 assert.equal(applyCommand(s,{type:'END_SHARK_TURN'}).events[0].type,'COMMAND_REJECTED');
});
