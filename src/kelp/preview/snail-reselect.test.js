import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
class Element {
 constructor(){this.children=[];this.listeners={};this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v)} append(...items){this.children.push(...items)} replaceChildren(...items){this.children=items}
 addEventListener(k,fn){this.listeners[k]=fn} click(){if(!this.disabled){this.listeners.click?.();this.onclick?.()}}
}
async function setup(){
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
 globalThis.location={search:''};Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 let source=await readFile(new URL('./game.js',import.meta.url),'utf8');source=source.replace(/from '([^']+)'/g,(_,p)=>`from '${new URL(p,new URL('./game.js',import.meta.url)).href}'`);
 source=source.replace('const s=createGame(value);',"const s=createGame(value);s.foodTrack=['sea-snail'];s.octopus.discard.push(s.octopus.draw.pop());")+`\n// ${Math.random()}`;
 await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 const find=(area,text)=>el[area].children.find(x=>x.textContent.includes(text));
 const click=(area,text)=>{const b=find(area,text);assert.ok(b,`missing ${text}`);b.click()};return {el,find,click};
}
test('海螺确认前返回候选并改选，切换视角不泄密',async()=>{
 const {el,find,click}=await setup();click('actions','搜索两个牌堆');click('actions','确认开始搜索');
 click('builder','抽牌堆：');assert.ok(find('actions','确认取回'));click('actions','返回重选');
 assert.match(el.phase.textContent,/私下搜索/);assert.ok(find('builder','抽牌堆：'));assert.ok(find('builder','弃牌堆：'));assert.equal(find('actions','取消'),undefined);
 click('builder','弃牌堆：');el.viewShark.click();assert.equal(find('actions','确认取回'),undefined);assert.equal(find('builder','抽牌堆：'),undefined);assert.doesNotMatch(el.selection.textContent,/待确认取回/);
 el.viewOctopus.click();click('builder','弃牌堆：');click('actions','确认取回');assert.match(el.phase.textContent,/章鱼行动/);assert.match(el.log.children.map(x=>x.textContent).join(' '),/从弃牌堆取回/);
 assert.match(el.hand.children.map(x=>x.textContent).join(' '),/弃牌堆：0 张/);el.viewShark.click();assert.match(el.hand.children.map(x=>x.textContent).join(' '),/弃牌堆：0 张/);
});
test('双方均可见章鱼牌堆数量，不展示抽牌身份',async()=>{
 const {el,find}=await setup();const read=()=>el.hand.children.map(x=>x.textContent).join(' ');
 assert.match(read(),/抽牌堆.*\d+/);assert.match(read(),/弃牌堆.*1/);el.viewShark.click();assert.match(read(),/抽牌堆.*\d+/);assert.match(read(),/弃牌堆.*1/);assert.equal(find('hand','费用'),undefined);
});
