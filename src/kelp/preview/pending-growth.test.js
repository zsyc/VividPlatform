import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';

class Element {
 constructor(){this.children=[];this.listeners={};this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v);} append(...items){this.children.push(...items);} replaceChildren(...items){this.children=items;}
 addEventListener(k,fn){this.listeners[k]=fn;} click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}
test('真实搜索骰等待成长，双方可见，结束鲨鱼回合后显示实际成长结果',async()=>{
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
 globalThis.location={search:'?scenario=shark-search'};
 Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
 globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 let source=await readFile(new URL('./game.js',import.meta.url),'utf8');
 source=source.replace(/from '([^']+)'/g,(_,path)=>`from '${new URL(path,new URL('./game.js',import.meta.url)).href}'`);
 source=source.replace('s.shark.pool=[{id:`scenario-${color}`,color,value:6}];',"s.shark.pool=[{id:'pending-test',color,value:6}]; for(const z of s.zones)if(z.blockId){s.blocks[z.blockId].type='shell';s.blocks[z.blockId].visibility='hidden';}");
 await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
 for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 const text=()=>{const walk=e=>[e.textContent,...e.children.flatMap(walk)];return walk(el.sharkCards).join(' ');};
 const click=text=>{const b=el.actions.children.find(x=>x.textContent.includes(text));assert.ok(b,`missing ${text}`);b.click();};
 const targets=()=>el.overlay.children.filter(x=>x.class==='target zone');
 targets()[0].click();click('pending-test');click('确认放置');click('结束放置');targets()[0].click();
 assert.match(text(),/待成长/);assert.match(text(),/搜索骰.*6.*pending-test/);assert.match(text(),/第 1.*0\/3/);
 el.viewOctopus.click();assert.match(text(),/搜索骰.*6.*pending-test/);
 el.viewShark.click();click('结束');
 assert.doesNotMatch(text(),/pending-test/);assert.match(text(),/第 1.*1\/3/);
});
