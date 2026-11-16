import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame, getView, applyCommand} from './kelp-engine.js';

for (const [type, choice] of [
  ['hide-2', {zoneIds:[]}],
  ['discard-1-current', {}],
  ['discard-2-currents', {spaceIds:[]}],
  ['move-shark-to-den', {spaceId:'cur-0'}],
]) test(`${type}: 仅章鱼有权结算`, () => {
  const s=createGame(17); s.activeRole='shark'; s.phase='trap';
  s.pendingTrap={type,zoneId:'center'};
  assert.ok(getView(s,'octopus').legalCommands.some(c=>c.type==='RESOLVE_TRAP'));
  assert.ok(!getView(s,'shark').legalCommands.some(c=>c.type==='RESOLVE_TRAP'));
  for (const role of ['shark', undefined]) {
    const r=applyCommand(s,{type:'RESOLVE_TRAP',role,choice});
    assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED'));
    assert.deepEqual(r.state,s);
  }
  const r=applyCommand(s,{type:'RESOLVE_TRAP',role:'octopus',choice});
  assert.ok(r.events.some(e=>e.type==='TRAP_RESOLVED'));
});

test('陷阱合法命令仅在陷阱阶段出现',()=>{
  const s=createGame(17); s.phase='shark-actions'; s.pendingTrap={type:'hide-2',zoneId:'center'};
  assert.ok(!getView(s,'octopus').legalCommands.some(c=>c.type==='RESOLVE_TRAP'));
  assert.ok(applyCommand(s,{type:'RESOLVE_TRAP',role:'octopus',choice:{zoneIds:[]}}).events.some(e=>e.type==='COMMAND_REJECTED'));
});

test('陷阱历史记录实际决策方且缺少角色的旧命令明确拒绝',()=>{
  const s=createGame(17);s.activeRole='shark';s.phase='trap';
  s.pendingTrap={type:'hide-2',zoneId:'center'};
  const old=applyCommand(s,{type:'RESOLVE_TRAP',choice:{zoneIds:[]}});
  assert.match(old.events[0].reason,/旧.*陷阱.*角色/);
  assert.deepEqual(old.state,s);
  const result=applyCommand(s,{type:'RESOLVE_TRAP',role:'octopus',choice:{zoneIds:[]}});
  assert.equal(result.state.history.at(-1).role,'octopus');
  assert.equal(result.state.history.at(-1).command.role,'octopus');
});

test('陷阱命令可从相同状态确定性重放，不修改已保存的旧历史',()=>{
  const s=createGame(17);s.activeRole='shark';s.phase='trap';
  s.pendingTrap={type:'hide-2',zoneId:'center'};
  s.history.push({phase:'trap',role:'shark',command:{type:'RESOLVE_TRAP',choice:{zoneIds:[]}}});
  const restored=JSON.parse(JSON.stringify(s));
  const cmd={type:'RESOLVE_TRAP',role:'octopus',choice:{zoneIds:[]}};
  const result=applyCommand(s,cmd);
  assert.deepEqual(applyCommand(restored,cmd),result);
  assert.equal(result.state.history[0].role,'shark');
  assert.equal(result.state.history[0].command.role,undefined);
});
