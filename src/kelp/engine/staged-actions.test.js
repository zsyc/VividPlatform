import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, getView, applyCommand } from './kelp-engine.js';

test('放置搜索骰不会立即揭示方块，必须先结束放置', () => {
  const state = applyCommand(createGame(17), { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  state.pendingSetup = null;
  state.phase = 'shark-actions';
  state.activeRole = 'shark';
  state.shark.position.space = 2;
  state.shark.pool = [{ id: 'staged-yellow', color: 'search', value: 6 }];
  const command = getView(state, 'shark').legalCommands.find(c => c.type === 'SEARCH');
  assert.ok(command, '测试需要一个可搜索的相邻隐藏方块');
  const blockId = state.zones.find(z => z.id === command.zoneId).blockId;
  const result = applyCommand(state, command);
  assert.ok(!result.events.some(e => e.type === 'COMMAND_REJECTED'));
  assert.equal(result.state.blocks[blockId].visibility, 'hidden');
  assert.ok(!result.events.some(e => e.type === 'BLOCK_SEARCHED'));
});

test('多个骰先放置，再按鲨鱼所选顺序逐个揭示，禁止越权和重复占位', () => {
  let s=applyCommand(createGame(17),{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state; s.pendingSetup=null; s.phase='shark-actions'; s.activeRole='shark'; s.shark.position.space=2;
  s.shark.pool=[{id:'a',color:'search',value:6},{id:'b',color:'search',value:6}];
  const targets=getView(s,'shark').legalCommands.filter(c=>c.type==='SEARCH'&&c.dieId==='a');
  assert.ok(targets.length>=2);
  const [a,b]=targets;
  s=applyCommand(s,a).state;
  assert.ok(!getView(s,'shark').legalCommands.some(c=>c.type==='SEARCH'&&c.zoneId===a.zoneId));
  assert.equal(applyCommand(s,{type:'SEARCH',dieId:'b',zoneId:a.zoneId}).events[0].type,'COMMAND_REJECTED');
  assert.equal(applyCommand(s,{type:'END_SHARK_TURN'}).events[0].type,'COMMAND_REJECTED');
  s=applyCommand(s,{type:'SEARCH',dieId:'b',zoneId:b.zoneId}).state;
  assert.equal(applyCommand(s,{type:'REVEAL_ACTION',dieId:'b',zoneId:b.zoneId}).events[0].type,'COMMAND_REJECTED');
  assert.equal(applyCommand(s,{type:'END_ACTION_PLACEMENT',role:'octopus'}).events[0].type,'COMMAND_REJECTED');
  s=applyCommand(s,{type:'END_ACTION_PLACEMENT',role:'shark'}).state;
  assert.deepEqual(getView(s,'octopus').legalCommands,[]);
  assert.equal(applyCommand(s,{type:'REVEAL_ACTION',dieId:'b',zoneId:b.zoneId,role:'octopus'}).events[0].type,'COMMAND_REJECTED');
  const result=applyCommand(s,{type:'REVEAL_ACTION',dieId:'b',zoneId:b.zoneId,role:'shark'});
  assert.ok(result.events.some(e=>e.type==='BLOCK_SEARCHED'&&e.zoneId===b.zoneId));
  assert.equal(result.state.blocks[result.state.zones.find(z=>z.id===a.zoneId).blockId].visibility,'hidden');
  assert.equal(result.state.phase,'shark-reveal');
});

test('陷阱打断揭示后恢复剩余骰；鲨鱼移动后不相邻骰回袋', () => {
  let s=applyCommand(createGame(17),{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state; s.pendingSetup=null; s.phase='shark-actions';s.activeRole='shark';s.shark.position.space=2;
  s.shark.pool=[{id:'a',color:'search',value:6},{id:'b',color:'search',value:6}];
  const targets=getView(s,'shark').legalCommands.filter(c=>c.type==='SEARCH'&&c.dieId==='a');
  const [a,b]=targets;
  const zone=s.zones.find(z=>z.id===a.zoneId), block=s.blocks[zone.blockId];
  block.type='trap';block.subtype='move-shark-to-den';block.visibility='hidden';
  s=applyCommand(s,a).state; s=applyCommand(s,{type:'SEARCH',dieId:'b',zoneId:b.zoneId}).state;
  s=applyCommand(s,{type:'END_ACTION_PLACEMENT'}).state;
  s=applyCommand(s,{type:'REVEAL_ACTION',dieId:'a',zoneId:a.zoneId}).state;
  assert.equal(s.phase,'trap');
  assert.equal(s.pendingGrowth[0].die.id,'a');
  assert.equal(s.shark.growth[0].filled,0);
  assert.equal(applyCommand(s,{type:'END_SHARK_TURN'}).events[0].type,'COMMAND_REJECTED');
  const choices=getView(s,'octopus').legalCommands.filter(c=>c.type==='RESOLVE_TRAP');
  let outcome;
  for (const choice of choices) {
    const r=applyCommand(s,choice);
    if (r.events.some(e=>e.type==='ACTION_DIE_RETURNED')) {outcome=r;break;}
  }
  assert.ok(outcome,'应存在使剩余目标不再相邻的巢穴');
  assert.equal(outcome.state.phase,'shark-actions');
  assert.ok(outcome.state.shark.bag.some(d=>d.id==='b'));
  assert.equal(outcome.state.pendingGrowth[0].die.id,'a');
  const finished=applyCommand(JSON.parse(JSON.stringify(outcome.state)),{type:'END_SHARK_TURN'}).state;
  assert.equal(finished.shark.growth[0].dice[0].id,'a');
});

test('对峙逃脱后恢复尚未揭示的骰子，且不能重新放置', () => {
  let s=applyCommand(createGame(17),{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state;s.pendingSetup=null;s.phase='shark-actions';s.activeRole='shark';s.shark.position.space=2;
  s.shark.pool=[{id:'red',color:'strike',value:6},{id:'yellow',color:'search',value:6},{id:'extra',color:'search',value:6}];
  const targets=getView(s,'shark').legalCommands.filter(c=>c.type==='SEARCH'&&c.dieId==='yellow');
  const [a,b]=targets;
  const az=s.zones.find(z=>z.id===a.zoneId), old=s.zones.find(z=>z.blockId==='blk-octopus');
  if(old) old.blockId=az.blockId;
  if(az.blockId) s.blocks[az.blockId].zoneId=old.id;
  az.blockId='blk-octopus'; s.blocks['blk-octopus'].zoneId=az.id;s.blocks['blk-octopus'].visibility='hidden';
  s=applyCommand(s,{type:'STRIKE',dieId:'red',zoneId:a.zoneId}).state;
  s=applyCommand(s,{type:'SEARCH',dieId:'yellow',zoneId:b.zoneId}).state;
  s=applyCommand(s,{type:'END_ACTION_PLACEMENT'}).state;
  s=applyCommand(s,{type:'REVEAL_ACTION',dieId:'red',zoneId:a.zoneId}).state;
  assert.equal(s.phase,'confrontation');
  s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'octopus',color:'yellow'}).state;
  s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'shark',color:'red'}).state;
  s=applyCommand(s,{type:'CONFRONTATION_SKIP_STRATEGY',role:'octopus'}).state;
  assert.equal(s.phase,'shark-reveal');
  assert.ok(getView(s,'shark').legalCommands.some(c=>c.type==='REVEAL_ACTION'&&c.dieId==='yellow'));
  s=applyCommand(s,{type:'REVEAL_ACTION',dieId:'yellow',zoneId:b.zoneId}).state;
  assert.equal(s.phase,'shark-actions');
  assert.ok(!getView(s,'shark').legalCommands.some(c=>c.type==='SEARCH'||c.type==='STRIKE'));
  assert.equal(applyCommand(s,{type:'SEARCH',dieId:'extra',zoneId:a.zoneId}).events[0].type,'COMMAND_REJECTED');
});

test('旧版存档明确拒绝，避免把旧回合误解释为新状态机',()=>{
  const s=createGame(17); s.version='kelp-day-v15-graph-7-staged-draw';
  assert.throws(()=>getView(s,'shark'),/旧版存档/);
  assert.equal(applyCommand(s,{type:'END_ACTION_PLACEMENT'}).events[0].type,'COMMAND_REJECTED');
});
