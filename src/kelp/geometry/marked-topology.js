/** Split editor edges at explicit edge-junctions without inventing turns.
 * Both the marked direction and an undirected physical connectivity view are
 * provided; neither is a rules-approved movement graph or heading model.
 */
export function buildMarkedTopology(map) {
  if (!map || !Array.isArray(map.nodes) || !Array.isArray(map.edges)) throw new TypeError('invalid map');
  const nodes=new Map();
  for (const n of map.nodes) {
    if (!n.id || nodes.has(n.id)) throw new Error('duplicate or invalid node');
    nodes.set(n.id,n);
  }
  const edges=new Map(), junctions=new Map();
  for (const edge of map.edges) {
    if (!edge.id || edges.has(edge.id)) throw new Error('duplicate or invalid edge');
    edges.set(edge.id,edge);
    for (const j of edge.junctions ?? []) {
      if (!j.id || junctions.has(j.id) || nodes.has(j.id)) throw new Error('duplicate junction');
      if (!Number.isInteger(j.pointIdx) || j.pointIdx<0 || (j.t!==undefined && (typeof j.t!=='number'||j.t<0||j.t>1))) throw new Error('invalid junction position');
      junctions.set(j.id,{edgeId:edge.id,position:j.pointIdx+(j.t ?? 0)});
    }
  }
  const directed=new Map(), undirected=new Map(), spaceSet=new Set();
  const vertex=id=>{if(!directed.has(id)){directed.set(id,new Set());undirected.set(id,new Set());}};
  function endpoint(e) {
    if (e?.kind==='node' && nodes.has(e.nodeId)) {spaceSet.add(e.nodeId);return e.nodeId;}
    if (e?.kind==='edge-junction' && junctions.get(e.junctionId)?.edgeId===e.edgeId) return e.junctionId;
    throw new Error('invalid endpoint or junction reference');
  }
  for (const edge of map.edges) {
    const inner=(edge.junctions ?? []).slice().sort((a,b)=>junctions.get(a.id).position-junctions.get(b.id).position);
    const seq=[endpoint(edge.from),...inner.map(j=>j.id),endpoint(edge.to)];
    for (const id of seq) vertex(id);
    for(let i=0;i<seq.length-1;i++) {
      const a=seq[i], b=seq[i+1];
      if(a===b) throw new Error('self-loop edge');
      directed.get(a).add(b); undirected.get(a).add(b); undirected.get(b).add(a);
    }
  }
  const plain=m=>Object.fromEntries([...m].map(([k,v])=>[k,[...v].sort()]));
  return {spaceIds:[...spaceSet].sort(),junctionIds:[...junctions.keys()].sort(),markedDirection:plain(directed),undirected:plain(undirected)};
}
