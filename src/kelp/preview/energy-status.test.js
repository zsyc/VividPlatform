import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { createGame, getView } from '../engine/kelp-engine.js';
import { createInteraction } from '../interaction/interaction.js';
import { mapSha256, nodeForZone } from '../geometry/crosswalk.js';
import { DAY_V15_SPACES } from '../geometry/day-v15-map.js';
import { bindKeyboardActivation } from './keyboard-activation.js';

class Element {
  constructor(){this.children=[];this.listeners={};this.dataset={};this.textContent='';}
  setAttribute(k,v){this[k]=String(v);}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  addEventListener(k,fn){this.listeners[k]=fn;}
  click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}

test('市场存在未录入牌时阻止 ENERGY 结算并展示引擎原因而非等待操作', async()=>{
  const state=createGame(17);
  state.phase='shark-energy';state.activeRole='shark';
  state.shark.storedEnergy=Array.from({length:3},(_,i)=>({id:`energy-${i}`,color:'current',value:1}));
  state.shark.market=[{id:'unknown-demo',name:'未录入鲨鱼牌',cost:null,dice:null,dataStatus:'unverified'}];
  const view=getView(state,'shark');
  assert.deepEqual(view.legalCommands,[]);
  assert.match(view.shark.energyBlockedReason,/市场牌数据不完整/);
  const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
  const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  const source=(await readFile(new URL('./game.js',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'');
  const context={createGame:()=>structuredClone(state),createInteraction,mapSha256,nodeForZone,DAY_V15_SPACES,bindKeyboardActivation,
    document:{getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()},
    location:{search:''},URLSearchParams,crypto:webcrypto,TextDecoder,fetch:async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)})};
  vm.runInNewContext(source,context);
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  el.viewShark.click();
  assert.equal(el.status.textContent,view.shark.energyBlockedReason);
  el.viewOctopus.click();
  assert.equal(el.status.textContent,view.shark.energyBlockedReason);
});

test('陷阱阶段提示章鱼决策并引导鲨鱼切换视角', async()=>{
  const state=createGame(17);state.phase='trap';state.activeRole='shark';
  state.pendingTrap={type:'hide-2',zoneId:'center'};
  const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
  const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  const source=(await readFile(new URL('./game.js',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'');
  const context={createGame:()=>structuredClone(state),createInteraction,mapSha256,nodeForZone,DAY_V15_SPACES,bindKeyboardActivation,
    document:{getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()},
    location:{search:''},URLSearchParams,crypto:webcrypto,TextDecoder,fetch:async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)})};
  vm.runInNewContext(source,context);
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  el.viewShark.click();
  assert.match(el.phase.textContent,/当前操作方：章鱼/);
  assert.match(el.status.textContent,/等待 章鱼 操作/);
  el.viewOctopus.click();
  assert.match(el.phase.textContent,/当前操作方：章鱼/);
});
