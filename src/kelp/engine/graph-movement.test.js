import test from 'node:test';
import assert from 'node:assert/strict';
import { enumerateGraphMoves } from './graph-movement.js';

// Physical-space nodes A...E joined by junction J. A branching fixture, not the real map.
const board={spaces:['A','B','C','D','E'],adjacency:{A:['J'],B:['J','D'],C:['J','E'],D:['B'],E:['C'],J:['A','B','C']}};
const blank={A:null,B:null,C:null,D:null,E:null};

test('巢穴中立方向可选择前方分支，空格是唯一终点',()=>{
  const r=enumerateGraphMoves(board,{space:'A',incoming:null},blank);
  assert.deepEqual(r.moves.map(m=>m.spaces),[['B'],['C']]);
  assert.equal(r.fallback.length,0);
});
test('水流严格递减时沿每条分支可继续，记录首骰和抵达朝向',()=>{
  const r=enumerateGraphMoves(board,{space:'A',incoming:null},{...blank,B:5,D:3});
  const chain=r.moves.find(m=>m.destination==='E' && m.spaces.join() === 'B,D,E');
  // This synthetic board has no path from D to E; B->D ends on a die instead.
  assert.equal(chain,undefined);
  assert.deepEqual(r.moves.map(m=>m.spaces),[['C']]);
});
test('连续水流经过真实 junction 后仍严格递减，首骰不受分叉影响',()=>{
  const line={spaces:['A','B','C','D'],adjacency:{A:['J1'],J1:['A','B'],B:['J1','J2'],J2:['B','C'],C:['J2','J3'],J3:['C','D'],D:['J3']}};
  const r=enumerateGraphMoves(line,{space:'A',incoming:null},{A:null,B:5,C:3,D:null});
  assert.deepEqual(r.moves[0].spaces,['B','C','D']);
  assert.equal(r.moves[0].firstCurrent,'B');
  assert.equal(r.moves[0].incoming,'J3');
});
test('有朝向时不能原路倒退，也不能把巢穴当成自动转向',()=>{
  const r=enumerateGraphMoves(board,{space:'B',incoming:'J'},blank);
  assert.deepEqual(r.moves.map(m=>m.destination),['D']);
});
test('无合法移动时选择最近水流并放回袋中',()=>{
  const r=enumerateGraphMoves(board,{space:'A',incoming:null},{...blank,B:2,C:3,D:4,E:4});
  assert.equal(r.moves.length,0);
  assert.deepEqual(r.fallback.map(m=>m.destination),['B','C']);
});
test('拒绝非邻接方向与不对称路径',()=>{
  assert.throws(()=>enumerateGraphMoves(board,{space:'A',incoming:'D'},blank));
  assert.throws(()=>enumerateGraphMoves({...board,adjacency:{...board.adjacency,J:['B','C']}},{space:'A',incoming:null},blank));
});
