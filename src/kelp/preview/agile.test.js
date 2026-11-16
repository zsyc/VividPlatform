import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
class Element {
 constructor(){this.children=[];this.listeners={};this.disabled=false;this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v);} append(...x){this.children.push(...x);} replaceChildren(...x){this.children=x;}
 addEventListener(k,f){this.listeners[k]=f;} click(){if(!this.disabled)this.listeners.click?.();}
}
test('Agile 可取消、确认并刷新合法移动路线',async()=>{
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
 globalThis.location={search:'?scenario=shark-agile'};
 Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
 globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 await import('./game.js');
 for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 const button=prefix=>el.actions.children.find(x=>x.textContent.startsWith(prefix));
 const targets=()=>el.overlay.children.map(x=>x['aria-label']).filter(x=>x?.startsWith('移动到')).sort();
 const before=targets(); assert.ok(before.length);
 assert.ok(button('Agile：')); button('Agile：').click();
 assert.ok(button('确认使用鲨鱼牌')); button('取消选择').click();
 assert.deepEqual(targets(),before); assert.ok(button('Agile：'));
 button('Agile：').click(); button('确认使用鲨鱼牌').click();
 assert.equal(button('Agile：'),undefined); assert.notDeepEqual(targets(),before);
});
