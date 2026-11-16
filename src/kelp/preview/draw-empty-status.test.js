import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
class Element {
 constructor(){this.children=[];this.listeners={};this.disabled=false;this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v);} append(...x){this.children.push(...x);} replaceChildren(...x){this.children=x;}
 addEventListener(k,f){this.listeners[k]=f;} click(){if(!this.disabled)this.listeners.click?.();}
}
test('空袋且无水流时明确提示不能抽骰',async()=>{
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
 globalThis.location={search:'?scenario=shark-draw-no-currents-reroll'};
 Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
 globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 await import('./game.js');
 for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 const draw=el.actions.children.find(x=>x.textContent.startsWith('抽取可用骰子'));
 assert.ok(draw); draw.click();
 assert.match(el.status.textContent,/没有.*水流骰/);
});
