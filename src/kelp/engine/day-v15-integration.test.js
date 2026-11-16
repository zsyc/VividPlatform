import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, getView, applyCommand } from './kelp-engine.js';
import { DAY_V15_SPACES } from '../geometry/day-v15-map.js';
import { DAY_V15_PORTS } from '../geometry/day-v15-ports.js';

function sharkMoveState() {
  const s=createGame(17); s.activeRole='shark';s.phase='shark-move';
  s.shark.position={space:0,facing:'center',incoming:null};
  s.shark.pool=[];
  return s;
}
test('正式状态使用原图 20 格与 4 巢穴，不丢弃四个外围格',()=>{
  const s=createGame(17), g=getView(s,'shark').board.geometry;
  assert.equal(s.currentSpaces.length,20);
  assert.equal(g.currentSpaces.length,20);
  assert.deepEqual(g.currentSpaces.map(x=>x.label),DAY_V15_SPACES.map(x=>x.label));
  assert.equal(g.dens.length,4);
});
test('巢穴面向中心时，地图分叉允许选择合法目标并真实执行',()=>{
  const s=sharkMoveState(),v=getView(s,'shark');
  const moves=v.legalCommands.filter(c=>c.type==='MOVE');
  assert.deepEqual(new Set(moves.map(m=>m.destination)),new Set(['cur-19','cur-16','cur-1','cur-15']));
  const chosen=moves.find(m=>m.destination==='cur-16');
  const out=applyCommand(s,chosen);
  assert.ok(out.events.some(e=>e.type==='SHARK_MOVED'));
  assert.equal(out.state.shark.position.space,16);
  assert.ok(out.state.shark.position.incoming);
  assert.equal(out.state.phase,'shark-actions');
});
test('下回合不能回头，普通抵达巢穴不自动解除朝向',()=>{
  const s=sharkMoveState();
  const option=getView(s,'shark').legalCommands.find(c=>c.type==='MOVE' && c.destination==='cur-16');
  const first=applyCommand(s,option).state;
  first.phase='shark-move';
  const next=getView(first,'shark').legalCommands.filter(c=>c.type==='MOVE');
  assert.ok(next.length>0);
  assert.ok(next.every(c=>c.path[0]!==first.shark.position.incoming));
});
test('禁止伪造路径，非法命令不改变状态',()=>{
  const s=sharkMoveState();
  const r=applyCommand(s,{type:'MOVE',path:['cur-16'],destination:'cur-16'});
  assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.deepEqual(r.state,s);
});
test('真实地图上越过递减水流只移除第一颗至成长轨',()=>{
  const s=sharkMoveState();
  s.currentSpaces[16].value=3; s.currentSpaces[16].die={id:'fixture-16',color:'current',value:3}; s.currentSpaces[4].value=2; s.currentSpaces[4].die={id:'fixture-4',color:'current',value:2};
  const v=getView(s,'shark');
  const choice=v.options.moveSteps.find(x=>x.skipped.join(',')==='cur-16,cur-4');
  const route=v.legalCommands.find(c=>c.type==='MOVE' && JSON.stringify(c.path)===JSON.stringify(choice?.path));
  assert.ok(route, '真实地图应可沿两颗递减水流前进');
  const r=applyCommand(s,route);
  assert.ok(r.events.some(e=>e.type==='SHARK_MOVED'));
  assert.equal(r.state.currentSpaces[16].value,null);
  assert.equal(r.state.currentSpaces[4].value,2);
  assert.equal(r.state.pendingGrowth[0].die.id,'fixture-16');
});
test('水流阻死全部路线时依据 FAQ 返回最近水流入袋再进入该格',()=>{
  const s=sharkMoveState();
  for(const n of [19,15,16,1]) s.currentSpaces[n].value=1;
  for(const n of [12,13,3,4,2,14]) s.currentSpaces[n].value=2;
  const v=getView(s,'shark');
  const fallback=v.options.moveSteps.filter(x=>x.fallback);
  assert.ok(fallback.length>0);
  const c=v.legalCommands.find(x=>x.type==='MOVE' && JSON.stringify(x.path)===JSON.stringify(fallback[0].path));
  const r=applyCommand(s,c);
  assert.ok(r.events.some(e=>e.type==='CURRENT_RETURNED'));
  assert.equal(r.state.currentSpaces.find(x=>x.id===c.destination).value,null);
  assert.equal(r.state.shark.bag.length,s.shark.bag.length+1);
});
test('不兼容旧版 16 格存档必须明确拒绝，不能悄悄换图或崩溃',()=>{
  const s=sharkMoveState(); s.version='kelp-d1'; s.currentSpaces=s.currentSpaces.slice(0,16);
  delete s.shark.position.incoming;
  assert.throws(()=>getView(s,'shark'),/旧版|不兼容/);
  const r=applyCommand(s,{type:'MOVE',path:[]});
  assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED' && /旧版|不兼容/.test(e.reason)));
  assert.deepEqual(r.state,s);
});
test('原图 3 号格向北进入 J1 时，可转向 1 号格（不是 180°掉头）',()=>{
  const s=sharkMoveState();
  const incoming=DAY_V15_PORTS['cur-1'].find(p=>p.to!=='junction-6be25b91-dafc-4d6c-bf96-653b8224a0b3').id;
  s.shark.position={space:1,facing:'forward',incoming};
  const moves=getView(s,'shark').legalCommands.filter(c=>c.type==='MOVE');
  assert.ok(moves.some(c=>c.destination==='cur-0'));
});
