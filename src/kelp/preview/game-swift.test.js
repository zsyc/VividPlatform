import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
class Element {
 constructor(){this.children=[];this.listeners={};this.disabled=false;this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v);} append(...items){this.children.push(...items);} replaceChildren(...items){this.children=items;}
 addEventListener(k,fn){this.listeners[k]=fn;} click(){if(!this.disabled)this.listeners.click?.();}
}
test('Swift 目标显示两张牌与路径，取消不消耗，确认仅使用选中的牌',async()=>{
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
 globalThis.location={search:'?scenario=shark-swift'};
 Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
 globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 await import('./game.js');
 for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 assert.match(el.status.textContent,/整步跨多段水流仍须严格递减/);
 const clickTarget=()=>el.overlay.children.find(x=>x['aria-label']==='移动到 cur-1').click();
 const button=s=>el.actions.children.find(x=>x.textContent.includes(s));
 clickTarget();assert.ok(button('fixture-swift-1'));assert.ok(button('fixture-swift-2'));
 assert.match(button('fixture-swift-2').textContent,/方向.*抵达朝.*路径/);
 button('取消选择').click();assert.equal(button('确认路线'),undefined);
 clickTarget();button('fixture-swift-2').click();
 const text=e=>e.textContent+' '+e.children.map(text).join(' ');
 const cards=el.sharkCards.children.map(text);
 assert.match(el.phase.textContent,/鲨鱼行动/);
 assert.ok(cards.some(x=>x.includes('Swift 2')&&x.includes('已使用')));
 assert.ok(cards.some(x=>x.includes('Swift 1')&&!x.includes('已使用')));
});
