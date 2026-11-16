import test from 'node:test';
import assert from 'node:assert/strict';
import { enumeratePortMoves } from './port-movement.js';
const graph={spaces:['A','B','C','D'],ports:{
 A:[{id:'aj',to:'J',opposite:'ja'}],
 J:[{id:'ja',to:'A',opposite:'aj'},{id:'jb',to:'B',opposite:'bj'},{id:'jc',to:'C',opposite:'cj'}],
 B:[{id:'bj',to:'J',opposite:'jb'},{id:'bd',to:'D',opposite:'db'}],
 C:[{id:'cj',to:'J',opposite:'jc'}],D:[{id:'db',to:'B',opposite:'bd'}],
},turns:{A:{},J:{ja:['jb','jc'],jb:['ja'],jc:['ja']},B:{bj:['bd'],bd:['bj']},C:{},D:{}}};
const blank={A:null,B:null,C:null,D:null};
test('中立朝向沿端口可走至 B 或 C，禁止未经定义的掉头',()=>{
 const m=enumeratePortMoves(graph,{space:'A',incoming:null},blank).moves;
 assert.deepEqual(m.map(x=>x.destination),['B','C']);
 assert.deepEqual(m.map(x=>x.path),[['aj','jb'],['aj','jc']]);
});
test('仅按端口转向表行走，不会允许非回边但仍向后的出口',()=>{
 const m=enumeratePortMoves(graph,{space:'C',incoming:null},blank).moves;
 assert.deepEqual(m.map(x=>x.destination),['A']);
});
test('越过水流后继续从正确入口端口向前，不能反向',()=>{
 const m=enumeratePortMoves(graph,{space:'A',incoming:null},{...blank,B:2}).moves;
 assert.deepEqual(m.map(x=>x.destination),['D','C']);
 assert.deepEqual(m[0].spaces,['B','D']);
 assert.equal(m[0].firstCurrent,'B');
 assert.equal(m[0].incoming,'db');
});
test('所有方向被递增水流阻塞，返回最近占据格作为回袋候选',()=>{
 const x=enumeratePortMoves(graph,{space:'A',incoming:null},{...blank,B:1,C:1,D:2});
 assert.equal(x.moves.length,0);
 assert.deepEqual(x.fallback.map(m=>m.destination),['B','C']);
});
test('拒绝未知方向或缺失反向端口',()=>{
 assert.throws(()=>enumeratePortMoves(graph,{space:'A',incoming:'bad'},blank));
 const bad=structuredClone(graph);bad.ports.J[0].opposite='broken';
 assert.throws(()=>enumeratePortMoves(bad,{space:'A',incoming:null},blank));
});
