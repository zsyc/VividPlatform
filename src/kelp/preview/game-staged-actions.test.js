import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';

class Element {
 constructor(){this.children=[];this.listeners={};this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v);}
 append(...items){this.children.push(...items);}
 replaceChildren(...items){this.children=items;}
 addEventListener(k,fn){this.listeners[k]=fn;}
 click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}

for(const order of [0,1]) test(`多骰先放置再按选择顺序 ${order} 揭示，选择可取消且放置不揭示`,async()=>{
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
 globalThis.location={search:'?scenario=shark-search'};
 Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
 globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 let source=await readFile(new URL('./game.js',import.meta.url),'utf8');
 source=source.replace(/from '([^']+)'/g,(_,path)=>`from '${new URL(path,new URL('./game.js',import.meta.url)).href}'`);
 source=source.replace("s.shark.pool=[{id:`scenario-${color}`,color,value:6}];", "s.shark.pool=[{id:'a',color,value:6},{id:'b',color,value:6},{id:'extra',color,value:6}]; for(const z of s.zones){if(z.blockId){s.blocks[z.blockId].type='shell';s.blocks[z.blockId].visibility='hidden';}}");
 source+=`\n// test order ${order}`;
 await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
 for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 const targets=()=>el.overlay.children.filter(x=>x.class==='target zone');
 const clickButton=(text)=>{const b=el.actions.children.find(x=>x.textContent.includes(text));assert.ok(b,`missing ${text}: ${el.actions.children.map(x=>x.textContent)}`);b.click();};
 assert.ok(targets().length>=2);
 const first=targets()[0]['aria-label'];
 targets()[0].click();clickButton('取消选择');assert.ok(targets().length>=2);
 targets().find(x=>x['aria-label']===first).click();clickButton('a');clickButton('确认');
 assert.doesNotMatch(el.log.children.map(x=>x.textContent).join(' '),/搜索到|揭示了/);
 assert.ok(targets().length>=1); targets()[0].click();clickButton('b');clickButton('确认');
 clickButton('结束放置');assert.match(el.phase.textContent,/揭示/);
 assert.equal(targets().length,2);
 const firstReveal=targets()[order]['aria-label'].match(/揭示 ([^（]+)/)[1];
 targets()[order].click();assert.match(el.log.children.map(x=>x.textContent).join(' '),new RegExp(`搜索 ${firstReveal}`));
 assert.equal(targets().length,1);targets()[0].click();
 assert.match(el.phase.textContent,/鲨鱼行动/);
 assert.doesNotMatch(el.status.textContent,/继续放置|先选目标/);
 assert.match(el.status.textContent,/当前没有合法的搜索或打击放置/);
 assert.match(el.status.textContent,/结束.*回合/);
 assert.equal(targets().length,0);
});
