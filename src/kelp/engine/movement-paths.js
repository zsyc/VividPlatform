/**
 * Enumerate movement against an explicit directed-transition graph.
 *
 * `transitions['previous>current']` is supplied by a separately verified board
 * definition and specifies forward choices; there is no guessed U-turn rule.
 * Empty space ends movement; occupied spaces can be crossed only as a strictly
 * decreasing current chain. This generic function is NOT yet wired into Kelp's
 * legacy engine until the v15 graph and heading transitions are verified.
 */
export function findLegalMoves(graph, position, currents) {
  if (!graph || !Array.isArray(graph.spaces) || !graph.transitions || !position || !currents)
    throw new TypeError('invalid movement data');
  const spaces=new Set(graph.spaces);
  if (spaces.size!==graph.spaces.length || !spaces.has(position.current))
    throw new Error('invalid or duplicate spaces');
  for (const id of spaces) {
    const value=currents[id];
    if (value!==null && (!Number.isInteger(value) || value<1))
      throw new Error(`invalid current value for ${id}`);
  }
  const moves=[];
  function walk(previous,current,path,lastValue) {
    const next=graph.transitions[`${previous}>${current}`] ?? [];
    if (!Array.isArray(next)) throw new Error('invalid transition list');
    for (const id of next) {
      if (!spaces.has(id)) throw new Error(`unknown space ${id}`);
      if (id===position.current || path.includes(id)) continue;
      const value=currents[id], newPath=[...path,id];
      if (value===null) {
        moves.push({path:newPath, firstCurrent:path[0] ?? null});
      } else if (value<lastValue) {
        walk(current,id,newPath,value);
      }
    }
  }
  walk(position.previous,position.current,[],Infinity);
  return moves;
}
