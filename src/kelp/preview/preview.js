import { createSearchDemo } from '../interaction/demo-state.js';
import { mapSha256 } from '../geometry/crosswalk.js';
const $=id=>document.getElementById(id), NS='http://www.w3.org/2000/svg';
let app=createSearchDemo(), role='shark', nodes=[];
const S=1410/2906, BH=Math.round(3718*S), BY=Math.floor((3520-BH)/2);
function render() {
  const vm=app.view();
  $('board').src=`../local/baseline/v15/${role==='shark'?'鲨鱼':'章鱼'}.jpg`;
  $('board').alt=`${role==='shark'?'鲨鱼':'章鱼'}视角静态摆盘`;
  $('turn').textContent=`当前视角：${role==='shark'?'鲨鱼':'章鱼'} · ${vm.game.activeRole==='shark'?'鲨鱼':'章鱼'}行动`;
  $('overlay').replaceChildren();
  for(const target of vm.targets) {
    const n=nodes.find(x=>x.id===target.nodeId); if(!n) continue;
    const cx=role==='octopus'?1410-n.x*S:n.x*S, cy=role==='octopus'?BH-n.y*S:n.y*S;
    const rect=document.createElementNS(NS,'rect');
    rect.setAttribute('x',80+cx-n.width*S/2); rect.setAttribute('y',BY+cy-n.height*S/2);
    rect.setAttribute('width',n.width*S); rect.setAttribute('height',n.height*S);
    rect.setAttribute('tabindex','0'); rect.setAttribute('role','button'); rect.setAttribute('aria-label',target.label);
    rect.dataset.nodeId=n.id; if(vm.selection?.nodeId===n.id) rect.classList.add('selected');
    const choose=()=>{app.selectTarget(n.id,target.dieId);$('status').textContent=`已选：${target.label}`;render();};
    rect.addEventListener('click',choose); rect.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose();}});
    $('overlay').appendChild(rect);
  }
  $('confirm').disabled=!vm.selection; $('cancel').disabled=!vm.selection;
}
for(const r of ['shark','octopus']) $(r).addEventListener('click',()=>{role=r;app.setRole(r);$('status').textContent='已切换视角；选择已清除。';$('result').textContent='';render();});
$('confirm').addEventListener('click',()=>{const result=app.confirm();$('status').textContent='引擎已处理动作。';$('result').textContent=result.events.map(e=>e.message).filter(Boolean).join(' ');render();});
$('cancel').addEventListener('click',()=>{app.cancel();$('status').textContent='选择已取消。';render();});
$('restart').addEventListener('click',()=>{app=createSearchDemo();role='shark';$('status').textContent='测试局面已重置。';$('result').textContent='';render();});
fetch('../local/demo/map.json').then(async r=>{
  if(!r.ok)throw Error('本地地图资料不存在');
  const bytes=await r.arrayBuffer();
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const hex=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
  if(hex!==mapSha256)throw Error('地图版本与 ID 对照不匹配，拒绝启用目标');
  return JSON.parse(new TextDecoder().decode(bytes));
}).then(map=>{nodes=map.nodes;$('status').textContent='请点击版图上发亮的方块位。';render();}).catch(e=>{$('status').textContent=`加载失败：${e.message}。请按 README 准备 local/demo/map.json。`;});
