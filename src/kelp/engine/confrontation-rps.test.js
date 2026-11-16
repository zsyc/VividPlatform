import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,applyCommand,getView} from './kelp-engine.js';

const choices=['yellow','red','turquoise'];
function setup(){const s=createGame(17);s.phase='confrontation';s.activeRole='shark';s.confrontation={active:true,round:3,remaining:{octopus:[...choices],shark:[...choices]},chosen:{octopus:null,shark:null},die:{id:'fixture-confrontation',color:'strike',value:1},lastResult:null};return s;}
test('三色九组合：同色鲨鱼胜，异色章鱼逃脱',()=>{
 for(let i=0;i<3;i++) for(let j=0;j<3;j++) {
  let s=setup(); s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'octopus',color:choices[i]}).state;
  const r=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'shark',color:choices[j]});
  const winner=i===j?'shark':'octopus';
  const result=r.events.find(e=>e.type==='CONFRONTATION_RESOLVED');
  assert.equal(result.winner,winner,`${i},${j}`);
  for(const role of ['octopus','shark']){
   const actual=getView(r.state,role).confrontation.lastResult;
   assert.equal(actual.round,3);assert.equal(actual.octopusColor,choices[i]);assert.equal(actual.sharkColor,choices[j]);
   assert.equal(actual.outcome,`${winner}-win`);assert.equal(actual.winner,winner);
   // 同色＝鲨鱼打出的就是那张反制牌：取消章鱼效果并立即获胜（用户裁定 2026-11-11）。
   if(winner==='shark'){assert.match(actual.counterCard,/^反制/);assert.ok(actual.counterName);}
   else {assert.equal(actual.counterCard,null);assert.equal(actual.counterName,null);}
  }
  if(winner==='shark'){assert.equal(r.state.winner,'shark');assert.equal(r.state.phase,'gameover');}
  else if(winner==='octopus'){
   assert.equal(r.state.phase,'confrontation-strategy'); assert.equal(r.state.shark.hunger.length,0);
   r.state=applyCommand(r.state,{type:'CONFRONTATION_SKIP_STRATEGY',role:'octopus'}).state;
   assert.equal(r.state.phase,'shark-actions'); assert.equal(r.state.shark.hunger.length,1);
   for(const role of ['octopus','shark']) assert.equal(getView(r.state,role).confrontation.lastResult.octopusColor,choices[i]);
   assert.ok(!r.state.confrontation.remaining.octopus.includes(choices[i]));
   assert.ok(!r.state.confrontation.remaining.shark.includes(choices[i]));
   assert.equal(r.state.confrontation.remaining.shark.includes(choices[j]),true);
   assert.equal(r.state.confrontation.round,4);
  } else {assert.equal(r.state.phase,'confrontation-resolved');assert.equal(r.state.shark.hunger.length,0);assert.equal(r.state.winner,null);assert.deepEqual(getView(r.state,'octopus').legalCommands,[]);}
 }
});
test('已有五颗时逃脱放入第六颗并继续鲨鱼回合',()=>{
 let s=setup(); s.shark.hunger=[1,2,3,4,5].map((value,i)=>({id:`fixture-hunger-${i}`,color:'strike',value}));
 s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'octopus',color:'yellow'}).state;
 let r=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'shark',color:'red'});
 r=applyCommand(r.state,{type:'CONFRONTATION_SKIP_STRATEGY',role:'octopus'});
 assert.equal(r.state.shark.hunger.length,6);
 assert.equal(r.state.phase,'shark-actions'); assert.equal(r.state.activeRole,'shark');
 assert.equal(r.state.winner,null);
});
test('章鱼获胜时第七颗饥饿骰结束游戏，鲨鱼获胜优先',()=>{
 for(const [color,winner] of [['red','octopus'],['yellow','shark']]){
  let s=setup();s.shark.hunger=[1,2,3,4,5,6].map((value,i)=>({id:`fixture-hunger-${i}`,color:'strike',value}));
  s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'octopus',color:'yellow'}).state;
  let r=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'shark',color});
  if(winner==='octopus') r=applyCommand(r.state,{type:'CONFRONTATION_SKIP_STRATEGY',role:'octopus'});
  assert.equal(r.state.winner,winner); assert.equal(r.state.phase,'gameover');
  assert.equal(r.state.shark.hunger.length,winner==='octopus'?7:6);
  for(const role of ['octopus','shark']) assert.equal(getView(r.state,role).confrontation.lastResult.winner,winner);
 }
});
test('graph-3 旧语义存档不能被新规则读取或执行',()=>{
 for(const phase of ['octopus','confrontation','confrontation-strategy','confrontation-resolved']){
  const s=setup(); s.version='kelp-day-v15-graph-4-rps-strategy'; s.phase=phase;
  const before=structuredClone(s);
  assert.throws(()=>getView(s,'shark'),/旧版.*不兼容/);
  const r=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'shark',color:'red'});
  assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED' && /旧版.*不兼容/.test(e.reason)));
  assert.deepEqual(r.state,before);
 }
});
test('双方均可先秘密选择，未揭牌时对手视角和事件不泄露',()=>{
 for(const role of ['octopus','shark']){
  const other=role==='octopus'?'shark':'octopus';
  const s=setup();const r=applyCommand(s,{type:'CONFRONTATION_CHOICE',role,color:'red'});
  assert.doesNotMatch(JSON.stringify(r.events),/red|红/);
  const view=getView(r.state,other);
  assert.equal(view.confrontation.selfChoice,null);
  assert.equal(view.confrontation.opponentChosen,true);
  assert.equal(getView(r.state,role).legalCommands.length,0);
  assert.equal(view.legalCommands.length,3);
 }
});
