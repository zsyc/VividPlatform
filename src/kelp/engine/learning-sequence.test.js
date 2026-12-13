import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame, applyCommand, getView} from './kelp-engine.js';
import {createInteraction} from '../interaction/interaction.js';

const gain = pile => ({kind:'card',pile});
const startTurn1 = (seed=17, spaceId='cur-0') => {
  let s = applyCommand(createGame(seed), {type:'SETUP_SHARK_DEN', spaceId}).state;
  return applyCommand(s, {type:'SETUP_AUTO_PLACE_BLOCKS', role:'shark'}).state;
};
const command = s => ({type:'OCTOPUS_PLAY_CARD',cardUid:s.octopus.hand.find(c=>c.cardId==='fast-learning').uid,reveal:[s.zones.find(z=>s.blocks[z.blockId].type==='shell'&&s.blocks[z.blockId].visibility==='hidden').id],target:{gains:[gain('move'),gain('move')]}});
const nextCommand = (view,pile,zone) => {const c=view.legalCommands.find(c=>c.type==='CONTINUE_LEARNING');return {type:c.type,learningStep:c.learningStep,gain:c.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile===pile&&(zone===undefined||g.exchangeZoneId===zone))};};

test('同堆两张按顺序获取，交互候选不泄露未翻开的牌',()=>{
 const s=startTurn1(17), other=structuredClone(s);
 other.octopus.market.move[1]={uid:'secret-second',cardId:'sharp-senses'};
 for(const role of ['octopus','shark']) {
  assert.deepEqual(getView(s,role).octopus.market,getView(other,role).octopus.market);
  assert.deepEqual(getView(s,role).legalCommands,getView(other,role).legalCommands);
 }
 const app=createInteraction(s,'octopus');
 const before=s.octopus.market.move.slice(0,2).map(c=>c.uid);
 const cmd=command(s);cmd.target.gains=[gain('move')];cmd.continueLearning=true;
 const first=app.execute(cmd);
 assert.equal(app.view().game.octopus.market.move.top.uid,before[1]);
  const result=app.execute(nextCommand(app.view().game,'move'));
 assert.equal([...first.events,...result.events].filter(e=>e.type==='CARD_LEARNED').length,2);
 assert.deepEqual(app.view().game.octopus.discard.slice(-2).map(c=>c.uid),before);
});

test('同堆库存不足时拒绝且不改变状态',()=>{
 for(const count of [0,1]) {
  const s=startTurn1(17);s.octopus.market.move=s.octopus.market.move.slice(0,count);
  // 构造库存不足：排除其他牌堆与备用块，且只提交当前一步，避免先被批量选择拦截。
  for(const pile of ['hide','learn','eat'])s.octopus.market[pile]=[];
  s.reserve=[];
  const cmd=command(s);cmd.target.gains=[gain('move')];
  const snapshot=structuredClone(s),r=applyCommand(s,cmd);
  assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.equal(r.events[0].reason,count===0?'所选牌堆为空或无效':'无法完成全部 2 项学习：可获得的牌或方块不足，不能打出该牌');
  assert.deepEqual(r.state,snapshot);assert.deepEqual(s,snapshot);
 }
});

test('同堆批量预选在库存0、1及充足时均因逐项规则拒绝且无副作用',()=>{
 for(const count of [0,1,4]) {
  const s=startTurn1(17);s.octopus.market.move=s.octopus.market.move.slice(0,count);
  const snapshot=structuredClone(s),r=applyCommand(s,command(s));
  assert.equal(r.events[0].type,'COMMAND_REJECTED');
  assert.equal(r.events[0].reason,'每步只能选择一项学习');
  assert.deepEqual(r.state,snapshot);assert.deepEqual(s,snapshot);
 }
});

test('第二张为 Eat 时按其真实要求验证而非沿用第一张',()=>{
 const s=startTurn1(17);s.octopus.market.move[1]=structuredClone(s.octopus.market.eat[0]);
 const cmd=command(s);cmd.target.gains=[gain('move')];cmd.continueLearning=true;
 const first=applyCommand(s,cmd),snapshot=structuredClone(first.state);
 assert.ok(!first.events.some(e=>e.type==='COMMAND_REJECTED'),'先确认第一项实际成功，才能验证第二项Eat规则');
 const current=getView(first.state,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');
 const r=applyCommand(first.state,{type:'CONTINUE_LEARNING',learningStep:current.learningStep,gain:gain('move')});
 assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.equal(r.events[0].reason,'交换目标必须是一个有方块且已揭示的区域');
 assert.deepEqual(r.state,snapshot);
 assert.deepEqual(first.state,snapshot);
});

test('第二张 Eat 在提供合法交换时可以结算，且本回合不得再学 Eat',()=>{
 const s=startTurn1(17);s.octopus.market.move[1]=structuredClone(s.octopus.market.eat[0]);
 const zone=s.zones.find(z=>s.blocks[z.blockId].type==='shell');
 s.blocks[zone.blockId].visibility='revealed';
 const cmd=command(s);cmd.target.gains=[gain('move')];cmd.continueLearning=true;
 const first=applyCommand(s,cmd);
  const next=nextCommand(getView(first.state,'octopus'),'move',zone.id);
 assert.ok(next.gain,'正向Eat命令必须含实际顶牌与合法交换位');
 const r=applyCommand(first.state,next);
 assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.equal(r.state.octopus.eatLearnedThisTurn,1);
 const s2=structuredClone(s);s2.octopus.eatLearnedThisTurn=1;
 const first2=applyCommand(s2,cmd);
 assert.ok(!first2.events.some(e=>e.type==='COMMAND_REJECTED'),'已有一次Eat的夹具仍应成功获取第一项非Eat');
 const current2=getView(first2.state,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');
 const snapshot=structuredClone(first2.state);
 const r2=applyCommand(first2.state,{...next,learningStep:current2.learningStep});
 assert.ok(r2.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.equal(r2.events[0].reason,'每回合至多学习 1 张 Eat 卡');
 assert.deepEqual(r2.state,snapshot);assert.deepEqual(first2.state,snapshot);
});
