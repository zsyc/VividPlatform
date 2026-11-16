import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,applyCommand,getView} from '../engine/kelp-engine.js';
import {encodeSave,decodeSave,createSaveStore} from './local-save.js';

test('本地存档自然状态往返且不泄漏引用',()=>{
  const start=createGame(1);
  const command=getView(start,'octopus').legalCommands.find(c=>c.type==='OCTOPUS_DISCARD_HIDE');
  const state=applyCommand(start,command).state;
  const restored=decodeSave(encodeSave(state,'octopus'));
  assert.deepEqual(restored,{state,role:'octopus'});
  restored.state.rng=0;assert.notEqual(state.rng,0);
});

test('非法JSON、旧档、伪造状态和错误角色明确拒绝',()=>{
  const state=createGame(1), encoded=encodeSave(state,'octopus');
  assert.throws(()=>decodeSave('{'),/存档/);
  const old=JSON.parse(encoded);old.state.version='kelp-day-v15-graph-23';
  assert.throws(()=>decodeSave(JSON.stringify(old)),/旧版存档/);
  const damaged=JSON.parse(encoded);damaged.state.rng=0;
  assert.throws(()=>decodeSave(JSON.stringify(damaged)),/存档/);
  const role=JSON.parse(encoded);role.role='admin';
  assert.throws(()=>decodeSave(JSON.stringify(role)),/存档/);
});

test('自然对峙单方暗选后可重放恢复并确定下一结果',()=>{
  let state=createGame(10);
  const command=(role,type,filter=()=>true)=>getView(state,role).legalCommands.find(c=>c.type===type&&filter(c));
  const run=c=>{assert.ok(c);const r=applyCommand(state,c);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));state=r.state;};
  for(const id of ['octopus-O1-5','octopus-O1-8'])run(command('octopus','OCTOPUS_DISCARD_HIDE',c=>c.cardUid===id));
  run(command('octopus','END_OCTOPUS_TURN'));
  run(command('shark','DRAW_AND_ROLL'));run(command('shark','ROLL_DRAWN_DICE'));
  run(command('shark','MOVE',c=>c.destination==='cur-17'));
  run(command('shark','STRIKE',c=>c.zoneId==='kelp-e'));
  run(command('shark','END_ACTION_PLACEMENT'));
  run(command('shark','REVEAL_ACTION',c=>c.zoneId==='kelp-e'));
  run(command('shark','CONFRONTATION_CHOICE',c=>c.color==='red'));
  const restored=decodeSave(encodeSave(state,'octopus')).state;
  assert.deepEqual(restored,state);
  const next=command('octopus','CONFRONTATION_CHOICE',c=>c.color==='red');
  assert.deepEqual(applyCommand(restored,next),applyCommand(state,next));
});

test('seed分区自动恢复，损坏档阻止覆盖，合法导入前先验证',()=>{
  const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  const a=createSaveStore(storage,1),b=createSaveStore(storage,2);
  assert.equal(a.load(),null);a.save(createGame(1),'octopus');
  assert.equal(b.load(),null);assert.deepEqual(a.load().state,createGame(1));
  const text=map.get(a.key);assert.throws(()=>a.import('{'),/存档/);assert.equal(map.get(a.key),text);
  map.set(a.key,'损坏的原始内容');
  const damaged=createSaveStore(storage,1);
  assert.throws(()=>damaged.load(),/存档/);
  assert.throws(()=>damaged.save(createGame(1),'octopus'),/存档/);
  assert.throws(()=>damaged.import(text),/存档/);
  assert.equal(map.get(a.key),'损坏的原始内容');
});

test('外部变更存档不可被旧页面静默覆盖，导入seed不匹配拒绝',()=>{
  const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  const a=createSaveStore(storage,1);a.load();a.save(createGame(1),'octopus');
  assert.throws(()=>a.import(encodeSave(createGame(2),'octopus')),/seed/);
  const text=map.get(a.key);assert.ok(text);map.set(a.key,'外部修改');
  assert.throws(()=>a.save(createGame(1),'shark'),/存档/);
  assert.equal(map.get(a.key),'外部修改');
});
