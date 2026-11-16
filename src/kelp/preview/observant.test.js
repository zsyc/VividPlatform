import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
class Element {
 constructor(){this.children=[];this.listeners={};this.disabled=false;this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v);} append(...x){this.children.push(...x);} replaceChildren(...x){this.children=x;}
 addEventListener(k,fn){this.listeners[k]=fn;} click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}
for(const choice of ['ignore','skip']) test(`Observant ${choice}: role views, cancellation and confirmation`,async()=>{
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()])); const heading=new Element(),sub=new Element();
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:s=>s==='h1'?heading:sub};
 globalThis.location={search:'?scenario=trap-observant'};Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 let source=await readFile(new URL('./game.js',import.meta.url),'utf8');source=source.replace(/from '([^']+)'/g,(_,p)=>`from '${new URL(p,new URL('./game.js',import.meta.url)).href}'`);
 await import(`data:text/javascript;base64,${Buffer.from(source+`\n// ${choice}`).toString('base64')}`);
 for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 const find=t=>el.actions.children.find(x=>x.textContent.includes(t));
 assert.match(heading.textContent,/构造状态/);assert.match(el.phase.textContent,/当前操作方：鲨鱼/);
 assert.ok(find('忽略陷阱'));assert.ok(find('不使用 Observant'));
 el.viewOctopus.click();assert.match(el.status.textContent,/等待 鲨鱼/);assert.equal(el.actions.children.length,0);
 el.viewShark.click();find(choice==='ignore'?'忽略陷阱':'不使用 Observant').click();
 assert.match(el.selection.textContent,/待确认/);find('取消选择').click();assert.ok(find('不使用 Observant'));
 find(choice==='ignore'?'忽略陷阱':'不使用 Observant').click();find('确认').click();
 if(choice==='skip'){assert.match(el.phase.textContent,/当前操作方：章鱼/);assert.match(el.status.textContent,/等待 章鱼/);el.viewOctopus.click();assert.ok(el.overlay.children.some(x=>x['aria-label']?.includes('水流')));}
 else {assert.doesNotMatch(el.phase.textContent,/陷阱结算/);assert.match(el.log.children.map(x=>x.textContent).join(' '),/忽略陷阱/);}
});
