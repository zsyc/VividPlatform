import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,applyCommand,getView} from './kelp-engine.js';

function startGame(seed) {
 let s = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', spaceId: 'cur-0' }).state;
 return applyCommand(s, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
}

test('B4海螺三来源保留实体，超上限取回，私密抽堆与拒绝无副作用',()=>{
 for(const mode of ['draw','discard','both']){
  const s=startGame(17);s.foodTrack=['sea-snail'];const discarded=s.octopus.draw.pop();s.octopus.discard.push(discarded);
  const before=structuredClone(s),start=applyCommand(s,{type:'START_SNAIL_SEARCH',from:mode,role:'octopus'});
  assert.ok(!start.events.some(e=>e.type==='COMMAND_REJECTED'));assert.deepEqual(s,before);
  const pending=start.state,choices=getView(pending,'octopus').legalCommands;
  assert.equal(getView(pending,'shark').legalCommands.length,0);
  for(const e of pending.octopus.draw)assert.ok(!JSON.stringify(getView(pending,'shark')).includes(e.uid));
  const bad=applyCommand(pending,{type:'SELECT_SNAIL_CARD',from:mode==='discard'?'draw':'discard',cardUid:'missing',role:'octopus'});
  assert.equal(bad.events[0].reason,mode==='both'?'所选牌不在搜索牌堆':'搜索来源无效');assert.deepEqual(bad.state,pending);
  const blocked=applyCommand(pending,{type:'OCTOPUS_DRAW'});assert.equal(blocked.events[0].reason,'必须先完成海螺搜索');assert.deepEqual(blocked.state,pending);
  const choice=choices.find(c=>c.from===(mode==='draw'?'draw':'discard'));assert.ok(choice);
  const done=applyCommand(pending,choice);assert.ok(!done.events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(pending)),choice),done);
  assert.equal(done.state.octopus.hand.length,s.octopus.hand.length+1);assert.ok(done.state.octopus.hand.length>done.state.octopus.handSize);
  assert.ok(done.state.octopus.hand.some(c=>c.uid===choice.cardUid));
  if(mode==='discard')assert.equal(done.state.rng,pending.rng);else assert.notEqual(done.state.rng,pending.rng);
  if(choice.from==='draw')assert.ok(!JSON.stringify(done.events).includes(choice.cardUid));
  assert.equal(done.state.octopus.actionsRemaining,s.octopus.actionsRemaining);
 }
});

test('sea snail starts private real search, then each listed choice executes without leaking draw identities',()=>{
 const s=startGame(17); s.foodTrack=['sea-snail'];
 const entry=s.octopus.draw[0];
 const start=getView(s,'octopus').legalCommands.find(c=>c.type==='START_SNAIL_SEARCH'&&c.from==='draw');
 assert.ok(start);
 const begun=applyCommand(s,start); assert.equal(begun.state.phase,'octopus-search');
 assert.ok(!begun.state.octopus.usedFoodEffects.includes('sea-snail'));
 const commands=getView(begun.state,'octopus').legalCommands;
 assert.deepEqual(new Set(commands.map(c=>c.cardUid)),new Set(s.octopus.draw.map(c=>c.uid)));
 const shark=getView(begun.state,'shark');
 assert.equal(shark.legalCommands.length,0);
 assert.ok(!JSON.stringify(shark).includes(entry.uid));
 assert.ok(!JSON.stringify(begun.events).includes(entry.uid));
 for(const c of commands) assert.ok(!applyCommand(begun.state,c).events.some(e=>e.type==='COMMAND_REJECTED'));
 const selected=applyCommand(begun.state,commands.find(c=>c.cardUid===entry.uid));
 assert.equal(selected.state.phase,'octopus');
 assert.ok(selected.state.octopus.usedFoodEffects.includes('sea-snail'));
 assert.ok(selected.state.octopus.hand.some(c=>c.uid===entry.uid));
 assert.ok(!JSON.stringify(selected.events).includes(entry.uid));
});

test('both piles offer actual instances, choosing discard still shuffles searched draw pile',()=>{
 const s=startGame(42);s.foodTrack=['sea-snail'];const discarded=s.octopus.draw.pop();s.octopus.discard.push(discarded);
 const begun=applyCommand(s,{type:'START_SNAIL_SEARCH',from:'both'}).state;
 const choices=getView(begun,'octopus').legalCommands;
 assert.ok(choices.some(c=>c.from==='discard'&&c.cardUid===discarded.uid));
 const result=applyCommand(begun,choices.find(c=>c.from==='discard'));
 assert.notEqual(result.state.rng,begun.rng);
 assert.ok(result.state.octopus.hand.some(c=>c.uid===discarded.uid));
 assert.ok(result.events.some(e=>e.type==='CARD_RECALLED'&&e.from==='discard'));
});

test('empty piles do not offer start; once search starts no cancellation or unrelated command is allowed',()=>{
 const s=startGame(17);s.foodTrack=['sea-snail'];s.octopus.draw=[];s.octopus.discard=[];
 assert.ok(!getView(s,'octopus').legalCommands.some(c=>c.type==='START_SNAIL_SEARCH'));
 assert.equal(applyCommand(s,{type:'START_SNAIL_SEARCH',from:'draw'}).events[0].type,'COMMAND_REJECTED');
 s.octopus.discard.push(s.octopus.hand.pop());
 const begun=applyCommand(s,{type:'START_SNAIL_SEARCH',from:'discard'}).state;
 for(const c of [{type:'END_OCTOPUS_TURN'},{type:'CANCEL_SNAIL_SEARCH'},{type:'SELECT_SNAIL_CARD',from:'draw',cardUid:'fake'},{type:'SELECT_SNAIL_CARD',from:'discard',cardUid:'fake'},{type:'SELECT_SNAIL_CARD',from:'discard',cardUid:begun.octopus.discard[0].uid,role:'shark'}])
  assert.equal(applyCommand(begun,c).events[0].type,'COMMAND_REJECTED');
 assert.ok(!begun.octopus.usedFoodEffects.includes('sea-snail'));
});

test('previous engine version explicitly rejected',()=>{
 const s=createGame(17);s.version='kelp-day-v15-graph-11-octopus-turn';
 assert.equal(applyCommand(s,{type:'OCTOPUS_DRAW'}).events[0].type,'COMMAND_REJECTED');
 assert.throws(()=>getView(s,'octopus'),/旧版存档/);
});
