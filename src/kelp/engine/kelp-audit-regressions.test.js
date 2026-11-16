import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, getView, applyCommand } from './kelp-engine.js';

function trapState() {
  const s=createGame(17);s.activeRole='shark';s.phase='trap';
  s.pendingTrap={type:'move-shark-to-den',zoneId:'center'};
  return s;
}
test('有空巢穴时，不能选择被水流覆盖的巢穴',()=>{
  const s=trapState();s.currentSpaces[0].value=1;
  const legal=getView(s,'octopus').legalCommands.filter(c=>c.type==='RESOLVE_TRAP');
  assert.ok(!legal.some(c=>c.choice?.spaceId==='cur-0'));
  const r=applyCommand(s,{type:'RESOLVE_TRAP',role:'octopus',choice:{spaceId:'cur-0'}});
  assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.deepEqual(r.state,s);
});
test('四个巢穴都有水流时，可移除所选巢穴的骰子再入巢',()=>{
  const s=trapState();for(const n of [0,4,8,12])s.currentSpaces[n].value=1;
  const legal=getView(s,'octopus').legalCommands.filter(c=>c.type==='RESOLVE_TRAP');
  assert.equal(legal.length,4);
  const r=applyCommand(s,{type:'RESOLVE_TRAP',role:'octopus',choice:{spaceId:'cur-0'}});
  assert.ok(r.events.some(e=>e.type==='CURRENT_RETURNED'));
  assert.equal(r.state.shark.position.space,0);
  assert.equal(r.state.currentSpaces[0].value,null);
});
test('对峙未揭牌时事件不泄露秘密颜色',()=>{
  const s=createGame(17);s.phase='confrontation';
  s.confrontation={active:true,round:1,remaining:{octopus:['yellow','red','turquoise'],shark:['yellow','red','turquoise']},chosen:{octopus:null,shark:null},dieValue:1,lastResult:null};
  const r=applyCommand(s,{type:'CONFRONTATION_CHOICE',role:'octopus',color:'yellow'});
  assert.ok(r.events.some(e=>e.type==='CONFRONTATION_CHOSEN'));
  assert.ok(!JSON.stringify(r.events).includes('yellow'));
  assert.equal(getView(r.state,'shark').confrontation.selfChoice,null);
});
