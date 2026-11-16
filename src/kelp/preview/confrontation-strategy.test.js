import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';

class Element {
  constructor(){this.children=[];this.listeners={};this.dataset={};this.disabled=false;this.textContent='';}
  setAttribute(k,v){this[k]=String(v);}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){if(this.children.includes(document.activeElement))document.activeElement=null;this.children=items;}
  addEventListener(k,fn){this.listeners[k]=fn;}
  focus(){document.activeElement=this;}
  click(){if(!this.disabled)this.listeners.click?.();}
  keydown(key){this.listeners.keydown?.({key,repeat:false,preventDefault(){}});}
}

const IDS=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];

async function load(scenario, tag){
  const el=Object.fromEntries(IDS.map(id=>[id,new Element()]));
  globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
  globalThis.location={search:`?scenario=${scenario}`};
  Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  await import(`./game.js?${tag}`);
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  return el;
}

const targetLabels=(el)=>el.overlay.children.map(x=>x['aria-label']).filter(x=>typeof x==='string');
const actionTexts=(el)=>el.actions.children.map(x=>x.textContent);

test('青绿策略：给出相邻交换目标与「不执行」选项，点击后结算', async () => {
  const el=await load('strategy-turquoise','strategy-turquoise');
  assert.match(el.phase.textContent,/逃脱策略/);
  assert.match(el.status.textContent,/牺牲触手/);
  const swaps=targetLabels(el).filter(t=>t.startsWith('牺牲触手'));
  assert.ok(swaps.length>0,'应有可交换的相邻方块目标');
  assert.ok(actionTexts(el).includes('不执行生存策略'));
  assert.ok(!targetLabels(el).some(t=>t.includes('kelp-e')),'非相邻区不应出现目标');
  el.overlay.children.find(x=>x['aria-label']===swaps[0]).click();
  assert.match(el.phase.textContent,/鲨鱼行动/);
  assert.ok(el.log.children.some(x=>/牺牲触手/.test(x.textContent)),'事件记录应写明执行的生存策略');
  assert.equal(actionTexts(el).includes('不执行生存策略'),false,'结算后不再显示策略选项');
});

test('红色策略：给出巢穴目标', async () => {
  const el=await load('strategy-red','strategy-red');
  assert.match(el.status.textContent,/扼制鲨鱼/);
  const dens=targetLabels(el).filter(t=>t.startsWith('扼制鲨鱼：把鲨鱼移到 cur-'));
  assert.equal(dens.length,4,'四个巢穴都可选（构造局面中巢穴无水流骰）');
  el.overlay.children.find(x=>x['aria-label']===dens[0]).click();
  assert.match(el.phase.textContent,/鲨鱼行动/);
});

test('黄色策略：先隐藏章鱼，再显示混洗目标；可放弃混洗', async () => {
  const el=await load('strategy-yellow','strategy-yellow');
  assert.match(el.status.textContent,/墨汁遁逃/);
  const hide=actionTexts(el).find(t=>t==='墨汁遁逃：隐藏章鱼');
  assert.ok(hide,'第一步应有隐藏章鱼按钮');
  el.actions.children.find(x=>x.textContent===hide).click();
  assert.match(el.status.textContent,/混洗/);
  const shuffle=targetLabels(el).filter(t=>t.startsWith('混洗：与'));
  assert.ok(shuffle.length>0,'第二步应给出可混洗的隐藏方块');
  assert.ok(!shuffle.some(t=>t.includes('kelp-n')),'不能与章鱼自己所在格混洗');
  assert.ok(actionTexts(el).includes('放弃混洗'));
  el.overlay.children.find(x=>x['aria-label']===shuffle[0]).click();
  for(let i=0;i<2;i++){
    assert.match(el.phase.textContent,/当前操作方：章鱼/);
    el.actions.children.find(x=>x.textContent==='盲抽一个方块').click();
    el.actions.children.find(x=>x.textContent==='确认混洗步骤').click();
    el.viewShark.onclick();assert.match(el.phase.textContent,/当前操作方：鲨鱼/);
    el.actions.children.find(x=>x.textContent.startsWith('放回 ')).click();
    el.actions.children.find(x=>x.textContent==='确认混洗步骤').click();
    if(i===0)el.viewOctopus.onclick();
  }
  assert.match(el.phase.textContent,/鲨鱼行动/);
});

test('黄色策略：混洗阶段可选择放弃并正常结算', async () => {
  const el=await load('strategy-yellow','strategy-yellow-skip');
  el.actions.children.find(x=>x.textContent==='墨汁遁逃：隐藏章鱼').click();
  el.actions.children.find(x=>x.textContent==='放弃混洗').click();
  assert.match(el.phase.textContent,/鲨鱼行动/);
});
