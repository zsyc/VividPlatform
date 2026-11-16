/** Enumerate moves using explicit geometric port-to-port turn permissions.
 * Port graph is precomputed from the marked source; turn policy (dot >= 0)
 * is a documented interpretation, not a rulebook-specified angle threshold.
 */
export function enumeratePortMoves(graph,position,currents) {
  if (!graph || !Array.isArray(graph.spaces) || !graph.ports || !graph.turns || !position || !currents)
    throw TypeError('invalid port graph');
  const spaces=new Set(graph.spaces), lookup=new Map();
  if(spaces.size!==graph.spaces.length || !spaces.has(position.space)) throw Error('invalid spaces');
  for(const id of spaces) {
    if (!Array.isArray(graph.ports[id])) throw Error('missing space');
    if(currents[id]!==null && (!Number.isInteger(currents[id])||currents[id]<1)) throw Error('invalid current');
  }
  for(const [vertex,ports] of Object.entries(graph.ports)) {
    if(!Array.isArray(ports)) throw Error('invalid ports');
    for(const port of ports) {
      if(lookup.has(port.id)) throw Error('duplicate port');
      lookup.set(port.id,{...port,vertex});
    }
  }
  for(const port of lookup.values()) {
    const other=lookup.get(port.opposite);
    if(!other || other.opposite!==port.id || other.vertex!==port.to || other.to!==port.vertex) throw Error('invalid opposite port');
  }
  if(position.incoming!==null && lookup.get(position.incoming)?.vertex!==position.space) throw Error('invalid incoming');
  const moves=[],firstSpaces=[];
  function visit(vertex,incoming,path,passed,lastValue,visited) {
    const allowed=incoming===null ? graph.ports[vertex].map(p=>p.id) : graph.turns[vertex]?.[incoming] ?? [];
    for(const id of allowed) {
      const port=lookup.get(id);
      if(!port || port.vertex!==vertex) throw Error('invalid turn');
      const next=port.to;
      if(visited.has(next)) continue;
      const route=[...path,id], seen=new Set(visited);seen.add(next);
      if(!spaces.has(next)) {visit(next,port.opposite,route,passed,lastValue,seen);continue;}
      const value=currents[next], passedNext=[...passed,next];
      if(passed.length===0) firstSpaces.push({destination:next,path:route,incoming:port.opposite});
      if(value===null) moves.push({destination:next,path:route,spaces:passedNext,incoming:port.opposite,firstCurrent:passed[0]??null});
      else if(value<lastValue) visit(next,port.opposite,route,passedNext,value,seen);
    }
  }
  visit(position.space,position.incoming,[],[],Infinity,new Set([position.space]));
  const fallback=moves.length ? [] : firstSpaces.filter(m=>currents[m.destination]!==null)
    .map(m=>({...m,spaces:[m.destination],removeToBag:m.destination}));
  return {moves,fallback};
}
