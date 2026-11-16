import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
class Element {
 constructor(){this.children=[];this.listeners={};this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v);} append(...items){this.children.push(...items);} replaceChildren(...items){this.children=items;}
 addEventListener(k,fn){this.listeners[k]=fn;} click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}
test('Hungry 空袋只在版图选择合法水流，取消无影响，确认回收所选水流',async()=>{
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
 globalThis.location={search:'?scenario=shark-hungry-empty'};Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 await import('./game.js');for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 const button=prefix=>el.actions.children.find(x=>x.textContent.startsWith(prefix));
 const targets=()=>el.overlay.children.filter(x=>x['aria-label']?.startsWith('回收 '));
 assert.ok(button('使用 Hungry'));button('使用 Hungry').click();assert.equal(targets().length,2);
 const before=el.log.children.map(x=>x.textContent);targets()[1].click();assert.ok(button('确认使用鲨鱼牌'));button('取消选择').click();assert.deepEqual(el.log.children.map(x=>x.textContent),before);
 button('使用 Hungry').click();const label=targets()[1]['aria-label'];targets()[1].click();assert.match(el.selection.textContent,new RegExp(label.slice(3).split(' ')[0]));button('确认使用鲨鱼牌').click();
 assert.equal(button('使用 Hungry'),undefined);assert.ok(el.log.children.some(x=>x.textContent.includes('Hungry')));
});
