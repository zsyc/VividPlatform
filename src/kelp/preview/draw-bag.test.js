import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
class Element {
 constructor(){this.children=[];this.listeners={};this.disabled=false;this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v);} append(...x){this.children.push(...x);} replaceChildren(...x){this.children=x;}
 addEventListener(k,f){this.listeners[k]=f;} click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}
test('空袋抽骰在版图选择水流、取消并确认合法组合',async()=>{
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
 globalThis.location={search:'?scenario=shark-draw-empty'};
 Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
 globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 await import('./game.js');
 for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 const button=prefix=>el.actions.children.find(x=>x.textContent.startsWith(prefix));
 assert.ok(button('抽取可用骰子'));button('抽取可用骰子').click();
 assert.match(el.phase.textContent,/回收/);
 const phase=el.phase.textContent;
 let targets=()=>el.overlay.children.filter(x=>x['aria-label']?.startsWith('选择回收'));
 assert.equal(targets().length,3);
 targets()[0].click();assert.ok(button('确认回收'));
 button('取消选择').click();assert.equal(el.phase.textContent,phase);
 assert.equal(targets().length,3);
 targets()[1].click();button('确认回收').click();
 assert.match(el.phase.textContent,/回收/);assert.equal(targets().length,2);
 targets()[0].click();button('确认回收').click();
 assert.match(el.phase.textContent,/掷前/);
 assert.ok(button('掷出'));button('掷出').click();
 assert.match(el.phase.textContent,/鲨鱼放置与移动/);
});
