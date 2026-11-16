import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { buildMarkedTopology } from './marked-topology.js';
import { DAY_V15_SPACES, DAY_V15_ADJACENCY } from './day-v15-map.js';

const fixture={nodes:[{id:'a',label:'1'},{id:'b',label:'2'},{id:'c',label:'3'}],edges:[
  {id:'e1',from:{kind:'node',nodeId:'a'},to:{kind:'node',nodeId:'b'},junctions:[{id:'j1',pointIdx:0,t:0.5}]},
  {id:'e2',from:{kind:'edge-junction',edgeId:'e1',junctionId:'j1'},to:{kind:'node',nodeId:'c'}}
]};
test('保留标注分叉：一条边切分为两段并连接到分支',()=>{
  const g=buildMarkedTopology(fixture);
  assert.deepEqual(g.undirected.a,['j1']);
  assert.deepEqual(g.undirected.j1,['a','b','c']);
  assert.deepEqual(g.markedDirection.j1,['b','c']);
  assert.deepEqual(g.markedDirection.b,[]);
});
test('引用不存在或挂错父边的 junction 时拒绝构建',()=>{
  const broken=structuredClone(fixture); broken.edges[1].from.edgeId='e2';
  assert.throws(()=>buildMarkedTopology(broken),/junction/);
});
test('不得将同坐标的两个不同 junction 擅自合并',()=>{
  const d=structuredClone(fixture);d.edges.push({id:'e3',from:{kind:'edge-junction',edgeId:'e1',junctionId:'j1'},to:{kind:'node',nodeId:'b'},junctions:[{id:'j2',pointIdx:0,t:0.5}]});
  const g=buildMarkedTopology(d);
  assert.ok(g.undirected.j1.includes('j2'));
  assert.ok(g.undirected.j2.includes('j1'));
});
const local=new URL('../local/demo/map.json',import.meta.url);
test('真实标注图全部 28 条线均可解析并保留 20 个目标格', {skip:!existsSync(local)},()=>{
  const map=JSON.parse(readFileSync(local)); const g=buildMarkedTopology(map);
  assert.equal(map.edges.length,28);
  assert.equal(Object.keys(g.undirected).length,34);
  assert.equal(g.spaceIds.length,20);
  assert.equal(g.junctionIds.length,14);
  assert.ok(g.spaceIds.includes('node-5d5e9cf9-e49e-48c9-b35b-8a6b46baa00c'));
  const ids=Object.fromEntries(DAY_V15_SPACES.map(s=>[s.nodeId,s.id]));
  const translated=Object.fromEntries(Object.entries(g.undirected).map(([k,v])=>[ids[k]??k,v.map(n=>ids[n]??n).sort()]));
  const snapshot=Object.fromEntries(Object.entries(DAY_V15_ADJACENCY).map(([k,v])=>[k,[...v].sort()]));
  assert.deepEqual(translated,snapshot);
  for (const s of DAY_V15_SPACES) {
    const original=map.nodes.find(n=>n.id===s.nodeId);
    assert.equal(original.label,s.label);
    assert.equal(original.x,s.x); assert.equal(original.y,s.y);
  }
});
