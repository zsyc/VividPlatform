import { createMoveDemo } from '../interaction/demo-state.js';
import { mapSha256 } from '../geometry/crosswalk.js';
import { DAY_V15_SPACES } from '../geometry/day-v15-map.js';
import { describeMove, selectMoveTarget } from './swift-routes.js';
const $=id=>document.getElementById(id), NS='http://www.w3.org/2000/svg';
let app=createMoveDemo(),role='shark',nodes=[],selectedNode=null;
const S=1410/2906,BH=Math.round(3718*S),BY=Math.floor((3520-BH)/2);
function point(node) {
  const x=role==='octopus'?1410-node.x*S:node.x*S;
  const y=role==='octopus'?BH-node.y*S:node.y*S;
  return {x:80+x,y:BY+y,w:node.width*S,h:node.height*S};
}
function svg(name,attrs) {const e=document.createElementNS(NS,name);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);return e;}
function marker(node,text,fill) {
  if(!node)return;
  const p=point(node),g=svg('g',{class:'marker','aria-hidden':'true'});
  g.append(svg('circle',{cx:p.x,cy:p.y,r:29,fill,stroke:'#102d32','stroke-width':5}));
  const t=svg('text',{x:p.x,y:p.y,fill:'#fff'});t.textContent=text;g.append(t);$('overlay').append(g);
}
function describe(target) {
  const fallback=target.fallback?'移除目标水流；':'';
  return `${describeMove({destination:DAY_V15_SPACES.find(s=>s.nodeId===target.nodeId)?.id,path:target.path,swiftCardId:target.swiftCardId},app.view().game,target.arrivalHeading)}${fallback?`；${fallback}`:''}`;
}
function render() {
  const focusedNode=Array.from($('overlay').children).includes(document.activeElement)?document.activeElement?.dataset?.nodeId:null;
  const focusedRoute=Array.from($('routes').children).indexOf(document.activeElement);
  const vm=app.view();$('overlay').replaceChildren();$('routes').replaceChildren();
  $('board').src=`../local/baseline/v15/${role==='shark'?'鲨鱼':'章鱼'}.jpg`;
  $('board').alt=`${role==='shark'?'鲨鱼':'章鱼'}视角静态摆盘`;
  const byId=id=>nodes.find(n=>n.id===id);
  for(const current of vm.game.board.currentSpaces) {
    if(current.value!==null) marker(byId(DAY_V15_SPACES[current.index]?.nodeId),String(current.value),'#257ac0');
  }
  const shark=DAY_V15_SPACES[vm.game.shark.position.space];marker(byId(shark?.nodeId),'鲨','#d9534f');
  const grouped=new Map();
  for(const target of vm.moveTargets) {if(!grouped.has(target.nodeId))grouped.set(target.nodeId,[]);grouped.get(target.nodeId).push(target);}
  for(const [nodeId,choices] of grouped) {
    const n=byId(nodeId);if(!n)continue;const p=point(n);
    const rect=svg('rect',{x:p.x-p.w/2,y:p.y-p.h/2,width:p.w,height:p.h,class:`target${vm.selection?.nodeId===nodeId?' selected':''}`,tabindex:0,role:'button','aria-label':`移动到标注水流格 ${n.label}`});
    rect.dataset.nodeId=nodeId;
    const choose=()=>{selectedNode=nodeId;const options=app.view().moveTargets.filter(t=>t.nodeId===nodeId);
      if(options.length===1){selectMoveTarget(app,options[0]);$('status').textContent=`已选择：${describe(options[0])}`;}
      else {app.cancel();$('status').textContent='同一目标有多条路线，请选择一条。';}
      render();};
    rect.addEventListener('click',choose);rect.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose();}});$('overlay').append(rect);
    if(selectedNode===nodeId && choices.length>1) choices.forEach((c,i)=>{const b=document.createElement('button');b.textContent=`路线 ${i+1}：${describe(c)}`;b.addEventListener('click',()=>{selectMoveTarget(app,c);$('status').textContent=`已选择路线 ${i+1}：${describe(c)}`;render();});$('routes').append(b);});
  }
  $('confirm').disabled=vm.selection?.type!=='MOVE';$('cancel').disabled=!vm.selection && selectedNode===null;
  if(focusedNode) Array.from($('overlay').children).find(e=>e.dataset.nodeId===focusedNode)?.focus();
  if(focusedRoute>=0) $('routes').children[focusedRoute]?.focus();
}
for(const r of ['shark','octopus'])$(r).addEventListener('click',()=>{role=r;app.setRole(r);selectedNode=null;$('status').textContent='视角已切换，选择已清除。';$('result').textContent='';render();});
$('confirm').addEventListener('click',()=>{const result=app.confirm();selectedNode=null;$('status').textContent='引擎已执行移动。';$('result').textContent=result.events.map(e=>e.message).filter(Boolean).join(' ');render();});
$('cancel').addEventListener('click',()=>{app.cancel();selectedNode=null;$('status').textContent='选择已取消。';render();});
$('restart').addEventListener('click',()=>{app=createMoveDemo();role='shark';selectedNode=null;$('result').textContent='';$('status').textContent='测试局面已重置。';render();});
$('multi').addEventListener('click',()=>{app=createMoveDemo(true);role='shark';selectedNode=null;$('result').textContent='';$('status').textContent='多路线测试局面：点击标注 14 格查看不同路径。';render();});
fetch('../local/demo/map.json').then(async r=>{
 if(!r.ok)throw Error('本地地图资料不存在');const bytes=await r.arrayBuffer();
 const digest=await crypto.subtle.digest('SHA-256',bytes),hex=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
 if(hex!==mapSha256)throw Error('地图版本与 ID 对照不匹配，拒绝启用目标');
 return JSON.parse(new TextDecoder().decode(bytes));
}).then(m=>{nodes=m.nodes;$('status').textContent='点击发亮的目标水流格。';render();}).catch(e=>{$('status').textContent=`加载失败：${e.message}。请按 README 准备地图。`;});
