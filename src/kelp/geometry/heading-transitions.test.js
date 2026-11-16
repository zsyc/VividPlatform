import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { buildHeadingTransitions } from './heading-transitions.js';
import { DAY_V15_SPACES } from './day-v15-map.js';
import { DAY_V15_PORTS, DAY_V15_TURNS } from './day-v15-ports.js';

const localMap=new URL('../local/demo/map.json', import.meta.url);
const map = existsSync(localMap) ? JSON.parse(readFileSync(localMap)) : null;
test('real map: approaching J1 from 3 may turn toward 1 because it is not a 180° reversal', {skip: !map}, () => {
  const result = buildHeadingTransitions(map);
  const id = label => map.nodes.find(n => n.label === label).id;
  const j = 'junction-6be25b91-dafc-4d6c-bf96-653b8224a0b3';
  const vertex = result.vertexOf[j];
  const incoming = result.ports[vertex].find(p => p.to === id('3'));
  const outgoing = result.ports[vertex].find(p => p.to === id('1'));
  assert.ok(incoming && outgoing);
  assert.equal(result.transitions[vertex][incoming.id].includes(outgoing.id), true);
});

const node = (id,x,y) => ({id,x,y});
const ref = nodeId => ({kind:'node',nodeId});
const jr = (edgeId,junctionId) => ({kind:'edge-junction',edgeId,junctionId});
const edge = (id,from,to,route,junctions=[]) => ({id,from,to,route,junctions});
const straight = {type:'straight',points:[]};

test('polyline tangents allow every exit except an exact 180° reversal', () => {
  const m={nodes:[node('a',-10,0),node('b',10,0),node('c',0,10),node('d',-5,5),node('e',-20,0)],edges:[
    edge('main',ref('a'),ref('b'),{type:'polyline',points:[{x:0,y:0}]},[{id:'j',pointIdx:0}]),
    edge('side',jr('main','j'),ref('c'),straight),edge('oblique',jr('main','j'),ref('d'),straight),edge('reverse',jr('main','j'),ref('e'),straight)]};
  const r=buildHeadingTransitions(m), ps=r.ports[r.vertexOf.j];
  const port=id=>ps.find(p=>p.to===id).id, allowed=r.transitions[r.vertexOf.j][port('a')];
  assert.ok(allowed.includes(port('b'))); assert.ok(allowed.includes(port('c')));
  assert.ok(allowed.includes(port('d')),'135° turn is legal when only exact 180° reversal is forbidden');
  assert.ok(!allowed.includes(port('e')),'exactly reversing along the incoming heading is forbidden');
  assert.ok(!allowed.includes(port('a')),'the same incoming port is an immediate reversal');
  assert.ok(r.transitions[r.vertexOf.j][port('b')].includes(port('a')));
});

test('connected coincident junctions retain all incident branches', () => {
  const m={nodes:[node('a',-10,0),node('b',10,0),node('c',0,10),node('d',0,-10)],edges:[
    edge('main',ref('a'),ref('b'),{type:'polyline',points:[{x:0,y:0}]},[{id:'j1',pointIdx:0}]),
    edge('branch',jr('main','j1'),ref('c'),{type:'polyline',points:[{x:0,y:0}]},[{id:'j2',pointIdx:0}]),
    edge('other',jr('branch','j2'),ref('d'),straight)]};
  const r=buildHeadingTransitions(m), v=r.vertexOf.j1;
  assert.equal(v,r.vertexOf.j2); assert.deepEqual(r.ports[v].map(p=>p.to).sort(),['a','b','c','d']);
  const p=id=>r.ports[v].find(q=>q.to===id).id;
  assert.ok(r.transitions[v][p('a')].includes(p('c')));
});

test('real map has finite ports for every edge and complete transition rows', {skip: !map}, () => {
  const r=buildHeadingTransitions(map), all=Object.values(r.ports).flat();
  assert.equal(new Set(all.map(p=>p.id)).size,all.length);
  for (const p of all) {
    assert.ok(Number.isFinite(p.vector.x) && Number.isFinite(p.vector.y));
    assert.ok(Math.abs(Math.hypot(p.vector.x,p.vector.y)-1)<1e-10);
    assert.ok(r.ports[p.to]);
  }
  for (const [v,ports] of Object.entries(r.ports)) for (const p of ports) {
    assert.ok(Array.isArray(r.transitions[v][p.id]));
    for(const dest of r.transitions[v][p.id]) assert.ok(ports.some(q=>q.id===dest));
  }
  for (const e of map.edges) assert.ok(all.some(p=>p.edgeId===e.id),e.id);
  assert.equal(all.length/2, map.edges.length+map.edges.reduce((n,e)=>n+(e.junctions?.length??0),0)-2);
});

test('运行时方向快照必须与原始地图的切线计算一致', {skip: !map}, () => {
  const r=buildHeadingTransitions(map);
  const names=Object.fromEntries(DAY_V15_SPACES.map(s=>[s.nodeId,s.id]));
  const rename=x=>names[x]??x;
  const ports=Object.fromEntries(Object.entries(r.ports).map(([v,ps])=>[rename(v),ps.map(p=>({
    id:p.id,to:rename(p.to),opposite:p.id.endsWith(':a')?p.id.slice(0,-1)+'b':p.id.slice(0,-1)+'a',vector:p.vector,
  }))]));
  const turns=Object.fromEntries(Object.entries(r.transitions).map(([v,rows])=>[rename(v),rows]));
  assert.deepEqual(ports,DAY_V15_PORTS);
  assert.deepEqual(turns,DAY_V15_TURNS);
});
