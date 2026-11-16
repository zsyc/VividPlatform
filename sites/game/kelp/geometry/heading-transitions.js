/** Construct physical port-to-port transitions from editor geometry.
 * A port points out of a vertex; on entry its negation is the heading.
 * A non-negative dot product permits forward/sideways turns (see tests).
 * Only zero-length connected junction segments are contracted. Edge/segment
 * identities remain on ports, including parallel edges. Marked arrows are ignored.
 */
export function buildHeadingTransitions(map) {
  if (!Array.isArray(map?.nodes) || !Array.isArray(map?.edges)) throw TypeError('invalid map');
  const nodes = new Map(), edges = new Map(), junctions = new Map();
  for (const n of map.nodes) {
    if (!n.id || nodes.has(n.id) || !Number.isFinite(n.x) || !Number.isFinite(n.y)) throw Error('invalid node');
    nodes.set(n.id,n);
  }
  for (const e of map.edges) {
    if (!e.id || edges.has(e.id)) throw Error('invalid edge');
    edges.set(e.id,e);
    for (const j of e.junctions ?? []) {
      if (!j.id || junctions.has(j.id) || nodes.has(j.id)) throw Error('invalid junction');
      junctions.set(j.id,{edge:e, junction:j});
    }
  }
  const cache = new Map(), resolving = new Set();
  function endpoint(ref) {
    if (ref?.kind === 'node' && nodes.has(ref.nodeId)) return nodes.get(ref.nodeId);
    const entry = junctions.get(ref?.junctionId);
    if (ref?.kind === 'edge-junction' && entry?.edge.id === ref.edgeId) return junctionPoint(ref.junctionId);
    throw Error('invalid endpoint');
  }
  function geometry(e) {
    if (cache.has(e.id)) return cache.get(e.id);
    if (resolving.has(e.id)) throw Error('cyclic edge geometry');
    resolving.add(e.id);
    const route=e.route, points=route?.points;
    if (!Array.isArray(points) || !['straight','polyline','orthogonal','bezier'].includes(route.type) || points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y))) throw Error('invalid route');
    if (route.type==='bezier' && points.length!==2) throw Error('invalid bezier');
    const g={type:route.type, points:[endpoint(e.from),...points,endpoint(e.to)]};
    cache.set(e.id,g); resolving.delete(e.id); return g;
  }
  function position(g,j) {
    if (g.type==='bezier') {
      if (!Number.isFinite(j.t) || j.t<0 || j.t>1) throw Error('invalid bezier junction');
      return j.t;
    }
    if (!Number.isInteger(j.pointIdx) || j.pointIdx<0 || j.pointIdx>=g.points.length-2) throw Error('invalid polyline junction');
    return j.pointIdx+1;
  }
  function point(g,t) {
    const p=g.points;
    if (g.type==='bezier') {
      const u=1-t; return {x:u**3*p[0].x+3*u*u*t*p[1].x+3*u*t*t*p[2].x+t**3*p[3].x,y:u**3*p[0].y+3*u*u*t*p[1].y+3*u*t*t*p[2].y+t**3*p[3].y};
    }
    const i=Math.min(Math.floor(t),p.length-2), f=t-i;
    return {x:p[i].x+(p[i+1].x-p[i].x)*f,y:p[i].y+(p[i+1].y-p[i].y)*f};
  }
  function junctionPoint(id) {
    const {edge,junction}=junctions.get(id), g=geometry(edge);
    return point(g,position(g,junction));
  }
  // One-sided tangent pointing from t into the segment towards end.
  function tangent(g,t,end) {
    const p=g.points, sign=Math.sign(end-t);
    if (g.type==='bezier') {
      const u=1-t;
      let x=3*(u*u*(p[1].x-p[0].x)+2*u*t*(p[2].x-p[1].x)+t*t*(p[3].x-p[2].x));
      let y=3*(u*u*(p[1].y-p[0].y)+2*u*t*(p[2].y-p[1].y)+t*t*(p[3].y-p[2].y));
      if (Math.hypot(x,y)<1e-10) { const a=point(g,t), b=point(g,t+(end-t)*1e-5); x=(b.x-a.x)*sign; y=(b.y-a.y)*sign; }
      return {x:x*sign,y:y*sign};
    }
    const at=point(g,t), step=sign;
    for (let k=t+step; sign>0 ? k<=end : k>=end; k+=step) {
      const q=point(g,k), x=q.x-at.x, y=q.y-at.y;
      if (Math.hypot(x,y)>1e-10) return {x,y};
    }
    return {x:0,y:0};
  }
  const parent=new Map(), segments=[];
  const add=id=>{if (!parent.has(id)) parent.set(id,id);};
  function root(id) { const p=parent.get(id); if (p!==id) parent.set(id,root(p)); return parent.get(id); }
  function unite(a,b) {a=root(a);b=root(b);if(a!==b) parent.set(b,a);}
  const refId=r=>r.kind==='node'?r.nodeId:r.junctionId;
  for (const e of map.edges) {
    const g=geometry(e), end=g.type==='bezier'?1:g.points.length-1;
    const seq=[{id:refId(e.from),t:0},...(e.junctions ?? []).map(j=>({id:j.id,t:position(g,j)})).sort((a,b)=>a.t-b.t),{id:refId(e.to),t:end}];
    seq.forEach(v=>add(v.id));
    for(let i=0;i<seq.length-1;i++) {
      const a=seq[i], b=seq[i+1], va=tangent(g,a.t,b.t), vb=tangent(g,b.t,a.t);
      if (Math.hypot(va.x,va.y)<1e-10 && Math.hypot(vb.x,vb.y)<1e-10) {
        if (!junctions.has(a.id) || !junctions.has(b.id)) throw Error('zero length segment involving space');
        unite(a.id,b.id);
      } else {
        if (Math.hypot(va.x,va.y)<1e-10 || Math.hypot(vb.x,vb.y)<1e-10) throw Error('undefined tangent');
        segments.push({edgeId:e.id,index:i,a,b,va,vb});
      }
    }
  }
  const vertexOf=Object.fromEntries([...parent.keys()].map(id=>[id,root(id)])), ports={}, transitions={};
  for (const v of Object.values(vertexOf)) ports[v] ??= [];
  for (const s of segments) {
    const a=vertexOf[s.a.id], b=vertexOf[s.b.id];
    for (const [side,vertex,to,vector] of [['a',a,b,s.va],['b',b,a,s.vb]]) {
      const length=Math.hypot(vector.x,vector.y);
      ports[vertex].push({id:`${s.edgeId}:${s.index}:${side}`,edgeId:s.edgeId,segment:s.index,to,vector:{x:vector.x/length,y:vector.y/length}});
    }
  }
  for (const [v,list] of Object.entries(ports)) {
    transitions[v]={};
    for (const incoming of list) transitions[v][incoming.id]=list.filter(out=>{
      if(out.id===incoming.id)return false;
      const dot=incoming.vector.x*out.vector.x+incoming.vector.y*out.vector.y;
      // The outgoing vector exactly aligned with the incoming port is a 180° reversal.
      return dot < 1-1e-10;
    }).map(p=>p.id);
  }
  return {vertexOf,ports,transitions};
}
