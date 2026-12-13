import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,applyCommand,getView} from '../engine/kelp-engine.js';
import {encodeSave,decodeSave,createSaveStore} from './local-save.js';

test('本地存档自然状态往返且不泄漏引用',()=>{
  let start=applyCommand(createGame(1),{type:'SETUP_SHARK_DEN',spaceId:'cur-0'}).state;
  start=applyCommand(start,{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state;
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
  let state=applyCommand(createGame(10),{type:'SETUP_SHARK_DEN',spaceId:'cur-4'}).state;
  state=applyCommand(state,{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state;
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

test('NEG-25：写入 graph-24 旧版存档或篡改 history 插入非法指令均明确拒收并锁定保护槽位',()=>{
  const base=applyCommand(createGame(1),{type:'SETUP_SHARK_DEN',spaceId:'cur-0'}).state;
  const cmd=getView(base,'octopus').legalCommands.find(c=>c.type==='OCTOPUS_DISCARD_HIDE');
  const progressed=applyCommand(base,cmd).state;
  const encoded=encodeSave(progressed,'octopus');

  // 1) graph-24 旧版本号存档
  const oldSave=JSON.parse(encoded);
  oldSave.state.version='kelp-day-v15-graph-24-shark-available';
  const oldText=JSON.stringify(oldSave);
  assert.throws(()=>decodeSave(oldText),/旧版存档/);
  const map1=new Map([[`kelp-local-save-1-seed-1`,oldText]]);
  const store1=createSaveStore({getItem:k=>map1.get(k)??null,setItem:(k,v)=>map1.set(k,v)},1);
  assert.throws(()=>store1.load(),/旧版存档/);
  assert.throws(()=>store1.save(progressed,'octopus'),/已锁定/);
  assert.throws(()=>store1.import(encoded),/已锁定/);
  assert.equal(map1.get(store1.key),oldText);

  // 2) history 插入非法指令的篡改存档
  const tampered=JSON.parse(encoded);
  tampered.state.history.push({
    turn:1,role:'octopus',phase:'octopus',
    command:{type:'END_OCTOPUS_TURN',role:'octopus'},
    events:[],rngBefore:tampered.state.rng,rngAfter:tampered.state.rng,
  });
  const tamperedText=JSON.stringify(tampered);
  assert.throws(()=>decodeSave(tamperedText),/存档/);
  const map2=new Map([[`kelp-local-save-1-seed-1`,tamperedText]]);
  const store2=createSaveStore({getItem:k=>map2.get(k)??null,setItem:(k,v)=>map2.set(k,v)},1);
  assert.throws(()=>store2.load(),/存档/);
  assert.throws(()=>store2.save(progressed,'octopus'),/已锁定/);
  assert.throws(()=>store2.import(encoded),/已锁定/);
  assert.equal(map2.get(store2.key),tamperedText);
});
