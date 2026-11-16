import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
class Element {
 constructor(){this.children=[];this.listeners={};this.disabled=false;this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v);} append(...x){this.children.push(...x);} replaceChildren(...x){this.children=x;}
 addEventListener(k,f){this.listeners[k]=f;} click(){if(!this.disabled)this.listeners.click?.();}
}
test('Reactive 选择归还两骰和替换骰，取消不消耗，确认后生效且换视角不泄漏',async()=>{
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
 globalThis.location={search:'?scenario=shark-reactive'};
 Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
 globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 await import('./game.js');
 for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 const find=(area,prefix)=>el[area].children.find(x=>x.textContent.startsWith(prefix));
 const click=(area,prefix)=>{const b=find(area,prefix);assert.ok(b,`${area}: ${prefix}`);b.click();};
 click('actions','使用 Reactive');
 click('builder','选择 水流骰');click('builder','选择 搜索骰');
 click('builder','选择替换 fixture-strike');
 click('actions','取消选择');
 click('actions','使用 Reactive');
 click('builder','选择 水流骰');click('builder','选择 搜索骰');
 click('builder','选择替换 fixture-strike');
 assert.ok(find('actions','确认使用鲨鱼牌'));
 el.viewOctopus.onclick();
 assert.equal(el.builder.children.length,0);
 assert.ok(!el.selection.textContent.includes('fixture-'));
 el.viewShark.onclick();
 click('actions','使用 Reactive');click('builder','选择 水流骰');click('builder','选择 搜索骰');
 click('builder','选择替换 fixture-strike');click('actions','确认使用鲨鱼牌');
 assert.equal(find('actions','使用 Reactive'),undefined);
 assert.ok(el.sharkCards.children[0].children.some(x=>x.textContent.includes('已使用')));
 assert.ok(find('actions','掷出已抽骰子'));
});
