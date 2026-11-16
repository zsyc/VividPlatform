import test from 'node:test';
import assert from 'node:assert/strict';
import { findLegalMoves } from './movement-paths.js';

// Artificial fixture: at X the swimmer can branch to B or C; this is not the game map.
const graph = {
  spaces: ['A','B','C','D','E'],
  transitions: {
    'START>A':['B','C'],
    'A>B':['D'],
    'A>C':['E'],
    'B>D':['E'],
    'C>E':['D'],
  },
};
const empty = {A:null,B:null,C:null,D:null,E:null};

test('空水流格必须停下，可在分叉各自选择下一格',()=>{
  const moves=findLegalMoves(graph,{previous:'START',current:'A'},empty);
  assert.deepEqual(moves.map(m=>m.path),[['B'],['C']]);
});
test('越过点数严格递减的相连水流，记录第一颗用于成长',()=>{
  const values={...empty,B:5,D:3};
  const moves=findLegalMoves(graph,{previous:'START',current:'A'},values);
  assert.deepEqual(moves.map(m=>m.path),[['B','D','E'],['C']]);
  assert.equal(moves[0].firstCurrent,'B');
});
test('禁止平数或递增的连续水流，且不能把占据格当终点',()=>{
  for(const value of [4,5,6]) {
    const moves=findLegalMoves(graph,{previous:'START',current:'A'},{...empty,B:4,D:value});
    assert.deepEqual(moves.map(m=>m.path),[['C']]);
  }
});
test('无后续路径或所有分支不合法时返回空；不自行掉头',()=>{
  assert.deepEqual(findLegalMoves(graph,{previous:'Q',current:'E'},empty),[]);
});
test('拒绝缺失、重复、非法骰值及异常路径配置',()=>{
  assert.throws(()=>findLegalMoves(graph,{previous:'START',current:'A'},{...empty,B:0}));
  assert.throws(()=>findLegalMoves(graph,{previous:'START',current:'A'},{...empty,B:undefined}));
  assert.throws(()=>findLegalMoves({...graph,spaces:['A','A']},{previous:'START',current:'A'},empty));
  assert.throws(()=>findLegalMoves({...graph,transitions:{'START>A':['unknown']}},{previous:'START',current:'A'},empty));
});
