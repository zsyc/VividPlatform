import { createGame, applyCommand, getView } from '../engine/kelp-engine.js';

let state = createGame(20261025);
let role = 'octopus';
let pending = null;
const $ = (id) => document.getElementById(id);
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pointString = (points) => points.map(([x,y]) => `${x},${y}`).join(' ');
function dispatch(command){
  const result=applyCommand(state, command);
  state=result.state;
  pending=null;
  render(result.events);
}
function label(command){ return command.label || command.type.replaceAll('_',' '); }
function commandNeedsSelection(command){
  const target=command.requires?.target;
  return target?.kind === 'learn-gains' || target?.kind === 'hide-zone' || target?.kind === 'swap-pairs';
}
function renderSelection(command){
  const target=command.requires?.target;
  if (!target) return '';
  if (target.kind === 'learn-gains') {
    const selected=pending?.gains || [];
    const cards=(target.piles || []).filter((pile)=>pile.top).map((pile)=>{
      const gain={kind:'card',pile:pile.pile};
      const active=selected.some((item)=>item.pile===pile.pile);
      return `<button class="option ${active?'selected':''}" data-gain="${esc(pile.pile)}">${esc(pile.label)}：${esc(pile.top.name)}${active?' ✓':''}</button>`;
    }).join('');
    return `<div class="selection"><p>选择学习项目（${target.min}-${target.max} 项）</p>${cards}<button id="submit-selection" ${selected.length<target.min||selected.length>target.max?'disabled':''}>确认学习</button></div>`;
  }
  return '';
}
function render(events=[]){
  const view=getView(state, role); const geometry=view.board.geometry;
  $('role').value=role; $('self-name').textContent=role==='octopus'?'章鱼':'鲨鱼'; $('opponent-status').textContent=`${view.activeRole==='octopus'?'章鱼':'鲨鱼'}行动`;
  $('phase').textContent=`${view.phase} · 第 ${view.turn} 回合`; $('summary').textContent=events.at(-1)?.message || `当前由${view.activeRole==='octopus'?'章鱼':'鲨鱼'}行动。`;
  $('badges').innerHTML=[`角色：${role==='octopus'?'章鱼':'鲨鱼'}`,`鲨鱼饥饿 ${view.shark.hungerCount}/7`,`能量 ${view.shark.storedEnergy.join('、')||'—'}`].map(x=>`<span class="badge">${esc(x)}</span>`).join('');
  $('hand-count').textContent=role==='octopus'?`手牌 ${view.octopus.hand.length}/${view.octopus.handSize}`:`水流骰 ${view.shark.poolCount}`;
  $('commands').innerHTML=(pending ? renderSelection(pending.command) : view.legalCommands.map((command,index)=>`<button class="command" data-command="${index}"><span>${esc(label(command))}</span><small>${esc(command.type)}</small></button>`).join(''))||'<p>当前没有可执行命令。</p>';
  if (pending) {
    $('commands').querySelectorAll('[data-gain]').forEach((button)=>button.addEventListener('click',()=>{
      const pile=button.dataset.gain; const gains=pending.gains || [];
      pending.gains=gains.some((item)=>item.pile===pile)?gains.filter((item)=>item.pile!==pile):[...gains,{kind:'card',pile}];
      render();
    }));
    $('commands').querySelector('#submit-selection')?.addEventListener('click',()=>dispatch({...pending.command,target:{gains:pending.gains}}));
  } else {
    $('commands').querySelectorAll('button').forEach((button)=>button.addEventListener('click',()=>{
      const command=view.legalCommands[Number(button.dataset.command)];
      if (commandNeedsSelection(command)) { pending={command,gains:[]}; render(); } else dispatch(command);
    }));
  }
  $('cards').innerHTML=role==='octopus'?(view.octopus.hand||[]).map(card=>`<div class="card"><b>${esc(card.name)}</b><br>费用 ${card.cost}<br><small>${esc(card.text)}</small></div>`).join(''):'鲨鱼骰袋 '+view.shark.bagCount+' 颗';
  $('tracks').innerHTML=`<div class="track">食物轨：${view.foodTrack.map(esc).join(' · ')}</div><div class="track">成长轨：${view.shark.growth.map(t=>`${t.index+1}:${t.filled}/3${t.active?' ✓':''}`).join(' ')}</div>`;
  const svg=$('board'); svg.innerHTML=`<rect x="14" y="14" width="792" height="792" rx="30" fill="#0c3440" stroke="#6fa89c" stroke-width="5"/>`;
  svg.innerHTML+=geometry.perimeter.map((p,i)=>{const s=geometry.currentSpaces[i]; return `<circle class="current ${s.id===view.shark.position.spaceId?'shark':''} ${s.denZoneId?'den':''}" cx="${p.x}" cy="${p.y}" r="${s.id===view.shark.position.spaceId?15:10}"/><text class="value" x="${p.x}" y="${p.y+4}">${s.id===view.shark.position.spaceId?'鲨':i+1}</text>`}).join('');
  svg.innerHTML+=geometry.zones.map((z)=>{const zone=view.board.zones.find((item)=>item.id===z.id); const block=zone?.block; return `<polygon class="zone ${z.kind}" points="${pointString(z.polygon)}"/><text class="zone-label" x="${z.labelPoint.x}" y="${z.labelPoint.y}">${esc(z.name.replace('海藻区·','海藻 ').replace('岩礁区·','岩礁 '))}</text><text class="value" x="${z.valueLabel.x}" y="${z.valueLabel.y+4}">${esc(z.valueText)}</text>${block?`<rect class="block ${block.visibility}" x="${z.blockSpace.x-23}" y="${z.blockSpace.y-29}" width="46" height="58" rx="8"/><text class="block-text" x="${z.blockSpace.x}" y="${z.blockSpace.y}">${esc(block.visibility==='hidden'?'？':block.label)}</text>`:''}`}).join('');
  const oct=view.octopus.octopusZoneId; if(oct){const z=geometry.zones.find(x=>x.id===oct); if(z) svg.innerHTML+=`<circle cx="${z.blockSpace.x}" cy="${z.blockSpace.y}" r="28" fill="none" stroke="#f4b942" stroke-width="4"/>`;}
}
$('role').addEventListener('change',(e)=>{role=e.target.value; pending=null; render()}); $('reset').addEventListener('click',()=>{state=createGame(20261025); pending=null; render()}); render();
