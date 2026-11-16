import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
class Element {
 constructor(){this.children=[];this.listeners={};this.disabled=false;this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v);} append(...x){this.children.push(...x);} replaceChildren(...x){this.children=x;}
 addEventListener(k,f){this.listeners[k]=f;} click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}
async function boot(scenario){
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
 globalThis.location={search:`?scenario=${scenario}`};
 Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
 globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 await import(`./game.js?${scenario}`);
 for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 return el;
}
test('成长抽骰选项需确认，取消无消耗，再选择不抽额外骰',async()=>{
 const el=await boot('shark-growth-draw');
 const button=text=>el.actions.children.find(x=>x.textContent.includes(text));
 assert.ok(button('不抽额外骰'));assert.ok(button('尝试抽额外骰'));
 const before=el.log.children.map(x=>x.textContent);
 button('尝试抽额外骰').click();assert.match(el.selection.textContent,/尝试抽额外骰/);
 assert.ok(button('确认抽骰'));button('取消选择').click();
 assert.deepEqual(el.log.children.map(x=>x.textContent),before);assert.match(el.phase.textContent,/鲨鱼抽骰/);
 button('不抽额外骰').click();button('确认抽骰').click();
 assert.match(el.phase.textContent,/掷前/);
 assert.equal(el.log.children.filter(x=>/抽取/.test(x.textContent)).length>0,true);
});

test('尝试额外骰但骰袋不足时提示不可用且继续掷前',async()=>{
 const el=await boot('shark-growth-draw-unavailable');
 const button=text=>el.actions.children.find(x=>x.textContent.includes(text));
 button('尝试抽额外骰').click();button('确认抽骰').click();
 assert.match(el.phase.textContent,/掷前/);
 assert.ok(el.log.children.some(x=>x.textContent.includes('额外骰无法抽取')));
 assert.ok(button('掷出'));
});
