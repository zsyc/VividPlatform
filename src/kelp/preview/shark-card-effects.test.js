import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
class Element {
  constructor(){this.children=[];this.listeners={};this.disabled=false;this.dataset={};this.textContent='';}
  setAttribute(k,v){this[k]=String(v);} append(...x){this.children.push(...x);} replaceChildren(...x){this.children=x;}
  addEventListener(k,fn){this.listeners[k]=fn;} click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}
test('constructed shark card scenario exposes legal Daring with confirmation',async()=>{
  const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
  const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
  globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
  globalThis.location={search:'?scenario=shark-card-effects'};
  Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  await import('./game.js');
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  const find=prefix=>el.actions.children.find(x=>x.textContent.startsWith(prefix));
  assert.ok(find('Daring：')); find('Daring：').click();
  assert.ok(find('确认使用鲨鱼牌')); find('确认使用鲨鱼牌').click();
  assert.equal(find('Daring：'),undefined);
});
