/** Enumerate next empty space via marked junction graph.
 * Incoming is the graph vertex by which the shark reached its current space;
 * null is allowed only when the caller has established a perpendicular heading.
 * The caller supplies a validated bidirectional physical graph. No claim that
 * an arbitrary marked branch is legally traversable is made by this function.
 */
export function enumerateGraphMoves(board,position,currents) {
  if (!board || !Array.isArray(board.spaces) || !board.adjacency || !position || !currents)
    throw new TypeError('invalid movement graph');
  const spaces=new Set(board.spaces), graph=board.adjacency;
  if (spaces.size!==board.spaces.length || !spaces.has(position.space)) throw Error('invalid spaces');
  for (const id of spaces) {
    if (!Object.hasOwn(graph,id)) throw Error(`missing space ${id}`);
    if (currents[id]!==null && (!Number.isInteger(currents[id]) || currents[id]<1)) throw Error(`invalid current ${id}`);
  }
  for (const [id,neighbors] of Object.entries(graph)) {
    if (!Array.isArray(neighbors) || new Set(neighbors).size!==neighbors.length) throw Error('invalid adjacency');
    for(const n of neighbors) if (!Array.isArray(graph[n]) || !graph[n].includes(id) || n===id) throw Error('asymmetric adjacency');
  }
  if(position.incoming!==null && !graph[position.space].includes(position.incoming)) throw Error('invalid incoming direction');
  const moves=[], firstSpaces=[];
  function visit(current,previous,vertices,passed,lastValue,visited) {
    for (const n of graph[current]) {
      if(n===previous || visited.has(n)) continue;
      const path=[...vertices,n], seen=new Set(visited);seen.add(n);
      if (!spaces.has(n)) {visit(n,current,path,passed,lastValue,seen);continue;}
      const value=currents[n], nextPassed=[...passed,n];
      if(passed.length===0) firstSpaces.push({destination:n,vertices:path,incoming:current});
      if(value===null) {
        moves.push({destination:n,spaces:nextPassed,vertices:path,incoming:current,firstCurrent:passed[0] ?? null});
      } else if(value<lastValue) {
        visit(n,current,path,nextPassed,value,seen);
      }
    }
  }
  visit(position.space,position.incoming,[],[],Infinity,new Set([position.space]));
  // FAQ: if no legal move exists, remove the closest current die to the bag.
  // The closest reachable space is one movement-space away; keep distinct paths
  // because they may result in different incoming directions at that same space.
  const fallback=moves.length ? [] : firstSpaces.filter(m=>currents[m.destination]!==null)
    .map(m=>({...m,spaces:[m.destination],removeToBag:m.destination}));
  return {moves,fallback};
}
