import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame, applyCommand, getView} from './kelp-engine.js';

const gain = pile => ({kind:'card',pile});
const startTurn1 = (seed=17, spaceId='cur-0') => {
  let s = applyCommand(createGame(seed), {type:'SETUP_SHARK_DEN', spaceId}).state;
  return applyCommand(s, {type:'SETUP_AUTO_PLACE_BLOCKS', role:'shark'}).state;
};
const rejected = r => r.events.some(e=>e.type==='COMMAND_REJECTED');
const payment = s => [s.zones.find(z=>s.blocks[z.blockId].visibility==='hidden'&&s.blocks[z.blockId].type==='shell').id];
const continuation = (s,pile) => {const c=getView(s,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');return {type:c.type,...(c.learningStep!==undefined?{learningStep:c.learningStep}:{}),gain:c.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile===pile)};};

test('不同牌堆不能批量学习，且不带标志也必须逐步选择',()=>{
 for(const food of [false,true]) {
  const s=startTurn1(17); if(food) s.foodTrack.push('south-african-abalone');
   const cmd=food ? {type:'USE_FOOD_EFFECT',food:'south-african-abalone',gains:[gain('move'),gain('hide')]} : {type:'OCTOPUS_PLAY_CARD',cardUid:s.octopus.hand[0].uid,reveal:payment(s),target:{gains:[gain('move'),gain('hide')]}};
  const r=applyCommand(s,cmd); assert.ok(rejected(r)); assert.deepEqual(r.state,s);
  if(food) cmd.gains=[gain('move')]; else cmd.target.gains=[gain('move')];
  const first=applyCommand(s,cmd); assert.ok(!rejected(first));
  assert.equal(first.events.filter(e=>e.type===(food?'FOOD_EFFECT_USED':'CARD_PLAYED')).length,1);
  assert.ok(first.state.pendingLearning);
  const expected = food ? ['CONTINUE_LEARNING','END_LEARNING'] : ['CONTINUE_LEARNING'];
  assert.deepEqual(getView(first.state,'octopus').legalCommands.map(c=>c.type),expected);
  if (!food) {
    const early=applyCommand(first.state,{type:'END_LEARNING'});
    assert.ok(rejected(early)); assert.deepEqual(early.state,first.state);
  }
   const second=applyCommand(first.state,continuation(first.state,'hide')); assert.ok(!rejected(second));
  assert.equal(second.events.filter(e=>e.type===(food?'FOOD_EFFECT_USED':'CARD_PLAYED')).length,0);
   const end=second.state.pendingLearning ? applyCommand(second.state,food?{type:'END_LEARNING'}:getView(second.state,'octopus').legalCommands.find(c=>c.skip)) : second;
  assert.ok(!rejected(end)); assert.equal(end.state.pendingLearning,null);
  assert.equal(end.state.octopus.actionsRemaining,s.octopus.actionsRemaining-(food?0:1));
 }
});

test('分步历史可重放，旧版拒绝，未翻开的牌始终保密',()=>{
 const s=startTurn1(17),alt=structuredClone(s);
 alt.octopus.market.move[1]={uid:'hidden-secret',cardId:'sharp-senses'};
 for(const role of ['octopus','shark']) assert.deepEqual(getView(s,role).octopus.market,getView(alt,role).octopus.market);
 const old=structuredClone(s);old.version='kelp-day-v15-graph-13-staged-learning';
 assert.ok(rejected(applyCommand(old,{type:'OCTOPUS_DRAW'})));
 assert.throws(()=>getView(old,'octopus'),/旧版存档/);
 let state=s;
  for(const make of [()=>({type:'OCTOPUS_PLAY_CARD',cardUid:s.octopus.hand[0].uid,reveal:payment(s),target:{gains:[gain('move')]}}),()=>continuation(state,'hide')]) {
   const cmd=make();
  const r=applyCommand(state,cmd); assert.ok(!rejected(r)); state=r.state;
 }
 let replay=createGame(17);
 for(const entry of state.history) {const r=applyCommand(replay,entry.command);assert.ok(!rejected(r));replay=r.state;}
 assert.deepEqual(replay,state);
});


test('无法凑满两项时不能打出 Learn 2',()=>{
 const s=startTurn1(17);
 for(const pile of Object.keys(s.octopus.market)) if(pile!=='move') s.octopus.market[pile]=[];
 s.octopus.market.move=s.octopus.market.move.slice(0,1);
 s.reserve=[];
  const r=applyCommand(s,{type:'OCTOPUS_PLAY_CARD',cardUid:s.octopus.hand.find(c=>c.cardId==='fast-learning').uid,reveal:payment(s),target:{gains:[{kind:'card',pile:'move'}]}});
 assert.ok(rejected(r));
 assert.match(r.events.find(e=>e.type==='COMMAND_REJECTED').message,/无法完成全部 2 项学习/);
 assert.deepEqual(r.state,s);
 assert.equal(s.octopus.actionsRemaining,2);
});


test('章鱼回合内（含海螺搜索阶段）都不向双方公开下一张 Eat 顶牌',()=>{
 const s=startTurn1(17);
 s.octopus.eatLearnedThisTurn=1;
 for(const [phase,role] of [['octopus','octopus'],['octopus-search','octopus']]){
   const probe=structuredClone(s);probe.phase=phase;probe.activeRole=role;
   for(const viewRole of ['octopus','shark'])
     assert.equal(getView(probe,viewRole).octopus.market.eat.top,null,`${phase}/${viewRole}`);
 }
 const after=structuredClone(s);after.phase='shark-actions';after.activeRole='shark';
 assert.ok(getView(after,'shark').octopus.market.eat.top);
});

test('无法完成两项时 Fast Learning 不出现在合法命令里',()=>{
 const s=startTurn1(17);
 for(const pile of Object.keys(s.octopus.market)) if(pile!=='move') s.octopus.market[pile]=[];
 s.octopus.market.move=s.octopus.market.move.slice(0,1);
 s.reserve=[];
 const uid=s.octopus.hand.find(c=>c.cardId==='fast-learning').uid;
 assert.ok(!getView(s,'octopus').legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid===uid));
});
