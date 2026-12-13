import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,applyCommand,getView} from './kelp-engine.js';

test('待处理的策略决策仅可由章鱼跳过',()=>{
 const s=createGame(17); s.phase='confrontation-strategy'; s.confrontation={active:false,round:1,remaining:{octopus:['yellow','red','turquoise'],shark:['yellow','red','turquoise']},chosen:{octopus:'red',shark:'yellow'},die:{id:'fixture-confrontation',color:'strike',value:1},lastResult:null,pendingStrategy:{color:'red'}};
 assert.equal(getView(s,'shark').legalCommands.length,0);
 const rejected=applyCommand(s,{type:'CONFRONTATION_SKIP_STRATEGY',role:'shark'});
 assert.deepEqual(rejected.state,s);
 assert.ok(rejected.events.some(e=>e.type==='COMMAND_REJECTED'));
 const r=applyCommand(s,{type:'CONFRONTATION_SKIP_STRATEGY',role:'octopus'});
 assert.equal(r.state.phase,'shark-actions');
});

test('章鱼获胜逃脱后先将打击骰放上饥饿轨，结算前不移除对峙牌且须明确选择跳过',()=>{
 let s=createGame(17);s.shark.position={space:0,facing:'center',incoming:null};s.phase='confrontation';s.activeRole='shark';
 s.confrontation={active:true,round:1,remaining:{octopus:['yellow','red','turquoise'],shark:['yellow','red','turquoise']},chosen:{octopus:null,shark:null},die:{id:'fixture-confrontation',color:'strike',value:4},lastResult:null};
 s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'octopus',color:'yellow'}).state;
 s=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'shark',color:'red'}).state;
 assert.equal(s.phase,'confrontation-strategy');
 assert.deepEqual(s.shark.hunger,[{id:'fixture-confrontation',color:'strike',value:4}]);
 assert.equal(s.confrontation.remaining.octopus.length,3);
 assert.equal(getView(s,'octopus').confrontation.pendingStrategy.name,'墨汁遁逃');
 assert.equal(getView(s,'octopus').confrontation.pendingStrategy.stage,'execute');
 assert.deepEqual(getView(s,'shark').legalCommands,[]);
 const r=applyCommand(s,{type:'CONFRONTATION_SKIP_STRATEGY',role:'octopus'});
 assert.equal(r.state.phase,'shark-actions');
 assert.deepEqual(r.state.shark.hunger,[{id:'fixture-confrontation',color:'strike',value:4}]);
 assert.deepEqual(r.state.confrontation.remaining.octopus,['red','turquoise']);
 assert.deepEqual(r.state.confrontation.remaining.shark,['red','turquoise']);
});
