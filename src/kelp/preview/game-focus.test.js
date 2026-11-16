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

test('陷阱地图目标以键盘选择及取消后保留焦点',async()=>{
  const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
  const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
  globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
  globalThis.location={search:'?scenario=trap-discard-2'};
  Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  await import('./game.js');
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  el.viewOctopus.onclick();
  const target=el.overlay.children.find(x=>x['aria-label']?.startsWith('选择 '));
  assert.ok(target,'应有可选地图目标');
  target.focus();target.keydown('Enter');
  assert.match(el.selection.textContent,/已选 1\/2/);
  assert.ok(document.activeElement?.['aria-label']?.startsWith('取消选择 '),'选择后焦点保留在目标上');
  document.activeElement.keydown(' ');
  assert.match(el.selection.textContent,/已选 0\/2/);
  assert.ok(document.activeElement?.['aria-label']?.startsWith('选择 '),'取消后焦点保留在目标上');
});

test('隐藏地图目标进入确认时焦点转至确认按钮',async()=>{
  const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
  const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
  globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
  globalThis.location={search:'?scenario=octopus-hide'};
  Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  await import('./game.js?focus-confirm');
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  const discard=el.actions.children.find(x=>x.textContent.startsWith('弃掉 '));
  assert.ok(discard);discard.click();
  const target=el.overlay.children.find(x=>x['aria-label']?.startsWith('隐藏 '));
  assert.ok(target);target.focus();target.keydown('Enter');
  const confirm=el.actions.children.find(x=>x.textContent==='确认弃牌并隐藏');
  assert.ok(confirm);assert.equal(document.activeElement,confirm,'地图目标消失后焦点应落在确认按钮');
  el.restart.onclick();
  el.actions.children.find(x=>x.textContent.startsWith('弃掉 ')).click();
  const outside=new Element();outside.focus();
  el.overlay.children.find(x=>x['aria-label']?.startsWith('隐藏 ')).click();
  assert.equal(document.activeElement,outside,'鼠标操作且焦点在地图外时不应抢焦点');
  el.restart.onclick();
  el.actions.children.find(x=>x.textContent.startsWith('弃掉 ')).click();
  const mouseTarget=el.overlay.children.find(x=>x['aria-label']?.startsWith('隐藏 '));
  mouseTarget.focus();mouseTarget.click();
  assert.notEqual(document.activeElement,el.actions.children[0],'鼠标点击不应将焦点转移至确认');
});
